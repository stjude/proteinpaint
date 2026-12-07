import type { DataEntry, VolcanoData, VolcanoRenderRequest } from './termdb.DE.js'

export type DiffSpliceRequest = {
	kind: 'DS'
	genome: string
	dslabel: string
	samplelst: any
	/** leafcutter's cluster filters.
	 * All are absolute integer counts. minSamplesPerIntron and minSamplesPerGroup are sample
	 * counts, derived by the client from fractions of N with a floor (see validateDSSettings);
	 * minCountsPerCluster is a read count and does not scale with N. */
	minSamplesPerIntron: number
	minSamplesPerGroup: number
	minCountsPerCluster: number
	tw?: any
	tw2?: any
	preAnalysis?: boolean
	/** Instead of the volcano, the clusters of the analysis in these regions, with their introns, for the
	 * junction tracks of its groups; see DiffSpliceIntronsResponse */
	intronRegions?: { chr: string; start: number; stop: number }[]
	volcanoRender: VolcanoRenderRequest
	signal?: any
	__protected__?: any
}

/** One intron cluster, as tested by leafcutter */
export type DiffSpliceEntry = DataEntry & {
	cluster_id: string
	/** the gene of top_intron; may be empty */
	genes: string
	/** the splicing events of top_intron, such as "MXE,A3SS"; empty when it has none */
	events: string
	n_junc: number
	/** the effect size, the x axis, and the unit foldChangeCutoff is interpreted in */
	delta_psi: number
	/** the intron with the largest |delta_psi| in the cluster */
	top_intron: string
	psi_control: number
	psi_case: number
	/** n_eff of each group: the number of its samples whose reads in the cluster are at least
	 * minCountsPerCluster, the samples that the filter of minSamplesPerGroup counts. Absent from results
	 * cached before */
	n_eff_control?: number
	n_eff_case?: number
	chr: string
	start: number
	stop: number
	/** Every tested intron of the cluster, for the p-value table of introns. Absent from results */
	introns?: DiffSpliceIntron[]
}

/** One intron of a cluster: start and stop as in the intron id; splicing_class is the id's
 * leafcutter2 annotation (PR, UP, NE, ...), and gene and events those of the intron, each "" when
 * absent. Of the n_eff samples of a group, n_detect is the number with reads in the intron, so
 * n_detect <= n_eff; absent from results cached before. An array rather than an object, as every
 * tested cluster carries its introns. */
export type DiffSpliceIntron = [
	start: number,
	stop: number,
	splicing_class: string,
	gene: string,
	events: string,
	psi_control: number | null,
	psi_case: number | null,
	n_detect_control?: number,
	n_detect_case?: number
]

export type DiffSplicePreAnalysisResponse = {
	data: { [groupName: string]: number }
	alert?: string
	/** Set when samples are left out of both groups, with the reason. The run is offered, of the other samples */
	sampleAlert?: string
}

export type DiffSpliceFullResponse = {
	data: VolcanoData<DiffSpliceEntry>
	sample_size1: number
	sample_size2: number
	/** clusters that entered the test, and why the rest were dropped */
	skipped?: { [reason: string]: number }
	/** Set when samples were left out of both groups, with the reason: the run is of the other samples, and the
	 * client shows the text */
	sampleAlert?: string
}

/** the response to a request with intronRegions: the clusters in the regions that have introns */
export type DiffSpliceIntronsResponse = {
	clusters: { cluster_id: string; introns: DiffSpliceIntron[] }[]
}

export type DiffSpliceResponse = DiffSplicePreAnalysisResponse | DiffSpliceFullResponse | DiffSpliceIntronsResponse
