import { roundValueAuto } from '#shared/roundValue.js'
import { drawDotRows, getLabels, selectRow, type DotRow } from '../geneSetBars/dotRows'

export type Direction = 'up' | 'down'

export type OverlapSet = {
	name: string
	/** the significant genes that were tested: those that are up or those that are down */
	direction: Direction
	pval: number
	/** adjusted for the sets of the same direction */
	q: number
	/** the number of genes of the set */
	size: number
	/** those of the set that are significant */
	genes: string[]
}

export type OverlapOpts = {
	/** of the genes that are up, and of those that are down */
	colors: { up: string; down: string }
	/** the group that the genes are up or down in */
	group: string
	/** a set above this adjusted p-value is gray */
	maxQ: number
	/** see DotRowsOpts */
	top: number
	height: number
	tip: any
	onHover: (genes: string[]) => void
	onClick: (set: OverlapSet) => void
}

const TESTID = 'sjpp-geneSetOverlap'
const GRAY = '#b5b5b5'
/** below the smallest number, which has a logarithm */
const MIN_Q = 1e-300

/** -log10 of the adjusted p-value, below zero for genes that are down */
export function getScore({ q, direction }: OverlapSet): number {
	// no -0
	return (direction == 'up' ? 1 : -1) * -Math.log10(Math.max(q, MIN_Q)) || 0
}

/** The sets with the lowest adjusted p-value of both directions, those of the genes that are up first, and the lowest ones
 * at both ends */
export function getTopSets(sets: OverlapSet[], max: number): OverlapSet[] {
	const isUp = (s: OverlapSet) => Number(s.direction == 'up')
	return [...sets]
		.sort(compareSets)
		.slice(0, max)
		.sort((a, b) => isUp(b) - isUp(a) || (isUp(a) ? 1 : -1) * compareSets(a, b))
}

/** the lowest adjusted p-value first. Many sets may have the same one */
export function compareSets(a: OverlapSet, b: OverlapSet): number {
	return a.q - b.q || a.pval - b.pval
}

/** A dot at the adjusted p-value of each set, with an area by the number of its genes that are significant */
export function drawSets(holder: any, sets: OverlapSet[], opts: OverlapOpts) {
	const { colors, group, maxQ, top, height, tip, onHover } = opts
	const labels = getLabels(sets)
	const rows = sets.map((s, i): DotRow => {
		const color = s.q <= maxQ ? colors[s.direction] : GRAY
		return {
			id: getId(s),
			label: labels[i],
			x: getScore(s),
			size: s.genes.length,
			fill: color,
			stroke: color,
			genes: s.genes,
			tooltip: [
				['Gene set', s.name],
				['Genes', `${s.genes.length} of ${s.size} are significant and ${s.direction} in ${group}`],
				['Adjusted p-value', roundValueAuto(s.q)],
				['P value', roundValueAuto(s.pval)]
			]
		}
	})
	return drawDotRows(holder, rows, {
		testid: TESTID,
		axisTitle: '-log₁₀(adjusted p-value)',
		directions: [`genes up in ${group}`, `genes down in ${group}`],
		sizeLabel: 'Shared genes:',
		formatTick: v => String(Math.abs(v)),
		...{ top, height, tip, onHover },
		onClick: i => opts.onClick(sets[i])
	})
}

/** Marks the row of the set whose genes are highlighted, or none */
export function selectSet(holder: any, set?: OverlapSet) {
	selectRow(holder, TESTID, set && getId(set))
}

/** a set may be there for both directions */
function getId({ name, direction }: OverlapSet): string {
	return `${name}, ${direction}`
}
