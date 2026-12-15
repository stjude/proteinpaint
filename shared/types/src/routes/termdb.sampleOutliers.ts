import type { ErrorResponse } from './errorResponse.ts'

/** which data of ds.queries the outliers are of: ssGSEA gene set scores, or gene expression */
export type SampleOutliersKind = 'ssGSEA' | 'geneExpression'

export type TermdbSampleOutliersRequest = {
	/** Genome id */
	genome: string
	/** Dataset label */
	dslabel: string
	/** sample name */
	sample: string
	kind: SampleOutliersKind
	/** the reference group: 'all' for all samples, the termId of a ds.cohort.termdb.sampleView.outliers.referenceGroups[]
	entry, for the samples sharing the sample's value of that term, or 'custom' for the samples of .referenceFilter;
	default: the first available entry, else 'all' */
	reference?: string
	/** with reference 'custom': the filter of the samples of a group the user built; the sample may or may not
	be in it */
	referenceFilter?: any
	/** most rows returned in each direction (highest and lowest z-scores); default: all */
	limit?: number
	/** with kind 'geneExpression': names of genes to return in .queried with their rank, whether or not they are
	among the rows of .high and .low */
	genes?: string[]
	/** with a reference group term, also the sample's closeness to every group of the term, see .groupFit of the
	response */
	groupFit?: boolean
	/** genes, or gene sets of any collection of the file, the user selected, 3 to 500 names: their rows are in
	.selected of the response, and with .groupFit the sample is compared with the groups by them; default for that:
	the genes that best characterize each group, or every gene set of the collection */
	selectedItems?: string[]
}

/** a reference group the sample can be compared with */
export type SampleOutliersReference = {
	/** 'all', a termId, or 'custom' */
	id: string
	/** e.g. 'Diagnosis' */
	label: string
	/** the sample's value of the term, e.g. 'BCP-ALL'; absent for 'all' */
	value?: string
	/** number of other samples in the group */
	n: number
	/** why the group cannot be used, e.g. too few samples; absent when it can */
	unavailable?: string
}

/** a gene or gene set: the sample's value and its z-score against the reference group */
export type SampleOutlierRow = {
	/** gene or gene set name */
	name: string
	/** the sample's value: ssGSEA score, or FPKM etc as in the file */
	value: number
	/** (value - mean) / sd of the reference group, with expression values on the log2(value+1) scale and the sd of
	a gene at least 0.25 */
	z: number
	/** the reference group's boxplot values, on the scale of .value (expression in the file's unit, its whiskers
	within 1.5 IQR on the log2(value+1) scale), to show the sample's value against the group's distribution; absent
	for a group of fewer than 5 values. Unlike the z-score, the box is of all samples of the group, the sample too
	when it is a member */
	box?: SampleOutlierBox
}

/** a gene the request asked for by name: its row, and its rank among the rows with a z-score */
export type SampleOutlierQueriedRow = {
	/** the name as in the request */
	query: string
	/** the gene's row, its .name as in the data; absent for a gene that is not in the data, or that has no value in
	the sample or the reference group */
	row?: SampleOutlierRow
	/** 1 + the number of the .total rows of a higher z-score: 1 for the highest, and rows of the same z-score share
	a rank; absent for a gene that is not ranked */
	rank?: number
	/** why the gene is not ranked, e.g. its value is low in the sample and the group; absent when it has a rank */
	unranked?: string
}

/** boxplot values of a row over the reference group, as boxplot_getvalue() of shared/utils computes them: the
quartiles, the whiskers at the farthest values within 1.5 IQR of the box, and the least and greatest values */
export type SampleOutlierBox = {
	min: number
	w1: number
	p25: number
	p50: number
	p75: number
	w2: number
	max: number
}

/** a group of the reference group term, and the sample's correlation with its centroid */
export type SampleGroupFitGroup = {
	/** the value of the term */
	value: string
	/** its label */
	label: string
	/** number of its samples, the sample left out */
	n: number
	/** Spearman correlation of the sample with the group's centroid, over the marker genes, each centered by the
	average of the groups' means and divided by its spread within the groups; the sample is left out of its own
	group's centroid. Absent for an unavailable group */
	rho?: number
	/** e.g. too few samples */
	unavailable?: string
	color?: string
}

/** how close the sample is to each group of a reference group term */
export type SampleGroupFit = {
	termId: string
	termName: string
	/** the groups, the closest first; groups without a correlation last */
	groups: SampleGroupFitGroup[]
	/** the sample's value of the term */
	assigned: string
	/** the groups of the sample's most similar samples, by the same correlation */
	neighbors: { k: number; counts: { value: string; n: number }[] }
	/** expression: the number of genes chosen for each group, their union being the .markers genes */
	markersPerGroup?: number
	/** with request .selectedItems: those left out, not in the file or without values in every group */
	notUsed?: string[]
	/** the number of genes or gene sets the correlations are over */
	markers: number
}

type ValidResponse = {
	/** the reference group the z-scores are against */
	reference: SampleOutliersReference
	/** every reference group offered for the sample */
	references: SampleOutliersReference[]
	/** rows of z-scores of 0 or above, highest first */
	high: SampleOutlierRow[]
	/** rows of negative z-scores, lowest first */
	low: SampleOutlierRow[]
	/** number of rows with a z-score */
	total: number
	/** the genes of the request's .genes, in its order; absent without it */
	queried?: SampleOutlierQueriedRow[]
	/** unit of the values, e.g. FPKM */
	unit?: string
	/** ssGSEA: the name of the gene set collection the rows are of, e.g. 'H: hallmark gene sets' */
	collection?: string
	/** with request .selectedItems: the rows of those genes or gene sets, in their order, whatever their z-score or
	value; one without a z-score is left out */
	selected?: SampleOutlierRow[]
	/** with request .groupFit and a reference group term: the sample's closeness to every group of the term, or
	why it cannot be had */
	groupFit?: SampleGroupFit | { unavailable: string }
}

export type TermdbSampleOutliersResponse = ValidResponse | ErrorResponse
