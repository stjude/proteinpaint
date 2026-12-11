import tape from 'tape'
import { select } from 'd3-selection'
import {
	getTermCollectionTool,
	getNumericData,
	getCategoricalData,
	getDescription,
	renderNumericFace,
	renderNumericTable,
	renderCategoricalFace,
	renderCategoricalTable
} from '../sampleView.termCollection.ts'
import { getSampleTools } from '../sampleView.tiles.ts'

/*
Tests:
	getSampleTools(): one tool per collection of the dataset, of either type, after the drivers tool
	getTermCollectionTool(): throws for a collection of an unknown type
	getNumericData(): ranked by value, ties in collection order, zeros, missing and uncomputable values left out
	getNumericData(): the sum of the values only when none is negative
	tool.load(): requests the member terms of the collection with the filter
	renderNumericFace(): the top bars, widths by value, colors of the collection, note of the rest
	renderNumericFace() and renderNumericTable() of a sample of all zero values
	renderNumericTable(): all bars, descriptions, values, shares, zeros; bars of the same length as on the face
	renderNumericTable(): the axis of the bars above them, none on the face
	negative values: bars from 0 to the left, at 0 of the axis, no shares
	getDescription(): the first entry of the description of a term info
	tool.renderExpanded(): requests the definitions of the terms that have one, once, without failing on one
	getCategoricalData(): the category labels, the terms of a shown category first, missing values left out
	renderCategoricalFace(): the terms of a shown category, note of the rest, none
	renderCategoricalTable(): all terms with their category and description
	the tool of a categorical collection
*/

const ids = ['SBS1', 'SBS2', 'SBS5', 'SBS13', 'SBS18']
const collection = {
	name: 'Mutation Signature',
	type: 'numeric',
	termIds: ids,
	termlst: ids.map(id => ({ id, name: id, type: 'float' })),
	propsByTermId: {
		SBS1: { color: '#60B3C2' },
		SBS2: { color: '#CD2425' },
		SBS5: { color: '#8E9779' },
		SBS13: { color: '#B12121' },
		SBS18: { color: '#838181' }
	}
}

const treatments = { chemo: 'Chemotherapy', radiation: 'Radiation', surgery: 'Surgery', transplant: 'Transplant' }
const categorical = {
	name: 'Treatment Summary',
	type: 'categorical',
	categoryKeys: [
		{ key: '1', shown: true },
		{ key: '0', shown: false }
	],
	termIds: Object.keys(treatments),
	termlst: Object.entries(treatments).map(([id, name]) => ({ id, name, type: 'categorical' })),
	propsByTermId: {
		chemo: { color: '#1f77b4' },
		radiation: { color: '#ff7f0e' },
		surgery: { color: '#2ca02c' },
		transplant: { color: '#d62728' }
	}
}

/** values by term id, as vocabApi.getSingleSampleData() returns them */
function getValues(values: Record<string, any>, termValues = {}) {
	const byTermId = {}
	for (const id in values)
		byTermId[id] = { value: values[id], term: { id, name: id, type: 'float', values: { ...termValues } } }
	return byTermId
}

/** the categories of a sample of the terms of the categorical collection */
function getCategories(values: Record<string, string>) {
	return getValues(values, { 1: { label: 'Yes' }, 0: { label: 'No' } })
}

function getHolder() {
	return select(document.body).append('div').style('width', '230px')
}

function getNodes(holder: any, id: string): HTMLElement[] {
	return holder.selectAll(`[data-testid="sjpp-sampleview-termcollection-${id}"]`).nodes()
}

function getTexts(holder: any, id: string) {
	return getNodes(holder, id).map(n => n.textContent)
}

function getBarWidths(holder: any) {
	return getNodes(holder, 'bar').map(n => n.getBoundingClientRect().width)
}

/** the ticks of the axis of an expanded table: the label and the position of each */
function getAxisTicks(holder: any): { label: string; x: number }[] {
	return [...getNodes(holder, 'axis')[0].querySelectorAll('.tick')].map(tick => ({
		label: tick.textContent!,
		x: tick.querySelector('line')!.getBoundingClientRect().left
	}))
}

tape('\n', function (test) {
	test.comment('-***- plots/sampleView/sampleView.termCollection -***-')
	test.end()
})

tape('getSampleTools()', test => {
	const tools = getSampleTools({
		queries: { singleSampleMutation: { sample_id_key: 'sample_id', driverRank: true } },
		termCollections: [collection, { ...collection, name: 'Cell Types' }, categorical]
	})
	test.deepEqual(
		tools.map(t => t.key),
		[
			'disco',
			'drivers',
			'termCollection:Mutation Signature',
			'termCollection:Cell Types',
			'termCollection:Treatment Summary'
		],
		'Should have one tool per collection, of either type, after the drivers tool'
	)
	test.equal(tools[3].title, 'Cell Types', 'Should title a tool by the name of its collection')
	test.deepEqual(
		getSampleTools({ termCollections: [collection] }).map(t => t.key),
		['termCollection:Mutation Signature'],
		'Should not need a mutation query'
	)
	test.deepEqual(getSampleTools({ queries: {} }), [], 'Should have no tool without termCollections')
	test.throws(
		() => getTermCollectionTool({ ...collection, type: 'other' }),
		/unknown type "other" of the term collection Mutation Signature/,
		'Should throw for a collection of an unknown type'
	)
	test.end()
})

tape('getNumericData()', test => {
	const byTermId = getValues({ SBS1: 82, SBS2: 0, SBS5: 184, SBS13: 82, SBS18: -9999 })
	// a special value of the term
	byTermId['SBS18'].term.values = { '-9999': { label: 'Not computed', uncomputable: true } }
	const data = getNumericData(collection, byTermId)!
	test.deepEqual(
		data.rows.map(r => r.id),
		['SBS5', 'SBS1', 'SBS13'],
		'Should rank by value, terms of equal value in the order of the collection'
	)
	test.deepEqual(data.rows[0], { id: 'SBS5', name: 'SBS5', value: 184, color: '#8E9779' }, 'Should have the color')
	test.deepEqual(data.zeros, ['SBS2'], 'Should list the terms of value 0, without an uncomputable one')
	test.equal(data.total, 348, 'Should sum the values')

	const partial = getNumericData(collection, { ...getValues({ SBS1: '0.25' }), SBS9: { value: 5 } })!
	test.deepEqual(
		partial.rows.map(r => [r.id, r.value]),
		[['SBS1', 0.25]],
		'Should convert a string value and leave out a term outside the collection'
	)
	test.equal(getNumericData(collection, {}), null, 'Should be null for a sample with no value')

	const signed = getNumericData(collection, getValues({ SBS1: -1.5, SBS2: 3, SBS5: 0, SBS13: -0.2 }))!
	test.deepEqual(
		signed.rows.map(r => [r.id, r.value]),
		[
			['SBS2', 3],
			['SBS13', -0.2],
			['SBS1', -1.5]
		],
		'Should rank negative values below the positive ones'
	)
	test.deepEqual(signed.zeros, ['SBS5'], 'Should list only the terms of value 0 as such')
	test.notOk('total' in signed, 'Should have no sum of values with a negative one')
	test.end()
})

tape('tool.load()', async test => {
	const filter = { type: 'tvslst', join: '', in: true, lst: [] }
	const calls: any[] = []
	const vocabApi = {
		getSingleSampleData: async (opts: any) => {
			calls.push(opts)
			if (opts.sampleId === 1) return getValues({ SBS1: 10, SBS5: 20 })
			if (opts.sampleId === 2) return { error: 'not found' }
			if (opts.sampleId === 3) return {}
			throw `unexpected sampleId ${opts.sampleId}`
		}
	}
	const ctx: any = { app: { vocabApi }, filter }
	const tool = getTermCollectionTool(collection)
	const data = await tool.load([{ sampleId: 1, sampleName: 'S1' }], ctx)
	test.deepEqual(
		calls[0],
		{ sampleId: 1, term_ids: ids, filter },
		'Should request the member terms of the collection with the filter'
	)
	test.deepEqual(
		data.rows.map(r => r.id),
		['SBS5', 'SBS1'],
		'Should load the ranked terms'
	)
	try {
		await tool.load([{ sampleId: 2, sampleName: 'S2' }], ctx)
		test.fail('Should throw an error response')
	} catch (e) {
		test.equal(e, 'not found', 'Should throw an error response')
	}
	test.equal(
		await tool.load([{ sampleId: 3, sampleName: 'S3' }], ctx),
		null,
		'Should load null for a sample with no value, which then has no tile'
	)
	test.end()
})

tape('renderNumericFace()', test => {
	const termIds = Array.from({ length: 10 }, (_, i) => 'SBS' + (i + 1))
	const many = {
		...collection,
		termlst: termIds.map(id => ({ id, name: id, type: 'float' })),
		propsByTermId: Object.fromEntries(termIds.map(id => [id, { color: '#1f77b4' }]))
	}
	const values = Object.fromEntries(termIds.map((id, i) => [id, (i + 1) * 10]))
	const data = getNumericData(many, getValues(values))!
	const holder = getHolder()
	renderNumericFace(holder, data)
	const rows = getNodes(holder, 'row')
	test.equal(rows.length, 8, 'Should show 8 bars on the face')
	test.equal(rows[0].textContent, 'SBS10100', 'Should show the term of the greatest value first, with its value')
	test.equal(rows[0].title, 'SBS10: 100 (18.2%)', 'Should show the value and the share in the tooltip')
	const bars = getNodes(holder, 'bar')
	test.deepEqual(getBarWidths(holder).slice(0, 2), [110, 99], 'Should draw the bars by value, the greatest the longest')
	test.ok(
		rows.every(r => r.getBoundingClientRect().right <= holder.node()!.getBoundingClientRect().right),
		'Should fit the rows in the width of a card'
	)
	test.equal(bars[0].style.background, 'rgb(31, 119, 180)', 'Should color a bar by the term')
	test.deepEqual(getTexts(holder, 'more'), ['+2 more, click to see all'], 'Should note the terms beyond the face')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a sample of all zero values', test => {
	const data = getNumericData(collection, getValues({ SBS1: 0, SBS5: 0 }))!
	test.deepEqual(data.rows, [], 'Should have no bars')
	const holder = getHolder()
	renderNumericFace(holder, data)
	test.equal(holder.text(), 'All values are 0 in this sample', 'Should tell that all values are 0 on the face')
	const expanded = getHolder()
	renderNumericTable(expanded, data)
	test.deepEqual(getTexts(expanded, 'zeros'), ['Value 0: SBS1, SBS5'], 'Should list the terms of value 0')
	test.equal(getNodes(expanded, 'axis').length, 0, 'Should draw no axis without a bar')
	if (test['_ok']) {
		holder.remove()
		expanded.remove()
	}
	test.end()
})

tape('renderNumericTable()', test => {
	const data = getNumericData(collection, getValues({ SBS1: 0.25, SBS2: 0, SBS5: 300, SBS13: 1200, SBS18: 0 }))!
	const descriptions = new Map([
		['SBS13', 'Activity of APOBEC family of cytidine deaminases'],
		['SBS5', 'Unknown (clock-like signature)']
	])
	const holder = getHolder().style('width', '900px')
	renderNumericTable(holder, data, descriptions)
	test.deepEqual(
		getTexts(holder, 'description'),
		['Activity of APOBEC family of cytidine deaminases', 'Unknown (clock-like signature)', ''],
		'Should show the description of each term that has one'
	)
	const rows = getNodes(holder, 'row')
	const cells = rows[0].querySelectorAll('td')
	const bar = rows[0].querySelector('[data-testid="sjpp-sampleview-termcollection-bar"]')!
	test.ok(
		cells[1].getBoundingClientRect().right <= bar.getBoundingClientRect().left,
		'Should show the description left of the bar'
	)
	test.equal(
		rows[0].title,
		'SBS13, Activity of APOBEC family of cytidine deaminases: 1,200 (80.0%)',
		'Should show the description in the tooltip'
	)
	test.equal(rows[2].title, 'SBS1: 0.25 (<0.1%)', 'Should show the name only of a term without a description')
	test.deepEqual(getTexts(holder, 'value'), ['1,200', '300', '0.25'], 'Should show all the values, the greatest first')
	test.deepEqual(getTexts(holder, 'share'), ['80.0%', '20.0%', '<0.1%'], 'Should show the share of each')
	test.deepEqual(getTexts(holder, 'zeros'), ['Value 0: SBS2, SBS18'], 'Should list the terms of value 0')

	const face = getHolder()
	renderNumericFace(face, data)
	test.deepEqual(getBarWidths(holder), getBarWidths(face), 'Should draw the bars of the same length as on the face')
	test.deepEqual(getBarWidths(holder).slice(0, 2), [110, 27.5], 'Should draw the bars by value')

	const ticks = getAxisTicks(holder)
	test.deepEqual(
		ticks.map(t => t.label),
		['0', '500', '1,000'],
		'Should draw the axis of the bars in the expanded tile'
	)
	const first = bar.getBoundingClientRect()
	test.ok(
		getNodes(holder, 'axis')[0].getBoundingClientRect().bottom <= first.top,
		'Should draw the axis above the bars'
	)
	// a tick is drawn within a pixel of its value
	test.ok(Math.abs(ticks[0].x - first.left) <= 1, 'Should draw 0 of the axis at the start of the bars')
	test.ok(
		Math.abs(ticks[2].x - (first.left + (first.width * 1000) / 1200)) <= 1,
		'Should draw a tick of the axis at its value of the bars'
	)
	test.equal(getNodes(face, 'axis').length, 0, 'Should draw no axis on the face')
	if (test['_ok']) {
		holder.remove()
		face.remove()
	}
	test.end()
})

tape('negative values', test => {
	const data = getNumericData(collection, getValues({ SBS1: -1, SBS2: 3, SBS5: 1.5, SBS13: -0.25 }))!
	const holder = getHolder().style('width', '900px')
	renderNumericTable(holder, data)
	test.deepEqual(getTexts(holder, 'value'), ['3', '1.5', '-0.25', '-1'], 'Should show the values, the greatest first')
	test.deepEqual(getBarWidths(holder), [82.5, 41.25, 6.875, 27.5], 'Should draw the bars by the range of the values')
	const bars = getNodes(holder, 'bar').map(n => n.getBoundingClientRect())
	test.ok(
		bars[0].left == bars[1].left && bars[2].right == bars[0].left && bars[3].right == bars[0].left,
		'Should draw the bars of the negative values from 0 to the left'
	)
	const zero = getAxisTicks(holder).find(t => t.label == '0')!
	test.ok(Math.abs(zero.x - bars[0].left) <= 1, 'Should draw 0 of the axis where the bars start')
	test.deepEqual(getTexts(holder, 'share'), [], 'Should show no share of a sum with negative values')
	test.equal(getNodes(holder, 'row')[3].title, 'SBS1: -1', 'Should show no share in the tooltip')

	const face = getHolder()
	renderNumericFace(face, data)
	test.deepEqual(getBarWidths(holder), getBarWidths(face), 'Should draw the bars of the same length as on the face')
	if (test['_ok']) {
		holder.remove()
		face.remove()
	}
	test.end()
})

tape('getDescription()', test => {
	const info = (description: any) => ({ terminfo: { id: 'SBS1', description } })
	const link = { label: 'Link', value: '<a href="https://cancer.sanger.ac.uk/signatures/sbs/sbs1/">sbs1</a>' }
	test.equal(
		getDescription(info([{ label: 'Full name', value: 'Spontaneous deamination of 5-methylcytosine' }, link])),
		'Spontaneous deamination of 5-methylcytosine',
		'Should be the first entry'
	)
	test.equal(
		getDescription(info([{ label: 'Cell type', value: ' Granulocyte-Monocyte Progenitor ' }])),
		'Granulocyte-Monocyte Progenitor',
		'Should not depend on the label of the entry, and trim'
	)
	test.equal(getDescription(info([{ label: 'Full name', value: ' ' }])), undefined, 'Should have none of a blank value')
	test.equal(getDescription(info([])), undefined, 'Should have none of an empty description')
	test.equal(getDescription({ terminfo: undefined }), undefined, 'Should have none of a term without a definition')
	test.end()
})

tape('tool.renderExpanded()', async test => {
	const byTermId = getValues({ SBS1: 10, SBS5: 30, SBS13: 20, SBS18: 5 })
	for (const id of ['SBS1', 'SBS5', 'SBS18']) byTermId[id].term.hashtmldetail = true
	const data = getNumericData(collection, byTermId)!
	const requested: string[] = []
	const vocabApi = {
		getTermInfo: async (id: string) => {
			requested.push(id)
			if (id == 'SBS5') return { terminfo: { description: [{ label: 'Full name', value: 'Unknown (clock-like)' }] } }
			if (id == 'SBS18') return { terminfo: { description: [{ label: 'Name', value: 'SBS18' }] } }
			if (id == 'SBS1') throw 'server error'
			throw `unexpected term ${id}`
		}
	}
	const ctx: any = { app: { vocabApi } }
	const tool = getTermCollectionTool(collection)
	const sample = { sampleId: 1, sampleName: 'S1' }
	const holder = getHolder().style('width', '900px')
	await tool.renderExpanded(holder, data, [sample], ctx, sample)
	test.deepEqual(
		requested.sort(),
		['SBS1', 'SBS18', 'SBS5'],
		'Should request the definitions of the terms that have one'
	)
	test.deepEqual(
		getTexts(holder, 'description'),
		['Unknown (clock-like)', '', '', ''],
		'Should show the descriptions that loaded, but not one that repeats the name, and the rows of a failed request'
	)
	holder.selectAll('*').remove()
	await tool.renderExpanded(holder, data, [sample], ctx, sample)
	test.equal(requested.length, 3, 'Should not request the definitions again when the tile reopens')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('getCategoricalData()', test => {
	const data = getCategoricalData(categorical, getCategories({ chemo: '0', radiation: '1', transplant: '1' }))!
	test.deepEqual(
		data.rows,
		[
			{ id: 'radiation', name: 'Radiation', color: '#ff7f0e', label: 'Yes', shown: true },
			{ id: 'transplant', name: 'Transplant', color: '#d62728', label: 'Yes', shown: true },
			{ id: 'chemo', name: 'Chemotherapy', color: '#1f77b4', label: 'No', shown: false }
		],
		'Should have the terms with a category, with its label, those of a shown category first'
	)
	const unlabeled = getCategoricalData(categorical, getCategories({ surgery: 'Unknown' }))!
	test.deepEqual(
		unlabeled.rows.map(r => [r.id, r.label, r.shown]),
		[['surgery', 'Unknown', false]],
		'Should label a category without a label by its key, as not shown when it is not a category of the collection'
	)
	test.equal(getCategoricalData(categorical, {}), null, 'Should be null for a sample with no category')
	test.end()
})

tape('renderCategoricalFace()', test => {
	const data = getCategoricalData(categorical, getCategories({ chemo: '0', radiation: '1', transplant: '1' }))!
	const holder = getHolder()
	renderCategoricalFace(holder, data)
	const rows = getNodes(holder, 'row')
	test.deepEqual(getTexts(holder, 'name'), ['Radiation', 'Transplant'], 'Should list the terms of a shown category')
	test.deepEqual(getTexts(holder, 'category'), ['Yes', 'Yes'], 'Should show the category of each')
	test.equal(rows[0].title, 'Radiation: Yes', 'Should show the term and its category in the tooltip')
	test.equal(
		getNodes(holder, 'dot')[0].style.background,
		'rgb(255, 127, 14)',
		'Should color the dot of a term by the collection'
	)

	const termIds = Array.from({ length: 10 }, (_, i) => 'site' + (i + 1))
	const many = {
		...categorical,
		termlst: termIds.map(id => ({ id, name: id, type: 'categorical' })),
		propsByTermId: Object.fromEntries(termIds.map(id => [id, { color: '#1f77b4' }]))
	}
	const all = getHolder()
	renderCategoricalFace(all, getCategoricalData(many, getCategories(Object.fromEntries(termIds.map(id => [id, '1']))))!)
	test.equal(getNodes(all, 'row').length, 8, 'Should show 8 terms on the face')
	test.deepEqual(getTexts(all, 'more'), ['+2 more, click to see all'], 'Should note the terms beyond the face')

	const none = getHolder()
	renderCategoricalFace(none, getCategoricalData(categorical, getCategories({ chemo: '0', surgery: '0' }))!)
	test.equal(none.text(), 'None in this sample', 'Should tell that the sample has no term of a shown category')
	if (test['_ok']) {
		holder.remove()
		all.remove()
		none.remove()
	}
	test.end()
})

tape('renderCategoricalTable()', test => {
	const data = getCategoricalData(categorical, getCategories({ chemo: '0', radiation: '1', transplant: '1' }))!
	const holder = getHolder().style('width', '900px')
	renderCategoricalTable(holder, data, new Map([['chemo', 'Any systemic chemotherapy']]))
	test.deepEqual(
		getTexts(holder, 'name'),
		['Radiation', 'Transplant', 'Chemotherapy'],
		'Should list all the terms with a category, those of a shown category first'
	)
	test.deepEqual(getTexts(holder, 'category'), ['Yes', 'Yes', 'No'], 'Should show the category of each')
	test.deepEqual(
		getTexts(holder, 'description'),
		['', '', 'Any systemic chemotherapy'],
		'Should show the description of each term that has one'
	)
	test.equal(
		getNodes(holder, 'row')[2].title,
		'Chemotherapy, Any systemic chemotherapy: No',
		'Should show the description in the tooltip'
	)
	const dots = getNodes(holder, 'dot')
	test.equal(dots[0].style.background, 'rgb(255, 127, 14)', 'Should fill the dot of a term of a shown category')
	test.equal(dots[2].style.backgroundColor, 'transparent', 'Should not fill the dot of a term of another category')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('the tool of a categorical collection', async test => {
	const calls: any[] = []
	const vocabApi = {
		getSingleSampleData: async (opts: any) => {
			calls.push(opts)
			if (opts.sampleId === 1) return getCategories({ chemo: '1', surgery: '0' })
			throw `unexpected sampleId ${opts.sampleId}`
		}
	}
	const ctx: any = { app: { vocabApi }, filter: undefined }
	const tool = getTermCollectionTool(categorical)
	const sample = { sampleId: 1, sampleName: 'S1' }
	const data = await tool.load([sample], ctx)
	test.deepEqual(calls[0].term_ids, Object.keys(treatments), 'Should request the member terms of the collection')
	const face = getHolder()
	await tool.renderFace(face, data, [sample], ctx, sample)
	test.deepEqual(getTexts(face, 'name'), ['Chemotherapy'], 'Should draw the face of a categorical collection')
	const expanded = getHolder().style('width', '900px')
	await tool.renderExpanded(expanded, data, [sample], ctx, sample)
	test.deepEqual(getTexts(expanded, 'category'), ['Yes', 'No'], 'Should draw the table of a categorical collection')
	if (test['_ok']) {
		face.remove()
		expanded.remove()
	}
	test.end()
})
