import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { getAuthApi, authApi } from '#src/auth.js'
import { genomes } from '#src/initGenomesDs.js'
import {
	api,
	payload,
	canGetSampleMutations,
	getAssayDts,
	NoSampleMutationData,
	validate_query_singleSampleMutation
} from '../termdb.singleSampleMutation.ts'

/*
Tests:
	the route has the samples middleware
	canGetSampleMutations(): a dataset without a hook
	canGetSampleMutations(): the dataset hook decides, for a listed sample
	canGetSampleMutations(): a dataset with getAdditionalFilter(), for a listed sample
	termdb/singleSampleMutation: responses
	getAssayDts(): the genomic alteration assays of a sample
	termdb/singleSampleMutation: a sample without mutation data
	the folder getter: a sample without a readable file
*/

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

const mlst = [{ dt: 1, gene: 'KRAS', mname: 'G12C', class: 'M' }]

/** a filter that the ds below resolves to its listed samples */
const listFilter = { type: 'tvslst', join: '', in: true, lst: [{ type: 'tvs' }] }

/** a ds without a db, with the samples S41 and S42, of which a filter lists S41; termdb: more of ds.cohort.termdb */
function mkDs(termdb: any = {}) {
	return {
		label: 'ds',
		queries: { singleSampleMutation: { get: async () => ({ mlst }) } },
		sampleName2Id: new Map([
			['S41', 41],
			['S42', 42]
		]),
		// no driver kb
		__driverKb: null,
		cohort: { termdb: { filterSamples: async () => new Set([41]), ...termdb } }
	}
}

/** a request for the mutations of a sample */
function mkReq(sample: string, extra: any = {}) {
	return { query: { genome: 'hg38', dslabel: 'ds', embedder: 'localhost', sample, filter: listFilter, ...extra } }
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
	test.comment('-***- routes/termdb.singleSampleMutation -***-')
	test.end()
})

tape('the route has the samples middleware', test => {
	test.deepEqual(
		(api.middlewares || []).map((m: any) => m.protectedRoute),
		['samples'],
		'should determine the login for sample data before the handler'
	)
	test.end()
})

tape('canGetSampleMutations(): a dataset without a hook', async test => {
	await ensureOpenAuth()
	// S42 does not pass the filter: without a hook or getAdditionalFilter(), the sample list is not checked
	const req = mkReq('S42')
	test.equal(
		await canGetSampleMutations(req, mkDs({ displaySampleIds: true })),
		true,
		'should allow when the dataset displays sample ids'
	)
	test.equal(
		await canGetSampleMutations(req, mkDs({ displaySampleIds: () => true })),
		true,
		'should allow when displaySampleIds() returns true'
	)
	test.equal(
		await canGetSampleMutations(req, mkDs({ displaySampleIds: false })),
		false,
		'should deny when the dataset does not display sample ids'
	)
	test.equal(
		await canGetSampleMutations(req, mkDs({ displaySampleIds: () => false })),
		false,
		'should deny when displaySampleIds() returns false'
	)
	test.equal(
		await canGetSampleMutations(req, mkDs()),
		true,
		'should allow a logged in request when the dataset does not set displaySampleIds'
	)
	const noCohort: any = mkDs()
	delete noCohort.cohort
	test.equal(
		await canGetSampleMutations(req, noCohort),
		true,
		'should allow a logged in request for a ds without a cohort'
	)

	// as a request without a session on a dataset with a termdb credential
	const calls: any[] = []
	const auth: any = {
		isUserLoggedIn: (...args) => (calls.push(['isUserLoggedIn', ...args]), false),
		canDisplaySampleIds: (...args) => (calls.push(['canDisplaySampleIds', ...args]), false)
	}
	const noDisplaySetting = mkDs()
	test.equal(
		await canGetSampleMutations(req, noDisplaySetting, auth),
		false,
		'should deny a request that is not logged in, when the dataset does not set displaySampleIds'
	)
	test.deepEqual(
		calls.pop(),
		['isUserLoggedIn', req, noDisplaySetting, true],
		'should require the login of a termdb credential of the dataset'
	)
	const display = mkDs({ displaySampleIds: true })
	test.equal(
		await canGetSampleMutations(req, display, auth),
		false,
		'should deny a request that authApi.canDisplaySampleIds() denies'
	)
	test.deepEqual(calls.pop(), ['canDisplaySampleIds', req, display], 'should ask authApi.canDisplaySampleIds()')
	test.end()
})

tape('canGetSampleMutations(): the dataset hook decides, for a listed sample', async test => {
	await ensureOpenAuth()
	let hookArg
	const req = mkReq('S41')
	const ds = mkDs({
		displaySampleIds: false,
		canGetSingleSampleData: q => {
			hookArg = q
			return true
		}
	})
	test.equal(await canGetSampleMutations(req, ds), true, 'should allow a listed sample when the hook returns true')
	test.equal(hookArg, req.query, 'should call the hook with req.query')
	test.equal(
		await canGetSampleMutations(mkReq('S42'), ds),
		false,
		'should deny a sample that the request does not list, when the hook returns true'
	)
	test.equal(await canGetSampleMutations(mkReq('S43'), ds), false, 'should deny a sample that is not in the dataset')
	test.equal(
		await canGetSampleMutations(req, mkDs({ canGetSingleSampleData: async () => true })),
		true,
		'should allow a listed sample when an async hook resolves to true'
	)
	test.equal(
		await canGetSampleMutations(req, mkDs({ displaySampleIds: true, canGetSingleSampleData: () => false })),
		false,
		'should deny when the hook returns false, even with displaySampleIds'
	)
	test.equal(
		await canGetSampleMutations(req, mkDs({ canGetSingleSampleData: () => 1 })),
		false,
		'should deny a truthy non-boolean'
	)
	test.end()
})

tape('canGetSampleMutations(): a dataset with getAdditionalFilter(), for a listed sample', async test => {
	await ensureOpenAuth()
	const ds = mkDs({ displaySampleIds: true, getAdditionalFilter: () => undefined })
	test.equal(await canGetSampleMutations(mkReq('S41'), ds), true, 'should allow a listed sample')
	test.equal(
		await canGetSampleMutations(mkReq('S42'), ds),
		false,
		'should deny a sample that the request does not list'
	)
	ds.cohort.termdb.displaySampleIds = false
	test.equal(
		await canGetSampleMutations(mkReq('S41'), ds),
		false,
		'should deny a listed sample when the dataset does not display sample ids'
	)
	test.end()
})

tape('termdb/singleSampleMutation: responses', async test => {
	await ensureOpenAuth()
	const datasets = {
		open: mkDs({ displaySampleIds: true }),
		noDisplay: mkDs({ displaySampleIds: false }),
		hook: mkDs({ canGetSingleSampleData: () => true }),
		noQuery: { label: 'noQuery' }
	}
	for (const n in genomes) delete genomes[n]
	genomes.hg38 = { datasets }
	try {
		const handler = (payload.init as any)({ genomes })
		const send = async (dslabel: string, sample: string) => {
			const res = mkRes()
			await handler(mkReq(sample, { dslabel }), res)
			return res
		}
		const denied = { status: 401, error: 'Requires sign in to access the sample data' }

		const open = await send('open', 'S42')
		test.deepEqual(open.data, { mlst }, 'should return the mutations of a sample')
		test.equal(open.statusCode, 200, 'should respond with HTTP 200')

		const noDisplay = await send('noDisplay', 'S41')
		test.deepEqual(noDisplay.data, denied, 'should deny a ds that cannot display sample data')
		test.equal(noDisplay.statusCode, 401, 'should respond with HTTP 401 when denied')

		test.deepEqual((await send('hook', 'S41')).data, { mlst }, 'should return the mutations of a listed sample')
		const unlisted = await send('hook', 'S42')
		test.deepEqual(unlisted.data, denied, 'should deny a sample that the request does not list')
		test.equal(unlisted.statusCode, 401, 'should respond with HTTP 401 for a sample that the request does not list')

		const noQuery = await send('noQuery', 'S41')
		test.deepEqual(
			noQuery.data,
			{ status: 400, error: 'not supported on this dataset' },
			'should respond with an error for a ds without the query'
		)
		test.equal(noQuery.statusCode, 200, 'should respond with the default HTTP status for another error')

		let called = false
		datasets.noDisplay.queries.singleSampleMutation.get = async () => {
			called = true
			return { mlst }
		}
		await send('noDisplay', 'S41')
		test.equal(called, false, 'should not call the getter of the dataset for a denied request')
	} finally {
		for (const n in genomes) delete genomes[n]
	}
	test.end()
})

/** ds.assayAvailability.byDt as mds3.init.js fills it, with the assayed samples by id: snvindel by origin, of which
somatic is split by sample type; fusion by sample type; cnv as one term; and gene expression, not an alteration assay */
function mkByDt() {
	const leaf = (...ids: number[]) => ({ yesSamples: new Set(ids), noSamples: new Set() })
	return {
		1: { byOrigin: { germline: leaf(41), somatic: { bySampleType: { 2: leaf(), 3: leaf(42) } } } },
		2: { bySampleType: { 2: leaf(41) } },
		4: leaf(41, 42),
		3: leaf(41, 42, 43)
	}
}

tape('getAssayDts(): the genomic alteration assays of a sample', test => {
	const ds: any = {
		...mkDs(),
		sampleName2Id: new Map([
			['S41', 41],
			['S42', 42],
			['S43', 43]
		]),
		assayAvailability: { byDt: mkByDt() }
	}
	test.deepEqual(getAssayDts(ds, 'S41'), [1, 4, 2], 'should list the dts of a sample assayed by origin and sample type')
	test.deepEqual(getAssayDts(ds, 'S42'), [1, 4], 'should list a dt of an origin that is split by sample type')
	test.deepEqual(getAssayDts(ds, 'S43'), [], 'should not list a dt that is not of a genomic alteration')
	test.deepEqual(getAssayDts(ds, 'unknown'), [], 'should list none for a sample that the dataset does not have')
	test.deepEqual(getAssayDts(ds, '41'), [], 'should not take a sample name as a sample id')
	test.equal(getAssayDts(mkDs(), 'S41'), undefined, 'should be undefined for a ds without assay availability')
	test.equal(
		getAssayDts({ ...mkDs(), assayAvailability: { file: 'f', assays: [] } }, 'S41'),
		undefined,
		'should be undefined for a ds with assay availability that is not by dt'
	)
	// a dataset that keeps the assayed samples by name
	const byName = { assayAvailability: { byDt: { 4: { yesSamples: new Set(['case1']) } } } }
	test.deepEqual(getAssayDts(byName, 'case1'), [4], 'should list the dt of a sample that is kept by its name')
	test.end()
})

tape('termdb/singleSampleMutation: a sample without mutation data', async test => {
	await ensureOpenAuth()
	const noData = async () => {
		throw new NoSampleMutationData()
	}
	const mkNoDataDs = (termdb: any, ds: any = {}) => ({
		...mkDs(termdb),
		queries: { singleSampleMutation: { get: noData } },
		...ds
	})
	const assayAvailability = { byDt: mkByDt() }
	const datasets = {
		assays: mkNoDataDs({ displaySampleIds: true }, { assayAvailability }),
		noAssays: mkNoDataDs({ displaySampleIds: true }),
		noDisplay: mkNoDataDs({ displaySampleIds: false }, { assayAvailability }),
		hook: mkNoDataDs({ canGetSingleSampleData: () => true }, { assayAvailability }),
		failing: {
			...mkDs({ displaySampleIds: true }),
			queries: {
				singleSampleMutation: {
					get: async () => {
						throw 'cannot get the data'
					}
				}
			},
			assayAvailability
		}
	}
	for (const n in genomes) delete genomes[n]
	genomes.hg38 = { datasets }
	try {
		const handler = (payload.init as any)({ genomes })
		const send = async (dslabel: string, sample: string) => {
			const res = mkRes()
			await handler(mkReq(sample, { dslabel }), res)
			return res
		}
		const error = 'no mutation data for this sample'

		const assayed = await send('assays', 'S41')
		test.deepEqual(
			assayed.data,
			{ status: 400, error, assayDts: [1, 4, 2] },
			'should respond with the error and the assays of the sample'
		)
		test.equal(assayed.statusCode, 200, 'should respond with the default HTTP status')
		test.deepEqual(
			(await send('assays', 'S43')).data,
			{ status: 400, error, assayDts: [] },
			'should respond with no assay for a sample without a genomic alteration assay'
		)
		test.deepEqual(
			(await send('noAssays', 'S41')).data,
			{ status: 400, error },
			'should respond without the assays for a ds without assay availability'
		)
		test.deepEqual(
			(await send('failing', 'S41')).data,
			{ status: 400, error: 'cannot get the data' },
			'should respond without the assays for another error of the getter'
		)
		test.equal(
			(await send('noDisplay', 'S41')).data.assayDts,
			undefined,
			'should not respond with the assays of a sample to a denied request'
		)
		test.equal(
			(await send('hook', 'S42')).data.assayDts,
			undefined,
			'should not respond with the assays of a sample that the request does not list'
		)
		test.deepEqual(
			(await send('hook', 'S41')).data.assayDts,
			[1, 4, 2],
			'should respond with the assays of a sample that the request lists'
		)
	} finally {
		for (const n in genomes) delete genomes[n]
	}
	test.end()
})

tape('the folder getter: a sample without a readable file', async test => {
	const tpmasterdir = serverconfig.tpmasterdir
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'singleSampleMutation-'))
	const consoleLog = console.log
	const logged: string[] = []
	try {
		serverconfig.tpmasterdir = dir
		fs.mkdirSync(path.join(dir, 'mutations'))
		fs.writeFileSync(path.join(dir, 'mutations', 'ok'), JSON.stringify(mlst))
		fs.writeFileSync(path.join(dir, 'mutations', 'notJson'), 'GENE1\tp.A1B')
		fs.mkdirSync(path.join(dir, 'mutations', 'isDir'))
		const ds: any = { label: 'ds', queries: { singleSampleMutation: { folder: 'mutations' } } }
		await validate_query_singleSampleMutation(ds, {})
		const get = ds.queries.singleSampleMutation.get

		test.deepEqual(await get({ sample: 'ok' }), { mlst }, 'should return the mutations of a sample with a file')

		// tape also writes with console.log(), so the results are checked after it is restored
		const errors: any = {}
		const noData: any = {}
		console.log = (...args) => logged.push(args.join(' '))
		for (const sample of ['missing', 'notJson', 'isDir']) {
			try {
				await get({ sample })
			} catch (e: any) {
				errors[sample] = e?.message || e
				noData[sample] = e instanceof NoSampleMutationData
			}
		}
		console.log = consoleLog
		for (const sample of ['missing', 'notJson', 'isDir'])
			test.equal(
				errors[sample],
				'no mutation data for this sample',
				`should throw the same message for sample='${sample}'`
			)
		test.deepEqual(
			noData,
			{ missing: true, notJson: false, isDir: false },
			'should throw only the sample without a file as a sample without mutation data'
		)
		test.equal(logged.length, 3, 'should log each error')
		test.ok(
			logged.every(l => l.startsWith('singleSampleMutation of ds, sample=')),
			'should log the dataset and sample of each error'
		)
		test.notOk(logged.join('\n').includes('GENE1'), 'should not log the content of a file')

		for (const sample of ['../mutations/ok', '/etc/hosts', 'a b']) {
			let error
			try {
				await get({ sample })
			} catch (e: any) {
				error = e?.message || e
			}
			test.equal(error, 'invalid sample name', `should reject sample='${sample}'`)
		}
	} finally {
		console.log = consoleLog
		serverconfig.tpmasterdir = tpmasterdir
		fs.rmSync(dir, { recursive: true, force: true })
	}
	test.end()
})
