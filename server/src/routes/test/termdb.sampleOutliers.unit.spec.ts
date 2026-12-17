import tape from 'tape'
import { getSelectedRows, getRows, getValue, validRequest } from '../termdb.sampleOutliers.ts'

/**
 * Tests
 *  - getRows(): ssGSEA z-scores, the sample left out of a group it is in
 *  - getRows(): ssGSEA boxplot values of the group
 *  - getRows(): gene expression on the log2(value+1) scale, minValue and the least sd
 *  - getRows(): gene expression boxplot values, back in the file's unit
 *  - getSelectedRows(): the rank of a gene or gene set asked for by name, or why it has none
 *  - validRequest()
 */

/**************
 helper functions
***************/

/** the count, mean and population sd of each row, as python/src/sampleOutliers.py computes them */
function getStats(rows: number[][]) {
	const n = rows.map(r => r.length)
	const mean = rows.map(r => r.reduce((a, b) => a + b, 0) / r.length)
	const sd = rows.map((r, i) => Math.sqrt(r.reduce((a, b) => a + (b - mean[i]) ** 2, 0) / r.length))
	return { n, mean, sd }
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- #routes/termdb.sampleOutliers -***-')
	test.end()
})

tape('getRows(): ssGSEA', function (test) {
	// the sample's score is 10 in A and 0.5 in B; the others score 1-4 in A and all 0.5 in B
	const data = { items: ['A', 'B'], value: [10, 0.5] }
	const member = getRows(
		data,
		getStats([
			[1, 2, 3, 4, 10],
			[0.5, 0.5, 0.5, 0.5]
		]),
		'ssGSEA',
		{},
		true
	)
	// the other samples of A: mean 2.5, sd sqrt(1.25)
	test.deepEqual(
		member,
		[{ name: 'A', value: 10, z: 6.71 }],
		'Should leave the sample out of a group it is in, and give no z-score to a row of no variation in the others.'
	)
	const other = getRows(
		data,
		getStats([
			[1, 2, 3, 4],
			[0.5, 0.5, 0.5]
		]),
		'ssGSEA',
		{},
		false
	)
	test.deepEqual(
		other,
		[{ name: 'A', value: 10, z: 6.71 }],
		'Should give the same z-score against a group without the sample, e.g. a custom group.'
	)
	test.end()
})

tape('getRows(): ssGSEA box', function (test) {
	const data = { items: ['A', 'B'], value: [10, 3] }
	const stats = {
		...getStats([
			[1, 2, 3, 4, 5, 10],
			[1, 2, 3, 4, 5]
		]),
		// B has too few values for a box
		box: {
			min: [1, null],
			w1: [1, null],
			p25: [2, null],
			p50: [4, null],
			p75: [5, null],
			w2: [5, null],
			max: [10, null]
		}
	}
	const rows = getRows(data, stats, 'ssGSEA', {}, true)
	test.deepEqual(
		rows.map(r => r.box),
		[{ min: 1, w1: 1, p25: 2, p50: 4, p75: 5, w2: 5, max: 10 }, undefined],
		'Should give each row the boxplot values of the group, and none to a row without them.'
	)
	test.end()
})

tape('getRows(): gene expression', function (test) {
	const log = (v: number) => Math.log2(v + 1)
	// FPKM: the sample has 15 of G1 and 2 of G2, the other three samples have none; G3 has no value in the sample
	const data = { items: ['G1', 'G2', 'G3'], value: [log(15), log(2), null] }
	const stats = getStats([
		[0, 0, 0, log(15)],
		[0, 0, 0, log(2)],
		[0, 0, 0]
	])
	const rows = getRows(data, stats, 'geneExpression', {}, true)
	test.deepEqual(
		rows,
		[{ name: 'G1', value: 15, z: 16 }],
		'Should give the value in the file unit, the z-score on log2(value+1) against an sd of at least 0.25, and leave out a gene below 5 in the sample and the group.'
	)
	const rows2 = getRows(data, stats, 'geneExpression', { geneExpression: { minValue: 1 } }, true)
	test.deepEqual(
		rows2.map(r => r.name),
		['G1', 'G2'],
		'Should rank a gene at or above the minValue of the dataset.'
	)
	test.end()
})

tape('getRows(): gene expression box', function (test) {
	const log = (v: number) => Math.log2(v + 1)
	// FPKM of G1 in the group, on the log2(value+1) scale as python/src/sampleOutliers.py gives the box; G2 has a
	// value but no box, as a cached float32 box holds NaN for a missing value
	const fpkm = [0, 3, 7, 15, 31, 63]
	const data = { items: ['G1', 'G2'], value: [log(63), log(63)] }
	const f32 = (a: number[]) => Float32Array.from(a)
	const stats = {
		...getStats([fpkm.map(log), fpkm.map(log)]),
		box: {
			min: f32([log(0), NaN]),
			w1: f32([log(0), NaN]),
			p25: f32([log(3), NaN]),
			p50: f32([log(15), NaN]),
			p75: f32([log(31), NaN]),
			w2: f32([log(63), NaN]),
			max: f32([log(63), NaN])
		}
	}
	const rows = getRows(data, stats, 'geneExpression', {}, true)
	test.deepEqual(
		rows.map(r => r.box),
		[{ min: 0, w1: 0, p25: 3, p50: 15, p75: 31, w2: 63, max: 63 }, undefined],
		'Should give the box in the file unit, as the value, and none to a row whose box is NaN.'
	)
	test.end()
})

tape('getSelectedRows()', function (test) {
	const log = (v: number) => Math.log2(v + 1)
	// FPKM of the sample: 63 of G1, 15 of G2 and G3, 2 of G4, none of G5; the other three samples have 7 of G1 to G3
	// and none of G4, and one of them has a value of G5
	const data = { items: ['G1', 'G2', 'G3', 'G4', 'G5'], value: [log(63), log(15), log(15), log(2), null] }
	const stats = getStats([
		[log(7), log(7), log(7), log(63)],
		[log(7), log(7), log(7), log(15)],
		[log(7), log(7), log(7), log(15)],
		[0, 0, 0, log(2)],
		[0]
	])
	const ranked = getRows(data, stats, 'geneExpression', {}, true).sort((a, b) => b.z - a.z)
	const selected = getSelectedRows(
		['G3', 'g1', 'G4', 'G5', 'G6'],
		data,
		stats,
		'geneExpression',
		{},
		true,
		ranked,
		'FPKM'
	)
	test.deepEqual(
		selected.map(g => [g.query, g.row?.name, g.rank]),
		[
			['G3', 'G3', 2],
			['g1', 'G1', 1],
			['G4', 'G4', undefined],
			['G5', undefined, undefined],
			['G6', undefined, undefined]
		],
		'Should give each gene in the order asked, matched without regard to case, the rank of the genes of one z-score to both, and no rank to a gene that is not ranked.'
	)
	test.deepEqual(
		selected[0].row,
		ranked.find(r => r.name == 'G3'),
		'Should give a ranked gene the row it has among the ranked rows.'
	)
	test.deepEqual(
		[selected[2].row?.value, selected[2].unranked],
		[2, 'below 5 FPKM in the sample and the group'],
		'Should give the row of a gene of low value, and why it is not ranked.'
	)
	test.deepEqual(
		getSelectedRows(
			['G1'],
			data,
			stats,
			'geneExpression',
			{},
			true,
			ranked.filter(r => r.name != 'G1')
		)[0],
		{ query: 'G1', row: ranked.find(r => r.name == 'G1') },
		'Should give its row and no rank to an item that is not among the ranked rows.'
	)
	test.deepEqual(
		selected.slice(3).map(g => g.unranked),
		['no value in the sample', 'not in the data'],
		'Should tell a gene without a value in the sample from one that is not in the data.'
	)
	test.end()
})

tape('getValue(): falls back to the nearest ancestor with a value', function (test) {
	const tdbq = {
		id2sampleRefs: () => ({
			ancestors: [
				{ ancestor_id: 20, distance: 1 },
				{ ancestor_id: 10, distance: 2 }
			]
		})
	}
	test.equal(
		getValue(
			new Map([
				[10, 'root'],
				[20, 'parent']
			]),
			30,
			tdbq
		),
		'parent',
		'uses the nearest ancestor value before a more distant root'
	)
	test.equal(
		getValue(new Map([[10, 'root']]), 30, tdbq),
		'root',
		'falls back to the root when nearer ancestors lack values'
	)
	test.equal(
		getValue(
			new Map([
				[30, 'sample'],
				[20, 'parent']
			]),
			30,
			tdbq
		),
		'sample',
		'prefers the sample value'
	)
	test.equal(getValue(new Map(), 30, tdbq), undefined, 'returns undefined when no sample or ancestor has a value')
	test.end()
})

tape('validRequest()', function (test) {
	const base = { genome: 'hg38', dslabel: 'ds', sample: 'S1', kind: 'ssGSEA' }
	test.equal(validRequest(base).reference, undefined, 'Should accept a request without a reference group.')
	test.throws(() => validRequest({ ...base, kind: 'x' }), /invalid kind/, 'Should reject an unknown kind.')
	test.throws(
		() => validRequest({ ...base, reference: 'custom' }),
		/referenceFilter/,
		'Should require a filter for a custom group.'
	)
	const filter = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs' }] }
	test.deepEqual(
		validRequest({ ...base, reference: 'custom', referenceFilter: JSON.stringify(filter) }).referenceFilter,
		filter,
		'Should parse the filter of a GET request.'
	)
	test.throws(() => validRequest({ ...base, limit: 0 }), /limit/, 'Should reject a limit below 1.')
	const expression = { ...base, kind: 'geneExpression' }
	test.equal(validRequest(expression).selectedItems, undefined, 'Should accept a request without selected items.')
	test.deepEqual(
		validRequest({ ...expression, selectedItems: JSON.stringify(['TP53', 'MYC', 'TP53']) }).selectedItems,
		['TP53', 'MYC'],
		'Should parse the selected items of a GET request, without repeats.'
	)
	test.deepEqual(validRequest({ ...base, selectedItems: ['A'] }).selectedItems, ['A'], 'Should accept one item.')
	for (const selectedItems of ['TP53', [], [''], [1]])
		test.throws(
			() => validRequest({ ...expression, selectedItems }),
			/selectedItems/,
			`Should reject selectedItems=${JSON.stringify(selectedItems)}.`
		)
	test.throws(
		() => validRequest({ ...expression, selectedItems: Array.from({ length: 501 }, (_, i) => 'G' + i) }),
		/1 to 500/,
		'Should reject more items than the most allowed.'
	)
	test.end()
})
