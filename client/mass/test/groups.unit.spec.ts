import tape from 'tape'
import * as d3s from 'd3-selection'
import {
	getFilter,
	getSampleFilter,
	getSamplelstTW,
	getSamplelstTWFromIds,
	getSamplelstTWFromFilters,
	getGroupFilterEntry,
	getGroupFilterOfConditions,
	getGvGroupFilterEntry,
	getGroupForRegion,
	getOthersGroup,
	getAvailabilityGroups,
	getPreAnalysisBody,
	renderPreAnalysisData,
	getDiffAnalyses,
	isGroupsDisabled,
	starburstNoteText,
	getNumericTermPreAnalysisNote
} from '../groups'
import { TermTypes, NUMERIC_TERM_DA } from '#types'

/**
 * Tests:
 *  - groups getSamplelstTWFromIds()
 *  - groups getFilter()
 *  - groups getSampleFilter()
 *  - groups getSamplelstTW()
 *  - groups getAvailabilityGroups()
 *  - groups getPreAnalysisBody()
 *  - groups renderPreAnalysisData()
 *  - groups renderPreAnalysisData() by data type, also of the term set of numeric dictionary terms
 *  - groups getDiffAnalyses()
 *  - groups isGroupsDisabled()
 *  - starburstNoteText()
 *  - getNumericTermPreAnalysisNote()
 */

const mockGrp1Values = [
	{ sampleId: 70, sample: 'SJALL044294' },
	{ sampleId: 100, sample: 'SJBALL047019' },
	{ sampleId: 109, sample: 'SJBALL047029' },
	{ sampleId: 139, sample: 'SJALL048686' },
	{ sampleId: 142, sample: 'SJALL048691' }
]
const mockGrp2Values = [
	{ sampleId: 49, sample: 'SJMLL033' },
	{ sampleId: 68, sample: 'SJALL046376' },
	{ sampleId: 73, sample: 'SJALL044301' },
	{ sampleId: 81, sample: 'SJBALL042261' },
	{ sampleId: 104, sample: 'SJBALL047023' }
]
const mockGrp1Name = 'Test Group 1'
const mockGrp2Name = 'Test Group 2'

const mockGrp1 = {
	name: mockGrp1Name,
	in: true,
	values: mockGrp1Values
}
const mockGrp2 = {
	name: mockGrp2Name,
	in: true,
	values: mockGrp2Values
}

const mockGrps = [mockGrp1, mockGrp2]

const mockTermGrp1Obj = {
	color: 'blue',
	key: mockGrp1Name,
	label: mockGrp1Name,
	list: mockGrp1Values
}

const mockTermGrp2Obj = {
	color: 'green',
	key: mockGrp2Name,
	label: mockGrp2Name,
	list: mockGrp2Values
}

const mockSamplelstTW = {
	isAtomic: true,
	q: { groups: mockGrps },
	term: {
		name: 'groups',
		type: 'samplelst',
		values: {
			[mockGrp1Name]: mockTermGrp1Obj,
			[mockGrp2Name]: mockTermGrp2Obj
		}
	}
}

const mockSamplelstTWOther = {
	isAtomic: true,
	term: {
		name: 'group',
		type: 'samplelst',
		values: {
			[mockGrp1Name]: mockTermGrp1Obj,
			[`Not in ${mockGrp1Name}`]: {
				key: `Not in ${mockGrp1Name}`,
				label: 'Not in Test Group 1',
				color: '#aaa',
				list: mockGrp1Values,
				in: false
			}
		}
	},
	q: {
		groups: [
			mockGrp1,
			{
				name: `Not in ${mockGrp1Name}`,
				in: false,
				values: mockGrp1Values
			}
		]
	}
}

function getFilterObj(opts) {
	if (!opts.values) throw new Error('getFilterObj: opts.values is required')
	const tvslst = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: {
						name: opts.termName || '',
						type: 'samplelst',
						values: opts.values
					}
				},
				noEdit: true
			}
		]
	}
	return tvslst
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- mass/groups -***-')
	test.end()
})

tape('groups getSamplelstTWFromIds()', test => {
	test.timeoutAfter(100)

	let input

	// Test case 1: Single group with sampleId list
	input = mockGrp1Values.map(item => item.sampleId)
	const values = mockGrp1Values.map(item => {
		return { sampleId: item.sampleId }
	})
	const expected = {
		isAtomic: true,
		q: {
			groups: [{ name: 'group', in: true, values }]
		},
		term: {
			name: 'group',
			type: 'samplelst',
			values: {
				group: {
					key: 'group',
					list: values
				}
			}
		}
	}
	const result = getSamplelstTWFromIds(input)
	test.deepEqual(
		result,
		expected,
		'getSamplelstTWFromIds should return the correct tvslst object for a single group with sampleId list.'
	)

	// Test case 2: No sampleId
	input = ''
	test.throws(
		() => {
			getSamplelstTWFromIds(input)
		},
		/getSamplelstTWFromIds: ids is empty/,
		'getSamplelstTWFromIds should throw an error for an empty sampleId.'
	)

	// Test case 3: Input not an array
	input = 'testId1234'
	test.throws(
		() => {
			getSamplelstTWFromIds(input)
		},
		/getSamplelstTWFromIds: ids must be an array/,
		'getSamplelstTWFromIds should throw if input is not an array.'
	)

	test.end()
})

tape('groups getFilter()', test => {
	test.timeoutAfter(100)

	let input, result, expected

	// Test case 1: Multiple groups
	input = mockSamplelstTW
	expected = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [
			{
				noEdit: false,
				type: 'tvs',
				tvs: {
					term: {
						name: 'groups',
						type: 'samplelst',
						values: {
							[mockGrp1Name]: mockTermGrp1Obj,
							[mockGrp2Name]: mockTermGrp2Obj
						}
					}
				}
			}
		]
	}
	result = getFilter(input)
	test.deepEqual(result, expected, 'getFilter should return the correct tvslst object for multiple groups.')

	// Test case 2: Single group
	input = mockSamplelstTWOther
	expected = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: {
						name: 'group',
						type: 'samplelst',
						values: {
							[mockGrp1Name]: mockTermGrp1Obj,
							[`Not in ${mockGrp1Name}`]: {
								key: `Not in ${mockGrp1Name}`,
								label: `Not in ${mockGrp1Name}`,
								color: '#aaa',
								list: mockGrp1Values,
								in: false
							}
						}
					}
				},
				noEdit: false
			}
		]
	}
	result = getFilter(input)
	test.deepEqual(
		result,
		expected,
		'getFilter should return the correct tvslst object for one group with a other or "not in" group.'
	)

	test.end()
})

tape('groups getSampleFilter()', test => {
	test.timeoutAfter(100)
	let input

	// Test case 1: Valid sampleId
	input = 'testId1234'
	const values = {
		['']: {
			color: undefined,
			key: '',
			label: '',
			list: [{ sampleId: input }]
		}
	}
	const expected = getFilterObj({ values })
	const result = getSampleFilter(input)
	test.deepEqual(result, expected, 'getSampleFilter should return the correct tvslst object for a single sampleId.')

	// Test case 2: No sampleId
	input = ''
	test.throws(
		() => {
			getSampleFilter(input)
		},
		/getSampleFilter: sampleId is empty/,
		'getSampleFilter should throw an error for an empty sampleId.'
	)

	// Test case 3: Multiple sampleIds
	input = ['testId1234', 'testId5678']
	test.throws(
		() => {
			getSampleFilter(input)
		},
		/getSampleFilter: sampleId arg cannot be an array/,
		'getSampleFilter should throw if input is an array.'
	)

	test.end()
})

tape('groups getSamplelstTW()', test => {
	test.timeoutAfter(100)

	let input, result

	//Test case 1: Single group. Should create a second other or 'not in' group
	input = [
		{
			color: 'blue',
			items: mockGrp1Values,
			name: 'Test Group 1'
		}
	]
	result = getSamplelstTW(input)
	test.deepEqual(
		result,
		mockSamplelstTWOther,
		'getSamplelstTW should return the correct sample list for single group with not in group.'
	)

	//Test case 2: Two groups
	input = [
		{
			color: 'blue',
			items: mockGrp1Values,
			name: mockGrp1Name
		},
		{
			color: 'green',
			items: mockGrp2Values,
			name: mockGrp2Name
		}
	]
	result = getSamplelstTW(input)
	test.deepEqual(result, mockSamplelstTW, 'getSamplelstTW should return the correct sample list for two groups.')
	test.end()
})

tape('groups getSamplelstTWFromFilters()', test => {
	test.timeoutAfter(100)

	const filter = (key: string) => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term: { id: 'sex', type: 'categorical' }, values: [{ key }] } }]
	})
	const tw: any = getSamplelstTWFromFilters([
		{ name: mockGrp1Name, color: 'blue', filter: filter('1'), sampleCount: 3 },
		{ name: mockGrp2Name, color: 'green', filter: filter('2'), sampleMapping: 'parentToChildren' }
	])
	test.deepEqual(
		tw,
		{
			isAtomic: true,
			term: {
				name: 'groups',
				type: 'samplelst',
				values: {
					[mockGrp1Name]: { key: mockGrp1Name, label: mockGrp1Name, color: 'blue' },
					[mockGrp2Name]: { key: mockGrp2Name, label: mockGrp2Name, color: 'green' }
				}
			},
			q: {
				groups: [
					{ name: mockGrp1Name, in: true, filter: filter('1'), sampleCount: 3 },
					{ name: mockGrp2Name, in: true, filter: filter('2'), sampleMapping: 'parentToChildren' }
				]
			}
		},
		'should carry the filter of each group, and list no sample'
	)

	test.deepEqual(
		getGroupFilterEntry(tw, mockGrp2Name),
		filter('2'),
		'getGroupFilterEntry should give the filter of a group that is defined by one'
	)
	test.notEqual(getGroupFilterEntry(tw, mockGrp2Name), tw.q.groups[1].filter, 'as a copy')

	const listed: any = getSamplelstTW([{ name: mockGrp1Name, items: mockGrp1Values }])
	const entry = getGroupFilterEntry(listed, mockGrp1Name)
	test.equal(entry.type, 'tvs', 'getGroupFilterEntry should give a tvs for a group that lists its samples')
	test.deepEqual(
		entry.tvs.term.values.group.list,
		mockGrp1Values.map((v: any) => ({ sampleId: v.sampleId })),
		'that lists the samples of the category'
	)
	test.end()
})

tape('groups getGroupForRegion()', test => {
	test.timeoutAfter(100)

	const values = [{ sampleId: 1 }, { sampleId: 2 }]
	test.equal(getGroupForRegion({ name: 'a', values }), values, 'a group that lists its samples is its list')
	const filter = { type: 'tvslst', in: true, join: '', lst: [] }
	const filter0 = { op: 'and', content: [] }
	test.deepEqual(
		getGroupForRegion({ name: 'a', color: 'red', sampleCount: 3, filter, filter0, sampleMapping: 'parentToChildren' }),
		{ filter, filter0, sampleMapping: 'parentToChildren' },
		'a group defined by a filter is its filter, with its cohort filter and sample level'
	)
	test.deepEqual(getGroupForRegion({ name: 'a' }), [], 'a group with neither has no samples')
	test.end()
})

tape('groups getOthersGroup()', test => {
	test.timeoutAfter(100)

	const placeholder = { name: 'Not in a', in: false, values: [{ sampleId: 1, sample: 's1' }, { sampleId: 2 }] }
	const cohort = { type: 'tvs', tvs: { term: { id: 'sex', type: 'categorical' }, values: [{ key: '1' }] } }
	const group: any = getOthersGroup(placeholder, {
		filter: { type: 'tvslst', in: true, join: '', lst: [cohort] },
		filter0: null
	})
	test.equal(group.values, undefined, 'the group lists no sample')
	test.equal(group.in, true, 'the group is not a placeholder')
	test.equal(group.filter0, null, 'the group carries the cohort filter that it was made with')
	test.equal(group.filter.join, 'and', 'its filter joins two entries')
	const [notListed, inCohort] = group.filter.lst
	test.equal(notListed.tvs.isnot, true, 'the first entry excludes')
	test.deepEqual(
		Object.values(notListed.tvs.term.values).flatMap((v: any) => v.list.map(i => i.sampleId)),
		[1, 2],
		'the samples that the placeholder lists'
	)
	test.deepEqual(inCohort, cohort, 'the second entry is the filter of the app')
	test.deepEqual(
		getGroupForRegion(group),
		{ filter: group.filter, filter0: null, sampleMapping: undefined },
		'a region request takes it as a filter'
	)

	const alone: any = getOthersGroup(placeholder, { filter: { type: 'tvslst', in: true, join: '', lst: [] } })
	test.equal(alone.filter.lst.length, 1, 'without a filter of the app, the filter only excludes the listed samples')
	test.notOk('filter0' in alone, 'and the group carries no cohort filter')
	test.end()
})

tape('groups getAvailabilityGroups()', test => {
	test.timeoutAfter(100)

	const sex = (key: string) => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term: { id: 'sex', type: 'categorical' }, values: [{ key }] } }]
	})
	const byFilter = getSamplelstTWFromFilters([
		{ name: 'a', filter: sex('1'), filter0: null, sampleCount: 3 },
		{ name: 'b', filter: sex('2'), sampleMapping: 'parentToChildren' }
	])
	test.deepEqual(
		getAvailabilityGroups(byFilter),
		[
			{ name: 'a', filter: sex('1'), filter0: null },
			{ name: 'b', filter: sex('2'), sampleMapping: 'parentToChildren' }
		],
		'a group defined by a filter is given as its filter, with its cohort filter and sample level'
	)
	for (const sampleMapping of ['parentToChildren', 'childrenToParent']) {
		const tw = getSamplelstTWFromFilters([{ name: 'mapped', filter: sex('1'), sampleMapping }])
		test.equal(tw.q.groups[0].sampleMapping, sampleMapping, `${sampleMapping} is preserved in the term wrapper`)
		test.deepEqual(
			getAvailabilityGroups(tw),
			[{ name: 'mapped', filter: sex('1'), sampleMapping }],
			`${sampleMapping} is preserved in the availability request`
		)
	}
	const unmapped = getSamplelstTWFromFilters([{ name: 'unmapped', filter: sex('1') }])
	test.notOk('sampleMapping' in unmapped.q.groups[0], 'an unmapped group has no mapping property')
	test.deepEqual(
		getAvailabilityGroups(unmapped),
		[{ name: 'unmapped', filter: sex('1') }],
		'an unmapped availability request has no mapping property'
	)

	const listed = getSamplelstTW([{ name: 'a', items: [{ sampleId: 1, sample: 's1' }, { sampleId: 2 }] }])
	const termfilter = { filter: sex('1'), filter0: { x: 1 } }
	const [a, notA]: any[] = getAvailabilityGroups(listed, termfilter)
	test.deepEqual(a, { name: 'a', values: [{ sampleId: 1 }, { sampleId: 2 }] }, 'a listed group is given as its ids')
	test.equal(notA.name, 'Not in a', 'the rest of a listed group is kept')
	test.notOk('values' in notA, 'the rest is not given as the list of the group it is the rest of')
	test.deepEqual(notA.filter, getOthersGroup(listed.q.groups[1], termfilter).filter, 'the rest is given as its filter')
	test.deepEqual(notA.filter0, { x: 1 }, 'with the cohort filter of the app')
	test.end()
})

tape('groups getPreAnalysisBody()', test => {
	test.timeoutAfter(100)

	const app = { vocabApi: { vocab: { genome: 'hg38-test', dslabel: 'TermdbTest' } } }
	const cohort = { type: 'tvs', tvs: { term: { id: 'sex', type: 'categorical' }, values: [{ key: '1' }] } }
	const termfilter = { filter: { type: 'tvslst', in: true, join: '', lst: [cohort] }, filter0: { x: 1 } }

	const listed = getSamplelstTW([{ name: 'a', items: [{ sampleId: 1, sample: 's1' }, { sampleId: 2 }] }])
	const before = structuredClone(listed.q.groups)
	const body: any = getPreAnalysisBody(app, listed.q.groups, termfilter, { termSet: 'set1' })
	const [a, notA] = body.samplelst.groups
	test.equal(a, listed.q.groups[0], 'a group that lists its samples is sent as it is')
	test.deepEqual(
		notA,
		getOthersGroup(listed.q.groups[1], termfilter),
		'an in:false placeholder is sent as the group that it stands for'
	)
	test.notOk('values' in notA, 'which does not list the samples of the other group')
	test.deepEqual(listed.q.groups, before, 'the groups of the variable are not changed')
	test.deepEqual(
		{ ...body, samplelst: undefined },
		{
			genome: 'hg38-test',
			dslabel: 'TermdbTest',
			samplelst: undefined,
			filter: termfilter.filter,
			filter0: termfilter.filter0,
			termSet: 'set1',
			preAnalysis: true
		},
		'with the genome, the dataset, the filter of the app and what the route needs besides'
	)

	const two = getSamplelstTW([
		{ name: 'a', items: [{ sampleId: 1 }] },
		{ name: 'b', items: [{ sampleId: 2 }] }
	])
	const byFilter = getSamplelstTWFromFilters([
		{ name: 'a', filter: termfilter.filter, filter0: null },
		{ name: 'b', filter: termfilter.filter }
	])
	for (const tw of [two, byFilter]) {
		// without a filter of the app, as from a host that has none
		const { samplelst, filter, filter0 }: any = getPreAnalysisBody(app, tw.q.groups)
		test.deepEqual(samplelst.groups, tw.q.groups, 'two groups without a placeholder are sent as they are')
		test.equal(filter, undefined, 'without a filter of the app, none is sent')
		test.equal(filter0, undefined, 'and no cohort filter')
	}
	test.end()
})

tape('groups getGroupFilterOfConditions()', test => {
	const tvs = (id, key) => ({ type: 'tvs', tvs: { term: { id, type: 'categorical' }, values: [{ key }] } })
	const one = { type: 'tvslst', in: true, join: '', lst: [tvs('sex', '1')] }
	const two = { type: 'tvslst', in: true, join: 'and', lst: [tvs('diaggrp', 'a'), tvs('race', 'b')] }
	const either = { type: 'tvslst', in: true, join: 'or', lst: [tvs('diaggrp', 'a'), tvs('diaggrp', 'b')] }

	const single: any = getGroupFilterOfConditions([undefined, one])
	test.equal(single.tag, 'filterUiRoot', 'the filter is the part of a group that is its own')
	test.deepEqual(single.lst, one.lst, 'a filter that is not given is left out')

	const joined: any = getGroupFilterOfConditions([one, { type: 'tvslst', in: true, join: '', lst: [] }, two])
	test.equal(joined.join, 'and', 'filters are joined with "and"')
	test.deepEqual(joined.lst, [...one.lst, ...two.lst], 'with the conditions of each, and an empty filter is left out')

	const nested: any = getGroupFilterOfConditions([one, either])
	test.deepEqual(
		[nested.join, nested.lst.length, nested.lst[1].join],
		['and', 2, 'or'],
		'a filter of alternatives stays one entry'
	)
	test.notOk(JSON.stringify(nested).includes('sampleId'), 'no sample is listed')
	test.end()
})

tape('groups getGvGroupFilterEntry()', test => {
	const dt = (type, key) => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term: { id: type, type }, values: [{ key }] } }]
	})
	const groups = [
		{ name: 'Mutated', type: 'filter', filter: dt('dtsnvindel', 'M') },
		{ name: 'Loss', type: 'filter', filter: dt('dtcnv', 'CNV_loss') },
		{ name: 'Wildtype', type: 'filter', filter: dt('dtsnvindel', 'WT') }
	]
	const tw = { term: { type: 'geneVariant', name: 'TP53' }, q: { type: 'custom-groupset', customset: { groups } } }

	test.deepEqual(getGvGroupFilterEntry(tw, 'Mutated'), groups[0].filter, 'the first group is its filter')
	const third: any = getGvGroupFilterEntry(tw, 'Wildtype')
	test.deepEqual(
		third.lst.map(i => [i.tvs.term.id, i.tvs.values[0].key, !!i.tvs.isnot]),
		[
			['dtsnvindel', 'WT', false],
			['dtsnvindel', 'M', true],
			['dtcnv', 'CNV_loss', true]
		],
		'a later group is its filter, without the samples of the groups before it'
	)
	test.deepEqual(groups[2].filter, dt('dtsnvindel', 'WT'), 'the filters of the tw are not modified')

	const predefined = {
		term: { type: 'geneVariant', name: 'TP53', groupsetting: { lst: [{ groups: [] }, { groups }] } },
		q: { type: 'predefined-groupset', predefined_groupset_idx: 1 }
	}
	test.deepEqual(
		getGvGroupFilterEntry(predefined, 'Mutated'),
		groups[0].filter,
		'the groups of a predefined set are used'
	)
	test.equal(getGvGroupFilterEntry(tw, 'Other'), undefined, 'undefined for a group that the tw does not have')
	test.equal(
		getGvGroupFilterEntry({ term: tw.term, q: { type: 'values' } }, 'Mutated'),
		undefined,
		'undefined without a group setting'
	)
	test.end()
})

tape('groups renderPreAnalysisData()', test => {
	const holder: any = d3s.select('body').append('div')
	const samplelstTW = {
		q: { groups: [{ name: 'g1' }, { name: 'g2' }] },
		term: { values: { g1: { color: 'red' }, g2: { color: 'blue' } } }
	}
	const render = (data: any, alert?: string) => {
		holder.selectAll('*').remove()
		renderPreAnalysisData({ preAnalysisData: { data, alert }, samplelstTW, groups: [], holder, self: {} })
		return {
			inputs: holder.selectAll('input[type=radio]').nodes() as HTMLInputElement[],
			run: holder.select('[data-testid=sjpp-da-run-btn]').node()
		}
	}

	const under = render({ g1: 100, g2: 100 })
	test.equal(under.inputs.length, 3, 'should list the 3 methods')
	test.ok(
		under.inputs.every(i => !i.disabled),
		'should offer every method under the limit'
	)
	test.ok(under.run, 'should show the run button')

	const alert = '2980 samples selected exceeds the limit of 500 per run. Please narrow the cohort.'
	const over = render({ g1: 2930, g2: 50 }, alert)
	test.equal(over.inputs.length, 3, 'should still list the 3 methods over the limit')
	test.ok(
		over.inputs.every(i => i.disabled),
		'should gray out every method over the limit'
	)
	test.equal(over.run, null, 'should not show the run button over the limit')
	test.ok(holder.text().includes(alert), 'should show the alert')

	const renderSplicing = (alert?: string) => {
		holder.selectAll('*').remove()
		renderPreAnalysisData({
			preAnalysisData: { data: { g1: 100, g2: 100 }, alert },
			samplelstTW,
			groups: [],
			holder,
			self: {},
			termType: TermTypes.JUNCTION
		})
		return {
			inputs: holder.selectAll('input[type=radio]').nodes() as HTMLInputElement[],
			run: holder.select('[data-testid=sjpp-da-run-btn]').node()
		}
	}
	const splicing = renderSplicing()
	test.deepEqual(
		splicing.inputs.map(i => [i.value, i.checked]),
		[['leafcutter', true]],
		'should list leafcutter as the only splicing method, checked'
	)
	test.ok(splicing.run, 'should show the splicing run button')
	const splicingAlert = renderSplicing(alert)
	test.ok(
		splicingAlert.inputs.every(i => i.disabled),
		'should gray out the splicing method with an alert'
	)
	test.equal(splicingAlert.run, null, 'should not show the splicing run button with an alert')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('groups renderPreAnalysisData() by data type', async test => {
	const holder: any = d3s.select('body').append('div')
	const samplelstTW: any = {
		q: { groups: [{ name: 'g1' }, { name: 'g2' }] },
		term: { values: { g1: { color: 'red' }, g2: { color: 'blue' } } }
	}
	/** renders the panel, and returns its method radios, its selects, and the config that the run button dispatches */
	const render = (termType: string, data: any, more: any = {}, queries: any = {}, hostType?: string) => {
		holder.selectAll('*').remove()
		const dispatched: any[] = []
		const self = {
			type: hostType,
			state: {},
			app: {
				dispatch: (a: any) => dispatched.push(a),
				vocabApi: { termdbConfig: { queries } },
				opts: { genome: { majorchrorder: ['chr1', 'chrM'] } }
			}
		}
		renderPreAnalysisData({
			preAnalysisData: { data, ...more },
			samplelstTW,
			groups: [],
			holder,
			self,
			termType,
			...more
		})
		const radios = (holder.selectAll('input[type=radio]').nodes() as HTMLInputElement[]).map(i => ({
			value: i.value,
			checked: i.checked,
			disabled: i.disabled,
			title: (i.closest('[title]') as HTMLElement | null)?.title
		}))
		const selects = (holder.selectAll('select').nodes() as HTMLSelectElement[]).map(s => [
			s.getAttribute('data-testid'),
			s.value,
			[...s.options].map(o => o.value)
		])
		const run = holder.select('[data-testid=sjpp-da-run-btn]')
		if (!run.empty()) (run.node() as HTMLElement).click()
		const sb = holder.select('[data-testid=sjpp-da-starburst-btn]')
		if (!sb.empty()) (sb.node() as HTMLElement).click()
		const note = holder.select('[data-testid=sjpp-da-note-counts]')
		return {
			radios,
			selects,
			note: note.empty() ? null : note.text(),
			checkbox: !holder.select('[data-testid=sjpp-da-background-checkbox]').empty(),
			runText: run.empty() ? null : run.text(),
			dispatched,
			config: dispatched[0]?.config,
			// what the starburst button dispatches, after the run button's
			starburst: sb.empty() ? null : dispatched[dispatched.length - 1]?.config
		}
	}

	const ge = render(TermTypes.GENE_EXPRESSION, { g1: 5, g2: 5 }, { lowMemoryMethods: ['limma'] })
	test.deepEqual(
		ge.radios.map(r => [r.value, r.checked, r.disabled]),
		[
			['edgeR', true, false],
			['wilcoxon', false, true],
			['limma', false, true]
		],
		'expression grays out wilcoxon on small groups and a method over memory'
	)
	test.ok(
		ge.radios[1].title?.includes('Wilcoxon needs more than 8 samples in at least one group'),
		'and says why wilcoxon cannot run'
	)
	test.ok(ge.radios[2].title?.includes('Server memory is too low to run Limma on 10 samples'), 'and why limma cannot')
	test.equal(ge.runText, 'Differential Gene Expression Analysis', 'expression run button')
	test.equal(ge.starburst, null, 'expression offers no starburst')
	test.deepEqual(
		[ge.config?.chartType, ge.config?.termType, ge.config?.settings],
		['diffExpression', TermTypes.GENE_EXPRESSION, { volcano: { method: 'edgeR' } }],
		'expression launches with the checked method'
	)
	const inTab = render(TermTypes.GENE_EXPRESSION, { g1: 5, g2: 5 }, {}, {}, 'groups')
	await new Promise(resolve => setTimeout(resolve, 0))
	test.deepEqual(
		inTab.dispatched.map(a => [a.type, a.activeTab]),
		[
			['tab_set', -1],
			['plot_create', undefined]
		],
		'a run from the groups tab closes the tab, then shows the plot'
	)
	test.deepEqual(
		ge.dispatched.map((a: any) => a.type),
		['plot_create'],
		'and a run from elsewhere leaves the tabs as they are'
	)
	const preferred = render(
		TermTypes.GENE_EXPRESSION,
		{ g1: 100, g2: 100 },
		{},
		{ rnaseqGeneCount: { defaultMethod: 'wilcoxon' } }
	)
	test.deepEqual(
		preferred.radios.map(r => [r.value, r.checked]),
		[
			['wilcoxon', true],
			['edgeR', false],
			['limma', false]
		],
		'expression leads with the method that the dataset prefers'
	)

	// a dataset whose isoforms are compared with their genes
	const both = { rnaseqGeneCount: true, isoformExpressionCount: { sumsToGeneCounts: true } }
	const methodNote = () => {
		const n = holder.select('[data-testid=sjpp-da-note-method]')
		return n.empty() ? null : n.text()
	}
	const merged = render(TermTypes.GENE_EXPRESSION, { g1: 9, g2: 5 }, {}, both)
	test.equal(merged.runText, 'Differential Gene and Isoform Expression Analysis', 'one analysis of genes and isoforms')
	test.deepEqual(
		[merged.config?.termType, merged.config?.settings.volcano.method],
		[TermTypes.GENE_EXPRESSION, 'wilcoxon'],
		'which starts on Wilcoxon, on the gene counts'
	)
	test.ok(
		methodNote()?.includes('Isoforms are compared with Wilcoxon only'),
		'and says what the other methods leave out'
	)
	const small = render(TermTypes.GENE_EXPRESSION, { g1: 8, g2: 5 }, {}, both)
	test.deepEqual(
		[small.config?.settings.volcano.method, methodNote()],
		['edgeR', null],
		'groups too small for Wilcoxon start on edgeR, which then compares the isoforms too'
	)
	samplelstTW.pseudobulk = { assay: 'a' }
	const pb = render(TermTypes.GENE_EXPRESSION, { g1: 100, g2: 100 }, {}, both)
	test.deepEqual(
		[pb.runText, pb.config?.settings.volcano.method, methodNote()],
		['Differential Gene Expression Analysis', 'edgeR', null],
		'pseudobulk counts are of genes only, and start on edgeR'
	)
	delete samplelstTW.pseudobulk
	const geneOnly = render(
		TermTypes.GENE_EXPRESSION,
		{ g1: 100, g2: 100 },
		{},
		{ rnaseqGeneCount: true, isoformExpressionCount: true }
	)
	test.deepEqual(
		[geneOnly.runText, geneOnly.config?.settings.volcano.method, methodNote()],
		['Differential Gene Expression Analysis', 'edgeR', null],
		'isoform counts that the gene counts are not sums of change nothing'
	)

	const dmQueries = {
		dnaMethylation: {
			elementTypes: [
				{ key: 'promoter', label: 'Promoter' },
				{ key: 'dmr_scan', label: 'DMR scan' }
			]
		}
	}
	const dm = render(TermTypes.DNA_METHYLATION, { g1: 20, g2: 20 }, { onElementType: () => {} }, dmQueries)
	test.deepEqual(dm.radios, [], 'methylation offers no method')
	test.deepEqual(
		dm.selects,
		[['sjpp-da-element-select', 'promoter', ['promoter', 'dmr_scan']]],
		'methylation offers its element classes'
	)
	test.deepEqual(dm.config?.settings, { volcano: { elementType: 'promoter' } }, 'and launches on the class')
	const scan = render(
		TermTypes.DNA_METHYLATION,
		{ g1: 20, g2: 20 },
		{ onElementType: () => {}, elementType: 'dmr_scan' },
		dmQueries
	)
	test.deepEqual(
		scan.selects,
		[
			['sjpp-da-element-select', 'dmr_scan', ['promoter', 'dmr_scan']],
			['sjpp-da-scan-select', '', ['', 'chr1']]
		],
		'the scan offers the genome and its chromosomes'
	)
	test.notOk(scan.checkbox, 'and no background correction')
	test.equal(scan.runText, 'Differential DNA Methylation Analysis', 'methylation run button')
	test.deepEqual(scan.config?.settings, { volcano: { elementType: 'dmr_scan' } }, 'and launches the whole-genome scan')
	const noChoice = render(TermTypes.DNA_METHYLATION, { g1: 20, g2: 20 }, {}, dmQueries)
	test.deepEqual(
		[noChoice.selects, noChoice.config?.settings],
		[[], undefined],
		'methylation offers no class without a caller to refetch the counts'
	)
	test.equal(scan.starburst, null, 'no starburst without per-CpG methylation and transcript counts')
	const withIsoforms = render(
		TermTypes.DNA_METHYLATION,
		{ g1: 20, g2: 20 },
		{},
		{ isoformExpressionCount: {}, dnaMethylation: { regionAnalysis: 'cpg' } }
	)
	test.deepEqual(
		withIsoforms.starburst,
		{ chartType: 'methylationStarburst', tw: samplelstTW },
		'methylation offers the starburst on the groups when the dataset has what it needs'
	)
	const overLimit = render(
		TermTypes.DNA_METHYLATION,
		{ g1: 3000, g2: 3000 },
		{ alert: 'over the methylation sample limit' },
		{ isoformExpressionCount: {}, dnaMethylation: { regionAnalysis: 'cpg' } }
	)
	test.deepEqual(
		[overLimit.runText, overLimit.starburst],
		[null, { chartType: 'methylationStarburst', tw: samplelstTW }],
		'a methylation alert hides the run button but not the starburst, which checks its own samples'
	)

	const ds = render(TermTypes.JUNCTION, { g1: 600, g2: 400 })
	test.deepEqual(
		ds.config?.settings,
		{ volcano: { method: 'leafcutter', minSamplesPerIntron: 20, minSamplesPerGroup: 10 } },
		'splicing launches with its filters scaled to the samples with data'
	)
	test.equal(ds.note, null, 'no line under the counts without a note')

	const note = 'One sample per patient is tested: 5 repeated samples are left out.'
	const lr = render(TermTypes.LIGAND_RECEPTOR, { g1: 20, g2: 20 }, { note })
	test.deepEqual(lr.radios, [], 'cell-cell communication offers no method')
	test.equal(lr.note, note, 'and shows the note of its counts')
	test.equal(lr.runText, 'Differential Cell-Cell Communication Analysis', 'cell-cell communication run button')
	test.deepEqual(
		[lr.config?.chartType, lr.config?.termType, lr.config?.settings],
		['differentialAnalysis', TermTypes.LIGAND_RECEPTOR, undefined],
		'and launches on the defaults of its volcano'
	)

	const termSet = { dataLabel: 'Set B', volcanoSettings: { termSet: 'setB' } }
	const nt = render(NUMERIC_TERM_DA, { g1: 20, g2: 20 }, termSet)
	test.ok(holder.text().includes('Samples with Set B data:'), 'numeric terms name the counts by the term set')
	test.deepEqual(
		nt.radios.map(r => [r.value, r.checked, r.disabled]),
		[
			['wilcoxon', true, false],
			['paired', false, false]
		],
		'numeric terms offer the rank-sum and the paired method, the rank-sum checked'
	)
	test.equal(nt.runText, 'Differential Set B Analysis', 'numeric terms name the run button by the term set')
	test.deepEqual(
		[nt.config?.chartType, nt.config?.termType, nt.config?.settings],
		['differentialAnalysis', NUMERIC_TERM_DA, { volcano: { termSet: 'setB', method: 'wilcoxon' } }],
		'and launch on the term set of the panel, with the checked method'
	)
	const pairAlert = '2 patients have a sample in each group, and at least 3 are needed.'
	const unpaired = render(NUMERIC_TERM_DA, { g1: 20, g2: 20 }, { ...termSet, pairAlert })
	test.deepEqual(
		unpaired.radios.map(r => [r.value, r.checked, r.disabled]),
		[
			['wilcoxon', true, false],
			['paired', false, true]
		],
		'numeric terms gray out the paired method when the samples cannot be paired'
	)
	test.ok(unpaired.radios[1].title?.includes(pairAlert), 'and say why')
	test.equal(unpaired.config?.settings.volcano.method, 'wilcoxon', 'the rank-sum test is still run')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('groups getDiffAnalyses()', test => {
	const analyses = (queries?: any) =>
		getDiffAnalyses({ app: { vocabApi: { termdbConfig: { queries } } } }).map((a: any) => a.dataType)
	test.deepEqual(analyses(), [], 'no analysis for a dataset without queries')
	test.deepEqual(
		analyses({
			rnaseqGeneCount: {},
			isoformExpressionCount: {},
			dnaMethylation: { promoter: {} },
			junction: { cluster: {} },
			singleCell: { LR: { featureTypes: ['pathway'] } }
		}),
		['rnaseqGeneCount', 'dnaMethylation', 'junction', 'ligandReceptor'],
		'the analyses of the data that the dataset has, each with the data type of its counts, and none of isoforms alone'
	)
	const expressionLabels = (queries: any) =>
		getDiffAnalyses({ app: { vocabApi: { termdbConfig: { queries } } } }).map((a: any) => a.label)
	test.deepEqual(
		[
			expressionLabels({ rnaseqGeneCount: true, isoformExpressionCount: { sumsToGeneCounts: true } }),
			expressionLabels({ rnaseqGeneCount: true, isoformExpressionCount: true }),
			expressionLabels({ isoformExpressionCount: true })
		],
		[
			['Differential Gene and Isoform Expression Analysis'],
			['Differential Gene Expression Analysis'],
			['Differential Isoform Expression Analysis']
		],
		'one expression analysis, of both when they can be compared, and of isoforms without gene counts'
	)
	test.deepEqual(
		analyses({ singleCell: { LR: { featureTypes: [] } } }),
		[],
		'no cell-cell communication analysis for ligand-receptor data without a matrix'
	)
	const [lr] = getDiffAnalyses({
		app: { vocabApi: { termdbConfig: { queries: { singleCell: { LR: { featureTypes: ['interaction'] } } } } } }
	})
	test.equal(lr.label, 'Differential Cell-Cell Communication Analysis', 'the label of cell-cell communication')
	test.end()
})

tape('isGroupsDisabled()', test => {
	test.equal(isGroupsDisabled(undefined), false, 'Should return false without termdbConfig')
	test.equal(isGroupsDisabled({}), false, 'Should return false without massNav')
	test.equal(isGroupsDisabled({ massNav: { tabs: {} } }), false, 'Should return false without a groups tab entry')
	test.equal(
		isGroupsDisabled({ massNav: { tabs: { groups: { hide: false, disabled: false } } } }),
		false,
		'Should return false when the groups tab is neither hidden nor disabled'
	)
	test.equal(
		isGroupsDisabled({ massNav: { tabs: { filter: { disabled: true } } } }),
		false,
		'Should return false when only another tab is disabled'
	)
	test.equal(
		isGroupsDisabled({ massNav: { tabs: { groups: { disabled: true } } } }),
		true,
		'Should return true when the groups tab is disabled'
	)
	test.equal(
		isGroupsDisabled({ massNav: { tabs: { groups: { hide: true } } } }),
		true,
		'Should return true when the groups tab is hidden'
	)
	test.end()
})

tape('starburstNoteText()', test => {
	const res = (kind: string) => ({
		sampleSize1: 140,
		sampleSize2: 225,
		transcripts: { kind, promoter: 33036, body: 29232 }
	})
	const atMost = starburstNoteText(res('atMost'))
	test.ok(atMost.includes('140 vs 225 samples'), 'should give the samples with methylation and expression')
	test.ok(
		atMost.includes('up to 33,036 transcripts by core promoter and 29,232 by body'),
		'should give the most transcripts of each panel as upper bounds, without a cached run'
	)
	const plotted = starburstNoteText(res('plotted'))
	test.ok(
		plotted.includes('on 33,036 transcripts by core promoter and 29,232 by body (from an earlier run'),
		'should give the exact transcripts of each panel, from a cached run'
	)
	test.end()
})

tape('getNumericTermPreAnalysisNote()', test => {
	test.equal(
		getNumericTermPreAnalysisNote({ pairs: 4, repeatedSamples: { g1: 2, g2: 1 } }),
		'One sample per patient is tested: 3 repeated samples are left out. 4 patients have a sample in each group, for the paired method.',
		'should tell the samples that are left out, then the patients of the paired method'
	)
	test.equal(
		getNumericTermPreAnalysisNote({ pairs: 1 }),
		'1 patient has a sample in each group, for the paired method.',
		'should tell only the patients of the paired method when no sample is left out'
	)
	test.equal(getNumericTermPreAnalysisNote({ pairs: 0 }), '', 'should be empty without either')
	test.end()
})
