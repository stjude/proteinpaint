import type { TutorialEntry, TutorialStep } from '#types'
import type { AppApi } from '#rx'
import { createTourDriver, type TourDriver } from './tourDriver.ts'
import { chartButtonPrefix, resolveTarget } from './chartButtonTarget.ts'

/*
Runs a guided tour, one step at a time: shows a step, waits for the user to move on, then shows the next.
Resolves with how the tour ended, and does not throw, so that the caller decides what to tell the user.

Each step type has its own handler in stepHandlers. Add a step type by adding a handler there.
*/

export type TutorialResult =
	| { status: 'done' }
	/** the user closed the tour before the last step */
	| { status: 'closed'; stepIndex: number }
	| { status: 'error'; stepIndex: number; message: string }

type RunOpts = {
	/** the mass app. Needed by the steps that dispatch an action or look at the plots */
	app?: AppApi
	/** how long a highlighted element may take to appear, such as after the click that opens its menu. default 3000 */
	targetTimeoutMs?: number
	/** aborting ends the tour at the step that is running, with status 'closed', and removes what the tour drew */
	signal?: AbortSignal
}

/** what a step handler gets. plotId changes as the steps run: the plot that the tour is about */
type StepCtx = {
	driver: TourDriver
	app?: AppApi
	isLast: boolean
	targetTimeoutMs: number
	signal: AbortSignal
	plotId?: string
	/** the plot sandboxes that were open when the tour started. Elements in them are not the tour's targets */
	oldSandboxes: Set<Element>
}
type StepOutcome = 'next' | 'closed'
type StepHandler<T extends TutorialStep> = (step: T, ctx: StepCtx) => Promise<StepOutcome>

/** the box of a plot, which has the controls and the chart of the plot (client/dom/sandbox.ts) */
const sandboxSelector = '.sjpp-sandbox'
const defaultTargetTimeoutMs = 3000
const defaultWaitForTimeoutMs = 5000

export async function runTutorial(tutorial: TutorialEntry, opts: RunOpts = {}): Promise<TutorialResult> {
	const ctx: Omit<StepCtx, 'driver' | 'isLast'> = {
		app: opts.app,
		targetTimeoutMs: opts.targetTimeoutMs ?? defaultTargetTimeoutMs,
		signal: opts.signal ?? new AbortController().signal,
		oldSandboxes: new Set(document.querySelectorAll(sandboxSelector))
	}
	let driver: TourDriver | undefined
	let stepIndex = 0
	try {
		if (ctx.signal.aborted) return { status: 'closed', stepIndex }
		driver = await createTourDriver()
		for (; stepIndex < tutorial.steps.length; stepIndex++) {
			if (ctx.signal.aborted) return { status: 'closed', stepIndex }
			const isLast = stepIndex == tutorial.steps.length - 1
			// the same ctx object for every step, so that a step can leave something for the next ones
			Object.assign(ctx, { driver, isLast })
			const outcome = await runStep(tutorial.steps[stepIndex], ctx as StepCtx)
			driver.destroy()
			if (outcome == 'closed') return { status: 'closed', stepIndex }
		}
		return { status: 'done' }
	} catch (e: any) {
		console.error('tutorial stopped at step', stepIndex, e)
		return { status: 'error', stepIndex, message: e?.message || String(e) }
	} finally {
		driver?.destroy()
	}
}

// routes a step to the handler of its type. An abort of the signal settles the step as closed, whatever it waits for
async function runStep(step: TutorialStep, ctx: StepCtx): Promise<StepOutcome> {
	// own keys only, so that a type such as 'constructor' is not a step type
	if (!Object.prototype.hasOwnProperty.call(stepHandlers, step.type))
		throw new Error(`unsupported tutorial step type '${step.type}'`)
	const stop = new AbortController()
	const aborted = new Promise<StepOutcome>(resolve =>
		ctx.signal.addEventListener('abort', () => resolve('closed'), { once: true, signal: stop.signal })
	)
	try {
		return await Promise.race([(stepHandlers[step.type] as StepHandler<TutorialStep>)(step, ctx), aborted])
	} catch (e) {
		// a step that was waiting when the abort came may fail for that reason, which is not an error of the tour
		if (ctx.signal.aborted) return 'closed'
		throw e
	} finally {
		stop.abort()
	}
}

// a mapped type, so that a new TutorialStep type fails to compile until it has a handler
const stepHandlers: { [T in TutorialStep['type']]: StepHandler<Extract<TutorialStep, { type: T }>> } = {
	info: runInfoStep,
	highlight: runHighlightStep,
	dispatch: runDispatchStep,
	waitFor: runWaitForStep
}

function runInfoStep(step: Extract<TutorialStep, { type: 'info' }>, ctx: StepCtx) {
	return new Promise<StepOutcome>(resolve => {
		ctx.driver.show({
			title: step.title,
			text: step.text,
			isLast: ctx.isLast,
			onNext: () => resolve('next'),
			onClose: () => resolve('closed')
		})
	})
}

async function runHighlightStep(step: Extract<TutorialStep, { type: 'highlight' }>, ctx: StepCtx) {
	const testIds = (Array.isArray(step.target) ? step.target : [step.target]).map(t => getTarget(t, ctx))
	const elements = await Promise.all(
		testIds.map(id => findTarget(id, ctx.targetTimeoutMs, ctx.signal, ctx.oldSandboxes))
	)
	if (ctx.signal.aborted) throw new Error('the tutorial was aborted')
	const advanceOnClick = step.advanceOn == 'click'
	const advanceOnPlot =
		typeof step.advanceOn == 'object' && 'chartType' in step.advanceOn ? [step.advanceOn.chartType].flat() : undefined
	const advanceOnVisible =
		typeof step.advanceOn == 'object' && 'visible' in step.advanceOn ? step.advanceOn.visible : undefined
	// a plot that is already there does not count, only the one that the user makes during this step
	const app = advanceOnPlot ? getApp(ctx, 'advanceOn chartType') : undefined
	const plotsBefore = new Set(app ? getPlots(app).map(p => p.id) : [])
	return new Promise<StepOutcome>(resolve => {
		// stops the click listener and the plot check once the step is over, whichever way it ends
		const listener = new AbortController()
		// several elements are highlighted through a box over all of them, which is removed with the step
		const region = elements.length > 1 ? addRegion(elements, listener.signal) : undefined
		if (region) allowInteraction(elements, listener.signal)
		// the user may act on the element, and what that opens, such as the menu of a chart button, is outside of it
		allowMenus(listener.signal)
		const finish = (outcome: StepOutcome) => {
			listener.abort()
			region?.remove()
			resolve(outcome)
		}
		// the tour is aborted: the same as the user closing it
		ctx.signal.addEventListener('abort', () => finish('closed'), { once: true, signal: listener.signal })
		if (advanceOnClick) {
			for (const e of elements) e.addEventListener('click', () => finish('next'), { signal: listener.signal })
		}
		if (app && advanceOnPlot) {
			void watchForNewPlot(app, advanceOnPlot, plotsBefore, listener.signal).then(plot => {
				if (!plot) return
				ctx.plotId = plot.id
				finish('next')
			})
		}
		if (advanceOnVisible) {
			void waitUntil(() => findVisible(advanceOnVisible, ctx.oldSandboxes), Infinity, '', listener.signal).then(
				() => finish('next'),
				() => {} // the step ended first
			)
		}
		ctx.driver.show({
			element: region || elements[0],
			title: step.title,
			text: step.text,
			side: step.side,
			showNext: !advanceOnClick && !advanceOnPlot && !advanceOnVisible,
			isLast: ctx.isLast,
			onNext: () => finish('next'),
			onClose: () => finish('closed')
		})
	})
}

// the action is a copy, since the app may change what it is given, and the config is shared by every run of the tour
async function runDispatchStep(step: Extract<TutorialStep, { type: 'dispatch' }>, ctx: StepCtx): Promise<StepOutcome> {
	const app = getApp(ctx, 'dispatch')
	const action = structuredClone(step.action)
	if (action.type == 'plot_create') {
		// the store gives the new plot its id, and writes it to the action during the dispatch. Matching the plot by that
		// id, not by what is new, keeps another plot made in the meantime, or a child plot, from being taken for it
		await dispatchAction(app, action)
		const created = action.id && getPlots(app).find(p => p.id == action.id)
		if (!created) throw new Error('the plot_create action did not create a plot')
		ctx.plotId = created.id
	} else {
		if (action.type.startsWith('plot_') && !action.id) {
			if (!ctx.plotId) throw new Error(`the ${action.type} action has no id, and no earlier step made or found a plot`)
			action.id = ctx.plotId
		}
		await dispatchAction(app, action)
	}
	return 'next'
}

async function runWaitForStep(step: Extract<TutorialStep, { type: 'waitFor' }>, ctx: StepCtx): Promise<StepOutcome> {
	if (!step.target && !step.chartType) throw new Error('a waitFor step needs a target or a chartType')
	const timeoutMs = step.timeoutMs ?? defaultWaitForTimeoutMs
	const app = step.chartType ? getApp(ctx, 'waitFor chartType') : undefined
	const testId = step.target && getTarget(step.target, ctx)
	const what = [
		testId && `a visible element with data-testid="${testId}"`,
		step.chartType && `a plot of chartType '${step.chartType}'`
	]
		.filter(Boolean)
		.join(' and ')
	// one poll for all the conditions, under one deadline, so each must hold at the same time
	const found = await waitUntil(
		() => {
			const target = testId ? findVisible(testId, ctx.oldSandboxes) : undefined
			if (testId && !target) return
			const plot =
				app &&
				getPlots(app)
					.filter(p => p.chartType == step.chartType)
					.pop()
			if (app && !plot) return
			return { plot }
		},
		timeoutMs,
		what,
		ctx.signal
	)
	if (found.plot) ctx.plotId = found.plot.id
	return 'next'
}

/** the first plot of one of these chartTypes that is not one of the ids before, or undefined if the signal aborts first */
async function watchForNewPlot(app: AppApi, chartTypes: string[], before: Set<string>, signal: AbortSignal) {
	while (!signal.aborted) {
		const plot = getPlots(app).find(p => p.chartType && chartTypes.includes(p.chartType) && !before.has(p.id))
		if (plot) return plot
		await new Promise(r => setTimeout(r, 100))
	}
}

/** the data-testid of a target, which is the target itself, or the chart button that it names (chartButtonTarget.ts) */
function getTarget(target: string, ctx: StepCtx) {
	if (!target.startsWith(chartButtonPrefix)) return target
	return resolveTarget(target, getApp(ctx, 'a chart button target').getState())
}

/** dispatch() prints an error of the action and resolves, so this throws it, to end the tour instead of going on */
async function dispatchAction(app: AppApi, action: any) {
	const result = await app.dispatch(action)
	if (result?.error) {
		const message = (result.error as any)?.message || String(result.error)
		throw new Error(`the ${action.type} action failed: ${message}`)
	}
}

function getApp(ctx: StepCtx, what: string): AppApi {
	if (!ctx.app) throw new Error(`${what} needs the app, which runTutorial() did not get`)
	return ctx.app
}

/** driver.js turns off the mouse for everything on the page but the highlighted element and what is inside it. The
 * elements under the box of addRegion() are neither, so they are allowed back until the signal aborts */
function allowInteraction(elements: Element[], signal: AbortSignal) {
	const allowed = 'driver-allowed-element'
	// an element that was already allowed by something else keeps its class
	const added = elements.filter(e => !e.classList.contains(allowed))
	for (const e of added) e.classList.add(allowed)
	signal.addEventListener('abort', () => added.forEach(e => e.classList.remove(allowed)), { once: true })
}

/** puts the element above the overlay of driver.js, which covers a menu that has a z-index of its own, until the signal aborts */
function raise(e: HTMLElement, signal: AbortSignal) {
	const before = { value: e.style.getPropertyValue('z-index'), priority: e.style.getPropertyPriority('z-index') }
	// above the overlay, and below the popover of the tour
	e.style.setProperty('z-index', '10001', 'important')
	signal.addEventListener('abort', () => e.style.setProperty('z-index', before.value, before.priority), { once: true })
}

/** the menus of the page, the ones that are open and the ones that open later, take the mouse like the highlighted
 * element does, until the signal aborts. A menu is added to the body, so it is not inside the highlighted element */
function allowMenus(signal: AbortSignal) {
	const selector = '.sja_menu_div'
	const allow = (e: Element) => {
		allowInteraction([e], signal)
		raise(e as HTMLElement, signal)
	}
	document.querySelectorAll(selector).forEach(allow)
	const observer = new MutationObserver(records => {
		for (const r of records) for (const n of r.addedNodes) if (n instanceof Element && n.matches(selector)) allow(n)
	})
	observer.observe(document.body, { childList: true })
	signal.addEventListener('abort', () => observer.disconnect(), { once: true })
}

/** an empty box over the elements, for the popover to point at, since driver.js highlights one element.
 * It does not take clicks, and follows the elements when the window is resized, until the signal aborts */
function addRegion(elements: Element[], signal: AbortSignal): HTMLElement {
	const box = document.createElement('div')
	box.setAttribute('data-testid', 'sjpp-tutorial-region')
	Object.assign(box.style, { position: 'absolute', pointerEvents: 'none' })
	const place = () => {
		const rects = elements.map(e => e.getBoundingClientRect())
		const left = Math.min(...rects.map(r => r.left))
		const top = Math.min(...rects.map(r => r.top))
		Object.assign(box.style, {
			left: `${left + window.scrollX}px`,
			top: `${top + window.scrollY}px`,
			width: `${Math.max(...rects.map(r => r.right)) - left}px`,
			height: `${Math.max(...rects.map(r => r.bottom)) - top}px`
		})
	}
	place()
	window.addEventListener('resize', place, { signal })
	document.body.append(box)
	return box
}

function getPlots(app: AppApi): { id: string; chartType?: string; parentId?: string }[] {
	return app.getState()?.plots || []
}

/** the first visible element with this data-testid. Waits for it to appear, then throws if it did not in time */
export function findTarget(
	target: string,
	timeoutMs: number,
	signal?: AbortSignal,
	oldSandboxes?: Set<Element>
): Promise<Element> {
	return waitUntil(
		() => findVisible(target, oldSandboxes),
		timeoutMs,
		`a visible element with data-testid="${target}"`,
		signal
	)
}

/** An element in a plot that was open before the tour started is skipped, so that the form or chart that the tour
 * makes is not taken for it, such as a second analysis for the one that is already there. An element outside of a plot,
 * such as a tab or a menu, is not skipped */
function findVisible(target: string, oldSandboxes?: Set<Element>): Element | undefined {
	const selector = `[data-testid="${CSS.escape(target)}"]`
	// an element that is hidden, such as in a closed tab, has no box to highlight. One with visibility hidden or
	// collapse keeps its box, but the user cannot see or click it, so it is not a target either. The computed value
	// is inherited, so an element in a hidden parent is hidden, unless it shows itself
	return [...document.querySelectorAll(selector)].find(
		e =>
			e.getClientRects().length &&
			getComputedStyle(e).visibility == 'visible' &&
			!oldSandboxes?.has(e.closest(sandboxSelector) as Element)
	)
}

/** the first truthy result of check(), which is called until then. Throws if there is none in time, or when the signal aborts */
async function waitUntil<T>(
	check: () => T | undefined,
	timeoutMs: number,
	what: string,
	signal?: AbortSignal
): Promise<T> {
	const start = Date.now()
	while (true) {
		if (signal?.aborted) throw new Error('the tutorial was aborted')
		const result = check()
		if (result) return result
		if (Date.now() - start >= timeoutMs) throw new Error(`${what} did not appear within ${timeoutMs} ms`)
		await new Promise(r => setTimeout(r, 50))
	}
}
