import type { Filter } from '../index.ts'

//TermWrapper defined in client/types/terms/tw.ts
//Do not use #types TermWrapper here as it will be deprecated
export type TermdbSampleScatterRequest = {
	genome: string
	dslabel: string
	colorTW?: any //TermWrapper
	shapeTW?: any //TermWrapper
	divideByTW?: any //TermWrapper
	scaleDotTW?: any //TermWrapper
	coordTWs?: any[] //TermWrapper[]
	plotName?: string
	filter?: Filter
	filter0?: any
	chartType?: string
	singleCellPlot?: any
	colorColumn?: any
	excludeOutliers?: boolean
	/** The correlation test to run on the two coordTWs, for each chart of the response, see ScatterCorrelation.
	 * Not given when no test is requested; requires two coordTWs. */
	correlationMethod?: ScatterCorrelationMethod
}

export const scatterCorrelationMethods = ['pearson', 'spearman'] as const
export type ScatterCorrelationMethod = (typeof scatterCorrelationMethods)[number]

/** Correlation test of the x and y values of a chart, as cor.test() of R with its default options. The samples
 * tested are the cohort samples of the chart that are not hidden from its legend. */
export type ScatterCorrelation = {
	method: ScatterCorrelationMethod
	/** Pearson's r or Spearman's rho, -1 to 1. null when it cannot be computed: for too few samples, or when all
	 * the samples have the same x or the same y. */
	coefficient: number | null
	/** two-sided p-value, not adjusted for the number of charts. null when coefficient is null. */
	pvalue: number | null
	/** number of samples tested */
	sampleSize: number
}

export type ScatterSample = {
	category: string
	sample?: string
	/** real db sample id. Absent on reference-cloud dots, and also dropped from cohort dots when the request
	 * is not authorized to display sample ids (see anonymizeSampleIds) — so its presence is NOT a reliable
	 * cohort-vs-reference test; use isRef for that. */
	sampleId?: number | string
	/** set by the server (markRefDots) for every dot: true = reference-cloud dot (rendered small/unlabeled,
	 * no sample actions), false = cohort dot. Derived from sampleId presence BEFORE any anonymization, so the
	 * client can classify/size/label dots even when a denied request has dropped the sampleId. */
	isRef?: boolean
	info?: { [index: string]: any }
	shape: string
	x: number
	y: number
	z: number
	geneExp?: number
}

export type ColorObject = { color: string; sampleCount: number; key: string }
export type ColorLegendEntry = [string, ColorObject]
export type ColorMap = { [index: string]: ColorObject }

export type ShapeObject = { shape: number; sampleCount: number; key: string }
export type ShapeLegendEntry = [string, ShapeObject]
export type ShapeMap = { [index: string]: ShapeObject }

type ScatterResult = {
	[index: string]: {
		colorLegend: ColorLegendEntry[]
		shapeLegend: ShapeLegendEntry[]
		colorMap?: ColorMap
		samples?: ScatterSample[]
		src?: string
		/** present when the request has correlationMethod */
		correlation?: ScatterCorrelation
	}
}

export type TermdbSampleScatterResponse = {
	range: { xMin: number; xMax: number; yMin: number; yMax: number }
	result: ScatterResult
}
