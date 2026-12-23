import tape from 'tape'
import * as d3s from 'd3-selection'
import { Menu } from '#dom'
import { numericTermDAOf } from '../groupMenu'

/*
Tests:
	- numericTermDAOf(): the analysis of the row of a term set, for two groups
	- numericTermDAOf(): a row whose panel cannot open shows why
*/

const termSets = [
	{ id: 'setA', label: 'Set A' },
	{ id: 'setB', label: 'Set B' }
]

/** two groups that list their samples, or as many as names are given */
const getSamplelstTW = (names = ['g1', 'g2'], values: any[] = [{ sampleId: 1 }]) => ({
	q: { groups: names.map(name => ({ name, in: true, values })) },
	term: { values: Object.fromEntries(names.map(name => [name, { color: 'red' }])) }
})

/** what an option reads: the groups, the charts of the cohort, and the dataset's config */
function getCtx(overrides: any = {}) {
	const { termdbConfig = { numericDictTermDA: { termSets } }, chartTypes = ['DA'], ...more } = overrides
	return {
		mode: 'compare',
		samplelstTW: getSamplelstTW(),
		chartTypes,
		queries: {},
		host: { app: { vocabApi: { termdbConfig } }, state: { termfilter: {} }, tip2: new Menu() },
		...more
	} as any
}

tape('\n', test => {
	test.comment('-***- mass/groupMenu -***-')
	test.end()
})

/** the row of a term set in the counts of the groups */
const rowOf = (key: string, kind = 'termSet') => ({ kind, key, label: key, counts: [3, 4] } as any)

tape('numericTermDAOf(): the analysis of the row of a term set, for two groups', test => {
	const row = rowOf('setB')
	test.equal(numericTermDAOf(row, getCtx({ termdbConfig: {} })), undefined, 'should give none without term sets')
	test.equal(numericTermDAOf(row, getCtx({ chartTypes: ['summary'] })), undefined, 'should give none without the chart')
	test.equal(
		numericTermDAOf(row, getCtx({ samplelstTW: getSamplelstTW(['g1', 'g2', 'g3']) })),
		undefined,
		'should give none for three groups'
	)
	test.equal(numericTermDAOf(row, getCtx({ mode: 'explore' })), undefined, 'should give none for one group')
	test.equal(
		numericTermDAOf(rowOf('setB', 'data'), getCtx()),
		undefined,
		'should give none for a row of a kind of data'
	)
	test.equal(
		numericTermDAOf(rowOf('other'), getCtx()),
		undefined,
		'should give none for a set that the dataset has not'
	)

	const action = numericTermDAOf(row, getCtx())
	test.equal(
		action?.title,
		'Differential Set B Analysis of g2 (case) vs g1 (control)',
		'should name the analysis of the set of the row, and the groups'
	)
	test.equal(typeof action?.run, 'function', 'should open it on a click')
	test.end()
})

tape('numericTermDAOf(): a row whose panel cannot open shows why', async test => {
	const holder: any = d3s.select('body').append('div')
	const anchor = holder.append('div').text('row').node() as HTMLElement
	// a group that lists no sample is refused before the panel is opened
	const ctx = getCtx({ samplelstTW: getSamplelstTW(['g1', 'g2'], []) })
	await numericTermDAOf(rowOf('setA'), ctx)!.run!(anchor)
	test.equal(ctx.host.tip2.d.style('display'), 'block', 'should open the submenu of the row')
	test.ok(
		ctx.host.tip2.d.text().includes('group does not contain samples for differential analysis'),
		`should show the error in it: ${ctx.host.tip2.d.text()}`
	)
	ctx.host.tip2.hide()
	if (test['_ok']) holder.remove()
	test.end()
})
