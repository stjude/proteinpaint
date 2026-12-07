import type { ErrorResponse } from './errorResponse.ts'
import type { LRFeature } from '../dataset.ts'
import type { LRFeatureType } from '../terms/ligandReceptor.ts'

/** the features that a ligandReceptor term can be made of, for a feature type and a directed pair of cell groups */
export type TermdbSingleCellLRFeaturesRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	featureType: LRFeatureType
	/** the cell group that sends the signal */
	source: string
	/** the cell group that receives the signal */
	target: string
}

type ValidResponse = {
	/** the rows of the matrix of the feature type between the two cell groups, those detected in the most samples
	first; empty when the matrix has none. The numbers of samples are of the whole matrix, not of the samples
	that a request may read */
	features: LRFeature[]
}

export type TermdbSingleCellLRFeaturesResponse = ErrorResponse | ValidResponse
