import type { ErrorResponse } from './errorResponse.ts'
import type { Filter } from '../filter.ts'

export type TermdbSampleTermGridRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	/** name of a grid of the dataset, of ds.cohort.termdb.sampleView.termGrids[] */
	grid: string
	/** id of the sample whose values are returned */
	sampleId: number
	/** the filter of the mass app: the other samples that pass it are the reference of the sample. In a dataset
	 * with a sample hierarchy, these are of the sample type of each term of the grid */
	filter?: Filter
}

/** the values of a term of the other samples, that the value of the sample is compared with */
export type SampleTermGridReference = {
	/** number of the other samples with a value of the term */
	n: number
	/** the 5th percentile, the median and the 95th percentile of their values */
	p05: number
	median: number
	p95: number
	/** percent of them with a lower value than the sample; 0 to 100 */
	lower: number
	/** where the value of the sample is among theirs: the percent of them with a lower value, and half of those
	 * with the same value; 0 to 100, 50 for a sample whose value is that of all of them */
	percentile: number
}

/** the value of the sample of a term of the grid */
export type SampleTermGridCell = {
	value: number
	/** null when there are too few other samples with a value to compare with */
	reference: SampleTermGridReference | null
}

export type SampleTermGridData = {
	/** what a row and a column of the grid are, e.g. Cell type and Protein */
	rowLabel: string
	columnLabel: string
	/** names of the rows and of the columns, in the order of the grid */
	rows: string[]
	columns: string[]
	/** unit of the values of the cells, e.g. mean arcsinh */
	unit?: string
	/** what the value of a row is, e.g. Fraction of cells; when the rows of the grid have a term of their own */
	rowValueLabel?: string
	/** cells[i][j] is of rows[i] and columns[j]; null when the grid has no term there, or the sample no value of it */
	cells: (SampleTermGridCell | null)[][]
	/** rowCells[i] is the value of the sample of the term of rows[i]; null as for a cell */
	rowCells: (SampleTermGridCell | null)[]
}

/** status 404: the sample has no value of any term of the grid */
export type TermdbSampleTermGridResponse = SampleTermGridData | ErrorResponse
