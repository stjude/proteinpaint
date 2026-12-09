import tape from 'tape'
import { select } from 'd3-selection'
import type { Tutorial } from '#types'
import { runTutorial } from '../tutorial/runTutorial.ts'

/* Tests

	info and highlight steps run to the end
	a highlight step with advanceOn 'click' moves on when the element is clicked
	closing the tour ends it at that step
	a highlight target that appears after the step starts is found
	a missing or hidden highlight target ends the tour with an error
	a step type without a handler ends the tour with an error

These use the real driver.js, so a test looks for the popover that it draws.
*/

/**************
 helper functions
***************/

function getHolder() {
	return select('body').append('div')
}

/** the target elements of a tour, each with its data-tutorial value */
function addTargets(holder, ...names: string[]) {
	for (const name of names) holder.append('button').attr('data-tutorial', name).text(name)
}

/** resolves when fn() returns something truthy, so that a test waits for what the tour draws */
async function until<T>(fn: () => T, what: string, timeoutMs = 2000): Promise<NonNullable<T>> {
	const start = Date.now()
	while (true) {
		const value = fn()
		if (value) return value as NonNullable<T>
		if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`)
		await new Promise(r => setTimeout(r, 20))
	}
}

const popoverTitle = () => document.querySelector('.driver-popover-title')?.textContent
const clickNext = async (title: string) => {
	await until(() => popoverTitle() == title, `the popover '${title}'`)
	;(document.querySelector('.driver-popover-next-btn') as HTMLElement).click()
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- mass/tutorial/runTutorial -***-')
	test.end()
})

tape('info and highlight steps run to the end', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	addTargets(holder, 'a')
	const tutorial: Tutorial = {
		title: 't',
		steps: [
			{ type: 'info', title: 'Welcome', text: 'first' },
			{ type: 'highlight', target: 'a', title: 'The button', text: 'second' }
		]
	}

	const result = runTutorial(tutorial)
	await clickNext('Welcome')
	await until(() => popoverTitle() == 'The button', 'the highlight step')
	test.equal(
		document.querySelector('.driver-popover-next-btn')?.textContent,
		'Done',
		'The last step should have a Done button'
	)
	;(document.querySelector('.driver-popover-next-btn') as HTMLElement).click()

	test.deepEqual(await result, { status: 'done' }, 'Should end with status done')
	test.equal(document.querySelector('.driver-popover'), null, 'Should remove the popover when done')
	if (test['_ok']) holder.remove()
	test.end()
})

tape("a highlight step with advanceOn 'click' moves on when the element is clicked", async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	addTargets(holder, 'a')
	const result = runTutorial({
		title: 't',
		steps: [{ type: 'highlight', target: 'a', title: 'Click it', text: 'x', advanceOn: 'click' }]
	})

	await until(() => popoverTitle() == 'Click it', 'the highlight step')
	;(holder.select('[data-tutorial=a]').node() as HTMLElement).click()

	test.deepEqual(await result, { status: 'done' }, 'Should end with status done after the click')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('closing the tour ends it at that step', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	const result = runTutorial({
		title: 't',
		steps: [
			{ type: 'info', title: 'One', text: 'x' },
			{ type: 'info', title: 'Two', text: 'x' },
			{ type: 'info', title: 'Three', text: 'x' }
		]
	})

	await clickNext('One')
	await until(() => popoverTitle() == 'Two', 'the second step')
	;(document.querySelector('.driver-popover-close-btn') as HTMLElement).click()

	test.deepEqual(await result, { status: 'closed', stepIndex: 1 }, 'Should end as closed at the second step')
	test.equal(document.querySelector('.driver-popover'), null, 'Should remove the popover when closed')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a highlight target that appears after the step starts is found', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	const result = runTutorial({
		title: 't',
		steps: [{ type: 'highlight', target: 'late', title: 'Late', text: 'x' }]
	})
	// like the item of a menu that opens after the click of the previous step
	setTimeout(() => addTargets(holder, 'late'), 200)

	await clickNext('Late')
	test.deepEqual(await result, { status: 'done' }, 'Should find the target once it appears')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a missing or hidden highlight target ends the tour with an error', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	holder.append('button').attr('data-tutorial', 'hidden').style('display', 'none')

	const missing = await runTutorial(
		{ title: 't', steps: [{ type: 'highlight', target: 'nope', title: 'x', text: 'x' }] },
		{ targetTimeoutMs: 150 }
	)
	test.equal(missing.status, 'error', 'Should end with an error for a target that is not in the page')
	test.true(
		missing.status == 'error' && missing.message.includes('data-tutorial="nope"'),
		'Should name the target in the message'
	)

	const hidden = await runTutorial(
		{ title: 't', steps: [{ type: 'highlight', target: 'hidden', title: 'x', text: 'x' }] },
		{ targetTimeoutMs: 150 }
	)
	test.equal(hidden.status, 'error', 'Should end with an error for a target that is not visible')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a step type without a handler ends the tour with an error', async test => {
	test.timeoutAfter(5000)
	const result = await runTutorial({
		title: 't',
		steps: [{ type: 'waitFor', target: 'a' }]
	})
	test.deepEqual(
		result,
		{ status: 'error', stepIndex: 0, message: "unsupported tutorial step type 'waitFor'" },
		'Should end with an error that names the step type and index'
	)
	test.end()
})
