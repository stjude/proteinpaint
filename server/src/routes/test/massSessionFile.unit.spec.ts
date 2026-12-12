import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { getHandler, getSession } from '../massSessionFile.ts'

/*
Tests:
	getSession()
	returns the state of a session file
	a session of a dataset requires a login to the dataset
	same error for a file that is not a session file
	illegal file path
	serverconfig.whiteListPaths
	serverconfig.features.massSessionFileMaxBytes
*/

const ds = { label: 'TermdbTest' }
const genomes = { hg38: { datasets: { TermdbTest: ds } }, hg19: {} }
const vocab = { genome: 'hg38', dslabel: 'TermdbTest' }
const state = { vocab, plots: [{ chartType: 'barchart' }] }
const embedder = { origin: 'https://portal.example.org', href: 'https://portal.example.org/app', host: 'x' }
const invalidFile = 'invalid session file'
// an auth api for a server with no dataset credential
const openAuth = { isUserLoggedIn: () => true }

// the content of each file under a temporary tpmasterdir, by its relative path
const files = {
	'sessions/fig1.txt': JSON.stringify(state),
	'sessions/portal.txt': JSON.stringify({ ...state, embedder }),
	'sessions/customTerms': JSON.stringify({ vocab: { terms: [] } }),
	'sessions/otherDs.json': JSON.stringify({ vocab: { genome: 'hg38', dslabel: 'notLoaded' } }),
	'sessions/notes.md': '# notes',
	'ds/config.json': JSON.stringify({ name: 'x', vocab: 'abc' }),
	'ds/samples.tsv': 'sample\tvalue\nA\t1\n'
}

// sets up a temporary tpmasterdir for one test, and returns a function that sends a request to the route
function getSender(test, auth: any = openAuth) {
	const tp = serverconfig.tpmasterdir
	const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-massSessionFile-'))
	for (const [file, content] of Object.entries(files)) {
		fs.mkdirSync(path.join(tmpdir, path.dirname(file)), { recursive: true })
		fs.writeFileSync(path.join(tmpdir, file), content)
	}
	serverconfig.tpmasterdir = tmpdir
	test.teardown(() => {
		serverconfig.tpmasterdir = tp
		fs.rmSync(tmpdir, { recursive: true, force: true })
	})
	const handler = getHandler(genomes, auth)
	return async function send(file, query = {}, withStatus = false) {
		const sent: any[] = []
		let status = 200
		const req = { query: { file, ...query }, get: () => 'pp.example.org:3000', headers: {}, path: '/massSessionFile' }
		const res = { send: x => sent.push(x), status: s => (status = s) }
		await handler(req, res)
		return withStatus ? { status, body: sent[0] } : sent[0]
	}
}

tape('\n', test => {
	test.comment('-***- routes/massSessionFile specs -***-')
	test.end()
})

tape('getSession()', test => {
	test.deepEqual(
		getSession(JSON.stringify(state), genomes),
		{ state, ds },
		'should return a state for a dataset of a genome, with the dataset'
	)
	test.deepEqual(
		getSession('{"vocab":{"terms":[]}}', genomes),
		{ state: { vocab: { terms: [] } } },
		'should return a state with its own terms[], with no dataset'
	)
	const invalid = [
		['not JSON', 'a\tb\n1\t2\n'],
		['a JSON string', '"abc"'],
		['a JSON array', JSON.stringify([state])],
		['null', 'null'],
		['no vocab', '{"plots":[]}'],
		['vocab is a string', '{"vocab":"abc"}'],
		['vocab has no dslabel or terms[]', '{"vocab":{"genome":"hg38"}}'],
		['terms is not an array', '{"vocab":{"terms":"abc"}}'],
		['no genome', '{"vocab":{"dslabel":"TermdbTest"}}'],
		['genome is not loaded', '{"vocab":{"genome":"mm10","dslabel":"TermdbTest"}}'],
		['genome has no datasets', '{"vocab":{"genome":"hg19","dslabel":"TermdbTest"}}'],
		['dataset is not loaded', '{"vocab":{"genome":"hg38","dslabel":"notLoaded"}}'],
		['genome is an inherited property', '{"vocab":{"genome":"constructor","dslabel":"TermdbTest"}}'],
		['dslabel is an inherited property', '{"vocab":{"genome":"hg38","dslabel":"constructor"}}'],
		['dslabel is not a string', '{"vocab":{"genome":"hg38","dslabel":["TermdbTest"]}}']
	]
	for (const [name, text] of invalid) test.throws(() => getSession(text, genomes), `should throw when ${name}`)
	test.end()
})

tape('returns the state of a session file', async test => {
	const send = getSender(test)
	test.deepEqual(await send('sessions/fig1.txt'), { state }, 'should return the state of a session file')
	test.deepEqual(
		await send('sessions/customTerms'),
		{ state: { vocab: { terms: [] } } },
		'should return the state of a session file with no extension'
	)
	test.end()
})

tape('a session of a dataset requires a login to the dataset', async test => {
	const calls: any[] = []
	let isUserLoggedIn: any = false
	const auth = {
		isUserLoggedIn(req, _ds, requireTermdbCred) {
			calls.push({ query: req.query, path: req.path, ds: _ds, requireTermdbCred })
			if (isUserLoggedIn == 'throw') throw 'invalid token'
			return isUserLoggedIn
		}
	}
	const send = getSender(test, auth)
	const requiresLogin = { error: 'requires login', dslabel: 'TermdbTest', embedder: undefined }

	test.deepEqual(
		await send('sessions/fig1.txt', {}, true),
		{ status: 401, body: requiresLogin },
		'should respond with 401 and the dataset, and not the state, to a request that is not logged in'
	)
	test.deepEqual(
		calls.pop(),
		{
			query: { file: 'sessions/fig1.txt', dslabel: 'TermdbTest', embedder: 'pp.example.org' },
			path: '/massSessionFile',
			ds,
			requireTermdbCred: undefined
		},
		'should check the login for the dataset of the file, this route, and the host as the default embedder'
	)

	await send('sessions/fig1.txt', { dslabel: 'other', embedder: 'portal.example.org' })
	test.deepEqual(
		calls.pop().query,
		{ file: 'sessions/fig1.txt', dslabel: 'TermdbTest', embedder: 'portal.example.org' },
		'should check the dataset of the file instead of the dslabel of the request, with the embedder of the request'
	)

	test.deepEqual(
		await send('sessions/portal.txt'),
		{ ...requiresLogin, embedder: { origin: embedder.origin, href: embedder.href } },
		'should respond with the origin and href of the embedder that the session was saved from'
	)

	isUserLoggedIn = 'throw'
	test.deepEqual(await send('sessions/fig1.txt'), requiresLogin, 'should not send the state if the login check throws')
	isUserLoggedIn = 1
	test.deepEqual(await send('sessions/fig1.txt'), requiresLogin, 'should not send the state unless the check is true')

	calls.length = 0
	test.deepEqual(
		await send('sessions/customTerms'),
		{ state: { vocab: { terms: [] } } },
		'should send a state with its own terms[]'
	)
	test.equal(calls.length, 0, 'should not check the login for a state that has no dataset')
	test.deepEqual(
		await send('ds/config.json'),
		{ error: invalidFile },
		'should not respond with requires login for a file that is not a session file'
	)
	test.equal(calls.length, 0, 'should not check the login for a file that is not a session file')

	isUserLoggedIn = true
	test.deepEqual(
		await send('sessions/fig1.txt', {}, true),
		{ status: 200, body: { state } },
		'should send the state to a request that is logged in'
	)
	test.end()
})

tape('same error for a file that is not a session file', async test => {
	const send = getSender(test)
	for (const file of [
		'sessions/missing.txt',
		'sessions',
		'sessions/notes.md',
		'sessions/otherDs.json',
		'ds/config.json',
		'ds/samples.tsv'
	]) {
		test.deepEqual(await send(file), { error: invalidFile }, `should return only the error for ${file}`)
	}
	test.end()
})

tape('illegal file path', async test => {
	const send = getSender(test)
	for (const file of [
		undefined,
		'',
		['sessions/fig1.txt'],
		'../sessions/fig1.txt',
		'sessions/../sessions/fig1.txt',
		path.join(serverconfig.tpmasterdir, 'sessions/fig1.txt'),
		'sessions/fig1.txt.gz'
	]) {
		test.deepEqual(
			await send(file),
			{ error: 'illegal file path' },
			`should not read ${JSON.stringify(file)?.slice(-40)}`
		)
	}
	test.end()
})

tape('serverconfig.whiteListPaths', async test => {
	const send = getSender(test)
	serverconfig.whiteListPaths = ['other/']
	test.teardown(() => {
		delete serverconfig.whiteListPaths
	})
	test.deepEqual(
		await send('sessions/fig1.txt'),
		{ error: 'illegal file path' },
		'should not read a session file that does not match whiteListPaths'
	)
	serverconfig.whiteListPaths = ['other/', 'sessions/']
	test.deepEqual(await send('sessions/fig1.txt'), { state }, 'should read a session file that matches whiteListPaths')
	test.end()
})

tape('serverconfig.features.massSessionFileMaxBytes', async test => {
	const send = getSender(test)
	const original = serverconfig.features.massSessionFileMaxBytes
	test.teardown(() => {
		if (original === undefined) delete serverconfig.features.massSessionFileMaxBytes
		else serverconfig.features.massSessionFileMaxBytes = original
	})
	const size = Buffer.byteLength(files['sessions/fig1.txt'])
	serverconfig.features.massSessionFileMaxBytes = size - 1
	test.deepEqual(await send('sessions/fig1.txt'), { error: invalidFile }, 'should not read a file over the maximum')
	serverconfig.features.massSessionFileMaxBytes = size
	test.deepEqual(await send('sessions/fig1.txt'), { state }, 'should read a file of the maximum size')
	test.end()
})
