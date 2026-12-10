import tape from 'tape'
import { select } from 'd3-selection'
import { setGroupTest, addJunctionPsi, psiJunctionsFromClusters, filterByPsi, getParameter } from '../tk'
import { makeJunctionTerm, setDiscRadius } from '../render'
import { getTkName } from '../legend'

/**
 * Tests
 *   - setGroupTest: y is the difference of the groups' shares in percentage points; a junction is colored by group only
 *     when q < 0.05, however small the difference
 *   - makeJunctionTerm: a share term carries the gene and region of the denominator, an id and name of its own, and is
 *     refused without them
 *   - addJunctionPsi: annotates the junctions with a PSI and keeps the others
 *   - psiJunctionsFromClusters: the introns of the clusters with the PSI of a group
 *   - filterByPsi: removes the junctions with a PSI lower than the cutoff
 *   - getParameter: a track of one sample requests its junctions, without the group test and the sample heatmap
 *   - getTkName: a track of one sample is named by the sample, unless it has a name
 *   - setDiscRadius: the discs of a track of one sample are sized by read count, those of the samples of the dataset
 *     by sample count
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
		{ chr: 'chr1', start: 100, stop: 200, strand: '+', medianReadCount: 10 },
		{ chr: 'chr1', start: 100, stop: 300, strand: '+', medianReadCount: 4 },
		// the same coordinates on the other strand
		{ chr: 'chr1', start: 100, stop: 200, strand: '-', medianReadCount: 7 },
		// and on another chromosome, as in a subpanel
		{ chr: 'chr2', start: 100, stop: 200, strand: '+', medianReadCount: 2 },
		// of a junction file that names a chromosome without "chr"
		{ chr: '3', start: 500, stop: 600, strand: '+', medianReadCount: 1 }
	],
	maxReadCount: 10,
	totalCount: 5
}
const psiJunctions: any[] = [
	{ chr: 'chr1', start: 100, stop: 200, strand: '+', psi: 0.7, events: 'SE', splicing_class: 'PR' },
	{ chr: 'chr1', start: 500, stop: 600, strand: '+', psi: 0.2, events: '', splicing_class: 'UP' },
	{ chr: 'chr3', start: 500, stop: 600, strand: '+', psi: 0.4, events: '', splicing_class: 'NE' }
]

tape('addJunctionPsi: annotates the junctions with a PSI and keeps the others', test => {
	const out = addJunctionPsi(data, psiJunctions)
	test.deepEqual(
		out.junctions,
		[
			{
				chr: 'chr1',
				start: 100,
				stop: 200,
				strand: '+',
				medianReadCount: 10,
				psi: 0.7,
				events: 'SE',
				splicing_class: 'PR'
			},
			{ chr: 'chr1', start: 100, stop: 300, strand: '+', medianReadCount: 4 },
			{ chr: 'chr1', start: 100, stop: 200, strand: '-', medianReadCount: 7 },
			{ chr: 'chr2', start: 100, stop: 200, strand: '+', medianReadCount: 2 },
			{ chr: '3', start: 500, stop: 600, strand: '+', medianReadCount: 1, psi: 0.4, events: '', splicing_class: 'NE' }
		],
		'a junction matches by chr, with or without "chr", start, stop and strand, and every junction is kept'
	)
	test.equal(out.maxReadCount, 10, 'the rest of the data is kept')
	test.equal(out.totalCount, 5, 'the total count is kept')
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
			{ chr: 'chr1', start: 100, stop: 200, strand: '+', psi: 0.7, events: 'SE', splicing_class: 'PR' },
			{ chr: 'chr1', start: 100, stop: 300, strand: '+', psi: null, events: '', splicing_class: 'UP' },
			{ chr: 'chr1', start: 500, stop: 600, strand: '-', psi: 0.2, events: '', splicing_class: 'NE' }
		],
		'0-based junctions, with the chr and strand of the cluster id and the PSI of the control group'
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

tape('getParameter: a track of one sample', test => {
	// a block of one region, without subpanels
	const block: any = {
		genome: { name: 'hg38' },
		subpanels: [],
		regionspace: 10,
		tkarg_rglst: () => [{ chr: 'chr17', start: 7661779, stop: 7687550, width: 800 }]
	}
	const groupTw = { q: { groups: [{ name: 'a' }, { name: 'b' }] } }
	const groupRegion = { chr: 'chr17', start: 7661779, stop: 7687550 }
	const tk: any = { dslabel: 'T', readcountCutoff: 5, subpanels: [], groupTw, groupRegion, sampleHeatmap: true }
	{
		const [par] = getParameter(tk, block)
		test.equal(par.sampleName, undefined, 'a track of the samples of the dataset names no sample')
		test.deepEqual(
			[par.groupTw, par.groupRegion, par.matrixTop],
			[groupTw, groupRegion, 20],
			'and requests the group test and the read counts by sample of the heatmap'
		)
	}
	{
		const [par] = getParameter({ ...tk, sampleName: 'S1' }, block)
		test.equal(par.sampleName, 'S1', 'a track of one sample names it')
		test.deepEqual(
			[par.groupTw, par.groupRegion, par.matrixTop],
			[undefined, undefined, undefined],
			'and requests neither the group test nor the read counts by sample'
		)
		test.deepEqual([par.dslabel, par.readcountCutoff, par.rglst.length], ['T', 5, 1], 'the rest is as of any track')
	}
	test.end()
})

tape('getTkName: a track of one sample', test => {
	test.equal(getTkName({ dslabel: 'T' }), 'T', 'a track of the samples of the dataset is named by the dataset')
	test.equal(getTkName({ dslabel: 'T', name: 'x' }), 'T', 'whatever its name')
	test.equal(getTkName({ dslabel: 'T', sampleName: 'S1' }), 'S1', 'a track of one sample is named by the sample')
	test.equal(getTkName({ dslabel: 'T', sampleName: 'S1', name: 'S1 RNA-seq' }), 'S1 RNA-seq', 'or by its own name')
	test.end()
})

tape('setDiscRadius: the discs of a track of one sample are sized by read count', test => {
	// in the page: the text of a sample count is measured there
	const svg = select('body').append('svg')
	const mg = svg.append('g')
	// as the server gives the junctions of one sample: each of one sample, at its read count
	const ofOneSample = () => [5, 20, 80].map(rc => ({ sampleCount: 1, medianReadCount: rc }))
	{
		const tk: any = { dslabel: 'T', sampleName: 'S1', data: ofOneSample() }
		setDiscRadius(tk, mg)
		const [r1, r2, r3] = tk.data.map(j => j.radius)
		test.ok(r1 < r2 && r2 < r3, 'in a track of one sample, a junction with more reads has a larger disc')
		test.equal(tk.maxradius, r3, 'and the largest radius of the track is that of the junction with the most reads')
	}
	{
		const tk: any = { dslabel: 'T', data: ofOneSample() }
		setDiscRadius(tk, mg)
		const [r1, r2, r3] = tk.data.map(j => j.radius)
		test.ok(
			r1 == r2 && r2 == r3,
			'in a track of the samples of the dataset, junctions of one sample have discs of one size, whatever their reads'
		)
	}
	{
		const data = [
			{ sampleCount: 1, medianReadCount: 80 },
			{ sampleCount: 30, medianReadCount: 5 }
		]
		const tk: any = { dslabel: 'T', data }
		setDiscRadius(tk, mg)
		test.ok(data[0]['radius'] < data[1]['radius'], 'and a junction of more samples has a larger disc')
	}
	test.equal(mg.selectAll('*').size(), 0, 'the text measured is not left in the page')
	if (test['_ok']) svg.remove()
	test.end()
})
