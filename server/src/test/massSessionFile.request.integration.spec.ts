/*
	Request-based tests for the login that the /massSessionFile route requires for a session of a dataset
	that has a credential for all routes, with a fully launched server, see server/test/testServer.ts.

	Run from the server dir:
	npm run test:request
*/

import tape from 'tape'
import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts } from '../auth/auth.jwtOptions.ts'
import { startTestServer, type TestServer } from '../../test/testServer.ts'

const secret = 'request-test-secret' // pragma: allowlist secret
const headerKey = 'x-ds-access-token'
const genome = 'hg38-test'
const dslabel = 'TermdbTest'
// a session of the dataset, which was saved from the embedder
const file = 'files/hg38/TermdbTest/TermdbTest_massSession.json'
const embedder = 'portal.example.org'
const jwtCred = { type: 'jwt', secret, headerKey }
const requiresLogin = {
	error: 'requires login',
	dslabel,
	embedder: { origin: `https://${embedder}`, href: `https://${embedder}/app` }
}

tape('\n', test => {
	test.comment('-***- massSessionFile requests -***-')
	test.end()
})

tape('a dataset with a credential for all routes', async test => {
	test.timeoutAfter(120000)
	const server = await startTestServer({ dsCredentials: { [dslabel]: { '*': { [embedder]: jwtCred } } } })
	test.teardown(() => server.stop())

	for (const [label, query] of Object.entries<Record<string, string>>({
		'an unlisted embedder': { file },
		'the embedder': { file, embedder }
	})) {
		const res = await get(server, query)
		test.equal(res.status, 401, `should respond with 401 without a session, for ${label}`)
		test.deepEqual(res.body, requiresLogin, `should respond with the dataset to log in to, for ${label}`)
	}

	const withDslabel = await get(server, { file, dslabel, embedder })
	test.equal(withDslabel.status, 401, `should respond with 401 without a session, for a request with the dataset`)
	test.equal(withDslabel.body.state, undefined, `should not send the state for a request with the dataset`)

	const notSession = await get(server, { file: 'files/hg38/TermdbTest/TermdbTest_matrix.json', embedder })
	test.deepEqual(notSession.body, { error: 'invalid session file' }, `should not name a dataset for another file`)

	const login = await fetch(`${server.url}/jwt-status`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...loginHeaders() },
		body: JSON.stringify({ genome, dslabel, embedder })
	}).then(r => r.json())
	if (!login.jwt) {
		test.fail(`missing session jwt: ${JSON.stringify(login)}`)
		test.end()
		return
	}
	const headers = { authorization: `Bearer ${Buffer.from(login.jwt).toString('base64')}` }

	for (const [label, query] of Object.entries<Record<string, string>>({
		'with the dataset': { file, dslabel, embedder },
		'without the dataset': { file, embedder }
	})) {
		const res = await get(server, query, headers)
		test.equal(res.status, 200, `should respond with 200 to a request with a session, ${label}`)
		test.deepEqual(res.body.state?.vocab, { genome, dslabel }, `should send the state, ${label}`)
	}

	const unlisted = await get(server, { file, embedder: 'other.org' }, headers)
	test.equal(unlisted.status, 401, `should respond with 401 to a session of the embedder, for an unlisted embedder`)
	test.equal(unlisted.body.state, undefined, `should not send the state for an unlisted embedder`)

	const forged = jsonwebtoken.sign({ ...jsonwebtoken.decode(login.jwt) }, 'wrong-secret', jwtSignOpts)
	const res = await get(
		server,
		{ file, embedder },
		{ authorization: `Bearer ${Buffer.from(forged).toString('base64')}` }
	)
	test.equal(res.status, 401, `should respond with 401 to a forged session jwt`)
	test.equal(res.body.state, undefined, `should not send the state for a forged session jwt`)
	test.end()
})

tape('a dataset with a termdb credential', async test => {
	test.timeoutAfter(120000)
	const server = await startTestServer({ dsCredentials: { [dslabel]: { termdb: { '*': jwtCred } } } })
	test.teardown(() => server.stop())
	const res = await get(server, { file, embedder })
	test.equal(res.status, 200, `should respond with 200 without a session`)
	test.deepEqual(res.body.state?.vocab, { genome, dslabel }, `should send the state without a session`)
	test.end()
})

function loginHeaders() {
	const iat = Math.floor(Date.now() / 1000)
	const payload = { iat, exp: iat + 3600, email: 'user@test.tld', ip: '127.0.0.1' }
	return { [headerKey]: jsonwebtoken.sign(payload, secret, jwtSignOpts) }
}

async function get(server: TestServer, query: Record<string, string>, headers = {}) {
	const res = await fetch(`${server.url}/massSessionFile?${new URLSearchParams(query)}`, { headers })
	const text = await res.text()
	let body
	try {
		body = JSON.parse(text)
	} catch {
		body = text
	}
	return { status: res.status, body }
}
