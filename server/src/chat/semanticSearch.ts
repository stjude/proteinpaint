import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type Database from 'better-sqlite3'
import type { LlmConfig, DbRows } from '#types'
import { mayLog } from '#src/helpers.ts'
import serverconfig from '#src/serverconfig.js'
import { route_to_appropriate_embedding_provider } from './routeAPIcall.ts'
import { parse_dataset_db } from './utils.ts'
import { isMsgToUser } from './scaffoldTypes.ts'

// serverconfig.features.disableFileCache means the server writes no file; see server/README.md.
const disableFileCache = !!serverconfig.features?.disableFileCache

// declared in cacheRegistry and evicted by CacheManager; also created here, for when this module is
// used without a CacheManager, such as in spec files (mirrors extApiResponseDir in cachedFetch.js)
const chatEmbeddingsDir = path.join(serverconfig.cachedir, 'chatEmbeddings')
if (!disableFileCache && !fs.existsSync(chatEmbeddingsDir)) fs.mkdirSync(chatEmbeddingsDir, { recursive: true })

// Up to this size, findBestMatchLLM can send the full dictionary directly — not worth the embedding cost.
export const EMBEDDING_NARROWING_THRESHOLD = 300
// How many candidates to narrow down to before handing them to the classification LLM.
const NARROWING_TOP_K = 30
// Embedding models limit the tokens of an input (8192 for the OpenAI ones); a term with a long description or
// many values is cut off here. The name is first in the text, so it is always embedded.
const MAX_EMBEDDED_TEXT_LENGTH = 8000
// Azure (and possibly other providers) rate-limits or caps the number of inputs per embedding
// request, so a large dictionary must be embedded in batches rather than as one request.
const EMBEDDING_BATCH_SIZE = 2000

/** The embeddings of a dictionary. The vectors are in one array, the vector of termIds[i] starting at i * dim */
type EmbeddingStore = {
	termIds: string[]
	dim: number
	vectors: Float32Array
}

/** The text that is embedded for a term */
type TermText = { id: string; text: string }

type TermRow = {
	id: string
	name: string
	jsondata: string
	jsonhtml: string
}

type DescriptionEntry = {
	label: string
	value: unknown
}

const embeddingsCache = new Map<Database.Database, EmbeddingStore>()

// Runs once at server startup (see app.ts) so the cost of embedding a large dictionary is paid before
// any chat request arrives, instead of by whichever request happens to hit a cold cache first.
export async function warmUpChatEmbeddings(genomes: Record<string, any>, llm: LlmConfig): Promise<void> {
	const jobs: Promise<void>[] = []
	for (const genome of Object.values(genomes) as any[]) {
		for (const ds of Object.values(genome.datasets ?? {}) as any[]) {
			if (!ds.queries?.chat) continue
			const db = ds.cohort?.db?.connection
			if (!db) continue // e.g. GDC-style datasets with no sqlite dictionary
			jobs.push(
				(async () => {
					try {
						const dictResult = await parse_dataset_db(db)
						if (isMsgToUser(dictResult) || dictResult.rag_docs.length <= EMBEDDING_NARROWING_THRESHOLD) return
						mayLog(`Warming up embeddings for dataset "${ds.label}" (${dictResult.rag_docs.length} terms)...`)
						await loadOrBuildEmbeddings(db, llm)
						mayLog(`Finished warming up embeddings for dataset "${ds.label}"`)
					} catch (e) {
						mayLog(`Failed to warm up embeddings for dataset "${ds.label}":`, e)
					}
				})()
			)
		}
	}
	await Promise.all(jobs)
}

// Load or build the embeddings, persisting a built store to disk so a server restart can reuse it
// instead of re-embedding the whole dictionary (and re-hitting the embedding provider's rate limit).
// Without a cacheDir, the store is kept only in memory.
export async function loadOrBuildEmbeddings(
	db: Database.Database,
	llm: LlmConfig,
	cacheDir: string | null = disableFileCache ? null : chatEmbeddingsDir
): Promise<EmbeddingStore> {
	const cached = embeddingsCache.get(db)
	if (cached) return cached

	const terms = getTermTexts(db)
	const cacheFile = cacheDir && path.join(cacheDir, embeddingsCacheKey(terms, llm))
	const saved = cacheFile ? await readStore(cacheFile, terms) : null
	if (saved) {
		embeddingsCache.set(db, saved)
		return saved
	}
	const store = await buildEmbeddingStore(terms, llm)
	// usable from here on, even when it cannot be saved
	embeddingsCache.set(db, store)
	if (cacheFile) await saveStore(cacheFile, store)
	return store
}

// Narrows rag_docs to the terms that are named in the phrase, and the NARROWING_TOP_K terms most similar to it by
// embedding cosine similarity, so findBestMatchLLM can send only those candidates instead of the full dictionary.
// Returns null when there's nothing to narrow with (e.g. embeddings aren't built yet), so the caller falls
// back to the full dictionary.
export async function narrowCandidatesByEmbedding(
	phrase: string,
	db: Database.Database,
	llm: LlmConfig,
	dbRows: DbRows[],
	ragDocs: string[]
): Promise<string[] | null> {
	// Only narrow once warm-up has actually finished for this dataset — never trigger a build here,
	// which would duplicate an in-progress (or not-yet-started) warm-up build.
	const store = embeddingsCache.get(db)
	if (!store?.termIds.length) return null
	const similarIds = new Set(await querySimilar(phrase, store, llm, NARROWING_TOP_K))
	const embeddedIds = new Set(store.termIds)
	const words = toWords(phrase)
	const narrowed = ragDocs.filter((_, i) => {
		const { id, name } = dbRows[i]
		if (id === undefined) return false
		// a term without an embedding can never be found by similarity, so it is always a candidate
		return similarIds.has(id) || !embeddedIds.has(id) || isNamedIn(name, words)
	})
	mayLog(`Narrowed ${ragDocs.length} dictionary terms down to ${narrowed.length} candidates`)
	return narrowed.length > 0 ? narrowed : null
}

// The ids of the topK terms that are the most similar to the query, the most similar first
async function querySimilar(query: string, store: EmbeddingStore, llm: LlmConfig, topK: number): Promise<string[]> {
	const [queryVector] = await route_to_appropriate_embedding_provider([query], llm)
	if (queryVector?.length !== store.dim)
		throw new Error(`the query embedding has ${queryVector?.length} dimensions, expected ${store.dim}`)
	return store.termIds
		.map((id, i) => ({ id, score: cosineSimilarity(queryVector, store.vectors, i * store.dim) }))
		.sort((a, b) => b.score - a.score)
		.slice(0, topK)
		.map(t => t.id)
}

// Cosine similarity of a vector, and the vector of the same length that starts at an offset of an array of vectors
function cosineSimilarity(a: number[], vectors: Float32Array, offset: number): number {
	let dot = 0,
		normA = 0,
		normB = 0
	for (let i = 0; i < a.length; i++) {
		const b = vectors[offset + i]
		dot += a[i] * b
		normA += a[i] * a[i]
		normB += b * b
	}
	return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

// Lowercased words separated by single spaces, with a space at both ends, to compare text by whole words
function toWords(text: string): string {
	return ` ${text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim()} `
}

// Whether a phrase, as returned by toWords(), has all words of the term name, in the same order
function isNamedIn(name: string, phraseWords: string): boolean {
	const nameWords = toWords(name ?? '')
	return nameWords.trim() !== '' && phraseWords.includes(nameWords)
}

// The text to embed for each term of the dictionary, without the terms that have none
function getTermTexts(db: Database.Database): TermText[] {
	const rows = db
		.prepare('SELECT t.id, t.name, t.jsondata, h.jsonhtml FROM terms t INNER JOIN termhtmldef h ON t.id = h.id')
		.all() as TermRow[]
	return rows.map(row => ({ id: row.id, text: getTermText(row) })).filter(t => t.text)
}

// The name, the description and the value labels of a term: a phrase may refer to a term by any of these
function getTermText(row: TermRow): string {
	const description = (parseJson(row, 'jsonhtml').description ?? []).flatMap((d: DescriptionEntry) =>
		flattenDescriptionValue(d.value)
	)
	const labels = Object.values(parseJson(row, 'jsondata').values ?? {}).map((v: any) => v?.label)
	return [row.name, ...description, labels.filter(Boolean).join(', ')]
		.filter(Boolean)
		.join('. ')
		.slice(0, MAX_EMBEDDED_TEXT_LENGTH)
}

function parseJson(row: TermRow, key: 'jsondata' | 'jsonhtml'): any {
	try {
		return JSON.parse(row[key]) ?? {}
	} catch (e) {
		mayLog(`Failed to parse ${key} for id="${row.id}":`, e)
		return {}
	}
}

// Recursively collects string leaf values from a description entry's value, which may be a
// string, or a nested array of further {label, value} entries (seen in real dictionaries,
// e.g. SJLife's "Variants" and "Development samples" fields).
function flattenDescriptionValue(value: unknown): string[] {
	if (typeof value === 'string') {
		const trimmed = value.trim()
		return trimmed ? [trimmed] : []
	}
	if (Array.isArray(value)) {
		return value.flatMap(entry => flattenDescriptionValue((entry as DescriptionEntry)?.value))
	}
	return []
}

// Build embeddings of the dictionary terms, calling the embedding provider
async function buildEmbeddingStore(terms: TermText[], llm: LlmConfig): Promise<EmbeddingStore> {
	const termIds = terms.map(t => t.id)
	let dim = 0
	let vectors = new Float32Array(0)
	for (let i = 0; i < terms.length; i += EMBEDDING_BATCH_SIZE) {
		const texts = terms.slice(i, i + EMBEDDING_BATCH_SIZE).map(t => t.text)
		const batch = await route_to_appropriate_embedding_provider(texts, llm)
		if (i === 0) {
			dim = batch[0].length
			vectors = new Float32Array(terms.length * dim)
		}
		if (batch.length !== texts.length || batch.some(v => v.length !== dim))
			throw new Error('unexpected number or length of the embeddings from the provider')
		batch.forEach((v, j) => vectors.set(v, (i + j) * dim))
	}
	return { termIds, dim, vectors }
}

// Hash the embedded text plus the embedding model identity, so a cache file is reused only as
// long as both the dictionary and the embedding model/provider are unchanged — switching providers
// or models must not reuse vectors from an incompatible vector space.
function embeddingsCacheKey(terms: TermText[], llm: LlmConfig): string {
	return crypto
		.createHash('sha1')
		.update(
			JSON.stringify([
				llm.EmbeddingProvider,
				llm.EmbeddingProviderApi,
				llm.embeddingModelName,
				terms.map(t => [t.id, t.text])
			])
		)
		.digest('hex')
}

// A cache file has only the vectors, as 32-bit floats: the terms are known, since they are part of the file name.
// Unlike json, this has no size limit that a large dictionary could reach, and is a fraction of the size.
// Returns null when there is no usable file.
async function readStore(file: string, terms: TermText[]): Promise<EmbeddingStore | null> {
	let bytes: Buffer
	try {
		bytes = await fs.promises.readFile(file)
	} catch (e: any) {
		if (e.code !== 'ENOENT') mayLog(`Failed to read the chat embeddings file ${file}:`, e)
		return null
	}
	const rowBytes = bytes.length / terms.length
	if (!bytes.length || rowBytes % Float32Array.BYTES_PER_ELEMENT !== 0) return null
	mayLog(`Loaded chat embeddings from ${file}`)
	// copied, since a Float32Array cannot start at any offset of the buffer that node may share between small files
	const vectors = new Float32Array(new Uint8Array(bytes).buffer)
	return { termIds: terms.map(t => t.id), dim: rowBytes / Float32Array.BYTES_PER_ELEMENT, vectors }
}

// Written under another name first, so that an interrupted write does not leave a partial file to be loaded later.
// The name is different for each call, since datasets with the same dictionary may save the same file concurrently.
async function saveStore(file: string, store: EmbeddingStore): Promise<void> {
	const { buffer, byteOffset, byteLength } = store.vectors
	const partial = `${file}_${crypto.randomUUID()}`
	try {
		await fs.promises.writeFile(partial, new Uint8Array(buffer, byteOffset, byteLength))
		await fs.promises.rename(partial, file)
	} catch (e) {
		mayLog(`Failed to save the chat embeddings file ${file}:`, e)
	}
}
