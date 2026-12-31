import { TermTypes } from '#types'

/** Validates the defaults of the mds3 track with one row per sample, ds.cohort.termdb.mds3tkBySample{} (see the Mds3tkBySample
 * type), once the dictionary of the dataset is ready */
export function validateMds3tkBySample(tdb: any) {
	const config = tdb.mds3tkBySample
	if (config == undefined) return
	const at = 'termdb.mds3tkBySample'
	if (typeof config != 'object' || Array.isArray(config)) throw `${at} is not an object`
	if (config.divideBy != undefined) validateDivideBy(config.divideBy, `${at}.divideBy`, tdb)
	if (config.percentExcludeSampleTypes != undefined)
		validateSampleTypes(config.percentExcludeSampleTypes, `${at}.percentExcludeSampleTypes`, tdb)
	if (config.columns == undefined) return
	if (!Array.isArray(config.columns)) throw `${at}.columns is not an array`
	for (const tw of config.columns) getTerm(tw, `${at}.columns[]`, tdb)
}

/** each sample must be in one group by the term */
function validateDivideBy(tw: any, at: string, tdb: any) {
	const term = getTerm(tw, at, tdb)
	if (tw.q?.mode != 'discrete') throw `q.mode of ${at} is not discrete`
	if (term.type == TermTypes.MULTIVALUE) throw `${at} is a multivalue term, which is not supported`
	if (term.type == TermTypes.GENE_VARIANT && !['predefined-groupset', 'custom-groupset'].includes(tw.q.type))
		throw `q.type of ${at} is not a groupset, without which a geneVariant term has no groups`
}

function validateSampleTypes(types: any, at: string, tdb: any) {
	if (!Array.isArray(types)) throw `${at} is not an array`
	for (const t of types) {
		if (!Number.isInteger(t) || !tdb.sampleTypes?.[t]) throw `unknown sample type ${t} in ${at}`
	}
}

function getTerm(tw: any, at: string, tdb: any) {
	if (tw?.term) {
		if (!tw.term.type) throw `term.type missing from ${at}`
		return tw.term
	}
	if (typeof tw?.id != 'string' || !tw.id) throw `id or term{} missing from ${at}`
	const term = tdb.q.termjsonByOneid(tw.id)
	if (!term) throw `term ${tw.id} of ${at} is not a dictionary term`
	// a branch of terms
	if (!term.type) throw `term ${tw.id} of ${at} has no type: it is not a term with values`
	return term
}
