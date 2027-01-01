import { getCompInit, type AppApi } from '#rx'
import { DMR_SCAN_ELEMENT_TYPE, DNA_METHYLATION } from '#types'
import { VolcanoPanels, getPanelsConfig, type Follower, type SettingGroup } from '../volcanoPanels/VolcanoPanels'
import { hasIsoformStarburst } from '../volcano/handlers/dnaMethylation'
import { hasGeneSetBars } from '../volcano/handlers/geneExpression'
import { elementNoun } from '../volcano/promoterLabel'
import { getGeneRanking } from './geneRanking'
import { getDefaultSettings } from './settings'

/* The differential methylation of two groups, of the regulatory elements of one class or of the regions that a genome-wide
DMR scan finds: the volcano, the enriched gene sets, and the methylation change of each transcript against its expression
change. See ../volcanoPanels/VolcanoPanels.ts for how they work together. Their settings are settings.volcano, .geneSetBars,
.gsea and .methylationStarburst of the plot config.

A first run of the starburst, and of the gene sets of a scan, takes up to a minute and as much memory as the scan, and the
server refuses a run that it has no memory for. So each of them starts on a click in its panel. */
class DiffMethylation extends VolcanoPanels {
	static type = 'diffMethylation'
	type = DiffMethylation.type
	termType = DNA_METHYLATION

	getFollowers(): Follower[] {
		const { termdbConfig } = this.app.vocabApi
		const followers: Follower[] = []
		if (hasGeneSetBars(termdbConfig))
			followers.push({
				name: 'geneSets',
				title: 'Gene set enrichment',
				init: async opts =>
					(await import('../geneSetBars/GeneSetBars.ts')).componentInit({ ...opts, getRanking: getGeneRanking })
			})
		if (hasIsoformStarburst(termdbConfig))
			followers.push({
				name: 'starburst',
				title: 'Isoform starburst',
				init: async opts => (await import('../methylationStarburst/MethylationStarburst.ts')).componentInit(opts)
			})
		return followers
	}

	/** the other settings, such as the cutoffs and the y axis, only change what the volcano shows of a run */
	getSettingGroups(): SettingGroup[] {
		return [
			{
				heading: 'Analysis',
				keys: ['elementType', 'scanChromosome', 'minSamplesPerGroup', 'excludeSexChr'],
				actions: ['confounders']
			},
			// of a scan only: these are hidden for an element class, and so is the heading
			{ heading: 'DMR calling', keys: ['lambda', 'C', 'fdrCutoff', 'minCpgs'] }
		]
	}

	getEmptyCaption(config: any) {
		const { elementType } = config.settings.volcano
		const noun = elementNoun(elementType).many
		return elementType == DMR_SCAN_ELEMENT_TYPE ? `no significant ${noun}` : `no DM ${noun}`
	}
}

export const diffMethylationInit = getCompInit(DiffMethylation)
export const componentInit = diffMethylationInit

export async function getPlotConfig(opts: any, app: AppApi) {
	return getPanelsConfig(DNA_METHYLATION, opts, app, getDefaultSettings(app.vocabApi.termdbConfig))
}
