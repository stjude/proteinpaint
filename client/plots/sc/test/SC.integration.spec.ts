import tape from 'tape'
import * as helpers from '../../../test/front.helpers.js'
import { scTestSample } from '#shared/testData'

/*
Tests:
    - Test initial SC app rendering
    - Item table is shown or folded as in settings.sc.itemTableOpen, and a change is in the state
    - Selecting an item folds the item table in the state
 */

/*************************
 reusable helper functions
**************************/

const runpp = helpers.getRunPp('mass', {
	state: {
		nav: {
			header_mode: 'hidden'
		},
		vocab: {
			dslabel: 'TermdbTest',
			genome: 'hg38-test'
		}
	},
	debug: 1
})

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/sc/SC -***-')
	test.end()
})

tape('Test initial SC app rendering', test => {
	test.timeoutAfter(5000)
	const sampleColumnLabel = 'Test Column Label'

	runpp({
		state: {
			plots: [
				{
					chartType: 'sc',
					settings: {
						sc: {
							columns: {
								sample: sampleColumnLabel
							}
						}
					}
				}
			]
		},
		sc: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sc) {
		sc.on('postRender.test', null)

		const holder = sc.Inner.dom.div.node().parentNode

		// Test: Select button is shown
		const selectBtn = holder.querySelector('[data-testid="sjpp-sc-item-table-select-btn"]')
		test.ok(selectBtn, 'Select button is rendered')

		// Test: Item table div is visible with a table
		const tableDiv = holder.querySelector('#sjpp-sc-item-table')
		test.ok(tableDiv, 'Item table div exists')
		const table = tableDiv.querySelector('table')
		test.ok(table, 'Table is rendered inside item table div')

		// Test: Header row includes the configured sample column label
		const headerRow = table.querySelector('thead tr')
		test.ok(headerRow, 'Table has a header row')
		const headerCells = Array.from(headerRow.querySelectorAll('th')) as HTMLElement[]
		test.ok(headerCells.length >= 1, 'Header row has at least one th cell')
		const sampleHeader = headerCells.find((cell: HTMLElement) =>
			cell.textContent?.toLowerCase().includes(sampleColumnLabel.toLowerCase())
		)
		test.ok(sampleHeader, 'Sample column header is rendered with the configured label')

		// Test: Table body has one row with scTestSample under the sample column
		const bodyRows = table.querySelectorAll('tbody tr')
		test.ok(bodyRows.length >= 1, 'Table has at least one data row')
		const firstRowCells = bodyRows[0].querySelectorAll('td')
		const sampleCell = firstRowCells[2]
		test.ok(sampleCell, 'Sample column exists in the first row')
		test.equal(sampleCell.innerText.trim(), scTestSample, `First data row has ${scTestSample} as the sample value`)

		if (test['_ok']) sc.Inner.app.destroy()
		test.end()
	}
})

tape('Item table is shown or folded as in settings.sc.itemTableOpen, and a change is in the state', test => {
	test.timeoutAfter(5000)

	runpp({
		state: {
			plots: [{ chartType: 'sc', settings: { sc: { itemTableOpen: false } } }]
		},
		sc: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sc) {
		sc.on('postRender.test', null)

		const holder = sc.Inner.dom.div.node().parentNode
		const tableDiv = holder.querySelector('#sjpp-sc-item-table')
		const selectBtn = holder.querySelector('[data-testid="sjpp-sc-item-table-select-btn"]')
		const getSetting = () => sc.Inner.app.getState().plots[0].settings.sc.itemTableOpen

		test.ok(tableDiv.querySelector('table'), 'Table is rendered')
		test.equal(tableDiv.style.display, 'none', 'Table is folded as in the state')
		test.true(selectBtn.textContent.endsWith('▲'), 'Button has the arrow of a folded table')

		selectBtn.click()
		await helpers.sleep(10)
		test.equal(tableDiv.style.display, 'block', 'Table is shown after a click on the button')
		test.equal(getSetting(), true, 'State has the table as shown')

		selectBtn.click()
		await helpers.sleep(10)
		test.equal(tableDiv.style.display, 'none', 'Table is folded after a second click')
		test.equal(getSetting(), false, 'State has the table as folded')

		if (test['_ok']) sc.Inner.app.destroy()
		test.end()
	}
})

tape('Selecting an item folds the item table in the state', test => {
	test.timeoutAfter(5000)

	runpp({
		state: {
			plots: [{ chartType: 'sc' }]
		},
		sc: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(sc) {
		const holder = sc.Inner.dom.div.node().parentNode
		const tableDiv = holder.querySelector('#sjpp-sc-item-table')
		const getSettings = () => sc.Inner.app.getState().plots[0].settings.sc

		test.equal(getSettings().itemTableOpen, true, 'State has the table as shown by default')
		test.notEqual(tableDiv.style.display, 'none', 'Table is shown by default')

		sc.on('postRender.test', () => {
			sc.on('postRender.test', null)
			test.equal(getSettings().item?.sID, scTestSample, 'State has the selected item')
			test.equal(getSettings().itemTableOpen, false, 'State has the table as folded')
			test.equal(tableDiv.style.display, 'none', 'Table is folded')
			if (test['_ok']) sc.Inner.app.destroy()
			test.end()
		})
		tableDiv.querySelector('tbody tr').click()
	}
})
