import type { GeneArgumentEntry } from '#types'

/** the arguments of a request of the top mutated genes, by the id of the argument, such as maxGenes and geneFilter.
An argument that is a checkbox is absent, or empty, when the request was made with the checkbox unchecked. */
export type TopMutatedGenesArgs = { [id: string]: string | number }

/** the arguments that a dataset declares for its top mutated genes, in queries.topMutatedGenes.arguments, for a menu
to render. Given a request that was already made for the gene list, such as that of a premade plot, a gene count and
a checkbox have the value of that request instead of the default value of the dataset. */
export function getTopMutatedGenesParams(
	params: GeneArgumentEntry[],
	request?: TopMutatedGenesArgs
): GeneArgumentEntry[] {
	if (!request) return params
	return params.map(param => getParamOfRequest(param, request))
}

/** the arguments of a request that was already made that the dataset does not declare, among its arguments or their
options: no input of a menu has them. A menu sends them as they are, so that its request differs from that request
only in what its inputs say. A dataset may declare no argument at all, and still have a premade plot with a gene count
and a gene filter. */
export function getUndeclaredTopMutatedGenesArgs(
	params: GeneArgumentEntry[],
	request?: TopMutatedGenesArgs
): TopMutatedGenesArgs {
	if (!request) return {}
	const declared = new Set<string>()
	for (const param of params) {
		declared.add(param.id)
		// the options of a submenu are arguments, with an id
		for (const option of param.options || [])
			if ('id' in option && typeof option.id == 'string') declared.add(option.id)
	}
	return Object.fromEntries(Object.entries(request).filter(([id]) => !declared.has(id)))
}

/** the values that the arguments have when a menu opens: what it sends when its inputs are left as they are. An
argument that is a submenu or a set of radio buttons is left out, as its value comes from its own menu. */
export function getDefaultTopMutatedGenesArgs(params: GeneArgumentEntry[]): TopMutatedGenesArgs {
	const args: TopMutatedGenesArgs = {}
	for (const param of params) {
		const value = getDefaultArgValue(param)
		if (value !== undefined) args[param.id] = value
	}
	return args
}

/** an argument that is one checkbox: a string with the value to send when checked, or a boolean that is not a submenu */
export function isCheckboxArg(param: GeneArgumentEntry): boolean {
	if (param.type == 'string') return typeof param.value == 'string' && param.value != ''
	return param.type == 'boolean' && !param.options?.length
}

/** a string is checked unless it says otherwise, and a boolean is checked when its value is true */
export function isCheckedByDefault(param: GeneArgumentEntry): boolean {
	if (param.type == 'string') return param.checked !== false
	return Boolean(param.value)
}

/** what a checkbox argument sends: a string its value when checked and nothing otherwise, a boolean 1 or 0 */
export function getCheckboxArgValue(param: GeneArgumentEntry, checked: boolean): string | number | undefined {
	if (param.type == 'boolean') return checked ? 1 : 0
	return checked ? (param.value as string) : undefined
}

// a copy of the argument with the value of the request, so that the argument of the dataset is not changed
function getParamOfRequest(param: GeneArgumentEntry, request: TopMutatedGenesArgs): GeneArgumentEntry {
	const value = request[param.id]
	if (param.type == 'number') return typeof value == 'number' ? { ...param, value } : param
	if (!isCheckboxArg(param)) return param
	// the request had the argument when the checkbox was checked
	if (param.type == 'string') return { ...param, checked: value === param.value }
	return { ...param, value: Boolean(value) }
}

function getDefaultArgValue(param: GeneArgumentEntry): string | number | undefined {
	if (isCheckboxArg(param)) return getCheckboxArgValue(param, isCheckedByDefault(param))
	if (param.type == 'number') return typeof param.value == 'number' ? param.value : undefined
	// a string without a value has no input, and a submenu or a set of radio buttons gets its value from its menu
	if (param.type == 'string' || param.type == 'boolean' || param.type == 'radio') return undefined
	throw `unknown type of the argument "${param.id}" of the top mutated genes`
}
