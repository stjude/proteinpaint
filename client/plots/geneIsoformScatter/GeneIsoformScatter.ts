import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { controlsInit } from '../controls'
import { Menu, CustomDownloadMenu, addGeneSearchbox, renderTable, startElapsedTimer } from '#dom'
import { dofetch3 } from '#common/dofetch'
import { GENE_EXPRESSION, type GeneIsoformDEResponse, type GeneIsoformScatter as ScatterData } from '#types'
import type { GeneIsoformShares } from '#types'
import type { ControlInputEntry } from '#mass/types/mass'
import { VolcanoModel } from '../volcano/model/VolcanoModel'
import { getVolcanoHandler } from '../volcano/handlers'
import { getIsoformTerm, sampleLevelGroups } from '../volcano/handlers/isoformExpression'
import { classify, drawScatter, fmtFc, fmtQ, relations, shareChange, type Cutoffs } from './view'

type Settings = Cutoffs & {
	/** its isoforms are ringed and listed beside the plot */
	gene?: string
}

const defaultSettings: Settings = { minShareChange: 1, maxQ: 0.05 }

/** isoforms under this share in both groups, and not tested, are only counted in the list of a gene's isoforms */
const MIN_LISTED_SHARE = 0.01

/* The fold change of each isoform against that of its gene, for the two groups of a gene or isoform volcano, with the
volcano's method, count filters and confounding factors. An isoform off the diagonal changes its share of the gene's
expression. A click on a point lists the isoforms of its gene, with their shares in each group. See
server/src/routes/termdb.geneIsoformDE.ts for the data. */
class GeneIsoformScatter extends PlotBase implements RxComponent {
	static type = 'geneIsoformScatter'
	type = GeneIsoformScatter.type
	tip = new Menu({ padding: '5px' })
	searchTip = new Menu({ padding: '0px' })
	data?: ScatterData
	/** the request that gave data */
	dataKey?: string
	/** of the gene that is listed, for the request in dataKey */
	shares?: GeneIsoformShares
	chartImages: { name: string; svg: any }[] = []
	downloadMenu?: CustomDownloadMenu
	destroyInteractions?: () => void
	declare components: { controls: any }

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const root = opts.holder
			.append('div')
			.attr('data-testid', 'sjpp-geneIsoformScatter')
			.style('padding', '10px')
			.style('display', 'flex')
			.style('align-items', 'flex-start')
		this.dom = {
			header: opts.header,
			controls: root.append('div').style('flex', 'none'),
			// what each drawing replaces
			holder: root.append('div')
		}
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
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		// termfilter: a change of the app's filter runs the comparison again
		return { config, termfilter: appState.termfilter }
	}

	async main() {
		const config = structuredClone(this.state.config)
		const settings: Settings = config.settings.geneIsoformScatter
		const run = await this.getRun(config)
		const names = run.samplelst.groups.map(g => g.name) as [string, string]
		const title = `Gene vs isoform fold change: ${names[1]} vs ${names[0]}`
		if (this.dom.header) this.dom.header.text(title)

		const key = JSON.stringify(run)
		if (key != this.dataKey) await this.loadScatter(run, key)
		const { gene } = settings
		if (!gene) this.shares = undefined
		else if (this.shares?.gene != gene)
			this.shares = await this.fetchView<GeneIsoformShares>({ ...run, view: 'gene', gene })

		this.render(settings, names, config, title)
	}

	/** The request of the volcano that this was opened from, so that the server finds its cached run */
	async getRun(config: any): Promise<any> {
		const model = new VolcanoModel(this, GENE_EXPRESSION)
		model.config = config
		model.settings = config.settings.volcano
		const body: any = await getVolcanoHandler(GENE_EXPRESSION).getRequestBody(model)
		// no volcano is drawn
		delete body.volcanoRender
		return body
	}

	async loadScatter(run: any, key: string) {
		// nothing of the previous comparison to show or download while this one is pending, or after it fails
		this.dataKey = undefined
		this.shares = undefined
		this.chartImages = []
		this.downloadMenu?.menu.destroy()
		this.destroyInteractions?.()
		this.dom.holder.selectAll('*').remove()
		const wait = this.dom.holder.append('div').style('padding', '20px').style('opacity', 0.75)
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

	render(settings: Settings, names: [string, string], config: any, title: string) {
		const data = this.data!
		// the click menus of the previous drawing live on <body>
		this.destroyInteractions?.()
		this.dom.holder.selectAll('*').remove()
		if (!this.dom.header) this.dom.holder.append('div').style('font-weight', 'bold').text(title)
		const row = this.dom.holder
			.append('div')
			.style('display', 'flex')
			.style('flex-wrap', 'wrap')
			.style('align-items', 'flex-start')
			.style('gap', '20px')
		const plotDiv = row.append('div')
		const drawn = drawScatter(plotDiv, data, settings, names, this.tip, i => this.getActions(i, config), settings.gene)
		this.destroyInteractions = drawn.destroy
		this.chartImages = [{ name: title, svg: drawn.svg }]
		this.renderNote(plotDiv, data, drawn.beyond)
		const side = row.append('div').attr('data-testid', 'sjpp-geneIsoformScatter-gene')
		this.renderGeneSearch(side)
		if (this.shares) renderShares(side, this.shares, data, names)
	}

	renderNote(holder: any, data: ScatterData, beyond: number) {
		holder
			.append('div')
			.style('font-size', '0.8em')
			.style('opacity', 0.7)
			// wrapped to the width of the plot, as the sandbox does not wrap its text
			.style('white-space', 'normal')
			.style('inline-size', 0)
			.style('min-inline-size', '100%')
			.style('margin-top', '10px')
			.text(
				`${data.sampleSize1.toLocaleString()} vs ${data.sampleSize2.toLocaleString()} samples, ${data.method}. ` +
					'On the diagonal, an isoform changes as much as its gene. Away from it, its share of the gene changes. ' +
					'The FDR is of the change of the isoform, or of the gene. The change of the share is not tested, and a gene ' +
					'that is not significant may still change.' +
					(data.withoutGene
						? ` ${data.withoutGene.toLocaleString()} isoforms are not shown, as their gene was not tested.`
						: '') +
					(beyond ? ` ${beyond.toLocaleString()} isoforms beyond the axes are drawn at the edge.` : '') +
					(data.sampleAlert ? ` ${data.sampleAlert}` : '')
			)
	}

	renderGeneSearch(holder: any) {
		const row = holder.append('div').style('margin', '10px 0')
		row.append('span').style('margin-right', '5px').text('Isoforms of gene')
		const msg = holder.append('div').style('color', '#b00')
		const genes = new Set(this.data!.genes)
		const search = addGeneSearchbox({
			tip: this.searchTip,
			genome: this.app.opts.genome,
			row: row.append('span'),
			searchOnly: 'gene',
			hideHelp: true,
			focusOff: true,
			testid: 'sjpp-geneIsoformScatter-search',
			callback: () => {
				const gene = search.geneSymbol
				if (!gene) return
				if (genes.has(gene)) void this.editSettings({ gene })
				else msg.text(`${gene} has no isoform in this plot`)
			}
		})
	}

	editSettings(s: Partial<Settings>) {
		return this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { geneIsoformScatter: s } } })
	}

	getActions(i: number, config: any): { label: string; onClick: () => void }[] {
		const gene = this.data!.genes[i]
		const termdbConfig = this.app.vocabApi.termdbConfig
		const summary = (childType: 'violin' | 'boxplot', term: any) =>
			void this.app.dispatch({
				type: 'plot_create',
				config: {
					chartType: 'summary',
					childType,
					filter: config.filter,
					term: { q: { mode: 'continuous' }, term },
					term2: {
						q: { groups: sampleLevelGroups(config.tw.q.groups, termdbConfig), type: 'custom-samplelst' },
						term: config.tw.term
					}
				}
			})
		const actions = [{ label: `Isoforms of ${gene}`, onClick: () => void this.editSettings({ gene }) }]
		if (termdbConfig?.queries?.isoformExpression) {
			const term = getIsoformTerm({ gene_name: this.data!.isoforms[i], gene }, termdbConfig)
			actions.push({ label: 'Isoform expression: violin', onClick: () => summary('violin', term) })
			actions.push({ label: 'Isoform expression: box plot', onClick: () => summary('boxplot', term) })
		}
		if (termdbConfig?.queries?.geneExpression)
			actions.push({
				label: `${gene} expression: violin`,
				onClick: () => summary('violin', { gene, name: gene, type: GENE_EXPRESSION })
			})
		return actions
	}

	download(event: MouseEvent) {
		// none while a comparison is pending or after it failed
		if (!this.chartImages.length) return
		this.downloadMenu?.menu.destroy()
		this.downloadMenu = new CustomDownloadMenu({
			chartImages: this.getChartImages(),
			filename: 'gene_vs_isoform',
			extraOptions: [
				{
					label: 'Data (TSV)',
					testid: 'sjpp-geneIsoformScatter-download-tsv',
					callback: () => getTsv(this.data!, this.state.config.settings.geneIsoformScatter),
					ext: 'tsv'
				}
			]
		} as any)
		this.downloadMenu.show(event.clientX, event.clientY, event.target as any)
	}

	/* copies: the app's PDF of all plots numbers the names of what it is given */
	getChartImages() {
		return this.chartImages.map(c => ({ ...c }))
	}

	/** remove the menus that live on <body> */
	destroy() {
		this.destroyInteractions?.()
		this.tip.destroy()
		this.searchTip.destroy()
		this.downloadMenu?.menu.destroy()
	}
}

export const componentInit = getCompInit(GeneIsoformScatter)

export function getPlotConfig(opts: any) {
	if (opts.samplelst?.groups?.length != 2) throw new Error('two sample groups are required')
	if (!opts.settings?.volcano) throw new Error('the settings of a volcano are required')
	return copyMerge({ hidePlotFilter: true, settings: { geneIsoformScatter: { ...defaultSettings } } }, opts)
}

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

/** The isoforms of a gene, by share: the share in each group, and the fold change where the isoform was tested */
export function renderShares(holder: any, shares: GeneIsoformShares, data: ScatterData, names: [string, string]) {
	const { gene, isoforms } = shares
	const indexOf = new Map(data.isoforms.map((id, i) => [id, i]))
	const ofGene = data.genes.indexOf(gene)
	const heading = holder.append('div').style('margin', '10px 0')
	heading.append('span').style('font-weight', 'bold').style('font-style', 'italic').text(gene)
	if (ofGene != -1)
		heading.append('span').text(` log2 fold change ${fmtFc(data.geneFc[ofGene])}, FDR ${fmtQ(data.geneQ[ofGene])}`)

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
		showLines: false,
		maxHeight: '60vh',
		dataTestId: 'sjpp-geneIsoformScatter-shares'
	})
	const left = isoforms.length - listed.length
	holder
		.append('div')
		.style('font-size', '0.8em')
		.style('opacity', 0.7)
		.style('margin-top', '5px')
		.style('white-space', 'normal')
		.style('inline-size', 0)
		.style('min-inline-size', '100%')
		.text(
			'Share: of the mean expression (TPM) of the gene in the group. Not tested: too few reads.' +
				(left ? ` ${left.toLocaleString()} more isoforms, each under ${MIN_LISTED_SHARE * 100}%, are not listed.` : '')
		)
}

/** every point of the plot, one line each */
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
	return [header, ...lines].map(l => l.join('\t')).join('\n')
}
