import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import { mds3_request_closure } from '#src/mds3.load.js'

/*
The route of the mds3 track, formerly /mds3. The handler is in mds3.load.js.
*/

const payload: RoutePayload = {
	init,
	request: { typeId: 'TermdbMds3Request' },
	response: { typeId: 'TermdbMds3Response' }
}

export const api: RouteApi = {
	endpoint: 'termdb/mds3',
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
// only a request without a dataset has a path, of the file of a custom track
function tpPathsOf(q) {
	return q.dslabel ? [] : [q.bcffile]
}

function getHandler({ genomes }) {
	return mds3_request_closure(genomes)
}
