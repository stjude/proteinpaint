import tape from 'tape'
import Database from 'better-sqlite3'
import { getAuthApi, authApi } from '#src/auth.js'
import { guardDb } from '#src/sql.ts'
import { getImagingSampleData } from '../brainImagingSamples.ts'
import {
	getCategories,
	getCategoryColor,
	getLateralSide,
	setScaleMax,
	getLayerColor,
	getHeatLayerColors,
	getHeatLegendColors,
	getTumorOpacity,
	getLayerOpacity,
	getDefaultSlice
} from '../brainImaging.ts'

/*
Tests:
	getImagingSampleData: maps patient-level values onto the imaging samples
	getImagingSampleData: keeps sample-level values on the imaging samples
	getImagingSampleData: leaves a dataset without sample ancestry unmapped
	getCategories: a multivalue term gives one category per value
	getCategories: a geneVariant value gives its group, not its mutations
	getCategoryColor: term values, numeric bins, then groupset groups
	getLateralSide: the side with at least the cutoff percent of the voxels
	getLayerColor: a light color is darkened to medium lightness
	setScaleMax: one color scale shared by all groups, or in percent one per group
	getHeatLayerColors, getHeatLegendColors: the heat scale of the image and of the legend
	getTumorOpacity: the opacity at the top of a color scale
	getDefaultSlice: the slice of the parameters, else the middle slice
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

tape('getLateralSide: the side with at least the cutoff percent of the voxels', t => {
	t.equal(getLateralSide({ voxels: 100, left: 95, right: 5 }, 90), 'left', 'left-sided')
	t.equal(getLateralSide({ voxels: 100, left: 5, right: 95 }, 90), 'right', 'right-sided')
	t.equal(getLateralSide({ voxels: 100, left: 10, right: 90 }, 90), 'right', 'exactly at the cutoff is lateralized')
	t.equal(getLateralSide({ voxels: 1000, left: 101, right: 899 }, 90), undefined, 'just below the cutoff is not')
	t.equal(getLateralSide({ voxels: 100, left: 55, right: 45 }, 90), undefined, 'across the midline is not')
	t.equal(getLateralSide({ voxels: 100, left: 85, right: 15 }, 80), 'left', 'a lower cutoff admits it')
	t.equal(
		getLateralSide({ voxels: 100, left: 99, right: 0 }, 100),
		undefined,
		'a voxel on the midline plane fails a cutoff of 100'
	)
	t.equal(getLateralSide({ voxels: 100, left: 0, right: 100 }, 100), 'right', 'all on one side passes 100')
	t.equal(getLateralSide({ voxels: 0, left: 0, right: 0 }, 90), undefined, 'an empty mask has no side')
	t.equal(getLateralSide({ voxels: 1000, left: 500, right: 500 }, 50.1), undefined, 'an even split has no side at 50.1')
	t.equal(getLateralSide({ voxels: 1000, left: 501, right: 499 }, 50.1), 'left', '50.1% of the voxels passes 50.1')
	t.equal(getLateralSide({ voxels: 1000, left: 499, right: 501 }, 50.1), 'right', 'on the right as well')
	t.end()
})

tape('setScaleMax: one color scale shared by all groups, or in percent one per group', t => {
	const files = (n: number): { samples: string[]; scaleMax?: number } => ({
		samples: Array.from({ length: n }, (_, i) => `${i}.nii`)
	})
	const getCats = () => ({ rowA: { big: files(40), small: files(3) }, rowB: { big: files(10), small: files(6) } })

	const shared = getCats()
	t.equal(setScaleMax(shared, false), 40, 'returns the sample count of the largest group')
	t.equal(shared.rowA.big.scaleMax, 40, 'the largest group has the full color at its sample count')
	t.equal(shared.rowA.small.scaleMax, 40, 'another overlay category shares that scale')
	t.equal(shared.rowB.big.scaleMax, 40, 'another divide-by category shares it')
	t.equal(shared.rowB.small.scaleMax, 40, 'so does every other group')

	const percent = getCats()
	t.equal(setScaleMax(percent, true), 40, 'returns the same count in percent')
	t.equal(percent.rowA.big.scaleMax, 40, 'in percent, the scale of a group is its own sample count')
	t.equal(percent.rowB.big.scaleMax, 10, 'in percent, a smaller divide-by category reaches the full color too')
	t.equal(percent.rowA.small.scaleMax, 3, 'in percent, a smaller overlay category as well')
	t.end()
})

tape('getLayerColor: a light color is darkened to medium lightness', t => {
	t.equal(getLayerColor('pink'), '#ff002d', 'pink becomes a strong color of the same hue')
	t.equal(getLayerColor('lightblue'), '#3ca2c3', 'lightblue as well')
	t.equal(getLayerColor('white'), '#808080', 'white becomes medium grey')
	t.equal(getLayerColor('red'), '#ff0000', 'a color of medium lightness is kept, as hex')
	t.equal(getLayerColor('#7570b3'), '#7570b3', 'a palette color just above medium lightness is kept')
	t.equal(getLayerColor('#00008B'), '#00008b', 'a dark color is kept')
	t.equal(getLayerColor('rgb(27, 158, 119)'), '#1b9e77', 'a color in rgb() format is returned as hex')
	t.equal(getLayerColor('not a color'), 'not a color', 'a value that is not a color is kept')
	t.end()
})

tape('getHeatLayerColors, getHeatLegendColors: the heat scale of the image and of the legend', t => {
	const layer = getHeatLayerColors()
	const legend = getHeatLegendColors()
	t.equal(layer.length, legend.length, 'the image and the legend have the same number of colors')
	t.ok(
		layer.every(c => /^#[0-9a-f]{8}$/.test(c)),
		'a layer color is #rrggbbaa, which plotBrainImaging.py reads'
	)
	t.equal(layer[0], '#ff000033', 'the bottom of the layer is see-through')
	t.equal(layer.at(-1), '#ffffffcc', 'the top of the layer is white and mostly solid')
	t.deepEqual(getHeatLayerColors(true), ['#ff0000cc', '#ff0000cc'], 'a single sample is drawn in one red')
	t.equal(legend[0], '#ffcccc', 'the legend starts at the tint that the bottom of the layer gives over white')
	t.deepEqual(
		legend.slice(1),
		layer.slice(1).map(c => c.slice(0, 7)),
		'the other legend colors are those of the layer'
	)
	t.end()
})

tape('getTumorOpacity: the opacity at the top of a color scale', t => {
	t.equal(getTumorOpacity(undefined), 0.8, 'the default when not given')
	t.equal(getTumorOpacity(0.5), 0.5, 'a number from 0 to 1 is kept')
	t.equal(getTumorOpacity(0), 0, '0 is valid')
	for (const invalid of [-0.1, 1.5, NaN, '0.5']) {
		t.throws(() => getTumorOpacity(invalid), /tumorOpacity must be/, `rejects ${JSON.stringify(invalid)}`)
	}
	t.deepEqual(
		getHeatLayerColors(false, 1).map(c => c.slice(7)),
		['40', 'ff', 'ff', 'ff', 'ff'],
		'at 1, the heat layer is solid from the second color on, and a quarter of that at the bottom'
	)
	t.deepEqual(getHeatLayerColors(true, 1), ['#ff0000ff', '#ff0000ff'], 'at 1, a single sample is solid')
	t.deepEqual(getHeatLayerColors(true, 0.5), ['#ff000080', '#ff000080'], 'at 0.5, a single sample is half solid')
	t.equal(getHeatLayerColors(false, 0)[4], '#ffffff00', 'at 0, the layer is not visible')
	t.deepEqual(getLayerOpacity(0.6), [0.6 / 6, 0.6], 'a color-by layer runs from a sixth of the opacity to the opacity')
	t.deepEqual(getLayerOpacity(), getLayerOpacity(0.8), 'the default opacity when not given')
	t.end()
})

tape('getDefaultSlice: the slice of the parameters, else the middle slice', t => {
	const dimensions = { l: 197, f: 233, t: 189 }
	t.equal(getDefaultSlice({ dimensions, parameters: { l: 98, f: 81, t: 53 } }, 'F'), 81, 'slice of the parameters')
	t.equal(getDefaultSlice({ dimensions, parameters: { l: 0, f: 81, t: 53 } }, 'L'), 0, 'slice 0 of the parameters')
	t.equal(getDefaultSlice({ dimensions }, 'T'), 94, 'middle slice without parameters')
	t.end()
})
