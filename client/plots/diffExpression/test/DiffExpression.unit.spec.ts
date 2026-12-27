import tape from 'tape'
import { GENE_EXPRESSION, ISOFORM_EXPRESSION } from '#types'
import { getAnalysisChartType } from '../../volcano/handlers'
import { getPlotConfig } from '../DiffExpression'

/*
Tests:
	- getPlotConfig(): the settings of the plots that the dataset and the groups have data for
	- getPlotConfig(): saved settings, and groups that are refused
	- getAnalysisChartType(): the plot of each data type
*/

const samplelst = {
	groups: [
		{ name: 'A', values: Array.from({ length: 20 }, (_, i) => ({ sampleId: i })) },
		{ name: 'B', values: Array.from({ length: 20 }, (_, i) => ({ sampleId: 100 + i })) }
	]
}
const getApp = (queries: any): any => ({ vocabApi: { termdbConfig: { queries } } })
const allQueries = {
	rnaseqGeneCount: true,
	isoformExpressionCount: { sumsToGeneCounts: true },
	geneSetCollection: 'H'
}

tape('\n', test => {
	test.comment('-***- plots/diffExpression -***-')
	test.end()
})

tape('getPlotConfig(): the plots of the dataset', async test => {
	const keys = async (queries: any, opts = {}) =>
		Object.keys((await getPlotConfig({ samplelst, ...opts }, getApp(queries))).settings).sort()
	test.deepEqual(
		await keys(allQueries),
		['geneIsoformScatter', 'geneSetBars', 'gsea', 'volcano'],
		'should have the settings of every plot'
	)
	test.deepEqual(await keys({ rnaseqGeneCount: true }), ['gsea', 'volcano'], 'should have the volcano alone')
	test.deepEqual(
		await keys(allQueries, { tw: { pseudobulk: { assay: 'a' } } }),
		['geneSetBars', 'gsea', 'volcano'],
		'should have no isoforms of pseudobulk counts'
	)
	test.end()
})

tape('getPlotConfig(): saved settings and groups', async test => {
	const saved = {
		volcano: { method: 'limma' },
		geneIsoformScatter: { gene: 'G1' },
		geneSetBars: { collection: 'C5' }
	}
	const config = await getPlotConfig({ samplelst, settings: saved, highlightedData: ['G2'] }, getApp(allQueries))
	test.deepEqual(
		[config.termType, config.childType, config.highlightedData],
		[GENE_EXPRESSION, 'volcano', ['G2']],
		'should be of genes, and keep the highlighted ones'
	)
	test.equal(config.settings.volcano.method, 'limma', 'should keep the method')
	test.deepEqual(
		config.settings.geneIsoformScatter,
		{ minShareChange: 1, maxQ: 0.05, gene: 'G1', isoform: '', showTable: false },
		'should add the defaults to the saved settings of the isoforms'
	)
	test.deepEqual(
		config.settings.geneSetBars,
		{ collection: 'C5', numSets: 20, geneSet: '', showTable: false },
		'and to those of the gene sets'
	)
	try {
		await getPlotConfig({ samplelst: { groups: samplelst.groups.slice(0, 1) } }, getApp(allQueries))
		test.fail('should refuse one group')
	} catch (e: any) {
		test.ok(e.message.includes('two sample groups'), 'should refuse one group')
	}
	test.end()
})

tape('getAnalysisChartType()', test => {
	test.equal(getAnalysisChartType(GENE_EXPRESSION), 'diffExpression', 'should be this plot for genes')
	test.equal(getAnalysisChartType(ISOFORM_EXPRESSION), 'differentialAnalysis', 'should not be for isoforms alone')
	test.end()
})
