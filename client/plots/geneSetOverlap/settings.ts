/** settings.geneSetOverlap of the plot config that the panel shares */
export type GeneSetOverlapSettings = {
	/** '' for that of the dataset */
	collection: string
	/** the most that are drawn */
	numSets: number
	/** the cutoff of the adjusted p-value */
	maxQ: number
}

export const geneSetOverlapDefaults: GeneSetOverlapSettings = { collection: '', numSets: 20, maxQ: 0.05 }

/** Whether the dataset has the panel: the server names the collection when the genome has it, and lists the analysis as
 * unavailable when it cannot run it */
export function hasGeneSetOverlap(termdbConfig: any): boolean {
	return !!termdbConfig?.queries?.geneSetCollection && !termdbConfig.unavailable?.includes('ora')
}
