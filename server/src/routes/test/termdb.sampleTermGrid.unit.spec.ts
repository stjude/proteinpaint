import tape from 'tape'
import Database from 'better-sqlite3'
import { guardDb } from '#src/sql.ts'
import { getAuthApi, authApi } from '#src/auth.js'
import { setSupportedChartTypes } from '#src/termdb.server.init.ts'
import {
	api,
	payload,
	MIN_REFERENCE,
	MAX_TERMS_PER_QUERY,
	validRequest,
	validateTermGrids,
	getTermIds,
	getOtherValues,
	getCohortQueries,
	getOwnSampleIds,
	getReference,
	getQuantile,
	makeGrid,
	getSampleTermGrid
} from '../termdb.sampleTermGrid.ts'

/*
Tests:
	the route requires the session and the sample checks
	validRequest()
	validateTermGrids(): a dataset without grids, and a valid grid
	validateTermGrids(): what it rejects
	getTermIds(): the terms of the cells, then those of the rows
	getQuantile()
	getReference(): the range of the other samples, and the percent of them below the value
	getReference(): other samples with the value of the sample
	getReference(): too few other samples
	getOtherValues(): the sample, missing and special values are left out
	getOwnSampleIds(): the sample, and those above it
	getCohortQueries(): a dataset without a sample hierarchy
	getCohortQueries(): no more terms per request than the most
	getCohortQueries(): the sample types of the terms, in a dataset with a sample hierarchy
	makeGrid(): the cells and the row values of the sample
	getSampleTermGrid(): asks for the other samples by the terms that the sample has a value of
	getSampleTermGrid(): the samples of the sample type of the terms
	getSampleTermGrid(): a sample without a value
	getSampleTermGrid(): a db with a sample hierarchy, and a filter of a term of the samples below
	getSampleTermGrid(): a db, and a term of the samples of a type and of those above them
	getSampleTermGrid(): a db, and a grid of more terms than a statement combines
	termdb/sampleTermGrid: a request that is not served
*/

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

/** two cell types by three markers; cell type B has no term of marker m3, and no term of its own */
const grid = {
	name: 'Marker levels',
	rowLabel: 'Cell type',
	columnLabel: 'Marker',
	rows: [{ name: 'A', termId: 'fracA' }, { name: 'B' }],
	columns: [{ name: 'm1' }, { name: 'm2' }, { name: 'm3' }],
	termIds: [
		['A_m1', 'A_m2', 'A_m3'],
		['B_m1', 'B_m2', null]
	],
	unit: 'mean',
	rowValueLabel: 'Fraction of cells'
}
const termIds = ['A_m1', 'A_m2', 'A_m3', 'B_m1', 'B_m2', 'fracA']

/** the terms of the dictionary: those of the grid as float terms, A_m2 with a special value, and one of another type */
const terms: Record<string, any> = Object.fromEntries(termIds.map(id => [id, { id, name: id, type: 'float' }]))
terms.A_m2.values = { '-1': { label: 'Not measured', uncomputable: true } }
terms.sex = { id: 'sex', name: 'Sex', type: 'categorical' }
const termjsonByOneid = (id: string) => terms[id]

function mkTdb(termGrids?: any) {
	return { sampleView: termGrids === undefined ? {} : { termGrids }, q: { termjsonByOneid } }
}

/** a ds with the grid and the chart support of setSupportedChartTypes(); sampleValues: of the sample of a request;
 * override: the chart overrides of the ds */
function mkDs(sampleValues: Record<string, any> = {}, override?: any) {
	const ds: any = {
		label: 'ds',
		isSupportedChartOverride: override,
		cohort: {
			termdb: {
				termtypeByCohort: { '': { float: 6 } },
				displaySampleIds: true,
				sampleView: { termGrids: [grid] },
				q: {
					termjsonByOneid,
					getSingleSampleData: async (q: any) =>
						q.term_ids
							.filter((id: string) => id in sampleValues)
							.map((id: string) => ({ term_id: id, value: sampleValues[id], jsondata: JSON.stringify(terms[id]) }))
				}
			}
		}
	}
	setSupportedChartTypes(ds)
	return ds
}

/** a ds with a sample hierarchy: the patients (type 1) 4 and 5, each above samples (type 2), 41 and 42 of patient
 * 4; the terms of the cells are of the samples, and the term of the row of the patients */
function mkHierarchyDs(sampleValues: Record<string, any> = {}) {
	const ds = mkDs(sampleValues)
	const tdb = ds.cohort.termdb
	tdb.hasSampleAncestry = true
	tdb.sampleTypes = { 1: { name: 'patient', parent_id: null }, 2: { name: 'sample', parent_id: 1 } }
	tdb.term2SampleType = new Map(termIds.map(id => [id, id == 'fracA' ? 1 : 2]))
	tdb.sampleAncestry = [
		{ sample_id: 41, ancestor_id: 4, distance: 1 },
		{ sample_id: 42, ancestor_id: 4, distance: 1 },
		{ sample_id: 51, ancestor_id: 5, distance: 1 }
	]
	return ds
}

/** a ds with a db: 30 patients (type 1, ids 1001 to 1030), patient i with the value i of each patient term, and
 * each with two samples (type 2, the id of the patient and 1 or 2), three for the first; every sample has
 * kind=keep. patientTermIds: float terms of
 * the patients. The values of the sample of a request are read from the db, as those of the others */
function mkDbDs(patientTermIds: string[]) {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		CREATE TABLE anno_float (sample INTEGER, term_id TEXT, value REAL);
	`)
	const dbTerms: Record<string, any> = {
		kind: { id: 'kind', name: 'Kind', type: 'categorical', values: { keep: { label: 'keep' } } }
	}
	for (const id of patientTermIds) dbTerms[id] = { id, name: id, type: 'float' }
	// a term of the patients and of the samples: patient i has the value i, an even one on its first sample instead
	dbTerms.mixed = { id: 'mixed', name: 'mixed', type: 'float', sampleTypes: [1, 2] }
	const sampleId2Type = new Map<number, number>()
	const sampleAncestry: any[] = []
	const addSample = connection.prepare('INSERT INTO sampleidmap VALUES (?, ?)')
	const addAncestry = connection.prepare('INSERT INTO sample_ancestry VALUES (?, ?, 1)')
	const addKind = connection.prepare(`INSERT INTO anno_categorical VALUES (?, 'kind', 'keep')`)
	const addValue = connection.prepare('INSERT INTO anno_float VALUES (?, ?, ?)')
	connection.transaction(() => {
		for (const i of upTo(30)) {
			const patient = 1000 + i
			addSample.run(patient, 1)
			sampleId2Type.set(patient, 1)
			for (const id of patientTermIds) addValue.run(patient, id, i)
			addValue.run(i % 2 ? patient : patient * 10 + 1, 'mixed', i)
			for (const j of upTo(i == 1 ? 3 : 2)) {
				const sample = patient * 10 + j
				addSample.run(sample, 2)
				sampleId2Type.set(sample, 2)
				addAncestry.run(sample, patient)
				sampleAncestry.push({ sample_id: sample, ancestor_id: patient, distance: 1 })
				addKind.run(sample)
			}
		}
	})()
	const ds: any = {
		label: 'ds',
		sampleId2Type,
		cohort: {
			db: { connection },
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { name: 'patient', plural_name: 'patients', parent_id: null },
					2: { name: 'sample', plural_name: 'samples', parent_id: 1 }
				},
				term2SampleType: new Map(
					Object.keys(dbTerms)
						.filter(id => id != 'mixed')
						.map(id => [id, id == 'kind' ? 2 : 1])
				),
				sampleAncestry,
				q: {
					termjsonByOneid: (id: string) => dbTerms[id],
					id2sampleName: (id: number) => `S${id}`,
					getSingleSampleData: async (q: any) =>
						connection
							.prepare('SELECT term_id, value FROM anno_float WHERE sample = ?')
							.all(q.sampleId)
							.filter((row: any) => q.term_ids.includes(row.term_id))
							.map((row: any) => ({ ...row, jsondata: JSON.stringify(dbTerms[row.term_id]) }))
				}
			}
		}
	}
	return { ds, dbTerms, connection }
}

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

/** n values, 1 to n */
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

tape('\n', function (test) {
	test.comment('-***- routes/termdb.sampleTermGrid -***-')
	test.end()
})

tape('the route requires the session and the sample checks', test => {
	test.equal(api.endpoint, 'termdb/sampleTermGrid', 'should have the endpoint')
	test.deepEqual(
		(api.middlewares || []).map((m: any) => m.protectedRoute),
		['termdb', 'samples'],
		'should have the termdb and the samples middlewares'
	)
	test.end()
})

tape('validRequest()', test => {
	const q = { genome: 'hg38', dslabel: 'ds', grid: 'Marker levels', sampleId: 41 }
	test.deepEqual(validRequest({ ...q, extra: 1 }), q, 'should return the request values')
	test.equal(validRequest({ ...q, sampleId: '41' }).sampleId, 41, 'should convert an integer string of a GET request')
	for (const sampleId of [undefined, '', '4.1', '0x10', true, [41], 4.1])
		test.throws(
			() => validRequest({ ...q, sampleId }),
			/sampleId must be an integer/,
			`should reject sampleId=${JSON.stringify(sampleId)}`
		)
	for (const name of [undefined, '', 3, ['Marker levels']])
		test.throws(() => validRequest({ ...q, grid: name }), /grid must be the name/, `should reject grid=${name}`)
	test.throws(() => validRequest({ ...q, genome: '' }), /genome/, 'should reject a request without a genome')
	test.end()
})

tape('validateTermGrids(): a dataset without grids, and a valid grid', test => {
	test.doesNotThrow(() => validateTermGrids({ q: { termjsonByOneid } }), 'should accept a dataset without sampleView')
	test.doesNotThrow(() => validateTermGrids(mkTdb()), 'should accept a dataset without grids')
	test.doesNotThrow(() => validateTermGrids(mkTdb([grid])), 'should accept a grid of numeric terms')
	test.doesNotThrow(
		() => validateTermGrids(mkTdb([grid, { ...grid, name: 'Another' }])),
		'should accept two grids of the same terms under two names'
	)
	test.end()
})

tape('validateTermGrids(): what it rejects', test => {
	const rejects = (change: any, error: RegExp, message: string) =>
		test.throws(() => validateTermGrids(mkTdb([{ ...grid, ...change }])), error, message)
	test.throws(() => validateTermGrids(mkTdb({})), /not an array/, 'should reject grids that are not an array')
	test.throws(() => validateTermGrids(mkTdb([grid, grid])), /duplicate name/, 'should reject two grids of one name')
	rejects({ name: '' }, /unnamed/, 'should reject a grid without a name')
	rejects({ rowLabel: '' }, /rowLabel or columnLabel/, 'should reject a grid without a row label')
	rejects({ rows: [] }, /rows\[\] missing/, 'should reject a grid without rows')
	rejects({ columns: undefined }, /columns\[\] missing/, 'should reject a grid without columns')
	rejects({ rows: [{ name: 'A' }, {}] }, /unnamed row or column/, 'should reject a row without a name')
	rejects({ termIds: [grid.termIds[0]] }, /one array per row/, 'should reject term ids of fewer rows')
	rejects(
		{ termIds: [grid.termIds[0], ['B_m1', 'B_m2']] },
		/one term id per column/,
		'should reject a row of fewer term ids than columns'
	)
	rejects(
		{ termIds: [grid.termIds[0], ['B_m1', 'A_m1', null]] },
		/A_m1 is used twice/,
		'should reject a term of two cells'
	)
	rejects(
		{ rows: [{ name: 'A', termId: 'A_m1' }, { name: 'B' }] },
		/A_m1 is used twice/,
		'should reject a row term of a cell'
	)
	rejects(
		{ termIds: [grid.termIds[0], ['B_m1', 'sex', null]] },
		/sex .* is not a numeric/,
		'should reject a categorical term'
	)
	rejects(
		{ termIds: [grid.termIds[0], ['B_m1', 'unknown', null]] },
		/unknown .* is not a numeric/,
		'should reject a term that the dictionary does not have'
	)
	rejects(
		{
			termIds: [
				[null, null, null],
				[null, null, null]
			]
		},
		/no term/,
		'should reject a grid without a term'
	)
	test.end()
})

tape('getTermIds(): the terms of the cells, then those of the rows', test => {
	test.deepEqual(getTermIds(grid), termIds, 'should list the terms by row, without the empty cell, then the row term')
	test.end()
})

tape('getQuantile()', test => {
	test.equal(getQuantile([1, 2, 3, 4, 5], 0.5), 3, 'should return the middle value')
	test.equal(getQuantile([1, 2, 3, 4], 0.5), 2.5, 'should return the value between the two middle values')
	test.equal(getQuantile([1, 2, 3, 4, 5], 0), 1, 'should return the least value')
	test.equal(getQuantile([1, 2, 3, 4, 5], 1), 5, 'should return the greatest value')
	test.equal(getQuantile([10, 20], 0.25), 12.5, 'should return a value between two values in proportion')
	test.equal(getQuantile([7], 0.95), 7, 'should return the only value')
	test.end()
})

tape('getReference(): the range of the other samples, and the percent of them below the value', test => {
	// 1 to 101: the percentiles are the values
	const others = upTo(101)
	test.deepEqual(
		getReference(26, others),
		{ n: 101, p05: 6, median: 51, p95: 96, lower: (100 * 25) / 101, percentile: (100 * 25.5) / 101 },
		'should count the values below, and for the percentile half of those equal'
	)
	test.equal(getReference(0, others)?.percentile, 0, 'should be 0 for a value below all')
	test.equal(getReference(1000, others)?.percentile, 100, 'should be 100 for a value above all')
	test.equal(
		getReference(50.5, others)?.percentile,
		(100 * 50) / 101,
		'should count the values below a value between two'
	)
	test.end()
})

tape('getReference(): other samples with the value of the sample', test => {
	const ties = [...Array(10).fill(0), ...Array(10).fill(1)]
	const [least, greatest] = [getReference(0, ties), getReference(1, ties)]
	test.equal(least?.percentile, 25, 'should count half of the equal values at the least value, for the percentile')
	test.equal(least?.lower, 0, 'should count no equal value as lower, at the least value')
	test.equal(greatest?.percentile, 75, 'should count half of the equal values at the greatest value')
	test.equal(greatest?.lower, 50, 'should count the values below only as lower, at the greatest value')
	const same = getReference(0, Array(MIN_REFERENCE).fill(0))
	test.equal(same?.lower, 0, 'should not be higher than any sample when all have the same value')
	test.equal(same?.percentile, 50, 'should be in the middle when all have the same value')
	test.equal(getReference(1000, upTo(101))?.lower, 100, 'should be higher than all for a value above all')
	test.end()
})

tape('getReference(): too few other samples', test => {
	test.equal(getReference(5, upTo(MIN_REFERENCE - 1)), null, 'should have no reference below the least number')
	test.equal(getReference(5, upTo(MIN_REFERENCE))?.n, MIN_REFERENCE, 'should have a reference at the least number')
	test.equal(getReference(5, []), null, 'should have no reference without other samples')
	test.end()
})

tape('getOtherValues(): the sample, missing and special values are left out', test => {
	const twLst = ['A_m1', 'A_m2'].map(id => ({ $id: id, term: terms[id] }))
	const samples = {
		41: { A_m1: { value: 100 }, A_m2: { value: 100 } },
		42: { A_m1: { value: 3 }, A_m2: { value: -1 } },
		43: { A_m1: { value: '1.5' } },
		44: { A_m1: { value: 2 }, A_m2: { value: 0 } },
		45: { A_m1: { value: 'NA' }, A_m2: { value: null } }
	}
	const others = getOtherValues(samples, twLst, new Set(['41']))
	test.deepEqual(others.get('A_m1'), [1.5, 2, 3], 'should sort the numbers of the other samples')
	test.deepEqual(others.get('A_m2'), [0], 'should leave out a special value of the term, and keep 0')
	test.deepEqual(
		getOtherValues(undefined, twLst, new Set(['41'])).get('A_m1'),
		[],
		'should have no values without samples'
	)
	test.deepEqual(
		getOtherValues(samples, twLst, new Set(['41', '44'])).get('A_m1'),
		[1.5, 3],
		'should leave out each id that the values of the sample may be under'
	)
	test.end()
})

tape('getOwnSampleIds(): the sample, and those above it', test => {
	test.deepEqual([...getOwnSampleIds(41, mkDs())], ['41'], 'should be the sample in a dataset without a hierarchy')
	const ds = mkHierarchyDs()
	test.deepEqual([...getOwnSampleIds(41, ds)].sort(), ['4', '41'], 'should add the sample above a sample')
	test.deepEqual([...getOwnSampleIds(4, ds)], ['4'], 'should not add the samples below a sample')
	test.end()
})

tape('getCohortQueries(): a dataset without a sample hierarchy', test => {
	const twLst = termIds.map(id => ({ $id: id, term: terms[id] }))
	test.deepEqual(
		getCohortQueries(twLst, mkDs()),
		[{ terms: twLst }],
		'should ask for the terms in one request, without sample types'
	)
	test.deepEqual(getCohortQueries([], mkDs()), [], 'should have no request without a term')
	test.end()
})

tape('getCohortQueries(): no more terms per request than the most', test => {
	test.ok(MAX_TERMS_PER_QUERY * 2 <= 500, 'should stay under the limit of a db, also with two SELECTs per term')
	const twLst = upTo(MAX_TERMS_PER_QUERY * 2 + 1).map(i => ({ $id: `t${i}`, term: { id: `t${i}`, type: 'float' } }))
	const queries = getCohortQueries(twLst, mkDs())
	test.deepEqual(
		queries.map(query => query.terms.length),
		[MAX_TERMS_PER_QUERY, MAX_TERMS_PER_QUERY, 1],
		'should split the terms of a large grid'
	)
	test.deepEqual(
		queries.flatMap(query => query.terms),
		twLst,
		'should ask for each term once, in order'
	)
	test.deepEqual(
		getCohortQueries(twLst.slice(0, 5), mkDs(), 2).map(query => query.terms.map(tw => tw.$id)),
		[['t1', 't2'], ['t3', 't4'], ['t5']],
		'should split by the size given'
	)
	test.end()
})

tape('getCohortQueries(): the sample types of the terms, in a dataset with a sample hierarchy', test => {
	const ds = mkHierarchyDs()
	const tw = (id: string) => ({ $id: id, term: terms[id] })
	test.deepEqual(
		getCohortQueries([tw('A_m1'), tw('fracA'), tw('A_m2'), tw('B_m1')], ds, 2),
		[
			{ terms: [tw('A_m1'), tw('A_m2')], sampleMapping: 'toSampleTypes', sampleTypes: [2] },
			{ terms: [tw('B_m1')], sampleMapping: 'toSampleTypes', sampleTypes: [2] },
			{ terms: [tw('fracA')], sampleMapping: 'toSampleTypes', sampleTypes: [1] }
		],
		'should ask for the terms of a sample type together, as the samples of that type'
	)
	// two sample types under the patients
	ds.cohort.termdb.sampleTypes[3] = { name: 'model', parent_id: 1 }
	const typed = { $id: 'x', term: { id: 'x', type: 'float', sampleTypes: [3, 2, 3] } }
	test.deepEqual(
		getCohortQueries([typed], ds),
		[{ terms: [typed], sampleMapping: 'toSampleTypes', sampleTypes: [2, 3] }],
		'should use the sample types that a term names, each once, in order'
	)
	const nested = { $id: 'z', term: { id: 'z', type: 'float', sampleTypes: [3, 1, 2] } }
	test.deepEqual(
		getCohortQueries([nested], ds),
		[{ terms: [nested], sampleMapping: 'toSampleTypes', sampleTypes: [1] }],
		'should use the sample type above the others, for a term of a sample type and of those below it'
	)
	const untyped = { $id: 'y', term: { id: 'y', type: 'float' } }
	test.deepEqual(
		getCohortQueries([untyped], ds),
		[{ terms: [untyped] }],
		'should leave the samples to be inferred for a term without a sample type'
	)
	test.end()
})

tape('makeGrid(): the cells and the row values of the sample', test => {
	const sampleValues = new Map([
		['A_m1', 26],
		['A_m3', 0],
		['B_m1', 7],
		['fracA', 0.4]
	])
	const otherValues = new Map([
		['A_m1', upTo(101)],
		['A_m3', upTo(5)],
		['fracA', upTo(30).map(v => v / 100)]
	])
	const data = makeGrid(grid, sampleValues, otherValues)
	test.deepEqual(
		{ ...data, cells: undefined, rowCells: undefined },
		{
			rowLabel: 'Cell type',
			columnLabel: 'Marker',
			rows: ['A', 'B'],
			columns: ['m1', 'm2', 'm3'],
			unit: 'mean',
			rowValueLabel: 'Fraction of cells',
			cells: undefined,
			rowCells: undefined
		},
		'should have the names and the labels of the grid'
	)
	test.deepEqual(
		data.cells[0][0],
		{
			value: 26,
			reference: { n: 101, p05: 6, median: 51, p95: 96, lower: (100 * 25) / 101, percentile: (100 * 25.5) / 101 }
		},
		'should have the value of a cell with its reference'
	)
	test.equal(data.cells[0][1], null, 'should have no cell for a term that the sample has no value of')
	test.deepEqual(
		data.cells[0][2],
		{ value: 0, reference: null },
		'should have a value of 0, without a reference of few samples'
	)
	test.deepEqual(data.cells[1][0], { value: 7, reference: null }, 'should have no reference without other samples')
	test.equal(data.cells[1][2], null, 'should have no cell where the grid has no term')
	test.equal(data.rowCells[0]?.value, 0.4, 'should have the value of the term of a row')
	test.equal(data.rowCells[0]?.reference?.percentile, 100, 'should compare the value of a row')
	test.equal(data.rowCells[1], null, 'should have no value for a row without a term')

	const plain = makeGrid({ ...grid, unit: undefined, rowValueLabel: undefined }, sampleValues, otherValues)
	test.notOk('unit' in plain || 'rowValueLabel' in plain, 'should leave out a unit and a row label that the grid lacks')
	test.end()
})

tape('getSampleTermGrid(): asks for the other samples by the terms that the sample has a value of', async test => {
	// A_m2 is a special value of the term, B_m2 is not a number
	const ds = mkDs({ A_m1: '26', A_m2: -1, B_m1: 7, B_m2: 'NA', fracA: 0.4 })
	const filter = { type: 'tvslst', join: '', in: true, lst: [] }
	const calls: any[] = []
	const getCohortData: any = async (q: any, _ds: any) => {
		calls.push({ q, ds: _ds })
		const samples: Record<string, any> = { 41: { A_m1: { value: 1000 } } }
		for (const v of upTo(101)) samples[100 + v] = { A_m1: { value: v } }
		return { samples }
	}
	const q = { genome: 'hg38', dslabel: 'ds', grid: grid.name, sampleId: 41, filter, __protected__: { x: 1 } }
	const data = await getSampleTermGrid(q, ds, grid, getCohortData)

	test.equal(calls.length, 1, 'should read the samples of the cohort once')
	test.equal(calls[0].ds, ds, 'should read them from the dataset')
	test.equal(calls[0].q.filter, filter, 'should pass the filter of the request')
	test.equal(calls[0].q.__protected__, q.__protected__, 'should pass what the server set on the request')
	test.notOk(
		'sampleMapping' in calls[0].q || 'sampleTypes' in calls[0].q,
		'should not name sample types in a dataset without a sample hierarchy'
	)
	test.deepEqual(
		calls[0].q.terms.map((tw: any) => [tw.$id, tw.term.id, tw.q]),
		['A_m1', 'B_m1', 'fracA'].map(id => [id, id, { mode: 'continuous' }]),
		'should ask for the terms that the sample has a number of, as continuous values'
	)
	test.deepEqual(
		data.cells[0][0],
		{
			value: 26,
			reference: { n: 101, p05: 6, median: 51, p95: 96, lower: (100 * 25) / 101, percentile: (100 * 25.5) / 101 }
		},
		'should compare the value with the other samples, the sample left out'
	)
	test.equal(data.cells[0][1], null, 'should have no cell for a special value of the term')
	test.equal(data.cells[1][1], null, 'should have no cell for a value that is not a number')
	test.deepEqual(data.cells[1][0], { value: 7, reference: null }, 'should have a value without other samples')

	try {
		await getSampleTermGrid(q, ds, grid, (async () => ({ error: 'cannot read' })) as any)
		test.fail('should throw the error of the cohort data')
	} catch (e) {
		test.equal(e, 'cannot read', 'should throw the error of the cohort data')
	}
	test.end()
})

tape('getSampleTermGrid(): the samples of the sample type of the terms', async test => {
	// sample 41 of patient 4, shown with the value of its patient of the term of the row
	const ds = mkHierarchyDs({ A_m1: 26, fracA: 0.4 })
	const filter = { type: 'tvslst', join: '', in: true, lst: [] }
	const calls: any[] = []
	const getCohortData: any = async (q: any) => {
		calls.push(q)
		const samples: Record<string, any> = {}
		if (q.terms[0].$id == 'A_m1') {
			// of the samples: that of the request, another of its patient, and those of other patients
			samples[41] = { A_m1: { value: 1000 } }
			samples[42] = { A_m1: { value: 0 } }
			for (const v of upTo(100)) samples[500 + v] = { A_m1: { value: v } }
		} else {
			// of the patients: that of the sample of the request, and others
			samples[4] = { fracA: { value: 1000 } }
			for (const v of upTo(30)) samples[600 + v] = { fracA: { value: v / 100 } }
		}
		return { samples }
	}
	const q = { genome: 'hg38', dslabel: 'ds', grid: grid.name, sampleId: 41, filter, __protected__: { x: 1 } }
	const data = await getSampleTermGrid(q, ds, grid, getCohortData)
	test.deepEqual(
		calls.map(c => [c.terms.map((tw: any) => tw.$id), c.sampleMapping, c.sampleTypes, c.filter]),
		[
			[['A_m1'], 'toSampleTypes', [2], filter],
			[['fracA'], 'toSampleTypes', [1], filter]
		],
		'should ask for the terms of each sample type as the samples of that type, with the filter'
	)
	test.equal(
		data.cells[0][0]?.reference?.n,
		101,
		'should compare with the other samples, also another of the same patient'
	)
	test.equal(data.cells[0][0]?.reference?.lower, (100 * 26) / 101, 'should leave out the sample of the request')
	test.equal(data.rowCells[0]?.reference?.n, 30, 'should leave out the patient of the sample, for a term of patients')
	test.equal(data.rowCells[0]?.reference?.lower, 100, 'should compare the value with those of the other patients')
	test.end()
})

tape('getSampleTermGrid(): a sample without a value', async test => {
	let called = false
	const getCohortData: any = async () => {
		called = true
		return { samples: {} }
	}
	const q = { genome: 'hg38', dslabel: 'ds', grid: grid.name, sampleId: 41 }
	for (const [values, what] of [
		[{}, 'no value'],
		[{ A_m2: -1, B_m2: 'NA' }, 'no number']
	] as [Record<string, any>, string][]) {
		try {
			await getSampleTermGrid(q, mkDs(values), grid, getCohortData)
			test.fail(`should throw for a sample with ${what}`)
		} catch (e: any) {
			test.deepEqual(e, { status: 404, message: 'no data for this sample' }, `should be status 404 with ${what}`)
		}
	}
	test.notOk(called, 'should not read the samples of the cohort')
	test.end()
})

tape('getSampleTermGrid(): a db with a sample hierarchy, and a filter of a term of the samples below', async test => {
	await ensureOpenAuth()
	const { ds, dbTerms, connection } = mkDbDs(['p'])
	const patientGrid = { ...grid, rows: [{ name: 'A' }], columns: [{ name: 'm1' }], termIds: [['p']] }
	// the samples with kind=keep: all, so that each patient has two or three that pass the filter
	const getFilter = () => ({
		type: 'tvslst',
		join: '',
		in: true,
		lst: [{ type: 'tvs', tvs: { term: dbTerms.kind, values: [{ key: 'keep' }] } }]
	})
	try {
		// patient 1010, of the value 10: of the 29 other patients, 9 are lower
		const q = { genome: 'hg38', dslabel: 'ds', grid: grid.name, sampleId: 1010 }
		const getCell = (data: any) => {
			const cell = data.cells[0][0]
			return [cell.value, cell.reference?.n, cell.reference?.median, cell.reference?.lower]
		}
		const expected = [10, 29, 16, (100 * 9) / 29]
		test.deepEqual(
			getCell(await getSampleTermGrid({ ...q }, ds, patientGrid)),
			expected,
			'should compare a patient with the other patients, without a filter'
		)
		test.deepEqual(
			getCell(await getSampleTermGrid({ ...q, filter: getFilter() }, ds, patientGrid)),
			expected,
			'should count each other patient once, and leave out the patient, with a filter of a term of their samples'
		)
		const first = await getSampleTermGrid({ ...q, sampleId: 1001, filter: getFilter() }, ds, patientGrid)
		test.deepEqual(
			[first.cells[0][0]?.reference?.n, first.cells[0][0]?.reference?.lower],
			[29, 0],
			'should leave out a patient with three samples that pass the filter'
		)
	} finally {
		connection.close()
	}
	test.end()
})

tape('getSampleTermGrid(): a db, and a term of the samples of a type and of those above them', async test => {
	await ensureOpenAuth()
	const { ds, connection } = mkDbDs([])
	const mixedGrid = { ...grid, rows: [{ name: 'A' }], columns: [{ name: 'm1' }], termIds: [['mixed']] }
	const getCell = async (sampleId: number) => {
		const q = { genome: 'hg38', dslabel: 'ds', grid: grid.name, sampleId }
		const cell = (await getSampleTermGrid(q, ds, mixedGrid)).cells[0][0]
		return [cell?.value, cell?.reference?.n, cell?.reference?.median, cell?.reference?.lower]
	}
	try {
		test.deepEqual(
			await getCell(1011),
			[11, 29, 16, (100 * 10) / 29],
			'should compare a patient that has the value with the other patients, each once'
		)
		test.deepEqual(
			await getCell(10101),
			[10, 29, 16, (100 * 9) / 29],
			'should compare a sample that has the value with the other patients, its own left out'
		)
	} finally {
		connection.close()
	}
	test.end()
})

tape('getSampleTermGrid(): a db, and a grid of more terms than a statement combines', async test => {
	await ensureOpenAuth()
	// 26 rows of 20 columns: 520 terms
	const ids = upTo(26).map(i => upTo(20).map(j => `t${i}_${j}`))
	const { ds, connection } = mkDbDs(ids.flat())
	const largeGrid = {
		...grid,
		rows: ids.map((_, i) => ({ name: `r${i}` })),
		columns: ids[0].map((_, j) => ({ name: `c${j}` })),
		termIds: ids
	}
	try {
		test.ok(ids.flat().length > 500, 'should have more terms than a statement of the db combines SELECTs')
		const data = await getSampleTermGrid(
			{ genome: 'hg38', dslabel: 'ds', grid: grid.name, sampleId: 1010 },
			ds,
			largeGrid
		)
		const cells = data.cells.flat()
		test.equal(cells.length, 520, 'should have a cell per term')
		test.ok(
			cells.every(c => c?.value == 10 && c.reference?.n == 29 && c.reference.median == 16),
			'should compare the value of each term with the other patients'
		)
	} finally {
		connection.close()
	}
	test.end()
})

tape('termdb/sampleTermGrid: a request that is not served', async test => {
	await ensureOpenAuth()
	const noGrid = mkDs()
	delete noGrid.cohort.termdb.sampleView
	const chartOff = mkDs({}, { sampleView: () => false })
	const noQuery = mkDs()
	delete noQuery.cohort.termdb.q.getSingleSampleData
	const noDisplay = mkDs()
	noDisplay.cohort.termdb.displaySampleIds = false
	const noValue = mkDs()
	const genomes = { hg38: { datasets: { noGrid, chartOff, noQuery, noDisplay, noValue } } }
	if (!payload.init) throw new Error('the route is not initialized')
	const handler = payload.init({ app: {}, genome: {}, genomes })
	const send = async (dslabel: string, gridName = grid.name) => {
		const res = mkRes()
		await handler({ query: { genome: 'hg38', dslabel, embedder: 'localhost', grid: gridName, sampleId: 41 } }, res)
		return { ...res.data, http: res.statusCode }
	}
	const notSupported = { status: 403, error: 'not supported on this dataset', http: 403 }
	test.deepEqual(await send('noGrid'), notSupported, 'should deny a ds without grids')
	test.deepEqual(await send('noValue', 'Another'), notSupported, 'should deny a grid that the ds does not have')
	test.deepEqual(await send('chartOff'), notSupported, 'should deny a ds that does not support the sample view')
	test.deepEqual(await send('noQuery'), notSupported, 'should deny a ds without the sample annotation query')
	test.deepEqual(
		await send('noDisplay'),
		{ status: 401, error: 'Requires sign in to access the sample data', http: 401 },
		'should deny a ds that cannot display sample data'
	)
	test.deepEqual(
		await send('noValue'),
		{ status: 404, error: 'no data for this sample', http: 200 },
		'should tell that the sample has no value, as a response that did not fail'
	)
	test.deepEqual(
		await send('missing'),
		{ status: 400, error: 'invalid genome or dataset', http: 200 },
		'should deny an unknown dataset'
	)
	test.end()
})
