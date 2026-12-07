import type { ErrorResponse } from './errorResponse.ts'
import type { Filter } from '../filter.ts'

export type TermdbSingleSampleDataRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	/** id of the sample whose dictionary term values are returned */
	sampleId: number
	/** ids of the dictionary terms to return the values of; an empty array is for all terms */
	term_ids: string[]
	/** the filter of the mass app; for a dataset with subcohorts, its subcohort selection is the cohort of the request */
	filter?: Filter
}

/** the value of a dictionary term for the sample */
export type SingleSampleDataRow = {
	term_id: string
	/** the value of the term; for a survival term, the time to event and the exit code joined by a space;
	for a condition term, the years to event and the grade joined by a space */
	value: string | number
	/** the term json */
	jsondata: string
}

export type TermdbSingleSampleDataResponse = SingleSampleDataRow[] | ErrorResponse
