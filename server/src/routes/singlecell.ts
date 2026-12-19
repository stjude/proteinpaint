import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedPathRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import { handle_singlecell_closure } from '#src/singlecell.js'
import serverconfig from '#src/serverconfig.js'

/*
The route of the single cell data. The handler is in singlecell.js.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_legacysinglecell
	get init() {
		return serverconfig.features.disableFeature_legacysinglecell ? null : init
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'singlecell',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		post: payload
	}
}

function init({ genomes }) {
	return checkedPathRoute(genomes, tpPathsOf, handle_singlecell_closure(genomes))
}

// the values of a request that are paths of files under tpmasterdir, see checkedPathRoute()
function tpPathsOf(q) {
	return [q.textfile]
}
