import { sql } from './sql.ts'
import type { SampleAccessResult } from '#types'

/*
Applies the ds-supplied ds.cohort.termdb.checkAccessToSampleData{} to the samples that a response is
about to include, see the CheckAccessToSampleData type in shared/types/src/dataset.ts.

assess() is called once for every term, with what is known about the samples that have data for that
term, and the first term it does not allow throws. When every term is allowed, the samples of all
terms combined are allowed too, since combining the terms can only add to the count or the names.

need='count': assess() gets {count}, the number of samples with data for a term, and no db query is made
need='names': assess() gets {names}, the distinct names of the samples with data for a term, which are
	- the values of termId for these samples, when termId is given; termId may be a list of terms,
	  such as one site term per subcohort, and then the values of all of them are combined
	- otherwise the sample names in the sampleidmap table
*/

export type SampleAccessTerm = {
	/** the ids of the samples that have data for a term, as included in the response */
	sampleIds: Iterable<string | number>
}

const needs = new Set(['count', 'names'])

/* called once at server launch, so that a dataset with an unusable setup fails to launch, instead of
having its samples unchecked */
export function validateCheckAccessToSampleData(ds) {
	const check = ds.cohort?.termdb?.checkAccessToSampleData
	if (check === undefined) return
	if (typeof check == 'function')
		throw 'termdb.checkAccessToSampleData must be an object {need, assess(), termId?}, not a function'
	if (!check || typeof check != 'object') throw 'termdb.checkAccessToSampleData is not an object'
	if (typeof check.assess != 'function') throw 'termdb.checkAccessToSampleData.assess() is not a function'
	if (!needs.has(check.need)) throw `termdb.checkAccessToSampleData.need must be one of: ${[...needs].join(', ')}`
	if (check.need == 'count') {
		if (check.termId !== undefined) throw `termdb.checkAccessToSampleData.termId is only used when need='names'`
		return
	}
	const db = ds.cohort.db
	if (!db?.connection) throw `termdb.checkAccessToSampleData.need='names' requires ds.cohort.db`
	if (check.termId === undefined) {
		if (!db.tables?.has('sampleidmap'))
			throw `termdb.checkAccessToSampleData.need='names' without termId requires the sampleidmap table`
		return
	}
	const termIds = Array.isArray(check.termId) ? check.termId : [check.termId]
	if (!termIds.length) throw 'termdb.checkAccessToSampleData.termId is an empty list'
	for (const termId of termIds) {
		if (typeof termId != 'string' || !termId)
			throw 'termdb.checkAccessToSampleData.termId is not a non-empty string or a list of them'
		const row = db.connection.prepare(sql`SELECT 1 FROM anno_categorical WHERE term_id=${termId} LIMIT 1`).get()
		if (!row) throw `termdb.checkAccessToSampleData.termId='${termId}' has no categorical values in the db`
	}
}

/* throws {message, code:'ERR_MIN_SIZE'} for the first term that assess() does not allow */
export function mayCheckSampleAccess(q, ds, terms: SampleAccessTerm[]) {
	for (const t of terms) {
		const access = assessSamples(q, ds, t.sampleIds)
		if (access) assertAccess(access)
	}
}

/* if a list of samples can be in a response, for a list that is optional and can be left out instead of rejecting the request */
export function canIncludeSamples(q, ds, sampleIds: Iterable<string | number>): boolean {
	const access = assessSamples(q, ds, sampleIds)
	return !access || access.canAccess === true
}

/* returns undefined when there is nothing to assess: no samples, or a dataset without checkAccessToSampleData{} */
function assessSamples(q, ds, sampleIds: Iterable<string | number>): SampleAccessResult | undefined {
	const check = ds.cohort?.termdb?.checkAccessToSampleData
	if (!check) return
	const ids = toIdSet(sampleIds)
	if (!ids.size) return
	if (check.need == 'count') return toResult(check.assess(q, { count: ids.size }))
	if (check.need != 'names') throw 'invalid termdb.checkAccessToSampleData.need'
	const id2names = getId2Names(ds, check.termId)
	const names = new Set<string>()
	for (const id of ids) {
		for (const n of id2names.get(id) || []) names.add(n)
	}
	return toResult(check.assess(q, { names: [...names] }))
}

/* no access when assess() returns nothing */
function toResult(access: SampleAccessResult | undefined): SampleAccessResult {
	return access || ({ canAccess: false } as SampleAccessResult)
}

function toIdSet(ids: Iterable<string | number>) {
	return new Set([...ids].map(String))
}

function assertAccess(access: SampleAccessResult) {
	if (access.canAccess === true) return
	throw {
		message:
			access.message ||
			(access.minSize === undefined
				? 'The sample data is not accessible.'
				: `One or more terms has less than ${access.minSize} samples with data.`),
		code: 'ERR_MIN_SIZE'
	}
}

/*
sample id -> names, read once for each db connection and termId, and reused by later requests,
so that a request does not need to bind its sample ids, which may be more than sqlite allows in one statement
*/
const cache = new WeakMap<object, Map<string, Map<string, string[]>>>()

function getId2Names(ds, termId?: string | string[]) {
	const cn = ds.cohort.db.connection
	if (!cache.has(cn)) cache.set(cn, new Map())
	const byTermId = cache.get(cn)!
	const termIds = termId === undefined ? [] : Array.isArray(termId) ? termId : [termId]
	const key = JSON.stringify(termIds)
	if (!byTermId.has(key)) {
		const rows = termIds.length
			? cn.prepare(sql`SELECT sample, value FROM anno_categorical WHERE term_id IN (${sql.list(termIds)})`).all()
			: cn.prepare(sql`SELECT id AS sample, name AS value FROM sampleidmap`).all()
		const id2names = new Map<string, string[]>()
		for (const r of rows) {
			const id = String(r.sample)
			if (!id2names.has(id)) id2names.set(id, [])
			id2names.get(id)!.push(String(r.value))
		}
		byTermId.set(key, id2names)
	}
	return byTermId.get(key)!
}
