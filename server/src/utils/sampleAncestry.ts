import { getSampleTypeAncestors, id2sampleRef } from '#src/termdb.matrix.js'

/* The sample hierarchy of a dataset (ds.cohort.termdb.sampleAncestry[], the rows of the sample_ancestry table), read
by sample: for the samples that are neither above nor under one another, and so are not mapped by the direction of a
query (sampleMapping), e.g. the tumor sample and the microenvironment sample of one specimen. */

type Id = number | string
type Related = { id: Id; distance: number }
const isNumericId = (id: Id) => typeof id == 'string' && id.trim() !== '' && Number.isFinite(Number(id))

type SampleAncestry = {
	/** the samples above a sample, nearest first */
	ancestors: Map<Id, Related[]>
	/** the samples under a sample */
	descendants: Map<Id, Id[]>
}

// by the rows, and not by the dataset: a dataset that reads its samples again replaces the rows
const byRows = new WeakMap<object, SampleAncestry>()

/** The ancestors and descendants of each sample, or undefined for a dataset without the rows of its hierarchy. */
export function getSampleAncestry(ds: any): SampleAncestry | undefined {
	const rows = ds?.cohort?.termdb?.sampleAncestry
	if (!Array.isArray(rows)) return
	let ancestry = byRows.get(rows)
	if (ancestry) return ancestry
	ancestry = { ancestors: new Map(), descendants: new Map() }
	for (const { sample_id, ancestor_id, distance } of rows) {
		if (!ancestry.ancestors.has(sample_id)) ancestry.ancestors.set(sample_id, [])
		ancestry.ancestors.get(sample_id)!.push({ id: ancestor_id, distance })
		if (!ancestry.descendants.has(ancestor_id)) ancestry.descendants.set(ancestor_id, [])
		ancestry.descendants.get(ancestor_id)!.push(sample_id)
	}
	for (const ancestors of ancestry.ancestors.values()) ancestors.sort((a, b) => a.distance - b.distance)
	byRows.set(rows, ancestry)
	return ancestry
}

/** The first sample of each patient among the named samples, by a key of the patient: the first by name, numbers
 * in a name compared as numbers, so that the choice does not depend on the order of the names. The patient of a
 * sample is its farthest ancestor; a sample without ancestors is its own patient. */
export function firstSampleByPatient(names: string[], ds: any): Map<string, string> {
	const byPatient = new Map<string, string>()
	for (const name of [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
		const ancestors = id2sampleRef(ds.cohort.termdb.q.sampleName2id(name), ds)?.ancestors
		const patient = ancestors?.length
			? `ancestor ${ancestors.reduce((a, b) => (b.distance > a.distance ? b : a)).ancestor_id}`
			: `sample ${name}`
		if (!byPatient.has(patient)) byPatient.set(patient, name)
	}
	return byPatient
}

/** The samples of `eligible` that the members of each sample group stand for across the hierarchy: a member that is
 * not eligible and has no eligible sample under it stands for the eligible samples under the closest ancestor that
 * their sample types share, e.g. the tumor sample of a specimen for its microenvironment sample, and not for those
 * of another visit of the patient. A member that is eligible, or has eligible samples under it, is not mapped here:
 * it is used as it is, or stands for the samples under it (sampleMapping parentToChildren), and no member of
 * another group stands for such a sample.
 *
 * An eligible sample that members of several groups stand for is of the group of the nearest member, e.g. of the
 * tumor sample of its specimen over a tumor sample of the blood of the same visit. When the nearest members are of
 * more than one group, e.g. two tumor samples of its specimen, the sample is `dropped`: it is of no group.
 *
 * groups: the sample ids of each group. eligible: the ids of the samples that an analysis has data of.
 * Returns for each group mapped[], the eligible samples that its members stand for, and direct[], the eligible
 * samples that it has as they are or under a member, of any sample type: the data of an analysis may be of
 * samples that are not at the lowest level, e.g. a value of the patient. */
export function mapGroupsAcross(
	groups: Id[][],
	eligible: Set<Id>,
	ds: any
): { mapped: Id[][]; direct: Id[][]; dropped: Id[] } {
	const result: { mapped: Id[][]; direct: Id[][]; dropped: Id[] } = {
		mapped: groups.map(() => []),
		direct: groups.map(() => []),
		dropped: []
	}
	const ancestry = getSampleAncestry(ds)
	if (!ancestry || !eligible.size) return result
	const sampleTypes = ds.cohort.termdb.sampleTypes
	const typeOf = (id: Id) => ds.sampleId2Type.get(id)
	const descendantsOf = (id: Id) => ancestry.descendants.get(id) || []

	const eligibleTypes = new Set<number>()
	for (const id of eligible) {
		const type = typeOf(id)
		if (type !== undefined) eligibleTypes.add(type)
	}
	// the eligible samples that a group has as they are, or under a member: of all groups, and of each
	const direct = new Set<Id>()
	const directOf = groups.map(() => new Set<Id>())
	// eligible sample => for each group that a member of stands for it, the length of the shortest path to one
	const claims = new Map<Id, Map<number, number>>()
	for (const [i, members] of groups.entries()) {
		for (const listed of members) {
			// a group may list the numeric id of a sample as a string
			const m = typeOf(listed) === undefined && isNumericId(listed) ? Number(listed) : listed
			if (typeOf(m) === undefined) continue
			const under = descendantsOf(m).filter(d => eligible.has(d))
			const own = eligible.has(m) ? [m, ...under] : under
			for (const d of own) {
				direct.add(d)
				directOf[i].add(d)
			}
			if (own.length) continue
			for (const r of getRelatives(m)) {
				if (!eligible.has(r.id)) continue
				if (!claims.has(r.id)) claims.set(r.id, new Map())
				const byGroup = claims.get(r.id)!
				if (!byGroup.has(i) || r.distance < byGroup.get(i)!) byGroup.set(i, r.distance)
			}
		}
	}
	for (const [id, byGroup] of claims) {
		if (direct.has(id)) continue
		const nearest = Math.min(...byGroup.values())
		const nearestGroups = [...byGroup].filter(([, distance]) => distance == nearest).map(([i]) => i)
		if (nearestGroups.length == 1) result.mapped[nearestGroups[0]].push(id)
		else result.dropped.push(id)
	}
	result.direct = directOf.map(ids => [...ids])
	return result

	/* the samples of the eligible types that a sample is related to through the closest ancestor that its sample
	type shares with each type, with the length of the path to each. A sample of its own type is not one of them */
	function getRelatives(id: Id): Related[] {
		const related: Related[] = []
		const type = typeOf(id)
		const line = [type, ...getSampleTypeAncestors(type, sampleTypes)]
		const ancestors = ancestry!.ancestors.get(id) || []
		for (const target of eligibleTypes) {
			if (target == type) continue
			const targetLine = [target, ...getSampleTypeAncestors(target, sampleTypes)]
			const sharedType = line.find(t => targetLine.includes(t))
			if (sharedType === undefined) continue
			const shared = sharedType == type ? { id, distance: 0 } : ancestors.find(a => typeOf(a.id) == sharedType)
			if (!shared) continue
			if (sharedType == target) {
				related.push(shared)
				continue
			}
			for (const d of descendantsOf(shared.id)) {
				if (typeOf(d) != target) continue
				const up = ancestry!.ancestors.get(d)?.find(a => a.id == shared.id)
				if (up) related.push({ id: d, distance: shared.distance + up.distance })
			}
		}
		return related
	}
}
