import tape from 'tape'
import { computeBlockModeFlag, getPlotConfig, mayDefaultToSampleRows, sanitizeLdConfig } from '../GB.ts'
import { getBlockState, Interactions } from '../interactions/Interactions.ts'
import { View, getGbSampleTypeQuery, getGbSampleTypes, updateTrackMode } from '../view/View.ts'
import { SectionsRenderer } from '../view/SectionsRenderer.ts'
import { ControlPanel } from '../view/ControlPanel.ts'
import { getColumnEdit } from '../view/FacetColumns.ts'
import { getOtherSampleTracks, renderSampleTracksButton } from '../view/facetTrackMenu.ts'
import { fetchFacetData } from '../trackLst.ts'
import * as d3s from 'd3-selection'
import { makeJunctionTerm } from '../../../j2/render.js'
import { getParameter } from '../../../j2/tk.js'
import { withSampleTypes } from '#termdb/handlers/junction.customTerm'

/* 
Tests:

computeBlockModeFlag()
mayDefaultToSampleRows()
*/

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- plots/genomeBrowser -***-')
	test.end()
})

const config: any = {
	geneSearchResult: {}
}

const vocabApi: any = {
	termdbConfig: {
		queries: {
			//gbRestrictMode
		}
	}
}

tape('mayDefaultToSampleRows()', test => {
	const divideBy = { id: 'dx', q: { mode: 'discrete' } }
	const getMode = (config: any, mds3tkBySample: any = { divideBy }) => {
		mayDefaultToSampleRows(config, { mds3tkBySample })
		return config.mds3Mode
	}
	test.equal(getMode({ snvindel: {} }), 'bySample', 'a new plot of a dataset with divideBy')
	const tw = { id: 'sex', q: {} }
	test.equal(getMode({ mds3SampleDivideBy: { kind: 'term', tw } }), 'bySample', 'also with another term')

	test.equal(getMode({}, null), undefined, 'not for a dataset without the settings')
	test.equal(getMode({}, { columns: [divideBy] }), undefined, 'or without divideBy')
	test.equal(getMode({ mds3SampleDivideBy: { kind: 'none' } }), undefined, 'or when the term is removed')
	test.equal(getMode({ mds3Mode: 'byDatatype' }), 'byDatatype', 'a mode in the state is kept')
	test.equal(getMode({ mds3ViewMode: 'skewer' }), undefined, 'or a view mode, which is of lollipops')
	test.equal(getMode({ subMds3Tks: [] }), undefined, 'a plot from an earlier session does not change')
	test.equal(getMode({ snvindel: { details: {} } }), undefined, 'not for computed variants')
	test.equal(getMode({ snvindel: { sampleName: 's' } }), undefined, 'or the track of one sample')
	test.equal(getMode({ hidePlotFilter: true }), undefined, 'or the browser of one sample')
	test.end()
})

tape('computeBlockModeFlag()', test => {
	// MUST delete flag before every of following test
	delete config.blockIsProteinMode
	computeBlockModeFlag(config, vocabApi)
	test.equal(config.blockIsProteinMode, false, 'no gbRestrictMode, no geneSearchResult, auto set to false')

	delete config.blockIsProteinMode
	config.geneSearchResult.geneSymbol = 'xx'
	computeBlockModeFlag(config, vocabApi)
	test.equal(config.blockIsProteinMode, true, 'no gbRestrictMode, has gene symbol, auto set to true')

	delete config.blockIsProteinMode
	vocabApi.termdbConfig.queries.gbRestrictMode = 'protein'
	computeBlockModeFlag(config, vocabApi)
	test.equal(config.blockIsProteinMode, true, 'gbRestrictMode=protein, auto set to true')

	delete config.blockIsProteinMode
	vocabApi.termdbConfig.queries.gbRestrictMode = 'genomic'
	computeBlockModeFlag(config, vocabApi)
	test.equal(config.blockIsProteinMode, false, 'gbRestrictMode=genomic, auto set to false')

	delete config.blockIsProteinMode
	vocabApi.termdbConfig.queries.gbRestrictMode = 'invalid'
	test.throws(
		function () {
			computeBlockModeFlag(config, vocabApi)
		},
		/unknown gbRestrictMode/,
		'throws on unknown gbRestrictMode'
	)

	test.end()
})

tape('getBlockState()', test => {
	const blockInstance: any = {
		rglst: [
			{
				chr: 'chr1',
				bstart: 0,
				bstop: 1000,
				start: 10,
				stop: 100,
				width: 250,
				reverse: true,
				unused: 'skip'
			},
			{ chr: 'chr2', start: 20, stop: 200 }
		],
		startidx: 0,
		stopidx: 1,
		regionspace: 10,
		gmmode: 'genomic',
		coord: { reverse: false }
	}
	const state = getBlockState(blockInstance, [{ chr: 'chr3', start: 30, stop: 300 }])
	test.deepEqual(
		state,
		{
			rglst: [
				{ chr: 'chr1', start: 10, stop: 100, bstart: 0, bstop: 1000, width: 250, reverse: true },
				{ chr: 'chr2', start: 20, stop: 200 }
			],
			startidx: 0,
			stopidx: 1,
			regionspace: 10,
			gmmode: 'genomic',
			coordReverse: false
		},
		'copies serializable block range state'
	)

	test.deepEqual(
		getBlockState(null, [{ chr: 'chr3', start: 30, stop: 300 }]),
		{ rglst: [{ chr: 'chr3', start: 30, stop: 300 }] },
		'falls back to callback rglst'
	)

	test.equal(getBlockState(null, []), null, 'returns null without rglst')
	test.end()
})

tape('junction details support', async test => {
	const app = { dispatch() {} }
	const view = new View(
		{ config: { junction: { shown: true } }, vocab: { dslabel: 'test-dataset' } },
		null,
		null,
		{},
		{ app, vocabApi: { termdbConfig: { queries: { junction: {} } } } },
		{},
		[]
	)
	const tracks = await view.generateTracks()
	test.equal(tracks[0].massApp, app, 'marks a junction track with its genome-browser app')
	test.deepEqual(
		makeJunctionTerm({ chr: 'chr1', start: 99, stop: 200, strand: '+', info: { canonical: true } }),
		{
			type: 'junction',
			id: 'chr1:99-200:+',
			name: 'chr1:100-201 (+)',
			chr: 'chr1',
			start: 99,
			stop: 200,
			strand: '+',
			info: { canonical: true }
		},
		'creates a numeric junction term from track data'
	)
	test.end()
})

tape('makeJunctionTerm: IR ratio', test => {
	const j = { chr: 'chr1', start: 99, stop: 200, strand: '+', info: { canonical: true } }
	const term: any = makeJunctionTerm(j, 'IR')
	test.equal(term.measure, 'IR', 'reads the IR ratio of each sample')
	test.equal(term.id, 'chr1:99-200:+:IR', 'has an id other than that of the read count of the junction')
	test.equal(term.name, 'chr1:100-201 (+) IR ratio', 'is named for the IR ratio')
	test.equal((makeJunctionTerm(j) as any).measure, undefined, 'a term of the read count has no measure')
	test.equal(
		withSampleTypes(term, { sampleTypes: [2], sampleTypeLabel: 'diagnosis' }).name,
		'chr1:100-201 (+) IR ratio (diagnosis)',
		'the sample types follow the IR ratio in the name'
	)
	test.throws(() => makeJunctionTerm(j, 'exonskip'), /invalid junction term measure/, 'throws on another measure')
	test.end()
})

tape('junction track request sample types', test => {
	const block = { genome: { name: 'hg38' }, tkarg_rglst: () => [], subpanels: [], regionspace: 0 }
	const tk: any = { dslabel: 'test-dataset', subpanels: [] }
	test.notOk('sampleTypes' in getParameter(tk, block)[0], 'should send no sample types when none were chosen')
	tk.sampleTypes = [2]
	test.deepEqual(getParameter(tk, block)[0].sampleTypes, [2], 'should send the sample types chosen for the track')
	test.end()
})

const sampleTypeConfig = {
	hasSampleAncestry: true,
	sampleTypes: {
		1: { name: 'Patient', plural_name: 'patients', parent_id: null },
		2: { name: 'Diagnosis', plural_name: 'diagnosis samples', parent_id: 1 },
		3: { name: 'Relapse', plural_name: 'relapse samples', parent_id: 1 }
	},
	queries: {
		snvindel: { sampleTypes: [2] },
		cnv: { sampleTypes: [3] }
	}
}

tape('genome browser sample type query', test => {
	const termdbConfig = {
		sampleTypes: { ...sampleTypeConfig.sampleTypes, 4: {}, 5: {}, 6: {}, 7: {}, 8: {} },
		queries: {
			snvindel: { sampleTypes: [2, 3] },
			cnv: { sampleTypes: [3, 4] },
			svfusion: { sampleTypes: [4, 5] },
			itd: { sampleTypes: [5, 6] },
			junction: { sampleTypes: [6, 7] },
			geneExpression: { sampleTypes: [8] }
		}
	}
	test.deepEqual(
		getGbSampleTypeQuery(termdbConfig),
		{ sampleTypes: [2, 3, 4, 5, 6, 7] },
		'offers the union of mutation and junction sample types, without duplicates or unrelated dataset types'
	)
	test.deepEqual(
		getGbSampleTypeQuery({ queries: { itd: { sampleTypes: [6] } } }).sampleTypes,
		[6],
		'handles a dataset with only one mutation query'
	)
	test.deepEqual(
		getGbSampleTypeQuery({ queries: { junction: { sampleTypes: [2, 3] } } }).sampleTypes,
		[2, 3],
		'handles a dataset with only a junction query'
	)
	test.deepEqual(getGbSampleTypeQuery(undefined).sampleTypes, [], 'offers no types without query metadata')
	test.end()
})

tape('control panel: sample types', async test => {
	const choices: any[] = []
	const interactions = { setSampleTypes: c => choices.push(c) }
	const draw = async (
		sampleTypes?: number[],
		termdbConfig: any = sampleTypeConfig,
		tracks: any = { junction: { shown: true } }
	) => {
		const config = { sampleTypes, ...tracks }
		const { sectionsDiv, keys, controls } = await drawSections(config, { interactions, termdbConfig })
		const boxes = keys.includes('sampletype') ? [...controls('sampletype').querySelectorAll('input')] : []
		return { sectionsDiv, keys, boxes }
	}

	const first = await draw()
	test.deepEqual(first.keys, ['sampletype', 'junction'], 'should have the sample types above the data types')
	test.equal(first.boxes.length, 2, 'should draw a checkbox for each available sample type')
	test.deepEqual(
		first.boxes.map(b => b.checked),
		[true, true],
		'should check every sample type when none is chosen'
	)
	first.boxes[1].click()
	test.deepEqual(choices[0], [2], 'should dispatch the ids of the checked sample types')

	const again = await draw(choices[0])
	test.deepEqual(
		again.boxes.map(b => b.checked),
		[true, false],
		'should check the boxes of the chosen ids, e.g. from a state change'
	)
	again.boxes[1].click()
	test.equal(choices[1], null, 'should dispatch null when every sample type is checked')

	const one = await draw(undefined, { ...sampleTypeConfig, queries: { cnv: { sampleTypes: [2] } } })
	test.deepEqual(
		one.boxes.map(b => [b.checked, b.disabled]),
		[[true, true]],
		'should draw one checked and disabled checkbox when the queries have only one sample type'
	)

	const junctionOnly = await draw(undefined, { ...sampleTypeConfig, queries: { junction: { sampleTypes: [2, 3] } } })
	test.equal(junctionOnly.boxes.length, 2, 'should render sample type choices for a junction-only dataset')

	const noData = await draw(undefined, { ...sampleTypeConfig, queries: {} })
	test.equal(noData.boxes.length, 0, 'should draw no row without query sample types')

	const noAncestry = await draw(undefined, { ...sampleTypeConfig, hasSampleAncestry: false })
	test.equal(noAncestry.boxes.length, 0, 'should draw no row for a dataset without sample ancestry')

	const hidden = await draw(undefined, sampleTypeConfig, { junction: { shown: true }, hideSampleTypeSelect: true })
	test.equal(hidden.boxes.length, 0, 'should draw no row when the plot hides it')

	if (test['_ok']) for (const d of [first, again, one, junctionOnly, noData, noAncestry, hidden]) d.sectionsDiv.remove()
	test.end()
})

tape('every track reads the sample types of the genome browser', async test => {
	const getTracks = async (sampleTypes?: number[]) => {
		const config = { sampleTypes, snvindel: { shown: true }, junction: { shown: true } }
		// as GB.getState() computes it
		const state = { config, vocab: { dslabel: 'ds' }, sampleTypes: getGbSampleTypes(config, sampleTypeConfig) }
		const view = new View(state, null, null, {}, { vocabApi: { termdbConfig: sampleTypeConfig } }, {})
		const tklst = await view.generateTracks()
		return { mds3: tklst.find(t => t.type == 'mds3'), j2: tklst.find(t => t.type == 'j2') }
	}
	const { mds3, j2 } = await getTracks([2])
	test.deepEqual(mds3.sampleTypes, [2], 'should read the chosen sample types on the mutation track')
	test.deepEqual(j2.sampleTypes, [2], 'should read them on the splice junction track')
	test.equal(j2.sampleTypeLabel, 'diagnosis samples', 'should name them, for the junction terms of Details and Select')
	test.notOk('sampleTypes' in (await getTracks([2, 3])).j2, 'should read every sample for every sample type')
	test.notOk('sampleTypes' in (await getTracks()).mds3, 'should read every sample when none is chosen')
	test.deepEqual(
		(await getTracks([2, 9])).j2.sampleTypes,
		[2],
		'should read only the sample types the browser offers, of those a launcher set'
	)
	test.end()
})

tape('the tracks of the files of the dataset name the dataset', async test => {
	// the request of the track table, as the vocab api sends it
	const sent: any[] = []
	const vocabApi = {
		vocab: { genome: 'hg38-test', dslabel: 'ds' },
		opts: {},
		mayGetAuthHeaders: async () => ({}),
		dofetch3: async (path, init) => {
			sent.push({ path, body: init.body })
			return { tracks: [{ type: 'bigwig', name: 'facet bw', file: 'ds/a.bw', sample: 's1' }] }
		}
	}
	const facetData = await fetchFacetData(vocabApi, [{ name: 'facet1' }])
	test.deepEqual(
		sent.map(r => [r.path, r.body.dslabel, r.body.facetname]),
		[['termdb/facet', 'ds', 'facet1']],
		'should request the tracks of a facet from the dataset'
	)
	test.deepEqual(
		facetData[0].tracks.map(t => [t.name, t.file, t.fileDslabel]),
		[['facet bw', 'ds/a.bw', 'ds']],
		'should name the dataset on a track of the track table'
	)

	const config = {
		trackLst: { activeTracks: ['facet bw'] },
		// as of a state that was saved
		ld: {
			shown: true,
			tracks: [
				{ type: 'ld', name: 'ld shown', file: 'ds/ld1.gz', shown: true },
				{ type: 'ld', name: 'ld hidden', file: 'ds/ld2.gz', shown: false }
			]
		},
		tracks: [{ type: 'bedj', name: 'launcher track', file: 'custom/a.gz' }]
	}
	const state = { config, vocab: { dslabel: 'ds' } }
	const view = new View(state, null, null, {}, { vocabApi: { termdbConfig: {} } }, {}, facetData)
	const tklst = await view.generateTracks()
	test.deepEqual(
		tklst.map(t => [t.name, t.fileDslabel]),
		[
			['facet bw', 'ds'],
			['ld shown', undefined],
			['launcher track', undefined]
		],
		'should name the dataset of the file on the facet track that is shown, and not on a track without a file of the dataset'
	)
	test.deepEqual(
		tklst.find(t => t.name == 'ld shown'),
		{ type: 'ld', name: 'ld shown', dslabel: 'ds' },
		'should make the LD track that is shown a track of the dataset by its name, without the file of a saved state'
	)
	test.notOk(
		tklst.some(t => t.type != 'ld' && 'dslabel' in t),
		'should not set dslabel on the other tracks, by which the block finds a track that queries the dataset'
	)
	test.deepEqual(
		config.ld.tracks[0],
		{ type: 'ld', name: 'ld shown', file: 'ds/ld1.gz', shown: true },
		'should not change the tracks of the state'
	)
	test.end()
})

/** draws the sections of the control panel of a plot config */
async function drawSections(
	config: any,
	opts: { interactions?: any; facetData?: any[]; termdbConfig?: any; sampleTypes?: number[] } = {}
) {
	const { interactions = {}, facetData, termdbConfig = { queries: {} }, sampleTypes } = opts
	const sectionsDiv: any = d3s.select('body').append('div')
	const renderer = new SectionsRenderer(
		{ config, sampleTypes },
		{ sectionsDiv },
		{ vocabApi: { termdbConfig } },
		interactions,
		facetData
	)
	const hasContent = await renderer.main()
	const find = (testid: string) => sectionsDiv.node().querySelector(`[data-testid="${testid}"]`)
	return {
		sectionsDiv,
		hasContent,
		/** the keys of the rows, in order */
		keys: [...sectionsDiv.node().querySelectorAll('[data-testid^="sjpp-gb-section-"]')].map((row: any) =>
			row.getAttribute('data-testid').replace('sjpp-gb-section-', '')
		),
		toggle: (key: string): HTMLInputElement => find(`sjpp-gb-${key}-toggle`),
		/** the part of a row with its controls */
		controls: (key: string): HTMLElement => find(`sjpp-gb-section-${key}`).lastChild
	}
}

tape('control panel: button', test => {
	const holder: any = d3s.select('body').append('div')
	const toggled: boolean[] = []
	const panel = new ControlPanel(holder, isOpen => toggled.push(isOpen))
	const below = holder.append('div').text('block')
	panel.body.append('div').style('height', '100px')
	const button = holder.select('[data-testid="sjpp-gb-controlpanel-button"]').node() as HTMLElement
	const isVisible = (e: HTMLElement) => e.getBoundingClientRect().height > 0
	// in the holder, as the page may scroll
	const top = () => below.node().getBoundingClientRect().top - holder.node().getBoundingClientRect().top

	test.notOk(isVisible(button), 'should not show the button before there is content')
	panel.show(true)
	test.ok(isVisible(button) && !isVisible(panel.body.node()), 'should show the button, with the panel closed')
	const closedTop = top()
	button.click()
	test.ok(isVisible(panel.body.node()), 'should open the panel on a click')
	test.ok(top() >= closedTop + 50, 'should push down what is below')
	const [b, p] = [button, panel.body.node()].map(e => e.getBoundingClientRect())
	test.ok(p.left > b.right && p.top < b.bottom, 'should have the panel on the right of the button')
	test.equal(button.getAttribute('aria-expanded'), 'true', 'should mark the button')
	button.click()
	test.equal(top(), closedTop, 'should close the panel on another click')
	panel.setOpen(true)
	test.ok(isVisible(panel.body.node()), 'should open by the state')
	test.deepEqual(toggled, [true, false], 'should report only what the user opens and closes')
	button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
	button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
	test.deepEqual(toggled, [true, false, false], 'should close once by Escape')
	panel.show(false)
	test.notOk(isVisible(button), 'should show no button without content')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('control panel: open until the block is launched', async test => {
	const app = { vocabApi: { termdbConfig: { queries: { snvindel: {} } }, get_variantFilter: async () => ({}) } }
	const isOpen = async (opts: any) => (await getPlotConfig(opts, app, 0)).controlPanelOpen
	const geneSearchResult = { chr: 'chr1', start: 1, stop: 100 }
	test.equal(await isOpen({}), true, 'should be open in a new plot without a locus')
	test.equal(await isOpen({ geneSearchResult }), false, 'should be closed in a new plot with a locus')
	test.equal(
		await isOpen({ geneSearchResult, controlPanelOpen: true }),
		true,
		'should be as in the state, such as of a saved session'
	)

	const actions: any[] = []
	const searchApp: any = {
		vocabApi: app.vocabApi,
		getState: () => ({ plots: [{ id: 'gb' }] }),
		dispatch: action => actions.push(action)
	}
	new Interactions(searchApp, {}, 'gb').onGeneSearch(geneSearchResult, false)
	test.equal(actions[0].config.controlPanelOpen, false, 'should close with the gene search')
	test.end()
})

tape('control panel: sections of data types', async test => {
	const calls: any[] = []
	const interactions = {
		launchVariantTrack: shown => calls.push(['mutation', shown]),
		launchJunctionTrack: shown => calls.push(['junction', shown]),
		launchMethylationTrack: shown => calls.push(['methylation', shown]),
		launchLd: ld => calls.push(['ld', ld])
	}
	const termdbConfig = { queries: { dnaMethylation: { regionAnalysis: 'cpg' } } }
	const tracks = [
		{ name: 'EUR', shown: true },
		{ name: 'AFR', shown: false }
	]
	const config = { snvindel: { shown: true }, junction: { shown: false }, ld: { shown: true, tracks } }
	const d = await drawSections(config, { interactions, termdbConfig })
	test.deepEqual(d.keys, ['mutation', 'junction', 'methylation', 'ld'], 'should have a row for each data type')
	test.deepEqual(
		d.keys.map(k => d.toggle(k).checked),
		[true, false, false, true],
		'should check those that are shown'
	)
	test.equal(d.controls('methylation').textContent, '', 'should have no controls of a data type that is not shown')
	const ldBoxes = [...d.controls('ld').querySelectorAll('input')]
	test.deepEqual(
		ldBoxes.map(i => i.checked),
		[true, false],
		'should have a checkbox for each LD track'
	)
	for (const key of d.keys) d.toggle(key).click()
	ldBoxes[1].click()
	test.deepEqual(
		calls,
		[
			['mutation', false],
			['junction', true],
			['methylation', true],
			['ld', { shown: false }],
			[
				'ld',
				{
					tracks: [
						{ name: 'EUR', shown: true },
						{ name: 'AFR', shown: true }
					]
				}
			]
		],
		'should show or hide the track of a checkbox'
	)

	const hidden = await drawSections({ ld: { shown: false, tracks } })
	test.equal(hidden.controls('ld').textContent, '', 'should hide the LD tracks with their data type')

	const none = await drawSections({ snvindel: { shown: true } })
	test.notOk(none.hasContent, 'should have no content for a dataset of only mutations, without samples')

	if (test['_ok']) for (const i of [d, hidden, none]) i.sectionsDiv.remove()
	test.end()
})

tape('control panel: groups of variants and variant filter', async test => {
	const details = { groups: [{ type: 'info', infoKey: 'AF' }] }
	const variantFilter = {
		opts: { joinWith: ['and'] },
		terms: [{ id: 'AF', name: 'Allele freq', type: 'float' }],
		filter: { type: 'tvslst', in: true, join: '', lst: [] }
	}
	const shown = await drawSections({ snvindel: { shown: true, details }, variantFilter })
	test.deepEqual(shown.keys, ['mutation', 'variantfilter'], 'should have the filter under the mutation row')
	test.deepEqual(
		shown.keys.map(k => shown.controls(k).parentElement!.style.borderBottomStyle),
		['', 'solid'],
		'should have a dividing line under both rows, and none between them'
	)
	test.ok(shown.controls('mutation').textContent!.includes('Allele freq'), 'should have the group in the mutation row')
	const hidden = await drawSections({ snvindel: { shown: false, details }, variantFilter })
	test.deepEqual(hidden.keys, ['mutation'], 'should have no filter when mutations are hidden')
	test.equal(hidden.controls('mutation').textContent, '', 'should have no groups when mutations are hidden')

	if (test['_ok']) for (const i of [shown, hidden]) i.sectionsDiv.remove()
	test.end()
})

tape('control panel: mode of the mutation track', async test => {
	const termdbConfig = {
		displaySampleIds: true,
		variant2samples: {},
		queries: { snvindel: { methods: ['gene', 'coord'] } }
	}
	const modes: string[] = []
	const draw = async (config: any, opts: any = {}) => {
		const d = await drawSections(
			{ snvindel: { shown: true }, junction: {}, ...config },
			{ termdbConfig, interactions: { setTrackMode: (mode: string) => modes.push(mode) }, ...opts }
		)
		const radios = [...d.controls('mutation').querySelectorAll('input')]
		return { ...d, radios, checked: radios.filter(r => r.checked).map(r => r.value) }
	}

	const unset = await draw({})
	test.deepEqual(
		unset.radios.map(r => r.value),
		['bySample', 'byDatatype'],
		'should have a radio button for each mode'
	)
	test.deepEqual(unset.checked, ['byDatatype'], 'should check the default mode when none is chosen')
	const cartoons = [...unset.controls('mutation').querySelectorAll('svg')]
	test.equal(cartoons.length, 2, 'should have a cartoon for each mode')
	test.ok(
		cartoons.every((c, i) => c.getBoundingClientRect().top >= unset.radios[i].getBoundingClientRect().bottom),
		'should have each cartoon under its radio button'
	)
	test.ok(
		cartoons.every(c => {
			const text = c.parentElement!.querySelector('span')!
			return Math.abs(c.getBoundingClientRect().left - text.getBoundingClientRect().left) < 1
		}),
		'should have the left of each cartoon at that of the text of its radio button'
	)
	cartoons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
	test.deepEqual(modes, ['bySample'], 'should choose a mode on a click of its cartoon')

	const onlyMutations = await draw({ junction: undefined })
	test.deepEqual(
		[onlyMutations.keys, onlyMutations.toggle('mutation').checked, onlyMutations.radios.length],
		[['mutation'], true, 2],
		'should have the mutation row and the modes for a dataset of only mutations'
	)

	const bySample = await draw({ mds3Mode: 'bySample' })
	test.deepEqual(bySample.checked, ['bySample'], 'should check the mode of the state')

	const someTypes = await draw({ mds3Mode: 'bySample' }, { sampleTypes: [2] })
	test.deepEqual(
		[someTypes.radios.map(r => r.disabled), someTypes.checked],
		[[true, false], ['byDatatype']],
		'should disable the rows of samples when limited to some sample types, and check what the track shows'
	)

	const none = [
		await draw({ snvindel: { shown: false } }),
		await draw({ snvindel: { shown: true, sampleName: 'S1' } }),
		await draw({}, { termdbConfig: { queries: termdbConfig.queries } })
	]
	test.deepEqual(
		none.map(d => d.controls('mutation').childElementCount),
		[0, 0, 0],
		'should have no choice when mutations are hidden, for a track of one sample, or for a dataset without samples'
	)

	if (test['_ok']) for (const d of [unset, onlyMutations, bySample, someTypes, ...none]) d.sectionsDiv.remove()
	test.end()
})

tape('a mode chosen in the control panel is applied to the track in the block', test => {
	const loaded: string[] = []
	const getTk = (props: any) => {
		const tk = { type: 'mds3', dslabel: 'ds', mode: 'byDatatype', load: () => loaded.push(tk.mode), ...props }
		return tk
	}
	const tklst = [getTk({ dslabel: 'other' }), getTk({}), getTk({ subtk: true })]
	const update = (mds3Mode?: string, block: any = { tklst }) =>
		updateTrackMode(block, { config: { mds3Mode }, vocab: { dslabel: 'ds' } })
	update()
	update('byDatatype')
	test.deepEqual(loaded, [], 'should not load a track that has the mode')
	update('bySample')
	test.deepEqual(loaded, ['bySample'], 'should load the track in the mode')
	test.deepEqual(
		tklst.map(t => t.mode),
		['byDatatype', 'bySample', 'byDatatype'],
		'should change neither a track of another dataset nor a subtrack'
	)
	const starting: any = { type: 'mds3', dslabel: 'ds' }
	update('bySample', { tklst: [starting] })
	test.equal(starting.mode, 'bySample', 'should set the mode of a track that is not initiated')
	update('bySample', null)
	test.pass('should do nothing without a block')
	test.end()
})

tape('control panel: facet tables', async test => {
	const facets = [{ name: 'Validated' }, { name: 'Prepilot' }]
	const track = { name: 'S1 Coverage', assay: 'ATAC', sample: 'S1' }
	const config = { trackLst: { facets, activeTracks: [] } }

	// as in the browser of a sample
	const some = await drawSections(config, {
		facetData: [
			{ name: 'Validated', tracks: [] },
			{ name: 'Prepilot', tracks: [track] }
		]
	})
	test.deepEqual(some.keys, ['facet'], 'should have one row')
	const text = some.controls('facet').textContent!
	test.ok(text.includes('Prepilot') && text.includes('ATAC'), 'should have the table of a facet with tracks')
	test.notOk(text.includes('Validated'), 'should leave out a facet without tracks')

	const none = await drawSections(config, { facetData: facets.map(f => ({ ...f, tracks: [] })) })
	test.equal(
		none.controls('facet').textContent!.split('No tracks match the current filter.').length - 1,
		2,
		'should tell that no track matches the filter when no facet has tracks'
	)

	if (test['_ok']) for (const i of [some, none]) i.sectionsDiv.remove()
	test.end()
})

tape('columns of facet tables', test => {
	const tw = { term: { id: 'sex' }, q: {} }
	test.deepEqual(getColumnEdit('facetTw2', tw), { facetTw2: tw }, 'should set the term of a column')
	test.deepEqual(
		getColumnEdit('facetTw2', null),
		{ facetTw2: null, facetTw3: null },
		'should remove a column together with those after it'
	)
	test.end()
})

tape('LD tracks: shown or hidden together', async test => {
	const saved: any = { ld: { tracks: [{ name: 'EUR', shown: true, file: 'x' }, { name: 'AFR' }] } }
	sanitizeLdConfig(saved)
	test.deepEqual(
		saved.ld,
		{
			shown: true,
			tracks: [
				{ name: 'EUR', shown: true },
				{ name: 'AFR', shown: false }
			]
		},
		'should show the tracks of a state that was saved without ld.shown'
	)
	const off: any = { ld: { tracks: [{ name: 'EUR', shown: false }] } }
	sanitizeLdConfig(off)
	test.equal(off.ld.shown, false, 'should be off when no track is shown')

	const block: any = {
		tklst: [{ type: 'ld', name: 'EUR', dslabel: 'ds' }],
		tk_remove: (i: number) => block.tklst.splice(i, 1)
	}
	saved.ld.shown = false
	const view = new View(
		{ config: saved, vocab: { dslabel: 'ds' } },
		block,
		null,
		{},
		{ vocabApi: { termdbConfig: {} } },
		{}
	)
	const tklst = await view.generateTracks()
	test.deepEqual(tklst, [], 'should make no track when they are hidden')
	await view.launchBlockWithTracks(tklst)
	test.deepEqual(block.tklst, [], 'should remove a track that is checked from the block when they are hidden')
	test.end()
})

tape('precomputed variants: the track shows again after it was hidden', async test => {
	const config: any = {
		snvindel: { shown: true, details: { groups: [{ type: 'filter' }] } }
	}
	const load: any[] = []
	const makeView = (tklst: any[]) =>
		new View(
			{ config, vocab: { dslabel: 'ds' } },
			{ tklst },
			{ mlst: [{ pos: 1 }] },
			{},
			{ vocabApi: { termdbConfig: {} } },
			{}
		)
	const again = await makeView([{ type: 'gene' }]).generateTracks()
	test.deepEqual(
		again.map(t => [t.type, t.custom_variants.length]),
		[['mds3', 1]],
		'should make the track when the block does not have it'
	)
	const tk: any = { type: 'mds3', skewer: { viewModes: [{ type: 'numeric' }] }, load: () => load.push(1) }
	test.deepEqual(await makeView([tk]).generateTracks(), [], 'should make none when the block has it')
	test.deepEqual([tk.custom_variants.length, load.length], [1, 1], 'should update the one in the block')
	test.end()
})

tape('a track shown again goes back to its place', async test => {
	const block = {
		tklst: [
			{ type: 'mds3', dslabel: 'ds' },
			{ type: 'bedj', name: 'RefGene' }
		] as any[],
		block_addtk_template(tk) {
			const t = { ...tk }
			this.tklst.push(t)
			return t
		},
		tk_load() {}
	}
	const state = { config: {}, vocab: { dslabel: 'ds' } }
	const view = new View(state, block, null, {}, { vocabApi: { termdbConfig: {} } }, {})
	const order = () => block.tklst.map((t: any) => t.name || t.type)

	await view.launchBlockWithTracks([
		{ type: 'mds3', dslabel: 'ds' },
		{ type: 'j2', dslabel: 'ds' }
	])
	test.deepEqual(order(), ['mds3', 'j2', 'RefGene'], 'should put the junction track back under the mutation track')

	block.tklst = [{ type: 'bedj', name: 'RefGene' }]
	await view.launchBlockWithTracks([{ type: 'j2', dslabel: 'ds' }])
	test.deepEqual(order(), ['j2', 'RefGene'], 'should put a track with none above it first')

	block.tklst = [
		{ type: 'mds3', dslabel: 'ds', name: 'main' },
		{ type: 'mds3', dslabel: 'ds', name: 'subtk' },
		{ type: 'bedj', name: 'RefGene' }
	]
	await view.launchBlockWithTracks([
		{ type: 'mds3', dslabel: 'ds' },
		{ type: 'mds3', dslabel: 'ds', subtk: true },
		{ type: 'j2', dslabel: 'ds' }
	])
	test.deepEqual(
		order(),
		['main', 'subtk', 'j2', 'RefGene'],
		'should put the junction track under the mutation subtracks'
	)

	// precomputed variant data: the mds3 tk is updated in place and is not in the list of tracks
	block.tklst = [
		{ type: 'mds3', dslabel: 'ds', name: 'Variants' },
		{ type: 'bedj', name: 'RefGene' }
	]
	const precomputed = new View(state, block, { mlst: [] }, {}, { vocabApi: { termdbConfig: {} } }, {})
	await precomputed.launchBlockWithTracks([{ type: 'j2', dslabel: 'ds' }])
	test.deepEqual(
		order(),
		['Variants', 'j2', 'RefGene'],
		'should put the junction track under a mutation track of precomputed data'
	)
	test.end()
})

tape('junction tracks of the groups of an analysis are apart from the junction track of the dataset', async test => {
	const groupTk = (group: string) => ({ type: 'j2', dslabel: 'ds', name: group, diffSplice: { request: {}, group } })
	const block = {
		tklst: [groupTk('control'), groupTk('case')] as any[],
		block_addtk_template(tk) {
			const t = { ...tk }
			this.tklst.push(t)
			return t
		},
		tk_load() {},
		tk_remove(i) {
			this.tklst.splice(i, 1)
		}
	}
	const getView = (shown: boolean) =>
		new View(
			{ config: { junction: { shown } }, vocab: { dslabel: 'ds' } },
			block,
			null,
			{},
			{ vocabApi: { termdbConfig: {} } },
			{}
		)
	const order = () => block.tklst.map((t: any) => t.name || t.type)
	const ownTk = { type: 'j2', dslabel: 'ds' }

	await getView(true).launchBlockWithTracks([ownTk, groupTk('control'), groupTk('case')])
	test.deepEqual(order(), ['j2', 'control', 'case'], 'should add the track of the dataset beside those of the groups')

	await getView(false).launchBlockWithTracks([groupTk('control'), groupTk('case')])
	test.deepEqual(order(), ['control', 'case'], 'should remove only the track of the dataset when it is hidden')

	block.tklst = [groupTk('case')]
	await getView(false).launchBlockWithTracks([groupTk('control'), groupTk('case')])
	test.deepEqual(order(), ['control', 'case'], 'should tell the track of a group from that of the other group')
	test.end()
})

tape('the junction track of one sample is apart from the junction track of the dataset', async test => {
	const app = { dispatch() {} }
	const vocabApi = { termdbConfig: { ...sampleTypeConfig, queries: { junction: {} } } }
	const block = {
		tklst: [] as any[],
		block_addtk_template(tk) {
			const t = { ...tk }
			this.tklst.push(t)
			return t
		},
		tk_load() {},
		tk_remove(i) {
			this.tklst.splice(i, 1)
		}
	}
	const getView = (shown: boolean) =>
		new View(
			{
				config: { junction: { shown }, tracks: [{ type: 'j2', sampleName: 'S1' }] },
				vocab: { dslabel: 'ds' },
				sampleTypes: [2]
			},
			block,
			null,
			{},
			{ app, vocabApi },
			{}
		)
	const names = () => block.tklst.map((t: any) => t.sampleName || t.dslabel)

	const tklst = await getView(true).generateTracks()
	test.deepEqual(
		tklst.map(t => [t.type, t.dslabel, t.sampleName]),
		[
			['j2', 'ds', undefined],
			['j2', 'ds', 'S1']
		],
		'should make the track of the dataset and that of the sample, both of the dataset'
	)
	const sampleTk = tklst[1]
	test.deepEqual(
		[sampleTk.massApp, sampleTk.vocabApi, sampleTk.termdbConfig],
		[app, vocabApi, vocabApi.termdbConfig],
		'should give the track of the sample the app and the dataset config, as the track of the dataset'
	)
	test.notOk('sampleTypes' in sampleTk, 'should not limit the track of the sample to the chosen sample types')

	await getView(true).launchBlockWithTracks(tklst)
	test.deepEqual(names(), ['ds', 'S1'], 'should add the track of the sample beside that of the dataset')

	await getView(false).launchBlockWithTracks(await getView(false).generateTracks())
	test.deepEqual(names(), ['S1'], 'should remove only the track of the dataset when it is hidden')

	await getView(false).launchBlockWithTracks(await getView(false).generateTracks())
	test.deepEqual(names(), ['S1'], 'should keep the track of the sample on a redraw without that of the dataset')

	await getView(true).launchBlockWithTracks(await getView(true).generateTracks())
	test.deepEqual(names(), ['ds', 'S1'], 'should add back the track of the dataset beside that of the sample')
	test.end()
})

tape('the mutation track of one sample', async test => {
	const opts = { vocabApi: { termdbConfig: { queries: {} } } }
	const ofDataset = await drawSections({ snvindel: { shown: true } })
	test.deepEqual(ofDataset.keys, [], 'should have no checkbox in a browser of only the mutation track of the dataset')

	const shown: boolean[] = []
	const ofSample = await drawSections(
		{ snvindel: { shown: false, sampleName: 'S1' }, tracks: [{ type: 'j2', sampleName: 'S1' }] },
		{ interactions: { launchVariantTrack: (checked: boolean) => shown.push(checked) } }
	)
	test.deepEqual(ofSample.keys, ['mutation'], 'should have the checkbox of the track of the sample')
	const checkbox = ofSample.toggle('mutation')
	test.equal(checkbox.checked, false, 'should have it unchecked when the track is hidden')
	checkbox.click()
	test.deepEqual(shown, [true], 'should show the track when the checkbox is checked')

	const getTracks = (snvindel: any, subMds3Tks?: any[]) =>
		new View(
			{ config: { snvindel, subMds3Tks }, vocab: { dslabel: 'ds' } },
			null,
			null,
			{},
			{ app: {}, vocabApi: opts.vocabApi },
			{}
		).generateTracks()
	const filterObj = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: {} }] }
	test.deepEqual(
		(await getTracks({ shown: true, sampleName: 'S1' }, [{ filterObj }])).map(t => [t.type, !!t.subtk, t.sampleName]),
		[
			['mds3', false, 'S1'],
			['mds3', true, 'S1']
		],
		'should make the track, and a subtrack of it, of the sample'
	)
	test.deepEqual(await getTracks({ shown: false, sampleName: 'S1' }), [], 'should make no track when it is hidden')
	test.notOk(
		'sampleName' in (await getTracks({ shown: true }))[0],
		'should not name a sample on the track of the dataset'
	)

	if (test['_ok']) for (const d of [ofDataset, ofSample]) d.sectionsDiv.remove()
	test.end()
})

tape('sample types chosen for the genome browser', test => {
	const termdbConfig = {
		sampleTypes: {
			1: { name: 'Patient', plural_name: 'patients', parent_id: null },
			2: { name: 'Baseline marrow', plural_name: 'baseline marrow samples', parent_id: 1 },
			3: { name: 'Baseline blood', plural_name: 'baseline blood samples', parent_id: 1 },
			4: { name: 'Relapse marrow', plural_name: 'relapse marrow samples', parent_id: 1 },
			5: { name: 'Relapse blood', plural_name: 'relapse blood samples', parent_id: 1 }
		},
		queries: { snvindel: { sampleTypes: [2, 3, 4, 5] } }
	}
	const read = (sampleTypes: number[]) => getGbSampleTypes({ sampleTypes }, termdbConfig)
	test.deepEqual(read([2]), [2], 'should read a choice of one sample type')
	test.deepEqual(read([2, 5]), [2, 5], 'should read a choice of several sample types')
	test.deepEqual(read([2, 3, 4, 5]), undefined, 'should read every sample for a choice of every sample type')
	test.deepEqual(
		getGbSampleTypes({ sampleTypes: [2], hideSampleTypeSelect: true }, termdbConfig),
		undefined,
		'should read every sample when the plot hides the sample types'
	)
	test.end()
})

const facetData = [
	{
		name: 'Cell lines',
		tracks: [
			{ name: 'S1 H3K27ac', sample: 'S1', assay: 'H3K27ac', type: 'bigwig' },
			{ name: 'S1 ATAC', sample: 'S1', assay: 'ATAC', type: 'bigwig' },
			{ name: 'S1 peaks', sample: 'S1', assay: 'Peaks', type: 'bedj' },
			{ name: 'S2 ATAC', sample: 'S2', assay: 'ATAC', type: 'bigwig' }
		]
	},
	{ name: 'Tumors', tracks: [{ name: 'S1 tumor ATAC', sample: 'S1', assay: 'ATAC', type: 'bigwig' }] }
]

tape('other tracks of the sample of a facet track', test => {
	const names = (facetName, tk) => getOtherSampleTracks(facetData, facetName, tk).map(t => t.name)
	test.deepEqual(
		names('Cell lines', facetData[0].tracks[0]),
		['S1 ATAC', 'S1 peaks'],
		'should list the tracks of the sample in its facet table, other than the track itself'
	)
	test.deepEqual(names('Cell lines', facetData[0].tracks[3]), [], 'should list none for a sample with one track')
	test.deepEqual(names('Cell lines', { name: 'x' }), [], 'should list none for a track without a sample')
	test.deepEqual(names('Other', facetData[0].tracks[0]), [], 'should list none for a facet table not fetched')
	test.end()
})

tape('CONFIG panel of a facet track lists the other tracks of its sample', test => {
	let activeTracks = ['S1 H3K27ac', 'S1 peaks']
	const toggled: string[] = []
	const interactions = {
		facetData,
		getActiveFacetTracks: () => activeTracks,
		toggleFacetTrack: name => {
			toggled.push(name)
			activeTracks = activeTracks.includes(name) ? activeTracks.filter(n => n != name) : [...activeTracks, name]
			return activeTracks.includes(name)
		}
	}
	const holder: any = d3s.select('body').append('div')
	renderSampleTracksButton(holder, 'Cell lines', facetData[0].tracks[0], interactions)
	// the options of the track type, rendered after
	holder.append('div').attr('class', 'track-option').text('Height')
	const btn = holder.select('[data-testid="sjpp-gb-sampletracks-btn"]')
	test.equal(btn.text(), 'List other 2 tracks from S1', 'should name the number of other tracks and the sample')
	;(btn.node() as HTMLElement).click()
	test.ok(btn.node().isConnected === false && holder.select('.track-option').empty(), 'should clear the panel')
	const listDiv = holder.node().firstElementChild
	test.deepEqual(
		[holder.node().childElementCount, listDiv.style.maxHeight, listDiv.style.overflowY],
		[1, '300px', 'auto'],
		'should list the tracks in a div that scrolls past 300px'
	)
	const rows = () =>
		holder
			.selectAll('tr')
			.nodes()
			.map((tr: any) => [...tr.children].map((td: any) => td.textContent))
	test.deepEqual(
		rows(),
		[
			['', 'ATAC', 'S1 ATAC'],
			['SHOWN', 'Peaks', 'S1 peaks']
		],
		'should list each track with its assay, marking those shown'
	)
	;(holder.selectAll('.sja_menuoption').nodes()[0] as HTMLElement).click()
	test.deepEqual(toggled, ['S1 ATAC'], 'should show or hide the track clicked')
	test.equal(rows()[0][0], 'SHOWN', 'should mark a track clicked to show as shown')

	const none: any = d3s.select('body').append('div')
	renderSampleTracksButton(none, 'Cell lines', facetData[0].tracks[3], interactions)
	test.equal(none.node().childElementCount, 0, 'should show no button for a track the only one of its sample')
	if (test['_ok']) for (const d of [holder, none]) d.remove()
	test.end()
})

tape('a facet track shown in the block lists the other tracks of its sample', async test => {
	const state = { config: { trackLst: { activeTracks: ['S1 tumor ATAC'] } }, vocab: { dslabel: 'ds' } }
	const interactions = { facetData, getActiveFacetTracks: () => [], toggleFacetTrack: () => false }
	const view = new View(state, null, null, {}, { vocabApi: { termdbConfig: {} } }, interactions, facetData)
	const [tk] = await view.generateTracks()
	test.equal(tk.name, 'S1 tumor ATAC', 'should show the active facet track')
	const holder: any = d3s.select('body').append('div')
	tk.configPanelExtra(holder)
	test.equal(holder.node().childElementCount, 0, 'should list only the tracks of its own facet table')
	test.notOk('configPanelExtra' in facetData[1].tracks[0], 'should leave the facet data as fetched')
	holder.remove()
	test.end()
})

tape('show or hide a facet track', test => {
	const dispatched: any[] = []
	let plot: any = { id: 'gb', trackLst: { activeTracks: ['S1 ATAC'] } }
	const app: any = {
		getState: () => ({ plots: [plot] }),
		dispatch: action => {
			dispatched.push(action)
			plot = { ...plot, ...action.config }
		}
	}
	const interactions = new Interactions(app, {}, 'gb')
	test.equal(interactions.toggleFacetTrack('S1 peaks'), true, 'should say a hidden track is now shown')
	test.deepEqual(
		dispatched[0],
		{ type: 'plot_edit', id: 'gb', config: { trackLst: { activeTracks: ['S1 ATAC', 'S1 peaks'], removeTracks: [] } } },
		'should add a track to show to the active tracks'
	)
	test.equal(interactions.toggleFacetTrack('S1 ATAC'), false, 'should say a shown track is now hidden')
	test.deepEqual(
		dispatched[1].config.trackLst,
		{ activeTracks: ['S1 peaks'], removeTracks: ['S1 ATAC'] },
		'should take a track to hide off the active tracks, as of the latest state, and remove it from the block'
	)
	interactions.setFacetData(facetData)
	test.equal(interactions.facetTrackNames.size, 5, 'should keep the names of the facet tracks')
	test.end()
})

tape('mode of the mds3 track and its subtracks is kept in the plot state', async test => {
	let plot: any = { id: 'gb', snvindel: { shown: true } }
	const calls: string[] = []
	const edit = (method: string) => action => {
		calls.push(method)
		plot = { ...plot, ...action.config }
	}
	const app: any = {
		getState: () => ({ plots: [plot], termfilter: {}, vocab: { dslabel: 'ds' } }),
		save: edit('save'),
		dispatch: edit('dispatch')
	}
	const interactions = new Interactions(app, {}, 'gb')
	const getModes = async () => {
		const state = { config: plot, vocab: { dslabel: 'ds' } }
		const tklst = await new View(state, null, null, {}, { app, vocabApi }, interactions).generateTracks()
		return tklst.map(t => t.mode)
	}
	const filterObj = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: {} }] }

	test.deepEqual(await getModes(), [undefined], 'should leave the mode to the default of the track when none is saved')

	interactions.maySaveTrackUpdatesToState({ tklst: [{ type: 'mds3', dslabel: 'ds', mode: 'bySample' }] })
	test.equal(plot.mds3Mode, 'bySample', 'should save the mode of a track without a filter')
	test.deepEqual(await getModes(), ['bySample'], 'should make the track in the saved mode')
	interactions.maySaveTrackUpdatesToState({ tklst: [{ type: 'mds3', dslabel: 'ds', mode: 'bySample' }] })
	test.deepEqual(calls, ['dispatch', 'save'], 'should only rerender the control panel when the mode is changed')

	interactions.maySaveTrackUpdatesToState({
		tklst: [
			{ type: 'mds3', dslabel: 'ds', mode: 'byDatatype', filterObj },
			{ type: 'mds3', dslabel: 'ds', mode: 'bySample', filterObj, subtk: true },
			{ type: 'mds3', dslabel: 'ds', mode: 'byDatatype', filterObj, subtk: true }
		]
	})
	test.deepEqual(
		await getModes(),
		['byDatatype', 'bySample', 'byDatatype'],
		'should keep the mode of the track and of each subtrack apart'
	)

	interactions.maySaveTrackUpdatesToState({ tklst: [{ type: 'mds3', dslabel: 'ds' }] })
	test.equal(plot.mds3Mode, 'byDatatype', 'should keep the saved mode while a track is not initiated')

	interactions.maySaveTrackUpdatesToState({ tklst: [] })
	test.equal(
		plot.mds3Mode,
		'byDatatype',
		'should keep the saved mode when the track is hidden, for it to be shown again'
	)
	test.end()
})

tape('view mode and hidden classes of the mds3 track and its subtracks are kept in the plot state', async test => {
	let plot: any = { id: 'gb', snvindel: { shown: true } }
	const app: any = {
		getState: () => ({ plots: [plot], termfilter: {}, vocab: { dslabel: 'ds' } }),
		save: action => (plot = { ...plot, ...action.config }),
		// when the mode is changed
		dispatch: action => (plot = { ...plot, ...action.config })
	}
	const interactions = new Interactions(app, {}, 'gb')
	const getChoices = async () => {
		const state = { config: plot, vocab: { dslabel: 'ds' } }
		const tklst = await new View(state, null, null, {}, { app, vocabApi }, interactions).generateTracks()
		return tklst.map(t => [t.viewMode, t.legend && [...t.legend.mclass.hiddenvalues]])
	}
	const getTk = (inuse: any, hidden: any[]) => ({
		type: 'mds3',
		dslabel: 'ds',
		skewer: { viewModes: [{ ...inuse, inuse: true }] },
		legend: { mclass: { hiddenvalues: new Set(hidden) } }
	})
	const lollipop = { type: 'skewer' }
	const occurrence = { type: 'numeric', byAttribute: 'occurrence' }
	const occurrenceId = 'numeric.byAttribute.occurrence'
	const filterObj = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: {} }] }

	test.deepEqual(await getChoices(), [[undefined, undefined]], 'should leave the defaults when nothing is saved')

	interactions.maySaveTrackUpdatesToState({ tklst: [getTk(occurrence, ['M', 4])] })
	test.deepEqual(await getChoices(), [[occurrenceId, ['M', 4]]], 'should keep the choices of a track without a filter')

	const other = { ...getTk(lollipop, ['F']), dslabel: 'other', mode: 'byDatatype' }
	interactions.maySaveTrackUpdatesToState({
		tklst: [{ ...getTk(occurrence, ['M', 4]), mode: 'bySample' }, other, { ...other, filterObj, subtk: true }]
	})
	test.deepEqual(await getChoices(), [[occurrenceId, ['M', 4]]], 'should not keep those of a track of another dataset')
	test.equal(plot.mds3Mode, 'bySample', 'should not replace the mode with that of a track of another dataset')

	interactions.maySaveTrackUpdatesToState({
		tklst: [
			{ ...getTk(lollipop, []), filterObj },
			{ ...getTk(occurrence, ['M']), filterObj, subtk: true },
			// not initiated yet: has what View gave it
			{ type: 'mds3', dslabel: 'ds', viewMode: occurrenceId, filterObj, subtk: true }
		]
	})
	test.deepEqual(
		await getChoices(),
		[
			['skewer', []],
			[occurrenceId, ['M']],
			[occurrenceId, undefined]
		],
		'should keep the choices of the track and of each subtrack apart, and that all classes are shown again'
	)
	test.end()
})

tape('sample columns of the mds3 track and its subtracks are kept in the plot state', async test => {
	let plot: any = { id: 'gb', snvindel: { shown: true } }
	const app: any = {
		getState: () => ({ plots: [plot], termfilter: {}, vocab: { dslabel: 'ds' } }),
		save: action => (plot = { ...plot, ...action.config })
	}
	const interactions = new Interactions(app, {}, 'gb')
	const getColumns = async () => {
		const state = { config: plot, vocab: { dslabel: 'ds' } }
		const tklst = await new View(state, null, null, {}, { app, vocabApi }, interactions).generateTracks()
		return tklst.map(t => t.sampleColumns)
	}
	const filterObj = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: {} }] }
	const tw = { $id: 'age', term: { id: 'age', type: 'float' }, q: { mode: 'continuous' }, isAtomic: true }
	const term = { kind: 'term', tw }

	interactions.maySaveTrackUpdatesToState({ tklst: [{ type: 'mds3', dslabel: 'ds' }] })
	test.notOk('mds3SampleColumns' in plot, 'should not save the default columns')
	test.deepEqual(await getColumns(), [undefined], 'should leave the columns to the default of the track')

	interactions.maySaveTrackUpdatesToState({
		tklst: [
			{ type: 'mds3', dslabel: 'ds', sampleColumns: [{ kind: 'autoGene', gene: 'TP53', sort: 'descending' }, term] },
			{ type: 'mds3', dslabel: 'ds', sampleColumns: [], filterObj, subtk: true }
		]
	})
	test.deepEqual(
		await getColumns(),
		[[{ kind: 'autoGene', gene: 'TP53', sort: 'descending' }, term], []],
		'should keep the columns of the track and of each subtrack apart, and that all are removed'
	)
	test.end()
})

tape('term that divides the samples of the mds3 track and its subtracks is kept in the plot state', async test => {
	let plot: any = { id: 'gb', snvindel: { shown: true } }
	const app: any = {
		getState: () => ({ plots: [plot], termfilter: {}, vocab: { dslabel: 'ds' } }),
		save: action => (plot = { ...plot, ...action.config })
	}
	const interactions = new Interactions(app, {}, 'gb')
	const getDivideBys = async () => {
		const state = { config: plot, vocab: { dslabel: 'ds' } }
		const tklst = await new View(state, null, null, {}, { app, vocabApi }, interactions).generateTracks()
		return tklst.map(t => t.sampleDivideBy)
	}
	const filterObj = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: {} }] }
	const tw = { $id: 'dx', term: { id: 'dx', type: 'categorical' }, q: { mode: 'discrete' }, isAtomic: true }

	interactions.maySaveTrackUpdatesToState({ tklst: [{ type: 'mds3', dslabel: 'ds' }] })
	test.notOk('mds3SampleDivideBy' in plot, 'should not save the default of the dataset')
	test.deepEqual(await getDivideBys(), [undefined], 'should leave it to the default of the dataset')

	interactions.maySaveTrackUpdatesToState({
		tklst: [
			{ type: 'mds3', dslabel: 'ds', sampleDivideBy: { kind: 'none' } },
			{ type: 'mds3', dslabel: 'ds', sampleDivideBy: { kind: 'term', tw }, filterObj, subtk: true }
		]
	})
	test.deepEqual(
		await getDivideBys(),
		[{ kind: 'none' }, { kind: 'term', tw }],
		'should keep that the default is removed, and the term of a subtrack'
	)
	test.end()
})

tape('Y axis ranges of the mds3 track and its subtracks are kept in the plot state', async test => {
	let plot: any = { id: 'gb', snvindel: { shown: true } }
	const app: any = {
		getState: () => ({ plots: [plot], termfilter: {}, vocab: { dslabel: 'ds' } }),
		save: action => (plot = { ...plot, ...action.config })
	}
	const interactions = new Interactions(app, {}, 'gb')
	const getRanges = async () => {
		const state = { config: plot, vocab: { dslabel: 'ds' } }
		const tklst = await new View(state, null, null, {}, { app, vocabApi }, interactions).generateTracks()
		return tklst.map(t => t.axisRanges)
	}
	const getTk = (axisSetting: any) => ({
		type: 'mds3',
		dslabel: 'ds',
		skewer: { viewModes: [{ type: 'numeric', byAttribute: 'occurrence', inuse: true, axisSetting }] }
	})
	const filterObj = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: {} }] }
	const viewMode = 'numeric.byAttribute.occurrence'

	interactions.maySaveTrackUpdatesToState({
		tklst: [getTk({ fixed: { min: 0, max: 5 } }), { ...getTk({ fixed: { min: 1, max: 2 } }), filterObj, subtk: true }]
	})
	test.deepEqual(
		await getRanges(),
		[[{ viewMode, min: 0, max: 5 }], [{ viewMode, min: 1, max: 2 }]],
		'should keep the range of the track and of the subtrack apart'
	)
	interactions.maySaveTrackUpdatesToState({ tklst: [getTk({ auto: 1 })] })
	test.deepEqual(await getRanges(), [[]], 'should have no range after changing it back to automatic')
	test.end()
})

tape('choices of the mds3 track of precomputed variants are kept in the plot state', async test => {
	let plot: any = {
		id: 'gb',
		snvindel: { shown: true, details: { groups: [{ type: 'population', key: 'p' }] } }
	}
	const app: any = {
		getState: () => ({ plots: [plot], termfilter: {}, vocab: { dslabel: 'ds' } }),
		save: action => (plot = { ...plot, ...action.config })
	}
	const interactions = new Interactions(app, {}, 'gb')
	const launch = async () => {
		const state = { config: plot, vocab: { dslabel: 'ds' } }
		const view = new View(state, null, { mlst: [] }, {}, { app, vocabApi }, interactions)
		const [tk] = await view.generateTracks()
		return { view, tk }
	}
	const { view, tk } = await launch()
	test.equal(tk.viewMode, undefined, 'should leave the defaults when nothing is saved')

	// as after the user made choices and the track is rendered
	const range = { viewMode: 'numeric.byAttribute.nm_axis_value', min: 0, max: 5 }
	tk.skewer = {
		viewModes: [
			{ ...tk.skewerModes[0], inuse: false, axisSetting: { fixed: { min: 0, max: 5 } } },
			{ type: 'skewer', inuse: true }
		]
	}
	tk.legend = { mclass: { hiddenvalues: new Set(['M']) } }
	view.blockInstance = { tklst: [tk] }
	tk.callbackOnRender()

	const { tk: tk2 } = await launch()
	test.deepEqual(
		[tk2.viewMode, tk2.axisRanges, [...tk2.legend.mclass.hiddenvalues]],
		['skewer', [range], ['M']],
		'should make the track with the saved choices'
	)
	test.end()
})
