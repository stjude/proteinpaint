export type GenesetOverrepresentationRequest = {
	/**  Sample genes to be queried */
	sample_genes: string
	/** Background genes against which the sample genes will be queried. if missing will use all protein-coding genes, available in gene db */
	background_genes?: string
	/** Genome build */
	genome: string
	/** msigdb branch term name. all genesets under this branch will be analyzed */
	geneSetGroup: string
	/** MSigDB release of the gene sets, e.g. '2026.2.Hs', so the request records it; must be the genome's current
	release (termdbs.msigdb.release) when given */
	msigdbRelease?: string
	/** Boolean variable describing if non-coding genes should be filtered */
	filter_non_coding_genes: boolean
}

export type GenesetOverrepresentationResponse = {
	/** the number of gene sets that have a sample gene, which are those that are tested */
	num_pathways: number
	/** those with the lowest p-values, at most 100 */
	pathways: {
		/** Name of pathway */
		pathway_name: string
		/** Original p-value */
		p_value_original: number
		/** Adjusted p-value */
		p_value_adjusted: number
		/** the sample genes in the gene set, separated by commas */
		gene_set_hits: string
		/** the number of genes in the gene set */
		gene_set_size: number
	}[]
}

export type gene_overrepresentation_input = {
	/** Input sample genes */
	sample_genes: string
	/** Input background genes */
	background_genes?: string
	/** Path to msigdb */
	msigdb: string
	/** Name of Gene Set Group */
	gene_set_group: string
	/** Path to gene db */
	genedb: string
	/** Boolean variable describing if non-coding genes should be filtered */
	filter_non_coding_genes: boolean
}

// TODO: write payload examples to help with automated testing and documentation, for non-prod use only
