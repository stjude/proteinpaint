import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '#plots/PlotBase.js'
import { select } from 'd3-selection'
import { isNumericTerm, getDateStrFromNumber, ROOT_SAMPLE_TYPE } from '#shared/terms.js'
import { importPlot } from '#plots/importPlot.js'
import { makeTileGrid, makeTileCard, makeAsyncCard, tileExpandState, TilePlaceholder } from '../tileCard.ts'
import {
	getSampleTools,
	getSampleAssays,
	type Sample,
	type SampleAssay,
	type SampleTool,
	type ToolContext
} from './sampleView.tiles.ts'
import { showSamplePicker } from './samplePicker.ts'
import { renderSampleSwitcher, combineSampleData, type DataColumn, type SampleData } from './sampleView.switcher.ts'
import { formatSampleAliases, formatSampleNameWithAliases, sampleAliasLabel } from './sampleName.ts'

/*********************************************************************
 * sampleView
 *
 * All available data of a sample, as a grid of tiles: the dictionary
 * plus one tile per tool (disco, driver alterations, term collections, methylation array, brain
 * imaging, swimmer, genome browser, single cell, whole slide images, ssGSEA, gene expression
 * , RNA splicing, prebuilt scatter plots). The shown samples are the samples related
 * to the chosen sample: its root sample, e.g. the patient, and the samples under it
 * (or the samples passed in config.samples); a switcher picks the sample whose tiles
 * are shown, the patient too, while patient-level tiles (swimmer) cover all shown
 * samples. As a tree of the related samples, the switcher marks the samples that have
 * data of each assay of the dataset: that of a sample-level tool of the assay, e.g. the
 * disco plot of the DNA alterations.
 *
 * The sample is chosen before the plot is opened, e.g. in the menu of the
 * Sample View chart button, and is named in the sandbox header. A plot
 * without a sample shows the sample picker.
 *********************************************************************/

const root_ID = 'root'
/** dictionary values shown on the dictionary tile face */
const faceValuesLimit = 8

/** a tool's loaded data for a sample (or for all shown samples), kept to be drawn again
 * without refetching when the grid is redrawn; and its faces by the chosen sample, drawn once and moved
 * to each new card: a face may draw the full tool */
type Drawing = {
	ctx: ToolContext
	destroy: (() => void)[]
	data: Promise<any>
	faces: Map<string, { div: Element; done: Promise<void> }>
}

/** the samples related to a sample (e.g. its patient and the patient's samples), and their root sample (e.g. the
 * patient), which is the first of them; see TermdbRelatedSamplesResponse */
type RelatedSamples = { samples: Sample[]; root?: Sample }

class SampleView extends PlotBase implements RxComponent {
	static type = 'sampleView'

	type: string
	termsByCohort: any
	dom!: {
		header: any
		holder: any
		switcherDiv: any
		loadingDiv: any
		plotsDiv: any
	}
	vocabApi: any
	config!: any
	termsById!: Record<string, any>
	sampleDataByTermId!: Record<string, any>
	orderedVisibleTerms!: any[]
	tools!: SampleTool[]
	/** the assays of the dataset, of the tools and of terms, each a data column of the tree of the switcher */
	assays!: SampleAssay[]
	/** the shown samples: config.samples, else the samples related to the chosen sample */
	samples!: Sample[]
	/** the samples related to the first shown sample, whose root sample (e.g. the patient) fills in the dictionary */
	related?: RelatedSamples
	/** the sample whose tiles are shown */
	activeSample!: Sample
	/** by tool key + sample name(s); cleared when the shown samples change */
	drawings = new Map<string, Drawing>()
	/** all values of a sample, for the dictionary tile face and the download; cleared with the drawings */
	sampleValues = new Map<string, Promise<any>>()
	/** the shown samples, to know when the drawings are stale */
	samplesKey?: string
	/** whether a sample has a value of a term of an assay, by assay name + sample name; cleared with the drawings */
	assayTermData = new Map<string, Promise<SampleData>>()
	/** The turn of a shown sample to load the data of the assays for the data columns of the switcher, by sample
	 * name: it settles when the loads of the sample before it have ended, so that those of one sample run at a time.
	 * Replaced when the drawings are cleared */
	loadTurns = new Map<string, Promise<void>>()
	/** settles when the loads of the last sample with a turn have ended */
	lastTurnLoads: Promise<unknown> = Promise.resolve()
	/** used by tileExpandState() to reopen the expanded tile on rerender */
	expandedTileKey?: string | null
	/** child plots (e.g. the full prebuilt scatter of an expanded scatter tile) by key: each is created
	 * on first expand, then its live component is moved into the tile on every later expand. While out of the
	 * page (its tile collapsed), its components are parked out of this.components so that they are not updated */
	childPlots = new Map<string, { div: any; mounting?: Promise<void>; parked?: { [key: string]: any } }>()

	constructor(opts, api: ComponentApi) {
		super(opts, api)
		this.type = SampleView.type
		this.setDom(opts)
	}

	setDom(opts) {
		opts.holder.style('position', 'relative')
		const div = opts.holder.append('div').style('padding', '10px 20px')
		const switcherDiv = div.append('div').attr('data-testid', 'sjpp-sampleview-switcher').style('margin-bottom', '5px')
		const plotsDiv = div.append('div')

		// loading overlay shown over the sandbox while sample data is fetched;
		// reuses the shared .sjpp-loading-overlay box + .sjpp-spinner glyph
		const loadingDiv = opts.holder.append('div').attr('class', 'sjpp-loading-overlay').style('display', 'none')
		loadingDiv.append('div').attr('class', 'sjpp-spinner')

		this.dom = {
			header: opts.header,
			holder: opts.holder,
			switcherDiv,
			loadingDiv,
			plotsDiv
		}
	}

	async init(appState) {
		this.termsByCohort = {}
		this.tools = getSampleTools(appState.termdbConfig)
		this.assays = getSampleAssays(this.tools, appState.termdbConfig)
	}

	getState(appState) {
		const config = appState.plots?.find(p => p.id === this.id)
		const state: {
			config: any
			termfilter: any
			activeCohort: any
			hasVerifiedToken: any
			tokenVerificationPayload: any
			termdbConfig: any
			vocab: any
			toSelectCohort?: boolean
			cohortValuelst?: any
		} = {
			config,
			termfilter: appState.termfilter,
			// the cohort of the app, which the filter is of too: not of the plot, so that the terms are of the cohort
			// of the samples
			activeCohort: appState.activeCohort,
			hasVerifiedToken: this.app.vocabApi.hasVerifiedToken(),
			tokenVerificationPayload: this.app.vocabApi.tokenVerificationPayload,
			termdbConfig: appState.termdbConfig,
			vocab: appState.vocab
		}
		if (appState.termdbConfig.selectCohort) {
			state.toSelectCohort = true
			const choice = appState.termdbConfig.selectCohort.values[state.activeCohort]
			if (choice) {
				// a selection has been made
				state.cohortValuelst = choice.keys
			}
		}

		return state
	}

	async main() {
		this.renderHeader()
		if (this.mayRequireToken()) return
		this.config = structuredClone(this.state.config)
		if (!this.config.samples?.length && !this.config.sample) {
			this.renderSamplePrompt()
			return
		}
		this.dom.loadingDiv.style('display', '')
		try {
			await this.setSamples()
			const samples = this.samples
			// the drawings are of these samples, the filter and the cohort
			const samplesKey = JSON.stringify([
				samples.map(s => s.sampleName),
				this.state.termfilter?.filter,
				this.state.activeCohort
			])
			if (samplesKey !== this.samplesKey) {
				this.clearDrawings()
				this.samplesKey = samplesKey
			}
			this.activeSample = this.getActiveSample()

			this.termsById = this.getTermsById(this.state)
			this.sampleDataByTermId = {}
			const root = this.termsById[root_ID]
			root.terms = await this.requestTermRecursive(root)
			this.orderedVisibleTerms = this.getOrderedVisibleTerms()
		} finally {
			this.dom.loadingDiv.style('display', 'none')
		}

		this.renderSwitcher()
		// detach only the direct children: the cached drawings inside the cards are moved to the new grid
		this.dom.plotsDiv.node().replaceChildren()
		if (!this.activeSample) {
			this.dom.plotsDiv.append('div').style('color', '#6b7280').text('No accessible data for this sample.')
			return
		}
		const grid = makeTileGrid(this.dom.plotsDiv).attr('data-testid', 'sjpp-sampleview-tiles')
		this.renderDictionaryTile(grid)
		for (const tool of this.tools) {
			const toolSamples = tool.scope == 'patient' ? this.samples : [this.activeSample]
			const d = this.getDrawing(tool, toolSamples)
			const expand = tileExpandState(this, tool.key)
			const card = makeAsyncCard(grid, {
				title: tool.title,
				data: d.data,
				renderFace: (face, data) => this.renderFace(face, data, tool, toolSamples, d),
				renderExpanded: (holder, data) => tool.renderExpanded(holder, data, toolSamples, d.ctx, this.activeSample),
				open: expand.open,
				onToggle: open => {
					expand.onToggle!(open)
					if (!open) this.parkDetachedChildren()
				}
			})
			card.attr('data-testid', `sjpp-sampleview-tile-${tool.key}`)
		}
		// the grid is new: the child plot of an expanded tile is mounted again when the tile reopens
		this.parkDetachedChildren()
	}

	/** the chosen sample, or the number of samples passed in, in the sandbox header */
	renderHeader() {
		if (!this.dom.header) return
		const config = this.state.config
		const passed: Sample[] | undefined = config.samples?.length ? config.samples : undefined
		const name = passed
			? passed.length == 1
				? passed[0].sampleName
				: `${passed.length} samples`
			: config.sample?.sampleName
		this.dom.header.text(name ? `Sample View: ${name}` : 'Sample View')
	}

	/** a plot without a sample, e.g. of a session saved before choosing one: the sample picker */
	renderSamplePrompt() {
		this.dom.switcherDiv.selectAll('*').remove()
		this.dom.plotsDiv.node().replaceChildren()
		this.dom.plotsDiv.append('div').style('color', '#6b7280').text('Choose a sample to view its data.')
		showSamplePicker({
			holder: this.dom.plotsDiv,
			vocabApi: this.vocabApi,
			filter: this.state.termfilter?.filter,
			hasSampleAncestry: this.state.termdbConfig.hasSampleAncestry,
			// the shown samples are then the samples related to config.sample
			onSelect: sample =>
				this.app.dispatch({
					type: 'plot_edit',
					id: this.id,
					// no sample is chosen in the switcher yet, see getActiveSample()
					config: { sample, samples: null, activeSample: null }
				})
		})
	}

	/** the sample whose tiles are shown: the one chosen in the switcher, else the opened sample, else the first
	 * shown sample. A patient that is opened starts with its first sample, as the sample picker lists the patients
	 * and the assay data is of their samples: the tiles of the patient itself are shown when it is chosen in the
	 * switcher. None when no sample is shown */
	getActiveSample(): Sample {
		const samples = this.samples
		const chosen = samples.find(s => s.sampleName == this.config.activeSample)
		if (chosen) return chosen
		const opened = samples.find(s => s.sampleName == this.config.sample?.sampleName) || samples[0]
		// of the related samples the first is their root, and the second its first sample
		const isPatientWithSamples =
			samples.length > 1 &&
			samples == this.related?.samples &&
			opened == samples[0] &&
			opened.sampleType === ROOT_SAMPLE_TYPE
		return isPatientWithSamples ? samples[1] : opened
	}

	/** the shown samples: those passed in config.samples, else the samples related to the chosen sample. The samples
	 * related to the first shown sample also give its root sample (e.g. its patient), see getPatient() */
	async setSamples() {
		const passed: Sample[] | undefined = this.config.samples?.length ? this.config.samples : undefined
		const sample = passed?.[0] || this.config.sample
		this.related = undefined
		if (sample) {
			try {
				this.related = await this.getRelatedSamples(sample)
			} catch (e) {
				// a newer update stops this render
				if (!passed || this.app.isAbortError(e)) throw e
				// passed samples are shown without the values of their root sample
				console.warn('sampleView: cannot get the related samples', e)
			}
		}
		this.samples = passed || this.related?.samples || []
	}

	/** the aliases of a shown sample. A sample passed in config.samples does not have them: they are those of
	 * the related sample of the same id */
	getAliases(sample: Sample): string[] | undefined {
		if (sample.aliases) return sample.aliases
		return this.related?.samples.find(s => s.sampleId == sample.sampleId)?.aliases
	}

	/** the samples related to a sample, of the samples passing the filter. Not cached here: dofetch3() reuses a
	 * response, but not for a request of an aborted update */
	async getRelatedSamples(sample: Sample): Promise<RelatedSamples> {
		// config.sample of a link may only have a name, for a dataset whose sample ids differ by server: the related
		// samples, which include the sample, are given with their ids
		const r = await this.vocabApi.getRelatedSamples({
			...(sample.sampleId == null ? { sampleName: sample.sampleName } : { sampleId: sample.sampleId }),
			filter: this.state.termfilter?.filter
		})
		if ('error' in r) throw r.error
		return r
	}

	/** the control to choose the sample whose tiles are shown, see sampleView.switcher.ts */
	renderSwitcher() {
		renderSampleSwitcher({
			holder: this.dom.switcherDiv,
			samples: this.samples,
			root: this.related?.root,
			active: this.activeSample,
			sampleTypes: this.state.termdbConfig.sampleTypes,
			dataColumns: this.getDataColumns(),
			onChoose: sampleName => {
				this.app.dispatch({ type: 'plot_edit', id: this.id, config: { activeSample: sampleName } })
				this.mayUpdateChildHighlight(this.samples, sampleName)
			}
		})
	}

	/** The data columns of the tree of the switcher: one per assay of the dataset, which marks the samples that have
	 * data of it. A tool that is drawn once for all shown samples, e.g. swimmer, is of no assay, as its tile is the
	 * same for every sample */
	getDataColumns(): DataColumn[] {
		return this.assays.map(assay => ({
			key: assay.name,
			label: assay.name,
			get: sample => this.getSampleData(assay, sample)
		}))
	}

	/** What a sample has of the data of an assay, loaded at the turn of the sample. The chosen sample does not wait
	 * for its turn, as its tiles load its data */
	async getSampleData(assay: SampleAssay, sample: Sample): Promise<SampleData> {
		const turns = this.loadTurns
		if (sample != this.activeSample) await this.getLoadTurn(sample)
		if (turns != this.loadTurns) throw 'the shown samples have changed'
		return this.loadAssayData(assay, sample)
	}

	/** the turn of a sample to load the data of the assays, see loadTurns: after the loads of the sample that asked
	 * for a turn before it */
	getLoadTurn(sample: Sample): Promise<void> {
		const turns = this.loadTurns
		let turn = turns.get(sample.sampleName)
		if (turn) return turn
		turn = this.lastTurnLoads.then(() => {})
		turns.set(sample.sampleName, turn)
		this.lastTurnLoads = turn.then(() => {
			// not for samples that are no longer shown
			if (turns != this.loadTurns) return
			return Promise.allSettled(this.assays.map(assay => this.loadAssayData(assay, sample)))
		})
		return turn
	}

	/** what a sample has of the data of an assay: of its tools, and of its terms */
	async loadAssayData(assay: SampleAssay, sample: Sample): Promise<SampleData> {
		const loads = assay.tools.map(tool => this.getToolData(tool, sample))
		if (assay.termIds.length) loads.push(this.getTermData(assay, sample))
		return combineSampleData(await Promise.allSettled(loads))
	}

	/** What a sample has of the data of a tool, as its tile is: by the load of the tool, whose drawing is kept for
	 * when the sample is chosen */
	async getToolData(tool: SampleTool, sample: Sample): Promise<SampleData> {
		const data = await this.getDrawing(tool, [sample]).data
		if (data == null) return { kind: 'none' }
		if (data instanceof TilePlaceholder) return { kind: 'note', note: data.note }
		return { kind: 'data', names: [tool.title] }
	}

	/** whether a sample has a value of a term of an assay, asked once */
	getTermData(assay: SampleAssay, sample: Sample): Promise<SampleData> {
		const key = assay.name + '\t' + sample.sampleName
		let data = this.assayTermData.get(key)
		if (!data) {
			data = this.loadTermData(assay, sample)
			this.assayTermData.set(key, data)
			// a failed request is made again when the tree is drawn again
			data.catch(() => {
				if (this.assayTermData.get(key) === data) this.assayTermData.delete(key)
			})
		}
		return data
	}

	async loadTermData(assay: SampleAssay, sample: Sample): Promise<SampleData> {
		const byTermId = await this.vocabApi.getSingleSampleData({
			sampleId: sample.sampleId,
			term_ids: assay.termIds,
			filter: this.state.termfilter.filter
		})
		if ('error' in byTermId) throw byTermId.error
		return assay.termIds.some(id => hasTermValue(byTermId[id])) ? { kind: 'data', names: [] } : { kind: 'none' }
	}

	/** the face of a drawing for the chosen sample, drawn on first use, then moved into the new card */
	renderFace(face: any, data: any, tool: SampleTool, samples: Sample[], d: Drawing): Promise<void> {
		const key = this.activeSample.sampleName
		const cached = d.faces.get(key)
		if (cached) {
			face.node().append(cached.div)
			return cached.done
		}
		// drawn in the card, where it is displayed to be measured
		const div = face.append('div')
		const done = Promise.resolve(tool.renderFace(div, data, samples, d.ctx, this.activeSample)).catch(e => {
			// drawn again on the next render
			d.faces.delete(key)
			div.remove()
			throw e
		})
		d.faces.set(key, { div: div.node(), done })
		return done
	}

	/** the cached data of a tool for samples, or a new load */
	getDrawing(tool: SampleTool, samples: Sample[]): Drawing {
		const key = tool.key + '\t' + samples.map(s => s.sampleName).join('\t')
		const cached = this.drawings.get(key)
		if (cached) return cached
		const destroy: (() => void)[] = []
		const ctx: ToolContext = {
			termdbConfig: this.state.termdbConfig,
			vocab: this.state.vocab,
			genome: this.app.opts.genome,
			app: this.app,
			config: this.config,
			onDestroy: fn => destroy.push(fn),
			filter: this.state.termfilter.filter,
			mountChildPlot: (holder, key, config) => this.mountChildPlot(holder, key, config),
			unmountChildPlots: (keyPrefix, exceptKey) => this.unmountChildPlots(keyPrefix, exceptKey)
		}
		const drawing: Drawing = { ctx, destroy, data: tool.load(samples, ctx), faces: new Map() }
		this.drawings.set(key, drawing)
		return drawing
	}

	/** the configs of the child plots of sample view, in the store */
	getChildConfigs(): any[] {
		return this.app.getState().plots.filter((p: any) => p.parentId === this.id)
	}

	/** mount child plot `key` into holder: created with `config` on first use, else the live component
	 * is moved here. as a sub-component it then gets the later state updates (e.g. its setting edits) */
	async mountChildPlot(holder: any, key: string, config: any) {
		let child = this.childPlots.get(key)
		if (child) {
			holder.node().appendChild(child.div.node())
			if (child.parked) {
				// back in the page: updated again, from the state it missed while parked
				Object.assign(this.components, child.parked)
				const parked = Object.values(child.parked)
				delete child.parked
				const appState = this.app.getState()
				await child.mounting
				for (const c of parked) await c.update({ appState })
				return
			}
		} else {
			// a child plot wider than the card (e.g. a scatter with its settings open) scrolls sideways
			child = { div: holder.append('div').style('overflow-x', 'auto') }
			this.childPlots.set(key, child)
		}
		if (!child.mounting) {
			const div = child.div
			child.mounting = (async () => {
				// a retry starts over: a failed mount may have left a filter or plot holder
				div.node().replaceChildren()
				let childConfig = this.getChildConfigs().find(p => p.childKey === key)
				if (!childConfig) {
					await this.app.dispatch({
						type: 'plot_create',
						parentId: this.id,
						config: { ...config, parentId: this.id, childKey: key }
					})
					childConfig = this.getChildConfigs().find(p => p.childKey === key)
					if (!childConfig) throw `failed to create the ${config.chartType} plot`
				}
				// the local sample filter of the child, shown and edited as in a plot of the mass app (mass/plot.js)
				const filterCfg = this.app.vocabApi.termdbConfig?.plotFilter
				let filter: any
				if (!childConfig.hidePlotFilter && !filterCfg?.hide) {
					const { filterRxCompInit } = await import('#filter')
					const id = childConfig.id
					const filterDiv = div.append('div').style('margin-bottom', '5px')
					// disabled (e.g. for the public view): greyed, with the reason on hover
					if (filterCfg?.disabledMessage)
						filterDiv.attr('title', filterCfg.disabledMessage).style('cursor', 'not-allowed')
					filter = await filterRxCompInit({
						app: this.app,
						vocabApi: this.app.vocabApi,
						parentId: id,
						holder: filterCfg?.disabledMessage
							? filterDiv.append('div').style('pointer-events', 'none').style('opacity', 0.5)
							: filterDiv,
						hideLabel: true,
						emptyLabel: '+Add new filter',
						callback: filter => this.app.dispatch({ type: 'plot_edit', id, parentId: this.id, config: { filter } })
					})
					this.components[key + ':filter'] = filter
				}
				const { componentInit } = await importPlot(childConfig.chartType)
				const component = await componentInit({
					app: this.app,
					holder: div.append('div'),
					id: childConfig.id,
					parentId: this.id
				})
				this.components[key] = component
				// the first render is forced, as mounting happens outside of a dispatch
				const appState = this.app.getState()
				await filter?.update({ appState })
				await component.update({ appState })
			})()
			// a failed mount is retried on the next expand
			child.mounting.catch(() => delete child!.mounting)
		}
		await child.mounting
		// collapsed while mounting
		this.parkDetachedChildren()
	}

	/** Remove the child plots whose key starts with keyPrefix, but that of exceptKey: their components, holders
	 * and configs in the store. For child plots of which one is shown at a time and that are not shown again, e.g.
	 * the junction browser of each splice event of a sample: else each one shown stays alive and in the state,
	 * and so in a saved session, until sample view is closed. Also removes the configs of such child plots that
	 * are not mounted, as those of a recovered session */
	async unmountChildPlots(keyPrefix: string, exceptKey?: string) {
		const matches = (key: string) => key.startsWith(keyPrefix) && key !== exceptKey
		for (const [key, child] of [...this.childPlots]) {
			if (!matches(key)) continue
			this.childPlots.delete(key)
			// a mount in progress ends first, so that what it makes is removed too
			await child.mounting?.catch(() => {})
			for (const k of [key, key + ':filter']) {
				const component: any = this.components[k] || child.parked?.[k]
				delete this.components[k]
				component?.destroy?.()
			}
			child.div.remove()
		}
		// after their components are destroyed, which then are not updated for a config that is gone
		for (const p of this.getChildConfigs()) {
			if (typeof p.childKey == 'string' && matches(p.childKey))
				await this.app.dispatch({ type: 'plot_delete', id: p.id, parentId: this.id })
		}
	}

	/** park the components of the child plots out of the page, see childPlots */
	parkDetachedChildren() {
		for (const [key, child] of this.childPlots) {
			if (child.parked || child.div.node().isConnected) continue
			for (const k of [key, key + ':filter']) {
				if (!this.components[k]) continue
				child.parked ||= {}
				child.parked[k] = this.components[k]
				delete this.components[k]
			}
		}
	}

	/** keep the highlighted samples of the child plots (e.g. scatter plots) on the shown samples */
	mayUpdateChildHighlight(samples: Sample[], activeSample: string) {
		const highlightSamples = samples.map(s => s.sampleName)
		for (const p of this.getChildConfigs()) {
			if (!p.highlightSamples) continue
			this.app.dispatch({
				type: 'plot_edit',
				id: p.id,
				parentId: this.id,
				config: { highlightSamples, emphasizedSample: activeSample }
			})
		}
	}

	clearDrawings() {
		for (const d of this.drawings.values()) for (const fn of d.destroy) fn()
		this.drawings.clear()
		this.sampleValues.clear()
		this.assayTermData.clear()
		this.loadTurns = new Map()
		this.lastTurnLoads = Promise.resolve()
	}

	/** face: the first values of the shown sample; expanded: the term tree with its values */
	renderDictionaryTile(grid) {
		// in a slot like the tool tiles, which carries the test id of the tile
		const slot = grid.append('div').style('display', 'contents').attr('data-testid', 'sjpp-sampleview-tile-dictionary')
		const face = makeTileCard(slot, {
			title: 'Dictionary',
			uniform: true,
			fixedHeight: true,
			openGroup: grid.node(),
			expand: { render: holder => this.renderSampleDictionary(holder), ...tileExpandState(this, 'dictionary') }
		})
		face.style('font-size', '.8em')
		const sample = this.activeSample
		const patient = this.getPatient(sample)
		const values = Promise.all([this.getSampleValues(sample), patient && this.getSampleValues(patient)])
		const wait = face.append('div').style('color', '#6b7280').text('Loading…')
		values
			.then(([data, pdata]) => {
				wait.remove()
				if ('error' in data) throw data.error
				const getRows = (data: any, ids: string[]) => {
					const rows: [string, string, string | undefined][] = []
					for (const id of ids) {
						const value = data[id] && getTermValue(data[id].term, data)
						if (value != null) rows.push([data[id].term.name, value, data[id].fromSample])
					}
					return rows
				}
				/* the dataset's key terms in its order, else (or with a value of none of them) all terms. A key term
				of the patient level, e.g. sex, is filled in from the patient as in the expanded dictionary */
				const merged = withPatientValues(data, pdata, patient)
				const keyRows = getRows(merged, this.state.termdbConfig.sampleView?.dictionary?.coverTermIds || [])
				const all = getRows(merged, Object.keys(merged))
				const rows = keyRows.length ? keyRows : all
				if (!rows.length) {
					// the patient may have values: not known when its request failed
					if (pdata && 'error' in pdata) throw pdata.error
					// a sample without a value of any term: say so, in place of a tile that looks as if it did not load
					face
						.append('div')
						.style('margin-top', '1.5em')
						.style('color', '#6b7280')
						.text('No dictionary values for this sample')
					return
				}
				const shown = Math.min(rows.length, faceValuesLimit)
				// one line per row, so the face keeps the card's fixed height; long text is cut with
				// an ellipsis and shown in full on hover
				const table = face
					.append('table')
					.style('border-collapse', 'collapse')
					.style('width', '100%')
					.style('table-layout', 'fixed')
					// about a row below the title
					.style('margin-top', '1.5em')
				for (const [name, value, fromSample] of rows.slice(0, faceValuesLimit)) {
					const tr = table.append('tr').style('border-bottom', 'solid 1px rgb(245,245,245)')
					for (const [i, text] of [name, value].entries()) {
						tr.append('td')
							.attr('title', i && fromSample ? `${text} (of ${fromSample})` : text)
							.style('padding', '2px 4px')
							.style('width', i ? '40%' : '60%')
							.style('white-space', 'nowrap')
							.style('overflow', 'hidden')
							.style('text-overflow', 'ellipsis')
							.style('text-align', i ? 'end' : null)
							.style('color', i ? (fromSample ? '#9ca3af' : null) : '#6b7280')
							.text(text)
					}
				}
				if (all.length > shown)
					face
						.append('div')
						.style('color', '#6b7280')
						.style('margin-top', '4px')
						.text(`${all.length - shown} more variables`)
			})
			.catch(e => {
				wait.remove()
				face
					.append('div')
					.style('color', '#b91c1c')
					.text(`Failed to load: ${e?.message || e}`)
			})
	}

	/** all values of a sample, requested once for the dictionary tile face and the download */
	getSampleValues(sample: Sample): Promise<any> {
		let values = this.sampleValues.get(sample.sampleName)
		if (!values) {
			values = this.vocabApi.getSingleSampleData({
				sampleId: sample.sampleId,
				term_ids: [],
				filter: this.state.termfilter.filter || []
			}) as Promise<any>
			this.sampleValues.set(sample.sampleName, values)
			// a failed request is made again on the next use, e.g. a second click on download
			values.catch(() => {
				if (this.sampleValues.get(sample.sampleName) === values) this.sampleValues.delete(sample.sampleName)
			})
		}
		return values!
	}

	getTermsById(state) {
		if (!(state.activeCohort in this.termsByCohort)) {
			this.termsByCohort[state.activeCohort] = {
				[root_ID]: {
					id: root_ID,
					__tree_isroot: true // must not delete this flag
				}
			}
		}
		return this.termsByCohort[state.activeCohort]
	}

	async requestTermRecursive(term: any, _ancestry: string[] = [root_ID]) {
		/* will request child terms for this entire branch recursively

		must synthesize request string (dataName) for every call
		and get cached result for the same dataName which has been requested before
		this is to support future features
		e.g. to show number of samples for each term that can change based on filters
		where the same child terms already loaded must be re-requested with the updated filter parameters to update

		CAUTION
		will be great if tree_collapse will not trigger this function
		but hard to do given that main() has no way of telling what action was dispatched
		to prevent previously loaded .terms[] for the collapsing term from been wiped out of termsById,
		need to add it back TERMS_ADD_BACK

		NOTE: !!!! sortVisibleTerms() assumes that the child terms in the response.lst[]
					are returned in order. If not, a term.order can be used to sort the child terms array
		*/
		const data = await this.vocabApi.getTermChildren(
			term,
			this.state.toSelectCohort ? this.state.cohortValuelst : null,
			this.state.termfilter.filter
		)
		if (data.error) throw data.error
		if (!data.lst || data.lst.length == 0) {
			// do not throw exception; its children terms may have been filtered out
			return []
		}
		const terms: any[] = []
		const parent_id = _ancestry.slice(-1)[0]
		for (const t of data.lst) {
			t.parent_id = parent_id
			const ancestry = [..._ancestry]
			const copy = structuredClone(t)
			copy.ancestry = ancestry
			terms.push(copy)
			// rehydrate expanded terms as needed
			// fills in termsById, for recovering tree

			if (!copy.isleaf && this.config.expandedTermIds.includes(copy.id)) {
				copy.terms = await this.requestTermRecursive(copy, [...ancestry, t.id])
				await this.fillSampleData(copy.terms)
			} else {
				const t0 = this.termsById[copy.id]
				await this.fillSampleData([copy])

				if (t0 && t0.terms) {
					copy.terms = t0.terms
				}
			}

			this.termsById[copy.id] = copy
		}
		return terms
	}

	getOrderedVisibleTerms() {
		const visibleTerms = Object.values(this.termsById).filter(this.isVisibleTermId.bind(this))
		const orderedVisibleTerms = []
		this.sortVisibleTerms(this.termsById[root_ID], visibleTerms, orderedVisibleTerms)
		return orderedVisibleTerms
	}

	isVisibleTermId(term) {
		if (term.parent_id == root_ID) return true
		if (!term.ancestry) return false
		for (const pid of term.ancestry) {
			if (pid === root_ID) continue
			if (!this.config.expandedTermIds.includes(pid)) return false
		}
		return true
	}

	sortVisibleTerms(currParent: any, remainingTerms: any[], currOrder: any[] = []) {
		const unorderedTerms: any[] = []
		const orderedTerms: any[] = []
		for (const term of remainingTerms) {
			if (term.parent_id == currParent.id) {
				orderedTerms.push(term)
			} else unorderedTerms.push(term)
		}
		// remove ordered terms from the remainingTerms array
		remainingTerms.splice(0, remainingTerms.length, ...unorderedTerms)
		if (remainingTerms.length) {
			for (const term of orderedTerms) {
				currOrder.push(term)
				if (!term.isleaf && remainingTerms.length) {
					this.sortVisibleTerms(term, remainingTerms, currOrder)
				}
			}
		} else {
			currOrder.push(...orderedTerms)
		}
	}

	async fillSampleData(terms: any[]) {
		const term_ids: string[] = []
		for (const term of terms) term_ids.push(term.id)
		const get = (s: Sample) =>
			this.vocabApi.getSingleSampleData({ sampleId: s.sampleId, term_ids, filter: this.state.termfilter.filter })
		/* the values of the sample's patient (e.g. sex) fill in the terms the sample has none of, marked by .fromSample.
		A patient is known from the sample search list; samples passed in by another plot have none */
		const sample = this.activeSample
		if (!sample) return
		const patient = this.getPatient(sample)
		const [data, pdata] = await Promise.all([get(sample), patient && get(patient)])
		if ('error' in data) throw data.error
		const merged = withPatientValues(data, pdata, patient)
		if (!this.sampleDataByTermId[sample.sampleId]) this.sampleDataByTermId[sample.sampleId] = {}
		for (const id in merged) this.sampleDataByTermId[sample.sampleId][id] = merged[id]
	}

	/** the root sample above a sample, e.g. its patient, when the sample is related to the first shown sample */
	getPatient(sample: Sample): Sample | undefined {
		const root = this.related?.root
		if (!root || root.sampleId == sample.sampleId) return
		if (!this.related!.samples.some(s => s.sampleId == sample.sampleId)) return
		return root
	}

	/** downloads the values of the sample chosen in the switcher as a TSV file, named by the sample. The button is
	 * disabled until the file is made; a failure is told in `row` */
	async downloadData(btn: any, row: any) {
		const sample = this.activeSample
		if (!sample) return
		btn.property('disabled', true).text('Downloading…')
		row.select('[data-testid="sjpp-sampleview-dictionary-download-error"]').remove()
		try {
			const data = await this.getSampleValues(sample)
			if ('error' in data) throw data.error
			let lines = `Sample\t${sample.sampleName}\n`
			const aliases = this.getAliases(sample)
			if (aliases?.length) lines += `${sampleAliasLabel}\t${formatSampleAliases(aliases)}\n`
			for (const termId in data) {
				const term = data[termId].term
				lines += `${term.name}\t${getTermValue(term, data) ?? 'Missing'}\n`
			}
			const link = document.createElement('a')
			link.setAttribute('href', 'data:text/tsv;charset=utf-8,' + encodeURIComponent(lines))
			link.setAttribute('download', `${sample.sampleName}.tsv`)
			document.body.appendChild(link)
			link.click()
			link.remove()
		} catch (e: any) {
			row
				.append('span')
				.attr('data-testid', 'sjpp-sampleview-dictionary-download-error')
				.style('color', '#b91c1c')
				.text(`Failed to download: ${e?.message || e}`)
		} finally {
			btn.property('disabled', false).text('Download')
		}
	}

	mayRequireToken() {
		// a dataset may give the data of the samples it lists to a request without a login, see canGetSingleSampleData
		// in the Termdb type of shared/types/src/dataset.ts
		if (this.state.hasVerifiedToken || this.state.termdbConfig.canGetSingleSampleData) {
			this.dom.holder.style('display', 'block')
			return false
		} else {
			const e = this.state.tokenVerificationPayload
			const missingAccess = e?.error == 'Missing access' && this.state.termdbConfig.dataDownloadCatch?.missingAccess
			const message = missingAccess?.message?.replace('MISSING-ACCESS-LINK', missingAccess?.links[e?.linkKey])
			const helpLink = this.state.termdbConfig.dataDownloadCatch?.helpLink
			this.dom.holder
				.style('color', '#e44')
				.style('padding', '10px')
				.html(
					message ||
						(this.state.tokenVerificationMessage || 'Requires sign-in') +
							(helpLink ? ` <a href='${helpLink}' target=_blank>Tutorial</a>` : '')
				)

			return true
		}
	}

	/** the term tree with the values of the sample chosen in the switcher */
	renderSampleDictionary(holder) {
		const row = holder.append('div').style('display', 'flex').style('align-items', 'baseline').style('gap', '10px')
		const btn = row
			.append('button')
			.attr('data-testid', 'sjpp-sampleview-dictionary-download')
			.attr('title', `Download the values of ${this.activeSample.sampleName} as a TSV file`)
			.text('Download')
			.on('click', () => this.downloadData(btn, row))
		const table = holder
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-dictionary')
			.style('padding', '10px')
			.append('table')
			.style('border-collapse', 'collapse')
		const theadrow = table.append('thead').append('tr')
		const tbody = table.append('tbody')
		// the sample chosen in the switcher
		const sample = this.sampleDataByTermId[this.activeSample.sampleId] || {}
		this.renderTHead(
			['', formatSampleNameWithAliases(this.activeSample.sampleName, this.getAliases(this.activeSample))],
			theadrow
		)
		const tBodyData = this.orderedVisibleTerms.map(term => [
			{ term }, // first column, no sample data
			{ term, sample }
		])
		this.renderTBody(tBodyData, tbody)
	}

	renderTHead(data, theadrow) {
		const trs = theadrow.selectAll('th').data(data)
		trs.exit().remove()
		trs.text(d => d)
		trs
			.enter()
			.append('th')
			.style('padding', '5px 10px')
			.style('text-align', 'end')
			.text(d => d)
	}

	renderTBody(data, tbody) {
		// d3 each() callbacks, given the element as nodes[i]
		const renderTr = (trData, i, nodes) => {
			const tds = select(nodes[i])
				.selectAll('td')
				.data(trData, (d: any) => d)
			tds.exit().remove()
			tds.each(renderTd)
			tds
				.enter()
				.append('td')
				.style('border-bottom', 'solid 1px rgb(245,245,245)')
				.style('text-align', (_d, j) => (j === 0 ? 'left' : 'center'))
				.style('padding', '2px 10px')
				.each(renderTd)
		}
		const renderTd = (d: any, i, nodes) => {
			const td = select(nodes[i])
			if (!d.sample) {
				// first column for tree dict variables
				this.renderTerm(td)
				return
			}
			const term = d.term
			const value = getTermValue(term, d.sample)
			const fromSample = d.sample[term.id]?.fromSample
			td.datum(d)
				.style('text-align', 'end')
				.style('padding', '5px 10px')
				.style('color', fromSample ? '#9ca3af' : '')
				.attr('title', fromSample ? `of ${fromSample}` : '')
				// !!! TODO: use getTermValue only for actual data !!!
				.text(d.sample[term.id]?.label || value)
			if (isNumericTerm(term) && !this.state.termdbConfig.hiddenSummaryCharts?.includes('violin'))
				td.append('button')
					.style('margin-left', '5px')
					.text('Plot')
					.on('click', () => {
						const tw = { id: term.id, q: { mode: 'continuous' } }
						this.app.dispatch({ type: 'plot_create', config: { chartType: 'violin', term: tw, value } })
					})
		}
		const trs = tbody.selectAll('tr').data(data)
		trs.exit().remove()
		trs.each(renderTr)
		trs.enter().append('tr').each(renderTr)
	}

	renderTerm(td) {
		// must get the current data, since each row's data gets replaced
		// as child terms get inserted between each row
		const d = td.datum() // current data
		if (!td.select('span').size()) {
			const span = td.append('span')

			span
				.append('button')
				.style('border-width', 0)
				.style('border-radius', '5px')
				.style('width', '28px')
				.style('height', '28px')
				.style('cursor', 'pointer')
			span.append('span').style('margin-left', `3px`).style('cursor', 'pointer')
			td.on('click', () => this.toggleTerm(td.datum().term))
		}
		const leftIndent = (d.term.ancestry.length - 1) * 24
		const span = td.select(':scope>span').style('margin-left', `${leftIndent}px`)
		span
			.select('button')
			.style('display', d.term.isleaf ? 'none' : '')
			.html(this.config.expandedTermIds.includes(d.term.id) ? '-' : '+')
		span.select('span').text(d.term.name)
	}

	toggleTerm(term) {
		if (term.isleaf) return
		const expandedTermIds = this.config.expandedTermIds.slice() // create a copy
		const i = expandedTermIds.indexOf(term.id)
		if (i == -1) expandedTermIds.push(term.id)
		else expandedTermIds.splice(i, 1)
		this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { expandedTermIds }
		})
	}

	destroy() {
		this.clearDrawings()
		// the parked components, as the others are destroyed by the component api
		for (const child of this.childPlots.values())
			for (const c of Object.values(child.parked || {})) (c as any).destroy?.()
		/* remove the child plot configs, as ProteomeInput does: deferred until app.main() has finished
		destroying the deleted plots, and only when this plot's own config is gone */
		const app = this.app
		const parentId = this.id
		const plots = app.getState().plots
		const descendants = new Set([parentId])
		for (const id of descendants) {
			for (const p of plots) {
				if (p.parentId === id) descendants.add(p.id)
			}
		}
		const childIds = [...descendants].filter(id => id !== parentId).reverse()
		if (!childIds.length) return
		queueMicrotask(() => {
			const ids = new Set(app.getState().plots.map((p: any) => p.id))
			if (ids.has(parentId)) return
			for (const id of childIds) if (ids.has(id)) app.dispatch({ type: 'plot_delete', id })
		})
	}
}

/** a sample's values by term id, with its patient's values (pdata) of the terms that it has none of, marked by
 * .fromSample; a new object, as the values may be cached */
function withPatientValues(data: any, pdata: any, patient?: Sample) {
	if (!patient || !pdata || 'error' in pdata) return data
	const merged = { ...data }
	for (const id in pdata) if (!(id in merged)) merged[id] = { ...pdata[id], fromSample: patient.sampleName }
	return merged
}

/** Whether a sample has a value of a term, from the value with its term as vocabApi.getSingleSampleData() gives it
 * by term id: any value, 0 too, but a special value of the term that stands for one that could not be computed */
export function hasTermValue(d?: { value?: any; term?: any }): boolean {
	return d?.value != null && !d.term?.values?.[d.value]?.uncomputable
}

export function getTermValue(term, data) {
	let value = data[term.id]?.value
	if (value == null || value == undefined || value == 'undefined') return null
	if (term.type == 'date') return getDateStrFromNumber(value)
	if (isNumericTerm(term)) {
		value = term.values?.[value]?.label || term.values?.[value]?.key || value
		if (isNaN(value)) return value
		return value % 1 == 0 ? value.toString() : value.toFixed(2).toString()
	}

	// a category that term.values does not describe is shown as is, e.g. of a term whose categories are not preset
	if (term.type == 'categorical') return term.values?.[value]?.label || term.values?.[value]?.key || value

	if (term.type == 'condition') {
		const values = value.toString().split(' ')
		const [years, statusKey] = values
		const status = term.values?.[statusKey]?.label || term.values?.[statusKey]?.key || statusKey
		return `Max grade: ${status}, Time to event: ${Number(years).toFixed(1)} years`
	}
	if (term.type == 'survival') {
		const values = value.split(' ')
		const [years, statusKey] = values
		const status = term.values?.[statusKey]?.label || term.values?.[statusKey]?.key || statusKey
		return `${status} after ${Number(years).toFixed(1)} years`
	}
	return null
}

export const sampleViewInit = getCompInit(SampleView)
export const componentInit = sampleViewInit

export async function getPlotConfig(opts: any) {
	const config = { sample: null, expandedTermIds: [root_ID], hidePlotFilter: true }
	return copyMerge(config, opts)
}

/** the menu of the Sample View chart button: the sample picker, to open the sample view of the chosen sample */
export function makeChartBtnMenu(holder, chartsInstance) {
	const app = chartsInstance.app
	showSamplePicker({
		holder,
		vocabApi: app.vocabApi,
		filter: chartsInstance.state.termfilter?.filter,
		hasSampleAncestry: chartsInstance.state.termdbConfig?.hasSampleAncestry,
		onSelect: sample => {
			chartsInstance.dom.tip.hide()
			app.dispatch({ type: 'plot_create', config: { chartType: 'sampleView', sample } })
		}
	})
}
