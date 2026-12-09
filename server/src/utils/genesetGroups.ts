/*
Validates the request's geneSetGroup and num_permutations for the /genesetEnrichment and
/genesetOverrepresentation routes, which pass them to the gsea.py, cerno, and genesetORA tools.
*/

/** blitzgsea's own gene set libraries, which are not in the msigdb db, see python/src/gsea.py */
export const BLITZGSEA_GENESET_GROUPS = Object.freeze([
	'REACTOME--blitzgsea',
	'KEGG--blitzgsea',
	'WikiPathways--blitzgsea'
])

/** matches the max of the client's "Number of Permutations" input, see client/plots/gsea/view/GSEAControls.ts */
export const MAX_PERMUTATIONS = 40000

/**
 * geneSetGroup must be one of the genome's termdbs.msigdb.analysisGenesetGroups[].value, which are
 * the options that the client shows, or a blitzgsea library when allowBlitzgsea is true
 */
export function validGeneSetGroup(genome: any, geneSetGroup: any, allowBlitzgsea = false) {
	if (typeof geneSetGroup != 'string' || !geneSetGroup) throw new Error('geneSetGroup must be a non-empty string')
	if (allowBlitzgsea && BLITZGSEA_GENESET_GROUPS.includes(geneSetGroup)) return geneSetGroup
	const groups = genome?.termdbs?.msigdb?.analysisGenesetGroups
	if (!Array.isArray(groups) || !groups.some(g => g.value === geneSetGroup)) throw new Error('invalid geneSetGroup')
	return geneSetGroup
}

/**
 * A request may name the MSigDB release of its gene sets, which the client reads from termdbs.msigdb.release.
 * The server has only the current release, so another one (from a page loaded before an update) is refused
 * rather than run on gene sets it did not name.
 */
export function validMsigdbRelease(genome: any, release: any) {
	if (release === undefined) return
	const current = genome?.termdbs?.msigdb?.release
	if (release !== current) throw new Error(`the gene sets are now MSigDB ${current}, please reload the page`)
}

/** the most gene sets a request can bring, and the most genes in one */
export const MAX_CUSTOM_GENESETS = 50
export const MAX_CUSTOM_GENESET_SIZE = 5000

/**
 * A request's own gene sets, { name: gene symbols }: a copy with each set's symbols trimmed and without repeats.
 * Throws on anything else. They are passed to gsea.py as data, and are part of the cache key.
 */
export function validCustomGeneSets(sets: any): Record<string, string[]> {
	if (!sets || typeof sets != 'object' || Array.isArray(sets)) throw new Error('customGeneSets must be an object')
	const names = Object.keys(sets)
	if (!names.length || names.length > MAX_CUSTOM_GENESETS)
		throw new Error(`customGeneSets must have 1 to ${MAX_CUSTOM_GENESETS} gene sets`)
	const valid: Record<string, string[]> = {}
	for (const name of names) {
		if (!name.trim() || name.length > 100) throw new Error('a custom gene set needs a name of 1 to 100 characters')
		const genes = sets[name]
		if (!Array.isArray(genes) || !genes.every(g => typeof g == 'string' && g.length <= 50))
			throw new Error(`custom gene set ${name} must be a list of gene symbols`)
		const symbols = [...new Set(genes.map(g => g.trim()).filter(Boolean))]
		if (!symbols.length || symbols.length > MAX_CUSTOM_GENESET_SIZE)
			throw new Error(`custom gene set ${name} must have 1 to ${MAX_CUSTOM_GENESET_SIZE} genes`)
		valid[name] = symbols
	}
	return valid
}

export function validNumPermutations(value: any) {
	// a GET request has a string value
	const n = typeof value == 'string' && value ? Number(value) : value
	if (!Number.isInteger(n) || n < 0 || n > MAX_PERMUTATIONS)
		throw new Error(`num_permutations must be an integer from 0 to ${MAX_PERMUTATIONS}`)
	return n as number
}
