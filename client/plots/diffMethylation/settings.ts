import { geneSetBarsDefaults } from '../geneSetBars/settings'
import { hasIsoformStarburst } from '../volcano/handlers/dnaMethylation'
import { hasGeneSetBars } from '../volcano/handlers/geneExpression'
import { starburstCutoffDefaults } from '../methylationStarburst/settings'

/** The settings of the plots beside the volcano, by the key of each, for those that the dataset has data for */
export function getDefaultSettings(termdbConfig: any) {
	return {
		...(hasGeneSetBars(termdbConfig) ? { geneSetBars: { ...geneSetBarsDefaults } } : {}),
		...(hasIsoformStarburst(termdbConfig) ? { methylationStarburst: { ...starburstCutoffDefaults } } : {})
	}
}
