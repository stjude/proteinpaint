import tape from 'tape'
import { Vocab } from '../Vocab'
import { setAuth, setTokenByDsRoute, getSavedToken, clearServerDataCache } from '#common/dofetch'

/*
Tests:
	main(): a saved session and an embedder that gives no token
	main(): a saved session and an embedder that throws
	main(): a saved session and an embedder token that the server does not accept
	main(): an embedder token that the server accepts
	main(): an embedder that gives no token after it gave one
	main(): an embedder that gives no token while a request for a session is in flight
	main(): an embedder that gives another token while a request for a session is in flight
	main(): a credential for all routes
	main(): a saved session and no embedder function
*/

// the label of a dataset that only these tests use, so that its saved session is not one of another test
const dslabel = 'VocabSessionSpec'
const route = 'termdb'
const headerKey = 'x-ds-access-token'
const embedderToken = 'embedder-token'

// a session token as the server issues one: its payload names the dataset and has an expiration time
function getSessionJwt(name) {
	const payload = { dslabel, route, embedder: location.hostname, exp: Math.ceil(Date.now() / 1000) + 3600 }
	return `e30.${btoa(JSON.stringify(payload))}.signature-of-${name}`
}

/*
	Answers the requests in place of the server, and keeps them:
	- /jwt-status: a session token for the token of the embedder, ok for a session token, else status 401
	- /dslogout: ok

	sessionJwts: the session tokens that the server accepts
	newJwt: the session token to give for the token of the embedder, or an object of these by token of the embedder
*/
function getServer(sessionJwts, newJwt, jwtRoute = route) {
	const sent = []
	const sendRequest = window.fetch
	// a promise by token, to hold the response of /jwt-status for the token until it resolves
	const hold = {}
	const jwtByToken = typeof newJwt == 'object' ? newJwt : { [embedderToken]: newJwt }
	window.fetch = async (url, init) => {
		const path = url.split('?')[0].split('/').pop()
		sent.push({ path, headers: init.headers, credentials: init.credentials })
		const token = init.headers?.[headerKey]
		if (path == 'jwt-status') await hold[token]
		let status = 200
		let body = { status: 'ok' }
		if (path == 'jwt-status') {
			if (jwtByToken[token]) body = { status: 'ok', jwt: jwtByToken[token], route: jwtRoute }
			else if (sessionJwts.includes(token)) body = { status: 'ok', jwt: token, route }
			else {
				status = 401
				body = { error: 'not a token of the embedder' }
			}
		} else if (path != 'dslogout') throw `unexpected request to ${path}`
		return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
	}
	return {
		sent,
		hold,
		paths: () => sent.map(s => s.path),
		restore: () => {
			window.fetch = sendRequest
			setTokenByDsRoute(dslabel, route)
			setTokenByDsRoute(dslabel, jwtRoute)
			setAuth({ dsAuth: [] })
		}
	}
}

function getVocab(getDatasetAccessToken, credRoute = route) {
	clearServerDataCache()
	const requiredAuth = [{ dslabel, route: credRoute, type: 'jwt', headerKey }]
	setAuth({ dsAuth: structuredClone(requiredAuth), getDatasetAccessToken })
	return new Vocab({
		state: { vocab: { dslabel, genome: 'hg38-test' }, termdbConfig: { requiredAuth } },
		getDatasetAccessToken
	})
}

tape('\n', test => {
	test.comment('-***- termdb/Vocab -***-')
	test.end()
})

tape('main(): a saved session and an embedder that gives no token', async test => {
	const saved = getSessionJwt('saved')
	setTokenByDsRoute(dslabel, route, saved)
	const server = getServer([saved])
	try {
		const asked = []
		const vocab = getVocab(r => (asked.push(r), undefined))
		await vocab.main()
		test.notOk(vocab.hasVerifiedToken(), 'should not have a verified token')
		test.ok(asked.length, 'should ask the embedder for its token')
		test.equal(getSavedToken(dslabel, route), undefined, 'should remove the saved session')
		test.deepEqual(server.paths(), ['dslogout'], 'should only ask the server to end the session')
		test.equal(
			server.sent[0].headers.authorization,
			`Bearer ${btoa(saved)}`,
			'should name the session to end by its token'
		)
		test.deepEqual(await vocab.mayGetAuthHeaders(route), undefined, 'should have no headers for a data request')

		await vocab.main()
		test.deepEqual(server.paths(), ['dslogout'], 'should send no request for a session that was already ended')
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): a saved session and an embedder that throws', async test => {
	const saved = getSessionJwt('saved')
	setTokenByDsRoute(dslabel, route, saved)
	const server = getServer([saved])
	try {
		const vocab = getVocab(() => {
			throw 'no token'
		})
		await vocab.main()
		test.notOk(vocab.hasVerifiedToken(), 'should not have a verified token')
		test.equal(getSavedToken(dslabel, route), undefined, 'should remove the saved session')
		test.deepEqual(server.paths(), ['dslogout'], 'should only ask the server to end the session')
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): a saved session and an embedder token that the server does not accept', async test => {
	const saved = getSessionJwt('saved')
	setTokenByDsRoute(dslabel, route, saved)
	const server = getServer([saved])
	try {
		const vocab = getVocab(() => 'another-token')
		await vocab.main()
		test.notOk(vocab.hasVerifiedToken(), 'should not have a verified token')
		test.equal(vocab.tokenVerificationMessage, 'not a token of the embedder', 'should keep the message of the server')
		test.equal(getSavedToken(dslabel, route), undefined, 'should remove the saved session')
		test.deepEqual(server.paths(), ['jwt-status', 'dslogout'], 'should ask the server to end the session')
		test.equal(server.sent[0].headers[headerKey], 'another-token', 'should send the token of the embedder')
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): an embedder token that the server accepts', async test => {
	const saved = getSessionJwt('saved')
	const renewed = getSessionJwt('renewed')
	setTokenByDsRoute(dslabel, route, saved)
	const server = getServer([saved], renewed)
	try {
		const asked = []
		const vocab = getVocab(r => (asked.push(r), embedderToken))
		await vocab.main()
		test.equal(vocab.hasVerifiedToken(), true, 'should have a verified token')
		test.deepEqual(server.paths(), ['jwt-status'], 'should send one request for a session')
		test.equal(server.sent[0].headers[headerKey], embedderToken, 'should send the token of the embedder')
		test.equal(getSavedToken(dslabel, route), renewed, 'should save the session of the response')
		test.equal(
			(await vocab.mayGetAuthHeaders(route)).authorization,
			`Bearer ${btoa(renewed)}`,
			'should send the saved session with a data request'
		)

		const numAsked = asked.length
		await vocab.main()
		test.equal(vocab.hasVerifiedToken(), true, 'should have a verified token after another update')
		test.ok(asked.length > numAsked, 'should ask the embedder again')
		test.deepEqual(server.paths(), ['jwt-status'], 'should send no request for the same token of the embedder')
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): an embedder that gives no token after it gave one', async test => {
	const session = getSessionJwt('session')
	const server = getServer([], session)
	try {
		let token = embedderToken
		const vocab = getVocab(() => token)
		await vocab.main()
		test.equal(vocab.hasVerifiedToken(), true, 'should have a verified token')
		test.equal(getSavedToken(dslabel, route), session, 'should save the session')

		token = undefined
		await vocab.main()
		test.notOk(vocab.hasVerifiedToken(), 'should not have a verified token without a token of the embedder')
		test.equal(getSavedToken(dslabel, route), undefined, 'should remove the saved session')
		test.deepEqual(server.paths(), ['jwt-status', 'dslogout'], 'should ask the server to end the session')

		token = embedderToken
		await vocab.main()
		test.equal(vocab.hasVerifiedToken(), true, 'should have a verified token when the embedder gives one again')
		test.equal(getSavedToken(dslabel, route), session, 'should save the session again')
		test.deepEqual(
			server.paths(),
			['jwt-status', 'dslogout', 'jwt-status'],
			'should send a request for a session of the same token, after the session of it was ended'
		)
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): an embedder that gives no token while a request for a session is in flight', async test => {
	const session = getSessionJwt('session')
	const server = getServer([], session)
	try {
		let token = embedderToken
		const vocab = getVocab(() => token)
		let respond
		server.hold[embedderToken] = new Promise(resolve => (respond = resolve))
		const first = vocab.main()
		// wait for the request of the first update to be sent
		while (!server.sent.length) await new Promise(resolve => setTimeout(resolve, 0))
		token = undefined
		await vocab.main()
		respond()
		await first
		test.notOk(vocab.hasVerifiedToken(), 'should not have a verified token')
		test.equal(getSavedToken(dslabel, route), undefined, 'should not save the session of the response')
		test.deepEqual(server.paths(), ['jwt-status', 'dslogout'], 'should ask the server to end that session')
		const end = server.sent[1]
		test.equal(end.headers.authorization, `Bearer ${btoa(session)}`, 'should name the session of the response')
		test.equal(end.credentials, 'omit', 'should send that request without cookies')
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): an embedder that gives another token while a request for a session is in flight', async test => {
	const tokenA = 'embedder-token-a'
	const tokenB = 'embedder-token-b'
	const sessionA = getSessionJwt('a')
	const sessionB = getSessionJwt('b')
	const server = getServer([], { [tokenA]: sessionA, [tokenB]: sessionB })
	try {
		let token = tokenA
		const vocab = getVocab(() => token)
		let respond
		server.hold[tokenA] = new Promise(resolve => (respond = resolve))
		const first = vocab.main()
		// wait for the request of the first update to be sent
		while (!server.sent.length) await new Promise(resolve => setTimeout(resolve, 0))
		// the session is ended, then given for another token, before the first response
		token = undefined
		await vocab.main()
		token = tokenB
		await vocab.main()
		test.equal(getSavedToken(dslabel, route), sessionB, 'should save the session of the token after')
		respond()
		await first
		test.equal(vocab.hasVerifiedToken(), true, 'should keep the verified token after the response of the first')
		test.equal(getSavedToken(dslabel, route), sessionB, 'should keep the saved session of the token after')
		const end = server.sent.at(-1)
		test.equal(end.path, 'dslogout', 'should ask the server to end the session of the first response')
		test.equal(end.headers.authorization, `Bearer ${btoa(sessionA)}`, 'should name the session of that response')
		test.equal(end.credentials, 'omit', 'should send that request without cookies')

		await vocab.main()
		test.equal(vocab.hasVerifiedToken(), true, 'should have a verified token after another update')
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): a credential for all routes', async test => {
	const session = getSessionJwt('session')
	const server = getServer([], session, '/**')
	try {
		const asked = []
		let token = embedderToken
		const vocab = getVocab(r => (asked.push(r), token), '/**')
		await vocab.main()
		test.equal(vocab.hasVerifiedToken(), true, 'should have a verified token')
		test.deepEqual([...new Set(asked)], ['/**'], 'should ask the embedder for the token of the route of the credential')
		test.equal(getSavedToken(dslabel, route), session, 'should save the session')

		const numRequests = server.sent.length
		await vocab.main()
		test.equal(vocab.hasVerifiedToken(), true, 'should have a verified token after another update')
		test.equal(server.sent.length, numRequests, 'should send no request for the same token of the embedder')

		token = undefined
		await vocab.main()
		test.notOk(vocab.hasVerifiedToken(), 'should not have a verified token without a token of the embedder')
		test.equal(getSavedToken(dslabel, route), undefined, 'should remove the saved session')
	} finally {
		server.restore()
	}
	test.end()
})

tape('main(): a saved session and no embedder function', async test => {
	const saved = getSessionJwt('saved')
	setTokenByDsRoute(dslabel, route, saved)
	const server = getServer([saved])
	try {
		const vocab = getVocab(undefined)
		await vocab.main()
		test.notOk(vocab.hasVerifiedToken(), 'should not have a verified token')
		test.equal(getSavedToken(dslabel, route), undefined, 'should remove the saved session')
		test.deepEqual(server.paths(), ['dslogout'], 'should only ask the server to end the session')
		test.equal(
			server.sent[0].headers.authorization,
			`Bearer ${btoa(saved)}`,
			'should name the session to end by its token'
		)
		test.deepEqual(await vocab.mayGetAuthHeaders(route), undefined, 'should have no headers for a data request')

		await vocab.main()
		test.deepEqual(server.paths(), ['dslogout'], 'should send no request for a session that was already ended')
	} finally {
		server.restore()
	}
	test.end()
})
