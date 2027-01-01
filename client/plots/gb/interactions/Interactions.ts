import type { MassAppApi } from '#mass/types/mass'
import { getNormalRoot } from '#filter'
import { sanitizeTrackLstConfig } from '../trackLst.ts'
import { locusOf } from '../view/View.ts'
import { getViewModeId, getAxisRanges, type AxisRange } from '../../../mds3/viewMode.ts'
import { copySampleColumns, type SampleColumn } from '../../../mds3/sampleColumns.ts'
import { copyDivideBy, type DivideBy } from '../../../mds3/sampleGroups.ts'
import { defaultTrackMode, type TrackMode } from '../../../mds3/trackMode.ts'

export type Mds3Choices = {
	mode?: TrackMode
	viewMode?: string
	axisRanges?: AxisRange[]
	mclassHiddenValues?: (string | number)[]
	/** missing for the default columns */
	sampleColumns?: SampleColumn[]
	/** missing for the default of the dataset */
	sampleDivideBy?: DivideBy
}

export class Interactions {
	app: MassAppApi
	dom: any
	id: string
	/** the facet tables as last fetched, each with its tracks[], see GB.getFacetData() */
	facetData: any[] = []
	facetTrackNames = new Set<string>()
	constructor(app: MassAppApi, dom: any, id: string) {
		this.app = app
		this.dom = dom
		this.id = id
	}

	setFacetData(facetData: any[]) {
		this.facetData = facetData
		this.facetTrackNames = new Set()
		for (const facet of facetData) {
			for (const track of facet.tracks || []) {
				if (track.name) this.facetTrackNames.add(track.name)
			}
		}
	}

	/** names of the facet tracks shown, as of now: a menu that lists them can stay open across dispatches */
	getActiveFacetTracks(): string[] {
		const config = this.app.getState().plots.find(p => p.id === this.id)
		return config?.trackLst?.activeTracks || []
	}

	/** shows a facet track, or hides one that is shown; returns whether it is now shown */
	toggleFacetTrack(name: string): boolean {
		const activeTracks = this.getActiveFacetTracks()
		const shown = activeTracks.includes(name)
		this.launchFacet({
			trackLst: {
				activeTracks: shown ? activeTracks.filter(n => n != name) : [...activeTracks, name],
				removeTracks: shown ? [name] : []
			}
		})
		return !shown
	}

	onCoordinateChange = (rglst, blockInstance?) => {
		if (!rglst?.length) return
		const config: any = {
			geneSearchResult: { chr: rglst[0].chr, start: rglst[0].start, stop: rglst[0].stop }
		}
		const block = getBlockState(blockInstance, rglst)
		if (block) config.block = block
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config
		})
	}

	onGeneSearch = (result, blockIsProteinMode) => {
		const config: any = {
			geneSearchResult: result,
			blockIsProteinMode,
			block: { rglst: [] },
			// the block is launched, and gets the space
			controlPanelOpen: false
		}
		const plot = this.app.getState().plots.find(p => p.id === this.id)
		// a new locus to test the junctions over; navigation (onCoordinateChange) leaves it
		const groupRegion = locusOf(result)
		if (groupRegion && plot?.junction) config.junction = { groupRegion }
		/* a methylation track that is on takes the gene searched, for its expression, and keeps its other settings. A
		search does not turn the track on: that is done from the control panel, see launchMethylationTrack() */
		if (plot?.tracks?.some(t => t.type == 'dnameth')) {
			const gene = this.expressionGene(result)
			config.tracks = plot.tracks.map(t => (t.type == 'dnameth' ? { ...t, gene } : t))
		}
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config
		})
	}

	// copied from "GB.ts", should try to inherit it instead
	getState(appState) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw `No plot with id='${this.id}' found`
		return {
			config,
			filter: getNormalRoot(appState.termfilter.filter),
			vocab: appState.vocab
		}
	}

	maySaveTrackUpdatesToState = blockInstance => {
		/* following changes will be saved in state:
		- when a mds3 subtk is created/updated, its tk.filterObj should be saved to state so it can be recovered from session
		- choices made in the menus and legend of the mds3 track and of each subtk, see getMds3Choices(), so they are kept when a
		  filter change rebuilds the block
		- a facet track is removed by user via block ui */
		if (!blockInstance) return
		// since maySaveTrackUpdatesToState() is used as callback in block.js,
		// this.state.config will become stale; therefore need to regenerate
		// live plot state
		const state = this.getState(this.app.getState())
		const config = structuredClone(state.config)
		sanitizeTrackLstConfig(config)
		config.subMds3Tks = []
		for (const t of blockInstance.tklst) {
			// user can add a mds3 track of another dataset to the block, which is not kept in state
			if (t.type != 'mds3' || t.dslabel != state.vocab?.dslabel) continue
			const { mode, viewMode, axisRanges, mclassHiddenValues, sampleColumns, sampleDivideBy } = getMds3Choices(t)
			if (!t.subtk) {
				/* "main" track, store in config root, also when the track has no filter.
				do not add this track to subMds3Tks[], as it would cause an issue of auto-creating unwanted subtk on global filter change */
				if (mode) config.mds3Mode = mode
				if (viewMode) config.mds3ViewMode = viewMode
				if (axisRanges) config.mds3AxisRanges = axisRanges
				if (mclassHiddenValues) config.mclassHiddenValues = mclassHiddenValues
				if (sampleColumns) config.mds3SampleColumns = sampleColumns
				if (sampleDivideBy) config.mds3SampleDivideBy = sampleDivideBy
			} else if (t.filterObj) {
				// sub track
				const subtk: any = { filterObj: t.filterObj }
				if (mode) subtk.mode = mode
				if (viewMode) subtk.viewMode = viewMode
				if (axisRanges) subtk.axisRanges = axisRanges
				if (mclassHiddenValues) subtk.mclassHiddenValues = mclassHiddenValues
				if (sampleColumns) subtk.sampleColumns = sampleColumns
				if (sampleDivideBy) subtk.sampleDivideBy = sampleDivideBy
				config.subMds3Tks.push(subtk)
				// filter0?
			}
		}
		// the gene, sort and row annotation chosen in the methylation track's menu
		const dnameth = blockInstance.tklst.find(t => t.type == 'dnameth')
		const savedDnameth = config.tracks?.find(t => t.type == 'dnameth')
		if (dnameth && savedDnameth)
			Object.assign(savedDnameth, { gene: dnameth.gene, sortBy: dnameth.sortBy, annotationTw: dnameth.annotationTw })
		// removed with the block's Remove Track: gone from the state too, so that it does not come back
		else if (savedDnameth) config.tracks = config.tracks.filter(t => t.type != 'dnameth')
		// the heatmap choice of the junction track's menu; not of the track of a group of an analysis or of one sample
		const j2 = blockInstance.tklst.find(
			t => t.type == 'j2' && t.dslabel == state.vocab?.dslabel && !t.diffSplice && !t.sampleName
		)
		if (j2 && config.junction) config.junction.sampleHeatmap = !!j2.sampleHeatmap
		// whether the control panel shows a choice that was changed in the block
		let isPanelStale = (config.mds3Mode || defaultTrackMode) != (state.config.mds3Mode || defaultTrackMode)
		if (config.trackLst?.activeTracks && this.facetTrackNames.size) {
			/* active facet tracks are inuse; if user deletes such tracks from block ui, remove from activeTracks. One the
			facet data leaves out, e.g. of a sample type that is not chosen or of a sample the filter leaves out, is not in
			the block for that reason, and stays active to come back with it */
			const newLst = config.trackLst.activeTracks.filter(
				n => !this.facetTrackNames.has(n) || blockInstance.tklst.find(i => i.name == n)
			)
			// if user re-adds a facet track from block ui (e.g. block.tk.menu), add it back to activeTracks
			for (const t of blockInstance.tklst) {
				if (t.name && this.facetTrackNames.has(t.name) && !newLst.includes(t.name)) {
					newLst.push(t.name)
				}
			}
			if (
				newLst.length != config.trackLst.activeTracks.length ||
				newLst.some(n => !config.trackLst.activeTracks.includes(n))
			) {
				isPanelStale = true
			}
			config.trackLst.activeTracks = newLst
		}
		if (isPanelStale) {
			// a facet track was added or removed via block ui (e.g. block.tk.menu), or the mode was changed in the menu of the
			// mutation track; must dispatch so the control panel re-renders to reflect the change
			this.app.dispatch({
				type: 'plot_edit',
				id: this.id,
				config
			})
		} else {
			this.app.save({
				type: 'plot_edit',
				id: this.id,
				config
			})
		}
	}

	launchFacet = config => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config
		})
	}

	launchVariantTrack = toDisplay => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { snvindel: { shown: toDisplay } }
		})
	}

	/** the mode of the main mds3 track, see updateTrackMode() */
	setTrackMode = (mds3Mode: TrackMode) => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { mds3Mode }
		})
	}

	/** ld: what to change. shown: whether to show any LD track; tracks: each with whether to show it then */
	launchLd = (ld: { shown?: boolean; tracks?: { name: string; shown: boolean }[] }) => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { ld }
		})
	}

	launchJunctionTrack = shown => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { junction: { shown } }
		})
	}

	// the searched gene for the methylation track, which asks for its expression: none on a dataset without expression
	expressionGene(geneSearchResult) {
		return this.app.vocabApi.termdbConfig?.queries?.geneExpression ? geneSearchResult?.geneSymbol : undefined
	}

	/* The methylation track is one of config.tracks[], where a launcher also puts it, e.g. with the groups of a
	volcano. Shown from the control panel, it takes the gene of the gene search, for that gene's expression. */
	launchMethylationTrack = shown => {
		const config = this.app.getState().plots.find(p => p.id === this.id)
		const tracks = (config.tracks || []).filter(t => t.type != 'dnameth')
		if (shown) tracks.push({ type: 'dnameth', name: 'Methylation', gene: this.expressionGene(config.geneSearchResult) })
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { tracks }
		})
	}

	/** kept in the config without a rerender, as the control panel opens and closes by itself */
	saveControlPanelOpen = (controlPanelOpen: boolean) => {
		this.app.save({
			type: 'plot_edit',
			id: this.id,
			config: { controlPanelOpen }
		})
	}

	/** null when every sample type is chosen, see SectionsRenderer.renderSampleTypes() */
	setSampleTypes = (sampleTypes: number[] | null) => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { sampleTypes }
		})
	}

	launchGroupsFilter = groups => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { snvindel: { details: { groups } } }
		})
	}

	launchSnvIndelDetails = details => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { snvindel: { details } }
		})
	}

	launchVariantFilter = filter => {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { variantFilter: { filter } }
		})
	}
}

/* what the user chose for a mds3 track, in the form that is saved in state: tk.mode, the view mode of tk.skewer{}, the
fixed ranges of numeric Y axes, and the classes hidden from legend. each is undefined when the track, e.g. one that is not
initiated yet, does not have it. applied to a new track by applyMds3Choices() of View.ts */
function getMds3Choices(tk): Mds3Choices {
	const hidden = tk.legend?.mclass?.hiddenvalues
	return {
		mode: tk.mode,
		viewMode: getViewModeId(tk),
		axisRanges: getAxisRanges(tk),
		mclassHiddenValues: hidden && [...hidden],
		sampleColumns: copySampleColumns(tk),
		sampleDivideBy: copyDivideBy(tk)
	}
}

export function getBlockState(blockInstance, rglst) {
	const blockRglst = cloneRglst(blockInstance?.rglst || rglst)
	if (!blockRglst?.length) return null
	const block: any = { rglst: blockRglst }
	for (const key of ['startidx', 'stopidx', 'regionspace', 'gmmode']) {
		const value = blockInstance?.[key]
		if (value !== undefined) block[key] = value
	}
	if (blockInstance?.coord?.reverse !== undefined) block.coordReverse = blockInstance.coord.reverse
	return block
}

function cloneRglst(rglst) {
	if (!Array.isArray(rglst)) return null
	return rglst.map(r => {
		const r2: any = {
			chr: r.chr,
			start: r.start,
			stop: r.stop
		}
		for (const key of ['bstart', 'bstop', 'width', 'reverse', 'name']) {
			if (r[key] !== undefined) r2[key] = r[key]
		}
		return r2
	})
}

export function mayUpdateGroupTestMethodsIdx(state, d) {
	if (d.groups.length != 2) return // not two groups, no need to update test method
	// depending on types of two groups, may need to update test method
	const [g1, g2] = d.groups
	if (g1.type == 'info' || g2.type == 'info' || (g1.type == 'population' && g2.type == 'population')) {
		// if any group is INFO, or both are population, can only allow value difference and not fisher test
		const i = state.config.snvindel.details.groupTestMethods.findIndex(i => i.name == 'Allele frequency difference')
		if (i == -1) throw 'Allele frequency difference not found'
		d.groupTestMethodsIdx = i
	} else {
		// otherwise, do not change existing method idx
	}
}
