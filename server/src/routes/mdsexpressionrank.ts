import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedPathRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import { genomes } from '#src/initGenomesDs.js'
import { hasMdsDataset } from '#src/mds.shared.js'
import { handle_mdsexpressionrank, setGenomes } from '#src/mds.expressionrank.js'

/*
The route of the expression rank track of a legacy mds dataset. The handler is in mds.expressionrank.js.
*/

const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module is evaluated;
	// the route is only set up when a loaded genome has a legacy mds dataset
	get init() {
		return hasMdsDataset(genomes) ? init : null
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'mdsexpressionrank',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		post: payload
	}
}

function init({ genomes }) {
	setGenomes(genomes)
	return checkedPathRoute(genomes, tpPathsOf, handle_mdsexpressionrank)
}

// the values of a request that are paths of files under tpmasterdir, see checkedPathRoute()
// only a request of a custom track has a path
function tpPathsOf(q) {
	return q.iscustom ? [q.file] : []
}
