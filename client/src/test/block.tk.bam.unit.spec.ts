import tape from 'tape'
import { get_gene_models_reads, get_gene_models_refalt } from '../block.tk.bam.js'
import { setTokenByDsRoute } from '#common/dofetch'
import { recordRequests } from './trackRequests.helpers.ts'

/*
Tests:
	the gene models of a bam track of a dataset
*/

tape('\n', test => {
	test.comment('-***- src/block.tk.bam -***-')
	test.end()
})

tape('the gene models of a bam track of a dataset', async test => {
	const dslabel = 'BamSpec'
	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	// the parts of a block that the two functions use
	const block = {
		genome: { name: 'hg38-test', tracks: [{ __isgene: true, type: 'bedj', name: 'genes', file: 'anno/genes.gz' }] },
		rglst: [{ chr: 'chr17', start: 100, stop: 900 }],
		tklst: []
	}
	const tk = { type: 'bam', file: 'ds/s1.bam', fileDslabel: dslabel, variants: [{ chr: 'chr17' }] }
	const requests = await recordRequests(
		() => ({ src: 'x' }),
		async () => {
			await get_gene_models_refalt(block, tk, 101, 201, 500)
			await get_gene_models_reads(block, 0, 301, 401, 500)
		}
	)
	setTokenByDsRoute(dslabel, 'termdb')
	test.deepEqual(
		requests.map(r => [r.route, r.q.file, r.q.genome]),
		[
			['tkbedj', 'anno/genes.gz', 'hg38-test'],
			['tkbedj', 'anno/genes.gz', 'hg38-test']
		],
		'should request the gene models of the genome for the alleles and for a read'
	)
	test.notOk(
		requests.some(r => 'dslabel' in r.q),
		'should not name the dataset of the track in a request for the file of the genome'
	)
	test.notOk(
		requests.some(r => 'authorization' in r.headers),
		'should not send the session of the dataset with it'
	)
	test.end()
})
