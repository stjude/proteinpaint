import tape from 'tape'
import { countMutated, getCountText } from '../sampleGroups.mutated'

/*
test sections:

countMutated() - one data type
countMutated() - data types with the same assayed samples
countMutated() - data types with different assayed samples
countMutated() - origins
countMutated() - without assayed samples
countMutated() - samples that are not annotated
countMutated() - samples that are not counted
getCountText()
*/

tape('\n', test => {
	test.comment('-***- mds3/sampleGroups.mutated unit -***-')
	test.end()
})

tape('countMutated() - one data type', test => {
	const assays = [assay(1, ['1', '2', '3', '4', 'b1']), assay(4, ['1'])]
	test.deepEqual(
		countMutated(getGroup({ 1: [snv, snv], 2: [snv] }), divideBy, getRowAssays(assays)),
		[{ kind: 'percent', label: 'Mutated', mutated: 2, assayed: 4, notAssayed: 0 }],
		'is among the assayed samples of the group, and other data types are not counted'
	)
	test.deepEqual(
		countMutated(getGroup({ 1: [snv], 5: [snv] }), divideBy, getRowAssays(assays)),
		[{ kind: 'percent', label: 'Mutated', mutated: 1, assayed: 4, notAssayed: 1 }],
		'a mutated sample that is not assayed is counted apart'
	)
	test.end()
})

tape('countMutated() - data types with the same assayed samples', test => {
	const group = getGroup({ 1: [snv, cnv], 2: [cnv], 3: [snv] })
	test.deepEqual(
		countMutated(group, divideBy, getRowAssays([assay(1, ['1', '2', '3', '4', 'b1']), assay(4, [4, 3, 2, 1])])),
		[{ kind: 'percent', label: 'Mutated', mutated: 3, assayed: 4, notAssayed: 0 }],
		'one count, with each sample once. samples of other groups can differ'
	)
	test.end()
})

tape('countMutated() - data types with different assayed samples', test => {
	const group = getGroup({ 1: [cnv, snv], 2: [cnv], 3: [snv] })
	test.deepEqual(
		countMutated(group, divideBy, getRowAssays([assay(1, ['1', '2', '3']), assay(4, ['1', '2', '4'])])),
		[
			{ kind: 'percent', label: 'SNV/indel', mutated: 2, assayed: 3, notAssayed: 0 },
			{ kind: 'percent', label: 'CNV', mutated: 2, assayed: 3, notAssayed: 0 }
		],
		'a count for each, also when the numbers of assayed samples are the same'
	)
	test.end()
})

tape('countMutated() - origins', test => {
	const assays: any[] = [
		{ kind: 'origin', dt: 1, origin: 'germline', originLabel: 'Germline', samples: ['1', '2'] },
		{ kind: 'origin', dt: 1, origin: 'somatic', originLabel: 'Somatic', samples: ['1', '2', '3', '4'] }
	]
	const germline = { ...snv, origin: 'germline' }
	const somatic = { ...snv, origin: 'somatic' }
	test.deepEqual(
		countMutated(getGroup({ 1: [somatic, germline], 3: [somatic] }), divideBy, getRowAssays(assays)),
		[
			{ kind: 'percent', label: 'SNV/indel (Germline)', mutated: 1, assayed: 2, notAssayed: 0 },
			{ kind: 'percent', label: 'SNV/indel (Somatic)', mutated: 2, assayed: 4, notAssayed: 0 }
		],
		'are counted as different data types'
	)
	test.deepEqual(
		countMutated(getGroup({ 1: [somatic] }), divideBy, getRowAssays(assays)),
		[{ kind: 'percent', label: 'Mutated', mutated: 1, assayed: 4, notAssayed: 0 }],
		'only those in the rows of the group'
	)
	test.end()
})

tape('countMutated() - without assayed samples', test => {
	const group = getGroup({ 1: [snv, cnv], 2: [cnv] })
	test.deepEqual(
		countMutated(group, divideBy, getRowAssays([assay(1, ['1', '2'])])),
		[
			{ kind: 'percent', label: 'SNV/indel', mutated: 1, assayed: 2, notAssayed: 0 },
			{ kind: 'count', label: 'CNV', mutated: 2 }
		],
		'a data type that the dataset has no assay of is not combined with others'
	)
	test.deepEqual(
		countMutated(getGroup({ 1: [snv] }), divideBy, getRowAssays([assay(1, ['b1'])])),
		[{ kind: 'count', label: 'Mutated', mutated: 1 }],
		'no percent when no sample of the group is assayed'
	)
	test.end()
})

tape('countMutated() - samples that are not annotated', test => {
	const group: any = { ...getGroup({ x: [snv] }), kind: 'notAnnotated' }
	test.deepEqual(
		countMutated(group, divideBy, getRowAssays([assay(1, ['1', 'b1', 'x', 'y'])])),
		[{ kind: 'percent', label: 'Mutated', mutated: 1, assayed: 2, notAssayed: 0 }],
		'are among the assayed samples that are in no group'
	)
	test.end()
})

tape('countMutated() - samples that are not counted', test => {
	const assays = [assay(1, ['1', '2']), assay(2, ['1', '2', '3'])]
	const fusion = { dt: 2 }
	test.deepEqual(
		countMutated(getGroup({ 1: [snv], 4: [fusion] }), divideBy, getRowAssays(assays, '4')),
		[{ kind: 'percent', label: 'Mutated', mutated: 1, assayed: 2, notAssayed: 0 }],
		'are not in any count, and their data types are not either'
	)
	test.deepEqual(
		countMutated(getGroup({ 4: [fusion] }), divideBy, getRowAssays(assays, '4')),
		[],
		'no count when a group has no other samples'
	)
	test.end()
})

tape('getCountText()', test => {
	const percent = { kind: 'percent' as const, label: '', mutated: 38, assayed: 250, notAssayed: 0 }
	test.equal(getCountText(percent), '38 of 250 assayed (15%)', 'percent')
	test.equal(getCountText({ ...percent, mutated: 3 }), '3 of 250 assayed (1.2%)', 'has a decimal when small')
	test.equal(getCountText({ ...percent, mutated: 5 }), '5 of 250 assayed (2%)', 'if needed')
	test.equal(
		getCountText({ ...percent, notAssayed: 2 }),
		'38 of 250 assayed (15%), and 2 not marked as assayed',
		'tells of samples that are not in the percent'
	)
	test.equal(
		getCountText({ kind: 'count', label: '', mutated: 3 }),
		'3, number of assayed samples is not known',
		'without a percent'
	)
	test.end()
})

/**************** helpers ****************/

const snv = { dt: 1 }
const cnv = { dt: 4 }

// samples 1-5 are in group A, and b1 in B
const a = { label: 'A', color: 'red', order: 0 }
const divideBy: any = {
	kind: 'groups',
	values: new Map([
		...['1', '2', '3', '4', '5'].map(id => [id, a]),
		['b1', { label: 'B', color: 'blue', order: 1 }]
	] as any)
}

function assay(dt: number, samples: (string | number)[]): any {
	return { kind: 'dt', dt, samples }
}

function getRowAssays(assays: any[], ...uncounted: string[]) {
	return { assays, uncountedSamples: new Set(uncounted) }
}

/* alterations by sample id */
function getGroup(samples: { [id: string]: any[] }): any {
	const rows = Object.entries(samples).map(([sampleId, lst]) => ({ sampleId, items: lst.map(m => ({ m })) }))
	return { kind: 'annotated', label: 'A', order: 0, rows, total: 5 }
}
