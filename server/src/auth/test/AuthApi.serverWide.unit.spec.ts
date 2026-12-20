import tape from 'tape'
import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts } from '../auth.jwtOptions.ts'
import { AuthApi } from '#src/auth/AuthApi.ts'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'
import { hasServerWideCred, getAuthApi } from '#src/auth.ts'
import { validateDsCredentials } from '#src/auth/auth.dsCredentials.ts'

/*************************
 reusable constants and helper functions
**************************/

const secret = 'server-wide-unit-test-secret' // pragma: allowlist secret
const dsSecret = 'server-wide-unit-test-ds-secret' // pragma: allowlist secret
const headerKey = 'x-ds-access-token'
const embedder = 'portal.example.org'
const dslabel = 'ds0'
const genomes = { hg38: { datasets: { [dslabel]: { label: dslabel }, ds1: { label: 'ds1' } } } }
const ip = '127.0.0.1'

function now() {
	return Math.floor(Date.now() / 1000)
}

function sign(payload: any = {}, key = secret) {
	const iat = now()
	return jsonwebtoken.sign({ iat, exp: iat + 300, ...payload }, key, jwtSignOpts)
}

function makeMockApp() {
	const app: any = {
		routes: {},
		middlewares: {},
		use(...args: any[]) {
			const handler = args[1] || args[0]
			if (args.length == 1) app.middlewares['*'] = handler
			else app.middlewares[args[0]] = handler
		},
		post(route: string, handler: any) {
			if (!app.routes[route]) app.routes[route] = {}
			app.routes[route].post = handler
		},
		get(route: string, handler: any) {
			if (!app.routes[route]) app.routes[route] = {}
			app.routes[route].get = handler
		}
	}
	return app
}

async function makeAuthApi(rawCreds: any) {
	const creds = structuredClone(rawCreds)
	await validateDsCredentials(creds, genomes)
	const app = makeMockApp()
	const serverconfig = { port: 3000, cachedir: '/tmp' }
	const authApi = new AuthApi(creds, app, genomes, serverconfig)
	await authApi.maySetAuthRoutes(app, genomes, '', serverconfig)
	return { authApi, app }
}

function serverWideCreds(cred: any = {}, otherCreds: any = {}) {
	return { ...otherCreds, '*': { '*': { [embedder]: { type: 'jwt', secret, ipCheck: 'none', ...cred } } } }
}

// calls the middleware the way app.middlewares.js does
function getMiddleware(authApi) {
	return (req, res, next) => authApi.serverWideMiddleware(req, res, next)
}

function makeRes() {
	const res: any = {
		statusCode: 200,
		sentData: null,
		cookies: {},
		status(code: number) {
			res.statusCode = code
			return res
		},
		send(data: any) {
			res.sentData = data
			return res
		},
		header(key: string, value: string) {
			if (key == 'Set-Cookie') {
				const [id, val] = value.split(';')[0].split('=')
				res.cookies[id] = val
			}
			return res
		}
	}
	return res
}

function check(middleware, { path = '/genomes', query = {}, body = {}, headers = {}, cookies = {} }: any = {}) {
	const req: any = {
		path,
		query: { embedder, ...query },
		body,
		headers,
		cookies,
		ip,
		get: (key: string) => (key.toLowerCase() == 'host' ? 'pp.example.org:3000' : undefined)
	}
	const res = makeRes()
	let nextCalled = false
	middleware(req, res, () => (nextCalled = true))
	return { nextCalled, res }
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- src/auth/AuthApi server-wide credential -***-')
	test.end()
})

tape('hasServerWideCred: detects a dsCredentials * entry', function (test) {
	test.equal(hasServerWideCred(serverWideCreds()), true, 'should be true with a * entry')
	test.equal(hasServerWideCred({ [dslabel]: {} } as any), false, 'should be false without a * entry')
	test.equal(hasServerWideCred({}), false, 'should be false for empty credentials')
	test.equal(hasServerWideCred(undefined), false, 'should be false for missing credentials')
	test.equal(hasServerWideCred(Object.create({ '*': {} })), false, 'should not use an inherited * key')
	test.end()
})

tape('serverWideMiddleware: fails closed without a dsCredentials * entry', async function (test) {
	const open = check((req, res, next) => AuthApiOpen.serverWideMiddleware(req, res, next), {
		headers: { [headerKey]: sign() }
	})
	test.notOk(open.nextCalled, 'should not call next() for AuthApiOpen')
	test.equal(open.res.statusCode, 500, 'should respond with 500 for AuthApiOpen')

	const { authApi } = await makeAuthApi({ [dslabel]: { termdb: { [embedder]: { type: 'jwt', secret: dsSecret } } } })
	const noEntry = check(getMiddleware(authApi), { headers: { [headerKey]: sign() } })
	test.notOk(noEntry.nextCalled, 'should not call next() for an AuthApi without a * entry')
	test.equal(noEntry.res.statusCode, 500, 'should respond with 500 for an AuthApi without a * entry')
	test.end()
})

tape('AuthApi constructor: rejects a * entry that the server-wide check cannot apply', async function (test) {
	const cases = [
		[`a route other than '*'`, { '*': { termdb: { [embedder]: { type: 'jwt', secret } } } }, /only a '\*' route/],
		['a basic credential', { '*': { '*': { [embedder]: { type: 'basic', secret } } } }, /credential types/],
		[
			'a credential of the type open',
			{ '*': { '*': { [embedder]: { type: 'jwt', secret }, '*': { type: 'open' } } } },
			/type 'open' is no longer supported/
		],
		['an entry without routes', { '*': {} }, /at least one embedder entry/],
		['a route without embedders', { '*': { '*': {} } }, /at least one embedder entry/],
		[
			'a custom headerKey',
			{ '*': { '*': { [embedder]: { type: 'jwt', secret, headerKey: 'x-other' } } } },
			/default headerKey/
		]
	]
	for (const [label, creds, message] of cases) {
		try {
			await makeAuthApi(creds)
			test.fail(`should throw for ${label}`)
		} catch (e: any) {
			test.match(String(e), message as RegExp, `should throw for ${label}`)
		}
	}
	test.end()
})

tape('AuthApi constructor: rejects a * entry of the type open in credentials that were not validated', function (test) {
	const creds = { '*': { '/**': { [embedder]: { type: 'jwt', secret }, '*': { type: 'open' } } } }
	test.throws(
		() => new AuthApi(creds, makeMockApp(), genomes, { port: 3000, cachedir: '/tmp' }),
		/supports only the credential types jwt and forbidden/,
		'should throw for the type open'
	)
	test.end()
})

tape('server-wide middleware: the login routes are open', async function (test) {
	const { authApi } = await makeAuthApi(serverWideCreds())
	const middleware = getMiddleware(authApi)
	for (const path of ['/jwt-status', '/dslogin', '/healthcheck', '/JWT-STATUS/']) {
		test.ok(check(middleware, { path }).nextCalled, `should call next() for ${path} without a token`)
	}
	test.end()
})

tape('server-wide middleware: embedder entries', async function (test) {
	const { authApi } = await makeAuthApi(serverWideCreds({}, {}))
	const middleware = getMiddleware(authApi)
	const forbidden = check(middleware, { query: { embedder: 'other.example.org' } })
	test.notOk(forbidden.nextCalled, 'should not call next() for an unlisted embedder')
	test.equal(forbidden.res.statusCode, 403, 'should respond with 403 for an unlisted embedder')

	const { authApi: authApi1 } = await makeAuthApi({
		'*': { '*': { [embedder]: { type: 'jwt', secret }, '*': { type: 'jwt', secret } } }
	})
	const other = check(getMiddleware(authApi1), { query: { embedder: 'other.example.org' } })
	test.notOk(other.nextCalled, `should not call next() without a token for an embedder that matches a jwt '*' entry`)
	test.equal(other.res.statusCode, 401, `should respond with 401 for an embedder that matches a jwt '*' entry`)
	test.end()
})

tape('server-wide middleware: requires a valid embedder token', async function (test) {
	const { authApi } = await makeAuthApi(serverWideCreds())
	const middleware = getMiddleware(authApi)

	const missing = check(middleware)
	test.notOk(missing.nextCalled, 'should not call next() without a token or session')
	test.equal(missing.res.statusCode, 401, 'should respond with 401 without a token or session')

	test.ok(check(middleware, { headers: { [headerKey]: sign() } }).nextCalled, 'should call next() with a valid token')

	const wrongSecret = check(middleware, { headers: { [headerKey]: sign({}, 'wrong-secret') } }) // pragma: allowlist secret
	test.notOk(wrongSecret.nextCalled, 'should not call next() for a token with a different secret')
	test.equal(wrongSecret.res.statusCode, 401, 'should respond with 401 for a token with a different secret')

	const iat = now() - 600
	const expiredToken = jsonwebtoken.sign({ iat, exp: iat + 300 }, secret, jwtSignOpts)
	const expired = check(middleware, { headers: { [headerKey]: expiredToken } })
	test.notOk(expired.nextCalled, 'should not call next() for an expired token')
	test.equal(expired.res.statusCode, 401, 'should respond with 401 for an expired token')
	test.end()
})

tape('server-wide middleware: the token datasets are not matched against the requested dslabel', async function (test) {
	const { authApi } = await makeAuthApi(serverWideCreds())
	const middleware = getMiddleware(authApi)
	const headers = { [headerKey]: sign({ datasets: ['ds1'] }) }
	test.ok(check(middleware, { headers }).nextCalled, 'should call next() for a request without a dslabel')
	test.ok(
		check(middleware, { headers, query: { dslabel } }).nextCalled,
		'should call next() for a dslabel that is not in the token datasets'
	)

	const { authApi: authApi1 } = await makeAuthApi(serverWideCreds({ dsnames: [{ id: 'ds1', label: 'ds1' }] }))
	const middleware1 = getMiddleware(authApi1)
	test.ok(check(middleware1, { headers }).nextCalled, 'should call next() when the token lists the * entry dsnames')
	const missing = check(middleware1, { headers: { [headerKey]: sign({ datasets: ['ds2'] }) } })
	test.notOk(missing.nextCalled, 'should not call next() when the token does not list the * entry dsnames')
	test.end()
})

tape('server-wide middleware: accepts a session that was established for the requested dataset', async function (test) {
	const { authApi, app } = await makeAuthApi(
		serverWideCreds({}, { [dslabel]: { termdb: { [embedder]: { type: 'jwt', secret: dsSecret } } } })
	)
	const middleware = getMiddleware(authApi)

	// log in to the dataset with its own credential
	const loginReq: any = {
		path: '/jwt-status',
		query: { embedder, dslabel, route: 'termdb' },
		headers: { [headerKey]: sign({ ip }, dsSecret) },
		cookies: {},
		ip
	}
	const loginRes = makeRes()
	await app.routes['/jwt-status'].post(loginReq, loginRes)
	test.equal(loginRes.sentData?.status, 'ok', 'should log in to the dataset')
	const cookies = loginRes.cookies
	test.ok(Object.keys(cookies).length, 'should set a session cookie')

	test.ok(
		check(middleware, { query: { dslabel }, cookies }).nextCalled,
		'should call next() for the dataset of the session, without the embedder token'
	)
	const other = check(middleware, { query: { dslabel: 'ds1' }, cookies })
	test.notOk(other.nextCalled, 'should not call next() for another dataset')
	test.equal(other.res.statusCode, 401, 'should respond with 401 for another dataset')
	const noDslabel = check(middleware, { cookies })
	test.notOk(noDslabel.nextCalled, 'should not call next() for a request without a dslabel')
	test.end()
})

tape(
	'getAuthApi: rejects a * entry without embedders, which would otherwise select AuthApiOpen',
	async function (test) {
		for (const creds of [{ '*': {} }, { '*': { '*': {} } }]) {
			try {
				await getAuthApi(makeMockApp(), genomes, { validatedCreds: structuredClone(creds) as any })
				test.fail(`should throw for ${JSON.stringify(creds)}`)
			} catch (e: any) {
				test.match(String(e), /at least one embedder entry/, `should throw for ${JSON.stringify(creds)}`)
			}
		}
		test.end()
	}
)

tape('AuthApi constructor: rejects a * entry without embedders that was not validated', function (test) {
	const serverconfig = { port: 3000, cachedir: '/tmp' }
	for (const creds of [{ '*': {} }, { '*': { '/**': {} } }]) {
		try {
			new AuthApi(structuredClone(creds), makeMockApp(), genomes, serverconfig)
			test.fail(`should throw for ${JSON.stringify(creds)}`)
		} catch (e: any) {
			test.match(String(e), /at least one embedder entry/, `should throw for ${JSON.stringify(creds)}`)
		}
	}
	test.end()
})

tape('server-wide middleware: accepts an uppercase headerKey for the default header', async function (test) {
	const { authApi } = await makeAuthApi(serverWideCreds({ headerKey: 'X-DS-ACCESS-TOKEN' }))
	// Express has lowercase incoming header names
	test.ok(check(getMiddleware(authApi), { headers: { [headerKey]: sign() } }).nextCalled, 'should find the token')
	test.end()
})

tape('server-wide middleware: finds a dataset session with the dataset credential', async function (test) {
	// a dataset credential for all routes, with a cookie name and secret that differ from the server-wide credential
	const creds = serverWideCreds({}, { [dslabel]: { '*': { [embedder]: { type: 'jwt', secret: dsSecret } } } })
	const { authApi, app } = await makeAuthApi(creds)

	const loginReq: any = {
		path: '/jwt-status',
		query: { embedder, dslabel, route: '/**' },
		headers: { [headerKey]: sign({ ip }, dsSecret) },
		cookies: {},
		ip
	}
	const loginRes = makeRes()
	await app.routes['/jwt-status'].post(loginReq, loginRes)
	test.equal(loginRes.sentData?.status, 'ok', 'should log in to the dataset')
	const cookies = loginRes.cookies
	test.notOk(cookies[headerKey], `should not use the '${headerKey}' cookie name for this credential`)

	test.ok(
		check(getMiddleware(authApi), { path: '/termdb/config', query: { dslabel }, cookies }).nextCalled,
		'should call next() with the cookie of the dataset credential'
	)
	test.ok(
		check(getMiddleware(authApi), { path: '/termdb/config', query: {}, body: { dslabel }, cookies }).nextCalled,
		'should call next() for a dslabel in the request body'
	)

	// another server process does not have the session, and reconstructs it from the bearer session jwt
	const { authApi: authApi1 } = await makeAuthApi(creds)
	const b64 = Buffer.from(loginRes.sentData.jwt).toString('base64')
	test.ok(
		check(getMiddleware(authApi1), {
			path: '/termdb/config',
			query: { dslabel },
			headers: { authorization: `Bearer ${b64}` }
		}).nextCalled,
		'should call next() for a bearer session jwt on another server process'
	)
	const other = check(getMiddleware(authApi1), {
		path: '/termdb/config',
		query: { dslabel: 'ds1' },
		headers: { authorization: `Bearer ${b64}` }
	})
	test.notOk(other.nextCalled, 'should not call next() for another dataset')
	test.end()
})
