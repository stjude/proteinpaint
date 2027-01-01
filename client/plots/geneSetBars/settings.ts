/** settings.geneSetBars of the plot config that the panel shares */
export type GeneSetBarsSettings = {
	/** '' for that of the dataset */
	collection: string
	/** the most that are drawn */
	numSets: number
	/** its enrichment plot is shown; '' for none */
	geneSet: string
	/** the table of all gene sets */
	showTable: boolean
	/** the button that starts a slow ranking was clicked, see GeneRanking */
	isStarted?: boolean
}

export const geneSetBarsDefaults: GeneSetBarsSettings = { collection: '', numSets: 20, geneSet: '', showTable: false }
