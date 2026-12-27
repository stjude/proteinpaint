import type { DERequest } from './termdb.DE.ts'

/** The two groups, method, count filters and confounders of a differential expression run, as termdb/DE takes them. The
 * route runs them on genes and on transcripts, so a volcano of either with the same settings is the same cached run. */
type RunRequest = Omit<DERequest, 'termType' | 'pseudobulk' | 'preAnalysis'>

export type GeneIsoformDERequest =
	| (RunRequest & {
			/** every transcript's fold change with that of its gene */
			view: 'scatter'
	  })
	| (RunRequest & {
			/** the transcripts of one gene, with their expression and shares of its expression in each group */
			view: 'gene'
			gene: string
	  })

export type GeneIsoformDEResponse = GeneIsoformScatter | GeneIsoformShares | { error: string }

/** One entry per transcript that was tested and whose gene was tested, as parallel arrays. Fold changes are log2 of group2
 * over group1. */
export type GeneIsoformScatter = {
	view: 'scatter'
	/** the transcript of each point, as the isoform run names it */
	isoforms: string[]
	/** its gene */
	genes: string[]
	geneFc: number[]
	/** adjusted p-value of the gene's fold change */
	geneQ: number[]
	isoformFc: number[]
	/** adjusted p-value of the transcript's own fold change. It does not test the difference from the gene */
	isoformQ: number[]
	/** the tested transcripts that are not plotted, as their gene was not tested */
	withoutGene: {
		isoforms: string[]
		/** null for one that the annotation gives no gene */
		genes: (string | null)[]
		isoformFc: number[]
		isoformQ: number[]
	}
	sampleSize1: number
	sampleSize2: number
	method: string
	/** the samples that were left out of the groups, and why */
	sampleAlert?: string
}

export type GeneIsoformShares = {
	view: 'gene'
	gene: string
	/** every transcript of the gene in the isoform expression file, by share, highest first */
	isoforms: {
		isoform: string
		/** its share of the gene's mean expression in group1 and group2, 0 to 1; null when the group has none */
		share1: number | null
		share2: number | null
		/** its median expression in group1 and group2; null when no sample of the group has a value */
		median1: number | null
		median2: number | null
	}[]
}
