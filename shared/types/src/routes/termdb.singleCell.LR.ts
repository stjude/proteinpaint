import type { ErrorResponse } from './errorResponse.ts'
import type { SingleCellLRSampleData } from '../dataset.ts'

/** name of the plot in the response of termdb/singleCell/data with checkPlotAvailability, for a sample that has
a ligand-receptor result. The sc app shows its "Cell-cell communication" button for this name */
export const SINGLECELL_LR_PLOT_NAME = 'ligandReceptor'

export type TermdbSingleCellLRRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	/** sample name; a name of digits may be sent as a number, and is a string after the request is checked */
	sample: string
}

type NodataResponse = {
	/** the sample has no ligand-receptor result */
	nodata: true
}

export type TermdbSingleCellLRResponse = ErrorResponse | NodataResponse | SingleCellLRSampleData
