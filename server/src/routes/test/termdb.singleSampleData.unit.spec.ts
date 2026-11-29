import tape from 'tape'
import { getAuthApi, authApi } from '#src/auth.js'
import { setSupportedChartTypes } from '#src/termdb.server.init.ts'
import { payload, validRequest, getCohortKey, isCallerChartSupported } from '../termdb.singleSampleData.ts'

/*
Tests:
	validRequest()
	getCohortKey()
	isCallerChartSupported(): default chart support
	isCallerChartSupported(): ds chart overrides
	isCallerChartSupported(): a callback by cohort and role
	isCallerChartSupported(): missing request or ds info
	termdb/singleSampleData: responses
*/

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

const rows = [{ term_id: 'sex', value: 'Male', jsondata: '{"name":"Sex","type":"categorical"}' }]
const selectCohort = { term: { id: 'subcohort', type: 'multivalue' }, values: [{ keys: ['ABC'] }, { keys: ['XYZ'] }] }

/** a filter that selects the subcohorts with these keys, as the mass app filter */
function cohortFilter(keys: string[]) {
	return {
		type: 'tvslst',
		join: 'and',
		in: true,
		lst: [
			{ type: 'tvs', tvs: { term: selectCohort.term, values: keys.map(key => ({ key })) } },
			{ type: 'tvs', tvs: { term: { id: 'sex' }, values: [{ key: 'Male' }] } }
		]
	}
}

/** a ds with the chart support of setSupportedChartTypes(), from preset term type counts by cohort */
function mkDs(
	opts: { cohorts?: string[]; selectCohort?: any; override?: any; commonCharts?: any; queries?: any } = {}
) {
	const termtypeByCohort = Object.fromEntries((opts.cohorts || ['']).map(c => [c, { categorical: 1 }]))
	const ds: any = {
		label: 'ds',
		queries: opts.queries,
		isSupportedChartOverride: opts.override,
		commonCharts: opts.commonCharts,
		cohort: {
			termdb: {
				termtypeByCohort,
				selectCohort: opts.selectCohort,
				displaySampleIds: true,
				q: { getSingleSampleData: async () => rows }
			}
		}
	}
	setSupportedChartTypes(ds)
	return ds
}

/** the query of a request, as the auth middleware sets q.__protected__ */
function mkQuery(extra: any = {}, __protected__: any = { forbiddenRoutes: [], clientAuthResult: {} }) {
	return { genome: 'hg38', dslabel: 'ds', sampleId: 41, term_ids: [], __protected__, ...extra }
}

tape('\n', function (test) {
	test.comment('-***- routes/termdb.singleSampleData -***-')
	test.end()
})

tape('validRequest()', test => {
	test.deepEqual(
		validRequest({ genome: 'hg38', dslabel: 'ds', sampleId: '41', term_ids: ['sex', 'age'] }),
		{ genome: 'hg38', dslabel: 'ds', sampleId: 41, term_ids: ['sex', 'age'] },
		'should convert a GET sampleId to a number'
	)
	test.deepEqual(
		validRequest({ genome: 'hg38', dslabel: 'ds', sampleId: 41, term_ids: [] }).term_ids,
		[],
		'should allow an empty term_ids[] for all terms'
	)
	for (const sampleId of [undefined, '', 'abc', 1.5]) {
		test.throws(
			() => validRequest({ genome: 'hg38', dslabel: 'ds', sampleId, term_ids: [] }),
			/sampleId must be an integer/,
			`should reject sampleId=${JSON.stringify(sampleId)}`
		)
	}
	for (const term_ids of [undefined, 'sex', [1], ['']]) {
		test.throws(
			() => validRequest({ genome: 'hg38', dslabel: 'ds', sampleId: 41, term_ids }),
			/term_ids must be an array of term ids/,
			`should reject term_ids=${JSON.stringify(term_ids)}`
		)
	}
	test.throws(() => validRequest({ dslabel: 'ds', sampleId: 41, term_ids: [] }), /genome/, 'should require a genome')
	test.end()
})

tape('getCohortKey()', test => {
	const tdb = { selectCohort }
	test.equal(getCohortKey(undefined, {}), '', 'should be an empty string for a ds without subcohorts')
	test.equal(getCohortKey(cohortFilter(['ABC']), {}), '', 'should ignore a filter for a ds without subcohorts')
	test.equal(getCohortKey(cohortFilter(['ABC']), tdb), 'ABC', 'should be the key of a selected subcohort')
	test.equal(
		getCohortKey(cohortFilter(['XYZ', 'ABC']), tdb),
		'ABC,XYZ',
		'should sort and comma-join the keys of selected subcohorts'
	)
	test.equal(getCohortKey(undefined, tdb), undefined, 'should be undefined without a filter')
	test.equal(
		getCohortKey({ type: 'tvslst', join: '', lst: [] }, tdb),
		undefined,
		'should be undefined for a filter without a subcohort selection'
	)
	test.equal(getCohortKey('{"lst":[]}', tdb), undefined, 'should be undefined for a filter that is not an object')
	test.end()
})

tape('isCallerChartSupported(): default chart support', test => {
	const ds = mkDs()
	const tdb = ds.cohort.termdb
	test.equal(isCallerChartSupported(mkQuery(), tdb), true, 'should be supported by default')
	test.equal(
		isCallerChartSupported(mkQuery({}, { forbiddenRoutes: ['termdb'] }), tdb),
		false,
		'should not be supported when the termdb route is forbidden for the request'
	)
	test.equal(
		isCallerChartSupported(mkQuery({}, { forbiddenRoutes: ['*'] }), tdb),
		false,
		'should not be supported when all routes are forbidden for the request'
	)
	test.end()
})

tape('isCallerChartSupported(): ds chart overrides', test => {
	const off = mkDs({ override: { sampleView: () => false } })
	test.equal(
		isCallerChartSupported(mkQuery(), off.cohort.termdb),
		false,
		'should not be supported when the ds turns off sampleView'
	)

	const offBool = mkDs({ override: { sampleView: false } })
	test.equal(
		isCallerChartSupported(mkQuery(), offBool.cohort.termdb),
		false,
		'should not be supported when the ds sets sampleView to false'
	)

	const swimmer = mkDs({ override: { sampleView: () => false }, queries: { swimmer: {} } })
	test.equal(
		isCallerChartSupported(mkQuery(), swimmer.cohort.termdb),
		true,
		'should be supported for the swimmer chart when sampleView is off'
	)

	const curated = mkDs({ commonCharts: { summary: true } })
	test.equal(
		isCallerChartSupported(mkQuery(), curated.cohort.termdb),
		false,
		'should not be supported when the ds commonCharts{} does not list a caller chart'
	)
	const curatedOn = mkDs({ commonCharts: { summary: true }, override: { sampleView: true } })
	test.equal(
		isCallerChartSupported(mkQuery(), curatedOn.cohort.termdb),
		true,
		'should be supported when a ds override lists a caller chart'
	)
	test.end()
})

tape('isCallerChartSupported(): a callback by cohort and role', test => {
	const ds = mkDs({
		cohorts: ['ABC', 'XYZ', 'ABC,XYZ'],
		selectCohort,
		override: { sampleView: ({ cohort, clientAuthResult }) => clientAuthResult?.[cohort]?.role == 'admin' }
	})
	const tdb = ds.cohort.termdb
	const clientAuthResult = { ABC: { role: 'admin' }, XYZ: { role: 'public' } }
	const q = (keys?: string[]) =>
		mkQuery(keys ? { filter: cohortFilter(keys) } : {}, { forbiddenRoutes: [], clientAuthResult })
	test.equal(isCallerChartSupported(q(['ABC']), tdb), true, 'should be supported for a cohort the role allows')
	test.equal(isCallerChartSupported(q(['XYZ']), tdb), false, 'should not be supported for a cohort the role denies')
	test.equal(
		isCallerChartSupported(q(['XYZ', 'ABC']), tdb),
		false,
		'should evaluate the combined cohort key, not one of its subcohorts'
	)
	test.equal(isCallerChartSupported(q(), tdb), false, 'should not be supported without a subcohort selection')
	test.end()
})

tape('isCallerChartSupported(): missing request or ds info', test => {
	const ds = mkDs({ cohorts: ['ABC'], selectCohort })
	const tdb = ds.cohort.termdb
	test.equal(
		isCallerChartSupported(mkQuery({ filter: cohortFilter(['ABC']) }), tdb),
		true,
		'should be supported for a known cohort (control)'
	)
	for (const key of ['XYZ', 'constructor', '__proto__']) {
		test.equal(
			isCallerChartSupported(mkQuery({ filter: cohortFilter([key]) }), tdb),
			false,
			`should not be supported for a cohort key='${key}' that is not in termtypeByCohort`
		)
	}
	test.equal(
		isCallerChartSupported(mkQuery({ filter: cohortFilter(['ABC']) }, null), tdb),
		false,
		'should not be supported without q.__protected__'
	)
	test.equal(
		isCallerChartSupported(mkQuery({ filter: cohortFilter(['ABC']) }, { clientAuthResult: {} }), tdb),
		false,
		'should not be supported without q.__protected__.forbiddenRoutes[]'
	)
	test.equal(
		isCallerChartSupported(mkQuery(), { q: { getSupportedChartTypes: () => ({ '': ['sampleView'] }) } }),
		false,
		'should not be supported for a ds that supplies its own getSupportedChartTypes()'
	)
	test.end()
})

tape('termdb/singleSampleData: responses', async test => {
	await ensureOpenAuth()
	const supported = mkDs()
	const chartOff = mkDs({ override: { sampleView: () => false } })
	const noQuery = mkDs()
	delete noQuery.cohort.termdb.q.getSingleSampleData
	const noDisplay = mkDs()
	noDisplay.cohort.termdb.displaySampleIds = false
	const genomes = { hg38: { datasets: { supported, chartOff, noQuery, noDisplay } } }
	if (!payload.init) throw new Error('singleSampleData route is not initialized')
	const handler = payload.init({ app: {}, genome: {}, genomes })

	const send = async (dslabel: string) => {
		let result
		await handler({ query: mkQuery({ dslabel }) }, { send: data => (result = data) })
		return result
	}
	test.deepEqual(await send('supported'), rows, 'should return the term values of the sample')
	test.deepEqual(
		await send('chartOff'),
		{ status: 403, error: 'not supported on this dataset' },
		'should deny a ds that does not support a caller chart'
	)
	test.deepEqual(
		await send('noQuery'),
		{ status: 403, error: 'not supported on this dataset' },
		'should deny a ds without the sample annotation query'
	)
	test.deepEqual(
		await send('noDisplay'),
		{ status: 401, error: 'Requires sign in to access the sample data' },
		'should deny a ds that cannot display sample data'
	)
	test.deepEqual(
		await send('missing'),
		{ status: 400, error: 'invalid genome or dataset' },
		'should deny an unknown dataset'
	)
	test.end()
})
