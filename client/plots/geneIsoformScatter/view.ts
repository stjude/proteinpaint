import { scaleLinear, scaleSqrt } from 'd3-scale'
import { axisBottom, axisLeft } from 'd3-axis'
import { table2col } from '#dom/table2col'
import { DataPointInteractions } from '#dom/dataPointInteractions'
import { axisstyle } from '#dom/axisstyle'
import type { GeneIsoformScatter } from '#types'
import { axisTitleLines } from '../methylationStarburst/view'
import { AXIS_TITLE_HEIGHT, flushLeft } from '../plotPanel/flushLeft'
import { drawGeneName, LINKED_COLOR } from '../volcano/geneLink'

/** minShareChange: |log2 fold change of the isoform − that of its gene|. maxQ: of the adjusted p-values */
export type Cutoffs = { minShareChange: number; maxQ: number }

/** How an isoform's change relates to that of its gene */
export type Relation = 'shifted' | 'geneFlat' | 'opposite' | 'follows'

/* The three colors pass the color vision deficiency and contrast checks on white for every pair. In the order of the
legend, and drawn in reverse, so that the gray points are under the others. */
export const relations: { key: Relation; label: string; color: string }[] = [
	{ key: 'opposite', label: 'Opposite direction to its gene', color: '#4a3aa7' },
	{ key: 'geneFlat', label: 'Share changed, gene not significant', color: '#d95926' },
	{ key: 'shifted', label: 'Share changed, gene significant too', color: '#2a78d6' },
	{ key: 'follows', label: 'Follows its gene, or below cutoffs', color: '#b5b5b5' }
]
const colorOf = Object.fromEntries(relations.map(r => [r.key, r.color])) as Record<Relation, string>

/** The log2 change of the isoform's share of its gene's reads: the reads of the gene are the sum of its isoforms' */
export function shareChange(data: GeneIsoformScatter, i: number) {
	return data.isoformFc[i] - data.geneFc[i]
}

/** An isoform stands out when its own change is significant and differs from its gene's by the cutoff */
export function classify(data: GeneIsoformScatter, i: number, c: Cutoffs): Relation {
	if (!(data.isoformQ[i] < c.maxQ) || Math.abs(shareChange(data, i)) < c.minShareChange) return 'follows'
	if (!(data.geneQ[i] < c.maxQ)) return 'geneFlat'
	return data.isoformFc[i] * data.geneFc[i] < 0 ? 'opposite' : 'shifted'
}

/** a value that rounds to zero prints without a sign, not as -0.00 */
export function fmtFc(v: number) {
	const t = Math.abs(v).toFixed(2)
	return Number(t) == 0 ? t : (v > 0 ? '+' : '−') + t
}

export function fmtQ(q: number) {
	return q < 1e-4 ? q.toExponential(1) : q.toPrecision(2)
}

/** the points that stand out, the largest change of share first */
export function getStandouts(data: GeneIsoformScatter, c: Cutoffs): { i: number; relation: Relation }[] {
	const size = (i: number) => Math.abs(shareChange(data, i))
	return data.isoforms
		.map((_, i) => ({ i, relation: classify(data, i, c) }))
		.filter(d => d.relation != 'follows')
		.sort((a, b) => size(b.i) - size(a.i))
}

type Point = { i: number; x: number; y: number; r: number }

export type ScatterOpts = {
	cutoffs: Cutoffs
	/** control, case */
	groups: [string, string]
	/** of the plot area, in px: its width and height, and its distance from the top of the svg */
	size: number
	top: number
	tip: any
	/** renders the menu of a picked point */
	renderPicked: (i: number, holder: any) => void
	/** the genes under the cursor, none when it leaves them */
	onHover: (genes: string[]) => void
	/** a clicked point */
	onPick: (i: number) => void
}

const MARGIN = { left: 100, bottom: 100, right: 30 }
const AXIS_OFFSET = 20
const LINE = 16
const TITLE_LINE = 20
/** the radius of a dot of FDR 1, and of one with the lowest FDR */
const RADIUS = [0.7, 5]
/** a circle around a dot stays visible around the smallest */
const MIN_RING = 4.5
/** the height of the key of the dot sizes */
const SIZE_KEY = 24

/** The fold change of each isoform against its gene's, on two axes of the same scale, so that an isoform that follows its
 * gene is on the diagonal. The area of a dot is by the FDR of the isoform. Returns the svg, the number of points beyond the axes, the functions that mark the isoforms of
 * genes, and destroy() for the click menus, to call before drawing again. */
export function drawScatter(holder: any, data: GeneIsoformScatter, opts: ScatterOpts) {
	const { cutoffs, groups, size, top } = opts
	const relation = data.isoforms.map((_, i) => classify(data, i, cutoffs))
	const svg = holder
		.append('svg')
		.attr('data-testid', 'sjpp-geneIsoformScatter-svg')
		.attr('width', MARGIN.left + size + MARGIN.right)
		.attr('height', top + size + MARGIN.bottom + LINE * (relations.length + 1) + SIZE_KEY)
	const g = svg.append('g').attr('transform', `translate(${MARGIN.left},${top})`)

	const max = axisLimit(data, relation)
	const x = scaleLinear().domain([-max, max]).range([0, size]).nice().clamp(true)
	const y = x.copy().range([size, 0])
	const radius = getRadiusScale(data.isoformQ)
	const points: Point[] = relation.map((_, i) => ({
		i,
		x: x(data.geneFc[i]),
		y: y(data.isoformFc[i]),
		r: radius(significance(data.isoformQ[i]))
	}))

	drawGuides(g, x, y, cutoffs.minShareChange)
	drawDots(g, points, relation, size)
	const pinLayer = g.append('g').attr('data-testid', 'sjpp-geneIsoformScatter-rings')
	const linkLayer = g.append('g').attr('data-testid', 'sjpp-geneIsoformScatter-linked')
	flushLeft(svg, MARGIN.left + drawAxes(g, x, y, groups, size))
	const legend = svg.append('g').attr('transform', `translate(${MARGIN.left},${top + size + MARGIN.bottom})`)
	drawLegend(legend.append('g'), relation)
	drawSizeKey(legend.append('g').attr('transform', `translate(0,${LINE * relations.length + SIZE_KEY / 2})`), radius)

	const interactions = attachInteractions(g, data, points, opts)
	const pointsOf = new Map<string, Point[]>()
	for (const p of points) {
		const of = pointsOf.get(data.genes[p.i])
		if (of) of.push(p)
		else pointsOf.set(data.genes[p.i], [p])
	}
	const [, edge] = x.domain()
	const beyond = relation.filter(
		(_, i) => Math.max(Math.abs(data.geneFc[i]), Math.abs(data.isoformFc[i])) > edge
	).length
	return {
		svg,
		beyond,
		/** marks the isoforms of the genes that are hovered in another plot */
		hover: (genes: string[]) =>
			drawLinked(
				linkLayer,
				genes.flatMap(gene => pointsOf.get(gene) || [])
			),
		/** rings and names the isoforms of a gene, one of them thicker, until called again */
		pin: (gene?: string, isoform?: string) => {
			pinLayer.selectAll('*').remove()
			const of = gene && pointsOf.get(gene)
			if (of) drawRings(pinLayer, gene, of, p => data.isoforms[p.i] == isoform)
		},
		/** fits the menu of a click in the window again, after its content has changed */
		placeMenu: () => {
			const menu = interactions.clickMenu
			if (menu.d.style('display') != 'none') menu.show2(menu.prevX, menu.prevY)
		},
		destroy: () => interactions.destroy()
	}
}

/** The end of both axes: every isoform that stands out is inside, and 99.9% of the others, as a few extreme fold changes
 * of isoforms with few reads would squash the rest. A point beyond is drawn at the edge, and its tooltip has its values. */
export function axisLimit(data: GeneIsoformScatter, relation: Relation[]) {
	const extent = relation.map((_, i) => Math.max(Math.abs(data.geneFc[i]), Math.abs(data.isoformFc[i])))
	const others = extent.filter((_, i) => relation[i] == 'follows').sort((a, b) => a - b)
	const most = others[Math.ceil(others.length * 0.999) - 1] || 0
	return extent.reduce((m, v, i) => (relation[i] == 'follows' ? m : Math.max(m, v)), most) * 1.05 || 1
}

/** −log10 of an adjusted p-value */
function significance(q: number) {
	return -Math.log10(q)
}

/** The radius of a dot by −log10 of the FDR, which its area is proportional to. The 0.1% lowest FDRs have the same size,
 * as a few of them would make all others tiny, and dots are not large when no FDR is low. */
export function getRadiusScale(isoformQ: number[]) {
	const sorted = isoformQ
		.map(significance)
		.filter(Number.isFinite)
		.sort((a, b) => a - b)
	const most = sorted[Math.ceil(sorted.length * 0.999) - 1] || 0
	const scale = scaleSqrt()
		.domain([0, Math.max(3, Math.ceil(most))])
		.range([0, RADIUS[1]])
		.clamp(true)
	return Object.assign((v: number) => Math.max(RADIUS[0], scale(v)), { max: scale.domain()[1] })
}

/** the zero lines, the diagonal, and dashed lines at the share cutoff on both sides of it, clipped to the plot */
function drawGuides(g: any, x: any, y: any, minShareChange: number) {
	const [lo, hi] = x.domain()
	const line = (x1: number, y1: number, x2: number, y2: number, dash?: string) =>
		g
			.append('line')
			.attr('x1', x(x1))
			.attr('y1', y(y1))
			.attr('x2', x(x2))
			.attr('y2', y(y2))
			.attr('stroke', dash ? '#999' : '#ccc')
			.attr('stroke-dasharray', dash || null)
	line(lo, 0, hi, 0)
	line(0, lo, 0, hi)
	line(lo, lo, hi, hi)
	const d = Math.min(minShareChange, hi - lo)
	line(lo, lo + d, hi - d, hi, '4,3')
	line(lo + d, lo, hi, hi - d, '4,3')
}

/** tens of thousands of points, so on a canvas that the svg shows as an image */
function drawDots(g: any, points: Point[], relation: Relation[], size: number) {
	// a large dot does not hide a small one of its color
	const bySize = [...points].sort((a, b) => b.r - a.r)
	const dpr = Math.max(window.devicePixelRatio || 1, 2)
	const canvas = document.createElement('canvas')
	canvas.width = size * dpr
	canvas.height = size * dpr
	const ctx = canvas.getContext('2d')!
	ctx.scale(dpr, dpr)
	ctx.strokeStyle = 'white'
	ctx.lineWidth = 0.5
	for (const { key } of [...relations].reverse()) {
		ctx.globalAlpha = key == 'follows' ? 0.4 : 0.9
		ctx.fillStyle = colorOf[key]
		for (const p of bySize) {
			if (relation[p.i] != key) continue
			ctx.beginPath()
			ctx.arc(p.x, p.y, p.r, 0, 2 * Math.PI)
			ctx.fill()
			// separates the dots that overlap
			if (key != 'follows') ctx.stroke()
		}
	}
	g.append('image').attr('width', size).attr('height', size).attr('href', canvas.toDataURL())
}

/** a ring on each isoform of the gene, which all have its x position, and its name above the highest */
function drawRings(g: any, gene: string, points: Point[], isThick: (p: Point) => boolean) {
	for (const p of points)
		g.append('circle')
			.attr('cx', p.x)
			.attr('cy', p.y)
			.attr('r', Math.max(MIN_RING, p.r + 1))
			.attr('fill', 'none')
			.attr('stroke', '#000')
			.attr('stroke-width', isThick(p) ? 2.5 : 1)
	const top = points.reduce((a, b) => (b.y < a.y ? b : a))
	drawGeneName(g, gene, top.x, top.y - top.r - 7)
}

function drawLinked(g: any, points: Point[]) {
	g.selectAll('*').remove()
	for (const p of points)
		g.append('circle')
			.attr('cx', p.x)
			.attr('cy', p.y)
			.attr('r', Math.max(4, p.r))
			.attr('fill', LINKED_COLOR)
			.attr('stroke', '#000')
}

/** returns the left edge of the title of the y axis */
function drawAxes(g: any, x: any, y: any, groups: [string, string], size: number): number {
	for (const [axis, at] of [
		[axisBottom(x).ticks(7), `translate(0,${size + AXIS_OFFSET})`],
		[axisLeft(y).ticks(7), `translate(${-AXIS_OFFSET},0)`]
	] as const)
		axisstyle({ axis: g.append('g').attr('transform', at).call(axis), color: 'black', showline: true })
	const title = (what: string, at: (extraLines: number) => string) => {
		const text = g.append('text').attr('text-anchor', 'middle')
		const lines = axisTitleLines(text, `${what} log2(fold-change, ${groups[1]} / ${groups[0]})`, size)
		const extraLines = (lines.length - 1) * TITLE_LINE
		text.attr('transform', at(extraLines))
		lines.forEach((line, i) =>
			text
				.append('tspan')
				.attr('x', 0)
				.attr('dy', i ? TITLE_LINE : 0)
				.text(line)
		)
		return extraLines
	}
	title('Gene', () => `translate(${size / 2},${size + AXIS_OFFSET + 42})`)
	// rotated, a second line is nearer the axis, so the first is moved out by it
	const yTitle = -AXIS_OFFSET - 40
	const extraLines = title('Isoform', extra => `translate(${yTitle - extra},${size / 2}) rotate(-90)`)
	return yTitle - extraLines - AXIS_TITLE_HEIGHT
}

/** each relation with its number of isoforms */
function drawLegend(g: any, relation: Relation[]) {
	g.attr('data-testid', 'sjpp-geneIsoformScatter-legend')
	relations.forEach(({ key, label, color }, i) => {
		const row = g.append('g').attr('transform', `translate(0,${i * LINE + 8})`)
		row.append('circle').attr('cx', 4).attr('cy', -4).attr('r', 4).attr('fill', color)
		const n = relation.filter(r => r == key).length
		row.append('text').attr('x', 14).attr('font-size', 12).text(`${label} (${n.toLocaleString()})`)
	})
}

/** the dot of an isoform at the usual cutoff, of the largest size, and of one between them */
function drawSizeKey(g: any, radius: ReturnType<typeof getRadiusScale>) {
	g.attr('data-testid', 'sjpp-geneIsoformScatter-sizes')
	g.append('text').attr('font-size', 12).attr('dominant-baseline', 'central').text('Dot area, isoform FDR:')
	const middle = Math.round(radius.max / 2.5)
	const entries = [
		{ value: significance(0.05), label: '0.05' },
		...(middle > 1 ? [{ value: middle, label: `1e-${middle}` }] : []),
		{ value: radius.max, label: `≤1e-${radius.max}` }
	]
	entries.forEach(({ value, label }, i) => {
		const entry = g.append('g').attr('transform', `translate(${145 + i * 65},0)`)
		entry.append('circle').attr('r', radius(value)).attr('fill', '#777')
		entry.append('text').attr('x', 9).attr('font-size', 12).attr('dominant-baseline', 'central').text(label)
	})
}

function attachInteractions(g: any, data: GeneIsoformScatter, points: Point[], opts: ScatterOpts) {
	const hoverLayer = g.append('g').style('pointer-events', 'none')
	const cover = g
		.append('rect')
		.attr('data-testid', 'sjpp-geneIsoformScatter-hit')
		.attr('width', opts.size)
		.attr('height', opts.size)
		.attr('fill', 'transparent')
		.style('pointer-events', 'all')
		.style('cursor', 'default')
	const info = (p: Point, holder: any) => {
		const table = table2col({ holder })
		table.addRow('Isoform', data.isoforms[p.i])
		table.addRow('Gene', data.genes[p.i])
		table.addRow('Isoform log2 fold change', `${fmtFc(data.isoformFc[p.i])} (FDR ${fmtQ(data.isoformQ[p.i])})`)
		table.addRow('Gene log2 fold change', `${fmtFc(data.geneFc[p.i])} (FDR ${fmtQ(data.geneQ[p.i])})`)
		table.addRow('Isoform − gene', fmtFc(shareChange(data, p.i)))
	}
	const interactions = new DataPointInteractions<Point>({
		cover,
		hoverLayer,
		hoverTip: opts.tip,
		points,
		getX: p => p.x,
		getY: p => p.y,
		hitRadius: 5,
		toHoverSpec: p => ({
			path: `M${p.r + 1},0 A${p.r + 1},${p.r + 1} 0 1,1 ${-p.r - 1},0 A${p.r + 1},${p.r + 1} 0 1,1 ${p.r + 1},0 Z`,
			transform: `translate(${p.x},${p.y})`,
			strokeWidth: 1
		}),
		itemNoun: 'isoform',
		// thousands of isoforms without a change are at the center
		maxMenuRows: 100,
		onHover: pts => opts.onHover([...new Set(pts.map(p => data.genes[p.i]))]),
		onPick: p => opts.onPick(p.i),
		renderSingleHoverTooltip: info,
		buildMultiHitTableData: pts => ({
			columns: ['Gene', 'Isoform', 'Isoform log2FC', 'Gene log2FC', 'Isoform FDR'].map(label => ({ label })),
			rows: pts.map(({ i }) =>
				[data.genes[i], data.isoforms[i], fmtFc(data.isoformFc[i]), fmtFc(data.geneFc[i]), fmtQ(data.isoformQ[i])].map(
					value => ({ value })
				)
			)
		}),
		getActions: () => [],
		renderSingleHitInfo: (p, holder) => opts.renderPicked(p.i, holder),
		getRowKey: p => String(p.i)
	})
	interactions.attach()
	return interactions
}
