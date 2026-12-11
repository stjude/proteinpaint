import type { FileORURL } from '../fileOrUrl.ts'
import type { ErrorResponse } from './errorResponse.ts'
import type { Filter } from '../filter.ts'

export type Junction = {
	chr: string
	start: number
	stop: number
	strand: string
	types: string[]
	info?: any
	sampleCount?: number
	medianReadCount?: number
	readcountBoxplot?: number[]
	/** for a junction with an intron retention event, of its samples, those with a nonzero IR ratio.
	Absent when there is none, and the IR type is then also removed from types[] */
	IR?: {
		sampleCount: number
		/** median IR ratio of these samples */
		medianRatio: number
	}
	/**
	/AbyB route calls q.listJunctions(, keepLst) to only return given junctions
	along with sn2rc for downstream processing
	*/
	sn2rc?: Map<string | number, number>
	/** with keepLst, for a junction with an intron retention event: k: sample id of sn2rc, v: its IR ratio, 0 for none */
	sn2ir?: Map<string | number, number>
	/**
	in /junctions route response, if a junction is singleton, its sample name will be attached for showing in j2 tk
	this avoids making another request to get the sample name
	with the request's sampleName, every junction is one: sampleCount is 1 and medianReadCount the sample's read count
	*/
	sampleName?: string | number
	/** with the request's groupTw of two groups: the Wilcoxon rank-sum p of the junction's share of each sample's reads
	of the junctions of its gene (in groupRegion, else in view) between the groups, its BH q over the junctions tested,
	each group's mean share, in the order of the response's groups[], and the gene. groupShares without p: not tested, as
	its share is below the least that is tested in both groups; none of them for a junction of no gene or of two */
	p?: number
	q?: number
	groupShares?: [number, number]
	gene?: string
}

//////////////////// list junctions from rglst
export type TermdbJunctionsRequest = {
	genome: string
	dslabel: string
	rglst: any
	/** pp filter of samples, as filterObj of the mds3 track */
	filterObj?: Filter
	filter0?: any
	readcountCutoff?: number
	/** comma-joined types to filter out junctions */
	hiddenTypes?: string
	/** the sample types to read, chosen for the genome browser track; absent reads every sample */
	sampleTypes?: number[]
	/** also return matrix{} of read counts by sample, for this many junctions found in the most samples */
	matrixTop?: number
	/** a samplelst tw of two groups, the first the reference: each junction gets p, q and groupShares, see Junction */
	groupTw?: any
	/** with groupTw, the region whose junction reads are a sample's total, e.g. the gene the view was opened on, so that
	the shares and their tests do not change as the view moves; absent, the junctions in view */
	groupRegion?: { chr: string; start: number; stop: number }
	/** the name of a sample: only its junctions are listed, each at the sample's read count, when the request may read
	the data of the sample and the filters do not leave it out. Not with groupTw */
	sampleName?: string
}
export type TermdbJunctionsDataResponse = {
	junctions: Junction[]
	/** max read count from all allowed samples */
	maxReadCount: number
	/** number of junctions read from the file in rglst, including those not returned in junctions[],
	e.g. of no sample passing the filter or read count cutoff, or of hidden types; absent when no sample passes the filter.
	With sampleName, of the junctions of the sample */
	totalCount?: number
	alert?: string
	/** with groupTw: each group with its number of samples that have junction reads in view, as tested */
	groups?: { name: string; n: number }[]
	/** with groupTw: a junction in fewer than minSamples samples, or with a mean share below minShare (a fraction) in both
	groups, is not tested */
	groupTest?: { minSamples: number; minShare: number }
	/** read counts by sample of the junctions found in the most samples, when matrixTop was requested */
	matrix?: {
		/** names of the samples that the request covers; absent when the user may not see sample names */
		samples?: (string | number)[]
		/** most frequent first */
		junctions: {
			chr: string
			start: number
			stop: number
			strand: string
			/** per sample, aligned with samples[]; 0 for a sample without the junction or below readcountCutoff */
			readcounts: number[]
		}[]
	}
}
export type TermdbJunctionsResponse = TermdbJunctionsDataResponse | ErrorResponse

//////////////////// get median read counts for jA, over samples in jB
export type TermdbJunctionsAbyBRequest = {
	genome: string
	dslabel: string
	/** pp filter of samples, as filterObj of the mds3 track */
	filterObj?: Filter
	filter0?: any
	readcountCutoff?: number
	/** "jB", the junction that shows an event */
	junctionB: {
		chr: string
		start: number
		stop: number
		strand: string
	}
	/** each element is one "jA", the canonical junction that accompanies jB */
	junctionAposlst: [number, number, string][]
	/** the name of a sample: the read count of each jA is of this sample, see TermdbJunctionsRequest */
	sampleName?: string
}
export type TermdbJunctionsAbyBDataResponse = {
	/** each item is one jA. */
	lst: {
		start: number
		stop: number
		strand: string
		/** median read count value for samples of this jA that are also in jB */
		v: number
	}[]
}
export type TermdbJunctionsAbyBResponse = TermdbJunctionsAbyBDataResponse | ErrorResponse

//////////////////// the notable splice events of one sample
export type TermdbJunctionSampleEventsRequest = {
	genome: string
	dslabel: string
	/** the name of a sample, whose data the request may read, see TermdbJunctionsRequest */
	sampleName: string
}

/** a splice event of a sample that is unusual among the samples of the junction file: a junction of the sample, by the
event of the gene's isoform that it makes, from a row of the sample's file of ds.queries.junction.sampleEvents */
export type SampleSpliceEvent = {
	gene: string
	/** the gene is one that the file ranks first, e.g. of the Cancer Gene Census */
	priority: boolean
	/** the type of the event, as in info.events[] of the junction file */
	type: 'exonskip' | 'a5ss' | 'a3ss'
	/** the junction, as in the junction file */
	chr: string
	start: number
	stop: number
	strand: string
	/** the isoform that the event is of */
	isoform: string
	/** it is the default isoform of the gene; else the gene's default isoform has no event at the junction */
	defaultIsoform: boolean
	/** exonskip: the skipped exons, numbered from 1 in the 5' to 3' order of the isoform */
	skippedExons?: number[]
	/** a5ss, a3ss: bp from the splice site of the isoform to the one used, and whether that is in its exon or intron */
	siteDistance?: number
	siteIn?: 'exon' | 'intron'
	/** whether the event keeps the reading frame of the isoform; absent when unknown, e.g. of a noncoding exon */
	inFrame?: boolean
	/** the junction is an intron of an annotated isoform of the gene */
	annotated: boolean
	/** the sample's reads of the junction */
	reads: number
	/** percentage of the sample's reads of the event and of its alternative (the junctions of the isoform that it
	replaces) that are of the event, 0-100, as in the junction file */
	pct: number
	/** number of samples of the junction file with the event, at the cutoffs of criteria, the sample included */
	cohortCount: number
	/** the SNV or indel of the sample nearest to a splice site of the event (of the junction, or of the junctions of the
	isoform that it replaces, e.g. the ends of a skipped exon), within criteria.variantWindow bp: e.g. a splice site
	mutation that makes an exon skip */
	variant?: {
		/** e.g. X775_splice */
		name: string
		/** the mutation class code, e.g. L for splice */
		class?: string
		pos: number
		/** bp to the splice site */
		distance: number
	}
}

/** how the events of a sample's file were chosen and ranked, from its header */
export type SampleSpliceEventCriteria = {
	/** fewest reads of the junction in the sample */
	minReads?: number
	/** least pct of the event in the sample */
	minPct?: number
	/** the event is in at most this many samples of the junction file */
	maxCohortCount?: number
	/** number of samples of the junction file */
	cohortSize?: number
	/** the genes ranked first, e.g. Cancer Gene Census */
	priorityGenes?: string
	/** bp around a splice site of an event within which a variant of the sample is listed with the event; absent when
	the variants of the samples were not used */
	variantWindow?: number
}

export type TermdbJunctionSampleEventsDataResponse = {
	/** the events of the sample, in the order of its file, the most notable first; absent for a sample without a file */
	events?: SampleSpliceEvent[]
	criteria?: SampleSpliceEventCriteria
}
export type TermdbJunctionSampleEventsResponse = TermdbJunctionSampleEventsDataResponse | ErrorResponse

//////////////////// get details of one junction
/*
export type TermdbOneJunctionRequest = {
	genome: string
	dslabel: string
	junction: Junction
	filter?: Filter
	filter0?: any
	readcountCutoff?: number
}
export type TermdbOneJunctionDataResponse = {
	some: any // todo
}
export type TermdbOneJunctionResponse = TermdbOneJunctionDataResponse | ErrorResponse
*/

//////////////////// single sample junction tk
export type TermdbJunctionOneSampleTkRequest = FileORURL & {
	genome: string
	rglst: any
	indexURL?: string
	isrnapeg?: 1
	bincount?: number
}

export type TermdbJunctionOneSampleTkItem = {
	chr: string
	start: number
	stop: number
	type: string
	rawdata: number[]
}

export type TermdbJunctionOneSampleTkResponse = {
	lst?: TermdbJunctionOneSampleTkItem[]
	error?: string
}
