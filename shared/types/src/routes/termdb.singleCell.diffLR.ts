import type { DataEntry, VolcanoData, VolcanoRenderRequest } from './termdb.DE.js'
import type { LRFeatureType } from '../terms/ligandReceptor.ts'

/** which cell groups are compared: the lineage-level groups, or the subtypes in place of the lineages that
have them */
export const DiffLRLevels = ['lineage', 'subtype'] as const
export type DiffLRLevel = (typeof DiffLRLevels)[number]

/** Differential cell-cell communication between two groups of samples: each ligand-receptor feature of
ds.queries.singleCell.LR (a row of the matrix of a feature type, see the type SingleCellLR) is tested for a
difference of its per-sample value between the groups. */
export type DiffLRRequest = {
	genome: string
	dslabel: string
	/** .groups[]: two sample groups, as for the other two-group analyses. The first is the reference group
	(group 1), the second is compared to it (group 2) */
	samplelst: any
	/** the matrix to test: every interaction, every pathway, or the totals over all interactions */
	featureType: LRFeatureType
	/** default lineage */
	level?: DiffLRLevel
	/** only the features sent by this cell group; at the subtype level a lineage stands for its subtypes */
	source?: string
	/** only the features received by this cell group; at the subtype level a lineage stands for its subtypes */
	target?: string
	/** a feature is tested when its value is above 0 in at least this many samples of the two groups together.
	default 10 */
	minDetected?: number
	/** by default a patient with several samples in a group has one of them tested, the first by name, since
	the test takes the samples of a group as independent. true to test all samples */
	allSamples?: boolean
	/** true for only the number of samples of each group that would be tested */
	preAnalysis?: boolean
	volcanoRender: VolcanoRenderRequest
	filter0?: any
	__protected__?: any
}

/** One tested feature. The values of group 1 and 2 are over the samples of the group in which both cell groups
were analysed. fold_change is log2((mean2 + pseudocount) / (mean1 + pseudocount)): above 0 when higher in group 2 */
export type DiffLREntry = DataEntry & {
	/** the cell group that sends the signal */
	source: string
	/** the cell group that receives the signal */
	target: string
	/** by feature type: an interaction id, a pathway name, or count or weight */
	feature: string
	/** of an interaction: its display name and its pathway */
	name?: string
	pathway?: string
	/** number of samples of each group with a value */
	n1: number
	n2: number
	mean1: number
	mean2: number
	/** fraction of the samples of each group with a value above 0, i.e. with a significant interaction */
	detected1: number
	detected2: number
	/** mean2 - mean1 */
	delta_mean: number
}

/** how many samples of a group are not tested, by group name */
export type DiffLRSampleCounts = { [groupName: string]: number }

export type DiffLRPreAnalysisResponse = {
	/** number of samples of each group that would be tested, by group name */
	data: DiffLRSampleCounts
	/** samples left out as another sample of the same patient is tested; absent when none */
	repeatedSamples?: DiffLRSampleCounts
	alert?: string
	/** Set when samples are left out of both groups, with the reason. The run is offered, of the other samples */
	sampleAlert?: string
}

export type DiffLRFullResponse = {
	data: VolcanoData<DiffLREntry>
	sample_size1: number
	sample_size2: number
	/** samples left out as another sample of the same patient is tested; absent when none */
	repeatedSamples?: DiffLRSampleCounts
	/** Set when samples were left out of both groups, with the reason: the run is of the other samples, and the
	 * client shows the text */
	sampleAlert?: string
	/** features that were not tested, by reason */
	skipped: { [reason: string]: number }
	/** added to both means for the fold change, so that a feature absent from one group has one: the smallest
	value above 0 of the matrix */
	pseudocount: number
}

export type DiffLRResponse = DiffLRPreAnalysisResponse | DiffLRFullResponse
