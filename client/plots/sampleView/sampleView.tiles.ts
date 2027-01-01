import { Menu } from '#dom'
import { getOutlierTool } from './sampleView.outliers.ts'
import { getBrainImagingSampleSet } from '../getBrainImagingSampleSet.ts'
import { dofetch3 } from '#common/dofetch'
import { dt2label, TermTypeGroups } from '#shared/common.js'
import { TilePlaceholder } from '../tileCard.ts'
import { getCombinedTermFilter, getNormalRoot } from '#filter'
import { fetchFacetData } from '../gb/trackLst.ts'
import {
	renderDiscoFace,
	renderSwimmerFace,
	renderSsgqFace,
	renderBrainImagingFace,
	renderScatterFace,
	renderTrackFace,
	renderSingleCellFace,
	renderLRFace,
	renderWsiFace
} from './sampleView.faces.ts'
import { SINGLECELL_LR_PLOT_NAME, type SingleCellLRSampleData } from '#types'
import { renderDriverFace, renderDriverTable } from './sampleView.drivers.ts'
import { getTermCollectionTool } from './sampleView.termCollection.ts'
import { getTermGridTool } from './sampleView.termGrid.ts'
import {
	fetchSampleEvents,
	getEventLocus,
	renderSplicingFace,
	renderSplicingEvents,
	renderNoSplicingEvents,
	type Locus,
	type SplicingData
} from './sampleView.splicing.ts'

/*********************************************************************
 * sampleView tool tiles
 *
 * One tile per tool that can show a sample's data, enabled by the
 * dataset's termdbConfig (.queries, .sampleView, .scatterplots, .termCollections). A tool loads its data once (null: no
 * data; a TilePlaceholder: no data, and a note on a greyed card), then draws a cover of the tool on the card and,
 * when the tile is expanded, the full tool from the same data (faces: sampleView.faces.ts)
 *********************************************************************/

export type Sample = {
	sampleId: any
	sampleName: string
	/** of a sample related to the chosen sample, its other names, when it has any */
	aliases?: string[]
	/** of a sample related to the chosen sample, the id of its parent sample, see TermdbRelatedSamplesResponse */
	parentId?: number
	/** of a sample related to the chosen sample, the id of its sample type, a key of termdbConfig.sampleTypes */
	sampleType?: number
}

export type ToolContext = {
	termdbConfig: any
	vocab: { genome: string; dslabel: string }
	/** client-side genome object */
	genome: any
	app: any
	/** the plot config, for options passed by the plot that opened sample view */
	config: any
	/** registers cleanup of body-mounted elements, run when the drawing is discarded */
	onDestroy: (fn: () => void) => void
	/** the termdb filter of the sample view */
	filter: any
	/** mounts a child plot of sample view (created on first use, then kept alive) into holder; `key`
	 * identifies the child among those of sample view */
	mountChildPlot: (holder: any, key: string, config: any) => Promise<void>
	/** removes the child plots of sample view whose key starts with keyPrefix, but that of exceptKey: for child
	 * plots of which one is shown at a time, so that those shown before are not kept alive and in the state */
	unmountChildPlots: (keyPrefix: string, exceptKey?: string) => Promise<void>
}

type ToolBase = {
	key: string
	title: string
	/** 'sample': drawn for the chosen sample; 'patient': one drawing for all shown samples */
	scope: 'sample' | 'patient'
	/** of a tool that is drawn for the chosen sample: the assay that its data is of, by name, see SampleAssay. The
	 * tools of data of one assay have the same name, e.g. the gene expression and the splicing of the RNA of a
	 * sample. Default: the title of the tool, which is then an assay by itself */
	assay?: string
}

export type SampleTool<T = any> = ToolBase & {
	/** resolves to null when there is no data: the tile is then left out; or to a TilePlaceholder, when the tile
	 * is to tell why there is none: it is then a greyed card with the note */
	load: (samples: Sample[], ctx: ToolContext) => Promise<T | TilePlaceholder | null>
	/** `active` is the sample chosen in the switcher, one of `samples` for a patient-level tool */
	renderFace: (face: any, data: T, samples: Sample[], ctx: ToolContext, active: Sample) => void | Promise<void>
	renderExpanded: (holder: any, data: T, samples: Sample[], ctx: ToolContext, active: Sample) => void | Promise<void>
}

/** An assay of the samples of a dataset, e.g. the sequencing of their RNA: a column of the tree of the switcher,
 * headed by its name, which marks the samples that have data of it. A sample has data of an assay when it has the
 * data of one of its tools, which is when the tile of that tool is shown for the sample, or a value of one of its
 * terms */
export type SampleAssay = {
	name: string
	/** the tools whose data is of the assay, in the order of the tiles */
	tools: SampleTool[]
	/** ids of dictionary terms whose values are of the assay; for an assay of the dataset without a tool, see
	 * termdbConfig.sampleView.assays */
	termIds: string[]
}

/** the assays of the tools of all datasets, in the order of their columns, before those of a dataset alone */
const DNA_ASSAY = 'DNA alteration'
const EXPRESSION_ASSAY = 'Gene expression'
const SCRNA_ASSAY = 'scRNA'
const ASSAY_ORDER = [DNA_ASSAY, EXPRESSION_ASSAY, SCRNA_ASSAY]

/** the full swimmer renderer of the lanes shown in an expanded tile, to destroy its body-mounted menus */
const swimmerRenderers = new WeakMap<object, { destroy: () => void }>()
/** destroys the disco app shown in an expanded tile, with its body-mounted menus */
const discoDestroyers = new WeakMap<object, () => void>()
/** width of the swimmer plot besides the lane area: sample names, legend (190px) and paddings */
const SWIMMER_SIDES_W = 440
/** width of the expanded scatter besides its chart: the tools column, axes, margins and a typical legend */
const SCATTER_SIDES_W = 700

/** the tools enabled for a dataset */
export function getSampleTools(termdbConfig: any): SampleTool[] {
	const q = termdbConfig?.queries || {}
	const tools: SampleTool[] = []
	if (q.singleSampleMutation) {
		tools.push({
			key: 'disco',
			title: 'Disco plot',
			scope: 'sample',
			assay: DNA_ASSAY,
			load: async ([sample], ctx) => {
				try {
					const mutations = await getSampleMutations(sample, ctx)
					// a sample that was assayed and has no mutation data is told so, instead of leaving the tile out
					if (mutations.kind == 'assayed') return new TilePlaceholder(getAssayedNote(mutations.assayDts))
					return mutations.data.mlst.length ? mutations.data : null
				} catch (e) {
					// as before the tiles, a sample without a mutation file is reported as an error by the route
					console.error(e)
					return null
				}
			},
			renderFace: (face, data, [sample], ctx) => renderDiscoFace(face, data, toDiscoSample(sample), ctx),
			renderExpanded: async (holder, data, [sample], ctx) => {
				const { renderDisco } = await import('../plot.disco.js')
				const app = await renderDisco(
					ctx.termdbConfig,
					ctx.vocab.dslabel,
					toDiscoSample(sample),
					data,
					holder,
					ctx.genome
				)
				// one app per drawing: reopening the tile replaces the one of the previous opening
				discoDestroyers.get(data)?.()
				if (!app) return
				let destroyed = false
				const destroy = () => {
					if (destroyed) return
					destroyed = true
					app.destroy()
				}
				discoDestroyers.set(data, destroy)
				ctx.onDestroy(destroy)
			}
		})
	}
	if (q.singleSampleMutation?.driverRank) {
		tools.push({
			key: 'drivers',
			title: 'Driver alterations',
			scope: 'sample',
			assay: DNA_ASSAY,
			// the events of the disco plot, of which the server ranks the driver events first
			load: async ([sample], ctx) => {
				try {
					const mutations = await getSampleMutations(sample, ctx)
					if (mutations.kind == 'assayed') return null
					const data = mutations.data
					return data.mlst.length && data.driverRank ? data : null
				} catch (_e) {
					// reported by the disco tool, which loads the same data
					return null
				}
			},
			renderFace: (face, data) => renderDriverFace(face, data),
			renderExpanded: (holder, data) => renderDriverTable(holder, data)
		})
	}
	for (const collection of termdbConfig?.termCollections || []) {
		const tool = getTermCollectionTool(collection)
		// the mutation signatures of a sample are of its mutations
		tools.push(collection.name == TermTypeGroups.MUTATION_SIGNATURE ? { ...tool, assay: DNA_ASSAY } : tool)
	}
	for (const grid of termdbConfig?.sampleView?.termGrids || []) tools.push(getTermGridTool(grid))
	for (const k in q.singleSampleGenomeQuantification || {}) {
		tools.push({
			key: 'ssgq:' + k,
			// MethylationArray → Methylation Array
			title: (k.match(/[A-Z][a-z]+|[0-9]+/g) || [k]).join(' '),
			scope: 'sample',
			load: async ([sample], ctx) => {
				const { getSingleSampleGenomeQuantification } = await import('../plot.ssgq.js')
				try {
					return await getSingleSampleGenomeQuantification(
						ctx.termdbConfig,
						ctx.vocab.dslabel,
						k,
						toSsgqSample(sample),
						ctx.genome
					)
				} catch (e) {
					// as for disco, a sample without a data file is reported as an error by the route
					console.error(e)
					return null
				}
			},
			renderFace: (face, data) => renderSsgqFace(face, data),
			renderExpanded: async (holder, data, [sample], ctx) => {
				const { renderSingleSampleGenomeQuantification } = await import('../plot.ssgq.js')
				await renderSingleSampleGenomeQuantification(
					ctx.termdbConfig,
					ctx.vocab.dslabel,
					k,
					toSsgqSample(sample),
					data,
					holder,
					ctx.genome,
					null // geneName
				)
			}
		})
	}
	if (q.NIdata) {
		// the first template is the default, as the full brainImaging plot offers the others
		const refKey = Object.keys(q.NIdata.references || {})[0]
		if (refKey) {
			tools.push({
				key: 'brainImaging',
				title: 'Brain imaging',
				scope: 'sample',
				load: async ([sample], ctx) => {
					// only the samples with imaging files are drawn
					const available = await getBrainImagingSampleSet(ctx.vocab.genome, ctx.vocab.dslabel, refKey)
					if (!available.has(sample.sampleName)) return null
					// the face is one axial slice; expanding draws the full plot with all three views
					const { getDefaultSlices } = await import('../brainImaging.ts')
					const slice = getDefaultSlices(q.NIdata.references[refKey]).t
					const data = await dofetch3('termdb/brainImaging', {
						body: {
							genome: ctx.vocab.genome,
							dslabel: ctx.vocab.dslabel,
							refKey,
							t: slice,
							selectedSampleFileNames: [sample.sampleName + '.nii']
						}
					})
					// the route sends errors as a plain string
					if (!data || typeof data == 'string' || data.error) throw data?.error || data || 'no brain imaging data'
					const url = (Object.values(data.brainImage || {})[0] as any)?.url
					return url ? { url, slice } : null
				},
				renderFace: (face, data) => renderBrainImagingFace(face, data),
				renderExpanded: async (holder, _data, [sample], ctx) => {
					const brainImaging = await import('../plot.brainImaging.js')
					await brainImaging.default(
						ctx.termdbConfig,
						ctx.vocab.dslabel,
						refKey,
						{ sample_id: sample.sampleName },
						holder,
						ctx.genome
					)
				}
			})
		}
	}
	if (q.swimmer) {
		tools.push({
			key: 'swimmer',
			title: 'Swimmer plot',
			scope: 'patient',
			load: async (samples, ctx) => {
				const { fetchSwimmerLanes } = await import('../swimmer.ts')
				// no user filter: the samples are already chosen; the route still applies access control
				const result = await fetchSwimmerLanes({
					genome: ctx.vocab.genome,
					dslabel: ctx.vocab.dslabel,
					samples: samples.map(s => s.sampleName),
					// set when opened from a swimmer plot, to show the same time reference; unset: the ds default
					timeReference: ctx.config.swimmerTimeReference
				})
				return result.lanes.length ? result : null
			},
			renderFace: (face, data, _samples, ctx, active) => renderSwimmerFace(face, data, ctx, active.sampleName),
			renderExpanded: async (holder, data, _samples, ctx, active) => {
				const { SwimmerRenderer, getDefaultSwimmerSettings } = await import('../swimmer.ts')
				const div = holder.append('div').attr('data-testid', 'sjpp-sampleview-swimmer')
				const renderer = new SwimmerRenderer(ctx.app, {
					plotDiv: div.append('div').style('padding', '10px'),
					noteDiv: div.append('div').style('padding', '0 20px').style('font-size', '.9em').style('opacity', 0.7),
					tip: new Menu({ padding: '5px' })
				})
				// one renderer per drawing: reopening the tile replaces the one of the previous opening
				swimmerRenderers.get(data)?.destroy()
				swimmerRenderers.set(data, renderer)
				ctx.onDestroy(() => renderer.destroy())
				// fit the expanded card: its width less the sample names (about 200px), the legend and paddings
				const settings = getDefaultSwimmerSettings()
				const width = holder.node().clientWidth
				if (width) settings.plotWidth = Math.max(300, Math.min(settings.plotWidth, width - SWIMMER_SIDES_W))
				renderer.update({
					swimmer: ctx.termdbConfig.queries.swimmer,
					settings,
					lanes: data.lanes,
					timeReference: data.timeReference,
					// the chosen sample's linked events (e.g. its CSF collection) stand out
					highlightSample: active.sampleName
				})
			}
		})
	}
	if (q.trackLst?.facets?.length) tools.push(getTrackTool())
	if (q.singleCell) tools.push(getSingleCellTool())
	if (q.singleCell?.LR || q.singleCell?.spatialLR) tools.push(getLRTool())
	if (q.w2) tools.push(getWsiTool())
	// genes and gene sets outlying in the sample; termdb.config sets each flag only with its data file
	const outliers = termdbConfig?.sampleView?.outliers
	if (outliers?.ssGSEA) tools.push({ ...getOutlierTool('ssGSEA', 'ssGSEA'), assay: EXPRESSION_ASSAY })
	if (outliers?.geneExpression)
		tools.push({ ...getOutlierTool('geneExpression', 'Gene expression'), assay: EXPRESSION_ASSAY })
	if (q.junction) tools.push(getSplicingTool())
	for (const plot of termdbConfig?.scatterplots || []) {
		// per-sample plots (bySample) are named by their sample: added below as one tile for the chosen sample
		if (termdbConfig.scatterplotsBySample) break
		tools.push(getScatterTool(plot))
	}
	if (termdbConfig?.scatterplotsBySample) tools.push(getBySampleScatterTool())
	return tools
}

/** The assays of a dataset, in the order of their columns: those of its tools that are drawn for the chosen sample,
 * and those of terms alone (termdbConfig.sampleView.assays), which may add terms to the assay of a tool by its
 * name. The assays of the tools of all datasets are first, then those of the dataset in the order of the tiles */
export function getSampleAssays(tools: SampleTool[], termdbConfig: any): SampleAssay[] {
	const assays = new Map<string, SampleAssay>()
	const getAssay = (name: string) => {
		if (!assays.has(name)) assays.set(name, { name, tools: [], termIds: [] })
		return assays.get(name)!
	}
	for (const tool of tools) if (tool.scope == 'sample') getAssay(tool.assay || tool.title).tools.push(tool)
	for (const assay of termdbConfig?.sampleView?.assays || []) getAssay(assay.name).termIds.push(...assay.termIds)
	const getRank = (assay: SampleAssay) => {
		const i = ASSAY_ORDER.indexOf(assay.name)
		return i == -1 ? ASSAY_ORDER.length : i
	}
	// a stable sort: assays that are not of all datasets stay in their order
	return [...assays.values()].sort((a, b) => getRank(a) - getRank(b))
}

/** the sample's tracks in the genome browser's track table (queries.trackLst), e.g. its DNA methylation
 * array signal. The face lists the track names; expanded is the genome browser as when launched from the charts,
 * as a child plot of sample view with a fixed, hidden local filter of the sample. Left out when the sample has no track */
function getTrackTool(): SampleTool<{ tracks: any[] }> {
	return {
		key: 'genomeBrowser',
		title: 'Genome browser',
		scope: 'sample',
		/* the tracks of the expanded browser's track table, requested as the browser requests them: with its filter,
		which the server resolves (e.g. a patient's tracks are those of its samples). A new browser has no chosen
		sample types */
		load: async ([sample], ctx) => {
			const { filter } = await getGbConfig(sample)
			// joined with the global filter, as the browser joins them (GB.getState())
			const termfilter = getCombinedTermFilter(ctx.app.getState(), filter)
			const facets = await fetchFacetData(ctx.app.vocabApi, ctx.termdbConfig.queries.trackLst.facets, {
				filter: getNormalRoot(termfilter.filter)
			})
			const tracks = facets.flatMap(f => f.tracks)
			return tracks.length ? { tracks } : null
		},
		renderFace: (face, data) => renderTrackFace(face, data.tracks),
		// as a child plot keyed by the sample, each sample keeps its own browser
		renderExpanded: async (holder, _data, [sample], ctx) =>
			ctx.mountChildPlot(holder, 'genomeBrowser:' + sample.sampleName, await getGbConfig(sample))
	}
}

/** the config of the genome browser of a sample, whose filter also chooses the tracks of the tile face */
async function getGbConfig(sample: Sample) {
	const { getSampleFilter } = await import('#mass/groups')
	return {
		chartType: 'genomeBrowser',
		// its local filter of only the sample is not shown, so the plot cannot be widened beyond it
		hidePlotFilter: true,
		filter: getSampleFilter(sample.sampleId)
	}
}

/** the sample's RNA splicing (queries.junction). Left out when the sample has no junction data.
 * On a dataset with the notable splice events of each sample (queries.junction.sampleEvents), the face lists the
 * first events of the sample, and expanded is the table of its events above the genome browser with the junction
 * track of the sample at the chosen event, see sampleView.splicing.ts. Without them, or for a sample that has none,
 * the face is blank and expanded is that browser, which starts with its gene search */
function getSplicingTool(): SampleTool<SplicingData> {
	return {
		key: 'rnaSplicing',
		title: 'RNA splicing',
		scope: 'sample',
		assay: EXPRESSION_ASSAY,
		load: async ([sample], ctx) => {
			if (!(await hasJunctions(sample, ctx))) return null
			if (!ctx.termdbConfig.queries.junction.sampleEvents) return {}
			try {
				return await fetchSampleEvents(sample, ctx)
			} catch (e) {
				// the junctions of the sample are still shown, without its events
				console.error(e)
				return {}
			}
		},
		renderFace: (face, data) => renderSplicingFace(face, data),
		renderExpanded: (holder, data, [sample], ctx) => {
			// as a child plot keyed by the sample, each sample keeps its own browser
			if (!data.events?.length) {
				if (data.events) renderNoSplicingEvents(holder, data)
				return ctx.mountChildPlot(holder, 'rnaSplicing:' + sample.sampleName, getSplicingGbConfig(sample, ctx))
			}
			/* and each event of the sample its own, at the event, as the browser of a child plot is not moved from
			here. Only that of the shown event is kept: the one of the event shown before is removed first */
			const eventKeyPrefix = `rnaSplicing:${sample.sampleName}:`
			return renderSplicingEvents(holder, data, async (browserHolder, event) => {
				const locus = getEventLocus(event, ctx.genome?.chrlookup?.[event.chr.toUpperCase()]?.len)
				const key = `${eventKeyPrefix}${locus.chr}:${locus.start}-${locus.stop}`
				// the mutation track stays on from the browser of the event shown before, which is removed
				const showMutations = ctx.app
					.getState()
					.plots.some(
						(p: any) =>
							p.parentId === ctx.config.id &&
							typeof p.childKey == 'string' &&
							p.childKey.startsWith(eventKeyPrefix) &&
							p.snvindel?.shown
					)
				await ctx.unmountChildPlots(eventKeyPrefix, key)
				return ctx.mountChildPlot(browserHolder, key, getSplicingGbConfig(sample, ctx, locus, showMutations))
			})
		}
	}
}

/** whether the sample has junctions that the request may read. Asked as the junction track of the sample asks for
 * its junctions (termdb/junctions with sampleName), at one base, as only whether it answers matters: the route
 * reports a sample that is not in the junction file, or that the request may not read, as an error */
async function hasJunctions(sample: Sample, ctx: ToolContext): Promise<boolean> {
	const { chr, start } = ctx.termdbConfig.queries.defaultCoord
	const body = {
		genome: ctx.vocab.genome,
		dslabel: ctx.vocab.dslabel,
		sampleName: sample.sampleName,
		rglst: [{ chr, start, stop: start + 1 }]
	}
	const data = await dofetch3('termdb/junctions', { body })
	return !data.error
}

/** the config of the genome browser of the junctions of a sample: its junction track (client/j2 with sampleName)
 * is the only track shown. With a locus, the browser starts there, in genomic mode; else with its gene search. On a
 * dataset with a mutation track, the Mutation checkbox in the control panel of the browser shows that of the sample
 * (client/mds3 with sampleName), e.g. for the variant at a splice site of an event; showMutations: it is shown to
 * start with */
export function getSplicingGbConfig(
	sample: Sample,
	ctx: Pick<ToolContext, 'termdbConfig'>,
	locus?: Locus,
	showMutations = false
) {
	const snvindel = ctx.termdbConfig.queries?.snvindel
	return {
		chartType: 'genomeBrowser',
		...(locus ? { geneSearchResult: locus, blockIsProteinMode: false } : {}),
		tracks: [{ type: 'j2', sampleName: sample.sampleName }],
		/* without what the browser has of the samples of the dataset: the tracks of their mutations (svfusion: that of a
		dataset without snvindel), junctions and methylation, the track table, the LD maps, and the sample types and
		the local filter that choose the samples. The mutation track of the sample is hidden unless showMutations; not offered
		on a dataset whose track is of data computed for groups of samples (snvindel.details). The query of the dataset is
		cloned, as the browser does with its own: the config is edited in the state, and termdbConfig is frozen */
		snvindel:
			snvindel && !snvindel.details
				? { ...structuredClone(snvindel), shown: showMutations, sampleName: sample.sampleName }
				: null,
		svfusion: { shown: false },
		junction: null,
		trackLst: null,
		ld: null,
		hideSampleTypeSelect: true,
		hidePlotFilter: true
	}
}

/** the sample's single-cell data (queries.singleCell). The face is a static cover; expanded is the single-cell
 * app opened on the sample, as from the omnisearch "Single cell" button, as a child plot of sample view with a
 * fixed local filter of the sample, so its sample table lists only the sample. Left out when the sample has
 * no single-cell data, or when its only single-cell data is a ligand-receptor result, which has its own tile */
function getSingleCellTool(): SampleTool<{ item: { sID: string; eID?: string } }> {
	return {
		key: 'singleCell',
		title: 'Single cell',
		scope: 'sample',
		assay: SCRNA_ASSAY,
		load: async ([sample], ctx) => {
			const item = (await getSingleCellItems(ctx)).get(sample.sampleName)
			if (!item) return null
			const sc = ctx.termdbConfig.queries.singleCell
			if ((sc.LR || sc.spatialLR) && (await hasOnlyLRPlot(item, ctx))) {
				const spatial = ctx.termdbConfig.queries.w2
					? await dofetch3('termdb/wsiBySample', {
							body: {
								genome: ctx.vocab.genome,
								dslabel: ctx.vocab.dslabel,
								sample_id: item.sID,
								imageType: 'spatial'
							}
					  })
					: null
				if (spatial?.error) throw spatial.error
				if (!(spatial?.images || []).some(i => i.type == 'spatial' && i.spatialData)) return null
			}
			return { item }
		},
		renderFace: face => renderSingleCellFace(face),
		renderExpanded: async (holder, data, [sample], ctx) => {
			const { getSampleFilter } = await import('#mass/groups')
			// as a child plot keyed by the sample, each sample keeps its own app; its local filter of only the
			// sample is not shown
			return ctx.mountChildPlot(holder, 'sc:' + sample.sampleName, {
				chartType: 'sc',
				// no sample table: the app is fixed to the sample
				settings: { sc: { item: data.item, hideItemTable: true } },
				hidePlotFilter: true,
				filter: getSampleFilter(sample.sampleId)
			})
		}
	}
}

/** whether the ligand-receptor result is the only single-cell data of a sample: the single-cell app would then
 * only offer the plot of the "Cell-cell communication" tile. Asked as the app asks which plots a sample has */
async function hasOnlyLRPlot(item: { sID: string; eID?: string }, ctx: ToolContext): Promise<boolean> {
	const data = await dofetch3('termdb/singleCell/data', {
		body: {
			genome: ctx.vocab.genome,
			dslabel: ctx.vocab.dslabel,
			checkPlotAvailability: true,
			plots: (ctx.termdbConfig.queries.singleCell.data?.plots || []).map(p => p.name),
			sample: item
		}
	})
	if (data.error) throw data.error
	return isOnlyLRPlot(data.plots || [])
}

/** whether the plots that a sample has (termdb/singleCell/data with checkPlotAvailability) are the
 * ligand-receptor plot alone */
export function isOnlyLRPlot(plots: { name: string }[]): boolean {
	return plots.length > 0 && plots.every(p => p.name == SINGLECELL_LR_PLOT_NAME)
}

/** the ligand-receptor cell-cell communication of the sample (queries.singleCell.LR). The face is the chord of
 * its lineage-level cell groups; expanded is the chord plot, as from the "Cell-cell communication" button of the
 * single-cell app, as a child plot of sample view. Left out when the sample has no result */
function getLRTool(): SampleTool<SingleCellLRSampleData> {
	return {
		key: 'ligandReceptor',
		title: 'Cell-cell communication',
		scope: 'sample',
		assay: SCRNA_ASSAY,
		load: async ([sample], ctx) => {
			const body = { genome: ctx.vocab.genome, dslabel: ctx.vocab.dslabel, sample: sample.sampleName }
			const data = await dofetch3('termdb/singleCell/LR', { body })
			if (data.error) throw data.error
			return data.nodata ? null : data
		},
		// with the cell groups of the set that the result is of
		renderFace: (face, data, _samples, ctx) =>
			renderLRFace(face, data, ctx.termdbConfig.queries.singleCell[data.resultSet || 'LR'].groups),
		// as a child plot keyed by the sample, each sample keeps its own plot and settings
		renderExpanded: (holder, _data, [sample], ctx) =>
			ctx.mountChildPlot(holder, 'lrChord:' + sample.sampleName, {
				chartType: 'lrChord',
				sample: { sID: sample.sampleName },
				hidePlotFilter: true
			})
	}
}

/** the single-cell selection of each sample by its name, by app, requested once for all samples */
const singleCellItems = new WeakMap<object, Promise<Map<string, { sID: string; eID?: string }>>>()

/** the selection of the single-cell app ({sID, eID}) by sample name, as the omnisearch makes it
 * (server/src/chat/search.ts getSingleCellSamples()) but matching names exactly: a sample, with its first
 * experiment, and each experiment by its own sample name. Combined results (isMetaResult, e.g. all leukemic
 * cells) are not samples */
function getSingleCellItems(ctx: ToolContext): Promise<Map<string, { sID: string; eID?: string }>> {
	let items = singleCellItems.get(ctx.app)
	if (!items) {
		items = (async () => {
			// no user filter: the samples are already chosen
			const body = { genome: ctx.vocab.genome, dslabel: ctx.vocab.dslabel }
			const data = await dofetch3('termdb/singleCell/samples', { body })
			if (data.error) throw data.error
			return getSingleCellItemMap(data.samples || [])
		})()
		// a failed request is made again for the next sample
		items.catch(() => singleCellItems.delete(ctx.app))
		singleCellItems.set(ctx.app, items)
	}
	return items
}

/** the single-cell app selection by sample name from the termdb/singleCell/samples response, see
 * getSingleCellItems() */
export function getSingleCellItemMap(samples: any[]): Map<string, { sID: string; eID?: string }> {
	const map = new Map<string, { sID: string; eID?: string }>()
	for (const s of samples) {
		if (s.sample == null || s.isMetaResult) continue
		const experiments = Array.isArray(s.experiments) ? s.experiments : []
		const eID = experiments[0]?.experimentID
		map.set(String(s.sample), { sID: String(s.sample), ...(eID ? { eID: String(eID) } : {}) })
		for (const e of experiments) {
			if (e?.sampleName == null) continue
			map.set(String(e.sampleName), {
				sID: String(e.sampleName),
				...(e.experimentID ? { eID: String(e.experimentID) } : {})
			})
		}
	}
	return map
}

/** the sample's plain whole-slide images (queries.w2 wsiFolder; its spatial images are reached through the
 * single-cell tile). The face is the thumbnail of its first slide; expanded is the slide viewer fixed to the
 * sample, as from the omnisearch "Whole Slide Images" button. Left out when the sample has no plain slide */
function getWsiTool(): SampleTool<{ images: { fileName: string; thumbnail: string }[] }> {
	return {
		key: 'wsi',
		title: 'Whole slide images',
		scope: 'sample',
		load: async ([sample], ctx) => {
			if (!(await getWsiSamples(ctx)).has(sample.sampleName)) return null
			const body = { genome: ctx.vocab.genome, dslabel: ctx.vocab.dslabel, sample_id: sample.sampleName }
			const data = await dofetch3('termdb/wsiBySample', { body })
			if (data.error) throw data.error
			const images = (data.images || []).filter(i => i.type == 'wsi')
			return images.length ? { images } : null
		},
		renderFace: (face, data) => renderWsiFace(face, data.images),
		renderExpanded: (holder, _data, [sample], ctx) =>
			// as a child plot keyed by the sample, each sample keeps its own viewer
			ctx.mountChildPlot(holder, 'wsi:' + sample.sampleName, {
				chartType: 'wsi',
				sample: { sID: sample.sampleName },
				imageType: 'wsi'
			})
	}
}

/** the names of the samples with plain whole-slide images, by app, requested once for all samples */
const wsiSamples = new WeakMap<object, Promise<Set<string>>>()

/** the samples with plain whole-slide images on disk, listed by termdb/wsiBySample without a sample */
function getWsiSamples(ctx: ToolContext): Promise<Set<string>> {
	let samples = wsiSamples.get(ctx.app)
	if (!samples) {
		samples = (async () => {
			const body = { genome: ctx.vocab.genome, dslabel: ctx.vocab.dslabel }
			const data = await dofetch3('termdb/wsiBySample', { body })
			if (data.error) throw data.error
			return new Set<string>((data.samples || []).map(s => String(s.sampleId)))
		})()
		// a failed request is made again for the next sample
		samples.catch(() => wsiSamples.delete(ctx.app))
		wsiSamples.set(ctx.app, samples)
	}
	return samples
}

/** data of a scatter tile: the plot and its sampleScatter response */
type ScatterTileData = { plot: any; result: any }

/** a prebuilt scatter plot containing any of the shown samples (patient-level): the face is the plot's
 * dots, expanded is the full scatter plot as a child plot
 * of sample view, highlighting the same samples. Plots without any of the samples get no tile */
function getScatterTool(plot: any): SampleTool<ScatterTileData> {
	return {
		key: 'scatter:' + plot.name,
		title: plot.name,
		scope: 'patient',
		load: async (samples, ctx) => {
			const data = await loadScatter(plot, ctx)
			const names = new Set(samples.map(s => s.sampleName))
			return scatterSamples(data.result).some(c => names.has(c.sample)) ? data : null
		},
		renderFace: (face, data, samples, ctx, active) =>
			renderScatterFace(
				face,
				data.result,
				samples.map(s => s.sampleName),
				active.sampleName
			),
		renderExpanded: async (holder, data, samples, ctx, active) =>
			ctx.mountChildPlot(holder, 'scatter:' + plot.name, {
				...(await getScatterChildConfig(data.plot, holder)),
				highlightSamples: samples.map(s => s.sampleName),
				emphasizedSample: active.sampleName
			})
	}
}

/** a per-sample (bySample) plot: one plot per sample, named by it, where the sample is the only cohort
 * dot among a reference cloud. One tile for the chosen sample, left out when it has no plot */
function getBySampleScatterTool(): SampleTool<ScatterTileData> {
	return {
		key: 'scatter:bySample',
		title: 'Sample scatter',
		scope: 'sample',
		load: async ([sample], ctx) => {
			const plot = ctx.termdbConfig.scatterplots.find(p => p.name == sample.sampleName)
			return plot ? await loadScatter(plot, ctx) : null
		},
		// the plot's own sample is its cohort dot among the reference cloud
		renderFace: (face, data) => {
			const own = scatterSamples(data.result).filter(c => !c.isRef && c.sample)
			renderScatterFace(
				face,
				data.result,
				own.map(c => c.sample)
			)
		},
		renderExpanded: async (holder, data, [sample], ctx) =>
			// the plot labels its own sample; as a child plot keyed by the sample, each sample keeps its own
			ctx.mountChildPlot(
				holder,
				'scatter:bySample:' + sample.sampleName,
				await getScatterChildConfig(data.plot, holder)
			)
	}
}

async function loadScatter(plot: any, ctx: ToolContext): Promise<ScatterTileData> {
	const config = await getScatterChildConfig(plot)
	// as in the scatter getPlotConfig(): a ds term wrapper such as { id } is filled before requesting data
	const { fillTermWrapper } = await import('#termsetting')
	if (config.colorTW) await fillTermWrapper(config.colorTW, ctx.app.vocabApi)
	if (config.shapeTW) await fillTermWrapper(config.shapeTW, ctx.app.vocabApi)
	const result = await ctx.app.vocabApi.getScatterData({
		name: plot.name,
		colorTW: config.colorTW,
		colorColumn: config.colorColumn,
		shapeTW: config.shapeTW,
		filter: ctx.filter,
		chartType: 'sampleScatter'
	})
	if ('error' in result || !result.result) throw result.error || 'No scatter data received'
	return { plot, result: result.result }
}

/** the dots of all charts of a sampleScatter response */
function scatterSamples(result: any): any[] {
	return Object.values(result).flatMap((chart: any) => chart.samples || [])
}

/** sampleScatter config of a prebuilt plot as a child plot of sample view, which has no filter of its own.
 * Given the holder of an expanded tile, the chart is sized to about fit it: its width less the tools, axes and
 * a typical legend. A wider legend or the opened settings make the tile scroll sideways */
async function getScatterChildConfig(plot: any, holder?: any) {
	const { getScatterPlotConfig } = await import('../scatter/scatter.ts')
	const config: any = { ...getScatterPlotConfig(plot), hidePlotFilter: true }
	const width = holder?.node().clientWidth
	if (width) {
		const size = Math.round(Math.max(300, Math.min(600, width - SCATTER_SIDES_W)))
		config.settings = {
			...config.settings,
			sampleScatter: { ...config.settings?.sampleScatter, svgw: size, svgh: size }
		}
	}
	return config
}

/** the sample argument of plot.ssgq.js */
function toSsgqSample(sample: Sample) {
	return { sample_id: sample.sampleName }
}

/** what termdb/singleSampleMutation has of a sample:
 * - events: its response with the mutations of the sample (mlst[], which may be empty)
 * - assayed: the sample has no mutation data, and the dataset tells that it has genomic alteration assays, of these
 *   dt values (assayDts[] of the response): it was assayed, and no alteration was found */
export type SampleMutations = { kind: 'events'; data: any } | { kind: 'assayed'; assayDts: number[] }

/** the pending termdb/singleSampleMutation requests of sample view, by app and sample, which the tools that show the
 * mutations of a sample (disco, drivers) share: their loads start in the same render, and each keeps the data */
const mutationRequests = new WeakMap<object, Map<string, Promise<SampleMutations>>>()

/** rejects with the error of the response, but for a sample without mutation data that has assays */
function getSampleMutations(sample: Sample, ctx: ToolContext): Promise<SampleMutations> {
	let requests = mutationRequests.get(ctx.app)
	if (!requests) {
		requests = new Map()
		mutationRequests.set(ctx.app, requests)
	}
	const key = ctx.vocab.dslabel + '\t' + sample.sampleName
	let request = requests.get(key)
	if (!request) {
		request = import('../plot.disco.js')
			.then(({ fetchSingleSampleMutation }) =>
				fetchSingleSampleMutation(ctx.termdbConfig, ctx.vocab.dslabel, toDiscoSample(sample), ctx.genome)
			)
			.then(toSampleMutations)
		// a later load, e.g. after the filter changes, makes a new request
		const pending = requests
		request.finally(() => pending.delete(key)).catch(() => {})
		requests.set(key, request)
	}
	return request
}

/** classifies a termdb/singleSampleMutation response; throws its error, see getSampleMutations() */
export function toSampleMutations(response: any): SampleMutations {
	if (response.error) {
		if (response.assayDts?.length) return { kind: 'assayed', assayDts: response.assayDts }
		throw response.error
	}
	if (!Array.isArray(response.mlst)) throw 'data.mlst is not array'
	return { kind: 'events', data: response }
}

/** the note of the disco tile of a sample that was assayed and has no mutation data, with the names of its assays */
export function getAssayedNote(assayDts: number[]): string {
	return `No alterations found. Assayed for: ${assayDts.map(dt => dt2label[dt] || `dt ${dt}`).join(', ')}`
}

/** the sample argument of plot.disco.js */
function toDiscoSample(sample: Sample) {
	return { sample_id: sample.sampleName }
}
