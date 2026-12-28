import type { BasePlotConfig, MassState } from '#mass/types/mass'
import { getCompInit, copyMerge, type AppApi, type ComponentApi, type RxComponent } from '#rx'
import { formatHeaderText } from '#dom'
import { GENE_EXPRESSION } from '#types'
import { PlotBase } from '../PlotBase'
import { PlotPanel, type MenuItem, type MenuSection } from '../plotPanel/PlotPanel'
import { getSettingItems } from '../plotPanel/settingItems'
import { getDefaultGseaSettings } from '../gsea/settings/defaults'
import { volcanoInit, getPlotConfig as getVolcanoConfig } from '../volcano/Volcano'
import { VolcanoControlInputs } from '../volcano/VolcanoControlInputs'
import type { GeneLink } from '../volcano/geneLink'
import type { VolcanoHost, VolcanoRun } from '../volcano/host'
import { getAnalysisLabel, getVolcanoHandler } from '../volcano/handlers'
import { comparesIsoforms, hasGeneSetBars } from '../volcano/handlers/geneExpression'
import { editSettings, getDownloadItem, type PanelOpts } from './panelOpts'
import { getDefaultSettings } from './settings'

/* The differential expression of two groups, of bulk RNA-seq counts or of the pseudobulk counts of a cell type: the volcano
of the genes, the fold change of each isoform against that of its gene, and the enriched gene sets. Each is in a panel, whose
menu has all of its options (../plotPanel/PlotPanel.ts).

The plots are of one analysis, that of the volcano, and share the plot config: settings.volcano, .geneIsoformScatter,
.geneSetBars and .gsea. rx updates components of the same parent at once, so the other two are children of the volcano
(../volcano/host.ts), which are updated after it. The differential analysis of any other data type is ../diffAnalysis. */
class DiffExpression extends PlotBase implements RxComponent {
	static type = 'diffExpression'
	type = DiffExpression.type
	run?: VolcanoRun
	link: GeneLink = {}
	followers: VolcanoHost['followers'] = {}
	panels!: { volcano: PlotPanel; scatter?: PlotPanel; geneSets?: PlotPanel }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const holder = opts.holder
		this.dom = {
			header: opts.header,
			errdiv: holder.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			row: holder
				.append('div')
				.attr('data-testid', 'sjpp-diffExpression')
				.style('display', 'flex')
				.style('flex-wrap', 'wrap')
				.style('gap', '20px')
				.style('align-items', 'flex-start')
				.style('padding', '10px')
		}
	}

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
		this.renderTitle(config)
		this.panels = this.getPanels(config)
		this.panels.volcano.setMenu(() => this.getVolcanoMenu())
		this.components.volcano = await volcanoInit({
			app: this.app,
			id: this.id,
			holder: this.panels.volcano.body,
			termType: GENE_EXPRESSION,
			host: { followers: this.followers, link: this.link, setRun: run => this.setRun(run) } satisfies VolcanoHost
		})
		if (this.panels.scatter) {
			const { componentInit } = await import('../geneIsoformScatter/GeneIsoformScatter.ts')
			this.followers.scatter = await componentInit(this.getFollowerOpts(this.panels.scatter))
		}
		if (this.panels.geneSets) {
			const { componentInit } = await import('../geneSetBars/GeneSetBars.ts')
			this.followers.geneSets = await componentInit(this.getFollowerOpts(this.panels.geneSets))
		}
	}

	/** the plots render themselves */
	main() {}

	renderTitle(config: any) {
		if (!this.dom.header) return
		const label = getAnalysisLabel(GENE_EXPRESSION, this.app.vocabApi.termdbConfig, config.tw).toUpperCase()
		formatHeaderText({
			header: this.dom.header,
			chartType: `DIFFERENTIAL ${label} ANALYSIS`,
			text: config.headerText || config.tw?.term?.name || ''
		})
	}

	/** those that the dataset and the groups have data for. The volcano shows at first, and the others once there is a run */
	getPanels(config: any): DiffExpression['panels'] {
		const { termdbConfig } = this.app.vocabApi
		const add = (title: string, name: string) =>
			new PlotPanel(this.dom.row, { title, testid: `sjpp-diffExpression-${name}` })
		const volcano = add('Volcano', 'volcano')
		const scatter = comparesIsoforms(termdbConfig, config.tw) ? add('Gene vs isoform', 'scatter') : undefined
		const geneSets = hasGeneSetBars(termdbConfig) ? add('Gene set enrichment', 'geneSets') : undefined
		for (const panel of [scatter, geneSets]) panel?.show(false)
		return { volcano, scatter, geneSets }
	}

	getFollowerOpts(panel: PlotPanel) {
		return {
			app: this.app,
			id: this.id,
			panel,
			link: this.link,
			getRun: () => this.run
		} satisfies PanelOpts & { app: AppApi; id: string }
	}

	/** by the volcano, before the other plots are updated */
	setRun(run?: VolcanoRun) {
		this.run = run
		const panel = this.panels.volcano
		panel.setCaption(run && (run.caption || 'no DE genes'))
		panel.update()
		// the volcano was drawn again, without the ring of the gene
		this.link.volcano?.pin(this.getConfig().settings.geneIsoformScatter?.gene || undefined)
	}

	/** the settings of the analysis change every plot, and are apart from those of the volcano alone */
	getVolcanoMenu(): MenuSection[] {
		const { termdbConfig } = this.app.vocabApi
		const config = this.getConfig()
		const analysisKeys = new Set(
			getVolcanoHandler(GENE_EXPRESSION).getControlInputs!({ elementTypes: [], chromosomes: [], termdbConfig }).map(
				input => input.settingsKey
			)
		)
		const { inputs } = new VolcanoControlInputs(config, GENE_EXPRESSION, undefined, undefined, termdbConfig)
		const getItems = (ofAnalysis: boolean) =>
			getSettingItems(
				inputs.filter(input => analysisKeys.has(input.settingsKey) == ofAnalysis),
				config,
				(chartType, settings) => editSettings(this, chartType, settings)
			)
		const getActions = (ofAnalysis: boolean): MenuItem[] =>
			(this.run?.actions || [])
				.filter(a => (a.action == 'confounders') == ofAnalysis)
				.map(a => ({ kind: 'action', label: a.label, onClick: a.open }))
		const hasOthers = !!(this.panels.scatter || this.panels.geneSets)
		return [
			{ items: [...(this.run ? [getDownloadItem(this.run.download)] : []), ...getActions(false)] },
			{
				heading: hasOthers ? 'Analysis, of all plots' : 'Analysis',
				items: [...getItems(true), ...getActions(true)]
			},
			{ heading: 'Volcano', items: getItems(false) }
		]
	}

	/** of the app state: the volcano is drawn before this.state is set by its next update */
	getConfig(): any {
		return this.app.getState().plots.find((p: any) => p.id === this.id)
	}

	/** rx destroys the volcano, but not the plots that it only updates */
	destroy() {
		for (const follower of Object.values(this.followers)) follower.destroy()
		for (const panel of Object.values(this.panels || {})) panel?.destroy()
	}
}

export const diffExpressionInit = getCompInit(DiffExpression)
export const componentInit = diffExpressionInit

export async function getPlotConfig(opts: any, app: AppApi) {
	if (opts.samplelst?.groups?.length != 2) throw new Error('two sample groups are required for differential expression')
	const termType = GENE_EXPRESSION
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
			gsea: getDefaultGseaSettings(undefined, opts),
			...getDefaultSettings(app.vocabApi.termdbConfig, opts.tw)
		}
	}
	return copyMerge(config, opts)
}
