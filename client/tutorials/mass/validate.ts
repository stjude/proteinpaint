import type { TutorialStep } from '#types'

/*
Checks a tour, as it is after the overrides of a dataset are applied. A mistake in an override is found here, when the
about tab loads, instead of in the middle of a tour. The check is of the shape of a tour, not of its words: whether a
target exists on the page is found by the e2e test of the tour.

To support a new step type, add it to the TutorialStep type in shared/types, and then to stepValidators and
stepFields below (tsc fails until you do).
*/

type StepType = TutorialStep['type']

/** returns a message for each problem, each starting with where it is, such as `steps[2] (pick-variable): has no title`.
 * [] if there is none */
export function getTourErrors(tour: any): string[] {
	if (!isObject(tour)) return ['the tour is not an object']
	const errors: string[] = []
	if (!isNonEmptyString(tour.title)) errors.push('has no title')
	if (tour.subtitle !== undefined && typeof tour.subtitle != 'string') errors.push('subtitle is not a string')
	if (!Array.isArray(tour.steps) || !tour.steps.length) return [...errors, 'has no steps']
	const ids = new Set<string>()
	for (const [i, step] of tour.steps.entries()) {
		const where = `steps[${i}]${isNonEmptyString(step?.id) ? ` (${step.id})` : ''}`
		errors.push(...getStepErrors(step, ids).map(e => `${where}: ${e}`))
	}
	return errors
}

// routes a step to the checker of its type
function getStepErrors(step: any, ids: Set<string>): string[] {
	if (!isObject(step)) return ['is not an object']
	// own keys only, so that a type such as 'constructor' is not a step type
	if (!Object.prototype.hasOwnProperty.call(stepValidators, step.type))
		return [`has an unsupported type '${step.type}'`]
	const type = step.type as StepType
	const errors: string[] = []
	if (!isNonEmptyString(step.id)) errors.push('has no id')
	else if (ids.has(step.id)) errors.push(`has the id '${step.id}' of another step`)
	else ids.add(step.id)
	for (const field of Object.keys(step)) {
		if (!stepFields[type].includes(field)) errors.push(`has the field '${field}', which a '${type}' step does not use`)
	}
	return [...errors, ...stepValidators[type](step)]
}

/** a checker for each step type returns the problems of a step, [] if none. Typed by the step types, so that a type
 * without a checker does not compile */
const stepValidators: { [type in StepType]: (step: any) => string[] } = {
	info: validateInfoStep,
	highlight: validateHighlightStep,
	dispatch: validateDispatchStep,
	waitFor: validateWaitForStep
}

/** the fields that each step type has */
const stepFields: { [type in StepType]: string[] } = {
	info: ['id', 'type', 'title', 'text'],
	highlight: ['id', 'type', 'title', 'text', 'target', 'advanceOn', 'side'],
	dispatch: ['id', 'type', 'action'],
	waitFor: ['id', 'type', 'target', 'chartType', 'timeoutMs']
}

function validateInfoStep(step: any) {
	return requireStrings(step, ['title', 'text'])
}

function validateHighlightStep(step: any) {
	const errors = requireStrings(step, ['title', 'text'])
	const t = step.target
	if (!isNonEmptyString(t) && !isNonEmptyStringList(t)) errors.push('target is not a testid, or a list of testids')
	if (step.side !== undefined && !['top', 'right', 'bottom', 'left'].includes(step.side)) {
		errors.push(`side is ${JSON.stringify(step.side)}, not 'top', 'right', 'bottom' or 'left'`)
	}
	const a = step.advanceOn
	const isPlot = isObject(a) && (isNonEmptyString(a.chartType) || isNonEmptyStringList(a.chartType))
	const isVisible = isObject(a) && isNonEmptyString(a.visible)
	if (a !== undefined && a != 'next' && a != 'click' && !isPlot && !isVisible) {
		errors.push(`advanceOn is ${JSON.stringify(a)}, not 'next', 'click', {chartType} or {visible}`)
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

function isNonEmptyStringList(x: any): boolean {
	return Array.isArray(x) && x.length > 0 && x.every(isNonEmptyString)
}
