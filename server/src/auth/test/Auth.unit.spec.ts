import tape from 'tape'
import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts, getCredJwtVerifyOpts } from '../auth.jwtOptions.ts'
import {
	Auth,
	getMatchedEntry,
	getEmbedderHost,
	getMatchedEntryForEither,
	getHostHeaderEmbedder,
	getNonStringAuthParam,
	getCredSessionEntry,
	getOriginFromHeaders,
	getSessionEntry,
	normalizeReqPath,
	stripBasepath
} from '#src/auth/Auth.ts'

/*************************
 reusable constants and helper functions
**************************/

const secret = 'auth-class-test-secret' // pragma: allowlist secret
const time = Math.floor(Date.now() / 1000)
const dslabel = 'testDs'
const embedder = 'localhost'
// the cookie name that getSessionId() also checks for any cred
const headerKeyCookie = 'x-ds-access-token'

function makeCred(overrides: any = {}) {
	return {
		type: 'jwt',
		secret,
		headerKey: 'x-ds-access-token',
		authRoute: '/jwt-status',
		route: 'termdb',
		cookieId: 'x-ds-access-token',
		dslabel,
		...overrides
	}
}

function makeAuth(credOverrides: any = {}, serverconfig: any = {}) {
	const creds = {
		[dslabel]: {
			termdb: {
				[embedder]: makeCred(credOverrides)
			}
		}
	}
	const app = {}
	const genomes = {}
	return new Auth(creds, app, genomes, { port: 3000, ...serverconfig })
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- src/auth/Auth unit -***-')
	test.end()
})

tape('Auth constructor: sets default properties', function (test) {
	test.timeoutAfter(500)
	test.plan(5)

	const auth = makeAuth()
	test.equal(auth.port, 3000, 'should set port from serverconfig')
	test.equal(auth.maxSessionAge, 1000 * 3600 * 16, 'should set default maxSessionAge')
	test.equal(auth.sessionTracking, '', 'should set empty sessionTracking by default')
	test.ok(auth.sessions instanceof Map, 'should initialize sessions as a Map')
	test.equal(auth.sessions.size, 0, 'should initialize empty sessions')
	test.end()
})

tape('Auth constructor: applies serverconfig features', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuth(
		{},
		{
			port: 4000,
			features: { sessionTracking: 'jwt-only', maxSessionAge: 60000 }
		}
	)
	test.equal(auth.port, 4000, 'should set port from serverconfig.port')
	test.equal(auth.sessionTracking, 'jwt-only', 'should set sessionTracking from serverconfig.features')
	test.equal(auth.maxSessionAge, 60000, 'should set maxSessionAge from serverconfig.features')
	test.end()
})

tape('getRequiredCred: returns undefined when no dslabel in query', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const result = auth.getRequiredCred({ dslabel: undefined }, '/termdb')
	test.equal(result, undefined, 'should return undefined when dslabel is missing from query')
	test.end()
})

tape('getRequiredCred: returns undefined for unprotected path/dslabel combination', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const result = auth.getRequiredCred({ dslabel: 'unknownDs', embedder }, '/termdb')
	test.equal(result, undefined, 'should return undefined for unmatched dslabel')
	test.end()
})

// the /termdb/matrix route is protected by the route-level protectedRoutes.termdb middleware,
// not by the app-level middleware that calls getRequiredCred()
tape('getRequiredCred: does not hardcode protection for a termdb data route', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	test.equal(
		auth.getRequiredCred({ dslabel, embedder }, '/termdb/matrix'),
		undefined,
		'should not return a cred for /termdb/matrix without a dsCredentials route pattern for it'
	)
	test.equal(
		auth.getRequiredCred({ dslabel, embedder, for: 'convertSampleId' }, '/termdb'),
		undefined,
		'should not return a cred based on q.for without a dsCredentials route pattern for it'
	)
	test.end()
})

tape('getRouteCred: returns the termdb cred that protectedRoutes.termdb would require', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	test.ok(auth.getRouteCred(dslabel, ['termdb'], embedder), 'should return a termdb cred')
	test.end()
})

tape('getRequiredCred: /jwt-status route returns cred for matching embedder', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const result = auth.getRequiredCred({ dslabel, embedder, route: 'termdb' }, '/jwt-status')
	test.ok(result, 'should return cred for /jwt-status route')
	test.end()
})

tape('getRequiredCred: burden route returns cred', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds = {
		[dslabel]: {
			burden: {
				[embedder]: makeCred({ route: 'burden' })
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const result = auth.getRequiredCred({ dslabel, embedder }, '/burden')
	test.ok(result, 'should return cred for burden route')
	test.end()
})

tape('getRequiredCred: glob dslabel and embedder keys', function (test) {
	test.timeoutAfter(500)

	const termdbCred = makeCred({ dslabel: 'realD*' })
	const burdenCred = makeCred({ dslabel: 'realD*', route: 'burden' })
	const allRoutesCred = makeCred({ dslabel: 'glob*', route: '/**' })
	const creds = {
		'realD*': {
			termdb: { '*.example.org': termdbCred },
			burden: { '*.example.org': burdenCred }
		},
		'glob*': {
			'/**': { '*.example.org': allRoutesCred }
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const embedder = 'portal.example.org'

	test.equal(
		auth.getRouteCred('realDs1', ['termdb'], embedder),
		termdbCred,
		'should return the termdb cred for glob-matched dslabel and embedder keys'
	)
	test.equal(
		auth.getRequiredCred({ dslabel: 'realDs1', embedder }, '/burden'),
		burdenCred,
		'should return the burden cred for glob-matched dslabel and embedder keys'
	)
	test.equal(
		auth.getRequiredCred({ dslabel: 'realDs1', embedder, route: 'termdb' }, '/jwt-status'),
		termdbCred,
		'should return the cred for /jwt-status with glob-matched dslabel and embedder keys'
	)
	test.equal(
		auth.getRequiredCred({ dslabel: 'globDs', embedder }, '/termdb/matrix'),
		allRoutesCred,
		'should return the all-routes cred for glob-matched dslabel and embedder keys'
	)
	test.equal(
		auth.getRouteCred('realDs1', ['termdb'], 'other.org'),
		undefined,
		'should return undefined when the embedder does not match the glob key'
	)
	test.equal(
		auth.getRequiredCred({ dslabel: 'otherDs', embedder }, '/termdb/matrix'),
		undefined,
		'should return undefined when the dslabel does not match any glob key'
	)
	test.end()
})

tape('getRouteCred: exact keys take precedence over glob and wildcard keys', function (test) {
	test.timeoutAfter(500)

	const exactCred = makeCred({ dslabel: 'realDs1' })
	const globCred = makeCred({ dslabel: 'realD*' })
	const wildcardCred = makeCred({ dslabel: '*' })
	const creds = {
		'*': { termdb: { '*': wildcardCred } },
		'realD*': { termdb: { '*': globCred } },
		realDs1: {
			termdb: { 'portal.example.org': exactCred, '*.example.org': globCred }
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	test.equal(
		auth.getRouteCred('realDs1', ['termdb'], 'portal.example.org'),
		exactCred,
		'should prefer the exact dslabel and embedder keys'
	)
	test.equal(
		auth.getRouteCred('realDs2', ['termdb'], 'portal.example.org'),
		globCred,
		'should prefer a glob dslabel key over the wildcard dslabel key'
	)
	test.equal(
		auth.getRouteCred('otherDs', ['termdb'], 'other.org'),
		wildcardCred,
		'should fall back to the wildcard dslabel and embedder keys'
	)
	test.end()
})

tape('getRequiredCred: checks lower-precedence dslabel entries for a route', function (test) {
	test.timeoutAfter(500)

	const burdenCred = makeCred({ dslabel: 'realDs1', route: 'burden' })
	const termdbCred = makeCred({ dslabel: 'realD*' })
	const creds = {
		// the exact entry has no termdb route
		realDs1: { burden: { '*': burdenCred } },
		'realD*': { termdb: { '*.example.org': termdbCred } }
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const q = { dslabel: 'realDs1', embedder: 'portal.example.org' }
	test.equal(
		auth.getRouteCred(q.dslabel, ['termdb'], q.embedder),
		termdbCred,
		'should return the termdb cred from a glob entry when the exact entry has no termdb route'
	)
	test.equal(
		auth.getRequiredCred({ ...q, route: 'termdb' }, '/jwt-status'),
		termdbCred,
		'should return the same termdb cred for /jwt-status'
	)
	test.equal(auth.getRequiredCred(q, '/burden'), burdenCred, 'should return the burden cred from the exact entry')
	test.end()
})

tape('getRouteCred: returns the matched entry of any type', function (test) {
	test.timeoutAfter(500)

	const listedCred = makeCred()
	const forbiddenCred = { type: 'forbidden' }
	const creds = {
		[dslabel]: {
			termdb: { [embedder]: listedCred, '*': forbiddenCred },
			burden: { '*': forbiddenCred }
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	test.equal(auth.getRouteCred(dslabel, ['termdb'], embedder), listedCred, 'should return a listed cred')
	test.equal(
		auth.getRouteCred(dslabel, ['termdb'], 'other.org'),
		forbiddenCred,
		`should return the '*' entry for an unlisted embedder`
	)
	test.equal(
		auth.getRequiredCred({ dslabel, embedder: 'other.org' }, '/burden'),
		forbiddenCred,
		`should require the '*' entry of a route for an unlisted embedder`
	)
	test.end()
})

tape('getCredSessionEntry: a session applies only to the route of the cred that established it', function (test) {
	test.timeoutAfter(500)

	const termdbCred = makeCred()
	const burdenCred = makeCred({ type: 'basic', route: 'burden', secret: 'other-route-secret' })
	const creds = { [dslabel]: { termdb: { [embedder]: termdbCred }, burden: { [embedder]: burdenCred } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const token = jsonwebtoken.sign({ datasets: [dslabel], iat: time, exp: time + 3600 }, secret, jwtSignOpts)
	const headers = { authorization: 'Bearer ' + Buffer.from(token).toString('base64') }
	const query = { dslabel, embedder }

	const id = auth.getSessionId({ query, headers, cookies: {}, path: '/termdb' }, termdbCred)
	test.ok(id && getCredSessionEntry(auth.sessions, dslabel, id, termdbCred), 'should establish a termdb session')
	test.equal(
		getCredSessionEntry(auth.sessions, dslabel, id, burdenCred),
		undefined,
		'should not return the termdb session for the burden cred'
	)

	const burdenId = auth.getSessionId({ query, headers, cookies: {}, path: '/burden' }, burdenCred)
	test.notOk(
		burdenId && getCredSessionEntry(auth.sessions, dslabel, burdenId, burdenCred),
		'should not resolve a burden session from the same bearer token'
	)
	const cookieId = auth.getSessionId(
		{ query, headers: {}, cookies: { [headerKeyCookie]: id }, path: '/burden' },
		burdenCred
	)
	test.equal(cookieId, id, 'should read the session id from the shared cookie')
	test.equal(
		getCredSessionEntry(auth.sessions, dslabel, cookieId, burdenCred),
		undefined,
		'should not return the termdb session for the burden cred from the shared cookie'
	)
	test.end()
})

tape('getMatchedEntry: exact, then glob, then wildcard key precedence', function (test) {
	test.timeoutAfter(500)

	const obj = {
		// declared first, to confirm that key order in the object does not affect precedence
		'*': 'wildcard',
		'*.example.org': 'glob',
		'portal.example.org': 'exact'
	}
	test.equal(getMatchedEntry(obj, 'portal.example.org'), 'exact', 'should prefer an exact key')
	test.equal(getMatchedEntry(obj, 'other.example.org'), 'glob', 'should prefer a glob key over the wildcard key')
	test.equal(getMatchedEntry(obj, 'other.org'), 'wildcard', 'should fall back to the wildcard key')
	test.equal(getMatchedEntry(obj, ''), 'wildcard', 'should use the wildcard key for an empty value')
	test.equal(
		getMatchedEntry({ '*.example.org': 'glob' }, 'other.org'),
		undefined,
		'should return undefined with no match'
	)
	test.end()
})

tape('getMatchedEntry: the embedder is compared as a host in one spelling', function (test) {
	test.timeoutAfter(500)

	const obj = {
		'*': 'wildcard',
		'*.example.org': 'pattern',
		'emb.org': 'host',
		'2001:db8::5': 'address'
	}
	for (const embedder of ['emb.org', 'EMB.org', 'emb.org.', 'emb.org:443', 'emb.org:', 'Emb.Org.:8080'])
		test.equal(getMatchedEntry(obj, embedder), 'host', `should match the host key for embedder='${embedder}'`)
	for (const embedder of ['a.example.org', 'A.Example.ORG', 'a.b.example.org:3000', 'a.example.org.'])
		test.equal(getMatchedEntry(obj, embedder), 'pattern', `should match the pattern key for embedder='${embedder}'`)
	for (const embedder of ['2001:db8::5', '[2001:db8::5]', '[2001:DB8::5]:443', '2001:db8:0:0:0:0:0:5'])
		test.equal(getMatchedEntry(obj, embedder), 'address', `should match the address key for embedder='${embedder}'`)
	for (const embedder of ['example.org', 'emb.org.example.com', '2001:db8::7', '[2001:db8::7]', '127.0.0.1'])
		test.equal(getMatchedEntry(obj, embedder), 'wildcard', `should use the wildcard key for embedder='${embedder}'`)
	test.end()
})

tape('getMatchedEntry: a key is compared as a host in one spelling', function (test) {
	test.timeoutAfter(500)

	const obj = {
		'EMB.org:443': 'host',
		'*.Example.org.': 'pattern',
		'[2001:DB8::5]': 'address',
		'*': 'wildcard'
	}
	test.equal(getMatchedEntry(obj, 'emb.org'), 'host', 'should match a host key with letter case and a port')
	test.equal(getMatchedEntry(obj, 'emb.org:3000'), 'host', 'should match that key for another port')
	test.equal(getMatchedEntry(obj, 'a.example.org'), 'pattern', 'should match a pattern key with letter case and a dot')
	test.equal(getMatchedEntry(obj, '2001:db8::5'), 'address', 'should match an address key in brackets')
	test.equal(
		getMatchedEntry({ 'EMB.org': 'first', 'emb.org': 'second' }, 'emb.org'),
		'first',
		'should use the first of two keys of one host'
	)
	test.equal(
		getMatchedEntry({ '*.example.org': 'pattern', 'A.example.org': 'host' }, 'a.example.org'),
		'host',
		'should prefer a host key over a pattern key that is listed first'
	)
	for (const key of ['{a,b}.example.org', 'https://emb.org', 'emb.org/x', 'emb org', 'emb..org', '[2001:db8::*]', ''])
		test.throws(
			() => getMatchedEntry({ [key]: 'entry', '*': 'wildcard' }, 'other.org'),
			/cannot be read as a host/,
			`should throw for the key '${key}'`
		)
	test.end()
})

tape('getMatchedEntry: an embedder that is not a host', function (test) {
	test.timeoutAfter(500)

	const obj = { '*': 'wildcard', '*.example.org': 'pattern', 'emb.org': 'host' }
	const notHosts = [
		'*',
		'*.example.org',
		'emb.*',
		'https://emb.org',
		'emb.org/',
		'a/b',
		'emb.org ',
		' emb.org',
		'em\tb.org',
		'emb.org:443.',
		'emb.org:port',
		'emb.org:99999',
		'.emb.org',
		'emb..org',
		'emb.org..',
		'.',
		'user@emb.org',
		'emb.org?x',
		'emb.org#x',
		'emb%2eorg',
		'[emb.org]',
		'[2001:db8::5',
		'2001:db8::5]',
		'2001:db8::5:443:1:2:3:4',
		'['
	]
	for (const embedder of notHosts) {
		try {
			getMatchedEntry(obj, embedder)
			test.fail(`should throw for embedder='${embedder}'`)
		} catch (e: any) {
			test.equal(e.status, 400, `should throw with the status 400 for embedder='${embedder}'`)
		}
	}
	test.equal(getMatchedEntry(undefined, 'a/b'), undefined, 'should return undefined without entries')
	test.end()
})

tape('getEmbedderHost: one spelling of a host', function (test) {
	test.timeoutAfter(500)

	const spellings: [string, string | undefined, string | undefined][] = [
		// value, as the embedder of a request, as a key
		['emb.org', 'emb.org', 'emb.org'],
		['EMB.Org.:443', 'emb.org', 'emb.org'],
		['localhost', 'localhost', 'localhost'],
		['a_b.emb.org', 'a_b.emb.org', 'a_b.emb.org'],
		['127.0.0.1:3000', '127.0.0.1', '127.0.0.1'],
		['::1', '[::1]', '[::1]'],
		['[0:0:0:0:0:0:0:1]:3000', '[::1]', '[::1]'],
		['*.Emb.org', undefined, '*.emb.org'],
		['a*.emb.org:443', undefined, 'a*.emb.org'],
		['emb..org', undefined, undefined],
		['*..org', undefined, undefined],
		['emb.org/x', undefined, undefined],
		['', undefined, undefined]
	]
	for (const [value, host, keyHost] of spellings) {
		test.equal(getEmbedderHost(value), host, `should return ${host} for the embedder '${value}'`)
		test.equal(getEmbedderHost(value, true), keyHost, `should return ${keyHost} for the key '${value}'`)
	}
	for (const value of [undefined, null, 1, ['emb.org'], { host: 'emb.org' }])
		test.equal(getEmbedderHost(value), undefined, `should return undefined for ${JSON.stringify(value)}`)
	test.end()
})

tape('getMatchedEntryForEither: the keys are compared as hosts in one spelling', function (test) {
	test.timeoutAfter(500)

	const obj = { '*': 'wildcard', '*.Example.org': 'pattern', 'Portal.example.org:443': 'host' }
	test.equal(
		getMatchedEntryForEither(obj, 'portal.example.org', 'portal.example.org'),
		'host',
		'should match a host key that has letter case and a port'
	)
	test.equal(
		getMatchedEntryForEither(obj, 'portal.example.org', 'portal.example.org:3000'),
		'host',
		'should match that key for a host with another port'
	)
	test.equal(
		getMatchedEntryForEither(obj, 'a.example.org', 'a.example.org:3000'),
		'pattern',
		'should match a pattern key'
	)
	test.equal(getMatchedEntryForEither(obj, 'other.org', 'other.org'), undefined, `should not match the '*' key`)
	test.equal(getMatchedEntryForEither(obj, '*', '*'), undefined, 'should not match a value that is not a host')
	test.equal(getMatchedEntryForEither(obj, undefined, 'portal.example.org:3000'), 'host', 'should use the second form')
	test.end()
})

tape('getHostHeaderEmbedder()', function (test) {
	test.timeoutAfter(500)

	const withHost = (host?: string) => ({ get: (key: string) => (key.toLowerCase() == 'host' ? host : undefined) })
	const hosts: [string | undefined, string | undefined][] = [
		['localhost:3000', 'localhost'],
		['PP.Example.org', 'pp.example.org'],
		['pp.example.org.:443', 'pp.example.org'],
		['127.0.0.1:3000', '127.0.0.1'],
		['[::1]:3000', '[::1]'],
		['[2001:DB8::5]', '[2001:db8::5]'],
		['*', undefined],
		['a/b', undefined],
		['', undefined],
		[undefined, undefined]
	]
	for (const [host, embedder] of hosts)
		test.equal(getHostHeaderEmbedder(withHost(host)), embedder, `should return ${embedder} for the header '${host}'`)
	test.equal(getHostHeaderEmbedder({}), undefined, 'should return undefined for a request without get()')
	test.end()
})

tape('getRouteCred: a glob embedder key takes precedence over the wildcard embedder key', function (test) {
	test.timeoutAfter(500)

	const forbiddenCred = makeCred({ type: 'forbidden' })
	const loginCred = makeCred()
	const creds = {
		[dslabel]: {
			termdb: {
				'*': forbiddenCred,
				'*.example.org': loginCred
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	test.equal(
		auth.getRouteCred(dslabel, ['termdb'], 'portal.example.org'),
		loginCred,
		'should return the login cred for an embedder that matches the glob key'
	)
	test.equal(
		auth.getRouteCred(dslabel, ['termdb'], 'other.org'),
		forbiddenCred,
		'should return the forbidden cred for an embedder that only matches the wildcard key'
	)
	test.end()
})

tape('getRouteCred: uses wildcard dslabel when specific dslabel not found', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		'*': {
			termdb: {
				[embedder]: makeCred()
			}
		}
	}
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	const result = auth.getRouteCred('anyDs', ['termdb'], embedder)
	test.ok(result, 'should match wildcard dslabel (*) when exact dslabel not found')
	test.end()
})

tape('normalizeReqPath: lowercases and strips trailing slashes', function (test) {
	test.timeoutAfter(500)
	test.deepEqual(
		['/TERMDB', '/termdb/matrix/', '/Termdb/SampleScatter//', '/', 'termdb/', '', undefined].map(p =>
			normalizeReqPath(p as any)
		),
		['/termdb', '/termdb/matrix', '/termdb/samplescatter', '/', 'termdb', '', ''],
		'should normalize request paths the way Express non-strict, case-insensitive routing does'
	)
	test.end()
})

// Express routes case-insensitively and ignores a trailing slash, so these paths reach the
// protected handlers and must not bypass the auth check
tape(
	'getRequiredCred: matches a cred.protectedRoutes termdb route regardless of case or trailing slash',
	function (test) {
		test.timeoutAfter(500)

		const auth = makeAuth({ protectedRoutes: ['/termdb/matrix'] })
		for (const path of ['/TERMDB/MATRIX', '/termdb/matrix/', '/Termdb/Matrix//', '/termdb/MATRIX']) {
			test.ok(auth.getRequiredCred({ dslabel, embedder }, path), `should return a cred for path='${path}'`)
		}
		test.end()
	}
)

tape('getRequiredCred: matches cred.protectedRoutes regardless of case or trailing slash', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth({ protectedRoutes: ['/termdb/sampleScatter'] })
	for (const path of ['/termdb/SAMPLESCATTER', '/termdb/samplescatter/']) {
		test.ok(auth.getRequiredCred({ dslabel, embedder }, path), `should return a cred for path='${path}'`)
	}
	test.end()
})

tape('getRequiredCred: matches burden route regardless of case or trailing slash', function (test) {
	test.timeoutAfter(500)

	const creds = { [dslabel]: { burden: { [embedder]: makeCred({ route: 'burden' }) } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	for (const path of ['/BURDEN', '/burden/', '/Burden']) {
		test.ok(auth.getRequiredCred({ dslabel, embedder }, path), `should return a cred for path='${path}'`)
	}
	test.end()
})

tape('getRequiredCred: matches configured route patterns regardless of case or trailing slash', function (test) {
	test.timeoutAfter(500)

	const creds = { [dslabel]: { '/customRoute': { [embedder]: makeCred({ route: '/customRoute' }) } } }
	const auth = new Auth(creds, {}, {}, { port: 3000 })
	for (const path of ['/CUSTOMROUTE', '/customroute/', '/customRoute']) {
		test.ok(auth.getRequiredCred({ dslabel, embedder }, path), `should return a cred for path='${path}'`)
	}
	test.end()
})

tape('stripBasepath: removes a matching basepath prefix from the normalized path', function (test) {
	test.timeoutAfter(500)
	const cases = [
		['/api/termdb/matrix', '/api', '/termdb/matrix'],
		['/API/TERMDB/MATRIX/', '/api', '/termdb/matrix'],
		['/api/termdb', '/Api/', '/termdb'],
		['/api//termdb', '/api/', '/termdb'],
		['/api', '/api', '/'],
		['/api/', '/api', '/'],
		['/apix/termdb', '/api', '/apix/termdb'],
		['/termdb/matrix', '/api', '/termdb/matrix'],
		['/termdb/matrix', '', '/termdb/matrix'],
		['/termdb/matrix', '/', '/termdb/matrix'],
		['termdb', '/api', 'termdb']
	]
	for (const [path, basepath, expected] of cases) {
		test.equal(
			stripBasepath(path, basepath),
			expected,
			`should return '${expected}' for path='${path}', basepath='${basepath}'`
		)
	}
	test.end()
})

// the auth middleware is not mounted under the basepath, so req.path includes it
tape('getRequiredCred: matches protected routes under a configured basepath', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth({ protectedRoutes: ['/termdb/matrix', '/termdb/sampleScatter'] })
	test.equal(auth.basepath, '', 'should default to an empty basepath')
	// set by AuthApi.maySetAuthRoutes() in the server
	auth.basepath = '/api'
	for (const path of ['/api/termdb/matrix', '/API/TERMDB/MATRIX/', '/api/termdb/matrix/']) {
		test.ok(auth.getRequiredCred({ dslabel, embedder }, path), `should return a cred for path='${path}'`)
	}
	test.ok(
		auth.getRequiredCred({ dslabel, embedder }, '/api/termdb/sampleScatter'),
		'should return a cred for /api/termdb/sampleScatter'
	)
	test.ok(
		auth.getRequiredCred({ dslabel, embedder, route: 'termdb' }, '/api/jwt-status'),
		'should return a cred for /api/jwt-status'
	)
	test.notOk(auth.getRequiredCred({ dslabel, embedder }, '/api/genomes'), 'should not protect an unrelated route')

	const creds = {
		[dslabel]: {
			burden: { [embedder]: makeCred({ route: 'burden' }) },
			'/customRoute': { [embedder]: makeCred({ route: '/customRoute' }) }
		}
	}
	const auth2 = new Auth(creds, {}, {}, { port: 3000 })
	auth2.basepath = '/api'
	for (const path of ['/api/burden', '/API/BURDEN/', '/api/customRoute', '/api/CUSTOMROUTE/']) {
		test.ok(auth2.getRequiredCred({ dslabel, embedder }, path), `should return a cred for path='${path}'`)
	}
	test.end()
})

tape('getJwtPayload: returns undefined when cred is falsy', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const result = auth.getJwtPayload({ embedder }, {}, null)
	test.equal(result, undefined, 'should return undefined when cred is falsy')
	test.end()
})

tape('getJwtPayload: throws when embedder is missing', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred()
	try {
		auth.getJwtPayload({}, {}, cred)
		test.fail('should have thrown for missing embedder')
	} catch (e) {
		test.ok(String(e).includes('missing q.embedder'), 'should throw mentioning missing q.embedder')
	}
	test.end()
})

tape('getJwtPayload: throws when cred has no secret', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred({ secret: undefined })
	try {
		auth.getJwtPayload({ embedder }, {}, cred)
		test.fail('should have thrown for missing secret')
	} catch (e: any) {
		test.ok(e.error?.includes('no credentials'), 'should throw mentioning no credentials')
	}
	test.end()
})

tape('getJwtPayload: throws when header key is missing from headers', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred()
	try {
		auth.getJwtPayload({ embedder }, {}, cred)
		test.fail('should have thrown for missing header token')
	} catch (e) {
		test.ok(String(e).includes('missing header'), 'should throw mentioning missing header')
	}
	test.end()
})

tape('getJwtPayload: returns payload for valid token with datasets', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuth({ dsnames: [{ id: dslabel, label: 'Test Dataset' }] })
	const cred = auth.creds[dslabel].termdb[embedder]
	const token = jsonwebtoken.sign(
		{
			iat: time,
			exp: time + 300,
			datasets: [dslabel],
			email: 'user@test.com',
			ip: '127.0.0.1'
		},
		secret,
		jwtSignOpts
	)
	const headers = { [cred.headerKey]: token }

	const result = auth.getJwtPayload({ embedder, dslabel }, headers, cred)
	test.ok(result, 'should return a payload for a valid token')
	test.equal(result?.email, 'user@test.com', 'should include the email from the payload')
	test.deepEqual(result?.userDatasets, [dslabel], 'should include the datasets from the payload as userDatasets')
	test.end()
})

tape('getJwtPayload: throws for expired token', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	// exp in the past
	const expiredToken = jsonwebtoken.sign({ iat: time - 600, exp: time - 300, datasets: [dslabel] }, secret, jwtSignOpts)
	const headers = { [cred.headerKey]: expiredToken }

	try {
		auth.getJwtPayload({ embedder, dslabel }, headers, cred)
		test.fail('should have thrown for an expired token')
	} catch (e: any) {
		test.ok(e.message === 'jwt expired' || String(e).includes('expired'), 'should throw an expired token error')
	}
	test.end()
})

tape('getJwtPayload: throws for invalid signature', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const badToken = jsonwebtoken.sign({ iat: time, exp: time + 300, datasets: [dslabel] }, 'wrong-secret', jwtSignOpts)
	const headers = { [cred.headerKey]: badToken }

	try {
		auth.getJwtPayload({ embedder, dslabel }, headers, cred)
		test.fail('should have thrown for an invalid signature')
	} catch (e: any) {
		test.ok(
			e.message === 'invalid signature' || String(e).includes('invalid signature'),
			'should throw an invalid signature error'
		)
	}
	test.end()
})

tape('getJwtPayload: accepts only the HS384 and HS512 algorithms', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const payload = { iat: time, exp: time + 300, datasets: [dslabel] }

	for (const algorithm of ['HS384', 'HS512'] as const) {
		const headers = { [cred.headerKey]: jsonwebtoken.sign(payload, secret, { algorithm }) }
		const result = auth.getJwtPayload({ embedder, dslabel }, headers, cred)
		test.deepEqual(result?.userDatasets, [dslabel], `should accept a ${algorithm} token`)
	}

	for (const algorithm of ['HS256', 'none'] as const) {
		const headers = { [cred.headerKey]: jsonwebtoken.sign(payload, algorithm == 'none' ? '' : secret, { algorithm }) }
		try {
			auth.getJwtPayload({ embedder, dslabel }, headers, cred)
			test.fail(`should have thrown for a ${algorithm} token`)
		} catch (e: any) {
			test.ok(
				String(e?.message || e).includes('invalid algorithm') || String(e?.message || e).includes('jwt signature'),
				`should reject a ${algorithm} token`
			)
		}
	}
	test.end()
})

tape('getJwtPayload: accepts HS256 only from a cred with jwtAlgorithms that lists it', function (test) {
	test.timeoutAfter(500)

	const payload = { iat: time, exp: time + 300, datasets: [dslabel] }
	const hs256Token = jsonwebtoken.sign(payload, secret, { algorithm: 'HS256' })
	{
		const jwtVerifyOpts = getCredJwtVerifyOpts(['HS256', 'HS384', 'HS512'], 'test cred')
		const auth = makeAuth({ jwtVerifyOpts })
		const cred = auth.creds[dslabel].termdb[embedder]
		const result = auth.getJwtPayload({ embedder, dslabel }, { [cred.headerKey]: hs256Token }, cred)
		test.deepEqual(result?.userDatasets, [dslabel], 'should accept a HS256 token from a cred that lists HS256')
	}
	{
		const auth = makeAuth()
		const cred = auth.creds[dslabel].termdb[embedder]
		test.throws(
			() => auth.getJwtPayload({ embedder, dslabel }, { [cred.headerKey]: hs256Token }, cred),
			/invalid algorithm/,
			'should reject a HS256 token from a cred without jwtAlgorithms'
		)
	}
	{
		const jwtVerifyOpts = getCredJwtVerifyOpts(['HS512'], 'test cred')
		const auth = makeAuth({ jwtVerifyOpts })
		const cred = auth.creds[dslabel].termdb[embedder]
		const hs384Token = jsonwebtoken.sign(payload, secret, { algorithm: 'HS384' })
		test.throws(
			() => auth.getJwtPayload({ embedder, dslabel }, { [cred.headerKey]: hs384Token }, cred),
			/invalid algorithm/,
			'should reject a HS384 token from a cred that lists only HS512'
		)
	}
	test.end()
})

tape('getJwtPayload: throws for missing dataset access', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth({ dsnames: [{ id: dslabel, label: 'Test Dataset' }] })
	const cred = auth.creds[dslabel].termdb[embedder]
	const token = jsonwebtoken.sign(
		{
			iat: time,
			exp: time + 300,
			datasets: ['OTHER-DS'],
			email: 'user@test.com'
		},
		secret,
		jwtSignOpts
	)
	const headers = { [cred.headerKey]: token }

	try {
		auth.getJwtPayload({ embedder, dslabel }, headers, cred)
		test.fail('should have thrown for missing dataset access')
	} catch (e: any) {
		test.ok(e.error === 'Missing access', 'should throw an error about missing access')
	}
	test.end()
})

tape('getJwtPayload: requires every dsnames id in the payload datasets', function (test) {
	test.timeoutAfter(500)

	const dsnames = [
		{ id: 'dsA', label: 'A' },
		{ id: 'dsB', label: 'B' }
	]
	const auth = makeAuth({ dsnames })
	const cred = auth.creds[dslabel].termdb[embedder]
	const getResult = (datasets?: any): any => {
		const payload: any = { iat: time, exp: time + 300, email: 'user@test.com', ip: '127.0.0.1' }
		if (datasets !== undefined) payload.datasets = datasets
		const headers = { [cred.headerKey]: jsonwebtoken.sign(payload, secret, jwtSignOpts) }
		try {
			return auth.getJwtPayload({ embedder, dslabel }, headers, cred)
		} catch (e) {
			return e
		}
	}

	test.deepEqual(getResult(['dsA', 'dsB'])?.userDatasets, ['dsA', 'dsB'], 'should accept a jwt that lists every dsname')
	test.deepEqual(
		getResult(['dsB', 'dsA', 'dsC', 1])?.userDatasets,
		['dsB', 'dsA', 'dsC'],
		'should accept a jwt that lists every dsname among other entries'
	)
	for (const [datasets, linkKey, label] of [
		[['dsA'], 'dsB', 'only one of the dsnames'],
		[[], 'dsA,dsB', 'an empty datasets array'],
		[undefined, 'dsA,dsB', 'no datasets'],
		['dsA,dsB', 'dsA,dsB', 'a non-array datasets value'],
		[[{ id: 'dsA' }, { id: 'dsB' }], 'dsA,dsB', 'non-string datasets entries']
	] as [any, string, string][]) {
		test.deepEqual(
			getResult(datasets),
			{ error: 'Missing access', linkKey },
			`should reject a jwt with ${label}, with the missing dsnames as linkKey`
		)
	}
	test.end()
})

tape('getJwtPayload: without dsnames, requires the dslabel in a non-empty payload datasets', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const getResult = (datasets?: any): any => {
		const payload: any = { iat: time, exp: time + 300, email: 'user@test.com', ip: '127.0.0.1' }
		if (datasets !== undefined) payload.datasets = datasets
		const headers = { [cred.headerKey]: jsonwebtoken.sign(payload, secret, jwtSignOpts) }
		try {
			return auth.getJwtPayload({ embedder, dslabel }, headers, cred)
		} catch (e) {
			return e
		}
	}

	for (const [datasets, label] of [
		[[dslabel], 'only the dslabel'],
		[['other', dslabel], 'the dslabel among other entries'],
		[[], 'an empty datasets array'],
		[undefined, 'no datasets']
	] as [any, string][]) {
		test.equal(getResult(datasets)?.email, 'user@test.com', `should accept a jwt with ${label}`)
	}
	for (const [datasets, label] of [
		[['other'], 'datasets that do not list the dslabel'],
		[[{ id: dslabel }], 'non-string datasets entries'],
		[dslabel, 'a non-array datasets value'],
		['', 'an empty string datasets value'],
		[{}, 'an object datasets value'],
		[{ id: dslabel }, 'an object datasets value with the dslabel'],
		[5, 'a number datasets value'],
		[true, 'a boolean datasets value'],
		[null, 'a null datasets value']
	] as [any, string][]) {
		test.deepEqual(
			getResult(datasets),
			{ error: 'Missing access', linkKey: dslabel },
			`should reject a jwt with ${label}, with the dslabel as linkKey`
		)
	}
	test.end()
})

tape('checkIPaddress: passes when ipCheck is none', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred({ ipCheck: 'none' })
	try {
		auth.checkIPaddress({ ip: '1.2.3.4' }, '127.0.0.1', cred)
		test.pass('should not throw when ipCheck is none')
	} catch (e) {
		test.fail(`should not throw: ${e}`)
	}
	test.end()
})

tape('checkIPaddress: passes for loose check with IPv6 request IP', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred({ ipCheck: 'loose' })
	try {
		auth.checkIPaddress({ ip: '::1' }, '127.0.0.1', cred)
		test.pass('should not throw for loose check with IPv6 request IP')
	} catch (e) {
		test.fail(`should not throw: ${e}`)
	}
	test.end()
})

tape('checkIPaddress: throws for missing IP with strict check', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred()
	try {
		auth.checkIPaddress({ ip: '127.0.0.1' }, null, cred)
		test.fail('should have thrown for missing IP in session')
	} catch (e) {
		test.ok(String(e).includes('missing ip'), 'should throw mentioning missing ip')
	}
	test.end()
})

tape('checkIPaddress: throws for IP mismatch with strict check', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred()
	try {
		auth.checkIPaddress({ ip: '10.0.0.1' }, '127.0.0.1', cred)
		test.fail('should have thrown for IP mismatch')
	} catch (e) {
		test.ok(String(e).includes('connection has changed'), 'should throw mentioning connection change')
	}
	test.end()
})

tape('checkIPaddress: passes when req.ip matches session IP', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred()
	try {
		auth.checkIPaddress({ ip: '127.0.0.1' }, '127.0.0.1', cred)
		test.pass('should not throw when IP addresses match')
	} catch (e) {
		test.fail(`should not throw: ${e}`)
	}
	test.end()
})

tape('getSessionIdFromJwt: returns last 20 characters of jwt', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	const jwt = 'header.payload.signature1234567890abcde'
	const id = auth.getSessionIdFromJwt(jwt)
	test.equal(id.length, 20, 'should return exactly 20 characters')
	test.equal(id, jwt.slice(-20), 'should return the last 20 characters of the jwt')
	test.end()
})

tape('getSessionId: returns session id from cookie', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred({ cookieId: 'myCookieId' })
	const req = {
		cookies: { myCookieId: 'cookie-session-value' },
		headers: {}
	}
	const id = auth.getSessionId(req, cred)
	test.equal(id, 'cookie-session-value', 'should return session id from cookie matching cookieId')
	test.end()
})

tape('getSessionId: returns session id from x-sjppds-sessionid header', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred({ cookieId: 'nonexistent-cookie' })
	const req = {
		cookies: {},
		headers: { 'x-sjppds-sessionid': 'header-session-value' },
		query: {}
	}
	const id = auth.getSessionId(req, cred)
	test.equal(id, 'header-session-value', 'should return session id from x-sjppds-sessionid header')
	test.end()
})

tape('getSessionId: returns session id from query param x-sjppds-sessionid', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred({ cookieId: 'nonexistent-cookie' })
	const req = {
		cookies: {},
		headers: {},
		query: { 'x-sjppds-sessionid': 'query-session-value' }
	}
	const id = auth.getSessionId(req, cred)
	test.equal(id, 'query-session-value', 'should return session id from query param x-sjppds-sessionid')
	test.end()
})

tape('getSignedJwt: returns undefined when cred has no secret', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = makeCred({ secret: undefined })
	const req = { ip: '127.0.0.1', headers: {} }
	const res = { header() {} }
	const q = { dslabel, embedder }
	const sessions = new Map()
	const result = auth.getSignedJwt(req, res, q, cred, {}, 60000, 'user@test.com', sessions)
	test.equal(result, undefined, 'should return undefined when cred has no secret')
	test.end()
})

tape('getSignedJwt: creates a valid jwt and stores session', function (test) {
	test.timeoutAfter(500)
	test.plan(4)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const req = { ip: '127.0.0.1', headers: {} }
	let setCookieCalled = false
	const res = {
		header(key: string) {
			if (key === 'Set-Cookie') setCookieCalled = true
		}
	}
	const q = { dslabel, embedder }
	const sessions = new Map()
	const clientAuthResult = { role: 'user' }
	const jwt = auth.getSignedJwt(req, res, q, cred, clientAuthResult, 60000, 'user@test.com', sessions)
	test.equal(typeof jwt, 'string', 'should return a jwt string')
	test.ok(jwt && jwt.length > 50, 'should return a non-trivial jwt string')
	test.ok(sessions.get(dslabel), 'should create a session entry for the dslabel')
	test.equal(setCookieCalled, true, `should include Set-Cookie in the response header`)
	test.end()
})

tape('getSignedJwt: tracks userDatasets in the session and the signed session jwt', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuth({ dsnames: [{ id: dslabel, label: 'Test Dataset' }] })
	const cred = auth.creds[dslabel].termdb[embedder]
	const req = { ip: '127.0.0.1', headers: {} }
	const res = { header() {} }
	const sessions = new Map()
	const userDatasets = ['dsA', 'dsB']
	const jwt = auth.getSignedJwt(req, res, { dslabel, embedder }, cred, {}, 60000, '', sessions, userDatasets)
	const session = sessions.get(dslabel).get(auth.getSessionIdFromJwt(jwt))
	test.deepEqual(session.userDatasets, userDatasets, 'should track userDatasets in the session')
	const payload: any = jsonwebtoken.verify(jwt!, secret)
	test.deepEqual(payload.userDatasets, userDatasets, 'should include userDatasets in the signed session jwt')
	test.deepEqual(payload.datasets, [dslabel], 'should keep the dsCredentials dsnames as payload.datasets')
	test.end()
})

tape('getSignedJwt: a dslabel of __proto__ does not pollute Object.prototype', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const req = { ip: '127.0.0.1', headers: {} }
	const res = { header() {} }
	const q = { dslabel: '__proto__', embedder }
	// the sessions store is a Map, so a dslabel of '__proto__' is just a literal string key
	const sessions = new Map()
	auth.getSignedJwt(req, res, q, cred, { role: 'user' }, 60000, 'user@test.com', sessions)

	test.ok(sessions.has('__proto__'), 'stores the dslabel entry under a literal __proto__ Map key')
	const sessionIds = [...sessions.get('__proto__').keys()]
	test.equal(sessionIds.length, 1, 'stores exactly one session under that dslabel')
	test.notOk(({} as any)[sessionIds[0]], 'does not pollute Object.prototype with the session id')
	test.end()
})

tape('mayAddSessionFromJwt: returns undefined when no authorization header', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const req = { headers: {}, query: { dslabel, embedder } }
	const result = auth.mayAddSessionFromJwt(new Map(), req, cred)
	test.equal(result, undefined, 'should return undefined when no authorization header is present')
	test.end()
})

tape('mayAddSessionFromJwt: throws for unsupported authorization type', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const req = {
		headers: { authorization: '<script>alert(1)</script> abc123' },
		query: { dslabel, embedder }
	}
	try {
		auth.mayAddSessionFromJwt(new Map(), req, cred)
		test.fail('should have thrown for unsupported authorization type')
	} catch (e) {
		test.equal(e, `unsupported authorization type, allowed: 'Bearer'`, 'should throw the expected error')
	}
	test.end()
})

tape('mayAddSessionFromJwt: throws a fixed error when no secret is configured', function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const auth = makeAuth({ secret: undefined })
	const cred = auth.creds[dslabel].termdb[embedder]
	const req = {
		headers: { authorization: 'Bearer abc123' },
		query: { dslabel, embedder: '<script>alert(1)</script>' }
	}
	try {
		auth.mayAddSessionFromJwt(new Map(), req, cred)
		test.fail('should have thrown when no secret is configured')
	} catch (e: any) {
		test.equal(e.error, 'no credentials set up for this embedder', 'should throw the expected error')
	}
	test.end()
})

tape('mayAddSessionFromJwt: adds session from valid bearer jwt', function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	// Create a session jwt (has dslabel property)
	const payload = {
		dslabel,
		embedder,
		route: 'termdb',
		iat: time,
		exp: time + 300,
		email: 'user@test.com',
		ip: '127.0.0.1',
		time: Date.now()
	}
	const sessionJwt = jsonwebtoken.sign(payload, secret, jwtSignOpts)
	const b64token = Buffer.from(sessionJwt).toString('base64')
	const req = {
		headers: { authorization: `Bearer ${b64token}` },
		query: { dslabel, embedder },
		path: '/termdb'
	}
	const sessions = new Map()
	const id = auth.mayAddSessionFromJwt(sessions, req, cred)
	test.ok(id, 'should return a session id from a valid bearer jwt')
	test.ok(sessions.get(dslabel)?.get(id), 'should add the session to the sessions Map')
	test.end()
})

tape('mayAddSessionFromJwt: a dslabel of __proto__ does not pollute Object.prototype', function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const auth = makeAuth()
	const cred = auth.creds[dslabel].termdb[embedder]
	const payload = {
		dslabel: '__proto__',
		embedder,
		route: 'termdb',
		iat: time,
		exp: time + 300,
		email: 'user@test.com',
		ip: '127.0.0.1',
		time: Date.now()
	}
	const sessionJwt = jsonwebtoken.sign(payload, secret, jwtSignOpts)
	const b64token = Buffer.from(sessionJwt).toString('base64')
	const req = {
		headers: { authorization: `Bearer ${b64token}` },
		query: { dslabel: '__proto__', embedder },
		path: '/termdb'
	}
	// the sessions store is a Map, so a dslabel of '__proto__' is just a literal string key
	const sessions = new Map()
	const id = auth.mayAddSessionFromJwt(sessions, req, cred)
	test.ok(id, 'should return a session id')
	test.ok(sessions.has('__proto__'), 'stores the dslabel entry under a literal __proto__ Map key')
	test.notOk(({} as any)[id as any], 'does not pollute Object.prototype with the session id')
	test.end()
})

tape(
	'mayAddSessionFromJwt: a cache hit resolved through Object.prototype is not trusted without real JWT verification',
	function (test) {
		test.timeoutAfter(500)
		test.plan(1)

		// getSessionIdFromJwt() returns the last 20 chars of the raw, unverified token (or the whole
		// token if shorter), so a short token lets an id be chosen directly -- simulating an unrelated
		// earlier bug having already polluted Object.prototype with a fake, "verified"-looking payload
		// under that same id
		const forgedId = 'forged-session-id-12' // exactly 20 chars
		const auth = makeAuth()
		const cred = auth.creds[dslabel].termdb[embedder]
		;(Object.prototype as any)[forgedId] = {
			dslabel: '__proto__',
			embedder,
			route: 'termdb',
			ip: '127.0.0.1',
			time: Date.now()
		}
		try {
			// the sessions store is a Map, so a get('__proto__') is a genuine cache miss regardless of
			// the polluted Object.prototype -- the forged entry can never be read as a cache hit
			const sessions = new Map()
			const req = {
				headers: { authorization: `Bearer ${Buffer.from(forgedId).toString('base64')}` },
				query: { dslabel: '__proto__', embedder },
				path: '/termdb'
			}
			const id = auth.mayAddSessionFromJwt(sessions, req, cred)
			// the forged payload was never actually signed, so forcing real jsonwebtoken.verify()
			// must fail and mayAddSessionFromJwt's own catch block returns undefined -- it must not
			// grant a session straight from the polluted cache entry
			test.equal(id, undefined, 'does not grant a session from the polluted cache entry without real JWT verification')
		} finally {
			delete (Object.prototype as any)[forgedId]
		}
		test.end()
	}
)

tape('mayAddSessionFromJwt: matches the signed route under a configured basepath', function (test) {
	test.timeoutAfter(500)

	const auth = makeAuth()
	auth.basepath = '/api'
	const cred = auth.creds[dslabel].termdb[embedder]
	const payload = { dslabel, embedder, route: 'termdb', iat: time, exp: time + 300, email: 'user@test.com' }
	const b64token = Buffer.from(jsonwebtoken.sign(payload, secret, jwtSignOpts)).toString('base64')
	for (const path of ['/api/termdb', '/API/TERMDB/MATRIX/', '/api/authorizedActions']) {
		const req = { headers: { authorization: `Bearer ${b64token}` }, query: { dslabel, embedder }, path }
		test.ok(auth.mayAddSessionFromJwt(new Map(), req, cred), `should return a session id for path='${path}'`)
	}
	const req = { headers: { authorization: `Bearer ${b64token}` }, query: { dslabel, embedder }, path: '/api/burden' }
	test.notOk(auth.mayAddSessionFromJwt(new Map(), req, cred), 'should not return a session id for a different route')
	test.end()
})

tape(
	'mayAddSessionFromJwt: matches the signed route regardless of request path case or trailing slash',
	function (test) {
		test.timeoutAfter(500)

		const auth = makeAuth()
		const cred = auth.creds[dslabel].termdb[embedder]
		const payload = { dslabel, embedder, route: 'termdb', iat: time, exp: time + 300, email: 'user@test.com' }
		const b64token = Buffer.from(jsonwebtoken.sign(payload, secret, jwtSignOpts)).toString('base64')
		for (const path of ['/TERMDB', '/termdb/MATRIX/', '/authorizedActions']) {
			const req = { headers: { authorization: `Bearer ${b64token}` }, query: { dslabel, embedder }, path }
			test.ok(auth.mayAddSessionFromJwt(new Map(), req, cred), `should return a session id for path='${path}'`)
		}
		test.end()
	}
)

// a non-string client-supplied value, e.g. an array from `embedder[]=...`, must not resolve to no credential
tape('getNonStringAuthParam: returns the first auth query param that is present but not a string', function (test) {
	test.timeoutAfter(500)
	test.equal(getNonStringAuthParam({ dslabel, embedder }), undefined, 'should accept string values')
	test.equal(getNonStringAuthParam({ dslabel }), undefined, 'should accept a missing embedder')
	test.equal(getNonStringAuthParam({ dslabel: [dslabel] }), 'dslabel', 'should reject an array dslabel')
	test.equal(getNonStringAuthParam({ dslabel, embedder: [embedder] }), 'embedder', 'should reject an array embedder')
	test.equal(getNonStringAuthParam({ dslabel, genome: { a: 1 } }), 'genome', 'should reject an object genome')
	test.equal(getNonStringAuthParam({ dslabel, route: ['termdb'] }), 'route', 'should reject an array route')
	test.end()
})

tape('getRequiredCred: fails closed for a non-string embedder or dslabel', function (test) {
	test.timeoutAfter(500)

	const exactEmbedder = 'portal.example.org'
	const auth = makeAuth()
	auth.creds[dslabel].termdb = { [exactEmbedder]: makeCred() }
	test.ok(auth.getRouteCred(dslabel, ['termdb'], exactEmbedder), 'should return the cred for the exact embedder')
	for (const [q, label] of [
		[{ dslabel, embedder: [exactEmbedder] }, 'embedder[]'],
		[{ dslabel, embedder: { 0: exactEmbedder } }, 'an object embedder'],
		[{ dslabel: [dslabel], embedder: exactEmbedder }, 'dslabel[]']
	] as any) {
		test.throws(() => auth.getRequiredCred(q, '/termdb/matrix'), /must be a string/, `should throw for ${label}`)
		test.throws(
			() => auth.getRouteCred(q.dslabel, ['termdb'], q.embedder),
			/must be a string/,
			`should throw for ${label} in getRouteCred(), as used by the protectedRoutes.termdb middleware`
		)
	}
	test.throws(
		() => getMatchedEntry({ '*': makeCred() }, [embedder]),
		/must be a string/,
		'getMatchedEntry should throw for an array'
	)
	test.ok(
		getMatchedEntry({ '*': makeCred() }, undefined),
		"getMatchedEntry should still use '*' for an undefined value"
	)
	test.end()
})

tape('getSessionEntry: resolves only real stored entries', function (test) {
	test.timeoutAfter(500)

	const sessionObj = { time: Date.now(), email: 'user@test.com' }
	const sessions = new Map<string, Map<string, any>>()
	sessions.set(dslabel, new Map([['real-session-id', sessionObj]]))

	test.equal(
		getSessionEntry(sessions, dslabel, 'real-session-id'),
		sessionObj,
		'returns the stored session for an existing dslabel/id'
	)
	test.equal(getSessionEntry(sessions, dslabel, 'missing-id'), undefined, 'returns undefined for a missing id')
	test.equal(
		getSessionEntry(sessions, 'missing-ds', 'real-session-id'),
		undefined,
		'returns undefined for a missing dslabel'
	)

	// an inherited name is just a literal Map key that was never set, so it can never resolve to an
	// Object.prototype value -- this holds whether or not the dslabel level exists
	for (const id of ['__proto__', 'constructor', 'toString']) {
		test.equal(
			getSessionEntry(new Map(), dslabel, id),
			undefined,
			`returns undefined for inherited id '${id}' with no dslabel entry`
		)
		const populated = new Map<string, Map<string, any>>([[dslabel, new Map()]])
		test.equal(
			getSessionEntry(populated, dslabel, id),
			undefined,
			`returns undefined for inherited id '${id}' on an existing dslabel entry`
		)
	}
	test.end()
})

tape('getOriginFromHeaders: resolves from Origin or Referer, with no Host fallback', function (test) {
	test.plan(3)
	test.equal(
		getOriginFromHeaders({ headers: { origin: 'https://trusted.org' } })?.origin,
		'https://trusted.org',
		'resolves from the Origin header'
	)
	test.equal(
		getOriginFromHeaders({ headers: { referer: 'https://trusted.org/x' } })?.origin,
		'https://trusted.org',
		'resolves from the Referer header'
	)
	test.equal(
		getOriginFromHeaders({ headers: { host: 'example.com' } }),
		undefined,
		'does not resolve from the Host header alone'
	)
	test.end()
})
