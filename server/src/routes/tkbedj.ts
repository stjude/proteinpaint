import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import bedj_request_closure from '#src/bedj.js'

/*
The route of the bedj track. The handler is in bedj.js.
*/

const payload: RoutePayload = {
	init,
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'tkbedj',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		post: payload
	}
}

function init(opts) {
	return checkedTrackRoute(opts.genomes, tpPathsOf, getHandler(opts))
}

// the values of a request that are paths of files under tpmasterdir, see checkedTrackRoute()
// the file of a request with isCache is in the cache directory
function tpPathsOf(q) {
	return q.isCache ? [] : [q.file]
}

function getHandler({ genomes }) {
	return bedj_request_closure(genomes)
}
