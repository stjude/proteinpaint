import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { controlsInit } from '../controls'
import { Menu, CustomDownloadMenu, downloadSVGsAsPdf, addGeneSearchbox, startElapsedTimer } from '#dom'
import { dofetch2, dofetch3 } from '#common/dofetch'
import { launchMethylationBrowser } from '../../dnameth/launch'
import { withOthersGroup } from '#mass/groups'
import { getCombinedTermFilter } from '#filter'
import { getStarburstDeSettings } from '../volcano/settings/defaults'
import type { MethylationStarburstResponse } from '#types'
import { takeTranscriptIds } from '../transcriptSearch'
import { getIsoformTerm } from '../volcano/handlers/isoformExpression'
import { sendsConfounders } from '../volcano/handlers/dnaMethylation'
import type { MenuItem, MenuSection } from '../plotPanel/PlotPanel'
import { getSettingItems } from '../plotPanel/settingItems'
import { editSettings, getDownloadItem, renderStart, type PanelOpts } from '../volcanoPanels/panelOpts'
import { starburstCutoffDefaults } from './settings'
import { drawStarburst, regionLabels, type Cutoffs, type StarburstData } from './view'
import type { ControlInputEntry } from '#mass/types/mass'

const defaultSettings: Cutoffs = starburstCutoffDefaults

/* Methylation change against expression change per transcript, its own core promoter and body side by side, for the
two groups of a volcano. Only for a dataset with transcript counts (queries.isoformExpressionCount): there is no
gene-level version. A click on a point opens the methylation track of its gene, or the transcript's expression, with
the same groups. See server/src/routes/termdb.methylationStarburst.ts for the data.

Two ways in: its own plot, or a panel of ../diffMethylation (opts.panel), where it shares the plot config of the volcano.
In a panel, its options are in the menu of the panel, and its settings are under settings.methylationStarburst, which the
volcano's state leaves out, so changing them never re-runs the volcano. The sex chromosomes and the samples follow the
volcano. It needs no result of the volcano, so it shows also beside a scan that found no region. */

/** open: in a panel, the button that starts the comparison was clicked */
type StarburstSettings = Cutoffs & { highlightGenes?: string[]; open?: boolean }

const WIKI = 'https://github.com/stjude/proteinpaint/wiki/Isoform-starburst-plot'

class MethylationStarburst extends PlotBase implements RxComponent {
	static type = 'methylationStarburst'
	type = MethylationStarburst.type
	tip = new Menu({ padding: '5px' })
	/** the gene search's own menu, made once rather than on every render */
	searchTip: Menu
	data?: StarburstData
	dataKey?: string
	/** each panel's svg, as the downloads and the app's PDF of all plots take it */
	chartImages: { name: string; svg: any }[] = []
	/** the region of each of chartImages */
	regions: (keyof typeof regionLabels)[] = []
	/** the menu of the download button, made for the panels of the drawing when it opens */
	downloadMenu?: CustomDownloadMenu
	destroyInteractions?: () => void
	declare components: { controls?: any }
	declare opts: Partial<PanelOpts> & { [key: string]: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const { panel } = this.opts
		// a click in the search's menu does not close the menu of the panel that the search is in
		this.searchTip = new Menu({ padding: '0px', ...(panel ? { parent_menu: panel.menu.dnode } : {}) })
		// a row: the plot takes the width the controls leave, so that its note wraps
		const root = (panel?.body || opts.holder)
			.append('div')
			.attr('data-testid', 'sjpp-methylationStarburst')
			.style('padding', panel ? 0 : '10px')
			.style('display', 'flex')
			.style('align-items', 'flex-start')
		this.dom = {
			header: opts.header,
			// the burger menu of the settings and the download button, as other plots have, beside the plot
			controls: panel ? undefined : root.append('div').style('flex', 'none'),
			// what each drawing replaces
			holder: root.append('div').style('flex', '1 1 auto').style('min-width', 0)
		}
		panel?.setMenu(() => this.getMenu())
	}

	async init() {
		this.components = {}
		if (this.opts.panel) return
		this.components = {
			controls: await controlsInit({
				app: this.app,
				id: this.id,
				holder: this.dom.controls,
				inputs: this.getControlInputs()
			})
		}
		this.components.controls.on('downloadClick.methylationStarburst', (event: MouseEvent) =>
			this.download(event.clientX, event.clientY, event.target as HTMLElement)
		)
		this.components.controls.on('helpClick.methylationStarburst', () => window.open(WIKI))
	}

	/** of the panel: what the burger menu and the buttons under it have in the plot of its own */
	getMenu(): MenuSection[] {
		const isNumber = (input: ControlInputEntry) => input.type == 'number'
		const settings = { methylationStarburst: this.state.settings }
		const results: MenuItem[] = [
			getDownloadItem(anchor => {
				const { left, bottom } = anchor.getBoundingClientRect()
				this.download(left, bottom, anchor)
			})
		]
		return [
			{
				items: [
					...(this.chartImages.length ? results : []),
					{ kind: 'action', label: 'Documentation', onClick: () => window.open(WIKI) }
				]
			},
			{
				items: [
					...getSettingItems(this.getControlInputs().filter(isNumber), { settings }, (_, s) => this.editSettings(s)),
					// it finds the transcripts of the drawing
					...(this.chartImages.length
						? [{ kind: 'custom', label: 'Highlight genes', render: td => this.renderGeneFinder(td) } as MenuItem]
						: [])
				]
			}
		]
	}

	/* The settings in the burger menu */
	getControlInputs(): ControlInputEntry[] {
		return [
			{
				label: '|Δβ| cutoff',
				type: 'number',
				chartType: 'methylationStarburst',
				settingsKey: 'minDeltaBeta',
				title: 'A transcript region passes when its |Δβ| is greater than this',
				min: 0,
				max: 1,
				step: 0.01
			},
			{
				label: 'DE q-value cutoff',
				type: 'number',
				chartType: 'methylationStarburst',
				settingsKey: 'maxQ',
				title: "A transcript passes when its expression change's q-value is less than this",
				min: 0,
				max: 1,
				step: 0.01
			},
			{
				label: 'Highlight genes',
				type: 'custom',
				chartType: 'methylationStarburst',
				settingsKey: 'highlightGenes',
				title: 'Genes or transcripts to ring and name in the plot',
				// redrawn on each update, from the pinned genes and the transcripts of the drawing
				init: (input: any) => ({ main: () => this.renderGeneFinder(input.dom.inputTd) })
			}
		] as ControlInputEntry[]
	}

	/* the menu of the download button: both panels as a PDF or an SVG, each panel as an SVG of its own, and each as a
	PDF of its own */
	download(x: number, y: number, target: HTMLElement) {
		const images = this.getChartImages()
		// none while a comparison is pending or after it failed
		if (!images.length) return
		const short = { promoter: 'core promoter', body: 'transcript body' }
		this.downloadMenu?.menu.destroy()
		this.downloadMenu = new CustomDownloadMenu({
			chartImages: images,
			filename: 'methylation_starburst',
			extraOptions: this.regions.map((region, i) => ({
				label: `PDF, ${short[region]}`,
				testid: `sjpp-methylationStarburst-download-${region}`,
				callback: () => void downloadSVGsAsPdf([images[i]], `methylation_starburst_${region}`, 'portrait')
			}))
		})
		this.downloadMenu.show(x, y, target as any)
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		const { panel } = this.opts
		const volcano = config.settings?.volcano || {}
		const settings: StarburstSettings = { ...defaultSettings, ...config.settings?.methylationStarburst }
		return {
			isStarted: !panel || !!settings.open,
			groups: config.tw.q.groups,
			/* the confounding factors that the analysis sent: its samples with no value of one are left out here too. In its
			own plot, those of the volcano that it was opened from */
			matchConfounders: !panel
				? config.matchConfounders
				: sendsConfounders(volcano, this.app.vocabApi.termdbConfig)
					? config.confounderTws
					: undefined,
			term: config.tw.term,
			filter: config.filter,
			excludeSexChr: !!(panel ? volcano.excludeSexChr : config.excludeSexChr),
			// in a panel, its plots take the volcano's height: a height edit redraws it, from the cached data
			height: panel ? volcano.height : undefined,
			settings,
			// with the sample filter of the volcano it was opened from, when that has one
			termfilter: getCombinedTermFilter(appState, config.filter)
		}
	}

	async main() {
		const state = this.state
		this.opts.panel?.show(true)
		if (!state.isStarted) return this.renderStart()
		// an in:false "others" placeholder becomes the group it stands for, as the volcano sends it
		const groups = withOthersGroup(state.groups, state.termfilter)
		const names = groups.map(g => g.name) as [string, string]
		const title = `Isoform Starburst Plot: ${names[1]} vs ${names[0]}`
		// the title of a panel is its own
		const isUntitled = !this.dom.header && !this.opts.panel
		if (this.dom.header) this.dom.header.text(title)
		const { genome, dslabel } = this.app.vocabApi.vocab
		const body = {
			genome,
			dslabel,
			// only to select samples, as the scan did: not factors of the DE run
			samplelst: { groups, ...(state.matchConfounders?.length ? { matchConfounders: state.matchConfounders } : {}) },
			excludeSexChr: state.excludeSexChr,
			// an isoform volcano run with this method and these filters is the same cached run
			...getStarburstDeSettings(this.app.vocabApi.termdbConfig),
			filter: state.termfilter?.filter,
			filter0: state.termfilter?.filter0
		}
		// a cutoff change redraws without asking the server again
		const key = JSON.stringify(body)
		if (key != this.dataKey && !(await this.load(body, key, isUntitled ? title : ''))) return
		this.dom.holder.selectAll('*').remove()
		if (isUntitled) this.dom.holder.append('div').style('font-weight', 'bold').text(title)
		const s = state.settings
		// the click menus of the previous drawing live on <body>: dispose of them before drawing again
		this.destroyInteractions?.()
		const drawn = drawStarburst(
			this.dom.holder,
			this.data!,
			s,
			names,
			this.tip,
			i => this.getActions(i, groups),
			s.highlightGenes,
			state.height
		)
		this.regions = drawn.panels.map(p => p.region)
		this.chartImages = drawn.panels.map(p => ({
			name: `Isoform Starburst Plot, ${regionLabels[p.region]}: ${names[1]} vs ${names[0]}`,
			svg: p.svg
		}))
		this.destroyInteractions = drawn.destroy
		this.dom.holder
			.append('div')
			.style('font-size', '0.8em')
			.style('opacity', 0.7)
			/* wrapped to the width of the panels, rather than widening the plot to its length on one line: the mass
			sandbox does not wrap its text (nowrap) */
			.style('white-space', 'normal')
			.style('inline-size', 0)
			.style('min-inline-size', '100%')
			.text(
				`${this.data!.sampleSize1} vs ${this.data!.sampleSize2} samples with methylation and expression; ` +
					`isoform DE by ${this.data!.deMethod || 'the volcano default'}. ` +
					(state.matchConfounders?.length
						? 'The confounding factors only select the samples: neither change is adjusted for them. '
						: '') +
					'Each point is a transcript, its own core promoter and body against its own expression change. ' +
					'Click a point for its options.'
			)
		this.opts.panel?.setCaption(`${this.data!.genes.length.toLocaleString()} transcripts`)
		this.opts.panel?.update()
	}

	/** in place of the plot of a panel, until its button is clicked */
	renderStart() {
		this.clear()
		const text =
			'The methylation change of the core promoter and the body of each transcript, against its expression change. ' +
			'A first run can take up to a minute.'
		const label = 'Compare methylation and expression'
		renderStart(this.dom.holder, { text, label, testid: 'sjpp-methylationStarburst-start' }, () =>
			this.editSettings({ open: true })
		)
	}

	/** Nothing of the previous comparison to show or download while another is pending, or after it fails: the images are set
	 * again once the new one is drawn */
	clear() {
		this.dataKey = undefined
		this.data = undefined
		this.dom.holder.selectAll('*').remove()
		this.destroyInteractions?.()
		this.destroyInteractions = undefined
		this.chartImages = []
		this.regions = []
		this.downloadMenu?.menu.destroy()
		this.downloadMenu = undefined
		this.opts.panel?.setCaption()
		this.opts.panel?.update()
	}

	/** Sets this.data, or shows why there is none, and then returns false. isRetry: not from the cache, which keeps an error
	 * too */
	async load(body: any, key: string, title: string, isRetry = false): Promise<boolean> {
		this.clear()
		if (title) this.dom.holder.append('div').style('font-weight', 'bold').text(title)
		/* As the volcano waits: a padded, softer line with the time elapsed, so a first run of up to a minute is seen to be
		running. A readable minimum width: a panel is as narrow as its content (min-content), which for text alone is its
		longest word, one or two words to a line. */
		const wait = this.dom.holder
			.append('div')
			.attr('data-testid', 'sjpp-methylationStarburst-wait')
			.style('min-inline-size', '36em')
			.style('padding-block', '20px')
			.style('opacity', 0.75)
		const stopTimer = startElapsedTimer(
			wait,
			'Computing promoter and body methylation and expression for every transcript. A first run can take up to a minute.'
		)
		try {
			const opts = { signal: this.api?.getAbortSignal(), body }
			const data: MethylationStarburstResponse = await (isRetry ? dofetch2 : dofetch3)(
				'termdb/methylationStarburst',
				opts
			)
			if ('error' in data) throw new Error(data.error)
			// only a request with preAnalysis gets the sample counts alone
			if ('preAnalysis' in data) throw new Error('unexpected pre-analysis response')
			this.data = data
			this.dataKey = key
			return true
		} catch (e: any) {
			if (this.app.isAbortError(e)) throw e
			console.error(e)
			this.renderError(e?.message || String(e), body, key, title)
			return false
		} finally {
			stopTimer()
			wait.remove()
		}
	}

	/** such as of a server that has no memory for the run now */
	renderError(message: string, body: any, key: string, title: string) {
		const div = this.dom.holder.append('div').attr('data-testid', 'sjpp-methylationStarburst-error')
		div.style('padding', '20px 0').style('min-inline-size', '24em')
		div.append('div').style('margin-bottom', '10px').text(`The starburst plot is not available: ${message}`)
		div
			.append('button')
			.attr('type', 'button')
			.text('Try again')
			.on('click', async () => {
				if (await this.load(body, key, title, true)) await this.main()
			})
	}

	/** in a panel, in the config that it shares */
	editSettings(s: Partial<StarburstSettings>) {
		return editSettings(this, 'methylationStarburst', s)
	}

	/* Genes to ring and name, found with the portal's gene search and kept in the plot settings, each removable. A
	gene's transcripts are many points, which this is the way to find among tens of thousands. */
	renderGeneFinder(td: any) {
		td.selectAll('*').remove()
		const pinned: string[] = this.state?.settings.highlightGenes || []
		const edit = (highlightGenes: string[]) => this.editSettings({ highlightGenes })
		const row = td.append('div')
		const searchRow = row.append('div')
		/* The message and the pinned genes take the width that the search box gives the menu and wrap within it
		(inline-size 0 with a 100% minimum adds no width of its own): on one line each pinned gene widened the burger
		menu, which squeezed the plot beside it. white-space undoes the sandbox's nowrap; balance where supported. */
		const underSearch = () =>
			row.append('div').style('inline-size', 0).style('min-inline-size', '100%').style('white-space', 'normal')
		const msg = underSearch().style('color', '#b00')
		const chips = underSearch()
			.style('display', 'flex')
			.style('flex-wrap', 'wrap')
			.style('flex-wrap', 'balance')
			.style('gap', '4px')
		const inPlot = new Set(this.data?.genes || [])
		const search = addGeneSearchbox({
			tip: this.searchTip,
			genome: this.app.opts.genome,
			row: searchRow,
			searchOnly: 'gene',
			// a transcript id is taken too, see below
			placeholder: 'Gene or transcript',
			hideHelp: true,
			focusOff: true,
			testid: 'sjpp-methylationStarburst-findGene',
			callback: () => {
				const gene = search.geneSymbol
				if (!gene) return
				if (!inPlot.has(gene)) {
					msg.text(`${gene} is not in this plot`)
					return
				}
				msg.text('')
				if (!pinned.includes(gene)) edit([...pinned, gene])
			}
		})
		// a transcript id pins that one transcript
		takeTranscriptIds(row, this.data?.isoforms || [], this.searchTip, id => {
			msg.text('')
			if (!pinned.includes(id)) edit([...pinned, id])
		})
		if (pinned.length) chips.style('margin-block-start', '4px')
		for (const gene of pinned)
			chips
				.append('button')
				.attr('type', 'button')
				.attr('aria-label', `Remove ${gene}`)
				.style('font-size', '0.9em')
				.text(`${gene} ×`)
				.on('click', () => edit(pinned.filter(gn => gn != gene)))
	}

	/* What a click on a point offers, in a menu that stays until dismissed: the methylation track of its gene, and the
	transcript's own expression by the two groups, as the isoform volcano's rows offer */
	getActions(i: number, groups: any[]): { label: string; onClick: () => void }[] {
		const gene = this.data!.genes[i]
		const isoform = this.data!.isoforms[i]
		const actions = [{ label: `Methylation track of ${gene}`, onClick: () => void this.launchLocus(gene, groups) }]
		const termdbConfig = this.app.vocabApi.termdbConfig
		if (!termdbConfig?.queries?.isoformExpression) return actions
		const { filter, term } = this.state
		const summary = (childType: 'violin' | 'boxplot') =>
			this.app.dispatch({
				type: 'plot_create',
				config: {
					chartType: 'summary',
					childType,
					// the plot-local filter that the starburst's own DE and methylation runs apply
					filter,
					term: { q: { mode: 'continuous' }, term: getIsoformTerm({ gene_name: isoform, gene }, termdbConfig) },
					term2: {
						q: { groups, type: 'custom-samplelst' },
						term
					}
				}
			})
		return [
			...actions,
			{ label: 'Isoform expression: violin', onClick: () => void summary('violin') },
			{ label: 'Isoform expression: box plot', onClick: () => void summary('boxplot') }
		]
	}

	/* the gene's per-patient methylation and expression, with this plot's groups as the strip; beside the volcano of a DMR
	scan, with the scan's DMRs */
	launchLocus(gene: string, groups: any[]) {
		const { filter, term } = this.state
		return launchMethylationBrowser(
			this.app,
			{ gene },
			{ q: { groups, type: 'custom-samplelst' }, term },
			this.opts.getRun?.()?.dmrFile,
			filter
		)
	}

	/** remove the body-mounted menus: the click menus of the plot's points, the tooltip and the download menu */
	destroy() {
		this.destroyInteractions?.()
		this.tip.destroy()
		this.searchTip.destroy()
		this.downloadMenu?.menu.destroy()
	}

	/* copies: the app's PDF of all plots and its report number the names of what they are given */
	getChartImages() {
		return this.chartImages.map(c => ({ ...c }))
	}
}

export const componentInit = getCompInit(MethylationStarburst)

export function getPlotConfig(opts: any) {
	if (opts.tw?.q?.groups?.length != 2) throw new Error('two sample groups are required for the starburst plot')
	// no plot-local sample filter: the groups are sample lists that the methylation side does not filter further
	return copyMerge({ hidePlotFilter: true, settings: { methylationStarburst: { ...defaultSettings } } }, opts)
}
