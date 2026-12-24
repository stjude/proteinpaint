import { select } from 'd3-selection'
//import { dofetch3 } from './dofetch'

let jwtByDsRoute

function setJwtByDsRoute() {
	if (jwtByDsRoute) return
	const jwtByDsRouteStr = localStorage.getItem('jwtByDsRoute') || `{}`
	jwtByDsRoute = JSON.parse(jwtByDsRouteStr)
}

/*
	setTokenByDsRoute() sets this storage item:

	jwtByDsRoute = {
		[dslabel]: { // the dataset that is being protected, should match one of the serverconfig.dsCredentials key
			[route]:   // the route that is being protected, should match one of the serverconfig.dsCredentials[dslabel] key
				"...jwt...string..." // ProteinPaint-issued jwt from a `/jwt-status` or `/dslogin` response, 
				                     // which also includes dslabel and route to use as nested keys for this jwtByDsRoute
		}
	}
	
	Note that jwtByDsRoute does not have a nesting level of embedder, unlike serverconfig.dsCredentials, since
	the embedder is detected directly from the winddow.location.hostname.

	The stored token will be submitted as part of Vocab.mayGetAuthHeaders() or getSavedToken().
*/
export function setTokenByDsRoute(dslabel, route, jwt) {
	setJwtByDsRoute()
	if (!jwtByDsRoute[dslabel]) jwtByDsRoute[dslabel] = {}
	if (jwt) jwtByDsRoute[dslabel][route] = jwt
	else delete jwtByDsRoute[dslabel][route]
	localStorage.setItem('jwtByDsRoute', JSON.stringify(jwtByDsRoute))
}

// get jwt string directly from localStorage/jwtByDsRoute tracking object
export function getSavedToken(dslabel, route) {
	setJwtByDsRoute()
	return jwtByDsRoute[dslabel]?.[route] || jwtByDsRoute[dslabel]?.['/**']
}

// the session id that the server gave for the login of a dataset, by dslabel and route; kept only in memory
const sessionIdByDsRoute = new Map()

/*
	Keeps the session id of a /jwt-status response for the dataset and route of the login, or removes it when
	there is no id. It is sent with later requests as a header, for a page that cannot send the session cookie
	of the server.
*/
export function setSessionIdByDsRoute(dslabel, route, id) {
	const key = `${dslabel} ${route}`
	if (id) sessionIdByDsRoute.set(key, id)
	else sessionIdByDsRoute.delete(key)
}

// the token of the embedder that the session of a dataset was given for, by dslabel and route; kept only in memory
const embedderTokenByDsRoute = new Map()

/*
	Keeps the token of the embedder that a /jwt-status response gave a session for, for the dataset and route of
	the login, or removes it when there is no token
*/
export function setEmbedderTokenByDsRoute(dslabel, route, token) {
	const key = `${dslabel} ${route}`
	if (token) embedderTokenByDsRoute.set(key, token)
	else embedderTokenByDsRoute.delete(key)
}

/*
	Asks the embedder for its token of a dataset, for a credential whose session is given for a token of the
	embedder. The embedder decides if there is a session: when there is no function of the embedder, or it gives
	no token or throws, the session of the dataset is ended, see endDsSession().

	dslabel: the dataset
	route: the route key of the dataset credential, such as 'termdb'
	type: the type of the credential
	getToken: the function of the embedder

	Returns one of
	{ status: 'noEmbedder' }    the credential is not of type 'jwt': the session does not depend on an embedder
	{ status: 'token', token }  the token of the embedder
	{ status: 'noToken' }       there is no function of the embedder, or it gave no token, and the session was ended
*/
export async function checkEmbedderToken(dslabel, route, type, getToken = getDatasetAccessToken) {
	if (type != 'jwt') return { status: 'noEmbedder' }
	let token
	try {
		token = await getToken?.(route)
	} catch (e) {
		console.warn(e)
	}
	if (token) return { status: 'token', token }
	await endDsSession(dslabel, route)
	return { status: 'noToken' }
}

// the number of the last change to the session of a dataset, by dslabel and route; kept only in memory
const sessionChangeByDsRoute = new Map()

// Numbers a change to the session of a dataset and route, and returns the number
function numberSessionChange(dslabel, route) {
	const key = `${dslabel} ${route}`
	const n = (sessionChangeByDsRoute.get(key) || 0) + 1
	sessionChangeByDsRoute.set(key, n)
	return n
}

/*
	Starts a request for a session of a dataset and route. Returns the number of the request, to give to
	isCurrentSessionRequest() at the response.
*/
export function startSessionRequest(dslabel, route) {
	return numberSessionChange(dslabel, route)
}

/*
	Returns true when no other request for a session of the dataset and route was started, and the session was
	not ended, since the request of this number was started. The response of a request that is not current is not
	used, and the session that it gave is ended on the server, see endUnusedSession().
*/
export function isCurrentSessionRequest(dslabel, route, n) {
	return sessionChangeByDsRoute.get(`${dslabel} ${route}`) === n
}

/*
	Asks the server to end the session of a /jwt-status response that is not used. The request has no cookies,
	so that the response does not remove the cookie of the session that is used.

	data: the response
*/
export async function endUnusedSession(dslabel, route, data) {
	if (!data?.jwt) return
	await requestSessionEnd(dslabel, route, { authorization: `Bearer ${btoa(data.jwt)}` }, 'omit')
}

/*
	Ends the session of a dataset: removes the saved session token, the session id and the token of the embedder
	that are kept for the dataset and route, and asks the server to end the session, which also removes the
	session cookie that a script cannot remove. The server is asked only when there was a session token or id, or
	the server gave the dataset as in session, so not again for a session that was already ended.

	dslabel: the dataset
	route: the route key of the dataset credential, such as 'termdb'
*/
export async function endDsSession(dslabel, route) {
	const headers = getDsLoginHeaders(dslabel, route)
	const a = getRequiredAuth(dslabel, route)
	for (const r of new Set([route, a?.route || route])) {
		setTokenByDsRoute(dslabel, r)
		setSessionIdByDsRoute(dslabel, r)
		setEmbedderTokenByDsRoute(dslabel, r)
		numberSessionChange(dslabel, r)
	}
	// a session that the server gave for the dataset, such as one of a cookie, may have no token or id on the client
	const wasInSession = !!a && (a.insession || dsAuthOk.has(a))
	if (a) {
		dsAuthOk.delete(a)
		a.insession = false
	}
	if (!headers.authorization && !headers['x-sjppds-sessionid'] && !wasInSession) return
	await requestSessionEnd(dslabel, route, headers, 'include')
}

/*
	Asks the server to end a session of a dataset

	headers: the headers that name the session
	credentials: 'include' to send the session cookie, and to have it removed by the response, or 'omit'
*/
async function requestSessionEnd(dslabel, route, headers, credentials) {
	try {
		// not by dofetch(), which asks the embedder for a token before each request
		const { mayAdjustCredentials } = await import('./dofetch')
		const init = {
			method: 'POST',
			credentials,
			headers: { ...headers, 'content-type': 'application/json' },
			body: JSON.stringify({ dslabel, route, embedder: location.hostname })
		}
		mayAdjustCredentials(init)
		await fetch(getServerUrl('/dslogout'), init)
	} catch (e) {
		// the session is ended on the client also when the server cannot be asked
		console.warn(e)
	}
}

/*
	Returns the headers of a request for data of a dataset, for the login of the dataset under a route key,
	such as 'termdb', for code that has no vocab api:
	- authorization: the saved session token of the dataset
	- the header of the credential, with the saved session token
	- x-sjppds-sessionid: the session id of the login

	Returns {} when there is none of these, such as for a dataset that the user is not logged in to.

	These are the headers that Vocab.mayGetAuthHeaders() gives for a request of the vocab api, except one:
	without a saved session token, that method asks the embedder for its token with getDatasetAccessToken()
	and sends it as the authorization header. That is not done here, since
	- the caller does not log in: the token of the embedder is exchanged for a session by the code that logs
	  in, see loginWithEmbedderToken() and Vocab.maySetVerifiedToken(), after which the session token is saved
	- this is called for each request, such as one per file of each track when a block is panned or zoomed,
	  so the function of the embedder, which may send a request of its own, would be called that often while
	  the user is not logged in
*/
export function getDsLoginHeaders(dslabel, route) {
	const headers = {}
	const saved = getSavedToken(dslabel, route)
	if (saved) {
		headers.authorization = `Bearer ${btoa(saved)}`
		const headerKey = getRequiredAuth(dslabel, route)?.headerKey
		if (headerKey) headers[headerKey] = saved
	}
	// as for getSavedToken(): the login of a credential for all routes is kept under '/**'
	const sessionId = sessionIdByDsRoute.get(`${dslabel} ${route}`) || sessionIdByDsRoute.get(`${dslabel} /**`)
	if (sessionId) headers['x-sjppds-sessionid'] = sessionId
	return headers
}

export function mayAddJwtToRequest(init, body, url) {
	if (init.headers.authorization) return
	let dslabel = body?.dslabel // || body.mass?.vocab.dslabel || body.tracks?.find(t => t.dslabel)?.dslabel
	if (!dslabel) {
		const param = url
			.split('?')[1]
			?.split('&')
			.find(kv => kv.includes('dslabel'))
		if (!param) return
		let value = decodeURIComponent(param.split('=')[1])
		if (value.startsWith('{') && value.endsWith('}')) {
			value = JSON.parse(value)
			dslabel = value.dslabel || value.mass?.vocab.dslabel || value.tracks?.find(t => t.dslabel)?.dslabel
		} else {
			dslabel = value
		}
	}
	setJwtByDsRoute()
	if (!dslabel || !jwtByDsRoute[dslabel]) return
	const h = url.split('//')
	const postProtocolStr = h[1] || h[0] // handle a url such as '://something.abc'
	const preQuestionMarkStr = postProtocolStr.split('?')[0]
	const pathSegments = preQuestionMarkStr.split('/')
	let route = pathSegments.find(p => p != '' && !p.includes(':') && !p.includes('.'))
	// TODO: should not have to do this hardcoded mapping, ideally routes that are
	//       protected together will share the same initial path segment

	const jwt = jwtByDsRoute[dslabel][route] || jwtByDsRoute[dslabel]['/**']
	if (jwt) init.headers.authorization = 'Bearer ' + btoa(jwt)
}

const dsAuthOk = new Set()
let dsAuth, authUi, authUiHolder, getDatasetAccessToken
export function setDatasetAccessToken(fn) {
	getDatasetAccessToken = fn
	// the server selects the embedder credential by the embedding page's hostname
	includeEmbedder = !!fn
}

export let includeEmbedder = false

/*
	opts{}
	.dsAuth: required, array of dataset names that require login
	.authUi: optional, a custom login UI function to launch as needed
	.holder: optional, a d3-wrapped selection to hold the auth UI
*/
export async function setDsAuthOk(opts) {
	dsAuth = opts.dsAuth
	getDatasetAccessToken = opts.getDatasetAccessToken
	authUi = opts.ui || defaultAuthUi
	authUiHolder = opts.holder || select('body')
	for (const auth of dsAuth) {
		// fillin all the dslabels that has an active session
		// so that an unnecessary login form will not be shown
		if (auth.insession) dsAuthOk.add(auth)
		// defer the check for saved jwtByDsRoute to isInSession(),
		// so that there are no confusing multiple /jwt-status requests
		// in the Network requests tab in simulated demoToken usage
		// which is only one dslabel at a time
	}
	includeEmbedder = opts.dsAuth?.length > 0 || !!getDatasetAccessToken
}

export function getRequiredAuth(dslabel, route) {
	if (!dsAuth || !Array.isArray(dsAuth)) return
	for (const a of dsAuth) {
		// wildcard route '*' is transformed by server auth.js into '/**' to support glob-pattern matching,
		// since a single character '*' is interpreted by glob as a file, so need to also detect '/**' route
		if (a.dslabel == dslabel && (a.route == route || a.route == '*' || a.route == '/**')) return a
	}
}

// check if a user is logged in, usually checked together with requiredAuth in termdb/config,
// so access to unprotected ds/routes should not be affected by this check
export async function isInSession(dslabel, route) {
	if (!dslabel) return false
	if (!Array.isArray(dsAuth)) return false
	for (const a of dsAuth) {
		if (a.dslabel != dslabel || (a.route != route && a.route != '/**')) continue
		if (a.type == 'jwt') return await isInEmbedderSession(a)
		if (dsAuthOk.has(a)) return true
		if (a.checked) return false
		// for other auth types like basic (password login), recover related saved jwt that
		// allows one-time sign-in throughout a user's browser session;
		// check if there is a PP-server generated session token that has been saved from a previous login
		const jwt = getSavedToken(dslabel, a.route)
		if (!jwt) return false
		const { dofetch3 } = await import('./dofetch')
		const payload = decodeJwtPayload(jwt)
		if (payload.exp && Math.ceil(Date.now() / 1000) > payload.exp) return false
		const data = await dofetch3('/jwt-status', {
			method: 'POST',
			credentials: 'include',
			headers: {
				//authorization: `Bearer ${btoa(jwt)}`
				[a.headerKey]: jwt
			},
			body: {
				dslabel,
				route,
				embedder: location.hostname
			}
		})
		a.checked = true
		if (data.ok || data.status == 'ok') {
			dsAuthOk.add(a)
			a.insession = true
			return true
		}
	}
	// no matching sessions found for this dslabel and route
	return false
}

/*
	Checks if there is a session of a dataset for the token that the embedder gives now, for a credential whose
	session is given for a token of the embedder. A saved session is not used on its own: without a token of the
	embedder the session is ended, and for another token than the one of the session, or a saved session that
	has expired, the code that logs in exchanges the token for a session, see Vocab.maySetVerifiedToken() and
	loginWithEmbedderToken().

	a: the dsAuth entry of the credential
*/
async function isInEmbedderSession(a) {
	const embedder = await checkEmbedderToken(a.dslabel, a.route, a.type)
	if (embedder.status != 'token') return false
	const saved = getSavedToken(a.dslabel, a.route)
	if (!saved || hasExpired(saved)) return false
	return embedderTokenByDsRoute.get(`${a.dslabel} ${a.route}`) === embedder.token
}

// Returns true for a jwt whose payload has an expiration time that has passed
function hasExpired(jwt) {
	let exp
	try {
		exp = decodeJwtPayload(jwt).exp
	} catch (_) {
		// not a jwt with a payload that can be read: the server decides
		return false
	}
	return !!exp && Math.ceil(Date.now() / 1000) > exp
}

// adds the embedder token for the server-wide credential, see the dsCredentials '*' entry in the server code.
// This replaces a dataset token that a caller such as Vocab.mayGetAuthHeaders() may have set in the same header,
// since the server-wide check verifies this header with the '*' entry secret, which may differ from the dataset
// secret; the dataset checks use the session jwt in the authorization header instead, except to renew
// a session that is older than the server's maxSessionAge, where a user may need to log in again
async function mayAddEmbedderToken(init, path) {
	if (!getDatasetAccessToken || path.endsWith('jwt-status')) return
	const token = await getDatasetAccessToken('/**')
	if (!token) return
	if (!init.headers) init.headers = {}
	init.headers['x-ds-access-token'] = token
}

/* 
	mayShowAuthUi() is the client-side "gatekeeper"
	method to check if a dataset requires credentials
*/

export async function mayShowAuthUi(init, path, opts = {}) {
	const ok = { status: 'ok' }
	await mayAddEmbedderToken(init, path)
	if (!dsAuth || path.endsWith('jwt-status')) return ok

	const body = JSON.parse(init.body || `{}`)
	const params = (path.split('?')[1] || '').split('&').reduce((obj, kv) => {
		const [key, value] = kv.split('=')
		obj[key] = value
		return obj
	}, {})
	const q = Object.assign({}, body, params)
	const route = ((path.split('?')[0] || '').split('//')[1] || '').split('/').slice(1).join('/')

	for (const a of dsAuth) {
		if (q.dslabel == a.dslabel && (a.route == '/**' || route == a.route)) {
			// the embedder provides the login UI, and decides for each request if there is a session
			if (a.type == 'jwt' && a.route == '/**') {
				const before = getDsLoginHeaders(a.dslabel, a.route)
				await mayLoginWithEmbedderToken(a)
				replaceDsLoginHeaders(init, before, getDsLoginHeaders(a.dslabel, a.route))
			} else if (dsAuthOk.has(a)) return ok
			// dofetch should show the authUi only when all routes ('/**') are protected
			// otherwise, the authUi should be opened only when requesting data from a protected route,
			// that will be determined within feature code such as for 'termdb', 'burden', etc
			else if (a.route != '/**') return ok
			else if (a.type == 'basic') return await authUi(a.dslabel, a, opts)
			else if (a.type == 'forbidden') {
				alert('Forbidden access')
				// don't do anything
			} else throw `unsupported dsAuth type='${a.type}'`
		}
	}
	return ok
}

// Exchanges the token of the embedder's getDatasetAccessToken() for a session token, unless the session that was
// given for that token is still in use. Shares one in-flight login across concurrent requests
async function mayLoginWithEmbedderToken(a) {
	if (await isInEmbedderSession(a)) return
	if (a.login) {
		// the login that is in flight may be for a token that the embedder gave before its current one
		await a.login
		if (await isInEmbedderSession(a)) return
	}
	a.login ||= loginWithEmbedderToken(a).finally(() => delete a.login)
	await a.login
}

/*
	Updates the headers that the caller of a request prepared from the session of a dataset, see
	getDsLoginHeaders(), after that session was replaced or ended: a header that still has the value of the
	session before gets the value of the session after, or is removed when there is none. Other headers are kept,
	such as one that the caller set itself, or the token of the embedder.

	init: the init of the request
	before, after: the getDsLoginHeaders() result before and after the session was checked
*/
function replaceDsLoginHeaders(init, before, after) {
	if (!init.headers) return
	for (const [name, value] of Object.entries(before)) {
		if (init.headers[name] !== value || after[name] === value) continue
		if (after[name]) init.headers[name] = after[name]
		else delete init.headers[name]
	}
}

// mirrors the /jwt-status exchange in Vocab.js
async function loginWithEmbedderToken(a) {
	const embedder = await checkEmbedderToken(a.dslabel, a.route, a.type)
	if (embedder.status != 'token') return
	const { token } = embedder
	const requestNum = startSessionRequest(a.dslabel, a.route)
	const { dofetch2 } = await import('./dofetch')
	const data = await dofetch2('/jwt-status', {
		method: 'POST',
		headers: { [a.headerKey]: token, authorization: `Bearer ${btoa(token)}` },
		body: { dslabel: a.dslabel, route: a.route, embedder: location.hostname }
	})
	if (!isCurrentSessionRequest(a.dslabel, a.route, requestNum)) {
		await endUnusedSession(a.dslabel, a.route, data)
		return
	}
	if (data.error) {
		await endDsSession(a.dslabel, a.route)
		throw data.error
	}
	if (data.jwt) setTokenByDsRoute(a.dslabel, data.route, data.jwt)
	setSessionIdByDsRoute(a.dslabel, a.route, getSessionIdOf(data, a))
	setEmbedderTokenByDsRoute(a.dslabel, a.route, token)
	dsAuthOk.add(a)
}

/*
	Returns the session id of a /jwt-status response, under the header key of the credential or a default key

	data: the response
	a: the dsAuth entry of the credential
*/
export function getSessionIdOf(data, a) {
	return (a.headerKey && data[a.headerKey]) || data['x-sjppds-sessionid'] || data['x-ds-access-token']
}
/*
	this is the default login UI, may be overriden
	by an optional different form, for example if PP 
	is embedded in another portal
*/
async function defaultAuthUi(dslabel, auth, opts = {}) {
	const mask = authUiHolder
		.append('div')
		.style('position', 'fixed')
		.style('top', 0)
		.style('left', 0)
		.style('height', '100%')
		.style('width', '100%')
		.style('margin', 0)
		.style('padding', '20px')
		.style('background-color', 'rgb(150,150,150)')

	const form = mask.append('div').style('opacity', 1)
	form.append('div').html(`Restricted dataset '${dslabel}'`)
	form.append('span').html('Please enter password ')

	const pwd = form.append('input').attr('type', 'password')
	pwd.node().focus()

	const btn = form.append('button').html('Submit')

	return new Promise((resolve, reject) => {
		function login() {
			fetch(getLoginUrl(), {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					authorization: `Basic ${btoa(pwd.property('value'))}`
				},
				body: JSON.stringify({ dslabel, route: auth.route, embedder: window.location.hostname })
			})
				.then(res => res.json())
				.then(res => {
					if (res.error) throw res.error

					mask.remove()
					dsAuthOk.add(auth)
					if (res.jwt) {
						setTokenByDsRoute(dslabel, res.route, res.jwt)
					}
					if (!opts.setDomRefs) window.location.reload()
					else resolve(dslabel)
				})
				.catch(e => {
					alert('login error: ' + e)
					// allow to reuse the login UI, do not hide or reject
					// mask.remove()
					// reject(e)
				})
		}
		btn.on('click', login)
		pwd.on('change', login)

		if (opts.setDomRefs)
			opts.setDomRefs({
				pwd,
				btn,
				mask,
				authUiHolder
			})
	})
}

/*
	Returns the URL of the password login: on the server host that requests go to, see dofetch(), or on the
	origin of the page when no host is set
*/
export function getLoginUrl() {
	return getServerUrl('/dslogin')
}

// Returns the URL of a path on the server host that requests go to, or on the origin of the page when no host is set
function getServerUrl(path) {
	const host = sessionStorage.getItem('hostURL') || window.testHost || ''
	return (host.endsWith('/') ? host.slice(0, -1) : host) + path
}

function decodeJwtPayload(token) {
	// 1. Split the token into its 3 parts (header, payload, signature)
	const base64Url = token.split('.')[1]
	// 2. Convert Base64Url to standard Base64
	const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/')
	const paddedBase64 = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
	// 3. Decode the Base64 string and parse it as JSON
	const jsonPayload = decodeURIComponent(window.atob(paddedBase64).split('').map(convertAtoBresult).join(''))
	return JSON.parse(jsonPayload)
}

function convertAtoBresult(c) {
	return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)
}

/*
	Asks for the login of a dataset that a response named, when the request itself did not name the
	dataset, such as for a saved session that was requested by its path.

	dslabel: the dataset to log in to
	route: the route key of the dataset credential, such as 'termdb'

	Returns the saved session token of the dataset for the route, if there is one after this.
*/
export async function mayLoginToDataset(dslabel, route) {
	const a = getRequiredAuth(dslabel, route)
	// share one in-flight login across concurrent requests: one form, or one request with the embedder token
	if (a?.type == 'basic') {
		// setDomRefs: so that the form resolves instead of reloading the page
		// a custom login UI may not return a promise
		a.login ||= Promise.resolve(authUi(dslabel, a, { setDomRefs: () => {} })).finally(() => delete a.login)
		await a.login
	} else if (a?.type == 'jwt') {
		a.login ||= loginWithEmbedderToken(a).finally(() => delete a.login)
		await a.login
	}
	return getSavedToken(dslabel, route)
}
