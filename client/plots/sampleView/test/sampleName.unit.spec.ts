import tape from 'tape'
import { select } from 'd3-selection'
import {
	getSampleNameDisplay,
	getSampleNameLink,
	getSampleNameCell,
	renderSampleName,
	mayOfferDisco,
	openSampleView,
	formatSampleAliases,
	formatSampleNameWithAliases,
	hasSampleAlias,
	getSampleAliasCell,
	sampleAliasLabel
} from '../sampleName.ts'

/**
 Tests:
	- getSampleNameDisplay(): sample view, then the url template, then text
	- getSampleNameDisplay(): the chart types of the current cohort, else of every cohort
	- mayOfferDisco(): only without sample view
	- getSampleNameLink(): the url has the value of the namekey, else the given name
	- renderSampleName(): a button that opens sample view
	- renderSampleName(): a link, and text
	- getSampleNameCell(): the cell of a table row
	- openSampleView(): creates a sample view plot
	- formatSampleAliases(), formatSampleNameWithAliases(): the aliases as text
	- hasSampleAlias(): whether a table of samples has the alias column
	- getSampleAliasCell(): the cell of a table row
 */

const urlTemplates = { sample: { base: 'https://site/case/', namekey: 'case_uuid' } }
const queries = { singleSampleMutation: {} }

function getHolder() {
	return select(document.body).append('div').style('margin', '20px')
}

tape('\n', function (test) {
	test.comment('-***- plots/sampleView/sampleName -***-')
	test.end()
})

tape('getSampleNameDisplay(): sample view, then the url template, then text', function (test) {
	test.deepEqual(
		getSampleNameDisplay({ supportedChartTypes: { '': ['summary', 'sampleView'] }, urlTemplates }),
		{ kind: 'sampleView' },
		'sample view is used over a url template'
	)
	test.deepEqual(
		getSampleNameDisplay({ supportedChartTypes: { '': ['summary'] }, urlTemplates }),
		{ kind: 'url', base: 'https://site/case/', namekey: 'case_uuid' },
		'the url template is used without sample view'
	)
	test.deepEqual(getSampleNameDisplay({ supportedChartTypes: { '': ['summary'] } }), { kind: 'text' }, 'text otherwise')
	test.deepEqual(getSampleNameDisplay(undefined), { kind: 'text' }, 'text without a termdbConfig')
	test.deepEqual(
		getSampleNameDisplay({ supportedChartTypes: [] as any }),
		{ kind: 'text' },
		'text for a termdbConfig of custom data, without chart types by cohort'
	)
	test.end()
})

tape('getSampleNameDisplay(): the chart types of the current cohort, else of every cohort', function (test) {
	const termdbConfig = { supportedChartTypes: { A: ['summary'], B: ['summary', 'sampleView'] } }
	test.equal(getSampleNameDisplay(termdbConfig).kind, 'sampleView', 'a cohort has sample view')
	test.equal(getSampleNameDisplay(termdbConfig, ['summary']).kind, 'text', 'the current cohort does not')
	test.equal(getSampleNameDisplay(termdbConfig, ['sampleView']).kind, 'sampleView', 'the current cohort does')
	test.end()
})

tape('mayOfferDisco(): only without sample view', function (test) {
	test.false(mayOfferDisco({ kind: 'sampleView' }, { queries }), 'not with sample view')
	test.true(mayOfferDisco({ kind: 'text' }, { queries }), 'with the query, and the name as text')
	test.true(
		mayOfferDisco({ kind: 'url', base: 'b/', namekey: 'k' }, { queries }),
		'with the query, and the name as a link'
	)
	test.false(mayOfferDisco({ kind: 'text' }, { queries: {} }), 'not without the query')
	test.false(mayOfferDisco({ kind: 'text' }, undefined), 'not without a termdbConfig')
	test.end()
})

tape('getSampleNameLink(): the url has the value of the namekey, else the given name', function (test) {
	const open = () => {}
	const url = getSampleNameDisplay({ urlTemplates })
	test.deepEqual(
		getSampleNameLink(url, { case_uuid: 'abc-1' }, 'S1', open),
		{ kind: 'url', href: 'https://site/case/abc-1' },
		'the value of the namekey'
	)
	test.deepEqual(
		getSampleNameLink(url, {}, 'S1', open),
		{ kind: 'url', href: 'https://site/case/S1' },
		'the given name, for a sample without that value'
	)
	test.deepEqual(getSampleNameLink({ kind: 'sampleView' }, {}, 'S1', open), { kind: 'sampleView', open }, 'sample view')
	test.deepEqual(getSampleNameLink({ kind: 'text' }, {}, 'S1', open), { kind: 'text' }, 'text')
	test.end()
})

tape('renderSampleName(): a button that opens sample view', function (test) {
	const holder = getHolder()
	let opened = 0
	let rowClicks = 0
	// as a row of a table that is selected by a click
	holder.on('click', () => rowClicks++)
	renderSampleName(holder, 'S1', { kind: 'sampleView', open: () => opened++ })

	const button = holder.select('button').node() as HTMLButtonElement
	test.ok(button, 'a button')
	test.equal(button.textContent, 'S1', 'with the name of the sample')
	test.equal(holder.selectAll('a').size(), 0, 'and no link')
	button.click()
	test.equal(opened, 1, 'a click opens sample view')
	test.equal(rowClicks, 0, 'and is not a click of the holder')

	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderSampleName(): a link, and text', function (test) {
	const holder = getHolder()
	renderSampleName(holder.append('div'), 'S1', { kind: 'url', href: 'https://site/case/abc-1' })
	const a = holder.select('a').node() as HTMLAnchorElement
	test.equal(a.textContent, 'S1', 'a link with the name of the sample')
	test.equal(a.getAttribute('href'), 'https://site/case/abc-1', 'to the url')
	test.equal(a.getAttribute('target'), '_blank', 'opened in a new tab')
	test.equal(a.getAttribute('rel'), 'noopener noreferrer', 'without window.opener')

	const div = holder.append('div')
	const span = renderSampleName(div, '<b>S2</b>', { kind: 'text' })
	test.equal(span.node().textContent, '<b>S2</b>', 'text with the name of the sample, not parsed as html')
	test.equal(div.selectAll('a, button').size(), 0, 'without a link or a button')

	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('getSampleNameCell(): the cell of a table row', function (test) {
	const open = () => {}
	const cell = getSampleNameCell('S1', { kind: 'sampleView', open })
	test.equal(cell.value, 'S1', 'sample view: the name is the value, as for sorting and download')
	test.equal(cell.button?.onClick, open, 'sample view: a click opens it')
	test.equal(
		cell.button?.dataTestId,
		'sjpp-samplename-sampleview-btn',
		'sample view: the button has the test id of the button of renderSampleName()'
	)
	test.equal(cell.url, undefined, 'sample view: no url')
	test.deepEqual(
		getSampleNameCell('S1', { kind: 'url', href: 'https://site/case/abc-1' }),
		{ value: 'S1', url: 'https://site/case/abc-1' },
		'a link'
	)
	test.deepEqual(getSampleNameCell('S1', { kind: 'text' }), { value: 'S1' }, 'text')
	test.end()
})

tape('openSampleView(): creates a sample view plot', function (test) {
	const actions: any[] = []
	openSampleView({ dispatch: action => actions.push(action) }, { sampleId: 3, sampleName: 'S1' })
	test.deepEqual(
		actions,
		[{ type: 'plot_create', config: { chartType: 'sampleView', sample: { sampleId: 3, sampleName: 'S1' } } }],
		'of the sample'
	)
	test.end()
})

tape('formatSampleAliases(), formatSampleNameWithAliases(): the aliases as text', function (test) {
	test.equal(formatSampleAliases(['A1']), 'A1', 'one alias')
	test.equal(formatSampleAliases(['A1', 'B 2']), 'A1, B 2', 'several aliases, in their order')
	test.equal(formatSampleAliases([]), '', 'no text for a sample with an empty list')
	test.equal(formatSampleAliases(undefined), '', 'no text for a sample without aliases')
	test.equal(formatSampleNameWithAliases('S1', ['A1', 'B 2']), 'S1 (A1, B 2)', 'the aliases follow the name')
	test.equal(formatSampleNameWithAliases('S1', []), 'S1', 'only the name for a sample with an empty list')
	test.equal(formatSampleNameWithAliases('S1'), 'S1', 'only the name for a sample without aliases')
	test.end()
})

tape('hasSampleAlias(): whether a table of samples has the alias column', function (test) {
	type S = { aliases?: string[] }
	const getAliases = (s: S) => s.aliases
	test.equal(hasSampleAlias<S>([{}, { aliases: ['A1'] }], getAliases), true, 'one of the samples has an alias')
	test.equal(hasSampleAlias<S>([{}, { aliases: [] }], getAliases), false, 'no sample has an alias')
	test.equal(hasSampleAlias<S>([], getAliases), false, 'no sample')
	test.end()
})

tape('getSampleAliasCell(): the cell of a table row', function (test) {
	test.equal(sampleAliasLabel, 'Alias', 'the header of the column')
	test.deepEqual(getSampleAliasCell(['A1', 'B 2']), { value: 'A1, B 2' }, 'the aliases as text')
	test.deepEqual(getSampleAliasCell(undefined), { value: '' }, 'an empty cell for a sample without aliases')
	test.end()
})
