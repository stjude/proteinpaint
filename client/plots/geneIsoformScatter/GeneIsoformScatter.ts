import { getCompInit, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { controlsInit } from '../controls'
import { Menu, CustomDownloadMenu, addGeneSearchbox, renderTable, startElapsedTimer } from '#dom'
import { dofetch3 } from '#common/dofetch'
import { getCombinedTermFilter } from '#filter'
import { GENE_EXPRESSION, ISOFORM_EXPRESSION } from '#types'
import type { GeneIsoformDEResponse, GeneIsoformScatter as ScatterData, GeneIsoformShares } from '#types'
import type { ControlInputEntry } from '#mass/types/mass'
import { VolcanoModel } from '../volcano/model/VolcanoModel'
import { getVolcanoHandler } from '../volcano/handlers'
import { canTestIsoforms } from '../volcano/handlers/geneExpression'
import { getIsoformTerm } from '../volcano/handlers/isoformExpression'
import { getClusterPlotConfig } from '../volcano/interactions/VolcanoInteractions'
import { LINKED_COLOR, type GeneLink } from '../volcano/geneLink'
import { getIsoformCollectionTerm } from '../../termdb/handlers/isoformExpression'
import { takeTranscriptIds } from '../transcriptSearch'
import { classify, drawScatter, fmtFc, fmtQ, getStandouts, relations, shareChange, type Cutoffs } from './view'

/** settings.geneIsoformScatter of the plot config of the volcano. Its defaults are in ../volcano/settings/defaults.ts */
type Settings = Cutoffs & {
	/** true at first, and toggled by a button of the volcano */
	open: boolean
	/** its isoforms are ringed and listed; '' for none */
	gene: string
	/** the one of these that was clicked or searched, if any */
	isoform: string
	/** the table of the isoforms that stand out */
	showTable: boolean
}

type EmbedOpts = {
	/** beside the volcano */
	holder: any
	link: GeneLink
	/** control, case: of the run of the volcano, undefined while it has none */
	getSampleSizes: () => [number, number] | undefined
	/** the plot area in the svg of the volcano, to draw this one at the same height */
	getPlotArea: () => { y: number; height: number }
}

/** isoforms under this share in both groups, and not tested, are only counted in the list of a gene's isoforms */
const MIN_LISTED_SHARE = 0.01
const MAX_TABLE_ROWS = 1000
const MAX_CLUSTERED = 100
/** of the 19,903 genes of MMRF, 0.4% have more isoforms */
const MAX_VIOLINS = 50
const OTHER_ISOFORM_COLOR = '#b5b5b5'

/* The fold change of each isoform against that of its gene, beside the gene volcano of the same two groups, with its
method and count filters. By edgeR or limma, which need too much memory
for the isoforms, it offers Wilcoxon instead. An isoform off the diagonal changes its share of the gene's expression.

It is a child of the volcano and shares its plot config, as the isoform starburst of a DMR scan: rx updates it after the
volcano, and an error of it shows in its own panel. A gene that is hovered in one plot is marked in the other. One that is
clicked is ringed in both, and its isoforms are listed under this one, with their shares in each group. See
server/src/routes/termdb.geneIsoformDE.ts for the data. */
class GeneIsoformScatter extends PlotBase implements RxComponent {
	static type = 'geneIsoformScatter'
	type = GeneIsoformScatter.type
	tip = new Menu({ padding: '5px' })
	searchTip = new Menu({ padding: '0px' })
	data?: ScatterData
	/** the request that gave data */
	dataKey?: string
	/** what the plot was drawn from */
	drawKey?: string
	drawn?: ReturnType<typeof drawScatter>
	downloadMenu?: CustomDownloadMenu
	declare opts: EmbedOpts & { [key: string]: any }
	declare components: { controls: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const root = opts.holder
			.append('div')
			.attr('data-testid', 'sjpp-geneIsoformScatter')
			.style('display', 'flex')
			.style('align-items', 'flex-start')
		const controls = root.append('div').style('flex', 'none')
		const right = root.append('div')
		this.dom = {
			controls,
			// readable in a slot that is otherwise as narrow as its content
			errdiv: right
				.append('div')
				.attr('class', 'sja_errorbar')
				.style('display', 'none')
				.style('min-inline-size', '36em'),
			plot: right.append('div')
		}
		// the isoforms that stand out, and those of a gene: as wide as the plot, so that a table does not widen it
		const details = right
			.append('div')
			.attr('data-testid', 'sjpp-geneIsoformScatter-details')
			.style('margin-top', '10px')
			.style('inline-size', 0)
			.style('min-inline-size', '100%')
			.style('overflow-x', 'auto')
		this.dom.actions = details.append('div')
		this.dom.gene = details.append('div').attr('data-testid', 'sjpp-geneIsoformScatter-gene')
		this.dom.table = details
			.append('div')
			.style('font-size', '0.8em')
			.attr('data-testid', 'sjpp-geneIsoformScatter-table')
	}

	async init() {
		this.components = {
			controls: await controlsInit({
				app: this.app,
				id: this.id,
				holder: this.dom.controls,
				inputs: getControlInputs()
			})
		}
		this.components.controls.on('downloadClick.geneIsoformScatter', (event: MouseEvent) => this.download(event))
		this.components.controls.on('helpClick.geneIsoformScatter', () =>
			window.open('https://github.com/stjude/proteinpaint/wiki/Differential-analysis')
		)
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		const { tw, samplelst, confounderTws, filter, chartType, childType } = config
		return {
			settings: config.settings.geneIsoformScatter as Settings,
			// not the GSEA tab, where the volcano is hidden
			isVolcanoShown: (childType || chartType) == 'volcano',
			config: { tw, samplelst, confounderTws, filter, settings: { volcano: config.settings.volcano } },
			// a change of the app's filter runs the comparison again
			termfilter: getCombinedTermFilter(appState, filter)
		}
	}

	async main() {
		const { settings, isVolcanoShown } = this.state
		if (!isVolcanoShown) return
		this.opts.holder.property('hidden', !settings.open)
		if (!settings.open) return this.unlink()

		const config = structuredClone(this.state.config)
		if (!canTestIsoforms(config.settings.volcano.method, this.opts.getSampleSizes())) return this.renderMethodNote()
		const run = await this.getRun(config)
		const key = JSON.stringify(run)
		if (key != this.dataKey) await this.loadScatter(run, key)
		this.draw(settings, config, run.samplelst.groups.map(g => g.name) as [string, string])
		await this.showGene(settings, run)
	}

	/** in place of the plot, when the volcano is by a method that the isoforms are not compared with */
	renderMethodNote() {
		this.clear()
		const div = this.dom.plot.append('div').attr('data-testid', 'sjpp-geneIsoformScatter-method')
		div.style('padding', '20px').style('min-inline-size', '24em')
		div
			.append('div')
			.style('margin-bottom', '10px')
			.text('Isoforms are compared with the Wilcoxon test only. The volcano is of genes, by another method.')
		div
			.append('button')
			.attr('type', 'button')
			.text('Compare genes and isoforms with Wilcoxon')
			.on('click', () =>
				this.app.dispatch({
					type: 'plot_edit',
					id: this.id,
					config: { settings: { volcano: { method: 'wilcoxon' } } }
				})
			)
	}

	/** nothing to mark in the volcano, or to be marked from it */
	unlink() {
		delete this.opts.link.scatter
		this.opts.link.volcano?.hover([])
		this.opts.link.volcano?.pin()
	}

	/** The request of the volcano, so that the server finds its cached run */
	async getRun(config: any): Promise<any> {
		const model = new VolcanoModel(this, GENE_EXPRESSION)
		model.config = config
		model.settings = config.settings.volcano
		return await getVolcanoHandler(GENE_EXPRESSION).getRequestBody(model)
	}

	async loadScatter(run: any, key: string) {
		// nothing of the previous comparison to show or download while this one is pending, or after it fails
		this.dataKey = undefined
		this.clear()
		const wait = this.dom.plot.append('div').style('padding', '20px').style('opacity', 0.75)
		wait.style('min-inline-size', '36em')
		const stopTimer = startElapsedTimer(wait, 'Comparing genes and isoforms. A first run can take up to a minute.')
		try {
			this.data = await this.fetchView<ScatterData>({ ...run, view: 'scatter' })
			this.dataKey = key
		} finally {
			stopTimer()
			wait.remove()
		}
	}

	async fetchView<T extends Exclude<GeneIsoformDEResponse, { error: string }>>(body: { view: T['view'] }): Promise<T> {
		const res = await dofetch3('termdb/geneIsoformDE', { body, signal: this.api?.getAbortSignal() })
		if (!res || res.error) throw new Error(res?.error || 'No data returned from server')
		return res
	}

	clear() {
		this.unlink()
		this.downloadMenu?.menu.destroy()
		// the click menu of the drawing lives on <body>
		this.drawn?.destroy()
		this.drawn = undefined
		this.drawKey = undefined
		for (const name of ['plot', 'actions', 'gene', 'table']) this.dom[name].selectAll('*').remove()
	}

	/** Everything but the isoforms of the pinned gene. Not drawn again for another gene, which would close the menu of the
	 * click that pinned it */
	draw(settings: Settings, config: any, names: [string, string]) {
		const { minShareChange, maxQ, showTable } = settings
		const { y: top, height: size } = this.opts.getPlotArea()
		const key = JSON.stringify([this.dataKey, minShareChange, maxQ, showTable, top, size, names])
		if (key != this.drawKey) {
			this.clear()
			const data = this.data!
			this.drawn = drawScatter(this.dom.plot, data, {
				cutoffs: settings,
				groups: names,
				size,
				top,
				tip: this.tip,
				getActions: i => this.getActions(i, config),
				onHover: genes => this.opts.link.volcano?.hover(genes),
				onPick: i => void this.editSettings({ gene: data.genes[i], isoform: data.isoforms[i] })
			})
			this.renderNote(data, this.drawn.beyond)
			const standouts = getStandouts(data, settings)
			this.renderActions(settings, config, standouts)
			if (showTable && standouts.length) this.renderStandouts(standouts)
			this.drawKey = key
		}
		this.opts.link.scatter = { hover: this.drawn!.hover }
	}

	/** Rings the gene in both plots and lists its isoforms. A gene that cannot be listed says so in the list, and leaves the
	 * plot as it is */
	async showGene({ gene, isoform }: Settings, run: any) {
		const holder = this.dom.gene
		this.drawn!.pin(gene, isoform)
		this.opts.link.volcano?.pin(gene || undefined)
		if (!gene) return holder.selectAll('*').remove()
		let shares: GeneIsoformShares
		try {
			shares = await this.fetchView<GeneIsoformShares>({ ...run, view: 'gene', gene })
		} catch (e: any) {
			if (this.app.isAbortError(e)) throw e
			holder.selectAll('*').remove()
			renderGeneHeading(holder, gene, this.data!, () => this.unpin())
			holder.append('div').text(e?.message || String(e))
			return
		}
		holder.selectAll('*').remove()
		renderGeneHeading(holder, gene, this.data!, () => this.unpin())
		renderShares(holder, shares, this.data!, run.samplelst.groups.map(g => g.name) as [string, string], isoform)
	}

	unpin() {
		void this.editSettings({ gene: '', isoform: '' })
	}

	renderNote(data: ScatterData, beyond: number) {
		const n = data.withoutGene.isoforms.length
		appendNote(
			this.dom.plot,
			`${data.sampleSize1.toLocaleString()} vs ${data.sampleSize2.toLocaleString()} samples, ${data.method}. ` +
				'On the diagonal, an isoform changes as much as its gene. Away from it, its share of the gene changes. ' +
				'A larger dot is an isoform with a lower FDR. The FDR is of the change of the isoform, or of the gene. The change of the share is not tested, and a gene ' +
				'that is not significant may still change.' +
				(n ? ` ${n.toLocaleString()} isoforms are only in the download, as their gene was not tested.` : '') +
				(beyond ? ` ${beyond.toLocaleString()} isoforms beyond the axes are drawn at the edge.` : '') +
				(data.sampleAlert ? ` ${data.sampleAlert}` : '')
		)
	}

	/** what can be done with the isoforms that stand out, and the search */
	renderActions(settings: Settings, config: any, standouts: { i: number }[]) {
		const row = this.dom.actions
		const button = (text: string, onClick: () => void) =>
			row
				.append('button')
				.attr('class', 'sja_menuoption')
				.style('margin', '3px')
				.style('padding', '3px')
				.text(text)
				.on('click', onClick)
		const numGenes = new Set(standouts.map(d => this.data!.genes[d.i])).size
		row
			.append('span')
			.style('font-weight', 'bold')
			.text(
				standouts.length
					? `${standouts.length.toLocaleString()} isoforms of ${numGenes.toLocaleString()} genes stand out:`
					: 'No isoform stands out'
			)
		if (standouts.length)
			button(
				settings.showTable ? 'Hide isoform table' : 'Show isoform table',
				() => void this.editSettings({ showTable: !settings.showTable })
			)
		if (standouts.length >= 3 && this.app.vocabApi.termdbConfig?.queries?.isoformExpression)
			button(
				`Hierarchical clustering of ${
					standouts.length > MAX_CLUSTERED ? `top ${MAX_CLUSTERED}` : standouts.length
				} isoforms`,
				() => this.launchClustering(standouts, config)
			)
		this.renderSearch(row.append('div').style('margin', '5px 0'))
	}

	renderSearch(holder: any) {
		const data = this.data!
		holder.append('span').style('margin-right', '5px').text('Isoforms of')
		const row = holder.append('span')
		const msg = holder.append('span').style('margin-left', '5px').style('color', '#b00')
		const search = addGeneSearchbox({
			tip: this.searchTip,
			genome: this.app.opts.genome,
			row,
			searchOnly: 'gene',
			placeholder: 'Gene or transcript',
			hideHelp: true,
			focusOff: true,
			testid: 'sjpp-geneIsoformScatter-search',
			callback: () => {
				const gene = search.geneSymbol
				if (!gene) return
				if (!data.genes.includes(gene)) return msg.text(`${gene} has no isoform in this plot`)
				msg.text('')
				void this.editSettings({ gene, isoform: '' })
			}
		})
		takeTranscriptIds(row, [...data.isoforms, ...data.withoutGene.isoforms], this.searchTip, isoform => {
			const i = data.isoforms.indexOf(isoform)
			if (i == -1) return msg.text(`${isoform} is not in this plot, as its gene was not tested`)
			msg.text('')
			void this.editSettings({ gene: data.genes[i], isoform })
		})
	}

	renderStandouts(standouts: ReturnType<typeof getStandouts>) {
		renderStandoutTable(this.dom.table, this.data!, standouts, {
			onClick: i => void this.editSettings({ gene: this.data!.genes[i], isoform: this.data!.isoforms[i] }),
			onHover: genes => {
				this.drawn?.hover(genes)
				this.opts.link.volcano?.hover(genes)
			}
		})
	}

	launchClustering(standouts: { i: number }[], config: any) {
		const data = this.data!
		const { termdbConfig } = this.app.vocabApi
		const tws = standouts.slice(0, MAX_CLUSTERED).map(({ i }) => ({
			term: getIsoformTerm({ gene_name: data.isoforms[i], gene: data.genes[i] }, termdbConfig),
			q: {}
		}))
		void this.app.dispatch({ type: 'plot_create', config: getClusterPlotConfig(tws, ISOFORM_EXPRESSION, config.tw) })
	}

	editSettings(s: Partial<Settings>) {
		return this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { geneIsoformScatter: s } } })
	}

	getActions(i: number, config: any): { label: string; onClick: () => Promise<void> }[] {
		const { isoforms, genes } = this.data!
		if (!this.app.vocabApi.termdbConfig?.queries?.isoformExpression) return []
		return [
			{
				label: `Expression of all ${genes[i]} isoforms`,
				onClick: () => this.launchIsoformViolins(genes[i], isoforms[i], config)
			}
		]
	}

	/** The expression of every isoform of the gene, in one chart for each group on the same axis, by share, highest first.
	 * The picked one is in color */
	async launchIsoformViolins(gene: string, picked: string, config: any) {
		let shares: GeneIsoformShares
		try {
			const run = await this.getRun(structuredClone(config))
			shares = await this.fetchView<GeneIsoformShares>({ ...run, view: 'gene', gene })
		} catch (e: any) {
			if (!this.app.isAbortError(e)) this.printError(e)
			return
		}
		const { termdbConfig } = this.app.vocabApi
		await this.app.dispatch({
			type: 'plot_create',
			config: {
				chartType: 'summary',
				childType: 'violin',
				filter: config.filter,
				term: {
					term: getGeneIsoformsTerm(shares, picked, termdbConfig.queries.isoformExpression.unit || 'TPM'),
					q: {}
				},
				// the server maps the groups to the samples of the isoform expression
				term0: { q: { groups: config.tw.q.groups, type: 'custom-samplelst' }, term: config.tw.term },
				// the tests would compare the isoforms with each other, and the statistics would be of all of them together
				settings: {
					violin: { showAssociationTests: false, showStats: false, svgw: 400, plotThickness: 30, rowSpace: 4 }
				}
			}
		})
	}

	download(event: MouseEvent) {
		// none while a comparison is pending or after it failed
		if (!this.drawn) return
		this.downloadMenu?.menu.destroy()
		this.downloadMenu = new CustomDownloadMenu({
			chartImages: [{ name: 'Gene vs isoform fold change', svg: this.drawn.svg }],
			filename: 'gene_vs_isoform',
			extraOptions: [
				{
					label: 'Data (TSV)',
					testid: 'sjpp-geneIsoformScatter-download-tsv',
					callback: () => getTsv(this.data!, this.state.settings),
					ext: 'tsv'
				}
			]
		} as any)
		this.downloadMenu.show(event.clientX, event.clientY, event.target as any)
	}

	/** remove the menus that live on <body> */
	destroy() {
		this.drawn?.destroy()
		this.tip.destroy()
		this.searchTip.destroy()
		this.downloadMenu?.menu.destroy()
	}
}

export const componentInit = getCompInit(GeneIsoformScatter)

function getControlInputs(): ControlInputEntry[] {
	return [
		{
			label: 'Isoform − gene cutoff',
			type: 'number',
			chartType: 'geneIsoformScatter',
			settingsKey: 'minShareChange',
			title: 'Color an isoform when its log2 fold change differs from that of its gene by at least this',
			min: 0,
			max: 10,
			step: 0.1
		},
		{
			label: 'FDR cutoff',
			type: 'number',
			chartType: 'geneIsoformScatter',
			settingsKey: 'maxQ',
			title: 'The change of an isoform, or of a gene, is significant when its adjusted p-value is less than this',
			min: 0,
			max: 1,
			step: 0.01
		}
	] as ControlInputEntry[]
}

/** The isoforms of a gene as one term, in the order given. Of a gene with more than can be shown, those with the largest
 * share, and always the picked one */
export function getGeneIsoformsTerm({ gene, isoforms }: GeneIsoformShares, picked: string, unit: string) {
	const ids = isoforms.map(d => d.isoform)
	const shown = ids.filter((id, i) => i < MAX_VIOLINS || id == picked)
	const count = shown.length < ids.length ? `${shown.length} of ${ids.length} isoforms` : 'isoforms'
	return getIsoformCollectionTerm(`${gene} ${count} (${unit})`, shown, id =>
		id == picked ? LINKED_COLOR : OTHER_ISOFORM_COLOR
	)
}

function renderGeneHeading(holder: any, gene: string, data: ScatterData, unpin: () => void) {
	const heading = holder.append('div').style('margin', '10px 0')
	heading.append('span').style('font-weight', 'bold').style('font-style', 'italic').text(gene)
	const i = data.genes.indexOf(gene)
	heading
		.append('span')
		.text(
			i == -1
				? ': no isoform was tested together with it'
				: ` log2 fold change ${fmtFc(data.geneFc[i])}, FDR ${fmtQ(data.geneQ[i])}`
		)
	heading
		.append('button')
		.attr('type', 'button')
		.attr('aria-label', `Remove ${gene}`)
		.style('margin-left', '10px')
		.text('×')
		.on('click', unpin)
}

/** The isoforms of a gene, by share: the share in each group, and the fold change where the isoform was tested */
export function renderShares(
	holder: any,
	{ isoforms }: GeneIsoformShares,
	data: ScatterData,
	names: [string, string],
	/** shown in bold */
	picked = ''
) {
	const indexOf = new Map(data.isoforms.map((id, i) => [id, i]))
	const listed = isoforms.filter(
		d => indexOf.has(d.isoform) || Math.max(d.share1 ?? 0, d.share2 ?? 0) >= MIN_LISTED_SHARE
	)
	const percent = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)
	renderTable({
		div: holder.append('div'),
		columns: [
			{ label: 'Isoform' },
			{ label: `Share, ${names[0]}`, align: 'right' },
			{ label: `Share, ${names[1]}`, align: 'right' },
			{ label: 'log2 fold change', align: 'right' },
			{ label: 'FDR', align: 'right' },
			{ label: 'Isoform − gene', align: 'right' }
		],
		rows: listed.map(d => {
			const i = indexOf.get(d.isoform)
			const change =
				i == undefined
					? ['not tested', '', '']
					: [fmtFc(data.isoformFc[i]), fmtQ(data.isoformQ[i]), fmtFc(shareChange(data, i))]
			return [d.isoform, percent(d.share1), percent(d.share2), ...change].map(value => ({ value }))
		}),
		hoverEffects: (tr, row) => {
			if (row[0].value === picked) tr.style('font-weight', 'bold')
		},
		showLines: false,
		maxHeight: '60vh',
		dataTestId: 'sjpp-geneIsoformScatter-shares'
	})
	const left = isoforms.length - listed.length
	appendNote(
		holder,
		'Share: of the mean expression (TPM) of the gene in the group. Not tested: too few reads.' +
			(left ? ` ${left.toLocaleString()} more isoforms, each under ${MIN_LISTED_SHARE * 100}%, are not listed.` : '')
	)
}

/** The isoforms that stand out, sortable, the largest change of share first. A click on a row gives its isoform, and the
 * hover its gene, then none */
export function renderStandoutTable(
	holder: any,
	data: ScatterData,
	standouts: ReturnType<typeof getStandouts>,
	on: { onClick: (i: number) => void; onHover: (genes: string[]) => void }
) {
	const { label, color } = {
		label: Object.fromEntries(relations.map(r => [r.key, r.label])),
		color: Object.fromEntries(relations.map(r => [r.key, r.color]))
	}
	// numbers and not their text, which would not sort
	const fc = (v: number) => ({ value: Number(v.toFixed(2)) })
	const q = (v: number) => ({ value: Number(v.toPrecision(2)) })
	const shown = standouts.slice(0, MAX_TABLE_ROWS)
	const indexOf = new Map<any, number>()
	// the table sorts these rows in place
	const rows = shown.map(({ i, relation }) => {
		const row = [
			{ value: data.isoforms[i] },
			{ value: data.genes[i] },
			fc(shareChange(data, i)),
			fc(data.isoformFc[i]),
			q(data.isoformQ[i]),
			fc(data.geneFc[i]),
			q(data.geneQ[i]),
			{ value: label[relation], color: color[relation] }
		]
		indexOf.set(row, i)
		return row
	})
	renderTable({
		div: holder.append('div').style('margin-top', '10px'),
		columns: [
			{ label: 'Isoform', sortable: true },
			{ label: 'Gene', sortable: true },
			{ label: 'Isoform − gene', sortable: true },
			{ label: 'Isoform log2FC', sortable: true },
			{ label: 'Isoform FDR', sortable: true },
			{ label: 'Gene log2FC', sortable: true },
			{ label: 'Gene FDR', sortable: true },
			{ label: 'Relation to gene', sortable: true }
		],
		rows,
		header: { allowSort: true },
		noRadioBtn: true,
		noButtonCallback: (i: number) => on.onClick(indexOf.get(rows[i])!),
		hoverEffects: (tr, row) => {
			// scrolls to the side instead of wrapping its last column into tall rows
			tr.style('white-space', 'nowrap')
			tr.on('mouseenter', () => on.onHover([data.genes[indexOf.get(row)!]]))
			tr.on('mouseleave', () => on.onHover([]))
		},
		maxHeight: '60vh',
		dataTestId: 'sjpp-geneIsoformScatter-standouts'
	})
	if (standouts.length > shown.length)
		appendNote(
			holder,
			`The ${shown.length.toLocaleString()} of ${standouts.length.toLocaleString()} isoforms with the largest ` +
				'difference from their gene. The download has all of them.'
		)
}

/** wrapped to the width of what is above it, as the sandbox does not wrap its text */
function appendNote(holder: any, text: string) {
	holder
		.append('div')
		.style('font-size', '0.8em')
		.style('opacity', 0.7)
		.style('margin-top', '10px')
		.style('white-space', 'normal')
		.style('inline-size', 0)
		.style('min-inline-size', '100%')
		.text(text)
}

/** every point of the plot, then the isoforms whose gene was not tested, one line each */
export function getTsv(data: ScatterData, cutoffs: Cutoffs): string {
	const label = Object.fromEntries(relations.map(r => [r.key, r.label]))
	const header = [
		'isoform',
		'gene',
		'isoform_log2fc',
		'isoform_fdr',
		'gene_log2fc',
		'gene_fdr',
		'isoform_minus_gene',
		'group'
	]
	const lines = data.isoforms.map((id, i) => [
		id,
		data.genes[i],
		data.isoformFc[i],
		data.isoformQ[i],
		data.geneFc[i],
		data.geneQ[i],
		shareChange(data, i),
		label[classify(data, i, cutoffs)]
	])
	const { isoforms, genes, isoformFc, isoformQ } = data.withoutGene
	const others = isoforms.map((id, i) => [id, genes[i] ?? '', isoformFc[i], isoformQ[i], '', '', '', 'Gene not tested'])
	return [header, ...lines, ...others].map(l => l.join('\t')).join('\n')
}
