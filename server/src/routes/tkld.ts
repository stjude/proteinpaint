import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { namedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import { handle_tkld, handle_dstkld } from '#src/ld.js'
import serverconfig from '#src/serverconfig.js'

/*
The route of the ld track. The handlers are in ld.js. A request is one of
- { genome, dslabel, name }: a track of a dataset, by the name of one of ds.queries.ld.tracks[]. The file of
  the track is found in the dataset, and is not given to the client. A dataset that restricts its LD data
  has queries.ld.checkDataAccess().
- { genome, file }, or with url: a custom track
both with the view range and the size of the image, see ld.js.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_tkld
	get init() {
		return serverconfig.features.disableFeature_tkld ? null : init
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'tkld',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		post: payload
	}
}

function init({ genomes }) {
	return namedTrackRoute(genomes, tpPathsOf, { dsTrack: handle_dstkld(), customTrack: handle_tkld(genomes) })
}

// the values of a request for a custom track that are paths of files under tpmasterdir, see namedTrackRoute()
function tpPathsOf(q) {
	return [q.file]
}
