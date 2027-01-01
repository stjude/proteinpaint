import { scaleLinear, scaleSqrt } from 'd3-scale'
import { axisTop } from 'd3-axis'
import { interpolateRgb } from 'd3-interpolate'
import { axisstyle } from '#dom/axisstyle'
import { table2col } from '#dom/table2col'
import { roundValueAuto } from '#shared/roundValue.js'
import { flushLeft } from '../plotPanel/flushLeft'

export type EnrichedSet = {
	name: string
	/** normalized enrichment score: above 0 when its genes are higher in the case group. Infinite when beyond what the
	 * permutations can score */
	nes: number
	fdr: number
	pval: number
	/** genes of the set that were analyzed */
	size: number
	/** the leading edge */
	genes: string[]
}

export type DotsOpts = {
	/** control, case, and their colors */
	groups: [string, string]
	colors: [string, string]
	/** a set above this FDR is gray */
	maxFdr: number
	/** of the plot area, in px: its distance from the top of the svg, and its height */
	top: number
	height: number
	tip: any
	/** the leading edge genes of the set under the cursor, none when it leaves */
	onHover: (genes: string[]) => void
	onClick: (set: EnrichedSet) => void
}

/** the width of the axis */
const AREA = 200
/** on both sides of the axis, for a dot at its end and the mark of an infinite score */
const EDGE = 26
const MAX_ROW = 24
const MAX_LABEL = 42
const PAD = 10
const LINE = 16
/** the radius of the dot of the largest set, unless the rows are too low for it, and of the smallest dot */
const MAX_RADIUS = 10
const MIN_RADIUS = 1.5
/** the height of the key of the dot sizes, and of that of the shades */
const SIZE_KEY = 24
const SHADE_KEY = 20
/** the share of the genes of a set in its leading edge that has the full color. It is the same for all analyses, so that
 * their shades compare */
const MAX_SHARE = 0.75
/** how much of the color is in the lightest shade, which is still told from gray */
const MIN_SHADE = 0.2
const GRAY = '#b5b5b5'
/** of the shade over a set that is hovered, or whose enrichment plot is shown */
const SELECTED_OPACITY = 0.08

/** The sets with the lowest FDR, and of the same FDR those with the largest score, ordered by score, the highest first */
export function getTopSets(sets: EnrichedSet[], max: number): EnrichedSet[] {
	// not by a difference, which is NaN of two infinite scores
	const compare = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0)
	return [...sets]
		.sort((a, b) => compare(a.fdr, b.fdr) || compare(Math.abs(b.nes), Math.abs(a.nes)))
		.slice(0, max)
		.sort((a, b) => compare(b.nes, a.nes))
}

/** The names without the prefix that all have, such as HALLMARK_, and with spaces */
export function getLabels(sets: EnrichedSet[], maxLength = MAX_LABEL): string[] {
	const prefix = sets[0]?.name.match(/^[^_]+_/)?.[0]
	const isShared = !!prefix && sets.every(s => s.name.startsWith(prefix))
	return sets.map(s => {
		const label = s.name.slice(isShared ? prefix!.length : 0).replace(/_/g, ' ')
		return label.length > maxLength ? `${label.slice(0, maxLength - 1)}…` : label
	})
}

/** The color of a group, lighter the fewer of the genes of a set are in its leading edge */
export function getShade(color: string, share: number): string {
	return interpolateRgb('#fff', color)(MIN_SHADE + (1 - MIN_SHADE) * Math.min(1, share / MAX_SHARE))
}

/** A dot at the score of each set, in a shade of the color of the group in which its genes are higher, by the share of them
 * in the leading edge. Its area is by the number of genes of the set. Neither is by the p-value, which the score is
 * computed from */
export function drawDots(holder: any, sets: EnrichedSet[], opts: DotsOpts) {
	const { top, height } = opts
	const row = Math.min(MAX_ROW, height / sets.length)
	const plotHeight = row * sets.length
	const svg = holder
		.append('svg')
		.attr('data-testid', 'sjpp-geneSetBars-svg')
		.attr('font-family', 'Arial')
		.attr('height', top + plotHeight + LINE * 2 + SIZE_KEY + SHADE_KEY + PAD)
	const labels = drawLabels(svg, sets, top, row)
	const left = PAD + labels.width + EDGE
	svg.attr('width', left + AREA + EDGE)
	flushLeft(svg, PAD)

	const finite = sets.map(s => Math.abs(s.nes)).filter(Number.isFinite)
	const max = Math.max(1, ...finite)
	const x = scaleLinear().domain([-max, max]).range([0, AREA]).nice().clamp(true)
	const radius = getRadiusScale(sets, row)
	const g = svg.append('g').attr('transform', `translate(${left},${top})`)
	drawAxis(g, x)
	g.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y2', plotHeight).attr('stroke', '#000')
	sets.forEach((s, i) => drawDot(g, s, x, radius(s.size), (i + 0.5) * row, opts))
	drawDirections(g, plotHeight, opts.groups)
	const keys = g.append('g').attr('transform', `translate(0,${plotHeight + LINE * 2 + 4})`)
	drawSizeKey(keys.append('g').attr('transform', `translate(0,${SIZE_KEY / 2})`), radius)
	drawShadeKey(keys.append('g').attr('transform', `translate(0,${SIZE_KEY + SHADE_KEY / 2})`), opts.colors)
	drawHits(svg, sets, left, top, row, opts)
	return svg
}

/** The radius of a dot by the number of genes, which its area is proportional to. Dots of low rows overlap slightly */
function getRadiusScale(sets: EnrichedSet[], row: number) {
	return scaleSqrt()
		.domain([0, Math.max(1, ...sets.map(s => s.size))])
		.range([0, Math.min(MAX_RADIUS, row * 0.6)])
}

/** the names of the sets, and over them that of the axis, beside its numbers */
function drawLabels(svg: any, sets: EnrichedSet[], top: number, row: number) {
	const g = svg.append('g').attr('text-anchor', 'end')
	g.append('text')
		.attr('y', top - 9)
		.attr('font-size', 13)
		.text('Normalized Enrichment Score')
	getLabels(sets).forEach((label, i) =>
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
function drawDot(g: any, s: EnrichedSet, x: any, r: number, y: number, opts: DotsOpts) {
	const cx = x(s.nes)
	const radius = Math.max(MIN_RADIUS, r)
	const isSignificant = s.fdr <= opts.maxFdr
	const color = isSignificant ? opts.colors[s.nes > 0 ? 1 : 0] : GRAY
	g.append('line').attr('x1', x(0)).attr('x2', cx).attr('y1', y).attr('y2', y).attr('stroke', color)
	g.append('circle')
		.attr('cx', cx)
		.attr('cy', y)
		.attr('r', radius)
		.attr('fill', isSignificant ? getShade(color, getShare(s)) : GRAY)
		// in the full color, so that the group of a light dot is seen
		.attr('stroke', color)
	if (Number.isFinite(s.nes)) return
	// at the end of the axis, where its score cannot be read
	g.append('text')
		.attr('x', cx + (s.nes > 0 ? 1 : -1) * (radius + 2))
		.attr('y', y)
		.attr('dominant-baseline', 'central')
		.attr('text-anchor', s.nes > 0 ? 'start' : 'end')
		.attr('font-size', 12)
		.text('∞')
}

function getShare(s: EnrichedSet): number {
	return s.size ? s.genes.length / s.size : 0
}

/** over the first set, as the highest scores are there */
function drawAxis(g: any, x: any) {
	axisstyle({ axis: g.append('g').call(axisTop(x).ticks(5)), color: 'black', showline: true })
}

function drawDirections(g: any, y: number, [control, group2]: [string, string]) {
	const lines = [`→ higher in ${group2}`, `← higher in ${control}`]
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
function drawSizeKey(g: any, radius: ReturnType<typeof getRadiusScale>) {
	g.attr('data-testid', 'sjpp-geneSetBars-sizes')
	const [, max] = radius.domain()
	const ticks = scaleLinear()
		.domain([0, max])
		.ticks(3)
		.filter(n => n >= 1 && Number.isInteger(n))
	const sizes = ticks.length > 1 ? [ticks[0], ticks[ticks.length - 1]] : [max]
	const text = (x: number, label: string) =>
		g.append('text').attr('x', x).attr('font-size', 12).attr('dominant-baseline', 'central').text(label)
	text(0, 'Genes in set:')
	sizes.forEach((n, i) => {
		const cx = 90 + i * 58
		const r = Math.max(MIN_RADIUS, radius(n))
		g.append('circle').attr('cx', cx).attr('r', r).attr('fill', '#777')
		text(cx + r + 3, n.toLocaleString())
	})
}

/** the shades of both groups, in steps that look continuous: a gradient needs an id that is unique in the page */
function drawShadeKey(g: any, colors: [string, string]) {
	g.attr('data-testid', 'sjpp-geneSetBars-shades')
	const text = (x: number, label: string) =>
		g.append('text').attr('x', x).attr('font-size', 12).attr('dominant-baseline', 'central').text(label)
	text(0, 'In leading edge:')
	text(92, '0%')
	const [start, width, steps, barHeight] = [113, 50, 25, 6]
	colors.forEach((color, row) => {
		for (let i = 0; i < steps; i++)
			g.append('rect')
				.attr('x', start + (i * width) / steps)
				.attr('y', (row - 1) * barHeight)
				.attr('width', width / steps)
				.attr('height', barHeight)
				.attr('shape-rendering', 'crispEdges')
				.attr('fill', getShade(color, (i / (steps - 1)) * MAX_SHARE))
	})
	text(start + width + 4, `≥${MAX_SHARE * 100}%`)
}

/** Marks the row of the set whose enrichment plot is shown, or none */
export function selectSet(holder: any, name?: string) {
	holder.selectAll('[data-testid="sjpp-geneSetBars-hit"]').each(function (this: SVGRectElement) {
		const isSelected = this.getAttribute('aria-label') === name
		this.setAttribute('aria-pressed', String(isSelected))
		this.setAttribute('fill-opacity', String(isSelected ? SELECTED_OPACITY : 0))
	})
}

/** over the label and the dot of each set: its tooltip, and its enrichment plot by click or keyboard */
function drawHits(svg: any, sets: EnrichedSet[], left: number, top: number, row: number, opts: DotsOpts) {
	sets.forEach((s, i) => {
		const hit = svg
			.append('rect')
			.attr('data-testid', 'sjpp-geneSetBars-hit')
			.attr('x', 0)
			.attr('y', top + i * row)
			.attr('width', left + AREA + EDGE)
			.attr('height', row)
			.attr('fill', '#000')
			.attr('fill-opacity', 0)
			.attr('role', 'button')
			.attr('tabindex', 0)
			.attr('aria-label', s.name)
			.attr('aria-pressed', 'false')
			.style('cursor', 'pointer')
		const enter = () => {
			hit.attr('fill-opacity', SELECTED_OPACITY)
			opts.onHover(s.genes)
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
				renderTooltip(opts.tip.d, s)
			})
			.on('mouseleave', leave)
			.on('focus', enter)
			.on('blur', leave)
			.on('click', () => opts.onClick(s))
			.on('keydown', (event: KeyboardEvent) => {
				if (event.key != 'Enter' && event.key != ' ') return
				event.preventDefault()
				opts.onClick(s)
			})
	})
}

function renderTooltip(holder: any, s: EnrichedSet) {
	const table = table2col({ holder: holder.append('table') })
	const nes = Number.isFinite(s.nes) ? roundValueAuto(s.nes) : s.nes > 0 ? '∞' : '−∞'
	for (const [label, value] of [
		['Gene set', s.name],
		['Normalized enrichment score', nes],
		['FDR', roundValueAuto(s.fdr)],
		['P value', roundValueAuto(s.pval)],
		['Genes', `${s.size}, ${s.genes.length} in the leading edge (${Math.round(getShare(s) * 100)}%)`]
	]) {
		const [td1, td2] = table.addRow()
		td1.text(label)
		td2.text(value)
	}
}
