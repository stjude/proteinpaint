import { scaleLinear, scaleSqrt } from 'd3-scale'
import { axisTop } from 'd3-axis'
import { axisstyle } from '#dom/axisstyle'
import { table2col } from '#dom/table2col'
import { flushLeft } from '../plotPanel/flushLeft'

/** A gene set with its dot */
export type DotRow = {
	/** tells the rows apart, and names the row for a screen reader */
	id: string
	label: string
	/** of the axis, which has zero in its middle. Infinite when it cannot be told */
	x: number
	/** the number of genes that the area of the dot is by */
	size: number
	fill: string
	stroke: string
	/** marked in the volcano while the row is hovered */
	genes: string[]
	tooltip: [string, string | number][]
}

export type DotRowsOpts = {
	/** the start of the test ids */
	testid: string
	axisTitle: string
	/** the two sides of zero, positive first */
	directions: [string, string]
	/** what the area of a dot is, in its key */
	sizeLabel: string
	formatTick?: (value: number) => string
	/** another key, under that of the sizes */
	drawKey?: (g: any) => void
	/** of the plot area, in px: its distance from the top of the svg, and its height */
	top: number
	height: number
	tip: any
	/** the genes of the row under the cursor, none when it leaves */
	onHover: (genes: string[]) => void
	onClick: (index: number) => void
}

/** the width of the axis */
const AREA = 200
/** on both sides of the axis, for a dot at its end and the mark of an infinite value */
const EDGE = 26
const MAX_ROW = 24
const MAX_LABEL = 42
const PAD = 10
const LINE = 16
/** the radius of the dot of the largest set, unless the rows are too low for it, and of the smallest dot */
const MAX_RADIUS = 10
const MIN_RADIUS = 1.5
/** the height of the key of the dot sizes, and of the other key */
const SIZE_KEY = 24
const OTHER_KEY = 20
/** of the shade over a row that is hovered or selected */
const SELECTED_OPACITY = 0.08

/** The names without the prefix that all have, such as HALLMARK_, and with spaces */
export function getLabels(sets: { name: string }[], maxLength = MAX_LABEL): string[] {
	const prefix = sets[0]?.name.match(/^[^_]+_/)?.[0]
	const isShared = !!prefix && sets.every(s => s.name.startsWith(prefix))
	return sets.map(s => {
		const label = s.name.slice(isShared ? prefix!.length : 0).replace(/_/g, ' ')
		return label.length > maxLength ? `${label.slice(0, maxLength - 1)}…` : label
	})
}

/** A row for each gene set: its name, and a dot on an axis that the rows share */
export function drawDotRows(holder: any, rows: DotRow[], opts: DotRowsOpts) {
	const { top, height } = opts
	const row = Math.min(MAX_ROW, height / rows.length)
	const plotHeight = row * rows.length
	const svg = holder
		.append('svg')
		.attr('data-testid', `${opts.testid}-svg`)
		.attr('font-family', 'Arial')
		.attr('height', top + plotHeight + LINE * 2 + SIZE_KEY + (opts.drawKey ? OTHER_KEY : 0) + PAD)
	const labels = drawLabels(svg, rows, opts.axisTitle, top, row)
	const left = PAD + labels.width + EDGE
	svg.attr('width', left + AREA + EDGE)
	flushLeft(svg, PAD)

	const finite = rows.map(r => Math.abs(r.x)).filter(Number.isFinite)
	const max = Math.max(1, ...finite)
	const x = scaleLinear().domain([-max, max]).range([0, AREA]).nice().clamp(true)
	const radius = getRadiusScale(rows, row)
	const g = svg.append('g').attr('transform', `translate(${left},${top})`)
	drawAxis(g, x, opts.formatTick)
	g.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y2', plotHeight).attr('stroke', '#000')
	rows.forEach((r, i) => drawDot(g, r, x, radius(r.size), (i + 0.5) * row))
	drawDirections(g, plotHeight, opts.directions)
	const keys = g.append('g').attr('transform', `translate(0,${plotHeight + LINE * 2 + 4})`)
	drawSizeKey(keys.append('g').attr('transform', `translate(0,${SIZE_KEY / 2})`), radius, opts)
	opts.drawKey?.(keys.append('g').attr('transform', `translate(0,${SIZE_KEY + OTHER_KEY / 2})`))
	drawHits(svg, rows, left, top, row, opts)
	return svg
}

/** Shades the row with this id, or none */
export function selectRow(holder: any, testid: string, id?: string) {
	holder.selectAll(`[data-testid="${testid}-hit"]`).each(function (this: SVGRectElement) {
		const isSelected = this.getAttribute('aria-label') === id
		this.setAttribute('aria-pressed', String(isSelected))
		this.setAttribute('fill-opacity', String(isSelected ? SELECTED_OPACITY : 0))
	})
}

/** The radius of a dot by the number of genes, which its area is proportional to. Dots of low rows overlap slightly */
function getRadiusScale(rows: DotRow[], row: number) {
	return scaleSqrt()
		.domain([0, Math.max(1, ...rows.map(r => r.size))])
		.range([0, Math.min(MAX_RADIUS, row * 0.6)])
}

/** the names of the sets, and over them that of the axis, beside its numbers */
function drawLabels(svg: any, rows: DotRow[], axisTitle: string, top: number, row: number) {
	const g = svg.append('g').attr('text-anchor', 'end')
	g.append('text')
		.attr('y', top - 9)
		.attr('font-size', 13)
		.text(axisTitle)
	rows.forEach(({ label }, i) =>
		g
			.append('text')
			.attr('y', top + (i + 0.5) * row)
			.attr('dominant-baseline', 'central')
			.attr('font-size', Math.min(12, row * 0.75))
			.text(label)
	)
	const width = Math.max(
		...g
			.selectAll('text')
			.nodes()
			.map((n: SVGTextElement) => n.getComputedTextLength())
	)
	g.selectAll('text').attr('x', PAD + width)
	return { width }
}

/** with a thin line from zero, by which its direction and its row are read */
function drawDot(g: any, r: DotRow, x: any, rowRadius: number, y: number) {
	const cx = x(r.x)
	const radius = Math.max(MIN_RADIUS, rowRadius)
	g.append('line').attr('x1', x(0)).attr('x2', cx).attr('y1', y).attr('y2', y).attr('stroke', r.stroke)
	g.append('circle').attr('cx', cx).attr('cy', y).attr('r', radius).attr('fill', r.fill).attr('stroke', r.stroke)
	if (Number.isFinite(r.x)) return
	// at the end of the axis, where its value cannot be read
	g.append('text')
		.attr('x', cx + (r.x > 0 ? 1 : -1) * (radius + 2))
		.attr('y', y)
		.attr('dominant-baseline', 'central')
		.attr('text-anchor', r.x > 0 ? 'start' : 'end')
		.attr('font-size', 12)
		.text('∞')
}

/** over the first set, as the highest values are there */
function drawAxis(g: any, x: any, formatTick?: (value: number) => string) {
	const axis = axisTop(x).ticks(5)
	if (formatTick) axis.tickFormat(v => formatTick(Number(v)))
	axisstyle({ axis: g.append('g').call(axis), color: 'black', showline: true })
}

function drawDirections(g: any, y: number, [positive, negative]: [string, string]) {
	const lines = [`→ ${positive}`, `← ${negative}`]
	lines.forEach((text, i) =>
		// ends at the right edge, so that a long name of a group runs under the labels of the sets
		g
			.append('text')
			.attr('x', AREA)
			.attr('y', y + (i + 1) * LINE)
			.attr('text-anchor', 'end')
			.attr('font-size', 13)
			.text(text)
	)
}

/** the dots of a small and of a large set, with round numbers of genes */
function drawSizeKey(g: any, radius: ReturnType<typeof getRadiusScale>, opts: DotRowsOpts) {
	g.attr('data-testid', `${opts.testid}-sizes`)
	const [, max] = radius.domain()
	const ticks = scaleLinear()
		.domain([0, max])
		.ticks(3)
		.filter(n => n >= 1 && Number.isInteger(n))
	const sizes = ticks.length > 1 ? [ticks[0], ticks[ticks.length - 1]] : [max]
	const text = (x: number, label: string) =>
		g.append('text').attr('x', x).attr('font-size', 12).attr('dominant-baseline', 'central').text(label)
	text(0, opts.sizeLabel)
	sizes.forEach((n, i) => {
		const cx = 90 + i * 58
		const r = Math.max(MIN_RADIUS, radius(n))
		g.append('circle').attr('cx', cx).attr('r', r).attr('fill', '#777')
		text(cx + r + 3, n.toLocaleString())
	})
}

/** over the label and the dot of each set: its tooltip, and what a click or the keyboard does */
function drawHits(svg: any, rows: DotRow[], left: number, top: number, row: number, opts: DotRowsOpts) {
	rows.forEach((r, i) => {
		const hit = svg
			.append('rect')
			.attr('data-testid', `${opts.testid}-hit`)
			.attr('x', 0)
			.attr('y', top + i * row)
			.attr('width', left + AREA + EDGE)
			.attr('height', row)
			.attr('fill', '#000')
			.attr('fill-opacity', 0)
			.attr('role', 'button')
			.attr('tabindex', 0)
			.attr('aria-label', r.id)
			.attr('aria-pressed', 'false')
			.style('cursor', 'pointer')
		const enter = () => {
			hit.attr('fill-opacity', SELECTED_OPACITY)
			opts.onHover(r.genes)
		}
		const leave = () => {
			hit.attr('fill-opacity', hit.attr('aria-pressed') == 'true' ? SELECTED_OPACITY : 0)
			opts.tip.hide()
			opts.onHover([])
		}
		hit
			.on('mouseenter', () => {
				enter()
				// beside the plot, so that it does not cover the dots
				const box = hit.node().getBoundingClientRect()
				opts.tip.clear().show(box.right, box.top)
				renderTooltip(opts.tip.d, r.tooltip)
			})
			.on('mouseleave', leave)
			.on('focus', enter)
			.on('blur', leave)
			.on('click', () => opts.onClick(i))
			.on('keydown', (event: KeyboardEvent) => {
				if (event.key != 'Enter' && event.key != ' ') return
				event.preventDefault()
				opts.onClick(i)
			})
	})
}

function renderTooltip(holder: any, lines: DotRow['tooltip']) {
	const table = table2col({ holder: holder.append('table') })
	for (const [label, value] of lines) {
		const [td1, td2] = table.addRow()
		td1.text(label)
		td2.text(value)
	}
}
