import tape from 'tape'
import { resolveTarget } from '../chartButtonTarget.ts'

/* Tests
	a target that is a testid is not changed
	a chart button target is the testid of the button that the dataset names
	a chart type that has no label function is an error
*/

tape('\n', test => {
	test.comment('-***- tutorials/mass/chartButtonTarget -***-')
	test.end()
})

tape('a target that is a testid is not changed', test => {
	test.equal(resolveTarget('sjpp-chart-btn-sample-matrix', { termdbConfig: {} }), 'sjpp-chart-btn-sample-matrix')
	test.end()
})

tape('a chart button target is the testid of the button that the dataset names', test => {
	const state = (termdbConfig: any, activeCohort?: number) => ({ termdbConfig, activeCohort })
	test.equal(
		resolveTarget('chart-btn:dictionary', state({ queries: {} })),
		'sjpp-chart-btn-data-variables',
		'Should find Data Variables'
	)
	test.equal(
		resolveTarget('chart-btn:dictionary', state({})),
		'sjpp-chart-btn-data-dictionary',
		'Should find Data Dictionary'
	)
	test.equal(
		resolveTarget('chart-btn:dictionary', state({ queries: {}, renamedChartTypes: { dictionary: 'Look Up' } })),
		'sjpp-chart-btn-look-up',
		'Should find the button that the dataset renamed'
	)
	const plots = [{ name: 'My TSNE' }]
	test.equal(
		resolveTarget('chart-btn:sampleScatter', state({ scatterplots: plots })),
		'sjpp-chart-btn-my-tsne',
		'Should find the button of the one plot'
	)
	test.equal(
		resolveTarget(
			'chart-btn:sampleScatter',
			state({ scatterplots: plots, supportedChartTypes: { '': ['dynamicScatter'] } })
		),
		'sjpp-chart-btn-sample-scatter',
		'Should find Sample Scatter when the dataset also plots two variables'
	)
	const cohorts = {
		scatterplots: plots,
		selectCohort: { values: [{ keys: ['A'] }, { keys: ['B'] }] },
		supportedChartTypes: { A: ['dynamicScatter'], B: ['summary'] }
	}
	test.equal(
		resolveTarget('chart-btn:sampleScatter', state(cohorts, 0)),
		'sjpp-chart-btn-sample-scatter',
		'Should use the active cohort'
	)
	test.equal(
		resolveTarget('chart-btn:sampleScatter', state(cohorts, 1)),
		'sjpp-chart-btn-my-tsne',
		'Should use the other cohort'
	)
	test.equal(
		resolveTarget('chart-btn:regression', state({ supportedChartTypes: { '': ['regression', 'cox'] } })),
		'sjpp-chart-btn-cox-regression',
		'Should find Cox Regression when Cox is the only method'
	)
	test.equal(
		resolveTarget('chart-btn:regression', state({ supportedChartTypes: { '': ['regression', 'cox', 'linear'] } })),
		'sjpp-chart-btn-regression-analysis',
		'Should find Regression Analysis when there are several methods'
	)
	test.end()
})

tape('a chart type that has no label function is an error', test => {
	for (const type of ['summary', 'constructor']) {
		test.throws(
			() => resolveTarget(`chart-btn:${type}`, { termdbConfig: {} }),
			/not a chart button/,
			`Should reject '${type}'`
		)
	}
	test.end()
})
