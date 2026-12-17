import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import aicheck_request_closure from '#src/aicheck.js'
import serverconfig from '#src/serverconfig.js'

/*
The route of the aicheck track. The handler is in aicheck.js.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_tkaicheck
	get init() {
		return serverconfig.features.disableFeature_tkaicheck ? null : init
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'tkaicheck',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		get: payload
	}
}

function init(opts) {
	return checkedTrackRoute(opts.genomes, tpPathsOf, getHandler(opts))
}

// the values of a request that are paths of files under tpmasterdir, see checkedTrackRoute()
function tpPathsOf(q) {
	return [q.file]
}

function getHandler({ genomes }) {
	return aicheck_request_closure(genomes)
}
