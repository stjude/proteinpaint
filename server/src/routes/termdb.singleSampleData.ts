import { authApi } from '#src/auth.js'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { validGenomeDs, validStringArr } from '#routes/common.ts'
import { getSamplesByName, isAllowedByDsHook } from '#routes/termdb.getSamplesByName.ts'
import type { RouteApi, RoutePayload, TermdbSingleSampleDataRequest, TermdbSingleSampleDataResponse } from '#types'

/*
 termdb/singleSampleData — the dictionary term values of a sample, for the sample view and the swimmer plot tooltip.

 A request is served only when the dataset
 - has the sample annotation query, ds.cohort.termdb.q.getSingleSampleData(), which a dataset with a termdb db has
 - supports one of the charts that request the values, for the cohort and the auth info of the request, as
   resolved for the chart buttons of termdbConfig.supportedChartTypes
 - can display sample data to the request, see canGetSampleData(): as decided by the dataset's
   ds.cohort.termdb.canGetSingleSampleData() when supplied, otherwise by authApi.canDisplaySampleIds(); and for a
   dataset with that hook or with getAdditionalFilter(), for a sample that termdb/getSamplesByName lists for the
   request
*/

export const payload: RoutePayload = {
	init,
	request: { typeId: 'TermdbSingleSampleDataRequest', checker: validRequest },
	response: { typeId: 'TermdbSingleSampleDataResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/singleSampleData',
	// the handler calls canGetSampleData(), which requires a login unless the dataset supplies canGetSingleSampleData()
	middlewares: [protectedRoutes.samples],
	methods: { get: payload, post: payload }
}

/** the charts that request the values of a sample */
export const callerChartTypes = ['sampleView', 'swimmer']

export function validRequest(input): TermdbSingleSampleDataRequest {
	// a GET request may carry the id as a string; check the type before converting, since Number() also
	// converts a boolean, an array, a blank or a hex string
	const id = input.sampleId
	const sampleId = typeof id == 'string' && /^-?\d+$/.test(id) ? Number(id) : id
	if (typeof sampleId != 'number' || !Number.isInteger(sampleId)) throw 'sampleId must be an integer'
	// an empty array is for all terms
	const term_ids = validStringArr(input.term_ids, 'term_ids must be an array of term ids')
	return { ...validGenomeDs(input), sampleId, term_ids }
}

function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		let result: TermdbSingleSampleDataResponse
		try {
			const q = req.query
			const ds = genomes[q.genome]?.datasets?.[q.dslabel]
			if (!ds) throw 'invalid genome or dataset'
			const tdb = ds.cohort?.termdb
			if (
				typeof tdb?.q?.getSingleSampleData != 'function' ||
				!isCallerChartSupported(q, tdb, authApi.getNonsensitiveInfo(req))
			)
				throw { status: 403, message: 'not supported on this dataset' }
			if (!(await canGetSampleData(req, ds)))
				throw { status: 401, message: 'Requires sign in to access the sample data' }
			// also applies ds.cohort.termdb.checkAccessToSampleData{}
			result = await tdb.q.getSingleSampleData(q, ds)
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			result = { status: e.status || 400, error: e.message || e }
			res.status(result.status)
		}
		res.send(result)
	}
}

/** whether the request may read the values of q.sampleId:
 * - the dataset decides with ds.cohort.termdb.canGetSingleSampleData(), when supplied
 * - otherwise authApi.canDisplaySampleIds() decides
 * and when the dataset decides with its hook, or limits the samples of a request with getAdditionalFilter(), only
 * for a sample that termdb/getSamplesByName lists for the request */
export async function canGetSampleData(req: any, ds: any): Promise<boolean> {
	const tdb = ds.cohort?.termdb
	const canGetSingleSampleData = tdb?.canGetSingleSampleData
	if (canGetSingleSampleData) {
		if (!(await isAllowedByDsHook(req, canGetSingleSampleData))) return false
	} else if (!authApi.canDisplaySampleIds(req, ds)) {
		return false
	}
	if (!canGetSingleSampleData && !tdb?.getAdditionalFilter) return true
	return await isListedSample(req.query, ds)
}

/** the samples that termdb/getSamplesByName lists for the request, by name: the samples passing q.filter and the
 * dataset's getAdditionalFilter() for the request, and their ancestors, such as the patient of a sample. The
 * dataset's filter is applied here too, so that the list does not depend on a filter that was set earlier in the
 * request */
async function getListedSamples(q: any, ds: any) {
	// only the filter of the request and what the server set for it are used
	const fq = { filter: q.filter, __protected__: q.__protected__ }
	// !!! CRITICAL !!!
	// must always call authApi.mayAdjustFilter(), dataset-specific logic exceptions must be coded inside a
	// ds.cohort.termdb.getAdditionalFilter() option. Without route terms, the strictest auth filter applies
	authApi.mayAdjustFilter(fq, ds, undefined)
	return await getSamplesByName(fq, ds)
}

/** whether termdb/getSamplesByName lists the sample of the request, q.sampleId, see getListedSamples() */
export async function isListedSample(q: any, ds: any): Promise<boolean> {
	const samples = await getListedSamples(q, ds)
	return Object.values(samples).some(s => Number(s.id) === q.sampleId)
}

/** whether termdb/getSamplesByName lists a sample with this name for the request, see getListedSamples(). For data
 * that is kept by sample name, such as a file per sample */
export async function isListedSampleName(q: any, ds: any, name: string): Promise<boolean> {
	return Object.hasOwn(await getListedSamples(q, ds), name)
}

/** whether the dataset supports a chart that requests the values of a sample, for the cohort of the request and
 * its auth info from authApi.getNonsensitiveInfo(req), the same as getSupportedChartTypes() uses, on a server with
 * or without dataset credentials. chartTypes: the charts that request the values, for another route of them */
export function isCallerChartSupported(q, tdb, info, chartTypes = callerChartTypes): boolean {
	// a ds that supplies its own getSupportedChartTypes() does not have this method
	if (typeof tdb.q?.isChartSupported != 'function') return false
	const cohort = getCohortKey(q.filter, tdb)
	if (cohort === undefined) return false
	const forbiddenRoutes = info?.forbiddenRoutes
	if (!Array.isArray(forbiddenRoutes)) return false
	const authInfo = { forbiddenRoutes, clientAuthResult: info.clientAuthResult || {} }
	return chartTypes.some(chartType => tdb.q.isChartSupported(chartType, cohort, authInfo))
}

/** the cohort of a request, as a key of ds.cohort.termdb.termtypeByCohort{}: '' for a dataset without subcohorts,
 * otherwise the sorted and comma-joined keys of the subcohorts selected in the filter, the same as
 * getActiveCohortStr() of the client; undefined when the filter does not select a subcohort */
export function getCohortKey(filter, tdb): string | undefined {
	const termId = tdb.selectCohort?.term?.id
	if (!termId) return ''
	const values = filter?.lst?.find?.(f => f?.tvs?.term?.id == termId)?.tvs?.values
	if (!Array.isArray(values) || !values.length) return
	return values
		.map(v => v?.key)
		.sort()
		.join(',')
}
