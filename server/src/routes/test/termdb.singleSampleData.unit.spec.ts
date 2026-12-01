import tape from 'tape'
import { getAuthApi, authApi } from '#src/auth.js'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'
import { setSupportedChartTypes } from '#src/termdb.server.init.ts'
import {
	payload,
	validRequest,
	getCohortKey,
	isCallerChartSupported,
	canGetSampleData,
	isListedSample,
	isListedSampleName
} from '../termdb.singleSampleData.ts'

/*
Tests:
	validRequest()
	getCohortKey()
	isCallerChartSupported(): default chart support
	isCallerChartSupported(): ds chart overrides
	isCallerChartSupported(): a callback by cohort and role
	isCallerChartSupported(): missing request or ds info
	isListedSample()
	isListedSampleName()
	canGetSampleData(): uses authApi.canDisplaySampleIds() without a dataset hook
	canGetSampleData(): the dataset hook decides, for a listed sample
	canGetSampleData(): a dataset with getAdditionalFilter(), for a listed sample
	termdb/singleSampleData: responses
	termdb/singleSampleData: a dataset with getAdditionalFilter() allows a listed sample
	termdb/singleSampleData: a dataset hook allows a listed sample
	termdb/singleSampleData: a request through the auth middleware of a server without dataset credentials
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

/** the auth info of a request with no forbidden routes, as from authApi.getNonsensitiveInfo() */
const openInfo = { forbiddenRoutes: [], clientAuthResult: {} }

/** the query of a request */
function mkQuery(extra: any = {}) {
	return { genome: 'hg38', dslabel: 'ds', embedder: 'localhost', sampleId: 41, term_ids: [], ...extra }
}

/** a filter that the ds below resolves to its listed samples */
const listFilter = { type: 'tvslst', join: '', in: true, lst: [{ type: 'tvs' }] }

/** a ds without a db, whose filter lists sample 41 of samples 41 and 42; with the dataset hook, when given */
function mkListingDs(canGetSingleSampleData?: any) {
	const ds = mkDs()
	ds.sampleName2Id = new Map([
		['S41', 41],
		['S42', 42]
	])
	const tdb = ds.cohort.termdb
	tdb.displaySampleIds = false
	tdb.filterSamples = async () => new Set([41])
	if (canGetSingleSampleData) tdb.canGetSingleSampleData = canGetSingleSampleData
	return ds
}

/** an express response that records the status and the sent data */
function mkRes() {
	const res: any = {
		statusCode: 200,
		status(code: number) {
			res.statusCode = code
			return res
		},
		send(data: any) {
			res.data = data
		}
	}
	return res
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
	test.equal(
		validRequest({ genome: 'hg38', dslabel: 'ds', sampleId: 41, term_ids: [] }).sampleId,
		41,
		'should accept a number sampleId'
	)
	for (const sampleId of [undefined, null, '', ' ', 'abc', 1.5, '1.5', '0x29', '4.1e1', true, false, [41], []]) {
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
	test.equal(isCallerChartSupported(mkQuery(), tdb, openInfo), true, 'should be supported by default')
	test.equal(
		isCallerChartSupported(mkQuery(), tdb, { forbiddenRoutes: [] }),
		true,
		'should be supported without a clientAuthResult, as on a server without dataset credentials'
	)
	test.equal(
		isCallerChartSupported(mkQuery(), tdb, { forbiddenRoutes: ['termdb'] }),
		false,
		'should not be supported when the termdb route is forbidden for the request'
	)
	test.equal(
		isCallerChartSupported(mkQuery(), tdb, { forbiddenRoutes: ['*'] }),
		false,
		'should not be supported when all routes are forbidden for the request'
	)
	test.end()
})

tape('isCallerChartSupported(): ds chart overrides', test => {
	const off = mkDs({ override: { sampleView: () => false } })
	test.equal(
		isCallerChartSupported(mkQuery(), off.cohort.termdb, openInfo),
		false,
		'should not be supported when the ds turns off sampleView'
	)

	const offBool = mkDs({ override: { sampleView: false } })
	test.equal(
		isCallerChartSupported(mkQuery(), offBool.cohort.termdb, openInfo),
		false,
		'should not be supported when the ds sets sampleView to false'
	)

	const swimmer = mkDs({ override: { sampleView: () => false }, queries: { swimmer: {} } })
	test.equal(
		isCallerChartSupported(mkQuery(), swimmer.cohort.termdb, openInfo),
		true,
		'should be supported for the swimmer chart when sampleView is off'
	)

	const curated = mkDs({ commonCharts: { summary: true } })
	test.equal(
		isCallerChartSupported(mkQuery(), curated.cohort.termdb, openInfo),
		false,
		'should not be supported when the ds commonCharts{} does not list a caller chart'
	)
	const curatedOn = mkDs({ commonCharts: { summary: true }, override: { sampleView: true } })
	test.equal(
		isCallerChartSupported(mkQuery(), curatedOn.cohort.termdb, openInfo),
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
	const info = { forbiddenRoutes: [], clientAuthResult }
	const q = (keys?: string[]) => mkQuery(keys ? { filter: cohortFilter(keys) } : {})
	test.equal(isCallerChartSupported(q(['ABC']), tdb, info), true, 'should be supported for a cohort the role allows')
	test.equal(
		isCallerChartSupported(q(['XYZ']), tdb, info),
		false,
		'should not be supported for a cohort the role denies'
	)
	test.equal(
		isCallerChartSupported(q(['XYZ', 'ABC']), tdb, info),
		false,
		'should evaluate the combined cohort key, not one of its subcohorts'
	)
	test.equal(isCallerChartSupported(q(), tdb, info), false, 'should not be supported without a subcohort selection')
	test.end()
})

tape('isCallerChartSupported(): missing request or ds info', test => {
	const ds = mkDs({ cohorts: ['ABC'], selectCohort })
	const tdb = ds.cohort.termdb
	test.equal(
		isCallerChartSupported(mkQuery({ filter: cohortFilter(['ABC']) }), tdb, openInfo),
		true,
		'should be supported for a known cohort (control)'
	)
	for (const key of ['XYZ', 'constructor', '__proto__']) {
		test.equal(
			isCallerChartSupported(mkQuery({ filter: cohortFilter([key]) }), tdb, openInfo),
			false,
			`should not be supported for a cohort key='${key}' that is not in termtypeByCohort`
		)
	}
	test.equal(
		isCallerChartSupported(mkQuery({ filter: cohortFilter(['ABC']) }), tdb, undefined),
		false,
		'should not be supported without auth info'
	)
	test.equal(
		isCallerChartSupported(mkQuery({ filter: cohortFilter(['ABC']) }), tdb, { clientAuthResult: {} }),
		false,
		'should not be supported without a forbiddenRoutes[] in the auth info'
	)
	test.equal(
		isCallerChartSupported(mkQuery(), { q: { getSupportedChartTypes: () => ({ '': ['sampleView'] }) } }, openInfo),
		false,
		'should not be supported for a ds that supplies its own getSupportedChartTypes()'
	)
	test.end()
})

tape('isListedSample()', async test => {
	await ensureOpenAuth()
	const ds = mkListingDs()
	test.equal(await isListedSample(mkQuery({ filter: listFilter }), ds), true, 'should be true for a listed sample')
	test.equal(
		await isListedSample(mkQuery({ sampleId: 42, filter: listFilter }), ds),
		false,
		'should be false for a sample that does not pass the filter'
	)
	test.equal(
		await isListedSample(mkQuery({ sampleId: 43 }), ds),
		false,
		'should be false for a sample that is not in the dataset'
	)
	const q = mkQuery({ filter: listFilter })
	await isListedSample(q, ds)
	test.deepEqual(q, mkQuery({ filter: listFilter }), 'should not change the request query')

	// only the filter and __protected__ of the request are used for the list
	let listQuery
	ds.cohort.termdb.filterSamples = async q => {
		listQuery = q
		return new Set([41])
	}
	const __protected__ = { isUserLoggedIn: false }
	await isListedSample(mkQuery({ filter: listFilter, __protected__, skipSampleFiltering: true }), ds)
	test.equal(listQuery?.__protected__, __protected__, 'should list the samples with the __protected__ of the request')
	test.equal(
		await isListedSample(mkQuery({ sampleId: 42, filter: listFilter, skipSampleFiltering: true }), ds),
		false,
		'should not use another key of the request for the list'
	)
	test.end()
})

tape('isListedSampleName()', async test => {
	await ensureOpenAuth()
	const ds = mkListingDs()
	const q = mkQuery({ filter: listFilter })
	test.equal(await isListedSampleName(q, ds, 'S41'), true, 'should be true for a listed sample')
	test.equal(
		await isListedSampleName(q, ds, 'S42'),
		false,
		'should be false for a sample that does not pass the filter'
	)
	test.equal(await isListedSampleName(q, ds, 'S43'), false, 'should be false for a sample that is not in the dataset')
	test.equal(await isListedSampleName(q, ds, '41'), false, 'should be false for the id of a listed sample')
	for (const name of ['constructor', '__proto__', 'toString', ''])
		test.equal(await isListedSampleName(q, ds, name), false, `should be false for the name '${name}'`)
	test.deepEqual(q, mkQuery({ filter: listFilter }), 'should not change the request query')

	// only the filter and __protected__ of the request are used for the list
	let listQuery
	ds.cohort.termdb.filterSamples = async q => {
		listQuery = q
		return new Set([41])
	}
	const __protected__ = { isUserLoggedIn: false }
	await isListedSampleName(mkQuery({ filter: listFilter, __protected__, skipSampleFiltering: true }), ds, 'S41')
	test.equal(listQuery?.__protected__, __protected__, 'should list the samples with the __protected__ of the request')
	test.equal(
		await isListedSampleName(mkQuery({ filter: listFilter, skipSampleFiltering: true }), ds, 'S42'),
		false,
		'should not use another key of the request for the list'
	)
	test.end()
})

tape('canGetSampleData(): uses authApi.canDisplaySampleIds() without a dataset hook', async test => {
	await ensureOpenAuth()
	const req = { query: mkQuery({ sampleId: 42, filter: listFilter }) }
	const ds = mkListingDs()
	test.equal(await canGetSampleData(req, ds), false, 'should deny when the dataset does not display sample ids')
	ds.cohort.termdb.displaySampleIds = true
	test.equal(
		await canGetSampleData(req, ds),
		true,
		'should allow when the dataset displays sample ids, without checking the sample list'
	)
	test.end()
})

tape('termdb/singleSampleData: a dataset with getAdditionalFilter() allows a listed sample', async test => {
	await ensureOpenAuth()
	const ds = mkListingDs()
	ds.cohort.termdb.displaySampleIds = true
	ds.cohort.termdb.getAdditionalFilter = () => undefined
	if (!payload.init) throw new Error('singleSampleData route is not initialized')
	const handler = payload.init({ app: {}, genome: {}, genomes: { hg38: { datasets: { ds } } } })
	const send = async (sampleId: number) => {
		const res = mkRes()
		await handler({ query: mkQuery({ sampleId, filter: listFilter }) }, res)
		return res
	}
	test.deepEqual((await send(41)).data, rows, 'should return the term values of a listed sample')
	const unlisted = await send(42)
	test.deepEqual(
		unlisted.data,
		{ status: 401, error: 'Requires sign in to access the sample data' },
		'should deny a sample that the request does not list'
	)
	test.equal(unlisted.statusCode, 401, 'should respond with HTTP 401 for a sample that the request does not list')
	test.end()
})

tape('canGetSampleData(): a dataset with getAdditionalFilter(), for a listed sample', async test => {
	await ensureOpenAuth()
	const ds = mkListingDs()
	ds.cohort.termdb.displaySampleIds = true
	ds.cohort.termdb.getAdditionalFilter = () => undefined
	const listed = { query: mkQuery({ filter: listFilter }) }
	const unlisted = { query: mkQuery({ sampleId: 42, filter: listFilter }) }
	test.equal(await canGetSampleData(listed, ds), true, 'should allow a listed sample')
	test.equal(await canGetSampleData(unlisted, ds), false, 'should deny a sample that the request does not list')
	test.equal(
		await canGetSampleData({ query: mkQuery({ sampleId: 43, filter: listFilter }) }, ds),
		false,
		'should deny a sample that is not in the dataset'
	)
	ds.cohort.termdb.displaySampleIds = false
	test.equal(
		await canGetSampleData(listed, ds),
		false,
		'should deny a listed sample when the dataset does not display sample ids'
	)
	test.end()
})

tape('canGetSampleData(): the dataset hook decides, for a listed sample', async test => {
	await ensureOpenAuth()
	let hookArg
	const req = { query: mkQuery({ filter: listFilter, __protected__: { isUserLoggedIn: false } }) }
	const ds = mkListingDs(q => {
		hookArg = q
		return true
	})
	test.equal(await canGetSampleData(req, ds), true, 'should allow a listed sample when the hook returns true')
	test.equal(hookArg, req.query, 'should call the hook with req.query')
	test.equal(
		await canGetSampleData({ query: mkQuery({ sampleId: 42, filter: listFilter }) }, ds),
		false,
		'should deny a sample that the request does not list, when the hook returns true'
	)
	test.equal(
		await canGetSampleData(
			req,
			mkListingDs(async () => true)
		),
		true,
		'should allow a listed sample when an async hook resolves to true'
	)
	const displayed = mkListingDs(() => false)
	displayed.cohort.termdb.displaySampleIds = true
	test.equal(
		await canGetSampleData(req, displayed),
		false,
		'should deny when the hook returns false, even with displaySampleIds'
	)
	test.equal(
		await canGetSampleData(
			req,
			mkListingDs(() => 1)
		),
		false,
		'should deny a truthy non-boolean'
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
		const res = mkRes()
		await handler({ query: mkQuery({ dslabel }) }, res)
		if (res.data?.status) test.equal(res.statusCode, res.data.status, `should respond with HTTP ${res.data.status}`)
		return res.data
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

tape('termdb/singleSampleData: a dataset hook allows a listed sample', async test => {
	await ensureOpenAuth()
	const ds = mkListingDs(() => true)
	if (!payload.init) throw new Error('singleSampleData route is not initialized')
	const handler = payload.init({ app: {}, genome: {}, genomes: { hg38: { datasets: { ds } } } })
	const send = async (sampleId: number) => {
		const res = mkRes()
		await handler({ query: mkQuery({ sampleId, filter: listFilter }) }, res)
		return res
	}
	test.deepEqual((await send(41)).data, rows, 'should return the term values of a listed sample')
	const unlisted = await send(42)
	test.deepEqual(
		unlisted.data,
		{ status: 401, error: 'Requires sign in to access the sample data' },
		'should deny a sample that the request does not list'
	)
	test.equal(unlisted.statusCode, 401, 'should respond with HTTP 401 for a sample that the request does not list')
	test.end()
})

tape(
	'termdb/singleSampleData: a request through the auth middleware of a server without dataset credentials',
	async test => {
		await ensureOpenAuth()
		test.equal(authApi, AuthApiOpen, 'should use the auth api of a server without dataset credentials (control)')
		let setProtectedProps
		AuthApiOpen.maySetAuthRoutes({ use: fn => (setProtectedProps = fn) }, {}, '', {})
		if (!payload.init) throw new Error('singleSampleData route is not initialized')
		const ds = mkDs({ cohorts: ['ABC'], selectCohort })
		const handler = payload.init({ app: {}, genome: {}, genomes: { hg38: { datasets: { ds } } } })

		const send = async (query: any) => {
			const req = { cookies: {}, query }
			setProtectedProps(req, {}, () => {})
			const res = mkRes()
			await handler(req, res)
			return res.data
		}
		test.deepEqual(
			await send(mkQuery({ filter: cohortFilter(['ABC']) })),
			rows,
			'should return the term values of the sample'
		)
		test.deepEqual(
			await send(mkQuery()),
			{ status: 403, error: 'not supported on this dataset' },
			'should still deny a request without a subcohort selection'
		)
		test.end()
	}
)
