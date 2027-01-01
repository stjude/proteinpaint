import tape from 'tape'
import { select } from 'd3-selection'
import { SINGLECELL_CELLTYPE } from '#types'
import { getAnalysisChartType, getAnalysisLabel } from '../../volcano/handlers'
import { componentInit, getPlotConfig } from '../SingleCellDiffExpression'

/*
Tests:
	- getPlotConfig(): needs a sample and a cell category, and no groups
	- getAnalysisChartType(): a cell category has this plot
	- the volcano, from a list of all genes, and its cutoffs without another request
*/

const sample = { sID: 'S1', eID: 'E1' }
const opts = { sample, termId: 'Cluster', categoryName: '3', headerText: 'Sample: S1, Cluster 3' }
const termdbConfig = { queries: { singleCell: { DEgenes: { termId: 'Cluster' } }, geneSetCollection: 'H' } }

tape('\n', test => {
	test.comment('-***- plots/singleCellDiffExpression -***-')
	test.end()
})

tape('getPlotConfig()', async test => {
	const app: any = { vocabApi: { termdbConfig } }
	const config = await getPlotConfig({ ...opts, settings: { volcano: { pValue: 3 } } }, app)
	test.deepEqual(
		[config.termType, config.childType, config.sample, config.termId, config.categoryName],
		[SINGLECELL_CELLTYPE, 'volcano', sample, 'Cluster', '3'],
		'should be of the sample and the category'
	)
	test.equal(config.settings.volcano.pValue, 3, 'should keep a saved cutoff')
	test.equal(config.settings.volcano.foldChangeCutoff, 0.3, 'should add the other defaults')
	test.deepEqual(
		config.settings.geneSetOverlap,
		{ collection: '', numSets: 20, maxQ: 0.05 },
		'should have the gene sets of a dataset with a collection'
	)
	const other: any = { vocabApi: { termdbConfig: { queries: { singleCell: termdbConfig.queries.singleCell } } } }
	test.notOk((await getPlotConfig(opts, other)).settings.geneSetOverlap, 'and none without one')
	for (const key of ['sample', 'categoryName']) {
		try {
			await getPlotConfig({ ...opts, [key]: undefined }, app)
			test.fail(`should refuse no ${key}`)
		} catch (e: any) {
			test.ok(e.message.includes('a sample and a cell category'), `should refuse no ${key}`)
		}
	}
	test.end()
})

tape('getAnalysisChartType()', test => {
	test.equal(getAnalysisChartType(SINGLECELL_CELLTYPE), 'singleCellDiffExpression', 'should be this plot')
	test.equal(getAnalysisLabel(SINGLECELL_CELLTYPE, termdbConfig), 'Gene Expression', 'should be named for the genes')
	test.end()
})

tape('the volcano of a list of genes', async (test: any) => {
	const holder: any = select(document.body).append('div')
	const header = holder.append('div')
	const gene = (gene_name: string, fold_change: number, p: number) => ({
		gene_name,
		fold_change,
		original_p_value: p,
		adjusted_p_value: p
	})
	const data = [gene('UP', 2, 1e-5), gene('UP2', 0.5, 1e-4), gene('DOWN', -3, 1e-6), gene('FLAT', 0.26, 1)]
	const requests: string[] = []
	const tested: string[] = []
	const originalFetch = window.fetch
	window.fetch = async (input: any, init?: any) => {
		const url = typeof input == 'string' ? input : input.url
		const getBody = async () =>
			init?.body || (input instanceof Request && (await input.clone().text())) || decodeURIComponent(url)
		if (url.includes('genesetOverrepresentation')) {
			tested.push(await getBody())
			return new Response(JSON.stringify({ num_pathways: 0, pathways: [] }), {
				headers: { 'Content-Type': 'application/json' }
			})
		}
		if (!url.includes('singleCell/DEgenes')) return originalFetch(input, init)
		requests.push(await getBody())
		return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' } })
	}
	const vocabApi: any = { vocab: { genome: 'g', dslabel: `d${Math.random()}` }, termdbConfig, create: () => vocabApi }
	const app: any = {
		vocabApi,
		opts: { genome: { termdbs: { msigdb: { release: '1', analysisGenesetGroups: [{ label: 'H', value: 'H' }] } } } },
		getState: () => appState,
		isAbortError: () => false,
		deregister: () => undefined,
		dispatch: () => undefined
	}
	const config: any = { ...(await getPlotConfig(opts, app)), id: 'scDeTest', chartType: 'singleCellDiffExpression' }
	let appState: any = { plots: [config], termfilter: {} }
	const api = await componentInit({ app, id: config.id, holder: holder.append('div'), header })
	let sequenceId = 0
	const update = async () => {
		await api.update({ action: { type: 'filter_replace', sequenceId: ++sequenceId }, appState })
		// the gene sets are not waited for
		await new Promise(resolve => setTimeout(resolve, 50))
	}
	const caption = () => holder.select('[data-testid="sjpp-singleCellDiffExpression-volcano-header"]').text()

	await update()
	test.ok(header.text().includes('DIFFERENTIAL GENE EXPRESSION ANALYSIS'), 'should be named for the genes')
	test.ok(caption().includes('3 significant genes (2 up / 1 down)'), 'should count the significant genes')
	test.ok(holder.text().includes('Not in Cluster 3'), 'should name the other cells')
	test.equal(holder.selectAll('[id="sjpp-diff-analysis-tabs"]').size(), 0, 'should have no tabs')
	test.notOk(requests[0].includes('volcanoRender'), 'should ask for every gene')

	const volcano = { ...config.settings.volcano, foldChangeCutoff: 1 }
	appState = { ...appState, plots: [{ ...config, settings: { ...config.settings, volcano } }] }
	await update()
	test.ok(caption().includes('2 significant genes (1 up / 1 down)'), 'should apply another cutoff')
	test.equal(requests.length, 1, 'should not ask for the genes again')
	test.deepEqual(
		['UP,UP2', 'DOWN', 'UP'].map(genes => tested.some(body => new RegExp(`${genes}("|&|$)`).test(body))),
		[true, true, true],
		'should find the gene sets of the significant genes, and again after the cutoff'
	)
	test.equal(tested.length, 3, 'should not ask again for the direction whose genes are the same')

	window.fetch = originalFetch
	if (test._ok) {
		api.destroy?.()
		holder.remove()
	}
	test.end()
})
