import type { TutorialEntry } from '#types'

/*
Checks the massNav.tabs.about.tutorials config of a dataset, which is JSON from the server and not checked
by the type system. A tour that is not valid is left out, with a message for each problem that it has, so that
a mistake in one tour does not hide the others, and is reported to the developer instead of failing in the
middle of a tour.

Each step type has its own validator in stepValidators. Add one for each step type that the runner handles
(a test checks that they match).
*/

export type ValidatedTutorials = {
	/** the tours that have no problems */
	tutorials: TutorialEntry[]
	/** one message for each problem, each starting with where it is, such as `tutorials.items[1] steps[2]` */
	errors: string[]
}

/** returns the problems of a step, [] if none */
type StepValidator = (step: any) => string[]

export function validateTutorials(config: any): ValidatedTutorials {
	const result: ValidatedTutorials = { tutorials: [], errors: [] }
	if (!Array.isArray(config?.items)) {
		result.errors.push('tutorials.items is not an array')
		return result
	}
	for (const [i, tutorial] of config.items.entries()) {
		const errors = validateTutorial(tutorial)
		if (errors.length) result.errors.push(...errors.map(e => `tutorials.items[${i}] ${e}`))
		else result.tutorials.push(tutorial)
	}
	return result
}

function validateTutorial(tutorial: any): string[] {
	if (!isObject(tutorial)) return ['is not an object']
	const errors: string[] = []
	if (!isNonEmptyString(tutorial.title)) errors.push('has no title')
	if (tutorial.subtitle !== undefined && typeof tutorial.subtitle != 'string') errors.push('subtitle is not a string')
	if (!Array.isArray(tutorial.steps) || !tutorial.steps.length) {
		errors.push('has no steps')
		return errors
	}
	for (const [i, step] of tutorial.steps.entries()) {
		errors.push(...validateStep(step).map(e => `steps[${i}]: ${e}`))
	}
	return errors
}

// routes a step to the validator of its type
function validateStep(step: any): string[] {
	if (!isObject(step)) return ['is not an object']
	// own keys only, so that a type such as 'constructor' is not a step type
	if (!Object.prototype.hasOwnProperty.call(stepValidators, step.type))
		return [`has an unsupported type '${step.type}'`]
	return stepValidators[step.type](step)
}

export const stepValidators: { [type: string]: StepValidator } = {
	info: validateInfoStep,
	highlight: validateHighlightStep,
	dispatch: validateDispatchStep,
	waitFor: validateWaitForStep
}

function validateInfoStep(step: any) {
	return requireStrings(step, ['title', 'text'])
}

function validateHighlightStep(step: any) {
	const errors = requireStrings(step, ['target', 'title', 'text'])
	const a = step.advanceOn
	const isPlot = isObject(a) && isNonEmptyString(a.chartType)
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
