import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts, jwtVerifyOpts } from './auth.jwtOptions.ts'
import { getApplicableSecret } from './auth.demoToken.ts'
import pm from 'picomatch'
import { isIPv6 } from 'node:net'

// The auth session store is a two-level Map keyed by [dslabel][sessionId]. Both keys are
// request-controlled (dslabel from req.query/JWT payloads, sessionId from getSessionId()'s
// cookie/header/query resolution), so a Map -- rather than a plain object -- is used deliberately:
// Map keys are arbitrary strings that never touch Object.prototype, so a key such as '__proto__',
// 'constructor' or 'toString' is stored and looked up literally and can never resolve to (or pollute)
// an inherited value. This removes the need for Object.hasOwn / Object.create(null) guards at the
// individual read/write sites.
export type SessionsMap = Map<string, Map<string, any>>

// Returns the inner Map for a dslabel, creating an empty one on first use.
function getOrCreateDslabelSessions(sessions: SessionsMap, dslabel: string) {
	let dslabelSessions = sessions.get(dslabel)
	if (!dslabelSessions) {
		dslabelSessions = new Map<string, any>()
		sessions.set(dslabel, dslabelSessions)
	}
	return dslabelSessions
}

// Returns the session tracking object for [dslabel][id], or undefined if there is no such entry.
export function getSessionEntry(sessions: SessionsMap, dslabel: string, id: string) {
	return sessions.get(dslabel)?.get(id)
}

// Returns the session for [dslabel][id] only if it was established for the route of cred, since sessions
// are tracked by dslabel, and a dataset may have credentials for more than one route
export function getCredSessionEntry(sessions: SessionsMap, dslabel: string, id: string, cred) {
	const session = getSessionEntry(sessions, dslabel, id)
	return session && cred && session.route === cred.route ? session : undefined
}

// Express routes requests case-insensitively and ignores a trailing slash (non-strict routing),
// so auth path checks must do the same, otherwise a request to `/TERMDB/MATRIX` or `/termdb/matrix/`
// would not match a protected route pattern but would still be handled by the protected route
export function normalizeReqPath(path: string) {
	if (typeof path != 'string') return ''
	// strip trailing slashes without a regex, to avoid polynomial backtracking on long runs of '/'
	let end = path.length
	while (end > 0 && path[end - 1] == '/') end--
	const p = path.slice(0, end).toLowerCase()
	return p || (path.startsWith('/') ? '/' : '')
}

// The auth middleware is not mounted under serverconfig.basepath, so req.path includes the basepath,
// but the protected route checks in getRequiredCred() and dsCredentials route patterns do not.
// Returns the normalized request path with a matching basepath prefix removed.
export function stripBasepath(path: string, basepath = '') {
	const p = normalizeReqPath(path)
	const prefix = normalizeReqPath(basepath)
	if (!prefix || prefix == '/') return p
	if (p == prefix) return '/'
	// collapse any extra leading slashes, e.g. from a basepath with a trailing slash
	if (p.startsWith(prefix + '/')) return p.slice(prefix.length).replace(/^\/+/, '/')
	return p
}

function isMatchNoCase(path: string, pattern: string) {
	return pm.isMatch(path, pattern, { nocase: true })
}

// returns true if a client-supplied value matches a single dsCredentials key: the '*' wildcard
// or an identical key always matches, any other key is tried as a case-insensitive glob pattern
// (see isMatchNoCase()), so that an exact key that differs only by case also matches. Note that
// a glob '*' alone does not match values with a '/', such as embedder='a/b', so the wildcard must
// be checked explicitly to avoid treating a protected dataset as open access.
//
// This only decides whether one key matches. When more than one key matches, see getMatchedEntry()
// and Auth.getMatchedDsEntries() for which key takes precedence.
export function patternMatches(value, pattern) {
	if (pattern === '*' || value === pattern) return true
	if (typeof value != 'string' || !value || !pattern) return false
	return isMatchNoCase(value, pattern)
}

// returns the parsed URL of the request origin, or undefined if it is missing or malformed
export function getRequestOrigin(req) {
	const origin = req.get('origin')
	// an Origin header must already be a serialized http(s) origin, i.e., scheme://host[:port]
	// with no path, query, or userinfo, otherwise it is rejected instead of being normalized
	if (origin) return parseOrigin(origin, true)
	// a referrer is a full URL, so only this fallback may include a path
	const referrer = req.get('referrer')
	if (referrer) return parseOrigin(referrer, false)
	// this host is used to build a URL, not validated as an already-serialized origin (like the
	// Origin header above), so mustBeSerializedOrigin is false: URL parsing normalizes it (default
	// port removed, lowercased), which would otherwise never match an un-normalized but valid host
	const host = req.get('host')
	if (host) return parseOrigin(`${req.protocol}://${host}`, false)
}

// Reads req.headers directly instead of calling the Express-only req.get(). Unlike
// getRequestOrigin(), there is no Host header fallback: returns undefined when Origin and
// Referer are both absent, which a caller using this for an access decision must treat as
// disallowed.
export function getOriginFromHeaders(req) {
	const h = req.headers || {}
	const origin = h.origin
	if (origin) return parseOrigin(origin, true)
	const referrer = h.referrer || h.referer
	if (referrer) return parseOrigin(referrer, false)
}

export function parseOrigin(value, mustBeSerializedOrigin) {
	if (typeof value != 'string' || value == 'null') return
	try {
		const url = new URL(value)
		if (url.protocol != 'http:' && url.protocol != 'https:') return
		if (url.username || url.password) return
		if (mustBeSerializedOrigin && url.origin !== value) return
		return url
	} catch (_) {
		return
	}
}

// an embedder key of the credentials is compared with the host of an origin as in getMatchedEntry(), so that
// a key like '*.example.org' also gets credentialed CORS headers
export function isCredEmbedder(origin, pattern) {
	if (pattern == '*') return true
	const host = getEmbedderHost(origin?.host)
	if (host === undefined) return false
	const match = getKeyMatch(pattern, host)
	return match == 'host' || match == 'pattern'
}

// client-supplied query parameters that are used to resolve dsCredentials entries. A non-string value,
// e.g. an array from `embedder[]=...`, would not match an exact key and could fall through to no
// credential, treating a protected dataset as open access, so these must be strings when present
export const authQueryParams = ['dslabel', 'embedder', 'genome', 'route']

// returns the name of the first auth query parameter that is present but is not a string
export function getNonStringAuthParam(q) {
	return authQueryParams.find(key => q?.[key] !== undefined && typeof q[key] != 'string')
}

// returns the string entries of an array value, or an empty array for any other value
export function getStringArray(value): string[] {
	return Array.isArray(value) ? value.filter(v => typeof v == 'string') : []
}

// fail closed: throw instead of resolving a non-string value as matching no credential
export function assertStringOrUndefined(value, name) {
	if (value !== undefined && typeof value != 'string')
		throw Object.assign(new Error(`invalid ${name}: must be a string`), { status: 400 })
}

// return the entry of a route for the embedder of a request, from the most to the least specific key: a key
// of the same host first, then a pattern key, then the '*' wildcard. A pattern key takes precedence over
// '*', so that a config like { '*': forbidden, '*.example.org': jwt } requires a login for the matching
// embedders and forbids all others.
//
// The embedder and each key are compared as hosts in one spelling, see getEmbedderHost(). A request
// without an embedder gets the '*' entry. Throws for an embedder that is not a host, and for a key that is
// not '*', a host or a pattern of hosts.
export function getMatchedEntry(obj, value) {
	assertStringOrUndefined(value, 'embedder')
	if (!obj) return
	if (!value) return obj['*']
	const host = getEmbedderHost(value)
	if (host === undefined)
		throw Object.assign(new Error('invalid embedder: must be the name of a host'), { status: 400 })
	const key = getMatchedKey(obj, host)
	return obj[key === undefined ? '*' : key]
}

// returns the key of obj that matches a host in the one spelling of getEmbedderHost(): a key of the same
// host first, then the first pattern key; the '*' key is not matched. Throws for a key that is not '*',
// a host or a pattern of hosts.
function getMatchedKey(obj, host: string): string | undefined {
	let patternKey
	for (const key of Object.keys(obj)) {
		if (key == '*') continue
		const match = getKeyMatch(key, host)
		if (match == 'unreadable')
			throw Object.assign(new Error('a key of the credentials cannot be read as a host'), { status: 500 })
		if (match == 'host') return key
		if (match == 'pattern' && patternKey === undefined) patternKey = key
	}
	return patternKey
}

type KeyMatch = 'host' | 'pattern' | 'none' | 'unreadable'

// how an embedder key of the credentials, other than '*', matches a host in the one spelling
function getKeyMatch(key: string, host: string): KeyMatch {
	const keyHost = getEmbedderHost(key, true)
	if (keyHost === undefined) return 'unreadable'
	if (keyHost === host) return 'host'
	return keyHost.includes('*') && isMatchNoCase(host, keyHost) ? 'pattern' : 'none'
}

// the embedder of a request that does not give one: the host of its Host header, in the one spelling of
// getEmbedderHost(), or undefined when the header is missing or is not a host
export function getHostHeaderEmbedder(req): string | undefined {
	return getEmbedderHost(req.get?.('host'))
}

// the characters of a host, of its port, of an address in brackets, and '*' of a pattern
const hostChars = /^[a-z0-9._\-:[\]*]+$/i

// Returns a host in the one spelling that hosts are compared in: without letter case, without a port and
// without one dot at its end; an address is as the URL parser writes it, in brackets when it is IPv6.
// Returns undefined for a value that is not a host. This is used for the embedder of a request and, with
// isKey, for an embedder key of the credentials, so that the two are read in the same way: only a key
// may have '*', which makes it a pattern of hosts.
export function getEmbedderHost(value, isKey = false): string | undefined {
	if (typeof value != 'string' || !hostChars.test(value)) return
	if (!isKey && value.includes('*')) return
	let hostname
	try {
		// the URL parser reads the host and its port; an IPv6 address without brackets is not a host to it
		hostname = new URL(`http://${isIPv6(value) ? `[${value}]` : value}`).hostname
	} catch (_) {
		return
	}
	const host = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname
	// the URL parser takes an empty part between dots
	if (host.split('.').includes('')) return
	return host
}

// Same precedence as getMatchedEntry() (a host key, then a pattern key), for two forms of a single value,
// such as the hostname of an origin and its host, which includes a non-default port: both are the same host
// in the one spelling of getEmbedderHost(), and the second form is used when the first is not a host.
// Unlike getMatchedEntry(), a bare '*' entry is not matched, since every caller of this function uses it to
// resolve a specific value rather than to decide whether any value at all is acceptable.
export function getMatchedEntryForEither(obj, value1, value2) {
	if (!obj) return
	const host = getEmbedderHost(value1) ?? getEmbedderHost(value2)
	if (host === undefined) return
	const key = getMatchedKey(obj, host)
	return key === undefined ? undefined : obj[key]
}

// This is the "inner" private auth that's wrapped by AuthApi.
// It hides and protect implementation details from being accidentally
// viewed or mutated by consumer code.
export class Auth {
	// the required security checks for each applicable dslabel, to be processed from serverconfig.dsCredentials
	creds: any
	// express app
	app: any
	port: number = 3000
	genomes: any
	maxSessionAge: number = 1000 * 3600 * 16
	authHealth: Map<string, any> = new Map()
	// keyed [dslabel][sessionId]; a Map is used so request-controlled keys can never pollute or
	// resolve through Object.prototype -- see SessionsMap and getSessionEntry()
	sessions: SessionsMap = new Map()
	sessionTracking: '' | 'jwt-only' = ''
	// the basepath that auth and data routes are registered under, see stripBasepath(),
	// set by AuthApi.maySetAuthRoutes() so that route registration, the middleware forced-open check,
	// and credential matching all use the same basepath value
	basepath: string = ''

	constructor(creds, app, genomes, serverconfig) {
		this.app = app
		this.creds = creds
		this.genomes = genomes
		if (serverconfig.port) this.port = serverconfig.port
		const { sessionTracking, maxSessionAge } = serverconfig.features || {}
		if (sessionTracking) this.sessionTracking = sessionTracking
		if (maxSessionAge) this.maxSessionAge = maxSessionAge
	}

	// runs on every request as part of the app-level middleware to inspect request,
	// only for the protection that is configured in serverconfig.dsCredentials;
	// the code-defined protection of specific data routes is applied by the
	// route-level middlewares in ./protectedRoutes.ts, see the RouteApi.middlewares of each route
	//
	// returns
	// - a cred object containing details
	// - falsy if a data route is not protected
	//
	getRequiredCred(q, path) {
		if (!q.dslabel) return
		// dslabel keys may be exact, glob patterns, or the '*' wildcard, in that order of precedence
		const dsEntries = this.getMatchedDsEntries(q.dslabel)
		// no credentials for this dslabel, is open access
		if (!dsEntries.length) return
		// also normalizes a non-string path to ''
		path = stripBasepath(path, this.basepath)
		// faster matching, based on known protected routes
		if (path == '/jwt-status' || path == '/demotoken') {
			return this.getRouteCred(q.dslabel, [q.route, 'termdb', '/**'], q.embedder)
		} else if (path == '/dslogin') {
			return this.getRouteCred(q.dslabel, [q.route, '/**'], q.embedder)
		} else if (path.startsWith('/termdb')) {
			const cred = this.getRouteCred(q.dslabel, ['termdb'], q.embedder)
			// a dsCredentials entry may list additional termdb route patterns to protect
			if (cred?.protectedRoutes?.find(pattern => isMatchNoCase(path, pattern))) return cred
		} else if (path.startsWith('/burden')) {
			const cred = this.getRouteCred(q.dslabel, ['burden'], q.embedder)
			if (cred) return cred
		}

		for (const ds of dsEntries) {
			for (const routeName in ds) {
				const routePattern = ds[routeName].routePattern || routeName
				if (!isMatchNoCase(path, routePattern)) continue
				const cred = getMatchedEntry(ds[routeName], q.embedder)
				if (cred) return cred
			}
		}
	}

	// returns the dsCredentials entries that apply to a client-supplied dslabel, ordered by precedence:
	// an exact key, then glob pattern keys (e.g. 'realD*'), then the '*' wildcard;
	// keys that start with '#' (comment) or '__' (not a dslabel) are not used as glob patterns
	getMatchedDsEntries(dslabel) {
		assertStringOrUndefined(dslabel, 'dslabel')
		const creds = this.creds
		const entries: any[] = []
		if (typeof dslabel == 'string' && Object.hasOwn(creds, dslabel)) entries.push(creds[dslabel])
		for (const pattern in creds) {
			if (pattern == dslabel || pattern == '*' || pattern.startsWith('#') || pattern.startsWith('__')) continue
			if (patternMatches(dslabel, pattern)) entries.push(creds[pattern])
		}
		if (creds['*']) entries.push(creds['*'])
		return entries
	}

	// returns the route keys, such as 'termdb', 'burden', or '/**', that are configured for a dslabel
	// across all of its matched dsCredentials entries, in order of precedence
	getMatchedRouteKeys(dslabel) {
		const routeKeys = new Set<string>()
		for (const ds of this.getMatchedDsEntries(dslabel)) {
			for (const routeKey in ds) routeKeys.add(routeKey)
		}
		return [...routeKeys]
	}

	// This is the shared resolver for a credential that applies to a concrete dslabel and embedder,
	// to be used for credential discovery, login, middleware, and session checks.
	//
	// routeKeys[]: the route keys to try in order, e.g. ['termdb'] or [q.route, 'termdb', '/**']
	//
	// For each route key, the matched dslabel entries are checked in order of precedence
	// (exact, glob, '*'), and the first entry with a matching embedder key (exact, glob, '*') wins.
	// A lower-precedence entry is still checked when a higher-precedence entry does not have
	// that route or embedder, so that a configured credential is not mistaken for open access.
	getRouteCred(dslabel, routeKeys: any[], embedder) {
		const dsEntries = this.getMatchedDsEntries(dslabel)
		for (const routeKey of routeKeys) {
			// a client-supplied route key, such as q.route, must be a string
			if (typeof routeKey != 'string' || !routeKey) continue
			for (const ds of dsEntries) {
				if (!Object.hasOwn(ds, routeKey)) continue
				const cred = getMatchedEntry(ds[routeKey], embedder)
				if (cred) return cred
			}
		}
	}

	// Same as getRouteCred(), but resolves a single most-specific credential across both forms of
	// an origin (see getMatchedEntryForEither()), instead of resolving each form independently.
	getRouteCredForEither(dslabel, routeKeys: any[], value1, value2) {
		const dsEntries = this.getMatchedDsEntries(dslabel)
		for (const routeKey of routeKeys) {
			if (typeof routeKey != 'string' || !routeKey) continue
			for (const ds of dsEntries) {
				if (!Object.hasOwn(ds, routeKey)) continue
				const cred = getMatchedEntryForEither(ds[routeKey], value1, value2)
				if (cred) return cred
			}
		}
	}

	// returns the termdb or all-routes credential that applies to the requested dslabel and embedder,
	// regardless of the request path or q.for, or falsy if the dataset's termdb data is open access
	getTermdbCred(q) {
		if (!q.dslabel) return
		// also check the all-routes entry: validateDsCredentials() rewrites a '*' route key
		// to '/**', and the raw '*' key may still be present in unvalidated credentials
		return this.getRouteCred(q.dslabel, ['termdb', '/**', '*'], q.embedder)
	}

	/**
		Arguments
		q: req.query
		headers: req.headers
		cred: object returned by getRequiredCred
		session: (optional) a tracked session object

		NOTE: Embedder/login jwt is expected to not include a dslabel property,
		while a session jwt is expected to have a dslabel property.
	*/
	getJwtPayload(q, headers, cred, session = null, datasetIndependent = false) {
		if (!cred) return
		if (!q.embedder) throw `missing q.embedder`
		// const embedder = cred.embedders[q.embedder]
		// if (!embedder) throw `unknown q.embedder='${q.embedder}'`
		if (!cred.secret)
			throw {
				status: 'error',
				error: `no credentials set up for this embedder`,
				code: 403
			}
		const time = Math.floor(Date.now() / 1000)

		const rawToken = headers[cred.headerKey]
		if (!rawToken) throw `missing header['${cred.headerKey}']`

		const { secret, processor } = getApplicableSecret(headers, cred, rawToken)
		// use handleToken() if available for an embedder, for example to decrypt a fully encrypted jwt
		const token =
			// the embedder may supply a processor function
			secret === cred.secret && processor.handleToken ? processor.handleToken(rawToken) : rawToken
		let payload
		try {
			// this verification will throw if the token is invalid in any way
			payload = jsonwebtoken.verify(token, secret, cred.jwtVerifyOpts || jwtVerifyOpts) // change the secret with a suffix or to some other string to trigger and test the error below
		} catch (e: any) {
			// may include info on whether a demoToken secret was used, to help with embedder troubleshooting
			if (typeof e == 'object' && cred.demoToken) e.usedDemoTokenSecret = secret === cred.demoToken.secret
			throw e
		}

		// if there is a session, handle the expiration outside of this function
		if (session)
			return {
				iat: payload.iat,
				email: payload.email,
				ip: payload.ip,
				clientAuthResult: payload.clientAuthResult
			}

		// the embedder may use a post-processor function to
		// optionally transform, translate, reformat the payload,
		// but this only applies to non-session jwt that was issued
		// directly from getDatasetAccessToken() on the client-side
		// and doesn't have a dslabel property
		if (processor.handlePayload) {
			try {
				processor.handlePayload({ ...cred, secret }, payload, time)
			} catch (e: any) {
				const errorMessage = typeof e == 'object' && e?.message ? e.message : String(e)
				console.log(`JWT payload processing failed: ${errorMessage}`)
				if (e.reason == 'bad decrypt') throw `Please login again to access this feature. (${e.reason})`
				throw e
			}
		}

		if (time > payload.exp) throw `Please login again to access this feature. (expired token)`

		if (cred.dsnames?.length) {
			// the jwt payload.datasets[] must list every dsnames[].id of the dsCredentials entry,
			// where a missing or empty payload.datasets[] lists none of them
			const userDatasets = getStringArray(payload.datasets)
			const missingAccess = cred.dsnames.map(d => d.id).filter(id => !userDatasets.includes(id))
			if (missingAccess.length) {
				throw { error: 'Missing access', linkKey: missingAccess.join(',') }
			}
		} else {
			// some dslabels do not specify dsnames[] array in the serverconfig.dsCredentials[dslabel],
			// and in that case the jwt payload access is applied to the full dataset cohort instead of a subset/subcohort,
			// where a non-empty payload.datasets[] must list the dslabel, and a payload.datasets that is
			// present (including null) but not an array is rejected instead of being treated as absent
			const { datasets } = payload
			if (
				datasets !== undefined &&
				(!Array.isArray(datasets) ||
					(!datasetIndependent && datasets.length && !getStringArray(datasets).includes(q.dslabel)))
			) {
				throw { error: 'Missing access', linkKey: q.dslabel }
			}
		}
		return {
			iat: payload.iat,
			email: payload.email,
			ip: payload.ip,
			clientAuthResult: payload.clientAuthResult,
			// the dataset names in the login jwt, to be tracked in the session for dataset code;
			// a session jwt (with dslabel) carries these in userDatasets[], while its datasets[] lists the dsCredentials dsnames
			userDatasets: getStringArray(payload.dslabel ? payload.userDatasets : payload.datasets),
			rawToken,
			// the dataset of a session jwt, which has the dslabel, embedder and route that getSignedJwt() sets;
			// undefined for a jwt of the embedder
			dslabel: payload.dslabel && payload.embedder && payload.route ? payload.dslabel : undefined
		}
	}

	// cred.ipCheck: undefined | 'none' | 'loose'
	// undefined (default) means strict check, by default
	// NOTE: legacy cred.looseIpCheck will be converted to `cred.ipCheck: loose`
	checkIPaddress(req, ip, cred) {
		// !!! must have a serverconfig.appEnable: ['trust proxy'] entry !!!
		// may loosen the IP address check, if IPv6 or missing
		if (cred.ipCheck == 'none') return
		if (cred.ipCheck == 'loose' && (req.ip?.includes(':') || !ip)) return
		if (!ip) throw `Server error: missing ip address in saved session`
		if (req.ip != ip && req.ips?.[0] != ip && req.connection?.remoteAddress != ip)
			throw `Your connection has changed, please refresh your page or sign in again.`
	}

	getSessionId(req, cred) {
		// embedder sites may use HTTP 2.0 which requires lowercased header key names
		// using all lowercase is compatible for both http 1 and 2
		if (this.sessions && req.headers?.authorization) {
			const id = this.mayAddSessionFromJwt(this.sessions, req, cred)
			if (id) return id
		}

		// TODO: should deprecate session tracking by cookie and custom http header field,
		// and rely exclusively on jwt from headers.authorization
		return (
			req.cookies?.[`${cred?.cookieId}`] ||
			req.cookies?.[`${req.query.dslabel}SessionId`] ||
			req.cookies?.[`x-ds-access-token`] ||
			req.headers?.['x-sjppds-sessionid'] ||
			req.query?.['x-sjppds-sessionid']
		)
	}

	getSessionIdFromJwt(jwt) {
		// the last segment of the dot-separated jwt string is the signature,
		// this hash can be used as a unique ID
		return jwt.slice(-20)
	}

	// proteinpaint-issued JWT
	getSignedJwt(
		req,
		res,
		q,
		cred,
		clientAuthResult,
		maxSessionAge,
		email = '',
		sessions: SessionsMap,
		userDatasets: string[] = []
	) {
		if (!cred.secret) return
		try {
			const time = Date.now()
			const iat = Math.floor(time / 1000)
			const payload: any = {
				dslabel: q.dslabel,
				iat,
				time,
				ip: req.ip,
				// embedder pattern from dsCredential entry
				embedder: q.embedder,
				// route pattern from dsCredential entry
				route: cred.route,
				exp: iat + Math.floor(maxSessionAge / 1000),
				clientAuthResult,
				email
			}
			if (cred.dsnames) payload.datasets = cred.dsnames.map(d => d.id)
			// unlike payload.datasets above which is from the dsCredentials entry, these are the
			// dataset names from the login jwt; included in the signed session jwt, so that
			// mayAddSessionFromJwt() on another server process will track the same value
			payload.userDatasets = userDatasets
			const { secret } = getApplicableSecret(req.headers, cred, payload)
			const jwt = jsonwebtoken.sign(payload, secret, jwtSignOpts)
			const id = this.getSessionIdFromJwt(jwt)
			//const ip = req.ip // may use req.ips?
			getOrCreateDslabelSessions(sessions, q.dslabel).set(id, payload)
			if (!cred.cookieMode || cred.cookieMode == 'set-cookie') {
				// For basic/password login that protects all routes (including /genomes),
				// must use session cookie, since it's not practical for the client dofetch code
				// to always add a header.authorization or other custom http header field to
				// every request. Also, different cookie IDs are submitted all at once, so the
				// auth middleware or active server route handler can pick which cookie/header to use.
				// In contrast, credentials typically require selective custom header/bearer token data
				// for the current requested data route that's being served, and it may not always
				// be clear which specific session/token data to include in the client request.
				//
				// IMPORTANT: Session cookies only work when the proteinpaint server and client
				// bundle are cohosted within the same embedder host/domain, otherwise CORS security
				// will typically strip the 3rd-party PP cookie. TODO: Fix this if password-login
				// is required for external embedders, otherwise just use jwt which already works.
				//
				res.header('Set-Cookie', `${cred.cookieId}=${id}; HttpOnly; SameSite=None; Secure`)
			}
			return jwt
		} catch (e) {
			console.log('getSignedJwt() error')
			throw e
		}
	}

	// Tracks the session of a session jwt that getJwtPayload() has verified, such as one that another server
	// process issued, and sets its cookie as getSignedJwt() does. The session keeps the time of the jwt.
	// Throws for a session jwt of another dataset, or of another route than the one of cred: the session of a
	// request is looked up by both, see getCredSessionEntry().
	trackSessionJwt(res, q, cred, jwt) {
		const payload: any = jsonwebtoken.decode(jwt)
		if (payload?.dslabel !== q.dslabel || payload.route !== cred.route) {
			throw `the session jwt is for another dataset or route`
		}
		const id = this.getSessionIdFromJwt(jwt)
		const dslabelSessions = getOrCreateDslabelSessions(this.sessions, q.dslabel)
		if (!dslabelSessions.has(id)) dslabelSessions.set(id, payload)
		if (!cred.cookieMode || cred.cookieMode == 'set-cookie') {
			res.header('Set-Cookie', `${cred.cookieId}=${id}; HttpOnly; SameSite=None; Secure`)
		}
	}

	// in a server farm, where the session state is not shared by all active PP servers,
	// the login details that is created by one server can be obtained from the JWT payload
	mayAddSessionFromJwt(sessions: SessionsMap, req, cred, requireFreshVerification = false) {
		const { dslabel, embedder } = req.query
		if (!req.headers?.authorization) return
		if (!cred.secret)
			throw {
				status: 'error',
				error: `no credentials set up for this embedder`,
				code: 403
			}
		const [type, b64token] = req.headers.authorization.split(' ')
		if (type.toLowerCase() != 'bearer') throw `unsupported authorization type, allowed: 'Bearer'`
		const token = Buffer.from(b64token, 'base64').toString()
		const id = this.getSessionIdFromJwt(token)
		try {
			const { secret } = getApplicableSecret(req.headers, cred, token)
			// id is attacker-controlled (the last 20 chars of the raw, unverified token -- or the whole
			// token if shorter), so a cache hit must come from a real stored entry, never an inherited
			// value: reading from the sessions Map (see SessionsMap) guarantees this, so a dslabel/id of
			// '__proto__' cannot resolve a fake payload that would skip jsonwebtoken.verify() below.
			// requireFreshVerification skips this cache lookup entirely: a cache hit only proves that
			// id matches an existing entry, not that this request's token is the one that produced it.
			const cachedPayload = requireFreshVerification ? undefined : getCredSessionEntry(sessions, dslabel, id, cred)
			const payload = cachedPayload || jsonwebtoken.verify(token, secret, cred.jwtVerifyOpts || jwtVerifyOpts)
			// signed payload dataset must match the requested dataset
			if (payload.dslabel) {
				if (payload.dslabel != dslabel) return
			} else if (payload.datasets) {
				if (!payload.datasets.includes(dslabel)) return
			} else {
				throw `jwt payload missing datasets[] and dslabel, must have one`
			}
			// do not overwrite existing tracking object for dslabel
			const dslabelSessions = getOrCreateDslabelSessions(sessions, dslabel)
			const reqPath = stripBasepath(req.path, this.basepath)
			const path = reqPath[0] == '/' && !cred.route.startsWith('/') ? reqPath.slice(1) : reqPath
			// signed payload route must match the requested data route
			if (
				cred.route === '*' ||
				isMatchNoCase(path, cred.route) ||
				path == 'authorizedactions' ||
				path == 'dslogout' ||
				path.startsWith(cred.route.toLowerCase() + '/')
			) {
				if (!dslabelSessions.has(id))
					dslabelSessions.set(id, {
						...payload,
						dslabel,
						embedder,
						route: cred.route
					})
				return id
			}
		} catch (e) {
			console.log(e)
			// ok to not add a session from bearer jwt
			return
		}
	}
}
