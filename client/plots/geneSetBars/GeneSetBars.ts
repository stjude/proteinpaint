import { getCompInit, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { CustomDownloadMenu, Menu, renderTable, startElapsedTimer } from '#dom'
import { dofetch2, dofetch3 } from '#common/dofetch'
import { getDefaultGseaSettings } from '../gsea/settings/defaults'
import { getEnrichmentRequest } from '../gsea/viewModel/GSEAViewModel'
import { getGseaInputs } from '../gsea/view/GSEAControls'
import { getGroupColors } from '../volcano/colors'
import type { VolcanoRun } from '../volcano/host'
import { editSettings, getDownloadItem, renderStart, type PanelOpts } from '../volcanoPanels/panelOpts'
import type { MenuItem, MenuSection } from '../plotPanel/PlotPanel'
import { getSettingItems } from '../plotPanel/settingItems'
import { EnrichmentPlot } from './EnrichmentPlot'
import type { GeneSetBarsSettings as Settings } from './settings'
import { getLabels } from './dotRows'
import { drawDots, getTopSets, selectSet, type EnrichedSet } from './view'

/** How genes are ranked by an analysis whose rows are not genes, such as methylation. Without one, each row of the analysis
 * is a gene, and they are ranked by fold change */
export type GeneRanking = {
	/** the request of the analysis, with only what the ranking depends on */
	daRequest: any
	/** says how they are ranked, as a sentence */
	note: string
	/** it takes up to a minute, and starts on a click */
	isSlow: boolean
	/** what the rows are, plural: those of a gene are marked and highlighted in the volcano */
	rowNoun: string
}

/** the settings of the GSEA plot that apply to this one, in the order of the menu, with shorter labels */
const GSEA_LABELS = {
	fdr_cutoff: 'FDR cutoff',
	min_gene_set_size_cutoff: 'Minimum gene set size',
	max_gene_set_size_cutoff: 'Maximum gene set size',
	filter_non_coding_genes: 'Filter non-coding genes',
	num_permutations: 'Number of permutations'
}
const MAX_TABLE_ROWS = 1000

/* The gene sets of one collection that are enriched in the analysis of the volcano that it is beside: at first those of
the sample view of the dataset, else the hallmark ones. A click on one shows its enrichment plot under the dots. The
requests, and so the cached results, are those of the GSEA plot.

It is a panel of ../volcanoPanels, and shares its plot config. Its first run takes some
seconds, so main() does not wait for it: the volcano and what is done with it do not either. A cutoff of the volcano does
not run it again, as all genes are ranked. */
class GeneSetBars extends PlotBase implements RxComponent {
	static type = 'geneSetBars'
	type = GeneSetBars.type
	tip = new Menu({ padding: '5px' })
	sets?: EnrichedSet[]
	/** the request that gave sets, or that is pending, or that failed */
	requestKey?: string
	/** what the plot was drawn from */
	drawKey?: string
	/** the sets that can be hovered */
	shown: EnrichedSet[] = []
	svg?: any
	enrichment: EnrichmentPlot
	downloadMenu?: CustomDownloadMenu
	declare opts: PanelOpts & { getRanking?: (run: VolcanoRun) => GeneRanking; [key: string]: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const root = opts.panel.body.append('div').attr('data-testid', 'sjpp-geneSetBars')
		// as wide as the dots over it, so that the panel stays beside the others
		const addDetail = () => root.append('div').style('inline-size', 0).style('min-inline-size', '100%')
		this.dom = {
			errdiv: root.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			plot: root.append('div')
		}
		this.enrichment = new EnrichmentPlot(addDetail().property('hidden', true), {
			onClose: () => void this.editSettings({ geneSet: '' }),
			onHighlight: genes => void this.highlight(genes),
			getHighlightLabel: n => `Highlight ${this.getMarked(`${n} leading edge genes`)}`
		})
		this.dom.table = addDetail()
		opts.panel.setMenu(() => this.getMenu())
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		const { tw, samplelst, termType, settings } = config
		return {
			settings: settings.geneSetBars as Settings,
			gsea: settings.gsea,
			config: { tw, samplelst, termType },
			// a new run, or a failed one, may come without a change of the plot, such as by the filter of the app
			cacheId: this.opts.getRun()?.cacheId,
			// the volcano and the plot area beside it change with these
			volcano: settings.volcano
		}
	}

	async main() {
		const run = this.opts.getRun()
		this.opts.panel.show(!!run)
		if (!run) return this.enrichment.hide()
		const ranking = this.opts.getRanking?.(run)
		if (ranking?.isSlow && !this.state.settings.isStarted) return this.renderStart(ranking)
		const body = this.getRequest(run)
		const key = JSON.stringify(body)
		if (key != this.requestKey) void this.load(body, key)
		else if (this.sets) this.render(this.sets, run)
	}

	renderStart({ note }: GeneRanking) {
		this.requestKey = undefined
		this.sets = undefined
		this.clear()
		this.enrichment.hide()
		const text = `${note} A first run can take up to a minute.`
		renderStart(this.dom.plot, { text, label: 'Find enriched gene sets', testid: 'sjpp-geneSetBars-start' }, () =>
			this.editSettings({ isStarted: true })
		)
	}

	getMenu(): MenuSection[] {
		const { settings } = this.state
		const inputs = getGseaInputs()
		const gseaInputs = Object.entries(GSEA_LABELS).map(([key, label]) => ({
			...inputs.find(input => input.settingsKey == key)!,
			label
		}))
		// the GSEA plot has no FDR cutoff when it lists the top gene sets, which is its default
		const gsea = { ...this.getGseaSettings(), fdr_or_top: 'fdr' }
		const results: MenuItem[] = [
			getDownloadItem(anchor => this.download(anchor)),
			{
				kind: 'action',
				label: settings.showTable ? 'Hide gene set table' : 'Show gene set table',
				onClick: () => this.editSettings({ showTable: !settings.showTable })
			}
		]
		return [
			{ items: this.svg ? results : [] },
			{
				items: [
					{
						kind: 'choice',
						label: 'Gene sets',
						value: this.getCollection(),
						options: this.getCollections(),
						// the set whose enrichment plot is shown is not in another collection
						onChange: collection => this.editSettings({ collection, geneSet: '' })
					},
					{
						kind: 'number',
						label: 'Gene sets to show',
						title: 'The most gene sets in the plot, those with the lowest FDR',
						value: settings.numSets,
						min: 1,
						max: 50,
						step: 1,
						onChange: numSets => this.editSettings({ numSets })
					},
					...getSettingItems(gseaInputs, { settings: { gsea } }, (key, s) => editSettings(this, key, s))
				]
			}
		]
	}

	getRequest(run: VolcanoRun, geneSet?: string) {
		const { genome, dslabel } = this.app.vocabApi.vocab
		const daRequest = this.opts.getRanking?.(run).daRequest || run.daRequest
		return getEnrichmentRequest(
			{ ...run, daRequest, genome, dslabel },
			this.getGseaSettings(),
			this.app.opts.genome,
			geneSet
		)
	}

	/** those of the GSEA plot, so that both show the same numbers, with the collection and the method of this plot */
	getGseaSettings() {
		return {
			...(this.state.gsea || getDefaultGseaSettings()),
			pathway: this.getCollection(),
			// cerno gives no normalized score
			gsea_method: 'blitzgsea'
		}
	}

	getCollection(): string {
		return this.state.settings.collection || this.app.vocabApi.termdbConfig.queries.geneSetCollection
	}

	getCollections(): { label: string; value: string }[] {
		return this.app.opts.genome.termdbs.msigdb.analysisGenesetGroups
	}

	/** Not awaited by main(), so it shows its own error. isRetry: not from the cache, which keeps an error too */
	async load(body: any, key: string, isRetry = false) {
		this.requestKey = key
		this.sets = undefined
		this.clear()
		// without what is done with the result
		this.opts.panel.update()
		this.enrichment.hide()
		const wait = this.dom.plot.append('div').attr('data-testid', 'sjpp-geneSetBars-wait')
		wait.style('padding', '20px 0').style('opacity', 0.75).style('min-inline-size', '24em')
		const stopTimer = startElapsedTimer(wait, 'Finding enriched gene sets...')
		try {
			const res = await (isRetry ? dofetch2 : dofetch3)('genesetEnrichment', { body })
			// another analysis was shown meanwhile
			if (key != this.requestKey) return
			if (!res?.data || res.error) throw new Error(res?.error || 'No data returned from server')
			this.sets = toSets(res.data)
			wait.remove()
			this.render(this.sets, this.opts.getRun()!)
		} catch (e: any) {
			if (key != this.requestKey) return
			console.error(e)
			this.sets = undefined
			this.clear()
			this.renderError(e?.message || String(e), () => this.load(body, key, true))
		} finally {
			stopTimer()
			wait.remove()
		}
	}

	renderError(message: string, retry: () => void) {
		const div = this.dom.plot.append('div').attr('data-testid', 'sjpp-geneSetBars-error')
		div.style('padding', '20px 0').style('min-inline-size', '24em')
		div.append('div').style('margin-bottom', '10px').text(`The enriched gene sets are not available: ${message}`)
		div.append('button').attr('type', 'button').text('Try again').on('click', retry)
	}

	/** the dots, and the enrichment plot of the gene set that was clicked, unless this analysis has none of it */
	render(sets: EnrichedSet[], run: VolcanoRun) {
		this.draw(sets.filter(s => this.isWithinSize(s)))
		this.opts.panel.update()
		const set = sets.find(s => s.name == this.state.settings.geneSet)
		void this.loadMarks([...this.shown, ...(set ? [set] : [])])
		selectSet(this.dom.plot, set?.name)
		if (set) void this.enrichment.show(set, this.getRequest(run, set.name))
		else this.enrichment.hide()
	}

	/** Gets what is marked for the genes of these sets, where the volcano does not have it. Once per volcano, as another
	 * one has the rows in other places; the same request is not sent again. */
	async loadMarks(sets: EnrichedSet[]) {
		const { volcano } = this.opts.link
		if (!volcano?.loadGenes) return
		const genes = [...new Set(sets.flatMap(s => s.genes))].sort()
		try {
			await volcano.loadGenes(genes)
			if (volcano == this.opts.link.volcano) this.showMarkError()
		} catch (e: any) {
			if (this.app.isAbortError(e) || volcano != this.opts.link.volcano) return
			console.error(e)
			this.showMarkError(e?.message || String(e))
		}
	}

	showMarkError(message?: string) {
		const text = message && `The ${this.getRowNoun()} of the gene sets cannot be marked: ${message}`
		this.dom.errdiv.style('display', text ? '' : 'none').text(text || '')
	}

	/** in the volcano, whose rows may not be genes */
	async highlight(genes: string[]) {
		const { volcano } = this.opts.link
		try {
			await volcano?.loadGenes?.(genes)
		} catch (e: any) {
			if (!this.app.isAbortError(e)) this.showMarkError(e?.message || String(e))
			return
		}
		const highlightedData = volcano?.getRowKeys(genes) || genes
		await this.app.dispatch({ type: 'plot_edit', id: this.id, config: { highlightedData } })
	}

	isWithinSize({ size }: EnrichedSet): boolean {
		const { min_gene_set_size_cutoff: min, max_gene_set_size_cutoff: max } = this.getGseaSettings()
		return size >= min && size <= max
	}

	clear() {
		this.drawKey = undefined
		this.shown = []
		this.svg = undefined
		this.opts.panel.setCaption(this.getLabel())
		this.tip.hide()
		this.mark([])
		for (const name of ['plot', 'table']) this.dom[name].selectAll('*').remove()
	}

	draw(sets: EnrichedSet[]) {
		const { config, settings } = this.state
		const { y: top, height } = this.opts.getRun()!.plotArea
		const {
			fdr_cutoff: maxFdr,
			min_gene_set_size_cutoff: minSize,
			max_gene_set_size_cutoff: maxSize
		} = this.getGseaSettings()
		const names = config.samplelst.groups.map(g => g.name) as [string, string]
		const { controlColor, caseColor } = getGroupColors(config)
		const key = JSON.stringify([
			this.requestKey,
			// the cutoffs of the size leave out sets
			minSize,
			maxSize,
			settings.numSets,
			top,
			height,
			maxFdr,
			names,
			controlColor,
			caseColor,
			settings.showTable
		])
		if (key == this.drawKey) return
		this.clear()
		const shown = getTopSets(sets, settings.numSets)
		this.shown = settings.showTable ? getTableSets(sets) : shown
		if (shown.length) {
			this.svg = drawDots(this.dom.plot, shown, {
				groups: names,
				colors: [controlColor, caseColor],
				maxFdr,
				top,
				height,
				tip: this.tip,
				onHover: genes => this.mark(genes),
				onClick: set => this.toggleSet(set)
			})
			this.renderNote(sets, shown.length)
			if (settings.showTable) this.renderSets(sets)
		} else this.dom.plot.append('div').style('padding', '20px 0').text(`No gene set of ${this.getLabel()} was analyzed`)
		this.drawKey = key
	}

	/** the collection, as the GSEA plot names it */
	getLabel(): string {
		return this.getCollections().find(g => g.value == this.getCollection())?.label || this.getCollection()
	}

	/** marks the leading edge genes of a set in the volcano, and in the scatter beside it */
	mark(genes: string[]) {
		this.opts.link.volcano?.hover(genes)
		this.opts.link.scatter?.hover(genes)
	}

	/** what is marked in the volcano for these genes */
	getMarked(genes: string): string {
		const noun = this.getRowNoun()
		return noun ? `the ${noun} of ${genes}` : genes
	}

	getRowNoun(): string | undefined {
		const run = this.opts.getRun()
		return run && this.opts.getRanking?.(run).rowNoun
	}

	renderNote(sets: EnrichedSet[], numShown: number) {
		const { fdr_cutoff: maxFdr } = this.getGseaSettings()
		const n = sets.filter(s => s.fdr <= maxFdr).length
		appendNote(
			this.dom.plot,
			`${n.toLocaleString()} of ${sets.length.toLocaleString()} gene sets have an FDR of at most ${maxFdr}. ` +
				(numShown < sets.length ? `The ${numShown} gene sets with the lowest FDR are shown. ` : '') +
				(this.opts.getRanking?.(this.opts.getRun()!).note || 'All genes are ranked by fold change.') +
				` Hover a gene set to mark ${this.getMarked('its leading edge genes')}, and click it for its enrichment plot.`
		)
	}

	/** the sets, the lowest FDR first, in a table as wide as the plot. A click on one is as on its dot */
	renderSets(sets: EnrichedSet[]) {
		const sorted = getTableSets(sets)
		const labels = getLabels(sorted, Infinity)
		const setOf = new Map<any, EnrichedSet>()
		// the table sorts these rows in place. Numbers and not their text, which would not sort
		const rows = sorted.map((s, i) => {
			const number = (v: number) => ({ value: Number.isFinite(v) ? Number(v.toPrecision(3)) : v })
			const row = [{ value: labels[i] }, number(s.nes), number(s.fdr), number(s.pval), { value: s.size }]
			setOf.set(row, s)
			return row
		})
		const div = this.dom.table.append('div')
		div.style('margin-top', '10px').style('font-size', '0.8em').style('overflow-x', 'auto')
		renderTable({
			div,
			columns: [
				{ label: 'Gene set', sortable: true },
				{ label: 'NES', sortable: true, tooltip: 'Normalized enrichment score' },
				{ label: 'FDR', sortable: true },
				{ label: 'P value', sortable: true },
				{ label: 'Genes', sortable: true }
			],
			rows,
			header: { allowSort: true },
			noRadioBtn: true,
			noButtonCallback: (i: number) => this.toggleSet(setOf.get(rows[i])!),
			hoverEffects: (tr, row) => {
				tr.on('mouseenter', () => this.mark(setOf.get(row)!.genes))
				tr.on('mouseleave', () => this.mark([]))
			},
			maxHeight: '40vh',
			dataTestId: 'sjpp-geneSetBars-table'
		})
		if (sorted.length < sets.length)
			appendNote(
				this.dom.table,
				`The table has the ${sorted.length.toLocaleString()} gene sets with the lowest FDR. The download has all of them.`
			)
	}

	/** shows the enrichment plot of a set, or hides it when it is shown */
	toggleSet({ name }: EnrichedSet) {
		void this.editSettings({ geneSet: name == this.state.settings.geneSet ? '' : name })
	}

	editSettings(s: Partial<Settings>) {
		return editSettings(this, 'geneSetBars', s)
	}

	download(anchor: HTMLElement) {
		// the menu is not drawn again while a number is typed in it
		if (!this.sets) return
		const sets = this.sets.filter(s => this.isWithinSize(s))
		this.downloadMenu?.menu.destroy()
		this.downloadMenu = new CustomDownloadMenu({
			chartImages: [{ name: `Gene set enrichment, ${this.getLabel()}`, svg: this.svg }],
			filename: 'gene_set_enrichment',
			extraOptions: [
				{
					label: 'Data (TSV)',
					testid: 'sjpp-geneSetBars-download-tsv',
					callback: () => getTsv(sets),
					ext: 'tsv'
				}
			]
		} as any)
		const { left, bottom } = anchor.getBoundingClientRect()
		this.downloadMenu.show(left, bottom, anchor as any)
	}

	/** remove the menus, which live on <body> */
	destroy() {
		this.requestKey = undefined
		this.tip.destroy()
		this.downloadMenu?.menu.destroy()
		this.enrichment.hide()
	}
}

export const componentInit = getCompInit(GeneSetBars)

/** the sets that were scored, from the response of blitzgsea, whose scores beyond its model are strings */
export function toSets(data: { [name: string]: any }): EnrichedSet[] {
	return Object.entries(data)
		.filter(([, d]) => d.nes != null && d.fdr != null)
		.map(([name, d]) => ({
			name,
			nes: Number(d.nes),
			fdr: d.fdr,
			pval: d.pval,
			size: d.geneset_size,
			genes: (d.leading_edge || '')
				.split(',')
				.map((g: string) => g.trim())
				.filter(Boolean)
		}))
}

/** every gene set, the lowest FDR first, one line each */
export function getTsv(sets: EnrichedSet[]): string {
	const header = ['gene_set', 'nes', 'fdr', 'p_value', 'num_genes', 'leading_edge_genes']
	const lines = [...sets]
		.sort((a, b) => a.fdr - b.fdr)
		.map(s => [s.name, s.nes, s.fdr, s.pval, s.size, s.genes.join(',')])
	return [header, ...lines].map(l => l.join('\t')).join('\n')
}

function getTableSets(sets: EnrichedSet[]): EnrichedSet[] {
	return [...sets].sort((a, b) => a.fdr - b.fdr).slice(0, MAX_TABLE_ROWS)
}

function appendNote(holder: any, text: string) {
	holder
		.append('div')
		.attr('data-testid', 'sjpp-geneSetBars-note')
		.style('font-size', '0.8em')
		.style('opacity', 0.7)
		.style('margin-top', '10px')
		.style('white-space', 'normal')
		.style('inline-size', 0)
		.style('min-inline-size', '100%')
		.text(text)
}
