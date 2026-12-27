import tape from 'tape'
import { setRoutes } from '@sjcrh/augen'
import { genomes } from '#src/initGenomesDs.js'
import * as geneIsoformDE from '../termdb.geneIsoformDE.ts'

/*
Tests:
	the route is set up only for a ds whose gene counts are sums of its isoform counts
	joinRows() pairs each isoform with its gene, and lists the ones without
	computeShares() gives the shares of each group, highest first
	computeShares() with a group that has no expression, and samples without a value
*/

const { joinRows, computeShares } = geneIsoformDE

// returns the route methods that augen sets up for the given genomes
function getMounted(_genomes) {
	for (const n in genomes) delete genomes[n]
	Object.assign(genomes, _genomes)
	const mounted: string[] = []
	const app = {}
	for (const method of ['get', 'post', 'put', 'delete']) app[method] = endpoint => mounted.push(method + ' ' + endpoint)
	try {
		setRoutes(app, [geneIsoformDE], { genomes })
	} finally {
		for (const n in genomes) delete genomes[n]
	}
	return mounted
}

function row(gene_name: string, fold_change: number, adjusted_p_value: number, gene?: string): any {
	return { gene_name, fold_change, adjusted_p_value, original_p_value: adjusted_p_value / 2, ...(gene ? { gene } : {}) }
}

tape('\n', function (test) {
	test.comment('-***- routes/termdb.geneIsoformDE specs -***-')
	test.end()
})

tape('the route is set up only for a ds whose gene counts are sums of its isoform counts', test => {
	const ds = isoformExpressionCount => ({ hg38: { datasets: { A: { queries: { isoformExpressionCount } } } } })
	test.deepEqual(getMounted({}), [], 'should not set up the route when no genome is loaded')
	test.deepEqual(getMounted(ds({ file: 'x' })), [], 'should not set up the route without sumsToGeneCounts')
	test.deepEqual(
		getMounted(ds({ file: 'x', sumsToGeneCounts: true })),
		['get /termdb/geneIsoformDE', 'post /termdb/geneIsoformDE'],
		'should set up the GET and POST routes with sumsToGeneCounts'
	)
	test.end()
})

tape('joinRows() pairs each isoform with its gene, and lists the ones without', test => {
	const joined = joinRows(
		[row('A', 1, 0.01), row('B', -2, 0.5)],
		[
			row('ENST1.2', 3, 0.02, 'A'),
			row('ENST2', -1, 0.03, 'A'),
			row('ENST3', -2, 0.04, 'B'),
			row('ENST4', 1, 0.05, 'C'),
			row('ENST5', 1, 0.06),
			row('ENST6', Infinity, 0.06, 'A')
		]
	)
	test.deepEqual(
		joined,
		{
			isoforms: ['ENST1.2', 'ENST2', 'ENST3'],
			genes: ['A', 'A', 'B'],
			geneFc: [1, 1, -2],
			geneQ: [0.01, 0.01, 0.5],
			isoformFc: [3, -1, -2],
			isoformQ: [0.02, 0.03, 0.04],
			withoutGene: { isoforms: ['ENST4', 'ENST5'], genes: ['C', null], isoformFc: [1, 1], isoformQ: [0.05, 0.06] }
		},
		'should list apart an isoform of an untested gene or of no gene, and leave out one without a finite fold change'
	)
	test.end()
})

tape('computeShares() gives the shares and medians of each group, highest share first', test => {
	const values = new Map([
		['minor', { s1: 1, s2: 1, s3: 2, s4: 4 }],
		['major', { s1: 9, s2: 9, s3: 3, s4: 1 }]
	])
	test.deepEqual(
		computeShares(values, ['s1', 's2'], ['s3', 's4']),
		[
			{ isoform: 'major', share1: 0.9, share2: 0.4, median1: 9, median2: 2 },
			{ isoform: 'minor', share1: 0.1, share2: 0.6, median1: 1, median2: 3 }
		],
		'should divide the expression of an isoform by that of the gene in the samples of the group'
	)
	test.end()
})

tape('computeShares() with a group that has no expression, and samples without a value', test => {
	const values = new Map([
		['a', { s1: 3, s2: NaN }],
		['b', { s1: 1 }]
	]) as Map<string, { [sample: string]: number }>
	test.deepEqual(
		computeShares(values, ['s1', 's2', 'absent'], ['s3']),
		[
			{ isoform: 'a', share1: 0.75, share2: null, median1: 3, median2: null },
			{ isoform: 'b', share1: 0.25, share2: null, median1: 1, median2: null }
		],
		'should skip missing values, and give null for a group in which the gene has no expression'
	)
	test.end()
})
