import tape from 'tape'
//import { copyMerge } from '#rx/index.js'
import { groupsInit, maxGroupsPerVariable, getSamplelstTWFromFilters } from '../groups'
import { select } from 'd3-selection'
import * as helpers from '../../test/front.helpers.js'
import { sleep, detectLst, detectGte, detectOne } from '../../test/test.helpers.js'
import { getFilterItemByTag, filterJoin } from '#filter'
import { fillTermWrapper } from '#termsetting'

/*************************
 reusable helper functions
**************************/

const runpp = helpers.getRunPp('mass', {
	state: {
		dslabel: 'TermdbTest',
		genome: 'hg38-test'
	},
	debug: 1
})
async function addDemographicSexFilter(btn, groups) {
	btn.click()
	await sleep(500)

	const tipd = groups.filterPrompt.Inner.dom.treeTip.d.node()
	const termdiv1 = await detectGte({ elem: tipd, selector: '.termdiv', count: 1 })
	const demoPill = termdiv1.find(elem => elem.__data__.id === 'Demographic Variables')
	demoPill.querySelectorAll('.termbtn')[0].click()

	const termdivSex = await detectLst({ elem: tipd, selector: '.termdiv', count: 6, matchAs: '>=' })
	const sexPill = termdivSex.find(elem => elem.__data__.id === 'sex')
	sexPill.querySelectorAll('.termlabel')[0].click()
	const detectSelect = await detectLst({ elem: tipd, selector: "input[type='checkbox']", count: 1, matchAs: '>=' })
	detectSelect[0].click()
	const applyBtn = await detectOne({ elem: tipd, selector: '[data-testid="sjpp-tvs-apply"]' })
	applyBtn.click()
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- mass/groups -***-')
	test.end()
})

tape('add a new group', test => {
	test.timeoutAfter(1000)
	test.plan(1)
	//const {app, holder, groups} = await getGroups(); console.log(groups)

	runpp({
		state: {
			nav: {
				activeTab: 2
			}
		},
		groups: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(groupsApi) {
		groupsApi.on('postRender.test', null)
		const groups = groupsApi.Inner
		const tipd = groups.dom.filterTableDiv.node()
		await addDemographicSexFilter(groups.dom.holder.node().querySelector('.sja_new_filter_btn'), groups)
		await sleep(1)
		const groupsState = groups.app.getState().groups
		const filterUiRoot = getFilterItemByTag(groupsState[0]?.filter, 'filterUiRoot')
		test.equal(
			filterUiRoot?.lst.find(f => f.tvs?.term?.id == 'sex')?.tvs?.term?.id,
			'sex',
			`should have 1 matching entry after adding a group`
		)

		// TODO: test that the groups UI reacts to cohort changes,
		// sample count and tree terms should change when changing cohort

		if (test._ok) {
			await sleep(50)
			groups.app.destroy()
		}
		test.end()
	}
})

tape('the button to create a variable is disabled while the variable is made', test => {
	test.timeoutAfter(10000)

	const group = (name, key) => ({
		name,
		color: '#aaa',
		filter: {
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: { term: { id: 'sex', name: 'Sex', type: 'categorical' }, values: [{ key, label: name }] }
				}
			]
		}
	})

	runpp({
		state: {
			nav: {
				activeTab: 2
			},
			groups: [group('male', '1'), group('female', '2')]
		},
		groups: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(groupsApi) {
		groupsApi.on('postRender.test', null)
		const groups = groupsApi.Inner
		const btn = groups.dom.launchButton.node()
		const label = btn.textContent
		test.equal(btn.tagName, 'BUTTON', 'should be a button element')
		test.equal(label, 'Create variable using 2 groups', 'should say how many groups the variable is made from')

		// hold the request of the variable, to see the button while it waits
		const groups2samplelst = groups.groups2samplelst
		let release
		groups.groups2samplelst = async function (...args) {
			await new Promise(resolve => (release = resolve))
			return groups2samplelst.apply(this, args)
		}
		try {
			btn.click()
			test.equal(btn.disabled, true, 'should disable the button while waiting')
			test.equal(btn.textContent, 'Creating...', 'should show Creating... while waiting')
			release()
			const customTerms = () => groups.app.getState().customTerms
			for (let i = 0; i < 100 && !customTerms().length; i++) await sleep(50)
			test.equal(customTerms().length, 1, 'should create the variable')
			test.equal(btn.disabled, false, 'should enable the button once the variable is made')
			test.equal(btn.textContent, label, 'should restore the text of the button')

			// the name of a variable is not used for another
			const holder = groups.dom.holder.node()
			await detectOne({ elem: holder, selector: '[data-testid="sjpp-custom-term-btn"]' })
			const error = holder.querySelector('[data-testid="sjpp-create-new-variable-error"]')
			const input = groups.dom.newTermNameInput.node()
			test.equal(input.value, customTerms()[0].name, 'should suggest the same name for the same groups')
			btn.click()
			test.equal(
				error.textContent,
				`A variable named "${input.value}" already exists`,
				'should say that the name is in use'
			)
			test.equal(btn.disabled, false, 'should not wait for a variable whose name is in use')
			await sleep(200)
			test.equal(customTerms().length, 1, 'should not create a variable of the name of another')
			input.value = 'another name'
			input.dispatchEvent(new Event('input'))
			test.equal(error.textContent, '', 'should clear the message when the name is edited')
			btn.click()
			release()
			for (let i = 0; i < 100 && customTerms().length < 2; i++) await sleep(50)
			test.deepEqual(
				customTerms().map(t => t.name),
				['male vs female', 'another name'],
				'should create a variable of a new name'
			)
		} catch (e) {
			test.fail(String(e?.message || e))
		} finally {
			groups.groups2samplelst = groups2samplelst
		}

		if (test._ok) {
			await sleep(50)
			groups.app.destroy()
		}
		test.end()
	}
})

tape('a variable made from groups is defined by their filters', test => {
	test.timeoutAfter(20000)

	runpp({
		state: {
			nav: {
				activeTab: 2
			}
		},
		groups: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	const tvslst = (id, key) => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term: { id, type: 'categorical' }, values: [{ key }] } }]
	})
	const male = { name: 'male', filter: tvslst('sex', '1') }
	const female = { name: 'female', filter: tvslst('sex', '2') }
	const all = { name: 'ALL', filter: tvslst('diaggrp', 'Acute lymphoblastic leukemia') }

	async function runTests(groupsApi) {
		groupsApi.on('postRender.test', null)
		const groups = groupsApi.Inner
		const vocabApi = groups.app.vocabApi
		// a group is its filter and the filter of the app, as the variable is made with
		const count = async filter =>
			Number.parseInt(await vocabApi.getFilteredSampleCount(filterJoin([filter, groups.state.termfilter.filter])))
		const sum = tw => tw.q.groups.reduce((n, g) => n + g.sampleCount, 0)

		// a variable is made without asking for the samples of a group
		const getFilteredSampleList = vocabApi.getFilteredSampleList
		let listRequests = 0
		vocabApi.getFilteredSampleList = function (...args) {
			listRequests++
			return getFilteredSampleList.apply(this, args)
		}
		const confirm = window.confirm
		let confirms = 0
		window.confirm = () => {
			confirms++
			return true
		}

		try {
			// two groups that share no sample
			let tw = await groups.groups2samplelst([male, female])
			test.deepEqual(
				tw.q.groups.map(g => g.name),
				['male', 'female'],
				'should make one group per selected group'
			)
			test.ok(
				tw.q.groups.every(g => g.filter && !('values' in g) && g.sampleCount > 0) &&
					Object.values(tw.term.values).every(v => !('list' in v)),
				'should define each group by a filter, with its number of samples, and list no sample'
			)
			test.equal(confirms, 0, 'should not report an overlap for two groups that share no sample')

			// the menu of the variable shows the size of each group, and is drawn to its last option
			const drawn = groups.showGroupsMenu({ target: document.body }, tw, () => {})
			const menu = groups.tip.d.node()
			test.deepEqual(
				[...menu.querySelectorAll('[data-testid="sjpp-groups-menu"] tr')].map(tr => /\d+ samples/.test(tr.textContent)),
				[true, true],
				'should show the size of each group in the menu of the variable'
			)
			test.ok(
				menu.querySelector('[data-testid="sjpp-delete-variable"]'),
				'should draw the menu of the variable to its last option'
			)
			// until the counts arrive, the menu shows Loading... in place of the options, some of which the counts decide
			const options = () => menu.querySelectorAll('[data-testid="sjpp-group-menu-options"] .sja_menuoption')
			test.equal(
				menu.querySelector('[data-testid="sjpp-group-data-loading"]')?.textContent,
				'Loading...',
				'should show Loading... until the counts arrive'
			)
			test.equal(options().length, 0, 'should draw no option before the counts, so that none is removed after them')
			await drawn
			test.notOk(
				menu.querySelector('[data-testid="sjpp-group-data-loading"]'),
				'should remove Loading... once the counts arrive'
			)
			test.equal(
				options()[0]?.getAttribute('data-testid'),
				'sjpp-summarize-option',
				'should draw the options once the counts arrive'
			)
			// then how many samples of each group have each kind of data
			const row = menu.querySelector('[data-testid="sjpp-group-data-geneExpression"]')
			test.ok(
				[...row.querySelectorAll('td')].slice(1).every(td => Number(td.textContent) > 0),
				'should show the samples of each group with gene expression data in the menu of the variable'
			)
			// a differential analysis is opened from the row of its data, under the count of each group
			const countsRow = menu.querySelector('[data-testid="sjpp-group-data-rnaseqGeneCount"]')
			test.equal(
				countsRow?.getAttribute('role'),
				'button',
				'should offer differential expression of two groups with data from their RNA-seq counts row'
			)
			test.ok(
				countsRow.getAttribute('title').startsWith('Differential Gene Expression Analysis'),
				'should say what the row opens'
			)
			test.notOk(
				menu.querySelector('[data-testid="sjpp-group-menu-options"] [data-testid="sjpp-da-option"]'),
				'should not also offer differential expression above the counts'
			)
			// the assays of mutation data follow the kinds of data, and no row is under a section title
			const rowIds = [...menu.querySelectorAll('[data-testid="sjpp-group-data-availability"] tr[data-testid]')].map(
				tr => tr.getAttribute('data-testid')
			)
			const lastOf = prefix => rowIds.findLastIndex(id => id.startsWith(prefix))
			test.ok(
				lastOf('sjpp-group-assay-') > lastOf('sjpp-group-data-'),
				'should list the assays of mutation data after the kinds of data'
			)
			test.notOk(menu.querySelector('[data-testid^="sjpp-group-section-"]'), 'should list the rows under no section')
			// survival is compared from its option, which opens a picker of the survival terms; it has no row
			test.notOk(
				menu.querySelector('[data-testid^="sjpp-group-survival-"]'),
				'should not list the survival terms in the counts'
			)
			const survOption = menu.querySelector(
				'[data-testid="sjpp-group-menu-options"] [data-testid="sjpp-survival-option"]'
			)
			test.ok(survOption, 'should offer to compare survival as an option of the menu')
			survOption.click()
			const picked = await detectGte({ elem: groups.tip2.d.node(), selector: '.termdiv', count: 1 })
			test.ok(picked.length, 'should open a term picker from the option to compare survival')
			groups.tip2.hide()
			groups.tip.hide()

			// a pre-analysis panel whose menu was closed before its counts arrived is not drawn, nor its menu opened again
			groups.showGroupsMenu({ target: document.body }, tw, () => {})
			const methRow = await detectOne({
				elem: groups.tip.d.node(),
				selector: '[data-testid="sjpp-group-data-dnaMethylation"][role="button"]'
			})
			const fetch = window.fetch
			const requests = []
			window.fetch = function (...args) {
				const request = fetch.apply(this, args)
				if (String(args[0]).includes('termdb/diffMeth')) requests.push(request)
				return request
			}
			try {
				methRow.dispatchEvent(new MouseEvent('click', { bubbles: true }))
				groups.tip.hide()
				groups.tip2.hide()
				// the request is sent once its cache key is computed
				for (let i = 0; i < 200 && !requests.length; i++) await sleep(25)
				test.equal(requests.length, 1, 'should request the counts of the panel')
				await requests[0]
				// the response is read and handled once it arrives, which takes no more time on a slower server
				await sleep(100)
			} finally {
				window.fetch = fetch
			}
			test.equal(groups.tip2.d.style('display'), 'none', 'should not open the closed menu again for a late response')
			test.notOk(
				groups.tip2.d.node().querySelector('[data-testid="sjpp-da-run-btn"]'),
				'should not draw the panel of a late response'
			)

			// the only premade map of a dataset has its own option; several are listed in the submenu of one option
			const mapOption = '[data-testid^="sjpp-samplescatter-option-"]'
			await groups.showGroupsMenu({ target: document.body }, tw, () => {})
			test.equal(
				groups.tip.d.node().querySelectorAll(mapOption).length,
				1,
				'should offer the only map of the dataset as an option of the menu'
			)
			const scatterplots = vocabApi.termdbConfig.scatterplots
			vocabApi.termdbConfig.scatterplots = [...scatterplots, { ...scatterplots[0], name: 'Second map' }]
			try {
				await groups.showGroupsMenu({ target: document.body }, tw, () => {})
				const mapMenu = groups.tip.d.node()
				test.equal(mapMenu.querySelectorAll(mapOption).length, 0, 'should not list each of several maps in the menu')
				const maps = mapMenu.querySelector('[data-testid="sjpp-samplescatter-maps-option"]')
				test.equal(maps?.firstChild?.textContent, 'Overlay on map', 'should offer several maps under one option')
				maps.click()
				test.deepEqual(
					[...groups.tip2.d.node().querySelectorAll(mapOption)].map(d => d.textContent),
					[scatterplots[0].name, 'Second map'],
					'should list the maps in the submenu of the option'
				)
			} finally {
				vocabApi.termdbConfig.scatterplots = scatterplots
			}
			groups.tip2.hide()
			groups.tip.hide()

			// a group without samples has no data: an analysis of both groups is not offered, and a kind of data that
			// no group has is not listed
			const none = { name: 'none', filter: tvslst('sex', 'no such value') }
			const twNone = getSamplelstTWFromFilters([
				{ ...male, filter: filterJoin([male.filter, groups.state.termfilter.filter]) },
				{ ...none, filter: filterJoin([none.filter, groups.state.termfilter.filter]) }
			])
			await groups.showGroupsMenu({ target: document.body }, twNone, () => {})
			const menu2 = groups.tip.d.node()
			test.ok(
				menu2.querySelector('[data-testid="sjpp-group-data-geneExpression"]'),
				'should list a kind of data that one group has'
			)
			test.notOk(
				menu2.querySelector('[data-testid="sjpp-da-option"]'),
				'should not offer differential expression when a group has no samples with data'
			)
			test.notOk(
				menu2.querySelector('[data-testid="sjpp-group-data-rnaseqGeneCount"]')?.getAttribute('role'),
				'should not open differential expression from its row when one group has data'
			)
			// methylation is counted in any element class, so a group without samples has none, as for other data
			test.notOk(
				menu2.querySelector('[data-testid="sjpp-group-data-dnaMethylation"]')?.getAttribute('role'),
				'should not open differential methylation from its row when one group has methylation data'
			)
			test.notOk(
				menu2.querySelector('[data-testid="sjpp-da-dnaMeth-option"]'),
				'should not offer differential methylation above the counts when a group has no methylation data'
			)
			test.ok(menu2.querySelector('[data-testid="sjpp-summarize-option"]'), 'should still offer a summary')
			// a row whose data only one group has is listed, but there is nothing to compare, so it opens no plot
			test.equal(
				menu2.querySelector('[data-testid="sjpp-group-data-rnaseqGeneCount"]')?.getAttribute('title'),
				'Only one group has this data, so there is nothing to compare it with',
				'should say why the row cannot be clicked'
			)
			groups.tip.hide()

			// the server takes the variable, and gives every group its samples
			await fillTermWrapper(tw, vocabApi)
			const data = await vocabApi.getAnnotatedSampleData({ terms: [tw] })
			const keys = new Set(data.lst.map(s => s[tw.$id]?.key))
			test.ok(keys.has('male') && keys.has('female'), 'should get samples of both groups from the server')

			// one group, and the rest of the samples
			tw = await groups.groups2samplelst([male])
			test.deepEqual(
				tw.q.groups.map(g => g.name),
				['male', 'Not in male'],
				'should add the group of the other samples to a single group'
			)
			test.equal(
				sum(tw),
				(await count(male.filter)) + (await count(female.filter)),
				'should count the other samples as those that are not in the group'
			)

			// two groups that share samples
			tw = await groups.groups2samplelst([male, all])
			test.equal(confirms, 1, 'should report the overlap of two groups that share samples')
			test.deepEqual(
				tw.q.groups.map(g => g.name),
				['male', 'ALL', 'Group overlap'],
				'should add a group of the samples that are in both'
			)
			const either = { type: 'tvslst', in: true, join: 'or', lst: [male.filter, all.filter] }
			test.equal(sum(tw), await count(either), 'should have each sample of the two groups in one group only')
			test.ok(
				tw.q.groups[2].sampleCount > 0 &&
					tw.q.groups[2].sampleCount == (await count(filterJoin([male.filter, all.filter]))),
				'should put the samples that are in both groups in the added group'
			)

			test.equal(listRequests, 0, 'should not request the list of samples of any group')

			try {
				await groups.groups2samplelst(Array.from({ length: maxGroupsPerVariable + 1 }, () => male))
				test.fail('should refuse more groups than a variable is made from')
			} catch (e) {
				test.match(String(e), /up to \d+ groups/, 'should refuse more groups than a variable is made from')
			}
		} catch (e) {
			test.fail(String(e?.message || e))
		} finally {
			vocabApi.getFilteredSampleList = getFilteredSampleList
			window.confirm = confirm
		}

		if (test._ok) {
			await sleep(50)
			groups.app.destroy()
		}
		test.end()
	}
})
