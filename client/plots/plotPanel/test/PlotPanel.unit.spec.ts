import tape from 'tape'
import { select } from 'd3-selection'
import { PlotPanel, type MenuItem } from '../PlotPanel'

/*
Tests:
	- the button opens the menu with the items of then, and closes it
	- the button is plain, with a background when hovered and another while its menu is open, and is used by keyboard
	- a number is submitted within its range, and an empty input has the last one again
	- choices, a checkbox and a color give their value
	- an action closes the menu, and gets the button
	- actions are in a row, and one with an icon has its label as a tooltip
	- update() draws an open menu again, keeps the focus, and does not lose a number that is typed
	- update() keeps the focus on a radio button, also on that which was just chosen
	- the caption, and a hidden panel
*/

function getPanel(items: () => MenuItem[]) {
	const holder: any = select(document.body).append('div').style('padding', '20px')
	const panel = new PlotPanel(holder, { title: 'Plot', testid: 'sjpp-test-panel' })
	panel.setMenu(() => [{ heading: 'Settings', items: items() }, { items: [] }])
	const button: HTMLElement = holder.select('[data-testid="sjpp-test-panel-button"]').node()
	const menu = panel.menu.d.node() as HTMLElement
	return {
		holder,
		panel,
		button,
		menu,
		isOpen: () => menu.style.display != 'none',
		input: (label: string) => menu.querySelector(`[aria-label="${label}"]`) as HTMLInputElement,
		end: (test: any) => {
			if (!test._ok) return
			panel.destroy()
			holder.remove()
		}
	}
}

function submit(input: HTMLInputElement, value: string) {
	input.value = value
	input.dispatchEvent(new Event('change', { bubbles: true }))
}

tape('\n', test => {
	test.comment('-***- plots/plotPanel -***-')
	test.end()
})

tape('menu button', test => {
	let label = 'first'
	const p = getPanel(() => [{ kind: 'action', label, onClick: () => undefined }])
	test.notOk(p.isOpen(), 'should be closed at first')
	const click = () => {
		p.button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
		p.button.click()
	}
	click()
	test.ok(p.isOpen() && p.menu.textContent!.includes('first'), 'should open the menu')
	test.equal(p.menu.children.length, 1, 'should leave out a section without items')
	test.equal(p.button.getAttribute('aria-expanded'), 'true', 'should mark the button')
	click()
	test.notOk(p.isOpen(), 'should close the menu on a second click')
	test.equal(p.button.getAttribute('aria-expanded'), 'false', 'and unmark the button')
	label = 'second'
	click()
	test.ok(p.menu.textContent!.includes('second'), 'should have the items of the time that it opens')
	document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
	test.notOk(p.isOpen(), 'should close the menu on a press outside of it')
	p.end(test)
	test.end()
})

tape('look and keyboard of the menu button', test => {
	const p = getPanel(() => [{ kind: 'action', label: 'Do', onClick: () => undefined }])
	const { button } = p
	test.notEqual(button.tagName, 'BUTTON', 'should not be an html button')
	const background = () => button.style.backgroundColor
	test.equal(background(), '', 'should have no background at first')
	button.dispatchEvent(new MouseEvent('mouseenter'))
	const hovered = background()
	test.ok(hovered, 'should have a background when hovered')
	button.click()
	const opened = background()
	test.ok(opened && opened != hovered, 'should have another one while the menu is open')
	button.dispatchEvent(new MouseEvent('mouseleave'))
	test.equal(background(), opened, 'should keep it when the cursor moves to the menu')
	button.click()
	test.equal(background(), '', 'should have none once the menu is closed')
	for (const key of ['Enter', ' ']) {
		button.dispatchEvent(new KeyboardEvent('keyup', { key }))
		test.ok(p.isOpen(), `should open the menu by '${key}'`)
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
		test.notOk(p.isOpen(), 'and close it by Escape')
	}
	p.end(test)
	test.end()
})

tape('number', test => {
	const values: number[] = []
	const p = getPanel(() => [{ kind: 'number', label: 'N', value: 5, min: 0, max: 10, onChange: v => values.push(v) }])
	p.button.click()
	const input = p.input('N')
	submit(input, '7')
	submit(input, '7')
	submit(input, '99')
	test.deepEqual(values, [7, 10], 'should submit a change once, within the range')
	submit(input, '')
	test.deepEqual([input.value, values.length], ['10', 2], 'should have the last number again when it is emptied')
	p.end(test)
	test.end()
})

tape('choice, checkbox and color', async test => {
	const values: any[] = []
	const onChange = (v: any) => values.push(v)
	const options = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `L${i}`, value: `v${i}` }))
	const p = getPanel(() => [
		{ kind: 'choice', label: 'Few', value: 'v0', options: options(2), onChange },
		{ kind: 'choice', label: 'Many', value: 'v3', options: options(9), onChange },
		{ kind: 'checkbox', label: 'Check', value: true, onChange },
		{ kind: 'color', label: 'Color', value: 'red', onChange }
	])
	p.button.click()
	const radios = [...p.menu.querySelectorAll('input[type=radio]')] as HTMLInputElement[]
	test.deepEqual(
		radios.map(r => r.checked),
		[true, false],
		'should have radio buttons for a few options'
	)
	test.equal(p.input('Many').value, 'v3', 'should have a dropdown for many')
	test.equal(p.input('Color').value, '#ff0000', 'should take the name of a color')
	radios[1].checked = true
	radios[1].dispatchEvent(new Event('input', { bubbles: true }))
	submit(p.input('Many'), 'v5')
	p.input('Check').click()
	submit(p.input('Color'), '#00ff00')
	await new Promise(resolve => setTimeout(resolve, 0))
	test.deepEqual(values, ['v1', 'v5', false, '#00ff00'], 'should give each value')
	p.end(test)
	test.end()
})

tape('action', test => {
	const anchors: any[] = []
	const p = getPanel(() => [{ kind: 'action', label: 'Do', onClick: anchor => anchors.push(anchor) }])
	p.button.click()
	const getAction = () => p.menu.querySelector('[role=button]') as HTMLElement
	getAction().click()
	test.deepEqual([anchors.length, anchors[0] === p.button], [1, true], 'should run once, with the button of the panel')
	test.notOk(p.isOpen(), 'should close the menu')
	for (const key of ['Enter', ' ']) {
		p.button.click()
		getAction().dispatchEvent(new KeyboardEvent('keyup', { key }))
	}
	test.equal(anchors.length, 3, 'should run once by Enter, and once by the space key')
	p.end(test)
	test.end()
})

tape('row of actions', test => {
	const onClick = () => undefined
	const p = getPanel(() => [
		{ kind: 'action', icon: 'download', label: 'Download', onClick },
		{ kind: 'action', label: 'Do', onClick }
	])
	p.button.click()
	test.equal(p.menu.querySelectorAll('button').length, 0, 'should have no html button')
	const [download, other] = [...p.menu.querySelectorAll('[role=button]')] as HTMLElement[]
	test.deepEqual(
		[download.style.borderBottomStyle, other.style.borderBottomStyle],
		['', 'dashed'],
		'should underline the text and not the icon'
	)
	test.deepEqual(
		[!!download.querySelector('svg.bi-download'), download.textContent!.trim(), download.title],
		[true, '', 'Download'],
		'should show the icon without the label, which is the tooltip'
	)
	const [a, b] = [download.getBoundingClientRect(), other.getBoundingClientRect()]
	test.ok(a.right <= b.left && a.top < b.bottom && b.top < a.bottom, 'should be side by side')
	p.end(test)
	test.end()
})

tape('update()', test => {
	let value = 1
	const p = getPanel(() => [{ kind: 'number', label: 'N', value, onChange: () => undefined }])
	p.panel.update()
	test.equal(p.menu.children.length, 0, 'should draw nothing while the menu is closed')
	p.button.click()
	p.input('N').focus()
	value = 2
	p.panel.update()
	test.equal(p.input('N').value, '2', 'should have the new value')
	test.equal(document.activeElement, p.input('N'), 'should keep the focus')
	p.input('N').value = '33'
	value = 3
	p.panel.update()
	test.equal(p.input('N').value, '33', 'should not replace a number that is typed')
	p.end(test)
	test.end()
})

tape('update() with radio buttons', async test => {
	let value = 'a'
	const options = [
		{ label: 'A', value: 'a' },
		{ label: 'B', value: 'b' }
	]
	const p = getPanel(() => [
		{ kind: 'choice', label: 'First', value, options, onChange: v => ((value = v), p.panel.update()) },
		{ kind: 'choice', label: 'Second', value: 'a', options, onChange: () => undefined }
	])
	p.button.click()
	p.input('Second: B').focus()
	p.panel.update()
	test.equal(document.activeElement, p.input('Second: B'), 'should keep the focus on the option of the same setting')
	const chosen = p.input('First: B')
	chosen.focus()
	chosen.checked = true
	chosen.dispatchEvent(new Event('input', { bubbles: true }))
	await new Promise(resolve => setTimeout(resolve, 0))
	test.notEqual(p.input('First: B'), chosen, 'should draw the menu again by a choice')
	test.ok(p.input('First: B').checked, 'should have the choice')
	test.equal(document.activeElement, p.input('First: B'), 'should keep the focus on it')
	p.end(test)
	test.end()
})

tape('caption and show()', test => {
	const p = getPanel(() => [{ kind: 'action', label: 'Do', onClick: () => undefined }])
	const header = () => p.holder.select('[data-testid="sjpp-test-panel-header"]').text().trim()
	test.equal(header(), 'Plot', 'should have the title')
	p.panel.setCaption('5 genes')
	test.equal(header(), 'Plot: 5 genes', 'should have the caption after it')
	p.panel.setCaption()
	test.equal(header(), 'Plot', 'should have none again')
	p.button.click()
	p.panel.show(false)
	test.deepEqual([p.panel.root.node().offsetHeight, p.isOpen()], [0, false], 'should hide the panel with its menu')
	p.end(test)
	test.end()
})
