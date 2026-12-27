import { getCompInit, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { Menu, startElapsedTimer } from '#dom'
import { dofetch2, dofetch3 } from '#common/dofetch'
import { getDefaultGseaSettings } from '../gsea/settings/defaults'
import { getEnrichmentRequest } from '../gsea/viewModel/GSEAViewModel'
import { getGroupColors } from '../volcano/colors'
import type { GeneLink } from '../volcano/geneLink'
import { drawBars, getTopSets, type EnrichedSet } from './view'

/** settings.geneSetBars of the plot config of the volcano. Its defaults are in ../volcano/settings/defaults.ts */
type Settings = {
	/** toggled by a button of the volcano */
	open: boolean
}

/** The analysis that the volcano shows, as GSEA names it: the server reads its genes from its cache */
export type VolcanoRun = { cacheId: string; daRequest: any }

type EmbedOpts = {
	/** beside the volcano */
	holder: any
	link: GeneLink
	/** undefined while the volcano has none, such as after its analysis failed */
	getRun: () => VolcanoRun | undefined
	/** the plot area in the svg of the volcano, to draw this one at the same height */
	getPlotArea: () => { y: number; height: number }
}

const MAX_SETS = 20

/* The gene sets of one collection that are enriched in the analysis of the gene volcano that it is beside: those of the
sample view of the dataset, else the hallmark ones. The other collections are in the GSEA tab, whose request, and so its
cached result, this shares.

It is a child of the volcano and shares its plot config, as the gene against isoform scatter. Its first run takes some
seconds, so main() does not wait for it: the volcano and what is done with it do not either. A cutoff of the volcano does
not run it again, as all genes are ranked. */
class GeneSetBars extends PlotBase implements RxComponent {
	static type = 'geneSetBars'
	type = GeneSetBars.type
	tip = new Menu({ padding: '5px' })
	menu = new Menu({ padding: '0px' })
	sets?: EnrichedSet[]
	/** the request that gave sets, or that is pending, or that failed */
	requestKey?: string
	/** what the plot was drawn from */
	drawKey?: string
	declare opts: EmbedOpts & { [key: string]: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const root = opts.holder.append('div').attr('data-testid', 'sjpp-geneSetBars')
		this.dom = {
			errdiv: root.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			plot: root.append('div')
		}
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
			canOpenGsea: chartType == 'differentialAnalysis',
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
		if (!isShown) return
		const body = this.getRequest(run)
		const key = JSON.stringify(body)
		if (key != this.requestKey) void this.load(body, key)
		else if (this.sets) this.draw(this.sets)
	}

	getRequest(run: VolcanoRun) {
		const { genome, dslabel } = this.app.vocabApi.vocab
		return getEnrichmentRequest({ ...run, genome, dslabel }, this.getGseaSettings(), this.app.opts.genome)
	}

	/** those of the GSEA tab, so that both show the same numbers, with the collection and the method of this plot */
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
			this.draw(this.sets)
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

	clear() {
		this.drawKey = undefined
		this.tip.hide()
		this.menu.hide()
		this.mark([])
		this.dom.plot.selectAll('*').remove()
	}

	draw(sets: EnrichedSet[]) {
		const { config, canOpenGsea } = this.state
		const { y: top, height } = this.opts.getPlotArea()
		const maxFdr = this.getGseaSettings().fdr_cutoff
		const names = config.samplelst.groups.map(g => g.name) as [string, string]
		const { controlColor, caseColor } = getGroupColors(config)
		const key = JSON.stringify([this.requestKey, top, height, maxFdr, names, controlColor, caseColor])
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
				onClick: (set, elem) => this.showMenu(set, elem)
			})
			this.renderNote(sets, shown.length, maxFdr, canOpenGsea)
		} else this.dom.plot.append('div').style('padding', '20px').text(`No gene set of ${this.getLabel()} was analyzed`)
		this.drawKey = key
	}

	/** the collection, as the GSEA tab names it */
	getLabel(): string {
		const groups = this.app.opts.genome.termdbs.msigdb.analysisGenesetGroups
		return groups.find(g => g.value == this.getCollection())?.label || this.getCollection()
	}

	/** marks the leading edge genes of a set in the volcano, and in the scatter beside it */
	mark(genes: string[]) {
		this.opts.link.volcano?.hover(genes)
		this.opts.link.scatter?.hover(genes)
	}

	renderNote(sets: EnrichedSet[], numShown: number, maxFdr: number, canOpenGsea: boolean) {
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
					' All genes are ranked by fold change. Hover a gene set to mark its leading edge genes. '
			)
		if (!canOpenGsea) return
		div
			.append('button')
			.attr('type', 'button')
			.attr('class', 'sja_menuoption')
			.style('padding', '3px')
			.text('All gene sets')
			.on('click', () => this.openGsea())
	}

	showMenu(set: EnrichedSet, elem: Element) {
		this.tip.hide()
		this.menu.clear().showunder(elem)
		const option = (text: string, onClick: () => void) =>
			this.menu.d
				.append('div')
				.attr('class', 'sja_menuoption')
				.text(text)
				.on('click', () => {
					this.menu.hide()
					onClick()
				})
		option(
			`Highlight ${set.genes.length} leading edge genes`,
			() => void this.app.dispatch({ type: 'plot_edit', id: this.id, config: { highlightedData: set.genes } })
		)
		if (this.state.canOpenGsea) option('Enrichment plot', () => this.openGsea(set))
	}

	/** the GSEA tab on this collection, with the plot of a set */
	openGsea(set?: EnrichedSet) {
		const pathway = this.getCollection()
		return this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: {
				childType: 'gsea',
				gsea_params: { geneset_name: set?.name || null, pathway },
				highlightGenes: set?.genes || [],
				settings: { gsea: { pathway, gsea_method: 'blitzgsea' } }
			}
		})
	}

	/** remove the menus that live on <body> */
	destroy() {
		this.requestKey = undefined
		this.tip.destroy()
		this.menu.destroy()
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
