import type { VolcanoData, VolcanoRenderRequest, VolcanoRow } from './termdb.DE.js'

/** How the numeric dictionary terms are tested between two groups of samples:
- wilcoxon: the Wilcoxon rank-sum test of the values of the two groups, one sample per patient in a group
- paired: the Wilcoxon signed-rank test of the patients with a sample in each group, on the difference between
  the two samples of a patient */
export const DiffNumericTermsMethods = ['wilcoxon', 'paired'] as const
export type DiffNumericTermsMethod = (typeof DiffNumericTermsMethods)[number]

/** Differential analysis of numeric dictionary terms between two groups of samples: each numeric term of a term set
of ds.cohort.termdb.numericDictTermDA (see the type NumericDictTermDA) is tested for a difference of its value
between the groups. */
export type DiffNumericTermsRequest = {
	genome: string
	dslabel: string
	/** .groups[]: two sample groups, as for the other two-group analyses. The first is the reference group
	(group 1), the second is compared to it (group 2) */
	samplelst: any
	/** id of the term set to test; default the first of the dataset */
	termSet?: string
	/** default wilcoxon */
	method?: DiffNumericTermsMethod
	/** true for only the number of samples of each group, and of pairs, that would be tested */
	preAnalysis?: boolean
	volcanoRender: VolcanoRenderRequest
	filter0?: any
	__protected__?: any
}

/** One tested term. The values of group 1 and 2 are over the samples that are tested: of the paired method, the two
samples of each pair, so that n1 and n2 are the number of pairs */
export type DiffNumericTermsEntry = VolcanoRow & {
	term_id: string
	term_name: string
	/** number of samples of each group with a value */
	n1: number
	n2: number
	mean1: number
	mean2: number
	/** the standardized difference of group 2 from group 1, above 0 when higher in group 2
	- wilcoxon: (mean2 - mean1) / the pooled standard deviation of the two groups
	- paired: the mean of the differences of the pairs / their standard deviation */
	cohens_d: number
	adjusted_p_value: number
}

export type DiffNumericTermsPreAnalysisResponse = {
	/** number of samples of each group that the wilcoxon method would test, by group name */
	data: { [groupName: string]: number }
	/** number of patients with a sample in each group, which the paired method would test */
	pairs: number
	/** number of samples of each group that are left out as another sample of a patient, by group name. Absent when
	 * there is none */
	repeatedSamples?: { [groupName: string]: number }
	/** why neither method can run. The client then offers no run */
	alert?: string
	/** why the paired method cannot run, such as too few pairs. The wilcoxon method is still offered */
	pairAlert?: string
	/** Set when samples are left out of both groups, with the reason. The run is offered, of the other samples */
	sampleAlert?: string
}

export type DiffNumericTermsFullResponse = {
	data: VolcanoData<DiffNumericTermsEntry>
	/** number of samples of each group that were tested; of the paired method, the number of pairs */
	sample_size1: number
	sample_size2: number
	/** Set when samples were left out of both groups, with the reason: the run is of the other samples, and the
	 * client shows the text */
	sampleAlert?: string
	/** terms that were not tested, by reason */
	skipped: { [reason: string]: number }
}

export type DiffNumericTermsResponse = DiffNumericTermsPreAnalysisResponse | DiffNumericTermsFullResponse
