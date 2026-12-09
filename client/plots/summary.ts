import { getCompInit, copyMerge, type ComponentApi, type RxComponent } from '#rx'
import { PlotBase, defaultUiLabels } from './PlotBase.ts'
import { Menu, Tabs } from '#dom'
import { fillTermWrapper } from '#termsetting'
// import { recoverInit } from '../rx/src/recover'
import { getDefaultViolinSettings } from './violin/settings/defaults'
import { getDefaultBarSettings } from './barchart/barchart.ts'
import { getDefaultBoxplotSettings } from './boxplot/defaults'
import { getDefaultScatterSettings } from './scatter/settings/defaults'
import { isNumericTw } from '#shared/terms.js'
import { getDefaultFractionBins, getT0T2defaultQ } from './summaryQ.ts'
import { importPlot } from './importPlot.js'
import { filterRxCompInit } from '#filter'

class SummaryPlot extends PlotBase implements RxComponent {
	static type = 'summary'

	// expected RxComponent props, some are already declared/set in PlotBase
	type: string
	parentId?: string
	dom!: {
		[index: string]: any
	}
	components: {
		[name: string]: ComponentApi | { [name: string]: ComponentApi }
	} = {}

	error: any

	// expected class-specific props
	chartsByType: { [chartType: string]: ComponentApi } = {}
	configTermKeys = ['term', 'term0', 'term2']
	config: any
	tabsData: any[]
	chartToggles: Tabs

	violinContTerm?: 'term' | 'term2'
	boxContTerm?: 'term' | 'term2'

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.type = SummaryPlot.type
		this.dom = this.getDom(opts)
		this.tabsData = this.getTabsData()
		this.chartToggles = new Tabs({ holder: this.dom.chartToggles, tabs: this.tabsData, noContent: true })
		this.components = {
			plots: {}
		}
	}

	preApiFreeze(api) {
		api.getError = () => {
			return this.error
		}
	}

	getDom(opts) {
		const holder = opts.holder
		// like mass/plot.js does for the other plots of the mass ui, so that tests and tutorials can find the sandbox
		holder.app_div.attr('data-testid', 'sjpp-massplot-sandbox-summary')
		holder.header.style('padding', 0)

		const paneTitleDiv = holder.header
			.append('div')
			.style('display', 'inline-block')
			.style('color', '#555') // changed from #999 to address Section 508 contrast issue
			.style('padding-left', '7px')

		return {
			tip: new Menu({ padding: '0px' }),
			holder,
			body: holder.body
				// .style('margin-top', '-1px')
				.style('white-space', 'nowrap')
				.style('overflow-x', 'auto'),

			// will hold no data notice or the page title in multichart views
			errdiv: holder.body.append('div').attr('class', 'sja_errorbar').style('display', 'none').style('padding', '5px'),

			loading: holder.body.append('div').style('display', 'none').style('padding', '5px').html('Loading ...'),

			// dom.viz will hold the rendered view
			viz: holder.body.append('div'),
			plotDivs: {},
			paneTitleDiv,
			paneTitleText: paneTitleDiv
				.append('div')
				.classed('sjpp-term-header', true)
				.style('display', 'inline-block')
				.style('vertical-align', 'sub'),
			chartToggles: paneTitleDiv.append('div').style('display', 'inline-block').style('margin-left', '10px'),
			localRecoverDiv: paneTitleDiv.append('div').style('display', 'inline-block'),
			filterDiv: holder.header.append('div').style('display', 'inline-block').style('zoom', 0.9)
		}
	}

	getTabsData() {
		const callback = (event, tab) => this.tabClickCallback(event, tab)
		return [
			{
				childType: 'barchart',
				label: 'Barchart',
				isVisible: () => true,
				disabled: () => false,
				getConfig: async () => {
					if (!this.config) return
					const config: any = { id: this.id, childType: 'barchart' }
					const { term, term2 } = this.config || {}
					if (term) {
						const mode = isNumericTw(term) ? 'discrete' : term?.q.mode || 'discrete'
						config.term = await this.getWrappedTermCopy(term, mode)
					}
					if (term2) {
						const mode = isNumericTw(term2) ? 'discrete' : term2.q.mode || 'discrete'
						config.term2 = await this.getWrappedTermCopy(term2, mode)
					}
					return config
				},
				active: true,
				callback
			},
			{
				childType: 'violin',
				label: 'Violin',
				disabled: () => false,
				isVisible: () => isViolinToggleVisible(this.config?.term, this.config?.term2, this.app.vocabApi.termdbConfig),
				getConfig: async () => {
					const term = this.config?.term
					const term2 = this.config.term2

					let _term, _term2
					this.violinContTerm = isNumericTw(term) ? 'term' : 'term2'

					//If the first term was continuous or is coming as continuous
					if ((this.violinContTerm && this.violinContTerm === 'term') || term.q?.mode == 'continuous') {
						// must mean coming from scatter plot
						_term = await this.getWrappedTermCopy(term, 'continuous')
						_term2 = await this.getWrappedTermCopy(term2, 'discrete')
						this.violinContTerm = 'term'
					}
					//If the second term was continuous or is coming as continuous
					else if ((this.violinContTerm && this.violinContTerm === 'term2') || term2?.q?.mode == 'continuous') {
						// must mean coming from barchart
						_term = await this.getWrappedTermCopy(term, 'discrete')
						_term2 = await this.getWrappedTermCopy(term2, 'continuous')
						this.violinContTerm = 'term2'
					}
					//If the second term is coming as discrete from the scatter
					else if (term2?.q?.mode == 'discrete') {
						// must mean coming from barchart
						_term = await this.getWrappedTermCopy(term, 'discrete')
						_term2 = await this.getWrappedTermCopy(term2, 'continuous')
						this.violinContTerm = 'term2'
					}
					//by default
					else {
						_term = await this.getWrappedTermCopy(term, 'continuous')
						_term2 = await this.getWrappedTermCopy(term2, 'discrete')
						this.violinContTerm = 'term'
					}
					const config = { childType: 'violin', term: _term, term2: _term2 }
					return config
				},
				active: false,
				callback
			},
			{
				childType: 'boxplot',
				label: 'Boxplot',
				disabled: () => false,
				isVisible: () => isNumericTw(this.config?.term) || isNumericTw(this.config?.term2),
				getConfig: async () => {
					const _term = this.config?.term
					const _term2 = this.config.term2

					let termMode = 'continuous',
						term2Mode = 'discrete'
					this.boxContTerm = isNumericTw(_term) ? 'term' : 'term2'

					//If the first term was continuous or is coming as continuous
					if ((this.boxContTerm && this.boxContTerm === 'term') || _term.q?.mode == 'continuous') {
						// must mean coming from scatter plot
						termMode = 'continuous'
						term2Mode = 'discrete'
						this.boxContTerm = 'term'
					}
					//If the second term was continuous or is coming as continuous
					else if ((this.boxContTerm && this.boxContTerm === 'term2') || _term2?.q?.mode == 'continuous') {
						// must mean coming from barchart
						termMode = 'discrete'
						term2Mode = 'continuous'
						this.boxContTerm = 'term2'
					}
					//If the second term is coming as discrete from the scatter
					else if (_term2?.q?.mode == 'discrete') {
						// must mean coming from barchart
						termMode = 'discrete'
						term2Mode = 'continuous'
						this.boxContTerm = 'term2'
					}

					const term = await this.getWrappedTermCopy(_term, termMode)
					const term2 = await this.getWrappedTermCopy(_term2, term2Mode)
					const config = {
						childType: 'boxplot',
						term,
						term2
					}
					return config
				},
				active: false,
				callback
			},
			{
				childType: 'sampleScatter',
				label: 'Scatter',
				disabled: () => false,
				isVisible: () => isScatterToggleVisible(this.config?.term, this.config?.term2),
				getConfig: async () => {
					const _term = await this.getWrappedTermCopy(this.config?.term, 'continuous')
					const _term2 = await this.getWrappedTermCopy(this.config?.term2, 'continuous')
					const config = {
						childType: 'sampleScatter',
						term: _term,
						term2: _term2,
						groups: [],
						term0: this.config.term0
					}
					return config
				},
				active: false,
				callback
			}
		]
	}

	async init(appState) {
		const state = this.getState(appState)
		const config = structuredClone(state.config)
		this.initUi(this.opts, config)

		// this.components.recover = await recoverInit({
		// 	app: this.app,
		// 	holder: this.dom.localRecoverDiv,
		// 	getState: appState => this.getState(appState),
		// 	reactsTo: action => action.id == this.id && action.type == 'plot_edit' && action._scope_ != 'none',
		// 	plot_id: this.id,
		// 	maxHistoryLen: 10,
		// 	margin: '5px 10px' //Prevents a gap appearing between the tabs and sandbox content
		// })
		if (config?.hidePlotFilter) return
		this.components.filter = await filterRxCompInit({
			app: this.app,
			vocabApi: this.app.vocabApi,
			parentId: this.id,
			holder: this.dom.filterDiv,
			hideLabel: true,

			emptyLabel: '+Add new filter',
			callback: filter => {
				this.app.dispatch({
					id: this.id,
					type: 'plot_edit',
					config: { filter }
				})
			}
		})
	}

	reactsTo(action) {
		if (action.type.startsWith('plot_')) {
			if (action.type.startsWith('plot_')) {
				return action.id === this.id || action.id == this.parentId
			}
		}
		if (action.type.startsWith('filter')) return true
		if (action.type.startsWith('cohort')) return true
		if (action.type == 'app_refresh') return true
		return false
	}

	getState(appState) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) {
			throw `No plot with id='${this.id}' found. Did you set this.id before this.api = getComponentApi(this)?`
		}
		return {
			termfilter: appState.termfilter,
			config,
			// quick fix to skip history tracking as needed
			_scope_: appState._scope_
		}
	}

	async main() {
		delete this.error
		this.dom.errdiv.style('display', 'none').html('')
		this.dom.loading.style('display', '')

		this.config = await this.getMutableConfig()
		this.maySetSandboxHeader()

		if (!this.components.plots[this.config.childType]) {
			await this.setComponent(this.config)
		}

		this.dom.loading.style('display', 'none')
		this.render()

		const activeTabIndex = this.tabsData.findIndex(tab => tab.childType == this.config.childType)
		this.chartToggles.update(activeTabIndex)

		//Only show tabs when more than one are present
		const numVisTabs = this.tabsData.filter(d => d.isVisible()).length
		if (numVisTabs > 1) this.dom.chartToggles.style('display', 'inline-block')
		else this.dom.chartToggles.style('display', 'none')
	}

	maySetSandboxHeader() {
		const { term, term2, headerText, assayCohortTitle } = this.config
		const mainTerm = term.getTitleText?.() || term.term.name
		const _headerPretext = headerText ? `${headerText} ` : ''
		//TODO: Should change .assayCohortTitle to headerSuffix, something more generic
		const _headerSuffix = assayCohortTitle ? ` (${assayCohortTitle})` : ''
		const titleBase = mainTerm + _headerSuffix
		if (term2?.type) {
			this.dom.paneTitleText.text(`${_headerPretext}${term2.getTitleText?.() || term2.term.name} vs ${titleBase}`)
		} else {
			this.dom.paneTitleText.text(`${_headerPretext}${titleBase}`)
		}
	}

	async setComponent(config) {
		// !!! quick fix for rollup to bundle,
		// will eventually need to move to a subnested folder structure
		const _ = await importPlot(config.childType, `unsupported childType='${config.childType}'`)
		this.dom.plotDivs[config.childType] = this.dom.viz.append('div')

		// assumes only 1 chart per chartType would be rendered in the summary sandbox
		const componentOpts: { [index: string]: any } = {
			app: this.app,
			holder: this.dom.plotDivs[config.childType],
			id: this.id,
			parent: this.api
		}
		/** Summary child plots may have two parents (e.g. SC -> summary -> child plot).
		 * Pass the root parentId to the child plot.*/
		if (config.parentId) componentOpts.parentId = config.parentId
		this.components.plots[config.childType] = await _.componentInit(componentOpts)
	}

	destroy() {
		// the dom.holder itself is not a d3-selection,
		// so need to specify a destroy function here
		// since the default rx.componentApi.destroy()
		// does not work when dom.holder is not a d3-selection
		this.dom.holder.app_div.selectAll('*').remove()
		this.dom.holder.app_div.remove()
		for (const key in this.dom) {
			delete this.dom[key]
		}
	}

	initUi(opts, config) {
		this.dom.paneTitleText.text(config.term.term.name)
		this.chartToggles.main()
	}

	async tabClickCallback(event, tab) {
		if (!tab || !tab.getConfig) return
		let config
		try {
			this.dom.viz.style('display', 'none')
			this.dom.loading.style('display', '')
			config = await tab.getConfig()
			this.dom.loading.style('display', 'none')
			this.dom.viz.style('display', '')
			if (config)
				this.app.dispatch({
					type: 'plot_edit',
					id: this.id,
					config: config
				})
		} catch (e: any) {
			this.dom.loading.style('display', 'none')
			this.error = e
			this.dom.errdiv.style('display', '').html(`Error: ${e.message || e.error || e}`)
		}
	}

	async getWrappedTermCopy(term, mode) {
		if (!term) return
		const tw = structuredClone(term)
		// TODO: this is not type safe, assumes any q{} can be set to any mode
		tw.q.mode = mode // {mode, isAtomic: true}
		if (tw.type === 'TermCollectionTWFraction') {
			if (mode === 'discrete' && tw.q.type !== 'regular-bin' && tw.q.type !== 'custom-bin') {
				tw.q = {
					mode: 'discrete',
					type: 'custom-bin',
					lst: getDefaultFractionBins(),
					denominators: tw.q.denominators,
					numerators: tw.q.numerators
				}
			} else if (mode === 'continuous') {
				tw.q = {
					mode: 'continuous',
					denominators: tw.q.denominators,
					numerators: tw.q.numerators
				}
			}
		}
		// If tw.q is empty/undefined, the default q
		// will be assigned by fillTw by term type
		await fillTermWrapper(tw, this.app.vocabApi)
		return tw
	}

	render() {
		for (const childType of Object.keys(this.components.plots)) {
			const chart = this.components.plots[childType]
			// hide non-active charts first, so not to momentarily have two visible charts
			if (chart.type != this.config.childType) {
				this.dom.plotDivs[chart.type].style('display', 'none')
			}
		}

		this.dom.plotDivs[this.config.childType].style('display', '')
	}

	getChartImages() {
		const chart = this.components.plots[this.config.childType]
		if (chart?.getChartImages) {
			return chart.getChartImages()
		}
		return null
	}
}

export const summaryInit = getCompInit(SummaryPlot)
export const componentInit = summaryInit

export async function getPlotConfig(opts, app) {
	try {
		await app.opts?.getPlotConfig_mutateSummary?.(opts)
		if (!opts.term) throw new Error('summary getPlotConfig: opts.term{} missing')
		opts.term = await fillTermWrapper(
			opts.term,
			app.vocabApi,
			opts.term.q || { geneVariant: { type: 'predefined-groupset' } }
		)
		// supply the default q if opts.term0/2.bins/q is undefined
		// e.g. for scatterplot, opts.term2.q.mode='continuous' so will not
		// want to override with q.mode from the default q
		if (opts.term2)
			opts.term2 = await fillTermWrapper(
				opts.term2,
				app.vocabApi,
				opts.term2.bins || opts.term2.q ? undefined : getT0T2defaultQ()
			)
		if (opts.term0)
			opts.term0 = await fillTermWrapper(
				opts.term0,
				app.vocabApi,
				opts.term0.bins || opts.term0.q ? undefined : getT0T2defaultQ()
			)
		// dynamic scatterplot is a child type of summary and following args are possible; if present, initialize them
		if (opts.colorTW) opts.colorTW = await fillTermWrapper(opts.colorTW, app.vocabApi)
		if (opts.shapeTW) opts.shapeTW = await fillTermWrapper(opts.shapeTW, app.vocabApi)
		if (opts.scaleDotTW) opts.scaleDotTW = await fillTermWrapper(opts.scaleDotTW, app.vocabApi)
	} catch (e: any) {
		if (e.stack) console.log(e.stack)
		throw new Error(`${e} [summary getPlotConfig()]`)
	}

	const config = {
		chartType: 'summary',
		childType: 'barchart',
		term: opts.term,
		groups: [],
		controlLabels: Object.assign({}, defaultUiLabels, app.vocabApi.termdbConfig.uiLabels || {}),
		//Allow hiding the plot filter when appropriate (e.g. single cell summary plots)
		hidePlotFilter: opts.hidePlotFilter || false,
		settings: {
			controls: {
				isOpen: false
			},
			common: {
				use_logscale: false, // flag for y-axis scale type, 0=linear, 1=log
				use_percentage: false
				// Move to barchart settings
				// barheight: 300, // maximum bar length
				// barwidth: 20, // bar thickness
				// barspace: 2 // space between two bars
			},

			barchart: getDefaultBarSettings(app),

			violin: getDefaultViolinSettings(app),

			boxplot: getDefaultBoxplotSettings(app),

			sampleScatter: getDefaultScatterSettings(opts)
		},
		mayAdjustConfig(config, edits: { childType?: string } = {}) {
			mayAdjustConfig(config, opts, edits)
			// also covers an explicit childType, such as from a saved session
			if (config.childType == 'violin' && app.vocabApi.termdbConfig.hiddenSummaryCharts?.includes('violin'))
				config.childType = 'boxplot'
		}
	}
	//config.mayAdjustConfig(config)

	// TODO: may do similar thing for custom term
	if (config.term.term.type == 'geneVariant') config.settings.barchart.colorBars = true

	// may apply term-specific changes to the default object
	copyMerge(config, opts)
	// always use the dataset-configured control/ui labels
	// to override ui labels from recovered session state
	Object.assign(config.controlLabels, app.vocabApi.termdbConfig.uiLabels || {})
	return config
}

/**
 * Whether the summary "Scatter" toggle should be shown for the current terms.
 *
 * The toggle plots term against term2, so it is shown whenever both terms are numeric,
 * regardless of whether the dynamicScatter chart type is enabled for the cohort.
 *
 * Exported so it can be tested directly.
 */
export function isScatterToggleVisible(term, term2): boolean {
	return isNumericTw(term) && isNumericTw(term2)
}

/** Whether the summary "Violin" toggle should be shown for the current terms. Exported so it can be tested directly. */
export function isViolinToggleVisible(term, term2, termdbConfig): boolean {
	if (termdbConfig?.hiddenSummaryCharts?.includes('violin')) return false
	return isNumericTw(term) || isNumericTw(term2)
}

const discreteByContinuousPlots = new Set(['violin', 'boxplot'])

/**
 * Adjusts the childType of a summary plot config based on the term types and modes.
 * This is exported so it can be tested directly.
 */
export function mayAdjustConfig(config, opts, edits: { childType?: string } = {}) {
	/*
		when recovering from state rehydration:
		- Mass store must call mayAdjustConfig(), if available, since the recovered state
		may be partial such as from an example url. Even a previously saved "full" state
		may still need to be filled or reshaped with new state config/settings.
	*/

	if (edits.childType) {
		// no need to set config.childType if a value is already specified
		// in an edits object (optional second argument), as processed by mass store
		if (config.childType != edits.childType) throw `action.config.childType was not applied in mass store.plot_edit()`
		return
	}
	// config.childType may be stale, OR edits.childType may not be available,
	// when the summary plot_edit is triggered by replacing a term, such as replacing
	// categorical overlay with numeric, in which case the dispatched action might not
	// know in advance what the chiltType should be. It is much more reliable and consistent
	// to determine the default plots here, depending on the processed config.
	if (config.term?.q?.mode == 'continuous' && config.term2?.q?.mode == 'continuous') {
		// TODO: may need more logic later if more than one summary childType,
		// besides scatter, can support 2 continuous terms
		config.childType = 'sampleScatter'
	} else if (config.term?.term?.type == 'termCollection' && config.term?.type !== 'TermCollectionTWFraction') {
		if (config.term.term.memberType == 'categorical') {
			config.childType = 'barchart' // ok to overwrite as it can only be barchart
		} else if (config.term.term.memberType == 'numeric') {
			if (config.childType) {
				// already given.
				if (config.childType == 'barchart') {
					// wrong type, overwrite with default
					config.childType = 'violin'
				} else {
					// do not overwrite e.g. if value is boxplot. though this is not further validated
				}
			} else {
				config.childType = 'violin'
			}
		} else {
			throw new Error('config.term.term.memberType not categorical or numeric')
		}
	} else if (config.term?.q?.mode == 'continuous' || config.term2?.q?.mode == 'continuous') {
		if (!discreteByContinuousPlots.has(config.childType)) {
			// only change config.childType if the current value is not supported by discrete + continuous tw
			if (opts.childType && !discreteByContinuousPlots.has(opts.childType)) {
				console.warn(
					`ignoring summary opts.childType='${opts.childType}' since it does not support plotting discrete by continuous tw's`
				)
				config.childType = 'violin'
			} else {
				config.childType = opts.childType || 'violin'
			}
		}
	} else {
		// TODO: may need more logic later if more than one summary childType,
		// besides barchart, can support discrete tw only
		config.childType = 'barchart'
	}
}
