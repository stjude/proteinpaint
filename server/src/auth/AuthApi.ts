import jsonwebtoken from 'jsonwebtoken'
import { jwtVerifyOpts } from './auth.jwtOptions.ts'
import { getApplicableSecret } from './auth.demoToken.ts'
import { type AuthInterface, type ProtectedRouteMiddlewares } from '../auth.ts'
import {
	Auth,
	assertStringOrUndefined,
	getCredSessionEntry,
	getStringArray,
	getMatchedEntry,
	getHostHeaderEmbedder
} from './Auth.ts'
import { setAuthMiddleware, getProtectedRouteMiddlewares, getSampleLogin, isForcedOpenRoute } from './AuthMiddleWare.ts'
import { setAuthRoutes } from './AuthRoutes.ts'
import { reportSharedTpFiles } from './tpFile.ts'
import { reportDsDataDirs } from '../tpFiles/unloadedDatasets.ts'
import { sleep } from '../utils.js'

// const authRouteByCredType = {
// 	basic: '/dslogin',
// 	jwt: '/jwt-status'
// }

// the tag of a filter that was added by mayAdjustFilter(). It labels the filter for the code that
// reads it, such as the client code that gets it as termdbConfig.authFilter
const FILTER_TAG = 'termLevelAuthFilter'

// the filter objects that were added by mayAdjustFilter(). An added filter is identified by this set,
// and not by its FILTER_TAG, which is also kept by a copy of the filter: a filter with the tag in the
// filter of a request is kept as any other filter of the request, with its entries
const addedFilters = new WeakSet()

// returns true if a tvs in the filter tree has a term.id in termIds[],
// the entries that were added by mayAdjustFilter() are not considered
function hasFilterTerm(filter, termIds: string[]): boolean {
	if (!filter || addedFilters.has(filter)) return false
	// same as getFilterCTEs(), which treats a filter entry as a tvs unless its type is tvslst
	if (filter.type == 'tvslst') return Array.isArray(filter.lst) && filter.lst.some(f => hasFilterTerm(f, termIds))
	return termIds.includes(filter.tvs?.term?.id)
}

// returns true if an entry of the root filter is joined to the whole root filter with 'and'
function canAddEntry(filter): boolean {
	return filter.join != 'or' && filter.in !== false
}

// removes the entry at index i of the root filter
function removeAddedEntry(filter, i: number) {
	filter.lst.splice(i, 1)
	if (filter.lst.length < 2) filter.join = ''
}

// returns the groupset that a term query applies, same as get_active_groupset() in termdb.sql.js,
// except that undefined is returned instead of throwing, since the term query throws for such a tw.
// not imported, since termdb.sql.js imports authApi
function getActiveGroupset(tw) {
	const { term, q } = tw || {}
	if (!q || !term?.groupsetting || term.groupsetting.disabled) return
	if (q.type == 'predefined-groupset') {
		const lst = term.groupsetting.lst
		return Number.isInteger(q.predefined_groupset_idx) && Array.isArray(lst)
			? lst[q.predefined_groupset_idx]
			: undefined
	}
	if (q.type == 'custom-groupset') return q.customset
}

// returns true if a group of type='filter' in the active groupset of the termwrapper has a filter with a term.id
// in termIds[]. a categorical term query applies the filter of such a group, see termdb.sql.categorical.js.
// the filters of all cohorts are checked, since the active cohort is from the request
function hasGroupFilterTerm(tw, termIds: string[]): boolean {
	const groups = getActiveGroupset(tw)?.groups
	if (!Array.isArray(groups)) return false
	for (const g of groups) {
		if (g?.type != 'filter') continue
		const byCohort = g.filter4activeCohort && typeof g.filter4activeCohort == 'object' ? g.filter4activeCohort : {}
		if ([g.filter, ...Object.values(byCohort)].some(f => hasFilterTerm(f, termIds))) return true
	}
	return false
}

// An AuthApi class instance will wrap a private Auth class instance.
// A class is used here so that the instance can be specific to the importer,
// and the private #auth class will be exposed only to middleware and
// routes handlers via closure, and not exposed to any other code.
export class AuthApi implements AuthInterface {
	#auth: Auth
	#serverWideCred: any
	credEmbedders: string[] = []
	// see ./protectedRoutes.ts for the route-level usage of these middlewares
	routeMiddlewares: ProtectedRouteMiddlewares

	constructor(creds, app, genome, serverconfig) {
		// the '*' dslabel entry is the server-wide credential that replaces serverconfig.jwt,
		// so keep it out of the dataset credentials that the Auth instance matches requests against
		const { '*': serverWideCred, ...dsCreds } = creds
		if (serverWideCred) {
			// fail closed: do not silently drop a credential that this server-wide check cannot apply
			if (Object.keys(serverWideCred).some(route => route != '/**'))
				throw `dsCredentials['*'] must have only a '*' route, since it applies to every request`
			const creds = Object.values<any>(serverWideCred['/**'] || {})
			// validateDsCredentials() also checks this, but AuthApi may be given credentials that it did not validate
			if (!creds.length) throw `dsCredentials['*'] must have at least one embedder entry in its '*' route`
			for (const cred of creds) {
				if (!['jwt', 'forbidden'].includes(cred.type))
					throw `dsCredentials['*'] supports only the credential types jwt and forbidden`
				// the first request is sent before the client can learn a custom header name,
				// and the CORS preflight allows only a fixed list of header names
				if (cred.headerKey && cred.headerKey.toLowerCase() != 'x-ds-access-token')
					throw `dsCredentials['*'] must use the default headerKey 'x-ds-access-token'`
				// Express has lowercase incoming header names, so match the accepted header name the same way
				if (cred.headerKey) cred.headerKey = 'x-ds-access-token'
			}
		}
		this.#serverWideCred = serverWideCred
		this.#auth = new Auth(dsCreds, app, genome, serverconfig)
		this.routeMiddlewares = getProtectedRouteMiddlewares(this, this.#auth)
	}

	async maySetAuthRoutes(app, genomes, basepath = '', serverconfig) {
		// the same basepath must govern auth route registration, the middleware forced-open check,
		// and credential matching, since req.path includes the basepath that routes are registered under
		this.#auth.basepath = basepath
		setAuthMiddleware(app, genomes, this, this.#auth)
		/*** call app.use() before any await lines ***/
		// the datasets are loaded by now
		reportSharedTpFiles(this.#auth, serverconfig)
		reportDsDataDirs(serverconfig, genomes, dslabel => this.#auth.getMatchedDsEntries(dslabel).length > 0)

		// app.use() from other route setters must be called before app.get|post|all
		// so delay setting these optional routes (this is done in server/src/test/routes/gdc.js also)
		await sleep(0)
		setAuthRoutes(app, this.#auth, basepath, serverconfig)
	}

	canDisplaySampleIds(req, ds) {
		const displaySampleIds = ds?.cohort?.termdb?.displaySampleIds
		if (!displaySampleIds) return false
		// the sample-id-bearing routes require the request to be logged in. This method is only called
		// by code that returns sample-level data, so fail closed: require a session whenever the dataset has
		// a termdb credential for this embedder, regardless of the request path or q.for. The login status
		// may have already been determined by the route-level protectedRoutes.samples middleware.
		const isUserLoggedIn = getSampleLogin(req, ds) ?? this.isUserLoggedIn(req, ds, true)
		if (!isUserLoggedIn) return false
		// displaySampleIds may be a boolean or a per-request policy (a function of the request's
		// clientAuthResult). A truthy non-function value is an unconditional allow; a function must be
		// evaluated for THIS request's role and fail closed, so a role the dataset denies never leaks
		// names even when the request is authenticated (e.g. a non-admin whose policy returns false).
		if (typeof displaySampleIds != 'function') return true
		try {
			const clientAuthResult =
				req?.query?.__protected__?.clientAuthResult ?? this.getNonsensitiveInfo(req)?.clientAuthResult ?? {}
			return !!displaySampleIds(clientAuthResult)
		} catch {
			return false
		}
	}

	// the app-level middleware for the server-wide credential, which the app adds only when hasServerWideCred()
	// in ../auth.ts is true; fails closed if there is no '*' entry, since the app would then have added it by mistake
	serverWideMiddleware(req, res, next) {
		if (!this.#serverWideCred) {
			res.status(500).send({ error: 'no server-wide credential is set up' })
			return
		}
		if (this.#checkServerWide(req, res)) next()
	}

	// returns true when the request may continue, otherwise responds with an error and returns false;
	// the '*' dslabel entry replaces serverconfig.jwt: every request except the forced-open routes
	// needs the embedder's token header or an active session
	#checkServerWide(req, res): boolean {
		if (isForcedOpenRoute(req.path, this.#auth.basepath)) return true
		try {
			// only string values count, since a request body may have an object at these keys
			const pick = key => [req.query?.[key], req.body?.[key]].find(v => typeof v == 'string')
			const q = { embedder: pick('embedder') || getHostHeaderEmbedder(req), dslabel: pick('dslabel') }
			const cred = getMatchedEntry(this.#serverWideCred['/**'], q.embedder)
			if (!cred) return true
			if (cred.type == 'forbidden') {
				res.status(403).send({ error: 'no credentials set up for this embedder' })
				return false
			}
			if (req.headers[cred.headerKey]) {
				// the server-wide token is not specific to a dataset, so its payload.datasets is not matched against
				// the requested dslabel, the same as the legacy serverconfig.jwt check; the dataset's own credential,
				// if any, still decides access to that dataset, and a dsnames list in the '*' entry still requires
				// the listed names in payload.datasets
				const payload = this.#auth.getJwtPayload(q, req.headers, cred, null, true)
				this.#auth.checkIPaddress(req, payload?.ip, cred)
				return true
			}
			// no session is created from the server-wide credential, so the session here is one that was
			// established with the requested dataset's own credential, such as from /jwt-status or /dslogin;
			// a user who logged in to a dataset may use that dataset without the embedder token
			const d = this.#getDatasetSession(req, q)
			if (!d) throw { status: 401, error: 'missing credentials' }
			this.#auth.checkIPaddress(req, d.session.ip, d.cred)
			return true
		} catch (e: any) {
			console.log(e)
			res.status([e?.code, e?.status].find(c => Number.isInteger(c)) || 401)
			res.send({ error: e?.message || e?.error || e })
			return false
		}
	}

	// returns the session of the requested dataset and the dataset credential that it was established with,
	// using that credential to find the session, since its cookie name and the secret to verify a bearer
	// session jwt from another server process are specific to the credential
	#getDatasetSession(req, q) {
		if (!q.dslabel) return
		// this middleware runs before a request body is merged into req.query, so use the dslabel and embedder
		// from either one, which getSessionId() and mayAddSessionFromJwt() read from req.query
		const dsReq = Object.create(req, { query: { value: { ...req.query, ...q } } })
		for (const routeKey of this.#auth.getMatchedRouteKeys(q.dslabel)) {
			const cred = this.#auth.getRouteCred(q.dslabel, [routeKey], q.embedder)
			if (!cred || cred.type == 'forbidden') continue
			try {
				const id = this.#auth.getSessionId(dsReq, cred)
				const session = id && getCredSessionEntry(this.#auth.sessions, q.dslabel, id, cred)
				if (session) return { session, cred }
			} catch (e) {
				// for example, a bearer token for a different credential of the dataset
				console.log(e)
			}
		}
	}

	/*
		will return a list of all dslabels that require credentials
	*/
	getDsAuth(req) {
		const activeDslabels: string[] = []
		for (const g of Object.values(this.#auth.genomes)) {
			for (const dslabel of Object.keys((g as any).datasets || {})) {
				activeDslabels.push(dslabel)
			}
		}
		const dsAuth: any[] = []
		const embedder = req.query.embedder || getHostHeaderEmbedder(req) // without the port number
		// report the credentials for each concrete loaded dslabel, instead of the dsCredentials key pattern
		// that matched it, since clients look up dsAuth entries by the exact dslabel, and the login routes
		// and sessions are also tracked by the exact dslabel
		for (const dslabel of new Set(activeDslabels)) {
			for (const routeKey of this.#auth.getMatchedRouteKeys(dslabel)) {
				const cred = this.#auth.getRouteCred(dslabel, [routeKey], embedder)
				if (!cred) continue
				const query = Object.assign({}, req.query, { dslabel })
				// path must be included: getSessionId -> mayAddSessionFromJwt matches
				// req.path against cred.route, and without it the bearer-jwt branch
				// throws and is discarded, leaving only the session cookie to prove
				// insession — a cookie some browsers (webkit) won't send over plain
				// http since it is flagged Secure
				// a cred without a secret, such as type 'forbidden', cannot have a session
				const id = cred.secret
					? this.#auth.getSessionId({ query, headers: req.headers, cookies: req.cookies, path: req.path }, cred)
					: undefined
				const activeSession = getCredSessionEntry(this.#auth.sessions, dslabel, id, cred)
				const sessionStart = activeSession?.time || 0
				// support a dataset-specific override to maxSessionAge
				const maxAge = cred.maxSessionAge || this.#auth.maxSessionAge
				const currTime = Date.now()
				const insession =
					// Previously, all requests to `/genomes` is assumed to originate from a "landing page"
					// that should trigger a sign-in. This assumption causes unnecessary duplicate logins
					// when the landing page opens links to protected pages that also request `/genomes` data.
					/* cred.type == 'basic' && req.path.startsWith('/genomes')
					? false
					: */ (cred.type != 'jwt' || id) && currTime - sessionStart < maxAge

				// if session is valid, extend the session expiration by resetting the start time
				if (insession) activeSession.time = currTime
				const referer = req.headers.referer || ''
				const demoTokenRoles = cred.demoToken?.referers.find(r => referer.includes(r))
					? cred.demoToken?.roles
					: undefined
				dsAuth.push({
					dslabel,
					route: routeKey,
					type: cred.type || 'basic',
					headerKey: cred.headerKey,
					insession,
					demoTokenRoles
				})
			}
		}

		return dsAuth
	}

	/* return non sensitive user auth info to assist backend process e.g. getSupportChartTypes
	forbiddenRoutes: 
		This is used by the server to indicate forbidden routes, with no option for user login,
		to screen unauthorized server requests from embedders/portal that match a glob pattern.
		Note that a route that is not forbidden may still require 'jwt' or 'password' access.
	clientAuthResult:
		ds-specific jwt payload
	*/
	getNonsensitiveInfo(req) {
		if (!req.query.dslabel) throw 'req.query.dslabel missing'
		if (!req.query.embedder) {
			req.query.embedder = getHostHeaderEmbedder(req)
			if (!req.query.embedder) throw 'req.query.embedder missing'
		}

		const forbiddenRoutes: string[] = []
		// use the same exact/glob/'*' resolver as Auth.getRequiredCred()
		const routeKeys = this.#auth.getMatchedRouteKeys(req.query.dslabel)
		// no checks for this ds, is open access
		if (!routeKeys.length) return { forbiddenRoutes, clientAuthResult: {} }
		// a cred without a secret, such as type 'forbidden', cannot have a session
		let activeSession
		for (const k of routeKeys) {
			const routeCred = this.#auth.getRouteCred(req.query.dslabel, [k], req.query.embedder)
			if (routeCred?.type == 'forbidden') {
				forbiddenRoutes.push(k)
			}
			if (activeSession || !routeCred?.secret) continue
			const id = this.#auth.getSessionId(req, routeCred)
			activeSession = id && getCredSessionEntry(this.#auth.sessions, req.query.dslabel, id, routeCred)
		}
		return {
			forbiddenRoutes,
			clientAuthResult: activeSession?.clientAuthResult || {}
		}
	}

	getRequiredCredForDsEmbedder(dslabel, embedder) {
		// fail closed: a non-string value, e.g. an array from `dslabel[]=...`, would not match an exact
		// dslabel/embedder key, and must not be interpreted as a dataset that requires no credential
		assertStringOrUndefined(dslabel, 'dslabel')
		assertStringOrUndefined(embedder, 'embedder')

		const requiredCred: any[] = []
		// use the same resolver as request handling, so that only the matched cred of each route is listed
		for (const route of this.#auth.getMatchedRouteKeys(dslabel)) {
			const cred = this.#auth.getRouteCred(dslabel, [route], embedder)
			if (cred) requiredCred.push({ route, type: cred.type, headerKey: cred.headerKey })
		}
		return requiredCred.length ? requiredCred : undefined
	}

	// requireTermdbCred:
	// - if false, only the serverconfig.dsCredentials route patterns that match the request path are considered
	// - if true, require a session when the dataset has any termdb credential for the request's embedder,
	//   regardless of the request path or q.for; this is used for the protected route groups in ./protectedRoutes.ts
	isUserLoggedIn(req, ds, requireTermdbCred = false) {
		const cred = this.#getLoginCred(req, requireTermdbCred)
		if (!cred) return true
		return !!this.#getActiveSession(req, ds, cred)
	}

	// returns the dataset names from the login jwt of an active session, using the same termdb
	// cred check as isUserLoggedIn(req, ds, true), or an empty array if there is no active session
	// or the dataset does not require a login
	getUserDatasets(req, ds): string[] {
		const cred = this.#getLoginCred(req, true)
		if (!cred) return []
		return getStringArray(this.#getActiveSession(req, ds, cred)?.userDatasets)
	}

	#getLoginCred(req, requireTermdbCred: boolean) {
		return requireTermdbCred
			? this.#auth.getTermdbCred(req.query) || this.#auth.getRequiredCred(req.query, req.path)
			: this.#auth.getRequiredCred(req.query, req.path)
	}

	// returns the tracked session for the request and dataset, if it has not exceeded the max session age
	#getActiveSession(req, ds, cred) {
		// a forbidden cred does not allow a login, so an existing session for the dataset does not apply
		if (cred.type == 'forbidden') return
		// NOTE: Basic (password) credentials are converted to session token upon log-in,
		// so that a user does not have to login again for each runproteinpaint() call.
		const id = this.#auth.getSessionId(req, cred)
		const activeSession = getCredSessionEntry(this.#auth.sessions, ds.label, id, cred)
		const sessionStart = activeSession?.time || 0
		if (Date.now() - sessionStart < this.#auth.maxSessionAge) return activeSession
	}

	getPayloadFromHeaderAuth(req, route) {
		if (!req.headers?.authorization) return {}
		const cred = this.#auth.getRequiredCred(req.query, route)
		if (!cred) return {}
		const [type, b64token] = req.headers.authorization.split(' ')
		if (type.toLowerCase() != 'bearer') throw `unsupported authorization type='${type}', allowed: 'Bearer'`
		const token = Buffer.from(b64token, 'base64').toString()
		const { secret } = getApplicableSecret(req.headers, cred, token)
		const payload = jsonwebtoken.verify(token, secret, cred.jwtVerifyOpts || jwtVerifyOpts)
		return payload || {}
	}

	async getHealth() {
		const { app, port } = this.#auth
		// may track different health for actual or mock apps during tests
		if (this.#auth.authHealth.has(app)) return this.#auth.authHealth.get(app)

		const errors: any[] = []
		const dslabelPatterns = Object.keys(this.#auth.creds)
		if (!dslabelPatterns.length) return { errors }

		for (const dslabelPattern of dslabelPatterns) {
			if (dslabelPattern.startsWith('#')) continue
			for (const routePattern in this.#auth.creds[dslabelPattern]) {
				if (dslabelPattern.startsWith('#')) continue
				for (const embedderHostPattern in this.#auth.creds[dslabelPattern][routePattern]) {
					if (dslabelPattern.startsWith('#')) continue
					const cred = this.#auth.creds[dslabelPattern][routePattern][embedderHostPattern]
					const keys = [dslabelPattern, routePattern, embedderHostPattern].join(' > ')
					if (cred.processor) {
						if (cred.processor.test) {
							const res = await cred.processor.test(
								cred,
								`http://localhost:${port}${cred.authRoute}`,
								embedderHostPattern
							)
							if (res?.status != 'ok') errors.push(keys)
						}
					} else if (cred.type == 'basic') {
						const embedder = getEmbedderOfKey(embedderHostPattern)
						// not checked: a pattern key whose host for this request gets the entry of another key
						if (getMatchedEntry(this.#auth.creds[dslabelPattern][routePattern], embedder) !== cred) continue
						try {
							const res = await fetch(`http://localhost:${port}${cred.authRoute}`, {
								method: 'POST',
								headers: {
									authorization: `Basic ${btoa(cred.password)}`,
									'content-type': 'application/json'
								},
								body: JSON.stringify({
									dslabel: dslabelPattern,
									embedder,
									route: cred.route
								})
							}).then(r => r.json())
							if (res?.status != 'ok') errors.push(keys)
						} catch (e) {
							console.log(e)
							errors.push(keys)
						}
					}
				}
			}
		}
		const health = { errors }
		this.#auth.authHealth.set(app, health)
		return health
	}

	// q: req.query
	// ds: dataset object
	// routeTwLst[]: optional array of route-specific termwrappers
	//   - if undefined: the ds.getAdditionalFilter() should return it's strictest auth filter
	//   - if an empty array: no terms should be considered protected by ds.getAdditionalFilter(), so no auth filter
	//   - if an array with 1+ entries: these are the only terms to be matched against a dataset's hidden terms,
	//     and the ds should construct an actual or undefined auth filter based on matched terms
	mayAdjustFilter(q, ds, routeTwLst) {
		if (!ds.cohort?.termdb?.getAdditionalFilter) return
		if (!q.__protected__) throw `missing q.__protected__`
		if (routeTwLst && !Array.isArray(routeTwLst)) throw `invalid routeTwLst`

		// clientAuthResult{}: from authApi.getNonsensitiveInfo()
		// ignoredTermIds[]: a list of protected term.ids to ignore,
		//   such as when a server route is expected to aggregate the data
		//   so that no sample level data will be included in the server response
		if (!q.__protected__.clientAuthResult || !q.__protected__.ignoredTermIds)
			throw `missing q.__protected__ clientAuthResult or ignoredTermIds`
		// NOTE: as needed, the server route code must append to q.__protected__.ignoredTermIds[],
		//       since it knows the req.query key names that correspond to terms/termwrappers

		// routeTerms is undefined in some cases, so that ds.getAdditionalFilter() returns its strictest auth filter:
		// without routeTwLst, or when a hidden term is in q.filter or in a group filter of a route termwrapper.
		// only q.filter is checked: q.filter0 is the embedder portal's filter, which is not interpreted here
		const hiddenIds = (ds.cohort.termdb.hiddenIds || []).filter(id => !q.__protected__.ignoredTermIds.includes(id))
		const routeTerms =
			routeTwLst === undefined ||
			hasFilterTerm(q.filter, hiddenIds) ||
			routeTwLst.some(tw => hasGroupFilterTerm(tw, hiddenIds))
				? undefined
				: routeTwLst.filter(tw => !q.__protected__.ignoredTermIds.includes(tw.term.id)).map(tw => tw.term)
		const authFilter = ds.cohort.termdb.getAdditionalFilter(q.__protected__, routeTerms)

		if (!q.filter) q.filter = { type: 'tvslst', join: '', lst: [] }
		else if (q.filter.type != 'tvslst') throw `invalid q.filter.type != 'tvslst'`
		else if (!Array.isArray(q.filter.lst)) throw `q.filter.lst[] is not an array`
		// NOTE: other filter data validation will be done in termdb.filter.js

		// the filter that a previous call added, as an entry of the root filter or as the root filter
		const i = q.filter.lst.findIndex(f => addedFilters.has(f))
		const isAddedRoot = addedFilters.has(q.filter)
		if (!authFilter) {
			// certain roles (from jwt payload) may have access to everything,
			// revert or do not adjust the q.filter in this case
			if (i !== -1) removeAddedEntry(q.filter, i)
			else if (isAddedRoot) q.filter = { type: 'tvslst', join: '', lst: [] }
			// nothing to adjust
			return
		}
		authFilter.tag = FILTER_TAG
		addedFilters.add(authFilter)
		// the adjusted filter must have the correct filter shape, for example, avoid an empty nested tvslst
		if (i !== -1) {
			if (canAddEntry(q.filter)) {
				q.filter.lst[i] = authFilter // replace the previously added entry, at the same position
				return
			}
			// the root filter was changed after the previous call, so that an entry of it is not joined to
			// the whole root filter: add the auth filter again as below
			removeAddedEntry(q.filter, i)
		}
		if (isAddedRoot || !q.filter.lst.length) q.filter = authFilter // replace a previously added or an empty root filter
		else if (canAddEntry(q.filter)) {
			// prevent unnecessary filter nesting,  root filter.lst[] with only one entry that is also a tvslst
			q.filter.lst.push(authFilter) // add to the existing root filter.lst[] array
			if (q.filter.join == '') q.filter.join = 'and'
		}
		// an 'or' root, or a root with in=false that applies to all of its lst[] entries,
		// must be nested so that the auth filter is joined to the whole root filter
		else q.filter = { type: 'tvslst', join: 'and', lst: [authFilter, q.filter] } // prepend the auth filter using an 'and' operator
	}
}

// returns an embedder that matches an embedder key of the credentials, for a request of the health check:
// none for the '*' key, which is the entry of a request without an embedder, and a host of a pattern key
export function getEmbedderOfKey(key: string): string | undefined {
	return key == '*' ? undefined : key.replaceAll('*', 'x')
}
