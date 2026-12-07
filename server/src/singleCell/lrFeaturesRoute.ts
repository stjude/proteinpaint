import type {
	RoutePayload,
	RouteApi,
	TermdbSingleCellLRFeaturesRequest,
	TermdbSingleCellLRFeaturesResponse
} from '#types'
import { LRFeatureTypes } from '#types'
import { validGenomeDs, validString } from '#routes/common.ts'
import { genomes } from '#src/initGenomesDs.js'
import { hasLRMatrixDs } from './diffLRRoute.ts'

/*
 termdb/singleCell/LRfeatures — the ligand-receptor features between two cell groups that a ligandReceptor term
 can be made of: the rows of a matrix of ds.queries.singleCell.LR (see validateLR.ts) for a feature type, a
 sender and a receiver, each with the number of samples in which it is significant. For the term search.

 Only names and numbers of samples are returned, of all the samples of the matrix: no value of a sample.
*/

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated; the route is only set up when at least one ds has a ligand-receptor matrix
	get init() {
		return hasLRMatrixDs(genomes) ? init : null
	},
	request: {
		typeId: 'TermdbSingleCellLRFeaturesRequest',
		checker: validTermdbSingleCellLRFeaturesRequest
	},
	response: { typeId: 'TermdbSingleCellLRFeaturesResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/singleCell/LRfeatures',
	methods: {
		get: payload,
		post: payload
	}
}

export function validTermdbSingleCellLRFeaturesRequest(input): TermdbSingleCellLRFeaturesRequest {
	if (!LRFeatureTypes.includes(input.featureType)) throw `featureType must be one of ${LRFeatureTypes.join(', ')}`
	return {
		...validGenomeDs(input),
		featureType: input.featureType,
		source: validString(input.source, 'source must be a non-empty string'),
		target: validString(input.target, 'target must be a non-empty string')
	}
}

export function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		const q: TermdbSingleCellLRFeaturesRequest = req.query
		try {
			const ds = genomes[q.genome]?.datasets?.[q.dslabel]
			if (!ds) throw new Error('invalid genome or dataset name')
			const LR = ds.queries?.singleCell?.LR
			if (!LR?.listFeatures) throw new Error('no ligand-receptor matrix on this dataset')
			for (const group of [q.source, q.target]) {
				// a name that is not a group is a mistake of the request, not a pair without features
				if (!LR.groupLst.some(g => g.name == group)) throw new Error(`unknown cell group ${group}`)
			}
			const features = await LR.listFeatures(q.featureType, q.source, q.target)
			res.send({ features } satisfies TermdbSingleCellLRFeaturesResponse)
		} catch (e: any) {
			if (e instanceof Error && e.stack) console.log(e)
			// as termdb/singleCell/LR: the status is in the response, which is sent with the default HTTP status
			res.send({ status: 400, error: e.message || e } satisfies TermdbSingleCellLRFeaturesResponse)
		}
	}
}
