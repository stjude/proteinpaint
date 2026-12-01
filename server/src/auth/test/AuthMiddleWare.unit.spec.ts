import tape from 'tape'
import {
	setAuthMiddleware,
	isForcedOpenRoute,
	getProtectedRouteMiddlewares,
	getSampleLogin
} from '#src/auth/AuthMiddleWare.ts'
import { Auth } from '#src/auth/Auth.ts'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'

/*************************
 reusable constants and helper functions
**************************/

const secret = 'middleware-unit-test-secret' // pragma: allowlist secret
const dslabel = 'testDs'
const embedder = 'localhost'
const headerKey = 'x-ds-access-token'

// Pre-shaped credential (post-validation shape)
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

// Creates an Auth instance with pre-shaped creds
function makeAuth(credOpts: any = {}, serverconfig: any = {}) {
	const creds: any = {
		[dslabel]: {
			termdb: {
				[embedder]: makeShapedCred(credOpts)
			}
		}
	}
	return new Auth(creds, {}, {}, { port: 3000, ...serverconfig })
}

// Registers the middleware and returns the captured handler
function registerMiddleware(auth: Auth, authApi: any = AuthApiOpen, genomes: any = {}) {
	const handlers: any[] = []
	const app = {
		use(handler: any) {
			handlers.push(handler)
		}
	}
	setAuthMiddleware(app, genomes, authApi, auth)
	return handlers[0]
}

// Mock response object
function makeMockRes() {
	const res: any = {
		statusCode: null,
		sentData: null,
		status(code: number) {
			res.statusCode = code
			return res
		},
		send(data: any) {
			res.sentData = data
			return res
		}
	}
	return res
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- src/auth/AuthMiddleWare -***-')
	test.end()
})

tape('setAuthMiddleware: registers exactly one middleware on app', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const handlers: any[] = []
	const app = { use: (h: any) => handlers.push(h) }

	setAuthMiddleware(app, {}, AuthApiOpen, auth)
	test.equal(handlers.length, 1, 'should register exactly one middleware handler')
	test.end()
})

tape('middleware: initializes __protected__ on req.query with ignoredTermIds and sessionid', function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	const auth = makeAuth()
	const middleware = registerMiddleware(auth)

	const req: any = {
		query: {},
		path: '/some-open-route',
		cookies: { sessionid: 'test-session-123' }
	}
	const res = makeMockRes()
	let nextCalled = false
	const next = () => {
		nextCalled = true
	}

	middleware(req, res, next)

	test.ok(req.query.__protected__, 'should add __protected__ to req.query')
	test.deepEqual(req.query.__protected__.ignoredTermIds, [], 'should initialize ignoredTermIds as empty array')
	test.equal(req.query.__protected__.sessionid, 'test-session-123', 'should copy sessionid from cookie')
	test.equal(nextCalled, true, `should call next() in middleware() for unprotected route`)
	test.end()
})

tape('middleware: forced open routes bypass auth check and call next()', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth()
	const forcedOpenPaths = ['/dslogin', '/jwt-status', '/dslogout', '/healthcheck', '/live', '/status', '/demoToken']

	// We need one test.plan because we check each route
	test.plan(forcedOpenPaths.length)

	for (const path of forcedOpenPaths) {
		const middleware = registerMiddleware(auth)
		const req: any = {
			query: { embedder, dslabel },
			path,
			cookies: {}
		}
		const res = makeMockRes()
		let nextCalled = false
		const next = () => {
			nextCalled = true
		}

		middleware(req, res, next)
		test.ok(nextCalled, `should call next() for forced open route '${path}'`)
	}
	test.end()
})

// Express routes case-insensitively and ignores a trailing slash, so these variants reach the auth
// route handlers and must not be rejected for lacking the session that they are meant to establish
tape('middleware: forced open route variants with different case or a trailing slash call next()', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth()
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const paths = ['/DSLOGIN', '/dslogin/', '/jwt-status/', '/JWT-STATUS', '/demoToken/', '/DEMOTOKEN', '/DsLogout/']
	for (const path of paths) {
		const middleware = registerMiddleware(auth, mockAuthApi)
		const req: any = { query: { embedder, dslabel, route: 'termdb' }, path, cookies: {}, headers: {} }
		const res = makeMockRes()
		let nextCalled = false
		middleware(req, res, () => (nextCalled = true))
		test.ok(nextCalled, `should call next() for forced open route variant '${path}'`)
		test.equal(res.statusCode, null, `should not set an error status for '${path}'`)
		test.ok(Object.isFrozen(req.query.__protected__), `should freeze __protected__ for '${path}'`)
	}
	test.end()
})

tape('isForcedOpenRoute: matches case and trailing-slash variants with a configured basepath', function (test) {
	test.timeoutAfter(500)

	for (const path of ['/api/dslogin', '/API/DSLOGIN', '/api/jwt-status/', '/Api/demoToken/', '/api/demotoken']) {
		test.ok(isForcedOpenRoute(path, '/api'), `should match '${path}' with basepath='/api'`)
	}
	test.ok(isForcedOpenRoute('/api/dslogin/', '/API'), 'should match regardless of the configured basepath case')
	for (const path of ['/dslogin', '/api/termdb', '/api/dslogin/extra', '/other/dslogin']) {
		test.notOk(isForcedOpenRoute(path, '/api'), `should not match '${path}' with basepath='/api'`)
	}
	test.notOk(isForcedOpenRoute('/TERMDB/MATRIX'), 'should not treat a protected route variant as open')
	test.end()
})

tape('middleware: __protected__ is frozen for forced open routes', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const middleware = registerMiddleware(auth)

	const req: any = {
		query: {},
		path: '/dslogin',
		cookies: {}
	}
	const res = makeMockRes()
	middleware(req, res, () => {})

	test.ok(Object.isFrozen(req.query.__protected__), 'should freeze __protected__ for forced open routes')
	test.end()
})

tape('middleware: calls next() for routes with no required credentials', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	// Use AuthApiOpen as authApi (getNonsensitiveInfo returns open access)
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)

	const req: any = {
		query: { dslabel: 'unknown-ds', embedder },
		path: '/some-route',
		cookies: {}
	}
	const res = makeMockRes()
	let nextCalled = false
	const next = () => {
		nextCalled = true
	}

	middleware(req, res, next)
	test.ok(nextCalled, 'should call next() when no cred is required for the route')
	test.end()
})

tape('middleware: returns 401 error for missing session on protected route', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// the app-level middleware only protects the dsCredentials route patterns
	const auth = makeAuth({ protectedRoutes: ['/termdb/matrix'] })
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)

	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb/matrix',
		cookies: {},
		headers: {}
	}
	const res = makeMockRes()
	const next = () => test.fail('should NOT call next() for protected route with no session')

	middleware(req, res, next)

	test.equal(res.statusCode, 401, 'should set 401 status for missing session')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('middleware: returns 401 for a protected route under a configured basepath', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth({ protectedRoutes: ['/termdb/matrix'] })
	auth.basepath = '/api'
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	for (const path of ['/api/termdb/matrix', '/API/TERMDB/MATRIX/']) {
		const middleware = registerMiddleware(auth, mockAuthApi)
		const req: any = { query: { dslabel, embedder }, path, cookies: {}, headers: {} }
		const res = makeMockRes()
		let nextCalled = false
		middleware(req, res, () => (nextCalled = true))
		test.notOk(nextCalled, `should NOT call next() for '${path}' with no session`)
		test.equal(res.statusCode, 401, `should set 401 status for '${path}'`)
	}
	test.end()
})

tape('middleware: sends error response with code from thrown error object', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth({ secret: undefined }) // no secret will trigger 403 from mayAddSessionFromJwt
	// Mock authApi that throws an error with a specific code
	const mockAuthApi = {
		getNonsensitiveInfo: () => {
			const err: any = new Error('no credentials set up')
			err.status = 403
			err.code = 403
			throw err
		},
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)

	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb',
		cookies: {},
		headers: {}
	}
	const res = makeMockRes()
	middleware(req, res, () => {})

	test.equal(res.statusCode, 403, 'should set the status code from the thrown error')
	test.ok(res.sentData, 'should send error data')
	test.end()
})

tape('middleware: clears sessions when sessionTracking is jwt-only', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth({ protectedRoutes: ['/termdb/matrix'] }, { features: { sessionTracking: 'jwt-only' } })
	// Pre-populate sessions
	;(auth as any).sessions.set(
		dslabel,
		new Map([['fake-session-id', { time: Date.now(), ip: '127.0.0.1', route: 'termdb' }]])
	)

	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)

	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb/matrix',
		cookies: {},
		headers: {}
	}
	const res = makeMockRes()
	middleware(req, res, () => {})

	// After the middleware runs, sessions should be cleared (jwt-only mode)
	test.equal((auth as any).sessions.size, 0, 'should clear all sessions when sessionTracking is jwt-only')
	test.ok(
		(auth as any).sessions instanceof Map,
		'should clear sessions into a fresh Map when sessionTracking is jwt-only'
	)
	test.end()
})

tape('middleware: valid session - calls next() and updates session time', async function (test) {
	test.timeoutAfter(1000)
	test.plan(2)

	const auth = makeAuth({ protectedRoutes: ['/termdb/matrix'] })

	// Manually create a session in auth.sessions with a known ID and matching IP
	const sessionId = 'test-session-id-00'
	;(auth as any).sessions.set(
		dslabel,
		new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com', route: 'termdb' }]])
	)

	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)

	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb/matrix',
		// The session cookie key is 'x-ds-access-token' (cred.cookieId)
		cookies: { [headerKey]: sessionId },
		headers: {},
		ip: '127.0.0.1'
	}
	const res = makeMockRes()
	let nextCalled = false
	const next = () => {
		nextCalled = true
	}

	middleware(req, res, next)

	test.ok(nextCalled, 'should call next() for a valid session')
	test.ok(res.statusCode === null, 'should not set an error status code for valid session')
	test.end()
})

tape('middleware: an inherited-name session id resolves to no session (401)', function (test) {
	test.timeoutAfter(1000)
	// The session id is request-controlled (here via the session cookie), so an id colliding with an
	// Object.prototype member must never resolve an inherited value into a live session at the
	// middleware read (~L86), even though a real session already populates the dslabel's Map.
	const inheritedIds = ['__proto__', 'constructor', 'toString']
	test.plan(inheritedIds.length * 2 + 2)

	// the app-level middleware only protects the dsCredentials route patterns
	const auth = makeAuth({ protectedRoutes: ['/termdb/matrix'] })
	// a real session exists for the dslabel, so the dslabel level of the map is populated
	;(auth as any).sessions.set(
		dslabel,
		new Map([['real-session-id-00', { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com', route: 'termdb' }]])
	)

	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}

	for (const id of inheritedIds) {
		const middleware = registerMiddleware(auth, mockAuthApi)
		const req: any = {
			query: { dslabel, embedder },
			path: '/termdb/matrix',
			cookies: { [headerKey]: id },
			headers: {},
			ip: '127.0.0.1'
		}
		const res = makeMockRes()
		let nextCalled = false
		middleware(req, res, () => (nextCalled = true))
		test.notOk(nextCalled, `should NOT call next() for inherited session id '${id}'`)
		test.equal(res.statusCode, 401, `should set 401 status for inherited session id '${id}'`)
	}

	// the real stored session must be untouched, and Object.prototype must not be polluted
	test.ok((auth as any).sessions.get(dslabel).get('real-session-id-00'), 'the real stored session is preserved')
	test.equal(Object.getPrototypeOf({}), Object.prototype, 'Object prototype chain is intact')
	test.end()
})

tape('mayUpdate__protected__: extracts activeCohort from subcohort filter', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)

	const req: any = {
		query: {
			dslabel: 'some-open-ds', // will use unknown dslabel so no auth required
			embedder,
			filter: {
				type: 'tvslst',
				join: '',
				lst: [
					{
						tvs: {
							term: { id: 'subcohort' },
							values: [{ key: 'COHORT_A' }]
						}
					}
				]
			}
		},
		path: '/termdb',
		cookies: {}
	}
	const res = makeMockRes()
	let nextCalled = false
	middleware(req, res, () => {
		nextCalled = true
	})

	// If activeCohort was set, __protected__ would have it
	// (this exercises the cohortFilter branch in mayUpdate__protected__)
	// The middleware may pass or fail due to dslabel check, but activeCohort gets set first
	test.pass('should execute without error when filter contains subcohort tvs')
	test.equal(nextCalled, true, `should call next() in unprotected route`)
	test.end()
})

tape('mayUpdate__protected__: throws for invalid genome when dslabel and genome are in query', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	// genomes is empty so 'hg38' will not be found
	const middleware = registerMiddleware(auth, mockAuthApi, {} /* empty genomes */)

	const req: any = {
		query: { dslabel, embedder, genome: 'hg38' },
		path: '/termdb',
		cookies: {}
	}
	const res = makeMockRes()
	const next = () => test.fail('should NOT call next() for invalid genome')

	middleware(req, res, next)

	test.equal(res.statusCode, 401, 'should set 401 status for invalid genome')
	test.ok(res.sentData?.error, 'should send an error for invalid genome')
	test.end()
})

tape('mayUpdate__protected__: throws for invalid dslabel when genome is found but dslabel is not', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	// Genome exists but dslabel does not
	const genomes = { hg38: { datasets: {} } }
	const middleware = registerMiddleware(auth, mockAuthApi, genomes)

	const req: any = {
		query: { dslabel, embedder, genome: 'hg38' },
		path: '/termdb',
		cookies: {}
	}
	const res = makeMockRes()
	const next = () => test.fail('should NOT call next() for invalid dslabel')

	middleware(req, res, next)

	test.equal(res.statusCode, 401, 'should set 401 status for invalid dslabel')
	test.ok(res.sentData?.error, 'should send an error for invalid dslabel')
	test.end()
})

tape('mayUpdate__protected__: freezes __protected__ after update', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	let capturedProtected: any = null
	const mockAuthApi = {
		getNonsensitiveInfo: (_req: any) => {
			// capture a reference so we can check frozen state after middleware runs
			capturedProtected = _req.query.__protected__
			return { forbiddenRoutes: [], clientAuthResult: {} }
		},
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)

	const req: any = {
		query: { dslabel: 'some-open-ds', embedder },
		path: '/some-route',
		cookies: {}
	}
	const res = makeMockRes()
	middleware(req, res, () => {})

	// After middleware, __protected__ should be frozen
	test.ok(Object.isFrozen(req.query.__protected__), 'should freeze __protected__ after mayUpdate__protected__ runs')
	test.notEqual(capturedProtected, null, `req.query.__protected__ should be accessible within getNonsensitiveInfo()`)
	test.end()
})

tape('mayUpdate__protected__: sets isUserLoggedIn flag when genome and dslabel are valid', function (test) {
	test.timeoutAfter(500)
	test.plan(5)

	const auth = makeAuth()
	const requireTermdbCredArgs: any[] = []
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: (_req, _ds, requireTermdbCred) => {
			requireTermdbCredArgs.push(requireTermdbCred)
			return true
		},
		getUserDatasets: () => ['dsA', 'dsB']
	}
	// Valid genome and dataset
	const genomes = { hg38: { datasets: { [dslabel]: { cohort: { termdb: {} }, label: dslabel } } } }
	const middleware = registerMiddleware(auth, mockAuthApi, genomes)

	const req: any = {
		query: { dslabel, embedder, genome: 'hg38' },
		path: '/termdb',
		cookies: {}
	}
	const res = makeMockRes()
	let nextCalled = false

	// The middleware may block the request if there's a required cred without session,
	// but mayUpdate__protected__ runs first and sets isUserLoggedIn
	middleware(req, res, () => {
		nextCalled = true
	})

	// isUserLoggedIn should have been set on __protected__
	test.equal(req.query.__protected__?.isUserLoggedIn, true, 'should set isUserLoggedIn on __protected__')
	test.deepEqual(requireTermdbCredArgs, [true], 'should require the termdb cred regardless of the request path')
	test.deepEqual(req.query.__protected__?.datasets, ['dsA', 'dsB'], 'should set datasets on __protected__')
	test.ok(Object.isFrozen(req.query.__protected__?.datasets), 'should freeze the datasets array')
	test.equal(nextCalled, true, `next() should be called within the middleware`)
	test.end()
})

tape('mayUpdate__protected__: sets no login or datasets when the login check throws', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth()
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => {
			throw 'unverifiable credential'
		},
		getUserDatasets: () => {
			throw 'unverifiable credential'
		}
	}
	const genomes = { hg38: { datasets: { [dslabel]: { cohort: { termdb: {} }, label: dslabel } } } }
	const middleware = registerMiddleware(auth, mockAuthApi, genomes)
	const req: any = {
		query: { dslabel, embedder, genome: 'hg38' },
		path: '/termdb',
		cookies: {}
	}
	let nextCalled = false
	middleware(req, makeMockRes(), () => {
		nextCalled = true
	})
	test.equal(req.query.__protected__?.isUserLoggedIn, false, 'should set isUserLoggedIn to false')
	test.deepEqual(req.query.__protected__?.datasets, [], 'should set datasets to an empty array')
	test.equal(nextCalled, true, 'should still call next()')
	test.end()
})

tape('mayUpdate__protected__: re-applies mayAdjustFilter to req.query.daRequest when it is an object', function (test) {
	test.timeoutAfter(500)
	test.plan(5)

	const auth = makeAuth()
	const calls: { target: any; protectedRef: any }[] = []
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: (q: any) => {
			// snapshot the __protected__ reference at call-time, since the
			// middleware deletes it from daRequest immediately after the
			// nested call returns
			calls.push({ target: q, protectedRef: q.__protected__ })
		},
		isUserLoggedIn: () => true
	}
	const genomes = { hg38: { datasets: { [dslabel]: { cohort: { termdb: {} }, label: dslabel } } } }
	const middleware = registerMiddleware(auth, mockAuthApi, genomes)

	const daRequest = { filter: { type: 'tvslst', join: '', lst: [] } }
	const req: any = {
		query: { dslabel, embedder, genome: 'hg38', daRequest },
		path: '/termdb',
		cookies: {}
	}
	const res = makeMockRes()
	middleware(req, res, () => {})

	test.equal(calls.length, 2, 'should call mayAdjustFilter twice — once for req.query, once for daRequest')
	test.equal(calls[0].target, req.query, 'first call should be on req.query (top-level filter injection)')
	test.equal(calls[1].target, daRequest, 'second call should be on the nested daRequest')
	test.equal(
		calls[1].protectedRef,
		calls[0].protectedRef,
		'daRequest must see the same __protected__ context as req.query so the auth filter matches'
	)
	test.notOk(
		'__protected__' in daRequest,
		'should delete __protected__ from daRequest after the auth-filter call so it does not leak into route handlers'
	)
	test.end()
})

tape('mayUpdate__protected__: removes the copies of an added filter from the request filters', function (test) {
	test.timeoutAfter(500)
	test.plan(7)

	const auth = makeAuth()
	// the filter of each call, as it was at the time of the call
	const calls: any[] = []
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: (q: any) => calls.push(structuredClone(q.filter)),
		isUserLoggedIn: () => true
	}
	const tag = 'termLevelAuthFilter'
	const tvs = (id: string) => ({ type: 'tvs', tvs: { term: { id }, values: [] } })
	const copy = () => ({ type: 'tvslst', tag, join: 'or', lst: [tvs('x'), tvs('y')] })
	const emptyFilter = { type: 'tvslst', join: '', lst: [] }
	const run = (termdb: any, query: any) => {
		calls.length = 0
		const genomes = { hg38: { datasets: { [dslabel]: { cohort: { termdb }, label: dslabel } } } }
		const req: any = { query: { dslabel, embedder, genome: 'hg38', ...query }, path: '/termdb', cookies: {} }
		registerMiddleware(auth, mockAuthApi, genomes)(req, makeMockRes(), () => {})
		return req.query
	}
	const termdb = { getAdditionalFilter: () => undefined }

	run(termdb, {
		filter: { type: 'tvslst', join: 'and', in: false, lst: [tvs('a'), copy(), tvs('b')] },
		daRequest: { filter: { type: 'tvslst', join: 'and', lst: [copy(), tvs('c')] } }
	})
	test.deepEqual(
		calls[0],
		{ type: 'tvslst', join: 'and', in: false, lst: [tvs('a'), tvs('b')] },
		'should remove a copy that is an entry of the root filter, before mayAdjustFilter()'
	)
	test.deepEqual(
		calls[1],
		{ type: 'tvslst', join: '', lst: [tvs('c')] },
		'should remove a copy from the daRequest filter, and set join to empty for a single entry'
	)

	run(termdb, { filter: copy() })
	test.deepEqual(calls[0], emptyFilter, 'should replace a copy that is the root filter with an empty filter')

	const nested = {
		type: 'tvslst',
		join: 'or',
		lst: [tvs('a'), { type: 'tvslst', join: 'and', lst: [copy(), tvs('b')] }]
	}
	run(termdb, { filter: structuredClone(nested) })
	test.deepEqual(calls[0], nested, 'should keep a tagged filter that is not the root filter or an entry of it')

	const noCopy = { type: 'tvslst', join: 'and', lst: [tvs('a'), tvs('b')] }
	run(termdb, { filter: structuredClone(noCopy) })
	test.deepEqual(calls[0], noCopy, 'should not change a filter without a copy')

	run(termdb, {})
	test.equal(calls[0], undefined, 'should not set a filter for a request without one')

	const filter = { type: 'tvslst', join: 'and', lst: [copy(), tvs('a')] }
	run({}, { filter: structuredClone(filter) })
	test.deepEqual(calls[0], filter, 'should not change the filter for a dataset without getAdditionalFilter()')
	test.end()
})

tape('mayUpdate__protected__: skips daRequest auth-filter injection for non-object daRequest values', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	let mayAdjustFilterCalls = 0
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {
			mayAdjustFilterCalls++
		},
		isUserLoggedIn: () => true
	}
	const genomes = { hg38: { datasets: { [dslabel]: { cohort: { termdb: {} }, label: dslabel } } } }
	const middleware = registerMiddleware(auth, mockAuthApi, genomes)

	// String daRequest (e.g. an unparsed JSON payload) — without the
	// `typeof === 'object'` guard, assigning `daRequest.__protected__`
	// would throw before route-level validation runs.
	const req: any = {
		query: { dslabel, embedder, genome: 'hg38', daRequest: '{"filter":"unparsed"}' },
		path: '/termdb',
		cookies: {}
	}
	const res = makeMockRes()
	test.doesNotThrow(() => middleware(req, res, () => {}), 'should not throw on a string daRequest')
	test.equal(
		mayAdjustFilterCalls,
		1,
		'should call mayAdjustFilter once for req.query and skip the daRequest call for the non-object payload'
	)
	test.end()
})

tape('mayUpdate__protected__: skips msigdb dslabel when getting isUserLoggedIn', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	let isUserLoggedInCalled = false
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => {
			isUserLoggedInCalled = true
			return true
		}
	}
	const genomes = { hg38: { datasets: { msigdb: {} } } }
	const middleware = registerMiddleware(auth, mockAuthApi, genomes)

	const req: any = {
		query: { dslabel: 'msigdb', embedder, genome: 'hg38' },
		path: '/termdb',
		cookies: {}
	}
	const res = makeMockRes()
	middleware(req, res, () => {})

	test.equal(isUserLoggedInCalled, false, 'should skip isUserLoggedIn check for msigdb dslabel')
	test.end()
})

tape('middleware: rejects non-string auth query params with 400 before any credential lookup', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth()
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const cases: [any, string][] = [
		[{ dslabel, embedder: [embedder] }, '/termdb/matrix'],
		[{ dslabel, embedder: [embedder], for: 'convertSampleId' }, '/termdb'],
		[{ dslabel: [dslabel], embedder }, '/termdb/matrix'],
		[{ dslabel, embedder, genome: ['hg38'] }, '/termdb'],
		[{ dslabel, embedder, route: ['termdb'] }, '/jwt-status']
	]
	for (const [query, path] of cases) {
		const middleware = registerMiddleware(auth, mockAuthApi)
		const label = `${path}?${JSON.stringify(query)}`
		const req: any = { query, path, cookies: {}, headers: {} }
		const res = makeMockRes()
		let nextCalled = false
		middleware(req, res, () => (nextCalled = true))
		test.notOk(nextCalled, `should NOT call next() for ${label}`)
		test.equal(res.statusCode, 400, `should set 400 status for ${label}`)
		test.ok(String(res.sentData?.error).includes('must be a string'), `should explain the error for ${label}`)
	}
	test.end()
})

tape('middleware: does not hardcode protection for a termdb data route', function (test) {
	test.timeoutAfter(500)

	// the /termdb/matrix route is protected by the route-level protectedRoutes.termdb middleware instead
	const auth = makeAuth()
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const middleware = registerMiddleware(auth, mockAuthApi)
	const req: any = { query: { dslabel, embedder }, path: '/termdb/matrix', cookies: {}, headers: {} }
	const res = makeMockRes()
	let nextCalled = false
	middleware(req, res, () => (nextCalled = true))
	test.ok(nextCalled, 'should call next() when no dsCredentials route pattern matches the request path')
	test.end()
})

/*** route-level middlewares ***/

function makeRouteMiddlewares(auth, authApi: any = {}) {
	return getProtectedRouteMiddlewares(authApi, auth)
}

tape('getProtectedRouteMiddlewares: returns a frozen object of named middlewares', function (test) {
	test.timeoutAfter(500)
	const mw = makeRouteMiddlewares(makeAuth())
	test.deepEqual(Object.keys(mw), ['termdb', 'samples', 'minSampleSize'], 'should have the expected middleware keys')
	test.ok(Object.isFrozen(mw), 'should be frozen')
	test.end()
})

tape('protectedRoutes.termdb: returns 401 without a session when the dataset has a termdb cred', function (test) {
	test.timeoutAfter(500)
	const { termdb } = makeRouteMiddlewares(makeAuth())
	const req: any = { query: { dslabel, embedder }, path: '/termdb/matrix', cookies: {}, headers: {} }
	const res = makeMockRes()
	let nextCalled = false
	termdb(req, res, () => (nextCalled = true))
	test.notOk(nextCalled, 'should NOT call next()')
	test.equal(res.statusCode, 401, 'should set 401 status')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('protectedRoutes.termdb: calls next() with a valid session', function (test) {
	test.timeoutAfter(500)
	const auth = makeAuth()
	const sessionId = 'test-session-id-01'
	;(auth as any).sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', route: 'termdb' }]]))
	const { termdb } = makeRouteMiddlewares(auth)
	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb/matrix',
		cookies: { [headerKey]: sessionId },
		headers: {},
		ip: '127.0.0.1'
	}
	const res = makeMockRes()
	let nextCalled = false
	termdb(req, res, () => (nextCalled = true))
	test.ok(nextCalled, 'should call next()')
	test.equal(res.statusCode, null, 'should not set an error status')
	test.end()
})

tape('protectedRoutes.termdb: rejects a session that was established for another route', function (test) {
	test.timeoutAfter(500)
	const auth = makeAuth()
	const sessionId = 'test-session-id-03'
	;(auth as any).sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', route: 'burden' }]]))
	const { termdb } = makeRouteMiddlewares(auth)
	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb/matrix',
		cookies: { [headerKey]: sessionId },
		headers: {},
		ip: '127.0.0.1'
	}
	const res = makeMockRes()
	let nextCalled = false
	termdb(req, res, () => (nextCalled = true))
	test.notOk(nextCalled, 'should not call next()')
	test.equal(res.statusCode, 401, 'should set a 401 status')
	test.end()
})

tape('protectedRoutes.termdb: rejects a forbidden cred even with an existing session', function (test) {
	test.timeoutAfter(500)
	const auth = makeAuth({ type: 'forbidden' })
	const sessionId = 'test-session-id-02'
	;(auth as any).sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', route: 'termdb' }]]))
	const { termdb } = makeRouteMiddlewares(auth)
	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb/matrix',
		cookies: { [headerKey]: sessionId },
		headers: {},
		ip: '127.0.0.1'
	}
	const res = makeMockRes()
	let nextCalled = false
	termdb(req, res, () => (nextCalled = true))
	test.notOk(nextCalled, 'should not call next()')
	test.equal(res.statusCode, 403, 'should set a 403 status')
	test.end()
})

tape('protectedRoutes.termdb: calls next() for an open-access dataset or embedder', function (test) {
	test.timeoutAfter(500)
	const { termdb } = makeRouteMiddlewares(makeAuth())
	for (const query of [{ dslabel: 'openDs', embedder }, { dslabel, embedder: 'other.org' }, { embedder }]) {
		const req: any = { query, path: '/termdb/matrix', cookies: {}, headers: {} }
		let nextCalled = false
		termdb(req, makeMockRes(), () => (nextCalled = true))
		test.ok(nextCalled, `should call next() for ${JSON.stringify(query)}`)
	}
	test.end()
})

tape('protectedRoutes.termdb: skips the session check that the app-level middleware already passed', function (test) {
	test.timeoutAfter(500)
	const auth = makeAuth({ protectedRoutes: ['/termdb/matrix'] })
	const sessionId = 'test-session-id-02'
	;(auth as any).sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', route: 'termdb' }]]))
	const mockAuthApi = {
		getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
		mayAdjustFilter: () => {},
		isUserLoggedIn: () => true
	}
	const appMiddleware = registerMiddleware(auth, mockAuthApi)
	const { termdb } = makeRouteMiddlewares(auth)
	const req: any = {
		query: { dslabel, embedder },
		path: '/termdb/matrix',
		cookies: { [headerKey]: sessionId },
		headers: {},
		ip: '127.0.0.1'
	}
	let appNextCalled = false
	appMiddleware(req, makeMockRes(), () => (appNextCalled = true))
	test.ok(appNextCalled, 'should pass the app-level middleware')
	// a session check would fail for this changed ip address, so calling next() means that it was skipped
	req.ip = '10.0.0.1'
	let routeNextCalled = false
	termdb(req, makeMockRes(), () => (routeNextCalled = true))
	test.ok(routeNextCalled, 'should call next() without repeating the session check')
	test.end()
})

tape('protectedRoutes.termdb: responds with an error for a non-string dslabel or embedder', function (test) {
	test.timeoutAfter(500)
	const { termdb } = makeRouteMiddlewares(makeAuth())
	for (const query of [
		{ dslabel: [dslabel], embedder },
		{ dslabel, embedder: [embedder] }
	]) {
		const req: any = { query, path: '/termdb/matrix', cookies: {}, headers: {} }
		const res = makeMockRes()
		let nextCalled = false
		termdb(req, res, () => (nextCalled = true))
		test.notOk(nextCalled, `should NOT call next() for ${JSON.stringify(query)}`)
		test.equal(res.statusCode, 400, `should set 400 status for ${JSON.stringify(query)}`)
	}
	test.end()
})

tape('protectedRoutes.samples: records the sample-level login status for the request dataset', function (test) {
	test.timeoutAfter(500)
	const ds = { label: dslabel }
	const auth = new Auth(
		{ [dslabel]: { termdb: { [embedder]: makeShapedCred() } } },
		{},
		{ hg38: { datasets: { [dslabel]: ds } } },
		{
			port: 3000
		}
	)
	const calls: any[] = []
	const mockAuthApi = {
		isUserLoggedIn: (req, _ds, requireTermdbCred) => {
			calls.push({ ds: _ds, requireTermdbCred })
			return false
		}
	}
	const { samples } = makeRouteMiddlewares(auth, mockAuthApi)
	const req: any = { query: { dslabel, embedder, genome: 'hg38' }, path: '/termdb/matrix', cookies: {}, headers: {} }
	let nextCalled = false
	samples(req, makeMockRes(), () => (nextCalled = true))
	test.ok(nextCalled, 'should call next()')
	test.deepEqual(calls, [{ ds, requireTermdbCred: true }], 'should require the termdb cred for the request dataset')
	test.equal(getSampleLogin(req, ds), false, 'should record the login status')
	test.equal(getSampleLogin(req, {}), undefined, 'should not return the login status for a different dataset')
	test.equal(getSampleLogin({}, ds), undefined, 'should not return the login status for a different request')
	test.end()
})

tape('protectedRoutes.minSampleSize: sets a frozen __protected__.isUserLoggedIn', function (test) {
	test.timeoutAfter(500)
	const ds = { label: dslabel }
	const auth = new Auth(
		{ [dslabel]: { termdb: { [embedder]: makeShapedCred() } } },
		{},
		{ hg38: { datasets: { [dslabel]: ds } } },
		{
			port: 3000
		}
	)
	const mockAuthApi = { isUserLoggedIn: (req, _ds, requireTermdbCred) => !requireTermdbCred }
	const { minSampleSize } = makeRouteMiddlewares(auth, mockAuthApi)
	const ignoredTermIds = []
	const __protected__ = Object.freeze({ isUserLoggedIn: true, ignoredTermIds })
	const req: any = { query: { dslabel, embedder, genome: 'hg38', __protected__ }, path: '/termdb/barsql' }
	let nextCalled = false
	minSampleSize(req, makeMockRes(), () => (nextCalled = true))
	test.ok(nextCalled, 'should call next()')
	test.equal(req.query.__protected__.isUserLoggedIn, false, 'should override isUserLoggedIn with the termdb cred check')
	test.equal(req.query.__protected__.ignoredTermIds, ignoredTermIds, 'should keep the other __protected__ values')
	test.ok(Object.isFrozen(req.query.__protected__), 'should freeze the replaced __protected__')

	const req2: any = { query: { dslabel: 'msigdb', embedder, genome: 'hg38', __protected__ }, path: '/termdb/barsql' }
	minSampleSize(req2, makeMockRes(), () => {})
	test.equal(
		req2.query.__protected__,
		__protected__,
		'should not change __protected__ when there is no applicable dataset'
	)
	test.end()
})

tape('protectedRoutes.termdb: an inherited-name session id resolves to no session (401)', function (test) {
	test.timeoutAfter(1000)
	const auth = makeAuth()
	;(auth as any).sessions.set(
		dslabel,
		new Map([['real-session-id-01', { time: Date.now(), ip: '127.0.0.1', route: 'termdb' }]])
	)
	const { termdb } = makeRouteMiddlewares(auth)
	for (const id of ['__proto__', 'constructor', 'toString']) {
		const req: any = {
			query: { dslabel, embedder },
			path: '/termdb/matrix',
			cookies: { [headerKey]: id },
			headers: {},
			ip: '127.0.0.1'
		}
		const res = makeMockRes()
		let nextCalled = false
		termdb(req, res, () => (nextCalled = true))
		test.notOk(nextCalled, `should NOT call next() for inherited session id '${id}'`)
		test.equal(res.statusCode, 401, `should set 401 status for inherited session id '${id}'`)
	}
	test.end()
})
