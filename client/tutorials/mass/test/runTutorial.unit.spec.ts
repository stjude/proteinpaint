import tape from 'tape'
import { select } from 'd3-selection'
import { runTutorial as run } from '../runTutorial.ts'
import { Menu } from '../../../dom/menu.js'
import { appInit } from '../../../rx/test/testInit.ts'

/** the engine does not use the ids that a tour has for the overrides of a dataset, so a test writes its tours without them */
type TestTour = { title: string; steps: any[] }
function runTutorial(tour: TestTour, opts?: Parameters<typeof run>[1]) {
	return run({ id: 'test', ...tour, steps: tour.steps.map((s, i) => ({ id: `step${i}`, ...s })) }, opts)
}

/* Tests

	info and highlight steps run to the end
	a highlight step with advanceOn 'click' moves on when the element is clicked
	a highlight step with advanceOn visible moves on when that element shows, and has no next button
	an element in a plot that was open before the tour started is not found, but one in a new plot or a menu is
	a highlight step with several targets covers all of them, and a click on any of them moves on
	closing the tour ends it at that step
	a highlight target that appears after the step starts is found
	a missing or hidden highlight target ends the tour with an error
	a target with visibility hidden or collapse is not found, also before a visible element with the same testid
	a step type without a handler ends the tour with an error
	dispatch steps: run a copy of the action, the plot that plot_create makes gets later plot_ actions without an id
	dispatch steps: the plot of a plot_create is the one with the id that the store wrote to the action, even if another plot is made at the same time, or it is a child plot
	a step that waits for a click or a plot lets the mouse reach the menus, old and new, until the step ends
	dispatch steps: errors for no app, no plot to edit, and a plot_create that makes no plot
	waitFor steps: a target or a plot of a chartType that appears later, a timeout, no condition
	waitFor steps with both: the target must be there when the plot is, and both share one timeout
	aborting the signal ends the tour as closed at any kind of step, and removes the popover, box and allowed class

These use the real driver.js, so a test looks for the popover that it draws. The steps that need the mass app get
the test app of the rx tests (rx/test/testInit.ts), which has stand-ins for plot_create and plot_edit.
*/

/**************
 helper functions
***************/

function getHolder() {
	return select('body').append('div')
}

/** the target elements of a tour, each with its data-testid value */
function addTargets(holder, ...names: string[]) {
	for (const name of names) holder.append('button').attr('data-testid', name).text(name)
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

/** the test app of the rx tests, with no plots */
function getApp() {
	return appInit({ state: {} })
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
	test.comment('-***- tutorials/mass/runTutorial -***-')
	test.end()
})

tape('info and highlight steps run to the end', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	addTargets(holder, 'a')
	const tutorial: TestTour = {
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
	;(holder.select('[data-testid=a]').node() as HTMLElement).click()

	test.deepEqual(await result, { status: 'done' }, 'Should end with status done after the click')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a highlight step with advanceOn visible moves on when that element shows, and has no next button', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	addTargets(holder, 'a', 'later')
	const later = holder.select('[data-testid=later]').style('display', 'none')
	const result = runTutorial({
		title: 't',
		steps: [{ type: 'highlight', target: 'a', title: 'Fill it', text: 'x', advanceOn: { visible: 'later' } }]
	})

	await until(() => popoverTitle() == 'Fill it', 'the highlight step')
	test.equal(
		getComputedStyle(document.querySelector('.driver-popover-next-btn') as HTMLElement).display,
		'none',
		'Should not show the next button'
	)
	later.style('display', '')

	test.deepEqual(await result, { status: 'done' }, 'Should end with status done once the element shows')
	if (test['_ok']) holder.remove()
	test.end()
})

tape(
	'an element in a plot that was open before the tour started is not found, but one in a new plot or a menu is',
	async test => {
		test.timeoutAfter(5000)
		const holder = getHolder()
		// the plot of an earlier analysis has the testids that the tour looks for
		const old = holder.append('div').attr('class', 'sjpp-sandbox')
		addTargets(old, 'form', 'later')
		addTargets(holder, 'menu')
		const result = runTutorial({
			title: 't',
			steps: [
				{ type: 'waitFor', target: 'form', timeoutMs: 3000 },
				{ type: 'highlight', target: 'form', title: 'Fill it', text: 'x', advanceOn: { visible: 'later' } },
				{ type: 'highlight', target: 'menu', title: 'Menu', text: 'x' }
			]
		})

		await new Promise(r => setTimeout(r, 300))
		test.notOk(
			popoverTitle(),
			'Should not take the element of the old plot for the form of the tour, in a waitFor step'
		)
		const fresh = holder.append('div').attr('class', 'sjpp-sandbox')
		addTargets(fresh, 'form', 'later')
		fresh.select('[data-testid=later]').style('display', 'none')
		await until(() => popoverTitle() == 'Fill it', 'the step of the new plot')
		await new Promise(r => setTimeout(r, 300))
		test.equal(
			popoverTitle(),
			'Fill it',
			'Should not move on for the element of the old plot that is shown, in a visible condition'
		)
		fresh.select('[data-testid=later]').style('display', '')
		await clickNext('Menu')

		test.deepEqual(
			await result,
			{ status: 'done' },
			'Should find the element of the new plot, and a target outside of a plot'
		)
		if (test['_ok']) holder.remove()
		test.end()
	}
)

tape('a highlight step with several targets covers all of them, and a click on any of them moves on', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	holder.html(
		`<div style="position:relative;width:300px;height:200px"><button data-testid="a" style="position:absolute;left:0;top:0">a</button><button data-testid="b" style="position:absolute;left:150px;top:100px">b</button></div>`
	)
	const result = runTutorial({
		title: 't',
		steps: [{ type: 'highlight', target: ['a', 'b'], title: 'Both', text: 'x', advanceOn: 'click' }]
	})

	await until(() => popoverTitle() == 'Both', 'the highlight step')
	const region = document.querySelector('[data-testid="sjpp-tutorial-region"]') as HTMLElement
	const box = region.getBoundingClientRect()
	const a = (holder.select('[data-testid=a]').node() as HTMLElement).getBoundingClientRect()
	const b = (holder.select('[data-testid=b]').node() as HTMLElement).getBoundingClientRect()
	test.ok(
		Math.abs(box.left - a.left) < 1 &&
			Math.abs(box.top - a.top) < 1 &&
			Math.abs(box.right - b.right) < 1 &&
			Math.abs(box.bottom - b.bottom) < 1,
		'Should draw a box over both elements'
	)
	// hit testing follows pointer-events, unlike click(), so this is what a mouse can reach during the tour
	const hit = (r: DOMRect) => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
	test.equal(hit(a)?.getAttribute('data-testid'), 'a', 'Should let the mouse reach the first element')
	test.equal(hit(b)?.getAttribute('data-testid'), 'b', 'Should let the mouse reach the other element')
	;(hit(b) as HTMLElement).click()

	test.deepEqual(await result, { status: 'done' }, 'Should move on when the other element is clicked')
	// not hit testing here: on a page shared with other specs, another element may sit on top of b once the tour is over
	test.equal(
		getComputedStyle(holder.select('[data-testid=b]').node() as Element).pointerEvents,
		'auto',
		'Should give the element its pointer events back after the step'
	)
	test.notOk(holder.select('.driver-allowed-element').node(), 'Should remove the allowed class at the end of the step')
	test.notOk(
		document.querySelector('[data-testid="sjpp-tutorial-region"]'),
		'Should remove the box at the end of the step'
	)

	const missing = await runTutorial(
		{ title: 't', steps: [{ type: 'highlight', target: ['a', 'nope'], title: 'x', text: 'x' }] },
		{ targetTimeoutMs: 200 }
	)
	test.equal(missing.status, 'error', 'Should end with an error when one of the targets is missing')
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
	holder.append('button').attr('data-testid', 'hidden').style('display', 'none')

	const missing = await runTutorial(
		{ title: 't', steps: [{ type: 'highlight', target: 'nope', title: 'x', text: 'x' }] },
		{ targetTimeoutMs: 150 }
	)
	test.equal(missing.status, 'error', 'Should end with an error for a target that is not in the page')
	test.true(
		missing.status == 'error' && missing.message.includes('data-testid="nope"'),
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

tape('a highlight step uses the first visible element with the testid', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	// like a hidden tab that has an element with the same testid as the one on the shown tab
	holder.append('button').attr('data-testid', 'twin').style('display', 'none')
	holder.append('button').attr('data-testid', 'twin').attr('id', 'shown').text('shown')
	const result = runTutorial({ title: 't', steps: [{ type: 'highlight', target: 'twin', title: 'Twin', text: 'x' }] })

	await until(
		() => document.querySelector('.driver-active-element')?.id == 'shown',
		'the shown element to be highlighted'
	)
	test.pass('Should highlight the visible element, not the hidden one')
	;(document.querySelector('.driver-popover-close-btn') as HTMLElement).click()
	await result
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a step type without a handler ends the tour with an error', async test => {
	test.timeoutAfter(5000)
	const result = await runTutorial({
		title: 't',
		steps: [{ type: 'bogus' } as any]
	})
	test.deepEqual(
		result,
		{ status: 'error', stepIndex: 0, message: "unsupported tutorial step type 'bogus'" },
		'Should end with an error that names the step type and index'
	)
	test.end()
})

tape('a step type that is a property of Object is not a step type', async test => {
	test.timeoutAfter(5000)
	const result = await runTutorial({ title: 't', steps: [{ type: 'constructor' } as any] })
	test.deepEqual(
		result,
		{ status: 'error', stepIndex: 0, message: "unsupported tutorial step type 'constructor'" },
		'Should end with an error instead of calling Object as a handler'
	)
	test.end()
})

tape('dispatch steps run a copy of the action, and later plot_ actions get the id of the plot', async test => {
	test.timeoutAfter(5000)
	const app = await getApp()
	const createAction = { type: 'plot_create', config: { chartType: 'summary' } }
	const tutorial: TestTour = {
		title: 't',
		steps: [
			{ type: 'dispatch', action: { type: 'app_refresh', state: { appWait: 7 } } },
			{ type: 'dispatch', action: createAction },
			{ type: 'dispatch', action: { type: 'plot_edit', config: { settings: { size: 2 } } } },
			// an id that is given is kept, so this edits no plot of the tour
			{ type: 'dispatch', action: { type: 'plot_edit', id: 'other', config: { settings: { size: 99 } } } }
		]
	}

	const result = await runTutorial(tutorial, { app })

	test.deepEqual(result, { status: 'done' }, 'Should end with status done')
	const state = app.getState()
	test.equal(state.appWait, 7, 'Should dispatch the first action')
	test.deepEqual(
		state.plots,
		[{ id: 'plot_1', chartType: 'summary', settings: { size: 2 } }],
		'Should create the plot, and edit it by the id that the edit action did not have'
	)
	test.false('id' in createAction, 'Should not change the action in the tour config')
	test.end()
})

tape('a highlight step with advanceOn a chartType moves on when the user makes a new plot of it', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	addTargets(holder, 'tree')
	const app = await getApp()
	// a plot of that chartType from before the step does not move the tour on
	await app.dispatch({ type: 'plot_create', config: { chartType: 'summary' } })
	const result = runTutorial(
		{
			title: 't',
			steps: [
				{
					type: 'highlight',
					target: 'tree',
					title: 'Pick one',
					text: 'x',
					advanceOn: { chartType: ['survival', 'summary'] }
				},
				{ type: 'dispatch', action: { type: 'plot_edit', config: { settings: { size: 4 } } } }
			]
		},
		{ app }
	)
	await until(() => popoverTitle() == 'Pick one', 'the highlight step')
	test.equal(
		getComputedStyle(document.querySelector('.driver-popover-next-btn') as Element).display,
		'none',
		'Should not show a next button'
	)
	await new Promise(r => setTimeout(r, 300))
	test.equal(popoverTitle(), 'Pick one', 'Should not move on for a plot that was there before')

	await app.dispatch({ type: 'plot_create', config: { chartType: 'summary' } })
	test.deepEqual(await result, { status: 'done' }, 'Should move on when a new plot is made')
	test.deepEqual(
		app.getState().plots.map(p => [p.id, p.settings?.size]),
		[
			['plot_1', undefined],
			['plot_2', 4]
		],
		'Should make the new plot the plot of the tour'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('dispatch steps end the tour with an error when they cannot run', async test => {
	test.timeoutAfter(5000)
	const noApp = await runTutorial({ title: 't', steps: [{ type: 'dispatch', action: { type: 'tab_set' } }] })
	test.equal(noApp.status == 'error' && noApp.message.includes('needs the app'), true, 'Should need the app')

	const app = await getApp()
	const noPlot = await runTutorial(
		{ title: 't', steps: [{ type: 'dispatch', action: { type: 'plot_edit', config: {} } }] },
		{ app }
	)
	test.equal(
		noPlot.status == 'error' && noPlot.message.includes('no earlier step made or found a plot'),
		true,
		'Should not edit a plot when there is none for the tour'
	)

	// the app does not reject a dispatch that fails, such as for a chart type it cannot create, so this one just does nothing
	const none: any = { getState: () => ({ plots: [] }), dispatch: async () => {} }
	const noCreate = await runTutorial(
		{ title: 't', steps: [{ type: 'dispatch', action: { type: 'plot_create', config: { chartType: 'x' } } }] },
		{ app: none }
	)
	test.equal(
		noCreate.status == 'error' && noCreate.message.includes('did not create a plot'),
		true,
		'Should end with an error when plot_create makes no plot'
	)

	// the app prints the error of an action that fails and resolves, and the result says that it failed
	const failing: any = {
		getState: () => ({ plots: [] }),
		dispatch: async () => ({ error: new Error('no such action') })
	}
	const failed = await runTutorial(
		{
			title: 't',
			steps: [
				{ type: 'dispatch', action: { type: 'tab_typo' } },
				{ type: 'info', title: 'x', text: 'x' }
			]
		},
		{ app: failing }
	)
	test.deepEqual(
		failed,
		{ status: 'error', stepIndex: 0, message: 'the tab_typo action failed: no such action' },
		'Should end the tour with the error of an action that failed'
	)

	// the real app, with an action that its store cannot run
	const realFailed = await runTutorial(
		{ title: 't', steps: [{ type: 'dispatch', action: { type: 'tab_typo' } }] },
		{ app }
	)
	test.equal(
		realFailed.status == 'error' && realFailed.message.includes('the tab_typo action failed'),
		true,
		'Should end the tour when the app cannot run the action'
	)
	test.end()
})

tape('waitFor steps wait for a target and for a plot of a chartType', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	const app = await getApp()
	const result = runTutorial(
		{
			title: 't',
			steps: [
				{ type: 'waitFor', target: 'later' },
				{ type: 'waitFor', chartType: 'summary' },
				{ type: 'dispatch', action: { type: 'plot_edit', config: { settings: { size: 3 } } } }
			]
		},
		{ app }
	)
	// like the user opening a menu and then picking a term
	setTimeout(() => addTargets(holder, 'later'), 150)
	setTimeout(() => app.dispatch({ type: 'plot_create', config: { chartType: 'summary' } }), 400)

	test.deepEqual(await result, { status: 'done' }, 'Should continue once the target and the plot are there')
	test.deepEqual(
		app.getState().plots,
		[{ id: 'plot_1', chartType: 'summary', settings: { size: 3 } }],
		'Should make the plot that the user created the plot of the tour'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('waitFor steps end the tour with an error on a timeout or without a condition', async test => {
	test.timeoutAfter(5000)
	const app = await getApp()

	const target = await runTutorial({ title: 't', steps: [{ type: 'waitFor', target: 'never', timeoutMs: 100 }] })
	test.equal(
		target.status == 'error' && target.message.includes('data-testid="never" did not appear within 100 ms'),
		true,
		'Should name the target and the time it waited'
	)

	const plot = await runTutorial(
		{ title: 't', steps: [{ type: 'waitFor', chartType: 'summary', timeoutMs: 100 }] },
		{ app }
	)
	test.equal(
		plot.status == 'error' && plot.message.includes("chartType 'summary' did not appear"),
		true,
		'Should name the chartType'
	)

	const none = await runTutorial({ title: 't', steps: [{ type: 'waitFor' }] })
	test.equal(
		none.status == 'error' && none.message.includes('needs a target or a chartType'),
		true,
		'Should need a condition'
	)
	test.end()
})

tape('waitFor steps with a target and a chartType need both at the same time, under one timeout', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	const app = await getApp()
	const step = { type: 'waitFor', target: 'menu', chartType: 'summary', timeoutMs: 600 } as const

	// the target is gone before the plot is made
	addTargets(holder, 'menu')
	setTimeout(() => holder.selectAll('[data-testid="menu"]').remove(), 100)
	setTimeout(() => app.dispatch({ type: 'plot_create', config: { chartType: 'summary' } }), 300)
	const start = Date.now()
	const result = await runTutorial({ title: 't', steps: [step] }, { app })
	const elapsed = Date.now() - start
	test.equal(
		result.status == 'error' && result.message.includes('data-testid="menu"') && result.message.includes("'summary'"),
		true,
		'Should not continue when the target is gone by the time the plot exists, and name both conditions'
	)
	test.equal(elapsed < 900, true, `Should use one timeout for both conditions, not one each (took ${elapsed} ms)`)

	// the plot of the failed run is still there, and the target comes back
	setTimeout(() => addTargets(holder, 'menu'), 100)
	test.deepEqual(
		await runTutorial({ title: 't', steps: [step] }, { app }),
		{ status: 'done' },
		'Should continue when both are there at the same time'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('aborting the signal ends the tour at the running step and removes what it drew', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	addTargets(holder, 'a', 'b')
	const app = await getApp()
	const drawn = () => document.querySelector('.driver-popover, .driver-overlay, [data-testid="sjpp-tutorial-region"]')

	// an info step
	let abort = new AbortController()
	let result = runTutorial(
		{ title: 't', steps: [{ type: 'info', title: 'Hello', text: 'x' }] },
		{ signal: abort.signal }
	)
	await until(() => popoverTitle() == 'Hello', 'the info step')
	abort.abort()
	test.deepEqual(await result, { status: 'closed', stepIndex: 0 }, 'Should close at an info step')
	test.equal(drawn(), null, 'Should remove the popover')

	// a highlight step with several targets
	abort = new AbortController()
	result = runTutorial(
		{ title: 't', steps: [{ type: 'highlight', target: ['a', 'b'], title: 'Both', text: 'x', advanceOn: 'click' }] },
		{ signal: abort.signal }
	)
	await until(() => popoverTitle() == 'Both', 'the highlight step')
	abort.abort()
	test.deepEqual(await result, { status: 'closed', stepIndex: 0 }, 'Should close at a highlight step')
	test.equal(drawn(), null, 'Should remove the popover and the box')
	test.equal(
		document.querySelector('.driver-allowed-element'),
		null,
		'Should give the elements back their own pointer events'
	)

	// a highlight step that waits for a plot, and a waitFor step that waits for a target
	for (const step of [
		{ type: 'highlight', target: 'a', title: 'Plot', text: 'x', advanceOn: { chartType: 'summary' } },
		{ type: 'waitFor', target: 'never', timeoutMs: 60000 },
		{ type: 'waitFor', chartType: 'summary', timeoutMs: 60000 },
		{ type: 'highlight', target: 'never', title: 'x', text: 'x' }
	] as any[]) {
		abort = new AbortController()
		const start = Date.now()
		result = runTutorial({ title: 't', steps: [step] }, { app, signal: abort.signal })
		setTimeout(() => abort.abort(), 150)
		test.deepEqual(
			await result,
			{ status: 'closed', stepIndex: 0 },
			`Should close at a ${step.type} step that is waiting`
		)
		test.equal(Date.now() - start < 1000, true, 'Should not wait for the timeout')
	}

	// a signal that is aborted already never starts the tour
	abort = new AbortController()
	abort.abort()
	test.deepEqual(
		await runTutorial({ title: 't', steps: [{ type: 'info', title: 'Hello', text: 'x' }] }, { signal: abort.signal }),
		{ status: 'closed', stepIndex: 0 },
		'Should not show a step'
	)
	test.equal(drawn(), null, 'Should not draw anything')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a plot_create step finds its plot by the id that the store gave the action', async test => {
	test.timeoutAfter(5000)
	const app = await getApp()
	// another plot is made while the action is dispatched, and before it
	const busyApp = {
		getState: () => app.getState(),
		dispatch: async action => {
			if (action.type == 'plot_create') await app.dispatch({ type: 'plot_create', config: { chartType: 'unrelated' } })
			return app.dispatch(action)
		}
	} as any
	const result = await runTutorial(
		{
			title: 't',
			steps: [
				// a child plot is a plot of the tour too
				{ type: 'dispatch', action: { type: 'plot_create', config: { chartType: 'summary', parentId: 'parent' } } },
				{ type: 'dispatch', action: { type: 'plot_edit', config: { settings: { size: 4 } } } }
			]
		},
		{ app: busyApp }
	)

	test.deepEqual(result, { status: 'done' }, 'Should find a child plot that was created')
	test.deepEqual(
		app.getState().plots.map(p => [p.chartType, p.settings?.size]),
		[
			['unrelated', undefined],
			['summary', 4]
		],
		'Should edit the plot of the step, not the one that was made at the same time'
	)
	test.end()
})

tape('a highlight step that waits for the user lets the mouse reach menus that open during the step', async test => {
	test.timeoutAfter(5000)
	const holder = getHolder()
	addTargets(holder, 'a')
	const app = await getApp()
	// a menu is in the body from the start, hidden, like the tip of a chart button
	const early = new Menu({ padding: '10px' })
	const earlyZ = early.d.style('z-index')
	early.d.append('div').text('early picker')
	const hit = (menu: Menu) => {
		const r = (menu.d.node() as HTMLElement).getBoundingClientRect()
		return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
	}
	const open = (menu: Menu, left: number) => {
		menu.d.style('display', 'block').style('position', 'fixed').style('left', `${left}px`).style('top', '200px')
	}

	const result = runTutorial(
		{
			title: 't',
			steps: [{ type: 'highlight', target: 'a', title: 'Chart', text: 'x', advanceOn: { chartType: 'summary' } }]
		},
		{ app }
	)
	await until(() => popoverTitle() == 'Chart', 'the highlight step')
	open(early, 50)
	test.equal(
		hit(early)?.closest('.sja_menu_div'),
		early.d.node(),
		'Should let the mouse reach a menu that was there already'
	)
	const late = new Menu({ padding: '10px' })
	late.d.append('div').text('late picker')
	open(late, 300)
	await new Promise(r => setTimeout(r, 50))
	test.equal(
		hit(late)?.closest('.sja_menu_div'),
		late.d.node(),
		'Should let the mouse reach a menu that is made during the step'
	)

	app.dispatch({ type: 'plot_create', config: { chartType: 'summary' } })
	test.deepEqual(await result, { status: 'done' }, 'Should move on when the plot is made')
	test.equal(
		document.querySelector('.driver-allowed-element'),
		null,
		'Should stop allowing the menus when the step ends'
	)
	test.equal(early.d.style('z-index'), earlyZ, 'Should give the menu its own z-index back')
	const after = new Menu()
	test.equal(after.d.classed('driver-allowed-element'), false, 'Should not allow a menu that is made after the step')
	early.d.remove()
	late.d.remove()
	after.d.remove()
	if (test['_ok']) holder.remove()
	test.end()
})

tape(
	'a target with visibility hidden or collapse is not found, also before a visible element with the same testid',
	async test => {
		test.timeoutAfter(5000)
		const holder = getHolder()
		holder.html(
			`<button data-testid="t1" style="visibility:hidden">hidden</button>
		<button data-testid="t2" style="visibility:collapse">collapse</button>
		<div style="visibility:hidden"><button data-testid="t3">in a hidden parent</button></div>
		<div style="visibility:hidden"><button data-testid="t4" style="visibility:visible">shows itself</button></div>
		<button data-testid="dup" style="visibility:hidden">hidden duplicate</button>
		<button data-testid="dup">visible duplicate</button>`
		)
		for (const id of ['t1', 't2', 't3']) {
			const result = await runTutorial({ title: 't', steps: [{ type: 'waitFor', target: id, timeoutMs: 100 }] })
			test.equal(result.status, 'error', `Should not find '${id}', which is not visible`)
		}
		test.deepEqual(
			await runTutorial({ title: 't', steps: [{ type: 'waitFor', target: 't4', timeoutMs: 100 }] }),
			{ status: 'done' },
			'Should find an element that shows itself in a hidden parent'
		)

		// the visible one of two with the same testid is highlighted, not the first
		const result = runTutorial({
			title: 't',
			steps: [{ type: 'highlight', target: 'dup', title: 'Dup', text: 'x', advanceOn: 'click' }]
		})
		await until(() => popoverTitle() == 'Dup', 'the highlight step')
		test.equal(
			document.querySelector('.driver-active-element')?.textContent,
			'visible duplicate',
			'Should highlight the visible duplicate'
		)
		;(document.querySelector('.driver-active-element') as HTMLElement).click()
		test.deepEqual(await result, { status: 'done' }, 'Should move on when it is clicked')
		if (test['_ok']) holder.remove()
		test.end()
	}
)
