import { interpolateRgb } from 'd3-interpolate'
import { roundValueAuto } from '#shared/roundValue.js'
import { drawDotRows, getLabels, selectRow, type DotRow } from './dotRows'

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

const TESTID = 'sjpp-geneSetBars'
/** the share of the genes of a set in its leading edge that has the full color. It is the same for all analyses, so that
 * their shades compare */
const MAX_SHARE = 0.75
/** how much of the color is in the lightest shade, which is still told from gray */
const MIN_SHADE = 0.2
const GRAY = '#b5b5b5'

/** The sets with the lowest FDR, and of the same FDR those with the largest score, ordered by score, the highest first */
export function getTopSets(sets: EnrichedSet[], max: number): EnrichedSet[] {
	// not by a difference, which is NaN of two infinite scores
	const compare = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0)
	return [...sets]
		.sort((a, b) => compare(a.fdr, b.fdr) || compare(Math.abs(b.nes), Math.abs(a.nes)))
		.slice(0, max)
		.sort((a, b) => compare(b.nes, a.nes))
}

/** The color of a group, lighter the fewer of the genes of a set are in its leading edge */
export function getShade(color: string, share: number): string {
	return interpolateRgb('#fff', color)(MIN_SHADE + (1 - MIN_SHADE) * Math.min(1, share / MAX_SHARE))
}

/** A dot at the score of each set, in a shade of the color of the group in which its genes are higher, by the share of them
 * in the leading edge. Its area is by the number of genes of the set. Neither is by the p-value, which the score is
 * computed from */
export function drawDots(holder: any, sets: EnrichedSet[], opts: DotsOpts) {
	const { groups, colors, maxFdr, top, height, tip, onHover } = opts
	const labels = getLabels(sets)
	const rows = sets.map((s, i): DotRow => {
		const isSignificant = s.fdr <= maxFdr
		const color = isSignificant ? colors[s.nes > 0 ? 1 : 0] : GRAY
		return {
			id: s.name,
			label: labels[i],
			x: s.nes,
			size: s.size,
			fill: isSignificant ? getShade(color, getShare(s)) : GRAY,
			// in the full color, so that the group of a light dot is seen
			stroke: color,
			genes: s.genes,
			tooltip: getTooltip(s)
		}
	})
	return drawDotRows(holder, rows, {
		testid: TESTID,
		axisTitle: 'Normalized Enrichment Score',
		directions: [`higher in ${groups[1]}`, `higher in ${groups[0]}`],
		sizeLabel: 'Genes in set:',
		drawKey: g => drawShadeKey(g, colors),
		...{ top, height, tip, onHover },
		onClick: i => opts.onClick(sets[i])
	})
}

/** Marks the row of the set whose enrichment plot is shown, or none */
export function selectSet(holder: any, name?: string) {
	selectRow(holder, TESTID, name)
}

function getShare(s: EnrichedSet): number {
	return s.size ? s.genes.length / s.size : 0
}

/** the shades of both groups, in steps that look continuous: a gradient needs an id that is unique in the page */
function drawShadeKey(g: any, colors: [string, string]) {
	g.attr('data-testid', `${TESTID}-shades`)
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

function getTooltip(s: EnrichedSet): DotRow['tooltip'] {
	return [
		['Gene set', s.name],
		['Normalized enrichment score', Number.isFinite(s.nes) ? roundValueAuto(s.nes) : s.nes > 0 ? '∞' : '−∞'],
		['FDR', roundValueAuto(s.fdr)],
		['P value', roundValueAuto(s.pval)],
		['Genes', `${s.size}, ${s.genes.length} in the leading edge (${Math.round(getShare(s) * 100)}%)`]
	]
}
