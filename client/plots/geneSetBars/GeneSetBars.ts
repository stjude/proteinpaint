import { getCompInit, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { Menu, renderTable, startElapsedTimer } from '#dom'
import { dofetch2, dofetch3 } from '#common/dofetch'
import { getDefaultGseaSettings } from '../gsea/settings/defaults'
import { getEnrichmentRequest } from '../gsea/viewModel/GSEAViewModel'
import { getGroupColors } from '../volcano/colors'
import type { GeneLink } from '../volcano/geneLink'
import { EnrichmentPlot } from './EnrichmentPlot'
import { drawBars, getLabels, getTopSets, selectBar, type EnrichedSet } from './view'

/** settings.geneSetBars of the plot config of the volcano. Its defaults are in ../volcano/settings/defaults.ts */
type Settings = {
	/** toggled by a button of the volcano */
	open: boolean
	/** its enrichment plot is shown; '' for none */
	geneSet: string
	/** the table of all gene sets */
	showTable: boolean
}

/** The analysis that the volcano shows, as GSEA names it: the server reads its genes from its cache */
export type VolcanoRun = { cacheId: string; daRequest: any }

type EmbedOpts = {
	/** beside the volcano */
	holder: any
	/** beside holder, for the enrichment plot of a gene set */
	enrichmentHolder: any
	link: GeneLink
	/** undefined while the volcano has none, such as after its analysis failed */
	getRun: () => VolcanoRun | undefined
	/** the plot area in the svg of the volcano, to draw this one at the same height */
	getPlotArea: () => { y: number; height: number }
}

const MAX_SETS = 20

/* The gene sets of one collection that are enriched in the analysis of the gene volcano that it is beside: those of the
sample view of the dataset, else the hallmark ones. A click on one shows its enrichment plot in another tile. The requests,
and so the cached results, are those of the GSEA plot.

It is a child of the volcano and shares its plot config, as the gene against isoform scatter. Its first run takes some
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
	enrichment: EnrichmentPlot
	declare opts: EmbedOpts & { [key: string]: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const root = opts.holder.append('div').attr('data-testid', 'sjpp-geneSetBars')
		this.dom = {
			errdiv: root.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			plot: root.append('div')
		}
		this.enrichment = new EnrichmentPlot(opts.enrichmentHolder, {
			onClose: () => void this.editSettings({ geneSet: '' }),
			onHighlight: genes =>
				void this.app.dispatch({ type: 'plot_edit', id: this.id, config: { highlightedData: genes } })
		})
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		const { tw, samplelst, termType, chartType, childType, settings } = config
		return {
			settings: settings.geneSetBars as Settings,
			gsea: settings.gsea,
			config: { tw, samplelst, termType },
			// not the GSEA tab, where the volcano is hidden and keeps its last run
			isVolcanoShown: (childType || chartType) == 'volcano',
			// the volcano and the plot area beside it change with these
			volcano: settings.volcano
		}
	}

	async main() {
		const { settings, isVolcanoShown } = this.state
		if (!isVolcanoShown) return
		const run = this.opts.getRun()
		const isShown = settings.open && !!run
		this.opts.holder.property('hidden', !isShown)
		if (!isShown) return this.enrichment.hide()
		const body = this.getRequest(run)
		const key = JSON.stringify(body)
		if (key != this.requestKey) void this.load(body, key)
		else if (this.sets) this.render(this.sets, run)
	}

	getRequest(run: VolcanoRun, geneSet?: string) {
		const { genome, dslabel } = this.app.vocabApi.vocab
		return getEnrichmentRequest({ ...run, genome, dslabel }, this.getGseaSettings(), this.app.opts.genome, geneSet)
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
		return this.app.vocabApi.termdbConfig.queries.geneSetCollection
	}

	/** Not awaited by main(), so it shows its own error. isRetry: not from the cache, which keeps an error too */
	async load(body: any, key: string, isRetry = false) {
		this.requestKey = key
		this.sets = undefined
		this.clear()
		this.enrichment.hide()
		const wait = this.dom.plot.append('div').attr('data-testid', 'sjpp-geneSetBars-wait')
		wait.style('padding', '20px').style('opacity', 0.75).style('min-inline-size', '24em')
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
		div.style('padding', '20px').style('min-inline-size', '24em')
		div.append('div').style('margin-bottom', '10px').text(`The enriched gene sets are not available: ${message}`)
		div.append('button').attr('type', 'button').text('Try again').on('click', retry)
	}

	/** the bars, and the enrichment plot of the gene set that was clicked, unless this analysis has none of it */
	render(sets: EnrichedSet[], run: VolcanoRun) {
		this.draw(sets)
		const set = sets.find(s => s.name == this.state.settings.geneSet)
		selectBar(this.dom.plot, set?.name)
		if (set) void this.enrichment.show(set, this.getRequest(run, set.name))
		else this.enrichment.hide()
	}

	clear() {
		this.drawKey = undefined
		this.tip.hide()
		this.mark([])
		this.dom.plot.selectAll('*').remove()
	}

	draw(sets: EnrichedSet[]) {
		const { config, settings } = this.state
		const { y: top, height } = this.opts.getPlotArea()
		const maxFdr = this.getGseaSettings().fdr_cutoff
		const names = config.samplelst.groups.map(g => g.name) as [string, string]
		const { controlColor, caseColor } = getGroupColors(config)
		const key = JSON.stringify([
			this.requestKey,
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
		const shown = getTopSets(sets, MAX_SETS)
		if (shown.length) {
			drawBars(this.dom.plot, shown, {
				title: this.getLabel(),
				groups: names,
				colors: [controlColor, caseColor],
				maxFdr,
				top,
				height,
				tip: this.tip,
				onHover: genes => this.mark(genes),
				onClick: set => this.toggleSet(set)
			})
			this.renderNote(sets, shown.length, maxFdr)
			if (settings.showTable) this.renderSets(sets)
		} else this.dom.plot.append('div').style('padding', '20px').text(`No gene set of ${this.getLabel()} was analyzed`)
		this.drawKey = key
	}

	/** the collection, as the GSEA plot names it */
	getLabel(): string {
		const groups = this.app.opts.genome.termdbs.msigdb.analysisGenesetGroups
		return groups.find(g => g.value == this.getCollection())?.label || this.getCollection()
	}

	/** marks the leading edge genes of a set in the volcano, and in the scatter beside it */
	mark(genes: string[]) {
		this.opts.link.volcano?.hover(genes)
		this.opts.link.scatter?.hover(genes)
	}

	renderNote(sets: EnrichedSet[], numShown: number, maxFdr: number) {
		const n = sets.filter(s => s.fdr <= maxFdr).length
		const div = this.dom.plot
			.append('div')
			.attr('data-testid', 'sjpp-geneSetBars-note')
			.style('font-size', '0.8em')
			.style('margin', '10px 0 0 10px')
			.style('white-space', 'normal')
			.style('inline-size', 0)
			.style('min-inline-size', 'calc(100% - 10px)')
		div
			.append('span')
			.style('opacity', 0.7)
			.text(
				`Gene sets with an FDR of at most ${maxFdr}: ${n} of ${sets.length}.` +
					(numShown < sets.length ? ` The ${numShown} with the lowest FDR are shown.` : '') +
					' All genes are ranked by fold change. Hover a gene set to mark its leading edge genes, and click it for its enrichment plot. '
			)
		const { showTable } = this.state.settings
		div
			.append('button')
			.attr('type', 'button')
			.attr('class', 'sja_menuoption')
			.style('padding', '3px')
			.text(showTable ? 'Hide gene set table' : 'Show gene set table')
			.on('click', () => void this.editSettings({ showTable: !showTable }))
	}

	/** all sets, the lowest FDR first, in a table as wide as the plot. A click on one is as on its bar */
	renderSets(sets: EnrichedSet[]) {
		const sorted = [...sets].sort((a, b) => a.fdr - b.fdr)
		const labels = getLabels(sorted, Infinity)
		const setOf = new Map<any, EnrichedSet>()
		// the table sorts these rows in place. Numbers and not their text, which would not sort
		const rows = sorted.map((s, i) => {
			const number = (v: number) => ({ value: Number.isFinite(v) ? Number(v.toPrecision(3)) : v })
			const row = [{ value: labels[i] }, number(s.nes), number(s.fdr), number(s.pval), { value: s.size }]
			setOf.set(row, s)
			return row
		})
		const div = this.dom.plot.append('div')
		div
			.style('margin-top', '10px')
			.style('font-size', '0.8em')
			.style('inline-size', 0)
			.style('min-inline-size', '100%')
			.style('overflow-x', 'auto')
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
	}

	/** shows the enrichment plot of a set, or hides it when it is shown */
	toggleSet({ name }: EnrichedSet) {
		void this.editSettings({ geneSet: name == this.state.settings.geneSet ? '' : name })
	}

	editSettings(s: Partial<Settings>) {
		return this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { geneSetBars: s } } })
	}

	/** remove the tooltip, which lives on <body> */
	destroy() {
		this.requestKey = undefined
		this.tip.destroy()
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
