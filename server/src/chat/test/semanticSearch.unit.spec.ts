import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import type { AddressInfo } from 'net'
import Database from 'better-sqlite3'
import type { LlmConfig } from '#types'
import { loadOrBuildEmbeddings, narrowCandidatesByEmbedding } from '../semanticSearch.ts'
import { parse_dataset_db } from '../utils.ts'
import { isMsgToUser } from '../scaffoldTypes.ts'

/* Tests
	loadOrBuildEmbeddings()
		- embeds the name, description and value labels of a term, with long text cut off
		- the saved file is reused for another connection to the same dictionary, and gives the same store
		- another embedding model does not reuse the file
		- concurrent saves of the same dictionary leave one complete file
		- a file that cannot be saved does not lose the store
	narrowCandidatesByEmbedding()
		- null before the embeddings are built
		- returns the similar terms, and a term that is named in the phrase even when it is not similar

The embedding provider is a local http server. It returns [1, 0] for a text with the word "similar", otherwise [0, 1].
*/

const embeddedTexts: string[] = []
const server = http.createServer((req, res) => {
	let body = ''
	req.on('data', chunk => (body += chunk))
	req.on('end', () => {
		const { input } = JSON.parse(body)
		embeddedTexts.push(...input)
		res.setHeader('content-type', 'application/json')
		res.end(JSON.stringify({ embeddings: input.map((t: string) => (t.includes('similar') ? [1, 0] : [0, 1])) }))
	})
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const llm = {
	EmbeddingProvider: 'ollama',
	EmbeddingProviderApi: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
	embeddingModelName: 'model1'
} as LlmConfig
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatEmbeddings-'))

type Term = { id: string; name: string; description?: string; values?: any }

function makeDb(terms: Term[]) {
	const db = new Database(':memory:')
	db.exec(
		'CREATE TABLE terms (id TEXT, name TEXT, type TEXT, jsondata TEXT); CREATE TABLE termhtmldef (id TEXT, jsonhtml TEXT)'
	)
	for (const t of terms) {
		db.prepare('INSERT INTO terms VALUES (?, ?, ?, ?)').run(
			t.id,
			t.name,
			'categorical',
			JSON.stringify({ values: t.values })
		)
		const description = t.description ? [{ label: 'Details', value: t.description }] : undefined
		db.prepare('INSERT INTO termhtmldef VALUES (?, ?)').run(t.id, JSON.stringify({ description }))
	}
	return db
}

const terms: Term[] = [
	{ id: 'a', name: 'Term A', description: 'About A', values: { 1: { label: 'Yes' }, 2: { label: 'No' } } },
	{ id: 'b', name: 'Term B' },
	{ id: 'c', name: 'Term C', description: 'x'.repeat(20000) }
]

tape('\n', t => {
	t.comment('-***- chat/semanticSearch -***-')
	t.end()
})

tape('loadOrBuildEmbeddings() embedded text', async t => {
	embeddedTexts.length = 0
	const store = await loadOrBuildEmbeddings(makeDb(terms), llm, null)
	t.equal(embeddedTexts[0], 'Term A. About A. Yes, No', 'should embed the name, description and value labels')
	t.equal(embeddedTexts[1], 'Term B', 'should embed the name of a term without a description')
	t.ok(embeddedTexts[2].startsWith('Term C. xxx') && embeddedTexts[2].length == 8000, 'should cut off a long text')
	t.deepEqual(store.termIds, ['a', 'b', 'c'], 'should have a vector for every term')
	t.deepEqual([store.dim, store.vectors.length], [2, 6], 'should have the vectors in one array')
	t.deepEqual(fs.readdirSync(cacheDir), [], 'should write no file without a cache dir')
	t.end()
})

tape('loadOrBuildEmbeddings() saved file', async t => {
	const built = await loadOrBuildEmbeddings(makeDb(terms), llm, cacheDir)
	t.equal(fs.readdirSync(cacheDir).length, 1, 'should save one file, and leave no partial file')

	embeddedTexts.length = 0
	const loaded = await loadOrBuildEmbeddings(makeDb(terms), llm, cacheDir)
	t.equal(embeddedTexts.length, 0, 'should not call the provider again for the same dictionary')
	t.deepEqual(loaded, built, 'should load the same store as was built')

	await loadOrBuildEmbeddings(makeDb(terms), { ...llm, embeddingModelName: 'model2' }, cacheDir)
	t.equal(embeddedTexts.length, 3, 'should embed again for another model')

	const db = makeDb(terms)
	const missingDir = path.join(cacheDir, 'missing', 'dir')
	const unsaved = await loadOrBuildEmbeddings(db, llm, missingDir)
	t.deepEqual(unsaved, built, 'should return the store when the file cannot be saved')
	t.equal(await loadOrBuildEmbeddings(db, llm, missingDir), unsaved, 'should keep that store in memory')
	t.end()
})

tape('loadOrBuildEmbeddings() concurrent saves', async t => {
	const dir = path.join(cacheDir, 'concurrent')
	fs.mkdirSync(dir)
	const { rename } = fs.promises
	const partials: string[] = []
	fs.promises.rename = async (from, to) => {
		partials.push(String(from))
		return rename(from, to)
	}
	try {
		const stores = await Promise.all([1, 2, 3].map(() => loadOrBuildEmbeddings(makeDb(terms), llm, dir)))
		t.equal(new Set(partials).size, 3, 'should write each to its own partial file')
		t.equal(fs.readdirSync(dir).length, 1, 'should leave one file')
		t.deepEqual(await loadOrBuildEmbeddings(makeDb(terms), llm, dir), stores[0], 'should load the complete store')
	} finally {
		fs.promises.rename = rename
	}
	t.end()
})

tape('narrowCandidatesByEmbedding()', async t => {
	const similar = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, description: 'similar' }))
	const others = Array.from({ length: 30 }, (_, i) => ({ id: `o${i}`, name: `Other ${i}`, description: 'unrelated' }))
	const db = makeDb([...others, { id: 'kras', name: 'KRAS (status)' }, { id: 'ra', name: 'RAS' }, ...similar])
	const dict = await parse_dataset_db(db)
	if (isMsgToUser(dict)) throw dict.text
	const narrow = (phrase: string) => narrowCandidatesByEmbedding(phrase, db, llm, dict.db_rows, dict.rag_docs)
	const docOf = (id: string) => dict.rag_docs[dict.db_rows.findIndex(r => r.id == id)]

	t.equal(await narrow('similar'), null, 'should return null before the embeddings are built')

	await loadOrBuildEmbeddings(db, llm, null)
	t.deepEqual(
		await narrow('something similar'),
		similar.map(s => docOf(s.id)),
		'should return only the similar terms'
	)
	t.deepEqual(
		await narrow('similar kras status, mutated'),
		[docOf('kras'), ...similar.map(s => docOf(s.id))],
		'should add the term with all words of its name in the phrase, but not a name that is only a part of a word'
	)
	t.end()
})

tape.onFinish(() => {
	server.close()
	fs.rmSync(cacheDir, { recursive: true, force: true })
})
