import tape from 'tape'
import { getSessionFile } from '../massSessionFile.ts'

/*
Tests:
	a session that requires no login
	a session that requires a login
	a session that requires the login of another embedder
	a file that cannot be read
*/

const file = 'a/b.txt'
const state = { vocab: { genome: 'hg38-test', dslabel: 'TermdbTest' } }
const requiresLogin = { error: 'requires login', dslabel: 'TermdbTest' }
const otherEmbedder = { origin: 'https://portal.example.org', href: 'https://portal.example.org/app' }

// returns a fetch function that responds with each of responses[] in turn, and the request bodies that it got
function getFetch(responses: any[]) {
	const bodies: any[] = []
	const fetch: any = async (path: string, init: any) => {
		if (path != '/massSessionFile') throw `unexpected request to ${path}`
		if (!responses.length) throw `unexpected request #${bodies.length + 1}`
		bodies.push(init.body)
		return responses.shift()
	}
	return { fetch, bodies }
}

async function getError(promise: Promise<any>) {
	try {
		await promise
	} catch (e) {
		return e
	}
}

tape('\n', test => {
	test.comment('-***- common/massSessionFile unit -***-')
	test.end()
})

tape('a session that requires no login', async test => {
	const { fetch, bodies } = getFetch([{ state }])
	test.deepEqual(await getSessionFile(file, false, fetch), { state }, 'should return the state')
	test.deepEqual(bodies, [{ file }], 'should request the file once, without a dataset')
	test.end()
})

tape('a session that requires a login', async test => {
	const { fetch, bodies } = getFetch([requiresLogin, { state }])
	test.deepEqual(await getSessionFile(file, false, fetch), { state }, 'should return the state of the second response')
	test.deepEqual(
		bodies,
		[{ file }, { file, dslabel: 'TermdbTest' }],
		'should repeat the request with the dataset to log in to'
	)

	const own = { origin: window.location.origin, href: window.location.href }
	const ownEmbedder = getFetch([{ ...requiresLogin, embedder: own }, { state }])
	test.deepEqual(
		await getSessionFile(file, false, ownEmbedder.fetch),
		{ state },
		'should return the state for a session that was saved from this origin'
	)

	const noLogin = getFetch([requiresLogin, { error: 'unestablished or expired browser session' }])
	test.equal(
		await getError(getSessionFile(file, false, noLogin.fetch)),
		'unestablished or expired browser session',
		'should throw the error of the second response'
	)
	test.equal(noLogin.bodies.length, 2, 'should not repeat the request more than once')
	test.end()
})

tape('a session that requires the login of another embedder', async test => {
	const { fetch, bodies } = getFetch([{ ...requiresLogin, embedder: otherEmbedder }])
	test.deepEqual(
		await getSessionFile(file, false, fetch),
		{ embedder: otherEmbedder },
		'should return the embedder instead of the state'
	)
	test.deepEqual(bodies, [{ file }], 'should not repeat the request')

	const ignored = getFetch([{ ...requiresLogin, embedder: otherEmbedder }, { state }])
	test.deepEqual(
		await getSessionFile(file, true, ignored.fetch),
		{ state },
		'should repeat the request and return the state with ignoreEmbedder'
	)
	test.end()
})

tape('a file that cannot be read', async test => {
	test.equal(
		await getError(getSessionFile(file, false, getFetch([{ error: 'invalid session file' }]).fetch)),
		'invalid session file',
		'should throw the error of the response'
	)
	test.equal(
		await getError(getSessionFile(file, false, getFetch([{}]).fetch)),
		'data.state missing',
		'should throw for a response with no state'
	)
	test.equal(
		await getError(getSessionFile(file, false, getFetch(['abc']).fetch)),
		'data not object',
		'should throw for a response that is not an object'
	)
	test.end()
})
