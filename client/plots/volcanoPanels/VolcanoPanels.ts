import type { BasePlotConfig, MassState } from '#mass/types/mass'
import { copyMerge, type AppApi, type ComponentApi, type RxComponent } from '#rx'
import { formatHeaderText } from '#dom'
import { PlotBase } from '../PlotBase'
import { PlotPanel, type MenuItem, type MenuSection } from '../plotPanel/PlotPanel'
import { getSettingItems } from '../plotPanel/settingItems'
import { getDefaultGseaSettings } from '../gsea/settings/defaults'
import { volcanoInit, getPlotConfig as getVolcanoConfig } from '../volcano/Volcano'
import { VolcanoControlInputs } from '../volcano/VolcanoControlInputs'
import type { GeneLink } from '../volcano/geneLink'
import type { VolcanoHost, VolcanoRun } from '../volcano/host'
import { getAnalysisLabel, getVolcanoHandler, type VolcanoAction } from '../volcano/handlers'
import { editSettings, getDownloadItem, type PanelOpts } from './panelOpts'

/** A plot beside the volcano. Its panel is hidden until the plot shows it, at its first update after the volcano */
export type Follower = {
	/** of the follower and, in test ids, of its panel */
	name: string
	title: string
	init: (opts: PanelOpts & { app: AppApi; id: string }) => Promise<ComponentApi>
}

/** Settings of the volcano under a heading of their own in its menu, by settingsKey, with the actions that go with them */
export type SettingGroup = { heading: string; keys: string[]; actions?: VolcanoAction[] }

/* The analysis of two groups, or a precomputed one, as a volcano and the plots that go with it. Each is in a panel, whose
menu has all of its options (../plotPanel/PlotPanel.ts). A data type with such an analysis extends this class: ../diffExpression,
../diffMethylation and ../singleCellDiffExpression. The analysis of any other data type is ../diffAnalysis.

The plots are of one analysis, that of the volcano, and share the plot config, where each has its own settings{} entry. rx
updates components of the same parent at once, so the other plots are children of the volcano (../volcano/host.ts), which
are updated after it. */
export abstract class VolcanoPanels extends PlotBase implements RxComponent {
	abstract type: string
	abstract termType: string
	run?: VolcanoRun
	link: GeneLink = {}
	followers: VolcanoHost['followers'] = {}
	panels: { volcano?: PlotPanel; [follower: string]: PlotPanel | undefined } = {}

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const holder = opts.holder
		this.dom = {
			header: opts.header,
			errdiv: holder.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			row: holder
				.append('div')
				.style('display', 'flex')
				.style('flex-wrap', 'wrap')
				.style('gap', '20px')
				.style('align-items', 'flex-start')
				.style('padding', '10px')
		}
	}

	/** the plots beside the volcano that the dataset and the groups have data for, in order */
	abstract getFollowers(config: any): Follower[]
	/** the settings of the volcano that are not of its drawing alone */
	abstract getSettingGroups(config: any): SettingGroup[]
	/** the caption of a volcano without a significant row */
	abstract getEmptyCaption(config: any): string

	getState(appState: MassState) {
		const config = appState.plots.find((p: BasePlotConfig) => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		return { config }
	}

	reactsTo(action: any) {
		if (action.type.startsWith('plot_')) return action.id === this.id
		return action.type.startsWith('filter') || action.type.startsWith('cohort') || action.type == 'app_refresh'
	}

	async init(appState: MassState) {
		const { config } = this.getState(appState) as any
		const testid = `sjpp-${this.type}`
		this.dom.row.attr('data-testid', testid)
		this.renderTitle(config)
		const volcano = new PlotPanel(this.dom.row, { title: 'Volcano', testid: `${testid}-volcano` })
		volcano.setMenu(() => this.getVolcanoMenu())
		this.panels.volcano = volcano
		const followers = this.getFollowers(config)
		for (const { name, title } of followers) {
			const panel = new PlotPanel(this.dom.row, { title, testid: `${testid}-${name}` })
			panel.show(false)
			this.panels[name] = panel
		}
		this.components.volcano = await volcanoInit({
			app: this.app,
			id: this.id,
			holder: volcano.body,
			termType: this.termType,
			host: { followers: this.followers, link: this.link, setRun: run => this.setRun(run) } satisfies VolcanoHost
		})
		for (const { name, init } of followers) {
			this.followers[name] = await init({
				app: this.app,
				id: this.id,
				panel: this.panels[name]!,
				link: this.link,
				getRun: () => this.run
			})
		}
	}

	/** the plots render themselves */
	main() {}

	renderTitle(config: any) {
		if (!this.dom.header) return
		const label = getAnalysisLabel(this.termType, this.app.vocabApi.termdbConfig, config.tw).toUpperCase()
		formatHeaderText({
			header: this.dom.header,
			chartType: `DIFFERENTIAL ${label} ANALYSIS`,
			text: config.headerText || config.tw?.term?.name || ''
		})
	}

	/** by the volcano, before the other plots are updated */
	setRun(run?: VolcanoRun) {
		this.run = run
		const panel = this.panels.volcano!
		panel.setCaption(run && (run.caption || this.getEmptyCaption(this.getConfig())))
		panel.update()
	}

	/** the settings of the analysis are apart from those of the volcano alone */
	getVolcanoMenu(): MenuSection[] {
		const { termdbConfig } = this.app.vocabApi
		const config = this.getConfig()
		const { inputs } = new VolcanoControlInputs(
			config,
			this.termType,
			termdbConfig?.queries?.dnaMethylation?.elementTypes,
			this.app.opts?.genome?.majorchrorder,
			termdbConfig
		)
		const groups = this.getSettingGroups(config)
		const groupedKeys = new Set(groups.flatMap(g => g.keys))
		const groupedActions = new Set(groups.flatMap(g => g.actions || []))
		const getItems = (isIncluded: (key: string) => boolean) =>
			getSettingItems(
				inputs.filter(input => isIncluded(input.settingsKey!)),
				config,
				(chartType, settings) => editSettings(this, chartType, settings)
			)
		const getActions = (isIncluded: (action: VolcanoAction) => boolean): MenuItem[] =>
			(this.run?.actions || [])
				.filter(a => isIncluded(a.action))
				.map(a => ({ kind: 'action', label: a.label, onClick: a.open }))
		return [
			{
				items: [...(this.run ? [getDownloadItem(this.run.download)] : []), ...getActions(a => !groupedActions.has(a))]
			},
			...groups.map(({ heading, keys, actions }) => ({
				heading,
				items: [...getItems(key => keys.includes(key)), ...getActions(a => !!actions?.includes(a))]
			})),
			{ heading: 'Volcano', items: getItems(key => !groupedKeys.has(key)) }
		]
	}

	/** of the app state: the volcano is drawn before this.state is set by its next update */
	getConfig(): any {
		return this.app.getState().plots.find((p: any) => p.id === this.id)
	}

	/** rx destroys the volcano, but not the plots that it only updates */
	destroy() {
		for (const follower of Object.values(this.followers)) follower.destroy()
		for (const panel of Object.values(this.panels)) panel?.destroy()
	}
}

/** The plot config of a class that extends VolcanoPanels. followerSettings: those of the plots beside the volcano, by the key
 * of each */
export async function getPanelsConfig(
	termType: string,
	opts: any,
	app: AppApi,
	followerSettings: { [key: string]: object }
) {
	if (getVolcanoHandler(termType).comparesGroups && opts.samplelst?.groups?.length != 2)
		throw new Error('two sample groups are required for a differential analysis')
	const { settings } = (await getVolcanoConfig(
		{ termType, samplelst: opts.samplelst, tw: opts.tw, confounderTws: opts.confounderTws, overrides: opts.overrides },
		app
	)) as any
	const config = {
		termType,
		// the volcano and its data model read their config from this one
		childType: 'volcano',
		// TODO: the groups are of the filter of the app only, as in the differential analysis of other data types
		hidePlotFilter: true,
		highlightedData: [],
		confounderTws: [],
		settings: {
			volcano: settings.volcano,
			gsea: getDefaultGseaSettings(undefined, {
				...opts,
				// of a methylation analysis, whose genes are ranked by its element class
				elementType: opts.settings?.volcano?.elementType || settings.volcano.elementType
			}),
			...followerSettings
		}
	}
	return copyMerge(config, opts)
}
