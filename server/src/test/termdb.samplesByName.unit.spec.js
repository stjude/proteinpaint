import tape from 'tape'
import Database from 'better-sqlite3'
import { getAuthApi, authApi } from '../auth.js'
import { guardDb } from '../sql.ts'
import {
	addParentSamples,
	canListSamples,
	getSamplesByName,
	isAllowedByDsHook
} from '../routes/termdb.getSamplesByName.ts'

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

tape('getSamplesByName(): includes ancestry without a filter', async t => {
	await ensureOpenAuth()
	const parentId = 10
	const sampleId = 20
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, name TEXT);
		INSERT INTO sampleidmap VALUES (10, 'sample-10'), (20, 'sample-20');
	`)
	const ds = {
		cohort: {
			db: { connection },
			termdb: {
				displaySampleIds: true,
				hasSampleAncestry: true,
				q: {
					id2sampleRefs: id => (id === sampleId ? { ancestors: [{ ancestor_id: parentId }] } : { ancestors: [] })
				}
			}
		},
		sampleId2Name: new Map([
			[parentId, 'sample-10'],
			[sampleId, 'sample-20']
		]),
		sampleId2Type: new Map([[sampleId, 2]])
	}
	let result

	try {
		result = await getSamplesByName({}, ds)

		t.deepEqual(
			result,
			{
				'sample-10': {
					id: parentId,
					name: 'sample-10',
					ancestor_id: undefined,
					ancestor_name: undefined,
					sample_type: undefined
				},
				'sample-20': {
					id: sampleId,
					name: 'sample-20',
					ancestor_id: parentId,
					ancestor_name: 'sample-10',
					sample_type: 2
				}
			},
			'should include the nearest ancestor and sample type for all unfiltered samples'
		)
	} finally {
		connection.close()
	}
	t.end()
})

tape('getSamplesByName(): applies limits to db-less samples', async t => {
	await ensureOpenAuth()
	const ds = {
		cohort: {
			termdb: {
				displaySampleIds: true,
				hasSampleAncestry: true,
				sampleTypes: [null, { id: 1 }, { id: 2 }],
				filterSamples: async () => new Set([20]),
				q: {
					id2sampleRefs: id => ({
						ancestors: id === 20 ? [{ ancestor_id: 10 }] : []
					})
				}
			}
		},
		sampleName2Id: new Map([
			['parent', 10],
			['included', 20]
		]),
		sampleId2Name: new Map([
			[10, 'parent'],
			[20, 'included']
		]),
		sampleId2Type: new Map([
			[10, 1],
			[20, 2]
		])
	}
	let result

	result = await getSamplesByName(
		{ filter: { lst: [{ type: 'tvs' }] }, sampleMapping: 'parentToChildren', sampleTypes: [2] },
		ds
	)

	t.deepEqual(Object.keys(result), ['included', 'parent'], 'should include permitted samples and their root')
	t.deepEqual(
		result.included,
		{ id: 20, name: 'included', ancestor_id: 10, ancestor_name: 'parent', sample_type: 2 },
		'should preserve sample identity and ancestry metadata'
	)
	t.deepEqual(
		result.parent,
		{ id: 10, name: 'parent', ancestor_id: undefined, ancestor_name: undefined, sample_type: 1 },
		'should include the root family entry'
	)
	t.end()
})

tape('addParentSamples(): includes all unique ancestors', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				q: {
					id2sampleRefs: id => ({
						ancestors:
							id === 20
								? [{ ancestor_id: 10 }, { ancestor_id: 30 }]
								: id === 10
								? [{ ancestor_id: 5 }]
								: id === 30
								? [{ ancestor_id: 5 }]
								: []
					})
				}
			}
		},
		sampleId2Name: new Map([
			[5, 'grandparent'],
			[10, 'parent'],
			[20, 'child'],
			[30, 'sibling']
		])
	}
	const samples = [
		{ id: 20, name: 'child' },
		{ id: 30, name: 'sibling' }
	]

	addParentSamples(samples, ds)

	t.deepEqual(
		samples,
		[
			{ id: 20, name: 'child' },
			{ id: 30, name: 'sibling' },
			{ id: 10, name: 'parent' },
			{ id: 5, name: 'grandparent' }
		],
		'should add each ancestor once, including transitive ancestors'
	)
	t.end()
})

tape('getSamplesByName(): returns basic entries without sample ancestry', async t => {
	await ensureOpenAuth()
	const ds = {
		cohort: {
			termdb: {
				displaySampleIds: true,
				filterSamples: async () => new Set([20])
			}
		},
		sampleName2Id: new Map([['included', 20]]),
		sampleId2Name: new Map([[20, 'included']])
	}
	let result

	result = await getSamplesByName({ filter: { lst: [{ type: 'tvs' }] } }, ds)

	t.deepEqual(result, { included: { id: 20, name: 'included' } }, 'should return only sample identity')
	t.end()
})

tape('getSamplesByName(): propagates errors', async t => {
	const ds = {
		cohort: {
			termdb: {
				filterSamples: async () => {
					throw 'sample lookup failed'
				}
			}
		},
		sampleName2Id: new Map()
	}
	try {
		await getSamplesByName({ filter: { lst: [{ type: 'tvs' }] } }, ds)
		t.fail('should propagate the lookup error')
	} catch (error) {
		t.equal(error, 'sample lookup failed', 'should propagate the lookup error')
	}
	t.end()
})

tape('canListSamples(): uses authApi.canDisplaySampleIds() without a dataset hook', async t => {
	await ensureOpenAuth()
	const req = { query: {} }
	t.equal(
		await canListSamples(req, { cohort: { termdb: { displaySampleIds: true } } }),
		true,
		'should allow when the dataset displays sample ids'
	)
	t.equal(
		await canListSamples(req, { cohort: { termdb: {} } }),
		false,
		'should deny when the dataset does not display sample ids'
	)
	t.end()
})

tape('canListSamples(): the dataset hook decides', async t => {
	await ensureOpenAuth()
	const req = { query: { dslabel: 'ds1', __protected__: { isUserLoggedIn: false } } }
	let hookArg
	const allowed = await canListSamples(req, {
		cohort: {
			termdb: {
				canGetSamplesByName: q => {
					hookArg = q
					return true
				}
			}
		}
	})
	t.equal(allowed, true, 'should allow when the hook returns true, without displaySampleIds')
	t.equal(hookArg, req.query, 'should call the hook with req.query')
	const asyncDs = { cohort: { termdb: { canGetSamplesByName: async () => true } } }
	t.equal(await canListSamples(req, asyncDs), true, 'should allow when an async hook resolves to true')
	t.equal(
		await canListSamples(req, { cohort: { termdb: { displaySampleIds: true, canGetSamplesByName: () => false } } }),
		false,
		'should deny when the hook returns false, even with displaySampleIds'
	)
	t.end()
})

tape('canListSamples(): denies on a non-true hook result or a hook error', async t => {
	await ensureOpenAuth()
	const req = { query: {} }
	const getDs = canGetSamplesByName => ({ cohort: { termdb: { displaySampleIds: true, canGetSamplesByName } } })
	const truthyDs = getDs(() => 1)
	t.equal(await canListSamples(req, truthyDs), false, 'should deny a truthy non-boolean')
	const asyncTruthyDs = getDs(async () => 1)
	t.equal(await canListSamples(req, asyncTruthyDs), false, 'should deny an async hook that resolves to a non-boolean')
	const throwingDs = getDs(() => {
		throw 'hook error'
	})
	// throws before its first await, so the returned Promise is already rejected
	const rejectingDs = getDs(async () => {
		throw 'hook error'
	})
	const lateRejectingDs = getDs(async () => {
		await null
		throw 'hook error'
	})
	// mute the logged hook errors, and restore console.log before the assertions, which tape prints with it
	const consoleLog = console.log
	console.log = () => {}
	const results = []
	try {
		for (const ds of [throwingDs, rejectingDs, lateRejectingDs]) results.push(await canListSamples(req, ds))
	} finally {
		console.log = consoleLog
	}
	t.deepEqual(results, [false, false, false], 'should deny when a sync hook throws or an async hook rejects')
	t.end()
})

tape('isAllowedByDsHook(): denies when the termdb routes are forbidden for the request', async t => {
	await ensureOpenAuth()
	const req = { query: { dslabel: 'ds1' } }
	let calls = 0
	const hook = () => {
		calls++
		return true
	}
	t.equal(await isAllowedByDsHook(req, hook), true, 'should allow with the auth info of the request (control)')
	t.equal(await isAllowedByDsHook(req, hook, { forbiddenRoutes: [] }), true, 'should allow without a forbidden route')
	t.equal(
		await isAllowedByDsHook(req, hook, { forbiddenRoutes: ['burden'] }),
		true,
		'should allow when only a non-termdb route is forbidden'
	)
	calls = 0
	for (const route of ['termdb', '*']) {
		t.equal(
			await isAllowedByDsHook(req, hook, { forbiddenRoutes: [route] }),
			false,
			`should deny when the '${route}' route is forbidden`
		)
	}
	t.equal(await isAllowedByDsHook(req, hook, {}), false, 'should deny auth info without a forbiddenRoutes[]')
	t.equal(calls, 0, 'should not call the hook when it denies for the auth info')
	t.end()
})
