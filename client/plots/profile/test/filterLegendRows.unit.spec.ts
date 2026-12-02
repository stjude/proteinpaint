import tape from 'tape'
import { select } from 'd3-selection'
import { profilePlot, wrapText } from '../profilePlot.js'

/*
Tests for the filter legend row count that the profile charts use to size their svg when the
legend is stacked under the plot in comparison mode. The count must agree with what
addFilterLegendItem() actually draws, so both read the same hasFilterValue() predicate.

  • title row is always counted, even with no filters applied
  • one row per filter holding a value; unset/empty filters are skipped
  • an empty array and an empty string both count as unset
  • the count matches the number of rows addFilterLegendItem() draws for the same settings
  • each selected site is listed by its full name, and a long name wraps
  • the svg height grows with the rows, and is not less than the chart's own height
*/

const FILTER_TWS = [
	{ term: { id: 'region', name: 'Region' } },
	{ term: { id: 'country', name: 'Country' } },
	{ term: { id: 'income', name: 'Income Group' } }
]

const proto = profilePlot.prototype as any

const SITE_FILTER_TW = {
	term: {
		id: 'site',
		name: 'Site',
		values: {
			S1: { label: 'Alpha Hospital' },
			S2: { label: 'Bravo Federal University Teaching Hospital, Abakaliki, Ae-Futha' }
		}
	}
}

/* These methods only read config, settings and the site list, so a bare context suffices. */
const getContext = (settings: any) =>
	Object.assign(Object.create(proto), {
		// as in a plot instance, facilityTW.term has only an id
		config: { filterTWs: [SITE_FILTER_TW, ...FILTER_TWS], facilityTW: { term: { id: 'site' } } },
		settings,
		sites: [{ value: 'S2', label: 'Bravo Federal University Teaching Hospital, Aba...' }]
	})
const rowCount = (settings: any) => getContext(settings).getFilterLegendRowCount()

tape('\n', function (test) {
	test.comment('-***- profile/filterLegendRows -***-')
	test.end()
})

tape('counts the title row when no filter is applied', function (test) {
	test.equal(rowCount({}), 1, 'no filters set → title row only')
	test.equal(rowCount({ region: undefined, country: null }), 1, 'undefined/null values are not rows')
	test.end()
})

tape('counts one row per filter holding a value', function (test) {
	test.equal(rowCount({ region: ['AFR'] }), 2, 'title + one array filter')
	test.equal(rowCount({ region: ['AFR'], country: 'Kenya' }), 3, 'title + array + string filter')
	test.equal(rowCount({ region: ['AFR', 'EMR'], country: 'Kenya', income: ['Low'] }), 4, 'title + all three filters')
	test.end()
})

tape('treats an empty array and an empty string as unset', function (test) {
	test.equal(rowCount({ region: [] }), 1, 'empty array is not a row')
	test.equal(rowCount({ region: '' }), 1, 'empty string is not a row')
	test.equal(rowCount({ region: [], country: ['Kenya'] }), 2, 'only the populated filter counts')
	test.end()
})

tape('count matches the rows addFilterLegendItem() draws', function (test) {
	const settings = { region: ['AFR'], country: '', income: ['Low', 'Lower-middle'] }

	// Stand-in for the d3 filterG: records an append() per row addFilterLegendItem() decides to draw.
	let drawn = 0
	const stubText: any = { append: () => stubText, attr: () => stubText, text: () => stubText }
	const ctx: any = Object.assign(getContext(settings), {
		filtersCount: 0,
		filterG: {
			append: () => {
				drawn++
				return { attr: () => stubText }
			}
		}
	})
	for (const tw of FILTER_TWS) ctx.addFilterLegendItem(tw.term.name, settings[tw.term.id])

	test.equal(drawn, 2, 'two filters hold values, so two rows are drawn')
	test.equal(rowCount(settings), drawn + 1, 'row count is the drawn rows plus the title')
	test.end()
})

tape('lists each selected site by its full name', function (test) {
	const lines = getContext({ site: ['S1', 'S2', 'S3'] }).getSiteLegendLines()
	test.deepEqual(
		lines,
		[
			'•\u00a0Alpha Hospital',
			'•\u00a0Bravo Federal University Teaching Hospital,',
			'\u00a0\u00a0Abakaliki, Ae-Futha',
			'•\u00a0S3'
		],
		'full names in selection order, a long one on two lines, and the id of a site without a name'
	)
	test.equal(rowCount({ site: ['S1', 'S2', 'S3'] }), 2 + lines.length, 'title + filter name + site lines')
	test.equal(rowCount({ site: [] }), 1, 'no site selected → title row only')
	test.end()
})

tape('draws the rows that are counted for the selected sites', function (test) {
	const svg = select(document.body).append('svg')
	const settings = { site: ['S1', 'S2'], country: 'Kenya' }
	const ctx = Object.assign(getContext(settings), { filtersCount: 0, filterG: svg.append('g'), data: { n: 2 } })
	ctx.addFilterLegend()
	const rows = svg
		.selectAll('text')
		.nodes()
		.map((n: any) => n.textContent)
	test.deepEqual(
		rows,
		[
			'Filters (n=2)',
			'Site:',
			'•\u00a0Alpha Hospital',
			'•\u00a0Bravo Federal University Teaching Hospital,',
			'\u00a0\u00a0Abakaliki, Ae-Futha',
			'Country: Kenya'
		],
		'one row per site line, and the next filter below them'
	)
	test.equal(rows.length, ctx.getFilterLegendRowCount(), 'as many rows as counted')
	if ((test as any)._ok) svg.remove()
	test.end()
})

tape('the svg height fits the filter legend', function (test) {
	test.equal(getContext({}).getHeightForFilterLegend(300, 600), 600, "the chart's own height when the legend fits")
	const site = Array(30).fill('S1')
	test.equal(getContext({ site }).getHeightForFilterLegend(300, 600), 300 + 32 * 22 + 20, 'taller when it does not')
	test.end()
})

tape('wrapText()', function (test) {
	test.deepEqual(wrapText('one two three', 7), ['one two', 'three'], 'splits at spaces')
	test.deepEqual(wrapText('a verylongword b', 5), ['a', 'verylongword', 'b'], 'a longer word has its own line')
	test.end()
})
