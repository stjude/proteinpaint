import { scaleLinear } from 'd3-scale'
import { axisBottom } from 'd3-axis'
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

export type BarsOpts = {
	title: string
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

const BAR_AREA = 200
const MAX_ROW = 24
const MAX_LABEL = 42
const PAD = 10
const LINE = 16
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

/** A bar for the score of each set, to the side and in the color of the group in which its genes are higher */
export function drawBars(holder: any, sets: EnrichedSet[], opts: BarsOpts) {
	const { top, height } = opts
	const row = Math.min(MAX_ROW, height / sets.length)
	const bottom = top + row * sets.length
	const svg = holder
		.append('svg')
		.attr('data-testid', 'sjpp-geneSetBars-svg')
		.attr('font-family', 'Arial')
		.attr('height', bottom + 85)
	const labels = drawLabels(svg, sets, top, row)
	const left = labels.width + PAD * 2
	svg.attr('width', left + BAR_AREA + PAD * 2)
	flushLeft(svg, PAD)
	svg
		.append('text')
		.attr('x', PAD)
		.attr('y', top - PAD)
		.attr('font-size', 14)
		.text(opts.title)

	const finite = sets.map(s => Math.abs(s.nes)).filter(Number.isFinite)
	const max = Math.max(1, ...finite)
	const x = scaleLinear().domain([-max, max]).range([0, BAR_AREA]).nice().clamp(true)
	const g = svg.append('g').attr('transform', `translate(${left},${top})`)
	sets.forEach((s, i) => drawBar(g, s, x, i * row, row, opts))
	g.append('line')
		.attr('x1', x(0))
		.attr('x2', x(0))
		.attr('y2', bottom - top)
		.attr('stroke', '#000')
	drawAxis(g, x, bottom - top, opts.groups)
	drawHits(svg, sets, left, top, row, opts)
	return svg
}

function drawLabels(svg: any, sets: EnrichedSet[], top: number, row: number) {
	const g = svg.append('g')
	getLabels(sets).forEach((label, i) =>
		g
			.append('text')
			.attr('y', top + (i + 0.5) * row)
			.attr('dominant-baseline', 'central')
			.attr('text-anchor', 'end')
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

function drawBar(g: any, s: EnrichedSet, x: any, y: number, row: number, opts: BarsOpts) {
	const [start, end] = [x(0), x(s.nes)]
	const gap = Math.min(3, row * 0.15)
	g.append('rect')
		.attr('x', Math.min(start, end))
		.attr('y', y + gap)
		.attr('width', Math.abs(end - start))
		.attr('height', row - 2 * gap)
		.attr('fill', s.fdr <= opts.maxFdr ? opts.colors[s.nes > 0 ? 1 : 0] : GRAY)
		.attr('fill-opacity', 0.75)
	if (Number.isFinite(s.nes)) return
	// at the edge of the axis, without a length to read
	g.append('text')
		.attr('x', end + (s.nes > 0 ? -4 : 4))
		.attr('y', y + row / 2)
		.attr('dominant-baseline', 'central')
		.attr('text-anchor', s.nes > 0 ? 'end' : 'start')
		.attr('font-size', 12)
		.attr('fill', '#fff')
		.text('∞')
}

function drawAxis(g: any, x: any, y: number, [control, group2]: [string, string]) {
	axisstyle({
		axis: g.append('g').attr('transform', `translate(0,${y})`).call(axisBottom(x).ticks(5)),
		color: 'black',
		showline: true
	})
	const lines = ['Normalized enrichment score', `→ higher in ${group2}`, `← higher in ${control}`]
	lines.forEach((text, i) =>
		// ends at the right edge, so that a long name of a group runs under the labels of the sets
		g
			.append('text')
			.attr('x', BAR_AREA)
			.attr('y', y + 40 + i * LINE)
			.attr('text-anchor', 'end')
			.attr('font-size', 13)
			.text(text)
	)
}

/** Marks the bar of the set whose enrichment plot is shown, or none */
export function selectBar(holder: any, name?: string) {
	holder.selectAll('[data-testid="sjpp-geneSetBars-hit"]').each(function (this: SVGRectElement) {
		const isSelected = this.getAttribute('aria-label') === name
		this.setAttribute('aria-pressed', String(isSelected))
		this.setAttribute('fill-opacity', String(isSelected ? SELECTED_OPACITY : 0))
	})
}

/** over the label and the bar of each set: its tooltip, and its enrichment plot by click or keyboard */
function drawHits(svg: any, sets: EnrichedSet[], left: number, top: number, row: number, opts: BarsOpts) {
	sets.forEach((s, i) => {
		const hit = svg
			.append('rect')
			.attr('data-testid', 'sjpp-geneSetBars-hit')
			.attr('x', 0)
			.attr('y', top + i * row)
			.attr('width', left + BAR_AREA + PAD)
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
				// beside the plot, so that it does not cover the bars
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
		['Genes', `${s.size}, ${s.genes.length} in the leading edge`]
	]) {
		const [td1, td2] = table.addRow()
		td1.text(label)
		td2.text(value)
	}
}
