import * as helpers from '../../../test/front.helpers.js'
import tape from 'tape'
import { detectOne, detectLst, detectZero, detectGte } from '../../../test/test.helpers.js'
import { Menu } from '#dom'
import { makeChartBtnMenu } from '../sampleView.ts'

/**
 Tests:
    - No sample
    - Multiple samples
    - Single .sample{}
    - Related samples
    - Dictionary tile without values
    - Tracks of a patient
    - Sample not passing the filter
    - Sample of a cohort that is not the first
    - Whole slide images
    - Child plots removed
 */

/*************************
 reusable helper functions
**************************/

const runpp = helpers.getRunPp('mass', {
	state: {
		dslabel: 'TermdbTest',
		genome: 'hg38-test',
		nav: { header_mode: 'hidden' }
	},
	debug: 1
})

/** search for a sample in the sample picker under elem and click its option */
async function pickSample(elem: Element, sampleName: string) {
	const input = (await detectOne({ elem, selector: '[data-testid="sjpp-samplepicker"] input:not([disabled])' })) as any
	input.value = sampleName
	input.dispatchEvent(new Event('input'))
	const option = [...elem.querySelectorAll('[data-testid="sjpp-samplepicker-option"]')].find(
		n => n.firstChild?.textContent == sampleName
	) as HTMLElement
	if (!option) throw `no sample picker option for ${sampleName}`
	option.click()
}

/** The data columns of the tree of the switcher, once what each sample has is told: for each sample of the tree, by
 * its name, the tooltips of its cells in the columns of the assays whose data it has, which name the assay and what
 * the sample has of it; and the headers of the columns that are shown */
async function getDataColumns(sv: any): Promise<{ headers: string[]; marked: { [sampleName: string]: string[] } }> {
	const getRows = () => sv.dom.switcherDiv.selectAll('[data-testid="sjpp-sampleview-switcher-row"]').nodes()
	const getCells = (row: Element) => [...row.querySelectorAll('[data-testid="sjpp-sampleview-switcher-data"]')] as any[]
	const isPending = () => getRows().some(row => getCells(row).some(cell => cell.dataset.state == 'pending'))
	for (let i = 0; i < 80 && isPending(); i++) await new Promise(resolve => setTimeout(resolve, 100))
	if (isPending()) throw 'the data columns of the switcher are still pending'
	const isShown = (elem: Element) => getComputedStyle(elem).display != 'none'
	const marked = Object.fromEntries(
		getRows().map(row => [
			row.querySelector('[role="tab"]').textContent,
			getCells(row)
				.filter(cell => cell.dataset.state == 'data')
				.map(cell => cell.title)
		])
	)
	const header = sv.dom.switcherDiv.select('[data-testid="sjpp-sampleview-switcher-header"]').node()
	const headers = [...header.children].filter(isShown).map(cell => cell.textContent)
	// a column is shown when a sample has its data
	const shownCells = getRows()
		.flatMap(getCells)
		.filter(isShown)
		.map(cell => cell.dataset.key)
	if (shownCells.some(key => !headers.includes(key))) throw 'a cell is shown of a column without a header'
	return { headers, marked }
}

/** by the tiles that are shown, with the data of the chosen sample: the tooltips of the cells of the chosen sample
 * in the columns of the assays whose data it has, as getDataColumns() gives them */
function getAssayTiles(sv: any): string[] {
	const isShown = (tool: any) => {
		const tile = sv.dom.plotsDiv.select(`[data-testid="sjpp-sampleview-tile-${tool.key}"]`)
		return !tile.empty() && tile.select('[data-testid="sjpp-tile-placeholder"]').empty()
	}
	return sv.assays
		.map(assay => [assay.name, assay.tools.filter(isShown).map(tool => tool.title)])
		.filter(([, titles]) => titles.length)
		.map(([name, titles]) => `${name}: ${titles.join(', ')}`)
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/sampleView -***-')
	test.end()
})

tape('No sample', function (test) {
	test.timeoutAfter(10000)

	// a plot without a sample, e.g. of a session saved before choosing one
	let tested = false
	// the sample view opened from the chart button menu, on its first render
	let resolveCreated
	const createdRendered = new Promise<any>(resolve => (resolveCreated = resolve))
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleView'
				}
			]
		},
		sampleView: {
			callbacks: {
				'postRender.test': sampleView => {
					if (tested) return resolveCreated(sampleView)
					tested = true
					runTests(sampleView)
				}
			}
		}
	})

	async function runTests(sampleView) {
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner

		test.equal(sv.dom.header.text(), 'Sample View', 'Should not name a sample in the header.')
		test.equal(sv.dom.plotsDiv.selectAll('[data-testid="sjpp-sampleview-tiles"]').size(), 0, 'Should render no tiles.')
		const options = await detectGte({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-samplepicker-option"]',
			count: 1
		})
		test.equal(options.length, 10, 'Should list the first 10 samples in the sample picker.')

		const rendered = new Promise(resolve => sampleView.on('postRender.test', resolve))
		await pickSample(sv.dom.plotsDiv.node(), '2646_patient')
		await rendered
		sampleView.on('postRender.test', null)
		test.deepEqual(
			sv.state.config.sample,
			{ sampleId: 129, sampleName: '2646_patient' },
			'Should set config.sample to the chosen sample.'
		)
		test.equal(sv.dom.header.text(), 'Sample View: 2646_patient', 'Should name the chosen sample in the header.')
		test.equal(sv.activeSample?.sampleName, '2646', 'Should start with the first sample of a patient that is opened.')
		// TermdbTest enables disco and the methylation array plot
		const tiles = sv.dom.plotsDiv.select('[data-testid="sjpp-sampleview-tiles"]')
		for (const key of ['dictionary', 'disco', 'ssgq:MethylationArray']) {
			test.equal(
				tiles.selectAll(`[data-testid="sjpp-sampleview-tile-${key}"]`).size(),
				1,
				`Should render the ${key} tile.`
			)
		}

		// the menu of the Sample View chart button opens a new sample view of the chosen sample
		const tip = new Menu({ padding: '0px' })
		tip.show(0, 0)
		makeChartBtnMenu(tip.d, { app: sv.app, state: sv.app.getState(), dom: { tip } })
		await pickSample(tip.dnode as Element, '2660_patient')
		const created = await createdRendered
		created.on('postRender.test', null)
		test.deepEqual(
			created.Inner.state.config.sample,
			{ sampleId: 130, sampleName: '2660_patient' },
			'Should open a sample view of the sample chosen in the chart button menu.'
		)
		tip.destroy()

		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Multiple samples', function (test) {
	// expanding the scatter tile renders a full scatter plot
	test.timeoutAfter(20000)

	const samples = [
		{ sampleId: 96, sampleName: '3416' },
		{ sampleId: 41, sampleName: '2646' }
	]

	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleView',
					samples
				}
			]
		},
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sampleView) {
		// run once: switching samples or expanding a tile rerenders
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner

		const buttons = sv.dom.switcherDiv.selectAll('button').nodes()
		test.deepEqual(
			buttons.map(b => b.textContent),
			samples.map(s => s.sampleName),
			'Should render a switcher button per sample.'
		)
		test.equal(sv.activeSample.sampleName, '3416', 'Should show the first sample by default.')

		// both samples are in the prebuilt TermdbTest TSNE: its tile face shows the plot's dots
		const dots = await detectLst({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-sampleview-tile-scatter:TermdbTest TSNE"] svg circle',
			matchAs: '>='
		})
		test.ok(dots.length > 2, 'Should draw the dots of the plot on the scatter tile.')
		const scatterTile = sv.dom.plotsDiv.select('[data-testid="sjpp-sampleview-tile-scatter:TermdbTest TSNE"]')

		// the expanded scatter rings the highlighted samples in a layer that ignores the mouse, with its tools
		// on the left of the chart as in a standalone scatter
		const scatterSelector = '[data-testid="sjpp-sampleview-tile-scatter:TermdbTest TSNE"]'
		scatterTile.select('[aria-label="Expand TermdbTest TSNE"]').node().click()
		// expanding rerenders the tile grid, so the tile is selected again
		const rings = await detectLst({
			elem: sv.dom.plotsDiv.node(),
			selector: `${scatterSelector} [data-testid="sjpp-scatter-highlight"]`,
			count: 2
		})
		test.equal(rings.length, 2, 'Should ring both samples on the expanded scatter.')
		test.equal(
			getComputedStyle(rings[0].parentNode).pointerEvents,
			'none',
			'Should draw the rings in a layer that ignores the mouse.'
		)
		const expandedTile = sv.dom.plotsDiv.select(scatterSelector)
		const [toolsDiv, chartDiv] = expandedTile.select('[data-testid="sjpp-scatter-holder"]').node().firstChild.children
		test.equal(
			toolsDiv.getBoundingClientRect().top,
			chartDiv.getBoundingClientRect().top,
			'Should place the scatter tools beside the chart, not above it.'
		)
		expandedTile.select('[aria-label="Collapse TermdbTest TSNE"]').node().click()

		// 3416 has no single-cell data or slides in TermdbTest
		const scTile = await detectZero({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-sampleview-tile-singleCell"]'
		})
		test.notOk(scTile, 'Should leave out the single-cell tile for 3416.')
		const wsiTile = await detectZero({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-sampleview-tile-wsi"]'
		})
		test.notOk(wsiTile, 'Should leave out the whole slide images tile for 3416, which has no slide.')

		// the disco tile face is the disco plot of 3416, which has mutation data, cropped to its ring
		const discoFace = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-sampleview-tile-disco"] svg[data-testid="sjpp_disco_plot"][viewBox]'
		})
		test.equal(discoFace.getAttribute('width'), '172', 'Should fit the disco plot of 3416 to the face.')
		test.equal(getComputedStyle(discoFace).pointerEvents, 'none', 'Should not handle the mouse on the disco face.')
		const discoToggle = sv.dom.plotsDiv
			.select('[data-testid="sjpp-sampleview-tile-disco"] [aria-label="Expand Disco plot"]')
			.node()

		// expanding draws the full disco plot from the loaded data; one tile is expanded at a time
		discoToggle.click()
		test.equal(discoToggle.getAttribute('aria-expanded'), 'true', 'Should expand the disco tile.')
		const disco = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-sampleview-tile-disco"] [data-testid="sjpp-disco-svgDiv"]'
		})
		test.ok(disco, 'Should render the full disco plot of 3416 in the expanded tile.')
		const dictToggle = sv.dom.plotsDiv.select('[aria-label="Expand Dictionary"]').node()
		dictToggle.click()
		test.equal(dictToggle.getAttribute('aria-expanded'), 'true', 'Should expand the dictionary tile.')
		test.equal(discoToggle.getAttribute('aria-expanded'), 'false', 'Should collapse the disco tile.')
		dictToggle.click()

		// 3416 has two tracks in the TermdbTest track table: the face lists them, and expanding opens the
		// genome browser as from the charts, with a hidden local filter of 3416
		const trackSelector = '[data-testid="sjpp-sampleview-tile-genomeBrowser"]'
		const trackToggle = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${trackSelector} [aria-label="Expand Genome browser"]`
		})
		const trackFace = sv.dom.plotsDiv.select(trackSelector).text()
		test.ok(trackFace.includes('bw 1') && trackFace.includes('bed 1'), 'Should list the tracks of 3416 on the face.')
		trackToggle.click()
		// the gene search box, among other inputs such as the sample type checkboxes
		const searchInput = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${trackSelector} [data-testid="sja_genesearchinput"]`
		})
		test.ok(searchInput, 'Should open the genome browser on its search box, as from the charts.')
		test.equal(
			sv.dom.plotsDiv.selectAll(`${trackSelector} .sjpp_filter_div`).size(),
			0,
			'Should not show the local filter of the genome browser.'
		)
		const gb = sv.getChildConfigs().find(p => p.childKey == 'genomeBrowser:3416')
		const values: any = Object.values(gb?.filter.lst[0].tvs.term.values || {})[0]
		test.deepEqual(
			values?.list.map(v => v.sampleId),
			[samples[0].sampleId],
			'Should filter the genome browser to 3416.'
		)
		sv.dom.plotsDiv.select(`${trackSelector} [aria-label="Collapse Genome browser"]`).node().click()

		// switching to 2646, which has no methylation array data or tracks, leaves out those tiles
		buttons[1].click()
		for (const key of ['ssgq:MethylationArray', 'genomeBrowser']) {
			const tile = await detectZero({
				elem: sv.dom.plotsDiv.node(),
				selector: `[data-testid="sjpp-sampleview-tile-${key}"]`
			})
			test.notOk(tile, `Should leave out the ${key} tile for 2646.`)
		}
		// 2646 has no mutation data, and TermdbTest tells that it was assayed: its disco tile says so
		const discoSelector = '[data-testid="sjpp-sampleview-tile-disco"]'
		const discoNote = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${discoSelector} [data-testid="sjpp-tile-placeholder"]`
		})
		test.equal(
			discoNote.textContent,
			'No alterations found. Assayed for: SNV/indel, CNV, Fusion RNA',
			'Should show a disco tile of the assays of 2646, which has no alteration.'
		)
		test.equal(
			sv.dom.plotsDiv.selectAll(`${discoSelector} [role="button"]`).size(),
			0,
			'Should not offer to expand the disco tile of 2646.'
		)
		test.equal(sv.activeSample.sampleName, '2646', 'Should switch to 2646.')
		test.equal(
			sv.dom.plotsDiv.selectAll('[data-testid="sjpp-sampleview-tile-scatter:TermdbTest TSNE"]').size(),
			1,
			'Should keep the scatter tile, which has 2646.'
		)
		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Single .sample{}', function (test) {
	test.timeoutAfter(20000)

	// A single pre-chosen sample, as dispatched by the mass omnisearch's "Sample View" button and by a
	// scatter point click. Its data renders on opening, and the header names it.
	const sample = { sampleId: 41, sampleName: '2646' }
	const sampleAliases = ['SJ-2646', 'TB-2646-D']

	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleView',
					sample
				}
			]
		},
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sampleView) {
		// run once: switching samples or expanding a tile rerenders
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner

		test.equal(sv.dom.header.text(), `Sample View: ${sample.sampleName}`, 'Should name the sample in the header.')

		test.equal(sv.activeSample?.sampleName, sample.sampleName, `Should show the tiles of ${sample.sampleName}.`)

		// the dictionary values, as the plot requests them with the filter of the mass app; TermdbTest has subcohorts,
		// which the server requires the filter to select
		const values = await sv.vocabApi.getSingleSampleData({
			sampleId: sample.sampleId,
			term_ids: ['diaggrp'],
			filter: sv.state.termfilter.filter
		})
		test.equal(
			values.diaggrp?.value,
			'Acute lymphoblastic leukemia',
			`Should get the dictionary values of ${sample.sampleName}.`
		)

		// 2646 has single-cell data in TermdbTest: expanding opens the single-cell app on 2646, fixed to it
		const scSelector = '[data-testid="sjpp-sampleview-tile-singleCell"]'
		const scToggle = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${scSelector} [aria-label="Expand Single cell"]`
		})
		scToggle.click()
		const plotBtns = await detectGte({
			elem: sv.dom.plotsDiv.node(),
			selector: `${scSelector} [data-testid^="sjpp-sc-plot-btn-"]`,
			count: 1
		})
		test.ok(plotBtns.length, 'Should open the single-cell app with the plot buttons of 2646.')
		// a plot button opens the plot in the app: the app's own child plot, two levels below sample view
		plotBtns[0].click()
		const sandbox = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${scSelector} [data-testid^="sjpp-sc-sandbox-"]`
		})
		test.ok(sandbox, 'Should open the plot of a plot button in the single-cell app.')
		const sc = sv.getChildConfigs().find(p => p.childKey == 'sc:2646')
		test.deepEqual(sc?.settings.sc.item, { sID: '2646' }, 'Should open the single-cell app on 2646.')
		test.equal(
			sv.dom.plotsDiv.selectAll(`${scSelector} [data-testid="sjpp-sc-item-table-select-btn"]`).size(),
			0,
			'Should not show the sample select button of the single-cell app.'
		)
		test.equal(
			(sv.dom.plotsDiv.select(`${scSelector} #sjpp-sc-item-table`).node() as HTMLElement)?.style.display,
			'none',
			'Should hide the sample table of the single-cell app.'
		)
		const scValues: any = Object.values(sc?.filter.lst[0].tvs.term.values || {})[0]
		test.deepEqual(
			scValues?.list.map(v => v.sampleId),
			[sample.sampleId],
			'Should filter the single-cell app to 2646.'
		)
		test.equal(
			sv.dom.plotsDiv.selectAll(`${scSelector} .sjpp_filter_div`).size(),
			0,
			'Should not show the local filter of the single-cell app.'
		)
		// collapsing rerenders the grid, so the dictionary tile is selected after it
		sv.dom.plotsDiv.select(`${scSelector} [aria-label="Collapse Single cell"]`).node().click()

		// the expanded dictionary tile shows the sample's values in the term tree
		const dictToggle = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-sampleview-tile-dictionary"] [aria-label="Expand Dictionary"]'
		})
		dictToggle.click()
		const table = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: '[data-testid="sjpp-sampleview-dictionary"]'
		})
		// sample 2646 of TermdbTest has aliases, shown after its name
		const header = `${sample.sampleName} (${sampleAliases.join(', ')})`
		const findSample = [...table.querySelectorAll('th')].some(n => n.textContent === header)
		test.ok(findSample, `Should render ${sample.sampleName} data on opening, with the aliases of the sample.`)
		const downloadBtn = sv.dom.plotsDiv
			.select('[data-testid="sjpp-sampleview-tile-dictionary"] [data-testid="sjpp-sampleview-dictionary-download"]')
			.node()
		test.ok(downloadBtn && !downloadBtn.disabled, 'Should show the download button in the expanded dictionary tile.')
		test.equal(
			sv.dom.holder
				.selectAll('button')
				.filter(function (this: HTMLElement) {
					return this.textContent == 'Download'
				})
				.size(),
			1,
			'Should have no other download button in sample view.'
		)
		// clicking makes the file of the sample's values; the click on its link is canceled, so no file is saved
		const href = await new Promise<string>(resolve => {
			const onClick = (event: MouseEvent) => {
				const link = event.target as HTMLAnchorElement
				if (!link.matches?.('a[download]')) return
				event.preventDefault()
				document.body.removeEventListener('click', onClick, true)
				resolve(link.href)
			}
			document.body.addEventListener('click', onClick, true)
			downloadBtn.click()
		})
		const lines = decodeURIComponent(href.slice(href.indexOf(',') + 1))
			.trim()
			.split('\n')
		test.equal(lines[0], `Sample\t${sample.sampleName}`, 'Should download a column of values for the sample.')
		test.equal(lines[1], `Alias\t${sampleAliases.join(', ')}`, 'Should download the aliases of the sample.')
		test.ok(lines.length > 1 && lines.slice(1).every(l => l.split('\t').length == 2), 'Should download a row per term.')
		test.equal(downloadBtn.textContent, 'Download', 'Should enable the download button again after the download.')

		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Related samples', function (test) {
	test.timeoutAfter(10000)

	// in the default TermdbTest cohort, sample 2660 is a sample of 2660_patient, with sample 4000; the patient has a
	// sex value and sample 2660 has none
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleView',
					sample: { sampleId: 42, sampleName: '2660' },
					expandedTermIds: ['root', 'Demographic Variables']
				}
			]
		},
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sampleView) {
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner
		const switcherNames = () =>
			sv.dom.switcherDiv
				.selectAll('button')
				.nodes()
				.map(n => n.textContent)

		test.deepEqual(
			switcherNames(),
			['2660_patient', '2660', '4000'],
			'Should show a switcher button for the patient and for each of its samples.'
		)
		test.equal(sv.activeSample?.sampleName, '2660', 'Should show the tiles of the chosen sample.')
		test.equal(
			sv.sampleDataByTermId[42]?.sex?.fromSample,
			'2660_patient',
			'Should fill in the sex of sample 2660 from its patient.'
		)

		// the tree of the switcher has a column per assay, which marks the samples with data of the assay
		const dataColumns = await getDataColumns(sv)
		test.deepEqual(
			Object.keys(dataColumns.marked).sort(),
			['2660', '2660_patient', '4000'],
			'Should tell what each sample of the tree has of the data of the assays.'
		)
		test.ok(dataColumns.marked['2660'].length > 0, 'Should mark the assays whose data the chosen sample has.')
		test.deepEqual(
			dataColumns.marked['2660'],
			getAssayTiles(sv),
			'Should mark, for the chosen sample, the assays of the tiles that are shown, and name these tiles.'
		)
		const markedAssays = new Set(
			Object.values(dataColumns.marked)
				.flat()
				.map(title => title.split(': ')[0])
		)
		test.ok(
			markedAssays.size < sv.assays.length,
			'Should have an assay of the dataset that none of the samples has data of.'
		)
		test.deepEqual(
			dataColumns.headers,
			['Sample', 'Type', ...sv.assays.map(assay => assay.name).filter(name => markedAssays.has(name))],
			'Should head the tree of the switcher with the sample type and the assays that a sample has data of, and not with an assay that none has.'
		)

		// the patient is a sample to choose, as its samples are
		const patientRendered = new Promise(resolve => sampleView.on('postRender.test', resolve))
		sv.dom.switcherDiv.select('button').node().click()
		await patientRendered
		sampleView.on('postRender.test', null)
		test.equal(
			sv.activeSample?.sampleName,
			'2660_patient',
			'Should show the tiles of the patient when it is chosen in the switcher.'
		)
		test.equal(
			sv.dom.switcherDiv.select('[aria-selected="true"]').text(),
			'2660_patient',
			'Should select the patient in the switcher.'
		)
		const patientColumns = await getDataColumns(sv)
		test.deepEqual(
			patientColumns,
			dataColumns,
			'Should show the same columns and mark the same samples when another sample is chosen.'
		)
		test.deepEqual(
			patientColumns.marked['2660_patient'],
			getAssayTiles(sv),
			'Should have marked, for the patient, the assays of the tiles that are shown when it is chosen.'
		)

		// a newer update while the related samples of another sample are requested: the newer render requests them
		// again, as the request of the older one is aborted. The first request is held until the newer update starts
		const fetch0 = window.fetch
		let release
		const held = new Promise(resolve => (release = resolve))
		let requested
		const isRequested = new Promise(resolve => (requested = resolve))
		window.fetch = async (url, init) => {
			if (requested && String(url).includes('relatedSamples')) {
				requested()
				requested = null
				await held
			}
			return fetch0(url, init)
		}
		try {
			const older = sv.app.dispatch({
				type: 'plot_edit',
				id: sv.id,
				config: { sample: { sampleId: 44, sampleName: '2688' }, activeSample: '2688' }
			})
			await isRequested
			const newer = sv.app.dispatch({ type: 'plot_edit', id: sv.id, config: { expandedTermIds: ['root'] } })
			release()
			await Promise.all([older, newer])
		} finally {
			window.fetch = fetch0
		}
		test.equal(sv.activeSample?.sampleName, '2688', 'Should show the tiles of the sample of the aborted update.')
		test.deepEqual(switcherNames(), ['2688_patient', '2688', '4002'], 'Should show the samples related to 2688.')

		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Dictionary tile without values', function (test) {
	test.timeoutAfter(10000)

	runpp({
		state: { plots: [{ chartType: 'sampleView', sample: { sampleId: 42, sampleName: '2660' } }] },
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sampleView) {
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner
		const sex = {
			value: '1',
			term: { id: 'sex', name: 'Sex', type: 'categorical', values: { '1': { label: 'Male' } } }
		}
		/** the text of the tile, given the values of the sample and of its patient */
		const getTileText = async (data: any, pdata: any) => {
			sv.getSampleValues = async sample => (sample.sampleName == '2660' ? data : pdata)
			const grid = sv.dom.plotsDiv.append('div')
			sv.renderDictionaryTile(grid)
			for (let i = 0; i < 50 && grid.text().includes('Loading…'); i++) await new Promise(r => setTimeout(r, 20))
			const text = grid.text()
			grid.remove()
			return text
		}
		const noValues = 'No dictionary values for this sample'

		test.ok(
			(await getTileText({}, {})).includes(noValues),
			'Should say so when neither sample nor patient has a value.'
		)
		const failed = await getTileText({}, { error: 'patient request failed' })
		test.ok(
			failed.includes('Failed to load: patient request failed'),
			'Should show the error of the patient request when the sample has no value.'
		)
		test.notOk(failed.includes(noValues), 'Should not say that there are no values when the patient request failed.')
		const own = await getTileText({ sex }, { error: 'patient request failed' })
		test.ok(
			own.includes('Male') && !own.includes('Failed to load'),
			'Should show the values of the sample when only the patient request failed.'
		)
		test.ok((await getTileText({}, { sex })).includes('Male'), 'Should show the values of the patient.')

		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Tracks of a patient', function (test) {
	test.timeoutAfter(20000)

	// the TermdbTest tracks of sample 3416 are named by the sample, not its patient: the server finds them for the
	// patient, by its samples, for both the tile face and the genome browser it expands to
	const patient = { sampleId: 184, sampleName: '3416_patient' }
	runpp({
		state: { plots: [{ chartType: 'sampleView', samples: [patient] }] },
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sampleView) {
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner
		const trackSelector = '[data-testid="sjpp-sampleview-tile-genomeBrowser"]'
		const trackToggle = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${trackSelector} [aria-label="Expand Genome browser"]`
		})
		const faceNames = [
			...sv.dom.plotsDiv.node().querySelectorAll(`${trackSelector} [data-testid="sjpp-sampleview-tracks-face"] > div`)
		].map(n => n.textContent)
		test.deepEqual(faceNames, ['bw 1', 'bed 1'], 'Should list the tracks of the samples of the patient on the face.')

		trackToggle.click()
		await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${trackSelector} [data-testid="sja_genesearchinput"]`
		})
		const gb = sv.components[`genomeBrowser:${patient.sampleName}`]
		const gbNames = gb.Inner.interactions.facetData.flatMap(f => f.tracks.map(t => t.name))
		test.deepEqual(gbNames, faceNames, 'Should list the same tracks in the track table of the genome browser.')

		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Sample not passing the filter', function (test) {
	test.timeoutAfter(10000)

	// sample 1 is not in the default TermdbTest cohort
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleView',
					sample: { sampleId: 1, sampleName: '1' }
				}
			]
		},
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(sampleView) {
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner
		test.equal(
			sv.dom.plotsDiv.text(),
			'No accessible data for this sample.',
			'Should say that the sample has no accessible data.'
		)
		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Sample of a cohort that is not the first', function (test) {
	test.timeoutAfter(10000)

	// sample 1 is in the XYZ cohort only, whose dictionary has no "Clinically-assessed Variables" branch
	runpp({
		state: {
			activeCohort: 1,
			plots: [
				{
					chartType: 'sampleView',
					sample: { sampleId: 1, sampleName: '1' }
				}
			]
		},
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(sampleView) {
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner
		test.true(
			sv.samples.some(s => s.sampleName == '1'),
			'Should show the sample, which passes the filter of the cohort of the app.'
		)
		const termIds = Object.keys(sv.termsById)
		test.true(termIds.includes('Cancer-related Variables'), 'Should have the terms of the cohort of the app.')
		test.false(
			termIds.includes('Clinically-assessed Variables'),
			'Should not have a term that is only of the first cohort.'
		)
		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Whole slide images', function (test) {
	test.timeoutAfter(20000)

	// 2660 has one plain slide in TermdbTest
	const sample = { sampleId: 42, sampleName: '2660' }

	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleView',
					sample
				}
			]
		},
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sampleView) {
		// run once: expanding a tile rerenders
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner
		const wsiSelector = '[data-testid="sjpp-sampleview-tile-wsi"]'

		// the face is the thumbnail of the slide, served as an image
		const img: any = await detectOne({
			elem: sv.dom.plotsDiv.node(),
			selector: `${wsiSelector} [data-testid="sjpp-sampleview-wsi-thumbnail"]`
		})
		test.ok(img?.getAttribute('src').includes('wsitiles/tile/0/0/0'), 'Should show the thumbnail of the slide of 2660.')

		// expanding opens the slide viewer fixed to 2660, on its plain slides
		sv.dom.plotsDiv.select(`${wsiSelector} [aria-label="Expand Whole slide images"]`).node().click()
		const viewer = await detectOne({ elem: sv.dom.plotsDiv.node(), selector: `${wsiSelector} .ol-viewport` })
		test.ok(viewer, 'Should open the slide viewer in the expanded tile.')
		const wsi = sv.getChildConfigs().find(p => p.childKey == 'wsi:2660')
		test.deepEqual(
			[wsi?.sample, wsi?.imageType],
			[{ sID: '2660' }, 'wsi'],
			'Should fix the slide viewer to the plain slides of 2660.'
		)

		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

tape('Child plots removed', function (test) {
	test.timeoutAfter(20000)

	runpp({
		state: {
			plots: [{ chartType: 'sampleView', sample: { sampleId: 41, sampleName: '2646' } }]
		},
		sampleView: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sampleView) {
		// run once: mounting and removing a child plot rerenders
		sampleView.on('postRender.test', null)
		const sv = sampleView.Inner
		// child plots of which one is shown at a time, as the junction browsers of the splice events of a sample
		const holder = sv.dom.plotsDiv.append('div')
		for (const key of ['test:a', 'test:b', 'other:a']) await sv.mountChildPlot(holder, key, { chartType: 'dictionary' })
		const testKeys = () =>
			sv
				.getChildConfigs()
				.map(p => p.childKey)
				.filter(key => /^(test|other):/.test(key))
				.sort()
		test.deepEqual(testKeys(), ['other:a', 'test:a', 'test:b'], 'Should have a config for each mounted child plot.')
		test.equal(holder.node().children.length, 3, 'Should have each in the holder.')

		await sv.unmountChildPlots('test:', 'test:b')
		test.deepEqual(
			testKeys(),
			['other:a', 'test:b'],
			'Should remove the configs of the child plots of the key prefix, but that of the key to keep.'
		)
		test.deepEqual(
			['test:a', 'test:b', 'other:a'].map(key => sv.childPlots.has(key)),
			[false, true, true],
			'Should no longer keep the removed child plot.'
		)
		test.deepEqual(
			['test:a', 'test:b', 'other:a'].map(key => key in sv.components),
			[false, true, true],
			'Should no longer have its component.'
		)
		test.equal(holder.node().children.length, 2, 'Should take it out of the page.')

		// a config without a mounted child plot, as of a recovered session
		await sv.app.dispatch({
			type: 'plot_create',
			parentId: sv.id,
			config: { chartType: 'dictionary', parentId: sv.id, childKey: 'test:c' }
		})
		test.deepEqual(testKeys(), ['other:a', 'test:b', 'test:c'], 'Should have the config of a child plot not mounted.')
		await sv.unmountChildPlots('test:')
		test.deepEqual(testKeys(), ['other:a'], 'Should remove every child plot of the prefix, mounted or not.')
		test.equal(holder.node().children.length, 1, 'Should leave the child plots of other keys in the page.')

		// one can be mounted again under the key of a removed one
		await sv.mountChildPlot(holder, 'test:a', { chartType: 'dictionary' })
		test.deepEqual(testKeys(), ['other:a', 'test:a'], 'Should mount a child plot again under a removed key.')
		test.ok('test:a' in sv.components, 'Should have its component again.')

		if (test['_ok']) sv.app.destroy()
		test.end()
	}
})

// TODO: create a test to not allow admin session recovery by public or user
tape.skip('', function (test) {
	// const runpp = helpers.getRunPp('mass', {
	// 	state: {
	// 		dslabel: 'ProtectedTest',
	// 		genome: 'hg38-test',
	// 		nav: { header_mode: 'hidden' }
	// 	},
	// 	debug: 1
	// })
	test.end()
})
