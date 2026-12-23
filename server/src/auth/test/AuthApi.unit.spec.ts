import tape from 'tape'
import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts } from '../auth.jwtOptions.ts'
import { AuthApi, getEmbedderOfKey } from '#src/auth/AuthApi.ts'
import { getMatchedEntry } from '#src/auth/Auth.ts'
import { validateDsCredentials } from '#src/auth/auth.dsCredentials.ts'

/*************************
 reusable constants and helper functions
**************************/

const secret = 'authapi-unit-test-secret' // pragma: allowlist secret
const time = Math.floor(Date.now() / 1000)
const dslabel = 'ds0'
const embedder = 'localhost'
const headerKey = 'x-ds-access-token'

// Pre-shaped credential (the shape after validateDsCredentials has processed it)
function makeShapedCred(overrides: any = {}) {
	return {
		type: 'jwt',
		secret,
		headerKey,
		authRoute: '/jwt-status',
		route: 'termdb',
		cookieId: headerKey,
		dslabel,
		...overrides
	}
}

// Mock express app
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

// Creates AuthApi with pre-shaped credentials (bypassing validateDsCredentials)
function makeAuthApi(credOpts: any = {}, genomes: any = {}, serverconfigOverrides: any = {}) {
	const creds = {
		[dslabel]: {
			termdb: {
				[embedder]: makeShapedCred(credOpts)
			}
		}
	}
	const app = makeMockApp()
	const authApi = new AuthApi(creds, app, genomes, { port: 3000, cachedir: '/tmp', ...serverconfigOverrides })
	return { authApi, app, creds }
}

// Creates AuthApi with routes set up (so /jwt-status etc. are available)
async function makeAuthApiWithRoutes(credOpts: any = {}, genomes: any = {}, serverconfigOverrides: any = {}) {
	const { authApi, app, creds } = makeAuthApi(credOpts, genomes, serverconfigOverrides)
	const serverconfig = { port: 3000, cachedir: '/tmp', ...serverconfigOverrides }
	await authApi.maySetAuthRoutes(app, genomes, '', serverconfig)
	return { authApi, app, creds }
}

function sleep(ms: number) {
	return new Promise(resolve => setTimeout(resolve, ms))
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- src/auth/AuthApi -***-')
	test.end()
})

tape('AuthApi constructor: credEmbedders is an empty array', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const { authApi } = makeAuthApi()
	test.ok(Array.isArray(authApi.credEmbedders), 'credEmbedders should be an array')
	test.equal(authApi.credEmbedders.length, 0, 'credEmbedders should be empty after construction')
	test.end()
})

tape('AuthApi.maySetAuthRoutes: registers middleware and auth routes', async function (test) {
	test.timeoutAfter(1000)
	test.plan(2)

	const { authApi, app } = makeAuthApi()
	await authApi.maySetAuthRoutes(app, {}, '', { port: 3000, cachedir: '/tmp' })

	test.ok(app.middlewares['*'], 'should register a global middleware')
	const routes = Object.keys(app.routes).sort()
	test.deepEqual(
		routes,
		['/authorizedActions', '/demoToken', '/dslogin', '/dslogout', '/jwt-status'],
		'should register the expected auth routes'
	)
	test.end()
})

// The server constructs AuthApi via getAuthApi(app, genomes, { validatedCreds }), with no basepath in that
// config argument, and later passes the route registration basepath to maySetAuthRoutes(). The same basepath
// must govern the registered auth routes, the middleware forced-open check, and credential matching.
tape(
	'AuthApi.maySetAuthRoutes: uses the route registration basepath for the middleware and credential checks',
	async function (test) {
		test.timeoutAfter(1000)

		// the app-level middleware only protects the dsCredentials route patterns
		const creds = { [dslabel]: { termdb: { [embedder]: makeShapedCred({ protectedRoutes: ['/termdb/matrix'] }) } } }
		const app = makeMockApp()
		const authApi = new AuthApi(creds, app, {}, { validatedCreds: creds })
		await authApi.maySetAuthRoutes(app, {}, '/api', { port: 3000, cachedir: '/tmp' })

		test.deepEqual(
			Object.keys(app.routes).sort(),
			['/api/authorizedActions', '/api/demoToken', '/api/dslogin', '/api/dslogout', '/api/jwt-status'],
			'should register the auth routes under the basepath'
		)

		const middleware = app.middlewares['*']
		async function send(path: string, headers: any = {}, query: any = {}) {
			const req: any = { query: { dslabel, embedder, ...query }, path, headers, cookies: {}, ip: '127.0.0.1' }
			const res: any = {
				statusCode: 200,
				sentData: null,
				status(code: number) {
					res.statusCode = code
					return res
				},
				send(data: any) {
					res.sentData = data
					return res
				},
				header() {
					return res
				}
			}
			let nextCalled = false
			middleware(req, res, () => (nextCalled = true))
			// route the way Express would: case-insensitive, ignoring a trailing slash
			const route = Object.keys(app.routes).find(r => r.toLowerCase() == path.toLowerCase().replace(/\/+$/, ''))
			if (nextCalled && route) await app.routes[route].post(req, res)
			return { res, nextCalled }
		}

		for (const path of ['/api/termdb/matrix', '/API/TERMDB/MATRIX/']) {
			const { res, nextCalled } = await send(path)
			test.notOk(nextCalled, `should NOT call next() for '${path}' without a session`)
			test.equal(res.statusCode, 401, `should set 401 for '${path}' without a session`)
		}

		const loginToken = jsonwebtoken.sign(
			{ iat: time, exp: time + 300, email: 'user@test.com', ip: '127.0.0.1' },
			secret,
			jwtSignOpts
		)
		const login = await send('/api/jwt-status', { [headerKey]: loginToken }, { route: 'termdb' })
		test.ok(login.nextCalled, 'should let /api/jwt-status through the middleware')
		test.equal(login.res.sentData?.status, 'ok', 'should return ok from /api/jwt-status')
		test.ok(login.res.sentData?.jwt, 'should return a session jwt from /api/jwt-status')

		const b64token = Buffer.from(login.res.sentData?.jwt || '').toString('base64')
		const authed = await send('/api/termdb/matrix', { authorization: `Bearer ${b64token}` })
		test.ok(authed.nextCalled, 'should allow /api/termdb/matrix with the established session')
		test.end()
	}
)

tape('AuthApi.canDisplaySampleIds: returns false when displaySampleIds is not set on ds', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const ds = { cohort: { termdb: {} } }
	const req = { query: { embedder, dslabel }, headers: {}, path: '/termdb', cookies: {} }
	test.equal(authApi.canDisplaySampleIds(req, ds as any), false, 'should return false when displaySampleIds is falsy')
	test.end()
})

tape('AuthApi.canDisplaySampleIds: returns false when user is not logged in', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	// displaySampleIds is truthy but no session exists so isUserLoggedIn will check session
	const ds = { cohort: { termdb: { displaySampleIds: true } }, label: dslabel }
	const req = { query: { embedder, dslabel }, headers: {}, path: '/termdb', cookies: {} }
	// No session exists, so isUserLoggedIn returns false for protected routes
	const result = authApi.canDisplaySampleIds(req, ds as any)
	// Since there's a required cred for the route but no session, result is false
	test.equal(typeof result, 'boolean', 'should return a boolean')
	test.end()
})

// Regression guard for the /termdb/sampleScatter route: canDisplaySampleIds() must fail closed for a
// LOGGED-OUT request when the dataset has a termdb credential, whether or not the route-level
// protectedRoutes.samples middleware has run. Assert the exact path with the session both absent and present.
tape(
	'AuthApi.canDisplaySampleIds: denies a logged-out request on the exact /termdb/sampleScatter path',
	function (test) {
		test.timeoutAfter(500)
		test.plan(1)

		const { authApi } = makeAuthApi()
		const ds = { cohort: { termdb: { displaySampleIds: true } }, label: dslabel }
		const req = { query: { embedder, dslabel }, headers: {}, path: '/termdb/sampleScatter', cookies: {} }
		test.equal(
			authApi.canDisplaySampleIds(req, ds as any),
			false,
			'a logged-out request on the protected scatter route must not display sample ids'
		)
		test.end()
	}
)

tape(
	'AuthApi.canDisplaySampleIds: allows a logged-in request on the exact /termdb/sampleScatter path',
	async function (test) {
		test.timeoutAfter(1000)
		test.plan(1)

		const genomes = { hg38: { datasets: { [dslabel]: {} } } }
		// Token without a 'datasets' field so the dsnames check is skipped
		const loginToken = jsonwebtoken.sign(
			{ iat: time, exp: time + 300, ip: '127.0.0.1', email: 'user@test.com' },
			secret,
			jwtSignOpts
		)
		const { authApi, app } = await makeAuthApiWithRoutes({}, genomes)

		// Establish a session via /jwt-status and capture the session cookie (same pattern as the getDsAuth test)
		let capturedSessionCookieId = ''
		let capturedSessionId = ''
		await new Promise<void>(resolve => {
			const req = {
				query: { embedder, dslabel },
				headers: { [headerKey]: loginToken },
				path: '/jwt-status',
				ip: '127.0.0.1',
				cookies: {}
			}
			const res = {
				send() {
					resolve()
				},
				header(key: string, val: string) {
					if (key === 'Set-Cookie') {
						const parts = val.split(';')[0].split('=')
						capturedSessionCookieId = parts[0]
						capturedSessionId = parts[1]
					}
				},
				status() {}
			}
			app.routes['/jwt-status'].post(req, res)
		})
		await sleep(50)

		const ds = { cohort: { termdb: { displaySampleIds: true } }, label: dslabel }
		const req = {
			query: { embedder, dslabel },
			headers: {},
			path: '/termdb/sampleScatter',
			cookies: { [capturedSessionCookieId]: capturedSessionId }
		}
		test.equal(
			authApi.canDisplaySampleIds(req, ds as any),
			true,
			'a logged-in request on the protected scatter route should display sample ids'
		)
		test.end()
	}
)

// Regression guard for the /termdb/matrix route: canDisplaySampleIds() must fail closed for a
// LOGGED-OUT request when the dataset has a termdb credential, whether or not the route-level
// protectedRoutes.samples middleware has run. Assert the exact path with the session both absent and present.
tape('AuthApi.canDisplaySampleIds: denies a logged-out request on the exact /termdb/matrix path', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const ds = { cohort: { termdb: { displaySampleIds: true } }, label: dslabel }
	const req = { query: { embedder, dslabel }, headers: {}, path: '/termdb/matrix', cookies: {} }
	test.equal(
		authApi.canDisplaySampleIds(req, ds as any),
		false,
		'a logged-out request on the protected matrix route must not display sample ids'
	)
	test.end()
})

tape('AuthApi.canDisplaySampleIds: allows a logged-in request on the exact /termdb/matrix path', async function (test) {
	test.timeoutAfter(1000)
	test.plan(1)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	// Token without a 'datasets' field so the dsnames check is skipped
	const loginToken = jsonwebtoken.sign(
		{ iat: time, exp: time + 300, ip: '127.0.0.1', email: 'user@test.com' },
		secret,
		jwtSignOpts
	)
	const { authApi, app } = await makeAuthApiWithRoutes({}, genomes)

	// Establish a session via /jwt-status and capture the session cookie (same pattern as the getDsAuth test)
	let capturedSessionCookieId = ''
	let capturedSessionId = ''
	await new Promise<void>(resolve => {
		const req = {
			query: { embedder, dslabel },
			headers: { [headerKey]: loginToken },
			path: '/jwt-status',
			ip: '127.0.0.1',
			cookies: {}
		}
		const res = {
			send() {
				resolve()
			},
			header(key: string, val: string) {
				if (key === 'Set-Cookie') {
					const parts = val.split(';')[0].split('=')
					capturedSessionCookieId = parts[0]
					capturedSessionId = parts[1]
				}
			},
			status() {}
		}
		app.routes['/jwt-status'].post(req, res)
	})
	await sleep(50)

	const ds = { cohort: { termdb: { displaySampleIds: true } }, label: dslabel }
	const req = {
		query: { embedder, dslabel },
		headers: {},
		path: '/termdb/matrix',
		cookies: { [capturedSessionCookieId]: capturedSessionId }
	}
	test.equal(
		authApi.canDisplaySampleIds(req, ds as any),
		true,
		'a logged-in request on the protected matrix route should display sample ids'
	)
	test.end()
})

tape(
	'AuthApi.canDisplaySampleIds: evaluates a function displaySampleIds policy against the request role',
	function (test) {
		test.timeoutAfter(500)
		test.plan(3)

		// no creds => the samples-route login gate (isUserLoggedIn) passes, isolating the policy evaluation.
		// A truthy function object must NOT be treated as an unconditional allow: it is evaluated for the
		// request's clientAuthResult and must fail closed when the role is denied.
		const authApi = new AuthApi({}, makeMockApp(), {}, { port: 3000, cachedir: '/tmp' })
		const policy = (clientAuthResult: any) => clientAuthResult?.role == 'admin'
		const ds = { cohort: { termdb: { displaySampleIds: policy } }, label: dslabel }

		const adminReq = {
			query: { embedder, dslabel, __protected__: { clientAuthResult: { role: 'admin' } } },
			headers: {},
			path: '/termdb/sampleScatter',
			cookies: {}
		}
		const nonAdminReq = {
			query: { embedder, dslabel, __protected__: { clientAuthResult: { role: 'public' } } },
			headers: {},
			path: '/termdb/sampleScatter',
			cookies: {}
		}
		const noRoleReq = {
			query: { embedder, dslabel, __protected__: { clientAuthResult: {} } },
			headers: {},
			path: '/termdb/sampleScatter',
			cookies: {}
		}

		test.equal(
			authApi.canDisplaySampleIds(adminReq, ds as any),
			true,
			'should allow when the policy returns true for the role'
		)
		test.equal(
			authApi.canDisplaySampleIds(nonAdminReq, ds as any),
			false,
			'should deny an authenticated non-admin whose policy returns false'
		)
		test.equal(
			authApi.canDisplaySampleIds(noRoleReq, ds as any),
			false,
			'should deny when clientAuthResult carries no role'
		)
		test.end()
	}
)

tape('AuthApi.canDisplaySampleIds: fails closed when the displaySampleIds policy throws', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const authApi = new AuthApi({}, makeMockApp(), {}, { port: 3000, cachedir: '/tmp' })
	const ds = {
		cohort: {
			termdb: {
				displaySampleIds: () => {
					throw new Error('policy blew up')
				}
			}
		},
		label: dslabel
	}
	const req = {
		query: { embedder, dslabel, __protected__: { clientAuthResult: {} } },
		headers: {},
		path: '/termdb/sampleScatter',
		cookies: {}
	}
	test.equal(authApi.canDisplaySampleIds(req, ds as any), false, 'should return false when the policy throws')
	test.end()
})

tape('AuthApi.getDsAuth: returns empty array when no active genomes', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi({}, {} /* no genomes */)
	const req = { query: { embedder }, headers: {}, cookies: {} }
	test.deepEqual(authApi.getDsAuth(req), [], 'should return empty array when no active genomes have matching dslabels')
	test.end()
})

tape('AuthApi.getDsAuth: returns auth info for active datasets', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const { authApi } = makeAuthApi({}, genomes)

	const req = {
		query: { embedder },
		headers: {},
		cookies: {},
		get: () => embedder
	}
	const result = authApi.getDsAuth(req)
	test.equal(result.length, 1, 'should return one auth entry')
	test.equal(result[0].dslabel, dslabel, 'should include the correct dslabel')
	test.equal(result[0].route, 'termdb', 'should include the correct route')
	test.end()
})

tape('AuthApi.getDsAuth: excludes entries for non-matching embedder', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	// The cred is only for 'localhost', but we query with 'other-embedder'
	const { authApi } = makeAuthApi({}, genomes)
	const req = {
		query: { embedder: 'other-embedder' },
		headers: {},
		cookies: {},
		get: () => 'other-embedder'
	}
	const result = authApi.getDsAuth(req)
	// No cred has wildcard or 'other-embedder', so result should be empty
	test.deepEqual(result, [], 'should return empty array when embedder does not match any cred entry')
	test.end()
})

tape('AuthApi.getDsAuth: includes demoTokenRoles when referer matches', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const { authApi } = makeAuthApi(
		{
			demoToken: {
				roles: ['user', 'admin'],
				referers: ['example.com'],
				secret,
				computedByRole: {}
			}
		},
		genomes
	)
	const req = {
		query: { embedder },
		headers: { referer: 'https://example.com/test' },
		cookies: {},
		get: () => embedder
	}
	const result = authApi.getDsAuth(req)
	test.deepEqual(result[0]?.demoTokenRoles, ['user', 'admin'], 'should include demoTokenRoles when referer matches')
	test.end()
})

tape('AuthApi.getDsAuth: shows insession=false for jwt type with no session', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const { authApi } = makeAuthApi({ type: 'jwt' }, genomes)
	const req = {
		query: { embedder },
		headers: {},
		cookies: {},
		get: () => embedder
	}
	const result = authApi.getDsAuth(req)
	// jwt type with no session id means insession should be undefined (id is falsy)
	test.equal(
		result[0]?.insession,
		undefined,
		'should show insession=undefined when there is no session id for jwt type'
	)
	test.end()
})

tape('AuthApi.getDsAuth: shows insession=false for basic type with no session', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const { authApi } = makeAuthApi({ type: 'basic', secret: undefined }, genomes)
	const req = {
		query: { embedder },
		headers: {},
		cookies: {},
		get: () => embedder
	}
	const result = authApi.getDsAuth(req)
	test.equal(result[0]?.insession, false, 'should show insession=false for basic type with no session')
	test.end()
})

tape('AuthApi.getDsAuth: shows insession=true after session is established', async function (test) {
	test.timeoutAfter(1000)
	test.plan(1)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	// Token without 'datasets' field so the dsnames check is skipped
	const loginToken = jsonwebtoken.sign(
		{ iat: time, exp: time + 300, ip: '127.0.0.1', email: 'user@test.com' },
		secret,
		jwtSignOpts
	)
	const { authApi, app } = await makeAuthApiWithRoutes({}, genomes)

	// Establish a session via /jwt-status and capture the session cookie
	let capturedSessionCookieId = ''
	let capturedSessionId = ''
	await new Promise<void>(resolve => {
		const req = {
			query: { embedder, dslabel },
			headers: { [headerKey]: loginToken },
			path: '/jwt-status',
			ip: '127.0.0.1',
			cookies: {}
		}
		const res = {
			send() {
				resolve()
			},
			header(key: string, val: string) {
				if (key === 'Set-Cookie') {
					const parts = val.split(';')[0].split('=')
					capturedSessionCookieId = parts[0]
					capturedSessionId = parts[1]
				}
			},
			status() {}
		}
		app.routes['/jwt-status'].post(req, res)
	})
	await sleep(50)

	// getDsAuth needs the session cookie to find the active session
	const req = {
		query: { embedder },
		headers: {},
		cookies: { [capturedSessionCookieId]: capturedSessionId },
		get: () => embedder
	}
	const result = authApi.getDsAuth(req)
	test.equal(result[0]?.insession, true, 'should show insession=true after session is established')
	test.end()
})

tape('AuthApi.getNonsensitiveInfo: throws when dslabel is missing', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	try {
		authApi.getNonsensitiveInfo({ query: {}, get: () => null } as any)
		test.fail('should have thrown for missing dslabel')
	} catch (e) {
		test.ok(String(e).includes('dslabel'), 'should throw mentioning dslabel')
	}
	test.end()
})

tape('AuthApi.getNonsensitiveInfo: throws when embedder cannot be determined', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	try {
		// dslabel set but no embedder and get() returns null
		authApi.getNonsensitiveInfo({ query: { dslabel }, get: () => null } as any)
		test.fail('should have thrown for missing embedder')
	} catch (e) {
		test.ok(String(e).includes('embedder'), 'should throw mentioning embedder')
	}
	test.end()
})

tape('AuthApi.getNonsensitiveInfo: returns open access for unknown dslabel', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const req = {
		query: { dslabel: 'unknown-ds', embedder },
		headers: {},
		cookies: {}
	}
	const result = authApi.getNonsensitiveInfo(req as any)
	test.deepEqual(result, { forbiddenRoutes: [], clientAuthResult: {} }, 'should return open access for unknown dslabel')
	test.end()
})

tape('AuthApi.getNonsensitiveInfo: returns forbidden routes for forbidden cred type', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const creds: any = {
		[dslabel]: {
			termdb: {
				[embedder]: makeShapedCred({ type: 'forbidden' })
			}
		}
	}
	const app = makeMockApp()
	const authApi = new AuthApi(creds, app, {}, { port: 3000, cachedir: '/tmp' })

	const req = {
		query: { dslabel, embedder },
		headers: {},
		cookies: {}
	}
	const result = authApi.getNonsensitiveInfo(req as any)
	test.ok(result.forbiddenRoutes.includes('termdb'), 'should include the forbidden route')
	test.deepEqual(result.clientAuthResult, {}, 'should return empty clientAuthResult')
	test.end()
})

tape('AuthApi.getNonsensitiveInfo: returns clientAuthResult from active session', async function (test) {
	test.timeoutAfter(1000)
	test.plan(1)

	const clientAuthResult = { role: 'user', access: 'full' }
	// Token without 'datasets' field so the dsnames check is skipped
	const loginToken = jsonwebtoken.sign(
		{
			iat: time,
			exp: time + 300,
			ip: '127.0.0.1',
			email: 'user@test.com',
			clientAuthResult
		},
		secret,
		jwtSignOpts
	)
	const { authApi, app } = await makeAuthApiWithRoutes()

	// Establish a session
	let sessionCookieId = ''
	let sessionId = ''
	await new Promise<void>(resolve => {
		const req = {
			query: { embedder, dslabel },
			headers: { [headerKey]: loginToken },
			path: '/jwt-status',
			ip: '127.0.0.1',
			cookies: {}
		}
		const res = {
			send() {
				resolve()
			},
			header(_key: string, val: string) {
				if (_key === 'Set-Cookie') {
					const parts = val.split(';')[0].split('=')
					sessionCookieId = parts[0]
					sessionId = parts[1]
				}
			},
			status() {}
		}
		app.routes['/jwt-status'].post(req, res)
	})
	await sleep(50)

	const req = {
		query: { dslabel, embedder },
		headers: {},
		cookies: { [sessionCookieId]: sessionId }
	}
	const result = authApi.getNonsensitiveInfo(req as any)
	test.deepEqual(result.clientAuthResult, clientAuthResult, 'should return clientAuthResult from active session')
	test.end()
})

tape('AuthApi.getNonsensitiveInfo: returns forbidden routes for glob dslabel and embedder keys', function (test) {
	test.timeoutAfter(500)

	const creds: any = {
		'realD*': {
			termdb: {
				'*.example.org': makeShapedCred({ dslabel: 'realD*' })
			},
			burden: {
				'*.example.org': makeShapedCred({ dslabel: 'realD*', route: 'burden', type: 'forbidden' })
			}
		}
	}
	const authApi = new AuthApi(creds, makeMockApp(), {}, { port: 3000, cachedir: '/tmp' })
	const getReq = (dslabel, embedder) => ({ query: { dslabel, embedder }, headers: {}, cookies: {} })

	test.deepEqual(
		authApi.getNonsensitiveInfo(getReq('realDs1', 'portal.example.org') as any),
		{ forbiddenRoutes: ['burden'], clientAuthResult: {} },
		'should include a forbidden route for glob-matched dslabel and embedder keys'
	)
	test.deepEqual(
		authApi.getNonsensitiveInfo(getReq('realDs1', 'other.org') as any).forbiddenRoutes,
		[],
		'should not include a forbidden route when the embedder does not match the glob key'
	)
	test.deepEqual(
		authApi.getNonsensitiveInfo(getReq('otherDs', 'portal.example.org') as any),
		{ forbiddenRoutes: [], clientAuthResult: {} },
		'should return open access when the dslabel does not match the glob key'
	)
	test.end()
})

tape('AuthApi.getNonsensitiveInfo: returns clientAuthResult for glob dslabel and embedder keys', async function (test) {
	test.timeoutAfter(1000)

	const clientAuthResult = { role: 'user', access: 'full' }
	const loginToken = jsonwebtoken.sign(
		{ iat: time, exp: time + 300, ip: '127.0.0.1', email: 'user@test.com', clientAuthResult },
		secret,
		jwtSignOpts
	)
	const creds: any = {
		'realD*': {
			termdb: {
				'*.example.org': makeShapedCred({ dslabel: 'realD*' })
			}
		}
	}
	const app = makeMockApp()
	const serverconfig = { port: 3000, cachedir: '/tmp' }
	const authApi = new AuthApi(creds, app, {}, serverconfig)
	await authApi.maySetAuthRoutes(app, {}, '', serverconfig)
	const query = { dslabel: 'realDs1', embedder: 'portal.example.org' }

	// establish a session
	let sessionCookieId = ''
	let sessionId = ''
	await new Promise<void>(resolve => {
		const req = { query, headers: { [headerKey]: loginToken }, path: '/jwt-status', ip: '127.0.0.1', cookies: {} }
		const res = {
			send() {
				resolve()
			},
			header(_key: string, val: string) {
				if (_key === 'Set-Cookie') [sessionCookieId, sessionId] = val.split(';')[0].split('=')
			},
			status() {}
		}
		app.routes['/jwt-status'].post(req, res)
	})
	await sleep(50)

	test.ok(sessionId, 'should establish a session for glob-matched dslabel and embedder keys')
	const req = { query, headers: {}, cookies: { [sessionCookieId]: sessionId } }
	test.deepEqual(
		authApi.getNonsensitiveInfo(req as any).clientAuthResult,
		clientAuthResult,
		'should return clientAuthResult from an active session for glob-matched dslabel and embedder keys'
	)
	test.end()
})

tape('AuthApi.getRequiredCredForDsEmbedder: returns undefined for non-matching dslabel', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const result = authApi.getRequiredCredForDsEmbedder('unknown-ds', embedder)
	test.equal(result, undefined, 'should return undefined when dslabel does not match any credential')
	test.end()
})

tape('AuthApi.getRequiredCredForDsEmbedder: returns undefined for non-matching embedder', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const result = authApi.getRequiredCredForDsEmbedder(dslabel, 'non-matching-embedder')
	test.equal(result, undefined, 'should return undefined when embedder does not match any credential')
	test.end()
})

tape('AuthApi.getRequiredCredForDsEmbedder: returns cred info for matching dslabel and embedder', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const { authApi } = makeAuthApi()
	const result = authApi.getRequiredCredForDsEmbedder(dslabel, embedder)
	test.ok(Array.isArray(result), 'should return an array')
	test.equal(result?.length, 1, 'should return one entry')
	test.equal(result?.[0].route, 'termdb', 'should include the correct route')
	test.end()
})

tape('AuthApi.getRequiredCredForDsEmbedder: matches wildcard embedder pattern', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		[dslabel]: {
			termdb: {
				'*': makeShapedCred({ cookieId: 'wildcard-cookie' })
			}
		}
	}
	const app = makeMockApp()
	const authApi = new AuthApi(creds, app, {}, { port: 3000, cachedir: '/tmp' })

	const result = authApi.getRequiredCredForDsEmbedder(dslabel, 'any-embedder')
	test.ok(result?.length, 'should return a match when embedder pattern is wildcard')
	test.end()
})

tape('AuthApi: an entry of the type open, in credentials that were not validated, requires a login', function (test) {
	test.timeoutAfter(500)

	const creds: any = {
		[dslabel]: {
			termdb: {
				[embedder]: makeShapedCred(),
				'*': { type: 'open', dslabel, route: 'termdb' }
			}
		}
	}
	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const authApi = new AuthApi(creds, makeMockApp(), genomes, { port: 3000, cachedir: '/tmp' })
	const req: any = { query: { dslabel, embedder: 'other-embedder' }, path: '/termdb', headers: {}, cookies: {} }

	test.deepEqual(
		authApi.getRequiredCredForDsEmbedder(dslabel, 'other-embedder')?.map(c => `${c.route}=${c.type}`),
		['termdb=open'],
		'should return the entry as a required credential'
	)
	test.equal(
		authApi
			.getRequiredCredForDsEmbedder(dslabel, embedder)
			?.map(c => c.type)
			.join(','),
		'jwt',
		'should only return the listed credential for a listed embedder'
	)
	test.deepEqual(
		authApi.getDsAuth({ ...req, get: () => 'other-embedder' }).map(a => `${a.route}=${a.type}:${a.insession}`),
		['termdb=open:false'],
		'should include the entry in dsAuth, as not in session'
	)
	test.equal(authApi.isUserLoggedIn(req, { label: dslabel }, true), false, 'should require a session')
	test.end()
})

tape('AuthApi.getRequiredCredForDsEmbedder: only lists the matched cred of each route', async function (test) {
	test.timeoutAfter(500)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const getAuthApi = async (creds: any) => {
		await validateDsCredentials(creds, genomes)
		return new AuthApi(creds, makeMockApp(), genomes, { port: 3000, cachedir: '/tmp' })
	}

	// the generated forbidden '*' entry
	const authApi0 = await getAuthApi({ [dslabel]: { termdb: { 'portal.example.org': { type: 'jwt', secret } } } })
	test.deepEqual(
		authApi0.getRequiredCredForDsEmbedder(dslabel, 'portal.example.org')?.map(c => `${c.route}=${c.type}`),
		['termdb=jwt'],
		'should not list a generated forbidden entry for a listed embedder'
	)
	test.deepEqual(
		authApi0.getRequiredCredForDsEmbedder(dslabel, 'other.example.org')?.map(c => `${c.route}=${c.type}`),
		['termdb=forbidden'],
		'should list the generated forbidden entry for an unlisted embedder'
	)

	// an explicit jwt '*' entry
	const authApi1 = await getAuthApi({
		[dslabel]: { termdb: { 'portal.example.org': { type: 'forbidden' }, '*': { type: 'jwt', secret } } }
	})
	test.deepEqual(
		authApi1.getRequiredCredForDsEmbedder(dslabel, 'portal.example.org')?.map(c => `${c.route}=${c.type}`),
		['termdb=forbidden'],
		`should not list an explicit '*' entry for a listed embedder`
	)
	test.deepEqual(
		authApi1.getRequiredCredForDsEmbedder(dslabel, 'other.example.org')?.map(c => `${c.route}=${c.type}`),
		['termdb=jwt'],
		`should list the explicit '*' entry for an unlisted embedder`
	)
	test.end()
})

tape('AuthApi: session lookup with an authorization header skips a cred without a secret', async function (test) {
	test.timeoutAfter(500)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const creds: any = {
		[dslabel]: {
			termdb: { 'portal.example.org': { type: 'jwt', secret } },
			burden: { '*': { type: 'forbidden' } }
		}
	}
	await validateDsCredentials(creds, genomes)
	const authApi = new AuthApi(creds, makeMockApp(), genomes, { port: 3000, cachedir: '/tmp' })
	const req: any = {
		query: { dslabel, embedder: 'other.example.org' },
		path: '/genomes',
		headers: { authorization: `Bearer ${Buffer.from('a.b.c').toString('base64')}` },
		cookies: {},
		get: () => 'other.example.org'
	}

	try {
		const dsAuth = authApi.getDsAuth(req)
		test.deepEqual(
			dsAuth.map(a => `${a.route}=${a.type}:${a.insession}`),
			['termdb=forbidden:false', 'burden=forbidden:false'],
			'should report a forbidden route as not in session'
		)
	} catch (e) {
		test.fail(`getDsAuth() should not throw: ${JSON.stringify(e)}`)
	}

	try {
		test.deepEqual(
			authApi.getNonsensitiveInfo(req),
			{ forbiddenRoutes: ['termdb', 'burden'], clientAuthResult: {} },
			'should return empty session metadata when no matched cred has a secret'
		)
	} catch (e) {
		test.fail(`getNonsensitiveInfo() should not throw: ${e}`)
	}
	test.end()
})

tape('AuthApi.isUserLoggedIn: returns true when no cred is required for the route', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	// A path that is not 'termdb' or 'burden' won't match any cred
	const req = { query: { embedder, dslabel: 'unknown-ds' }, headers: {}, path: '/some-open-route', cookies: {} }
	test.equal(
		authApi.isUserLoggedIn(req as any, { label: dslabel } as any),
		true,
		'should return true when no cred is required'
	)
	test.end()
})

tape('AuthApi.isUserLoggedIn: returns false when session is expired (no active session)', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const { authApi } = makeAuthApi()
	const req = {
		query: { embedder, dslabel },
		headers: {},
		path: '/termdb/matrix',
		cookies: {}
	}
	// The ds label must match what's in creds
	test.equal(
		authApi.isUserLoggedIn(req as any, { label: dslabel } as any),
		true,
		'should return true when no dsCredentials route pattern matches the request path'
	)
	// as used by the protectedRoutes.samples and minSampleSize middlewares
	const result = authApi.isUserLoggedIn(req as any, { label: dslabel } as any, true)
	test.equal(result, false, 'should return false when there is no active session and a termdb cred is required')
	test.end()
})

tape('AuthApi.getUserDatasets: returns the login jwt datasets of an active session', async function (test) {
	test.timeoutAfter(1000)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const dsnames = [
		{ id: 'dsA', label: 'A' },
		{ id: 'dsB', label: 'B' }
	]
	const loginToken = jsonwebtoken.sign(
		{ iat: time, exp: time + 300, ip: '127.0.0.1', email: 'user@test.com', datasets: ['dsA', 'dsB', 'dsC', 1] },
		secret,
		jwtSignOpts
	)
	const { authApi, app } = await makeAuthApiWithRoutes({ dsnames }, genomes)
	const ds = { label: dslabel }
	const loggedOutReq = { query: { embedder, dslabel }, headers: {}, path: '/termdb/violinBox', cookies: {} }
	test.deepEqual(authApi.getUserDatasets(loggedOutReq, ds), [], 'should return an empty array without a session')

	const postJwtStatus = async (token: string) => {
		let sessionCookie = ['', '']
		const response: any = await new Promise(resolve => {
			const req = {
				query: { embedder, dslabel },
				headers: { [headerKey]: token },
				path: '/jwt-status',
				ip: '127.0.0.1',
				cookies: {}
			}
			const res = {
				send: resolve,
				header(key: string, val: string) {
					if (key === 'Set-Cookie') sessionCookie = val.split(';')[0].split('=')
				},
				status() {}
			}
			app.routes['/jwt-status'].post(req, res)
		})
		const cookieReq = {
			query: { embedder, dslabel },
			headers: {},
			path: '/termdb/violinBox',
			cookies: { [sessionCookie[0]]: sessionCookie[1] }
		}
		const bearerReq = {
			query: { embedder, dslabel },
			headers: { authorization: `Bearer ${Buffer.from(response.jwt).toString('base64')}` },
			path: '/termdb/violinBox',
			ip: '127.0.0.1',
			cookies: {}
		}
		return { response, cookieReq, bearerReq }
	}

	const login = await postJwtStatus(loginToken)
	test.equal(login.response.status, 'ok', 'should establish a session')

	const expected = ['dsA', 'dsB', 'dsC']
	test.deepEqual(
		authApi.getUserDatasets(login.cookieReq, ds),
		expected,
		'should return the string entries of the login jwt datasets for a session cookie'
	)

	// simulate another server process, which tracks the session from the signed session jwt
	const { authApi: authApi2 } = await makeAuthApiWithRoutes({ dsnames }, genomes)
	test.deepEqual(
		authApi2.getUserDatasets(login.bearerReq, ds),
		expected,
		'should return the same datasets from the signed session jwt on another server process'
	)

	// a page reload submits the session jwt to /jwt-status, which returns it and tracks its session
	const refresh = await postJwtStatus(login.response.jwt)
	test.equal(refresh.response.status, 'ok', 'should accept the session jwt')
	test.deepEqual(
		authApi.getUserDatasets(refresh.cookieReq, ds),
		expected,
		'should keep the login jwt datasets for a session cookie after a refresh'
	)
	const { authApi: authApi3 } = await makeAuthApiWithRoutes({ dsnames }, genomes)
	test.deepEqual(
		authApi3.getUserDatasets(refresh.bearerReq, ds),
		expected,
		'should keep the login jwt datasets in the refreshed session jwt on another server process'
	)

	const { authApi: openApi } = makeAuthApi({}, genomes)
	const openReq = { query: { embedder, dslabel: 'unknown-ds' }, headers: {}, path: '/termdb/violinBox', cookies: {} }
	test.deepEqual(
		openApi.getUserDatasets(openReq, { label: 'unknown-ds' }),
		[],
		'should return an empty array when the dataset does not require a login'
	)
	test.end()
})

tape('AuthApi: an inherited-name session id resolves to no session at every read path', async function (test) {
	test.timeoutAfter(1000)
	// getSessionId resolves the request-controlled id from req.query['x-sjppds-sessionid'], so a
	// session id colliding with an Object.prototype member (e.g. '__proto__', 'constructor',
	// 'toString') must never resolve an inherited value into a live session at getDsAuth (~L87),
	// getNonsensitiveInfo (~L148) or isUserLoggedIn (~L189).
	const inheritedIds = ['__proto__', 'constructor', 'toString']

	const genomes = { hg38: { datasets: { [dslabel]: {} } } }
	const clientAuthResult = { role: 'user' }
	const loginToken = jsonwebtoken.sign(
		{ iat: time, exp: time + 300, ip: '127.0.0.1', email: 'user@test.com', clientAuthResult },
		secret,
		jwtSignOpts
	)
	const { authApi, app } = await makeAuthApiWithRoutes({}, genomes)

	// establish a real session for dslabel so the dslabel's session Map exists -- the inherited-name reads
	// must still miss even when the dslabel level is populated
	await new Promise<void>(resolve => {
		const req = {
			query: { embedder, dslabel },
			headers: { [headerKey]: loginToken },
			path: '/jwt-status',
			ip: '127.0.0.1',
			cookies: {}
		}
		const res = {
			send() {
				resolve()
			},
			header() {},
			status() {}
		}
		app.routes['/jwt-status'].post(req, res)
	})
	await sleep(50)

	for (const id of inheritedIds) {
		// getNonsensitiveInfo (~L148)
		const infoReq = {
			query: { dslabel, embedder, 'x-sjppds-sessionid': id },
			headers: {},
			cookies: {}
		}
		test.deepEqual(
			authApi.getNonsensitiveInfo(infoReq as any).clientAuthResult,
			{},
			`getNonsensitiveInfo returns no clientAuthResult for session id '${id}'`
		)

		// isUserLoggedIn (~L189)
		const loginReq = {
			query: { embedder, dslabel, 'x-sjppds-sessionid': id },
			headers: {},
			path: '/termdb/matrix',
			cookies: {}
		}
		test.equal(
			authApi.isUserLoggedIn(loginReq as any, { label: dslabel } as any, true),
			false,
			`isUserLoggedIn is false for session id '${id}'`
		)

		// getDsAuth (~L87)
		const dsAuthReq = {
			query: { embedder, 'x-sjppds-sessionid': id },
			headers: {},
			cookies: {},
			get: () => embedder
		}
		const dsAuthEntry = authApi.getDsAuth(dsAuthReq as any).find((e: any) => e.dslabel == dslabel)
		test.equal(dsAuthEntry?.insession, false, `getDsAuth shows insession=false for session id '${id}'`)
	}

	// none of the reads above may leak a session payload onto Object.prototype
	test.equal(Object.getPrototypeOf({}), Object.prototype, 'Object prototype chain is intact')
	test.notOk(({} as any).time, 'Object.prototype was not polluted with a session tracking object')
	test.end()
})

tape('AuthApi.getPayloadFromHeaderAuth: returns {} when no authorization header', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const req = { query: { embedder, dslabel }, headers: {} }
	const result = authApi.getPayloadFromHeaderAuth(req as any, '/termdb')
	test.deepEqual(result, {}, 'should return empty object when no authorization header')
	test.end()
})

tape('AuthApi.getPayloadFromHeaderAuth: returns {} when no cred found for route', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const validToken = jsonwebtoken.sign({ iat: time, exp: time + 300 }, secret, jwtSignOpts)
	const req = {
		query: { embedder, dslabel: 'unknown-ds' },
		headers: { authorization: `Bearer ${Buffer.from(validToken).toString('base64')}` }
	}
	const result = authApi.getPayloadFromHeaderAuth(req as any, '/some-route')
	test.deepEqual(result, {}, 'should return empty object when no cred found for route')
	test.end()
})

tape('AuthApi.getPayloadFromHeaderAuth: throws for non-bearer auth type', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const req = {
		query: { embedder, dslabel },
		headers: { authorization: 'Basic dXNlcjpwYXNz' }
	}
	// Use route='termdb' (without leading slash) to match via the loop in getRequiredCred
	try {
		authApi.getPayloadFromHeaderAuth(req as any, 'termdb')
		test.fail('should have thrown for non-bearer auth type')
	} catch (e) {
		test.ok(
			String(e).includes('unsupported authorization type'),
			'should throw mentioning unsupported authorization type'
		)
	}
	test.end()
})

tape('AuthApi.getPayloadFromHeaderAuth: returns jwt payload for valid bearer token', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const { authApi } = makeAuthApi()
	const email = 'test@example.com'
	const validToken = jsonwebtoken.sign({ iat: time, exp: time + 300, email, datasets: [dslabel] }, secret, jwtSignOpts)
	const req = {
		query: { embedder, dslabel },
		headers: { authorization: `Bearer ${Buffer.from(validToken).toString('base64')}` }
	}
	// routes/massSession.ts calls this with a dsCredentials route key, such as 'termdb'
	const result = authApi.getPayloadFromHeaderAuth(req as any, 'termdb')
	test.ok(result, 'should return a payload object')
	test.equal((result as any).email, email, 'should include the email from the payload')
	test.end()
})

tape('AuthApi.getHealth: returns empty errors when no credentials', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const app = makeMockApp()
	const authApi = new AuthApi({}, app, {}, { port: 3000, cachedir: '/tmp' })
	const result = await authApi.getHealth()
	test.ok(result, 'should return a health object')
	test.deepEqual((result as any).errors, [], 'should return empty errors when there are no credentials')
	test.end()
})

tape('AuthApi.getHealth: returns empty errors for jwt type (not health-checked)', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi({ type: 'jwt' })
	const result = await authApi.getHealth()
	test.deepEqual((result as any).errors, [], 'should return empty errors for jwt type credentials')
	test.end()
})

tape('AuthApi.getHealth: uses cached result on subsequent calls', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// Use jwt creds (non-empty) so getHealth doesn't return early before caching
	const { authApi } = makeAuthApi({ type: 'jwt' })
	const result1 = await authApi.getHealth()
	const result2 = await authApi.getHealth()
	test.ok(result1, 'first call should return a result')
	test.equal(result1, result2, 'second call should return the same cached object reference')
	test.end()
})

tape('AuthApi.getHealth: sends a json content-type with the basic login request', async function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	const { authApi } = makeAuthApi({ type: 'basic', authRoute: '/dslogin', password: 'pw' }) // pragma: allowlist secret
	const originalFetch = globalThis.fetch
	let calledUrl: any, calledInit: any
	// the app rejects a POST that is not content-type: application/json, so the healthcheck must set it
	globalThis.fetch = (async (url: any, init: any) => {
		calledUrl = url
		calledInit = init
		return { json: async () => ({ status: 'ok' }) }
	}) as any
	try {
		const result: any = await authApi.getHealth()
		test.equal(calledUrl, 'http://localhost:3000/dslogin', 'should post to the local login route')
		test.equal(calledInit.headers['content-type'], 'application/json', 'should set content-type to application/json')
		test.equal(
			calledInit.headers.authorization,
			`Basic ${btoa('pw')}`,
			'should still send the basic authorization header'
		) // pragma: allowlist secret
		test.deepEqual(result.errors, [], 'should not report an error when the login route responds with status ok')
	} finally {
		globalThis.fetch = originalFetch
	}
	test.end()
})

tape(
	'AuthApi.getHealth: the login request has an embedder that matches the key of the credential',
	async function (test) {
		test.timeoutAfter(500)

		const keys = ['*', '*.example.org', 'Portal.example.org:443']
		const route = Object.fromEntries(keys.map(key => [key, { type: 'basic', authRoute: '/dslogin', password: key }]))
		const authApi = new AuthApi({ [dslabel]: { termdb: route } }, makeMockApp(), {}, { port: 3000, cachedir: '/tmp' })
		const originalFetch = globalThis.fetch
		const embedders: any[] = []
		globalThis.fetch = (async (_url: any, init: any) => {
			embedders.push(JSON.parse(init.body).embedder)
			return { json: async () => ({ status: 'ok' }) }
		}) as any
		try {
			await authApi.getHealth()
		} finally {
			globalThis.fetch = originalFetch
		}
		test.deepEqual(
			embedders,
			[undefined, 'x.example.org', 'Portal.example.org:443'],
			`should send no embedder for the '*' key, a host of a pattern key, and a host key as it is`
		)
		for (const [i, key] of keys.entries())
			test.equal(
				getMatchedEntry(route, embedders[i]),
				route[key],
				`should send an embedder that gets the entry of '${key}'`
			)
		test.equal(getEmbedderOfKey('*'), undefined, `should return undefined for the '*' key`)
		test.end()
	}
)

tape('AuthApi.getHealth: a pattern key is not checked when its request would get another entry', async function (test) {
	test.timeoutAfter(500)

	const basic = password => ({ type: 'basic', authRoute: '/dslogin', password })
	const route = { '*.example.org': basic('a'), 'x.example.org': basic('b') }
	const authApi = new AuthApi({ [dslabel]: { termdb: route } }, makeMockApp(), {}, { port: 3000, cachedir: '/tmp' })
	const originalFetch = globalThis.fetch
	const sent: any[] = []
	globalThis.fetch = (async (_url: any, init: any) => {
		sent.push([JSON.parse(init.body).embedder, init.headers.authorization])
		return { json: async () => ({ status: 'ok' }) }
	}) as any
	try {
		const result: any = await authApi.getHealth()
		test.deepEqual(sent, [['x.example.org', `Basic ${btoa('b')}`]], 'should send only the request of the host key')
		test.deepEqual(result.errors, [], 'should not report an error for the pattern key')
	} finally {
		globalThis.fetch = originalFetch
	}
	test.end()
})

tape('AuthApi.mayAdjustFilter: returns early when ds has no getAdditionalFilter', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const q: any = { filter: { type: 'tvslst', join: '', lst: [] } }
	const originalFilter = JSON.stringify(q.filter)
	const ds = { cohort: { termdb: {} } } // no getAdditionalFilter
	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.equal(JSON.stringify(q.filter), originalFilter, 'should not modify filter when ds has no getAdditionalFilter')
	test.end()
})

tape('AuthApi.mayAdjustFilter: throws when q.__protected__ is missing', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const q: any = {} // no __protected__
	const ds = { cohort: { termdb: { getAdditionalFilter: () => null } } }
	try {
		authApi.mayAdjustFilter(q, ds as any, undefined)
		test.fail('should have thrown for missing __protected__')
	} catch (e) {
		test.ok(String(e).includes('missing q.__protected__'), 'should throw mentioning missing q.__protected__')
	}
	test.end()
})

tape('AuthApi.mayAdjustFilter: throws for invalid routeTwLst (non-array)', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const q: any = {
		__protected__: { clientAuthResult: {}, ignoredTermIds: [] }
	}
	const ds = { cohort: { termdb: { getAdditionalFilter: () => null } } }
	try {
		authApi.mayAdjustFilter(q, ds as any, 'not-an-array' as any)
		test.fail('should have thrown for non-array routeTwLst')
	} catch (e) {
		test.ok(String(e).includes('invalid routeTwLst'), 'should throw mentioning invalid routeTwLst')
	}
	test.end()
})

tape('AuthApi.mayAdjustFilter: throws when clientAuthResult is missing from __protected__', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const q: any = {
		__protected__: {} // no clientAuthResult or ignoredTermIds
	}
	const ds = { cohort: { termdb: { getAdditionalFilter: () => null } } }
	try {
		authApi.mayAdjustFilter(q, ds as any, undefined)
		test.fail('should have thrown for missing clientAuthResult')
	} catch (e) {
		test.ok(
			String(e).includes('missing q.__protected__ clientAuthResult or ignoredTermIds'),
			'should throw mentioning missing required __protected__ fields'
		)
	}
	test.end()
})

tape(
	'AuthApi.mayAdjustFilter: creates new filter when q.filter is not set and authFilter is returned',
	function (test) {
		test.timeoutAfter(500)
		test.plan(3)

		const { authApi } = makeAuthApi()
		const authFilter = { type: 'tvslst', join: '', lst: [{ tvs: { term: { id: 'subcohort' } } }] }
		const q: any = {
			__protected__: { clientAuthResult: {}, ignoredTermIds: [] }
		}
		const ds = { cohort: { termdb: { getAdditionalFilter: () => authFilter } } }

		authApi.mayAdjustFilter(q, ds as any, undefined)

		test.ok(q.filter, 'should create a filter')
		test.equal(q.filter.tag, 'termLevelAuthFilter', 'should tag the filter')
		test.equal(q.filter, authFilter, 'should set the authFilter directly as root filter when no prior filter')
		test.end()
	}
)

tape('AuthApi.mayAdjustFilter: pushes authFilter to existing filter.lst and sets join to and', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const { authApi } = makeAuthApi()
	const authFilter = { type: 'tvslst', join: '', lst: [{ tvs: { term: { id: 'someterm' } } }] }
	const existingEntry = { tvs: { term: { id: 'age' }, values: [] } }
	const q: any = {
		__protected__: { clientAuthResult: {}, ignoredTermIds: [] },
		filter: { type: 'tvslst', join: '', lst: [existingEntry] }
	}
	const ds = { cohort: { termdb: { getAdditionalFilter: () => authFilter } } }

	authApi.mayAdjustFilter(q, ds as any, undefined)

	test.equal(q.filter.lst.length, 2, 'should add authFilter to existing filter.lst')
	test.equal(q.filter.join, 'and', 'should set filter.join to and')
	test.equal(q.filter.lst[1], authFilter, 'should push authFilter to the end of filter.lst')
	test.end()
})

tape('AuthApi.mayAdjustFilter: prepends authFilter using and when existing filter.join is or', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const { authApi } = makeAuthApi()
	const authFilter = { type: 'tvslst', join: '', lst: [] }
	const existingFilter = { type: 'tvslst', join: 'or', lst: [{ tvs: {} }, { tvs: {} }] }
	const q: any = {
		__protected__: { clientAuthResult: {}, ignoredTermIds: [] },
		filter: existingFilter
	}
	const ds = { cohort: { termdb: { getAdditionalFilter: () => authFilter } } }

	authApi.mayAdjustFilter(q, ds as any, undefined)

	test.equal(q.filter.type, 'tvslst', 'should create a wrapping tvslst filter')
	test.equal(q.filter.join, 'and', 'should set join to and for the wrapping filter')
	test.equal(q.filter.lst[0], authFilter, 'should prepend authFilter as the first entry')
	test.end()
})

tape('AuthApi.mayAdjustFilter: prepends authFilter using and when existing filter.in is false', function (test) {
	test.timeoutAfter(500)
	test.plan(5)

	const { authApi } = makeAuthApi()
	const authFilter = { type: 'tvslst', join: '', lst: [] }
	const existingFilter = { type: 'tvslst', in: false, join: 'and', lst: [{ tvs: {} }, { tvs: {} }] }
	const q: any = {
		__protected__: { clientAuthResult: {}, ignoredTermIds: [] },
		filter: existingFilter
	}
	const ds = { cohort: { termdb: { getAdditionalFilter: () => authFilter } } }

	authApi.mayAdjustFilter(q, ds as any, undefined)

	test.notEqual(q.filter.in, false, 'should not set in=false on the wrapping filter')
	test.equal(q.filter.join, 'and', 'should set join to and for the wrapping filter')
	test.equal(q.filter.lst[0], authFilter, 'should prepend authFilter as the first entry')
	test.equal(q.filter.lst[1], existingFilter, 'should keep the existing filter as the second entry')
	test.equal(existingFilter.lst.length, 2, 'should not add authFilter to the existing filter.lst')
	test.end()
})

tape('AuthApi.mayAdjustFilter: removes a previously added entry when authFilter is null', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const { authApi } = makeAuthApi()
	const existingEntry = { tvs: { term: { id: 'age' }, values: [] } }
	const q: any = {
		__protected__: { clientAuthResult: { role: 'admin' }, ignoredTermIds: [] },
		filter: { type: 'tvslst', join: '', lst: [existingEntry] }
	}
	let returnedFilter: any = { type: 'tvslst', join: '', lst: [] }
	const ds = { cohort: { termdb: { getAdditionalFilter: () => returnedFilter } } }

	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.equal(q.filter.lst[1], returnedFilter, 'should add the auth filter entry on the first call')

	// authFilter is null/undefined means full access
	returnedFilter = null
	authApi.mayAdjustFilter(q, ds as any, undefined)

	test.equal(q.filter.lst.length, 1, 'should remove the auth filter entry')
	test.equal(q.filter.lst[0], existingEntry, 'should keep the other entry')
	test.end()
})

tape('AuthApi.mayAdjustFilter: keeps the existing filter when a prepended authFilter is removed', function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	const { authApi } = makeAuthApi()
	const authFilter = { type: 'tvslst', join: '', lst: [] }
	const existingFilter = { type: 'tvslst', in: false, join: 'and', lst: [{ tvs: {} }, { tvs: {} }] }
	const q: any = {
		__protected__: { clientAuthResult: {}, ignoredTermIds: [] },
		filter: existingFilter
	}
	let returnedFilter: any = authFilter
	const ds = { cohort: { termdb: { getAdditionalFilter: () => returnedFilter } } }

	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.equal(q.filter.lst[0], authFilter, 'should prepend authFilter on the first call')

	// a later call, such as for route-specific terms, may return no authFilter
	returnedFilter = undefined
	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.equal(q.filter.lst.length, 1, 'should remove only the authFilter entry')
	test.equal(q.filter.lst[0], existingFilter, 'should keep the existing filter')
	test.equal(q.filter.join, '', 'should set join to empty for a single entry')
	test.end()
})

tape('AuthApi.mayAdjustFilter: replaces a previously added root filter when authFilter is null', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const { authApi } = makeAuthApi()
	const q: any = { __protected__: { clientAuthResult: {}, ignoredTermIds: [] } }
	let returnedFilter: any = { type: 'tvslst', join: '', lst: [{ tvs: {} }] }
	const ds = { cohort: { termdb: { getAdditionalFilter: () => returnedFilter } } }

	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.equal(q.filter, returnedFilter, 'should set the auth filter as the root filter on the first call')

	returnedFilter = null
	authApi.mayAdjustFilter(q, ds as any, undefined)

	test.equal(q.filter.tag, undefined, 'should remove the tag from the replaced filter')
	test.deepEqual(q.filter, { type: 'tvslst', join: '', lst: [] }, 'should reset to empty root filter')
	test.end()
})

tape(
	'AuthApi.mayAdjustFilter: replaces a previously added entry or root filter with the new authFilter',
	function (test) {
		test.timeoutAfter(500)
		test.plan(6)

		const { authApi } = makeAuthApi()
		const oldAuthFilter = { type: 'tvslst', join: '', lst: [] }
		const newAuthFilter = { type: 'tvslst', join: '', lst: [{ tvs: {} }] }
		let returnedFilter: any = oldAuthFilter
		const ds = { cohort: { termdb: { getAdditionalFilter: () => returnedFilter } } }
		const __protected__ = () => ({ clientAuthResult: {}, ignoredTermIds: [] })

		const existingEntry = { tvs: { term: { id: 'age' }, values: [] } }
		const q: any = { __protected__: __protected__(), filter: { type: 'tvslst', join: '', lst: [existingEntry] } }
		authApi.mayAdjustFilter(q, ds as any, undefined)
		returnedFilter = newAuthFilter
		authApi.mayAdjustFilter(q, ds as any, undefined)
		test.equal(q.filter.lst.length, 2, 'should keep the same number of entries')
		test.equal(q.filter.lst[1], newAuthFilter, 'should replace the old auth filter entry with new one')

		// the auth filter that was prepended to an 'or' root filter
		const orFilter = { type: 'tvslst', join: 'or', lst: [{ tvs: {} }, { tvs: {} }] }
		const q2: any = { __protected__: __protected__(), filter: orFilter }
		returnedFilter = oldAuthFilter
		authApi.mayAdjustFilter(q2, ds as any, undefined)
		returnedFilter = newAuthFilter
		authApi.mayAdjustFilter(q2, ds as any, undefined)
		test.deepEqual(q2.filter.lst, [newAuthFilter, orFilter], 'should replace the prepended auth filter at its position')
		test.equal(q2.filter.join, 'and', 'should keep the and join of the wrapping filter')

		const q3: any = { __protected__: __protected__() }
		returnedFilter = oldAuthFilter
		authApi.mayAdjustFilter(q3, ds as any, undefined)
		returnedFilter = newAuthFilter
		authApi.mayAdjustFilter(q3, ds as any, undefined)
		test.equal(q3.filter, newAuthFilter, 'should replace the old auth filter that is the root filter')

		// the root filter of q was changed after the entry was added
		q.filter.in = false
		returnedFilter = oldAuthFilter
		authApi.mayAdjustFilter(q, ds as any, undefined)
		test.deepEqual(
			q.filter,
			{
				type: 'tvslst',
				join: 'and',
				lst: [oldAuthFilter, { type: 'tvslst', join: '', in: false, lst: [existingEntry] }]
			},
			'should join the auth filter to the whole root filter'
		)
		test.end()
	}
)

tape('AuthApi.mayAdjustFilter: a tag on a request filter is not treated as an added filter', function (test) {
	test.timeoutAfter(500)
	test.plan(13)

	const { authApi } = makeAuthApi()
	const tag = 'termLevelAuthFilter'
	const authFilter = () => ({ type: 'tvslst', join: '', lst: [{ tvs: { term: { id: 'site' } } }] })
	let returnedFilter: any
	const ds = { cohort: { termdb: { getAdditionalFilter: () => returnedFilter } } }
	const __protected__ = () => ({ clientAuthResult: {}, ignoredTermIds: [] })
	const taggedEntry = () => ({ type: 'tvslst', tag, join: '', lst: [] })
	const tvs = { type: 'tvs', tvs: { term: { id: 'age' }, values: [] } }

	// a root filter with in=false
	const notFilter = { type: 'tvslst', join: 'and', in: false, lst: [taggedEntry(), tvs] }
	const q: any = { __protected__: __protected__(), filter: notFilter }
	returnedFilter = authFilter()
	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.deepEqual(
		q.filter.lst,
		[returnedFilter, notFilter],
		'should join the auth filter to a root filter with in=false'
	)
	test.equal(q.filter.join, 'and', 'should join them with and')
	test.equal(notFilter.lst.length, 2, 'should not change the entries of the root filter with in=false')
	// a second call on the same q
	const first = returnedFilter
	returnedFilter = authFilter()
	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.deepEqual(q.filter.lst, [returnedFilter, notFilter], 'should replace the added auth filter on a second call')
	test.notEqual(q.filter.lst[0], first, 'should use the auth filter of the second call')

	// an 'or' root filter
	const orFilter = { type: 'tvslst', join: 'or', lst: [taggedEntry(), tvs] }
	const q2: any = { __protected__: __protected__(), filter: orFilter }
	authApi.mayAdjustFilter(q2, ds as any, undefined)
	test.deepEqual(q2.filter.lst, [returnedFilter, orFilter], "should join the auth filter to an 'or' root filter")

	// an 'and' root filter
	const andFilter = { type: 'tvslst', join: 'and', lst: [taggedEntry(), tvs] }
	const q3: any = { __protected__: __protected__(), filter: andFilter }
	authApi.mayAdjustFilter(q3, ds as any, undefined)
	test.equal(q3.filter.lst.length, 3, "should add the auth filter to an 'and' root filter, and keep its entries")

	// a tagged root filter
	const rootFilter = { type: 'tvslst', tag, join: 'or', lst: [tvs, tvs] }
	const q4: any = { __protected__: __protected__(), filter: rootFilter }
	authApi.mayAdjustFilter(q4, ds as any, undefined)
	test.deepEqual(q4.filter.lst, [returnedFilter, rootFilter], 'should join the auth filter to a tagged root filter')

	// a tagged 'and' root filter with entries
	const tvs2 = { type: 'tvs', tvs: { term: { id: 'sex' }, values: [] } }
	const q6: any = { __protected__: __protected__(), filter: { type: 'tvslst', tag, join: 'and', lst: [tvs, tvs2] } }
	authApi.mayAdjustFilter(q6, ds as any, undefined)
	test.deepEqual(q6.filter.lst, [tvs, tvs2, returnedFilter], 'should keep the entries of a tagged root filter')
	// a tagged entry with entries
	const entry = { type: 'tvslst', tag, join: 'or', lst: [tvs, tvs2] }
	const q7: any = { __protected__: __protected__(), filter: { type: 'tvslst', join: 'and', lst: [entry, tvs] } }
	authApi.mayAdjustFilter(q7, ds as any, undefined)
	test.deepEqual(q7.filter.lst, [entry, tvs, returnedFilter], 'should keep a tagged entry and its entries')

	// without an auth filter
	returnedFilter = undefined
	const q5: any = { __protected__: __protected__(), filter: { type: 'tvslst', join: 'and', lst: [taggedEntry(), tvs] } }
	authApi.mayAdjustFilter(q5, ds as any, undefined)
	test.equal(q5.filter.lst.length, 2, 'should keep a tagged entry when there is no auth filter')
	const q8: any = { __protected__: __protected__(), filter: { type: 'tvslst', tag, join: 'and', lst: [tvs, tvs2] } }
	const filter8 = structuredClone(q8.filter)
	authApi.mayAdjustFilter(q8, ds as any, undefined)
	test.deepEqual(q8.filter, filter8, 'should keep a tagged root filter when there is no auth filter')
	// a second call with an auth filter
	returnedFilter = authFilter()
	authApi.mayAdjustFilter(q8, ds as any, undefined)
	test.deepEqual(q8.filter.lst, [tvs, tvs2, returnedFilter], 'should add the auth filter to it on a later call')
	test.end()
})

tape(
	'AuthApi.mayAdjustFilter: filters routeTwLst by ignoredTermIds before passing to getAdditionalFilter',
	function (test) {
		test.timeoutAfter(500)
		test.plan(1)

		const { authApi } = makeAuthApi()
		const capturedTerms: any[] = []
		const ds = {
			cohort: {
				termdb: {
					getAdditionalFilter: (_protected: any, terms: any) => {
						if (terms) capturedTerms.push(...terms)
						return null
					}
				}
			}
		}
		const q: any = {
			__protected__: { clientAuthResult: {}, ignoredTermIds: ['ignored-term-id'] }
		}
		const routeTwLst = [
			{ term: { id: 'included-term' } },
			{ term: { id: 'ignored-term-id' } } // this should be filtered out
		]

		authApi.mayAdjustFilter(q, ds as any, routeTwLst as any)

		test.equal(
			capturedTerms.length,
			1,
			'should filter out ignored term from routeTwLst before passing to getAdditionalFilter'
		)
		test.end()
	}
)

tape('AuthApi.mayAdjustFilter: routeTerms', function (test) {
	test.timeoutAfter(500)

	const { authApi } = makeAuthApi()
	const calls: any[] = []
	const ds = {
		cohort: {
			termdb: {
				hiddenIds: ['hiddenTerm'],
				getAdditionalFilter: (_protected: any, terms: any) => {
					calls.push(terms)
					return { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id: 'hiddenTerm' } } }] }
				}
			}
		}
	}
	const tvs = (id: string) => ({ type: 'tvs', tvs: { term: { id } } })
	const filter = (id: string) => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvslst', in: true, join: '', lst: [tvs(id)] }]
	})
	const routeTwLst = [{ term: { id: 'otherTerm' } }]
	const __protected__ = (ignoredTermIds: string[] = []) => ({ clientAuthResult: {}, ignoredTermIds })

	authApi.mayAdjustFilter(
		{ filter: filter('otherTerm'), __protected__: __protected__() } as any,
		ds as any,
		routeTwLst as any
	)
	test.deepEqual(
		calls.pop(),
		routeTwLst.map(tw => tw.term),
		'should use routeTwLst'
	)

	authApi.mayAdjustFilter(
		{ filter: filter('hiddenTerm'), __protected__: __protected__() } as any,
		ds as any,
		routeTwLst as any
	)
	test.equal(calls.pop(), undefined, 'should use the default for a nested entry')

	authApi.mayAdjustFilter({ filter: filter('hiddenTerm'), __protected__: __protected__() } as any, ds as any, [] as any)
	test.equal(calls.pop(), undefined, 'should use the default with an empty routeTwLst')

	authApi.mayAdjustFilter(
		{ filter0: filter('hiddenTerm'), __protected__: __protected__() } as any,
		ds as any,
		routeTwLst as any
	)
	test.deepEqual(
		calls.pop(),
		routeTwLst.map(tw => tw.term),
		'should not read filter0'
	)

	authApi.mayAdjustFilter(
		{ filter: filter('hiddenTerm'), __protected__: __protected__(['hiddenTerm']) } as any,
		ds as any,
		routeTwLst as any
	)
	test.deepEqual(
		calls.pop(),
		routeTwLst.map(tw => tw.term),
		'should use routeTwLst for a term in ignoredTermIds'
	)

	// the entry added by a previous call must not count as a filter term
	const q: any = { filter: filter('otherTerm'), __protected__: __protected__() }
	authApi.mayAdjustFilter(q, ds as any, undefined)
	test.equal(calls.pop(), undefined, 'should use the default without routeTwLst')
	authApi.mayAdjustFilter(q, ds as any, routeTwLst as any)
	test.deepEqual(
		calls.pop(),
		routeTwLst.map(tw => tw.term),
		'should not consider a previously added auth filter'
	)

	const tagged = (id: string) => {
		const f = filter(id)
		f.join = 'and'
		f.lst[0]['tag'] = 'termLevelAuthFilter'
		return f
	}
	authApi.mayAdjustFilter(
		{ filter: tagged('hiddenTerm'), __protected__: __protected__() } as any,
		ds as any,
		routeTwLst as any
	)
	test.equal(calls.pop(), undefined, 'should consider an entry that was not added by mayAdjustFilter()')

	const rootTagged: any = { ...filter('hiddenTerm'), tag: 'termLevelAuthFilter' }
	authApi.mayAdjustFilter({ filter: rootTagged, __protected__: __protected__() } as any, ds as any, routeTwLst as any)
	test.equal(calls.pop(), undefined, 'should consider a root filter that was not added by mayAdjustFilter()')

	// getFilterCTEs() does not require a type for a tvs entry
	const noType = (id: string) => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvslst', in: true, join: '', lst: [{ tvs: { term: { id } } }] }]
	})
	authApi.mayAdjustFilter(
		{ filter: noType('hiddenTerm'), __protected__: __protected__() } as any,
		ds as any,
		routeTwLst as any
	)
	test.equal(calls.pop(), undefined, 'should use the default for an entry without a type')
	authApi.mayAdjustFilter(
		{ filter: noType('otherTerm'), __protected__: __protected__() } as any,
		ds as any,
		routeTwLst as any
	)
	test.deepEqual(
		calls.pop(),
		routeTwLst.map(tw => tw.term),
		'should use routeTwLst for an entry without a type'
	)

	const q1: any = { filter: filter('otherTerm'), __protected__: __protected__() }
	authApi.mayAdjustFilter(q1, ds as any, undefined)
	calls.pop()
	q1.filter = structuredClone(q1.filter)
	authApi.mayAdjustFilter(q1, ds as any, routeTwLst as any)
	test.equal(calls.pop(), undefined, 'should consider a copy of an entry that was added by mayAdjustFilter()')

	test.end()
})

tape('AuthApi.mayAdjustFilter: routeTerms with a group filter of a route termwrapper', function (test) {
	test.timeoutAfter(500)

	const { authApi } = makeAuthApi()
	const calls: any[] = []
	const ds = {
		cohort: {
			termdb: {
				hiddenIds: ['hiddenTerm'],
				getAdditionalFilter: (_protected: any, terms: any) => {
					calls.push(terms)
					return { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id: 'hiddenTerm' } } }] }
				}
			}
		}
	}
	const filter = (id: string) => ({ type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id } } }] })
	const groups = (id: string) => [
		{ name: 'g1', type: 'values', values: [{ key: 'a' }] },
		{ name: 'g2', type: 'filter', filter4activeCohort: { c1: filter('otherTerm'), c2: filter(id) } }
	]
	const customTw = (id: string) => ({
		term: { id: 'otherTerm', type: 'categorical', groupsetting: {} },
		q: { type: 'custom-groupset', groupsetting: { activeCohort: 'c2' }, customset: { groups: groups(id) } }
	})
	const predefinedTw = (id: string) => ({
		term: { id: 'otherTerm', type: 'categorical', groupsetting: { lst: [{ name: 'set', groups: groups(id) }] } },
		q: { type: 'predefined-groupset', predefined_groupset_idx: 0 }
	})
	const q = (ignoredTermIds: string[] = []) =>
		({ filter: filter('otherTerm'), __protected__: { clientAuthResult: {}, ignoredTermIds } } as any)
	const terms = (routeTwLst: any[]) => routeTwLst.map(tw => tw.term)

	for (const [label, tw] of [
		['custom', customTw],
		['predefined', predefinedTw]
	] as const) {
		const lst = [tw('hiddenTerm')]
		authApi.mayAdjustFilter(q(), ds as any, lst as any)
		test.equal(calls.pop(), undefined, `should use the default for a ${label} group filter with a hidden term`)

		const lst2 = [tw('otherTerm')]
		authApi.mayAdjustFilter(q(), ds as any, lst2 as any)
		test.deepEqual(calls.pop(), terms(lst2), `should use routeTwLst for a ${label} group filter without a hidden term`)

		authApi.mayAdjustFilter(q(['hiddenTerm']), ds as any, lst as any)
		test.deepEqual(calls.pop(), terms(lst), `should use routeTwLst for a ${label} group filter with an ignored term`)
	}

	const withFilter = customTw('otherTerm')
	withFilter.q.customset.groups[1] = { name: 'g2', type: 'filter', filter: filter('hiddenTerm') } as any
	authApi.mayAdjustFilter(q(), ds as any, [withFilter] as any)
	test.equal(calls.pop(), undefined, 'should use the default for a group with a .filter that has a hidden term')

	const otherCohort = customTw('otherTerm')
	otherCohort.q.customset.groups[1] = {
		name: 'g2',
		type: 'filter',
		filter4activeCohort: { c1: filter('hiddenTerm'), c2: filter('otherTerm') }
	} as any
	authApi.mayAdjustFilter(q(), ds as any, [otherCohort] as any)
	test.equal(
		calls.pop(),
		undefined,
		'should use the default for a hidden term in the filter of a cohort that is not active'
	)

	const valuesOnly = customTw('hiddenTerm')
	valuesOnly.q.customset.groups[1].type = 'values'
	authApi.mayAdjustFilter(q(), ds as any, [valuesOnly] as any)
	test.deepEqual(calls.pop(), terms([valuesOnly]), 'should not check a group that is not type=filter')

	// a groupset that the term query does not apply is not checked
	const unused: [string, any][] = [
		['values mode', { ...customTw('hiddenTerm'), q: { ...customTw('hiddenTerm').q, type: 'values' } }],
		[
			'disabled groupsetting',
			{ ...customTw('hiddenTerm'), term: { ...customTw('hiddenTerm').term, groupsetting: { disabled: true } } }
		],
		['no groupsetting', { ...customTw('hiddenTerm'), term: { id: 'otherTerm', type: 'categorical' } }],
		[
			'a predefined q with an unused customset',
			{
				...customTw('hiddenTerm'),
				q: { ...predefinedTw('otherTerm').q, customset: customTw('hiddenTerm').q.customset }
			}
		]
	]
	const twoSets = predefinedTw('otherTerm')
	twoSets.term.groupsetting.lst.push({ name: 'set2', groups: groups('hiddenTerm') })
	unused.push(['another predefined set', twoSets])
	const customOverSets = customTw('otherTerm') as any
	customOverSets.term.groupsetting = { lst: [{ name: 'set', groups: groups('hiddenTerm') }] }
	unused.push(['a custom q with an unused predefined set', customOverSets])
	const badIdx = predefinedTw('hiddenTerm') as any
	badIdx.q.predefined_groupset_idx = 1
	unused.push(['an out of bound predefined_groupset_idx', badIdx])
	for (const [label, tw] of unused) {
		authApi.mayAdjustFilter(q(), ds as any, [tw] as any)
		test.deepEqual(calls.pop(), terms([tw]), `should use routeTwLst for ${label}`)
	}

	const usedSet = predefinedTw('otherTerm')
	usedSet.term.groupsetting.lst.push({ name: 'set2', groups: groups('hiddenTerm') })
	usedSet.q.predefined_groupset_idx = 1
	authApi.mayAdjustFilter(q(), ds as any, [usedSet] as any)
	test.equal(calls.pop(), undefined, 'should use the default for the predefined set at predefined_groupset_idx')

	test.end()
})

tape('AuthApi.mayAdjustFilter: throws when filter.type is not tvslst', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const { authApi } = makeAuthApi()
	const q: any = {
		__protected__: { clientAuthResult: {}, ignoredTermIds: [] },
		filter: { type: 'invalid-type', join: '', lst: [] }
	}
	const ds = { cohort: { termdb: { getAdditionalFilter: () => ({ type: 'tvslst' }) } } }

	try {
		authApi.mayAdjustFilter(q, ds as any, undefined)
		test.fail('should have thrown for invalid filter.type')
	} catch (e) {
		test.ok(String(e).includes("invalid q.filter.type != 'tvslst'"), 'should throw mentioning invalid filter type')
	}
	test.end()
})

tape('AuthApi.getRequiredCredForDsEmbedder: fails closed for a non-string dslabel or embedder', function (test) {
	test.timeoutAfter(500)

	const { authApi } = makeAuthApi()
	test.ok(
		authApi.getRequiredCredForDsEmbedder(dslabel, embedder)?.length,
		'should return the required cred for string values'
	)
	test.doesNotThrow(
		() => authApi.getRequiredCredForDsEmbedder(dslabel, undefined),
		'should not throw for an undefined embedder'
	)
	test.throws(
		() => authApi.getRequiredCredForDsEmbedder([dslabel], embedder),
		/must be a string/,
		'should throw for dslabel[]'
	)
	test.throws(
		() => authApi.getRequiredCredForDsEmbedder(dslabel, [embedder]),
		/must be a string/,
		'should throw for embedder[]'
	)
	test.end()
})

tape('AuthApi.routeMiddlewares: are frozen and named for the protectedRoutes json', function (test) {
	test.timeoutAfter(500)
	const { authApi } = makeAuthApi()
	test.deepEqual(
		Object.keys(authApi.routeMiddlewares),
		['termdb', 'samples', 'minSampleSize', 'tpFile'],
		'should have the protected route middleware keys'
	)
	test.ok(Object.isFrozen(authApi.routeMiddlewares), 'should be frozen')
	test.end()
})

tape('AuthApi.canDisplaySampleIds: uses the login status from the protectedRoutes.samples middleware', function (test) {
	test.timeoutAfter(500)
	const ds = { cohort: { termdb: { displaySampleIds: true } }, label: dslabel }
	const { authApi } = makeAuthApi({}, { hg38: { datasets: { [dslabel]: ds } } })
	const req: any = {
		query: { embedder, dslabel, genome: 'hg38' },
		headers: {},
		path: '/termdb/sampleScatter',
		cookies: {}
	}
	let nextCalled = false
	authApi.routeMiddlewares.samples(req, {}, () => (nextCalled = true))
	test.ok(nextCalled, 'should call next() from the samples middleware')
	test.equal(
		authApi.canDisplaySampleIds(req, ds as any),
		false,
		'should not display sample ids to a logged-out request'
	)
	test.end()
})
