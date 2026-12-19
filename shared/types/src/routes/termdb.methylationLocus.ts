import type { Filter } from '../filter.ts'
import type { TermWrapper } from '../terms/tw.ts'

/** Per-sample CpG methylation along one gene, next to the gene's expression in the same samples */
export type MethylationLocusRequest = {
	genome: string
	dslabel: string
	/** gene symbol: samples are sorted by its expression, which each bin is correlated with, and without a region
	the locus is an isoform of it with 5 kb added on each side. Required unless region is given. */
	gene?: string
	/** isoform of the gene that sets the locus; default is the gene's default isoform. Expression stays gene-level. */
	isoform?: string
	/** optional variable to annotate the rows with, read with the gene's expression: samples[].annotation */
	annotationTw?: any
	/** the locus to read instead of the isoform and its flanks, e.g. the view range of a genome browser track */
	region?: { chr: string; start: number; stop: number }
	/** the most columns the locus is shown in, default 40. Counted on the sites with a value in a sample of the
	request, CpGs or array probes: with no more of them than this, each is a column, else they are cut into this many
	bins of equal site count */
	nbins?: number
	filter?: Filter
	filter0?: any
	/** ids of the sample types to show, on a dataset with sample types; all when absent */
	sampleTypes?: number[]
	/** optional samplelst tw (e.g. the two groups of a volcano), returned as each sample's group; samples in no group are left out */
	groupTw?: TermWrapper
	__protected__?: any
}

export type MethylationLocusBin = {
	/** first and last CpG of the bin, so a region term built from them reads the same CpGs */
	start: number
	stop: number
	/** number of sites of the bin, CpGs or array probes, with a value in a sample of the request; 1 when the column
	is a site by itself */
	nCpg: number
	/** per sample, aligned with samples[]: pooled methylated reads / pooled reads, null below the depth floor; without
	read depths (see hasDepth) the mean of the sample's values, null when it has none */
	beta: (number | null)[]
	/** Spearman rho of beta vs expression; absent when the bin has too few values or no variance */
	rho?: number
	/** BH-adjusted p across the bins with a rho */
	q?: number
	/** rho and q within each group, in the order of response.groups; present when groups were requested */
	byGroup?: { group: string; rho?: number; q?: number; n?: number }[]
	/** with groups: rho within the groups, pooled (Fisher's z weighted by n - 3), and its BH q across the bins */
	rhoWithin?: number
	qWithin?: number
}

/** A sample of the locus */
export type MethylationLocusSample = {
	name: string
	value?: number
	group?: string
	/** expression of each of expressedIsoforms, in its order; null for an isoform the sample has no value of */
	isoformValues?: (number | null)[]
	/** the sample's value of request.annotationTw: a category key, or a number */
	annotation?: string | number
}

/** an isoform as the genome's gene db stores it; each feature is a list of [start, stop] */
export type MethylationLocusIsoform = {
	isoform: string
	chr: string
	start: number
	stop: number
	strand: string
	isdefault: boolean
	exon: [number, number][]
	intron?: [number, number][]
	coding?: [number, number][]
	utr5?: [number, number][]
	utr3?: [number, number][]
	cdslen?: number
	codingstart?: number
	codingstop?: number
}

export type MethylationLocusResponse =
	| {
			/** the isoform that sets the locus; with isoforms, unit and samples[].value, present when a gene was requested */
			gene?: MethylationLocusIsoform
			/** every isoform of the gene, for choosing one and marking their TSSs */
			isoforms?: MethylationLocusIsoform[]
			region: { chr: string; start: number; stop: number }
			/** unit of samples[].value, e.g. TPM */
			unit?: string
			/** the gene's isoforms that have isoform expression, in the order of samples[].isoformValues */
			expressedIsoforms?: string[]
			/** unit of samples[].isoformValues, the dataset's isoform expression unit, e.g. TPM */
			isoformUnit?: string
			/** ascending by the gene's expression (value) when a gene was requested */
			samples: MethylationLocusSample[]
			/** why a requested gene has no expression rows, e.g. the expression data does not list it; gene is then absent */
			note?: string
			/** the requested groups that have samples here, in request order; with two, the difference is the second minus the first */
			groups?: string[]
			/** whether the data has read depths, as from sequencing: a null beta is then a value withheld for too few
			reads. Without them, as from an array, it is a sample without a value */
			hasDepth: boolean
			/** the columns, left to right by position; none when no site in the region has a value */
			bins: MethylationLocusBin[]
	  }
	| { error: string }
