/*
	Request-based tests for the server-wide credential, the dsCredentials '*' dslabel entry that replaced the
	legacy serverconfig.jwt option, see server/src/auth/README.md.

	These tests send real HTTP requests to a fully launched server (see server/test/testServer.ts), so that
	the app-level server-wide middleware, the auth middleware, and the auth routes are verified to work together.
	The unit tests in server/src/auth/test/AuthApi.serverWide.unit.spec.ts test the same checks in isolation.

	- the server does not start with a legacy serverconfig.jwt entry, or with a '*' entry that cannot be applied
	- every request needs a valid embedder token, except the login routes
	- a session that was established with a dataset's own credential is accepted for that dataset

	Run from the server dir:
	npm run test:request
*/

import tape from 'tape'
import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts } from '../auth/auth.jwtOptions.ts'
import { startTestServer, type TestServer } from '../../test/testServer.ts'

const secret = 'server-wide-request-test-secret' // pragma: allowlist secret
const dsSecret = 'server-wide-request-test-ds-secret' // pragma: allowlist secret
const headerKey = 'x-ds-access-token'
const genome = 'hg38-test'
const dslabel = 'TermdbTest'
const embedder = 'portal.example.org'
const base = `genome=${genome}&dslabel=${dslabel}&embedder=${embedder}`

const dsCredentials = {
	'*': { '*': { [embedder]: { type: 'jwt', secret } } },
	// a dataset credential with another secret, to establish a dataset session
	[dslabel]: { termdb: { [embedder]: { type: 'jwt', secret: dsSecret } } }
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- server-wide credential requests -***-')
	test.end()
})

tape('server-wide credential: the server does not start with a credential that it cannot apply', async test => {
	test.timeoutAfter(300000)
	const cases: [string, any, RegExp][] = [
		[
			'a legacy serverconfig.jwt entry',
			{ jwt: { permissioncheck: 'some_permission' } },
			/serverconfig\.jwt is no longer supported/
		],
		['a * entry without embedders', { dsCredentials: { '*': { '*': {} } } }, /at least one embedder entry/],
		[
			'a * entry with a basic credential',
			{ dsCredentials: { '*': { '*': { [embedder]: { type: 'basic', secret } } } } },
			/credential types/
		],
		[
			'a * entry with a credential of the type open',
			{ dsCredentials: { '*': { '*': { [embedder]: { type: 'jwt', secret }, '*': { type: 'open' } } } } },
			/type 'open' is no longer supported/
		],
		[
			'a dataset entry with a credential of the type open',
			{
				dsCredentials: {
					[dslabel]: { termdb: { [embedder]: { type: 'jwt', secret: dsSecret }, '*': { type: 'open' } } }
				}
			},
			/type 'open' is no longer supported/
		],
		[
			'a * entry with a route other than *',
			{ dsCredentials: { '*': { termdb: { [embedder]: { type: 'jwt', secret } } } } },
			/only a '\*' route/
		]
	]
	for (const [label, overrides, reason] of cases) {
		try {
			const server = await startTestServer(overrides, { expectStartupError: true })
			await server.stop()
			test.fail(`should not start with ${label}`)
		} catch (e: any) {
			test.match(String(e?.logs), reason, `should not start with ${label}`)
		}
	}
	test.end()
})

let server: TestServer

tape('server-wide credential: start server', async test => {
	test.timeoutAfter(90000)
	server = await startTestServer({ dsCredentials })
	test.pass(`server is listening at ${server.url}`)
	test.end()
})

tape('server-wide credential: every request needs a valid embedder token', async test => {
	test.timeoutAfter(10000)
	for (const [path, query] of [
		['/genomes', `embedder=${embedder}`],
		['/termdb/config', base]
	]) {
		const missing = await get(path, query)
		test.equal(missing.status, 401, `should respond with 401 for ${path} without a token`)
		test.match(String(missing.body.error), /missing credentials/, `should report the missing credentials`)

		const valid = await get(path, query, { [headerKey]: sign() })
		test.equal(valid.status, 200, `should respond with 200 for ${path} with a valid token`)

		const wrongSecret = await get(path, query, { [headerKey]: sign({}, 'wrong-secret') }) // pragma: allowlist secret
		test.equal(wrongSecret.status, 401, `should respond with 401 for ${path} with a token of another secret`)

		const expired = await get(path, query, { [headerKey]: sign({ iat: now() - 7200, exp: now() - 3600 }) })
		test.equal(expired.status, 401, `should respond with 401 for ${path} with an expired token`)
	}

	// the embedder in a POST request body is used, since this check runs before the body is merged into req.query
	const postReq = await post('/genomes', { embedder })
	test.equal(postReq.status, 401, `should respond with 401 for a POST request without a token`)
	const postValid = await post('/genomes', { embedder }, { [headerKey]: sign() })
	test.equal(postValid.status, 200, `should respond with 200 for a POST request with a valid token`)
	test.end()
})

tape('server-wide credential: embedder entries', async test => {
	test.timeoutAfter(10000)
	const unlisted = await get('/genomes', 'embedder=other.example.org', { [headerKey]: sign() })
	test.equal(unlisted.status, 403, `should respond with 403 for an embedder that is not listed`)

	// without an embedder parameter, the request host is used, which is not listed
	const noEmbedder = await get('/genomes', '', { [headerKey]: sign() })
	test.equal(noEmbedder.status, 403, `should respond with 403 for a request host that is not listed`)

	test.end()
})

tape('server-wide credential: the login routes do not need the embedder token', async test => {
	test.timeoutAfter(10000)
	const health = await get('/healthcheck', '')
	test.equal(health.status, 200, `should respond with 200 for /healthcheck`)

	// the /jwt-status route is reached, and responds to the missing dataset token itself
	const noToken = await post('/jwt-status', { genome, dslabel, embedder })
	test.equal(noToken.status, 401, `should reach /jwt-status, and reject a missing dataset token`)
	test.match(String(noToken.body.error), new RegExp(`missing header\\['${headerKey}'\\]`), `should ask for a token`)
	test.end()
})

tape('server-wide credential: a dataset session is accepted for that dataset', async test => {
	test.timeoutAfter(10000)
	const login = await post(
		'/jwt-status',
		{ genome, dslabel, embedder, route: 'termdb' },
		{ [headerKey]: sign({ email: 'user@test.tld' }, dsSecret) }
	)
	test.equal(login.status, 200, `should log in to the dataset with its own credential`)
	test.ok(login.body.jwt, `should issue a session jwt`)

	const session = await get('/termdb/config', base, bearer(login.body.jwt))
	test.equal(session.status, 200, `should respond with 200 for the dataset of the session, without the embedder token`)

	const noDslabel = await get('/genomes', `embedder=${embedder}`, bearer(login.body.jwt))
	test.equal(
		noDslabel.status,
		401,
		`should respond with 401 for a request without a dslabel, without the embedder token`
	)
	test.end()
})

tape('server-wide credential: stop server', async test => {
	await server?.stop()
	test.end()
})

/*************************
 reusable helper functions
**************************/

function now() {
	return Math.floor(Date.now() / 1000)
}

// the ip is checked against the request address, see Auth.checkIPaddress()
function sign(payload: any = {}, key = secret) {
	return jsonwebtoken.sign({ iat: now(), exp: now() + 3600, ip: '127.0.0.1', ...payload }, key, jwtSignOpts)
}

function bearer(jwt: string) {
	return { authorization: `Bearer ${Buffer.from(jwt || '').toString('base64')}` }
}

async function get(path: string, query: string, headers = {}) {
	const res = await fetch(`${server.url}${path}${query ? '?' + query : ''}`, { headers })
	return { status: res.status, body: await parseBody(res) }
}

async function post(path: string, body: any, headers = {}) {
	const res = await fetch(`${server.url}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...headers },
		body: JSON.stringify(body)
	})
	return { status: res.status, body: await parseBody(res) }
}

async function parseBody(res: Response) {
	const text = await res.text()
	try {
		return JSON.parse(text)
	} catch {
		return { text }
	}
}
