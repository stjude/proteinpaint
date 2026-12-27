import tape from 'tape'
import { isoformExpressionHandler } from '../handlers/isoformExpression'

/*
isoform volcano row actions: the plots of a row are of the groups of the volcano as they are, which the server maps to the
samples of the isoform expression, with the plot-local filter of the volcano
*/

tape('\n', test => {
	test.comment('-***- volcano isoformExpression row actions -***-')
	test.end()
})

tape('isoform volcano row actions plot the groups of the volcano', async test => {
	const filterGroup = { name: 'a', in: true, filter: { type: 'tvslst', in: true, join: '', lst: [] } }
	const listGroup = { name: 'b', in: true, values: [{ sampleId: 1 }] }
	const launched: any[] = []
	const plotFilter = { type: 'tvslst', in: true, join: '', lst: [] }
	const termdbConfig = { hasSampleAncestry: true, queries: { isoformExpression: { unit: 'TPM' } } }
	const ctx: any = {
		interactions: { launchPlot: (c: any) => launched.push(c) },
		config: { tw: { q: { groups: [filterGroup, listGroup] }, term: { type: 'samplelst' } }, filter: plotFilter },
		termdbConfig,
		queries: termdbConfig.queries
	}
	const actions = isoformExpressionHandler.getRowActions!({ gene_name: 'ENST00000256078.10', gene: 'KRAS' }, ctx)
	for (const a of actions) await a.onClick()
	test.deepEqual(
		launched.map(c => c.childType),
		['violin', 'boxplot'],
		'should launch both plots'
	)
	for (const c of launched) {
		test.deepEqual(c.term2.q.groups, [filterGroup, listGroup], 'should not change the groups')
		test.equal(c.filter, plotFilter, "the volcano's plot-local filter goes to the plot")
		test.equal(c.term.term.isoform, 'ENST00000256078.10', 'the term keeps the id as the DE run reports it')
	}
	test.end()
})
