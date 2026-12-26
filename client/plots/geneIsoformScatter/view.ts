import { scaleLinear } from 'd3-scale'
import { axisBottom, axisLeft } from 'd3-axis'
import { table2col } from '#dom/table2col'
import { DataPointInteractions } from '#dom/dataPointInteractions'
import { axisstyle } from '#dom/axisstyle'
import type { ActionMenuItem } from '#dom/dataPointClickMenu'
import type { GeneIsoformScatter } from '#types'
import { axisTitleLines } from '../methylationStarburst/view'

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

type Point = { i: number; x: number; y: number; r: number }

const SIZE = 420
const MARGIN = { top: 30, left: 100, bottom: 100, right: 30 }
const AXIS_OFFSET = 20
const LINE = 16
const TITLE_LINE = 20

/** The fold change of each isoform against its gene's, on two axes of the same scale, so that an isoform that follows its
 * gene is on the diagonal. The isoforms of `gene` are ringed. Returns the svg, the number of points beyond the axes, and
 * destroy() for the click menus, to call before drawing again. */
export function drawScatter(
	holder: any,
	data: GeneIsoformScatter,
	cutoffs: Cutoffs,
	/** control, case */
	groups: [string, string],
	tip: any,
	getActions: (i: number) => ActionMenuItem[],
	gene?: string
) {
	const relation = data.isoforms.map((_, i) => classify(data, i, cutoffs))
	const svg = holder
		.append('svg')
		.attr('data-testid', 'sjpp-geneIsoformScatter-svg')
		.attr('width', MARGIN.left + SIZE + MARGIN.right)
		.attr('height', MARGIN.top + SIZE + MARGIN.bottom + LINE * (relations.length + 1))
	const g = svg.append('g').attr('transform', `translate(${MARGIN.left},${MARGIN.top})`)

	const max = axisLimit(data, relation)
	const x = scaleLinear().domain([-max, max]).range([0, SIZE]).nice().clamp(true)
	const y = x.copy().range([SIZE, 0])
	const radius = (r: Relation) => (r == 'follows' ? 1.5 : 2.5)
	const points: Point[] = relation.map((r, i) => ({ i, x: x(data.geneFc[i]), y: y(data.isoformFc[i]), r: radius(r) }))

	drawGuides(g, x, y, cutoffs.minShareChange)
	drawDots(g, points, relation)
	if (gene) drawRings(g, data, points, gene)
	drawAxes(g, x, y, groups)
	drawLegend(
		svg.append('g').attr('transform', `translate(${MARGIN.left},${MARGIN.top + SIZE + MARGIN.bottom})`),
		relation
	)

	const interactions = attachInteractions(g, data, points, tip, getActions)
	const [, edge] = x.domain()
	const beyond = relation.filter(
		(_, i) => Math.max(Math.abs(data.geneFc[i]), Math.abs(data.isoformFc[i])) > edge
	).length
	return { svg, beyond, destroy: () => interactions.destroy() }
}

/** The end of both axes: every isoform that stands out is inside, and 99.9% of the others, as a few extreme fold changes
 * of isoforms with few reads would squash the rest. A point beyond is drawn at the edge, and its tooltip has its values. */
export function axisLimit(data: GeneIsoformScatter, relation: Relation[]) {
	const extent = relation.map((_, i) => Math.max(Math.abs(data.geneFc[i]), Math.abs(data.isoformFc[i])))
	const others = extent.filter((_, i) => relation[i] == 'follows').sort((a, b) => a - b)
	const most = others[Math.ceil(others.length * 0.999) - 1] || 0
	return extent.reduce((m, v, i) => (relation[i] == 'follows' ? m : Math.max(m, v)), most) * 1.05 || 1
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
function drawDots(g: any, points: Point[], relation: Relation[]) {
	const dpr = Math.max(window.devicePixelRatio || 1, 2)
	const canvas = document.createElement('canvas')
	canvas.width = SIZE * dpr
	canvas.height = SIZE * dpr
	const ctx = canvas.getContext('2d')!
	ctx.scale(dpr, dpr)
	for (const { key } of [...relations].reverse()) {
		ctx.globalAlpha = key == 'follows' ? 0.4 : 0.9
		ctx.fillStyle = colorOf[key]
		for (const p of points) {
			if (relation[p.i] != key) continue
			ctx.beginPath()
			ctx.arc(p.x, p.y, p.r, 0, 2 * Math.PI)
			ctx.fill()
		}
	}
	g.append('image').attr('width', SIZE).attr('height', SIZE).attr('href', canvas.toDataURL())
}

/** a ring on each isoform of the gene, which all have its x position, and its name above the highest */
function drawRings(g: any, data: GeneIsoformScatter, points: Point[], gene: string) {
	const of = points.filter(p => data.genes[p.i] == gene)
	if (!of.length) return
	const rings = g.append('g').attr('data-testid', 'sjpp-geneIsoformScatter-rings')
	for (const p of of)
		rings.append('circle').attr('cx', p.x).attr('cy', p.y).attr('r', 4.5).attr('fill', 'none').attr('stroke', '#000')
	const top = of.reduce((a, b) => (b.y < a.y ? b : a))
	rings
		.append('text')
		.attr('x', top.x)
		.attr('y', top.y - 9)
		.attr('text-anchor', 'middle')
		.attr('font-size', 12)
		.attr('font-style', 'italic')
		// a halo, so the name reads over the dots it sits on
		.attr('stroke', 'white')
		.attr('stroke-width', 3)
		.attr('stroke-linejoin', 'round')
		.attr('paint-order', 'stroke')
		.text(gene)
}

function drawAxes(g: any, x: any, y: any, groups: [string, string]) {
	for (const [axis, at] of [
		[axisBottom(x).ticks(7), `translate(0,${SIZE + AXIS_OFFSET})`],
		[axisLeft(y).ticks(7), `translate(${-AXIS_OFFSET},0)`]
	] as const)
		axisstyle({ axis: g.append('g').attr('transform', at).call(axis), color: 'black', showline: true })
	const title = (what: string, at: (lines: number) => string) => {
		const text = g.append('text').attr('text-anchor', 'middle')
		const lines = axisTitleLines(text, `${what} log2(fold-change, ${groups[1]} / ${groups[0]})`, SIZE)
		text.attr('transform', at(lines.length))
		lines.forEach((line, i) =>
			text
				.append('tspan')
				.attr('x', 0)
				.attr('dy', i ? TITLE_LINE : 0)
				.text(line)
		)
	}
	title('Gene', () => `translate(${SIZE / 2},${SIZE + AXIS_OFFSET + 42})`)
	// rotated, a second line is nearer the axis, so the first is moved out by it
	title('Isoform', n => `translate(${-AXIS_OFFSET - 40 - (n - 1) * TITLE_LINE},${SIZE / 2}) rotate(-90)`)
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

function attachInteractions(
	g: any,
	data: GeneIsoformScatter,
	points: Point[],
	tip: any,
	getActions: (i: number) => ActionMenuItem[]
) {
	const hoverLayer = g.append('g').style('pointer-events', 'none')
	const cover = g
		.append('rect')
		.attr('data-testid', 'sjpp-geneIsoformScatter-hit')
		.attr('width', SIZE)
		.attr('height', SIZE)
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
		hoverTip: tip,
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
		renderSingleHoverTooltip: info,
		buildMultiHitTableData: pts => ({
			columns: ['Gene', 'Isoform', 'Isoform log2FC', 'Gene log2FC', 'Isoform FDR'].map(label => ({ label })),
			rows: pts.map(({ i }) =>
				[data.genes[i], data.isoforms[i], fmtFc(data.isoformFc[i]), fmtFc(data.geneFc[i]), fmtQ(data.isoformQ[i])].map(
					value => ({ value })
				)
			)
		}),
		getActions: p => getActions(p.i),
		renderSingleHitInfo: info,
		getRowKey: p => String(p.i)
	})
	interactions.attach()
	return interactions
}
