import { comparesIsoforms, hasGeneSetBars } from '../volcano/handlers/geneExpression'

/** The settings of the plot of gene against isoform fold changes */
export const geneIsoformDefaults = {
	minShareChange: 1,
	maxQ: 0.05,
	gene: '',
	isoform: '',
	showTable: false
}

/** The settings of the enriched gene sets */
export const geneSetBarsDefaults = { collection: '', numSets: 20, geneSet: '', showTable: false }

/** The settings of the plots beside the volcano, by the key of each, for those that the analysis of the groups of this
 * samplelst tw has */
export function getDefaultSettings(termdbConfig: any, tw?: any) {
	return {
		...(comparesIsoforms(termdbConfig, tw) ? { geneIsoformScatter: { ...geneIsoformDefaults } } : {}),
		...(hasGeneSetBars(termdbConfig) ? { geneSetBars: { ...geneSetBarsDefaults } } : {})
	}
}
