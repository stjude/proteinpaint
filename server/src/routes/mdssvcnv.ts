import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedPathRoute } from '#src/tpFiles/trackRoute.ts'
import { parseJsonParam } from './common.ts'
import type { RouteApi, RoutePayload } from '#types'
import { genomes } from '#src/initGenomesDs.js'
import { hasMdsDataset } from '#src/mds.shared.js'
import { handle_mdssvcnv, setGenomes } from '#src/mds.svcnv.js'

/*
The route of the svcnv track of a legacy mds dataset. The handler is in mds.svcnv.js.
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
	endpoint: 'mdssvcnv',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		post: payload
	}
}

function init({ genomes }) {
	setGenomes(genomes)
	return checkedPathRoute(genomes, tpPathsOf, handle_mdssvcnv)
}

// the values of a request that are paths of files under tpmasterdir, see checkedPathRoute()
// only a request of a custom track has a path
function tpPathsOf(q) {
	if (!q.iscustom) return []
	return [q.file, q.checkexpressionrank?.file, customVcfOf(q)?.file]
}

// the custom vcf track of a request, as the handler parses it; a value that it does not parse has no path
function customVcfOf(q) {
	if (!q.checkvcf) return
	try {
		return parseJsonParam(q.checkvcf, 'checkvcf')
	} catch (_) {
		return
	}
}
