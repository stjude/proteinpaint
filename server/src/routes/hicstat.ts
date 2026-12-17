import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import { fileurl, file_is_readable } from '#src/utils.js'
import { do_hicstat } from '#src/hicstat.ts'
import serverconfig from '#src/serverconfig.js'
import type { HicstatRequest, HicstatResponse, RouteApi, RoutePayload } from '#types'

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_hictk
	get init() {
		return serverconfig.features.disableFeature_hictk ? null : init
	},
	request: { typeId: 'HicstatRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'HicstatResponse' }
}

export const api: RouteApi = {
	endpoint: 'hicstat',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		get: payload,
		post: payload
	}
}

function init(opts) {
	return checkedTrackRoute(opts.genomes, tpPathsOf, getHandler())
}

// the values of a request that are paths of files under tpmasterdir, see checkedTrackRoute()
function tpPathsOf(q) {
	return [q.file]
}

function getHandler() {
	return async (req: { query: HicstatRequest }, res): Promise<void> => {
		try {
			const [e, file, isurl] = fileurl(req)
			if (e) throw 'illegal file name'
			if (!isurl) {
				await file_is_readable(file)
			}
			const out: HicstatResponse = await do_hicstat(file, isurl)
			res.send({ out })
		} catch (e) {
			res.send({ error: e instanceof Error ? e.message : e })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}
