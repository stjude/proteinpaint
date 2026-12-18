import tape from 'tape'
import * as d3s from 'd3-selection'
import { MassAbout } from '../about'

/* Tests

    Default About tab class
    .initCohort()
    .initCohort() - .selectCohort content and .about.html
    .initCustomHtml()
	.initActiveItems()
	.initDisclaimer()
	.initGeomap()
	.initSunburst()
	.main() - sunburst update
	.initSunburst() - placement and heading
	.initActiveItems() - placement and heading
	.initTutorials()
	.initTutorials() - a click starts a tour, and a tour that fails shows a message
	.destroy() - ends a running tour and removes what it drew

TODO:
    - initCohort
    - renderCohortsTable
    - showServerInfo
*/

/**************
 helper functions
***************/

function getHolder() {
	return d3s
		.select('body')
		.append('div')
		.style('border', '1px solid #aaa')
		.style('padding', '5px')
		.style('margin', '5px')
}

function getAbout(opts) {
	const _opts = {
		app: {
			opts: {
				pkgver: '1.0.0',
				launchDate: 'Wed Oct 09 2024'
			}
		},
		instanceNum: 1,
		subheader: opts.holder
	}

	return new MassAbout(Object.assign(_opts, opts))
}

const mockAppState = {
	activeCohort: 0
}

const mockCohort = {
	title: 'Test Cohort Title',
	prompt: 'Select a cohort and test the plots.',
	description: 'Select cohort description',
	values: [
		{
			keys: ['ABC'],
			label: 'ABC Cohort (ABC)',
			shortLabel: 'ABC',
			isdefault: true
		},
		{
			keys: ['XYZ'],
			label: 'XYZ Cohort (XYZ)',
			shortLabel: 'XYZ'
		}
	]
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- mass/about -***-')
	test.end()
})

tape('Default About tab class', test => {
	test.timeoutAfter(100)

	const holder = getHolder() as any
	const mockAbout = getAbout({ holder })

	test.equal(mockAbout.type, 'about', 'Should set component type to about')
	test.equal(mockAbout.instanceNum, 1, 'Should set instance number to 1')
	test.equal(mockAbout.subheader, holder, 'Should set subheader to holder')
	test.equal(typeof mockAbout.initCohort, 'function', 'Should have a mockAbout.initCohort() function')
	test.equal(typeof mockAbout.initCustomHtml, 'function', 'Should have a mockAbout.initCustomHtml() function')
	test.equal(typeof mockAbout.renderCohortsTable, 'function', 'Should have a mockAbout.initCustomHtml() function')
	test.equal(typeof mockAbout.showServerInfo, 'function', 'Should have a mockAbout.showServerInfo() function')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.initCohort()', test => {
	test.timeoutAfter(100)

	const holder = getHolder() as any
	const opts = {
		holder,
		selectCohort: mockCohort
	}

	const mockAbout = getAbout(opts)
	mockAbout.initCohort(mockAppState)

	test.true(
		mockAbout.dom.cohortTitle && mockAbout.dom.cohortTitle.node()!.textContent == opts.selectCohort.title,
		'Should render cohort tile'
	)

	test.true(
		mockAbout.dom.cohortPrompt && mockAbout.dom.cohortPrompt.node()!.textContent == opts.selectCohort.prompt,
		'Should render cohort prompt'
	)
	test.true(mockAbout.dom.cohortPrompt && mockAbout.dom.cohortOpts!.node()!, 'Should create a div for cohort table')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.initCohort() - .selectCohort content and .about.html', test => {
	test.timeoutAfter(100)

	const holder = getHolder() as any
	const opts = {
		holder,
		selectCohort: {
			description: 'Select cohort description',
			values: [
				{
					keys: ['ABC'],
					label: 'ABC Cohort (ABC)',
					shortLabel: 'ABC',
					isdefault: true
				}
			]
		},
		aboutOverride: {
			html: 'Test'
		}
	}

	const mockAbout = getAbout(opts)
	mockAbout.initCohort(mockAppState)

	test.true(
		mockAbout.subheader.select('[data-testid="sjpp-about-cohort-desc"]').node(),
		'Should render cohort description'
	)
	test.true(
		!mockAbout.subheader.select('[data-testid="sjpp-custom-about-content"]').node(),
		'Should not render custom about content when .selectCohort is provided.'
	)

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.initCustomHtml()', test => {
	test.timeoutAfter(100)

	const holder = getHolder() as any
	const opts = {
		holder,
		aboutOverrides: {
			html: 'Test'
		}
	}

	const mockAbout = getAbout(opts)
	mockAbout.initCustomHtml()

	test.true(
		mockAbout.subheader.select('[data-testid="sjpp-custom-about-content"]').node(),
		'Should render custom about content'
	)

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.initActiveItems()', test => {
	test.timeoutAfter(100)

	const itemTitle = 'abc'

	const holder = getHolder() as any
	const opts = {
		holder,
		aboutOverrides: {
			activeItems: {
				items: [
					{
						title: itemTitle
					}
				]
			}
		}
	}

	const mockAbout = getAbout(opts)
	mockAbout.initActiveItems()

	// type any avoids tsc err: 'itemNode' is possibly 'null'
	const itemNode: any = mockAbout.subheader.select('[data-testid="sjpp-custom-about-activeItems"]').node()

	test.true(itemNode, 'Should render a node as activeItem')
	test.equal(itemNode.firstChild.innerHTML, itemTitle, 'activeItem first child dom prints correct item title')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.initDisclaimer()', test => {
	test.timeoutAfter(100)

	const holder = getHolder() as any
	const opts = {
		holder,
		aboutOverrides: {
			disclaimer: {
				text: 'xx'
			}
		}
	}

	const mockAbout = getAbout(opts)
	mockAbout.initDisclaimer()

	// type any avoids tsc err: 'itemNode' is possibly 'null'
	const itemNode: any = mockAbout.subheader.select('[data-testid="sjpp-custom-about-disclaimer"]').node()

	test.true(itemNode, 'Should render a node as disclaimer')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.initGeomap()', async test => {
	test.timeoutAfter(2000)

	const geomap = { sites: [{ id: 'A', name: 'Alpha', lat: 10, lon: 20 }] }
	const sel = 'sjpp-about-geomap'

	// enabled + sites present -> renders the map holder
	{
		const holder = getHolder() as any
		const mockAbout = getAbout({ holder, aboutOverrides: { showGeomap: true } })
		await mockAbout.initGeomap({ termdbConfig: { geomap } })
		test.true(
			mockAbout.subheader.select(`[data-testid="${sel}"]`).node(),
			'Should render the geomap holder when showGeomap is true and sites are present'
		)
		if (test['_ok']) holder.remove()
	}

	// disabled (showGeomap not set) -> no holder
	{
		const holder = getHolder() as any
		const mockAbout = getAbout({ holder, aboutOverrides: {} })
		await mockAbout.initGeomap({ termdbConfig: { geomap } })
		test.notOk(
			mockAbout.subheader.select(`[data-testid="${sel}"]`).node(),
			'Should not render the geomap holder when showGeomap is disabled'
		)
		if (test['_ok']) holder.remove()
	}

	// enabled but no sites -> no holder
	{
		const holder = getHolder() as any
		const mockAbout = getAbout({ holder, aboutOverrides: { showGeomap: true } })
		await mockAbout.initGeomap({ termdbConfig: { geomap: { sites: [] } } })
		test.notOk(
			mockAbout.subheader.select(`[data-testid="${sel}"]`).node(),
			'Should not render the geomap holder when there are no sites'
		)
		if (test['_ok']) holder.remove()
	}

	test.end()
})

tape('.initSunburst()', async test => {
	test.timeoutAfter(5000)

	const sel = 'sjpp-about-sunburst'
	const termdbConfig = { sunburst: { twLst: [{ id: 'diaggrp' }] } }

	// enabled + default rings -> renders the sunburst holder
	{
		const holder = getHolder() as any
		const mockAbout = getAbout({ holder, aboutOverrides: { showSunburst: true } })
		mockAbout.initSunburst({ termdbConfig })
		const sunburst = await mockAbout.sunburst
		test.ok(sunburst?.update, 'Should load the About tab sunburst when showSunburst is true')
		test.true(
			mockAbout.subheader.select(`[data-testid="${sel}"]`).node(),
			'Should render the sunburst holder when showSunburst is true and there are default rings'
		)
		// the chart's tooltip menu is outside the holder
		if (test['_ok']) (await mockAbout.sunburst)?.chart.destroy()
		if (test['_ok']) holder.remove()
	}

	// disabled, or no default rings -> no holder
	for (const [aboutOverrides, config, note] of [
		[{}, termdbConfig, 'showSunburst is disabled'],
		[{ showSunburst: true }, {}, 'the dataset has no sunburst rings']
	] as any) {
		const holder = getHolder() as any
		const mockAbout = getAbout({ holder, aboutOverrides })
		mockAbout.initSunburst({ termdbConfig: config })
		test.equal(mockAbout.sunburst, undefined, `Should not load the sunburst when ${note}`)
		test.notOk(mockAbout.subheader.select(`[data-testid="${sel}"]`).node(), `Should not render a holder when ${note}`)
		if (test['_ok']) holder.remove()
	}

	test.end()
})

tape('.main() - sunburst update', async test => {
	const holder = getHolder() as any
	const mockAbout = getAbout({ holder, aboutOverrides: {} })
	const states: any[] = []
	mockAbout.sunburst = Promise.resolve({ update: async state => states.push(state) })

	mockAbout.state = { nav: { activeTab: 1 } }
	await mockAbout.main()
	test.equal(states.length, 0, 'Should not update the sunburst while another tab is active')

	mockAbout.state = { nav: { activeTab: 0 } }
	await mockAbout.main()
	test.deepEqual(states, [mockAbout.state], 'Should update the sunburst with the app state on the About tab')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.initSunburst() - placement and heading', async test => {
	test.timeoutAfter(5000)
	const termdbConfig = { sunburst: { twLst: [{ id: 'diaggrp' }] } }

	// showSunburst.holderSelector places the sunburst in that element of the custom html
	{
		const holder = getHolder() as any
		const html = '<p id="intro">intro</p><div class="sb"></div><p id="links">links</p>'
		const mockAbout = getAbout({
			holder,
			aboutOverrides: { html, showSunburst: { holderSelector: '.sb', title: 'Explore', description: 'Wedges' } }
		})
		mockAbout.initCustomHtml()
		mockAbout.initSunburst({ termdbConfig })
		await mockAbout.sunburst
		const slot = holder.select('.sb')
		test.ok(slot.select('[data-testid="sjpp-about-sunburst"]').node(), 'Should render the sunburst in the html slot')
		test.equal(slot.select('[data-testid="sjpp-about-section-title"]').text(), 'Explore', 'Should render its heading')
		test.equal(
			holder.selectAll('[data-testid="sjpp-about-sunburst"]').size(),
			1,
			'Should render one sunburst, in the slot only'
		)
		// the chart's tooltip menu is outside the holder
		if (test['_ok']) (await mockAbout.sunburst)?.chart.destroy()
		if (test['_ok']) holder.remove()
	}

	// no holder (showSunburst: true) -> appended, without a heading
	{
		const holder = getHolder() as any
		const mockAbout = getAbout({ holder, aboutOverrides: { html: '<p>intro</p>', showSunburst: true } })
		mockAbout.initCustomHtml()
		mockAbout.initSunburst({ termdbConfig })
		await mockAbout.sunburst
		const last = holder.node().lastElementChild
		test.ok(last.querySelector('[data-testid="sjpp-about-sunburst"]'), 'Should append the sunburst after the html')
		test.notOk(holder.select('[data-testid="sjpp-about-section-title"]').node(), 'Should not render a heading')
		// the chart's tooltip menu is outside the holder
		if (test['_ok']) (await mockAbout.sunburst)?.chart.destroy()
		if (test['_ok']) holder.remove()
	}
	test.end()
})

tape('.initActiveItems() - placement and heading', test => {
	const items = [{ title: 'UMAP', plot: {} }]
	const btnSel = '[data-testid="sjpp-custom-active-item-btn"]'
	const titleSel = '[data-testid="sjpp-about-section-title"]'

	// activeItems.holderSelector places the heading and buttons in that element of the custom html
	{
		const holder = getHolder() as any
		const html = '<div class="ex"></div><p id="links">links</p>'
		const mockAbout = getAbout({
			holder,
			aboutOverrides: { html, activeItems: { holderSelector: '.ex', title: 'Examples', items } }
		})
		mockAbout.initCustomHtml()
		mockAbout.initActiveItems()
		const slot = holder.select('.ex')
		test.equal(slot.select(titleSel).text(), 'Examples', 'Should render the heading in the html slot')
		test.equal(slot.selectAll(btnSel).size(), 1, 'Should render the buttons in the html slot')
		test.equal(holder.selectAll(btnSel).size(), 1, 'Should render the buttons in the slot only')
		if (test['_ok']) holder.remove()
	}

	// a holderSelector that selects nothing -> appended
	{
		const holder = getHolder() as any
		const mockAbout = getAbout({
			holder,
			aboutOverrides: { html: '<p>x</p>', activeItems: { holderSelector: '.none', items } }
		})
		mockAbout.initCustomHtml()
		mockAbout.initActiveItems()
		test.equal(holder.selectAll(btnSel).size(), 1, 'Should append the buttons when the holderSelector selects nothing')
		if (test['_ok']) holder.remove()
	}

	// no holder, no title -> appended, without a heading
	{
		const holder = getHolder() as any
		const mockAbout = getAbout({ holder, aboutOverrides: { activeItems: { items: [{ title: 'A', plot: {} }] } } })
		mockAbout.initActiveItems()
		test.equal(holder.selectAll(btnSel).size(), 1, 'Should append the buttons')
		test.notOk(holder.select(titleSel).node(), 'Should not render a heading without a title')
		if (test['_ok']) holder.remove()
	}
	test.end()
})

tape('.initTutorials()', test => {
	test.timeoutAfter(500)
	const holder = getHolder() as any
	// the tours are the ones of client/tutorials/mass/tours, with the overrides of the dataset
	const good = { id: 'summary', overrides: { title: 'Make a chart', subtitle: 'In four steps' } }
	const mockAbout = getAbout({
		holder,
		aboutOverrides: {
			tutorials: {
				title: 'Learn',
				description: 'Short tours',
				tours: [good, { id: 'summary', overrides: { title: 'Second' } }, { id: 'not-a-tour' }]
			}
		}
	})
	mockAbout.initTutorials()

	const cards = mockAbout.subheader.selectAll('[data-testid="sjpp-about-tutorial-card"]')
	test.deepEqual(
		cards.nodes().map((n: any) => n.querySelector('.sjpp-about-card-title').textContent),
		['Make a chart', 'Second'],
		'Should render a card for each tutorial'
	)
	test.equal(
		(cards.nodes()[0] as any).querySelector('.sjpp-about-card-subtitle').textContent,
		'In four steps',
		'Should render the subtitle'
	)
	test.equal(
		mockAbout.subheader.select('[data-testid="sjpp-about-section-title"]').text(),
		'Learn',
		'Should render the section heading'
	)
	test.true(
		mockAbout.dom.tutorialMsg!.text().includes("tutorial 'not-a-tour': is not a tour"),
		'Should say under the cards which tour is not valid, and give it no card'
	)

	const none = getHolder() as any
	getAbout({ holder: none, aboutOverrides: { tutorials: { tours: [] } } }).initTutorials()
	test.equal(
		none.select('[data-testid="sjpp-about-tutorials"]').size(),
		0,
		'Should not render the section when there are no tutorials'
	)
	const without = getHolder() as any
	getAbout({ holder: without, aboutOverrides: {} }).initTutorials()
	test.equal(without.select('[data-testid="sjpp-about-tutorials"]').size(), 0, 'Should not render without tutorials')

	if (test['_ok']) {
		holder.remove()
		none.remove()
		without.remove()
	}
	test.end()
})

tape('.initTutorials() - a click starts a tour, and a tour that fails shows a message', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder() as any
	const mockAbout = getAbout({
		holder,
		aboutOverrides: {
			tutorials: {
				tours: [
					{
						id: 'summary',
						overrides: { title: 'Works', steps: [{ id: 'one', type: 'info', title: 'First step', text: 'x' }] }
					},
					{
						id: 'summary',
						overrides: {
							title: 'Fails',
							steps: [{ id: 'wait', type: 'waitFor', target: 'never-there', timeoutMs: 100 }]
						}
					}
				]
			}
		}
	})
	mockAbout.initTutorials()
	const cards = mockAbout.subheader.selectAll('[data-testid="sjpp-about-tutorial-card"]').nodes() as HTMLElement[]
	const popoverTitle = () => document.querySelector('.driver-popover-title')?.textContent
	const until = async (fn: () => any) => {
		for (let i = 0; i < 100 && !fn(); i++) await new Promise(r => setTimeout(r, 20))
		return fn()
	}

	cards[0].click()
	test.equal(
		await until(() => popoverTitle() == 'First step'),
		true,
		'Should show the first step when a card is clicked'
	)
	// a click on another card while the tour runs does not start it over
	cards[1].click()
	await new Promise(r => setTimeout(r, 300))
	test.equal(popoverTitle(), 'First step', 'Should not start a second tour while one runs')
	;(document.querySelector('.driver-popover-close-btn') as HTMLElement).click()
	test.equal(
		await until(() => !document.querySelector('.driver-popover')),
		true,
		'Should remove the popover when closed'
	)
	// the popover goes at once, and the tutorial ends a moment later
	await new Promise(r => setTimeout(r, 100))

	cards[1].click()
	const msg = mockAbout.dom.tutorialMsg!
	test.equal(
		await until(() => msg.text().includes('The tutorial stopped at step 1')),
		true,
		'Should show a message when the tutorial fails'
	)
	test.true(msg.text().includes('data-testid="never-there"'), 'Should say why')

	cards[0].click()
	test.equal(
		await until(() => popoverTitle() == 'First step'),
		true,
		'Should start a tour again once the last one ended'
	)
	test.equal(msg.text(), '', 'Should clear the message when a tutorial starts')
	;(document.querySelector('.driver-popover-close-btn') as HTMLElement).click()

	if (test['_ok']) holder.remove()
	test.end()
})

tape('.destroy() - ends a running tour and removes what it drew', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder() as any
	const mockAbout = getAbout({
		holder,
		aboutOverrides: {
			tutorials: {
				tours: [{ id: 'summary', overrides: { steps: [{ id: 'one', type: 'info', title: 'First step', text: 'x' }] } }]
			}
		}
	})
	mockAbout.initTutorials()
	const card = mockAbout.subheader.select('[data-testid="sjpp-about-tutorial-card"]').node() as HTMLElement
	const until = async (fn: () => any) => {
		for (let i = 0; i < 100 && !fn(); i++) await new Promise(r => setTimeout(r, 20))
		return fn()
	}
	card.click()
	test.ok(await until(() => document.querySelector('.driver-popover')), 'Should show the first step')
	mockAbout.destroy()
	test.equal(await until(() => !document.querySelector('.driver-popover')), true, 'Should remove the popover')
	test.equal(await until(() => !mockAbout.runningTutorial), true, 'Should end the tour')
	test.equal(mockAbout.dom.tutorialMsg!.text(), '', 'Should not say that the tour failed')
	card.click()
	await new Promise(r => setTimeout(r, 200))
	test.equal(document.querySelector('.driver-popover'), null, 'Should not start a tour after it was destroyed')
	if (test['_ok']) holder.remove()
	test.end()
})
