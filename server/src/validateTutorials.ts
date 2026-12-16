import type { TutorialStep } from '#types'

/*
Checks the guided tours of a dataset, massNav.tabs.about.tutorials, once when the dataset loads, so that a mistake
in the dataset file stops the server from starting, with a message that says where the mistake is, instead of
showing up in the browser of a user in the middle of a tour. The client trusts this check and does not repeat it.

A tour is a title and a list of steps. A step has a type, and each type needs its own fields. To support a new step
type, add it to the TutorialStep type in shared/types, and then to stepValidators below (tsc fails until you do).

For developers and AI agents: before you change the fields that a tour may have, or how the client shows them, read
"Fields of a tour" in dev/tutorials/README.md of the sjpp repo, and follow it. Do not write its details here.
*/

/** called when a dataset loads. throws one message with every problem of the tours, if there are any */
export function mayValidateTutorials(ds) {
	const tutorials = ds.cohort?.massNav?.tabs?.about?.tutorials
	if (tutorials === undefined) return
	const errors = getTutorialErrors(tutorials)
	if (errors.length) throw `massNav.tabs.about.tutorials is not valid: ${errors.join('; ')}`
}

/** returns a message for each problem, each starting with where it is, such as `items[1] steps[2]: has no target`. [] if none */
export function getTutorialErrors(config: any): string[] {
	if (!Array.isArray(config?.items)) return ['items is not an array']
	const errors: string[] = []
	for (const [i, tutorial] of config.items.entries()) {
		errors.push(...getTutorialEntryErrors(tutorial).map(e => `items[${i}] ${e}`))
	}
	return errors
}

function getTutorialEntryErrors(tutorial: any): string[] {
	if (!isObject(tutorial)) return ['is not an object']
	const errors: string[] = []
	if (!isNonEmptyString(tutorial.title)) errors.push('has no title')
	if (tutorial.subtitle !== undefined && typeof tutorial.subtitle != 'string') errors.push('subtitle is not a string')
	if (!Array.isArray(tutorial.steps) || !tutorial.steps.length) {
		errors.push('has no steps')
		return errors
	}
	for (const [i, step] of tutorial.steps.entries()) {
		errors.push(...getStepErrors(step).map(e => `steps[${i}]: ${e}`))
	}
	return errors
}

// routes a step to the checker of its type
function getStepErrors(step: any): string[] {
	if (!isObject(step)) return ['is not an object']
	// own keys only, so that a type such as 'constructor' is not a step type
	if (!Object.prototype.hasOwnProperty.call(stepValidators, step.type))
		return [`has an unsupported type '${step.type}'`]
	return stepValidators[step.type as TutorialStep['type']](step)
}

/** a checker for each step type returns the problems of a step, [] if none. Typed by the step types, so that a type
 * without a checker does not compile */
type StepValidator = (step: any) => string[]
const stepValidators: { [type in TutorialStep['type']]: StepValidator } = {
	info: validateInfoStep,
	highlight: validateHighlightStep,
	dispatch: validateDispatchStep,
	waitFor: validateWaitForStep
}

function validateInfoStep(step: any) {
	return requireStrings(step, ['title', 'text'])
}

function validateHighlightStep(step: any) {
	const errors = requireStrings(step, ['title', 'text'])
	const t = step.target
	if (!isNonEmptyString(t) && !(Array.isArray(t) && t.length && t.every(isNonEmptyString))) {
		errors.push('target is not a testid, or a list of testids')
	}
	const a = step.advanceOn
	const isPlot =
		isObject(a) &&
		(isNonEmptyString(a.chartType) ||
			(Array.isArray(a.chartType) && a.chartType.length && a.chartType.every(isNonEmptyString)))
	if (a !== undefined && a != 'next' && a != 'click' && !isPlot) {
		errors.push(`advanceOn is ${JSON.stringify(a)}, not 'next', 'click' or {chartType}`)
	}
	return errors
}

function validateDispatchStep(step: any) {
	if (!isObject(step.action) || !isNonEmptyString(step.action.type)) return ['has no action with a type']
	return []
}

function validateWaitForStep(step: any) {
	const errors: string[] = []
	const { target, chartType } = step
	if (target === undefined && chartType === undefined) errors.push('needs a target or a chartType')
	if (target !== undefined && !isNonEmptyString(target)) errors.push('target is not a non-empty string')
	if (chartType !== undefined && !isNonEmptyString(chartType)) errors.push('chartType is not a non-empty string')
	if (step.timeoutMs !== undefined && !(Number.isFinite(step.timeoutMs) && step.timeoutMs > 0)) {
		errors.push('timeoutMs is not a positive number')
	}
	return errors
}

/** a message for each of the fields that is not a non-empty string */
function requireStrings(step: any, fields: string[]): string[] {
	return fields.filter(f => !isNonEmptyString(step[f])).map(f => `has no ${f}`)
}

function isObject(x: any): boolean {
	return x !== null && typeof x == 'object' && !Array.isArray(x)
}

function isNonEmptyString(x: any): boolean {
	return typeof x == 'string' && x.trim().length > 0
}
