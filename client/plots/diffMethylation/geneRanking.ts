import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import type { GeneRanking } from '../geneSetBars/GeneSetBars'
import type { VolcanoRun } from '../volcano/host'
import { elementNoun } from '../volcano/promoterLabel'

/** How the server ranks genes by a methylation analysis, whose rows are not genes (resolveGseaGenesAndFoldChange() in
 * server/src/routes/genesetEnrichment.ts) */
export function getGeneRanking({ daRequest }: VolcanoRun): GeneRanking {
	const rowNoun = elementNoun(daRequest.element_type).many
	const request = getRankingRequest(daRequest)
	if (daRequest.element_type != DMR_SCAN_ELEMENT_TYPE)
		return {
			daRequest: request,
			isSlow: false,
			rowNoun,
			note: `Genes are ranked by the mean log₂ fold change of the M-values of their ${rowNoun}.`
		}
	const hasFactors = !!(daRequest.tw || daRequest.tw2)
	return {
		daRequest: request,
		isSlow: true,
		rowNoun,
		note:
			'Genes are ranked by the mean Δβ of their gene bodies, not by their DMRs' +
			(hasFactors ? ', and the Δβ is not adjusted for the confounding factors.' : '.')
	}
}

/** The request of the analysis without what only changes how the volcano shows it, so that a change of a cutoff or of the
 * size of the volcano does not rank the genes again */
function getRankingRequest(daRequest: any) {
	const request = { ...daRequest }
	delete request.volcanoRender
	if (!request.scan) return request
	request.scan = { ...request.scan }
	for (const key of ['yAxis', 'minCpgs', 'minDeltaBeta']) delete request.scan[key]
	return request
}
