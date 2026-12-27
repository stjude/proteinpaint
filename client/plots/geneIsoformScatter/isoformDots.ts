import { renderTable } from '#dom'
import { roundValueAuto } from '#shared/roundValue.js'
import type { GeneIsoformScatter, GeneIsoformShares } from '#types'
import { fmtFc, fmtQ } from './view'

export type DotsOpts = {
	/** control, case */
	groups: [string, string]
	/** the dots of an isoform with an FDR below this are dark */
	maxQ: number
	/** of the isoform expression, such as TPM */
	unit: string
	/** shown in bold; '' for none */
	picked: string
	/** of the table, as css; it scrolls beyond */
	maxHeight: string
}

type Isoform = GeneIsoformShares['isoforms'][number]

const DARK = '#333'
const LIGHT = '#c4c4c4'
/** of the dot of the highest median in the table, and of the smallest dot */
const RADIUS = { max: 9, min: 1 }
/** isoforms under this share in both groups, and not tested, are only counted */
const MIN_LISTED_SHARE = 0.01

/** The isoforms of a gene, one row each, the highest expressed first. A dot for each group has its area by the median
 * expression of the isoform there, on one scale for the table, and is dark when the isoform's change is significant */
export function renderIsoformDots(
	holder: any,
	{ isoforms }: GeneIsoformShares,
	data: GeneIsoformScatter,
	opts: DotsOpts
) {
	const indexOf = new Map(data.isoforms.map((id, i) => [id, i]))
	const top = (d: Isoform) => Math.max(d.median1 ?? 0, d.median2 ?? 0)
	const listed = isoforms
		.filter(d => indexOf.has(d.isoform) || Math.max(d.share1 ?? 0, d.share2 ?? 0) >= MIN_LISTED_SHARE)
		.sort((a, b) => top(b) - top(a))
	const max = Math.max(0, ...listed.map(top))
	const isSignificant = (d: Isoform) => data.isoformQ[indexOf.get(d.isoform)!] < opts.maxQ
	const fillDot = (median: 'median1' | 'median2', share: 'share1' | 'share2') => (td: any, i: number) => {
		const d = listed[i]
		drawMedian(td, d[median], d[share], max, isSignificant(d) ? DARK : LIGHT, opts.unit)
	}

	let pickedRow: any
	renderTable({
		div: holder.append('div'),
		columns: [
			{ label: 'Isoform', nowrap: true },
			{ label: opts.groups[0], align: 'center', fillCell: fillDot('median1', 'share1') },
			{ label: opts.groups[1], align: 'center', fillCell: fillDot('median2', 'share2') },
			{ label: 'log2FC', align: 'right', nowrap: true },
			{ label: 'FDR', nowrap: true }
		],
		rows: listed.map(d => {
			const i = indexOf.get(d.isoform)
			const [fc, q] = i == undefined ? ['', 'not tested'] : [fmtFc(data.isoformFc[i]), fmtQ(data.isoformQ[i])]
			return [{ value: d.isoform }, {}, {}, { value: fc }, { value: q }]
		}),
		hoverEffects: (tr, row) => {
			if (row[0].value === opts.picked) pickedRow = tr.style('font-weight', 'bold').node()
		},
		showLines: false,
		maxHeight: opts.maxHeight,
		dataTestId: 'sjpp-geneIsoformScatter-dots'
	})
	if (pickedRow) scrollTo(pickedRow)
	renderKey(holder, max, opts)
	return { numLeft: isoforms.length - listed.length, minShare: MIN_LISTED_SHARE }
}

/** Scrolls the table, and not the page, so that a row below its edge is in the middle */
function scrollTo(tr: HTMLElement) {
	const div = tr.closest('table')!.parentElement!
	const [row, view] = [tr.getBoundingClientRect(), div.getBoundingClientRect()]
	if (row.bottom > view.bottom) div.scrollTop += row.top - view.top - (view.height - row.height) / 2
}

/** a median of 0, or of no sample, has no dot */
function drawMedian(td: any, median: number | null, share: number | null, max: number, color: string, unit: string) {
	if (!median) return td.text(median == null ? '—' : '0')
	const text =
		`Median ${roundValueAuto(median)} ${unit}` +
		(share == null ? '' : `, ${(share * 100).toFixed(1)}% of the mean expression of the gene`)
	drawDot(td, RADIUS.max * Math.sqrt(median / max), color)
		.attr('role', 'img')
		.attr('aria-label', text)
	td.attr('title', text)
}

function drawDot(holder: any, radius: number, color: string) {
	const size = RADIUS.max * 2 + 2
	const svg = holder.append('svg').attr('width', size).attr('height', size).style('vertical-align', 'middle')
	svg
		.append('circle')
		.attr('cx', size / 2)
		.attr('cy', size / 2)
		.attr('r', Math.max(RADIUS.min, radius))
		.attr('fill', color)
	return svg
}

/** the largest dot and one of a quarter of its median, and the two colors */
function renderKey(holder: any, max: number, { unit, maxQ }: DotsOpts) {
	const row = holder
		.append('div')
		.attr('data-testid', 'sjpp-geneIsoformScatter-dotsKey')
		.style('font-size', '0.8em')
		.style('margin-top', '5px')
	const addEntry = (radius: number, color: string, text: string) => {
		const entry = row.append('span').style('margin-right', '10px').style('white-space', 'nowrap')
		drawDot(entry, radius, color)
		entry.append('span').style('margin-left', '3px').text(text)
	}
	if (max) {
		row.append('span').style('margin-right', '5px').text(`Median ${unit}:`)
		for (const part of [1, 0.25]) addEntry(RADIUS.max * Math.sqrt(part), DARK, String(roundValueAuto(max * part)))
	}
	addEntry(5, DARK, `FDR < ${maxQ}`)
	addEntry(5, LIGHT, 'not significant')
}
