import tape from 'tape'
import * as d3s from 'd3-selection'
import {
	fillTermSampleTypes,
	getChosenSampleTypes,
	getSelectedSampleTypes,
	getTermSampleTypes,
	getSampleTypeLabel,
	mayGetSampleTypeLabel,
	mayRenderSampleTypeRow
} from '../sampleTypeSelect'

tape('mayGetSampleTypeLabel(): handles an implicit single sample type', test => {
	test.equal(
		mayGetSampleTypeLabel({ querySampleTypes: [2] }),
		'',
		'uses an empty label when the only available sample type is implicitly selected'
	)
	test.equal(
		mayGetSampleTypeLabel({ querySampleTypes: [] }),
		undefined,
		'returns no label when there are no available sample types'
	)
	test.end()
})

tape('mayRenderSampleTypeRow(): renders nothing for a dataset without sample ancestry', test => {
	const holder: any = d3s.select('body').append('div')
	const config = {
		sampleTypes: { 2: { name: 'Tumor', plural_name: 'Tumors' }, 3: { name: 'Normal', plural_name: 'Normals' } }
	}
	const query = { sampleTypes: [2, 3] }

	test.equal(mayRenderSampleTypeRow(holder, undefined, config), undefined, 'no query: no select')
	test.equal(mayRenderSampleTypeRow(holder, { sampleTypes: [2] }, config), undefined, 'one sample type: no select')
	const select = mayRenderSampleTypeRow(holder, query, config, [3])
	test.equal(select, undefined, 'two sample types: no select')
	test.equal(holder.selectAll('*').size(), 0, 'renders nothing')
	test.deepEqual(
		getTermSampleTypes(select, query, config),
		{ sampleTypes: [2, 3], sampleTypeLabel: '' },
		'uses all query sample types without a select'
	)

	const ancestryConfig = { ...config, hasSampleAncestry: true }
	test.ok(mayRenderSampleTypeRow(holder, query, ancestryConfig), 'returns a select with sample ancestry')
	mayRenderSampleTypeRow(holder, query, config)
	test.equal(holder.selectAll('*').size(), 0, 'clears the previous select')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('mayRenderSampleTypeRow(): renders the sample types of a dataset with sample ancestry', test => {
	const holder: any = d3s.select('body').append('div')
	const config = {
		hasSampleAncestry: true,
		sampleTypes: { 2: { name: 'Tumor', plural_name: 'Tumors' }, 3: { name: 'Normal', plural_name: 'Normals' } }
	}

	test.equal(mayRenderSampleTypeRow(holder, undefined, config), undefined, 'no query: no select')
	test.equal(holder.selectAll('*').size(), 0, 'renders nothing without a query')

	const select = mayRenderSampleTypeRow(holder, { sampleTypes: [2, 3] }, config)
	test.ok(select, 'returns a select for two sample types')
	test.equal(holder.selectAll('input[type=checkbox]').size(), 2, 'renders a checkbox per sample type')
	test.deepEqual(getSelectedSampleTypes({ sampleTypeSelect: select }), [2, 3], 'selects all by default')

	mayRenderSampleTypeRow(holder, undefined, config)
	test.equal(holder.selectAll('input[type=checkbox]').size(), 0, 'clears the previous select')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('mayRenderSampleTypeRow(): renders a single sample type, disabled, for a dataset with sample ancestry', test => {
	const holder: any = d3s.select('body').append('div')
	const config = {
		hasSampleAncestry: true,
		sampleTypes: { 2: { name: 'Tumor', plural_name: 'Tumors' }, 3: { name: 'Normal', plural_name: 'Normals' } }
	}
	const query = { sampleTypes: [2] }

	const select = mayRenderSampleTypeRow(holder, query, config)
	test.ok(select, 'returns a select for one sample type')
	const boxes = holder.selectAll('input[type=checkbox]').nodes() as HTMLInputElement[]
	test.equal(boxes.length, 1, 'renders the checkbox of the sample type')
	test.equal(boxes[0].checked, true, 'checks it')
	test.equal(boxes[0].disabled, true, 'disables it')
	boxes[0].click()
	test.equal(boxes[0].checked, true, 'keeps it checked on a click')
	test.deepEqual(
		getTermSampleTypes(select, query, config),
		{ sampleTypes: [2], sampleTypeLabel: '' },
		'gives the sample type, with the label of an unrestricted selection'
	)

	mayRenderSampleTypeRow(holder, query, config, [])
	const unchosen = holder.select('input[type=checkbox]').node() as HTMLInputElement
	test.equal(unchosen.checked, true, 'checks it whatever the chosen sample types')

	const multi = mayRenderSampleTypeRow(holder, { sampleTypes: [2, 3] }, config, [3])
	const multiBoxes = holder.selectAll('input[type=checkbox]').nodes() as HTMLInputElement[]
	test.deepEqual(
		multiBoxes.map(b => b.disabled),
		[false, false],
		'leaves the checkboxes of two sample types enabled'
	)
	test.deepEqual(getSelectedSampleTypes({ sampleTypeSelect: multi }), [3], 'keeps a choice among two sample types')

	test.equal(mayRenderSampleTypeRow(holder, { sampleTypes: [] }, config), undefined, 'no sample type: no select')
	test.equal(holder.selectAll('*').size(), 0, 'renders nothing without a sample type')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('getSampleTypeLabel() names sample type ids', test => {
	const termdbConfig = {
		sampleTypes: { 2: { plural_name: 'diagnosis samples' }, 3: { plural_name: 'relapse samples' } }
	}
	test.equal(
		getSampleTypeLabel([2, 3], termdbConfig),
		'diagnosis samples, relapse samples',
		'should name sample types by their plural names'
	)
	test.throws(
		() => getSampleTypeLabel([2, 9], termdbConfig),
		/sample type '9' not found in termdbConfig.sampleTypes/,
		'should throw for a sample type that termdbConfig.sampleTypes does not have'
	)
	test.end()
})

tape('getChosenSampleTypes() keeps the ids of the query, and none for every one', test => {
	const query = { sampleTypes: [2, 3, 4] }
	test.deepEqual(getChosenSampleTypes(query, [3, 2]), [2, 3], 'should keep the chosen ids, in the query order')
	test.deepEqual(getChosenSampleTypes(query, [2, 9]), [2], 'should drop an id the query does not have')
	test.equal(getChosenSampleTypes(query, [9]), undefined, 'should read every sample when none is of the query')
	test.equal(getChosenSampleTypes(query, [4, 3, 2]), undefined, 'should read every sample for every sample type')
	test.equal(getChosenSampleTypes(query, null), undefined, 'should read every sample for no choice')
	test.end()
})

tape('mayRenderSampleTypeRow() draws a chosen set of sample types', test => {
	const holder: any = d3s.select('body').append('div')
	const config = {
		hasSampleAncestry: true,
		sampleTypes: { 2: { name: 'Tumor', plural_name: 'Tumors' }, 3: { name: 'Normal', plural_name: 'Normals' } }
	}
	mayRenderSampleTypeRow(holder, { sampleTypes: [2, 3] }, config, [3])
	const boxes = holder.selectAll('input[type=checkbox]').nodes() as HTMLInputElement[]
	test.deepEqual(
		boxes.map(b => b.checked),
		[false, true],
		'should check the chosen sample types alone'
	)
	test.equal(
		(boxes[1].parentNode as HTMLElement).style.cursor,
		'not-allowed',
		'should mark the one checked box as the last one'
	)

	if (test['_ok']) holder.remove()
	test.end()
})

tape('fillTermSampleTypes()', test => {
	const termdbConfig = {
		sampleTypes: {
			2: { name: 'Diagnosis', plural_name: 'Diagnoses' },
			3: { name: 'Relapse', plural_name: 'Relapses' },
			5: { name: 'PDX', plural_name: 'PDXs' }
		}
	}
	const fill = (term: any, querySampleTypes?: number[]) => {
		fillTermSampleTypes(term, querySampleTypes, termdbConfig)
		return term
	}

	{
		const querySampleTypes = [2, 3]
		const term = fill({}, querySampleTypes)
		test.deepEqual(term, { sampleTypes: [2, 3], sampleTypeLabel: '' }, 'should fill a term that states no sample types')
		test.notEqual(term.sampleTypes, querySampleTypes, 'should not share the array of the query with the term')
		test.deepEqual(
			fill(term, [3, 5]),
			{ sampleTypes: [3, 5], sampleTypeLabel: '' },
			'should fill an unrestricted term again, for data with other sample types'
		)
		test.deepEqual(fill(term), {}, 'should delete the sample types of an unrestricted term whose data have none')
	}
	{
		const term = fill({ sampleTypes: [3] }, [2, 3])
		test.deepEqual(term, { sampleTypes: [3], sampleTypeLabel: 'Relapses' }, 'should keep and name a subset')
		test.deepEqual(
			fill(term, [2, 3, 5]),
			{ sampleTypes: [3], sampleTypeLabel: 'Relapses' },
			'should keep the sample types of a restricted term, for data with other sample types'
		)
		test.deepEqual(
			fill(term, [2]),
			{ sampleTypes: [3], sampleTypeLabel: 'Relapses' },
			'should keep and name the sample types of a restricted term that its data do not have'
		)
		test.throws(() => fill(term), /querySampleTypes is missing/, 'should throw for a restricted term without data')
	}
	test.deepEqual(
		fill({ sampleTypes: [2, 3], sampleTypeLabel: 'Diagnoses' }, [2]),
		{ sampleTypes: [2, 3], sampleTypeLabel: 'Diagnoses, Relapses' },
		'should name sample types that include every one of the data and others'
	)
	test.deepEqual(
		fill({ sampleTypes: [3, 2] }, [2, 3]),
		{ sampleTypes: [3, 2], sampleTypeLabel: '' },
		'should use an empty label for exactly the sample types of the data, in any order'
	)
	test.deepEqual(fill({ sampleTypeLabel: 'Relapses' }), {}, 'should delete the label of a term without sample types')
	test.end()
})
