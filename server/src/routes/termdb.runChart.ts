import type { RouteApi, RoutePayload, RunChartRequest, RunChartSeries, RunChartSuccessResponse } from '#types'
import { genomes } from '#src/initGenomesDs.js'
import { buildFrequencyFromData, buildRunChartFromData } from '#src/runChart/runChartData.ts'

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated; the route is only set up when at least one ds has ds.isSupportedChartOverride.runChart2
	get init() {
		return hasRunChartDs(genomes) ? init : null
	},
	request: { typeId: 'RunChartRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'RunChartResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/runChart',
	methods: {
		get: payload,
		post: payload
	}
}

/* runChart2 is not in defaultCommonCharts of termdb.server.init.ts; a ds opts in via
ds.isSupportedChartOverride.runChart2 */
export function hasRunChartDs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some((ds: any) => {
			const runChart2 = ds.isSupportedChartOverride?.runChart2 ?? ds.commonCharts?.runChart2
			return !!runChart2
		})
	)
}

export function init({ genomes }) {
	return async (req, res): Promise<void> => {
		try {
			const q: RunChartRequest = req.query
			const genome = genomes[q.genome]
			if (!genome) throw new Error('invalid genome name')
			const ds = genome.datasets?.[q.dslabel]
			if (!ds) throw new Error('invalid ds')

			const result = await getRunChart(q, ds)
			res.send(result)
		} catch (e: any) {
			res.send(runChartErrorPayload(e.message || e))
		}
	}
}

export async function getRunChart(q: RunChartRequest, ds: any): Promise<RunChartSuccessResponse> {
	const xTermId = q.xtw['$id'] ?? q.xtw.term?.id
	const yTermId = q.ytw ? q.ytw['$id'] ?? q.ytw.term?.id : undefined

	if (xTermId == null || xTermId === '') {
		throw new Error('runChart requires xtw with $id or term.id')
	}
	const isFrequency = !q.ytw
	if (!isFrequency && (yTermId == null || yTermId === '')) {
		throw new Error('runChart requires ytw with $id or term.id when ytw is provided')
	}

	const terms: any = isFrequency ? [q.xtw] : [q.xtw, q.ytw]
	const { getData } = await import('#src/termdb.matrix.js')

	const data = await getData(
		{
			filter: q.filter,
			terms,
			sampleMapping: 'parentToChildren',
			__protected__: q.__protected__
		},
		ds
	)

	if (data.error) throw new Error(data.error)

	// Partition by xtw when xtw is in discrete mode
	const shouldPartition = q.xtw?.q?.mode === 'discrete'

	if (isFrequency) {
		return buildFrequencyFromData(xTermId, data, shouldPartition, xTermId, q.showCumulativeFrequency === true)
	}
	if (yTermId == null || yTermId === '') {
		throw new Error('runChart requires ytw with $id or term.id when ytw is provided')
	}
	return buildRunChartFromData(q.aggregation ?? 'median', xTermId, yTermId, data, shouldPartition, xTermId)
}

/** Builds the error response body so it always includes required fields (e.g. series: []). */
export function runChartErrorPayload(message: string): { error: string; series: RunChartSeries[] } {
	return { error: String(message), series: [] }
}
