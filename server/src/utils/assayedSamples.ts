import type { AssayedSamples } from '#types'
import { mayLimitSamples, normalizeSampleId } from '#src/mds3.filter.js'
import { mayMapNonDictionaryData } from '#src/termdb.matrix.ts'
import { canIncludeSamples } from '#src/termdb.sampleAccess.ts'

/** The samples that were assayed for each data type of a geneVariant term of a track (tw.q.addAssayedSamples), as the
 * denominators of the percents of samples with an alteration. These are of the same sample types, and pass the same filters,
 * as the samples that mayGetGeneVariantData() returns for the term, without those of getUncountedSamples(). A data type that
 * the dataset does not tell the assayed samples of is left out, and one whose samples cannot be in the response of the request.
 * each is assessed by itself, as these are not only the samples that have a row */
export async function getAssayedSamples(tw: any, q: any, ds: any): Promise<AssayedSamples[]> {
	if (q.disableAssayAvailability) return []
	const param = { ...q, ds }
	const limitSamples = await mayLimitSamples(param, null, ds)
	const assays: AssayedSamples[] = []
	for (const dt of tw.q.dtLst || []) {
		// by origin, since the entries of different sample types are for one denominator
		const byOrigin = new Map<string | undefined, { label?: string; samples: { [sampleId: string]: true } }>()
		for (const { origin, label, yesSamples } of getAssayEntries(ds, dt, tw.term.sampleTypes)) {
			if (!byOrigin.has(origin)) byOrigin.set(origin, { label, samples: Object.create(null) })
			for (const id of yesSamples || []) {
				if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(id))) continue
				byOrigin.get(origin)!.samples[id] = true
			}
		}
		for (const [origin, { label, samples }] of byOrigin) {
			const ids = Object.keys(await mayMapNonDictionaryData(tw, param, samples))
				.map(normalizeSampleId)
				.filter(id => (!limitSamples || limitSamples.has(id)) && isCounted(id, ds))
			assays.push(
				origin === undefined
					? { kind: 'dt', dt, samples: ids }
					: { kind: 'origin', dt, origin, originLabel: label || origin, samples: ids }
			)
		}
	}
	return assays.filter(a => canIncludeSamples(q, ds, a.samples))
}

/** those of the given samples that are not to be counted in a percent, by the setting of the dataset. sampleIds: of the samples
 * that have a row, which getData() assesses with the other data of the term */
export function getUncountedSamples(sampleIds: string[], ds: any): (string | number)[] {
	return sampleIds.map(normalizeSampleId).filter(id => !isCounted(id, ds))
}

function isCounted(id: string | number, ds: any): boolean {
	const excluded: number[] | undefined = ds.cohort.termdb.mds3tkBySample?.percentExcludeSampleTypes
	return !excluded?.includes(ds.sampleId2Type?.get(id))
}

export type AssayEntry = {
	/** when the dataset tells the assayed samples of each origin */
	origin?: string
	/** of the origin */
	label?: string
	yesSamples: Set<string | number>
	noSamples: Set<string | number>
}

/** the entries of a data type in ds.assayAvailability.byDt{} that have sets of samples: the entry itself, or those of its
 * origins and sample types, of which an origin may be split by sample type. empty when the dataset has none for the data
 * type, which is allowed. sampleTypes: to limit to, if any */
export function getAssayEntries(ds: any, dt: number | string, sampleTypes?: number[]): AssayEntry[] {
	const entry = ds.assayAvailability?.byDt?.[dt]
	if (!entry) return []
	if (!entry.byOrigin) return splitBySampleType(entry, sampleTypes)
	return Object.entries<any>(entry.byOrigin).flatMap(([origin, o]) =>
		splitBySampleType(o, sampleTypes).map(e => ({ ...e, label: o.label, origin }))
	)
}

function splitBySampleType(entry: any, sampleTypes?: number[]): AssayEntry[] {
	if (!entry.bySampleType) return [{ ...entry }]
	return Object.entries<any>(entry.bySampleType)
		.filter(([type]) => !sampleTypes?.length || sampleTypes.includes(Number(type)))
		.map(([, e]) => ({ ...e }))
}
