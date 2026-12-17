import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import bampile_request_closure from '#src/bampile.js'
import serverconfig from '#src/serverconfig.js'

/*
The route of the bampile track. The handler is in bampile.js.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_tkbampile
	get init() {
		return serverconfig.features.disableFeature_tkbampile ? null : init
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'tkbampile',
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
	return bampile_request_closure(genomes)
}
