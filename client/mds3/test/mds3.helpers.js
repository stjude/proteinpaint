import * as d3s from 'd3-selection'
import { detectOne, detectZero, detectGte, whenVisible, detectLst, sleep } from '../../test/test.helpers'
import { runproteinpaint } from '../../test/front.helpers.js'
import { unannotatedKey } from '../legend.js'
import { dtsnvindel, mclass } from '#shared/common.js'

/*
helpers shared by mds3.integration.spec.js and mds3.spec.js;
kept in a module without tests, so that importing them does not also register the integration tests
*/

export async function testMclassFiltering(test, tk, bb, holder) {
	const allMcount = tk.skewer.rawmlst.length
	test.ok(
		tk.skewer.rawmlst.find(m => m.class == 'M'),
		'has class=M before filtering'
	)
	tk.legend.mclass.hiddenvalues.add('M')
	// must delete this to not to trigger the same function on rerendering
	delete tk.callbackOnRender
	bb.onloadalltk_always = () => {
		test.ok(allMcount > tk.skewer.rawmlst.length, 'fewer mutations left after filtering by mclass')
		test.notOk(
			tk.skewer.rawmlst.find(m => m.class == 'M'),
			'no longer has class=M after filtering'
		)
		if (test._ok) holder.remove()
		test.end()
	}
	await tk.load()
}

export async function testSampleSummary2subtrack(genome, gene, dslabel, test) {
	const holder = getHolder()
	runproteinpaint({
		holder,
		noheader: true,
		genome,
		gene,
		tracks: [{ type: 'mds3', dslabel, callbackOnRender }]
	})

	async function callbackOnRender(tk, bb) {
		// click on "xx samples" left label, to open sample summary panel
		tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
		await whenVisible(tk.menutip.d, 10000)

		const div = await detectOne({ elem: tk.menutip.d.node(), selector: '[data-testid="sjpp-mds3tk-samplesummarydiv"]' })
		test.ok(div, 'Sample summary table rendered in menutip')

		/* skipped as callbackOnRender() is now also triggered by subtk
		for (const tw of tk.mds.termdbConfig.variant2samples.twLst) {
			// each tw should show up in div as a tab
			const twDiv = tk.menutip.d
				.selectAll('div')
				.nodes()
				.find(e => e.innerText.startsWith(tw.term.name))
			// the found div is <div>TW.name <span></span></div>, thus must use startsWith
			test.ok(twDiv, 'Should display tab for ' + tw.term.name)
		}*/

		// find one of the clickable label for a category
		// attach this callback on bb (block instance) to be triggered when the subtrack is loaded
		bb.onloadalltk_always = async () => {
			test.equal(
				bb.tklst.length,
				3,
				'now bb has 3 tracks after clicking a category from mds3 tk sample summaries table'
			)

			const subtk = bb.tklst[2] // mds3 sub-track object created off main one (tk)

			test.equal(tk.subtk, undefined, '.subtk is not set on main tk')
			test.equal(subtk.subtk, true, '.subtk=true is set on subtk')

			test.equal(subtk.type, 'mds3', '3rd track type is mds3 (subtrack launched from main track)')

			test.ok(
				Number(tk.leftlabels.doms.variants.text().split(' ')[0]) >
					Number(subtk.leftlabels.doms.variants.text().split(' ')[0]),
				'subtrack has fewer number of mutations than main track'
			)
			test.ok(
				Number(tk.leftlabels.doms.samples.text().split(' ')[0]) >
					Number(subtk.leftlabels.doms.samples.text().split(' ')[0]),
				'subtrack has fewer number of samples than main track'
			)

			// click on "samples" left label of subtk, to open sample summary panel
			subtk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
			await whenVisible(subtk.menutip.d)
			// same as in main tk, must await for the summary table to be shown in subtk.menutip
			// that means leftlabels.__samples_data is now created
			await detectOne({ elem: subtk.menutip.d.node(), selector: '[data-testid="sjpp-mds3tk-samplesummarydiv"]' })

			testSubtkSampleSummaryIsSmaller(test, tk, subtk)

			test.ok(subtk.leftlabels.doms.filterObj, '.leftlabels.doms.filterObj is set on subtrack')
			// click on the filterObj left label to show menu with filter UI
			subtk.leftlabels.doms.filterObj.node().dispatchEvent(new Event('click'))
			await whenVisible(subtk.menutip.d)
			test.pass('subtk.menutip is shown (with filter UI), after clicking leftlabels.doms.filterObj')

			test.ok(subtk.leftlabels.doms.close, '.leftlabels.doms.close is set on subtrack')

			{
				const t = subtk.duplicateTk()
				test.deepEqual(subtk.filterObj, t.filterObj, 'duplicateTk() works for subtk')
			}

			if (test._ok) {
				holder.remove()
				subtk.menutip.d.remove() // Close orphaned popup window
			}
			test.end()
		}

		// expand the tile of the first term, which is categorical, for its table of categories
		const expandBtn = await detectOne({ elem: div.firstChild, selector: '[role="button"][aria-expanded]' })
		const categoryDiv = await detectOne({
			elem: div.firstChild,
			selector: '.sjpp_row_wrapper:first-child',
			trigger: () => expandBtn.click()
		})
		categoryDiv.dispatchEvent(new Event('click'))
	}
}

// compare sample summary data between sub and main tk
export function testSubtkSampleSummaryIsSmaller(test, tk, subtk) {
	test.ok(
		subtk.leftlabels.__samples_data.length == tk.leftlabels.__samples_data.length,
		'main and sub track returned summaries for the same number of terms'
	)
	// assuming order of terms in the array are identical between main and sub tk
	// for the same catgory from same term, sub track must show <= samplecount than main

	// since 'sub<=main' must be used in tests but not 'sub<main', verify at least one category has a smaller total sample in subtk
	const subLTmaintotalcount = []

	for (const [i, main] of tk.leftlabels.__samples_data.entries()) {
		const sub = subtk.leftlabels.__samples_data[i]
		if (main.numbycategory) {
			test.ok(
				main.numbycategory.length >= sub.numbycategory.length,
				'main.numbycategory.length >= sub for ' + main.termid
			)
			const k2c = new Map()
			for (const a of main.numbycategory) {
				// a=[categorylabel, #mutated, #total]
				k2c.set(a[0], { mutated: a[1], total: a[2] })
			}
			for (const a of sub.numbycategory) {
				const a2 = k2c.get(a[0])
				test.ok(a2, `subtk category ${a[0]} is also found in main tk`)

				if (a2.total) {
					test.ok(
						a[1] <= a2.mutated && a[2] <= a2.total,
						`sub<=main for mutated/total counts of ${a[0]}, ${main.termid}`
					)
					if (a[2] < a2.total) subLTmaintotalcount.push(`${a[0]}: ${a[2]}<${a2.total}`)
				} else {
					// no total. likely the dataset lacks termid2totalsize2{}
				}
			}
		} else if (main.density_data) {
			const maincount = main.density_data.charts[''].plots[0].plotValueCount,
				subcount = sub.density_data.charts[''].plots[0].plotValueCount
			if (!Number.isInteger(maincount)) throw 'main.density_data sample count is not integer'
			test.ok(subcount <= maincount, 'sub<=main for density_data sample count for ' + main.termid)
			if (subcount < maincount) subLTmaintotalcount.push(main.termid + ' lower density')
		} else {
		}
	}

	test.ok(
		subLTmaintotalcount.length > 0,
		subLTmaintotalcount.length + ' categories have reduced total sample count in subtk'
	)
	// log out categories with total change for eyeballing
	//console.log(subLTmaintotalcount)
}

export async function testVariantLeftLabel(test, tk, bb) {
	//Click on variant leftlabel to open menu
	const variantsLeftlabel = tk.leftlabels.doms.variants.node()

	// show menu >>> "List" option
	variantsLeftlabel.dispatchEvent(new Event('click'))
	await whenVisible(tk.menutip.d)
	tk.menutip.d
		.selectAll('.sja_menuoption')
		.nodes()
		.find(e => e.innerHTML == 'List')
		.dispatchEvent(new Event('click'))

	/*
	{
		const dtSet = new Set(tk.skewer.rawmlst.map(i => i.dt))
		if (dtSet.size > 1) {
			// more than 1 dt, should show toggle
			const div = await detectOne({ elem: tk.menutip.d.node(), selector: '.sja_pp_vlb_dttabdiv' })
			test.ok(div, 'Toggle button div is shown after clicking List (more than 1 dt)')
		} else {
			// only 1 dt, should not show toggle
			const div = await detectZero({ elem: tk.menutip.d.node().firstChild, selector: '.sja_pp_vlb_dttabdiv' })
			test.equal(div, undefined, 'Toggle button div is not shown after clicking List (only 1 dt)')
		}
		// TODO further test variant table contents, based on dtSet
	}
	*/

	// show menu >>> "Download" option
	variantsLeftlabel.dispatchEvent(new Event('click'))
	await whenVisible(tk.menutip.d)
	if (0) {
		// FIXME not enabled for custom tk yet
		const op = tk.menutip.d
			.selectAll('.sja_menuoption')
			.nodes()
			.find(e => e.innerHTML == 'Download')
		test.ok(op, 'Download option is present')
		// do not trigger clicking, don't know if it will break ci
	}

	// show menu >>> view mode toggle
	if (!tk.hardcodeCnvOnly && tk.skewer.viewModes.length > 1) {
		// skewer doesn't apply in cnv only mode
		// should show radiobuttons to allow toggling between viewmodes
		variantsLeftlabel.dispatchEvent(new Event('click'))
		await whenVisible(tk.menutip.d)
		const div = await detectOne({ elem: tk.menutip.d.node(), selector: '.sja_pp_vlb_viewmoderadiodiv' })
		test.ok(div, 'View mode toggle div is shown')

		const currentViewMode = tk.skewer.viewModes.find(i => i.inuse)
		if (currentViewMode.type == 'skewer') {
			// is in skewer mode. can test Collapse/Expand
			// if not in skewer mode, the options may not be shown

			// show menu >>> "Collapse" option
			variantsLeftlabel.dispatchEvent(new Event('click'))
			await whenVisible(tk.menutip.d)
			const op1 = tk.menutip.d
				.selectAll('.sja_menuoption')
				.nodes()
				.find(e => e.innerHTML == 'Collapse')
			test.ok(op1, 'Collapse option is shown')

			op1.dispatchEvent(new Event('click'))

			// as soon as collapsing animation starts, none of the sja_aa_disclabel should have "scale(1)"
			const expandedText = tk.skewer.selection
				.selectAll('text.sja_aa_disclabel')
				.nodes()
				.some(e => {
					//console.log(e)
					e.attributes.transform.value == 'scale(1)'
				})
			test.notOk(expandedText, 'No expanded skewer found after collapsing')

			// show menu >>> "Expand" option
			variantsLeftlabel.dispatchEvent(new Event('click'))
			await whenVisible(tk.menutip.d)
			const op2 = tk.menutip.d
				.selectAll('.sja_menuoption')
				.nodes()
				.find(e => e.innerHTML == 'Expand')
			test.ok(op2, 'Expand option is now shown after clicking Collapse')
			op2.dispatchEvent(new Event('click'))

			// as soon as expanding animation starts, some sja_aa_disclabel should have opacity!=0
			if (0) {
				// FIXME always fails
				const expandedText = tk.skewer.g
					.selectAll('text.sja_aa_disclabel')
					.nodes()
					.some(e => e.attributes['fill-opacity'].value != '0')
				test.ok(expandedText, 'Should find some expanded skewers')
			}
		}
		// TODO test that view mode change options are not shown
	}

	tk.menutip.hide()
}

export async function testAllow2selectSamples(genome, gene, dslabel, test) {
	/* 
must use a gene with both single and multi occurrence mutations to test
*/
	const holder = getHolder()
	const buttonText = 'SElect SAmple' // hardcoded text should show in selection button
	const buttonClass = 'testclassabc'
	runproteinpaint({
		holder,
		genome,
		gene,
		tracks: [
			{
				type: 'mds3',
				dslabel,
				callbackOnRender,
				allow2selectSamples: {
					buttonText,
					class: buttonClass,
					callback: () => {}
				}
			}
		]
	})
	async function callbackOnRender(tk, bb) {
		try {
			await findSingletonMutationTestClick(test, tk)

			// 2: click on multi-sample mutation to show selection button in sample table
			const multiMutationDisc = tk.skewer.g
				.selectAll('.sja_aa_disckick')
				.nodes()
				.find(i => i.__data__.occurrence > 1)
			multiMutationDisc.dispatchEvent(new Event('click'))
			await whenVisible(tk.itemtip.d)
			{
				const button = await detectOne({ elem: tk.itemtip.dnode, selector: '.' + buttonClass })
				test.equal(button.innerHTML, buttonText, buttonText + ' button created in multi-sample menu')
				test.ok(button.disabled, 'button is also disabled (when no checkbox is checked)')
				// must check one checkbox first to
			}

			// 3: click on sample leftlabel to show selection button in sample table
			tk.leftlabels.doms.samples.node().dispatchEvent(new Event('click'))
			await whenVisible(tk.menutip.d)
			{
				const btn = await detectOne({
					elem: tk.menutip.dnode,
					selector: '[data-testid="sjpp-mds3tk-list-samples-option"]'
				})
				btn.dispatchEvent(new Event('click'))
				const button = await detectOne({ elem: tk.menutip.dnode, selector: '.' + buttonClass })
				test.equal(button.innerHTML, buttonText, buttonText + ' button is created in leftlabel sample table')
				test.ok(button.disabled, 'button is also disabled (when no checkbox is checked)')
			}
			if (test._ok) {
				tk.menutip.d.remove()
				tk.itemtip.d.remove()
				holder.remove()
			}
		} catch (e) {
			test.fail(e?.message || e)
		}
		test.end()
	}
}

export function testLegend(test, tk) {
	test.equal(
		tk.tr_legend.node().querySelectorAll('td')[0].innerText,
		tk.name,
		`Should pass custom name = ${tk.name} to legend`
	)
	// tk legend is consisted of components based on availability of data types
	testLegend_mclass(test, tk)
	testLegend_cnv(test, tk)
}

export function testLegend_mclass(test, tk) {
	test.ok(tk.legend.mclass, 'tk.legend.mclass is always created for all setup')

	if (tk.hardcodeCnvOnly) {
		// tricky: this is the only condition when it's hidden
		test.equal(
			tk.legend.mclass.row.style('display'),
			'none',
			'tk.legend.mclass.tr.display="none" when hardcodeCnvOnly flag is set'
		)
		return
	}

	if (tk.snvIndelOnly) {
		// ensure all mutation classes in legend are snvindel classes
		const items = tk.legend.mclass.row.selectAll('.sja_clb').nodes()
		for (const item of items) {
			const itemLabel = Array.from(item.childNodes)
				.filter(n => !n.classList?.contains('sja_mcdot'))
				.map(n => n.textContent || '')
				.join('')
				.trim()
			const m = Object.values(mclass).find(m => m.label == itemLabel)
			if (!m) {
				test.fail('cannot find mutation by label')
			} else {
				test.equal(m.dt, dtsnvindel, 'variant in legend should be snvindel')
			}
		}
	}

	test.equal(
		tk.legend.mclass.row.style('display'),
		'table-row',
		'tk.legend.mclass.tr.display="table-row" when no hardcodeCnvOnly flag'
	)

	const d = tk.legend.mclass.holder.selectAll('[data-testid="sjpp-mds3tk-legenditemlabel"]')
	test.ok(d._groups[0].length >= 1, 'more than 1 mclass legend items')
	for (const f of d._groups[0]) {
		const value = f.getAttribute('__key__')
		// tricky! this value is either mclass (dt=snvindel) or stringified dt value; thus guess
		const dt = Number(value)
		if (Number.isNaN(dt)) {
			// tricky! when hardcodeCnvOnly flag is not set, the categorical cnv types are listed in legend.mclass along with snvindel classes
			if (value.startsWith('CNV_')) {
				// is a cnv category, must not find it in skewer.rawmlst[]
				test.ok(
					tk.cnv.cnvLst.find(i => i.class == value),
					`cnv category ${value} matched to some events`
				)
			} else {
				// value is mclass
				if (value == 'ITD') {
					test.ok(
						tk.cnv.cnvLst.find(i => i.class == value),
						`mclass ${value} matched to some m`
					)
				} else {
					test.ok(
						tk.skewer.rawmlst.find(i => i.class == value),
						`mclass ${value} matched to some m`
					)
				}
			}
		} else {
			// this legend entry is about dt
			if (dt == 4) {
				test.ok(tk.cnv, 'mclass legend found entry for dt=4 and tk.cnv exists')
			} else {
				throw 'unknown dt from mclass legend ' + dt
			}
		}
	}

	// optional properties that can exist on snvindel data
	testLegend_info(test, tk)
	//testLegend_format(test, tk) format are not in legend yet
	testLegend_skewerRim(test, tk)
}

export function testLegend_info(test, tk) {
	/* unreliable: 

		if(!tk.skewer.rawmlst.find(i=>i.info)) {
		}

	a native tk m data may have m.info, but can still miss INFO legend if no field has .categories{}
	*/

	// collect all "lengendable" INFO keys
	const infoKey4legend = new Set()
	const info = tk.mds.termdbConfig.queries?.snvindel?.info
	if (info) {
		for (const k in info) {
			if (info[k].categories) infoKey4legend.add(k)
		}
	}
	if (infoKey4legend.size == 0) {
		test.ok(!tk.legend.bcfInfo, 'tk.legend.bcfInfo is missing when tk has no INFO fields configured for legend')
		return
	}
	test.ok(tk.legend.bcfInfo, 'tk.legend.bcfInfo is set when tk has INFO fields configured for legend')

	// for each info key, test its rendering in legend
	for (const infoKey of infoKey4legend) {
		test.ok(tk.legend.bcfInfo[infoKey], `tk.legend.bcfInfo["${infoKey}"] exists`)
		const d = tk.legend.bcfInfo[infoKey].holder.selectAll('[data-testid="sjpp-mds3tk-legenditemlabel"]')
		test.ok(d._groups[0].length > 1, `INFO ${infoKey} has more than 1 legend fields`)
		for (const f of d._groups[0]) {
			const infoValue = f.getAttribute('__key__')
			if (infoValue == unannotatedKey) {
				// unannotated category, there are some variants not annotated by this field
				test.ok(
					tk.skewer.rawmlst.find(i => !i.info?.[infoKey]),
					`INFO ${infoKey} value ${infoValue} matched to unannotated m`
				)
				continue
			}
			test.ok(
				tk.skewer.rawmlst.find(i => i.info?.[infoKey] == infoValue),
				`INFO ${infoKey} value ${infoValue} matched to some m`
			)
		}
	}
}

export function testLegend_skewerRim(test, tk) {
	if (!tk.mds.termdbConfig.queries?.snvindel?.skewerRim) {
		test.ok(!tk.legend.skewerRim, 'tk.leged.skewerRim is missing when skewerRim is not configured')
		return
	}
	test.ok(tk.legend.skewerRim, 'tk.leged.skewerRim is set when skewerRim is configured')
	// lack a way to test legend contents
	// quick fix: all m should have rim1count
	test.ok(
		tk.skewer.rawmlst.every(m => Number.isInteger(m.rim1count)),
		'skewer.rawmlst[].rim1count are integer (risky?)'
	)
}

export function testLegend_cnv(test, tk) {
	if (!tk.cnv) {
		test.ok(!tk.legend.cnv, 'tk.legend.cnv is missing when tk has no cnv')
		return
	}
	if (!tk.mds.has_cnv && !tk.mds.termdbConfig?.queries?.cnv) {
		test.ok(
			!tk.legend.cnv,
			'either mds.has_cnv=false or native ds missing cnv query, means tk only has itd but no cnv. in such case cnv legend is not shown'
		)
		return
	}

	test.ok(tk.legend.cnv, 'tk.legend.cnv is set when tk has cnv')

	const cnvItems = tk.legend.cnv.row.selectAll('*').nodes()
	if (tk.snvIndelOnly) {
		test.ok(cnvItems.length === 0, 'should not have cnv items when tk.snvIndelOnly = true')
	} else {
		test.ok(cnvItems.length > 0, 'should have cnv items when tk.snvIndelOnly = false')
	}

	// test if color scale is shown based on type of cnv data
	const colorS = tk.legend.cnv.holder.selectAll('[data-testid="sjpp-color-scale"]')._groups[0]
	{
		if (Number.isFinite(tk.cnv.cnvGainCutoff)) {
			test.equal(colorS.length, 1, 'has cnvGainCutoff and creates color scale')
			test.ok(!tk.legend.cnv.cnvCategoryHolder, 'has cnvGainCutoff and does not create cnvCategoryHolder')
		} else {
			test.equal(colorS.length, 0, 'no cnvGainCutoff and does not show color scale')
			test.ok(tk.legend.cnv.cnvCategoryHolder, 'no cnvGainCutoff and creates cnvCategoryHolder')
			if (tk.hardcodeCnvOnly) {
				// tricky!! only populate this when hardcodeCnvOnly flag is true!!
				const d = tk.legend.cnv.cnvCategoryHolder.selectAll('[data-testid="sjpp-mds3tk-legenditemlabel"]')
				test.ok(
					d._groups[0].length > 0,
					`hardcodeCnvOnly flag is true and hopefully at least 1 category in cnvCategoryHolder`
				)
				for (const f of d._groups[0]) {
					const cnvclass = f.getAttribute('__key__')
					test.ok(
						tk.cnv.cnvLst.find(i => i.class == cnvclass),
						'hardcodeCnvOnly flag=true and found cnv items mactching ' + cnvclass
					)
				}
			}
		}
	}
	test.ok(tk.legend.cnv.cnvFilterPrompt, 'legend.cnv.cnvFilterPrompt should be set')
}

export async function findSingletonMutationTestClick(test, tk) {
	/*
	find a singleton skewer and click disc to test its menu
	mutation is either occurrence=1 or no occurrence (e.g. sample-less clinvar)
	can be in viewmode=skewer or numeric
	do this separately for different dt
	*/

	// look for dt=1 singleton
	{
		let m // to register the m object of the clicked singleton lollipop
		const singletonMutationDisc = tk.skewer.g
			.selectAll('.sja_aa_disckick')
			.nodes()
			.find(i => {
				// numeric mode: m is __data__
				// skewer: m is __data__.mlst[0]
				const dt = (i.__data__.mlst?.[0] || i.__data__).dt
				if (dt == 1 && (!i.__data__.occurrence || i.__data__.occurrence == 1)) {
					m = i.__data__.mlst?.[0] || i.__data__
					return true
				}
			})
		if (m) {
			test.ok(singletonMutationDisc, 'dt=1 singleton mutation is found')
			// click the singleton disc to show itemtip
			singletonMutationDisc.dispatchEvent(new Event('click'))
			await whenVisible(tk.itemtip.d)
			test.pass('dt=1 itemtip shows with variant table')
			await testClickOnSsm(m, test, tk)
		}
	}

	// look for dt=svfusion singleton
	{
		let m // to register the m object of the clicked singleton lollipop
		const singletonMutationDisc = tk.skewer.g
			.selectAll('.sja_aa_disckick')
			.nodes()
			.find(i => {
				const dt = (i.__data__.mlst?.[0] || i.__data__).dt
				if ((dt == 2 || dt == 5) && (!i.__data__.occurrence || i.__data__.occurrence == 1)) {
					m = i.__data__.mlst?.[0] || i.__data__
					return true
				}
			})
		if (m) {
			test.ok(singletonMutationDisc, 'dt=sv/fusion singleton is found')
			singletonMutationDisc.dispatchEvent(new Event('click'))
			await whenVisible(tk.itemtip.d)
			test.pass('dt=sv/fusion itemtip shows with variant table')
			await testClickOnSvfusion(m, test, tk)
		}
	}

	// TODO itd

	// clean up
	if (test._ok) {
		tk.itemtip.d.remove()
		tk.menutip.d.remove()
	}
}

export async function testClickOnSvfusion(m, test, tk) {
	const d = tk.itemtip.d.selectAll('[data-testid="sjpp-mds3tk-singlesvfusiongraph"]')._groups[0][0]
	test.ok(d, 'svgraph <div> should be made')
	await testSingletonItemtipButtons(test, tk)
}

export async function testClickOnSsm(m, test, tk) {
	{
		// rows for INFO fields
		const d = tk.itemtip.d.selectAll('[data-testid="sjpp-mds3tk-singlemtablerow4infokey"]')._groups[0]
		if (m.info) {
			test.ok(d.length, 'm.info{} is present and hope itemtable shows at least 1 info field')
			for (const f of d) {
				// must not do test.ok(m.info[f.innerHTML]), the field value may be 0 and false
				test.ok(f.innerHTML in m.info, `itemtable shows row for INFO key "${f.innerHTML}"`)
			}
		} else {
			test.ok(d.length == 0, 'm.info{} not present and itemtable displays no info rows')
		}
	}

	{
		// rows for FORMAT fields
		const d = tk.itemtip.d.selectAll('[data-testid="sjpp-mds3tk-singlemtablerow4formatkey"]')._groups[0]
		if (tk.mds.termdbConfig.queries?.snvindel?.format && d.length) {
			// for some
			//test.ok(d.length,'snvindel.format{} is present and hope sample table shows at least 1 format field')
			for (const f of d) {
				const k = f.getAttribute('__key__')
				test.ok(k in tk.mds.termdbConfig.queries?.snvindel?.format, `sample table shows row for FORMAT key "${k}"`)
			}
		} else {
			test.ok(d.length == 0, 'snvindel.format not present and sample table displays no format rows')
		}
	}
	await testSingletonItemtipButtons(test, tk)
}

export async function testSingletonItemtipButtons(test, tk) {
	// a dataset with sample view shows the name of the sample as a button that opens it, and no Disco button
	const hasSampleView = Object.values(tk.mds.termdbConfig.supportedChartTypes || {}).some(types =>
		types.includes('sampleView')
	)
	{
		const selector = '[data-testid="sjpp-samplename-sampleview-btn"]'
		if (hasSampleView && tk.mds.termdbConfig.variant2samples) {
			const btn = await detectOne({ elem: tk.itemtip.dnode, selector })
			test.ok(btn, 'sample name is a button to open sample view, when the dataset supports sample view')
		} else {
			const btn = await detectZero({ elem: tk.itemtip.dnode, selector })
			test.ok(!btn, 'sample name is not a button, when the dataset does not support sample view')
		}
	}
	{
		if (tk.mds.termdbConfig.queries?.singleSampleMutation && !hasSampleView) {
			const btn = await detectOne({
				elem: tk.itemtip.dnode,
				selector: '[data-testid="sjpp-mds3tk-disc-table-disco-button"]'
			})
			// both custom & native tk have mds.queries
			test.ok(btn, 'Disco button made when mds.queries.singleSampleMutation is present, without sample view')
			btn.dispatchEvent(new Event('click'))
			// TODO detect disco showing in new sandbox
		} else {
			const btn = await detectZero({
				elem: tk.itemtip.dnode,
				selector: '[data-testid="sjpp-mds3tk-disc-table-disco-button"]'
			})
			test.ok(!btn, 'Disco button not made when mds.queries.singleSampleMutation is not present, or with sample view')
		}
	}
	{
		// select sample button
		if (tk.allow2selectSamples) {
			const btn = await detectOne({ elem: tk.itemtip.dnode, selector: '[data-testid="sjpp-mds3tk-selectsamplebtn"]' })
			test.ok(btn, 'Select Sample button made when tk.allow2selectSamples is provided')
			const t = tk.allow2selectSamples.buttonText
			const t2 = t.endsWith('s') ? t.substring(0, t.length - 1) : t
			test.equal(btn.innerHTML, t2, `button shows text "${t2}"`)
			//btn.dispatchEvent(new Event('click'))
			// no need to test callback 1) lack convenient way 2) throws vocab error for custom tk
		} else {
			const btn = await detectZero({ elem: tk.itemtip.dnode, selector: '[data-testid="sjpp-mds3tk-selectsamplebtn"]' })
			test.ok(!btn, 'Select Sample button not made when tk.allow2selectSamples is not provided')
		}
	}
}

export function getHolder() {
	return d3s
		.select('body')
		.append('div')
		.style('border', '1px solid black')
		.style('padding', '5px')
		.style('margin', '5px')
		.node()
}
