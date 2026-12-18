import type { TutorialEntry, TutorialOverrides, TutorialStep } from '#types'

/*
Applies the overrides of a dataset to a tour. It does not change the tour that it is given, which is shared by every
dataset and every run. It finds the problems that only an override can have, such as a step id that the tour does not
have. What the result is as a tour, such as a step without a title, is for getTourErrors() in validate.ts.
*/

export type MergeResult = { kind: 'merged'; tour: TutorialEntry } | { kind: 'error'; errors: string[] }

export function mergeTour(tour: TutorialEntry, overrides: TutorialOverrides = {}): MergeResult {
	const errors: string[] = []
	let steps: TutorialStep[] = structuredClone(tour.steps)

	if (overrides.steps) {
		if (overrides.editSteps || overrides.insertSteps) {
			errors.push('overrides has steps, which replaces all the steps, and editSteps or insertSteps')
		}
		steps = structuredClone(overrides.steps)
	} else {
		steps = editSteps(steps, overrides.editSteps, errors)
		steps = insertSteps(steps, overrides.insertSteps, errors)
	}
	if (errors.length) return { kind: 'error', errors }

	const merged: TutorialEntry = { ...tour, steps }
	if (overrides.title !== undefined) merged.title = overrides.title
	if (overrides.subtitle !== undefined) merged.subtitle = overrides.subtitle
	return { kind: 'merged', tour: merged }
}

/** the steps with the edits of overrides.editSteps: an object replaces fields of the step with the id, null removes it */
function editSteps(steps: TutorialStep[], edits: TutorialOverrides['editSteps'], errors: string[]): TutorialStep[] {
	if (!edits) return steps
	// a Map, so that an id such as 'constructor' is not found in the prototype of the object
	const byId = new Map(Object.entries(edits))
	const found = errors.length
	for (const [stepId, edit] of byId) {
		if (!steps.some(s => s.id == stepId)) errors.push(`editSteps has the id '${stepId}', which the tour does not have`)
		for (const field of Object.keys(edit || {})) {
			if (field == 'id' || field == 'type') errors.push(`editSteps '${stepId}' changes the ${field}: replace the step`)
		}
	}
	if (errors.length > found) return steps
	return steps
		.filter(s => byId.get(s.id) !== null)
		.map(s => {
			const edit = byId.get(s.id)
			return edit ? ({ ...s, ...structuredClone(edit) } as TutorialStep) : s
		})
}

/** the steps with the lists of overrides.insertSteps, each after the step with its id */
function insertSteps(steps: TutorialStep[], inserts: TutorialOverrides['insertSteps'], errors: string[]) {
	for (const insert of inserts || []) {
		const i = steps.findIndex(s => s.id == insert.after)
		if (i == -1) {
			errors.push(`insertSteps goes after the id '${insert.after}', which the tour does not have`)
			continue
		}
		steps = [...steps.slice(0, i + 1), ...structuredClone(insert.steps), ...steps.slice(i + 1)]
	}
	return steps
}
