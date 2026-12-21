import pm from 'picomatch'
import { stripBasepath, getHostHeaderEmbedder } from './Auth.ts'
import { getSharedTpFiles, getDsDeclaration, type TpFileDataset, type DsDeclaration } from '../tpFiles/registry.ts'
import { getPathAloneClaim } from '../tpFiles/claimedPath.ts'
import type { TpFileLogin, TpFileLoginResult } from '../tpFiles/fileRequest.ts'

/*
The tpFile middleware, for a route that sends or reads a file of a dataset: the termdb/file route, see
routes/termdb.file.ts, and the track routes, see tpFiles/trackRoute.ts; and for a route that reads the data
of a query of a dataset, see tpFiles/dsQueryRoute.ts.

The dataset of a file is not always known before the route handler runs: a saved session that is requested
by its path names its dataset in its content. So this middleware does not decide by itself. It gives the
request the login check of a dataset, which checkTpPath() in tpFiles/fileRequest.ts calls for the dataset
that the registry confirmed, before a file is sent or read. Without this middleware the request has no
login check, and no file is read.

The login of a dataset for such a route: a valid session for each credential that the dataset has for the
request's embedder and that applies to the route, see getDsCreds(). A dataset that has a credential, for any
route, has a login: its file is not sent or read for a request to which none of its credentials applies.
*/

// the path of the termdb/file route, without the basepath: for the session check of the termdb credential,
// see getSessionPath()
const routePath = '/termdb/file'

// the login check of a request; only the middleware sets it
const loginByReq = new WeakMap<object, TpFileLogin>()

// the login values of q.__protected__ of a request, for a dataset; only the middleware sets it
const loginInfoByReq = new WeakMap<object, (dataset: TpFileDataset) => object>()

// the answer of requireDsLogin() for a dataset with credentials, none of which applies to the route and the
// embedder of the request: as for an embedder that a credential does not allow, see AuthMiddleWare.ts
const noCredential: TpFileLoginResult = Object.freeze({
	ok: false,
	status: 403,
	error: 'no credentials set up for this embedder'
})

// for a server without credentials: no dataset requires a login
const openLogin: TpFileLogin = Object.freeze({
	require: () => ({ ok: true as const }),
	has: () => false,
	asks: () => false,
	forbids: () => false
})

/*
	auth: the Auth instance; without it, the middleware of a server that has no credentials
	checkSession: the session check of AuthMiddleWare.ts, which lists this middleware in
	  getProtectedRouteMiddlewares()
	getLoginInfo: (req, ds) => the login values of q.__protected__ of a request for its dataset, of
	  AuthMiddleWare.ts, for getDsProtected()
*/
export function getTpFileMiddleware(auth?, checkSession?, getLoginInfo?) {
	return function tpFile(req, res, next) {
		if (auth && getLoginInfo) {
			loginInfoByReq.set(req, (dataset: TpFileDataset) => getLoginInfo(getLoginInfoReq(auth, req, dataset), dataset.ds))
		}
		loginByReq.set(
			req,
			auth
				? Object.freeze({
						require: (dataset: TpFileDataset) => requireDsLogin(auth, req, dataset, checkSession),
						has: (dataset: TpFileDataset) => dsHasLogin(auth, dataset.dslabel),
						asks: (dataset: TpFileDataset) => dsAsksLogin(auth, req, dataset),
						forbids: (dataset: TpFileDataset) => dsForbidsEmbedder(auth, req, dataset)
				  })
				: openLogin
		)
		next()
	}
}

/** the login check that the tpFile middleware gave a request, or undefined when it did not run */
export function getTpFileLogin(req: object): TpFileLogin | undefined {
	return loginByReq.get(req)
}

/**
	The q.__protected__ of a request for a dataset that the server confirmed, on a route with the tpFile
	middleware: for a rule of the dataset that reads the login of the request, such as checkDataAccess() of a
	query, see tpFiles/trackRoute.ts.

	The app-level middleware sets the login values of q.__protected__ with the path of the request, see
	AuthMiddleWare.ts, so on a route that is not under termdb it does not take the session of the termdb
	credential from the authorization header. Here they are the ones of a request to a route under termdb, see
	getSessionPath(), so that the rule has the same answer on both.

	returns a frozen copy of q.__protected__; with its own values when the middleware did not run for the
	request, on a server without credentials, or when the login cannot be determined
*/
export function getDsProtected(req: any, dataset: TpFileDataset): object {
	let loginInfo: object | undefined
	try {
		loginInfo = loginInfoByReq.get(req)?.(dataset)
	} catch (_) {
		// not logged in, other than what the app-level middleware has set
	}
	return Object.freeze({ ...req.query?.__protected__, ...loginInfo })
}

/*
	To be called when the server starts, after the datasets are loaded. Reports each path that a dataset
	declares for the route and that another dataset declares as well, when one of the two sends it only with
	its login and the other without one: the route does not send such a path, see checkTpFileRequest(), since
	the login would depend on which dataset a request names. The two datasets need separate files or folders.
	Not reported, since it depends on the embedder of a request: a path that both send without a login, which
	the route does not send for an embedder that one of the two does not allow; and a path that both send
	only with a login, which the route does not send when only one of the two has a credential for the route
	and the embedder of a request. Nor a path in a data folder of the claims of a dataset, see
	tpFiles/claimedPath.ts: the route does not compare the datasets that declare such a path.

	auth: the Auth instance
	serverconfig: to find the claims; without it every path is compared
	returns the messages
*/
export function reportSharedTpFiles(auth, serverconfig?: any): string[] {
	const messages = new Set<string>()
	const needsLogin = (d: TpFileDataset, path: string) =>
		dsHasLogin(auth, d.dslabel) && !sentWithoutLogin(getDsDeclaration(d.ds, path))
	for (const { path, dataset, other } of getSharedTpFiles()) {
		if (needsLogin(dataset, path) == needsLogin(other, path)) continue
		if (serverconfig && getPathAloneClaim(path, serverconfig).path != 'unclaimed') continue
		messages.add(
			`${dataset.genome}/${dataset.dslabel}: "${path}" is also declared by ${other.genome}/${other.dslabel}, ` +
				`and only one of the two requires a login: the termdb/file route does not send what both declare`
		)
	}
	for (const message of messages) console.warn(`!!! ${message}`)
	return [...messages]
}

/*
	Checks the session of a request for a dataset that the server confirmed, which may differ from the
	dataset that the request names, or the request may name none.

	returns { ok: true } if the dataset has no credential, for any route, or the request has a valid session
	for each credential of the dataset for the request's embedder that applies to the route, as checkSession()
	requires; otherwise { ok: false } with the status and the error of the response, which for a dataset with
	credentials of which none applies are those of an embedder that a credential does not allow
*/
function requireDsLogin(auth, req, dataset: TpFileDataset, checkSession): TpFileLoginResult {
	try {
		// the query of the request, with the confirmed dataset; the request is not changed
		const query = getDsQuery(req, dataset)
		const creds = getDsCreds(auth, query, req.path)
		if (!creds.length && dsHasLogin(auth, dataset.dslabel)) return noCredential
		for (const cred of creds) {
			const dsReq = Object.create(req, {
				query: { value: query },
				path: { value: getSessionPath(auth, cred, req.path) }
			})
			let passed = false
			let status = 0
			let error: any
			const res = {
				status(code) {
					status = code
					return res
				},
				send(body) {
					error = body?.error ?? body
					return res
				}
			}
			checkSession(auth, dsReq, res, () => (passed = true), cred)
			if (passed) continue
			// checkSession() responds without a status for some errors; an error of this check always has one
			return {
				ok: false,
				status: status >= 400 ? status : 401,
				error: typeof error == 'string' ? error : 'requires a login'
			}
		}
		return { ok: true }
	} catch (_) {
		return { ok: false, status: 401, error: 'requires a login' }
	}
}

/*
	The path of the request for the session check of a credential. A session that a request has in its
	authorization header is taken only when the path of the request is of the route of the credential, see
	Auth.mayAddSessionFromJwt(). The credential of the termdb key applies to every route that has this
	middleware, see routeKeyApplies(), also to one whose path is not under termdb, such as a track route: its
	session is checked with the path of the termdb/file route, under the basepath of the server as the path
	of a request is, so that it is taken from the header or from the cookie on each of these routes.
*/
function getSessionPath(auth, cred, reqPath: string): string {
	return cred.route == 'termdb' ? (auth.basepath || '') + routePath : reqPath
}

// the request for the session checks of getDsProtected(): with the confirmed dataset, and with the path for
// the session of its termdb credential when it has one for the embedder of the request; the request is not
// changed
function getLoginInfoReq(auth, req, dataset: TpFileDataset) {
	const query = getDsQuery(req, dataset)
	const cred = auth.getRouteCred(query.dslabel, ['termdb'], query.embedder)
	return Object.create(req, {
		query: { value: query },
		path: { value: cred ? getSessionPath(auth, cred, req.path) : req.path }
	})
}

/*
	true if the dataset has, under any route key, a credential for at least one embedder; or if that cannot
	be determined. It does not depend on the route or on the embedder of a request, so that it is the same
	when the server starts and for every request.
*/
function dsHasLogin(auth, dslabel: string): boolean {
	try {
		for (const ds of auth.getMatchedDsEntries(dslabel)) {
			for (const route of Object.values<any>(ds)) {
				if (route && typeof route == 'object' && Object.keys(route).length) return true
			}
		}
		return false
	} catch (_) {
		return true
	}
}

// true if the dataset has a credential for the request's embedder that applies to the route, which
// requireDsLogin() then checks, or if that cannot be determined
function dsAsksLogin(auth, req, dataset: TpFileDataset): boolean {
	try {
		return getDsCreds(auth, getDsQuery(req, dataset), req.path).length > 0
	} catch (_) {
		return true
	}
}

// true if a credential of the dataset that applies to the route does not allow the request's embedder, or
// if that cannot be determined
function dsForbidsEmbedder(auth, req, dataset: TpFileDataset): boolean {
	try {
		return getDsCreds(auth, getDsQuery(req, dataset), req.path).some(cred => cred.type == 'forbidden')
	} catch (_) {
		return true
	}
}

/*
	The credentials that a file of a dataset requires, each of which needs a valid session:
	- the credential of each route key that applies to the route, see routeKeyApplies(). Each route key is
	  looked up by itself, since a lookup of several keys ends at the first key that has an entry for the
	  embedder: a dataset with a termdb credential and a credential for all routes requires both.
	- the credential that the app-level middleware requires for the path of the request and this dataset,
	  see Auth.getRequiredCred(): that middleware only runs it for the dataset that a request names.

	query: of the request, with the dataset and the embedder
	reqPath: the path of the request
*/
function getDsCreds(auth, query, reqPath: string): any[] {
	const creds: any[] = []
	const add = cred => {
		if (cred && !creds.includes(cred)) creds.push(cred)
	}
	for (const routeKey of auth.getMatchedRouteKeys(query.dslabel)) {
		if (routeKeyApplies(auth, query.dslabel, routeKey, reqPath)) {
			add(auth.getRouteCred(query.dslabel, [routeKey], query.embedder))
		}
	}
	add(auth.getRequiredCred(query, reqPath))
	return creds
}

// true for a route key of the credentials of a dataset that applies to the route: the termdb key, a key for
// all routes, or a key that matches the path as a pattern, as in Auth.getRequiredCred()
function routeKeyApplies(auth, dslabel: string, routeKey: string, reqPath: string): boolean {
	if (routeKey == 'termdb' || routeKey == '/**' || routeKey == '*') return true
	const p = stripBasepath(reqPath, auth.basepath)
	return auth
		.getMatchedDsEntries(dslabel)
		.some(ds => Object.hasOwn(ds, routeKey) && pm.isMatch(p, ds[routeKey]?.routePattern || routeKey, { nocase: true }))
}

// true for a path that the dataset declares as sent without its login
function sentWithoutLogin(declaration: DsDeclaration): boolean {
	return declaration.as == 'download' && declaration.skipLogin
}

// the query of a request, with the dataset that the server confirmed and the embedder of the request
function getDsQuery(req, dataset: TpFileDataset) {
	const query = { ...req.query, genome: dataset.genome, dslabel: dataset.dslabel }
	if (!query.embedder) query.embedder = getHostHeaderEmbedder(req)
	return query
}
