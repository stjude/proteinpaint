import tape from 'tape'
import { getSingleSampleGbtkTracks } from '../plot.ssgq.js'

/*
Tests:
	getSingleSampleGbtkTracks()
*/

tape('\n', test => {
	test.comment('-***- plots/plot.ssgq -***-')
	test.end()
})

tape('getSingleSampleGbtkTracks()', test => {
	const genome = { name: 'hg38-test', tracks: [{ __isgene: true, type: 'bedj', name: 'genes', file: 'anno/genes.gz' }] }
	const q = { positiveColor: '#f00', negativeColor: '#00f', singleSampleGbtk: 'bedgraph' }
	const q2 = { sample_id_key: 'sample_id', min: -1, max: 1 }
	const tklst = getSingleSampleGbtkTracks('SsgqSpec', { sample_id: 's1' }, genome, q, q2, 'ds/s1.bedgraph.gz')
	test.deepEqual(
		tklst.map(t => [t.type, t.name, t.file, t.fileDslabel]),
		[
			['bigwig', 's1', 'ds/s1.bedgraph.gz', 'SsgqSpec'],
			['bedj', 'genes', 'anno/genes.gz', undefined]
		],
		'should name the dataset on the track of the sample, and not on the gene track of the genome'
	)
	test.deepEqual(tklst[0].scale, { min: -1, max: 1 }, 'should keep the scale of the query')
	test.notOk('dslabel' in tklst[0], 'should not set dslabel on the track of the sample')
	test.end()
})
