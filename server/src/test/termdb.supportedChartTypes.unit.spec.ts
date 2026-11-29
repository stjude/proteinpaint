import tape from 'tape'
import { getAuthApi, authApi } from '#src/auth.js'
import { setSupportedChartTypes } from '../termdb.server.init.ts'

/*
Tests:
	getSupportedChartTypes() and isChartSupported() - boolean and callback chart support, by cohort
	getSupportedChartTypes() and isChartSupported() - ds commonCharts{} replaces the defaults
	isChartSupported() - unknown chart types and cohorts
*/

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

const authInfo = { forbiddenRoutes: [], clientAuthResult: {} }

/** a ds with preset term type counts by cohort, so that no db is needed */
function mkDs(commonCharts: any, override?: any) {
	const ds: any = {
		commonCharts,
		isSupportedChartOverride: override,
		cohort: { termdb: { termtypeByCohort: { ABC: { float: 2 }, XYZ: { categorical: 1 } }, q: {} } }
	}
	setSupportedChartTypes(ds)
	return ds.cohort.termdb.q
}

tape('\n', t => {
	t.comment('-***- termdb.server.init supported chart types -***-')
	t.end()
})

tape('getSupportedChartTypes() and isChartSupported() - boolean and callback chart support, by cohort', async t => {
	await ensureOpenAuth()
	const q = mkDs(
		{
			on: true,
			off: false,
			numeric: ({ cohortTermTypes }) => cohortTermTypes.numeric > 0,
			byCohort: ({ cohort }) => cohort == 'XYZ',
			byRoute: ({ forbiddenRoutes }) => !forbiddenRoutes.includes('termdb')
		},
		{ off: true, on: () => false }
	)
	t.deepEqual(
		q.getSupportedChartTypes({ query: { dslabel: 'ds', embedder: 'localhost' } }),
		{ ABC: ['off', 'numeric', 'byRoute'], XYZ: ['off', 'byCohort', 'byRoute'] },
		'should list the chart types by cohort, with the ds overrides applied'
	)
	t.equal(q.isChartSupported('numeric', 'ABC', authInfo), true, 'should pass the cohort term types to a callback')
	t.equal(q.isChartSupported('numeric', 'XYZ', authInfo), false, 'should be false for a cohort without numeric terms')
	t.equal(q.isChartSupported('byCohort', 'XYZ', authInfo), true, 'should pass the cohort to a callback')
	t.equal(
		q.isChartSupported('byRoute', 'ABC', { forbiddenRoutes: ['termdb'] }),
		false,
		'should pass the auth info to a callback'
	)
	t.equal(q.isChartSupported('off', 'ABC', authInfo), true, 'should use a boolean override')
	t.equal(q.isChartSupported('on', 'ABC', authInfo), false, 'should use a callback override')
	t.end()
})

tape('getSupportedChartTypes() and isChartSupported() - ds commonCharts{} replaces the defaults', async t => {
	await ensureOpenAuth()
	const q = mkDs({ summary: true })
	t.deepEqual(
		q.getSupportedChartTypes({ query: { dslabel: 'ds', embedder: 'localhost' } }),
		{ ABC: ['summary'], XYZ: ['summary'] },
		'should only list the ds commonCharts{}'
	)
	t.equal(q.isChartSupported('sampleView', 'ABC', authInfo), false, 'should not use a default chart type')
	t.equal(mkDs(undefined).isChartSupported('sampleView', 'ABC', authInfo), true, 'should use the defaults otherwise')
	t.end()
})

tape('isChartSupported() - unknown chart types and cohorts', t => {
	const q = mkDs({ on: true, notCallable: 'yes' })
	t.equal(q.isChartSupported('on', 'ABC', authInfo), true, 'should be true for a known chart type and cohort (control)')
	for (const cohort of ['', 'ABC,XYZ', 'constructor', '__proto__', undefined]) {
		t.equal(q.isChartSupported('on', cohort, authInfo), false, `should be false for cohort=${JSON.stringify(cohort)}`)
	}
	for (const chartType of ['unknown', 'constructor', 'toString', undefined]) {
		t.equal(
			q.isChartSupported(chartType, 'ABC', authInfo),
			false,
			`should be false for chartType=${JSON.stringify(chartType)}`
		)
	}
	t.equal(q.isChartSupported('notCallable', 'ABC', authInfo), false, 'should be false for a value that is not callable')
	t.end()
})
