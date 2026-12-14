import { validGenomeDs, validString, validBoolean } from './common.ts'
import type {
	ColorLegendEntry,
	ColorMap,
	Filter,
	RouteApi,
	RoutePayload,
	ScatterCorrelation,
	ScatterCorrelationMethod,
	ScatterSample,
	ShapeLegendEntry,
	ShapeMap,
	TermdbSampleScatterRequest,
	TermdbSampleScatterResponse,
	TermWrapper,
	Term,
	ValidGetDataResponse
} from '#types'
import type { ReqQueryAddons } from './types.js'
import { scatterCorrelationMethods } from '#types'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import { getData } from '#src/termdb.matrix.js'
import { get_active_groupset } from '#src/termdb.sql.js'
import fs from 'fs'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { schemeCategory20, getColors, mclass, dt2label, morigin, isNumericTerm, isAnalyzedSample } from '#shared'
import { authApi } from '#src/auth.js'
import { read_file } from '#src/utils.js'
import { getDescrStats } from './termdb.descrstats.ts'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'

// color of reference samples, they should be shown as a "cloud" of dots at backdrop
export const refColor = '#F5F5DC'

const payload: RoutePayload = {
	init,
	request: {
		typeId: 'TermdbSampleScatterRequest',
		checker: validTermdbSampleScatterRequest
	},
	response: {
		typeId: 'TermdbSampleScatterResponse'
	}
}

export const api: RouteApi = {
	endpoint: 'termdb/sampleScatter',
	middlewares: [protectedRoutes.samples, protectedRoutes.minSampleSize],
	methods: {
		// This endpoint does not support write operation, the same readonly request/response
		// payload init/typeId/checker is expected for both GET and POST methods, where POST
		// is used when the request payload is to large to be encoded as URL parameters.
		// may switch to using HTTP QUERY method once that is stable and widely supported
		get: payload,
		post: payload
	}
}

export function validTermdbSampleScatterRequest(input): TermdbSampleScatterRequest {
	return {
		...validGenomeDs(input),
		colorTW: input.colorTW as any, //TermWrapper, TODO: use a validator function or, even better, a class instance
		shapeTW: input.shapeTW as any, //TermWrapper Discrete
		divideByTW: input.divideByTW as any, //TermWrapper
		scaleDotTW: input.scaleDotTW as any, //TermWrapper
		coordTWs: input.coordTWs as any[], //TermWrapper[]
		plotName: !input.plotName ? undefined : validString(input.plotName, 'invalid plotName'),
		filter: input.filter as Filter, // TODO: use a filter validator
		filter0: input.filter0 as any,
		chartType: !input.chartType ? undefined : validString(input.chartType, 'invalid chartType'),
		singleCellPlot: input.singleCellPlot as any,
		colorColumn: input.colorColumn as any,
		excludeOutliers: validBoolean(input.excludeOutliers),
		correlationMethod: validCorrelationMethod(input.correlationMethod)
	}
}

function validCorrelationMethod(input): ScatterCorrelationMethod | undefined {
	if (input === undefined) return undefined
	if (!scatterCorrelationMethods.includes(input)) throw new Error('invalid correlationMethod')
	return input
}

/** sample coordinates are retrieved from one of two sources:
1. from a prebuilt plot. q.plotName is required to identify the plot on server
2. from two numeric terms. determined by q.coordTWs[] */
export function init({ genomes }) {
	return async function (req, res) {
		try {
			const q: TermdbSampleScatterRequest & ReqQueryAddons = req.query

			if (!q.genome || !q.dslabel) {
				throw new Error('Genome and dataset label are required for termdb/sampleScatter request.')
			}
			const g = genomes[q.genome]
			const ds = g.datasets[q.dslabel]

			let refSamples: number[] = [], // reference samples, those that are not in termdb and only present in prebuilt scatter map
				cohortSamples // cohort (or termdb) samples, those are annotated by terms

			const terms: any = []
			if (q.colorTW) terms.push(q.colorTW)
			if (q.shapeTW) terms.push(q.shapeTW)
			if (q.divideByTW) terms.push(q.divideByTW)
			if (q.scaleDotTW) terms.push(q.scaleDotTW)
			if (q.coordTWs) for (const tw of q.coordTWs) terms.push(tw)
			const data = await getData(
				{
					filter: q.filter,
					filter0: q.filter0,
					terms,
					__protected__: q.__protected__,
					__abortSignal: q.__abortSignal,
					// can infer sample mapping when coordinates
					// come from terms, otherwise map parent data
					// to child data
					sampleMapping: q.coordTWs?.length ? undefined : 'parentToChildren'
				},
				ds
			)
			if (data.error) throw new Error(data.error)
			let result
			if (q.coordTWs && q.coordTWs.length > 0) {
				const tmp = await getSampleCoordinatesByTerms(req, q, ds, data as ValidGetDataResponse)
				cohortSamples = tmp[0]
			} else {
				// no coordinate terms. check prebuilt map
				if (!q.plotName) throw new Error('Neither plot name or coordinates where provided')
				if (typeof ds.cohort?.scatterplots?.get == 'function') {
					// getter returns list of permitted plot. check against this list to ensure the requested plot is allowed
					const allowed = ds.cohort.scatterplots.get(q.__protected__?.clientAuthResult)
					if (!allowed?.find(i => i.name == q.plotName)) throw new Error('No permission to display plot')
				}
				if (!Array.isArray(ds.cohort?.scatterplots?.plots)) throw new Error('not supported')
				const plot = ds.cohort.scatterplots.plots.find(p => p.name == q.plotName)
				if (!plot) throw new Error(`plot not found with plotName ${q.plotName}`)

				const tmp = await getSamples(req, ds, plot)
				refSamples = tmp[0]
				cohortSamples = tmp[1]

				if (q.colorColumn) {
					// color dots by a file column. for a bySample plot also include the cohort (db)
					// sample so the highlighted per-sample dot is not dropped; both carry a .category.
					// other colorColumn plots keep their original reference-only behavior
					const allSamples = plot?.bySample ? [...refSamples, ...cohortSamples] : refSamples
					const categories: any = Array.from(new Set(allSamples.map((s: any) => s.category)))
					const colorMap = {}
					const k2c = getColors(categories.length)
					for (const category of categories) {
						const color = q.colorColumn.colorMap?.[category] || k2c(category)
						colorMap[category] = {
							sampleCount: allSamples.filter((s: any) => s.category == category).length,
							color,
							key: category
						}
					}
					const shapeMap = { Ref: { shape: 0, sampleCount: allSamples.length, key: 'Ref' } }
					result = {
						Default: {
							samples: allSamples,
							colorLegend: Object.entries(colorMap),
							shapeLegend: Object.entries(shapeMap)
						}
					}
				}
			}
			const samples = [...cohortSamples, ...refSamples]

			let range
			if (samples.length > 0) {
				if (q.excludeOutliers) {
					const ystats = getDescrStats(
						samples.map(s => s.y),
						q.excludeOutliers
					)
					cohortSamples = cohortSamples.filter(
						sample => sample.y > ystats.outlierMin.value && sample.y < ystats.outlierMax.value
					)
					refSamples = refSamples.filter(
						(sample: any) => sample.y > ystats.outlierMin.value && sample.y < ystats.outlierMax.value
					)
				}
				// Calculate global min/max range of x/y coordinates needed for the scatter plot. Needs to be done before colorAndShapeSamples that will dismiss
				//  samples without color/shape or filtered out. If the plot is not premade and a filter on the coordinate terms is done, the coordinates excluded will be filtered out,
				// . In that case the min and max values are not global.
				const s0 = samples[0]
				const [xMin, xMax, yMin, yMax] = samples.reduce(
					(s, d) => [
						d.x < s[0] ? d.x : s[0],
						d.x > s[1] ? d.x : s[1],
						d.y < s[2] ? d.y : s[2],
						d.y > s[3] ? d.y : s[3]
					],
					[s0.x, s0.x, s0.y, s0.y]
				)
				range = { xMin, xMax, yMin, yMax }
			}
			if (!result) result = await colorAndShapeSamples(refSamples, cohortSamples, data as ValidGetDataResponse, q)
			// classify each dot as cohort vs reference cloud ONCE, from sampleId presence, before any
			// anonymization. The client renders/sizes/labels by this flag instead of sampleId presence, so a
			// denied request may drop sampleId (below) without a dot being misclassified as a reference dot.
			markRefDots(result)
			await mayAddCorrelation(result, q)
			// the real sampleId was needed above for the server-side annotation join; it must not leave the
			// server for a request not authorized to display sample ids (see anonymizeSampleIds)
			if (!authApi.canDisplaySampleIds(req, ds)) anonymizeSampleIds(result)
			res.send({ result, range } satisfies TermdbSampleScatterResponse)
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			res.send({ error: e.message || e })
		}
	}
}

export async function getSamples(req: any, ds: any, plot: any) {
	if (!plot.filterableSamples) await loadFile(plot, ds) // this is the first time the plot is accessed. load the data in mem

	const canDisplay = authApi.canDisplaySampleIds(req, ds)
	return [readSamples(plot.referenceSamples), readSamples(plot.filterableSamples)]

	function readSamples(samples) {
		const result: number[] = []
		// must make in-memory duplication of the objects as they will be modified by assigning .color/shape
		for (const i of JSON.parse(JSON.stringify(samples))) {
			// only expose the sample name when the request is authorized to display sample ids. The real
			// .sampleId is still needed downstream for the server-side annotation join and is anonymized
			// out of the response later by anonymizeSampleIds()
			if (!canDisplay) delete i.sample
			result.push(i)
		}
		return result
	}
}

/** Mark every dot as reference-cloud (isRef=true) or cohort (isRef=false), from sampleId presence.
 *
 * Must run BEFORE anonymizeSampleIds, while sampleId presence still reflects reality. The client uses this
 * flag — not sampleId presence — to tell cohort dots from reference dots, to size them (cohort = size,
 * reference = refSize), to decide labels, and to gate sample-specific actions. Deriving it here, once,
 * lets a denied request drop sampleId entirely without a cohort dot being reclassified as a reference dot.
 *
 * Note this deliberately mirrors the old `!('sampleId' in dot)` test: colorColumn (non-bySample) plots set
 * a sampleId on their reference dots so they render at the regular size, and those therefore stay
 * isRef=false — exactly as before. */
export function markRefDots(result: { [index: string]: { samples: any[] } }) {
	for (const divideBy in result) {
		for (const sample of result[divideBy].samples || []) {
			sample.isRef = !('sampleId' in sample)
		}
	}
}

type CorrInput = { id: string; v1: number[]; v2: number[] }
type CorrOutput = { correlation: number | null; original_p_value: number | null; sample_size: number }

/** Test the correlation of x and y in each chart, when the request has correlationMethod, and set the result as
 * the .correlation of the chart. Must run after markRefDots, see getCorrelationInput.
 *
 * The test is that of cor.test() of R, see rust/src/corr.rs. A chart where it cannot be computed still gets a
 * .correlation, with a null coefficient and p-value, so that the client can tell it from a test that was not
 * requested. runCorr is given by a unit test, in place of the corr binary. */
export async function mayAddCorrelation(
	result: { [index: string]: { samples: any[]; correlation?: ScatterCorrelation } },
	q: TermdbSampleScatterRequest,
	runCorr: (input: string) => Promise<string> = input => run_rust('corr', input)
) {
	const method = q.correlationMethod
	if (!method) return
	if (q.coordTWs?.length != 2) throw new Error('correlationMethod requires two coordTWs')
	const terms = getCorrelationInput(result)
	if (!terms.length) return
	const output: CorrOutput[] = JSON.parse(await runCorr(JSON.stringify({ method, terms })))
	if (output.length != terms.length) throw new Error('unexpected number of correlation results')
	// corr gives one item per term, in the input order
	for (const [i, t] of output.entries()) {
		// corr gives a coefficient and a p-value together; should one be missing, the test has no result
		const computed = t.correlation !== null && t.original_p_value !== null
		result[terms[i].id].correlation = {
			method,
			coefficient: computed ? t.correlation : null,
			pvalue: computed ? t.original_p_value : null,
			sampleSize: t.sample_size
		}
	}
}

/** The x and y values to correlate, for each chart: of its samples that are drawn, see isAnalyzedSample, which
 * the client fits the regression curve on. A reference dot is told by the .isRef that markRefDots sets. */
export function getCorrelationInput(result: { [index: string]: { samples: any[] } }): CorrInput[] {
	const terms: CorrInput[] = []
	for (const [id, chart] of Object.entries(result)) {
		const term: CorrInput = { id, v1: [], v2: [] }
		for (const sample of chart.samples || []) {
			if (!isAnalyzedSample(sample)) continue
			if (!Number.isFinite(sample.x) || !Number.isFinite(sample.y)) continue
			term.v1.push(sample.x)
			term.v2.push(sample.y)
		}
		terms.push(term)
	}
	return terms
}

/** Remove every real sampleId and sample name from the scatter response.
 *
 * Called only when the request is NOT authorized to display sample ids. Both sample sources put a real,
 * identifying value on .sampleId (getSampleCoordinatesByTerms uses the db sample id; loadFile assigns the
 * integer sample id, or the sample name for colorColumn plots) and, when authorized, a .sample name. Those
 * were needed for the server-side annotation join and labeling, but must not reach the client: the client
 * download fallback (scatter.ts toText: `s.sample || s.sampleId`) and its sample-specific actions would
 * otherwise expose or submit a real id.
 *
 * Classification/rendering no longer depends on sampleId (markRefDots set .isRef first), so the id can be
 * deleted outright — no surrogate needed. Deleting .sample and .sampleId is also the fail-closed choice:
 * authorization is evaluated once while building samples and again here; if it flips to "denied" between
 * those points, this unconditionally strips whatever was already copied in. A cohort dot then has no
 * sampleId, which is how the client gates its sample-specific actions. */
export function anonymizeSampleIds(result: { [index: string]: { samples: any[] } }) {
	for (const divideBy in result) {
		for (const sample of result[divideBy].samples || []) {
			delete sample.sample
			delete sample.sampleId
		}
	}
}

async function colorAndShapeSamples(
	refSamples: any,
	cohortSamples: any,
	data: any,
	q: TermdbSampleScatterRequest
): Promise<{ [index: string]: any }> {
	const results: {
		[index: string]: {
			samples: ScatterSample[]
			colorMap: ColorMap
			shapeMap: ShapeMap
			colorLegend?: ColorLegendEntry[]
			shapeLegend?: ShapeLegendEntry[]
		}
	} = {}
	let fCount = 0
	const hasTerms = Object.keys(data.samples).length > 0
	for (const sample of cohortSamples) {
		// use either data object to look up samples
		const dbSample = data.samples[sample.sampleId.toString()]

		if (!dbSample && hasTerms) {
			fCount++
			//console.log(JSON.stringify(sample) + ' not in the database or filtered')
			continue
		}

		if ((q.colorTW && !hasValue(dbSample, q.colorTW)) || (q.shapeTW && !hasValue(dbSample, q.shapeTW))) continue
		let divideBy: string | undefined | null = 'Default'
		if (q.divideByTW) {
			sample.z = 0
			if (q.divideByTW.term.type == 'geneVariant' && q.divideByTW.q.type == 'values') {
				divideBy = getMutation(true, dbSample, q.divideByTW)
				if (divideBy == null) {
					divideBy = getMutation(false, dbSample, q.divideByTW)
				}
			} else {
				const field = q.divideByTW.$id
				const key = dbSample[field]?.key
				if (key == null) continue
				if (q.divideByTW.q.mode != 'continuous') divideBy = q.divideByTW.term.values?.[key]?.label || key
				else sample.z = key
			}
		}
		if (divideBy == null || divideBy == undefined) {
			console.log('divideBy is null/undefined for sample ' + JSON.stringify(sample))
			continue
		}
		if (!results[divideBy]) {
			const samples = refSamples.map(sample => ({ ...sample, category: 'Ref', shape: 'Ref', z: 0 }))
			results[divideBy] = { samples, colorMap: {}, shapeMap: {} }
		}
		if (!q.divideByTW) sample.z = 0
		if (!q.scaleDotTW) sample.scale = 1
		else {
			const value = dbSample?.[q.scaleDotTW.$id]?.key
			if (!value || !isComputable(q.scaleDotTW.term, value)) continue
			sample.scale = value
		}

		sample.cat_info = {}
		sample.hidden = {}
		if (!q.colorTW) {
			sample.category = 'Default'
		} else {
			if (q.colorTW?.q?.mode === 'continuous') {
				if (dbSample) sample.category = dbSample[q.colorTW.$id].value
			} else processSample(dbSample, sample, q.colorTW, results[divideBy].colorMap, 'category')
		}

		if (q.shapeTW) processSample(dbSample, sample, q.shapeTW, results[divideBy].shapeMap, 'shape')
		else sample.shape = 'Ref'
		results[divideBy].samples.push(sample)
	}
	if (fCount) console.log(fCount + ' samples not in the database or filtered')
	//To choose a color scheme we pass the max number of categories
	let max = 0
	// eslint-disable-next-line
	for (const [_, result] of Object.entries(results)) max = Math.max(max, Object.keys(result.colorMap).length)
	const k2c = getColors(max)
	const scheme = schemeCategory20
	// when the color term is grouped, categories are keyed by group name and the user-assigned
	// group colors live on the groupset (tw.q.customset or tw.term.groupsetting.lst[idx]), not on
	// term.values. without this the groups fall through to the k2c() fallback below and the colors
	// picked in the term edit menu are silently discarded
	// get_active_groupset() validates and throws on a malformed groupset. On the
	// queries.snvindel.byisoform path (used by gdc) nothing upstream calls it, so this would be
	// the first place to reach that validation — and a color lookup must not turn into a 500 for
	// the whole scatter request. On a throw the groups just fall through to the fallback below.
	let colorGroupset
	try {
		colorGroupset = q.colorTW ? get_active_groupset(q.colorTW.term, q.colorTW.q) : undefined
	} catch (e) {
		console.log('sampleScatter: could not resolve colorTW groupset for group colors:', e)
	}
	// eslint-disable-next-line
	for (const [_, result] of Object.entries(results)) {
		if (q.colorTW && q.colorTW.q.mode !== 'continuous') {
			let i = 20
			for (const [category, value] of Object.entries(result.colorMap)) {
				delete value['sampleIds'] //set used to count samples

				let tvalue
				if (q.colorTW.term.values?.[value.key]) {
					tvalue = q.colorTW.term.values?.[value.key]
				}

				const groupColor = colorGroupset?.groups?.find(g => g.name == category)?.color

				if (tvalue && 'color' in tvalue) {
					// a recolor from the plot legend writes term.values[key].color, so it wins over the groupset
					value.color = tvalue.color
				} else if (groupColor) {
					value.color = groupColor
				} else if (isNumericTerm(q.colorTW.term)) {
					// TODO: supporting q.colorTW.term.id since term.id is still
					// used as key of byTermId{} for gdc (see mayApplyBinning() in ppgdc gdc/queries.js)
					// should only use tw.$id instead of tw.term.id
					const term = data.refs.byTermId[q.colorTW.$id] || data.refs.byTermId[q.colorTW.term.id]
					const bins = term.bins
					const bin = bins.find(bin => bin.label == category)
					if (bin?.color) value.color = bin.color
					else {
						value.color = scheme[i - 1] //no bin or custom bin without color
						i--
					}
				} else if (!(q.colorTW.term.type == 'geneVariant' && q.colorTW.q.type == 'values')) {
					value.color = k2c(category)
				}
			}
		}
		let i = 0

		const shapes = Object.entries(result.shapeMap).sort((a, b) => a[0].localeCompare(b[0]))

		// eslint-disable-next-line
		for (const [_, value] of shapes) {
			delete value['sampleIds'] //Set used to count samples
			if ('shape' in value) continue
			if (q.shapeTW.term.values?.[(value as any).key]?.shape != undefined)
				(value as any).shape = q.shapeTW.term.values?.[(value as any).key].shape
			else (value as any).shape = i
			i++
		}
		result.colorLegend = q.colorTW
			? order(result.colorMap, q.colorTW, data.refs)
			: ([['Default', { sampleCount: cohortSamples.length, color: 'blue', key: 'Default' }]] as ColorLegendEntry[])
		result.colorLegend!.push([
			'Ref',
			{
				sampleCount: refSamples.length,
				color: q.colorTW?.term.values?.['Ref'] ? q.colorTW.term.values?.['Ref'].color : (refColor as string),
				key: 'Ref'
			}
		])
		result.shapeLegend = shapes
		result.shapeLegend!.push(['Ref', { sampleCount: refSamples.length, shape: 0, key: 'Ref' }])
	}
	return results
}

function hasValue(dbSample: { sample: any; value: any }, tw: TermWrapper) {
	const key = tw && tw.$id !== undefined ? dbSample?.[tw.$id]?.key : undefined
	const hasKey = key !== undefined
	// a sample is allowed to be missing value for a term. no need to log out
	//if (!hasKey) console.log(JSON.stringify(dbSample) + ' missing value for the term ' + JSON.stringify(tw))
	return hasKey
}

function processSample(
	dbSample: { sample: any; value: any },
	sample: any,
	tw: TermWrapper,
	categoryMap: any,
	category: string
) {
	let value: any = null
	if (tw.term.type == 'geneVariant' && tw.q['type'] == 'values')
		assignGeneVariantValue(dbSample, sample, tw, categoryMap, category)
	else {
		value = dbSample?.[tw.$id!]?.key
		if (value == null) return
		if (tw.term.values?.[value]?.label) {
			value = tw.term.values?.[value]?.label
			sample.hidden[category] = tw.q.hiddenValues ? value! in tw.q.hiddenValues : false
		} else sample.hidden[category] = tw.q.hiddenValues ? dbSample?.[tw.$id!]?.key in tw.q.hiddenValues : false
		if (value) {
			sample[category] = value.toString()
			if (categoryMap[value] == undefined) categoryMap[value] = { sampleCount: 1, key: dbSample?.[tw.$id!]?.key }
			else categoryMap[value].sampleCount++
		}
	}
}

function assignGeneVariantValue(
	dbSample: { sample: any; value: any },
	sample: any,
	tw: TermWrapper,
	categoryMap: any,
	category: string
) {
	if (tw.term.type == 'geneVariant') {
		const mutations = dbSample?.[tw.$id!]?.values
		sample.cat_info[category] = []

		for (const mutation of mutations) {
			const class_info = mclass[mutation.class]
			const value = getCategory(mutation)
			sample.cat_info[category].push(mutation)

			let mapValue
			if (categoryMap[value] == undefined) {
				const sampleIds = new Set()
				sampleIds.add(dbSample.sample)
				mapValue = { color: class_info.color, sampleCount: 1, mutation, key: value, sampleIds }
				categoryMap[value] = mapValue
			} else {
				mapValue = categoryMap[value]
				mapValue.sampleIds.add(dbSample.sample)
				mapValue.sampleCount = mapValue.sampleIds.size
			}
		}
		sample[category] = getMutation(true, dbSample, tw) || getMutation(false, dbSample, tw)
		//all hidden, will take any
		if (!sample[category]) sample[category] = getCategory(mutations[0])
		sample.hidden[category] = tw.q.hiddenValues ? sample[category] in tw.q.hiddenValues : false
	}
}

function getMutation(strict: boolean, dbSample: { sample: any; value: any }, tw: TermWrapper) {
	const mutations = dbSample?.[tw.$id!]?.values
	//eslint-disable-next-line
	for (const [dt, _] of Object.entries(dt2label)) {
		const mutation = mutations.find(mutation => {
			const value = getCategory(mutation)
			const visible = !(tw.q.hiddenValues && value in tw.q.hiddenValues)
			return mutation.dt == dt && visible
		})
		if (!mutation) continue
		const notImportant = mutation.class == 'WT' || mutation.class == 'Blank'
		if (strict && notImportant) continue
		const value = getCategory(mutation)
		return value
	}
}

function getCategory(mutation: { dt: string; class: string; origin: string }) {
	const dt = mutation.dt
	const class_info = mclass[mutation.class]
	const origin = morigin[mutation.origin]?.label
	const dtlabel = origin ? `${origin[0]} ${dt2label[dt]}` : dt2label[dt]
	return `${class_info.label}, ${dtlabel}`
}

function order(map: any, tw: TermWrapper, refs: any) {
	const hasOrder = tw?.term?.values
		? Object.keys(tw.term.values).some(key => tw.term.values![key].order != undefined)
		: false
	let entries: any = []
	if (!tw || map.size == 0) return entries
	entries = Object.entries(map)

	// see TODO above regarding tw.$id and tw.term.id
	const term = refs?.byTermId[tw.$id!] || refs?.byTermId[tw.term.id!]

	if (hasOrder) {
		entries.sort((a, b) => {
			let v1, v2
			for (const key in tw.term.values) {
				const value = tw.term.values[key]
				if (value.label && a[0] == value.label) v1 = value
				else if (key == a[0]) v1 = value
				if (value.label && b[0] == value.label) v2 = value
				else if (key == b[0]) v2 = value
			}
			if (v1?.order < v2?.order) return -1
			else if (v1?.order > v2?.order) return 1
			else if (v1 > v2) return 1
			else if (v1 < v2) return -1
			return 0
		})
	} else if (term?.bins) {
		const bins = term.bins
		entries.sort((a, b) => {
			const binA = bins.findIndex(bin => bin.label == a[0])
			const binB = bins.findIndex(bin => bin.label == b[0])
			if (binA == -1) return 1 // put unknown values at the end
			if (binB == -1) return -1 // put unknown values at the end
			return binA - binB
		})
	} else {
		entries.sort((a, b) => a[0].localeCompare(b[0]))
	}
	return entries
}

export async function getSampleCoordinatesByTerms(
	req: any,
	q: TermdbSampleScatterRequest,
	ds: any,
	data: ValidGetDataResponse
): Promise<[ScatterSample[], ValidGetDataResponse]> {
	if (!q.coordTWs || q.coordTWs.length == 0) return [[], data]
	const canDisplay = authApi.canDisplaySampleIds(req, ds)
	const samples: any = []
	for (const sampleId in data.samples) {
		const values = data.samples[sampleId]
		const x = values[q.coordTWs[0].$id]?.value
		let y = values[q.coordTWs[1]?.$id]?.value
		if (y === undefined && (q.chartType == 'runchart' || q.chartType == 'frequencyChart')) y = 0 //runchart and freqChart scatters generate the y
		const z = q.divideByTW ? values[q.divideByTW?.$id]?.value : 0
		if (x == undefined || y == undefined || z == undefined) continue

		if (
			!isComputable(q.coordTWs[0].term, x) ||
			!isComputable(q.coordTWs[1]?.term, y) ||
			!isComputable(q.divideByTW?.term, z)
		) {
			// any one of the coord value is uncomputable category, do not use this sample
			continue
		}

		const sample: any = { sampleId, x: Number(x), y: Number(y), z: Number(z) } // TODO do not pass z when no divideByTW
		if (canDisplay) {
			sample.sample = data.refs.bySampleId[sampleId]?.label || sampleId
		}
		samples.push(sample)
	}
	return [samples, data]
}

function isComputable(term: Term, value: number) {
	if (!term) return true
	return !term.values?.[value]?.uncomputable
}

// load a file for a plot
async function loadFile(p: any, ds: any) {
	const lines = (await read_file(path.join(serverconfig.tpmasterdir, p.file))).trim().split('\n')
	const xColumn = p.coordsColumns?.x || 1
	const yColumn = p.coordsColumns?.y || 2
	const headerFields = lines[0].split('\t')
	// column used to color dots. index may be given directly, else resolved from the column name
	const colorIndex = p.colorColumn ? p.colorColumn.index ?? headerFields.indexOf(p.colorColumn.name) : -1
	if (p.colorColumn && colorIndex < 0)
		throw new Error(`colorColumn "${p.colorColumn.name}" not found in header of ${p.file}`)

	p.filterableSamples = [] // array to keep filterable samples
	p.referenceSamples = [] // optional array to keep reference samples

	let invalidXY = 0
	for (let i = 1; i < lines.length; i++) {
		const l = lines[i].trim().split('\t')
		// sampleName \t x \t y ...

		const x = Number(l[xColumn]),
			y = Number(l[yColumn])
		if (Number.isNaN(x) || Number.isNaN(y)) {
			invalidXY++
			continue
		}
		const sample: Partial<ScatterSample> = { sample: l[0], x, y }
		if (p.colorColumn) {
			// bySample plots keep the cloud as true reference dots (no sampleId), so they stay small
			// and unlabeled while the single db sample is enlarged. Other colorColumn plots set sampleId
			// on every dot so they all render at the regular size.
			if (!p.bySample) sample['sampleId'] = l[0]
			sample.category = l[colorIndex]
			sample.shape = 'Ref'
			sample.z = 0
		}
		const id = ds.cohort.termdb.q.sampleName2id(l[0])
		if (id == undefined) {
			// no integer sample id found, this is a reference sample
			// for rest of columns starting from 4th, attach as key/value pairs to the sample object for showing on client
			if (headerFields[3]) {
				sample.info = {}
				for (let j = 3; j < headerFields.length; j++) {
					sample.info[headerFields[j]] = l[j]
				}
			}
			p.referenceSamples.push(sample)
		} else {
			// sample id can be undefined, e.g. reference samples
			sample['sampleId'] = id
			p.filterableSamples.push(sample)
		}
	}

	console.log(
		p.name + ' (prebuilt scatter):',
		p.filterableSamples.length,
		'lines,',
		p.referenceSamples.length,
		'reference cases,',
		invalidXY,
		'lines with invalid X/Y values'
	)
}

// called in mds3.init
export async function mayInitiateScatterplots(ds) {
	if (ds.scatterplots) {
		// nest under ds.cohort
		ds.cohort.scatterplots = ds.scatterplots
		delete ds.scatterplots
	}
	if (!ds.cohort.scatterplots) return
	if (typeof ds.cohort.scatterplots.get == 'function') {
		// allowed but still requires plots[]
	}
	// bySample: a folder holds one tsv file per sample. expand into plots[], one plot per file,
	// so the rest of the scatter code (config route, loadFile, getSamples, client menu) works unchanged
	if (ds.cohort.scatterplots.bySample) await mayExpandBySamplePlots(ds.cohort.scatterplots)
	if (!Array.isArray(ds.cohort.scatterplots.plots)) throw new Error('cohort.scatterplots.plots is not array')
	for (const p of ds.cohort.scatterplots.plots) {
		if (!p.name) throw new Error('.name missing from one of scatterplots.plots[]')
		if (p.file) {
			// file is potentially big and can slow down server launch. only load it the first time the plot is accessed
		} else {
			throw new Error('unknown data source of one of scatterplots.plots[]')
		}
	}
}

/* expand a bySample folder into scatterplots.plots[], one plot per file in the folder.
each file is named by its sample (no extension) and is a tsv laid out like a regular scatter
file: sample \t X \t Y \t ...extra columns. the file name is the plot name, used as q.plotName. */
async function mayExpandBySamplePlots(scatterplots: any) {
	const bs = scatterplots.bySample
	if (!bs.foldername) throw new Error('scatterplots.bySample.foldername is missing')
	const dir = path.join(serverconfig.tpmasterdir, bs.foldername)
	// each file is named by its sample; skip hidden/system files (e.g. .DS_Store) and any subdirectory.
	// async read to avoid blocking the event loop at init; sort for deterministic plot ordering
	const entries = await fs.promises.readdir(dir, { withFileTypes: true })
	const files = entries
		.filter(d => d.isFile() && !d.name.startsWith('.'))
		.map(d => d.name)
		.sort()
	if (!files.length) throw new Error('scatterplots.bySample folder is empty: ' + dir)
	// the plot's own sample is the single cohort (db) sample; the rest are a reference cloud.
	// enlarge that one dot, shrink the cloud, and label the dot with its sample name
	const settings = Object.assign({ size: 4, refSize: 0.5 }, bs.settings)
	scatterplots.plots = files.map(f => ({
		name: f, // the file name is the sample name
		file: path.join(bs.foldername, f),
		// shared dataset types use `dimension` (singular); keep `dimensions` for backward compatibility
		dimension: bs.dimension ?? 2,
		dimensions: bs.dimension ?? 2,
		// only set when the files use a non-standard layout; loadFile defaults to X=col1, Y=col2
		coordsColumns: bs.coordsColumns,
		// optional; color every dot (incl. the reference cloud) by a file column, e.g. subtype
		colorColumn: bs.colorColumn,
		bySample: true, // marks this as a per-sample plot for loadFile (keeps the cloud as reference)
		settings
	}))
}
