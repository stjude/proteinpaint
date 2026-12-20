import tape from 'tape'
import { select } from 'd3-selection'
import { makeTileGrid, makeTileCard, makeAsyncCard, TilePlaceholder } from '../tileCard.ts'

/**
 * Tests
 *  - makeAsyncCard(): a card of data is drawn once the data loads, and left out without data
 *  - makeAsyncCard(): a placeholder card with a note, for data that resolves to a TilePlaceholder
 *  - makeAsyncCard(): a card started open opens after its async face is drawn
 *  - makeTileCard(): the border of a collapsed card that can be expanded darkens under the mouse
 */

/**************
 helper functions
***************/

function getHolder() {
	return select(document.body).append('div')
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/tileCard -***-')
	test.end()
})

tape('makeAsyncCard(): data and no data', async function (test) {
	const holder = getHolder()
	const grid = makeTileGrid(holder)
	const withData = makeAsyncCard(grid, {
		title: 'A',
		data: Promise.resolve({ v: 1 }),
		renderFace: (face, data: any) => {
			face.append('div').attr('class', 'face').text(`v=${data.v}`)
		},
		renderExpanded: () => {}
	})
	const noData = makeAsyncCard(grid, {
		title: 'B',
		data: Promise.resolve(null),
		renderFace: () => {},
		renderExpanded: () => {}
	})
	test.ok(withData.text().includes('Loading'), 'Should show a loading card before the data loads.')
	await new Promise(r => setTimeout(r, 0))
	test.equal(withData.select('.face').text(), 'v=1', 'Should draw the face from the loaded data.')
	test.notOk(withData.text().includes('Loading'), 'Should replace the loading card.')
	test.notOk(noData.node().isConnected, 'Should leave out the card of no data.')
	holder.remove()
	test.end()
})

tape('makeAsyncCard(): a placeholder', async function (test) {
	const holder = getHolder()
	const grid = makeTileGrid(holder)
	let drawn = false
	const slot = makeAsyncCard(grid, {
		title: 'A',
		data: Promise.resolve(new TilePlaceholder('Nothing found')),
		renderFace: () => {
			drawn = true
		},
		renderExpanded: () => {
			drawn = true
		},
		open: true
	})
	await new Promise(r => setTimeout(r, 0))
	test.ok(slot.node().isConnected, 'Should keep the card.')
	test.notOk(slot.text().includes('Loading'), 'Should replace the loading card.')
	test.ok(slot.text().includes('A'), 'Should show the title.')
	test.equal(slot.select('[data-testid="sjpp-tile-placeholder"]').text(), 'Nothing found', 'Should show the note.')
	test.equal(slot.select('[role="button"]').size(), 0, 'Should not offer to expand the card.')
	slot.select(':scope > div').node().click()
	await new Promise(r => setTimeout(r, 0))
	test.notOk(drawn, 'Should not draw a face or an expanded view.')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('makeAsyncCard(): started open with an async face', async function (test) {
	const holder = getHolder()
	const grid = makeTileGrid(holder)
	let faceDisplayed: boolean | undefined
	const slot = makeAsyncCard(grid, {
		title: 'A',
		data: Promise.resolve({}),
		renderFace: async face => {
			// e.g. a face that imports its plot code before drawing
			await new Promise(r => setTimeout(r, 20))
			faceDisplayed = face.node().getClientRects().length > 0
		},
		renderExpanded: holder => {
			holder.append('div').attr('class', 'expanded')
		},
		open: true
	})
	await new Promise(r => setTimeout(r, 60))
	test.equal(faceDisplayed, true, 'Should keep the face displayed while it is drawn.')
	test.equal(
		slot.select('[aria-expanded]').attr('aria-expanded'),
		'true',
		'Should open the card once the face is drawn.'
	)
	test.ok(slot.select('.expanded').node(), 'Should draw the expanded view.')
	holder.remove()
	test.end()
})

tape('makeTileCard(): border under the mouse', function (test) {
	const holder = getHolder()
	const grid = makeTileGrid(holder)
	const expandable = makeTileCard(grid, { title: 'A', uniform: true, expand: { render: () => {} } })
	const plain = makeTileCard(grid, { title: 'B', uniform: true })
	const card = expandable.node().parentNode as HTMLElement
	const plainCard = plain.node().parentNode as HTMLElement
	const border = card.style.borderColor
	const hover = (elem: HTMLElement, on: boolean) => elem.dispatchEvent(new MouseEvent(on ? 'mouseenter' : 'mouseleave'))

	hover(card, true)
	test.notEqual(card.style.borderColor, border, 'Should darken the border of a collapsed card under the mouse.')
	hover(card, false)
	test.equal(card.style.borderColor, border, 'Should restore the border when the mouse leaves.')

	hover(card, true)
	card.click()
	test.equal(card.style.borderColor, border, 'Should not darken the border of an expanded card.')
	;(card.querySelector('[aria-label="Collapse A"]') as HTMLElement).click()
	test.notEqual(card.style.borderColor, border, 'Should darken the border again when collapsed under the mouse.')
	hover(card, false)

	const plainBorder = plainCard.style.borderColor
	hover(plainCard, true)
	test.equal(plainCard.style.borderColor, plainBorder, 'Should not change the border of a card that cannot expand.')

	if (test['_ok']) holder.remove()
	test.end()
})
