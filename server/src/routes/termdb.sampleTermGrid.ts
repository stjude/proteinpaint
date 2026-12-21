import { authApi } from '#src/auth.js'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { getData, getSampleTypeAncestors } from '#src/termdb.matrix.js'
import { validGenomeDs } from '#routes/common.ts'
import { getTwSampleTypes } from '#shared/terms.js'
import { canGetSampleData, isCallerChartSupported } from '#routes/termdb.singleSampleData.ts'
import type {
	RouteApi,
	RoutePayload,
	SampleTermGridCell,
	SampleTermGridData,
	SampleTermGridReference,
	SampleViewTermGrid,
	TermdbSampleTermGridRequest,
	TermdbSampleTermGridResponse
} from '#types'

/*
 termdb/sampleTermGrid — the values of a sample of a grid of numeric dictionary terms, e.g. the level of each
 protein (the columns) in each cell type (the rows), for a tile of the sample view. The grids of a dataset are
 ds.cohort.termdb.sampleView.termGrids[] (see the SampleViewTermGrid type), validated by validateTermGrids() when
 the dataset is loaded.

 Each value comes with those of the other samples to compare it with: the samples that pass the filter of the
 request and have a value of the term, the sample left out. With fewer than MIN_REFERENCE of them, the value has
 no reference.

 In a dataset with a sample hierarchy, the other samples are those of the sample type of the term, whatever the
 sample types of the terms of the filter: e.g. the patients, each counted once, for a term of the patients and a
 filter of a term of their specimens. See getCohortQueries().

 The values of the sample are those of termdb/singleSampleData, and a request is served under the same conditions,
 see there. The values of the other samples are read as those of any plot of many samples (getData()), which
 applies the access filter of the dataset.
*/

export const payload: RoutePayload = {
	init,
	request: { typeId: 'TermdbSampleTermGridRequest', checker: validRequest },
	response: { typeId: 'TermdbSampleTermGridResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/sampleTermGrid',
	// the handler calls canGetSampleData(), as termdb/singleSampleData
	middlewares: [protectedRoutes.termdb, protectedRoutes.samples],
	methods: { get: payload, post: payload }
}

/** least number of other samples with a value of a term to compare the value of the sample with */
export const MIN_REFERENCE = 20

/** most terms of one request for the values of the other samples: a dataset with a db reads the values of the terms
 * of a request in one statement, of one SELECT per term, or two for a term whose samples are mapped, and the db
 * limits how many a statement combines (500) */
export const MAX_TERMS_PER_QUERY = 200

/** the chart that requests a grid */
const callerChartTypes = ['sampleView']

export function validRequest(input): TermdbSampleTermGridRequest {
	if (typeof input.grid != 'string' || !input.grid) throw 'grid must be the name of a grid'
	// a GET request may carry the id as a string; check the type before converting, since Number() also
	// converts a boolean, an array, a blank or a hex string
	const id = input.sampleId
	const sampleId = typeof id == 'string' && /^-?\d+$/.test(id) ? Number(id) : id
	if (typeof sampleId != 'number' || !Number.isInteger(sampleId)) throw 'sampleId must be an integer'
	return { ...validGenomeDs(input), grid: input.grid, sampleId }
}

function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		let result: TermdbSampleTermGridResponse
		try {
			const q = req.query
			const ds = genomes[q.genome]?.datasets?.[q.dslabel]
			if (!ds) throw 'invalid genome or dataset'
			const tdb = ds.cohort?.termdb
			const grid = tdb?.sampleView?.termGrids?.find(g => g.name === q.grid)
			if (
				!grid ||
				typeof tdb.q?.getSingleSampleData != 'function' ||
				!isCallerChartSupported(q, tdb, authApi.getNonsensitiveInfo(req), callerChartTypes)
			)
				throw { status: 403, message: 'not supported on this dataset' }
			if (!(await canGetSampleData(req, ds)))
				throw { status: 401, message: 'Requires sign in to access the sample data' }
			result = await getSampleTermGrid(q, ds, grid)
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			result = { status: e.status || 400, error: e.message || e }
			// a sample without a value (404) is not a failed request: the sample view leaves out the tile
			if (result.status == 401 || result.status == 403) res.status(result.status)
		}
		res.send(result)
	}
}

/** validates the grids of a dataset, ds.cohort.termdb.sampleView.termGrids[], once its dictionary is ready */
export function validateTermGrids(tdb: any) {
	const grids = tdb.sampleView?.termGrids
	if (grids == undefined) return
	if (!Array.isArray(grids)) throw 'termdb.sampleView.termGrids is not an array'
	const names = new Set<string>()
	for (const g of grids) {
		if (typeof g.name != 'string' || !g.name) throw 'unnamed termdb.sampleView.termGrids[]'
		if (names.has(g.name)) throw `duplicate name of termdb.sampleView.termGrids[]: ${g.name}`
		names.add(g.name)
		const at = `termdb.sampleView.termGrids[] ${g.name}`
		if (!g.rowLabel || !g.columnLabel) throw `rowLabel or columnLabel missing from ${at}`
		if (!Array.isArray(g.rows) || !g.rows.length) throw `rows[] missing from ${at}`
		if (!Array.isArray(g.columns) || !g.columns.length) throw `columns[] missing from ${at}`
		if (g.rows.some(r => !r?.name) || g.columns.some(c => !c?.name)) throw `unnamed row or column of ${at}`
		if (!Array.isArray(g.termIds) || g.termIds.length != g.rows.length)
			throw `termIds[] is not an array of one array per row of ${at}`
		const ids = new Set<string>()
		const checkTerm = (id: any) => {
			if (ids.has(id)) throw `term ${id} is used twice in ${at}`
			ids.add(id)
			const type = tdb.q.termjsonByOneid(id)?.type
			if (type != 'float' && type != 'integer') throw `term ${id} of ${at} is not a numeric dictionary term`
		}
		for (const [i, row] of g.termIds.entries()) {
			if (!Array.isArray(row) || row.length != g.columns.length)
				throw `termIds[${i}] is not an array of one term id per column of ${at}`
			for (const id of row) if (id != null) checkTerm(id)
		}
		if (!ids.size) throw `no term in ${at}`
		for (const r of g.rows) if (r.termId != null) checkTerm(r.termId)
	}
}

/** the values of the sample of the request of a grid, each with those of the other samples. getCohortData: reads
 * the values of the samples of the cohort, for a test without a dataset */
export async function getSampleTermGrid(
	q: any,
	ds: any,
	grid: SampleViewTermGrid,
	getCohortData: typeof getData = getData
): Promise<SampleTermGridData> {
	const tdbq = ds.cohort.termdb.q
	const sampleValues = await getSampleValues(q, ds, getTermIds(grid))
	if (!sampleValues.size) throw { status: 404, message: 'no data for this sample' }

	// the values of the other samples, of the terms that the sample has a value of
	const twLst = [...sampleValues.keys()].map(id => ({
		$id: id,
		term: tdbq.termjsonByOneid(id),
		q: { mode: 'continuous' }
	}))
	const ownIds = getOwnSampleIds(q.sampleId, ds)
	const otherValues = new Map<string, number[]>()
	for (const query of getCohortQueries(twLst, ds)) {
		const data = await getCohortData(
			{
				filter: q.filter,
				filter0: q.filter0,
				...query,
				__protected__: q.__protected__,
				__abortSignal: q.__abortSignal
			},
			ds
		)
		if (data.error) throw data.error
		for (const [id, values] of getOtherValues(data.samples, query.terms, ownIds)) otherValues.set(id, values)
	}
	return makeGrid(grid, sampleValues, otherValues)
}

/** what getData() is asked for besides the filter: some of the terms, and in a dataset with a sample hierarchy,
 * the sample types that their samples are */
export type CohortQuery = { terms: any[]; sampleMapping?: 'toSampleTypes'; sampleTypes?: number[] }

/** The requests for the values of the other samples of these terms: at most size terms each (see
 * MAX_TERMS_PER_QUERY), and the terms of one request of the same sample types.
 *
 * In a dataset with a sample hierarchy, a request names the sample types of its terms as those of its samples
 * (see getTermSampleTypes()).
 * Left to be inferred from the terms and the filter, the samples could be those of a term of the filter: with a
 * filter of a term of the samples below, a value would be given to each sample below the one that has it, and so
 * counted as many times, under ids that are not that of the sample to leave out. */
export function getCohortQueries(twLst: any[], ds: any, size = MAX_TERMS_PER_QUERY): CohortQuery[] {
	const groups = new Map<string, { terms: any[]; sampleTypes?: number[] }>()
	for (const tw of twLst) {
		const sampleTypes = getTermSampleTypes(tw, ds)
		const key = sampleTypes ? sampleTypes.join() : ''
		if (!groups.has(key)) groups.set(key, { terms: [], sampleTypes })
		groups.get(key)!.terms.push(tw)
	}
	const queries: CohortQuery[] = []
	for (const { terms, sampleTypes } of groups.values()) {
		for (let i = 0; i < terms.length; i += size) {
			const query: CohortQuery = { terms: terms.slice(i, i + size) }
			if (sampleTypes) Object.assign(query, { sampleMapping: 'toSampleTypes', sampleTypes })
			queries.push(query)
		}
	}
	return queries
}

/** The sample types that the samples of the request of a term are, in ascending order; undefined when the dataset
 * has no sample hierarchy, or does not tell the sample type of the term: the samples are then left to be inferred.
 *
 * These are the sample types of the term. Of a term of the samples of a type and of those above them, they are
 * those above only: each such sample is then counted once, with its own value or else that of the nearest sample
 * below it, and a request cannot name both a sample type and one above it. */
function getTermSampleTypes(tw: any, ds: any): number[] | undefined {
	const tdb = ds.cohort.termdb
	if (!tdb.hasSampleAncestry) return
	if (!tw.term?.sampleTypes?.length && !tdb.term2SampleType?.has(tw.term?.id)) return
	const sampleTypes = getTwSampleTypes(tw, ds).sampleTypes
	if (!sampleTypes?.length) return
	const types = [...new Set<number>(sampleTypes.map(Number))].sort((a, b) => a - b)
	return types.filter(type => !getSampleTypeAncestors(type, tdb.sampleTypes).some(a => types.includes(a)))
}

/** the ids that the values of the sample of a request may be under among those of the cohort, as strings: its own,
 * and those of the samples above it in the hierarchy of the dataset, since a sample may be shown with the values
 * of the one that it is of, e.g. of its patient */
export function getOwnSampleIds(sampleId: number, ds: any): Set<string> {
	const ids = new Set([String(sampleId)])
	for (const row of ds.cohort.termdb.sampleAncestry || []) {
		if (String(row.sample_id) == String(sampleId)) ids.add(String(row.ancestor_id))
	}
	return ids
}

/** the ids of the terms of a grid: those of its cells, by row, then those of its rows */
export function getTermIds(grid: SampleViewTermGrid): string[] {
	const ids: string[] = []
	for (const row of grid.termIds) for (const id of row) if (id != null) ids.push(id)
	for (const r of grid.rows) if (r.termId != null) ids.push(r.termId)
	return ids
}

/** the values of the sample of these terms, by term id, read as termdb/singleSampleData reads them; a term that
 * the sample has no number of is left out */
async function getSampleValues(q: any, ds: any, termIds: string[]): Promise<Map<string, number>> {
	const rows = await ds.cohort.termdb.q.getSingleSampleData({ ...q, term_ids: termIds }, ds)
	const values = new Map<string, number>()
	for (const row of rows) {
		const value = toNumber(row.value, JSON.parse(row.jsondata))
		if (value != undefined) values.set(row.term_id, value)
	}
	return values
}

/** the values of the samples of getData() other than the sample, by term id, in ascending order. ownIds: the ids
 * that the values of the sample may be under, see getOwnSampleIds() */
export function getOtherValues(samples: any, twLst: any[], ownIds: Set<string>): Map<string, number[]> {
	const others = new Map<string, number[]>(twLst.map(tw => [tw.$id, []]))
	for (const [id, sample] of Object.entries(samples || {}) as [string, any][]) {
		if (ownIds.has(id)) continue
		for (const tw of twLst) {
			const value = toNumber(sample[tw.$id]?.value, tw.term)
			if (value != undefined) others.get(tw.$id)!.push(value)
		}
	}
	for (const values of others.values()) values.sort((a, b) => a - b)
	return others
}

/** a value of a numeric term as a number; undefined when it is missing, or a special value of the term, such as
 * one of a sample that could not be measured */
function toNumber(value: any, term: any): number | undefined {
	if (value == null || value === '') return
	if (term?.values?.[value]?.uncomputable) return
	const n = Number(value)
	if (Number.isFinite(n)) return n
}

/** the response for a grid: sampleValues are the values of the sample by term id, and otherValues those of the
 * other samples, in ascending order */
export function makeGrid(
	grid: SampleViewTermGrid,
	sampleValues: Map<string, number>,
	otherValues: Map<string, number[]>
): SampleTermGridData {
	const getCell = (id: string | null | undefined): SampleTermGridCell | null => {
		const value = id == null ? undefined : sampleValues.get(id)
		if (value == undefined) return null
		return { value, reference: getReference(value, otherValues.get(id!) || []) }
	}
	const data: SampleTermGridData = {
		rowLabel: grid.rowLabel,
		columnLabel: grid.columnLabel,
		rows: grid.rows.map(r => r.name),
		columns: grid.columns.map(c => c.name),
		cells: grid.termIds.map(row => row.map(getCell)),
		rowCells: grid.rows.map(r => getCell(r.termId))
	}
	if (grid.unit) data.unit = grid.unit
	if (grid.rowValueLabel) data.rowValueLabel = grid.rowValueLabel
	return data
}

/** what a value is compared with: sorted are the values of the other samples, in ascending order; null when they
 * are fewer than MIN_REFERENCE */
export function getReference(value: number, sorted: number[]): SampleTermGridReference | null {
	const n = sorted.length
	if (n < MIN_REFERENCE) return null
	let below = 0
	let equal = 0
	for (const v of sorted) {
		if (v < value) below++
		else if (v == value) equal++
		else break
	}
	return {
		n,
		p05: getQuantile(sorted, 0.05),
		median: getQuantile(sorted, 0.5),
		p95: getQuantile(sorted, 0.95),
		lower: (100 * below) / n,
		percentile: (100 * (below + equal / 2)) / n
	}
}

/** the quantile p (0 to 1) of values in ascending order, between the two nearest values in proportion */
export function getQuantile(sorted: number[], p: number): number {
	const at = (sorted.length - 1) * p
	const i = Math.floor(at)
	const next = sorted[Math.min(i + 1, sorted.length - 1)]
	return sorted[i] + (at - i) * (next - sorted[i])
}
