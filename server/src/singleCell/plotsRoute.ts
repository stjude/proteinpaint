import type {
	ColorLegendEntry,
	Filter,
	FormattedCell2Sample,
	ShapeLegendEntry,
	TermdbSingleCellPlotsRequest,
	Plot,
	RouteApi,
	RoutePayload,
	ValidSingleCellPlotsResponse,
	ValidGetDataResponse,
	ScatterSample,
	TermWrapper
} from '#types'
import {
	SINGLECELL_NUMERIC_VALUE,
	SINGLECELL_GENE_EXPRESSION,
	SINGLECELL_CELLTYPE,
	TermdbSingleCellPlotsExample
} from '#types'
import { validGenomeDs, validString, validNumber } from '#routes/common.ts'
import { getColors, plotColor, getContinuousValueTransform, type ContinuousValueTransform } from '#shared'
//Note: use .js extension for imports on server side to avoid tsc error about "Cannot find module"
import { isSingleCellTerm } from '#shared/terms.js'
import { get_bin_label } from '#shared/termdb.bins.js'
import { getNumericColorDomain } from './colorDomain.ts'
import { getMedianLabels, lrPathwayColorDomain, mayAllowLRPathwayValues } from './lrPathwayColumns.ts'
import { renderCellsImage } from './canvasRendering.ts'
import { hasSingleCellDs } from './dataRoute.ts'
import { getData } from '../termdb.matrix.js'
import { getSampleCoordinatesByTerms, refColor } from '../routes/termdb.sampleScatter.js'
import { genomes } from '#src/initGenomesDs.js'

const payload: RoutePayload = {
	// only set up when at least one ds has ds.queries.singleCell, see dataRoute.ts
	get init() {
		return hasSingleCellDs(genomes) ? init : null
	},
	request: {
		typeId: 'TermdbSingleCellPlotsRequest',
		checker: validTermdbSingleCellPlotsRequest
	},
	response: { typeId: 'TermdbSingleCellPlotsResponse' },
	examples: [TermdbSingleCellPlotsExample]
}

export const api: RouteApi = {
	endpoint: 'termdb/singleCell/plots',
	methods: {
		get: payload,
		post: payload
	}
}

function validTermdbSingleCellPlotsRequest(input): TermdbSingleCellPlotsRequest {
	return {
		...validGenomeDs(input),
		singleCellPlot: {
			name: validString(input.singleCellPlot?.name),
			sample: input.singleCellPlot?.sample
		},
		filter: input.filter ? (input.filter as Filter) : undefined, // TODO: use a filter validator
		filter0: input.filter0 as any,
		canvasSettings: {
			colorScaleMode: input.canvasSettings?.colorScaleMode,
			colorScaleMinFixed: input.canvasSettings?.colorScaleMinFixed,
			colorScaleMaxFixed: input.canvasSettings?.colorScaleMaxFixed,
			colorScalePercentile: input.canvasSettings?.colorScalePercentile,
			cutoff: validNumber(input.canvasSettings?.cutoff, 'cutoff must be a number') || 1000,
			width: validNumber(input.canvasSettings?.width, 'width must be a number') || 800,
			height: validNumber(input.canvasSettings?.height, 'height must be a number') || 600,
			radius: validNumber(input.canvasSettings?.radius, 'radius must be a number') || 3,
			minXScale:
				input.canvasSettings?.minXScale != null
					? validNumber(input.canvasSettings.minXScale, 'minXScale must be a number')
					: null,
			maxXScale:
				input.canvasSettings?.maxXScale != null
					? validNumber(input.canvasSettings.maxXScale, 'maxXScale must be a number')
					: null,
			minYScale:
				input.canvasSettings?.minYScale != null
					? validNumber(input.canvasSettings.minYScale, 'minYScale must be a number')
					: null,
			maxYScale:
				input.canvasSettings?.maxYScale != null
					? validNumber(input.canvasSettings.maxYScale, 'maxYScale must be a number')
					: null,
			opacity:
				input.canvasSettings?.opacity != null
					? validNumber(input.canvasSettings.opacity, 'opacity must be a number')
					: 1,
			startColor: validString(input.canvasSettings?.startColor, 'startColor must be a string') || '#d3d3d3',
			stopColor: validString(input.canvasSettings?.stopColor, 'stopColor must be a string') || '#ff0000',
			devicePixelRatio:
				input.canvasSettings?.devicePixelRatio != null
					? validNumber(input.canvasSettings.devicePixelRatio, 'devicePixelRatio must be a number')
					: undefined
		},
		colorTW: input.colorTW
			? (() => {
					if (!isSingleCellTerm(input.colorTW.term))
						throw new Error('colorTW must be a single cell term for single cell scatter plot')
					return input.colorTW as TermWrapper
			  })()
			: undefined,
		coordTWs: input?.coordTWs?.length
			? (() => {
					if (!isSingleCellTerm(input.coordTWs[0].term))
						throw new Error('coordTWs must be an array of single cell terms for single cell scatter plot')
					return input.coordTWs as TermWrapper[]
			  })()
			: undefined
	}
}

export function init({ genomes }) {
	return async function (req, res) {
		try {
			const q = req.query as TermdbSingleCellPlotsRequest
			if (!q.genome || !q.dslabel) {
				throw new Error('Genome and dataset label are required for termdb/singleCell/plots request.')
			}
			const g = genomes[q.genome]
			if (!g) throw new Error('Invalid genome name')
			const ds = g.datasets[q.dslabel]
			if (!ds) throw new Error('Invalid dataset label')
			if (!ds.queries?.singleCell) throw new Error('No single cell data on this dataset')

			return getSingleCellScatter(req, res, ds)
		} catch (err: any) {
			console.error(err)
			res.status(500).json({ error: err.message || String(err) })
		}
	}
}

async function getSingleCellScatter(req, res, ds) {
	const q = req.query as TermdbSingleCellPlotsRequest

	try {
		if (q.coordTWs?.length && q.colorTW) {
			throw new Error('Using coordTWs with colorTW is not implemented for single cell scatter plot')
		}

		const { name, sample } = q.singleCellPlot
		const isMetaResult = sample?.['isMetaResult']
		// whether this request may be given the values of pathway columns, should it ask for one
		await mayAllowLRPathwayValues(req, ds)

		const { arg, tw, genes } = getSingleCellDataArgs(q, name, sample)

		let coords: ScatterSample[] = [],
			colorData: { plots: Plot[] } = { plots: [] },
			filteredSamples: Set<string> = new Set()

		const data = needsCellAnnotations(q, ds) ? await getData(arg, ds) : noCellAnnotations()
		if (!data || 'error' in data)
			throw new Error((data as any)?.error || 'No data returned for single cell scatter plot')

		if (q.coordTWs && q.coordTWs.length > 0) {
			const tmp = await getSampleCoordinatesByTerms(req, q, ds, data as ValidGetDataResponse)
			coords = tmp[0]
		}
		if (isMetaResult && (q.filter?.lst?.length || q.filter0)) {
			filteredSamples = await ds.queries.singleCell.samples.getFilteredSingleCellSamples(q)
		}
		// fetch plot cells whenever colorTW drives the coloring, or when neither colorTW nor coordTWs
		// is given: in that case every cell is still rendered, as a single reference-colored group
		if (q.colorTW || !q.coordTWs?.length) {
			if (genes.length > 0) {
				for (const gene of genes) {
					const tmpArg = { ...arg, gene }
					const tmpData = await ds.queries.singleCell.data.get(tmpArg)
					colorData = Object.assign(colorData, tmpData)
				}
			} else colorData = await ds.queries.singleCell.data.get(arg)
		}

		const { samples, categoryCounts, xMin, xMax, yMin, yMax, geMin, geMax, totalCellCount, labels } = processSamples(
			coords,
			colorData,
			filteredSamples,
			tw,
			sample,
			ds,
			data
		)
		if (tw?.term.type == SINGLECELL_NUMERIC_VALUE && !totalCellCount) {
			throw new Error(`No numeric data for ${tw.term.name}`)
		}
		const colorMap = {}

		if (!tw) {
			// neither colorTW nor coordTWs was provided; render every cell as one reference-colored group
			colorMap['Ref'] = { sampleCount: totalCellCount, color: refColor, key: 'Ref' }
		} else if (tw.term.type == SINGLECELL_NUMERIC_VALUE && tw.q?.mode != 'continuous') {
			for (const bin of data.refs.byTermId[tw.$id]?.bins || []) {
				const label = get_bin_label(bin, tw.q)
				const count = categoryCounts.get(label)
				if (count) colorMap[label] = { sampleCount: count, color: bin.color, key: label }
			}
		} else if (tw.term.type == SINGLECELL_CELLTYPE) {
			const defaultK2c = getColors(categoryCounts.size)
			const dsTerm = ds.queries.singleCell?.terms
				? ds.queries.singleCell.terms.find(t => t.name == tw.term.name)
				: undefined
			for (const [category, count] of categoryCounts) {
				const color = tw.term.values?.[category]?.color || dsTerm?.values?.[category]?.color || defaultK2c(category)
				colorMap[category] = { sampleCount: count, color, key: category }
			}
		} else if (arg.terms.length > 0 && arg.terms[0].term.type == SINGLECELL_GENE_EXPRESSION) {
			/** Should only be 'default' category */
			colorMap['Default'] = { sampleCount: totalCellCount, color: plotColor, key: 'Default' }
		}
		const shapeLegend: ShapeLegendEntry[] = [['Ref', { sampleCount: totalCellCount, shape: 0, key: 'Ref' }]]
		const colorLegend: ColorLegendEntry[] = Object.entries(colorMap)

		const output: ValidSingleCellPlotsResponse = {
			range: { xMin, xMax, yMin, yMax, geMin, geMax },
			//There should only be one chart
			result: { Default: { colorLegend, shapeLegend } }
		}

		const isContinuous = q.colorTW?.term.type == SINGLECELL_NUMERIC_VALUE && q.colorTW.q?.['mode'] == 'continuous'
		// a pathway column has its own automatic scale; a scale the user sets (fixed, percentile) is kept
		const lrPathwayDomain =
			isContinuous && (q.colorTW!.term as any).lrPathway && (q.canvasSettings.colorScaleMode || 'auto') == 'auto'
				? lrPathwayColorDomain(samples)
				: undefined
		// labels: names to draw on the plot (e.g. of the cell groups, for a pathway column), when the cells are
		// colored by a column that has them and not arranged by coordTWs. In the coordinates of the cells
		if (totalCellCount >= q.canvasSettings.cutoff) {
			const colorDomain = isContinuous ? lrPathwayDomain || getNumericColorDomain(samples, q.canvasSettings) : undefined
			if (colorDomain) output.result.Default.colorDomain = colorDomain
			const image = await renderCellsImage(
				q,
				samples,
				colorMap,
				{ xMin, xMax, yMin, yMax, geMin, geMax },
				tw?.term.type || '',
				colorDomain,
				labels
			)
			// in the coordinates of the image
			if (image.labels) output.result.Default.labels = image.labels
			output.result.Default.src = image.src
			output.result.Default.canvasWidth = image.canvasWidth
			output.result.Default.canvasHeight = image.canvasHeight
			/** Since the sample array is not returned, send the sample count for the legend */
			output.result.Default.totalSampleCount = totalCellCount
		} else {
			// the client draws the cells. It gets the same names (in the coordinates of the cells) and the same
			// scale of a pathway column as with an image; any other scale it works out from the cells
			output.result.Default.samples = samples
			if (lrPathwayDomain) output.result.Default.colorDomain = lrPathwayDomain
			if (labels?.length) output.result.Default.labels = labels
		}

		res.send(output)
	} catch (e: any) {
		console.log(e)
		res.send({ error: e.message || e })
	}
}

/* whether to call getData(), which annotates every cell with the terms of the request: for a plot of many
cells, that takes most of the time of the request. Its annotations are read here for coordTWs, and for the
values and bins of a numeric colorTW. They are not read for a cell type colorTW, as the category of a cell
comes with the cell from data.get(), and the groups and hidden values of tw.q are applied in processSamples().
A ds with a rule that getData() applies to a request, on its filter or on the samples it returns, keeps the call */
export function needsCellAnnotations(q: TermdbSingleCellPlotsRequest, ds): boolean {
	if (q.colorTW?.term.type != SINGLECELL_CELLTYPE) return true
	const termdb = ds.cohort?.termdb
	return Boolean(termdb?.getAdditionalFilter || termdb?.checkAccessToSampleData || termdb?.getRestrictedTermValues)
}

/** what getData() returns for a request without a term, for when it is not called */
function noCellAnnotations(): ValidGetDataResponse {
	return { samples: {}, refs: { byTermId: {}, bySampleId: {} } }
}

function getSingleCellDataArgs(q, name, sample) {
	const arg: { [index: string]: any } = {
		plots: [name],
		sample,
		terms: [],
		filter: q.filter,
		filter0: q.filter0,
		__protected__: q.__protected__,
		__abortSignal: q.__abortSignal
	}
	const genes: string[] = []
	if (q.colorTW) {
		if (isSingleCellTerm(q.colorTW.term)) {
			arg.terms.push(q.colorTW)
			if (q.colorTW.term.type === SINGLECELL_GENE_EXPRESSION) {
				genes.push(q.colorTW.term.gene)
			}
		} else throw new Error('colorTW must be a single cell term for single cell scatter plot')
	}
	if (q?.coordTWs?.length) {
		for (const tw of q.coordTWs) {
			arg.terms.push(tw)
			if (tw.term.type === SINGLECELL_GENE_EXPRESSION) {
				genes.push(tw.term.gene)
			}
			// else throw new Error('unsupported single cell term type for coordTWs: ' + tw.term.type)
		}
	}
	// arg.terms is empty only when neither colorTW nor coordTWs was provided; that is a valid
	// request for a reference-only scatter (all cells rendered as one reference-colored group)
	const tw: any = arg.terms[0]
	if (tw?.term.type == SINGLECELL_CELLTYPE || tw?.term.type == SINGLECELL_NUMERIC_VALUE) arg.colorBy = tw.term.name

	return { arg, tw, genes }
}

export function processSamples(
	coords: any,
	colorData: { plots: Plot[] },
	filteredSamples: Set<string>,
	tw,
	sample,
	ds,
	data: ValidGetDataResponse
) {
	const samples: FormattedCell2Sample[] = []
	const categoryCounts = new Map<string, number>()
	let xMin = Infinity,
		xMax = -Infinity,
		yMin = Infinity,
		yMax = -Infinity,
		geMin = Infinity,
		geMax = -Infinity
	let totalCellCount = 0
	// the coordinates of the plotted cells of each name to draw on the plot (cell.label)
	const name2coords = new Map<string, { xs: number[]; ys: number[] }>()

	if (coords?.length && !colorData.plots?.length) {
		const category = 'Default'
		for (const cell of coords) {
			/** This shouldn't be necessary. The single cell scatter shouldn't be
			 * available if samples IDs themselves cannot be displayed. */
			const sid = cell.sample ?? cell.sampleId
			if (!sid) continue
			if (filteredSamples.size > 0 && !filteredSamples.has(sid)) continue

			if (cell.x < xMin) xMin = cell.x
			if (cell.x > xMax) xMax = cell.x
			if (cell.y < yMin) yMin = cell.y
			if (cell.y > yMax) yMax = cell.y
			if (Number.isFinite(cell.geneExp!) && cell.geneExp! < geMin) geMin = cell.geneExp!
			if (Number.isFinite(cell.geneExp!) && cell.geneExp! > geMax) geMax = cell.geneExp!

			const formattedCell = {
				sampleId: sid,
				x: cell.x,
				y: cell.y,
				z: 0,
				hidden: { category: false },
				category,
				shape: cell.shape || 'Ref',
				geneExp: cell.geneExp
			}

			samples.push(formattedCell)
			totalCellCount++
			categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1)
		}
	} else if (!coords?.length && colorData.plots?.length) {
		const plot = colorData.plots[0]
		const isNumericValue = tw?.term.type == SINGLECELL_NUMERIC_VALUE
		// neither colorTW nor coordTWs was provided: ignore the plot's own default column and
		// render every cell under a single reference category, matching the bulk scatter's refColor dots
		const isReferenceOnly = !tw
		/* the expression of a gene colorTW is cell.geneExp of the plot data, and not an annotation from getData().
		so the "Scale values" option of tw.q, which getData() applies to an annotation, is applied here */
		const geneExpTransform = tw?.term.type == SINGLECELL_GENE_EXPRESSION ? getContinuousValueTransform(tw.q) : undefined

		const groups = tw?.q?.customset?.groups
		const cat2GrpName = new Map<any, string>()
		if (groups) {
			for (const group of groups) {
				for (const value of Object.values(group.values) as any[]) {
					cat2GrpName.set(value.key, group.name)
				}
			}
		}

		// Iterate the two arrays without copying every cell reference.
		for (const cells of [plot.expCells, plot.noExpCells]) {
			for (const cell of cells) {
				if (filteredSamples.size > 0) {
					const metaIdMap = ds.queries?.singleCell?.data?.metaIdMap?.get?.(sample!.sID)
					const sampleName = metaIdMap?.get?.(cell.cellId)
					if (sampleName && !filteredSamples.has(sampleName)) continue
				}

				/** Since getData() from termdb.matrix is not called again for single cell scatter,
				 * the groups formatting logic for category (i.e. value) is recreated here. */
				let category = isReferenceOnly ? 'Ref' : cell.category
				let numericValue: number | undefined
				if (isNumericValue) {
					// Reuse the matrix's validation, filtering and bins for the selected column.
					const annotation = data.samples[cell.cellId]?.[tw.$id]
					if (!annotation || !Number.isFinite(annotation.value)) continue
					numericValue = annotation.value
					category = String(annotation.key)
				}
				const groupName = cat2GrpName.get(category)
				if (groupName !== undefined) category = groupName

				const isHidden = tw?.q?.hiddenValues ? category in tw.q.hiddenValues : false
				totalCellCount++
				if (!isNumericValue || tw?.q?.mode != 'continuous') {
					categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1)
				}
				if (numericValue !== undefined) {
					if (numericValue < geMin) geMin = numericValue
					if (numericValue > geMax) geMax = numericValue
				}

				if (cell.x < xMin) xMin = cell.x
				if (cell.x > xMax) xMax = cell.x
				if (cell.y < yMin) yMin = cell.y
				if (cell.y > yMax) yMax = cell.y
				const geneExp = getGeneExp(cell.geneExp, geneExpTransform)
				if (Number.isFinite(geneExp!) && geneExp! < geMin) geMin = geneExp!
				if (Number.isFinite(geneExp!) && geneExp! > geMax) geMax = geneExp!

				if (isHidden) continue

				if (cell.label !== undefined) {
					let c = name2coords.get(cell.label)
					if (!c) name2coords.set(cell.label, (c = { xs: [], ys: [] }))
					c.xs.push(cell.x)
					c.ys.push(cell.y)
				}
				samples.push({
					sampleId: cell.cellId,
					x: cell.x,
					y: cell.y,
					z: 0,
					category,
					shape: 'Ref',
					hidden: { category: false },
					geneExp
				})
			}
		}
	}

	// each name at the median of the cells that are plotted, so that a name is where its cells are, and a
	// group without a plotted cell (cohort filter, no value) has no name
	const labels = getMedianLabels(name2coords)
	return { samples, categoryCounts, xMin, xMax, yMin, yMax, geMin, geMax, totalCellCount, labels }
}

/* returns the expression value to plot for a cell. a value that has no transformed value, such as the log of a
value of -1 or less, is dropped, so that the cell is still plotted, as one without expression */
function getGeneExp(geneExp: number | undefined, transform?: ContinuousValueTransform): number | undefined {
	if (!transform || !Number.isFinite(geneExp)) return geneExp
	const v = transform.forward(geneExp!)
	return Number.isFinite(v) ? v : undefined
}
