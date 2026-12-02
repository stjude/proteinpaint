import type { Selection } from 'd3-selection'
import { exoncolor } from '#shared/common.js'
import { font } from '../src/client'

/*
diagram of a mutually exclusive exon (mxe) event of a junction, shown in the click menu of the junction track

an event has two or more paths. Each path is one exon and the two junctions joining it to its flanking exons:
	{ type:'mxe', gene, paths:[ { isoforms:[], elements:[ junction, exon, junction ], current? } ] }
- elements are in genomic order, the exon between its two junctions
- the junction element without coordinates is the junction the event is of ("clicked" below); it is in the
  path flagged current
- a junction may be in more than one path, and so may the clicked junction, then with coordinates

The paths are drawn on a shared x axis. The paths of an event can differ in more than the exon: the exons can
overlap, and a flanking exon can end at a different position. To show these as they are, x is by genomic position
rather than by exon number, but not to scale: see gapWidth()
- an event of two paths whose exons are apart, between flanks on either side of both, is drawn in one row: the
  junctions of the current path point up and those of the other path point down
- any other event is drawn with a row per path, the current path first

The style is that of the exon skipping diagram (src/spliceevent.exonskip.diagram.js): the exon of the current path
and the flanks are filled boxes, and the exon of another path is a hollow one, as a skipped exon is there; the
clicked junction is in the color of junction B, and the other junctions are black. An exon is numbered in its box.
The event does not have the numbers: they are from the gene models of the isoforms, see setExonNumbers()

getMxeLayout() computes the positions and has no DOM; renderMxeDiagram() draws them
*/

export type MxeJunctionElement = { type: 'junction'; start?: number; stop?: number; strand?: string }
export type MxeExonElement = { type: 'exon'; start: number; stop: number }
export type MxePath = {
	isoforms: string[]
	elements: [MxeJunctionElement, MxeExonElement, MxeJunctionElement]
	current?: boolean
}
export type MxeEvent = { type: 'mxe'; gene: string; paths: MxePath[] }

/** the junction the event is of */
export type ClickedJunction = {
	chr: string
	start: number
	stop: number
	strand: string
	medianReadCount?: number
}

/** x1 < x2, as drawn */
type Span = { x1: number; x2: number }
export type LayoutJunction = Span & { start: number; stop: number; strand: string; isClicked: boolean }
export type LayoutRow = {
	isoforms: string[]
	isCurrent: boolean
	exon: Span & { start: number; stop: number }
	/** as drawn, left to right */
	junctions: [LayoutJunction, LayoutJunction]
	/** the ends of the two flanking exons, of which only the end at the junction is known; left to right */
	flanks: [Span, Span]
}
export type MxeLayout = {
	chr: string
	rows: LayoutRow[]
	width: number
	/** drawn right to left of the genome, for 5' to be on the left of a junction on the reverse strand */
	reversed: boolean
	/** the two rows are drawn as one, the junctions of the second pointing down */
	singleRow: boolean
	/** each junction of the paths other than the clicked one, once */
	others: { start: number; stop: number; strand: string }[]
}

/** the box of an exon whose number is to be shown */
export type ExonBox = {
	/** the first isoform of the path of the box: an exon is numbered as in it */
	isoform: string
	/** the exon of the path */
	exon: { start: number; stop: number }
	/** 0: the box is of the exon; -1 and 1: of the flank on the left and on the right of the genome */
	flank: -1 | 0 | 1
	text: SVGTextElement
}

export type MxeDiagram = {
	svg: Selection<SVGSVGElement, unknown, any, any>
	/** k: junctionKey() of a junction of layout.others, v: the <text> of its read count, one per row it is in */
	countTexts: Map<string, SVGTextElement[]>
	/** to give to setExonNumbers() with the gene models */
	exonBoxes: ExonBox[]
}

/** a gene model, as from the genelookup route: its exons are in the order of the transcript */
export type GeneModel = { isoform: string; strand: string; exon: [number, number][] }

// sizes and colors are those of the exon skipping diagram
const clickedColor = '#99004d' // of junction B there, see showEventdiagram_skipalt_fetchreadcount()
const junctionColor = 'black'
const flankWidth = 40
const fontsize = 14
const countHeight = fontsize
const junctionHeight = 20
const exonHeight = 20
const rowPad = 10
const rowHeight = countHeight + junctionHeight + exonHeight + rowPad
// of the single row: the junctions and read counts of the other path are below the exons
const singleRowHeight = countHeight + junctionHeight + exonHeight + junctionHeight + countHeight
const xpad = 10
const ypad = 10
const labelPad = 8
const labelFontsize = 12
const countPlaceholder = '...'

/** identifies a junction in a request of read counts, see fetchReadcount4junctionAbyjunctionBsamples() */
export function junctionKey(j: { start: number; stop: number; strand: string }) {
	return `${j.start}.${j.stop}.${j.strand}`
}

/* the events of a junction, with those merged that differ only in the isoforms of their paths: such events are of
isoforms that differ elsewhere in the gene, and would show the same diagram. A merged event has the isoforms of
all. A junction is identified by its strand as well as its position, so events of the same positions that differ
in the strand of a junction are not merged: their read counts are of different junctions. An event not of the
shape above is kept as is, for getMxeLayout() to refuse */
export function mergeMxeEvents(events: MxeEvent[]): MxeEvent[] {
	// of a path: whether it is current, and the position of each of its elements, with the strand of a junction
	const pathKey = (p: MxePath) =>
		JSON.stringify([!!p.current, p.elements.map(e => [e.type, e.start, e.stop, 'strand' in e ? e.strand : null])])
	const merged = new Map<string, MxeEvent>()
	for (const [i, event] of events.entries()) {
		let key: string
		try {
			key = [event.gene, ...event.paths.map(pathKey).sort()].join(' ')
		} catch (_) {
			merged.set(String(i), event)
			continue
		}
		const into = merged.get(key)
		if (!into) {
			merged.set(key, structuredClone(event))
			continue
		}
		for (const p of event.paths) {
			const path = into.paths.find(i => pathKey(i) == pathKey(p))!
			path.isoforms = [...new Set([...(path.isoforms || []), ...(p.isoforms || [])])]
		}
	}
	return [...merged.values()]
}

/* the positions of the rows of an event, the current path first. Throws on an event not of the shape above */
export function getMxeLayout(event: MxeEvent, clicked: ClickedJunction): MxeLayout {
	const paths = resolvePaths(event, clicked)
	const x = makeScale(paths)
	const width = x.width + flankWidth * 2
	const reversed = clicked.strand == '-'
	// from a genomic boundary to x, with room for the flank on the left
	const toX = (pos: number) => (reversed ? width - flankWidth - x.get(pos) : flankWidth + x.get(pos))
	const span = (a: number, b: number): Span => {
		const [x1, x2] = [toX(a), toX(b)]
		return x1 < x2 ? { x1, x2 } : { x1: x2, x2: x1 }
	}

	const others = new Map<string, { start: number; stop: number; strand: string }>()
	const rows = paths.map(p => {
		const junctions = p.junctions.map(j => {
			if (!j.isClicked) others.set(junctionKey(j), { start: j.start, stop: j.stop, strand: j.strand })
			// a junction is from the last base of an exon to the first of the next
			return { ...j, ...span(j.start + 1, j.stop) }
		}) as [LayoutJunction, LayoutJunction]
		const [left, right] = p.junctions
		// a flank is on the outer side of its junction
		const flanks = [
			{ x1: toX(left.start + 1) - (reversed ? 0 : flankWidth), x2: toX(left.start + 1) + (reversed ? flankWidth : 0) },
			{ x1: toX(right.stop) - (reversed ? flankWidth : 0), x2: toX(right.stop) + (reversed ? 0 : flankWidth) }
		] as [Span, Span]
		if (reversed) {
			junctions.reverse()
			flanks.reverse()
		}
		return {
			isoforms: p.isoforms,
			isCurrent: p.isCurrent,
			exon: { start: p.exon.start, stop: p.exon.stop, ...span(p.exon.start, p.exon.stop) },
			junctions,
			flanks
		}
	})
	// stable: the paths keep their order after the current one
	rows.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))
	return { chr: clicked.chr, rows, width, reversed, singleRow: isSingleRow(paths), others: [...others.values()] }
}

/* draws the event in holder. The read count of the clicked junction is shown; that of each other junction is a
placeholder returned in countTexts, and the number of each exon is blank and returned in exonBoxes, both to be
filled in by the caller */
export function renderMxeDiagram(
	layout: MxeLayout,
	clicked: ClickedJunction,
	holder: Selection<any, any, any, any>
): MxeDiagram {
	const svg = holder
		.append('svg')
		.attr('data-testid', 'sjpp-junction-mxe-diagram')
		.style('display', 'block') as Selection<SVGSVGElement, unknown, any, any>
	const g = svg.append('g').attr('transform', `translate(${xpad},${ypad})`)

	const diagram: MxeDiagram = { svg, countTexts: new Map(), exonBoxes: [] }
	const self = { layout, clicked, diagram }
	let labelWidth = 0
	let height = 0
	if (layout.singleRow) {
		const rowG = g.append('g')
		const [current, other] = layout.rows
		const exonMid = countHeight + junctionHeight + exonHeight / 2
		// the other path first, for the boxes and numbers of the current path to be over its flanks
		renderPath(rowG, other, self, { down: true, flankNumbers: flanksApart(current, other) })
		renderPath(rowG, current, self, { down: false, flankNumbers: [true, true] })
		labelWidth = Math.max(
			renderPathLabel(rowG, current, layout, exonMid - labelFontsize * 0.7),
			renderPathLabel(rowG, other, layout, exonMid + labelFontsize * 0.7)
		)
		height = singleRowHeight
	} else {
		for (const [i, row] of layout.rows.entries()) {
			const rowG = g.append('g').attr('transform', `translate(0,${i * rowHeight})`)
			renderPath(rowG, row, self, { down: false, flankNumbers: [true, true] })
			const w = renderPathLabel(rowG, row, layout, countHeight + junctionHeight + exonHeight / 2)
			labelWidth = Math.max(labelWidth, w)
		}
		height = layout.rows.length * rowHeight - rowPad
	}

	svg.attr('width', xpad + layout.width + labelPad + Math.ceil(labelWidth) + xpad).attr('height', ypad + height + ypad)
	return diagram
}

/* shows the number of each exon of a diagram, as in the first isoform of its path: 'e2' for the second exon of the
transcript. A box is left blank when its isoform is not among the gene models, or its exon is not one of the isoform */
export function setExonNumbers(exonBoxes: ExonBox[], gms: GeneModel[]) {
	for (const box of exonBoxes) {
		const gm = gms.find(i => i.isoform == box.isoform)
		if (!Array.isArray(gm?.exon)) continue
		const idx = gm.exon.findIndex(e => e[0] == box.exon.start && e[1] == box.exon.stop)
		if (idx == -1) continue
		// exons are in the order of the transcript: the flank on the left of the genome is the next one on the reverse strand
		const number = idx + 1 + (gm.strand == '-' ? -box.flank : box.flank)
		if (number < 1 || number > gm.exon.length) continue
		box.text.textContent = 'e' + number
	}
}

///////////////// layout helpers

type ResolvedJunction = { start: number; stop: number; strand: string; isClicked: boolean }
type ResolvedPath = {
	isoforms: string[]
	isCurrent: boolean
	exon: { start: number; stop: number }
	junctions: [ResolvedJunction, ResolvedJunction]
}

/* validates the event, and gives the clicked junction its coordinates wherever it is in the paths */
function resolvePaths(event: MxeEvent, clicked: ClickedJunction): ResolvedPath[] {
	if (!Array.isArray(event?.paths) || event.paths.length < 2) throw new Error('mxe event: paths[] of 2 or more missing')
	const flagged = event.paths.some(p => p?.current)
	return event.paths.map(p => {
		const el = p?.elements
		if (!Array.isArray(el) || el.length != 3) throw new Error('mxe event: a path needs 3 elements')
		const [j1, exon, j2] = el
		if (j1?.type != 'junction' || exon?.type != 'exon' || j2?.type != 'junction')
			throw new Error('mxe event: the elements of a path are not junction, exon, junction')
		if (!Number.isInteger(exon.start) || !Number.isInteger(exon.stop) || exon.start >= exon.stop)
			throw new Error('mxe event: invalid exon position')
		const junctions = [j1, j2].map(j => {
			// no coordinates: it is the clicked junction
			if (j.start == undefined && j.stop == undefined)
				return { start: clicked.start, stop: clicked.stop, strand: clicked.strand, isClicked: true }
			if (!Number.isInteger(j.start) || !Number.isInteger(j.stop) || j.start! >= j.stop!)
				throw new Error('mxe event: invalid junction position')
			/* the clicked junction, by its position. A junction is identified by its strand too: an element of a known
			strand is the clicked junction only on that strand, while one of unknown strand at its position is it */
			const stranded = j.strand == '+' || j.strand == '-'
			const isClicked = j.start == clicked.start && j.stop == clicked.stop && (!stranded || j.strand == clicked.strand)
			// a junction of unknown strand is requested as such, as the strand is part of what identifies it
			return { start: j.start!, stop: j.stop!, strand: isClicked ? clicked.strand : j.strand || '?', isClicked }
		}) as [ResolvedJunction, ResolvedJunction]
		if (junctions[0].start >= exon.start || junctions[1].stop <= exon.stop - 1)
			throw new Error('mxe event: the exon of a path is not between its junctions')
		return {
			isoforms: Array.isArray(p.isoforms) ? p.isoforms : [],
			// when no path is flagged, the one of the junction without coordinates
			isCurrent: flagged ? !!p.current : j1.start == undefined || j2.start == undefined,
			exon: { start: exon.start, stop: exon.stop },
			junctions
		}
	})
}

/* two paths can be in one row when their exons do not overlap, and each flank is on the outer side of both exons.
Otherwise the boxes of one path would be over those of the other: of overlapping exons, or of a path whose flank
is the exon of the other */
function isSingleRow(paths: ResolvedPath[]): boolean {
	if (paths.length != 2) return false
	const [a, b] = paths
	if (Math.min(a.exon.stop, b.exon.stop) > Math.max(a.exon.start, b.exon.start)) return false
	const start = Math.min(a.exon.start, b.exon.start)
	const stop = Math.max(a.exon.stop, b.exon.stop)
	return paths.every(p => p.junctions[0].start + 1 <= start && p.junctions[1].stop >= stop)
}

/* x of each boundary of the paths: the ends of each exon and of each junction, where an exon ends or begins.
Boundaries are in genomic order, and a gap between two is as wide as gapWidth() of its length */
function makeScale(paths: ResolvedPath[]) {
	const boundaries = new Set<number>()
	for (const p of paths) {
		boundaries.add(p.exon.start).add(p.exon.stop)
		for (const j of p.junctions) boundaries.add(j.start + 1).add(j.stop)
	}
	const sorted = [...boundaries].sort((a, b) => a - b)
	const pos2x = new Map<number, number>()
	let x = 0
	for (const [i, pos] of sorted.entries()) {
		if (i > 0) x += gapWidth(pos - sorted[i - 1])
		pos2x.set(pos, x)
	}
	return { width: x, get: (pos: number) => pos2x.get(pos)! }
}

/* width of a stretch of bp between two boundaries. An intron of 20 kb and a 4 bp shift of a splice site are both
in an event, so the width grows with the log of the length: every gap is wide enough to see, and a longer one is
wider */
export function gapWidth(bp: number) {
	return Math.round(14 + 8 * Math.log10(Math.max(1, bp)))
}

///////////////// render helpers

type G = Selection<SVGGElement, unknown, any, any>

type Self = { layout: MxeLayout; clicked: ClickedJunction; diagram: MxeDiagram }

/* in the single row, whether the flank of the other path, on the left and on the right, is apart from that of the
current path: then it is numbered too. Otherwise the two are drawn as one box, with the number of the current path */
function flanksApart(current: LayoutRow, other: LayoutRow): [boolean, boolean] {
	return [0, 1].map(i => other.flanks[i].x2 <= current.flanks[i].x1 || other.flanks[i].x1 >= current.flanks[i].x2) as [
		boolean,
		boolean
	]
}

/* the exon of a path, its two flanks and its two junctions. down: the junctions and their read counts are below
the exons rather than above. flankNumbers: whether the flank on the left and on the right gets a number */
function renderPath(g: G, row: LayoutRow, self: Self, opts: { down: boolean; flankNumbers: [boolean, boolean] }) {
	const { layout, clicked, diagram } = self
	const exonY = countHeight + junctionHeight
	const isoform = row.isoforms[0]
	/* a box and the <text> of its number. filled: else hollow, on a white background. flank: 0 for the exon, else
	-1/1 for the flank on the left/right as drawn */
	const box = (s: Span, filled: boolean, flank: -1 | 0 | 1, numbered: boolean) => {
		const rect = g
			.append('rect')
			.attr('x', s.x1)
			.attr('y', exonY)
			.attr('width', s.x2 - s.x1)
			.attr('height', exonHeight)
			.attr('fill', filled ? exoncolor : 'white')
			.attr('stroke', filled ? 'none' : exoncolor)
			.attr('shape-rendering', 'crispEdges')
		if (!numbered || !isoform) return rect
		const text = g
			.append('text')
			.attr('data-testid', 'sjpp-junction-mxe-exonnumber')
			.attr('x', (s.x1 + s.x2) / 2)
			.attr('y', exonY + exonHeight / 2)
			.attr('text-anchor', 'middle')
			.attr('dominant-baseline', 'central')
			.attr('font-size', fontsize)
			.attr('fill', filled ? 'white' : exoncolor)
			.attr('pointer-events', 'none')
		diagram.exonBoxes.push({
			isoform,
			exon: { start: row.exon.start, stop: row.exon.stop },
			// as drawn to as on the genome
			flank: (layout.reversed && flank ? -flank : flank) as -1 | 0 | 1,
			text: text.node()!
		})
		return rect
	}

	box(row.flanks[0], true, -1, opts.flankNumbers[0])
	box(row.flanks[1], true, 1, opts.flankNumbers[1])
	// the exon of a path other than the current one is hollow
	box(row.exon, row.isCurrent, 0, true)
		.attr('data-testid', 'sjpp-junction-mxe-exon')
		.append('title')
		.text(`Exon ${layout.chr}:${row.exon.start + 1}-${row.exon.stop}`)

	// the junctions are from the top of the exons up, or from their bottom down
	const baseY = opts.down ? exonY + exonHeight : exonY
	const tipY = opts.down ? baseY + junctionHeight : countHeight
	for (const j of row.junctions) {
		const mid = (j.x1 + j.x2) / 2
		g.append('path')
			.attr('d', `M${j.x1},${baseY}L${mid},${tipY}L${j.x2},${baseY}`)
			.attr('fill', 'none')
			.attr('stroke', j.isClicked ? clickedColor : junctionColor)
			.append('title')
			.text(`Junction ${layout.chr}:${j.start + 1}-${j.stop + 1}${j.isClicked ? ', this junction' : ''}`)
		const text = g
			.append('text')
			.text(j.isClicked ? clicked.medianReadCount ?? '?' : countPlaceholder)
			.attr('data-testid', 'sjpp-junction-mxe-count')
			.attr('x', mid)
			.attr('y', opts.down ? tipY + 2 : tipY - 2)
			.attr('dominant-baseline', opts.down ? 'hanging' : 'auto')
			.attr('text-anchor', 'middle')
			.attr('font-size', fontsize)
			.attr('font-family', font)
			.attr('fill', j.isClicked ? clickedColor : junctionColor)
		if (j.isClicked) continue
		const key = junctionKey(j)
		if (!diagram.countTexts.has(key)) diagram.countTexts.set(key, [])
		diagram.countTexts.get(key)!.push(text.node()!)
	}
}

/* the isoforms of a path, on the right of the diagram at y. Returns the width of the label */
function renderPathLabel(g: G, row: LayoutRow, layout: MxeLayout, y: number): number {
	const more = row.isoforms.length - 1
	const label = (row.isoforms[0] || '') + (more > 0 ? ` +${more} more` : '')
	const text = g
		.append('text')
		.text(label)
		.attr('data-testid', 'sjpp-junction-mxe-label')
		.attr('x', layout.width + labelPad)
		.attr('y', y)
		.attr('dominant-baseline', 'central')
		.attr('font-size', labelFontsize)
		.attr('font-family', font)
	if (more > 0) text.append('title').text(row.isoforms.join(', '))
	// 0 when the diagram is not displayed, then estimate from the number of characters
	return text.node()!.getBBox?.().width || label.length * labelFontsize * 0.55
}
