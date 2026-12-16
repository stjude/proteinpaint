import type { Filter } from '../filter.ts'
import type { TermWrapper } from '../terms/tw.ts'
import type { SampleMapping } from '../termdb.matrix.ts'

export type TermdbMatrixRequest = {
	genome: string
	dslabel: string
	terms?: TermWrapper[]
	filter?: Filter
	filter0?: any
	sampleMapping?: SampleMapping
	embedder?: string
	isHierCluster?: boolean
	isSummary?: boolean
	currentGeneNames?: string[] | null
	[k: string]: any
}

export type ObjectAssign = {
	[key: string]: object
}

/** Matrix data response, sent as an NDJSON-nested-key stream by the server. */
export type TermdbMatrixDataResponse = {
	samples: Record<string, any>
	refs: {
		byTermId: Record<string, any>
		bySampleId: Record<string, any>
		$codes?: {
			objAssign?: ObjectAssign
			copyAs?: Record<string, string>
		}
	}
}

export type TermdbMatrixResponse = TermdbMatrixDataResponse
