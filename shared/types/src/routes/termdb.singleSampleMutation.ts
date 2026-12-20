import type { ErrorResponse } from './errorResponse.ts'
import type { DriverRankInfo } from '../driverKb.ts'

export type TermdbSingleSampleMutationRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	/** sample id, allow string or number; for native ds, sample name in number will be cast into string */
	sample: string | number
	/** optional set of dt (data type) numbers to skip fetching, for callers (e.g. GRIN2) that only need
	a subset of mutation types. Server-internal only — not sent over HTTP, so it's a Set rather than JSON.
	When omitted, all dt are returned. */
	skipDt?: Set<number>
	/** 'only': respond with the driver events of the sample only (mlst[] of the events with .driver), without
	alternativeDataByDt; for a list of driver events, e.g. on clicking a sample in a plot. Without it, mlst[] has
	all events, with the driver events first, when the dataset has a driver knowledge base */
	drivers?: 'only'
}
type ValidResponse = {
	/** List of mutation data points from this sample TODO change to type of M elements */
	mlst: object[]
	/** present when the events are ranked by the driver knowledge base of the dataset; a driver event has
	.driver, a DriverTag, and the driver events are first in mlst[] */
	driverRank?: DriverRankInfo
	/** total number of items for each dt, useful to indicate snvindel limited to 10k for a hypermutator */
	dt2total?: { dt: number; total: number }[]
	/** declares presence of alternative data for some dt, e.g. a gdc case has cnv results from both snp array and wgs
	key: dt value
	value: array of objects, each is a distinct set of data points for this dt
		on ui, selecting an object will allow to show this data in disco plot
		each is identified by either nameHtml or name
	*/
	alternativeDataByDt?: {
		[index: number]: {
			/** hyperlink */
			nameHtml?: string
			/** name in text */
			name?: string
			/** one set of data must have this flag set to true to indicate its data is already present in ValidResponse.mlst */
			inuse?: boolean
			/** required list of events from this data */
			mlst: object[]
			/** optional info about this source */
			attrs?: {
				[index: string]: string
			}
		}[]
	}
}

/** an error, e.g. { status: 400, error: 'no mutation data for this sample' } */
type InvalidResponse = ErrorResponse & {
	/** only for a sample without mutation data, on a dataset that tells the assayed samples of each data type
	(ds.assayAvailability.byDt): the dt values of the genomic alteration assays (snvindel, cnv, sv, fusion, itd) that
	the sample has, so that a sample that was assayed and has no alteration can be told from one that was not
	assayed. Empty when the sample has none of these assays */
	assayDts?: number[]
}

export type TermdbSingleSampleMutationResponse = InvalidResponse | ValidResponse

// TODO: write payload examples to help with automated testing and documentation, for non-prod use only
