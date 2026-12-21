/** The aliases of a sample, its other names, from the value of the aliases column of the sampleidmap table of
 * a termdb: a JSON array of names, e.g. ["SJALL012345_D1"]. Empty for a sample without an alias. Throws on any
 * other value, so that neither the script that builds a db nor the server that loads it accepts a wrong value.
 * sampleName: for the error message */
export function parseSampleAliases(raw: unknown, sampleName: string): string[] {
	if (raw === null || raw === undefined) return []
	if (typeof raw != 'string') throw `aliases of sample ${sampleName} is not text`
	if (!raw.trim()) return []
	let lst: unknown
	try {
		lst = JSON.parse(raw)
	} catch (_) {
		throw `aliases of sample ${sampleName} is not JSON: ${raw}`
	}
	if (!Array.isArray(lst)) throw `aliases of sample ${sampleName} is not an array: ${raw}`
	const aliases: string[] = []
	for (const alias of lst) {
		if (typeof alias != 'string' || !alias.trim())
			throw `aliases of sample ${sampleName} has a value that is not a name: ${raw}`
		aliases.push(alias.trim())
	}
	return aliases
}
