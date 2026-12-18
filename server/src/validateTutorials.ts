/*
Checks the shape of the guided tours that a dataset chose, massNav.tabs.about.tutorials, when the dataset loads: a
list of tours, each with the id of a tour and optional overrides. A mistake is logged, with where it is, and does not
stop the server.

The server does not have the tours, which are in client/tutorials/mass, so it cannot check an id or the tour after the
overrides. The browser does, when the about tab loads, see client/tutorials/README.md.

For developers and AI agents: before you change the fields that a tour or an override may have, or how the client shows
them, read "Tutorials of a dataset" in ds/README.md of the sjpp repo, and follow it. Do not write its details here.
*/

const overrideKeys = ['title', 'subtitle', 'steps', 'editSteps', 'insertSteps']

/** called when a dataset loads. logs each problem of the config, if there are any */
export function mayValidateTutorials(ds) {
	const tutorials = ds.cohort?.massNav?.tabs?.about?.tutorials
	if (tutorials === undefined) return
	for (const error of getTutorialConfigErrors(tutorials)) {
		console.warn(`${ds.label || 'dataset'}: massNav.tabs.about.tutorials ${error}`)
	}
}

/** returns a message for each problem, each starting with where it is, such as `tours[1].overrides: has the key 'step'`.
 * [] if none */
export function getTutorialConfigErrors(config: any): string[] {
	if (!isObject(config)) return ['is not an object']
	if (!Array.isArray(config.tours)) return ['has no list of tours']
	const errors: string[] = []
	for (const [i, choice] of config.tours.entries()) {
		errors.push(...getChoiceErrors(choice).map(e => `tours[${i}]${e}`))
	}
	return errors
}

function getChoiceErrors(choice: any): string[] {
	if (!isObject(choice)) return [': is not an object']
	const errors: string[] = []
	if (typeof choice.id != 'string' || !choice.id.trim()) errors.push(': has no id')
	if (choice.overrides !== undefined) errors.push(...getOverrideErrors(choice.overrides).map(e => `.overrides: ${e}`))
	return errors
}

function getOverrideErrors(o: any): string[] {
	if (!isObject(o)) return ['is not an object']
	const errors: string[] = []
	for (const key of Object.keys(o)) {
		if (!overrideKeys.includes(key)) errors.push(`has the key '${key}', not one of ${overrideKeys.join(', ')}`)
	}
	for (const key of ['title', 'subtitle']) {
		if (o[key] !== undefined && typeof o[key] != 'string') errors.push(`${key} is not a string`)
	}
	if (o.steps !== undefined && !Array.isArray(o.steps)) errors.push('steps is not a list')
	if (o.editSteps !== undefined) {
		if (!isObject(o.editSteps)) errors.push('editSteps is not an object')
		else {
			for (const [id, edit] of Object.entries(o.editSteps)) {
				if (edit !== null && !isObject(edit)) errors.push(`editSteps '${id}' is not an object or null`)
			}
		}
	}
	if (o.insertSteps !== undefined) {
		if (!Array.isArray(o.insertSteps)) errors.push('insertSteps is not a list')
		else {
			for (const [i, insert] of o.insertSteps.entries()) {
				if (!isObject(insert) || typeof insert.after != 'string' || !Array.isArray(insert.steps)) {
					errors.push(`insertSteps[${i}] is not {after, steps}`)
				}
			}
		}
	}
	return errors
}

function isObject(x: any): boolean {
	return x !== null && typeof x == 'object' && !Array.isArray(x)
}
