import tape from 'tape'
import { select } from 'd3-selection'
import {
	SearchResultHandler as SampleHandler,
	includeResult,
	SAMPLE_ACTIONS,
	type SampleRow
} from '../handlers/samples.ts'

/* Tests
	includeResult()
		- only when the dataset displays sample ids
	includeInSearch()
		- searched only on Enter
	buildRows()
		- maps server fields, drops unnamed entries
		- has the aliases of a sample that has them
	renderRow()
		- shows the aliases after the name
	SAMPLE_ACTIONS
		- an action is available only when the server confirmed it for this sample
		- configs launch the expected charts
*/

tape('\n', t => {
	t.comment('-***- mass/search/handlers/samples -***-')
	t.end()
})

tape('includeResult() only when the dataset displays sample ids', t => {
	t.equal(includeResult({ displaySampleIds: true }), true)
	t.equal(includeResult({ displaySampleIds: false }), false)
	t.equal(includeResult({}), false)
	t.equal(includeResult(undefined), false, 'a missing config is not an error')
	t.end()
})

tape('includeInSearch() searches samples only on Enter', t => {
	const h = new SampleHandler()
	t.equal(h.includeInSearch({ prompt: '2646', enter: true }), true)
	t.equal(h.includeInSearch({ prompt: '2646', enter: false }), false, 'never searched while typing')
	t.end()
})

tape('buildRows() maps server fields and drops unnamed entries', t => {
	const rows = new SampleHandler().buildRows({
		dictionaryTerms: [],
		genes: [],
		samples: [
			{ id: 41, name: '2646', singleCell: { sID: '2646' }, assays: [{ facet: 'f', names: ['a'] }], wsimages: true },
			{ id: 5, name: '' } as any
		]
	})
	t.deepEqual(rows, [
		{
			name: '2646',
			sampleId: 41,
			singleCell: { sID: '2646' },
			facetTracks: [{ facet: 'f', names: ['a'] }],
			wsimages: true
		}
	])
	t.end()
})

tape('buildRows() has the aliases of a sample that has them', t => {
	const rows = new SampleHandler().buildRows({
		dictionaryTerms: [],
		genes: [],
		samples: [
			{ id: 41, name: '2646', aliases: ['SJ-Alpha', 'T-7'] },
			{ id: 96, name: '3416' },
			{ id: 97, name: '3417', aliases: [] }
		]
	})
	t.deepEqual(
		rows,
		[
			{
				name: '2646',
				aliases: ['SJ-Alpha', 'T-7'],
				sampleId: 41,
				singleCell: undefined,
				facetTracks: undefined,
				wsimages: undefined
			},
			{ name: '3416', sampleId: 96, singleCell: undefined, facetTracks: undefined, wsimages: undefined },
			{ name: '3417', sampleId: 97, singleCell: undefined, facetTracks: undefined, wsimages: undefined }
		],
		'should have aliases only for the sample that has them'
	)
	t.end()
})

tape('renderRow() shows the aliases after the name', t => {
	const holder = select(document.body).append('div').style('margin', '20px')
	const tbody = holder.append('table').append('tbody')
	const deps: any = { popup: { showError() {} }, launcher: { launchPlot() {} } }
	const handler = new SampleHandler()
	const tr1 = tbody.append('tr')
	handler.renderRow(tr1, { name: '2646', aliases: ['SJ-Alpha', 'T-7'], sampleId: 41 }, deps)
	const tr2 = tbody.append('tr')
	handler.renderRow(tr2, { name: '3416', sampleId: 96 }, deps)

	const td1 = tr1.select('td')
	t.equal(td1.select('span').text(), '2646', 'should show the name first')
	const alias = td1.select('[data-testid="sjpp-mass-search-sample-alias-41"]')
	t.equal(alias.size(), 1, 'should show the aliases of a sample that has them')
	t.equal(alias.text(), 'SJ-Alpha, T-7', 'should show every alias')
	t.equal(tr2.select('td').text(), '3416', 'should show only the name of a sample without an alias')
	t.equal(
		tr1.select('[data-testid="sjpp-mass-search-sample-view-41"]').size(),
		1,
		'should keep the action buttons of the sample'
	)
	if ((t as any)._ok) holder.remove()
	t.end()
})

tape('SAMPLE_ACTIONS availability follows what the server confirmed', t => {
	const labels = (row: SampleRow) => SAMPLE_ACTIONS.filter(a => a.available(row)).map(a => a.label)
	t.deepEqual(labels({ name: 's', sampleId: 1 }), ['Sample View'], 'Sample View is always offered')
	t.deepEqual(
		labels({
			name: 's',
			sampleId: 1,
			singleCell: { sID: 's' },
			wsimages: true,
			facetTracks: [{ facet: 'f', names: ['a'] }]
		}),
		['Sample View', 'Single cell', 'Whole Slide Images', 'Facet Table']
	)
	t.deepEqual(
		labels({ name: 's', sampleId: 1, facetTracks: [] }),
		['Sample View'],
		'empty facet list -> no Facet Table'
	)
	t.end()
})

tape('SAMPLE_ACTIONS configs', async t => {
	const row: SampleRow = { name: '2646', sampleId: 41, singleCell: { sID: '2646', eID: 'e1' } }
	const cfg = (label: string) => SAMPLE_ACTIONS.find(a => a.label == label)!.config(row)
	t.deepEqual(cfg('Sample View'), { chartType: 'sampleView', sample: { sampleId: 41, sampleName: '2646' } })
	t.deepEqual(cfg('Single cell'), { chartType: 'sc', settings: { sc: { item: { sID: '2646', eID: 'e1' } } } })
	t.deepEqual(cfg('Whole Slide Images'), { chartType: 'wsi', sample: { sID: '2646' }, imageType: 'wsi' })
	t.end()
})
