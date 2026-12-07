import { TableBase, icons, downloadTable, fileDateStamp } from '#dom'
import type { TableBaseCell, TableBaseColumn } from '#dom'
import type { MethylationLink } from '#types'

/* The gene table of the Methylation-Expression Links chart, as a TableBase: one row per gene, with the values of the
gene's strongest link. Its cells hold the numbers themselves, so that a column sorts and filters (">0.3") by number.

What TableBase does not have is added here, as its README asks, by overriding its extension points: renderCell() for
the gene's button and the sign of a value, renderHeaderCell() for a column's tooltip, render() and remove() for the
bar over the table with the download icon and the reset button, applyViewChange() to show that button, createTable()
for the table's name. */

export type LinksGeneTableOpts = {
	/** d3 selection to render into */
	holder: any
	/** each gene with its links, strongest first: one row per gene, in this order */
	genes: { gene: string; links: MethylationLink[] }[]
	/** what a region is linked to, in words, as 'gene expression' */
	linkedTo: string
	/** names of the two groups, when each link has the difference between them */
	groups?: string[]
	/** the column of what a link's feature is (featureClass), when the links have it */
	featureClass?: { label: string; tooltip: string }
	/** what the score is, when it is not that of a correlation across the samples */
	scoreIs?: string
	/** css height beyond which the rows scroll */
	maxHeight: string
	/** Called when a gene's button is pressed, with the gene's index in `genes` and the button, to place a menu by */
	onGene: (geneIdx: number, button: HTMLElement) => void
}

type Column = TableBaseColumn & {
	/** a number shown with its sign and two decimals */
	signed?: boolean
}

/** A column with the value of a gene's strongest link in each row */
type LinkColumn = Column & { value: (top: MethylationLink, links: MethylationLink[]) => string | number }

/* The columns, for the links at hand. The values that a gene is picked by come first: beside a wide plot, the last
columns are a scroll away. */
function getColumns(opts: LinksGeneTableOpts): LinkColumn[] {
	const [first, second] = opts.groups || []
	const hasFeature = opts.genes.some(g => g.links[0].feature)
	const hasOthers = opts.genes.some(g => g.links[0].otherGenes)
	const all: (LinkColumn | false)[] = [
		{ label: 'Gene', sortable: true, filterable: true, value: top => top.gene },
		hasFeature && { label: 'Linked to', filterable: true, value: top => top.feature || '' },
		{ ...baseColumns[0], tooltip: opts.scoreIs || baseColumns[0].tooltip },
		...baseColumns.slice(1, 3),
		opts.genes.some(g => g.links[0].genePart) && {
			label: 'Region is in',
			sortable: true,
			filterable: true,
			tooltip: 'Where the strongest region lies for the gene',
			value: top => (top.genePart ? partText(top.genePart) : '')
		},
		!!opts.featureClass && {
			label: opts.featureClass.label,
			// short words of the dataset: on one line, the rows stay as high as the others
			nowrap: true,
			sortable: true,
			filterable: true,
			tooltip: opts.featureClass.tooltip,
			value: top => top.featureClass || ''
		},
		...(opts.genes.some(g => g.links[0].differsIn)
			? [
					{
						label: 'Differs most in',
						nowrap: true,
						sortable: true,
						filterable: true,
						tooltip:
							`The group of samples, among those that the scan adjusts for, in which the ${opts.linkedTo} ` +
							'differs from the other samples by the most. Empty when it differs in none (q of 0.05 or more)',
						value: top => top.differsIn || ''
					},
					{
						label: 'Difference there',
						signed: true,
						sortable: true,
						filterable: true,
						tooltip: `Mean ${opts.linkedTo} in that group, minus the mean in the other samples`,
						value: top => top.differsInBy ?? ''
					}
			  ]
			: []),
		opts.genes.some(g => g.links[0].subsetSamples) && {
			label: 'Samples in the subset',
			sortable: true,
			filterable: true,
			tooltip: "Samples in which the region's methylation is apart from that of the other samples",
			value: top => top.subsetSamples ?? ''
		},
		!!opts.groups && {
			label: `Methylation, ${second} minus ${first}`,
			signed: true,
			sortable: true,
			filterable: true,
			tooltip: "Difference of the region's methylation between the groups, with the scan's adjustment",
			value: top => top.methDiff ?? ''
		},
		!!opts.groups && {
			label: `Linked value, ${second} minus ${first}`,
			signed: true,
			sortable: true,
			filterable: true,
			tooltip: `Difference of the ${opts.linkedTo} between the groups`,
			value: top => top.featureDiff ?? ''
		},
		!!opts.groups && {
			label: 'Higher in',
			sortable: true,
			filterable: true,
			tooltip:
				`The group with the higher ${opts.linkedTo}, when it and the region's methylation both differ between ` +
				'the groups, as the link has them: in opposite directions for a negative link, in the same direction ' +
				'for a positive one',
			value: top => (top.higherIn == 'first' ? first : top.higherIn == 'second' ? second : '')
		},
		...baseColumns.slice(3),
		hasOthers && {
			label: 'Region also linked to',
			filterable: true,
			tooltip: 'Other genes that the strongest region is linked to',
			value: top => top.otherGenes?.join(', ') || ''
		}
	]
	return all.filter((c): c is LinkColumn => !!c)
}

const baseColumns: LinkColumn[] = [
	{
		label: 'Score',
		signed: true,
		sortable: true,
		filterable: true,
		tooltip:
			'Minus the correlation, times the methylation difference. Below 0 when the unadjusted methylation ' +
			'difference does not go with the correlation',
		value: top => top.score
	},
	{
		label: 'Correlation',
		signed: true,
		sortable: true,
		filterable: true,
		tooltip:
			"Correlation of the region's methylation with what it is linked to, across samples. Below 0 for a " +
			'negative link, above 0 for a positive one',
		value: top => top.rho
	},
	{
		label: 'Methylation difference',
		signed: true,
		sortable: true,
		filterable: true,
		tooltip:
			'Mean methylation of the region in the fifth of the samples with the lowest linked value, as the ' +
			"gene's expression, minus that in the fifth with the highest",
		value: top => top.deltaBeta
	},
	{
		label: 'Linked regions',
		sortable: true,
		filterable: true,
		tooltip: 'Regions whose methylation follows the gene',
		// a region linked to two of the gene's start sites is one region
		value: (_, links) => new Set(links.map(l => `${l.chr}:${l.start}-${l.stop}`)).size
	},
	{ label: 'Strongest region', nowrap: true, filterable: true, value: top => regionText(top) },
	{
		label: 'On a regulatory element',
		filterable: true,
		value: top => (top.ccre === undefined ? '' : top.ccre ? 'yes' : 'no')
	}
]

/* The gray of a header, as a color. style.css makes it with an opacity of 0.7 on the cell, which the tooltip of the
cell's sort and filter button inherits: the first row then shows through the tooltip. */
const HEADER_STYLE = { opacity: '1', color: '#4d4d4d' }

export class LinksGeneTable extends TableBase {
	private onGene: LinksGeneTableOpts['onGene']
	/** the bar over the table, with the download icon and the reset button */
	private bar?: any
	private downloadButton?: any
	private resetButton?: any

	constructor(opts: LinksGeneTableOpts) {
		const columns = getColumns(opts)
		super({
			div: opts.holder,
			columns,
			rows: opts.genes.map(g => columns.map(c => ({ value: c.value(g.links[0], g.links) }))),
			dataTestId: 'sjpp-methylationLinks-table',
			// as wide as its holder: beside the plot, the table has no width to spare
			styles: { maxWidth: '100%', maxHeight: opts.maxHeight, header: HEADER_STYLE }
		})
		this.onGene = opts.onGene
		this.render()
	}

	/* What a column is shows on a hover over its name, not over the whole header cell: over the cell's sort and filter
	button it would show together with the button's own tooltip, one over the other. */
	protected renderHeaderCell(tr: any, column: Column, colIdx: number) {
		const th = super.renderHeaderCell(tr, column, colIdx)
		th.attr('title', null)
		if (column.tooltip) th.select('.sjpp-table-header-label').attr('title', column.tooltip)
		return th
	}

	/* The gene is a button, so that every link is reached from the keyboard too. */
	protected renderCell(tr: any, cell: TableBaseCell, colIdx: number) {
		const td = super.renderCell(tr, cell, colIdx)
		if ((this.columns[colIdx] as Column).signed && typeof cell.value == 'number') td.text(signed(cell.value))
		if (colIdx == 0) {
			td.text('')
			const button = td
				.append('button')
				.attr('type', 'button')
				.attr('class', 'sja_menuoption')
				// at least the 24 px target, whatever the font
				.style('min-block-size', '24px')
				.style('min-inline-size', '24px')
				.text(cell.value ?? '')
				// the row's index in the genes, however the table is sorted or filtered
				.on('click', () => this.onGene(this.getOriginalIndex(tr.datum()), button.node() as HTMLElement))
		}
		return td
	}

	/* ---- the bar over the table: download, reset ---- */

	render(): this {
		super.render()
		// over the table and not beside it, as GRIN2's download is: beside the plot, the table has no width to spare
		this.bar = this.div
			.insert('div', () => this.wrapper.node())
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('gap', '10px')
			.style('padding', '0 5px 5px')
		/* A button of the icon's size. The icon makes a button of the element it is given, with a pointer and a tooltip
		on hover: given the bar, the whole width over the table would be the button. */
		this.downloadButton = this.bar
			.append('button')
			.attr('type', 'button')
			.style('background', 'none')
			.style('border', 'none')
			.style('padding', '0')
			.style('cursor', 'pointer')
			// at least the 24 px target, around a 15 px icon
			.style('min-block-size', '24px')
			.style('min-inline-size', '24px')
		icons['download'](this.downloadButton, {
			width: 15,
			height: 15,
			title: 'Download the table',
			// the rows that pass the filters, in the order shown, with the numbers in full
			handler: () => downloadTable(this.matched, this.columns, `methylation_expression_links_${fileTimeStamp()}.tsv`)
		})
		/* The tooltip opens downward, onto the table's header. The header stays in view with a z-index of 1, which the
		icon gives its button too: the header, coming later, would cover the tooltip. */
		this.downloadButton.style('z-index', 2)

		/* As GRIN2's table: shown once the table is sorted or filtered (render() keeps both). Hidden, it keeps its
		place, so that the table does not move when it shows. */
		this.resetButton = this.bar
			.append('button')
			.attr('type', 'button')
			.attr('class', 'sja_menuoption')
			.attr('data-testid', 'sjpp-table-restore-button')
			.style('padding', '3px')
			.style('visibility', this.resetButtonVisibility())
			.text('Reset table')
			.on('click', () => this.resetTable())
		return this
	}

	remove(): void {
		this.bar?.remove()
		this.bar = undefined
		super.remove()
	}

	/** Back to the rows and the order given: clears the sort and the filters */
	resetTable(): this {
		this.sortState = undefined
		this.filters.clear()
		// text still waiting to be applied would bring a filter back
		this.typedFilter.clear()
		// the button is about to hide: the focus, when it is on it, stays in the bar
		if (document.activeElement === this.resetButton?.node()) this.downloadButton.node().focus()
		this.applyViewChange(() => 'Reset the table: cleared the sort and the filters')
		return this
	}

	protected applyViewChange(message: () => string): void {
		super.applyViewChange(message)
		this.resetButton?.style('visibility', this.resetButtonVisibility())
	}

	private resetButtonVisibility() {
		return this.sortState || this.filters.size ? 'visible' : 'hidden'
	}

	/* ---- accessible name ---- */

	/** Named by a visually hidden caption, not the ariaLabel option: style.css shows any aria-label as a hover tooltip,
	 * which on a table appears wherever the mouse is over it. */
	protected createTable() {
		const table = super.createTable()
		table
			.append('caption')
			.text('Genes with a link between methylation and expression')
			.style('position', 'absolute')
			.style('width', '1px')
			.style('height', '1px')
			.style('overflow', 'hidden')
			.style('clip', 'rect(0 0 0 0)')
			.style('white-space', 'nowrap')
		return table
	}
}

/** a link's region as text: 1-based, as the genome browser shows a position */
export const regionText = (d: MethylationLink) =>
	`${d.chr}:${(d.start + 1).toLocaleString()}-${d.stop.toLocaleString()}`

/** where a link's region lies for its gene, as shown: the dataset's words, with a capital */
export const partText = (genePart: string) => genePart.charAt(0).toUpperCase() + genePart.slice(1)

/** a value with its sign and two decimals. One that rounds to zero prints without a sign, not as -0.00 */
export const signed = (v: number) => {
	const t = Math.abs(v).toFixed(2)
	return Number(t) == 0 ? t : (v > 0 ? '+' : '−') + t
}

/** YYYY-MM-DD_HH-MM-SS in the viewer's own time zone, for the name of a downloaded file: two downloads in a row
 * get two names */
export function fileTimeStamp(d = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0')
	return `${fileDateStamp(d)}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
}
