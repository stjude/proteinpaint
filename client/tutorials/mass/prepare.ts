import type { TutorialChoice, TutorialEntry } from '#types'
import { tours } from './tours/index.ts'
import { mergeTour } from './merge.ts'
import { getTourErrors } from './validate.ts'

/*
Gets the tours that a dataset chose ready to show: each tour of its id, with the overrides of the dataset applied,
and checked. It is what the about tab calls before it draws a card, so that a mistake in the dataset file is found
when the tab loads, and not in the middle of a tour. It does not load the engine, which is loaded when a tour starts.
*/

export type PreparedTours = {
	/** the tours that are fine, in the order of the dataset */
	tours: TutorialEntry[]
	/** a message for each tour that is not shown, starting with its id */
	errors: string[]
}

export function prepareTours(choices: TutorialChoice[]): PreparedTours {
	const prepared: PreparedTours = { tours: [], errors: [] }
	for (const choice of choices) {
		const result = prepareTour(choice)
		if (result.kind == 'ready') prepared.tours.push(result.tour)
		else prepared.errors.push(...result.errors.map(e => `tutorial '${choice?.id}': ${e}`))
	}
	return prepared
}

function prepareTour(choice: TutorialChoice) {
	if (typeof choice?.id != 'string') return { kind: 'error' as const, errors: ['has no id'] }
	// own ids only, so that an id such as 'constructor' is not a tour
	if (!Object.prototype.hasOwnProperty.call(tours, choice.id)) {
		return { kind: 'error' as const, errors: [`is not a tour, the ids are ${Object.keys(tours).join(', ')}`] }
	}
	try {
		const merged = mergeTour(tours[choice.id], choice.overrides)
		if (merged.kind == 'error') return merged
		const errors = getTourErrors(merged.tour)
		if (errors.length) return { kind: 'error' as const, errors }
		return { kind: 'ready' as const, tour: merged.tour }
	} catch (e) {
		return { kind: 'error' as const, errors: [e instanceof Error ? e.message : String(e)] }
	}
}
