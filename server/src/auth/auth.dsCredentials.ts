import { addDemoTokenCred } from './auth.demoToken.ts'
import { getCredJwtVerifyOpts } from './auth.jwtOptions.ts'
import { patternMatches, getEmbedderHost } from './Auth.ts'

// NOTES:
// 1. list keys in the desired matching order, for example, the catch-all '*' pattern should be entered last
// 2. a dslabel key may be a glob pattern: '*', '!', etc; an embedder key is '*', a host, or a pattern of hosts with '*'

export type ServerConfigDsCredentials = {
	[dslabelPattern: string]: {
		/** 
		routePattern could be one of the following: 
		  'termdb': A public view will be allowed by default for aggregated data, even without a jwt submitted
		            in the request header. Sample-level data will be hidden by default, unless the user is logged-in
		            or some dataset options are set to allow samples IDs to be displayed or specific charts to be shown.

		            For example, aggregated data for barchart or regression may be rendered,
		            but not sample-level data such as labeled matrix or scatter plots - these can be displayed
                if the samples are not labeled or if the dataset's isSupportedChartOverride() option allows
                these charts to be displayed. 

      '*' | '/**': no public view is allowed, termdb plots will always require a jwt to be issued

      'burden': specific to the personalized cumulative burden app

      todo: may support other route patterns as needed

      An embedder that does not match any embedderPattern key of a route is forbidden,
      unless there is a catch-all '*' key.
		*/
		[routePattern: string]: {
			[embedderPattern: string]: BasicCredEntry | JwtCredEntry
		}
	}
}

type BasicCredEntry = {
	type: 'basic' // as-in Basic authorization in HTTP request header
	secret?: string
	password?: string // legacy, will be converted to secret
}

type JwtCredEntry = {
	type: 'jwt'
	secret: string
	// optional list of cohort(s) that a user must have access to,
	// to be matched against the jwt payload as signed by the embedder
	// TODO: should make dsnames legacy and migrate to cohort
	dsnames?: { id: string; label: string }[]
	/** see https://github.com/stjude/sjpp/wiki/Demo-token-and-auth-testing-for-datasets-with-access-control */
	demoToken?: {
		/** the roles is dataset demoJwtInput that are allowed in this server instance */
		roles: string[]
		/** the URL paths and/or param substring that are allowed to make a /demoToken request */
		referers: string[]
	}
	/** an optional, temporary override of the jwt signing algorithms accepted from this embedder,
	 from HS256, HS384, HS512; when absent, only HS384 and HS512 are accepted, see auth.jwtOptions.ts */
	jwtAlgorithms?: ('HS256' | 'HS384' | 'HS512')[]
}

// Examples:

// dsCredentials: {
// 	SJLife: {
// 		termdb: {
// 			'viz.stjude.cloud': { // this exact embedder will be allowed since there is no wildcard pattern
//         type: 'jwt',
//         secret: "something",  // pragma: allowlist secret
//         demoToken: {
//           roles: ['user', 'admin'],
//           referers: ['/some-path?param=value', 'obscure=randomString']
//         }
//      }
// 		},
// 		burden: {
// 			'*': {
//         		type: 'basic',
//         		password: '...'
//      	}
// 		}
// 	},
// 	PNET: {
// 		'*': { // equivalent to /** for a route path, all routes will be protected
// 			'*': { // any embedder
//         	type: 'basic',
//        	 password: '...'
//      	}
// 		}
// 	},
//
//  NOTE: the '*' dslabel key is not a default for the datasets that do not match another key,
// 	it is the server-wide credential that every request must meet, see AuthApi.serverWideMiddleware()
// 	and server/src/auth/README.md; it replaces the legacy serverconfig.jwt option
// 	'*': {
// 		'*': { // only the '*' route is supported, since it applies to every request
// 			'viz.stjude.cloud': { type: 'jwt', secret: '...' } // only jwt or forbidden, with the default headerKey
// 		}
// 	}
// }

export async function validateDsCredentials(creds: ServerConfigDsCredentials, genomes?: { [genomeName: string]: any }) {
	checkCredTypes(creds)
	mayReshapeDsCredentials(creds)
	const key = 'secrets' // to prevent a detect-secrets hook issue
	if (typeof creds[key] == 'string') {
		throw (
			`dsCredentials {${key}: <string>} has been deprecated. The credentials json must instead have ` +
			`{[dslabel]: {[route]: {[embedder]: {type, ...}}}} entries, see server/src/auth/README.md.`
		)
	}

	// track which domains are allowed to embed proteinpaint with credentials,
	// to be used by app middleware to set CORS response headers
	const credEmbedders: Set<string> = new Set()
	// detect loaded datasets in order to filter out credentials that are not matched and do not need to be loaded
	const loadedDslabels = Object.values(genomes || {}).reduce((loadedDs: string[], g: any) => {
		if (typeof g.datasets === 'object') loadedDs.push(...Object.keys(g.datasets))
		return loadedDs
	}, [])

	// a loaded dataset must match only one dslabel key, so that its credentials are in a single entry,
	// instead of depending on the precedence of exact, glob, and '*' keys (see Auth.getMatchedDsEntries())
	if (genomes) {
		for (const dslabel of new Set(loadedDslabels)) {
			const keys = Object.keys(creds).filter(
				key => key != '*' && key[0] != '#' && !key.startsWith('__') && patternMatches(dslabel, key)
			)
			if (keys.length > 1)
				throw `dataset '${dslabel}' matches more than one dsCredentials key: ${keys.join(
					', '
				)}, use only one matching key`
		}
	}

	// dslabel may be exact or a pattern
	for (const [dslabel, _ds] of Object.entries(creds)) {
		if (dslabel[0] == '#') {
			// '#' is treated as a comment, no dslabel should start with this character in order to be loaded
			delete creds[dslabel]
			continue
		}
		// For dslabel exact strings or glob pattern, delete the credentials entry if:
		// - there is a genomes argument, so support legacy validateDsCredentials() without a second argument.
		// - that dslabel pattern is not detected as being loaded.
		// Preserve the catch-all '*' entry, but prune any other unmatched pattern to prevent
		// the /healthcheck route handler from processing credential test/checks for non-existent datasets.
		// use the same case-insensitive matching as Auth.getMatchedDsEntries()
		if (genomes && dslabel != '*' && !loadedDslabels.find(ds => patternMatches(ds, dslabel))) {
			delete creds[dslabel]
			continue
		}
		const ds = _ds as any
		if (ds['*']) {
			ds['/**'] = ds['*']
			delete ds['*']
		}
		// the '*' dslabel entry is the server-wide credential, which the app applies to every request when the
		// entry is present, see hasServerWideCred() in ../auth.ts; without any embedder entry, no auth would be
		// set up to apply it, so stop at startup instead
		if (dslabel == '*' && !Object.values(ds).some(r => r && typeof r == 'object' && Object.keys(r).length))
			throw `dsCredentials['*'] must have at least one embedder entry in its '*' route`
		const headerKey = ds.headerKey || 'x-ds-access-token'
		delete ds.headerKey

		for (const serverRoute of Object.keys(ds)) {
			const route = ds[serverRoute]
			// an embedder that does not match any listed embedder key is forbidden, so that a catch-all
			// {'*': {type: 'forbidden'}} entry is not required
			if (route && typeof route == 'object' && Object.keys(route).length && !Object.hasOwn(route, '*')) {
				route['*'] = { type: 'forbidden' }
				console.log(`dsCredentials[${dslabel}][${serverRoute}]: unlisted embedders are forbidden`)
			}
			for (const embedderHost in route) {
				// in the app, a dataset with such a key is not loaded, see getDslabelsWithUnreadableKey(), and its
				// credentials are removed above; this is for a key of the '*' dslabel, which applies to every request
				if (!isReadableEmbedderKey(embedderHost)) throw getUnreadableKeyError(dslabel, serverRoute, embedderHost)
				credEmbedders.add(embedderHost)

				// create a copy from the original in case it's shared across different dslabels/routes/embedders,
				// since additional properties may be added to the object that is specific to a dslabel/route/embedder
				route[embedderHost] = JSON.parse(JSON.stringify(route[embedderHost]))
				const cred = route[embedderHost]
				if (typeof cred == 'string')
					throw (
						`dsCredentials[dslabel][serverRoute][embedderHost] as a <string> has been deprecated. ` +
						`It must instead be an object such as {type: 'jwt', secret}, see server/src/auth/README.md.`
					)
				// jwtVerifyOpts is computed below from a validated jwtAlgorithms[], and cannot be set directly
				if (cred && typeof cred == 'object' && Object.hasOwn(cred, 'jwtVerifyOpts'))
					throw `dsCredentials[${dslabel}][${serverRoute}][${embedderHost}].jwtVerifyOpts is not supported, use jwtAlgorithms`
				// copy the server route pattern to easily obtain it from within the cred
				if (cred.type == 'basic') {
					if (!cred.secret) cred.secret = cred.password
					cred.authRoute = '/dslogin'
					// after a successful login, a session jwt is generated which requires a custom headerKey
					if (!cred.headerKey) cred.headerKey = headerKey
					// NOTE: an empty password will be considered as forbidden
					//if (!cred.password)
					//throw `missing password for dsCredentials[${dslabel}][${embedderHost}][${serverRoute}], type: '${cred.type}'`
				} else if (cred.type == 'jwt') {
					cred.authRoute = '/jwt-status'
					// NOTE: an empty secret will be considered as forbidden
					//if (!cred.secret)
					//throw `missing secret for dsCredentials[${dslabel}][${embedderHost}][${serverRoute}], type: '${cred.type}'`
					// TODO: this headerKey should be unique to a dslabel + route, to avoid conflicts
					if (!cred.headerKey) cred.headerKey = headerKey
					if (cred.processor) cred.processor = (await import(cred.processor))?.default
					// an optional, temporary override of the verify algorithms for this embedder, see getCredJwtVerifyOpts()
					if (cred.jwtAlgorithms !== undefined) {
						const keyPath = `dsCredentials[${dslabel}][${serverRoute}][${embedderHost}]`
						cred.jwtVerifyOpts = getCredJwtVerifyOpts(cred.jwtAlgorithms, keyPath)
					}
				} else if (cred.type != 'forbidden') {
					throw `unknown cred.type='${cred.type}' for dsCredentials[${dslabel}][${embedderHost}][${serverRoute}]`
				}
				if (cred.type != 'jwt' && cred.jwtAlgorithms !== undefined)
					throw `dsCredentials[${dslabel}][${serverRoute}][${embedderHost}].jwtAlgorithms is only supported for type: 'jwt'`
				cred.dslabel = dslabel
				cred.route = serverRoute
				cred.cookieId = (serverRoute == 'termdb' && cred.headerKey) || `${dslabel}-${serverRoute}-${embedderHost}-Id`

				if (cred.looseIpCheck) {
					// convert to cred.ipCheck property, see checkIPaddress() function below for logic
					cred.ipCheck = 'loose'
					delete cred.looseIpCheck
				}

				if (cred.demoToken) addDemoTokenCred(cred, dslabel)
			}
		}
	}

	return credEmbedders
}

/*
	Returns the embedder host patterns that should get Access-Control-Allow-Credentials in a CORS response,
	from credentials that have been validated by validateDsCredentials(). An embedder key is excluded when
	all of its entries have type 'forbidden', since a forbidden embedder is never authenticated, so that
	a catch-all { '*': { type: 'forbidden' } } entry does not allow credentialed requests from any origin.

	Note that the Set returned by validateDsCredentials() must still include forbidden embedders,
	since its size decides whether auth checks are set up at all, see getAuthApi() in ../auth.ts.
*/
export function getCorsCredEmbedders(creds: ServerConfigDsCredentials) {
	const embedders: Set<string> = new Set()
	for (const ds of Object.values(creds || {})) {
		if (!ds || typeof ds != 'object') continue
		for (const route of Object.values(ds)) {
			if (!route || typeof route != 'object') continue
			for (const [embedderHost, cred] of Object.entries(route)) {
				if ((cred as any)?.type != 'forbidden') embedders.add(embedderHost)
			}
		}
	}
	return embedders
}

/*
	Returns the dslabel keys of the credentials, as they were entered, that have an embedder key that is not
	'*', a host or a pattern of hosts, see getEmbedderHost(): a dataset that matches such a dslabel key is not
	loaded, since its credentials cannot be matched to the embedder of a request. The '*' dslabel key is not
	returned: it is not of a dataset, and validateDsCredentials() throws for such a key in it.
*/
export function getDslabelsWithUnreadableKey(creds): string[] {
	const dslabels: string[] = []
	for (const [dslabel, ds] of Object.entries<any>(creds || {})) {
		if (dslabel == '*' || dslabel[0] == '#' || !ds || typeof ds != 'object') continue
		// a route key, or the embedders key of the legacy format
		const routes = Object.values<any>(ds).filter(route => route && typeof route == 'object')
		if (routes.some(route => !Object.keys(route).every(isReadableEmbedderKey))) dslabels.push(dslabel)
	}
	return dslabels
}

/*
	Returns the dslabel keys of the credentials, as they were entered, that have no embedder entry under any
	route: {}, or only empty route objects such as { burden: {} }. A dataset that matches such a dslabel key is
	not loaded. A legacy entry without a route key is reshaped to one with an embedder entry, see
	mayReshapeDsCredentials(). The '*' dslabel key is not returned: it is not of a dataset, and
	validateDsCredentials() throws for it.
*/
export function getDslabelsWithoutEmbedder(creds): string[] {
	const dslabels: string[] = []
	for (const [dslabel, ds] of Object.entries<any>(creds || {})) {
		if (dslabel == '*' || dslabel[0] == '#' || !ds || typeof ds != 'object' || ds.type == 'login') continue
		// a route key, or the embedders key of the legacy format; headerKey is not a route
		const routes = Object.entries<any>(ds).filter(
			([key, route]) => key != 'headerKey' && route && typeof route == 'object'
		)
		if (!routes.some(([, route]) => Object.keys(route).length)) dslabels.push(dslabel)
	}
	return dslabels
}

function isReadableEmbedderKey(key: string): boolean {
	return key == '*' || getEmbedderHost(key, true) !== undefined
}

function getUnreadableKeyError(dslabel: string, route: string, embedderHost: string) {
	return `dsCredentials[${dslabel}][${route}][${embedderHost}]: the embedder key must be '*', a host or a pattern of hosts`
}

// Throws for an entry of the type 'open', which was supported before. This is checked for every entry as it
// was entered, before a legacy format is reshaped: also for an entry that is not used, such as of a dataset
// that is not loaded, and for an entry under the embedders key of the legacy format; except under a dslabel
// key that starts with '#', which is a comment
function checkCredTypes(creds) {
	for (const [dslabel, ds] of Object.entries<any>(creds)) {
		if (dslabel[0] == '#' || !ds || typeof ds != 'object') continue
		// a route key, or the embedders key of the legacy format
		for (const [key, entries] of Object.entries<any>(ds)) {
			if (!entries || typeof entries != 'object') continue
			for (const [embedderHost, cred] of Object.entries<any>(entries)) {
				if (cred?.type == 'open') throw getOpenTypeError(dslabel, key, embedderHost)
			}
		}
	}
}

// the error for an entry of the type 'open', by the keys of the entry as it was entered
function getOpenTypeError(dslabel: string, key: string, embedderHost: string) {
	return (
		`dsCredentials[${dslabel}][${key}][${embedderHost}]: the credential type 'open' is no longer supported. ` +
		`Remove this entry, or replace it with an entry of a supported type, see server/src/auth/README.md. ` +
		`When other entries remain in its route, an embedder that matches none of them is forbidden.`
	)
}

type LegacyDsCredentials = {
	[dslabel: string]:
		| {
				type?: 'login'
				password?: string // will be converted as "secret" value
				secret?: string
				embedders?: undefined // indicates a mistake in the entry
		  }
		| {
				type?: 'jwt'
				termdb?: any // will be reshaped and checked as a (non-legacy) ServerConfigDsCredentials entry
				/** the request header key to submit with verified jwt token as the value */
				headerKey?: string
				embedders?: {
					[hostName: string]: any // will be reshaped and checked as a (non-legacy) ServerConfigDsCredentials entry
				}
		  }
}

function mayReshapeDsCredentials(creds: LegacyDsCredentials) {
	// reshape legacy
	for (const dslabel of Object.keys(creds)) {
		const cred = creds[dslabel]
		if (cred.type == 'login') {
			if (cred.embedders) throw `unexpected 'embedders' property`
			// known format where type: 'login' does not have the jwt-type properties below
			// apply to all routes and embedders
			cred['*'] = {
				'*': {
					type: 'basic',
					secret: cred.secret || cred.password
					//password: cred.password
				}
			}
			delete cred.type
			delete cred.password
		} else if (cred.type == 'jwt') {
			// known format where type: 'jwt' does not have the login properties above
			for (const hostName in cred.embedders) {
				cred.termdb = {
					[hostName]: Object.assign({ type: cred.type }, cred.embedders[hostName])
				}
				if (cred.headerKey) {
					cred.termdb[hostName].headerKey = cred.headerKey
				}
			}
			delete cred.type
			delete cred.embedders
			delete cred.headerKey
		} else if (cred.type) {
			throw `unknown legacy credentials type='${cred.type}'`
		}
	}
}
