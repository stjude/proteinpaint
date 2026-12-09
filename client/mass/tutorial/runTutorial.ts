import type { Tutorial, TutorialStep } from '#types'
import { createTourDriver, type TourDriver } from './tourDriver.ts'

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
	/** how long a highlighted element may take to appear, such as after the click that opens its menu. default 3000 */
	targetTimeoutMs?: number
}

type StepCtx = { driver: TourDriver; isLast: boolean; targetTimeoutMs: number }
type StepOutcome = 'next' | 'closed'
type StepHandler<T extends TutorialStep> = (step: T, ctx: StepCtx) => Promise<StepOutcome>

const defaultTargetTimeoutMs = 3000

export async function runTutorial(tutorial: Tutorial, opts: RunOpts = {}): Promise<TutorialResult> {
	const targetTimeoutMs = opts.targetTimeoutMs ?? defaultTargetTimeoutMs
	let driver: TourDriver | undefined
	let stepIndex = 0
	try {
		driver = await createTourDriver()
		for (; stepIndex < tutorial.steps.length; stepIndex++) {
			const isLast = stepIndex == tutorial.steps.length - 1
			const outcome = await runStep(tutorial.steps[stepIndex], { driver, isLast, targetTimeoutMs })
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

// routes a step to the handler of its type
function runStep(step: TutorialStep, ctx: StepCtx): Promise<StepOutcome> {
	const handler = stepHandlers[step.type] as StepHandler<TutorialStep> | undefined
	if (!handler) throw new Error(`unsupported tutorial step type '${step.type}'`)
	return handler(step, ctx)
}

const stepHandlers: { [type: string]: StepHandler<any> } = {
	info: runInfoStep,
	highlight: runHighlightStep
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
	const element = await findTarget(step.target, ctx.targetTimeoutMs)
	const advanceOnClick = step.advanceOn == 'click'
	return new Promise<StepOutcome>(resolve => {
		// removes the click listener once the step is over, whichever way it ends
		const listener = new AbortController()
		const finish = (outcome: StepOutcome) => {
			listener.abort()
			resolve(outcome)
		}
		if (advanceOnClick) element.addEventListener('click', () => finish('next'), { signal: listener.signal })
		ctx.driver.show({
			element,
			title: step.title,
			text: step.text,
			showNext: !advanceOnClick,
			isLast: ctx.isLast,
			onNext: () => finish('next'),
			onClose: () => finish('closed')
		})
	})
}

/** the visible element with this data-tutorial value. Waits for it to appear, then throws if it did not in time */
export async function findTarget(target: string, timeoutMs: number): Promise<Element> {
	const selector = `[data-tutorial="${CSS.escape(target)}"]`
	const start = Date.now()
	while (true) {
		const element = document.querySelector(selector)
		// an element that is hidden, such as in a closed tab, has no box to highlight
		if (element && element.getClientRects().length) return element
		if (Date.now() - start >= timeoutMs) {
			throw new Error(`no visible element with data-tutorial="${target}" appeared within ${timeoutMs} ms`)
		}
		await new Promise(r => setTimeout(r, 50))
	}
}
