import {
	validateDsCredentials,
	getCorsCredEmbedders,
	type ServerConfigDsCredentials
} from './auth/auth.dsCredentials.ts'
import { AuthApiOpen } from './auth/AuthApiOpen.ts'
import { AuthApi } from './auth/AuthApi.ts'

export interface AuthInterface {
	// credentialed embedders, using an array which can be frozen with Object.freeze(), unlike a Set()
	credEmbedders: string[]
	// the route-level auth middlewares, see ./auth/protectedRoutes.ts
	routeMiddlewares: ProtectedRouteMiddlewares
	maySetAuthRoutes: (app, genomes, basepath: string, serverconfig: any) => void | Promise<void>
	//getJwtPayload, // declared below
	canDisplaySampleIds: (req, ds) => boolean
	// these open-acces, default methods may be replaced by maySetAuthRoutes()
	getDsAuth: (req) => any[]
	getNonsensitiveInfo: (_) => { forbiddenRoutes: string[] }
	isUserLoggedIn: (req, ds, requireTermdbCred?: boolean) => boolean
	getUserDatasets: (req, ds) => string[]
	getRequiredCredForDsEmbedder: (dslabel: string, embedder: string) => any
	getPayloadFromHeaderAuth: (req, res) => any
	getHealth: () => any | Promise<any>
	mayAdjustFilter: (q, ds, routeTwLst) => void
	// the app-level middleware for the dsCredentials '*' entry, added only when hasServerWideCred() is true
	serverWideMiddleware: RouteMiddleware
}

type RouteMiddleware = (req, res, next) => void

export type ProtectedRouteMiddlewares = {
	termdb: RouteMiddleware
	samples: RouteMiddleware
	minSampleSize: RouteMiddleware
	tpFile: RouteMiddleware
}

// app should call this as early as possible to avoid unnecessarily exposing to other code
export async function extractValidatedCreds(_serverconfig) {
	const serverconfig = _serverconfig || (await import('./serverconfig.js')).default
	if (serverconfig.jwt) {
		throw `serverconfig.jwt is no longer supported. Set PP_CREDS to the dataset credentials JSON, or use PP_CREDS_FILE with container/envHelpers.mjs`
	}
	const creds = serverconfig.dsCredentials || {}
	// !!! do not expose the loaded dsCredentials to other code that imports serverconfig.json !!!
	delete serverconfig.dsCredentials
	return creds
}

// returns true when the extracted dsCredentials has a '*' entry, which is the server-wide credential that every
// request must meet, so that the app adds the server-wide middleware only when needed and before an authApi exists;
// AuthApi validates the entry and stops the server at startup if it cannot be applied
export function hasServerWideCred(creds: ServerConfigDsCredentials | undefined | null): boolean {
	return !!creds && Object.hasOwn(creds, '*')
}

// The authApi variable will be filled when the server/app.ts calls getAuthApi().
// This is exported as a read-only live-binding where the importer sees the latest value.
export let authApi

// key: express app, value: authApi instance
// will ensure that an app will be set up only once with auth middleware
const authApiByApp = new WeakMap()

// returns the authApi that was set up for an express app, such as req.app in a route-level middleware
export function getAuthApiByApp(app) {
	return app && authApiByApp.get(app)
}

// these may be overriden within maySetAuthRoutes()
// config: one of the following
// - a loaded serverconfig with raw dsCredentials
// - an object with validatedCreds that has been extracted from a serverconfig
export async function getAuthApi(
	app,
	genomes,
	config: null | { dsCredentials?: any; validatedCreds?: ServerConfigDsCredentials } = null,
	assignSharedApi = false
) {
	if (assignSharedApi && authApi) {
		throw `The shared authApi reference has already been assigned.`
	}
	// reuse an existing authApi if it already exists for an app
	if (authApiByApp.has(app)) return authApiByApp.get(app)

	const serverconfig = config || (await import('./serverconfig.js')).default
	const creds =
		config?.validatedCreds || (await extractValidatedCreds(config || (await import('./serverconfig.js')).default)) //serverconfig.dsCredentials || {}
	// !!! do not expose the loaded dsCredentials to other code that imports serverconfig.json !!!
	delete serverconfig.dsCredentials

	const credEmbedders = await validateDsCredentials(creds, genomes)
	// no need to set up auth middleware and routes if there are no dsCredential entries
	const _authApi = credEmbedders.size ? new AuthApi(creds, app, genomes, serverconfig) : AuthApiOpen
	//console.log(44, credEmbedders, authApi === AuthApiProtected)
	// AuthApiOpen is a shared singleton that is frozen by the first getAuthApi() call, and has no
	// credEmbedders to add, so do not push into its frozen array when getAuthApi() is called again
	// credentialed CORS responses are not needed for a forbidden embedder, see getCorsCredEmbedders()
	if (credEmbedders.size) _authApi.credEmbedders.push(...getCorsCredEmbedders(creds))
	if (!serverconfig.debugmode || !app.doNotFreezeAuthApi) {
		Object.freeze(_authApi)
		Object.freeze(_authApi.credEmbedders)
	}
	// IMPORTANT: only set the exported authApi value once, expected to be at the
	// beginning of server launch. Unit tests should not set the assignSharedApi argument
	// to true when the imports are persisted into integration tests, such as when running
	// combined coverage scripts.
	if (assignSharedApi) authApi = _authApi
	// track each authApi by app
	authApiByApp.set(app, _authApi)
	// Return the generated authApi. It is more reliable for consumer code
	// to use this returned authApi directly, than to import the authApi
	// with live-binding.
	return _authApi
}
