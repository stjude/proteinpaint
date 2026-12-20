import type { RoutePayload, RouteApi } from '#types'
import { init } from '#src/brainImaging/brainImagingSamples.ts'
import { genomes } from '#src/initGenomesDs.js'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { dsQueryRoute } from '#src/tpFiles/dsQueryRoute.ts'
import { hasNIdataDs } from './termdb.brainImaging.ts'

export const payload: RoutePayload = {
	// only set up when at least one ds has ds.queries.NIdata, see termdb.brainImaging.ts
	get init() {
		return hasNIdataDs(genomes) ? queryRoute : null
	},
	request: { typeId: 'BrainImagingSamplesRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'BrainImagingSamplesResponse' }
}

/*
given one or more samples, map the sample(s) to brain template and return the image
*/
export const api: RouteApi = {
	endpoint: 'termdb/brainImagingSamples',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		get: payload,
		// dofetch3 converts a long GET (e.g. a multivalue-term filter) into a POST of the same route
		post: payload
	}
}

// the imaging data is read for a request that passes the checks of dsQueryRoute(), and then the rule of a
// dataset that has queries.NIdata.checkDataAccess(), which the handler asks
function queryRoute({ genomes }) {
	return dsQueryRoute(genomes, ds => ds.queries?.NIdata, init({ genomes }))
}
