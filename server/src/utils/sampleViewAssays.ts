import { TermTypes } from '#types'

/** Validates the assays of the sample view of a dataset that are known by dictionary terms,
 * ds.cohort.termdb.sampleView.assays[] (see the SampleViewAssay type), and the name of the assay of each grid of
 * terms (sampleView.termGrids[].assay), once the dictionary of the dataset is ready */
export function validateSampleViewAssays(tdb: any) {
	for (const g of tdb.sampleView?.termGrids || []) {
		if (g.assay != undefined && (typeof g.assay != 'string' || !g.assay))
			throw `assay of termdb.sampleView.termGrids[] ${g.name} is not a name`
	}
	const assays = tdb.sampleView?.assays
	if (assays == undefined) return
	if (!Array.isArray(assays)) throw 'termdb.sampleView.assays is not an array'
	const names = new Set<string>()
	for (const a of assays) {
		if (typeof a?.name != 'string' || !a.name) throw 'unnamed termdb.sampleView.assays[]'
		if (names.has(a.name)) throw `duplicate name of termdb.sampleView.assays[]: ${a.name}`
		names.add(a.name)
		const at = `termdb.sampleView.assays[] ${a.name}`
		if (!Array.isArray(a.termIds) || !a.termIds.length) throw `termIds[] missing from ${at}`
		for (const id of a.termIds) {
			const term = typeof id == 'string' ? tdb.q.termjsonByOneid(id) : undefined
			if (!term) throw `term ${id} of ${at} is not a dictionary term`
			// a sample has data of the assay by its value of a term: a branch of terms has none, and the values of a
			// sample of a multivalue term are not among those of a sample that the client asks for
			if (!term.type) throw `term ${id} of ${at} has no type: it is not a term with values`
			if (term.type == TermTypes.MULTIVALUE) throw `term ${id} of ${at} is a multivalue term, which is not supported`
		}
	}
}
