import tape from 'tape'
import Database from 'better-sqlite3'
import { getAuthApi, authApi } from '#src/auth.js'
import { guardDb } from '#src/sql.ts'
import { getImagingSampleData } from '../brainImagingSamples.ts'
import { getCategories, getCategoryColor } from '../brainImaging.ts'

/*
Tests:
	getImagingSampleData: maps patient-level values onto the imaging samples
	getImagingSampleData: keeps sample-level values on the imaging samples
	getImagingSampleData: leaves a dataset without sample ancestry unmapped
	getCategories: a multivalue term gives one category per value
	getCategories: a geneVariant value gives its group, not its mutations
	getCategoryColor: term values, numeric bins, then groupset groups
*/

/* patients p1 (10) and p2 (11) have the imaging samples i1 (20), i2 (21) and i3 (22).
sex is annotated on the patients, risk on the imaging samples */
function makeDs() {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, name TEXT, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		INSERT INTO sampleidmap VALUES (10,'p1',1),(11,'p2',1),(20,'i1',2),(21,'i2',2),(22,'i3',2);
		INSERT INTO sample_ancestry VALUES (20,10,1),(21,10,1),(22,11,1);
		INSERT INTO anno_categorical VALUES (10,'sex','F'),(11,'sex','M'),(20,'risk','High'),(22,'risk','Low');
	`)
	const name2id = new Map([
		['p1', 10],
		['p2', 11],
		['i1', 20],
		['i2', 21],
		['i3', 22]
	])
	const ds = {
		label: 'ImagingMapping',
		sampleId2Type: new Map([
			[10, 1],
			[11, 1],
			[20, 2],
			[21, 2],
			[22, 2]
		]),
		cohort: {
			db: { connection },
			termdb: {
				hasSampleAncestry: true,
				term2SampleType: new Map([
					['sex', 1],
					['risk', 2]
				]),
				sampleTypes: {
					1: { name: 'patient', plural_name: 'patients', parent_id: null },
					2: { name: 'sample', plural_name: 'samples', parent_id: 1 }
				},
				q: {
					sampleName2id: name => name2id.get(name),
					id2sampleName: id => [...name2id].find(([, i]) => i == id)?.[0]
				}
			}
		},
		queries: {}
	}
	return { ds, connection }
}

const sexTw = { $id: 'sex', term: { id: 'sex', name: 'Sex', type: 'categorical', values: {} }, q: { type: 'values' } }
const riskTw = {
	$id: 'risk',
	term: { id: 'risk', name: 'Risk', type: 'categorical', values: {} },
	q: { type: 'values' }
}

async function ensureOpenAuth() {
	if (authApi) return
	await getAuthApi({ doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }, {}, {}, true)
}

tape('getImagingSampleData: maps patient-level values onto the imaging samples', async t => {
	await ensureOpenAuth()
	const { ds, connection } = makeDs()
	try {
		const data = await getImagingSampleData({}, ds, [structuredClone(sexTw)], ['i1', 'i2', 'i3'])
		t.equal(data.samples[20]?.sex?.key, 'F', 'i1 has the sex of p1')
		t.equal(data.samples[21]?.sex?.key, 'F', 'i2 has the sex of p1')
		t.equal(data.samples[22]?.sex?.key, 'M', 'i3 has the sex of p2')
		t.notOk(data.samples[10] || data.samples[11], 'no rows keyed by patient id')
	} finally {
		connection.close()
	}
	t.end()
})

tape('getImagingSampleData: keeps sample-level values on the imaging samples', async t => {
	await ensureOpenAuth()
	const { ds, connection } = makeDs()
	try {
		const data = await getImagingSampleData({}, ds, [structuredClone(riskTw)], ['i1', 'i3'])
		t.equal(data.samples[20]?.risk?.key, 'High', 'i1 keeps its own value')
		t.equal(data.samples[22]?.risk?.key, 'Low', 'i3 keeps its own value')
		t.notOk(data.samples[21], 'i2 has no value')
	} finally {
		connection.close()
	}
	t.end()
})

tape('getImagingSampleData: leaves a dataset without sample ancestry unmapped', async t => {
	await ensureOpenAuth()
	const { ds, connection } = makeDs()
	try {
		ds.cohort.termdb.hasSampleAncestry = false
		const data = await getImagingSampleData({}, ds, [structuredClone(sexTw)], ['i1', 'i2', 'i3'])
		t.equal(data.samples[10]?.sex?.key, 'F', 'values stay on the annotated samples')
		t.notOk(data.samples[20], 'no mapping onto other samples')
	} finally {
		connection.close()
	}
	t.end()
})

tape('getCategories: a multivalue term gives one category per value', t => {
	const tw: any = { $id: 'trial', term: { type: 'multivalue', values: { A: { label: 'Trial A' } } }, q: {} }
	const value = {
		values: [
			{ key: 'A', value: 'A' },
			{ key: 'B', value: 'B' }
		]
	}
	t.deepEqual(
		getCategories(tw, value),
		[
			{ key: 'A', label: 'Trial A' },
			{ key: 'B', label: 'B' }
		],
		'each value is a category, labeled from term.values when given'
	)
	t.end()
})

tape('getCategories: a geneVariant value gives its group, not its mutations', t => {
	const tw: any = { $id: 'tp53', term: { type: 'geneVariant', name: 'TP53' }, q: { type: 'predefined-groupset' } }
	const value = {
		key: 'TP53 Mutated',
		value: 'TP53 Mutated',
		values: [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' }
		]
	}
	t.deepEqual(getCategories(tw, value), [{ key: 'TP53 Mutated', label: 'TP53 Mutated' }], 'one category, the group')
	t.end()
})

tape('getCategoryColor: term values, numeric bins, then groupset groups', t => {
	const categorical: any = { $id: 'sex', term: { type: 'categorical', values: { F: { color: 'pink' } } }, q: {} }
	t.equal(getCategoryColor(categorical, { key: 'F', label: 'F' }, {}), 'pink', 'color of a term value')
	t.equal(getCategoryColor(categorical, { key: 'M', label: 'M' }, {}), undefined, 'undefined without a color')
	categorical.term.values.M = { label: 'Male' }
	categorical.term.values.Male = { color: 'navy' }
	t.equal(
		getCategoryColor(categorical, { key: 'M', label: 'Male' }, {}),
		'navy',
		'color picked in the legend, saved under the category label'
	)

	const numeric: any = { $id: 'age', term: { type: 'float' }, q: { mode: 'discrete' } }
	const data = { refs: { byTermId: { age: { bins: [{ label: '<5', color: 'blue' }] } } } }
	t.equal(getCategoryColor(numeric, { key: '<5', label: '<5' }, data), 'blue', 'color of a numeric bin')

	const groups = [
		{ name: 'TP53 Mutated', type: 'filter', color: '#e75480' },
		{ name: 'TP53 Wildtype', type: 'filter', color: '#D3D3D3' }
	]
	const gv: any = {
		$id: 'tp53',
		term: { type: 'geneVariant', groupsetting: { lst: [{ groups }] } },
		q: { type: 'predefined-groupset', predefined_groupset_idx: 0 }
	}
	t.equal(getCategoryColor(gv, { key: 'TP53 Mutated', label: 'TP53 Mutated' }, {}), '#e75480', 'color of a group')
	gv.term.values = { 'TP53 Mutated': { color: 'green' } }
	t.equal(
		getCategoryColor(gv, { key: 'TP53 Mutated', label: 'TP53 Mutated' }, {}),
		'green',
		'a color in term.values, as set from the legend, takes precedence over the group color'
	)
	t.end()
})
