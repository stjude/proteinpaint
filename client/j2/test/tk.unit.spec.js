import tape from 'tape'
import { addJunctionPsi, psiJunctionsFromClusters, filterByPsi } from '../tk'

/*
Tests:
	addJunctionPsi: annotates the junctions with a PSI and keeps the others
	psiJunctionsFromClusters: the introns of the clusters with the PSI of a group
	filterByPsi: removes the junctions with a PSI lower than the cutoff
*/

const data = {
	junctions: [
		{ start: 100, stop: 200, strand: '+', medianReadCount: 10 },
		{ start: 100, stop: 300, strand: '+', medianReadCount: 4 },
		// the same coordinates on the other strand
		{ start: 100, stop: 200, strand: '-', medianReadCount: 7 }
	],
	maxReadCount: 10,
	totalCount: 3
}
const psiJunctions = [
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
	const clusters = [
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
		psiJunctionsFromClusters(clusters, 'case').map(p => p.psi),
		[0.3, 0.6, 0.1],
		'the PSI of the case group'
	)
	test.end()
})

tape('filterByPsi: removes the junctions with a PSI lower than the cutoff', test => {
	const psiData = {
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
		out.junctions.map(j => j.stop),
		[2, 3],
		'keeps a PSI at the cutoff, and removes a junction without a PSI, which counts as 0'
	)
	test.equal(out.totalCount, 4, 'the rest of the data is kept')
	test.end()
})
