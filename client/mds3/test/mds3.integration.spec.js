import tape from 'tape'
import * as d3s from 'd3-selection'
import { detectOne, detectZero, detectGte, whenVisible, detectLst, sleep } from '../../test/test.helpers'
import { runproteinpaint } from '../../test/front.helpers.js'
import { unannotatedKey } from '../legend.js'
import { dtsnvindel, mclass } from '#shared/common.js'
import {
	testMclassFiltering,
	testSampleSummary2subtrack,
	testSubtkSampleSummaryIsSmaller,
	testVariantLeftLabel,
	testAllow2selectSamples,
	testLegend,
	testLegend_mclass,
	testLegend_info,
	testLegend_skewerRim,
	testLegend_cnv,
	findSingletonMutationTestClick,
	testClickOnSvfusion,
	testClickOnSsm,
	testSingletonItemtipButtons,
	getHolder
} from './mds3.helpers.js'

/**************
 test sections
***************

Official data on TP53, extensive ui test
Official - sample name opens sample view
Official - mclass filtering
Official - sample summaries table, create subtrack (tk.filterObj)
Official - tiles in the menu of the samples label
Official - allow2selectSamples
Official - hidegenelegend
Official - hardcodeCnvOnly hidegenelegend
Official - hardcodeCnvOnly
Official - snvIndelOnly
Official - sv/fusion with multiple partner breakpoints
Official - one row per sample
Official - one row per sample, hiding values of the rim
Official - one row per sample, isoform that is not the default
Official - one row per sample, too many to show in svg
Official - one row per sample, failed request
Official - one row per sample, no sample in view
Official - one row per sample, columns
Official - one row per sample, groups
Incorrect dslabel
Custom cnv, numeric, no sample
Custom cnv, categorical, no sample
Custom ITD no sample
Custom cnv both num and categorical, and ITD, no sample
Custom cnv numerical and ITD, no sample

(todo) Custom fusion

Custom ssm only, no sample
Custom cnv numerical and ssm, no sample
Custom cnv numerical and ssm, WITH sample
Custom cnv category and ssm with sample
Custom ITD with sample
Custom ssm and ITD with sample
Custom cnv category and ssm and ITD with sample
Custom cnv numeric and ssm and ITD with sample

Custom variants, missing or invalid mclass
Custom variants WITH samples (allows some to be without)
Custom data with samples and sample selection
skewerMode with improper setting and should not break
Numeric mode custom dataset, with mode change
Custom bcf with sample
Custom protein domain


*** note ***

this script exports following test methods to share with non-CI test using GDC/clinvar
- findSingletonMutationTestClick
- testMclassFiltering
- testSampleSummary2subtrack
- testVariantLeftLabel
- testAllow2selectSamples
- testSubtkSampleSummaryIsSmaller

*/

tape('\n', function (test) {
	test.comment('-***- mds3 -***-')
	test.end()
})

tape('Official data on TP53, extensive ui test', test => {
	test.timeoutAfter(60000)
	const holder = getHolder()
	const gene = 'TP53'
	runproteinpaint({
		holder,
		genome: 'hg38-test',
		gene,
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk, bb) {
		try {
			// tk is mds3 track object; bb is block object
			test.equal(bb.usegm.name, gene, 'block.usegm.name=' + gene)
			test.equal(bb.tklst.length, 2, 'should have two tracks')
			test.ok(tk.skewer.rawmlst.length > 0, 'mds3 tk should have loaded many data points')
			// in this first test, verify all ui parts are rendered
			test.ok(tk.leftlabels.doms.variants, 'tk.leftlabels.doms.variants is set')
			test.ok(tk.leftlabels.doms.samples, 'tk.leftlabels.doms.samples is set')
			test.notOk(tk.leftlabels.doms.filterObj, 'tk.leftlabels.doms.filterObj is not set')
			test.notOk(tk.leftlabels.doms.close, 'tk.leftlabels.doms.close is not set')

			testLegend(test, tk)

			await findSingletonMutationTestClick(test, tk)
			await testVariantLeftLabel(test, tk, bb)
			{
				const t = tk.duplicateTk()
				test.notOk(t.filterObj, 'duplicateTk() should not attach filterObj for main tk')
				test.notOk(t.hardcodeCnvOnly, 'duplicateTk() should not attach hardcodeCnvOnly for main tk')
			}
			if (test._ok) holder.remove()
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - sample table has the alias column', test => {
	test.timeoutAfter(20000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		try {
			// list the samples of the track
			tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
			await whenVisible(tk.menutip.dnode, 10000)
			const option = await detectOne({
				elem: tk.menutip.dnode,
				selector: '[data-testid="sjpp-mds3tk-list-samples-option"]'
			})
			option.dispatchEvent(new Event('click'))
			const table = await detectOne({ elem: tk.menutip.dnode, selector: '[data-testid="sjpp-mds3tk-sampletable"]' })

			// samples 2646 and 3416 of TermdbTest have aliases
			const headers = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim())
			const aliasIdx = headers.indexOf('Alias')
			test.equal(headers[aliasIdx - 1], 'Sample', 'the alias column follows the sample column')
			// by the name of a sample, the text of the cell that follows the cell of its name
			const aliasBySample = new Map()
			for (const tr of table.querySelectorAll('tbody tr')) {
				const nameButton = tr.querySelector('td button')
				const aliasCell = nameButton?.closest('td')?.nextElementSibling
				if (nameButton) aliasBySample.set(nameButton.textContent, aliasCell?.textContent.trim())
			}
			// the samples of the track that have aliases
			const aliases = { 2646: 'SJ-2646, TB-2646-D', 3416: 'SJ-3416' }
			const withAlias = Object.keys(aliases).filter(name => aliasBySample.has(name))
			test.ok(withAlias.length, 'the table has a sample with aliases: ' + withAlias)
			for (const name of withAlias) {
				test.equal(aliasBySample.get(name), aliases[name], `the row of sample ${name} has its aliases`)
			}
			const withoutAlias = [...aliasBySample].filter(([name]) => !(name in aliases))
			test.ok(
				withoutAlias.length && withoutAlias.every(([, alias]) => alias == ''),
				'the alias cell of a sample without an alias is empty'
			)
			if (test._ok) holder.remove()
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - sample name opens sample view', test => {
	test.timeoutAfter(20000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		try {
			// list the samples of the track
			tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
			await whenVisible(tk.menutip.dnode, 10000)
			const option = await detectOne({
				elem: tk.menutip.dnode,
				selector: '[data-testid="sjpp-mds3tk-list-samples-option"]'
			})
			option.dispatchEvent(new Event('click'))
			const table = await detectOne({ elem: tk.menutip.dnode, selector: '[data-testid="sjpp-mds3tk-sampletable"]' })

			// TermdbTest supports sample view, and has the disco plot of a sample
			const row = table.querySelector('tbody tr')
			const nameButton = row.querySelector('td button')
			test.ok(nameButton, 'the name of a sample is a button')
			const sampleName = nameButton.textContent
			test.ok(sampleName, 'with the name of the sample: ' + sampleName)
			test.equal(row.querySelectorAll('button').length, 1, 'a row has no other button, such as Disco')

			// the track is not in a mass app: sample view opens in a mass app of the track, above the block
			await detectOne({
				elem: holder,
				selector: '[data-testid="sjpp-sampleview-switcher"]',
				trigger: () => nameButton.click()
			})
			const app = await tk.sampleViewApp
			const plots = () => app.getState().plots.filter(p => p.chartType == 'sampleView')
			test.deepEqual(
				plots().map(p => p.sample),
				[{ sampleName }],
				'a click of the name opens the sample in sample view'
			)
			test.equal(tk.menutip.d.style('display'), 'none', 'and hides the menu of the samples')

			// a second sample is a second plot of the same mass app
			tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
			await whenVisible(tk.menutip.dnode, 10000)
			const option2 = await detectOne({
				elem: tk.menutip.dnode,
				selector: '[data-testid="sjpp-mds3tk-list-samples-option"]'
			})
			option2.dispatchEvent(new Event('click'))
			const table2 = await detectOne({ elem: tk.menutip.dnode, selector: '[data-testid="sjpp-mds3tk-sampletable"]' })
			const nameButton2 = table2.querySelectorAll('tbody tr')[1].querySelector('td button')
			await detectGte({
				elem: holder,
				selector: '[data-testid="sjpp-sampleview-switcher"]',
				count: 2,
				trigger: () => nameButton2.click()
			})
			test.deepEqual(
				plots()
					.map(p => p.sample.sampleName)
					.sort(),
				[sampleName, nameButton2.textContent].sort(),
				'the sample of a second click is a second plot of that mass app'
			)
			if (test._ok) holder.remove()
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - mclass filtering', test => {
	const holder = getHolder()
	runproteinpaint({
		holder,
		genome: 'hg38-test',
		gene: 'tp53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk, bb) {
		await testMclassFiltering(test, tk, bb, holder)
	}
})

tape.skip('Official - sample summaries table, create subtrack (tk.filterObj)', test => {
	testSampleSummary2subtrack('hg38-test', 'TP53', 'TermdbTest', test)
})

tape('Official - tiles in the menu of the samples label', test => {
	test.timeoutAfter(20000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		try {
			tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
			const summaryDiv = await detectOne({
				elem: tk.menutip.dnode,
				selector: '[data-testid="sjpp-mds3tk-samplesummarydiv"]'
			})
			const { twLst } = tk.mds.termdbConfig.variant2samples
			const expandBtns = await detectLst({
				elem: summaryDiv,
				selector: '[role="button"][aria-expanded]',
				count: twLst.length
			})
			test.deepEqual(
				expandBtns.map(b => b.getAttribute('aria-label')),
				twLst.map(tw => 'Expand ' + tw.term.name),
				'has a tile for each term, that can be expanded'
			)
			const last = summaryDiv.nextElementSibling
			test.ok(
				last.firstChild.querySelector('[data-testid="sjpp-mds3tk-samplerows-checkbox"]'),
				'these are followed by the tile of one row per sample'
			)
			test.equal(last.lastChild.dataset.testid, 'sjpp-mds3tk-list-samples-option', 'and the button to list samples')
			const summaryTile = expandBtns[0].parentNode.parentNode.getBoundingClientRect()
			const size = last.getBoundingClientRect()
			test.ok(
				Math.abs(size.width - summaryTile.width) < 1 && Math.abs(size.height - summaryTile.height) < 1,
				'which together are as large as a tile'
			)

			const countRows = () => summaryDiv.querySelectorAll('.sjpp_row_wrapper').length
			const hasBrush = () => !!summaryDiv.querySelector('[data-testid="sjpp-mds3tk-subtk-violin"] .overlay')
			test.notOk(countRows() || hasBrush(), 'no tile is interactive before it is expanded')
			expandBtns[twLst.findIndex(tw => tw.term.type == 'categorical')].click()
			test.ok(countRows(), 'the tile of a categorical term expands to its categories')
			await detectOne({
				elem: summaryDiv,
				selector: '[data-testid="sjpp-mds3tk-subtk-violin"] .overlay',
				trigger: () => expandBtns[twLst.findIndex(tw => tw.term.type == 'float')].click()
			})
			test.pass('the tile of a numeric term expands to select a range')
			test.equal(countRows(), 0, 'and the other tile collapses')
			if (test._ok) {
				holder.remove()
				tk.menutip.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - allow2selectSamples', test => {
	test.timeoutAfter(60000)
	testAllow2selectSamples('hg38-test', 'tp53', 'TermdbTest', test)
})

tape('Official - hidegenelegend', test => {
	const holder = getHolder()
	runproteinpaint({
		holder,
		genome: 'hg38-test',
		gene: 'TP53',
		hidegenelegend: true,
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk, bb) {
		test.equal(bb.tklst.length, 2, 'should have two tracks')
		test.notOk(tk.legend, 'tk.legend is not created')
		if (test._ok) holder.remove()
		test.end()
	}
})
tape('Official - hardcodeCnvOnly hidegenelegend', test => {
	const holder = getHolder()
	runproteinpaint({
		holder,
		genome: 'hg38-test',
		gene: 'TP53',
		hidegenelegend: true,
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', hardcodeCnvOnly: true, callbackOnRender }]
	})
	async function callbackOnRender(tk, bb) {
		test.equal(bb.tklst.length, 2, 'should have two tracks')
		test.notOk(tk.legend, 'tk.legend is not created')
		if (test._ok) holder.remove()
		test.end()
	}
})
tape('Official - hardcodeCnvOnly', test => {
	const holder = getHolder()
	const gene = 'TP53'
	runproteinpaint({
		holder,
		genome: 'hg38-test',
		gene,
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', hardcodeCnvOnly: true, callbackOnRender }]
	})
	async function callbackOnRender(tk, bb) {
		test.equal(bb.usegm.name, gene, 'block.usegm.name=' + gene)
		test.equal(bb.tklst.length, 2, 'should have two tracks')
		test.notOk(tk.skewer, 'cnv-only: tk.skewer is not created')
		test.ok(tk.cnv.cnvLst.length > 0, 'cnv-only: cnv.cnvLst.length >0')
		test.ok(tk.leftlabels.doms.variants, 'tk.leftlabels.doms.variants is set')
		test.ok(tk.leftlabels.doms.samples, 'tk.leftlabels.doms.samples is set')

		testLegend(test, tk)

		{
			const t = tk.duplicateTk()
			test.ok(t.hardcodeCnvOnly, 'duplicateTk() should attach hardcodeCnvOnly')
		}

		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Official - snvIndelOnly', test => {
	const holder = getHolder()
	const gene = 'TP53'
	runproteinpaint({
		holder,
		genome: 'hg38-test',
		gene,
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', snvIndelOnly: true, callbackOnRender }]
	})
	async function callbackOnRender(tk, bb) {
		test.equal(bb.usegm.name, gene, 'block.usegm.name=' + gene)
		test.equal(bb.tklst.length, 2, 'should have two tracks')
		test.ok(tk.skewer.rawmlst.length > 0, 'rawmlst[] should be non-empty')
		test.ok(
			tk.skewer.rawmlst.every(m => m.dt === dtsnvindel),
			'rawmlst[] should only contain snvindels'
		)
		test.notOk(tk.cnv, 'tk.cnv should not be defined')
		test.ok(tk.leftlabels.doms.variants, 'tk.leftlabels.doms.variants is set')
		test.ok(tk.leftlabels.doms.samples, 'tk.leftlabels.doms.samples is set')

		testLegend(test, tk)

		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Official - sv/fusion with multiple partner breakpoints', test => {
	test.timeoutAfter(60000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		genome: 'hg38-test',
		gene: 'AKT1',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		try {
			/* in the test data AKT1 chr14:104779348 is joined with TP53 at two positions of TP53. the server
			aggregates the events by partner NAME and lists the partner breakpoints (see mayUpdatePairlst() in
			mds3.load.js), rather than showing the breakpoint of whichever sample was read first */
			const m = tk.skewer.rawmlst.find(m => m.pairlst?.[0]?.a?.breakpoints)
			test.ok(m, 'an sv/fusion event with partner breakpoints[] is loaded')
			if (!m) {
				test.end()
				return
			}
			test.equal(m.pairlstIdx, 1, 'AKT1 is on the b side of the pair, and the partner TP53 on the a side')
			test.deepEqual(
				m.pairlst[0].a.breakpoints.map(b => b.pos),
				[7674289, 7674915],
				'TP53 partner has 2 breakpoints, sorted by sample count'
			)
			test.notOk('pos' in m.pairlst[0].a, 'partner point has no .pos when it holds breakpoints[]')

			const disc = tk.skewer.g
				.selectAll('.sja_aa_disckick')
				.nodes()
				.find(i => (i.__data__.mlst?.[0] || i.__data__).ssm_id == m.ssm_id)
			test.ok(disc, 'disc of the event is found')
			disc.dispatchEvent(new Event('click'))
			await whenVisible(tk.itemtip.d.node())
			const tip = tk.itemtip.d.node()

			const chart = await detectOne({ elem: tip, selector: '[data-testid="sjpp-mds3tk-svfusionBreakpointChart"]' })
			test.ok(chart, 'breakpoint chart is rendered in place of a single fusion structure')
			test.ok(
				// the links are drawn once the gene models of both genes are fetched, after the chart holder is created
				await detectOne({ elem: chart, selector: '[data-testid="sjpp-isoformPairSelect-links"]' }),
				'chart links the AKT1 breakpoint to the TP53 breakpoints'
			)
			const graph = await detectOne({ elem: tip, selector: '[data-testid="sjpp-mds3tk-singlesvfusiongraph"]' })
			test.ok(graph, 'fusion structure of the most frequent breakpoint is rendered under the chart')

			// the sample table is limited to the samples of the most frequent breakpoint (2 of the 3 events)
			const table = await detectOne({ elem: tip, selector: '[data-testid="sjpp-mds3tk-sampletable"]' })
			test.ok(table, 'sample table of the selected breakpoint is rendered')
			const rows = table.querySelectorAll('tbody tr, tr.sjpp_row_wrapper')
			test.equal(rows.length, 2, 'sample table has the 2 samples of the most frequent breakpoint')

			if (test._ok) {
				tk.itemtip.d.remove()
				holder.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - one row per sample', test => {
	test.timeoutAfter(60000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		const count = shape => tk.glider.selectAll(`[data-testid="sjpp-mds3tk-samplerow-${shape}"]`).size()
		try {
			const variantsLabel = tk.leftlabels.doms.variants.text()
			const sampleCount = Number(tk.leftlabels.doms.samples.text().split(' ')[0])
			const barCount = tk.cnv.cnvLst.length

			await toggleSampleRows(tk, true)
			test.equal(tk.mode, 'bySample', 'tk.mode is changed')
			const { rows } = tk.sampleRows.data
			tk.leftlabels.doms.variants.node().dispatchEvent(new Event('click'))
			test.notOk(
				tk.menutip.dnode.querySelector('.sja_pp_vlb_viewmoderadiodiv'),
				'modes of variants are not in the menu of the variants label'
			)
			tk.menutip.hide()
			test.equal(rows.length, sampleCount, 'number of rows is that of the samples label')
			test.equal(tk.leftlabels.doms.variants.text(), variantsLabel, 'variants label is the same as in the other mode')
			test.equal(count('bar'), barCount, 'has a bar for each cnv and itd')
			test.ok(count('circle') > 0, 'has circles for sv/fusion')
			test.ok(count('cross') > 0, 'has crosses for snvindel')
			test.ok(
				rows.some(r => new Set(r.items.map(i => i.shape)).size > 1),
				'a sample with different data types has these in one row'
			)
			test.equal(tk.skewer.g.selectAll('*').size(), 0, 'lollipops are not shown')
			test.equal(tk.cnv.g.selectAll('*').size(), 0, 'cnv subtrack is not shown')
			test.equal(tk.duplicateTk().mode, 'bySample', 'duplicateTk() copies the mode')

			// each type of item can be clicked
			for (const shape of ['bar', 'circle', 'cross']) {
				const item = tk.glider.select(`[data-testid="sjpp-mds3tk-samplerow-${shape}"]`).node()
				const { sampleName } = item.parentNode.__data__
				item.dispatchEvent(new Event('click'))
				await whenVisible(tk.itemtip.d)
				// also when the variant is in multiple samples
				const nameButton = await detectOne({
					elem: tk.itemtip.dnode,
					selector: '[data-testid="sjpp-samplename-sampleview-btn"]'
				})
				test.equal(nameButton.textContent, sampleName, `clicking a ${shape} shows only the sample of the row`)
				test.notOk(tk.itemtip.dnode.textContent.includes('Error'), 'without error')
				tk.itemtip.hide()
			}

			// list has all variants
			tk.leftlabels.doms.variants.node().dispatchEvent(new Event('click'))
			tk.menutip.d.select('[data-testid="sjpp-mds3tk-variantleftlabel-list"]').node().dispatchEvent(new Event('click'))
			const tabs = await detectOne({ elem: tk.menutip.dnode, selector: '.sja_pp_vlb_dttabdiv' })
			test.ok(tabs, 'variants of the rows are listed by data type')
			tk.menutip.hide()

			tk.legend.mclass.hiddenvalues.add('M')
			await tk.load()
			test.notOk(
				tk.sampleRows.data.rows.some(r => r.items.some(i => i.m.class == 'M')),
				'a class hidden in legend is not in the rows'
			)
			tk.legend.mclass.hiddenvalues.delete('M')

			await toggleSampleRows(tk, false)
			test.equal(tk.mode, 'byDatatype', 'tk.mode is changed back')
			test.equal(count('bar') + count('circle') + count('cross'), 0, 'rows are removed')
			test.ok(tk.skewer.g.selectAll('.sja_aa_disckick').size() > 0, 'lollipops are shown again')
			test.ok(tk.cnv.g.selectAll('rect').size() > 0, 'cnv subtrack is shown again')
			test.equal(tk.leftlabels.doms.variants.text(), variantsLabel, 'variants label is unchanged')
			if (test._ok) {
				holder.remove()
				for (const menu of [tk.menutip, tk.itemtip, tk.hovertip]) menu.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - one row per sample, hiding values of the rim', test => {
	test.timeoutAfter(30000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		// labels of the numbers of variants and samples, in each mode
		const getLabels = () => ['variants', 'samples'].map(k => tk.leftlabels.doms[k].text())
		const countCrosses = () => tk.glider.selectAll('[data-testid="sjpp-mds3tk-samplerow-cross"]').size()
		try {
			await toggleSampleRows(tk, true)
			const all = countCrosses()
			for (const value of ['germline', 'somatic']) {
				tk.legend.skewerRim.hiddenvaluelst = [value]
				await tk.load()
				const labels = getLabels()
				const count = countCrosses()
				test.ok(count > 0 && count < all, `hiding ${value} leaves some of the mutations in the rows`)
				await toggleSampleRows(tk, false)
				test.deepEqual(getLabels(), labels, 'numbers of variants and samples are the same as in the other mode')
				await toggleSampleRows(tk, true)
			}
			if (test._ok) {
				holder.remove()
				tk.menutip.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - one row per sample, isoform that is not the default', test => {
	test.timeoutAfter(30000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_001126115',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		try {
			await toggleSampleRows(tk, true)
			const names = new Set(tk.sampleRows.data.rows.flatMap(r => r.items.map(i => i.m.mname)))
			test.ok(names.has('R141H'), 'a mutation is named by its change on the isoform in view')
			test.notOk(names.has('R273H'), 'and not on the default isoform')
			if (test._ok) {
				holder.remove()
				tk.menutip.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - one row per sample, too many to show in svg', test => {
	test.timeoutAfter(30000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		try {
			// return many copies of the first sample, with an alert
			const { vocabApi } = tk.mds.termdb
			const getData = vocabApi.getAnnotatedSampleData.bind(vocabApi)
			vocabApi.getAnnotatedSampleData = async opts => {
				const data = await getData(opts)
				const s = Object.values(data.samples)[0]
				data.samples = Array.from({ length: 900 }, (_, i) => ({ ...s, _ref_: { label: 'copy' + i } }))
				data.refs.byTermId[opts.terms[0].$id].alerts = ['fake alert']
				return data
			}
			await toggleSampleRows(tk, true)
			test.ok(
				tk.glider.select('[data-testid="sjpp-mds3tk-samplerows-image"]').node(),
				'shows an image, for more rows than can be hovered over'
			)
			test.equal(
				tk.leftlabels.doms.samples.text(),
				'900 samples',
				'samples label has the number of samples of the rows'
			)
			test.equal(tk.leftlabels.doms.variants.attr('fill'), 'red', 'variants label indicates the alert of the rows')

			tk.leftlabels.doms.variants.node().dispatchEvent(new Event('click'))
			test.equal(
				tk.menutip.d.select('[data-testid="sjpp-mds3tk-variantalerts"]').text(),
				'fake alert',
				'the alert is in the menu'
			)
			test.ok(
				tk.menutip.d.select('[data-testid="sjpp-mds3tk-samplerows-imagemsg"]').node(),
				'the menu tells why there is no detail on hovering'
			)

			await toggleSampleRows(tk, false)
			test.equal(tk.leftlabels.doms.variants.attr('fill'), 'black', 'no alert in the other mode')
			if (test._ok) {
				holder.remove()
				tk.menutip.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - one row per sample, failed request', test => {
	test.timeoutAfter(30000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		try {
			tk.mds.termdb.vocabApi.getAnnotatedSampleData = async () => {
				throw 'fake failure'
			}
			await toggleSampleRows(tk, true)
			test.ok(holder.textContent.includes('fake failure'), 'error is shown')

			await toggleSampleRows(tk, false)
			test.notOk(holder.textContent.includes('fake failure'), 'error is gone after leaving the mode')
			test.ok(tk.skewer.g.selectAll('.sja_aa_disckick').size() > 0, 'and lollipops are shown')
			if (test._ok) holder.remove()
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - one row per sample, no sample in view', test => {
	test.timeoutAfter(30000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		try {
			const { vocabApi } = tk.mds.termdb
			const getData = vocabApi.getAnnotatedSampleData.bind(vocabApi)
			vocabApi.getAnnotatedSampleData = async opts => ({ ...(await getData(opts)), samples: {} })
			await toggleSampleRows(tk, true)
			test.equal(tk.leftlabels.doms.samples.text(), 'No samples', 'the samples label tells that there are none')
			await toggleSampleRows(tk, false)
			test.equal(tk.mode, 'byDatatype', 'and its menu still allows to leave the mode')
			test.ok(tk.skewer.g.selectAll('.sja_aa_disckick').size() > 0, 'lollipops are shown again')
			if (test._ok) {
				holder.remove()
				tk.menutip.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

tape('Official - one row per sample, columns', test => {
	test.timeoutAfter(60000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		block: 1,
		nobox: 1,
		position: 'chr17:7660000-7690000',
		nativetracks: 'RefGene',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk, block) {
		delete tk.callbackOnRender
		const getLabels = () =>
			tk.gright
				.selectAll('[data-testid="sjpp-mds3tk-samplecolumn-label"]')
				.nodes()
				.map(n => n.querySelector('title').textContent)
		const countMarks = () => tk.gright.selectAll('[data-testid="sjpp-mds3tk-samplecolumn-mark"]').size()
		const click = testid =>
			tk.menutip.d.select(`[data-testid="sjpp-mds3tk-${testid}"]`).node().dispatchEvent(new Event('click'))
		try {
			const width = block.rightheadw
			await toggleSampleRows(tk, true)
			test.equal(getLabels().length, 1, 'has one column by default')
			test.ok(getLabels()[0].startsWith('TP53'), 'which is the expression of the gene in view')
			const rowCount = tk.sampleRows.data.rows.length
			test.ok(countMarks() > 0 && countMarks() <= rowCount, 'with a bar for samples in the rows')
			test.equal(tk.sampleColumns, undefined, 'the default is not a choice of the user')

			const term = await tk.mds.termdb.vocabApi.getterm('diaggrp')
			tk.sampleColumns = [
				{ kind: 'autoGene' },
				{ kind: 'term', tw: { id: term.id, q: { type: 'values' } } },
				{ kind: 'term', tw: { term: { type: 'geneExpression', gene: 'NOTAGENE' }, q: { mode: 'continuous' } } }
			]
			await tk.load()
			test.equal(getLabels().length, 3, 'has a column for each of tk.sampleColumns[]')
			test.equal(getLabels()[1], term.name, 'named by the term')
			test.ok(
				tk.gright.select('[data-testid="sjpp-mds3tk-samplecolumn-message"]').text().startsWith('No data'),
				'a term without data says so'
			)
			test.ok(block.rightheadw > width, 'the block has more space on the right')
			test.equal(tk.duplicateTk().sampleColumns.length, 3, 'duplicateTk() copies the columns')

			tk.sampleColumns = undefined
			await tk.load()
			const getNames = () => tk.sampleRows.data.rows.map(r => r.sampleName)
			const getWidths = () =>
				tk.gright
					.selectAll('[data-testid="sjpp-mds3tk-samplecolumn-mark"]')
					.nodes()
					.map(n => Number(n.getAttribute('width')))
			const names = getNames()
			for (const [sort, sign] of [
				['descending', -1],
				['ascending', 1]
			]) {
				tk.gright.select('[data-testid="sjpp-mds3tk-samplecolumn-label"]').node().dispatchEvent(new Event('click'))
				click('samplecolumn-sort-' + sort)
				await tk.load()
				const widths = getWidths()
				test.deepEqual(
					widths,
					[...widths].sort((a, b) => sign * (a - b)),
					`rows are in ${sort} order of the column`
				)
				test.deepEqual([...getNames()].sort(), [...names].sort(), 'and are of the same samples')
			}
			test.deepEqual(tk.duplicateTk().sampleColumns, [{ kind: 'autoGene', sort: 'ascending' }], 'sort is copied')
			tk.gright.select('[data-testid="sjpp-mds3tk-samplecolumn-label"]').node().dispatchEvent(new Event('click'))
			click('samplecolumn-sort-none')
			await tk.load()
			test.deepEqual(getNames(), names, 'rows are in the original order when not sorted')

			await testColumnWidth(tk, test)

			tk.gright.select('[data-testid="sjpp-mds3tk-samplecolumn-label"]').node().dispatchEvent(new Event('click'))
			click('samplecolumn-removecolumn')
			await tk.load()
			test.deepEqual([tk.sampleColumns, getLabels()], [[], []], 'the default column can be removed')

			tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
			click('samplecolumn-addautogene')
			await tk.load()
			test.equal(getLabels().length, 1, 'and added back from the menu of the samples label')

			await toggleSampleRows(tk, false)
			test.equal(getLabels().length, 0, 'columns are not shown in another mode')
			test.equal(block.rightheadw, width, 'and the block has the same width as before')
			if (test._ok) {
				holder.remove()
				for (const menu of [tk.menutip, tk.hovertip]) menu.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

/* a column of a term keeps one bar width for each mode */
async function testColumnWidth(tk, test) {
	// getTip: the menu of a term is made on the first click
	const getInput = async getTip => {
		tk.gright.select('[data-testid="sjpp-mds3tk-samplecolumn-label"]').node().dispatchEvent(new Event('click'))
		return await detectOne({ elem: getTip().dnode, selector: '[data-testid="sjpp-mds3tk-samplecolumn-width"]' })
	}
	const getWidth = () =>
		Number(tk.gright.select('[data-testid="sjpp-mds3tk-samplecolumn-cover"]').node().getAttribute('width'))
	const setWidth = async (input, value) => {
		input.value = value
		input.dispatchEvent(new Event('change'))
		await tk.load()
	}
	const original = tk.sampleColumns
	const geneInput = await getInput(() => tk.menutip)
	test.equal(geneInput.value, '80', 'menu of the gene in view shows the default bar width')
	await setWidth(geneInput, '120')
	test.equal(getWidth(), 120, 'which can be changed')
	test.equal(tk.menutip.d.style('display'), 'block', 'and the menu stays open')
	await setWidth(geneInput, '1')
	test.deepEqual([geneInput.value, getWidth()], ['20', 20], 'a width that is too small is changed to the minimum')
	await setWidth(geneInput, '')
	test.deepEqual([geneInput.value, getWidth()], ['80', 80], 'the default is used when it is blank')
	tk.menutip.hide()

	const setMode = async mode => {
		const widths = tk.sampleColumns[0].widths
		tk.sampleColumns = [{ kind: 'term', tw: { id: 'agedx', q: { mode } }, ...(widths && { widths }) }]
		await tk.load()
	}
	tk.sampleColumns = [{ kind: 'autoGene' }]
	await setMode('continuous')
	const termInput = await getInput(() => tk.columnPill.tip)
	const menu = tk.columnPill.tip.dnode
	test.ok(menu.firstChild.contains(termInput), 'the input is at the top of the menu of a term')
	await setWidth(termInput, '100')
	const option = [...menu.querySelectorAll('.sja_menuoption')].find(n => n.textContent == 'Sort samples, high to low')
	option.click()
	await tk.load()
	const { sort, widths } = tk.sampleColumns[0]
	test.deepEqual([sort, widths], ['descending', { continuous: 100 }], 'other options work after changing the width')

	await setMode('discrete')
	test.equal(getWidth(), 14, 'the other mode has its own default')
	await setWidth(await getInput(() => tk.columnPill.tip), '30')
	test.equal(getWidth(), 30, 'and its own width')
	test.deepEqual(tk.duplicateTk().sampleColumns[0].widths, { continuous: 100, discrete: 30 }, 'both are copied')
	tk.columnPill.tip.hide()
	await setMode('continuous')
	test.equal(getWidth(), 100, 'the width of a mode is used again on going back to it')

	tk.sampleColumns = original
	await tk.load()
}

tape('Official - one row per sample, groups', test => {
	test.timeoutAfter(60000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', dslabel: 'TermdbTest', callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		delete tk.callbackOnRender
		const getTexts = (g, testid) =>
			g
				.selectAll(`[data-testid="sjpp-mds3tk-${testid}"]`)
				.nodes()
				.map(n => n.firstChild.textContent)
		const getGroups = () => getTexts(tk.gleft, 'samplegroup-label')
		const getColumns = () => getTexts(tk.gright, 'samplecolumn-label')
		try {
			// as if defined by the dataset
			tk.mds.termdbConfig.mds3tkBySample = {
				divideBy: { id: 'diaggrp', q: { mode: 'discrete' } },
				columns: [{ id: 'sex', q: { mode: 'discrete' } }]
			}
			await toggleSampleRows(tk, true)
			const { rows } = tk.sampleRows.data
			test.ok(getGroups().length > 1, 'rows are divided by the term of the dataset')
			const counts = getGroups().map(t => Number(t.match(/\((\d+)\)$/)[1]))
			test.equal(
				counts.reduce((a, b) => a + b, 0),
				rows.length,
				'each row is in one group'
			)
			tk.gleft.select('[data-testid="sjpp-mds3tk-samplegroup-label"]').node().dispatchEvent(new Event('mouseover'))
			test.match(
				tk.hovertip.dnode.textContent,
				/\d+ of \d+ assayed \([\d.]+%\)/,
				'hovering over a group shows the percent of assayed samples that are mutated'
			)
			tk.hovertip.hide()
			test.equal(getColumns().length, 2, 'has the column of the dataset next to that of the gene')
			test.equal(getColumns()[0], 'TP53 rank', 'which shows ranks')
			test.equal(tk.duplicateTk().sampleDivideBy, undefined, 'the default is not a choice of the user')
			test.ok(
				tk.leftlabels.maxwidth + tk.sampleRows.labelWidth <= tk.leftLabelMaxwidth,
				'there is space for the labels of the track next to those of the groups'
			)

			tk.sampleDivideBy = { kind: 'term', tw: { id: 'agedx', q: { mode: 'continuous' } } }
			await tk.load()
			test.equal(getGroups().length, 0, 'a term without groups does not divide the rows')
			test.equal(tk.sampleRows.data.rows.length, rows.length, 'which are still shown')
			test.equal(tk.leftlabels.doms.variants.attr('fill'), 'red', 'and the variants label indicates this')

			tk.sampleDivideBy = undefined
			await tk.load()
			tk.gleft.select('[data-testid="sjpp-mds3tk-samplegroup-label"]').node().dispatchEvent(new Event('click'))
			await whenVisible(tk.divideByPill.tip.dnode)
			const option = [...tk.divideByPill.tip.dnode.querySelectorAll('.sja_menuoption')].find(
				n => n.textContent == 'Remove'
			)
			const rendered = new Promise(resolve => (tk.callbackOnRender = resolve))
			option.click()
			await rendered
			delete tk.callbackOnRender
			test.deepEqual(tk.sampleDivideBy, { kind: 'none' }, 'the default can be removed from the menu of a group')
			test.equal(getGroups().length, 0, 'rows are not divided then')
			test.notEqual(getColumns()[0], 'TP53 rank', 'and the gene has expression values')
			test.deepEqual(tk.duplicateTk().sampleDivideBy, { kind: 'none' }, 'duplicateTk() copies that it is removed')

			// the pill in the menu of the samples label
			const showPill = async () => {
				tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
				return await detectOne({ elem: tk.menutip.dnode, selector: '[data-testid="sjpp-mds3tk-divideby"]' })
			}
			const isShown = elem => elem?.getClientRects().length > 0
			const noTerm = await showPill()
			await detectOne({ elem: noTerm, selector: '.add_term_btn' })
			test.ok(isShown(noTerm.querySelector('.add_term_btn')), 'the pill prompts for a term when there is none')

			tk.sampleDivideBy = undefined
			await tk.load()
			const withTerm = await showPill()
			const pill = await detectOne({ elem: withTerm, selector: '.ts_pill' })
			test.ok(isShown(pill), 'the pill shows the term in use')
			test.notOk(isShown(withTerm.querySelector('.add_term_btn')), 'without the prompt')
			pill.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
			pill.dispatchEvent(new MouseEvent('click', { bubbles: true }))
			const pillTip = [...document.querySelectorAll('.sja_menu_div')].find(
				n => n.parent_menu == tk.menutip.dnode && isShown(n)
			)
			const removeOption = [...pillTip.querySelectorAll('.sja_menuoption')].find(n => n.textContent == 'Remove')
			removeOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
			test.ok(isShown(tk.menutip.dnode), 'the menu stays open while using that of the pill')
			const removed = new Promise(resolve => (tk.callbackOnRender = resolve))
			removeOption.click()
			await removed
			delete tk.callbackOnRender
			test.deepEqual(tk.sampleDivideBy, { kind: 'none' }, 'the term is removed from the pill')
			test.notOk(isShown(tk.menutip.dnode) || isShown(pillTip), 'and the menus are closed')
			if (test._ok) {
				holder.remove()
				tk.divideByMenuPill.destroy()
				for (const menu of [tk.menutip, tk.hovertip, tk.divideByPill.tip]) menu.d.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
})

/* check or uncheck "One row per sample" in the menu of the samples label, and wait for the track to render */
async function toggleSampleRows(tk, checked) {
	tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
	const checkbox = await detectOne({
		elem: tk.menutip.dnode,
		selector: '[data-testid="sjpp-mds3tk-samplerows-checkbox"]'
	})
	if (checkbox.checked == checked) throw 'the checkbox is not as expected'
	const rendered = new Promise(resolve => {
		tk.callbackOnRender = resolve
	})
	checkbox.click()
	await rendered
	delete tk.callbackOnRender
}

tape('Incorrect dslabel', test => {
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'tp53',
		tracks: [{ type: 'mds3', dslabel: 'blah', callbackOnRender }]
	})
	function callbackOnRender(tk, bb) {
		// Confirm mds3 track sent to block instance but not rendering
		test.ok(tk.uninitialized == true, 'Should not render mds3 track and not throw')
		// Confirm error message appears
		const errorDivFound = tk.gmiddle
			.selectAll('text')
			.nodes()
			.find(i => i.textContent == 'Error: invalid dslabel')
		test.ok(errorDivFound, 'Should display invalid dslabel error')
		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Custom ssm only, no sample', test => {
	test.timeoutAfter(2000)
	const holder = getHolder()

	const gene = 'TP53',
		tkname = 'TP53 hg38-test',
		custom_variants = [
			{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1, info: { Acmg: 'P' } },
			{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1, info: { Acmg: 'LP' } },
			{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'M', dt: 1, info: { Acmg: 'P' } }
			// { chr: 'chr17', pos: 7675052, mname: 'point 4', class: 'E', dt: 1 },
			// { chr: 'chr17', pos: 7674858, mname: 'point 5', class: 'E', dt: 1 },
			// { chr: 'chr17', pos: 7674180, mname: 'point 6', class: 'F', dt: 1 },
			// { chr: 'chr17', pos: 7673700, mname: 'point 7', class: 'F', dt: 1 },
			// { chr: 'chr17', pos: 7673534, mname: 'point 8', class: 'I', dt: 1 }
		]

	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene,
		tracks: [
			{
				type: 'mds3',
				name: tkname,
				custom_variants,
				callbackOnRender
			}
		]
	})
	async function callbackOnRender(tk, bb) {
		// Test mds3 is a track object and bb is block object
		test.equal(bb.usegm.name, gene, `Should render block.usegm.name = ${gene}`)
		test.equal(bb.tklst.length, 2, 'Should have two tracks')
		test.equal(tk.skewer.rawmlst.length, custom_variants.length, 'Should load all custom data points')

		const classes2Check = new Set() //for legend testing below
		for (const variant of custom_variants) {
			classes2Check.add(variant.class)
			// test all custom variant entries successfully passed to block instance
			const variantFound = tk.custom_variants.find(i => i.mname == variant.mname)
			test.ok(variantFound, `Should render data point for ${variant.mname}`)
		}

		// left labels
		test.ok(tk.leftlabels.doms.variants, 'Should render tk.leftlabels.doms.variants')
		await testVariantLeftLabel(test, tk, bb)
		test.notOk(tk.leftlabels.doms.filterObj, 'Should NOT render tk.leftlabels.doms.filterObj')
		test.notOk(tk.leftlabels.doms.close, 'Should NOT render tk.leftlabels.doms.close')

		testLegend(test, tk)
		await findSingletonMutationTestClick(test, tk)

		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Custom variants, missing or invalid mclass', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', dt: 1 }, //Missing class
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'xyz', dt: 1 } //Invalid class
	]

	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [
			{
				type: 'mds3',
				name: 'Missing or invalid class assignments',
				custom_variants,
				callbackOnRender
			}
		]
	})

	function callbackOnRender(tk, bb) {
		test.equal(
			tk.custom_variants.length,
			custom_variants.length,
			`Should render total # of custom variants = ${custom_variants.length}`
		)
		for (const variant of custom_variants) {
			const variantFound = tk.custom_variants.find(i => i.mname == variant.mname)
			test.ok(variantFound, `Should render data point for ${variant.mname}`)
			test.equal(variantFound.class, 'X', 'class="X" is assigned for missing or invalid class')
		}

		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Custom variants WITH samples (allows some to be without)', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		// first variant must have sample, as will click on it to check if sample is showing in itemtip
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1, sample: 'sample 2' },
		// 2nd variant has no sample and should be allowed
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1 },
		{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'F', dt: 1, sample: 'sample 1' }
	]

	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'TP53',
		tracks: [{ type: 'mds3', name: 'Test, with sample name', custom_variants, callbackOnRender }]
	})

	async function callbackOnRender(tk) {
		test.ok(tk.leftlabels.doms.samples, 'tk.leftlabels.doms.samples is set')
		const variantNum = new Set()
		for (const variant of custom_variants) {
			//Test all custom variant entries successfully passed to block instance
			const variantFound = tk.custom_variants.find(i => i.mname == variant.mname)
			test.ok(variantFound, `Should render data point at ${variant.chr}-${variant.pos} for ${variant.mname}`)

			variantNum.add(variant.mname)

			//Test number of samples passed to block
			if (variant.samples) {
				test.equal(
					variantFound.samples.length,
					variant.samples.length,
					`Should render # of sample(s) = ${variant.samples.length} for variant = ${variant.mname}`
				)
			}
		}
		//Confirm number of custom variants matches in block instance
		test.equal(
			tk.custom_variants.length,
			variantNum.size,
			`Should render total # of custom variants = ${variantNum.size}`
		)

		await findSingletonMutationTestClick(test, tk)

		// get the first skewer disc
		const firstDisc = tk.skewer.g.selectAll('.sja_aa_disckick').nodes()[0]
		// click the disc, trigger itemtip to display variant and single sample info
		firstDisc.dispatchEvent(new Event('click'))
		await whenVisible(tk.itemtip.d)
		test.pass('Should show itemtip after clicking first skewer disc')

		// check if sample name is printed in the itemtip
		const span = await detectOne({ elem: tk.itemtip.dnode, selector: '.pp_mds3_singleSampleNameSpan' })
		test.ok(span, 'itemtip has <span class=pp_mds3_singleSampleNameSpan>')
		test.equal(
			span.innerHTML,
			firstDisc.__data__.mlst[0].samples[0].sample_id,
			'itemtip has correct single-sample name'
		)

		tk.itemtip.dnode.remove() //Remove so the tip does not persist into other tests
		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Custom data with samples and sample selection', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', pos: 7670699, mname: 'R337H', class: 'M', dt: 1, ref: 'G', alt: 'C', sample: 's1' },
		{
			gene1: 'AKT1',
			chr1: 'chr14',
			pos1: 104776000,
			strand1: '-',
			gene2: 'TP53',
			chr2: 'chr17',
			pos2: 7670500,
			strand2: '-',
			dt: 2,
			class: 'Fuserna',
			sample: 's2'
		},

		{
			gene1: 'TP53',
			chr2: 'chr17',
			pos2: 7674000,
			strand2: '-',
			gene2: 'AKT1',
			chr1: 'chr14',
			pos1: 104792000,
			strand1: '-',
			dt: 5,
			class: 'SV',
			sample: 's3'
		}
	]
	const sampleAnnotation = {
		terms: [{ id: 'diagnosis', type: 'categorical' }],
		annotations: { s1: { diagnosis: 'AA' }, s2: { diagnosis: 'BB' }, s3: { diagnosis: 'AA' } }
	}

	const buttonText = 'Custom Text'

	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [
			{
				type: 'mds3',
				name: 'Custom data',
				custom_variants,
				sampleAnnotation,
				callbackOnRender,
				allow2selectSamples: {
					// cannot test this function! frontend vocab lacks a method
					buttonText, // hardcoded text should show in selection button
					callback: () => {}
				}
			}
		]
	})
	async function callbackOnRender(tk) {
		testLegend(test, tk)
		await findSingletonMutationTestClick(test, tk)
		test.equal(
			tk.skewer.selection._groups[0].length,
			custom_variants.length,
			`Should render ${custom_variants.length} skewers`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}
		{
			//Test sample label left of track
			const sampleLabel = tk.leftlabels.doms.samples
			test.ok(sampleLabel, '"Samples" leftlabel should be displayed')
			test.equal(
				sampleLabel.node().innerHTML,
				`${custom_variants.length} samples`,
				`Sample leftlabel should print "${custom_variants.length} samples"`
			)

			sampleLabel.node().dispatchEvent(new Event('click'))

			//Test list menu option available
			const listOpt = await detectOne({
				elem: tk.menutip.dnode,
				selector: '.sja_menuoption'
			})
			test.equal(
				listOpt.innerHTML,
				`List ${custom_variants.length} samples`,
				`First menu option should be named "List ${custom_variants.length} samples"`
			)

			// table.js should render a <button> with given text
			const tableBtn = await detectGte({
				elem: tk.menutip.dnode,
				selector: 'button',
				trigger() {
					listOpt.dispatchEvent(new Event('click'))
				}
			})

			test.ok(
				tableBtn[0] && tableBtn[0].innerText == buttonText,
				`Sample table should contain a <button> with custom text`
			)
		}

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})

tape('Custom cnv, numeric, no sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp', value: 1 },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_loss', value: -1 },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss', value: -0.5 }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants, callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.length,
			`All ${custom_variants.length} segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} CNVs`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}
		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})
tape('Custom cnv, categorical, no sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_loss' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants, callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.length,
			`All ${custom_variants.length} segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} CNVs`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}
		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})
tape('Custom ITD no sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()
	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 6, class: 'ITD' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants, callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.length,
			`All ${custom_variants.length} segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} ITDs`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}
		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})
tape('Custom cnv numerical and ITD, no sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp', value: 1 },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_loss', value: -1 },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss', value: -0.5 },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 6, class: 'ITD' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants, callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.length,
			`All ${custom_variants.length} segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}
		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})

tape('Custom cnv numerical and ssm, no sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp', value: 1 },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_loss', value: -1 },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss', value: -0.5 },
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1 },
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1 },
		{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'M', dt: 1 }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', name: 'Custom data', custom_variants, callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.filter(i => i.dt == 4).length,
			`All cnv segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}
		testLegend(test, tk)
		await findSingletonMutationTestClick(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})

tape('Custom cnv numerical and ssm, WITH sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp', value: 1, sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_loss', value: -1, sample: 's2' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss', value: -0.5, sample: 's3' },
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1, sample: 's3' },
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1, sample: 's4' },
		{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'M', dt: 1, sample: 's1' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants: structuredClone(custom_variants), callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.filter(i => i.dt == 4).length,
			`All cnv segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}

		{
			// Test sample leftlabel
			const lab = tk.leftlabels.doms.samples
			test.ok(lab, '"Samples" leftlabel should be displayed')

			const set = new Set(custom_variants.map(i => i.sample))
			test.equal(lab.node().innerHTML, `${set.size} samples`, `Samples leftlabel should print "${set.size} samples"`)
		}

		testLegend(test, tk)
		await findSingletonMutationTestClick(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})

tape('Custom cnv category and ssm and ITD with sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp', sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amplification', sample: 's2' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss', sample: 's3' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_homozygous_deletion', sample: 's4' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD', sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 6, class: 'ITD', sample: 's3' },
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1, sample: 's3' },
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1, sample: 's4' },
		{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'M', dt: 1, sample: 's1' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants: structuredClone(custom_variants), callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.filter(i => i.dt == 4 || i.dt == 6).length,
			`All cnv segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}

		{
			// Test sample leftlabel
			const lab = tk.leftlabels.doms.samples
			test.ok(lab, '"Samples" leftlabel should be displayed')

			const set = new Set(custom_variants.map(i => i.sample))
			test.equal(lab.node().innerHTML, `${set.size} samples`, `Samples leftlabel should print "${set.size} samples"`)
		}

		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})
tape('Custom ssm and ITD with sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD', sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 6, class: 'ITD', sample: 's3' },
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1, sample: 's3' },
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1, sample: 's4' },
		{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'M', dt: 1, sample: 's1' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants: structuredClone(custom_variants), callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.filter(i => i.dt == 6).length,
			`All ITD segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}

		{
			// Test sample leftlabel
			const lab = tk.leftlabels.doms.samples
			test.ok(lab, '"Samples" leftlabel should be displayed')

			const set = new Set(custom_variants.map(i => i.sample))
			test.equal(lab.node().innerHTML, `${set.size} samples`, `Samples leftlabel should print "${set.size} samples"`)
		}

		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})
tape('Custom ITD with sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD', sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 6, class: 'ITD', sample: 's3' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants: structuredClone(custom_variants), callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.filter(i => i.dt == 6).length,
			`All cnv segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} ITDs`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}

		{
			// Test sample leftlabel
			const lab = tk.leftlabels.doms.samples
			test.ok(lab, '"Samples" leftlabel should be displayed')

			const set = new Set(custom_variants.map(i => i.sample))
			test.equal(lab.node().innerHTML, `${set.size} samples`, `Samples leftlabel should print "${set.size} samples"`)
		}

		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})
tape('Custom cnv category and ssm with sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp', sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amplification', sample: 's2' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss', sample: 's3' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_homozygous_deletion', sample: 's4' },
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1, sample: 's3' },
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1, sample: 's4' },
		{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'M', dt: 1, sample: 's1' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants: structuredClone(custom_variants), callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.filter(i => i.dt == 4).length,
			`All cnv segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}

		{
			// Test sample leftlabel
			const lab = tk.leftlabels.doms.samples
			test.ok(lab, '"Samples" leftlabel should be displayed')

			const set = new Set(custom_variants.map(i => i.sample))
			test.equal(lab.node().innerHTML, `${set.size} samples`, `Samples leftlabel should print "${set.size} samples"`)
		}

		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})
tape('Custom cnv numeric and ssm and ITD with sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amp', value: 2, sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 4, class: 'CNV_amplification', value: 4, sample: 's2' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_loss', value: -1, sample: 's3' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 4, class: 'CNV_homozygous_deletion', value: -2, sample: 's4' },
		{ chr: 'chr17', start: 7670699, stop: 7674000, dt: 6, class: 'ITD', sample: 's1' },
		{ chr: 'chr17', start: 7670699, stop: 7676000, dt: 6, class: 'ITD', sample: 's3' },
		{ chr: 'chr17', pos: 7675993, mname: 'point 1', class: 'M', dt: 1, sample: 's3' },
		{ chr: 'chr17', pos: 7676520, mname: 'point 2', class: 'M', dt: 1, sample: 's4' },
		{ chr: 'chr17', pos: 7676381, mname: 'point 3', class: 'M', dt: 1, sample: 's1' }
	]
	runproteinpaint({
		holder,
		parseurl: true,
		nobox: true,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [{ type: 'mds3', custom_variants: structuredClone(custom_variants), callbackOnRender }]
	})
	async function callbackOnRender(tk) {
		test.equal(
			tk.cnv.g.selectAll('rect')._groups[0].length,
			custom_variants.filter(i => i.dt == 4 || i.dt == 6).length,
			`All cnv segments should be rendered`
		)

		{
			//Test variant label left of track
			const lab = tk.leftlabels.doms.variants
			test.ok(lab, '"Variants" leftlabel should be displayed')
			test.equal(
				lab.node().innerHTML,
				`${custom_variants.length} variants`,
				`Variant leftlabel should print "${custom_variants.length} variants"`
			)
		}

		{
			// Test sample leftlabel
			const lab = tk.leftlabels.doms.samples
			test.ok(lab, '"Samples" leftlabel should be displayed')

			const set = new Set(custom_variants.map(i => i.sample))
			test.equal(lab.node().innerHTML, `${set.size} samples`, `Samples leftlabel should print "${set.size} samples"`)
		}

		testLegend(test, tk)

		if (test._ok) {
			tk.menutip.d.remove()
			holder.remove()
		}
		test.end()
	}
})

tape('skewerMode with improper setting and should not break', test => {
	const holder = getHolder()

	const custom_variants = [
		{ chr: 'chr17', pos: 7676228, mname: 'P75', class: 'M', dt: 1, lpv: 1, value2: 4 },
		{ chr: 'chr17', pos: 7675208, mname: 'T73', class: 'M', dt: 1, lpv: 2, value2: 5 },
		{ chr: 'chr17', pos: 7674922, mname: 'WTPinsP75', class: 'I', dt: 1, lpv: 3, value2: 6 },
		{ chr: 'chr17', pos: 7674225, mname: 'data point', class: 'I', dt: 1 }
	]

	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [
			{
				type: 'mds3',
				// type=skewer is supplied instead of type=numeric
				skewerModes: [{ type: 'skewer', byAttribute: 'lpv', label: '-log10(p-value)', inuse: true, axisheight: 100 }],
				name: 'AA sites with numbers',
				custom_variants,
				axisSetting: { auto: 1 },
				callbackOnRender
			}
		]
	})

	async function callbackOnRender(tk, bb) {
		await testVariantLeftLabel(test, tk, bb)
		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Numeric mode custom dataset, with mode change', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()

	const skewerModes = [
		{ type: 'numeric', byAttribute: 'lpv', label: '-log10(p-value)', inuse: true, axisheight: 100 },
		{ type: 'numeric', byAttribute: 'value2', label: 'other numbers', axisheight: 200 }
	]

	const custom_variants = [
		{ chr: 'chr17', pos: 7676228, mname: 'P75', class: 'M', dt: 1, lpv: 1, value2: 4 },
		{ chr: 'chr17', pos: 7675208, mname: 'T73', class: 'M', dt: 1, lpv: 2, value2: 5 },
		{ chr: 'chr17', pos: 7674922, mname: 'WTPinsP75', class: 'I', dt: 1, lpv: 3, value2: 6 },
		{ chr: 'chr17', pos: 7674225, mname: 'data point', class: 'I', dt: 1 }
	]

	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [
			{
				type: 'mds3',
				skewerModes,
				name: 'AA sites with numbers',
				custom_variants,
				axisSetting: { auto: 1 },
				callbackOnRender
			}
		]
	})

	// TODO all data points should be rendered in svg

	async function callbackOnRender(tk, bb) {
		await testVariantLeftLabel(test, tk, bb)

		// verify that all custom data points are present in tk
		for (const m of custom_variants) {
			const m2 = tk.skewer.rawmlst.find(i => i.mname == m.mname)
			test.ok(m2, `custom variant "${m.mname}" exists in tk`)
		}

		// tricky: tk.skewer.viewModes[] is the same array as skewerModes[] (by pointer)
		// thus no need to test that all elements in skewerModes are present in tk.skewer.viewModes
		// also a new element has been auto added to the array
		// [0] pvalue, [1] other number, [2] skewer (not numeric)

		// get the numericmode axis label
		const n = tk.g.select('.sjpp-mds3-nm-axislabel')
		test.equal(
			tk.skewer.viewModes.find(i => i.inuse).label,
			n.text(),
			`numericmode axis label "${n.text()}" matches with view mode obj`
		)

		// switch to a new numeric mode
		// quick fix: assume the 2nd mode is not in use yet
		tk.skewer.viewModes[0].inuse = false
		tk.skewer.viewModes[1].inuse = true

		testLegend(test, tk)

		tk.callbackOnRender = changeNM_autoScale
		tk.load()
	}

	function changeNM_autoScale(tk, bb) {
		const nm = tk.skewer.viewModes.find(i => i.inuse)
		const n = tk.g.select('.sjpp-mds3-nm-axislabel')
		test.equal(
			nm.label,
			n.text(),
			`numericmode axis label "${n.text()}" matches with view mode obj after switching mode`
		)
		test.equal(nm.minvalue, 4, '(auto) min=4')
		test.equal(nm.maxvalue, 6, '(auto) max=6')

		// change axis to fixed, and rerender
		nm.axisSetting = { fixed: { min: 0.5, max: 2.5 } }
		tk.callbackOnRender = changeNM_fixedScale
		tk.load()
	}

	function changeNM_fixedScale(tk, bb) {
		const nm = tk.skewer.viewModes.find(i => i.inuse)
		test.equal(nm.minvalue, 0.5, '(fixed) min=0.5')
		test.equal(nm.maxvalue, 2.5, '(fixed) max=2.5')
		if (test._ok) holder.remove()
		test.end()
	}
})

tape('Custom bcf with sample', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		tracks: [
			{
				type: 'mds3',
				name: 'custom bcf',
				// a copy of the bcf file of TermdbTest, in the folder of the track files that a test requests by path
				bcf: { file: 'files/hg38/customTracks/custom.bcf.gz' },
				callbackOnRender
			}
		]
	})

	async function callbackOnRender(tk, bb) {
		await testVariantLeftLabel(test, tk, bb)

		// todo click a skewer to show samples

		tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
		await whenVisible(tk.menutip.d, 10000)
		const div = await detectOne({ elem: tk.menutip.dnode, selector: '[data-testid="sjpp-mds3tk-list-samples-option"]' })
		test.ok(div, '"List 5 sample" option found')
		div.dispatchEvent(new Event('click'))
		const table = await detectOne({ elem: tk.menutip.dnode, selector: '[data-testid="sjpp-mds3tk-sampletable"]' })
		test.ok(table, 'sample table shown')
		tk.menutip.d.remove()

		testLegend(test, tk)

		if (test._ok) holder.remove()
		test.end()
	}
})

// this test is not specific for mds3 tk. maybe moved to a "block integration test" later
tape('Custom protein domain', test => {
	test.timeoutAfter(3000)
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome: 'hg38-test',
		gene: 'NM_000546',
		geneDomains: { NM_000546: [{ start: 10, stop: 20, name: 'xx', color: 'red' }] },
		onloadalltk_always
	})
	function onloadalltk_always(bb) {
		delete bb.onloadalltk_always
		const domain = bb.usegm.pdomains.find(i => i.name == 'xx')
		test.ok(domain, 'custom domain added')
		test.equal(domain.color, 'red', 'custom color is kept')
		if (test._ok) holder.remove()
		test.end()
	}
})

/*************************
 reusable helper functions
**************************/

//function testLegend_format(test, tk) {}
