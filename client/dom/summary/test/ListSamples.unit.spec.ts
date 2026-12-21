import type { AppApi } from '#rx'
import tape from 'tape'
import { ListSamples } from '../ListSamples'
import { getBoxPlotMockData } from '#plots/boxplot/test/mockBoxPlotData.ts'
import { getTermCopy } from '../../../test/testdata/termjson'
import type { AnnotatedSampleEntry } from 'types/termdb'

/*
Tests:
	- Default ListSamples constructor
	- ListSamples constructor throws for incomplete range parameters
	- ListSamples constructor throws for invalid term
	- getTvsLst() processes all three terms when present
    - ListSamples.getTvsLst() in constructor returns obj for categorical term and numeric overlay
	- getTvsLstEntry() handles missing term wrapper
	- createTvsValues() returns correct values array for numeric term
	- createTvsRanges() creates correct range for useRange=true
	- createTvsRanges() converts a range of scaled or transformed values to stored values
	- createTvsRanges() returns empty array for continuous term without bins
	- createTvsRanges() handles bins
	- createTvsRanges() handles uncomputable values
	- getTvsLstEntry() creates a fraction termCollection tvs from the clicked bin
	- getTvsLstEntry() uses the overlay bin of a fraction termCollection, not the brushed range
	- isContinuousOrBinned() returns correct boolean values per term type
	- isContinuousOrBinned() returns false when mode is not in term query
	- mayFilterGVSample() returns false for non-gene variant terms
	- setTableData() has the alias column only when a listed sample has an alias
*/

/*************************
 reusable helper functions
**************************/

function getNewListSamples(opts: any = {}) {
	const { mockConfig1, mockPlot1 } = getBoxPlotMockData()
	const mockApp = {} as AppApi
	const mockState: any = {
		plots: [mockConfig1],
		termfilter: { filter: 'test' }
	}

	const mockBins: any = { term1: { testKey: { start: 5, stop: 10 } } }

	if (opts.term2) {
		mockConfig1.term2 = opts.term2
		mockBins.term2 = { testKey: { start: 1000, stop: 2000 } }
	}

	const listSamples = new ListSamples({
		app: mockApp,
		termfilter: mockState.termfilter,
		term: mockConfig1.term as any,
		term2: mockConfig1.term2 as any,
		plot: mockPlot1 as any,
		bins: mockBins
	})

	return { listSamples, mockConfig1, mockPlot1, mockApp, mockState }
}

/**************
 test section
***************/

tape('\n', function (test) {
	test.comment('-***- dom/summary/ListSamples -***-')
	test.end()
})

tape('Default ListSamples constructor', test => {
	test.timeoutAfter(100)

	const mockApp = {} as AppApi
	const { mockConfig2, mockPlot1 } = getBoxPlotMockData()
	const mockState: any = {
		plots: [mockConfig2],
		termfilter: { filter: 'test' }
	}

	const listSamples = new ListSamples({
		app: mockApp,
		termfilter: mockState.termfilter,
		term: mockConfig2.term as any,
		term2: mockConfig2.term2 as any,
		plot: mockPlot1 as any
	})

	test.equal(listSamples.app, mockApp, 'Should set app correctly')
	test.equal(listSamples.plot, mockPlot1, 'Should set plot correctly')

	test.end()
})

tape('ListSamples constructor throws for incomplete range parameters', test => {
	test.timeoutAfter(100)

	const { mockConfig1, mockPlot1 } = getBoxPlotMockData()
	const mockApp = {} as AppApi
	const mockState: any = {
		plots: [mockConfig1],
		termfilter: { filter: 'test' }
	}

	const message = 'Should throw error when start is provided without end'
	try {
		new ListSamples({
			app: mockApp,
			termfilter: mockState.termfilter,
			term: mockConfig1.term as any,
			term2: mockConfig1.term2 as any,
			plot: mockPlot1 as any,
			start: 10,
			end: undefined
		})
		test.fail(message)
	} catch (e: any) {
		test.pass(`${message}: ${e.message || e}`)
	}

	test.end()
})

tape('ListSamples constructor throws for invalid term', test => {
	test.timeoutAfter(100)

	const { mockConfig2, mockPlot1 } = getBoxPlotMockData()
	const mockApp = {} as AppApi
	const mockState: any = {
		plots: [mockConfig2],
		termfilter: { filter: 'test' }
	}
	const message = `Should throw error if missing .term`
	try {
		new ListSamples({
			app: mockApp,
			termfilter: mockState.termfilter,
			term: {} as any,
			plot: mockPlot1 as any
		})
		test.fail(message)
	} catch (e: any) {
		test.pass(`${e}: ${message}`)
	}

	test.end()
})

tape('getTvsLst() processes all three terms when present', test => {
	test.timeoutAfter(100)

	const { listSamples } = getNewListSamples()

	test.equal(listSamples.tvslst.lst.length, 2, 'Should process both term and term2')
	test.equal(listSamples.terms.length, 2, 'Should track both terms in terms array')

	test.end()
})

tape('ListSamples.getTvsLst() in constructor returns obj for categorical term and numeric overlay', test => {
	test.timeoutAfter(100)

	const { listSamples } = getNewListSamples()

	const expected = {
		type: 'tvslst',
		in: true,
		join: 'and',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: {
						id: 'agedx',
						name: 'Age at Cancer Diagnosis',
						unit: 'Years',
						type: 'float',
						bins: {
							label_offset: 1,
							default: {
								type: 'regular-bin',
								label_offset: 1,
								bin_size: 3,
								first_bin: { startunbounded: true, stop: 2 }
								//mode: 'discrete'
								//label_offset_ignored: false
							},
							less: {
								type: 'regular-bin',
								label_offset: 1,
								bin_size: 5,
								first_bin: { startunbounded: true, stop: 5 },
								last_bin: { stopunbounded: true, start: 15 }
								//label_offset_ignored: false
							}
						},
						isleaf: true
					},
					ranges: [],
					values: [{ key: '1' }]
				}
			},
			{
				type: 'tvs',
				tvs: {
					term: {
						id: 'sex',
						name: 'Sex',
						type: 'categorical',
						groupsetting: { disabled: true },
						values: { 1: { label: 'Female', color: 'blue' }, 2: { label: 'Male', color: '#e75480' } }
					},
					values: [{ key: '1' }]
				}
			}
		]
	}

	test.deepEqual(listSamples.tvslst, expected, `Should return expected tvslst object`)
	test.end()
})

tape('getTvsLstEntry() handles missing term wrapper', test => {
	test.timeoutAfter(100)

	const { listSamples } = getNewListSamples()
	listSamples.t1 = null as any

	const message = 'Should throw error for missing term wrapper'
	try {
		listSamples.getTvsLstEntry(1)
		test.fail(message)
	} catch (e: any) {
		test.pass(`${message}: ${e.message || e}`)
	}

	test.end()
})

tape('createTvsValues() returns correct values array for numeric term', test => {
	test.timeoutAfter(100)

	const { listSamples, mockConfig1 } = getNewListSamples()

	const mockTvs: any = {
		type: 'tvs',
		tvs: {
			term: mockConfig1.term as any
		}
	}

	listSamples.createTvsValues(mockTvs, mockConfig1.term, 'testValueKey')
	test.true(
		mockTvs.tvs.values.length == 1 && mockTvs.tvs.values[0].key === 'testValueKey',
		'Should create values array with the correct entry for continuous term'
	)

	test.end()
})

tape('createTvsRanges() creates correct range for useRange=true', test => {
	test.timeoutAfter(100)

	const { mockConfig1, mockPlot1 } = getBoxPlotMockData()
	const mockApp = {} as AppApi
	const mockState: any = {
		plots: [mockConfig1],
		termfilter: { filter: 'test' }
	}
	const listSamples = new ListSamples({
		app: mockApp,
		termfilter: mockState.termfilter,
		term: mockConfig1.term as any,
		term2: mockConfig1.term2 as any,
		plot: mockPlot1 as any,
		start: 10,
		end: 20
	})

	const mockTvs: any = { ranges: [] }
	listSamples.createTvsRanges(mockTvs, 1, '')

	test.equal(mockTvs.ranges.length, 1, 'Should create one range entry')
	test.equal(mockTvs.ranges[0].start, 10, 'Should set start value correctly')
	test.equal(mockTvs.ranges[0].stop, 20, 'Should set stop value correctly')
	test.equal(mockTvs.ranges[0].startinclusive, true, 'Should include start boundary')
	test.equal(mockTvs.ranges[0].stopinclusive, true, 'Should include stop boundary')

	test.end()
})

tape('createTvsRanges() converts a range of scaled or transformed values to stored values', test => {
	test.timeoutAfter(100)

	const { mockConfig1, mockPlot1 } = getBoxPlotMockData()
	const getRange = (q: any) => {
		const term: any = { ...mockConfig1.term, q: { ...mockConfig1.term.q, ...q } }
		const listSamples = new ListSamples({
			app: {} as AppApi,
			termfilter: { filter: 'test' },
			term,
			term2: mockConfig1.term2 as any,
			plot: mockPlot1 as any,
			start: 1,
			end: 2
		})
		const mockTvs: any = { ranges: [] }
		listSamples.createTvsRanges(mockTvs, 1, '')
		return mockTvs.ranges[0]
	}
	const isAround = (range, start, stop) =>
		range.start <= start && range.start > start - 1e-6 && range.stop >= stop && range.stop < stop + 1e-6

	const logged = getRange({ transform: 'log10p1' })
	test.ok(isAround(logged, 9, 99), `should convert log10(x+1) values of 1 to 2 to x of 9 to 99`)
	const scaled = getRange({ scale: 10 })
	test.ok(isAround(scaled, 10, 20), `should convert values of 1 to 2 per 10 to 10 to 20`)
	const raw = getRange({})
	test.deepEqual([raw.start, raw.stop], [1, 2], `should keep the range of the stored values`)

	test.end()
})

tape('createTvsRanges() returns empty array for continuous term without bins', test => {
	test.timeoutAfter(100)

	const { listSamples, mockConfig1 } = getNewListSamples()

	const mockTvs: any = {
		type: 'tvs',
		tvs: {
			term: mockConfig1.term as any
		}
	}

	listSamples.createTvsRanges(mockTvs.tvs, 1, '')
	test.equal(mockTvs.tvs.ranges.length, 0, 'Should not create ranges for continuous term without bins')

	test.end()
})

tape('createTvsRanges() ignores bin value for continuous term', test => {
	test.timeoutAfter(100)
	const { mockConfig1, mockPlot1 } = getBoxPlotMockData()
	const mockApp = {} as AppApi
	const mockState: any = {
		plots: [mockConfig1],
		termfilter: { filter: 'test' }
	}

	const listSamples = new ListSamples({
		app: mockApp,
		termfilter: mockState.termfilter,
		term: mockConfig1.term as any,
		term2: mockConfig1.term2 as any,
		plot: mockPlot1 as any,
		start: 333,
		end: 999,
		// this opts.bin should not be used by continuous term, should use opts.start, stop instead
		bins: { term1: { testKey: { start: 5, stop: 10 } } }
	})

	const mockTvs: any = {}
	listSamples.createTvsRanges(mockTvs, 1, 'testKey')
	test.deepEqual(
		mockTvs.ranges[0],
		{ start: 333, stop: 999, startinclusive: true, stopinclusive: true, startunbounded: false, stopunbounded: false },
		'Should use opts.start, stop instead of bin value for continuous term'
	)
	test.end()
})

tape('createTvsRanges() handles bins for numeric overlay', test => {
	test.timeoutAfter(100)

	const tw = { term: getTermCopy('aaclassic_5'), q: {} }
	const { listSamples } = getNewListSamples({ term2: tw })

	const mockTvs: any = {}
	listSamples.createTvsRanges(mockTvs, 2, 'testKey')
	test.equal(mockTvs.ranges.length, 1, 'Should handle bin value for numeric overlay term')
	test.deepEqual(mockTvs.ranges[0], { start: 1000, stop: 2000 }, 'Should handle bin value for numeric overlay')
	test.end()
})

tape('createTvsRanges() handles uncomputable values', test => {
	test.timeoutAfter(100)

	const { listSamples } = getNewListSamples()

	listSamples.t1.term.values = { '123': { label: 'UncompLabel', uncomputable: true } }
	listSamples.bins = { term1: {} }

	const mockTvs: any = {}
	listSamples.createTvsRanges(mockTvs, 1, 'UncompLabel')

	test.equal(mockTvs.ranges.length, 1, 'Should create range for uncomputable value')
	test.equal(mockTvs.ranges[0].label, 'UncompLabel', 'Should set correct label')

	test.end()
})

tape('getTvsLstEntry() creates a fraction termCollection tvs from the clicked bin', test => {
	test.timeoutAfter(100)

	const { mockConfig1, mockPlot1 } = getBoxPlotMockData()
	const mockApp = {} as AppApi
	const fractionTw: any = {
		type: 'TermCollectionTWFraction',
		$id: 'fraction_tw',
		term: {
			type: 'termCollection',
			name: 'Test collection',
			memberType: 'numeric',
			termlst: [
				{ id: 'isoform1', name: 'isoform1', type: 'isoformExpression' },
				{ id: 'isoform2', name: 'isoform2', type: 'isoformExpression' }
			]
		},
		q: { mode: 'discrete', type: 'custom-bin', numerators: ['isoform1'], denominators: ['isoform1', 'isoform2'] }
	}
	const bin = { start: 0.25, stop: 0.5, startinclusive: true, label: '0.25 to <0.5' }

	const listSamples = new ListSamples({
		app: mockApp,
		termfilter: { filter: 'test' },
		term: fractionTw,
		term2: mockConfig1.term2 as any,
		plot: { ...mockPlot1, seriesId: bin.label } as any,
		bins: { term1: { [bin.label]: bin } } as any
	})

	const entry: any = listSamples.tvslst.lst[0]
	test.deepEqual(entry.tvs.ranges, [bin], 'Should filter by the bin range of the clicked bar')
	test.equal(entry.tvs.values, undefined, 'Should not set values[], which filters on a single member term')
	test.deepEqual(entry.tvs.term.numerators, ['isoform1'], 'Should carry q.numerators[] onto the tvs term')
	test.deepEqual(
		entry.tvs.term.denominators,
		['isoform1', 'isoform2'],
		'Should carry q.denominators[] onto the tvs term'
	)

	test.end()
})

tape('getTvsLstEntry() uses the overlay bin of a fraction termCollection, not the brushed range', test => {
	test.timeoutAfter(100)

	/** A violin/box plot of a continuous term overlaid by a binned fraction termCollection:
	 * brushing supplies a range on the continuous term1 only. The fraction term2 must still
	 * filter by the bin of the plot being listed; reusing the term1 range would compare an
	 * age in years against a 0 to 1 fraction and match no samples. */
	const { mockConfig1, mockPlot1 } = getBoxPlotMockData()
	const mockApp = {} as AppApi
	const fractionTw: any = {
		type: 'TermCollectionTWFraction',
		$id: 'fraction_tw',
		term: {
			type: 'termCollection',
			name: 'Test collection',
			memberType: 'numeric',
			termlst: [
				{ id: 'isoform1', name: 'isoform1', type: 'isoformExpression' },
				{ id: 'isoform2', name: 'isoform2', type: 'isoformExpression' }
			]
		},
		q: { mode: 'discrete', type: 'custom-bin', numerators: ['isoform1'], denominators: ['isoform1', 'isoform2'] }
	}
	const bin = { startunbounded: true, stop: 0.8, label: '<0.8' }

	const listSamples = new ListSamples({
		app: mockApp,
		termfilter: { filter: 'test' },
		term: mockConfig1.term as any,
		term2: fractionTw,
		plot: { ...mockPlot1, seriesId: bin.label } as any,
		// bins.term2 is only returned by the server when it recognizes the fraction wrapper as numeric
		bins: { term1: {}, term2: { [bin.label]: bin } } as any,
		start: 1,
		end: 15
	})

	const term1Entry: any = listSamples.tvslst.lst[0]
	test.deepEqual(
		term1Entry.tvs.ranges,
		[{ start: 1, stop: 15, startinclusive: true, stopinclusive: true, startunbounded: false, stopunbounded: false }],
		'Should filter the continuous term by the brushed range'
	)

	const fractionEntry: any = listSamples.tvslst.lst[1]
	test.deepEqual(fractionEntry.tvs.ranges, [bin], 'Should filter the fraction term by its overlay bin')

	test.end()
})

tape('isContinuousOrBinned() returns correct boolean values per term type', test => {
	test.timeoutAfter(100)

	const { listSamples, mockConfig1 } = getNewListSamples()

	const term1Result = listSamples.isContinuousOrBinned(mockConfig1.term as any, 1)
	test.equal(term1Result, true, 'Should return true for continuous or binned term')

	const term2Result = listSamples.isContinuousOrBinned(mockConfig1.term2 as any, 2)
	test.equal(term2Result, false, 'Should return false for non-numeric term')

	test.end()
})

tape('isContinuousOrBinned() returns false when mode is not in term query', test => {
	test.timeoutAfter(100)

	const { listSamples } = getNewListSamples()
	const mockTw: any = {
		term: { type: 'categorical' },
		q: {}
	}
	const result = listSamples.isContinuousOrBinned(mockTw, 1)

	test.equal(result, false, 'Should return false when mode is not defined')

	test.end()
})

tape('mayFilterGVSample() returns false for non-gene variant terms', test => {
	test.timeoutAfter(100)

	const { listSamples } = getNewListSamples()
	const mockSample: AnnotatedSampleEntry = {
		sample: 'test123',
		_ref_: { label: '' },
		term1: { key: 0, value: 'testValue' }
	}
	const result = listSamples.mayFilterGVSample(mockSample)

	test.equal(result, false, 'Should return false when no gene variant terms present')

	test.end()
})

tape('setTableData() has the alias column only when a listed sample has an alias', test => {
	const term: any = { $id: 't1', term: getTermCopy('sex'), q: {} }
	// a dataset without sample view or a url template: the name of a sample is text
	const app = { vocabApi: { termdbConfig: {} }, getState: () => ({ termdbConfig: {} }) } as unknown as AppApi
	const listSamples = new ListSamples({
		app,
		termfilter: { filter: 'test' },
		term,
		plot: { key: 'Male', seriesId: '1' }
	})
	const lst: any[] = [
		{ sample: 1, t1: { key: '1', value: '1' } },
		{ sample: 2, t1: { key: '1', value: '1' } },
		// not listed: no value for the term
		{ sample: 3 }
	]
	// the label of the value of the term that the listed samples have
	const label = term.term.values['1'].label
	function getData(bySampleId: any): any {
		return { lst, samples: lst, refs: { byTermId: {}, bySampleId } }
	}

	{
		const [rows, columns] = listSamples.setTableData(
			getData({ 1: { label: 'S1', aliases: ['A1', 'B 2'] }, 2: { label: 'S2' }, 3: { label: 'S3' } })
		)
		test.deepEqual(
			columns.map(c => c.label),
			['Sample', 'Alias', term.term.name],
			'should have the alias column after the sample column'
		)
		test.deepEqual(
			rows.map(row => row.map(cell => cell.value)),
			[
				['S1', 'A1, B 2', label],
				['S2', '', label]
			],
			'should show the aliases of a sample, and an empty cell for a sample without one'
		)
	}
	{
		// only a sample that is not listed has an alias
		const [rows, columns] = listSamples.setTableData(
			getData({ 1: { label: 'S1' }, 2: { label: 'S2' }, 3: { label: 'S3', aliases: ['A3'] } })
		)
		test.deepEqual(
			columns.map(c => c.label),
			['Sample', term.term.name],
			'should not have the alias column when no listed sample has an alias'
		)
		test.deepEqual(
			rows.map(row => row.map(cell => cell.value)),
			[
				['S1', label],
				['S2', label]
			],
			'should have a cell for the name and for the term'
		)
	}
	test.end()
})
