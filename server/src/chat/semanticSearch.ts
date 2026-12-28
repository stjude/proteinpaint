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

// Below this size, findBestMatchLLM can send the full dictionary directly — not worth the embedding cost.
export const EMBEDDING_NARROWING_THRESHOLD = 10
// How many candidates to narrow down to before handing them to the classification LLM.
const NARROWING_TOP_K = 30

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

// Return type
interface TermObj {
	id: string
	type: string
	name: string
	score: number
}

interface JsonHtml {
	description: DescriptionEntry[]
}

interface TermRow {
	id: string
	name: string
	type: string
	jsonhtml: string
}

interface TermEmbedding {
	id: string
	name: string
	type: string
	sentences: string[]
	embeddings: number[][]
}

// Cosine similarity
function cosineSimilarity(a: number[], b: number[]): number {
	let dot = 0,
		normA = 0,
		normB = 0
	for (let i = 0; i < a.length; i++) {
		dot += a[i] * b[i]
		normA += a[i] * a[i]
		normB += b[i] * b[i]
	}
	return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

// read tables from the DB
function readTable(db: Database.Database): TermRow[] {
	const rows = db
		.prepare(
			`
      SELECT t.id, t.name, t.type, h.jsonhtml
      FROM terms t
      INNER JOIN termhtmldef h ON t.id = h.id
    `
		)
		.all() as TermRow[]
	console.log(`Read ${rows.length} rows from DB`)
	return rows
}

interface DescriptionEntry {
	label: string
	value: unknown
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

// Extract sentences from the descriptions of the DB
function extractSentences(row: TermRow): string[] {
	try {
		const parsed: JsonHtml = JSON.parse(row.jsonhtml)
		const combined = (parsed.description ?? []).flatMap(d => flattenDescriptionValue(d.value)).join(' ')
		return combined ? [combined] : []
	} catch (e) {
		mayLog(`Failed to parse jsonhtml for id="${row.id}":`, e)
		return []
	}
}

const embeddingsCache = new Map<Database.Database, TermEmbedding[]>()
// Azure (and possibly other providers) rate-limits or caps the number of inputs per embedding
// request, so a large dictionary must be embedded in batches rather than as one request.
const EMBEDDING_BATCH_SIZE = 2000

async function embedAllInBatches(texts: string[], llm: LlmConfig): Promise<number[][]> {
	const results: number[][] = []
	for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
		const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE)
		results.push(...(await route_to_appropriate_embedding_provider(batch, llm)))
	}
	return results
}

// Build embeddings for the given rows, calling the embedding provider
async function buildEmbeddingStore(rows: TermRow[], llm: LlmConfig): Promise<TermEmbedding[]> {
	// Flatten all sentences into one array, tracking which row each belongs to
	const allSentences: string[] = []
	const sentenceMap: { rowIndex: number; sentenceIndex: number }[] = []

	rows.forEach((row, rowIndex) => {
		extractSentences(row).forEach((_, sentenceIndex) => {
			allSentences.push(extractSentences(row)[sentenceIndex])
			sentenceMap.push({ rowIndex, sentenceIndex })
		})
	})

	console.log(`Embedding ${allSentences.length} sentences across ${rows.length} rows...`)

	// Skip the API call entirely when there's nothing to embed (e.g. no row has a "Details"-labeled description).
	const allEmbeddings = allSentences.length === 0 ? [] : await embedAllInBatches(allSentences, llm)

	// Assemble back into per-row structure
	const result: TermEmbedding[] = rows.map(row => ({
		id: row.id,
		name: row.name,
		type: row.type,
		sentences: extractSentences(row),
		embeddings: []
	}))

	sentenceMap.forEach(({ rowIndex, sentenceIndex }, i) => {
		result[rowIndex].embeddings[sentenceIndex] = allEmbeddings[i]
	})

	return result
}

// Hash the dictionary content plus the embedding model identity, so a cache file is reused only as
// long as both the dictionary and the embedding model/provider are unchanged — switching providers
// or models must not reuse vectors from an incompatible vector space.
function embeddingsCacheKey(rows: TermRow[], llm: LlmConfig): string {
	return crypto
		.createHash('sha1')
		.update(
			`${llm.EmbeddingProvider}\u0000${llm.EmbeddingProviderApi}\u0000${llm.embeddingModelName}\n` +
				rows.map(r => `${r.id}\u0000${r.jsonhtml}`).join('\n')
		)
		.digest('hex')
}

// Load or build the embeddings, persisting a built store to disk so a server restart can reuse it
// instead of re-embedding the whole dictionary (and re-hitting the embedding provider's rate limit).
export async function loadOrBuildEmbeddings(db: Database.Database, llm: LlmConfig): Promise<TermEmbedding[]> {
	const cached = embeddingsCache.get(db)
	if (cached) return cached

	const rows = readTable(db)
	const cacheFile = disableFileCache ? null : path.join(chatEmbeddingsDir, embeddingsCacheKey(rows, llm))
	let store: TermEmbedding[]
	if (cacheFile && fs.existsSync(cacheFile)) {
		mayLog(`Loading cached chat embeddings from ${cacheFile}`)
		store = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
	} else {
		store = await buildEmbeddingStore(rows, llm)
		if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(store), 'utf8')
	}
	embeddingsCache.set(db, store)
	return store
}

// Matches query against the DB embeddings
async function querySimilar(query: string, store: TermEmbedding[], llm: LlmConfig, topK = 5): Promise<TermObj[]> {
	const [queryEmb] = await route_to_appropriate_embedding_provider([query], llm)

	const scored: { id: string; type: string; name: string; sentence: string; score: number }[] = []

	for (const term of store) {
		for (let i = 0; i < term.embeddings.length; i++) {
			scored.push({
				id: term.id,
				type: term.type,
				name: term.name,
				sentence: term.sentences[i],
				score: cosineSimilarity(queryEmb, term.embeddings[i])
			})
		}
	}

	return scored.sort((a, b) => b.score - a.score).slice(0, topK)
}

// Non-building cache lookup: request-time narrowing uses this instead of loadOrBuildEmbeddings, so a
// chat request never starts a competing embedding build while warmUpChatEmbeddings (or another
// request) is already building the same dataset's store.
function getReadyEmbeddings(db: Database.Database): TermEmbedding[] | undefined {
	return embeddingsCache.get(db)
}

// Narrows rag_docs to the NARROWING_TOP_K terms most similar to the phrase by embedding cosine
// similarity, so findBestMatchLLM can send only those candidates instead of the full dictionary.
// Returns null when there's nothing to narrow with (e.g. embeddings aren't built yet, or none of
// the dataset's terms had any text to embed), so the caller falls back to the full dictionary.
export async function narrowCandidatesByEmbedding(
	phrase: string,
	db: Database.Database,
	llm: LlmConfig,
	dbRows: DbRows[],
	ragDocs: string[]
): Promise<string[] | null> {
	// Only narrow once warm-up has actually finished for this dataset — never trigger a build here,
	// which would duplicate an in-progress (or not-yet-started) warm-up build.
	const store = getReadyEmbeddings(db)
	if (!store || !store.some(term => term.embeddings.length > 0)) return null
	const matches = await querySimilar(phrase, store, llm, NARROWING_TOP_K)
	if (matches.length === 0) return null
	const matchedIds = new Set(matches.map(m => m.id))
	// Terms with no description have no embedding and can never be scored by querySimilar — keep them
	// alongside the scored matches instead of silently dropping them from every narrowed result.
	for (const term of store) {
		if (term.embeddings.length === 0) matchedIds.add(term.id)
	}
	const narrowed = ragDocs.filter((_, i) => {
		const id = dbRows[i].id
		return id !== undefined && matchedIds.has(id)
	})
	mayLog(`TEMP DEBUG: narrowed ${ragDocs.length} rag_docs down to ${narrowed.length} candidates`)
	return narrowed.length > 0 ? narrowed : null
}

export async function findBestMatch(
	query: string,
	store: TermEmbedding[],
	llm: LlmConfig,
	topK: number = 1
): Promise<TermObj | TermObj[]> {
	const results = await querySimilar(query, store, llm, topK)
	if (results.length === 0) throw new Error('No matches found')
	return results
}
