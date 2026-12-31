import { bisectLeft } from 'd3-array'
import { getDivideBy } from './sampleGroups'
import { loadTerm, type Category, type ColumnContent, type LoadedColumn, type SampleRank } from './sampleColumns.data'
import type { SampleRow } from './sampleRows.data'

/*
groups of the rows of tk.mode='bySample', see sampleGroups.ts

the group is known for each sample that passes the filters of the track, also when it has no row for not having an alteration
in view. thus a rank is among all samples of a group, and does not change on going to another locus

********************** EXPORTED
loadDivideBy()
groupRows()
rankAutoGene()
getRank()
*/

/** tw: filled, except when that failed */
export type LoadedDivideBy =
	| { kind: 'none' }
	/** values: the group by sample id. a sample that is not annotated is not in the map */
	| { kind: 'groups'; tw: any; label: string; values: Map<string, Category> }
	/** rows are shown without groups */
	| { kind: 'failed'; tw: any; label: string; message: string }

/** rows: in the order to show */
export type SampleGroup =
	/** total: number of samples of the group, with or without a row */
	| { kind: 'annotated'; label: string; color: string; rows: SampleRow[]; total: number }
	| { kind: 'notAnnotated'; label: string; color: string; rows: SampleRow[] }

// each group needs the height of a label
const maxGroups = 200
// a rank among fewer samples is not informative
const minRankSamples = 5

export async function loadDivideBy(tk): Promise<LoadedDivideBy> {
	const divideBy = getDivideBy(tk)
	if (divideBy.kind == 'none') return divideBy
	const { tw, label, content } = await loadTerm(divideBy, tk)
	if (content.kind == 'message') return { kind: 'failed', tw, label, message: content.message }
	if (content.kind != 'cells') return { kind: 'failed', tw, label, message: 'The variable does not have groups' }
	const count = new Set([...content.values.values()].map(c => c.order)).size
	if (count > maxGroups) return { kind: 'failed', tw, label, message: `Too many groups (${count})` }
	return { kind: 'groups', tw, label, values: content.values }
}

/* groups are in the order of the categories or bins of the term, and samples that are not annotated are last. rows of a group
stay in the order that they are given. a group without rows is not returned */
export function groupRows(rows: SampleRow[], { values }: Extract<LoadedDivideBy, { kind: 'groups' }>): SampleGroup[] {
	const totals = new Map<number, number>()
	for (const { order } of values.values()) totals.set(order, (totals.get(order) || 0) + 1)

	const groups = new Map<number, SampleGroup>()
	const others: SampleRow[] = []
	for (const row of rows) {
		const category = values.get(row.sampleId)
		if (!category) {
			others.push(row)
			continue
		}
		const { label, color, order } = category
		if (!groups.has(order)) {
			groups.set(order, { kind: 'annotated', label, color, rows: [], total: totals.get(order)! })
		}
		groups.get(order)!.rows.push(row)
	}
	const sorted = [...groups].sort(([a], [b]) => a - b).map(([, group]) => group)
	if (others.length) sorted.push({ kind: 'notAnnotated', label: 'Not annotated', color: '#858585', rows: others })
	return sorted
}

/* with groups, the column of the gene in view shows the rank of a sample in its group instead of the expression. other columns
are returned as they are */
export function rankAutoGene(columns: LoadedColumn[], divideBy: LoadedDivideBy): LoadedColumn[] {
	if (divideBy.kind != 'groups') return columns
	return columns.map(c => {
		if (c.kind != 'autoGene' || c.content.kind != 'bars') return c
		return { ...c, label: `${c.gene} rank`, content: getRanks(c.content.values, c.label, divideBy.values) }
	})
}

/* sorted[]: values of a group, ascending. from 0 for the lowest to 100 for the highest, and that of the lowest one for a tie.
same as the rank of the svcnv track of a legacy dataset, see get_rank_from_sortedarray() of the server */
export function getRank(value: number, sorted: number[]): number {
	const i = bisectLeft(sorted, value)
	if (i >= sorted.length - 1) return 100
	return Math.ceil((100 * i) / sorted.length)
}

function getRanks(values: Map<string, number>, valueLabel: string, groups: Map<string, Category>): ColumnContent {
	const sortedByGroup = new Map<number, number[]>()
	for (const [id, value] of values) {
		const group = groups.get(id)
		if (!group) continue
		if (!sortedByGroup.has(group.order)) sortedByGroup.set(group.order, [])
		sortedByGroup.get(group.order)!.push(value)
	}
	for (const lst of sortedByGroup.values()) lst.sort((a, b) => a - b)

	const ranks = new Map<string, SampleRank>()
	for (const [id, value] of values) {
		const group = groups.get(id)
		if (!group) {
			ranks.set(id, { kind: 'noGroup', value })
			continue
		}
		const sorted = sortedByGroup.get(group.order)!
		const shared = { value, group: group.label, sampleCount: sorted.length }
		if (sorted.length < minRankSamples) ranks.set(id, { kind: 'tooFew', ...shared })
		else ranks.set(id, { kind: 'ranked', rank: getRank(value, sorted), ...shared })
	}
	return { kind: 'ranks', values: ranks, valueLabel }
}
