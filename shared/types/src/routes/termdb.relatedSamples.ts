import type { ErrorResponse } from './errorResponse.ts'
import type { Filter } from '../filter.ts'

export type TermdbRelatedSamplesRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	/** id of the sample whose related samples are returned; either this or .sampleName is given */
	sampleId?: number
	/** name of the sample, in place of .sampleId: for a dataset whose sample ids are not the same on every server,
	e.g. numbered at server launch, so that a link or a saved state names the sample */
	sampleName?: string
	/** only the samples passing the filter are returned */
	filter?: Filter
}

export type RelatedSample = {
	sampleId: number
	sampleName: string
	/** the other names of the sample, when it has any */
	aliases?: string[]
	/** the id of the parent sample, which is another of .samples or the root; absent for the root */
	parentId?: number
	/** the id of the sample type of the sample, a key of sampleTypes of the termdb config; absent when the dataset
	gives the sample no type */
	sampleType?: number
}

type ValidResponse = {
	/** the samples under the root sample of the requested sample (e.g. a patient's primary, PDX and CSF samples),
	in tree order with children sorted by name, each with the id of its parent; the root is listed first, except
	a root of the root sample type that has children, as it groups them. Empty when the requested sample does not
	pass the filter */
	samples: RelatedSample[]
	/** the root sample (e.g. the patient), which may be the requested sample; absent when .samples is empty */
	root?: RelatedSample
}

export type TermdbRelatedSamplesResponse = ValidResponse | ErrorResponse
