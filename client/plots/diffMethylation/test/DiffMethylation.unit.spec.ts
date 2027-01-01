import tape from 'tape'
import { DMR_SCAN_ELEMENT_TYPE, DNA_METHYLATION } from '#types'
import { getAnalysisChartType } from '../../volcano/handlers'
import { getPlotConfig } from '../DiffMethylation'

/*
Tests:
	- getPlotConfig(): the settings of the plots that the dataset has data for
	- getPlotConfig(): saved settings, and groups that are refused
	- getAnalysisChartType(): methylation has this plot
*/

const samplelst = {
	groups: [
		{ name: 'A', values: [{ sampleId: 1 }, { sampleId: 2 }, { sampleId: 3 }] },
		{ name: 'B', values: [{ sampleId: 4 }, { sampleId: 5 }, { sampleId: 6 }] }
	]
}
const getApp = (queries: any): any => ({ vocabApi: { termdbConfig: { queries } } })
const dnaMethylation = { regionAnalysis: 'cpg' }
const allQueries = { dnaMethylation, isoformExpressionCount: {}, geneSetCollection: 'H' }

tape('\n', test => {
	test.comment('-***- plots/diffMethylation -***-')
	test.end()
})

tape('getPlotConfig(): the plots of the dataset', async test => {
	const keys = async (queries: any) =>
		Object.keys((await getPlotConfig({ samplelst }, getApp(queries))).settings).sort()
	test.deepEqual(
		await keys(allQueries),
		['geneSetBars', 'gsea', 'methylationStarburst', 'volcano'],
		'should have the settings of every plot'
	)
	test.deepEqual(
		await keys({ dnaMethylation, geneSetCollection: 'H' }),
		['geneSetBars', 'gsea', 'volcano'],
		'should have no starburst without transcript counts'
	)
	test.deepEqual(await keys({ dnaMethylation }), ['gsea', 'volcano'], 'should have the volcano alone')
	test.end()
})

tape('getPlotConfig(): saved settings and groups', async test => {
	const settings = {
		volcano: { elementType: DMR_SCAN_ELEMENT_TYPE },
		methylationStarburst: { maxQ: 0.01, open: true },
		geneSetBars: { isStarted: true }
	}
	const config = await getPlotConfig({ samplelst, settings }, getApp(allQueries))
	test.deepEqual(
		[config.termType, config.childType, config.settings.volcano.elementType],
		[DNA_METHYLATION, 'volcano', DMR_SCAN_ELEMENT_TYPE],
		'should be of methylation, and of the element class'
	)
	test.deepEqual(
		config.settings.methylationStarburst,
		{ minDeltaBeta: 0.05, maxQ: 0.01, open: true },
		'should add the defaults to the saved settings of the starburst'
	)
	test.deepEqual(
		config.settings.geneSetBars,
		{ collection: '', numSets: 20, geneSet: '', showTable: false, isStarted: true },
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
	test.equal(getAnalysisChartType(DNA_METHYLATION), 'diffMethylation', 'should be this plot')
	test.end()
})
