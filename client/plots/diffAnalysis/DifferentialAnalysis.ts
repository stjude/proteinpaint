import type { BasePlotConfig, MassState } from '#mass/types/mass'
import type { Div } from '../../types/d3'
import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { importPlot } from '../importPlot.js'
import { Menu, formatHeaderText } from '#dom'
import type { DiffAnalysisDom, /*DiffAnalysisOpts,*/ DiffAnalysisPlotConfig } from './DiffAnalysisTypes'
import { DiffAnalysisView } from './view/DiffAnalysisView'
import {
	getDefaultVolcanoSettings,
	validateVolcanoSettings,
	getEmbeddedPlotSettings
} from '../volcano/settings/defaults.ts'
import { getDefaultGseaSettings } from '#plots/gsea/settings/defaults.ts'
import { getAnalysisLabel } from '../volcano/handlers'
import { DATermTypes, enabledTermTypes } from './enabledTermTypes'

const { SINGLECELL_CELLTYPE } = DATermTypes

class DifferentialAnalysis extends PlotBase implements RxComponent {
	static type = 'differentialAnalysis'

	type: string
	components: {
		plots: { [key: string]: any }
	}
	dom: DiffAnalysisDom
	parentId?: string
	plotTabs?: DiffAnalysisView
	plotsDiv: { [key: string]: Div }
	plotsControlsDiv: { [key: string]: Div }
	termType: string

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.type = DifferentialAnalysis.type
		this.components = {
			plots: {}
		}
		this.termType = opts.termType
		const holder = opts.holder.classed('sjpp-diff-analysis-main', true)
		const controls = opts.controls ? holder : holder.append('div')
		const div = holder
			.append('div')
			.style('padding', '5px')
			.style('display', 'inline-block')
			.style('vertical-align', 'top')
		// own error div: otherwise PlotBase.printError() would write into the error bar of a child plot, hidden with its tab
		const errdiv = div.append('div').attr('class', 'sja_errorbar').style('display', 'none')
		const tabsDiv = div.append('div').attr('id', 'sjpp-diff-analysis-tabs').style('display', 'inline-block')
		const plots = div.append('div').attr('id', 'sjpp-diff-analysis-tabs-content')
		this.dom = {
			controls: controls.style('display', 'inline-block'),
			div,
			errdiv,
			tabsDiv,
			plots: plots,
			tip: new Menu({ padding: '' })
		}
		if (opts.header) this.dom.header = opts.header
		this.plotsControlsDiv = {}
		this.plotsDiv = {}

		if (opts.parentId) this.parentId = opts.parentId
	}

	getState(appState: MassState) {
		const config = appState.plots.find((p: BasePlotConfig) => p.id === this.id)
		if (!config) {
			throw new Error(
				`No plot with id='${this.id}' found. Did you set this.id before this.api = getComponentApi(this)?`
			)
		}
		return {
			config
		}
	}

	reactsTo(action) {
		if (action.type.startsWith('plot_')) {
			return action.id === this.id || action.id == this.parentId
		}
		if (action.type.startsWith('filter')) return true
		if (action.type.startsWith('cohort')) return true
		if (action.type == 'app_refresh') return true
	}

	async init(appState: MassState) {
		const state = this.getState(appState)
		const config = structuredClone(state.config) as DiffAnalysisPlotConfig

		this.plotTabs = new DiffAnalysisView(this.app, config, this.dom)

		if (this.dom.header) {
			const text = config?.headerText || (config.tw?.term?.name ?? '')
			const typeStr = getAnalysisLabel(config.termType, this.app.vocabApi.termdbConfig, config.tw).toUpperCase()
			formatHeaderText({
				header: this.dom.header,
				chartType: `DIFFERENTIAL ${typeStr} ANALYSIS`,
				text
			})
		}
	}

	async setComponent(config: DiffAnalysisPlotConfig) {
		this.plotsControlsDiv[config.childType] = this.dom.controls.append('div')
		this.plotsDiv[config.childType] = this.dom.plots.append('div')
		const opts = {
			app: this.app,
			holder: this.plotsDiv[config.childType],
			id: this.id,
			parent: this.api,
			controls: this.plotsControlsDiv[config.childType],
			termType: config.termType,
			/* the volcano hides the tabs when its analysis fails: the other tabs (GSEA) are run off
			that analysis, and there is nothing to switch to */
			showTabs: (show: boolean) => this.dom.tabsDiv.style('display', show ? 'inline-block' : 'none')
		}
		const _ = await importPlot(config.childType, `unsupported childType='${config.childType}'`)
		this.components.plots[config.childType] = await _.componentInit(opts)
	}

	async main() {
		const config = structuredClone(this.state.config)
		if (config.chartType != this.type) return

		//TODO: Change to use parentId instead
		if (!this.components.plots[config.childType]) await this.setComponent(config)

		for (const childType in this.components.plots) {
			const chart = this.components.plots[childType]
			if (chart.type != config.childType) {
				this.plotsDiv[chart.type].style('display', 'none')
				this.plotsControlsDiv[chart.type].style('display', 'none')
			}
		}
		this.plotsDiv[config.childType].style('display', '')
		this.plotsControlsDiv[config.childType].style('display', '')

		if (this.plotTabs) this.plotTabs.update(config)
	}
}

export const DiffAnalysisInit = getCompInit(DifferentialAnalysis)
export const componentInit = DiffAnalysisInit

/* `app` is supplied by the mass store (store.ts calls getPlotConfig(savedPlot, app, activeCohort))
and is threaded into the volcano defaults below, which read the dataset's preferred starting
element class off termdbConfig. Without it that lookup silently returns undefined and every
dataset falls back to the legacy 'promoter' matrix. */
export function getPlotConfig(opts: any, app?: any) {
	if (!opts.termType) throw new Error('.termType is required')
	if (!enabledTermTypes.has(opts.termType))
		throw new Error(`termType = '${opts.termType}' not supported by Differential Analysis`)

	const config = {
		chartType: 'differentialAnalysis',
		childType: 'volcano',
		termType: opts.termType,
		settings: {},
		highlightedData: opts.highlightedData || [],
		hidePlotFilter: true //TODO: Support filtering and reactivity in child plots
	} as any

	if (opts?.tw?.term?.name && opts.headerText)
		throw new Error('Cannot provide both tw.term.name and headerText. Please choose one to use as the plot title.')

	/** TODO: Fix this config. This only applies to the
	 * gdc and won't work long term for terms */
	if (opts.termType == SINGLECELL_CELLTYPE) {
		Object.assign(config, {
			categoryName: opts.categoryName || '',
			termId: opts.termId || '',
			sample: opts.sample || { sID: '', eID: '' }
		})
	}

	config.settings.volcano = getDefaultVolcanoSettings(opts.overrides, { ...opts, app: opts.app || app })
	/* the volcano's element class is known here, before GSEA has a daRequest to read it from. A
	launcher may set it in opts.settings.volcano, which is merged in only at the end. */
	config.settings.gsea = getDefaultGseaSettings(opts.overrides, {
		...opts,
		elementType: opts.settings?.volcano?.elementType || config.settings.volcano.elementType
	})

	// of the plot beside the volcano, whose controls read them before it opens
	Object.assign(config.settings, getEmbeddedPlotSettings(opts.termType, (opts.app || app)?.vocabApi?.termdbConfig))

	validateVolcanoSettings(config, opts)

	return copyMerge(config, opts)
}
