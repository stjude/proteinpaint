import type { RoutePayload, RouteApi, DiffMethEntry, DiffMethFullResponse, DiffMethRequest } from '#types'
import { genomes } from '#src/initGenomesDs.js'
import { renderVolcano } from '#src/renderVolcano.ts'
import { summarizeProfile } from '#src/utils/dmrScanRows.ts'
import { resolveDaContext } from '#src/utils/sampleGroups.ts'
import { hasDnaMethylationDs } from '#src/diffMeth/elementQuery.ts'
import { getDmCacheResult } from '#src/diffMeth/dmCache.ts'
import { resolveDmSampleGroups, dmSampleLimitAlert } from '#src/diffMeth/sampleGroups.ts'

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated; the route is only set up when at least one ds has ds.queries.dnaMethylation
	get init() {
		return hasDnaMethylationDs(genomes) ? init : null
	},
	request: { typeId: 'DiffMethRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'DiffMethResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/diffMeth',
	methods: {
		get: payload,
		post: payload
	}
}

export function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		try {
			const q = req.query as DiffMethRequest

			if ((q as any).preAnalysis) {
				const { ds, term_results, term_results2 } = await resolveDaContext(q, genomes)
				const groups = await resolveDmSampleGroups(q, ds, term_results, term_results2)
				const group1Name = q.samplelst.groups[0].name
				const group2Name = q.samplelst.groups[1].name
				// the sample limit, as the run enforces it, so that the client hides the "Run" button
				const limitAlert = dmSampleLimitAlert(groups, ds)
				const alerts = limitAlert ? [...groups.alerts, limitAlert] : groups.alerts
				// the alert is a sibling of data{}, not a key in it: data{} is keyed by group name, and a
				// group named 'alert' would otherwise be indistinguishable from this message
				res.send({
					data: {
						[group1Name]: groups.group1names.length,
						[group2Name]: groups.group2names.length
					},
					...(alerts.length ? { alert: alerts.join(' | ') } : {}),
					...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {})
				})
				return
			}

			const { result, cacheId } = await getDmCacheResult(q, genomes)

			const rendered = await renderVolcano<DiffMethEntry>(result.promoterRows, q.volcanoRender)
			rendered.cacheId = cacheId

			// Empty dots is valid (strict thresholds) and the PNG should still
			// return; only abort if no rows reached the renderer at all.
			if (rendered.totalRows === 0)
				throw new Error(
					!result.scan
						? 'No promoters passed filtering. Try relaxing group criteria or selecting more samples.'
						: result.scan.withoutStatistic
						? // a y-axis statistic the run could not compute for any of them
						  `None of the ${result.scan.kept.toLocaleString()} DMRs meeting the CpG floor has a ${
								result.scan.yAxis
						  } value. Choose another Y axis to see them.`
						: result.scan.kept
						? // every kept DMR lacked a Δβ (a group with no covered cell), so none can be plotted
						  `None of the ${result.scan.kept.toLocaleString()} DMRs meeting the CpG floor has a measurable Δβ.`
						: 'The scan called no DMRs that met the CpG floor.'
				)

			const output: DiffMethFullResponse = {
				data: rendered,
				sample_size1: result.sample_size1,
				sample_size2: result.sample_size2
			}
			if (result.sampleAlert) output.sampleAlert = result.sampleAlert
			if (result.scan) {
				output.scan = result.scan
				if (result.scan.binMethylation) {
					output.scan.profileSummary = summarizeProfile(result.scan.binMethylation)
					// ~30,000 bins the client has no use for once summarized
					delete output.scan.binMethylation
				}
			}
			res.send(output)
		} catch (e: any) {
			res.status(e.status || 500).send({ status: 'error', error: e.message || e, code: e.code })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}
