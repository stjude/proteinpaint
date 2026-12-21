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
