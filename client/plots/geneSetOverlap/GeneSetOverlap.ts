import { getCompInit, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { CustomDownloadMenu, Menu } from '#dom'
import { dofetch2, dofetch3 } from '#common/dofetch'
import type { GenesetOverrepresentationResponse } from '#types'
import { getGroupColors } from '../volcano/colors'
import { getVolcanoHandler } from '../volcano/handlers'
import type { SignificantGenes } from '../volcano/host'
import { editSettings, getDownloadItem, type PanelOpts } from '../volcanoPanels/panelOpts'
import type { MenuSection } from '../plotPanel/PlotPanel'
import type { GeneSetOverlapSettings as Settings } from './settings'
import { compareSets, drawSets, getTopSets, selectSet, type Direction, type OverlapOpts, type OverlapSet } from './view'

/** the sets of one direction, and how many were tested, which may be more than the server lists */
type Tested = { sets: OverlapSet[]; numTested: number }
type Results = { [direction in Direction]: Tested }
/** what the drawing depends on, other than the sets */
type DrawOpts = Omit<OverlapOpts, 'tip' | 'onHover' | 'onClick'>

const DIRECTIONS: Direction[] = ['up', 'down']

/* The gene sets of one collection that have more of the significant genes of the volcano than expected by chance
(over-representation), of the genes that are up and of those that are down. For an analysis whose list of genes is not
complete: GSEA (../geneSetBars) needs every gene that was tested.

It is a panel of ../volcanoPanels, and shares its plot config. It is of the significant genes, so unlike GSEA it runs again
when a cutoff of the volcano changes them. main() does not wait for it. */
class GeneSetOverlap extends PlotBase implements RxComponent {
	static type = 'geneSetOverlap'
	type = GeneSetOverlap.type
	tip = new Menu({ padding: '5px' })
	results?: Results
	/** the requests that gave results, or that are pending, or that failed */
	requestKey?: string
	/** what the plot was drawn from */
	drawKey?: string
	/** the sets that are drawn */
	shown: OverlapSet[] = []
	svg?: any
	downloadMenu?: CustomDownloadMenu
	declare opts: PanelOpts & { [key: string]: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const root = opts.panel.body.append('div').attr('data-testid', 'sjpp-geneSetOverlap')
		this.dom = {
			errdiv: root.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			plot: root.append('div')
		}
		opts.panel.setMenu(() => this.getMenu())
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		const { settings, highlightedData, termType, termId, categoryName, tw, samplelst } = config
		return {
			settings: settings.geneSetOverlap as Settings,
			highlightedData,
			config: { termType, termId, categoryName, tw, samplelst },
			// of the cutoffs of the volcano. None after a run that failed
			genes: this.opts.getRun()?.significantGenes,
			// the plot area beside it changes with these
			volcano: settings.volcano
		}
	}

	async main() {
		const { genes } = this.state
		this.opts.panel.show(!!genes)
		if (!genes) return
		const bodies = this.getRequests(genes)
		const key = JSON.stringify(bodies)
		if (key != this.requestKey) void this.load(bodies, key)
		else if (this.results) this.render(this.results)
	}

	/** none for a direction without a significant gene */
	getRequests(genes: SignificantGenes): { [direction in Direction]?: object } {
		const { vocabApi, opts } = this.app
		const getBody = (names: string[]) => ({
			genome: vocabApi.vocab.genome,
			geneSetGroup: this.getCollection(),
			msigdbRelease: opts.genome.termdbs.msigdb.release,
			filter_non_coding_genes: true,
			// in the same order for the same genes, which a change of the type of the p-value sorts
			sample_genes: [...names].sort().join(',')
		})
		return Object.fromEntries(DIRECTIONS.filter(d => genes[d].length).map(d => [d, getBody(genes[d])]))
	}

	/** Not awaited by main(), so it shows its own error. isRetry: not from the cache, which keeps an error too */
	async load(bodies: { [direction in Direction]?: object }, key: string, isRetry = false) {
		this.requestKey = key
		this.results = undefined
		this.clear()
		// without the download
		this.opts.panel.update()
		const wait = this.addMessage('wait', 'Finding over-represented gene sets...')
		const request = async (direction: Direction): Promise<Tested> => {
			const body = bodies[direction]
			if (!body) return { sets: [], numTested: 0 }
			const res = await (isRetry ? dofetch2 : dofetch3)('genesetOverrepresentation', { body })
			if (!res?.pathways || res.error) throw new Error(res?.error || 'No data returned from server')
			return toTested(res, direction)
		}
		try {
			const [up, down] = await Promise.all(DIRECTIONS.map(request))
			// the volcano has other genes meanwhile
			if (key != this.requestKey) return
			this.results = { up, down }
			wait.remove()
			this.render(this.results)
		} catch (e: any) {
			if (key != this.requestKey) return
			console.error(e)
			this.clear()
			const div = this.addMessage('error', `The gene sets are not available: ${e?.message || e}`)
			div
				.append('div')
				.style('margin-top', '10px')
				.append('button')
				.attr('type', 'button')
				.text('Try again')
				.on('click', () => this.load(bodies, key, true))
		} finally {
			wait.remove()
		}
	}

	/** Keeps the rows when only the highlighted genes changed, and so the keyboard focus on the one that was used */
	render(results: Results) {
		const { config, settings, genes } = this.state
		const { controlColor, caseColor } = getGroupColors(config)
		const { y: top, height } = this.opts.getRun()!.plotArea
		const opts = {
			colors: { up: caseColor, down: controlColor },
			group: this.getGroup(),
			maxQ: settings.maxQ,
			top,
			height
		}
		const key = JSON.stringify([this.requestKey, settings.numSets, opts])
		if (key != this.drawKey) {
			this.clear()
			this.draw(results, genes, settings.numSets, opts)
			this.drawKey = key
		}
		selectSet(
			this.dom.plot,
			this.shown.find(s => this.isHighlighted(s))
		)
		this.opts.panel.update()
	}

	draw(results: Results, genes: SignificantGenes, numSets: number, opts: DrawOpts) {
		const sets = [...results.up.sets, ...results.down.sets]
		if (sets.length) {
			this.shown = getTopSets(sets, numSets)
			this.svg = drawSets(this.dom.plot, this.shown, {
				...opts,
				tip: this.tip,
				onHover: names => this.opts.link.volcano?.hover(names),
				onClick: set => this.toggleHighlight(set)
			})
			this.renderNote(results)
		} else if (genes.up.length + genes.down.length) {
			this.addMessage('none', `No gene set of ${this.getLabel()} has a significant gene`)
		} else this.addMessage('none', 'The volcano has no significant genes')
	}

	renderNote(results: Results) {
		const { settings, genes } = this.state
		const describe = (d: Direction) => {
			const { sets, numTested } = results[d]
			const n = sets.filter(s => s.q <= settings.maxQ).length
			// those after the last one that the server lists may be significant too
			const isCut = n == sets.length && n < numTested
			return `${isCut ? 'at least ' : ''}${n.toLocaleString()} for the ${genes[d].length.toLocaleString()} ${d}`
		}
		this.dom.plot
			.append('div')
			.attr('data-testid', 'sjpp-geneSetOverlap-note')
			.style('font-size', '0.8em')
			.style('opacity', 0.7)
			.style('margin-top', '10px')
			.style('inline-size', 0)
			.style('min-inline-size', '100%')
			.text(
				`Gene sets with an adjusted p-value of at most ${settings.maxQ}: ${DIRECTIONS.map(describe).join(', and ')} ` +
					`genes that are significant in the volcano. They are compared with all protein-coding genes, also those ` +
					`that the cells do not express, so the p-values may be too low. ` +
					`Hover a gene set to mark its significant genes, and click it to highlight them.`
			)
	}

	getMenu(): MenuSection[] {
		const { settings } = this.state
		return [
			{ items: this.svg ? [getDownloadItem(anchor => this.download(anchor))] : [] },
			{
				items: [
					{
						kind: 'choice',
						label: 'Gene sets',
						value: this.getCollection(),
						options: this.getCollections(),
						onChange: collection => this.editSettings({ collection })
					},
					{
						kind: 'number',
						label: 'Gene sets to show',
						title: 'The most gene sets in the plot, those with the lowest adjusted p-value',
						value: settings.numSets,
						min: 1,
						max: 50,
						step: 1,
						onChange: numSets => this.editSettings({ numSets })
					},
					{
						kind: 'number',
						label: 'Adjusted p-value cutoff',
						title: 'A gene set above it is gray',
						value: settings.maxQ,
						min: 0,
						max: 1,
						onChange: maxQ => this.editSettings({ maxQ })
					}
				]
			}
		]
	}

	getCollection(): string {
		return this.state.settings.collection || this.app.vocabApi.termdbConfig.queries.geneSetCollection
	}

	/** without the prompt of the genome's list */
	getCollections(): { label: string; value: string }[] {
		return this.app.opts.genome.termdbs.msigdb.analysisGenesetGroups.filter(g => g.value != '-')
	}

	getLabel(): string {
		return this.getCollections().find(g => g.value == this.getCollection())?.label || this.getCollection()
	}

	/** the group that the genes are up or down in, as the volcano names it */
	getGroup(): string {
		const { config } = this.state
		return getVolcanoHandler(config.termType).getGroupLabels?.(config, undefined)[1] ?? config.samplelst.groups[1].name
	}

	isHighlighted({ genes }: OverlapSet): boolean {
		const highlighted = new Set(this.state.highlightedData)
		return genes.length == highlighted.size && genes.every(g => highlighted.has(g))
	}

	/** of the genes of a set, in the volcano */
	toggleHighlight(set: OverlapSet) {
		const highlightedData = this.isHighlighted(set) ? [] : set.genes
		void this.app.dispatch({ type: 'plot_edit', id: this.id, config: { highlightedData } })
	}

	editSettings(s: Partial<Settings>) {
		return editSettings(this, 'geneSetOverlap', s)
	}

	addMessage(name: string, text: string) {
		const div = this.dom.plot.append('div').attr('data-testid', `sjpp-geneSetOverlap-${name}`)
		return div.style('padding', '20px 0').style('min-inline-size', '24em').text(text)
	}

	clear() {
		this.drawKey = undefined
		this.shown = []
		this.svg = undefined
		this.opts.panel.setCaption(this.getLabel())
		this.tip.hide()
		this.opts.link.volcano?.hover([])
		this.dom.plot.selectAll('*').remove()
	}

	download(anchor: HTMLElement) {
		// the menu is not drawn again while a number is typed in it
		if (!this.results) return
		const { up, down } = this.results
		this.downloadMenu?.menu.destroy()
		this.downloadMenu = new CustomDownloadMenu({
			chartImages: [{ name: `Over-represented gene sets, ${this.getLabel()}`, svg: this.svg }],
			filename: 'gene_set_overrepresentation',
			extraOptions: [
				{
					label: 'Data (TSV)',
					testid: 'sjpp-geneSetOverlap-download-tsv',
					callback: () => getTsv([...up.sets, ...down.sets]),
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
	}
}

export const componentInit = getCompInit(GeneSetOverlap)

/** the sets of the response, which each have a gene of the request */
export function toTested(res: GenesetOverrepresentationResponse, direction: Direction): Tested {
	const sets = res.pathways.map(p => ({
		name: p.pathway_name,
		direction,
		pval: p.p_value_original,
		q: p.p_value_adjusted,
		size: p.gene_set_size,
		// the server lists them in another order in each run
		genes: p.gene_set_hits.split(',').sort()
	}))
	return { sets, numTested: res.num_pathways }
}

/** the sets of both directions, the lowest adjusted p-value first, one line each */
export function getTsv(sets: OverlapSet[]): string {
	const header = [
		'gene_set',
		'direction',
		'adjusted_p_value',
		'p_value',
		'num_shared_genes',
		'num_genes',
		'shared_genes'
	]
	const lines = [...sets]
		.sort(compareSets)
		.map(s => [s.name, s.direction, s.q, s.pval, s.genes.length, s.size, s.genes.join(',')])
	return [header, ...lines].map(l => l.join('\t')).join('\n')
}
