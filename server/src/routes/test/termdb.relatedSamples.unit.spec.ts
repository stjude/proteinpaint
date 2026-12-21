import tape from 'tape'
import Database from 'better-sqlite3'
import { getAuthApi, authApi } from '#src/auth.js'
import { guardDb } from '#src/sql.ts'
import { payload, relateSamples, validRequest, type SampleRow } from '../termdb.relatedSamples.ts'

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

/*
Tests:
	validRequest()
	relateSamples(): a sample of a patient
	relateSamples(): a root sample without child samples
	relateSamples(): a sample not passing the filter
	relateSamples(): a sample whose parent does not pass the filter
	relateSamples(): a dataset without sample ancestry
	termdb/relatedSamples: derives ancestry from the termdb sample list
	termdb/relatedSamples: the complete hierarchy of a dataset gives the parents
	termdb/relatedSamples: returns sample lookup errors
	termdb/relatedSamples: the canGetSamplesByName() hook of a dataset decides
*/

/** a patient (type 1) with a sample (2) that has a PDX sample (3) */
const names = { 1: 'P1', 2: '10', 3: '9', 4: 'S2', 5: 'S2-pdx', 6: 'P2', 7: 'X' }
const types = { 1: 1, 2: 2, 3: 2, 4: 2, 5: 2, 6: 1, 7: 2 }
const getName = id => names[id]
const getType = id => types[id]
/** rows as get_samples_ancestry() gives them: P1 > [10, 9, S2 > S2-pdx], P2 alone; P1 listed again as a root */
const rows: SampleRow[] = [
	{ id: 1, ancestor_id: null },
	{ id: 2, ancestor_id: 1 },
	{ id: 3, ancestor_id: 1 },
	{ id: 4, ancestor_id: 1 },
	{ id: 5, ancestor_id: 4 },
	{ id: 6, ancestor_id: null },
	{ id: 1, ancestor_id: null }
]
const sampleNames = (r: any) => r.samples.map(s => s.sampleName)

tape('\n', function (test) {
	test.comment('-***- #routes/termdb.relatedSamples -***-')
	test.end()
})

tape('validRequest()', test => {
	const q = { genome: 'hg38', dslabel: 'ds' }
	test.deepEqual(validRequest({ ...q, sampleId: 41 }), { ...q, sampleId: 41 }, 'Should accept a number')
	test.deepEqual(validRequest({ ...q, sampleId: '41' }), { ...q, sampleId: 41 }, 'Should convert a GET string')
	for (const sampleId of [undefined, '', 'abc', 1.5, null])
		test.throws(
			() => validRequest({ ...q, sampleId }),
			/sampleId/,
			`Should reject sampleId=${JSON.stringify(sampleId)}`
		)
	test.deepEqual(
		validRequest({ ...q, sampleName: 'S1' }),
		{ ...q, sampleName: 'S1' },
		'Should accept a sample name in place of an id'
	)
	test.throws(() => validRequest({ ...q, sampleName: '' }), /sampleName/, 'Should reject an empty sampleName')
	test.throws(
		() => validRequest({ ...q, sampleName: 41 }),
		/sampleName/,
		'Should reject a sampleName that is not a string'
	)
	test.throws(
		() => validRequest({ ...q, sampleId: 41, sampleName: 'S1' }),
		/cannot both/,
		'Should reject a sampleId together with a sampleName'
	)
	test.end()
})

tape('relateSamples(): a sample of a patient', test => {
	const r: any = relateSamples(rows, 5, getName, getType)
	test.deepEqual(
		sampleNames(r),
		['P1', '9', '10', 'S2', 'S2-pdx'],
		'Should list the patient, then the samples under it in tree order, numeric names in numeric order'
	)
	test.deepEqual(r.root, { sampleId: 1, sampleName: 'P1', sampleType: 1 }, 'Should give the patient as the root')
	test.deepEqual(r.samples[0], r.root, 'Should list the patient as a sample like the others, without a parent')
	test.deepEqual(
		r.samples.map(s => s.sampleType),
		[1, 2, 2, 2, 2],
		'Should give each sample the id of its sample type'
	)
	test.deepEqual(
		r.samples.slice(1).map(s => s.parentId),
		[1, 1, 1, 4],
		'Should give each sample the id of its parent: the patient, or the sample that it is under'
	)
	test.deepEqual(
		sampleNames(relateSamples(rows, 1, getName, getType)),
		sampleNames(r),
		'Should list the same for the patient'
	)
	test.end()
})

tape('relateSamples(): a root sample without child samples', test => {
	const r: any = relateSamples(rows, 6, getName, getType)
	test.deepEqual(sampleNames(r), ['P2'], 'Should list a patient without child samples')
	test.deepEqual(r.root, r.samples[0], 'Should give the patient as the root')
	test.end()
})

tape('relateSamples(): a sample not passing the filter', test => {
	test.deepEqual(relateSamples(rows, 7, getName, getType), { samples: [] }, 'Should give no samples')
	test.end()
})

tape('relateSamples(): a sample whose parent does not pass the filter', test => {
	const r: any = relateSamples(
		rows.filter(r => r.id != 4),
		5,
		getName,
		getType
	)
	test.deepEqual(sampleNames(r), ['S2-pdx'], 'Should list the sample under its listed ancestor only')
	test.deepEqual(r.root, { sampleId: 5, sampleName: 'S2-pdx', sampleType: 2 }, 'Should give the sample as the root')
	test.end()
})

tape('relateSamples(): a dataset without sample ancestry', test => {
	const r: any = relateSamples([{ id: 2 }, { id: 3 }], 3, getName, () => undefined)
	test.deepEqual(sampleNames(r), ['9'], 'Should list the sample only')
	test.deepEqual(r.root, { sampleId: 3, sampleName: '9' }, 'Should give the sample as the root')
	test.end()
})

tape('termdb/relatedSamples: derives ancestry from the termdb sample list', async test => {
	await ensureOpenAuth()
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, name TEXT);
		INSERT INTO sampleidmap VALUES (10, 'P1'), (20, '10');
	`)
	const sampleNamesById = new Map([
		[10, 'P1'],
		[20, '10']
	])
	const sampleTypesById = new Map([
		[10, 1],
		[20, 2]
	])
	// no sample has an alias at first
	const sampleAliasesById = new Map<number, string[]>()
	const ds = {
		cohort: {
			db: { connection },
			termdb: {
				displaySampleIds: true,
				hasSampleAncestry: true,
				sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } },
				q: {
					id2sampleRefs: id => ({
						ancestors: id === 20 ? [{ ancestor_id: 10 }] : []
					}),
					id2sampleName: id => sampleNamesById.get(id),
					sampleName2id: name => [...sampleNamesById].find(([, n]) => n === name)?.[0],
					id2sampleType: id => sampleTypesById.get(id),
					id2sampleAliases: id => sampleAliasesById.get(id)
				}
			}
		},
		sampleId2Name: sampleNamesById,
		sampleId2Type: sampleTypesById
	}
	if (!payload.init) throw new Error('relatedSamples route is not initialized')
	const handler = payload.init({ app: {}, genome: {}, genomes: { hg38: { datasets: { ds } } } })
	let result
	try {
		await handler({ query: { genome: 'hg38', dslabel: 'ds', sampleId: 20 } }, { send: data => (result = data) })
		const related = {
			samples: [
				{ sampleId: 10, sampleName: 'P1', sampleType: 1 },
				{ sampleId: 20, sampleName: '10', sampleType: 2, parentId: 10 }
			],
			root: { sampleId: 10, sampleName: 'P1', sampleType: 1 }
		}
		test.deepEqual(result, related, 'should return related samples with their ancestry')
		await handler({ query: { genome: 'hg38', dslabel: 'ds', sampleName: '10' } }, { send: data => (result = data) })
		test.deepEqual(result, related, 'should return the same for the sample by its name')
		await handler({ query: { genome: 'hg38', dslabel: 'ds', sampleName: 'none' } }, { send: data => (result = data) })
		test.deepEqual(result, { samples: [] }, 'should return no sample for a name that is not of a sample')

		// the sample has aliases, its root has none
		sampleAliasesById.set(20, ['A10', 'B10'])
		await handler({ query: { genome: 'hg38', dslabel: 'ds', sampleId: 20 } }, { send: data => (result = data) })
		test.deepEqual(
			result,
			{ samples: [related.samples[0], { ...related.samples[1], aliases: ['A10', 'B10'] }], root: related.root },
			'should return the aliases of a sample that has them'
		)
	} finally {
		connection.close()
	}
	test.end()
})

tape('termdb/relatedSamples: the complete hierarchy of a dataset gives the parents', async test => {
	await ensureOpenAuth()
	// a patient > visit > specimen > two samples; the refs of a sample name the patient alone
	const sampleNamesById = new Map([
		[1, 'P1'],
		[2, 'P1_1'],
		[3, 'P1_1_BM'],
		[4, 'P1_1_BM_neg'],
		[5, 'P1_1_BM_pos']
	])
	const sampleTypesById = new Map([
		[1, 1],
		[2, 2],
		[3, 3],
		[4, 4],
		[5, 4]
	])
	const sampleAncestry = [
		{ sample_id: 2, ancestor_id: 1, distance: 1 },
		{ sample_id: 3, ancestor_id: 2, distance: 1 },
		{ sample_id: 3, ancestor_id: 1, distance: 2 },
		{ sample_id: 4, ancestor_id: 1, distance: 3 },
		{ sample_id: 4, ancestor_id: 2, distance: 2 },
		{ sample_id: 4, ancestor_id: 3, distance: 1 },
		{ sample_id: 5, ancestor_id: 3, distance: 1 },
		{ sample_id: 5, ancestor_id: 2, distance: 2 },
		{ sample_id: 5, ancestor_id: 1, distance: 3 }
	]
	const getDs = (filterSamples?: () => Promise<Set<number>>) => ({
		cohort: {
			termdb: {
				displaySampleIds: true,
				hasSampleAncestry: true,
				sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 2 }, 4: { parent_id: 3 } },
				sampleAncestry,
				...(filterSamples ? { filterSamples } : {}),
				q: {
					id2sampleRefs: id => ({ ancestors: id === 1 ? [] : [{ ancestor_id: 1 }] }),
					id2sampleName: id => sampleNamesById.get(id),
					sampleName2id: name => [...sampleNamesById].find(([, n]) => n === name)?.[0],
					id2sampleType: id => sampleTypesById.get(id)
				}
			}
		},
		sampleName2Id: new Map([...sampleNamesById].map(([id, name]) => [name, id])),
		sampleId2Name: sampleNamesById,
		sampleId2Type: sampleTypesById
	})
	if (!payload.init) throw new Error('relatedSamples route is not initialized')
	const query = { genome: 'hg38', dslabel: 'ds', sampleId: 4 }
	let result
	const all = payload.init({ app: {}, genome: {}, genomes: { hg38: { datasets: { ds: getDs() } } } })
	await all({ query }, { send: data => (result = data) })
	test.deepEqual(
		result.samples.map(s => [s.sampleName, s.parentId]),
		[
			['P1', undefined],
			['P1_1', 1],
			['P1_1_BM', 2],
			['P1_1_BM_neg', 3],
			['P1_1_BM_pos', 3]
		],
		'should give each sample its nearest ancestor as the parent, and not the patient that its refs name'
	)
	test.deepEqual(result.root, { sampleId: 1, sampleName: 'P1', sampleType: 1 }, 'should give the patient as the root')

	// the specimen does not pass the filter
	const filtered = payload.init({
		app: {},
		genome: {},
		genomes: { hg38: { datasets: { ds: getDs(async () => new Set([2, 4, 5])) } } }
	})
	// a filter on the cohort, which is of no sample type
	const filter = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tag: 'cohortFilter', tvs: {} }] }
	await filtered({ query: { ...query, filter } }, { send: data => (result = data) })
	test.deepEqual(
		result.samples.map(s => [s.sampleName, s.parentId]),
		[
			// the patient is listed as the root of the samples that pass the filter
			['P1', undefined],
			['P1_1', 1],
			['P1_1_BM_neg', 2],
			['P1_1_BM_pos', 2]
		],
		'should give a sample whose parent does not pass the filter its nearest ancestor that does'
	)
	test.end()
})

tape('termdb/relatedSamples: returns sample lookup errors', async test => {
	await ensureOpenAuth()
	const ds = {
		cohort: {
			termdb: {
				displaySampleIds: true,
				filterSamples: async () => {
					throw 'sample lookup failed'
				}
			}
		},
		sampleName2Id: new Map()
	}
	if (!payload.init) throw new Error('relatedSamples route is not initialized')
	const handler = payload.init({ app: {}, genome: {}, genomes: { hg38: { datasets: { ds } } } })
	const res = mkRes()
	await handler({ query: { genome: 'hg38', dslabel: 'ds', sampleId: 20, filter: { lst: [{ type: 'tvs' }] } } }, res)
	test.deepEqual(res.data, { status: 400, error: 'sample lookup failed' }, 'should return the lookup error')
	test.equal(res.statusCode, 400, 'should respond with HTTP 400')
	test.end()
})

tape('termdb/relatedSamples: the canGetSamplesByName() hook of a dataset decides', async test => {
	await ensureOpenAuth()
	/** a dataset without sample ancestry, whose filter lists samples 20 and 21 */
	const mkDs = (canGetSamplesByName?: any) => ({
		cohort: {
			termdb: {
				canGetSamplesByName,
				filterSamples: async () => new Set([20, 21]),
				q: { id2sampleName: id => `S${id}`, id2sampleType: () => undefined }
			}
		},
		sampleName2Id: new Map([
			['S20', 20],
			['S21', 21],
			['S22', 22]
		])
	})
	const send = async (ds: any, sampleId: number) => {
		if (!payload.init) throw new Error('relatedSamples route is not initialized')
		const handler = payload.init({ app: {}, genome: {}, genomes: { hg38: { datasets: { ds } } } })
		const res = mkRes()
		await handler({ query: { genome: 'hg38', dslabel: 'ds', sampleId, filter: { lst: [{ type: 'tvs' }] } } }, res)
		return res
	}
	test.deepEqual(
		(
			await send(
				mkDs(() => true),
				20
			)
		).data,
		{ samples: [{ sampleId: 20, sampleName: 'S20' }], root: { sampleId: 20, sampleName: 'S20' } },
		'should return a listed sample when the hook allows, without displaySampleIds'
	)
	test.deepEqual(
		(
			await send(
				mkDs(() => true),
				22
			)
		).data,
		{ samples: [] },
		'should not return a sample that does not pass the filter when the hook allows'
	)
	const denied = await send(
		mkDs(() => false),
		20
	)
	test.deepEqual(
		denied.data,
		{ status: 401, error: 'Requires sign in to access samples' },
		'should deny when the hook returns false'
	)
	test.equal(denied.statusCode, 401, 'should respond with HTTP 401 when the hook denies')
	test.deepEqual(
		(await send(mkDs(), 20)).data,
		{ status: 401, error: 'Requires sign in to access samples' },
		'should deny without the hook when the dataset does not display sample ids'
	)
	test.end()
})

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
