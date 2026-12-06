import tape from 'tape'
import * as d3s from 'd3-selection'
import {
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

tape('mayRenderSampleTypeRow(): renders only when there is a choice', test => {
	const holder: any = d3s.select('body').append('div')
	const config = {
		sampleTypes: { 2: { name: 'Tumor', plural_name: 'Tumors' }, 3: { name: 'Normal', plural_name: 'Normals' } }
	}

	test.equal(mayRenderSampleTypeRow(holder, undefined, config), undefined, 'no query: nothing to choose')
	test.equal(
		mayRenderSampleTypeRow(holder, { sampleTypes: [2] }, config),
		undefined,
		'one sample type: nothing to choose'
	)
	test.equal(holder.selectAll('*').size(), 0, 'renders nothing without a choice')

	test.ok(mayRenderSampleTypeRow(holder, { sampleTypes: [2, 3] }, config), 'returns a select for two sample types')
	test.equal(holder.selectAll('input[type=checkbox]').size(), 2, 'renders a checkbox per sample type')

	mayRenderSampleTypeRow(holder, { sampleTypes: [2] }, config)
	test.equal(holder.selectAll('input[type=checkbox]').size(), 0, 'clears the previous select')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('mayRenderSampleTypeRow(): skips selectors when disabled', test => {
	const holder: any = d3s.select('body').append('div')
	const config = { sampleTypes: { 2: { name: 'Tumor' }, 3: { name: 'Normal' } } }
	const query = { sampleTypes: [2, 3] }
	const visible = mayRenderSampleTypeRow(holder, query, config)
	test.notEqual(holder.select('div').style('display'), 'none', 'row is visible by default')
	test.deepEqual(getSelectedSampleTypes({ sampleTypeSelect: visible }), [2, 3], 'selects all by default')

	const hiddenConfig = { ...config, hideSampleTypeSelect: true }
	const hidden = mayRenderSampleTypeRow(holder, query, hiddenConfig, [3])
	test.equal(hidden, undefined, 'returns no selector')
	test.equal(holder.selectAll('*').size(), 0, 'removes the previous row and does not create checkboxes')
	test.deepEqual(
		getTermSampleTypes(hidden, query, hiddenConfig),
		{ sampleTypes: [2, 3], sampleTypeLabel: '' },
		'uses all query sample types without a selector'
	)

	const shown = mayRenderSampleTypeRow(holder, query, config, [3])
	test.ok(shown, 'renders again when enabled')
	test.deepEqual(
		getSelectedSampleTypes({ sampleTypeSelect: shown }),
		[3],
		'restores an explicit selection when enabled'
	)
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
