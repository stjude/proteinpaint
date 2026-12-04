import { chordDirected, ribbonArrow } from 'd3-chord'
import { arc as d3arc } from 'd3-shape'
import { lab } from 'd3-color'
import type { LRGroup, LRSampleGroup, LRSampleRow, SingleCellLRSampleData } from '#types'

/*********************************************************************
 * Chord of the ligand-receptor cell-cell communication of one sample
 * (termdbConfig.queries.singleCell.LR, route termdb/singleCell/LR).
 *
 * The model functions turn the result of a sample into the groups and the
 * sender -> receiver pairs to draw; drawChord() draws them. Both are used
 * by the plot (LRChord.ts) and by the tile face of sample view.
 *
 * Cell groups have two levels: a lineage-level group, and for some lineages
 * its subtypes. The method was not run on a pair of a lineage that has
 * subtypes with a subtype, so the chord shows either the lineage-level
 * groups, or the subtypes in place of the lineages that have them.
 *********************************************************************/

export type ChordLevel = 'lineage' | 'subtype'
/** what the width of a ribbon stands for: the number of significant interactions of the pair, or the sum of their
 * probabilities */
export type ChordMeasure = 'count' | 'weight'

/** a cell group drawn as an arc */
export type ChordGroup = {
	name: string
	label: string
	color: string
	/** number of cells of the group in the sample */
	cells: number
	/** the lineage of a subtype */
	parent?: string
}

/** the significant interactions from a sender to a receiver */
export type ChordPair = {
	source: string
	target: string
	/** number of interactions */
	count: number
	/** sum of their probabilities */
	weight: number
	rows: LRSampleRow[]
}

/** colors of the lineage-level groups without a color in the dataset, by their position among the lineage-level
 * groups. Eight hues in an order in which neighbors stay apart under color vision deficiency; a dataset with more
 * lineage-level groups sets their colors, or the ones past the eighth are gray: arcs are labeled by name */
export const LINEAGE_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const EXTRA_LINEAGE_COLOR = '#8c8c8c'
/** lightness range (CIELAB L*) over the subtypes of a lineage, around the color of the lineage */
const SUBTYPE_LIGHTNESS_RANGE = 30

/** the color of every group of the dataset. A color follows its group: it does not depend on which groups a
 * sample has. A subtype without a color in the dataset has the hue of its lineage, lighter or darker */
export function getGroupColors(dsGroups: LRGroup[]): Map<string, string> {
	const colors = new Map<string, string>()
	const lineages = dsGroups.filter(g => !g.parent)
	for (const [i, g] of lineages.entries()) colors.set(g.name, g.color || LINEAGE_COLORS[i] || EXTRA_LINEAGE_COLOR)
	for (const lineage of lineages) {
		const subtypes = dsGroups.filter(g => g.parent == lineage.name)
		for (const [i, g] of subtypes.entries()) {
			if (g.color) {
				colors.set(g.name, g.color)
				continue
			}
			const c = lab(colors.get(lineage.name)!)
			// evenly from lighter to darker, the middle one at the lightness of the lineage
			const step = subtypes.length > 1 ? i / (subtypes.length - 1) - 0.5 : 0
			c.l = Math.max(30, Math.min(85, c.l - step * SUBTYPE_LIGHTNESS_RANGE))
			colors.set(g.name, c.formatHex())
		}
	}
	return colors
}

/** the groups of a sample to draw at a level, in the order of the dataset.
 * - lineage: the lineage-level groups
 * - subtype: the subtypes in place of the lineages that have subtypes in the dataset. Such a lineage without a
 *   subtype analysed in the sample is left out and returned in `leftOut`: it has no values with the subtypes of
 *   the other lineages
 * A group of the sample that the dataset does not list is drawn last */
export function getChordGroups(
	sampleGroups: LRSampleGroup[],
	dsGroups: LRGroup[],
	level: ChordLevel
): { groups: ChordGroup[]; leftOut: string[] } {
	const colors = getGroupColors(dsGroups)
	const inSample = new Map(sampleGroups.map(g => [g.name, g]))
	const known = new Set(dsGroups.map(g => g.name))
	// the hierarchy of the dataset, with the groups that only the sample has
	const all: LRGroup[] = [...dsGroups, ...sampleGroups.filter(g => !known.has(g.name))]
	const toGroup = (g: LRGroup): ChordGroup => ({
		name: g.name,
		label: g.label || g.name,
		color: colors.get(g.name) || EXTRA_LINEAGE_COLOR,
		cells: inSample.get(g.name)!.cells,
		...(g.parent ? { parent: g.parent } : {})
	})
	const groups: ChordGroup[] = []
	const leftOut: string[] = []
	for (const lineage of all.filter(g => !g.parent)) {
		if (!inSample.has(lineage.name)) continue
		const subtypes = all.filter(g => g.parent == lineage.name)
		if (level == 'lineage' || !subtypes.length) {
			groups.push(toGroup(lineage))
			continue
		}
		const present = subtypes.filter(g => inSample.has(g.name))
		if (present.length) groups.push(...present.map(toGroup))
		else leftOut.push(lineage.label || lineage.name)
	}
	return { groups, leftOut }
}

/** the sender -> receiver pairs among the groups, of the interactions that pass the filter; a pair without an
 * interaction is not returned. pathway and annotation: '' for any */
export function getChordPairs(
	data: SingleCellLRSampleData,
	groups: ChordGroup[],
	filter: { pathway?: string; annotation?: string } = {}
): ChordPair[] {
	const names = new Set(groups.map(g => g.name))
	const pairs = new Map<string, ChordPair>()
	for (const r of data.rows) {
		if (!names.has(r.source) || !names.has(r.target)) continue
		const interaction = data.interactions[r.interaction]
		if (filter.pathway && interaction?.pathway != filter.pathway) continue
		if (filter.annotation && interaction?.annotation != filter.annotation) continue
		// a tab cannot be in a name read from a tsv file
		const key = r.source + '\t' + r.target
		let pair = pairs.get(key)
		if (!pair) pairs.set(key, (pair = { source: r.source, target: r.target, count: 0, weight: 0, rows: [] }))
		pair.count++
		pair.weight += r.prob
		pair.rows.push(r)
	}
	return [...pairs.values()]
}

/** the pathways and the annotations (kinds of signaling) of the entries among the groups, sorted, for the filter
 * options */
export function getFilterOptions(data: SingleCellLRSampleData, groups: ChordGroup[]) {
	const names = new Set(groups.map(g => g.name))
	const pathways = new Set<string>()
	const annotations = new Set<string>()
	for (const r of data.rows) {
		if (!names.has(r.source) || !names.has(r.target)) continue
		const interaction = data.interactions[r.interaction]
		if (interaction?.pathway) pathways.add(interaction.pathway)
		if (interaction?.annotation) annotations.add(interaction.annotation)
	}
	const sorted = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b))
	return { pathways: sorted(pathways), annotations: sorted(annotations) }
}

/** square matrix for d3 chordDirected(): [i][j] is the measure from groups[i] to groups[j] */
export function getChordMatrix(groups: ChordGroup[], pairs: ChordPair[], measure: ChordMeasure): number[][] {
	const index = new Map(groups.map((g, i) => [g.name, i]))
	const matrix = groups.map(() => groups.map(() => 0))
	for (const p of pairs) {
		const i = index.get(p.source)
		const j = index.get(p.target)
		if (i === undefined || j === undefined) continue
		matrix[i][j] = p[measure]
	}
	return matrix
}

/** what a group sends and receives over the pairs */
export function getGroupTotals(group: string, pairs: ChordPair[]) {
	const t = { sentCount: 0, sentWeight: 0, receivedCount: 0, receivedWeight: 0 }
	for (const p of pairs) {
		if (p.source == group) {
			t.sentCount += p.count
			t.sentWeight += p.weight
		}
		if (p.target == group) {
			t.receivedCount += p.count
			t.receivedWeight += p.weight
		}
	}
	return t
}

/** a probability or a sum of probabilities, for display */
export function formatValue(v: number): string {
	if (v == 0) return '0'
	// through Number: drops the trailing zeros of toPrecision(), and its exponent for 1000 and above
	return Math.abs(v) < 0.001 ? v.toExponential(1) : String(Number(v.toPrecision(3)))
}

export type DrawChordOpts = {
	groups: ChordGroup[]
	pairs: ChordPair[]
	measure: ChordMeasure
	/** outer radius of the arcs, in px */
	radius: number
	/** group names outside of the arcs; without them the drawing is a cover, as on a tile face */
	labels?: boolean
	/** px between the arcs and the edge of the drawing, for the labels */
	margin?: number
}

export type DrawnChord = {
	/** the <g> of each group with a drawn arc, bound to { group, index } */
	arcs: any
	/** the <path> of each pair, bound to { pair } */
	ribbons: any
	/** names of the groups without an interaction, which have no arc */
	withoutArc: string[]
	width: number
	height: number
}

const ARC_THICKNESS_RATIO = 0.07
const LABEL_FONT_SIZE = 12

/** draws the directed chord into svg, which is sized to the drawing. An arc is a group, as wide as what it sends
 * and receives; a ribbon is a pair, in the color of the sender, with its arrow head at the receiver. A group
 * without an interaction has no arc */
export function drawChord(svg: any, opts: DrawChordOpts): DrawnChord {
	const { groups, pairs, measure, radius } = opts
	const margin = opts.margin ?? (opts.labels ? getLabelMargin(groups) : 2)
	const size = 2 * (radius + margin)
	svg
		.attr('width', size)
		.attr('height', size)
		.attr('viewBox', `${-size / 2} ${-size / 2} ${size} ${size}`)
	svg.selectAll('*').remove()

	const outer = radius
	const inner = radius - Math.max(4, radius * ARC_THICKNESS_RATIO)
	const matrix = getChordMatrix(groups, pairs, measure)
	const layout = chordDirected()
		.padAngle(Math.min(0.04, (Math.PI * 0.6) / Math.max(1, groups.length)))
		.sortSubgroups((a, b) => b - a)(matrix)
	const pairOf = new Map(pairs.map(p => [p.source + '\t' + p.target, p]))

	const ribbon = ribbonArrow()
		.radius(inner - 2)
		.padAngle(1 / inner)
		.headRadius(Math.max(3, radius * 0.05))
	const ribbons = svg
		.append('g')
		.attr('data-testid', 'sjpp-lrchord-ribbons')
		.selectAll('path')
		.data(
			layout
				.map(c => ({ chord: c, pair: pairOf.get(groups[c.source.index].name + '\t' + groups[c.target.index].name)! }))
				.filter(d => d.pair)
		)
		.enter()
		.append('path')
		.attr('d', (d: any) => ribbon(d.chord))
		.attr('fill', (d: any) => groups[d.chord.source.index].color)
		.attr('fill-opacity', 0.65)
		// an outline in the surface color separates overlapping ribbons; thinner for many ribbons, which are
		// thin themselves and would be covered by it
		.attr('stroke', '#fff')
		.attr('stroke-width', pairs.length <= 30 ? 1 : pairs.length <= 100 ? 0.5 : 0)

	const arc = d3arc().innerRadius(inner).outerRadius(outer)
	const drawn = layout.groups.filter(g => g.value > 0)
	const arcs = svg
		.append('g')
		.attr('data-testid', 'sjpp-lrchord-arcs')
		.selectAll('g')
		.data(drawn.map(g => ({ arc: g, group: groups[g.index], index: g.index })))
		.enter()
		.append('g')
	arcs
		.append('path')
		.attr('d', (d: any) => arc(d.arc))
		.attr('fill', (d: any) => d.group.color)
	if (opts.labels) {
		arcs
			.append('text')
			.each(function (this: any, d: any) {
				const angle = (d.arc.startAngle + d.arc.endAngle) / 2
				const flip = angle > Math.PI
				// along the radius, read from the center outwards on the right half and inwards on the left
				this.setAttribute(
					'transform',
					`rotate(${(angle * 180) / Math.PI - 90}) translate(${outer + 6},0)${flip ? ' rotate(180)' : ''}`
				)
				this.setAttribute('text-anchor', flip ? 'end' : 'start')
			})
			.attr('dy', '0.35em')
			.attr('font-size', LABEL_FONT_SIZE)
			.attr('fill', '#191919')
			.text((d: any) => d.group.label)
	}

	let [width, height] = [size, size]
	if (opts.labels && opts.margin === undefined) {
		// the margin is for the longest label on every side: crop to what is drawn, when it can be measured
		// (the svg is in the page and displayed)
		const box = svg.node().getBBox?.()
		if (box?.width && box?.height) {
			const pad = 4
			width = Math.ceil(box.width + 2 * pad)
			height = Math.ceil(box.height + 2 * pad)
			svg
				.attr('width', width)
				.attr('height', height)
				.attr('viewBox', `${box.x - pad} ${box.y - pad} ${width} ${height}`)
		}
	}

	const hasArc = new Set(drawn.map(g => g.index))
	return {
		arcs,
		ribbons,
		withoutArc: groups.filter((_, i) => !hasArc.has(i)).map(g => g.label),
		width,
		height
	}
}

/** room for the longest group label, which is written along the radius */
function getLabelMargin(groups: ChordGroup[]): number {
	const longest = Math.max(0, ...groups.map(g => g.label.length))
	// about 0.6em per character at the label font size
	return Math.min(220, 14 + Math.ceil(longest * LABEL_FONT_SIZE * 0.6))
}
