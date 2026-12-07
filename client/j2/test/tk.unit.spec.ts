import tape from 'tape'
import { setGroupTest, addJunctionPsi, psiJunctionsFromClusters, filterByPsi } from '../tk'
import { makeJunctionTerm } from '../render'

/**
 * Tests
 *   - setGroupTest: y is the difference of the groups' shares in percentage points; a junction is colored by group only
 *     when q < 0.05, however small the difference
 *   - makeJunctionTerm: a share term carries the gene and region of the denominator, an id and name of its own, and is
 *     refused without them
 *   - addJunctionPsi: annotates the junctions with a PSI and keeps the others
 *   - psiJunctionsFromClusters: the introns of the clusters with the PSI of a group
 *   - filterByPsi: removes the junctions with a PSI lower than the cutoff
 */

tape('\n', test => {
	test.comment('-***- j2/tk -***-')
	test.end()
})

tape('setGroupTest', test => {
	const big: any = { groupShares: [0.018, 0.001], q: 1e-20 }
	const small: any = { groupShares: [0.0001, 0.002], q: 1e-8 }
	const ns: any = { groupShares: [0.05, 0.04], q: 0.2 }
	const none: any = {}
	setGroupTest({ junctions: [big, small, ns, none] })
	test.ok(Math.abs(big.absDeltaPsi - 1.7) < 1e-9, 'y is the difference in percentage points')
	test.deepEqual([big.psi_control, big.psi_case], [0.018, 0.001], 'a large significant difference is colored')
	test.deepEqual([small.psi_control, small.psi_case], [0.0001, 0.002], 'a small significant difference is colored too')
	test.equal(ns.psi_control, undefined, 'nor is a difference that is not significant')
	test.equal(none.absDeltaPsi, 0, 'a junction without shares is at 0')
	test.end()
})

tape('makeJunctionTerm', test => {
	const j = { chr: 'chr4', start: 1871541, stop: 1900625, strand: '+', gene: 'NSD2' }
	const region = { chr: 'chr4', start: 1866392, stop: 1987192, extra: 1 }
	const counts = makeJunctionTerm(j)
	const share: any = makeJunctionTerm(j, 'share', region)
	test.equal(share.measure, 'share', 'measure share')
	test.equal(share.gene, 'NSD2', "the junction's gene is the denominator")
	test.deepEqual(
		share.region,
		{ chr: 'chr4', start: 1866392, stop: 1987192 },
		'the region of the denominator, as given'
	)
	test.notEqual(share.id, counts.id, 'an id of its own, so that the read count and share terms are told apart')
	test.ok(share.name.endsWith(', % of NSD2 junction reads'), 'its name says what the value is')
	test.throws(
		() => makeJunctionTerm({ ...j, gene: undefined }, 'share', region),
		/gene and region/,
		'refused without a gene'
	)
	test.throws(() => makeJunctionTerm(j, 'share'), /gene and region/, 'refused without a region')
	test.end()
})

const data: any = {
	junctions: [
		{ start: 100, stop: 200, strand: '+', medianReadCount: 10 },
		{ start: 100, stop: 300, strand: '+', medianReadCount: 4 },
		// the same coordinates on the other strand
		{ start: 100, stop: 200, strand: '-', medianReadCount: 7 }
	],
	maxReadCount: 10,
	totalCount: 3
}
const psiJunctions: any[] = [
	{ start: 100, stop: 200, strand: '+', psi: 0.7, events: 'SE', splicing_class: 'PR' },
	{ start: 500, stop: 600, strand: '+', psi: 0.2, events: '', splicing_class: 'UP' }
]

tape('addJunctionPsi: annotates the junctions with a PSI and keeps the others', test => {
	const out = addJunctionPsi(data, psiJunctions)
	test.deepEqual(
		out.junctions,
		[
			{ start: 100, stop: 200, strand: '+', medianReadCount: 10, psi: 0.7, events: 'SE', splicing_class: 'PR' },
			{ start: 100, stop: 300, strand: '+', medianReadCount: 4 },
			{ start: 100, stop: 200, strand: '-', medianReadCount: 7 }
		],
		'a junction matches by start, stop and strand, and every junction is kept'
	)
	test.equal(out.maxReadCount, 10, 'the rest of the data is kept')
	test.equal(out.totalCount, 3, 'the total count is kept')
	test.end()
})

tape('psiJunctionsFromClusters: the introns of the clusters with the PSI of a group', test => {
	const clusters: any[] = [
		{
			cluster_id: 'chr1:clu_1_+',
			introns: [
				[101, 201, 'PR', 'G', 'SE', 0.7, 0.3, 5, 4],
				[101, 301, 'UP', 'G', '', null, 0.6]
			]
		},
		{ cluster_id: 'chr1:clu_2_-', introns: [[501, 601, 'NE', '', '', 0.2, 0.1]] }
	]
	test.deepEqual(
		psiJunctionsFromClusters(clusters, 'control'),
		[
			{ start: 100, stop: 200, strand: '+', psi: 0.7, events: 'SE', splicing_class: 'PR' },
			{ start: 100, stop: 300, strand: '+', psi: null, events: '', splicing_class: 'UP' },
			{ start: 500, stop: 600, strand: '-', psi: 0.2, events: '', splicing_class: 'NE' }
		],
		'0-based junctions, with the strand of the cluster id and the PSI of the control group'
	)
	test.deepEqual(
		psiJunctionsFromClusters(clusters, 'case').map((p: any) => p.psi),
		[0.3, 0.6, 0.1],
		'the PSI of the case group'
	)
	test.end()
})

tape('filterByPsi: removes the junctions with a PSI lower than the cutoff', test => {
	const psiData: any = {
		junctions: [
			{ start: 1, stop: 2, psi: 0.7 },
			{ start: 1, stop: 3, psi: 0.1 },
			// NA
			{ start: 1, stop: 4, psi: null },
			// not an intron of the analysis
			{ start: 1, stop: 5 }
		],
		totalCount: 4
	}
	test.equal(filterByPsi(psiData, 0), psiData, 'a cutoff of 0 keeps every junction')
	const out = filterByPsi(psiData, 0.1)
	test.deepEqual(
		out.junctions.map((j: any) => j.stop),
		[2, 3],
		'keeps a PSI at the cutoff, and removes a junction without a PSI, which counts as 0'
	)
	test.equal(out.totalCount, 4, 'the rest of the data is kept')
	test.end()
})
