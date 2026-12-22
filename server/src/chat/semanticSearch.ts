import type Database from 'better-sqlite3'
import type { LlmConfig } from '#types'
import { mayLog } from '#src/helpers.ts'
import { route_to_appropriate_embedding_provider } from './routeAPIcall.ts'
import { parse_dataset_db } from './utils.ts'
import { isMsgToUser } from './scaffoldTypes.ts'

// Below this size, findBestMatchLLM can send the full dictionary directly — not worth the embedding cost.
export const EMBEDDING_NARROWING_THRESHOLD = 300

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

// Types
interface DescriptionEntry {
	label: string
	value: string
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

// Extract sentences from the descriptions of the DB
function extractSentences(row: TermRow): string[] {
	try {
		const parsed: JsonHtml = JSON.parse(row.jsonhtml)
		return parsed.description
			.filter(d => d.label === 'Details')
			.map(d => d.value)
			.filter(v => v && v.trim().length > 0)
	} catch (e) {
		mayLog(`Failed to parse jsonhtml for id="${row.id}":`, e)
		return []
	}
}

const embeddingsCache = new Map<Database.Database, TermEmbedding[]>()

// Build embeddings of the DB
async function buildEmbeddingStore(db: Database.Database, llm: LlmConfig): Promise<TermEmbedding[]> {
	const rows = readTable(db)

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
	const allEmbeddings =
		allSentences.length === 0 ? [] : await route_to_appropriate_embedding_provider(allSentences, llm)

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

// Load or build the embeddings
export async function loadOrBuildEmbeddings(db: Database.Database, llm: LlmConfig): Promise<TermEmbedding[]> {
	const cached = embeddingsCache.get(db)
	if (cached) return cached
	const store = await buildEmbeddingStore(db, llm)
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
