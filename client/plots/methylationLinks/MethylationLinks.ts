import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { Menu, table2col, openActionMenu, type ActionMenuItem } from '#dom'
import { dofetch3 } from '#common/dofetch'
import { getCombinedTermFilter, getNormalRoot } from '#filter'
import { getSamplelstFilter, isGroupsDisabled } from '#mass/groups'
import { getLoneTermByType } from '#plots/regression/Regression.ts'
import { makeDNAMethRegionTerm } from '#tw/dnaMethylation'
import { fillQWithMedianBin } from '#tw/numeric'
import { DNA_METHYLATION, CUSTOM_GENESET_GROUP } from '#types'
import type { MethylationLink, MethylationLinksResponse } from '#types'
import type { ControlInputEntry } from '#mass/types/mass'
import { controlsInit } from '../controls'
import {
	plotManhattan,
	manhattanLayoutDefaults,
	downloadManhattanSvg,
	type ManhattanHandle
} from '../manhattan/manhattan.ts'
import { launchMethylationBrowser } from '../../dnameth/launch'
import { LinksGeneTable, fileTimeStamp, partText, regionText, signed } from './LinksGeneTable.ts'
import { renderLinkParts } from './LinkParts.ts'
import { renderLinkScatter, type LinkAt, type LinkSide } from './LinkScatter.ts'

/* A dataset's links between the methylation of a region and the expression of a nearby gene
(queries.dnaMethylation.expressionLinks), as a way into the methylation data that starts from the whole genome:
each link is a dot along the genome, as high as its score, with a table of the linked genes, strongest first, that
a button shows. A dot or a gene opens the region's methylation track with the samples in order of the gene's
expression, a plot of the two per sample under the chart (config.link, see LinkScatter.ts), or the gene's own
methylation track. The strongest genes have their names on the plot.

The links are found outside the portal, in all of the dataset's samples. With a cohort filter, the server tests
each of them again in the cohort and returns those that hold there, with their values there: the chart follows the
portal's filter and has none of its own (hidePlotFilter), so that what a link opens, plots on the same filter, shows
the same samples. The server is asked again for a plot of another size or another cohort. See
server/src/routes/termdb.methylationLinks.ts.

Where the dataset can scan the genome again (queries.dnaMethylation.linkScanLayers of the termdb config), the burger
menu's Links setting chooses between the known links and those that a new scan finds in the cohort, for one of the
dataset's layers: what a region's methylation is linked to, as a gene's expression or the use of a start site.

A plot made from two groups of the Groups tab (config.groups) scans in the samples of both, and each link says
whether it carries the groups' difference: the region's methylation and what it is linked to both differ between the
groups, in opposite directions for a negative link and in the same direction for a positive one. */

type LinksData = Extract<MethylationLinksResponse, { png: string }>
/** a link as the server returns it: with its dot's color, and where the dot is drawn */
type LinkPoint = MethylationLink & { color: string; pixel_x: number; pixel_y: number }
/** a row of the table: a gene and its links, strongest first */
type GeneRow = { gene: string; links: LinkPoint[] }

/** a group of the Groups tab, by its filter, which holds the portal's filter too */
type Group = { name: string; filter?: any; filter0?: any }

/** settings.methylationLinks of the plot's config. The table is the button's; the rest is in the burger menu */
type Settings = {
	showTable: boolean
	plotWidth: number
	plotHeight: number
	dotRadius: number
	/** how many genes have their name on the plot: those with the strongest link */
	geneNames: number
	/** genes always named on the plot, larger and in bold with a ring around their point, and before those of
	 * geneNames, such as the genes a figure is about; a gene without a link drawn is ignored */
	highlightGenes: string[]
	/** a dashed line across the scatter of a link at this expression, in the dataset's unit: 0 for none */
	expressionLine: number
	/** which links: 'known', the dataset's; 'subset', the dataset's that a few samples carry; or the key of a layer,
	 * those that a new scan of the layer finds */
	view: string
	/** which of the known links, by the sign of their correlation: 'both', 'negative' or 'positive' */
	direction: 'both' | 'negative' | 'positive'
	/** what the links of one group of samples are colored by: their direction (those of one direction: whether the
	 * region is on a regulatory element), or where the region lies for its gene */
	colorBy: 'direction' | 'genePart'
	/** only the links whose region lies at this place for its gene are drawn; empty for all (see LinkParts.ts) */
	genePart: string
}
/** the view of the links that a few samples carry */
const subsetView = 'subset'
/** the two sides of such a link, named as two groups are: its link has the differences of the second minus the first */
const subsetSides = ['other samples', 'the subset']

const defaultSettings: Settings = {
	showTable: false,
	view: 'known',
	direction: 'both',
	colorBy: 'direction',
	genePart: '',
	plotWidth: manhattanLayoutDefaults.plotWidth,
	plotHeight: manhattanLayoutDefaults.plotHeight,
	// a wider dot than GRIN2's: there are about a thousand links, not tens of thousands of genes
	dotRadius: 3,
	geneNames: 10,
	highlightGenes: [],
	expressionLine: 10
}
/* The colors of a link's scatter: of all samples, and of the two groups, which have the colors that the plot gives
the links that are higher in each (groupColors of the server route) */
const sampleColor = '#2166ac'
const groupSampleColors = ['#2166ac', '#d6604d']
// the samples outside a link's subset, drawn behind it
const otherSamplesColor = '#8a8a8a'
// the download is the burger menu's, not the plot's own
const layout = { ...manhattanLayoutDefaults, showDownload: false }
/** The burger menu's choice of links, for a dataset that can scan again. Two groups are always scanned. */
function viewInput(layers: Record<string, string>, groups: boolean, subsets: boolean): ControlInputEntry {
	return {
		label: 'Links',
		type: 'radio',
		chartType: 'methylationLinks',
		settingsKey: 'view',
		title: groups
			? "What a region's methylation is linked to"
			: 'The links found in all samples, those that a new scan finds in the samples of the cohort, or those ' +
			  'that only a few of all samples carry',
		// each option says in plain words what it shows, as a tooltip
		options: [
			...(groups
				? []
				: [
						{
							label: 'Known links',
							value: 'known',
							title:
								"The dataset's links, found once in all samples. With a cohort filter, each is checked again " +
								"in the cohort's samples."
						}
				  ]),
			...Object.entries(layers).map(([value, label]) => ({
				label: groups ? label : `New scan: ${label}`,
				value,
				title: groups
					? `Search the genome for regions whose methylation follows ${label.toLowerCase()} nearby, in the ` +
					  'samples of the two groups, and mark the links that differ between the groups.'
					: `Search the genome again for regions whose methylation follows ${label.toLowerCase()} nearby, ` +
					  "in the cohort's samples. Takes a moment."
			})),
			...(subsets && !groups
				? [
						{
							label: 'Links in a few samples',
							value: subsetView,
							title:
								'Regions where a few samples stand apart: their methylation differs from the other samples, ' +
								"and a nearby gene's expression differs the other way. Found once in all samples."
						}
				  ]
				: [])
		]
	}
}
/** The burger menu's choice of direction, for a dataset whose known links are of both: of the known links, or of
 * those that a scan looks for. Not shown with the links of a few samples. */
const directionInput: ControlInputEntry = {
	label: 'Direction',
	type: 'radio',
	chartType: 'methylationLinks',
	settingsKey: 'direction',
	title:
		'Negative links: the more methylated the region, the lower the gene expression. Positive links: the more ' +
		'methylated, the higher',
	options: [
		{ label: 'Both', value: 'both' },
		{ label: 'Negative', value: 'negative' },
		{ label: 'Positive', value: 'positive' }
	],
	getDisplayStyle: (plot: any) =>
		plot.settings.methylationLinks.view == subsetView && !plot.groups ? 'none' : 'table-row'
}
/** The burger menu's choice of what a link's color shows, for a dataset whose links say where their region lies. Not
 * shown with two groups or the links of a few samples, which are colored by where the linked value is higher. */
const colorByInput: ControlInputEntry = {
	label: 'Color by',
	type: 'radio',
	chartType: 'methylationLinks',
	settingsKey: 'colorBy',
	title:
		'Direction: negative and positive links in two colors, and links of one direction by whether their region ' +
		'is on a regulatory element. Region: by where the region lies for its gene, with the number of links of each',
	options: [
		{ label: 'Direction', value: 'direction' },
		{ label: 'Region', value: 'genePart' }
	],
	getDisplayStyle: (plot: any) =>
		plot.groups || plot.settings.methylationLinks.view == subsetView ? 'none' : 'table-row'
}
// the burger menu. The limits are within those of the server, see renderManhattanPoints()
const controlInputs: ControlInputEntry[] = [
	{
		label: 'Plot width',
		type: 'number',
		chartType: 'methylationLinks',
		settingsKey: 'plotWidth',
		title: 'Width of the plot, in pixels',
		min: 500,
		max: 3000,
		step: 50
	},
	{
		label: 'Plot height',
		type: 'number',
		chartType: 'methylationLinks',
		settingsKey: 'plotHeight',
		title: 'Height of the plot, in pixels',
		min: 150,
		max: 2000,
		step: 50
	},
	{
		label: 'Point size',
		type: 'number',
		chartType: 'methylationLinks',
		settingsKey: 'dotRadius',
		title: 'Radius of a point, in pixels',
		min: 1,
		max: 10,
		step: 1
	},
	{
		label: 'Gene names',
		type: 'number',
		chartType: 'methylationLinks',
		settingsKey: 'geneNames',
		title:
			'How many genes have their name on the plot: those with the strongest link. A name that would cover ' +
			'another is left out.',
		min: 0,
		max: 50,
		step: 1
	},
	{
		label: 'Highlighted genes',
		type: 'text',
		chartType: 'methylationLinks',
		settingsKey: 'highlightGenes',
		title:
			'Gene symbols, separated by commas or spaces. A gene with a link has a ring around its point and its name ' +
			'on the plot larger and in bold, and the genes are a gene set of "Gene set enrichment".',
		placeholder: 'gene, gene, ...',
		width: 220,
		processInput: parseGenes
	},
	{
		label: 'Expression line',
		type: 'number',
		chartType: 'methylationLinks',
		settingsKey: 'expressionLine',
		title: "A dashed line across the scatter of a link, at this expression, in the dataset's unit. 0 for none.",
		min: 0,
		step: 1
	}
]
const title = 'Methylation and expression links'

export class MethylationLinks extends PlotBase implements RxComponent {
	static type = 'methylationLinks'
	type = MethylationLinks.type
	/** the menu of a gene picked in the table; a dot's hover and click menus are the Manhattan plot's own */
	tip = new Menu({ padding: '' })
	/** the genes of the links, and what the plot that is drawn was asked with: its size and the cohort filter */
	genes: GeneRow[] = []
	drawnRequest?: string
	/** the table, when it is shown, and the plot height that it is drawn for */
	geneTable?: LinksGeneTable
	tableHeight?: number
	/** of the links that are drawn: what a region is linked to, in words, and the names of the two groups, if any */
	linkedTo = 'gene expression'
	groupNames?: string[]
	/** the column of what a link's feature is, when the scan gives one */
	featureClass?: { label: string; tooltip: string }
	/** the place whose button over the plot was pressed, until the buttons are drawn again */
	partPressed?: string
	/** the links are those that a few samples carry */
	subset = false
	/** how many genes the scan that is drawn gives a score, for a test of gene sets: 0 when it gives none */
	rankedGenes = 0
	/** the samples of a scan for the links of a few samples, when the server gave them */
	scanSampleIds?: number[]
	/** the plot that is drawn: its menus are in <body>, and go with it */
	manhattan?: ManhattanHandle
	/** the link whose scatter is drawn, with its samples, whether its drawing finished, and whether a person has just
	 * opened it */
	drawnLink = ''
	linkFinished = false
	focusLink = false

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		const holder = opts.holder.append('div').attr('data-testid', 'sjpp-methylationLinks').style('padding', '10px')
		/* As the volcano: the burger menu, and beside it the buttons over the plot, with the table to the plot's right.
		A flex row, so that what is beside the menu has a width, the sandbox's less the menu's. */
		holder.style('display', 'flex').style('align-items', 'flex-start')
		const controls = holder.append('div')
		const main = holder.append('div').style('flex', '1 1 0').style('min-inline-size', '0')
		this.dom = {
			header: opts.header,
			controls,
			intro: main
				.append('p')
				.style('max-inline-size', '60em')
				// a sandbox does not wrap its text
				.style('white-space', 'normal')
				.style('margin-block', '0 10px'),
			/* What the cohort filter does to the links, or why they cannot be shown. A status, in the page from the
			start, so that a screen reader says it when the filter changes. */
			cohort: main
				.append('p')
				.attr('role', 'status')
				.attr('data-testid', 'sjpp-methylationLinks-cohort')
				.style('max-inline-size', '60em')
				.style('white-space', 'normal')
				.style('margin-block', '0 10px')
				.style('font-weight', 'bold'),
			actions: main.append('div').style('padding', '5px 0')
		}
		/* What a link is, where those shown come from and what the score is: closed until asked for, and found by the
		browser's search of the page while closed. Before the buttons, so that it follows the text that it explains. */
		const about = main.insert('details', () => this.dom.actions.node()).style('max-inline-size', '60em')
		about.style('white-space', 'normal').style('margin-block', '0 10px')
		about.append('summary').style('cursor', 'pointer').text('How the links are found, and what the score is')
		this.dom.about = about
		this.dom.aboutList = about.append('dl').attr('data-testid', 'sjpp-methylationLinks-about')
		/* The table has the width that the plot leaves, and scrolls sideways when its columns need more. It goes under
		the plot where less than 400 px is left. */
		const row = main.append('div').style('display', 'flex').style('flex-wrap', 'wrap').style('gap', '20px')
		// the links by where their region lies, over the plot and the table that its buttons act on
		this.dom.parts = main.insert('div', () => row.node()).style('white-space', 'normal')
		this.dom.plot = row.append('div')
		this.dom.table = row
			.append('div')
			.style('flex', '1 1 400px')
			.style('min-inline-size', '0')
			// a sandbox does not wrap its text: the column names wrap, which keeps the columns narrow
			.style('white-space', 'normal')
		// the scatter of one link, under the plot and the table
		this.dom.link = main.append('div').style('white-space', 'normal').style('margin-block-start', '15px')
	}

	renderAbout(shown: 'known' | 'scan' | 'subset', groups: boolean) {
		const entries = aboutLinks({
			shown,
			groups,
			linkedTo: this.linkedTo,
			...this.about,
			canScan: Object.keys(this.layers).length > 0,
			hasSubsets: this.subsets
		})
		this.dom.aboutList.selectAll('*').remove()
		for (const e of entries) {
			this.dom.aboutList.append('dt').style('font-weight', 'bold').style('margin-block-start', '8px').text(e.term)
			const dd = this.dom.aboutList.append('dd').style('margin-inline-start', '0')
			if (e.formula) dd.append('div').style('margin-block', '4px').style('font-style', 'italic').text(e.formula)
			dd.append('span').text(e.text)
		}
	}

	/** the dataset's layers to scan for, by key, each with its name: none where it cannot scan again */
	get layers(): Record<string, string> {
		return this.app.vocabApi.termdbConfig?.queries?.dnaMethylation?.linkScanLayers || {}
	}

	/** what the dataset says of its links: how they were found, what their correlations are adjusted for, whether
	 * they are of both directions and have where their region lies for the gene */
	get about(): { method?: string; covariates?: string[]; directions?: boolean; geneParts?: boolean } {
		return this.app.vocabApi.termdbConfig?.queries?.dnaMethylation?.linkAbout || {}
	}

	/** whether the dataset has links that a few samples carry */
	get subsets(): boolean {
		return !!this.app.vocabApi.termdbConfig?.queries?.dnaMethylation?.linkSubsets
	}

	/** what the links are of: 'known', 'subset', or the key of a layer that is scanned */
	view(): string {
		return this.state.config.settings.methylationLinks.view
	}

	async init(appState: any) {
		const groups = !!appState.plots.find(p => p.id === this.id)?.groups
		const hasViews = Object.keys(this.layers).length > 0 || this.subsets
		this.components.controls = await controlsInit({
			app: this.app,
			id: this.id,
			holder: this.dom.controls,
			inputs: [
				...(hasViews ? [viewInput(this.layers, groups, this.subsets)] : []),
				/* a scan finds links of either direction; the known links have a choice only when they are of both, and the
				control is hidden for them otherwise */
				...(this.about.directions
					? [directionInput]
					: Object.keys(this.layers).length
					? [
							{
								...directionInput,
								getDisplayStyle: (plot: any) =>
									plot.settings.methylationLinks.view == 'known' ? 'none' : directionInput.getDisplayStyle!(plot)
							}
					  ]
					: []),
				...(this.about.geneParts ? [colorByInput] : []),
				...controlInputs
			]
		})
		this.components.controls.on('downloadClick.methylationLinks', () => {
			const svg = this.dom.plot.select('svg').node()
			if (svg) downloadManhattanSvg(svg, `methylation_expression_links_${fileTimeStamp()}`)
		})
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw new Error(`No plot with id='${this.id}' found`)
		return { config, termfilter: getCombinedTermFilter(appState, config.filter) }
	}

	async main() {
		if (this.dom.header) this.dom.header.text(title)
		const s: Settings = this.state.config.settings.methylationLinks
		/* The server draws the points at the size asked for, of the links that hold in the cohort: a new size or a new
		cohort filter is a new request, and the table's button is not. */
		const { filter, filter0 } = this.state.termfilter
		// the names are drawn with the plot
		const request = JSON.stringify([
			s.plotWidth,
			s.plotHeight,
			s.dotRadius,
			s.geneNames,
			s.highlightGenes,
			s.direction,
			s.colorBy,
			s.genePart,
			filter,
			filter0,
			this.view()
		])
		if (request != this.drawnRequest) {
			await this.requestPlot(s)
			this.drawnRequest = request
		}
		await this.renderLink()
		// no links, with the reason shown: as when the cohort has too few of the samples
		if (!this.genes.length) return
		this.renderActions(s.showTable)
		this.renderTable(s.showTable, s.plotHeight)
	}

	async requestPlot(s: Settings) {
		const { genome, dslabel } = this.app.vocabApi.vocab
		const { filter, filter0 } = this.state.termfilter
		const groups: Group[] | undefined = this.state.config.groups
		const view = this.view()
		// two groups have each a filter of its own; the known links are tested again in the cohort, or a layer is scanned
		// known links that are negative only have no choice of direction; a scan finds links of either direction
		const scanned = !!groups || (view != 'known' && view != subsetView)
		const asked = this.about.directions || scanned ? s.direction : 'negative'
		const direction = asked == 'both' ? {} : { direction: asked }
		const part = s.genePart ? { genePart: s.genePart } : {}
		const what = groups
			? { groups, layer: view, ...direction, ...part }
			: view == subsetView
			? // scanned for in the cohort's samples, where the dataset can scan
			  { mode: 'subset', filter: getNormalRoot(filter), filter0 }
			: {
					...{ filter: getNormalRoot(filter), filter0, ...direction, ...part },
					...(s.colorBy == 'genePart' && this.about.geneParts ? { colorBy: 'genePart' } : {}),
					...(view == 'known' ? {} : { mode: 'scan', layer: view })
			  }
		const data: MethylationLinksResponse = await dofetch3('termdb/methylationLinks', {
			signal: this.api?.getAbortSignal(),
			body: {
				genome,
				dslabel,
				plotWidth: s.plotWidth,
				plotHeight: s.plotHeight,
				pngDotRadius: s.dotRadius,
				devicePixelRatio: window.devicePixelRatio,
				...what
			}
		})
		// new links: the plot and the table of the last ones go
		this.manhattan?.destroy()
		this.manhattan = undefined
		this.dom.plot.selectAll('*').remove()
		this.geneTable?.remove()
		this.geneTable = undefined
		this.tableHeight = undefined
		const failed = 'error' in data
		for (const part of [this.dom.intro, this.dom.about, this.dom.actions]) part.style('display', failed ? 'none' : '')
		this.dom.parts.style('display', !failed && data.parts ? '' : 'none')
		if (failed) {
			this.genes = []
			this.dom.cohort.text(data.error)
			return
		}
		const links: LinkPoint[] = data.plotData.points
		this.genes = groupByGene(links)
		// what a region is linked to, in words: the layer's name, and gene expression for the known links
		this.linkedTo = (this.layers[data.scan?.layer || ''] || 'Gene expression').toLowerCase()
		const filtered = !!(getNormalRoot(filter).lst.length || filter0)
		// a link of a subset has the differences that a link of two groups has: of the subset minus the other samples
		this.subset = !groups && view == subsetView
		this.rankedGenes = (this.subset && data.scan?.rankedGenes) || 0
		this.scanSampleIds = this.subset ? data.scan?.sampleIds : undefined
		this.groupNames = this.subset ? subsetSides : data.scan?.groups?.map(g => g.name)
		this.featureClass = data.scan?.featureClass
		this.dom.cohort.text(
			this.subset
				? subsetText(this.linkedTo, filtered, data.scan, links.length)
				: data.scan
				? scanText(data.scan, links, this.linkedTo, data.parts?.links)
				: cohortText(data.cohort, data.parts?.links ?? links.length, filtered)
		)
		if (data.parts) {
			renderLinkParts({
				holder: this.dom.parts,
				parts: data.parts,
				pressed: s.genePart,
				shown: links.length,
				// the button that was pressed is drawn again: it keeps the focus of a press from the keyboard
				focus: this.partPressed,
				onPress: genePart => {
					this.partPressed = genePart || s.genePart
					this.app.dispatch({
						type: 'plot_edit',
						id: this.id,
						config: { settings: { methylationLinks: { genePart } } }
					})
				}
			})
			this.partPressed = undefined
		}
		this.renderAbout(this.subset ? 'subset' : data.scan ? 'scan' : 'known', !!groups)
		const below = links.filter(l => l.score < 0).length
		const click = 'Click a point, or a gene in the gene table, for the methylation and expression of each sample.'
		if (this.subset) {
			this.dom.intro.text(
				`${links.length.toLocaleString()} regions whose methylation is apart in a few samples, for ` +
					`${this.genes.length.toLocaleString()} genes: in those samples the ${this.linkedTo} nearby is apart ` +
					'too, the other way. A correlation across all samples is weak for such a link. The higher a point, ' +
					`the further the ${this.linkedTo} of the few samples is from that of the others. ${click}`
			)
			this.renderPlot(data, links, s)
			return
		}
		this.dom.intro.text(
			`${links.length.toLocaleString()} regions whose methylation follows ${this.linkedTo} nearby across ` +
				`samples, for ${this.genes.length.toLocaleString()} genes: ${directionText(links, this.linkedTo)} ` +
				'The higher a point, the stronger its link and the larger the methylation difference. ' +
				// nothing to explain when no link is under the line, as in most cohorts smaller than the scan's
				(below
					? `${below} ${below == 1 ? 'link is' : 'links are'} under the zero line: the correlation holds only ` +
					  "with the scan's adjustments, and the unadjusted methylation difference is the other way. "
					: '') +
				click
		)
		this.renderPlot(data, links, s)
	}

	/* The buttons over the plot, in the style of the volcano's. The button is made once and only its text changes, so
	that it keeps the focus when it is pressed from the keyboard. */
	renderActions(showTable: boolean) {
		if (!this.dom.tableButton) {
			this.dom.geneCount = this.dom.actions.append('span').style('font-weight', 'bold')
			this.dom.tableButton = this.dom.actions
				.append('button')
				.attr('type', 'button')
				.attr('class', 'sja_menuoption')
				.style('margin', '3px')
				.style('padding', '3px')
				.on('click', () =>
					this.app.dispatch({
						type: 'plot_edit',
						id: this.id,
						config: {
							settings: { methylationLinks: { showTable: !this.state.config.settings.methylationLinks.showTable } }
						}
					})
				)
			/* a scan for the links of a few samples scores every gene that it tests: gene sets are tested on that
			ranking, which needs no link to be called. The chart's highlighted genes are a set of their own. */
			this.dom.gseaButton = this.dom.actions
				.append('button')
				.attr('type', 'button')
				.attr('class', 'sja_menuoption')
				.style('margin', '3px')
				.style('padding', '3px')
				.attr('title', "Test gene sets on the scan's score of every gene, with or without a link")
				.text('Gene set enrichment')
				.on('click', () => {
					const { genome, dslabel } = this.app.vocabApi.vocab
					const { filter, filter0 } = this.state.termfilter
					const highlight = this.state.config.settings.methylationLinks.highlightGenes
					this.app.dispatch({
						type: 'plot_create',
						config: linksGseaConfig({
							...{ genome, dslabel, filter: getNormalRoot(filter), filter0 },
							...{ rankedGenes: this.rankedGenes, highlight }
						})
					})
				})
		}
		this.dom.gseaButton.style('display', this.rankedGenes ? '' : 'none')
		this.dom.geneCount.text(`${this.genes.length.toLocaleString()} genes with a link:`)
		this.dom.tableButton.text(showTable ? 'Hide gene table' : 'Show gene table')
	}

	renderPlot(data: LinksData, links: LinkPoint[], s: Settings) {
		const colorOf = (ccre: boolean) => links.find(l => !!l.ccre == ccre)?.color
		const colorOfSign = (positive: boolean) => links.find(l => l.rho > 0 == positive)?.color
		// links of both directions are colored by direction, see the server route
		const bothDirections = !this.groupNames && links.some(l => l.rho > 0) && links.some(l => l.rho < 0)
		// as the server colors them: by gene part when asked for, when the links have one (not those of every layer)
		const byPart = s.colorBy == 'genePart' && !this.groupNames && links.some(l => l.genePart)
		const colorIn = (group?: 'first' | 'second') => links.find(l => l.higherIn == group)?.color
		const [first, second] = this.groupNames || []
		const div = this.dom.plot
		div.selectAll('*').remove()
		const size = { plotWidth: s.plotWidth, plotHeight: s.plotHeight, pngDotRadius: s.dotRadius }
		/* Two groups: a link is colored by the group that what it is linked to is higher in, and not by where its region
		is. The line over the plot says what the colors are of: the legend has the width for the groups' names only. */
		const legend = (
			this.subset
				? /* a link of a subset goes the other way in its methylation and what it is linked to (see the
				server route), so the legend names both: the subset is the second group */
				  [
						{ label: `Subset: less methylated, more ${this.linkedTo}`, color: colorIn('second') },
						{ label: `Subset: more methylated, less ${this.linkedTo}`, color: colorIn('first') }
				  ]
				: this.groupNames
				? [
						{ label: `Higher in ${second}`, color: colorIn('second') },
						{ label: `Higher in ${first}`, color: colorIn('first') },
						{ label: 'No group difference', color: colorIn(undefined) }
				  ]
				: byPart
				? partLegend(links)
				: bothDirections
				? [
						{ label: 'Negative link', color: colorOfSign(false) },
						{ label: 'Positive link', color: colorOfSign(true) }
				  ]
				: [
						{ label: 'On a regulatory element', color: colorOf(true) },
						{ label: 'Other region', color: colorOf(false) }
				  ]
		).filter((l): l is { label: string; color: string } => !!l.color)
		// the plot gives each entry the same width: that of the longest name, at about 7.5 px a letter
		const legendItemWidth = Math.max(...legend.map(l => l.label.length)) * 7.5 + 30
		this.manhattan = plotManhattan(div, data, { ...layout, ...size, legendItemWidth }, this.app, {
			/* The legend is drawn from the right edge: a long one, as of four places, would reach the title, which
			the chart's header also has. About 8 px a letter of the title. */
			title: legend.length * legendItemWidth + title.length * 8 > s.plotWidth ? '' : title,
			yAxisLabel: 'Link score',
			itemNoun: 'link',
			legend,
			renderSingleHoverTooltip: (d: LinkPoint, container) => linkInfo(d, container, this.groupNames),
			buildMultiHitTableData: (dots: LinkPoint[]) => ({
				columns: [{ label: 'Gene' }, { label: 'Region' }, { label: 'Correlation' }, { label: 'Score' }],
				rows: dots.map(d => [
					{ value: d.gene },
					{ value: regionText(d) },
					{ value: signed(d.rho) },
					{ value: signed(d.score) }
				])
			}),
			getActions: (d: LinkPoint) => this.getActions(d),
			getRowKey: (d: LinkPoint) => linkKey(d),
			labels: geneNameLabels(this.genes, s.geneNames, s.highlightGenes)
		})
		this.dom.svg = div.select('svg')
		/* the image is named for a screen reader, and the gene table has the same links as text. Not role=img:
		the svg holds the axis and legend text, which stays readable. */
		this.dom.svg.attr(
			'aria-label',
			`${title}: ${links.length} links for ${this.genes.length} genes along the genome, by score. ` +
				'The gene table lists them.'
		)
	}

	/* One row per gene, by its strongest link, when the table is shown. A gene opens the menu that a click on its
	strongest link's point opens. */
	renderTable(show: boolean, plotHeight: number) {
		/* as tall as the plot beside it, so drawn again only when it is shown or hidden, or the plot's height changes,
		or the links are new (requestPlot) */
		const drawn = show ? plotHeight : undefined
		if (drawn == this.tableHeight) return
		this.tableHeight = drawn
		this.geneTable?.remove()
		this.geneTable = undefined
		if (!show) return
		this.geneTable = new LinksGeneTable({
			holder: this.dom.table,
			genes: this.genes,
			linkedTo: this.linkedTo,
			groups: this.groupNames,
			featureClass: this.featureClass,
			scoreIs: this.subset ? subsetScoreIs(this.linkedTo) : undefined,
			// down to the plot's axis label
			maxHeight: `${plotHeight + 100}px`,
			onGene: (geneIdx, button) => {
				const link = this.genes[geneIdx].links[0]
				const box = button.getBoundingClientRect()
				openActionMenu({
					menu: this.tip,
					// under the button, also when it is pressed from the keyboard, which has no pointer position
					event: { clientX: box.left, clientY: box.bottom },
					actions: this.getActions(link),
					renderInfo: container => linkInfo(link, container, this.groupNames)
				})
			}
		})
	}

	/* What a link offers. The first two are the link itself: the region with the samples in order of the gene's
	expression, and the two values of each sample against each other. */
	getActions(d: LinkPoint): ActionMenuItem[] {
		const region = { chr: d.chr, start: d.start, stop: d.stop }
		return [
			{
				label: `Methylation at the region, by ${d.gene} expression`,
				onClick: () => launchMethylationBrowser(this.app, { ...region, gene: d.gene })
			},
			/* the scatter is of the gene's expression: not offered for a link to another feature, such as a start site,
			which the scatter does not show yet */
			...(d.feature
				? []
				: [
						{
							label: 'Methylation against expression',
							onClick: () => {
								const link: LinkAt = { ...region, gene: d.gene, isAtomic: true }
								this.focusLink = true
								this.app.dispatch({ type: 'plot_edit', id: this.id, config: { link } })
							}
						}
				  ]),
			{
				label: `Methylation track of ${d.gene}`,
				onClick: () => launchMethylationBrowser(this.app, { gene: d.gene })
			},
			/* not offered for links of two groups for now: the samples of either group are an "or" of two filter lists,
			which not every dataset can filter by yet (MMRF cannot); launchSurvival() handles the groups for when it can */
			...(this.state.config.groups
				? []
				: [{ label: 'Survival by methylation of the region', onClick: () => this.launchSurvival(region) }]),
			/* a link of a few samples, for a user who may see sample ids: its subset and the other samples that were
			scanned, as two groups for any other chart */
			...(d.subsetSampleIds && this.scanSampleIds && !isGroupsDisabled(this.app.vocabApi.termdbConfig)
				? [
						{
							label: 'Add the subset and the other samples as groups',
							onClick: () => {
								const groups = withSubsetGroups(this.app.getState().groups, d, this.scanSampleIds!)
								this.app.dispatch({ type: 'app_refresh', state: { groups } })
							}
						}
				  ]
				: [])
		]
	}

	/* The scatter of the link of config.link, under the plot: drawn again for another link or other samples. With two
	groups, the samples of each in its color; otherwise those of the cohort. */
	async renderLink() {
		const link: LinkAt | undefined = this.state.config.link
		const { filter, filter0 } = this.state.termfilter
		const groups: Group[] | undefined = this.state.config.groups
		// a link of a subset, when the server gave its samples: the subset apart from the other samples
		const point =
			link && this.subset
				? this.genes
						.flatMap(g => g.links)
						.find(l => l.gene == link.gene && l.chr == link.chr && l.start == link.start && l.stop == link.stop)
				: undefined
		const subset = point?.subsetSampleIds
			? { name: 'The subset', color: point.color, sampleIds: point.subsetSampleIds }
			: undefined
		const sides: LinkSide[] = groups
			? groups.map((g, i) => ({ ...g, color: groupSampleColors[i] }))
			: subset
			? [{ name: 'Other samples', color: otherSamplesColor, filter, filter0 }]
			: [{ color: sampleColor, filter, filter0 }]
		const expressionLine = this.state.config.settings.methylationLinks.expressionLine
		const drawn = link ? JSON.stringify([link, sides, subset, expressionLine]) : ''
		// drawn already, unless a newer dispatch cut its request short, which left it unfinished
		if (drawn == this.drawnLink && (!link || this.linkFinished)) return
		this.drawnLink = drawn
		this.linkFinished = false
		this.dom.link.selectAll('*').remove()
		this.dom.linkSvg = undefined
		if (!link) return
		const focus = this.focusLink
		this.focusLink = false
		const signal = this.api?.getAbortSignal()
		this.dom.linkSvg = await renderLinkScatter({
			holder: this.dom.link,
			app: this.app,
			link,
			sides,
			subset,
			expressionLine,
			focus,
			signal,
			/* not offered for two groups for now, as survival in getActions(): the samples of either group are an "or" of
			two filter lists, which not every dataset can filter by yet */
			onOpenChart: groups ? undefined : () => this.openSampleScatter(link),
			onClose: () => this.app.dispatch({ type: 'plot_edit', id: this.id, config: { link: null } })
		})
		this.linkFinished = !signal?.aborted
	}

	/** The portal's sample scatter of a link's two values, as the dataset stores them: of the samples of the two
	 * groups, when the links are of two groups */
	openSampleScatter(link: LinkAt) {
		const groups: Group[] | undefined = this.state.config.groups
		const region = { chr: link.chr, start: link.start, stop: link.stop }
		this.app.dispatch({
			type: 'plot_create',
			config: {
				...(groups ? { filter: eitherGroup(groups) } : {}),
				chartType: 'summary',
				childType: 'sampleScatter',
				term: { q: { mode: 'continuous' }, term: makeDNAMethRegionTerm(region, this.app.vocabApi, {}) },
				term2: { q: { mode: 'continuous' }, term: { type: 'geneExpression', gene: link.gene, name: link.gene } }
			}
		})
	}

	/** A survival plot of the samples with the region's methylation over the median against those under it: the
	 * samples of the two groups, when the links are of two groups. A dataset with several survival terms asks which,
	 * under the chart's buttons. */
	async launchSurvival(region: { chr: string; start: number; stop: number }) {
		const groups: Group[] | undefined = this.state.config.groups
		const term2: any = {
			term: makeDNAMethRegionTerm(region, this.app.vocabApi, {}),
			q: { mode: 'discrete', type: 'custom-bin', preferredBins: 'median' }
		}
		const config: any = { chartType: 'survival', term2 }
		if (groups) {
			config.filter = eitherGroup(groups)
			// the median of the two groups' samples: left to the survival plot, it would be that of all samples
			await fillQWithMedianBin(term2, this.app.vocabApi, getCombinedTermFilter(this.app.getState(), config.filter))
		}
		const { termdbConfig, activeCohort } = this.app.getState()
		const lone = getLoneTermByType(termdbConfig, activeCohort)?.survival
		if (lone) {
			await this.app.dispatch({ type: 'plot_create', config: { ...config, term: { term: structuredClone(lone) } } })
			return
		}
		this.tip.clear().showunder(this.dom.tableButton.node())
		const termdb = await import('../../termdb/app')
		termdb.appInit({
			vocabApi: this.app.vocabApi,
			holder: this.tip.d.append('div'),
			state: { nav: { header_mode: 'search_only' }, tree: { usecase: { target: 'survival', detail: 'term' } } },
			tree: {
				click_term: (term: any) => {
					this.tip.hide()
					this.app.dispatch({ type: 'plot_create', config: { ...config, term: term.term ? term : { term } } })
				}
			}
		})
	}

	/** remove what is in <body>: the menu of a gene, the plot's menus, and the table's own popups */
	destroy() {
		this.tip.destroy()
		this.manhattan?.destroy()
		this.geneTable?.remove()
	}

	getChartImages() {
		const images = this.dom.svg && !this.dom.svg.empty() ? [{ name: title, svg: this.dom.svg }] : []
		const link: LinkAt | undefined = this.state.config.link
		if (link && this.dom.linkSvg)
			images.push({ name: `${link.gene} ${regionText(link as any)}`, svg: this.dom.linkSvg })
		return images
	}
}

export const componentInit = getCompInit(MethylationLinks)

export function getPlotConfig(opts: any, app: any) {
	// no plot-local sample filter: the links are of the whole cohort
	const q = app.vocabApi.termdbConfig?.queries?.dnaMethylation
	// the links that a few samples carry are shown first where the dataset has them, unless a view is asked for
	const view = q?.linkSubsets ? subsetView : defaultSettings.view
	const config = copyMerge({ hidePlotFilter: true, settings: { methylationLinks: { ...defaultSettings, view } } }, opts)
	// two groups are scanned: in the dataset's first layer, unless one is asked for
	const layers = Object.keys(q?.linkScanLayers || {})
	const settings = config.settings.methylationLinks
	if (config.groups && !layers.includes(settings.view)) settings.view = layers[0]
	return config
}

/** What the chart says of its links when asked: what a link is, where the links of each view come from, and what the
 * numbers of a link are. One entry per term, in the order shown; the view that is drawn is marked. A formula is
 * shown on a line of its own. */
export function aboutLinks(o: {
	/** the links that are drawn */
	shown: 'known' | 'scan' | 'subset'
	/** two groups are compared: the known links and those of a few samples are not offered */
	groups: boolean
	linkedTo: string
	/** the dataset's words on how its known links were found */
	method?: string
	/** what the correlations are adjusted for; absent where the dataset cannot test its links in a cohort */
	covariates?: string[]
	/** the dataset can scan again, and has links that a few samples carry */
	canScan: boolean
	hasSubsets: boolean
	/** the dataset's known links are of both directions, and have where their region lies for the gene */
	directions?: boolean
	geneParts?: boolean
}): { term: string; text: string; formula?: string }[] {
	const mark = (term: string, view: string) => (o.shown == view ? `${term} (shown)` : term)
	const entries: { term: string; text: string; formula?: string }[] = [
		{
			term: 'A link',
			text:
				'A region of neighboring CpGs whose methylation differs between samples, with a gene nearby: across the ' +
				(o.directions
					? 'samples, the two go together. In a negative link, the more methylated the region, the lower the ' +
					  `${o.linkedTo}. In a positive link, the more methylated, the higher. `
					: `samples, the more methylated the region, the lower the ${o.linkedTo}. `) +
				`It is a correlation in these samples. It does not show that the methylation sets the ${o.linkedTo}` +
				(o.directions ? ', or the other way round.' : '.')
		}
	]
	if (o.geneParts) {
		entries.push({
			term: 'Region is in',
			text:
				"Where a link's region lies for its gene: at the promoter, at another of the gene's start sites, in " +
				'the gene body, or outside the gene. A region in the body of one gene is outside another. The gene ' +
				'table has it as a column, to sort and filter by.'
		})
	}
	if (!o.groups) {
		entries.push({
			term: mark('Known links', 'known'),
			text:
				(o.method || 'Found once in all samples of the dataset, outside the portal.') +
				' They are the same on every visit. ' +
				(o.covariates
					? "With a cohort filter, each is tested again in the cohort's samples, and is kept when its " +
					  'correlation is still below zero at P < 0.05 over the number of links. Its numbers are then those ' +
					  'of the cohort.'
					: 'They are not tested again in a cohort.')
		})
	}
	if (o.canScan) {
		entries.push({
			term: mark('New scan', 'scan'),
			text:
				(o.groups
					? 'Run for this chart in the samples of both groups'
					: 'Run when asked for, in the samples of the cohort, or in all samples without a cohort filter') +
				': each region of variable methylation against the genes nearby, with the same correlation. The links ' +
				'of each direction are the pairs with the strongest correlations of that sign, down to where the share expected by chance reaches ' +
				'the false-discovery rate shown above the plot. That share is estimated from pairs that cannot be ' +
				'links: a region with a gene on another chromosome. ' +
				(o.groups
					? 'Each link also gets the difference between the groups, of its methylation and of the ' + `${o.linkedTo}.`
					: 'A scan asks what is linked in these samples, and can find links that are not among the known ' +
					  'ones. The known links ask which links of all samples still hold in them.')
		})
	}
	if (o.hasSubsets && !o.groups) {
		entries.push({
			term: mark('Links in a few samples', 'subset'),
			text:
				"Links that a correlation across all samples is weak for: in a few samples the region's methylation " +
				`is apart from that of the others, and the ${o.linkedTo} too, the other way. ` +
				(o.canScan
					? 'Run when asked for, in the samples of the cohort, or in all samples without a cohort filter. ' +
					  'The few samples are at least 5, and at most 15% of the samples.'
					: 'Found once in all samples, outside the portal, and not tested in a cohort.')
		})
	}
	if (o.shown == 'subset') return [...entries, { term: 'Score', text: `${subsetScoreIs(o.linkedTo)}.` }]
	return [
		...entries,
		{
			term: 'Correlation',
			text:
				`Rank (Spearman) correlation of the region's methylation with the ${o.linkedTo}, from -1 to 1, after ` +
				`taking out what ${
					o.covariates?.length ? `these explain: ${o.covariates.join('; ')}` : 'the covariates of the scan explain'
				}` +
				', and the methylation of the wider domain around the region. ' +
				(o.directions ? 'Below zero for a negative link, above zero for a positive one.' : 'A link has it below zero.')
		},
		{
			term: 'Methylation difference',
			text:
				`Mean methylation of the region in the fifth of the samples with the lowest ${o.linkedTo}, minus that ` +
				'in the fifth with the highest. A fraction of methylated reads: 0.40 is 40 points out of 100. It is not ' +
				'adjusted for anything.' +
				(o.directions ? ' Above zero for most negative links, below zero for most positive ones.' : '')
		},
		{
			term: 'Score',
			// on a line of its own, over the text
			formula: 'Score = \u2212correlation \u00d7 methylation difference',
			text:
				'A correlation of \u22120.75 with a methylation difference of 0.55 gives a score of 0.41. ' +
				(o.directions ? 'So does a positive link with a correlation of 0.75 and a difference of \u22120.55. ' : '') +
				'Its unit is that of the methylation difference, scaled down by how tight the correlation is, so that ' +
				'a score is at most the size of the difference. It ranks links that are all called already: a link is ' +
				'high when its correlation is tight and its difference is large. It is not a P value.'
		}
	]
}

/** What the links at hand say of a region and what it is linked to, by the directions that they have */
export function directionText(links: { rho: number }[], linkedTo: string): string {
	const positive = links.filter(l => l.rho > 0).length
	const negative = links.length - positive
	if (!positive) return `the lower the ${linkedTo}, the more methylated the region.`
	if (!negative) return `the higher the ${linkedTo}, the more methylated the region.`
	return (
		`${negative.toLocaleString()} negative links, where the lower the ${linkedTo}, the more methylated the ` +
		`region, and ${positive.toLocaleString()} positive links, where the higher the ${linkedTo}, the more methylated.`
	)
}

/** The legend of links colored by where their region lies: each place that the links have, with its number of links
 * and the color that the server gave them, by name so that two views list them alike. Other, last, is of links
 * without one. */
export function partLegend(links: { genePart?: string; color?: string }[]) {
	const parts = new Map<string, { label: string; color?: string; n: number }>()
	for (const l of links) {
		const label = l.genePart ? partText(l.genePart) : 'Other'
		if (!parts.has(label)) parts.set(label, { label, color: l.color, n: 0 })
		parts.get(label)!.n++
	}
	return [...parts.values()]
		.sort((a, b) => Number(a.label == 'Other') - Number(b.label == 'Other') || a.label.localeCompare(b.label))
		.map(p => ({ label: `${p.label} (${p.n.toLocaleString()})`, color: p.color }))
}

/** What the cohort filter did to the links: nothing to say without a filter */
export function cohortText(
	cohort: { samples: number; scanned: number; links: number } | undefined,
	holding: number,
	filtered: boolean
): string {
	if (cohort) {
		return (
			`Cohort: ${cohort.samples} of the ${cohort.scanned} samples that the links were found in. ` +
			`${holding.toLocaleString()} of the ${cohort.links.toLocaleString()} links hold in the cohort, ` +
			'and are shown with their values in it.'
		)
	}
	return filtered ? 'The links are those of all samples: this dataset cannot test them in a cohort.' : ''
}

/** the links of each gene, strongest first, and the genes by their strongest link */
export function groupByGene(links: LinkPoint[]): GeneRow[] {
	const byGene = new Map<string, LinkPoint[]>()
	for (const l of links) {
		if (!byGene.has(l.gene)) byGene.set(l.gene, [])
		byGene.get(l.gene)!.push(l)
	}
	const genes = [...byGene].map(([gene, links]) => ({ gene, links: links.sort((a, b) => b.score - a.score) }))
	return genes.sort((a, b) => b.links[0].score - a.links[0].score)
}

/** The groups of the app with two more: the subset of a link and the other samples of its scan, in the colors that the
 * link's scatter draws them in. Groups that have their names are replaced, so that adding a link again changes nothing.
 * ponytail: named by the gene alone, so a second link of the same gene replaces the groups of the first; add the
 * region to the names if both are wanted at once. */
export function withSubsetGroups(
	groups: { name: string }[],
	link: { gene: string; color?: string; subsetSampleIds?: number[] },
	scanSampleIds: number[]
) {
	const subset = new Set(link.subsetSampleIds)
	const added = [
		{ name: `${link.gene} subset`, color: link.color, ids: [...subset] },
		{ name: `${link.gene} other samples`, color: otherSamplesColor, ids: scanSampleIds.filter(i => !subset.has(i)) }
	].map(g => ({ name: g.name, color: g.color, filter: getSamplelstFilter(g.ids) }))
	return [...groups.filter(g => !added.some(a => a.name == g.name)), ...added]
}

/** The gene symbols of a typed or pasted list, each once */
export function parseGenes(text: string): string[] {
	return [...new Set(text.split(/[\s,;]+/).filter(Boolean))]
}

/** The names to write on the plot, each at the gene's strongest link: first those of `highlight`, in bold, so that
 * no other name crowds them out, then of the n genes with the strongest link. Not of the links under the zero line,
 * whose region follows the gene less than the regions around it do: a name would present one as a finding. The genes
 * are those of groupByGene(); a highlighted gene that is not among them has no point to name. */
export function geneNameLabels(
	genes: GeneRow[],
	n: number,
	highlight: string[] = []
): { point: LinkPoint; text: string; bold?: boolean }[] {
	// in any case, since the names may be typed
	const asked = new Set(highlight.map(g => g.toUpperCase()))
	const named = genes.filter(g => asked.has(g.gene.toUpperCase()))
	return [
		...named.map(g => ({ point: g.links[0], text: g.gene, bold: true })),
		...genes
			.slice(0, n)
			.filter(g => !named.includes(g))
			.map(g => ({ point: g.links[0], text: g.gene }))
	]
}

/** What a new scan found, and with two groups how many of the links carry the groups' difference */
export function scanText(
	scan: NonNullable<LinksData['scan']>,
	links: { higherIn?: string; rho?: number }[],
	linkedTo: string,
	/** how many links the scan found, when `links` are only those of one place of the region */
	all = links.length
): string {
	const found =
		`${all.toLocaleString()} links to ${linkedTo}, at a false-discovery rate of ` +
		`${Math.round(scan.fdr * 100)}% (${scan.pairs.toLocaleString()} pairs tested)` +
		(scan.screenReached ? '; every pair with P < 0.001 is one, and weaker pairs might be links too' : '')
	if (!scan.groups) return `New scan in ${scan.samples} samples: ${found}.`
	const [a, b] = scan.groups
	const carry = links.filter(l => l.higherIn).length
	return (
		`New scan in the ${scan.samples} samples of ${a.name} (${a.samples}) and ${b.name} (${b.samples}): ${found}. ` +
		`${carry.toLocaleString()} of ${all == links.length ? 'them' : `the ${links.length.toLocaleString()} shown`} ` +
		`carry the difference between the groups: the region's methylation and the ` +
		`${linkedTo} both differ, ` +
		(links.some(l => l.rho! > 0)
			? 'in opposite directions for a negative link and in the same direction for a positive one'
			: 'in opposite directions') +
		`. Each is colored by the group with the higher ${linkedTo}.`
	)
}

/** The gene set enrichment plot of the genes that a scan for the links of a few samples ranks, in the cohort of the
 * filter. Highlighted genes are a gene set of the plot's own, which it opens on. */
export function linksGseaConfig(o: {
	genome: string
	dslabel: string
	filter?: any
	filter0?: any
	rankedGenes: number
	highlight: string[]
}) {
	const custom = o.highlight.length > 0
	return {
		chartType: 'gsea',
		// the plot asks for a term type; this ranking has none of its own
		termType: DNA_METHYLATION,
		// the ranking is of the cohort that the scan ran in: a filter of the plot's own would not change it
		hidePlotFilter: true,
		gsea_params: {
			...{ genome: o.genome, dslabel: o.dslabel, genes_length: o.rankedGenes },
			linkScan: { filter: o.filter, filter0: o.filter0 },
			...(custom ? { customGeneSets: { 'Highlighted genes': o.highlight } } : {})
		},
		...(custom ? { settings: { gsea: { pathway: CUSTOM_GENESET_GROUP } } } : {})
	}
}

/** What a scan for the links of a few samples found, and what they are colored by. Without a scan they are the
 * dataset's, of all its samples: not of the cohort */
export function subsetText(
	linkedTo: string,
	filtered: boolean,
	scan?: Pick<NonNullable<LinksData['scan']>, 'samples' | 'pairs' | 'fdr'>,
	links = 0
): string {
	const colors =
		`Each link is colored by where the ${linkedTo} is higher: in the few samples whose methylation is apart, the ` +
		`subset, or in the other samples. The methylation goes the other way: a subset with more ${linkedTo} is less ` +
		'methylated.'
	if (!scan) return colors + (filtered ? ' The links are those of all samples: they are not tested in a cohort.' : '')
	return (
		`New scan in ${scan.samples} samples: ${links.toLocaleString()} links to ${linkedTo} that a few of them ` +
		`carry, at a false-discovery rate of ${Math.round(scan.fdr * 100)}% (${scan.pairs.toLocaleString()} pairs ` +
		`tested). ${colors}`
	)
}

/** what the score of a link of a few samples is */
const subsetScoreIs = (linkedTo: string) =>
	`How far the ${linkedTo} of the subset is from that of the other samples, in standard deviations of what the ` +
	'same samples give for genes on other chromosomes'

/** The samples of either group, as the filter of a plot. A group's filter holds the portal's filter already. */
export function eitherGroup(groups: Group[]) {
	// a filter with one item is given as the item: a list in a list has two items or more
	const lst = groups.map(g => (g.filter?.lst?.length == 1 && g.filter.in !== false ? g.filter.lst[0] : g.filter))
	return { type: 'tvslst', in: true, join: 'or', lst }
}

// a region can be linked to several features of one gene, as two of its start sites
const linkKey = (d: MethylationLink) => `${d.feature || d.gene} ${d.chr}:${d.start}-${d.stop}`
/** what is known of a link, in a hover tooltip and under the buttons of a click menu */
function linkInfo(d: MethylationLink, container: any, groups?: string[]) {
	const table = table2col({ holder: container.append('div'), margin: '10px' })
	table.addRow('Gene', d.gene)
	if (d.feature) table.addRow('Linked to', d.feature)
	table.addRow('Region', `${regionText(d)}, ${d.nCpg} CpGs`)
	if (d.distance !== undefined) {
		const bp = Math.abs(d.distance)
		table.addRow(
			d.feature ? 'From what it is linked to' : 'From the start site',
			bp < 1000 ? `${bp} bp` : `${Math.round(bp / 1000).toLocaleString()} kb`
		)
	}
	if (d.genePart) table.addRow('Region is in', partText(d.genePart))
	if (d.subsetSamples) table.addRow('Samples in the subset', String(d.subsetSamples))
	if (groups && d.methDiff != null && d.featureDiff != null) {
		const [first, second] = groups
		// two groups have a q for each difference, a subset has none
		const q = (v?: number) => (v == null ? '' : ` (q ${v.toPrecision(2)})`)
		table.addRow(`Methylation, ${second} minus ${first}`, signed(d.methDiff) + q(d.methQ))
		table.addRow(`Linked value, ${second} minus ${first}`, signed(d.featureDiff) + q(d.featureQ))
	}
	if (d.otherGenes) table.addRow('Region also linked to', d.otherGenes.join(', '))
	if (d.ccre !== undefined) table.addRow('On a regulatory element', d.ccre ? 'yes' : 'no')
	table.addRow('Correlation', signed(d.rho))
	table.addRow('Methylation difference', signed(d.deltaBeta))
	table.addRow('Score', signed(d.score))
	if (d.score < 0) table.addRow('Under the zero line', 'The unadjusted methylation difference is the other way')
}
