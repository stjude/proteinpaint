import type { ErrorResponse } from './errorResponse.ts'
import type { DataEntry, VolcanoData, VolcanoRenderRequest } from './termdb.DE.js'

export type TermdbSingleCellDEgenesRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	/** Sample identifier
	 * for GDC the value is "seurat.analysis.tsv" file UUID
	 * rather than sample name, derived from the eID. The file
	 * contains the analysis results for an experiment.
	 *
	 * Eventually, all requests will use the object and
	 * **not** the string format.*/
	sample: string | { sID: string; eID?: string }
	/** column name to provide cell groups/clustering,
	 * for which DE genes are precomputed.
	 *
	 * Old singleCellPlot does not use termId. Optional to support
	 * legacy plot. */
	termId?: string
	/** User selected cell group/cluster, corresponds to termId,
	 * for which DE genes will be returned to client */
	categoryName: string
	/** Draws the volcano on the server, which then returns the image with the significant rows. Left out, every row is
	 * returned */
	volcanoRender?: VolcanoRenderRequest
}

export type SingleCellDEEntry = DataEntry & {
	/** gene name */
	gene_name: string
}

export type HasDataDEGenesResponse = {
	/** every precomputed row of the cell group, or the volcano of them when the request has volcanoRender{} */
	data: SingleCellDEEntry[] | VolcanoData<SingleCellDEEntry>
}

export type TermdbSingleCellDEgenesResponse = ErrorResponse | HasDataDEGenesResponse
