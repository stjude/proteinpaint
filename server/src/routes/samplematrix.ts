import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedPathRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import { genomes } from '#src/initGenomesDs.js'
import { hasMdsDataset } from '#src/mds.shared.js'
import { handle_samplematrix, setGenomes } from '#src/mds.samplematrix.js'

/*
The route of the sample matrix of a legacy mds dataset. The handler is in mds.samplematrix.js.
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
	endpoint: 'samplematrix',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		post: payload
	}
}

function init({ genomes }) {
	setGenomes(genomes)
	return checkedPathRoute(genomes, tpPathsOf, handle_samplematrix)
}

// the values of a request that are paths of files under tpmasterdir, see checkedPathRoute()
// only a request of custom tracks has paths: the file of each track, and of each of the tracks that it lists
function tpPathsOf(q) {
	if (!q.iscustom || !q.querykey2tracks || typeof q.querykey2tracks != 'object') return []
	const files: unknown[] = []
	// as the handler lists the tracks
	for (const key in q.querykey2tracks) {
		const tk = q.querykey2tracks[key]
		files.push(tk?.file)
		if (Array.isArray(tk?.tracks)) for (const sub of tk.tracks) files.push(sub?.file)
	}
	return files
}
