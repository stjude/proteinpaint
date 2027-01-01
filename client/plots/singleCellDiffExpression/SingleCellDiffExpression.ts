import { getCompInit, type AppApi } from '#rx'
import { SINGLECELL_CELLTYPE } from '#types'
import { VolcanoPanels, getPanelsConfig, type Follower, type SettingGroup } from '../volcanoPanels/VolcanoPanels'
import { geneSetOverlapDefaults, hasGeneSetOverlap } from '../geneSetOverlap/settings'

/* The genes that differ between a cell category of a single-cell sample, such as a cluster, and its other cells. They are
precomputed, so there are no groups of samples and no settings of an analysis. The settings are settings.volcano and
.geneSetOverlap of the plot config.

The gene sets beside the volcano are those with more of its significant genes than expected. It has no GSEA, which ranks all
genes that were tested: the list may only have the genes that passed the cutoffs of the analysis, as that of Seurat does. */
class SingleCellDiffExpression extends VolcanoPanels {
	static type = 'singleCellDiffExpression'
	type = SingleCellDiffExpression.type
	termType = SINGLECELL_CELLTYPE

	getFollowers(): Follower[] {
		if (!hasGeneSetOverlap(this.app.vocabApi.termdbConfig)) return []
		return [
			{
				name: 'geneSets',
				title: 'Over-represented gene sets',
				init: async opts => (await import('../geneSetOverlap/GeneSetOverlap.ts')).componentInit(opts)
			}
		]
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
	const settings: { geneSetOverlap?: object } = {}
	if (hasGeneSetOverlap(app.vocabApi.termdbConfig)) settings.geneSetOverlap = { ...geneSetOverlapDefaults }
	return getPanelsConfig(SINGLECELL_CELLTYPE, opts, app, settings as { [key: string]: object })
}
