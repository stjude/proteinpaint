import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RouteApi, RoutePayload } from '#types'
import * as utils from '#src/utils.js'
import serverconfig from '#src/serverconfig.js'

/*
The route of the header of a custom vcf track.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_vcfheader
	get init() {
		return serverconfig.features.disableFeature_vcfheader ? null : init
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'vcfheader',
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
	return async function handle_vcfheader(req, res) {
		// get header for a single custom vcf track
		try {
			if (!req.query.genome) throw 'genome missing'
			const g = genomes[req.query.genome]
			if (!g) throw 'invalid genome'
			const [e, file, isurl] = utils.fileurl(req)
			if (e) throw e
			const dir = isurl ? await utils.cache_index(file, req.query.indexURL) : null
			res.send({
				metastr: (await utils.get_header_tabix(file, dir)).join('\n'),
				nochr: await utils.tabix_is_nochr(file, dir, g)
			})
		} catch (e: any) {
			if (e.stack) console.error(e.stack)
			res.send({ error: e.message || e })
		}
	}
}
