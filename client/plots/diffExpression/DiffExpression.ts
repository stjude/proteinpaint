import { getCompInit, type AppApi } from '#rx'
import { GENE_EXPRESSION } from '#types'
import { VolcanoPanels, getPanelsConfig, type Follower, type SettingGroup } from '../volcanoPanels/VolcanoPanels'
import type { VolcanoRun } from '../volcano/host'
import { getVolcanoHandler } from '../volcano/handlers'
import { comparesIsoforms, hasGeneSetBars } from '../volcano/handlers/geneExpression'
import { getDefaultSettings } from './settings'

/* The differential expression of two groups, of bulk RNA-seq counts or of the pseudobulk counts of a cell type: the volcano
of the genes, the fold change of each isoform against that of its gene, and the enriched gene sets. See
../volcanoPanels/VolcanoPanels.ts for how they work together. Their settings are settings.volcano, .geneIsoformScatter,
.geneSetBars and .gsea of the plot config. */
class DiffExpression extends VolcanoPanels {
	static type = 'diffExpression'
	type = DiffExpression.type
	termType = GENE_EXPRESSION

	getFollowers(config: any): Follower[] {
		const { termdbConfig } = this.app.vocabApi
		const followers: Follower[] = []
		if (comparesIsoforms(termdbConfig, config.tw))
			followers.push({
				name: 'scatter',
				title: 'Gene vs isoform',
				init: async opts => (await import('../geneIsoformScatter/GeneIsoformScatter.ts')).componentInit(opts)
			})
		if (hasGeneSetBars(termdbConfig))
			followers.push({
				name: 'geneSets',
				title: 'Gene set enrichment',
				init: async opts => (await import('../geneSetBars/GeneSetBars.ts')).componentInit(opts)
			})
		return followers
	}

	getSettingGroups(): SettingGroup[] {
		const { termdbConfig } = this.app.vocabApi
		const inputs = getVolcanoHandler(GENE_EXPRESSION).getControlInputs!({
			elementTypes: [],
			chromosomes: [],
			termdbConfig
		})
		const hasOthers = !!(this.panels.scatter || this.panels.geneSets)
		return [
			{
				heading: hasOthers ? 'Analysis, of all plots' : 'Analysis',
				keys: inputs.map(input => input.settingsKey!),
				actions: ['confounders']
			}
		]
	}

	getEmptyCaption() {
		return 'no DE genes'
	}

	setRun(run?: VolcanoRun) {
		super.setRun(run)
		// the volcano was drawn again, without the ring of the gene
		this.link.volcano?.pin(this.getConfig().settings.geneIsoformScatter?.gene || undefined)
	}
}

export const diffExpressionInit = getCompInit(DiffExpression)
export const componentInit = diffExpressionInit

export async function getPlotConfig(opts: any, app: AppApi) {
	return getPanelsConfig(GENE_EXPRESSION, opts, app, getDefaultSettings(app.vocabApi.termdbConfig, opts.tw))
}
