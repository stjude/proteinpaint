import type { RoutePayload, RouteApi, TermdbSingleCellLRRequest, TermdbSingleCellLRResponse } from '#types'
import { validGenomeDs, validString } from '#routes/common.ts'
import { genomes } from '#src/initGenomesDs.js'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { canGetSampleMutations } from '#routes/termdb.singleSampleMutation.ts'
import { isLRSummaryWithheld, getLRSetOfSample } from './validateLR.ts'

/*
 termdb/singleCell/LR — the ligand-receptor cell-cell communication result of one sample
 (ds.queries.singleCell.LR, or the separate set of the spatial samples, ds.queries.singleCell.spatialLR; see
 validateLR.ts): its cell groups and its significant entries, for the chord plot.

 A request is served only when the dataset can display sample data to the request, for the sample, as for the
 mutations of a sample (canGetSampleMutations()).
 The summary of a meta result is not the data of one sample: it is served under the same sign-in rule, except on a
 dataset that decides per request which samples may be read, which withholds it (isLRSummaryWithheld()).
*/

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated; the route is only set up when at least one ds has ds.queries.singleCell.LR
	get init() {
		return hasLRDs(genomes) ? init : null
	},
	request: {
		typeId: 'TermdbSingleCellLRRequest',
		checker: validTermdbSingleCellLRRequest
	},
	response: { typeId: 'TermdbSingleCellLRResponse' }
}

export function hasLRDs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some((ds: any) => ds.queries?.singleCell?.LR || ds.queries?.singleCell?.spatialLR)
	)
}

export const api: RouteApi = {
	endpoint: 'termdb/singleCell/LR',
	// the handler calls canGetSampleMutations(), which requires a login unless the dataset supplies canGetSingleSampleData()
	middlewares: [protectedRoutes.samples],
	methods: {
		get: payload,
		post: payload
	}
}

export function validTermdbSingleCellLRRequest(input): TermdbSingleCellLRRequest {
	// a sample name of digits arrives as a number from a GET request: normalize to string.
	// rejects a missing sample and the array express yields for a repeated ?sample=
	const sample = typeof input.sample == 'number' ? String(input.sample) : input.sample
	return {
		...validGenomeDs(input),
		sample: validString(sample, 'sample must be a non-empty string or a number')
	}
}

/** canAccess: whether the request may read the data of req.query.sample; injectable so that unit tests do not
 * need the auth api */
export function init({ genomes }, canAccess: (req: any, ds: any) => Promise<boolean> = canGetSampleMutations) {
	return async (req: any, res: any): Promise<void> => {
		const q: TermdbSingleCellLRRequest = req.query
		let result
		try {
			const g = genomes[q.genome]
			if (!g) throw new Error('invalid genome name')
			const ds = g.datasets[q.dslabel]
			if (!ds) throw new Error('invalid dataset name')
			const sc = ds.queries?.singleCell
			if (!sc?.LR?.getSample && !sc?.spatialLR?.getSample) throw new Error('no ligand-receptor data on this dataset')
			if (isLRSummaryWithheld(ds, q.sample))
				throw { status: 403, message: 'The summary over all samples is not available on this dataset' }
			if (!(await canAccess(req, ds))) throw { status: 401, message: 'Requires sign in to access the sample data' }
			// the set that has the sample; a sample is in one set only
			result = (await getLRSetOfSample(ds, q.sample)?.getSample?.(q.sample)) || { nodata: true }
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			result = {
				status: e.status || 400,
				error: e.message || e
			}
			// as termdb/singleSampleMutation; the other errors are sent with the default HTTP status
			if (result.status == 401) res.status(401)
		}
		res.send(result satisfies TermdbSingleCellLRResponse)
	}
}
