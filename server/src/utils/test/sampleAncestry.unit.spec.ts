import tape from 'tape'
import { getSampleAncestry, mapGroupsAcross } from '#src/utils/sampleAncestry.ts'

/*
test sections:

getSampleAncestry: the ancestors and descendants of each sample
mapGroupsAcross: a sample stands for the samples beside it under their closest shared ancestor
mapGroupsAcross: a member that is eligible, or above an eligible sample, is not mapped
mapGroupsAcross: tells the eligible samples that each group has as they are or under a member
mapGroupsAcross: each group gets the samples that its own members stand for
mapGroupsAcross: a sample that members of two groups stand for is of the group of the nearest
mapGroupsAcross: a sample that a group has as it is, or under a member, is not taken by another group
mapGroupsAcross: maps to an eligible sample above the member
mapGroupsAcross: returns nothing without the rows of the hierarchy
*/

/* sample types: case 1 > visit 2 > marrow 3 > tumor 5, microenvironment 7; visit 2 > blood 4 > blood tumor 6

samples of case 10:
  visit 11 > marrow 12 > tumor 15, tumor 14, microenvironment 17
           > blood 13 > blood tumor 16
  visit 21 > marrow 22 > tumor 25, microenvironment 27
  visit 31 > marrow 32 > microenvironment 37
           > blood 33 > blood tumor 36 */
const sampleTypes = {
	1: { parent_id: null },
	2: { parent_id: 1 },
	3: { parent_id: 2 },
	4: { parent_id: 2 },
	5: { parent_id: 3 },
	6: { parent_id: 4 },
	7: { parent_id: 3 }
}
const lines: [number, number][][] = [
	// each sample and its type, from a leaf up to the case
	[
		[15, 5],
		[12, 3],
		[11, 2],
		[10, 1]
	],
	[
		[14, 5],
		[12, 3],
		[11, 2],
		[10, 1]
	],
	[
		[17, 7],
		[12, 3],
		[11, 2],
		[10, 1]
	],
	[
		[16, 6],
		[13, 4],
		[11, 2],
		[10, 1]
	],
	[
		[25, 5],
		[22, 3],
		[21, 2],
		[10, 1]
	],
	[
		[27, 7],
		[22, 3],
		[21, 2],
		[10, 1]
	],
	[
		[37, 7],
		[32, 3],
		[31, 2],
		[10, 1]
	],
	[
		[36, 6],
		[33, 4],
		[31, 2],
		[10, 1]
	]
]

function makeDs() {
	const sampleId2Type = new Map<number, number>()
	const rows = new Map<string, { sample_id: number; ancestor_id: number; distance: number }>()
	for (const line of lines) {
		for (const [i, [id, type]] of line.entries()) {
			sampleId2Type.set(id, type)
			for (const [j, [ancestor]] of line.slice(i + 1).entries())
				rows.set(`${id}.${ancestor}`, { sample_id: id, ancestor_id: ancestor, distance: j + 1 })
		}
	}
	return {
		cohort: { termdb: { hasSampleAncestry: true, sampleTypes, sampleAncestry: [...rows.values()] } },
		sampleId2Type
	}
}

const sorted = (r: { mapped: any[][]; dropped: any[] }) => ({
	mapped: r.mapped.map(ids => [...ids].sort()),
	dropped: [...r.dropped].sort()
})
const microenvironment = () => new Set([17, 27, 37])

tape('\n', t => {
	t.comment('-***- #src/utils/sampleAncestry -***-')
	t.end()
})

tape('getSampleAncestry: the ancestors and descendants of each sample', t => {
	const ds = makeDs()
	const ancestry = getSampleAncestry(ds)!
	t.deepEqual(
		ancestry.ancestors.get(15),
		[
			{ id: 12, distance: 1 },
			{ id: 11, distance: 2 },
			{ id: 10, distance: 3 }
		],
		'the ancestors of a sample are nearest first'
	)
	t.deepEqual([...ancestry.descendants.get(12)!].sort(), [14, 15, 17], 'a specimen has the samples under it')
	t.equal(getSampleAncestry(ds), ancestry, 'the maps of the same rows are built once')
	ds.cohort.termdb.sampleAncestry = [{ sample_id: 15, ancestor_id: 12, distance: 1 }]
	t.deepEqual(
		getSampleAncestry(ds)!.descendants.get(12),
		[15],
		'a dataset that replaces its rows gets the maps of the new rows'
	)
	t.equal(getSampleAncestry({ cohort: { termdb: {} } }), undefined, 'undefined without the rows')
	t.end()
})

tape('mapGroupsAcross: a sample stands for the samples beside it under their closest shared ancestor', t => {
	const ds = makeDs()
	t.deepEqual(
		sorted(mapGroupsAcross([[25]], microenvironment(), ds)),
		{ mapped: [[27]], dropped: [] },
		'a tumor sample stands for the microenvironment sample of its specimen, and for none of another visit'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[36]], microenvironment(), ds)),
		{ mapped: [[37]], dropped: [] },
		'a blood tumor sample stands for the microenvironment sample of its visit'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[25]], new Set([17, 37]), ds)),
		{ mapped: [[]], dropped: [] },
		'a tumor sample whose specimen has no eligible sample stands for none'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[17, 27]], new Set([14, 15, 25, 16]), ds)),
		{ mapped: [[14, 15, 16, 25]], dropped: [] },
		'a microenvironment sample stands for the tumor samples of its specimen, and the blood tumor sample of its visit'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[14, 15]], microenvironment(), ds)),
		{ mapped: [[17]], dropped: [] },
		'two members that stand for the same sample map it once'
	)
	t.end()
})

tape('mapGroupsAcross: a member that is eligible, or above an eligible sample, is not mapped', t => {
	const ds = makeDs()
	t.deepEqual(
		sorted(mapGroupsAcross([[27, 10, 21]], microenvironment(), ds)),
		{ mapped: [[]], dropped: [] },
		'an eligible sample, a case and a visit are left to be used as they are'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[]], new Set([17]), ds)),
		{ mapped: [[]], dropped: [] },
		'a group without members'
	)
	t.deepEqual(sorted(mapGroupsAcross([], new Set([17]), ds)), { mapped: [], dropped: [] }, 'no group')
	t.deepEqual(sorted(mapGroupsAcross([[15]], new Set(), ds)), { mapped: [[]], dropped: [] }, 'no eligible sample')
	t.deepEqual(
		sorted(mapGroupsAcross([[999]], new Set([17]), ds)),
		{ mapped: [[]], dropped: [] },
		'a member that is no sample of the dataset is skipped'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([['25', 'x'] as any], microenvironment(), ds)),
		{ mapped: [[27]], dropped: [] },
		'the numeric id of a sample that is listed as a string is mapped as the number'
	)
	t.end()
})

tape('mapGroupsAcross: tells the eligible samples that each group has as they are or under a member', t => {
	const ds = makeDs()
	const direct = (groups: number[][], eligible: number[]) =>
		mapGroupsAcross(groups, new Set(eligible), ds).direct.map(ids => [...ids].sort())
	t.deepEqual(direct([[27, 10]], [17, 27, 37]), [[17, 27, 37]], 'an eligible member, and those under a case, each once')
	t.deepEqual(direct([[11], [21, 31]], [11, 21, 31]), [[11], [21, 31]], 'members that are eligible visits')
	t.deepEqual(direct([[11], [31]], [12, 22, 33]), [[12], [33]], 'the eligible specimens under a visit')
	t.deepEqual(direct([[10]], [10, 11, 17]), [[10, 11, 17]], 'an eligible case, and the eligible samples under it')
	t.deepEqual(direct([[25], [999]], [17, 27]), [[], []], 'none for a member that is mapped, or is no sample')
	t.deepEqual(direct([[15]], []), [[]], 'none without an eligible sample')
	t.end()
})

tape('mapGroupsAcross: each group gets the samples that its own members stand for', t => {
	const ds = makeDs()
	t.deepEqual(
		sorted(mapGroupsAcross([[15], [25, 36]], microenvironment(), ds)),
		{ mapped: [[17], [27, 37]], dropped: [] },
		'the groups have tumor samples of different specimens'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[14, 15], [25]], microenvironment(), ds)),
		{ mapped: [[17], [27]], dropped: [] },
		'both tumor samples of a specimen are of one group'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[15], []], microenvironment(), ds)),
		{ mapped: [[17], []], dropped: [] },
		'a tumor sample of the specimen that is in no group does not count'
	)
	t.end()
})

tape('mapGroupsAcross: a sample that members of two groups stand for is of the group of the nearest', t => {
	const ds = makeDs()
	t.deepEqual(
		sorted(mapGroupsAcross([[14], [15, 25]], microenvironment(), ds)),
		{ mapped: [[], [27]], dropped: [17] },
		'the two tumor samples of a specimen are of different groups: its microenvironment sample is dropped'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[16], [15]], microenvironment(), ds)),
		{ mapped: [[], [17]], dropped: [] },
		'the tumor sample of the specimen is nearer than the blood tumor sample of the visit'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[14, 16], [15]], microenvironment(), ds)),
		{ mapped: [[], []], dropped: [17] },
		'a farther member of a group does not decide between the nearest members'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[15], [15]], microenvironment(), ds)),
		{ mapped: [[], []], dropped: [17] },
		'a member of both groups'
	)
	t.end()
})

tape('mapGroupsAcross: a sample that a group has as it is, or under a member, is not taken by another group', t => {
	const ds = makeDs()
	t.deepEqual(
		sorted(mapGroupsAcross([[27], [25, 15]], microenvironment(), ds)),
		{ mapped: [[], [17]], dropped: [] },
		'the microenvironment sample of a group stays of it'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[21], [25, 15]], microenvironment(), ds)),
		{ mapped: [[], [17]], dropped: [] },
		'so does one under a visit of a group'
	)
	t.end()
})

tape('mapGroupsAcross: maps to an eligible sample above the member', t => {
	const ds = makeDs()
	t.deepEqual(
		sorted(mapGroupsAcross([[25]], new Set([12, 22, 32]), ds)),
		{ mapped: [[22]], dropped: [] },
		'a tumor sample stands for its specimen'
	)
	t.deepEqual(
		sorted(mapGroupsAcross([[14], [15]], new Set([12, 22]), ds)),
		{ mapped: [[], []], dropped: [12] },
		'a specimen with a tumor sample in each group is dropped'
	)
	t.end()
})

tape('mapGroupsAcross: returns nothing without the rows of the hierarchy', t => {
	const ds: any = makeDs()
	delete ds.cohort.termdb.sampleAncestry
	t.deepEqual(mapGroupsAcross([[25]], new Set([27]), ds), { mapped: [[]], direct: [[]], dropped: [] })
	t.end()
})
