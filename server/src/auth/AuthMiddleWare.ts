import {
	normalizeReqPath,
	getNonStringAuthParam,
	getCredSessionEntry,
	getStringArray,
	getEmbedderHost
} from './Auth.ts'
import { getTpFileMiddleware } from './tpFile.ts'

// these server routes should not be protected by default,
// since a user that is not logged should be able to have a way to login,
// also logout should be supported regardless
const openRoutes = ['/dslogin', '/jwt-status', '/dslogout', '/healthcheck', '/live', '/status', '/demoToken']

function getForcedOpenRoutes(basepath: string) {
	return new Set(openRoutes.map(route => normalizeReqPath(basepath + route)))
}

// Express routes requests case-insensitively and ignores a trailing slash, so the forced-open check
// must match the same path variants that Auth.getRequiredCred() normalizes, otherwise a request
// such as `/DSLOGIN` or `/jwt-status/` would be treated as protected and rejected for lacking
// the session that it is meant to establish
export function isForcedOpenRoute(path: string, basepath = '', routes = getForcedOpenRoutes(basepath)) {
	return routes.has(normalizeReqPath(path))
}

// Using a closure to make sure that the arguments are all related to each other.
// An alternative of exporting/importing the auth instance unnecessarily exposes it
// to code that doesn't need to read, use, or mutate the private auth properties and methods.
export function setAuthMiddleware(app, genomes, authApi, auth) {
	// TODO: should check if the app already has an auth middleware,
	// to avoid mutating what's already been set at server launch

	// use the same basepath as auth.getRequiredCred(), so that both agree on which request paths
	// are the auth routes that the forced-open check lets through
	const forcedOpenRoutes = getForcedOpenRoutes(auth.basepath)

	/* !!! app.use() must be called before route setters and await !!! */

	// "gatekeeper" middleware that checks if a request requires
	// credentials and if yes, if there is already a valid session
	// for a ds label
	app.use((req, res, next) => {
		req.query.__protected__ = {
			ignoredTermIds: [], // when provided the filter on these terms will be ignored
			// NOTE: sessionid is from a domain-based cookie for GDC,
			//       for SJ sites, the cookie key is determined by dsCredentials entry
			sessionid: req.cookies.sessionid // may be undefined
		}

		// reject malformed auth query parameters before any credential lookup, since a non-string value
		// (e.g. an array from `dslabel[]=...`) may still be coerced to a matching genome/dataset object key
		// elsewhere, while not matching the exact dsCredentials key
		const invalidParam = getNonStringAuthParam(req.query)
		if (invalidParam) {
			res.status(400)
			res.send({ error: `invalid ${invalidParam}: must be a string` })
			return
		}
		// an embedder is compared with the credentials as a host, see getEmbedderHost(); this is checked for
		// every route, so that a route handler is not called with an embedder that is not one
		if (req.query.embedder && getEmbedderHost(req.query.embedder) === undefined) {
			res.status(400)
			res.send({ error: 'invalid embedder: must be the name of a host' })
			return
		}

		if (isForcedOpenRoute(req.path, auth.basepath, forcedOpenRoutes)) {
			Object.freeze(req.query.__protected__)
			next()
			return
		}

		try {
			mayUpdate__protected__(req)
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			res.status(e.status || 401)
			res.send({ error: e.message || e.error || e })
			return
		}

		const q = req.query
		const cred = auth.getRequiredCred(q, req.path)
		if (!cred) {
			next()
			return
		}

		checkSession(auth, req, res, next, cred)
	})

	/*
		__protected__{} are key-values that are added by the server to the request.query payload,
	  to easily pass authentication-related or sensitive information to downstream route handler code 
	  without having to sequentially pass those information as argument to every nested function calls.
	  For example, a route hander's `req` argument is frequently not passed, and therefore not accessible, 
	  when authApi methods that needs it are called.

	  in gdc environment: 
	  - this will pass sessionid from cookie to req.query, to be added to request header where it's querying gdc api
	    by doing this, route code is worry-free and no need to pass "req{}" to gdc purpose-specific code doing the API calls
	  
	  for non-gdc datasets:
	  - these *protected* contents may contain information as extracted from the jwt (authApi.getNonsensitiveInfo()) 
	    and as determined by a server route code that the dataset can use to compute per-user access restrictions/authorizations 
	    when querying data
  */
	function mayUpdate__protected__(req) {
		const __protected__ = req.query.__protected__
		const q = req.query
		if (q.filter) {
			const cohortFilter = q.filter.lst.find(f => f.tvs?.term.id == 'subcohort')
			if (cohortFilter) {
				__protected__.activeCohort = cohortFilter.tvs.values.map(v => v.key)[0]
			}
		}
		if (req.query.dslabel) {
			Object.assign(__protected__, authApi.getNonsensitiveInfo(req))
			if (req.query.genome && req.query.dslabel && req.query.dslabel !== 'msigdb') {
				const genome = genomes[req.query.genome]
				if (!genome) throw 'invalid genome'
				const ds = genome.datasets[req.query.dslabel]
				if (!ds) throw 'invalid dslabel'
				// by not supplying the 3rd argument (routeTwList) to authApi.mayAdjustFilter(),
				// it will add the stricted additional filter by default for any downstream code from here;
				// later, any server route or downstream code may call authApi.mayAdjustFilter() again to
				// loosen the additional filter, to consider fewer tvs terms based on route-specific payloads or aggregation logic
				authApi.mayAdjustFilter(req.query, ds)

				// Re-apply the auth-filter injection to the nested daRequest
				// snapshot used by the GSEA path. The cacheId returned by the
				// original DA/DM run was hashed over the auth-injected filter,
				// so the recompute path here must see the same filter shape
				// or the route's keyInputs hashing will produce a different
				// id and the gsea path throws "cacheId does not match
				// daRequest". Used for both gene-expression DE (DERequest)
				// and DNA-methylation DM (DiffMethRequest). Type-guard against
				// non-object daRequest payloads (string, number, etc.) so the
				// pipeline doesn't crash before route-level validation runs.
				const daRequest = req.query.daRequest
				if (daRequest && typeof daRequest === 'object') {
					daRequest.__protected__ = req.query.__protected__
					authApi.mayAdjustFilter(daRequest, ds)
					delete daRequest.__protected__
				}

				// this flag may be used by downstream code that does not have access to req argument or ds object,
				// such as ds.cohort.termdb.checkAccessToSampleData() which may be called from any data route;
				// requires a session for any termdb cred of the dataset, regardless of the request path,
				// same as the protectedRoutes.minSampleSize middleware, and defaults to false if the check fails
				__protected__.isUserLoggedIn = mayGetTermdbLogin(authApi, req, ds)
				// the dataset names from the login jwt of the same session, for dataset code to determine access
				__protected__.datasets = mayGetUserDatasets(authApi, req, ds)
			}
		}
		Object.freeze(__protected__)
	}
}

// the login status for any termdb cred of a dataset, where an error from a malformed
// or unverifiable request credential is treated as not logged in
function mayGetTermdbLogin(authApi, req, ds): boolean {
	try {
		return authApi.isUserLoggedIn(req, ds, true) === true
	} catch (_) {
		return false
	}
}

// the frozen list of dataset names from the login jwt of an active session, where an error
// is treated as having no dataset access
function mayGetUserDatasets(authApi, req, ds): readonly string[] {
	try {
		return Object.freeze(getStringArray(authApi.getUserDatasets(req, ds)))
	} catch (_) {
		return Object.freeze([])
	}
}

// the login values of q.__protected__ for a request and its dataset, as mayUpdate__protected__() sets them,
// where an error is treated as not logged in; for the tpFile middleware, see getDsProtected() in tpFile.ts
function getDsLoginInfo(authApi, req, ds) {
	return {
		clientAuthResult: mayGetClientAuthResult(authApi, req),
		isUserLoggedIn: mayGetTermdbLogin(authApi, req, ds),
		datasets: mayGetUserDatasets(authApi, req, ds)
	}
}

// the dataset-specific payload of the login jwt of an active session, where an error is treated as
// having none
function mayGetClientAuthResult(authApi, req) {
	try {
		return authApi.getNonsensitiveInfo(req)?.clientAuthResult || {}
	} catch (_) {
		return {}
	}
}

// requests with a session that has already been validated by checkSession(), to avoid
// repeating the same check when both the app-level and a route-level middleware apply
const validatedCredByReq = new WeakMap()

// the login status for sample-level data, as determined by the route-level samples middleware;
// only the middleware can set it, so that other code cannot mark a request as logged in
const sampleLoginByReq = new WeakMap()

// returns the login status for sample-level data as determined by the samples middleware,
// or undefined if the middleware did not run for the request and dataset
export function getSampleLogin(req, ds): boolean | undefined {
	const d = sampleLoginByReq.get(req)
	if (d?.ds === ds) return d.isUserLoggedIn
}

// will call next() if the request has a valid session for the required cred,
// otherwise will respond with an error
function checkSession(auth, req, res, next, cred) {
	const q = req.query
	let code

	// a forbidden cred does not allow a login, so an existing session for the dataset does not apply
	if (cred.type == 'forbidden') {
		res.status(403)
		res.send({ error: 'no credentials set up for this embedder' })
		return
	}

	// may configure to avoid in-memory session tracking, to simulate a multi-server process setup
	if (auth.sessionTracking == 'jwt-only') {
		console.log('!!! --- CLEARING ALL SESSION DATA TO simulate stateless service --- !!!')
		auth.sessions = new Map()
	}

	try {
		const id = auth.getSessionId(req, cred, auth.sessions)
		const session = id && getCredSessionEntry(auth.sessions, q.dslabel, id, cred)
		if (!session) {
			code = 401
			throw `unestablished or expired browser session`
		}
		//if (!session.email) throw `missing session details: please login again through a supported portal`
		auth.checkIPaddress(req, session.ip, cred)
		const time = Date.now()
		/* !!! TODO: may rethink the following assumption !!!
			assumes that the payload.datasets list will not change within the maxSessionAge duration
			including between subsequent checks of jwts, in order to avoid potentially expensive decryption 
		*/
		if (time - session.time > auth.maxSessionAge) {
			const { iat } = auth.getJwtPayload(q, req.headers, cred, session)
			const elapsedSinceIssue = time - iat
			if (elapsedSinceIssue > auth.maxSessionAge) {
				auth.sessions.get(q.dslabel)?.delete(id)
				throw 'Please login again to access this feature. (expired session)'
			}
			if (elapsedSinceIssue < 300000) {
				// this request is accompanied by a new jwt
				session.time = time
				return
			}
		}
		// TODO: may need to adjust session expiration based on the last active period
		// If any activity happens within the hardcoded number of milliseconds below,
		// then update the start time of the active session (account for prolonged user inactivity)
		if (time - session.time < 900) session.time = time
		validatedCredByReq.set(req, cred)
		next()
	} catch (e: any) {
		console.log(e)
		const _code = e.code || code
		if (_code) res.status(_code)
		res.send(typeof e == 'object' ? e : { error: e })
	}
}

// returns the dataset for a request, or undefined if it cannot be determined; the app-level middleware
// has already rejected a request with an invalid genome or dslabel, so the route-level middlewares
// below only need to handle the case where a genome or dslabel is not applicable to the request
function getReqDs(req, genomes) {
	const q = req.query
	if (!q.genome || !q.dslabel || q.dslabel === 'msigdb') return
	return genomes[q.genome]?.datasets?.[q.dslabel]
}

/*
	The route-level auth middlewares, one for each group of data routes that are protected
	by code instead of by serverconfig.dsCredentials route patterns. These are applied to a route by
	listing the matching ./protectedRoutes.ts middleware in the route's RouteApi.middlewares[],
	and must run after the app-level middleware from setAuthMiddleware(). augen.setRoutes() also calls
	these after a route method's request validator, so that the checks use the validated req.query.

	termdb: before the route handler, requires a valid session when the dataset has a termdb credential
	  for the request's embedder, otherwise responds with an error and the route handler is not called

	samples: before the route handler, determines if the request is logged in for sample-level data,
	  so that authApi.canDisplaySampleIds() in the route handler will deny sample IDs to a logged-out
	  request. Note that canDisplaySampleIds() also fails closed without this middleware.

	minSampleSize: before the route handler, sets q.__protected__.isUserLoggedIn based on the
	  termdb credential, so that downstream dataset code may require a minimum sample size for
	  aggregated results that are requested by a logged-out user

	tpFile: for the route that sends a file of a dataset, gives the request the login check of a dataset, see tpFile.ts
*/
export function getProtectedRouteMiddlewares(authApi, auth) {
	return Object.freeze({
		termdb(req, res, next) {
			const q = req.query
			let cred
			try {
				cred = q.dslabel && auth.getRouteCred(q.dslabel, ['termdb'], q.embedder)
			} catch (e: any) {
				res.status(e.status || 401)
				res.send({ error: e.message || e.error || e })
				return
			}
			if (!cred || validatedCredByReq.get(req) === cred) next()
			else checkSession(auth, req, res, next, cred)
		},

		samples(req, res, next) {
			const ds = getReqDs(req, auth.genomes)
			try {
				if (ds) sampleLoginByReq.set(req, { ds, isUserLoggedIn: authApi.isUserLoggedIn(req, ds, true) })
			} catch (e: any) {
				res.status(e.status || 401)
				res.send({ error: e.message || e.error || e })
				return
			}
			next()
		},

		minSampleSize(req, res, next) {
			const q = req.query
			const ds = getReqDs(req, auth.genomes)
			if (ds) {
				try {
					const isUserLoggedIn = authApi.isUserLoggedIn(req, ds, true)
					// the app-level middleware has frozen q.__protected__, replace it with a frozen copy
					q.__protected__ = Object.freeze({ ...q.__protected__, isUserLoggedIn })
				} catch (e: any) {
					res.status(e.status || 401)
					res.send({ error: e.message || e.error || e })
					return
				}
			}
			next()
		},

		tpFile: getTpFileMiddleware(auth, checkSession, (req, ds) => getDsLoginInfo(authApi, req, ds))
	})
}
