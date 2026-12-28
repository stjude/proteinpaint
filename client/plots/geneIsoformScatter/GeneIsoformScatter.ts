import { getCompInit, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { Menu, CustomDownloadMenu, addGeneSearchbox, renderTable, startElapsedTimer } from '#dom'
import { dofetch3 } from '#common/dofetch'
import { getCombinedTermFilter } from '#filter'
import { ISOFORM_EXPRESSION } from '#types'
import type { GeneIsoformDEResponse, GeneIsoformScatter as ScatterData, GeneIsoformShares } from '#types'
import type { ControlInputEntry } from '#mass/types/mass'
import { canTestIsoforms } from '../volcano/handlers/geneExpression'
import { getIsoformTerm } from '../volcano/handlers/isoformExpression'
import { getClusterPlotConfig } from '../volcano/interactions/VolcanoInteractions'
import type { VolcanoRun } from '../volcano/host'
import { editSettings, getDownloadItem, type PanelOpts } from '../diffExpression/panelOpts'
import type { MenuItem, MenuSection } from '../plotPanel/PlotPanel'
import { getSettingItems } from '../plotPanel/settingItems'
import { takeTranscriptIds } from '../transcriptSearch'
import { renderIsoformDots, type DotsOpts } from './isoformDots'
import { classify, drawScatter, fmtFc, fmtQ, getStandouts, relations, shareChange, type Cutoffs } from './view'

/** settings.geneIsoformScatter of the plot config of ../diffExpression. Its defaults are in ../diffExpression/settings.ts */
type Settings = Cutoffs & {
	/** its isoforms are ringed and listed; '' for none */
	gene: string
	/** the one of these that was clicked or searched, if any */
	isoform: string
	/** the table of the isoforms that stand out */
	showTable: boolean
}

/** the isoforms of a gene, or why they cannot be listed */
type GeneResult = { shares: GeneIsoformShares } | { error: string }

const MAX_TABLE_ROWS = 1000
const MAX_CLUSTERED = 100

/* The fold change of each isoform against that of its gene, beside the gene volcano of the same two groups, with its
method and count filters. By edgeR or limma, which need too much memory
for the isoforms, it offers Wilcoxon instead. An isoform off the diagonal changes its share of the gene's expression.

It is a panel of ../diffExpression, and shares its plot config: it is updated after the volcano, and an error of it shows in
its own panel. A gene that is hovered in one plot is marked in the other. One that is
clicked is ringed in both, and its isoforms are listed under this one, with a dot for their expression in each group. See
server/src/routes/termdb.geneIsoformDE.ts for the data. */
class GeneIsoformScatter extends PlotBase implements RxComponent {
	static type = 'geneIsoformScatter'
	type = GeneIsoformScatter.type
	tip = new Menu({ padding: '5px' })
	/** opens from the menu of the panel, which stays open under it */
	searchTip: Menu
	data?: ScatterData
	/** the request that gave data */
	dataKey?: string
	/** what the plot was drawn from */
	drawKey?: string
	drawn?: ReturnType<typeof drawScatter>
	/** the gene whose isoforms are listed under the plot, and what lists them elsewhere */
	listed?: { gene: string; isoform: string; render: (holder: any) => void }
	/** the isoform whose click menu waits for the isoforms of its gene */
	clicked?: { gene: string; isoform: string; div: any }
	downloadMenu?: CustomDownloadMenu
	declare opts: PanelOpts & { [key: string]: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.searchTip = new Menu({ padding: '0px', parent_menu: opts.panel.menu.dnode })
		const root = opts.panel.body.append('div').attr('data-testid', 'sjpp-geneIsoformScatter')
		this.dom = {
			errdiv: root.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			plot: root.append('div')
		}
		// the isoforms that stand out, and those of a gene: as wide as the plot, so that a table does not widen it
		const details = root
			.append('div')
			.attr('data-testid', 'sjpp-geneIsoformScatter-details')
			.style('margin-top', '10px')
			.style('inline-size', 0)
			.style('min-inline-size', '100%')
			.style('overflow-x', 'auto')
		this.dom.gene = details.append('div').attr('data-testid', 'sjpp-geneIsoformScatter-gene')
		this.dom.table = details
			.append('div')
			.style('font-size', '0.8em')
			.attr('data-testid', 'sjpp-geneIsoformScatter-table')
		opts.panel.setMenu(() => this.getMenu())
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		const { tw, samplelst, confounderTws, filter } = config
		return {
			settings: config.settings.geneIsoformScatter as Settings,
			// a change of these runs the comparison again
			config: { tw, samplelst, confounderTws, filter, settings: { volcano: config.settings.volcano } },
			termfilter: getCombinedTermFilter(appState, filter),
			// a run that succeeds after one that failed, or the reverse, may come without a change of the above
			cacheId: this.opts.getRun()?.cacheId
		}
	}

	async main() {
		const run = this.opts.getRun()
		this.opts.panel.show(!!run)
		if (!run) return this.clear()
		const { settings, config } = this.state
		if (canTestIsoforms(config.settings.volcano.method, run.sampleSizes)) await this.compare(settings, run)
		else this.renderMethodNote()
		this.opts.panel.update()
	}

	async compare(settings: Settings, { daRequest, plotArea }: VolcanoRun) {
		// the request of the volcano, so that the server finds its cached run
		const key = JSON.stringify(daRequest)
		if (key != this.dataKey) await this.loadScatter(daRequest, key)
		this.draw(settings, plotArea, daRequest.samplelst.groups.map(g => g.name) as [string, string])
		await this.showGene(settings, daRequest)
	}

	getMenu(): MenuSection[] {
		const { settings } = this.state
		const inputs = getSettingItems(getControlInputs(), { settings: { geneIsoformScatter: settings } }, (_, s) =>
			this.editSettings(s)
		)
		if (!this.drawn) return [{ items: inputs }]
		return [
			{
				items: [
					getDownloadItem(anchor => this.download(anchor)),
					...this.getStandoutActions(getStandouts(this.data!, settings))
				]
			},
			{ items: [...inputs, { kind: 'custom', label: 'Isoforms of', render: holder => this.renderSearch(holder) }] }
		]
	}

	/** in place of the plot, when the volcano is by a method that the isoforms are not compared with */
	renderMethodNote() {
		this.clear()
		const div = this.dom.plot.append('div').attr('data-testid', 'sjpp-geneIsoformScatter-method')
		div.style('padding', '20px 0').style('min-inline-size', '24em')
		div
			.append('div')
			.style('margin-bottom', '10px')
			.text('Isoforms are compared with the Wilcoxon test only. The volcano is of genes, by another method.')
		div
			.append('button')
			.attr('type', 'button')
			.text('Compare genes and isoforms with Wilcoxon')
			.on('click', () => editSettings(this, 'volcano', { method: 'wilcoxon' }))
	}

	/** nothing to mark in the volcano, or to be marked from it */
	unlink() {
		delete this.opts.link.scatter
		this.opts.link.volcano?.hover([])
		this.opts.link.volcano?.pin()
	}

	async loadScatter(run: any, key: string) {
		// nothing of the previous comparison to show or download while this one is pending, or after it fails
		this.dataKey = undefined
		this.clear()
		// without what is done with the result
		this.opts.panel.update()
		const wait = this.dom.plot.append('div').style('padding', '20px 0').style('opacity', 0.75)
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
		this.listed = undefined
		this.clicked = undefined
		this.opts.panel.setCaption()
		for (const name of ['plot', 'gene', 'table']) this.dom[name].selectAll('*').remove()
	}

	/** Everything but the isoforms of the pinned gene. Not drawn again for another gene, which would close the menu of the
	 * click that pinned it */
	draw(settings: Settings, { y: top, height: size }: VolcanoRun['plotArea'], names: [string, string]) {
		const { minShareChange, maxQ, showTable } = settings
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
				renderPicked: (i, holder) => this.renderPicked(i, holder),
				onHover: genes => this.opts.link.volcano?.hover(genes),
				onPick: i => void this.editSettings({ gene: data.genes[i], isoform: data.isoforms[i] })
			})
			this.renderNote(data, this.drawn.beyond)
			const standouts = getStandouts(data, settings)
			const numGenes = new Set(standouts.map(d => data.genes[d.i])).size
			this.opts.panel.setCaption(
				standouts.length
					? `${standouts.length.toLocaleString()} isoforms of ${numGenes.toLocaleString()} genes stand out`
					: 'no isoform stands out'
			)
			if (showTable && standouts.length) this.renderStandouts(standouts)
			this.drawKey = key
		}
		this.opts.link.scatter = {
			hover: this.drawn!.hover,
			pick: gene => void this.editSettings({ gene, isoform: '' })
		}
	}

	/** Rings the gene in both plots and lists its isoforms, under the plot and in the menu of the click that picked it. A
	 * gene that cannot be listed says so in the list, and leaves the plot as it is */
	async showGene({ gene, isoform, maxQ }: Settings, run: any) {
		this.drawn!.pin(gene, isoform)
		this.opts.link.volcano?.pin(gene || undefined)
		this.listed = undefined
		if (!gene) return this.dom.gene.selectAll('*').remove()
		let result: GeneResult
		try {
			result = { shares: await this.fetchView<GeneIsoformShares>({ ...run, view: 'gene', gene }) }
		} catch (e: any) {
			if (this.app.isAbortError(e)) throw e
			result = { error: e?.message || String(e) }
		}
		const opts = {
			groups: run.samplelst.groups.map(g => g.name) as [string, string],
			maxQ,
			unit: this.app.vocabApi.termdbConfig?.queries?.isoformExpression?.unit || 'TPM',
			picked: isoform
		}
		const data = this.data!
		renderGene(this.dom.gene, gene, result, data, { ...opts, maxHeight: '60vh' }, () => this.unpin())
		this.listed = {
			gene,
			isoform,
			render: holder => renderGene(holder, gene, result, data, { ...opts, maxHeight: '40vh' })
		}
		this.fillClickMenu()
	}

	/** The menu of a click on an isoform lists the isoforms of its gene, once showGene() has them: the click also picks the
	 * gene, and the list under the plot may be out of view */
	renderPicked(i: number, holder: any) {
		const div = holder.append('div').attr('data-testid', 'sjpp-geneIsoformScatter-clicked').text('Loading...')
		this.clicked = { gene: this.data!.genes[i], isoform: this.data!.isoforms[i], div }
		// a click on the isoform that is already picked changes no state, so showGene() is not called again
		this.fillClickMenu()
	}

	fillClickMenu() {
		const { clicked, listed } = this
		if (!clicked || clicked.gene != listed?.gene || clicked.isoform != listed.isoform) return
		this.clicked = undefined
		clicked.div.text('')
		listed.render(clicked.div)
		this.drawn?.placeMenu()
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

	/** what can be done with the isoforms that stand out */
	getStandoutActions(standouts: { i: number }[]): MenuItem[] {
		const { showTable } = this.state.settings
		const n = standouts.length
		const actions: MenuItem[] = []
		if (n)
			actions.push({
				kind: 'action',
				label: showTable ? 'Hide isoform table' : 'Show isoform table',
				onClick: () => this.editSettings({ showTable: !showTable })
			})
		if (n >= 3 && this.app.vocabApi.termdbConfig?.queries?.isoformExpression)
			actions.push({
				kind: 'action',
				label: `Hierarchical clustering of ${n > MAX_CLUSTERED ? `top ${MAX_CLUSTERED}` : n} isoforms`,
				onClick: () => this.launchClustering(standouts)
			})
		return actions
	}

	/** in the menu, which closes once a gene is found, as it is over the plot */
	renderSearch(holder: any) {
		const data = this.data!
		const row = holder.append('div')
		const msg = holder.append('div').style('color', '#b00')
		const pick = (gene: string, isoform = '') => {
			this.opts.panel.menu.hide()
			void this.editSettings({ gene, isoform })
		}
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
				pick(gene)
			}
		})
		takeTranscriptIds(row, [...data.isoforms, ...data.withoutGene.isoforms], this.searchTip, isoform => {
			const i = data.isoforms.indexOf(isoform)
			if (i == -1) return msg.text(`${isoform} is not in this plot, as its gene was not tested`)
			pick(data.genes[i], isoform)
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

	launchClustering(standouts: { i: number }[]) {
		const data = this.data!
		const { termdbConfig } = this.app.vocabApi
		const tws = standouts.slice(0, MAX_CLUSTERED).map(({ i }) => ({
			term: getIsoformTerm({ gene_name: data.isoforms[i], gene: data.genes[i] }, termdbConfig),
			q: {}
		}))
		void this.app.dispatch({
			type: 'plot_create',
			config: getClusterPlotConfig(tws, ISOFORM_EXPRESSION, this.state.config.tw)
		})
	}

	editSettings(s: Partial<Settings>) {
		return editSettings(this, 'geneIsoformScatter', s)
	}

	download(anchor: HTMLElement) {
		// the menu is not drawn again while a number is typed in it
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
		const { left, bottom } = anchor.getBoundingClientRect()
		this.downloadMenu.show(left, bottom, anchor as any)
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

function renderGeneHeading(holder: any, gene: string, data: ScatterData, unpin?: () => void) {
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
	if (!unpin) return
	heading
		.append('button')
		.attr('type', 'button')
		.attr('aria-label', `Remove ${gene}`)
		.style('margin-left', '10px')
		.text('×')
		.on('click', unpin)
}

/** The heading and the isoforms of a gene. unpin: none in the menu of a click */
function renderGene(
	holder: any,
	gene: string,
	result: GeneResult,
	data: ScatterData,
	opts: DotsOpts,
	unpin?: () => void
) {
	holder.selectAll('*').remove()
	renderGeneHeading(holder, gene, data, unpin)
	if ('error' in result) return holder.append('div').text(result.error)
	const { numLeft, minShare } = renderIsoformDots(holder, result.shares, data, opts)
	if (numLeft)
		appendNote(
			holder,
			`${numLeft.toLocaleString()} more isoforms, each not tested and under ${
				minShare * 100
			}% of the gene, are not listed.`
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
