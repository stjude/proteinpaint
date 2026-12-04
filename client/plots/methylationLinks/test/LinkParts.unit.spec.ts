import tape from 'tape'
import { select } from 'd3-selection'
import { renderLinkParts } from '../LinkParts'

/*
Tests:
	renderLinkParts() shows the links of each place by direction, and a button per place
	renderLinkParts() marks the place whose links are shown, and leaves out a direction without links
*/

tape('\n', test => {
	test.comment('-***- plots/methylationLinks/LinkParts -***-')
	test.end()
})

const colors = { negative: 'rgb(33, 102, 172)', positive: 'rgb(214, 96, 77)' }
const counts = [
	{ part: 'promoter', negative: 30, positive: 10 },
	{ part: 'gene body', negative: 20, positive: 80 }
]

tape('renderLinkParts() shows the links of each place by direction, and a button per place', test => {
	const holder = select(document.body).append('div')
	const pressed: string[] = []
	const shown = renderLinkParts({
		holder,
		parts: { links: 140, colors, counts },
		shown: 140,
		onPress: part => pressed.push(part)
	})
	const node = holder.node()!
	test.equal(shown, '', 'should say that no place is asked for')
	test.deepEqual(
		[...node.querySelectorAll('thead th')].map(th => th.textContent),
		['Region', 'Negative', 'Positive'],
		'should have a column for the place and one for each direction'
	)
	test.deepEqual(
		[...node.querySelectorAll('tbody tr')].map(tr => (tr.textContent || '').replace(/\s+/g, ' ')),
		['Promoter3010', 'Gene body2080'],
		'should give each place its number of links of each direction'
	)
	const bars = [...node.querySelectorAll('tbody td span[aria-hidden]')] as HTMLElement[]
	test.deepEqual(
		bars.map(b => [b.style.inlineSize, b.style.backgroundColor]),
		[
			['60px', colors.negative],
			['20px', colors.positive],
			['40px', colors.negative],
			['160px', colors.positive]
		],
		'should draw a bar per number, on one scale, in the color of its direction'
	)
	const buttons = [...node.querySelectorAll('tbody button')] as HTMLButtonElement[]
	test.deepEqual(
		buttons.map(b => b.getAttribute('aria-pressed')),
		['false', 'false'],
		'should have no button pressed'
	)
	buttons[1].click()
	test.deepEqual(pressed, ['gene body'], 'should ask for the place of the button that is pressed')
	test.true(
		node.querySelector('[role=status]')!.textContent!.startsWith('Press a region'),
		'should say what a button does'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderLinkParts() marks the place whose links are shown, and leaves out a direction without links', test => {
	const holder = select(document.body).append('div')
	const pressed: string[] = []
	const parts = { links: 50, colors, counts: counts.map(c => ({ ...c, positive: 0 })) }
	const shown = renderLinkParts({
		holder,
		parts,
		pressed: 'promoter',
		shown: 30,
		focus: 'promoter',
		onPress: part => pressed.push(part)
	})
	const node = holder.node()!
	test.equal(shown, 'promoter', 'should give the place whose links are shown')
	test.deepEqual(
		[...node.querySelectorAll('thead th')].map(th => th.textContent),
		['Region', 'Negative'],
		'should have no column for a direction that no link has'
	)
	const buttons = [...node.querySelectorAll('tbody button')] as HTMLButtonElement[]
	test.deepEqual(
		buttons.map(b => b.getAttribute('aria-pressed')),
		['true', 'false'],
		'should mark the button of the place as pressed'
	)
	test.equal(document.activeElement, buttons[0], 'should move the focus to the button asked for')
	test.equal(
		node.querySelector('[role=status]')!.textContent,
		'The plot and the gene table have only the 30 links whose region is at: promoter, of 50. Press it again for ' +
			'all of them.',
		'should say how many links are shown, and how to get all of them'
	)
	buttons[0].click()
	test.deepEqual(pressed, [''], 'should ask for all places when the pressed button is pressed again')
	test.equal(
		renderLinkParts({ holder, parts, pressed: 'enhancer', shown: 50, onPress: () => {} }),
		'',
		'should take a place that the links do not have as none'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})
