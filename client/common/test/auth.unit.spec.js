import tape from 'tape'
import * as auth from '../auth.js'

/*************************
 reusable helper functions
**************************/

const text2buf = new TextEncoder()

/**************
 test sections
***************/

tape('\n', test => {
	test.comment(`-***- common/auth unit -***-`)
	test.end()
})

tape('setDsAuthOk()', async test => {
	// clear saved tokens by not having 3rd argument
	await auth.setTokenByDsRoute('abc', 'termdb')
	await auth.setTokenByDsRoute('abc', '/**')
	await auth.setTokenByDsRoute('xyz', '/**')

	const opts = {
		dsAuth: [
			{ dslabel: 'abc', route: 'termdb', type: 'basic', insession: false },
			{ dslabel: 'xyz', route: '/**', type: 'basic', insession: true }
		]
	}
	//const fakeDofetch3 = () => ({ status: 'ok' }) // uncomment only if there is a saved token for one of the test dslabels
	await auth.setDsAuthOk(opts /*, fakeDofetch3 */)
	test.equal(await auth.isInSession('abc', 'termdb'), false, 'should detect a dslabel that is not in session')
	test.equal(await auth.isInSession('xyz', 'fake-route'), true, 'should detect a dslabel that is in session')
	await auth.setTokenByDsRoute(opts.dsAuth[0].dslabel, opts.dsAuth[0].route) // clear jwtByDsRoute[dslabel][route]
	await auth.setTokenByDsRoute(opts.dsAuth[1].dslabel, opts.dsAuth[1].route) // clear jwtByDsRoute[dslabel][route]
	test.end()
})

tape('setTokenByDsRoute()', async test => {
	const dslabel = 'ppp'
	const route = '/**'
	const fakeJwt = `fake-jwt-string`
	await auth.setTokenByDsRoute(dslabel, route)
	await auth.setTokenByDsRoute(dslabel, route, fakeJwt)
	const savedJwt = auth.getSavedToken(dslabel, route)
	test.equal(savedJwt, fakeJwt, `should save a jwt by dslabel and route`)
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	test.end()
})

tape('mayAddJwtToRequest()', async test => {
	{
		const dslabel = 'p2'
		const route = '/**'
		await auth.setTokenByDsRoute(dslabel, route)
		const init = { headers: {} }
		auth.mayAddJwtToRequest(init, { dslabel }, '/fake-route')
		test.equal(init.headers?.authorization, undefined, `should not add JWT, if not set, to request init() option`)
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	{
		const dslabel = 'p3'
		const route = '/**'
		const fakeJwt = `fake-jwt-string`
		await auth.setTokenByDsRoute(dslabel, route, fakeJwt)
		const init = { headers: {} }
		auth.mayAddJwtToRequest(init, { dslabel }, '/fake-route')
		test.equal(
			init.headers?.authorization,
			`Bearer ${btoa(fakeJwt)}`,
			`should add JWT, if set based on request.body.dslabel, to request init() option`
		)
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	{
		const dslabel = 'p4'
		const route = '/**'
		const fakeJwt = `fake-jwt-string`
		await auth.setTokenByDsRoute(dslabel, route, fakeJwt)
		const init = { headers: {} }
		auth.mayAddJwtToRequest(init, {}, `/fake-route?dslabel=${dslabel}`)
		test.equal(
			init.headers?.authorization,
			`Bearer ${btoa(fakeJwt)}`,
			`should add JWT, if set based on URL dslabel, to request init() option`
		)
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	test.end()
})

tape('mayShowAuthUi()', async test => {
	test.timeoutAfter(200)
	test.plan(2)

	const dslabel = 'p5'
	const route = '/**'
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]

	const opts = {
		dsAuth: [{ dslabel, route, type: 'basic', insession: false }]
	}
	//const fakeDofetch3 = () => ({ status: 'ok' }) // uncomment only if there is a saved token for one of the test dslabels
	await auth.setDsAuthOk(opts /*, fakeDofetch3*/)

	//await auth.setTokenByDsRoute(dslabel, route, fakeJwt)
	const init = { body: JSON.stringify({ dslabel }) }
	await auth.mayShowAuthUi(init, '/fake-path', {
		setDomRefs: refs => {
			test.true(refs.pwd?.node() instanceof HTMLElement, `should display a password input`)
			test.notEqual(refs.mask?.style('display'), 'none', `should display an overlay mask`)
			refs.mask.remove()
			auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
			test.end()
		}
	})
})

tape('mayShowAuthUi() with getDatasetAccessToken', async test => {
	const token = 'fake-embedder-token'
	const routes = []
	const getDatasetAccessToken = route => {
		routes.push(route)
		return token
	}
	await auth.setDsAuthOk({ dsAuth: [], getDatasetAccessToken })
	test.equal(auth.includeEmbedder, true, 'should include the embedder in requests')

	const init = { body: JSON.stringify({}) }
	await auth.mayShowAuthUi(init, 'http://localhost/genomes')
	test.equal(init.headers?.['x-ds-access-token'], token, 'should add the embedder token header')
	test.deepEqual(routes, ['/**'], `should request the token for the '/**' route`)

	const init1 = { body: JSON.stringify({}), headers: { 'x-ds-access-token': 'fake-dataset-token' } }
	await auth.mayShowAuthUi(init1, 'http://localhost/termdb/config')
	test.equal(
		init1.headers['x-ds-access-token'],
		token,
		'should replace a dataset token, since the server-wide check verifies this header'
	)

	const init2 = { body: JSON.stringify({}) }
	await auth.mayShowAuthUi(init2, 'http://localhost/jwt-status')
	test.notOk(init2.headers?.['x-ds-access-token'], 'should not add the embedder token header for /jwt-status')

	await auth.setDsAuthOk({ dsAuth: [], getDatasetAccessToken: () => undefined })
	const init3 = { body: JSON.stringify({}) }
	await auth.mayShowAuthUi(init3, 'http://localhost/genomes')
	test.notOk(init3.headers?.['x-ds-access-token'], 'should not add a header when there is no token')

	await auth.setDsAuthOk({ dsAuth: [] })
	const init4 = { body: JSON.stringify({}) }
	await auth.mayShowAuthUi(init4, 'http://localhost/genomes')
	test.notOk(init4.headers?.['x-ds-access-token'], 'should not add a header without getDatasetAccessToken')
	test.equal(auth.includeEmbedder, false, 'should not include the embedder without getDatasetAccessToken')
	test.end()
})

tape('getRequiredAuth()', async test => {
	test.timeoutAfter(200)
	test.plan(1)

	const dslabel = 'p6'
	const route = '/fake-route'
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]

	const dsAuthEntry = { dslabel, route, type: 'basic', insession: false }
	const opts = {
		dsAuth: [structuredClone(dsAuthEntry)]
	}
	// const fakeDofetch3 = () => ({ status: 'ok' }) // uncomment only if there is a saved token for one of the test dslabels
	await auth.setDsAuthOk(opts /*, fakeDofetch3*/)
	test.deepEqual(auth.getRequiredAuth(dslabel, route), dsAuthEntry, `should return the expected required auth`)

	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	test.end()
})

tape('mayLoginToDataset() with a password login', async test => {
	const dslabel = 'p7'
	const route = 'termdb'
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]

	let shown = 0
	let finish
	// a login form that is done when finish() is called, as after the password was accepted
	const ui = () => {
		shown++
		return new Promise(resolve => {
			finish = () => {
				auth.setTokenByDsRoute(dslabel, route, 'fake-token-' + shown)
				resolve(dslabel)
			}
		})
	}
	await auth.setDsAuthOk({ dsAuth: [{ dslabel, route, type: 'basic', insession: false }], ui })

	const logins = [auth.mayLoginToDataset(dslabel, route), auth.mayLoginToDataset(dslabel, route)]
	await new Promise(resolve => setTimeout(resolve, 0))
	test.equal(shown, 1, 'should show one login form for two requests at the same time')
	finish()
	test.deepEqual(await Promise.all(logins), ['fake-token-1', 'fake-token-1'], 'should give both the saved token')

	const again = auth.mayLoginToDataset(dslabel, route)
	await new Promise(resolve => setTimeout(resolve, 0))
	test.equal(shown, 2, 'should show a form again for a request after the login was done')
	finish()
	await again

	// a custom login UI that returns no promise
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	await auth.setDsAuthOk({ dsAuth: [{ dslabel, route, type: 'basic', insession: false }], ui: () => undefined })
	test.equal(
		await auth.mayLoginToDataset(dslabel, route),
		undefined,
		'should not throw for a login UI without a promise'
	)

	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	test.end()
})

tape('mayLoginToDataset() with a token of the embedder', async test => {
	const dslabel = 'p8'
	const route = 'termdb'
	const headerKey = 'x-ds-access-token'
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]

	// answers the requests in place of the server, and keeps their paths
	const paths = []
	const sendRequest = window.fetch
	window.fetch = async (url, init) => {
		const path = url.split('?')[0].split('/').pop()
		paths.push(path)
		if (path != 'jwt-status' && path != 'dslogout') throw `unexpected request to ${path}`
		const ok = path == 'dslogout' || init.headers[headerKey] == 'embedder-token'
		const body = !ok ? { error: 'not accepted' } : path == 'dslogout' ? { status: 'ok' } : { jwt: 'session-jwt', route }
		return new Response(JSON.stringify(body), {
			status: ok ? 200 : 401,
			headers: { 'content-type': 'application/json' }
		})
	}
	let token = 'embedder-token'
	const asked = []
	const getDatasetAccessToken = r => (asked.push(r), token)
	const dsAuth = [{ dslabel, route, type: 'jwt', headerKey, insession: false }]
	await auth.setDsAuthOk({ dsAuth, getDatasetAccessToken })
	try {
		test.equal(await auth.isInSession(dslabel, route), false, 'should not be in session before the login')
		const logins = [auth.mayLoginToDataset(dslabel, route), auth.mayLoginToDataset(dslabel, route)]
		test.deepEqual(await Promise.all(logins), ['session-jwt', 'session-jwt'], 'should give both the saved token')
		test.deepEqual(paths, ['jwt-status'], 'should send one request for two logins at the same time')
		test.deepEqual(asked, [route, route], 'should ask the embedder once for the check and once for the logins')
		test.equal(await auth.isInSession(dslabel, route), true, 'should be in session after the login')
		test.deepEqual(paths, ['jwt-status'], 'should send no request to check the session of the same token')

		token = 'another-token'
		test.equal(await auth.isInSession(dslabel, route), false, 'should not be in session for another token')
		test.equal(auth.getSavedToken(dslabel, route), 'session-jwt', 'should keep the session until the login')
		try {
			await auth.mayLoginToDataset(dslabel, route)
			test.fail('should throw for a token that the server does not accept')
		} catch (e) {
			test.equal(e, 'not accepted', 'should throw the error of the server')
		}
		test.equal(auth.getSavedToken(dslabel, route), undefined, 'should remove the session of the token before')
		test.deepEqual(paths, ['jwt-status', 'jwt-status', 'dslogout'], 'should ask the server to end that session')

		token = 'embedder-token'
		await auth.mayLoginToDataset(dslabel, route)
		token = undefined
		paths.length = 0
		test.equal(await auth.mayLoginToDataset(dslabel, route), undefined, 'should give no token without one')
		test.equal(auth.getSavedToken(dslabel, route), undefined, 'should remove the saved session')
		test.deepEqual(auth.getDsLoginHeaders(dslabel, route), {}, 'should have no headers for a data request')
		test.deepEqual(paths, ['dslogout'], 'should only ask the server to end the session')
		test.equal(await auth.isInSession(dslabel, route), false, 'should not be in session')
		test.deepEqual(paths, ['dslogout'], 'should send no request for a session that was already ended')
	} finally {
		window.fetch = sendRequest
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	test.end()
})

tape('isInSession() with a token of the embedder', async test => {
	const dslabel = 'p10'
	const route = 'termdb'
	const headerKey = 'x-ds-access-token'
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]

	// a session token whose payload has an expiration time
	const getJwt = seconds => `e30.${btoa(JSON.stringify({ dslabel, exp: Math.ceil(Date.now() / 1000) + seconds }))}.sig`
	// answers the requests in place of the server, and keeps their paths
	let sessionJwt = getJwt(-10)
	const paths = []
	const sendRequest = window.fetch
	window.fetch = async url => {
		const path = url.split('?')[0].split('/').pop()
		paths.push(path)
		if (path != 'jwt-status' && path != 'dslogout') throw `unexpected request to ${path}`
		const body = path == 'dslogout' ? { status: 'ok' } : { jwt: sessionJwt, route }
		return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
	}
	let token = 'embedder-token'
	const getDatasetAccessToken = () => token
	try {
		await auth.setDsAuthOk({ dsAuth: [{ dslabel, route, type: 'jwt', headerKey }], getDatasetAccessToken })
		await auth.mayLoginToDataset(dslabel, route)
		test.equal(await auth.isInSession(dslabel, route), false, 'should not be in session by a session that expired')
		sessionJwt = getJwt(3600)
		await auth.mayLoginToDataset(dslabel, route)
		test.equal(await auth.isInSession(dslabel, route), true, 'should be in session by a session that has not')

		// a session that the server gave for the dataset, without a session token or id on the client
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
		auth.setSessionIdByDsRoute(dslabel, route)
		await auth.setDsAuthOk({
			dsAuth: [{ dslabel, route, type: 'jwt', headerKey, insession: true }],
			getDatasetAccessToken
		})
		token = undefined
		paths.length = 0
		test.equal(await auth.isInSession(dslabel, route), false, 'should not be in session without a token')
		test.deepEqual(paths, ['dslogout'], 'should ask the server to end the session that it gave')
		test.equal(await auth.isInSession(dslabel, route), false, 'should not be in session after that')
		test.deepEqual(paths, ['dslogout'], 'should send no request for a session that was already ended')

		// a saved session, without a function of the embedder
		token = 'embedder-token'
		await auth.setDsAuthOk({ dsAuth: [{ dslabel, route, type: 'jwt', headerKey }], getDatasetAccessToken })
		test.equal(await auth.mayLoginToDataset(dslabel, route), sessionJwt, 'should save a session for a token')
		await auth.setDsAuthOk({ dsAuth: [{ dslabel, route, type: 'jwt', headerKey }] })
		paths.length = 0
		test.equal(await auth.isInSession(dslabel, route), false, 'should not be in session without the function')
		test.equal(auth.getSavedToken(dslabel, route), undefined, 'should remove the saved session')
		test.deepEqual(paths, ['dslogout'], 'should ask the server to end the saved session')
		test.equal(await auth.mayLoginToDataset(dslabel, route), undefined, 'should give no token without it')
		test.deepEqual(paths, ['dslogout'], 'should send no other request without the function')
	} finally {
		window.fetch = sendRequest
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	test.end()
})

tape('mayShowAuthUi() with a token of the embedder for all routes', async test => {
	const dslabel = 'p11'
	const route = '/**'
	const headerKey = 'x-ds-access-token'
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]

	// answers the requests in place of the server, and keeps their paths
	const paths = []
	const sendRequest = window.fetch
	window.fetch = async url => {
		const path = url.split('?')[0].split('/').pop()
		paths.push(path)
		if (path != 'jwt-status' && path != 'dslogout') throw `unexpected request to ${path}`
		const body = path == 'dslogout' ? { status: 'ok' } : { jwt: 'session-jwt', route }
		return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
	}
	const getDatasetAccessToken = () => 'embedder-token'
	const getDsAuth = () => [{ dslabel, route, type: 'jwt', headerKey, insession: true }]
	const request = () => auth.mayShowAuthUi({ body: JSON.stringify({ dslabel }) }, 'http://localhost/termdb')
	try {
		// the server reports a session, such as one of an earlier page load
		await auth.setDsAuthOk({ dsAuth: getDsAuth(), getDatasetAccessToken })
		await request()
		test.deepEqual(paths, ['jwt-status'], 'should get a session for the token of the embedder')
		test.equal(auth.getSavedToken(dslabel, route), 'session-jwt', 'should save the session')
		await request()
		test.deepEqual(paths, ['jwt-status'], 'should use the session for the next request')

		// a request whose headers were prepared from the session, and one with a header of its own
		const prepared = { body: JSON.stringify({ dslabel }), headers: auth.getDsLoginHeaders(dslabel, route) }
		test.ok(prepared.headers.authorization, 'should have session headers for a request')
		const own = { body: JSON.stringify({ dslabel }), headers: { authorization: 'Bearer own' } }

		await auth.setDsAuthOk({ dsAuth: getDsAuth() })
		paths.length = 0
		await auth.mayShowAuthUi(prepared, 'http://localhost/termdb')
		test.deepEqual(prepared.headers, {}, 'should remove the prepared headers of a session that was ended')
		await auth.mayShowAuthUi(own, 'http://localhost/termdb')
		test.equal(own.headers.authorization, 'Bearer own', 'should keep a header that the request set itself')
		test.equal(auth.getSavedToken(dslabel, route), undefined, 'should remove the saved session without the function')
		test.deepEqual(paths, ['dslogout'], 'should ask the server to end the session')
		test.deepEqual(auth.getDsLoginHeaders(dslabel, route), {}, 'should have no session headers for a request')
		await request()
		test.deepEqual(paths, ['dslogout'], 'should send no other request without the function')
	} finally {
		window.fetch = sendRequest
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	test.end()
})

tape('mayShowAuthUi() with a token of the embedder that changes during a request for a session', async test => {
	const dslabel = 'p12'
	const route = '/**'
	const headerKey = 'x-ds-access-token'
	await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]

	// answers the requests in place of the server, the first one when it is released, and keeps the tokens
	const tokens = []
	let release, started
	const wait = new Promise(resolve => (release = resolve))
	const firstRequest = new Promise(resolve => (started = resolve))
	const sendRequest = window.fetch
	window.fetch = async (url, init) => {
		const path = url.split('?')[0].split('/').pop()
		if (path == 'dslogout') return new Response('{"status":"ok"}', { headers: { 'content-type': 'application/json' } })
		if (path != 'jwt-status') throw `unexpected request to ${path}`
		const token = init.headers[headerKey]
		tokens.push(token)
		if (tokens.length == 1) {
			started()
			await wait
		}
		const body = { jwt: `session-of-${token}`, route }
		return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
	}
	let token = 'token-1'
	const getDatasetAccessToken = () => token
	const request = () => auth.mayShowAuthUi({ body: JSON.stringify({ dslabel }) }, 'http://localhost/termdb')
	try {
		await auth.setDsAuthOk({ dsAuth: [{ dslabel, route, type: 'jwt', headerKey }], getDatasetAccessToken })
		const first = request()
		await firstRequest
		token = 'token-2'
		const second = request()
		release()
		await Promise.all([first, second])
		test.deepEqual(tokens, ['token-1', 'token-2'], 'should get a session for the token that the embedder gives now')
		test.equal(auth.getSavedToken(dslabel, route), 'session-of-token-2', 'should save the session of that token')
		await request()
		test.equal(tokens.length, 2, 'should use that session for the next request')
	} finally {
		window.fetch = sendRequest
		await auth.setDsAuthOk({ dsAuth: [] })
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	test.end()
})

tape('isInSession() with a saved session of a password login', async test => {
	const dslabel = 'p9'
	const route = 'termdb'
	const headerKey = 'x-ds-access-token'
	// a session token whose payload has an expiration time
	const exp = Math.ceil(Date.now() / 1000) + 3600
	const saved = `e30.${btoa(JSON.stringify({ dslabel, exp }))}.signature`
	await auth.setTokenByDsRoute(dslabel, route, saved)

	const sent = []
	const sendRequest = window.fetch
	window.fetch = async (url, init) => {
		sent.push({ path: url.split('?')[0].split('/').pop(), token: init.headers[headerKey] })
		return new Response(JSON.stringify({ status: 'ok' }), { headers: { 'content-type': 'application/json' } })
	}
	const asked = []
	const getDatasetAccessToken = r => (asked.push(r), undefined)
	const dsAuth = [{ dslabel, route, type: 'basic', headerKey, insession: false }]
	await auth.setDsAuthOk({ dsAuth, getDatasetAccessToken })
	try {
		test.equal(await auth.isInSession(dslabel, route), true, 'should be in session by the saved session')
		test.deepEqual(sent, [{ path: 'jwt-status', token: saved }], 'should check the saved session with the server')
		test.deepEqual(
			asked.filter(r => r != '/**'),
			[],
			'should not ask the embedder for a token of the dataset'
		)
		test.equal(auth.getSavedToken(dslabel, route), saved, 'should keep the saved session')
	} finally {
		window.fetch = sendRequest
		await auth.setTokenByDsRoute(dslabel, route) // clear jwtByDsRoute[dslabel][route]
	}
	test.end()
})

tape('getLoginUrl()', test => {
	const hostURL = sessionStorage.getItem('hostURL')
	const testHost = window.testHost
	try {
		sessionStorage.removeItem('hostURL')
		delete window.testHost
		test.equal(auth.getLoginUrl(), '/dslogin', 'should be on the origin of the page when no host is set')
		sessionStorage.setItem('hostURL', 'https://pp.example.org')
		test.equal(auth.getLoginUrl(), 'https://pp.example.org/dslogin', 'should be on the host that requests go to')
		sessionStorage.setItem('hostURL', 'https://pp.example.org/')
		test.equal(auth.getLoginUrl(), 'https://pp.example.org/dslogin', 'should not double the slash of the host')
	} finally {
		if (hostURL === null) sessionStorage.removeItem('hostURL')
		else sessionStorage.setItem('hostURL', hostURL)
		if (testHost !== undefined) window.testHost = testHost
	}
	test.end()
})

// The datasets that require a login are kept in the module, which the specs that run in the same page share. Left
// as set by the tests above, the requests of the specs that follow would each be sent with an embedder.
tape('no dataset requires a login after this spec', async test => {
	await auth.setDsAuthOk({ dsAuth: [] })
	test.equal(auth.includeEmbedder, false, 'should not include the embedder in the requests of the specs that follow')
	test.end()
})
