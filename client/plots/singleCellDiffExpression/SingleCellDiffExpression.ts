import { getCompInit, type AppApi } from '#rx'
import { SINGLECELL_CELLTYPE } from '#types'
import { VolcanoPanels, getPanelsConfig, type Follower, type SettingGroup } from '../volcanoPanels/VolcanoPanels'

/* The genes that differ between a cell category of a single-cell sample, such as a cluster, and its other cells. They are
precomputed, so there are no groups of samples and no settings of an analysis. The settings are settings.volcano of the plot
config.

It has no gene set enrichment: the list may only have the genes that passed the cutoffs of the analysis, as that of Seurat
does, and GSEA ranks all genes that were tested. */
class SingleCellDiffExpression extends VolcanoPanels {
	static type = 'singleCellDiffExpression'
	type = SingleCellDiffExpression.type
	termType = SINGLECELL_CELLTYPE

	getFollowers(): Follower[] {
		return []
	}

	getSettingGroups(): SettingGroup[] {
		return []
	}

	getEmptyCaption() {
		return 'no significant genes'
	}
}

export const singleCellDiffExpressionInit = getCompInit(SingleCellDiffExpression)
export const componentInit = singleCellDiffExpressionInit

export async function getPlotConfig(opts: any, app: AppApi) {
	if (!opts.sample || !opts.categoryName)
		throw new Error('a sample and a cell category are required for a single-cell differential expression')
	return getPanelsConfig(SINGLECELL_CELLTYPE, opts, app, {})
}
