import type { GRIN2Request } from '#types'
import { dt2lesion, grin2NotSignificantColor } from '#shared'
import { getSampleGroups } from '../utils/sampleGroups.ts'
import { getSampleAncestry } from '../utils/sampleAncestry.ts'
import { getAssays } from '../routes/termdb.dataAvailability.ts'
import type { Lesion } from './types.ts'
import { DEFAULT_COLORS, type ManhattanInputPoint } from '../renderManhattan.ts'

/* The comparison of two groups of a GRIN2 request (request.groups): which subjects are compared, and how many of
each group could have a lesion of each type. The grin2 binary tests the subjects with a hit in a gene against these
sizes (see "Two groups" in rust/src/grin2.rs), so a subject counts as without a hit only when its data could have
shown one:

- A subject is a patient. The samples of a patient are one subject, named by the root of their sample hierarchy,
  so that a patient with several samples is not counted several times. A patient with samples in both groups is
  left out, as its samples are not independent of each other.
- For a data type whose assayed samples the dataset declares (ds.assayAvailability.byDt), the subjects are those
  with an assayed sample, and the lesions of other samples are left out. An assayed sample whose data could not be
  read counts: a sample without a mutation may have no file. For a data type that is not declared, the subjects
  are those whose data was read.
- A sample over the hypermutator cutoff of a data type is not a subject of that data type.
*/

/** A sample of one of the two groups: 0 the reference, 1 the case */
export type GroupSample = { name: string; group: 0 | 1; root: string }

export type GroupComparison = {
	/** the reference, then the case */
	names: [string, string]
	samples: GroupSample[]
	/** per data type that the dataset declares the assayed samples of: those of `samples`, by name */
	assayed: Map<number, Set<string>>
}

/** What the grin2 binary takes as `groups`, with the rows of the comparison for the summary of the run */
export type GroupSubjects = {
	sampleGroup: Record<string, 0 | 1>
	/** per lesion type, the subjects of each group that could have a hit */
	sizes: Record<string, [number, number]>
	/** per lesion type, those of `sizes` with no sample whose data was read: they count as without a lesion, which
	 * is wrong when the data of a group is missing and not empty */
	noData: Record<string, [number, number]>
	/** per lesion type, the mean number of lesions of a subject of each group */
	lesionsPerSubject: Record<string, [number, number]>
	/** patients with samples in both groups, which are left out */
	inBothGroups: number
	/** the data types of the run whose assayed samples the dataset does not declare */
	undeclared: number[]
}

/** The samples of the cohort that are of the two groups, with the root and the assays of each.
 * samples: those of the cohort, as getCohortSamples() lists them: with their id, or by name only. */
export async function resolveComparison(
	request: GRIN2Request,
	ds: any,
	samples: { id?: number | string; name: any }[]
): Promise<GroupComparison> {
	const groups = request.groups
	if (!Array.isArray(groups) || groups.length != 2) throw new Error('groups must be two sample groups')
	const names = groups.map(g => g?.name)
	if (names.some(n => typeof n != 'string' || !n) || names[0] == names[1])
		throw new Error('the two groups must have names that differ')
	// a batched read of mutations (GDC) reports counts of samples, not which samples it read or left out
	if (typeof ds.queries?.singleSampleMutation?.batchGet == 'function')
		throw new Error('A comparison of two groups is not supported for this dataset')

	const byName = new Map(samples.map(s => [String(s.name), s]))
	const groupOf = await getSampleGroups({ ...request, groupTw: { q: { groups } } }, ds, new Set(byName.keys()))
	const ancestors = getSampleAncestry(ds)?.ancestors
	const lineOf = (id: any) => [id, ...(ancestors?.get(id) || []).map(a => a.id)]
	// the hierarchy and the assayed samples are by id; a cohort listed by name only (allSampleSet) has no id yet
	const idOf = (s: { id?: any; name: any }) => s.id ?? ds.cohort?.termdb?.q?.sampleName2id?.(s.name) ?? s.name

	const inGroup: (GroupSample & { line: any[] })[] = []
	for (const [name, s] of byName) {
		// -1 for a sample of neither group
		const group = names.indexOf(groupOf!.get(name) as string)
		if (group < 0) continue
		// a sample and the samples above it, the farthest last: the root of the hierarchy, or the sample itself
		const line = lineOf(idOf(s))
		inGroup.push({ name, group: group as 0 | 1, root: String(line.at(-1)), line })
	}
	for (const [i, name] of names.entries())
		if (!inGroup.some(s => s.group == i)) throw new Error(`No sample of the cohort is in the group "${name}"`)

	/* the assayed samples of a data type: of its somatic origin when the dataset tells origins apart, as the lesions
	are somatic. A term of assay availability may annotate a patient, which then stands for its samples. */
	const assayed = new Map<number, Set<string>>()
	const assays = getAssays(ds)
	for (const dt of new Set(assays.map(a => Number(a.key.split('.')[0])))) {
		const ofDt = assays.filter(a => Number(a.key.split('.')[0]) == dt)
		const somatic = ofDt.filter(a => a.key == `${dt}.somatic`)
		const yes = (somatic.length ? somatic : ofDt).map(a => a.yesSamples)
		assayed.set(dt, new Set(inGroup.filter(s => s.line.some(id => yes.some(y => y.has(id)))).map(s => s.name)))
	}
	return {
		names: names as [string, string],
		samples: inGroup.map(({ name, group, root }) => ({ name, group, root })),
		assayed
	}
}

/** The subjects of a comparison and the sizes of its groups. The lesions are changed in place, to spare a copy of
 * a list that can hold millions: those of a sample that is not a subject of their data type are removed, and the
 * others are named by their subject.
 * loaded: the samples whose data was read. hyperMutated: per data type, the samples over its cutoff.
 * lesionTypes: those of the run. */
export function groupSubjects(
	{ samples, assayed }: Pick<GroupComparison, 'samples' | 'assayed'>,
	loaded: Set<string>,
	hyperMutated: Map<number, Set<string>>,
	lesions: Lesion[],
	lesionTypes: string[]
): GroupSubjects {
	const groupsOfRoot = new Map<string, Set<number>>()
	for (const s of samples) {
		if (!groupsOfRoot.has(s.root)) groupsOfRoot.set(s.root, new Set())
		groupsOfRoot.get(s.root)!.add(s.group)
	}
	const inBoth = new Set([...groupsOfRoot].filter(([, groups]) => groups.size > 1).map(([root]) => root))
	const kept = samples.filter(s => !inBoth.has(s.root))
	const byName = new Map(kept.map(s => [s.name, s]))

	const dtOf: Record<string, number> = {}
	for (const [dt, d] of Object.entries(dt2lesion)) for (const lt of d.lesionTypes) dtOf[lt.lesionType] = Number(dt)
	const dts = [...new Set(lesionTypes.map(lt => dtOf[lt]))]
	// per data type, the samples that could show a lesion of it
	const subjectSamples = new Map<number, Set<string>>()
	for (const dt of dts) {
		const eligible = assayed.get(dt) || loaded
		const over = hyperMutated.get(dt)
		subjectSamples.set(dt, new Set(kept.filter(s => eligible.has(s.name) && !over?.has(s.name)).map(s => s.name)))
	}

	const sizes: GroupSubjects['sizes'] = {}
	const noData: GroupSubjects['noData'] = {}
	const lesionsPerSubject: GroupSubjects['lesionsPerSubject'] = {}
	for (const lt of lesionTypes) {
		const roots = [new Set<string>(), new Set<string>()]
		const withData = [new Set<string>(), new Set<string>()]
		for (const name of subjectSamples.get(dtOf[lt])!) {
			const { group, root } = byName.get(name)!
			roots[group].add(root)
			if (loaded.has(name)) withData[group].add(root)
		}
		sizes[lt] = [roots[0].size, roots[1].size]
		noData[lt] = [roots[0].size - withData[0].size, roots[1].size - withData[1].size]
		lesionsPerSubject[lt] = [0, 0]
	}

	let n = 0
	for (const lesion of lesions) {
		const lt = lesion[4]
		if (!subjectSamples.get(dtOf[lt])?.has(lesion[0])) continue
		const s = byName.get(lesion[0])!
		lesion[0] = s.root
		lesionsPerSubject[lt][s.group]++
		lesions[n++] = lesion
	}
	lesions.length = n
	for (const lt of lesionTypes)
		lesionsPerSubject[lt] = lesionsPerSubject[lt].map((count, g) => (sizes[lt][g] ? count / sizes[lt][g] : 0)) as [
			number,
			number
		]

	return {
		sampleGroup: Object.fromEntries(kept.map(s => [s.root, s.group])),
		sizes,
		noData,
		lesionsPerSubject,
		inBothGroups: inBoth.size,
		undeclared: dts.filter(dt => !assayed.has(dt))
	}
}

/** The dots of the plot of a comparison, for renderManhattanPoints(): one per gene and lesion type with a lesion in
 * either group, at the difference between the groups in the percentage of their subjects with one, the case minus
 * the reference. A dot has the color of its lesion type when the groups differ (a q-value of the comparison at or
 * under the threshold) and is gray when they do not, or when the gene was not tested. The gray dots come first, to
 * be drawn under the others.
 *
 * The significant dots of one chromosome, lesion type and direction, with no gap between them longer than
 * EVENT_GAP, are taken as one event, such as the loss of an arm: the dot with the largest difference leads it and
 * carries `event`, for the plot to mark and name the event once. event.within tells whether the lead is also significant by GRIN2 in the group that has the lesion more
 * often. When it is not, the difference may be one in how many lesions the groups have and not in where they are.
 *
 * geneHits, sizes: of the grin2 binary (geneHits, groupComparison.sizes). colors: per lesion type, over the defaults. */
// ponytail: a fixed distance. A lesion of an arm with few significant genes is split into several events, each with
// its mark; join events by the lesions that the subjects share if that gets in the way.
const EVENT_GAP = 10_000_000

export function comparisonPoints(
	geneHits: Record<string, any>[],
	sizes: Record<string, [number, number]>,
	qValueThreshold: number,
	colors: Record<string, string> = {}
): ManhattanInputPoint[] {
	const points: ManhattanInputPoint[] = []
	const events = new Map<string, ManhattanInputPoint[]>()
	for (const row of geneHits) {
		for (const [type, groupSize] of Object.entries(sizes)) {
			const groupNsubj = [0, 1].map(g => row[`group${g}.nsubj.${type}`])
			// the binary does not compare a gene without a lesion, or groups one of which has no subject
			if (!groupSize[0] || !groupSize[1] || !(groupNsubj[0] + groupNsubj[1] > 0)) continue
			const y = (100 * groupNsubj[1]) / groupSize[1] - (100 * groupNsubj[0]) / groupSize[0]
			// null for a gene that is not tested
			const q = row[`q.nsubj.${type}`]
			const significant = typeof q == 'number' && q <= qValueThreshold
			const point = {
				chrom: row.chrom,
				pos: row['loc.start'],
				y,
				color: significant ? colors[type] ?? DEFAULT_COLORS[type] ?? '#888888' : grin2NotSignificantColor,
				type,
				gene: row.gene,
				start: row['loc.start'],
				end: row['loc.end'],
				q_value: q,
				nsubj: groupNsubj[0] + groupNsubj[1],
				groupNsubj,
				groupSize,
				grin2Q: [0, 1].map(g => row[`group${g}.q.${type}`]),
				significant
			}
			points.push(point)
			if (!significant) continue
			const key = `${row.chrom} ${type} ${y > 0}`
			if (!events.has(key)) events.set(key, [])
			events.get(key)!.push(point)
		}
	}
	for (const sameKind of events.values()) {
		const split: ManhattanInputPoint[][] = []
		let end = -Infinity
		for (const dot of sameKind.sort((a, b) => a.start - b.start)) {
			if (dot.start - end > EVENT_GAP) split.push([])
			split.at(-1)!.push(dot)
			end = Math.max(end, dot.end)
		}
		for (const dots of split) {
			const lead = dots.reduce((a, b) => (Math.abs(b.y) > Math.abs(a.y) ? b : a))
			lead.event = {
				genes: dots.length,
				start: dots[0].start,
				end: Math.max(...dots.map(d => d.end)),
				within: lead.grin2Q[lead.y > 0 ? 1 : 0] <= qValueThreshold
			}
		}
	}
	return points.sort((a, b) => Number(a.significant) - Number(b.significant))
}
