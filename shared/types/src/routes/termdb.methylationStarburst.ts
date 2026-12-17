export type MethylationStarburstRequest = {
	genome: string
	dslabel: string
	/** the two groups as a two-group analysis sends them: group1 is the control, group2 the case. matchConfounders: the
	 * confounding factors of the DMR scan beside it, whose samples with no value of one are left out, as the scan left them
	 * out; they only select samples */
	samplelst: { groups: any[]; matchConfounders?: any[] }
	/** leave out transcripts on chrX and chrY, whose methylation follows sex */
	excludeSexChr?: boolean
	/** differential expression settings, named as the DE volcano sends them: a volcano run with the same ones is the same
	 * cached run */
	method?: string
	min_count?: number
	min_total_count?: number
	cpm_cutoff?: number
	filter?: any
	filter0?: any
	/** only the sample counts of the run and the alert it would fail with, without running it */
	preAnalysis?: boolean
	__protected__?: any
}

/** One entry per transcript that has a fold change and a methylation value in at least one region, as parallel arrays.
 * Δβ and log2 fold change are group2 minus group1. */
export type MethylationStarburstResponse =
	| {
			/** the gene of each point's transcript */
			genes: string[]
			/** the transcript of each point, as the isoform DE run names it */
			isoforms: string[]
			log2fc: number[]
			/** DE adjusted p, or the unadjusted one where DE gave no adjusted p */
			q: number[]
			/** mean Δβ over the transcript's core promoter (its TSS -2 kb to +500 bp); null when under 5 CpGs */
			promoter: (number | null)[]
			/** mean Δβ over the transcript's body less 2 kb at each end; null when under 5 CpGs */
			body: (number | null)[]
			sampleSize1: number
			sampleSize2: number
			deMethod?: string
	  }
	| {
			preAnalysis: true
			sampleSize1: number
			sampleSize2: number
			/** the transcripts of each panel. plotted: exact, from the cached results of an earlier run of these groups.
			 * atMost: the transcripts of the counts file with a core promoter, and a body, on the chromosomes of the run, the
			 * most that each panel can plot, before the DE count filters and the 5-CpG minimum of a region */
			transcripts:
				| { kind: 'plotted'; promoter: number; body: number }
				| { kind: 'atMost'; promoter: number; body: number }
			/** why the run would fail, such as a cohort over the DE sample limit */
			alert?: string
	  }
	| { error: string }
