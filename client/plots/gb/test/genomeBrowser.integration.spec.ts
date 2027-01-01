import tape from 'tape'
import * as helpers from '../../../test/front.helpers.js'
import { detectGt, detectOne, sleep } from '../../../test/test.helpers.js'
import { getFilter_agedx, getFilter_Hodgkin } from '../../../test/testdata/data'

/*******************
 Tests:
    protein mode
    protein mode: the name of a sample of the variant track opens sample view
    genomic mode
    add variants track
    mode of the variant track
    facet table without facet twlst
    facet table with facet twlst
    protein mode with global filter (state.termfilter.filter)
    protein mode with local filter (config.filter)
    protein mode with both global and local filter
    filter change triggers block recreation
    genomic mode with saved block state
********************/

tape('\n', test => {
	test.comment('-***- plots/genomeBrowser -***-')
	test.end()
})

tape('protein mode', (test: any) => {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' }
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		const blockDiv = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		test.ok(blockDiv, 'Should render block')
		const tklst = blockDiv.querySelectorAll('[data-testid="sja_sample_menu_opener"]')
		test.equal(tklst.length, 3, 'Block has 3 tracks')
		const proteinTk = tklst[2]
		const rects = await detectGt({ elem: proteinTk, selector: 'rect' })
		test.ok(rects, 'Should have rect elements in protein track')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('protein mode: the name of a sample of the variant track opens sample view', (test: any) => {
	test.timeoutAfter(20000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' },
					// show the variant track
					snvindel: { shown: true }
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const app = gb.Inner.app
		await detectOne({ elem: gb.Inner.dom.blockHolder.node(), selector: '.sja_Block_div' })
		// the track has loaded when it has the label of its samples
		let tk
		for (let i = 0; i < 100 && !tk?.leftlabels?.doms?.samples; i++) {
			await sleep(100)
			tk = gb.Inner.blockInstance?.tklst.find(t => t.type == 'mds3')
		}

		// list the samples of the track
		tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
		const option = await detectOne({
			elem: tk.menutip.dnode,
			selector: '[data-testid="sjpp-mds3tk-list-samples-option"]'
		})
		option.dispatchEvent(new Event('click'))
		const table = await detectOne({ elem: tk.menutip.dnode, selector: '[data-testid="sjpp-mds3tk-sampletable"]' })
		const nameButton = table.querySelector('tbody tr td button')
		test.ok(nameButton?.textContent, 'the name of a sample is a button')

		await detectOne({
			elem: app.Inner.dom.holder.node(),
			selector: '[data-testid="sjpp-sampleview-switcher"]',
			trigger: () => nameButton.click()
		})
		test.deepEqual(
			app
				.getState()
				.plots.filter(p => p.chartType == 'sampleView')
				.map(p => p.sample),
			[{ sampleName: nameButton.textContent }],
			'a click of the name opens the sample in sample view, as a plot of the mass app of the genome browser'
		)
		test.notOk(tk.sampleViewApp, 'and not in a mass app of the track')
		if (test._ok) app.destroy()
		test.end()
	}
})

tape('genomic mode', (test: any) => {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { chr: 'chr17', start: 7666657, stop: 7688274 }
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		const blockDiv = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		test.ok(blockDiv, 'Should render block')
		const tklst = blockDiv.querySelectorAll('[data-testid="sja_sample_menu_opener"]')
		test.equal(tklst.length, 3, 'Block has 3 tracks')
		const gmTk = tklst[2]
		const image = await detectOne({ elem: gmTk, selector: 'image' })
		test.ok(image, 'Should have an image in gene model track')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('add variants track', (test: any) => {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' }
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		const button = dom.holder.select('[data-testid="sjpp-gb-controlpanel-button"]').node()
		const isOpen = () => dom.sectionsDiv.node().getBoundingClientRect().height > 0
		test.notOk(isOpen(), 'The control panel should be closed in a plot that is opened at a gene')
		button.click()
		test.ok(isOpen(), 'The control panel should open on a click of its button')
		const getCheckbox = () => dom.sectionsDiv.select('[data-testid="sjpp-gb-mutation-toggle"]').node()
		test.notOk(getCheckbox().checked, 'Mutation should be unchecked')
		getCheckbox().click()
		await sleep(1000) // to allow mds3 tk to show
		const blockDiv = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		test.ok(blockDiv, 'Should render block')
		const tklst = blockDiv.querySelectorAll('[data-testid="sja_sample_menu_opener"]')
		test.equal(tklst.length, 4, 'Block has 4 tracks')
		const variantTk = tklst[3]
		const variants = await detectGt({ elem: variantTk, selector: '.sja_aa_discg' })
		test.ok(variants.length > 0, 'Should render variants in variants track')
		// Test for duplicate gene search box bug fix
		const geneSearchDivs = dom.geneSearchDiv.selectAll(':scope > div').nodes()
		test.equal(geneSearchDivs.length, 1, 'Should have only one gene search box (no duplicates)')
		test.ok(getCheckbox().checked, 'Mutation should be checked once its track shows')
		test.ok(isOpen(), 'The control panel should stay open when a track is shown')
		test.equal(
			gb.Inner.app.getState().plots[0].controlPanelOpen,
			true,
			'The state should have that the control panel is open'
		)
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('mode of the variant track', (test: any) => {
	test.timeoutAfter(10000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' },
					snvindel: { shown: true },
					controlPanelOpen: true
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const { dom, app } = gb.Inner
		const block = dom.blockHolder.node()
		const getRadio = mode => dom.sectionsDiv.select(`[data-testid="sjpp-gb-mode-${mode}"]`).node()
		const getSavedMode = () => app.getState().plots[0].mds3Mode
		const rowSelector = '[data-testid="sjpp-mds3tk-samplerow"]'
		await detectGt({ elem: block, selector: '.sja_aa_discg' })
		test.ok(getRadio('bydatatype').checked, 'Should have lollipops by default')

		getRadio('bysample').click()
		const rows = await detectGt({ elem: block, selector: rowSelector })
		test.ok(rows.length > 0, 'Should have a row per sample once it is chosen in the control panel')
		test.equal(getSavedMode(), 'bySample', 'Should have the mode in the state')
		test.ok(getRadio('bysample').checked, 'Should have it checked')

		// as the checkbox in the menu of the track does
		const tk = gb.Inner.blockInstance.tklst.find(t => t.type == 'mds3')
		tk.mode = 'byDatatype'
		await tk.load()
		await sleep(500)
		test.equal(block.querySelectorAll(rowSelector).length, 0, 'Should have no rows once the track has lollipops')
		test.ok(getRadio('bydatatype').checked, 'Should check the mode that is chosen in the menu of the track')
		test.equal(getSavedMode(), 'byDatatype', 'Should have that mode in the state')
		if (test._ok) app.destroy()
		test.end()
	}
})

tape('facet table without facet twlst', (test: any) => {
	test.timeoutAfter(5000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' },
					trackLst: getFacetTrackLst()
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const table = await detectOne({ elem: gb.Inner.dom.sectionsDiv.node(), selector: facetTableSelector })
		test.ok(table, 'Should render facet table')
		test.ok(getTableHeader(table, 'sample-columnheader'), 'Facet table should show sample column')
		test.equal(getTableHeaders(table, 'assay-columnheader').length, 2, 'Facet table should show two assay columns')
		test.notOk(getTableHeader(table, 'tw-columnheader'), 'Facet table should not show facet twlst columns')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('facet table with facet twlst', (test: any) => {
	test.timeoutAfter(5000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' },
					trackLst: getFacetTrackLst(),
					facetTw1: { id: 'diaggrp' },
					facetTw2: { id: 'agedx' }
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const table = await detectOne({ elem: gb.Inner.dom.sectionsDiv.node(), selector: facetTableSelector })
		test.ok(table, 'Should render facet table')
		test.ok(getTableHeader(table, 'sample-columnheader'), 'Facet table should show sample column')
		test.equal(getTableHeaders(table, 'tw-columnheader').length, 2, 'Facet table should show two facet twlst columns')
		const pills = [...gb.Inner.dom.sectionsDiv.node().querySelector('[data-testid="sjpp-gb-facetcolumns"]').children]
		test.deepEqual(
			pills.map((p: any) => p.style.display != 'none'),
			[true, true, true],
			'Should have a pill for each of the two columns, and one to add another'
		)
		test.equal(getTableHeaders(table, 'assay-columnheader').length, 2, 'Facet table should show two assay columns')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('protein mode with global filter (state.termfilter.filter)', (test: any) => {
	test.timeoutAfter(3000)

	runpp({
		state: {
			termfilter: { filter: getFilter_Hodgkin() },
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' }
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		const blockDiv = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		test.ok(blockDiv, 'Should render block with a global termfilter applied')
		const tklst = blockDiv.querySelectorAll('[data-testid="sja_sample_menu_opener"]')
		test.equal(tklst.length, 3, 'Block has 3 tracks with global filter')
		// verify state was wired with the global filter
		const state = gb.Inner.app.getState()
		// just tvslst len is ok
		test.equal(state.termfilter.filter.lst.length, 2, 'state.termfilter.filter.lst.length=2')
		const proteinTk = tklst[2]
		const rects = await detectGt({ elem: proteinTk, selector: 'rect' })
		test.ok(rects, 'Should have rect elements in protein track when a global filter is set')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('protein mode with local filter (config.filter)', (test: any) => {
	test.timeoutAfter(3000)
	const LF = getFilter_Hodgkin()
	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' },
					filter: LF
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		const blockDiv = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		test.ok(blockDiv, 'Should render block with a local plot config.filter applied')
		const tklst = blockDiv.querySelectorAll('[data-testid="sja_sample_menu_opener"]')
		test.equal(tklst.length, 3, 'Block has 3 tracks with local filter')
		// verify the plot config carried the local filter into app state
		const state = gb.Inner.app.getState()
		const plotConfig = state.plots.find(p => p.id === gb.Inner.id)
		test.ok(plotConfig, 'Should find plot config in app state')
		test.equal(plotConfig.filter.lst.length, LF.lst.length, 'plot config.filter.lst.length is as expected')
		const proteinTk = tklst[2]
		const rects = await detectGt({ elem: proteinTk, selector: 'rect' })
		test.ok(rects, 'Should have rect elements in protein track when a local filter is set')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('protein mode with both global and local filter', (test: any) => {
	test.timeoutAfter(3000)

	const LF = getFilter_agedx(0)
	runpp({
		state: {
			termfilter: { filter: getFilter_Hodgkin() },
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' },
					filter: LF
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		const blockDiv = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		test.ok(blockDiv, 'Should render block with both global and local filters applied')
		const tklst = blockDiv.querySelectorAll('[data-testid="sja_sample_menu_opener"]')
		test.equal(tklst.length, 3, 'Block has 3 tracks with combined global+local filter')
		// verify both filters made it into app state
		const state = gb.Inner.app.getState()
		test.equal(state.termfilter.filter.lst.length, 2, 'state.termfilter.filter.lst.length=2')
		const plotConfig = state.plots.find(p => p.id === gb.Inner.id)
		test.ok(plotConfig, 'Should find plot config in app state')
		test.equal(plotConfig.filter.lst.length, LF.lst.length, 'plot config.filter should equal the supplied local filter')
		const proteinTk = tklst[2]
		const rects = await detectGt({ elem: proteinTk, selector: 'rect' })
		test.ok(rects, 'Should have rect elements in protein track when both filters are set')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

tape('filter change triggers block recreation', (test: any) => {
	test.timeoutAfter(6000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { geneSymbol: 'TP53' }
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': firstRender } }
	})

	async function firstRender(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		const blockDivBefore = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		test.ok(blockDivBefore, 'Should render block before filter change')

		let ended = false
		function safeEnd() {
			if (!ended) {
				ended = true
				gb.Inner.app.destroy() // always destroy
				test.end()
			}
		}

		gb.on('postRender.test', async function secondRender(gb2) {
			gb2.on('postRender.test', null)
			const blockDivAfter = await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
			test.ok(blockDivAfter, 'Should render block after filter change')
			test.notEqual(
				blockDivBefore,
				blockDivAfter,
				'Block DOM node should be recreated (old node removed) after filter change'
			)
			const state = gb2.Inner.app.getState()
			test.ok(state.termfilter.filter.lst.length > 0, 'Global filter should be applied in state after dispatch')
			safeEnd()
		})

		await gb.Inner.app.dispatch({
			type: 'filter_replace',
			filter: getFilter_Hodgkin()
		})
	}
})
tape('genomic mode with saved block state', (test: any) => {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'genomeBrowser',
					geneSearchResult: { chr: 'chr17', start: 7666657, stop: 7688274 },
					block: {
						rglst: [{ chr: 'chr17', start: 7666657, stop: 7688274, bstart: 0, bstop: 80000000 }]
					}
				}
			]
		},
		genomeBrowser: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(gb) {
		gb.on('postRender.test', null)
		const dom = gb.Inner.dom
		await detectOne({ elem: dom.blockHolder.node(), selector: '.sja_Block_div' })
		const r = gb.Inner.blockInstance.rglst[0]
		test.deepEqual([r.bstart, r.bstop], [0, 80000000], 'Should keep the region boundaries from the saved block state')
		test.deepEqual([r.start, r.stop], [7666657, 7688274], 'Should show the view range from the saved block state')
		const zoomOutBtn = dom.blockHolder.select('[data-testid="sjpp-block-zoombtnx10"]').node()
		test.notOk(zoomOutBtn.disabled, 'Should enable the zoom out button')
		if (test._ok) gb.Inner.app.destroy()
		test.end()
	}
})

/*************************
 reusable helper functions
**************************/

const runpp = helpers.getRunPp('mass', {
	state: {
		nav: { activeTab: 1 },
		vocab: { dslabel: 'TermdbTest', genome: 'hg38-test' }
	},
	debug: 1
})

function getFacetTrackLst() {
	return {
		facets: [{ name: 'Test Facet' }],
		activeTracks: ['bw 1', 'bed 1']
	}
}

// a pill of a column has a table too
const facetTableSelector = 'table:has([data-testid="sjpp-gb-facettable-sample-columnheader"])'

function getTableHeader(table, testId) {
	return table.querySelector(`thead th[data-testid="sjpp-gb-facettable-${testId}"]`)
}

function getTableHeaders(table, testId) {
	return [...table.querySelectorAll(`thead th[data-testid="sjpp-gb-facettable-${testId}"]`)]
}
