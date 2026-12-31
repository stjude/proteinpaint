import { dt2label } from '#shared/common.js'
import type { AssayedSamples } from '#types'
import type { LoadedDivideBy, SampleGroup } from './sampleGroups.data'
import type { SampleRow } from './sampleRows.data'

/*
number of samples of a group with an alteration in view, among those that were assayed for it. see sampleGroups.ts

only data types with alterations in the rows of the group are counted, and a data type is split by origin when the dataset
tells the assayed samples of each origin. it is one count when all these have the same assayed samples in the group

********************** EXPORTED
countMutated()
getCountText()
*/

/** what is known about the assays of the rows. uncountedSamples: ids of the samples of rows that are not counted, and are not
 * in assays[], by the setting of the dataset. isIncomplete: some alterations are missing in the rows */
export type RowAssays = { assays: AssayedSamples[]; uncountedSamples: Set<string>; isIncomplete: boolean }

/** label: of the data type, or "Mutated" when it is for all data types of the group */
export type MutatedCount =
	/** mutated: number of assayed samples with an alteration. notAssayed: samples with an alteration that are not known to be
	 * assayed, and are not in mutated */
	| { kind: 'percent'; label: string; mutated: number; assayed: number; notAssayed: number }
	/** the dataset does not have the assayed samples of the data type, or has none in the group */
	| { kind: 'count'; label: string; mutated: number }

/** alterations of one data type, and of one origin if applicable. assayed: samples of the group. undefined if not known */
type Alterations = { label: string; order: number; mutated: Set<string>; assayed: Set<string> | undefined }

export function countMutated(
	group: SampleGroup,
	{ values }: Extract<LoadedDivideBy, { kind: 'groups' }>,
	{ assays, uncountedSamples }: Pick<RowAssays, 'assays' | 'uncountedSamples'>
): MutatedCount[] {
	const isInGroup = (id: string) => (group.kind == 'annotated' ? values.get(id)?.order == group.order : !values.has(id))
	const rows = group.rows.filter(r => !uncountedSamples.has(r.sampleId))
	const lst = getAlterations(rows, assays, isInGroup)
	const [first] = lst
	if (first?.assayed && lst.every(a => isSameSet(a.assayed, first.assayed))) {
		return [getCount('Mutated', new Set(lst.flatMap(a => [...a.mutated])), first.assayed)]
	}
	return lst.map(a => getCount(a.label, a.mutated, a.assayed))
}

export function getCountText(count: MutatedCount): string {
	if (count.kind == 'count') return `${count.mutated}, number of assayed samples is not known`
	const { mutated, assayed, notAssayed } = count
	const percent = (100 * mutated) / assayed
	const text = `${mutated} of ${assayed} assayed (${Number(percent.toFixed(percent < 10 ? 1 : 0))}%)`
	return notAssayed ? `${text}, and ${notAssayed} not marked as assayed` : text
}

/* in the order of assays[], and then those without an assay */
function getAlterations(
	rows: SampleRow[],
	assays: AssayedSamples[],
	isInGroup: (id: string) => boolean
): Alterations[] {
	const found = new Map<string, Alterations>()
	for (const { sampleId, items } of rows) {
		for (const { m } of items) {
			const i = assays.findIndex(a => a.dt == m.dt && (a.kind == 'dt' || a.origin == m.origin))
			const key = i == -1 ? `dt${m.dt}` : `assay${i}`
			if (!found.has(key)) {
				const assay: AssayedSamples | undefined = assays[i]
				found.set(key, {
					label: getLabel(m.dt, assay),
					order: assay ? i : assays.length + m.dt,
					mutated: new Set(),
					assayed: assay && new Set(assay.samples.map(String).filter(isInGroup))
				})
			}
			found.get(key)!.mutated.add(sampleId)
		}
	}
	return [...found.values()].sort((a, b) => a.order - b.order)
}

function getLabel(dt: number, assay: AssayedSamples | undefined): string {
	return assay?.kind == 'origin' ? `${dt2label[dt]} (${assay.originLabel})` : dt2label[dt]
}

function getCount(label: string, samples: Set<string>, assayed: Set<string> | undefined): MutatedCount {
	if (!assayed?.size) return { kind: 'count', label, mutated: samples.size }
	const mutated = [...samples].filter(id => assayed.has(id)).length
	return { kind: 'percent', label, mutated, assayed: assayed.size, notAssayed: samples.size - mutated }
}

function isSameSet(a: Set<string> | undefined, b: Set<string> | undefined): boolean {
	return !!a && !!b && a.size == b.size && [...a].every(id => b.has(id))
}
