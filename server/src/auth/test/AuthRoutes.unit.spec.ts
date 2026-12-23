import tape from 'tape'
import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts } from '../auth.jwtOptions.ts'
import { promises as fs } from 'fs'
import path from 'path'
import { setAuthRoutes } from '#src/auth/AuthRoutes.ts'
import { Auth, normalizeReqPath } from '#src/auth/Auth.ts'
import { setAuthMiddleware, getProtectedRouteMiddlewares } from '#src/auth/AuthMiddleWare.ts'

/*************************
 reusable constants and helper functions
**************************/

const secret = 'authroutes-unit-test-secret' // pragma: allowlist secret
const password = 'test-password-123' // pragma: allowlist secret
const time = Math.floor(Date.now() / 1000)
const dslabel = 'testDs'
const embedder = 'localhost'
const headerKey = 'x-ds-access-token'
const cachedir = '/tmp'

// Pre-shaped JWT credential stored under the 'termdb' route key
function makeJwtCred(overrides: any = {}) {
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

// Pre-shaped basic credential stored under the '/**' route key
// Basic auth uses '/**' so it matches all paths (including /dslogout via the generic loop)
function makeBasicCred(overrides: any = {}) {
	return {
		type: 'basic',
		secret,
		headerKey,
		authRoute: '/dslogin',
		route: '/**',
		cookieId: headerKey,
		dslabel,
		password,
		...overrides
	}
}

// Creates an Auth instance with a JWT cred under 'termdb'
function makeAuthWithJwt(credOpts: any = {}, genomes: any = {}, serverconfig: any = {}) {
	const creds: any = {
		[dslabel]: {
			termdb: {
				[embedder]: makeJwtCred(credOpts)
			}
		}
	}
	return new Auth(creds, {}, genomes, { port: 3000, ...serverconfig })
}

// Creates an Auth instance with a basic cred under '/**'
// This is what validateDsCredentials produces for basic/password auth.
function makeAuthWithBasic(credOpts: any = {}, genomes: any = {}) {
	const creds: any = {
		[dslabel]: {
			'/**': {
				[embedder]: makeBasicCred(credOpts)
			}
		}
	}
	return new Auth(creds, {}, genomes, { port: 3000 })
}

// Build a mock express app and register routes, returning the app
function makeApp(auth: Auth, basepath = '') {
	const app: any = {
		routes: {} as Record<string, any>
	}
	const methods = ['get', 'post', 'put', 'delete', 'all']
	for (const method of methods) {
		app[method] = (route: string, handler: any) => {
			if (!app.routes[route]) app.routes[route] = {}
			app.routes[route][method] = handler
		}
	}
	setAuthRoutes(app, auth, basepath, { cachedir })
	return app
}

// Mock response object
function makeMockRes() {
	const res: any = {
		statusCode: 200,
		sentData: null,
		headers: {} as Record<string, string>,
		status(code: number) {
			res.statusCode = code
			return res
		},
		send(data: any) {
			res.sentData = data
			return res
		},
		header(key: string, val: string) {
			res.headers[key] = val
			return res
		}
	}
	return res
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- src/auth/AuthRoutes -***-')
	test.end()
})

// ─────────────────────────────────────────
// setAuthRoutes: route registration
// ─────────────────────────────────────────

tape('setAuthRoutes: registers all expected routes', function (test) {
	test.timeoutAfter(500)
	test.plan(6)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	const routes = Object.keys(app.routes).sort()

	test.deepEqual(
		routes,
		['/authorizedActions', '/demoToken', '/dslogin', '/dslogout', '/jwt-status'],
		'should register the 5 expected routes'
	)
	test.ok(app.routes['/dslogin']?.post, 'should register POST /dslogin')
	test.ok(app.routes['/dslogout']?.post, 'should register POST /dslogout')
	test.ok(app.routes['/jwt-status']?.post, 'should register POST /jwt-status')
	test.ok(app.routes['/authorizedActions']?.post, 'should register POST /authorizedActions')
	test.ok(app.routes['/demoToken']?.post, 'should register POST /demoToken')
	test.end()
})

tape('setAuthRoutes: basepath is prepended to all routes', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth, '/api')
	const routes = Object.keys(app.routes).sort()

	test.deepEqual(
		routes,
		['/api/authorizedActions', '/api/demoToken', '/api/dslogin', '/api/dslogout', '/api/jwt-status'],
		'should prepend basepath to all registered routes'
	)
	test.end()
})

// ─────────────────────────────────────────
// POST /dslogin
// ─────────────────────────────────────────

tape('/dslogin: returns 400 when no credential is required for the dataset', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	// Use unknown dslabel so getRequiredCred returns falsy
	const req = {
		query: { dslabel: 'unknown-ds', embedder },
		path: '/dslogin',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/dslogin'].post(req, res)
	test.equal(res.statusCode, 400, 'should set 400 status for unknown dataset')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('/dslogin: returns 400 when cred uses a different authRoute', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// JWT cred has authRoute='/jwt-status', but we call /dslogin → should fail with 400
	const auth = makeAuthWithJwt({ authRoute: '/jwt-status' })
	const app = makeApp(auth)
	// getRequiredCred for /dslogin uses ds0[q.route] || ds0['/**']
	// The cred is under 'termdb' so q.route='termdb' is needed
	const req = {
		query: { dslabel, embedder, route: 'termdb' },
		path: '/dslogin',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/dslogin'].post(req, res)
	test.equal(res.statusCode, 400, 'should set 400 status when wrong authRoute')
	test.ok(String(res.sentData?.error).includes('/jwt-status'), 'should mention the correct auth route in error')
	test.end()
})

tape('/dslogin: returns 401 when authorization header is missing', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// Basic cred under '/**' - getRequiredCred for /dslogin: ds0[undefined] || ds0['/**'] → found
	const auth = makeAuthWithBasic({ authRoute: '/dslogin' })
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogin',
		headers: {} // no authorization header
	}
	const res = makeMockRes()

	await app.routes['/dslogin'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 status for missing auth header')
	test.ok(String(res.sentData?.error).includes('missing authorization header'), 'should mention missing header')
	test.end()
})

tape('/dslogin: returns 401 for unsupported authorization type', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithBasic({ authRoute: '/dslogin' })
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogin',
		headers: { authorization: 'Bearer abc123' } // Bearer, not Basic
	}
	const res = makeMockRes()

	await app.routes['/dslogin'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for non-Basic auth type')
	test.ok(String(res.sentData?.error).includes('unsupported authorization type'), 'should mention unsupported type')
	test.end()
})

tape('/dslogin: returns 401 for invalid password', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithBasic({ authRoute: '/dslogin' })
	const app = makeApp(auth)
	const wrongPwd = Buffer.from('wrong-password').toString('base64')
	const req = {
		query: { dslabel, embedder },
		path: '/dslogin',
		headers: { authorization: `Basic ${wrongPwd}` }
	}
	const res = makeMockRes()

	await app.routes['/dslogin'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for invalid password')
	test.ok(String(res.sentData?.error).includes('invalid password'), 'should mention invalid password')
	test.end()
})

tape('/dslogin: returns ok with jwt on successful basic login', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuthWithBasic({ authRoute: '/dslogin' })
	const app = makeApp(auth)
	const encodedPwd = Buffer.from(password).toString('base64')
	const req = {
		query: { dslabel, embedder },
		path: '/dslogin',
		headers: { authorization: `Basic ${encodedPwd}` },
		ip: '127.0.0.1',
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/dslogin'].post(req, res)
	test.equal(res.statusCode, 200, 'should return 200 on successful login')
	test.equal(res.sentData?.status, 'ok', 'should send status ok')
	test.ok(res.sentData?.jwt, 'should include a jwt in the response')
	test.end()
})

// ─────────────────────────────────────────
// POST /dslogout
// ─────────────────────────────────────────

tape('/dslogout: returns 401 when no session cookie is present', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: {},
		cookies: {} // no session cookie
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 when no session cookie')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('/dslogout: returns ok when session does not exist (already expired)', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// '/**' route key so getRequiredCred finds a cred for /dslogout, same as a real logout call
	const auth = makeAuthWithBasic()
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': 'nonexistent-session-id' }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok when session not found')
	test.equal(res.statusCode, 200, 'should return 200 status')
	test.end()
})

tape('/dslogout: deletes session and clears cookie on valid logout', async function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	// Use '/**' route key so getRequiredCred finds the cred for /dslogout path
	const auth = makeAuthWithBasic()
	const sessionId = 'test-logout-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		// a same-embedder request, so it passes the credentialed-origin check
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok status on successful logout')
	test.equal(res.statusCode, 200, 'should return 200 status')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove session from auth.sessions')
	test.ok(res.headers['Set-Cookie']?.includes(`${headerKey}=;`), 'should clear the session cookie')
	test.end()
})

tape('/dslogout: rejects a request from an unexpected origin', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuthWithBasic()
	const sessionId = 'test-logout-other-origin-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { origin: 'https://other.example' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId)?.time !== undefined, true, 'should not remove the session')
	test.end()
})

tape('/dslogout: succeeds for a header-authenticated session', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithBasic()
	const sessionId = 'test-logout-header-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { origin: 'https://other.example', 'x-sjppds-sessionid': sessionId },
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove the session')
	test.end()
})

tape('/dslogout: rejects a request when no origin information is available', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithBasic()
	const sessionId = 'test-logout-no-origin-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: {},
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId)?.time !== undefined, true, 'should not remove the session')
	test.end()
})

tape('/dslogout: deletes the session for a termdb-scoped credential', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-logout-termdb-only-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove the session')
	test.ok(res.headers['Set-Cookie']?.includes(`${headerKey}=;`), 'should clear the session cookie')
	test.end()
})

tape('/dslogout: clears the cookie using the resolved credential', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuthWithBasic()
	const sessionId = 'test-logout-embedder-mismatch-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel }, // no embedder supplied
		path: '/dslogout',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove the session')
	test.ok(res.headers['Set-Cookie']?.includes(`${headerKey}=;`), 'should clear the session cookie')
	test.end()
})

tape('/dslogout: rejects an origin that is valid only for a different dataset', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		[dslabel]: { '/**': { [embedder]: makeBasicCred() } },
		otherDs: { '/**': { '*': makeBasicCred({ dslabel: 'otherDs' }) } }
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-cross-dataset-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { origin: 'https://some-other-origin.example' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.end()
})

tape('/dslogout: rejects a request matching only a disabled configuration entry', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		[dslabel]: {
			'/**': {
				'allowed.example': makeBasicCred(),
				'*': { type: 'forbidden', dslabel, route: '/**' }
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-forbidden-wildcard-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder: 'allowed.example' },
		path: '/dslogout',
		headers: { origin: 'https://some-other-origin.example' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.end()
})

tape('credential matching regression case 1', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		[dslabel]: {
			'/**': {
				'*': makeBasicCred()
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-wildcard-only-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder: 'anything' },
		path: '/dslogout',
		headers: { origin: 'https://some-other-origin.example' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.end()
})

tape('credential matching regression case 2', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		[dslabel]: {
			'/**': {
				'*': makeBasicCred()
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-literal-wildcard-origin-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder: 'anything' },
		path: '/dslogout',
		headers: { origin: 'https://*' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.end()
})

tape("/dslogout: applies the same result regardless of the host value's port", async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		[dslabel]: {
			'/**': {
				'example.com': { type: 'forbidden', dslabel, route: '/**' },
				'*': makeBasicCred()
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-hostname-host-precedence-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder: 'example.com:3000' },
		path: '/dslogout',
		headers: { origin: 'https://example.com:3000' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.end()
})

tape(
	'/dslogout: rejects a request when the resolved configuration differs from the one originally selected',
	async function (test) {
		test.timeoutAfter(500)
		test.plan(2)

		const creds: any = {
			[dslabel]: {
				'/**': {
					'sitea.com': makeBasicCred({ cookieId: 'cookie-a' }),
					'siteb.com': makeBasicCred({ cookieId: 'cookie-b' })
				}
			}
		}
		const auth = new Auth(creds, {}, {}, { port: 3000 })
		const sessionId = 'test-logout-cross-embedder-session-id'
		auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

		const app = makeApp(auth)
		const req = {
			query: { dslabel, embedder: 'sitea.com' },
			path: '/dslogout',
			headers: { origin: 'https://siteb.com' },
			cookies: { 'cookie-a': sessionId }
		}
		const res = makeMockRes()

		await app.routes['/dslogout'].post(req, res)
		test.equal(res.statusCode, 401, 'should set 401')
		test.equal(auth.sessions.get(dslabel)?.get(sessionId)?.time !== undefined, true, 'should not remove the session')
		test.end()
	}
)

tape("/dslogout: validates against the session's own stored configuration", async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const sharedCookieId = 'shared-cookie-name'
	const creds: any = {
		[dslabel]: {
			'/**': {
				'sitea.com': makeBasicCred({ cookieId: sharedCookieId }),
				'siteb.com': makeBasicCred({ cookieId: sharedCookieId })
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-issuing-embedder-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', embedder: 'sitea.com' }]]))

	const app = makeApp(auth)
	const req2 = {
		query: { dslabel, embedder: 'siteb.com' },
		path: '/dslogout',
		headers: { origin: 'https://siteb.com' },
		cookies: { [sharedCookieId]: sessionId }
	}
	const res2 = makeMockRes()

	await app.routes['/dslogout'].post(req2, res2)
	test.equal(res2.statusCode, 401, 'should set 401')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId)?.time !== undefined, true, 'should not remove the session')
	test.end()
})

tape('/dslogout: does not exempt a request based on an unrelated Authorization header', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuthWithBasic()
	const sessionId = 'test-logout-authz-unrelated-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { authorization: 'Bearer not-a-real-token', origin: 'https://other.example' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.end()
})

tape('/dslogout: does not exempt a request whose token is not cryptographically verified', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuthWithBasic()
	// an invalid token whose last 20 characters happen to equal an existing session id; the
	// cached entry is shaped like a real one (dslabel/embedder/route) so a cache-based shortcut
	// would treat it as a legitimate match without verifying this token's signature
	const garbageToken = 'not-a-valid-jwt-at-all-' + 'X'.repeat(30)
	const sessionId = garbageToken.slice(-20)
	auth.sessions.set(
		dslabel,
		new Map([[sessionId, { dslabel, embedder, route: '/**', time: Date.now(), ip: '127.0.0.1' }]])
	)

	const app = makeApp(auth)
	const b64token = Buffer.from(garbageToken).toString('base64')
	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { authorization: `Bearer ${b64token}`, origin: 'https://other.example' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.end()
})

tape('/dslogout: exempts a request authenticated via a valid Authorization header', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuthWithBasic()
	const app = makeApp(auth)
	const encodedPwd = Buffer.from(password).toString('base64')

	const loginReq = {
		query: { dslabel, embedder },
		path: '/dslogin',
		headers: { authorization: `Basic ${encodedPwd}` }
	}
	const loginRes = makeMockRes()
	await app.routes['/dslogin'].post(loginReq, loginRes)
	const jwt = loginRes.sentData?.jwt
	const sessionId = jwt.slice(-20)
	const b64token = Buffer.from(jwt).toString('base64')

	const req = {
		query: { dslabel, embedder },
		path: '/dslogout',
		headers: { authorization: `Bearer ${b64token}`, origin: 'https://other.example' },
		cookies: { [headerKey]: sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.end()
})

tape('/dslogout: succeeds for a bearer token tied to a custom route key', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const creds: any = { [dslabel]: { burden: { [embedder]: makeJwtCred({ route: 'burden' }) } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const app = makeApp(auth)

	const q = { dslabel, embedder, route: 'burden' }
	const cred = auth.getRouteCred(dslabel, ['burden'], embedder)
	const loginRes = makeMockRes()
	const jwt = auth.getSignedJwt(
		{ ip: '127.0.0.1', headers: {} },
		loginRes,
		q,
		cred,
		{},
		auth.maxSessionAge,
		'user@test.com',
		auth.sessions
	)
	const sessionId = jwt.slice(-20)
	const b64token = Buffer.from(jwt).toString('base64')

	const req = {
		query: { dslabel, embedder, route: 'burden' },
		path: '/dslogout',
		headers: { authorization: `Bearer ${b64token}`, origin: 'https://other.example' },
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove the session')
	test.end()
})

tape('/dslogout: accepts a request when the host value includes a matching port', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const portEmbedder = 'localhost:3000'
	const creds: any = { [dslabel]: { '/**': { [portEmbedder]: makeBasicCred() } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-port-qualified-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder: portEmbedder },
		path: '/dslogout',
		headers: { origin: 'https://localhost:3000' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.end()
})

tape('/dslogout: finds the session cookie under a customized name', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const customCookieId = 'custom-cookie-name'
	const creds: any = { [dslabel]: { '/**': { 'sitea.com': makeBasicCred({ cookieId: customCookieId }) } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-origin-fallback-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel }, // no embedder supplied
		path: '/dslogout',
		headers: { origin: 'https://sitea.com' },
		cookies: { [customCookieId]: sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove the session')
	test.end()
})

tape('/dslogout: prefers the more specific configuration match', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const wildcardTestCookieId = 'custom-cookie-name-2'
	const creds: any = {
		[dslabel]: {
			'/**': {
				'sitea.com': makeBasicCred({ cookieId: wildcardTestCookieId }),
				'*': { type: 'forbidden', dslabel, route: '/**' }
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const sessionId = 'test-logout-wildcard-fallback-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel }, // no embedder supplied
		path: '/dslogout',
		headers: { origin: 'https://sitea.com' },
		cookies: { [wildcardTestCookieId]: sessionId }
	}
	const res = makeMockRes()

	await app.routes['/dslogout'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove the session')
	test.end()
})

// ─────────────────────────────────────────
// POST /jwt-status
// ─────────────────────────────────────────

tape('/jwt-status: returns ok when no credential is required', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	// Use unknown dslabel so getRequiredCred returns falsy
	const req = {
		query: { dslabel: 'no-cred-ds', embedder },
		path: '/jwt-status',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/jwt-status'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok when no cred required')
	test.equal(res.statusCode, 200, 'should return 200 status')
	test.end()
})

tape('/jwt-status: returns 401 when jwt header is missing', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, route: 'termdb' },
		path: '/jwt-status',
		headers: {} // no headerKey header
	}
	const res = makeMockRes()

	await app.routes['/jwt-status'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 when jwt header is missing')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('/jwt-status: returns 401 when jwt signature is invalid', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	const badToken = jsonwebtoken.sign({ iat: time, exp: time + 300 }, 'wrong-secret', jwtSignOpts)
	const req = {
		query: { dslabel, embedder, route: 'termdb' },
		path: '/jwt-status',
		headers: { [headerKey]: badToken }
	}
	const res = makeMockRes()

	await app.routes['/jwt-status'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for invalid jwt signature')
	test.ok(res.sentData?.error || res.sentData?.message, 'should send an error or message')
	test.end()
})

tape('/jwt-status: returns ok with new session jwt on valid login token', async function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	// Login token: no dslabel in payload (triggers getSignedJwt), include ip for IP check
	const loginToken = jsonwebtoken.sign(
		{ iat: time, exp: time + 300, email: 'user@test.com', ip: '127.0.0.1' },
		secret,
		jwtSignOpts
	)
	const req = {
		query: { dslabel, embedder, route: 'termdb' },
		path: '/jwt-status',
		headers: { [headerKey]: loginToken },
		ip: '127.0.0.1',
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/jwt-status'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok on valid login token')
	test.equal(res.statusCode, 200, 'should return 200 status')
	test.ok(res.sentData?.jwt, 'should return a new session jwt')
	test.equal(res.sentData?.route, 'termdb', 'should return the route in the response')
	test.end()
})

tape(
	'/jwt-status: returns ok and generates new session jwt even when session token is provided',
	async function (test) {
		test.timeoutAfter(500)
		test.plan(3)

		const auth = makeAuthWithJwt()
		const app = makeApp(auth)
		// a jwt with a dslabel, but without the embedder and route of a session jwt from getSignedJwt(),
		// is not a session jwt: a new session jwt is generated
		const sessionToken = jsonwebtoken.sign(
			{ iat: time, exp: time + 300, dslabel, email: 'user@test.com', ip: '127.0.0.1' },
			secret,
			jwtSignOpts
		)
		const req = {
			query: { dslabel, embedder, route: 'termdb' },
			path: '/jwt-status',
			headers: { [headerKey]: sessionToken },
			ip: '127.0.0.1',
			cookies: {}
		}
		const res = makeMockRes()

		await app.routes['/jwt-status'].post(req, res)
		test.equal(res.sentData?.status, 'ok', 'should return ok when a session token is provided')
		test.equal(res.statusCode, 200, 'should return 200')
		// A new session jwt is generated (not the same as the input token)
		test.ok(res.sentData?.jwt, 'should return a new session jwt')
		test.end()
	}
)

tape('/jwt-status: returns the same session jwt when one from getSignedJwt() is provided', async function (test) {
	test.timeoutAfter(500)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	const post = async (token, q: any = {}) => {
		const req = {
			query: { dslabel, embedder, route: 'termdb', ...q },
			path: '/jwt-status',
			headers: { [headerKey]: token },
			ip: '127.0.0.1',
			cookies: {}
		}
		const res = makeMockRes()
		await app.routes['/jwt-status'].post(req, res)
		return res
	}

	const embedderToken = jsonwebtoken.sign(
		{ iat: time, exp: time + 300, email: 'user@test.com', ip: '127.0.0.1' },
		secret,
		jwtSignOpts
	)
	const sessionJwt = (await post(embedderToken)).sentData?.jwt
	const payload: any = jsonwebtoken.decode(sessionJwt)
	test.equal(payload?.dslabel, dslabel, 'should return a session jwt of the dataset for a jwt of the embedder')

	const res = await post(sessionJwt)
	test.equal(res.statusCode, 200, 'should return 200 for the session jwt')
	test.equal(res.sentData?.status, 'ok', 'should return ok for the session jwt')
	test.equal(res.sentData?.jwt, sessionJwt, 'should return the same session jwt, with the same expiration time')

	// another server process, which has not tracked the session
	const auth1 = makeAuthWithJwt()
	const req1 = {
		query: { dslabel, embedder, route: 'termdb' },
		path: '/jwt-status',
		headers: { [headerKey]: sessionJwt },
		ip: '127.0.0.1',
		cookies: {}
	}
	const res1 = makeMockRes()
	await makeApp(auth1).routes['/jwt-status'].post(req1, res1)
	test.equal(res1.sentData?.jwt, sessionJwt, 'should return the same session jwt on another server process')
	const id = auth1.getSessionIdFromJwt(sessionJwt)
	test.equal(auth1.sessions.get(dslabel)?.get(id)?.time, payload.time, 'should track the session with its time')
	test.ok(res1.headers['Set-Cookie']?.startsWith(`${headerKey}=${id};`), 'should set the cookie of the session')

	// a cred of another dataset with the same secret
	const otherDs = 'OtherTestDs'
	const creds: any = {
		[dslabel]: { termdb: { [embedder]: makeJwtCred() } },
		[otherDs]: { termdb: { [embedder]: makeJwtCred({ dslabel: otherDs }) } }
	}
	const app2 = makeApp(new Auth(creds, {}, {}, { port: 3000 }))
	const req2 = {
		query: { dslabel: otherDs, embedder, route: 'termdb' },
		path: '/jwt-status',
		headers: { [headerKey]: sessionJwt },
		ip: '127.0.0.1',
		cookies: {}
	}
	const res2 = makeMockRes()
	await app2.routes['/jwt-status'].post(req2, res2)
	test.equal(res2.statusCode, 401, 'should return 401 for the session jwt of another dataset')
	test.notOk(res2.sentData?.jwt, 'should not return a jwt for another dataset')

	// a cred of the same dataset and secret, for another route
	const creds3: any = { [dslabel]: { '/**': { [embedder]: makeJwtCred({ route: '/**' }) } } }
	const auth3 = new Auth(creds3, {}, {}, { port: 3000 })
	const res3 = makeMockRes()
	await makeApp(auth3).routes['/jwt-status'].post({ ...req1, query: { dslabel, embedder, route: '/**' } }, res3)
	test.equal(res3.statusCode, 401, 'should return 401 for the session jwt of another route')
	test.notOk(auth3.sessions.get(dslabel)?.size, 'should not track the session of another route')
	test.end()
})

tape('/jwt-status: clears cookie and returns error when jwt is expired', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	const expiredToken = jsonwebtoken.sign(
		{ iat: time - 7200, exp: time - 3600, email: 'user@test.com', ip: '127.0.0.1' },
		secret,
		jwtSignOpts
	)
	const req = {
		query: { dslabel, embedder, route: 'termdb' },
		path: '/jwt-status',
		headers: { [headerKey]: expiredToken },
		ip: '127.0.0.1',
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/jwt-status'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for expired token')
	test.ok(res.headers['Set-Cookie']?.includes(`${headerKey}=;`), 'should clear the cookie on error')
	test.end()
})

tape('/jwt-status: returns 401 when embedder query is missing but cred requires it', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// Use wildcard embedder ('*') so cred IS found even without q.embedder,
	// then getJwtPayload throws 'missing q.embedder'
	const creds: any = {
		[dslabel]: {
			termdb: {
				'*': makeJwtCred() // wildcard embedder
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const app = makeApp(auth)
	const loginToken = jsonwebtoken.sign({ iat: time, exp: time + 300, email: 'user@test.com' }, secret, jwtSignOpts)
	const req = {
		// No embedder in query - will reach getJwtPayload which throws 'missing q.embedder'
		query: { dslabel, route: 'termdb' },
		path: '/jwt-status',
		headers: { [headerKey]: loginToken },
		ip: '127.0.0.1',
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/jwt-status'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for missing embedder')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

// ─────────────────────────────────────────
// POST /authorizedActions
// ─────────────────────────────────────────

tape('/authorizedActions: returns ok when no credential is required', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	// No termdb-matching cred for 'authorizedActions' path check
	const req = {
		query: { dslabel: 'no-cred-ds', embedder, action: 'view', details: '{}' },
		path: '/authorizedActions',
		headers: {},
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok when no cred required')
	test.equal(res.statusCode, 200, 'should return 200')
	test.end()
})

tape('/authorizedActions: appends action to file and returns ok', async function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const actionFile = path.join(cachedir, 'authorizedActions')

	try {
		await fs.unlink(actionFile)
	} catch {
		// ok if it doesn't exist
	}

	const req = {
		query: { dslabel, embedder, action: 'download', details: JSON.stringify({ key: 'val' }) },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		// a same-embedder request, so it passes the credentialed-origin check
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok after appending action')
	test.equal(res.statusCode, 200, 'should return 200')

	const content = await fs.readFile(actionFile, 'utf8')
	test.ok(content.includes(dslabel), 'action file should include the dslabel')
	test.ok(content.includes('download'), 'action file should include the action name')
	test.end()
})

tape('/authorizedActions: finds the session cookie under a customized name', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const customCookieId = 'custom-cookie-name'
	const auth = makeAuthWithJwt({ cookieId: customCookieId })
	const sessionId = 'test-action-custom-cookie-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const actionFile = path.join(cachedir, 'authorizedActions')
	try {
		await fs.unlink(actionFile)
	} catch {
		// ok if it doesn't exist
	}

	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { [customCookieId]: sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')

	const content = await fs.readFile(actionFile, 'utf8')
	test.ok(content.includes('user@test.com'), 'action file should attribute the action to the session email')
	test.end()
})

tape('/authorizedActions: rejects a request from an unexpected origin', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-other-origin-session-id'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		headers: { origin: 'https://other.example' },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('/authorizedActions: returns 401 on file system error', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-fs-error'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app: any = { routes: {} as Record<string, any> }
	const methods = ['get', 'post', 'put', 'delete', 'all']
	for (const method of methods) {
		app[method] = (route: string, handler: any) => {
			if (!app.routes[route]) app.routes[route] = {}
			app.routes[route][method] = handler
		}
	}
	// Invalid cachedir to trigger file-write error
	setAuthRoutes(app, auth, '', { cachedir: '/nonexistent/path/to/nowhere' })

	const req = {
		query: { dslabel, embedder, action: 'export', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		// a same-embedder request, so it reaches the file write (and fails there, as intended)
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401 on write error')
	test.ok(res.sentData, 'should send error data')
	test.end()
})

tape('action-log route: validation case A', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		headers: { origin: 'https://' + embedder },
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case B', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-stale'
	const staleTime = Date.now() - auth.maxSessionAge - 1000
	auth.sessions.set(dslabel, new Map([[sessionId, { time: staleTime, ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case C', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-bad-action'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download\tx\t0\tx', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case D', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-big-details'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: 'x'.repeat(20000) },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case E', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-boundary-action'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'x'.repeat(100), details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should accept a value at the boundary')
	test.equal(res.statusCode, 200, 'should return 200')
	test.end()
})

tape('action-log route: validation case F', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-boundary-details'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	// MAX_DETAILS_LENGTH is measured on the serialized value, so account for the two
	// quote characters JSON.stringify() adds around a string input
	const req = {
		query: { dslabel, embedder, action: 'download', details: 'x'.repeat(9998) },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should accept a value at the boundary')
	test.equal(res.statusCode, 200, 'should return 200')
	test.end()
})

tape('action-log route: validation case G', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-bad-email'
	auth.sessions.set(dslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com\tx' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case H', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// a wildcard dslabel entry, as an open-ended deployment might configure, so a query
	// value does not have to match a specific key to resolve a cred
	const creds: any = { '*': { termdb: { [embedder]: makeJwtCred() } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const oddDslabel = 'ds\tx'
	const sessionId = 'test-action-session-id-bad-dslabel'
	auth.sessions.set(oddDslabel, new Map([[sessionId, { time: Date.now(), ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel: oddDslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case I', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-iat-only-fresh'
	const recentIat = Math.floor((Date.now() - 1000) / 1000)
	auth.sessions.set(dslabel, new Map([[sessionId, { iat: recentIat, ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should accept a value at the boundary')
	test.equal(res.statusCode, 200, 'should return 200')
	test.end()
})

tape('action-log route: validation case J', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-iat-only-stale'
	const staleIat = Math.floor((Date.now() - auth.maxSessionAge - 1000) / 1000)
	auth.sessions.set(dslabel, new Map([[sessionId, { iat: staleIat, ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case K', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-no-time-no-iat'
	auth.sessions.set(dslabel, new Map([[sessionId, { ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case L', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	// a shorter, credential-specific value should be used in place of the global default
	const auth = makeAuthWithJwt({ maxSessionAge: 5000 })
	const sessionId = 'test-action-session-id-cred-specific-age'
	auth.sessions.set(
		dslabel,
		new Map([[sessionId, { time: Date.now() - 6000, ip: '127.0.0.1', email: 'user@test.com' }]])
	)

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case M', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionToken = jsonwebtoken.sign(
		{
			dslabel,
			embedder,
			route: 'termdb',
			iat: time,
			time: Date.now(),
			ip: '127.0.0.1',
			email: 'user@test.com',
			exp: time + 3600
		},
		secret,
		jwtSignOpts
	)
	const b64token = Buffer.from(sessionToken).toString('base64')

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { authorization: `Bearer ${b64token}` },
		cookies: {}
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(res.statusCode, 200, 'should return 200')
	test.end()
})

tape('action-log route: validation case N', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-exp-only-stale'
	const pastExp = Math.floor(Date.now() / 1000) - 10
	auth.sessions.set(
		dslabel,
		new Map([[sessionId, { time: Date.now(), exp: pastExp, ip: '127.0.0.1', email: 'user@test.com' }]])
	)

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case O', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-future-time'
	const farFutureTime = Date.now() + auth.maxSessionAge * 2
	auth.sessions.set(dslabel, new Map([[sessionId, { time: farFutureTime, ip: '127.0.0.1', email: 'user@test.com' }]]))

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.statusCode, 401, 'should return 401')
	test.ok(res.sentData?.error, 'should send an error message')
	test.end()
})

tape('action-log route: validation case P', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt()
	const sessionId = 'test-action-session-id-slight-skew'
	auth.sessions.set(
		dslabel,
		new Map([[sessionId, { time: Date.now() + 1000, ip: '127.0.0.1', email: 'user@test.com' }]])
	)

	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, action: 'download', details: '{}' },
		path: '/authorizedActions',
		ip: '127.0.0.1',
		headers: { origin: 'https://' + embedder },
		cookies: { 'x-ds-access-token': sessionId }
	}
	const res = makeMockRes()

	await app.routes['/authorizedActions'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok')
	test.equal(res.statusCode, 200, 'should return 200')
	test.end()
})

// ─────────────────────────────────────────
// POST /demoToken
// ─────────────────────────────────────────

tape('/demoToken: returns 401 for invalid genome', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuthWithJwt({}, {} /* empty genomes */)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user' },
		path: '/demoToken',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for invalid genome')
	test.ok(String(res.sentData?.error).includes('invalid genome'), 'should mention invalid genome')
	test.end()
})

tape('/demoToken: returns 401 for invalid dslabel', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const genomes = { hg38: { datasets: {} } }
	const auth = makeAuthWithJwt({}, genomes)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user' },
		path: '/demoToken',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for invalid dslabel')
	test.ok(String(res.sentData?.error).includes('invalid dslabel'), 'should mention invalid dslabel')
	test.end()
})

tape('/demoToken: returns 401 when ds.demoJwtInput is missing', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const genomes = { hg38: { datasets: { [dslabel]: {} } } } // no demoJwtInput
	const auth = makeAuthWithJwt({}, genomes)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user' },
		path: '/demoToken',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 when demoJwtInput is missing')
	test.ok(String(res.sentData?.error).includes('demoJwtInput'), 'should mention missing demoJwtInput')
	test.end()
})

tape('/demoToken: returns ok when no credential is required for the dataset', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const genomes = { hg38: { datasets: { 'no-cred-ds': { demoJwtInput: { user: {} } } } } }
	const auth = makeAuthWithJwt({}, genomes)
	const app = makeApp(auth)
	// Use a dslabel not in creds so getRequiredCred returns falsy
	const req = {
		query: { dslabel: 'no-cred-ds', embedder, genome: 'hg38', role: 'user' },
		path: '/demoToken',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok when no cred required')
	test.equal(res.statusCode, 200, 'should return 200')
	test.end()
})

tape('/demoToken: returns 401 when cred has no demoToken config', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const genomes = { hg38: { datasets: { [dslabel]: { demoJwtInput: { user: {} } } } } }
	const auth = makeAuthWithJwt({}, genomes) // no demoToken in cred
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user', route: 'termdb' },
		path: '/demoToken',
		headers: {}
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 when demoToken config missing')
	test.ok(
		String(res.sentData?.error).includes('demoToken requests are not accepted'),
		'should mention demoToken requests are not accepted'
	)
	test.end()
})

tape('/demoToken: returns 401 when role is not in demoToken.roles', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const demoToken = {
		secret,
		roles: ['admin'],
		referers: ['example.com'],
		computedByRole: {}
	}
	const genomes = { hg38: { datasets: { [dslabel]: { demoJwtInput: { admin: {} } } } } }
	const auth = makeAuthWithJwt({ demoToken }, genomes)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user', route: 'termdb' }, // 'user' not in roles
		path: '/demoToken',
		headers: { referer: 'https://example.com/test' }
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 for unsupported role')
	test.ok(String(res.sentData?.error).includes('not supported for role'), 'should mention role is not supported')
	test.end()
})

tape('/demoToken: returns 401 when referer does not match', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const demoToken = {
		secret,
		roles: ['user'],
		referers: ['example.com'],
		computedByRole: {}
	}
	const genomes = { hg38: { datasets: { [dslabel]: { demoJwtInput: { user: {} } } } } }
	const auth = makeAuthWithJwt({ demoToken }, genomes)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user', route: 'termdb' },
		path: '/demoToken',
		headers: { referer: 'https://other-site.com/page' } // does not match 'example.com'
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.statusCode, 401, 'should set 401 when referer does not match')
	test.ok(String(res.sentData?.error).includes('not accepted from referer'), 'should mention referer is not accepted')
	test.end()
})

tape('/demoToken: returns ok with new jwt on successful demo token request', async function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	const demoSecret = 'demo-token-secret' // pragma: allowlist secret
	const demoToken = {
		secret: demoSecret,
		roles: ['user'],
		referers: ['example.com'],
		computedByRole: {}
	}
	const genomes = {
		hg38: {
			datasets: {
				[dslabel]: {
					demoJwtInput: {
						user: { datasets: [dslabel] }
					}
				}
			}
		}
	}
	const auth = makeAuthWithJwt({ demoToken }, genomes)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user', route: 'termdb' },
		path: '/demoToken',
		headers: { referer: 'https://example.com/demo' },
		ip: '127.0.0.1'
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok on successful demo token request')
	test.equal(res.statusCode, 200, 'should return 200')
	test.ok(res.sentData?.fakeTokensByRole?.user, 'should return a fakeToken for the requested role')

	const decoded: any = jsonwebtoken.decode(res.sentData.fakeTokensByRole.user)
	test.deepEqual(decoded?.datasets, [dslabel], 'should include the dataset in the token payload')
	test.end()
})

tape('/demoToken: returns cached jwt when not close to expiring', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const demoSecret = 'demo-token-secret-2' // pragma: allowlist secret
	const cachedJwt = 'cached-jwt-value'
	const futureExp = Date.now() + 3600000 // 1 hour from now (well above 60 second buffer)
	const demoToken = {
		secret: demoSecret,
		roles: ['user'],
		referers: ['example.com'],
		computedByRole: {
			user: { jwt: cachedJwt, exp: futureExp }
		}
	}
	const genomes = { hg38: { datasets: { [dslabel]: { demoJwtInput: { user: {} } } } } }
	const auth = makeAuthWithJwt({ demoToken }, genomes)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user', route: 'termdb' },
		path: '/demoToken',
		headers: { referer: 'https://example.com/demo' }
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok when using cached token')
	test.equal(res.statusCode, 200, 'should return 200')
	test.equal(res.sentData?.fakeTokensByRole?.user, cachedJwt, 'should return the cached jwt without regenerating')
	test.end()
})

tape('/demoToken: generates new jwt when cached token is close to expiring', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const demoSecret = 'demo-token-secret-3' // pragma: allowlist secret
	const oldJwt = 'expiring-jwt-value'
	const nearlyExpiredTime = Date.now() + 30000 // 30 seconds from now (within the 60 second buffer)
	const demoToken = {
		secret: demoSecret,
		roles: ['user'],
		referers: ['example.com'],
		computedByRole: {
			user: { jwt: oldJwt, exp: nearlyExpiredTime }
		}
	}
	const genomes = { hg38: { datasets: { [dslabel]: { demoJwtInput: { user: { datasets: [dslabel] } } } } } }
	const auth = makeAuthWithJwt({ demoToken }, genomes)
	const app = makeApp(auth)
	const req = {
		query: { dslabel, embedder, genome: 'hg38', role: 'user', route: 'termdb' },
		path: '/demoToken',
		headers: { referer: 'https://example.com/demo' },
		ip: '127.0.0.1'
	}
	const res = makeMockRes()

	await app.routes['/demoToken'].post(req, res)
	test.equal(res.sentData?.status, 'ok', 'should return ok when regenerating expired token')
	test.equal(res.statusCode, 200, 'should return 200')
	test.notEqual(res.sentData?.fakeTokensByRole?.user, oldJwt, 'should generate a new jwt, not the old one')
	test.end()
})

// ─────────────────────────────────────────
// auth middleware + route handler flow under a configured basepath
// ─────────────────────────────────────────

const flowBasepath = '/api'
const flowAuthApi = {
	getNonsensitiveInfo: () => ({ forbiddenRoutes: [], clientAuthResult: {} }),
	mayAdjustFilter: () => {},
	isUserLoggedIn: () => true
}

// Registers the auth middleware and auth routes on the same mock app, and returns a function that
// sends a request through the middleware, then to the registered handler the way Express would route it:
// case-insensitive and ignoring a trailing slash, without stripping the basepath from req.path.
// A data route that is protected by a route-level middleware is also simulated, the way augen.setRoutes()
// would register the /termdb/matrix route with its RouteApi.middlewares.
function makeFlow(auth: Auth) {
	// same as AuthApi.maySetAuthRoutes(), which sets auth.basepath from the route registration basepath
	auth.basepath = flowBasepath
	const app = makeApp(auth, flowBasepath)
	const middlewares: any[] = []
	app.use = (handler: any) => middlewares.push(handler)
	setAuthMiddleware(app, {}, flowAuthApi, auth)
	const { termdb } = getProtectedRouteMiddlewares(flowAuthApi, auth)
	const routeMiddlewares = { [flowBasepath + '/termdb/matrix']: [termdb] }

	return async function send(req: any) {
		req.cookies = req.cookies || {}
		req.headers = req.headers || {}
		req.ip = req.ip || '127.0.0.1'
		const res = makeMockRes()
		let nextCalled = false
		middlewares[0](req, res, () => (nextCalled = true))
		if (!nextCalled) return { res, nextCalled }
		const dataRoute = Object.keys(routeMiddlewares).find(r => r.toLowerCase() == normalizeReqPath(req.path))
		for (const middleware of routeMiddlewares[dataRoute as string] || []) {
			nextCalled = false
			middleware(req, res, () => (nextCalled = true))
			if (!nextCalled) return { res, nextCalled }
		}
		const route = Object.keys(app.routes).find(r => r.toLowerCase() == normalizeReqPath(req.path))
		if (route && app.routes[route].post) await app.routes[route].post(req, res)
		return { res, nextCalled, route }
	}
}

tape(
	'auth flow: /jwt-status variants under a basepath establish a session for protected routes',
	async function (test) {
		test.timeoutAfter(1000)

		for (const path of ['/API/JWT-STATUS', '/api/jwt-status/', '/Api/Jwt-Status']) {
			const auth = makeAuthWithJwt()
			const send = makeFlow(auth)
			const loginToken = jsonwebtoken.sign(
				{ iat: time, exp: time + 300, email: 'user@test.com', ip: '127.0.0.1' },
				secret,
				jwtSignOpts
			)

			const login = await send({
				query: { dslabel, embedder, route: 'termdb' },
				path,
				headers: { [headerKey]: loginToken }
			})
			test.ok(login.nextCalled, `should let '${path}' through the middleware`)
			test.equal(login.route, '/api/jwt-status', `should route '${path}' to the /api/jwt-status handler`)
			test.equal(login.res.sentData?.status, 'ok', `should return ok for '${path}'`)
			test.ok(login.res.sentData?.jwt, `should return a session jwt for '${path}'`)
			test.equal(login.res.sentData?.route, 'termdb', `should return the cred route for '${path}'`)
			test.equal(auth.sessions.get(dslabel)?.size || 0, 1, `should establish a session for '${path}'`)

			const protectedPath = '/API/TERMDB/MATRIX/'
			const anon = await send({ query: { dslabel, embedder }, path: protectedPath })
			test.notOk(anon.nextCalled, `should reject '${protectedPath}' without a session`)
			test.equal(anon.res.statusCode, 401, `should set 401 for '${protectedPath}' without a session`)

			const b64token = Buffer.from(login.res.sentData?.jwt || '').toString('base64')
			const authed = await send({
				query: { dslabel, embedder },
				path: protectedPath,
				headers: { authorization: `Bearer ${b64token}` }
			})
			test.ok(authed.nextCalled, `should allow '${protectedPath}' with the session from '${path}'`)
		}
		test.end()
	}
)

tape('auth flow: /dslogin and /dslogout variants under a basepath', async function (test) {
	test.timeoutAfter(1000)

	const creds: any = { [dslabel]: { '/**': { [embedder]: makeBasicCred() } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const send = makeFlow(auth)
	const encodedPwd = Buffer.from(password).toString('base64')

	const login = await send({
		query: { dslabel, embedder },
		path: '/API/DSLOGIN/',
		headers: { authorization: `Basic ${encodedPwd}` }
	})
	test.ok(login.nextCalled, 'should let /API/DSLOGIN/ through the middleware')
	test.equal(login.route, '/api/dslogin', 'should route /API/DSLOGIN/ to the /api/dslogin handler')
	test.equal(login.res.sentData?.status, 'ok', 'should return ok for /API/DSLOGIN/')
	test.ok(login.res.sentData?.jwt, 'should return a session jwt for /API/DSLOGIN/')
	const sessionId = login.res.sentData?.jwt?.slice(-20)
	test.ok(sessionId && auth.sessions.get(dslabel)?.get(sessionId), 'should establish a session for /API/DSLOGIN/')

	const logout = await send({
		query: { dslabel, embedder },
		path: '/Api/DsLogout/',
		// a same-embedder request, so it passes the credentialed-origin check
		headers: { origin: 'https://' + embedder },
		cookies: { [headerKey]: sessionId }
	})
	test.ok(logout.nextCalled, 'should let /Api/DsLogout/ through the middleware')
	test.equal(logout.res.sentData?.status, 'ok', 'should return ok for /Api/DsLogout/')
	test.equal(auth.sessions.get(dslabel)?.get(sessionId), undefined, 'should remove the session for /Api/DsLogout/')
	test.end()
})
