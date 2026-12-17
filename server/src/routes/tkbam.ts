import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import bam_request_closure from '#src/bam.js'
import serverconfig from '#src/serverconfig.js'

/*
The route of the bam track. The handler is in bam.js.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_tkbam
	get init() {
		return serverconfig.features.disableFeature_tkbam ? null : init
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'tkbam',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		get: payload,
		post: payload
	}
}

function init(opts) {
	return checkedTrackRoute(opts.genomes, tpPathsOf, getHandler(opts))
}

// the values of a request that are paths of files under tpmasterdir, see checkedTrackRoute()
// the file of a request with gdcFileUUID is in the cache directory
function tpPathsOf(q) {
	return q.gdcFileUUID ? [] : [q.file]
}

function getHandler({ genomes }) {
	return bam_request_closure(genomes)
}
