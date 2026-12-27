/** the gene sets that a dataset shows by default */
const DEFAULT_COLLECTION = 'H: hallmark gene sets'

/**
 * The gene set collection of a dataset, a term of the genome's gene set db: the one of its sample view, for both the
 * ssGSEA tile and the gene sets beside a gene volcano, so that a dataset sets it once
 */
export function getGeneSetCollection(tdb: any): string {
	return tdb?.sampleView?.outliers?.ssGSEA?.geneSetCollection || DEFAULT_COLLECTION
}

/** The above, for the enrichment of a differential gene expression analysis: undefined when the genome does not offer the
 * collection to GSEA, whose requests are then refused (validGeneSetGroup) */
export function getEnrichmentCollection(tdb: any, genome: any): string | undefined {
	const collection = getGeneSetCollection(tdb)
	const groups = genome?.termdbs?.msigdb?.analysisGenesetGroups
	return groups?.some((g: any) => g.value === collection) ? collection : undefined
}
