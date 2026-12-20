import jsonwebtoken from 'jsonwebtoken'
import { Auth } from '#src/auth/Auth.ts'
import { jwtSignOpts } from '#src/auth/auth.jwtOptions.ts'
import { getProtectedRouteMiddlewares } from '#src/auth/AuthMiddleWare.ts'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'

/*
Requests for the specs of the routes of a query of a dataset, see tpFiles/dsQueryRoute.ts: the tpFile
middleware of a server with or without credentials, and a request and a response as a route handler takes
them.
*/

const ip = '127.0.0.1'
const secret = 'ds-query-route-unit-test-secret' // pragma: allowlist secret

/** a credential of the termdb route key, for an embedder of a dataset */
export const termdbCred = {
	type: 'jwt',
	secret,
	headerKey: 'x-ds-access-token',
	cookieId: 'cookie-termdb',
	route: 'termdb'
}

/** a credential of another route key */
export const burdenCred = { ...termdbCred, cookieId: 'cookie-burden', route: 'burden' }

/** the tpFile middleware. creds{}: as the Auth class takes them; without it, the middleware of a server
 * without credentials */
export function tpFileOf(genomes: any, creds?: any) {
	if (!creds) return AuthApiOpen.routeMiddlewares.tpFile
	return getProtectedRouteMiddlewares({}, new Auth(creds, {}, genomes, { port: 3000 })).tpFile
}

/** a request of a route under termdb */
export function makeReq(query: any, headers: any = {}, routePath = '/termdb/swimmer') {
	return {
		query,
		path: routePath,
		method: 'POST',
		cookies: {},
		headers,
		ip,
		get: (name: string) => (name == 'host' ? 'localhost:3000' : undefined)
	}
}

export function makeRes() {
	const res: any = {
		statusCode: 200,
		body: undefined,
		status(code: number) {
			res.statusCode = code
			return res
		},
		send(body: any) {
			res.body = body
			return res
		}
	}
	return res
}

/** a request through the middleware, when one is given, and a route handler: the status and the body of the
 * response */
export async function send(route: any, tpFile: any, query: any, headers?: any, routePath?: string) {
	const req = makeReq(query, headers, routePath)
	const res = makeRes()
	if (tpFile) tpFile(req, res, () => {})
	await route(req, res)
	return [res.statusCode, res.body]
}

/** the header of a request with a session jwt, as the login of a dataset responds with it */
export function bearer(dslabel: string) {
	const iat = Math.floor(Date.now() / 1000)
	const payload = { dslabel, iat, exp: iat + 3600, time: Date.now(), ip, email: 'user@test.tld' }
	const jwt = jsonwebtoken.sign(payload, secret, jwtSignOpts)
	return { authorization: `Bearer ${Buffer.from(jwt).toString('base64')}` }
}

/** the answers of a request that does not pass the checks of a route of a query */
export const loginRequired = [401, 'unestablished or expired browser session']
export const forbidden = [403, 'no credentials set up for this embedder']
export const noLoginCheck = [500, 'cannot read file']
export const noDataset = [404, 'invalid genome or dataset name']
