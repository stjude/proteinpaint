import type {
	DiffNumericTermsEntry,
	DiffNumericTermsFullResponse,
	DiffNumericTermsPreAnalysisResponse,
	DiffNumericTermsRequest,
	NumericDictTermSet,
	RoutePayload,
	RouteApi
} from '#types'
import { DiffNumericTermsMethods } from '#types'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import { formatElapsedTime, sampleLimitAlert } from '#shared'
import { bh } from '#shared/rankSum.js'
import { validBoolean, validGenomeDs, validString } from '#routes/common.ts'
import { genomes } from '#src/initGenomesDs.js'
import { mayLog } from '#src/helpers.ts'
import { renderVolcano } from '#src/renderVolcano.ts'
import { getData, resolveSampleMapping } from '#src/termdb.matrix.js'
import { firstSampleByPatient } from '#src/utils/sampleAncestry.ts'
import { buildGroupValues, droppedSamplesAlert, resolveGroups } from '#src/utils/sampleGroups.ts'
import { getMean, getStdDev, getVariance } from './termdb.descrstats.ts'
import { MAX_TERMS_PER_QUERY } from './termdb.sampleTermGrid.ts'
import { chunkWilcoxonPairs } from './termdb.violinBox.ts'

/*
 termdb/diffNumericTerms — differential analysis of numeric dictionary terms between two groups of samples: each
 numeric term of a term set of ds.cohort.termdb.numericDictTermDA (see the type NumericDictTermDA) is tested for a
 difference of its value between the groups, for a volcano plot.

 Flow: init → getPreAnalysis, or runDiffNumericTerms → rust/src/wilcoxon.rs

 - The terms tested are the numeric terms below the term of the set that the request may see: getSetTerms()
 - The samples of a group are those with a value of a term of the set that the request may read, one per patient:
   resolveSampleGroups()
 - wilcoxon method: the rank-sum test of the samples of the two groups, which it takes as independent
 - paired method: the signed-rank test of the patients with a sample in each group, on the difference between the
   two samples of a patient
 - No covariates. A result is not cached: it is computed from the values of the dictionary, which have no version
   to keep a result by
*/

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated; the route is only set up when at least one ds has term sets to test
	get init() {
		return hasNumericDictTermDADs(genomes) ? init : null
	},
	request: {
		typeId: 'DiffNumericTermsRequest',
		checker: validDiffNumericTermsRequest
	},
	response: { typeId: 'DiffNumericTermsResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/diffNumericTerms',
	methods: {
		get: payload,
		post: payload
	}
}

/** fewest samples of a group, fewest pairs, and fewest values of a group or pairs with values for a term to be
 * tested */
export const MIN_GROUP_SAMPLES = 3

/** why a term is not tested */
const SKIPPED = {
	fewValues: `fewer than ${MIN_GROUP_SAMPLES} samples with a value in a group`,
	fewPairs: `fewer than ${MIN_GROUP_SAMPLES} pairs with values`,
	noVariation: 'no variation of the values',
	noPValue: 'no p-value'
}

type Term = { id: string; name: string }

/** the values of the terms of a set */
type TermValues = {
	/** the samples with a value of at least one of the terms, by name */
	samples: Set<string>
	/** the value of each sample that has one, by term id and sample name */
	byTerm: Map<string, Map<string, number>>
}

type WilcoxonInput = {
	group1_id: string
	group1_values: number[]
	group2_id: string
	group2_values: number[]
	paired?: true
}

/** What a run reads and runs that is not of this file, so that unit tests need no dictionary data and no rust
 * program */
export type Deps = {
	/** the values of some terms in the samples that the request may read, as getData() of termdb.matrix gives them */
	getData: (q: any, ds: any) => Promise<any>
	/** runs rust/src/wilcoxon.rs on its input and gives its output */
	runWilcoxon: (input: WilcoxonInput[]) => Promise<{ pvalue: number | null }[]>
}

const defaultDeps: Deps = {
	getData,
	runWilcoxon: async input => JSON.parse(await run_rust('wilcoxon', JSON.stringify(input)))
}

export function hasNumericDictTermDADs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some((ds: any) => ds.cohort?.termdb?.numericDictTermDA)
	)
}

/** Checks ds.cohort.termdb.numericDictTermDA when the dataset is loaded, and names each set that has no label after
 * its term. */
export function validateNumericDictTermDA(ds: any) {
	const tdb = ds.cohort?.termdb
	const c = tdb?.numericDictTermDA
	if (!c) return
	// the terms below a term are listed without a sub-cohort, see getSetTerms()
	if (tdb.selectCohort) throw 'termdb.numericDictTermDA is not supported with termdb.selectCohort'
	if (!Array.isArray(c.termSets) || !c.termSets.length)
		throw 'termdb.numericDictTermDA.termSets[] is not a non-empty array'
	const ids = new Set<string>()
	for (const set of c.termSets) {
		if (typeof set.id != 'string' || !set.id) throw 'termdb.numericDictTermDA.termSets[].id is not a non-empty string'
		if (ids.has(set.id)) throw `termdb.numericDictTermDA.termSets[]: duplicate id "${set.id}"`
		ids.add(set.id)
		const term = tdb.q.termjsonByOneid(set.id)
		if (!term) throw `termdb.numericDictTermDA.termSets[]: invalid term id "${set.id}"`
		if (!set.label) set.label = term.name
	}
}

/** checks the settings of the analysis and fills in the default method. The sample groups are checked when they
 * are resolved, and the term set when it is looked up */
export function validDiffNumericTermsRequest(input): Partial<DiffNumericTermsRequest> {
	const method = input.method === undefined ? 'wilcoxon' : input.method
	if (!DiffNumericTermsMethods.includes(method)) throw `method must be one of ${DiffNumericTermsMethods.join(', ')}`
	if (!Array.isArray(input.samplelst?.groups) || input.samplelst.groups.length != 2)
		throw 'samplelst.groups must be two sample groups'
	const preAnalysis = validBoolean(input.preAnalysis, 'preAnalysis must be a boolean')
	if (!preAnalysis && (typeof input.volcanoRender != 'object' || !input.volcanoRender))
		throw 'volcanoRender must be an object'
	const valid: Partial<DiffNumericTermsRequest> = { ...validGenomeDs(input), method, preAnalysis }
	if (input.termSet !== undefined) valid.termSet = validString(input.termSet, 'termSet must be a non-empty string')
	return valid
}

export function init({ genomes }, deps: Deps = defaultDeps) {
	return async (req: any, res: any): Promise<void> => {
		try {
			const q = req.query as DiffNumericTermsRequest
			const ds = genomes[q.genome]?.datasets?.[q.dslabel]
			if (!ds) throw new Error('invalid genome or dataset name')

			if (q.preAnalysis) {
				res.send(await getPreAnalysis(q, ds, deps))
				return
			}

			const result = await runDiffNumericTerms(q, ds, deps)
			// no row was tested, which the skip counts tell apart from no row being significant
			if (!result.rows.length) {
				const skipped = Object.entries(result.skipped)
				throw new Error(
					'No term could be tested. Try selecting more samples.' +
						(skipped.length ? ` Terms not tested: ${skipped.map(([reason, n]) => `${reason}=${n}`).join(', ')}.` : '')
				)
			}
			res.send({
				// the effect size of a row is its Cohen's d, also for a request that does not name the field
				data: await renderVolcano<DiffNumericTermsEntry>(result.rows, { ...q.volcanoRender, xField: 'cohens_d' }),
				sample_size1: result.sample_size1,
				sample_size2: result.sample_size2,
				...(result.sampleAlert ? { sampleAlert: result.sampleAlert } : {}),
				skipped: result.skipped
			} satisfies DiffNumericTermsFullResponse)
		} catch (e: any) {
			res.status(e.status || 500).send({ status: 'error', error: e.message || e, code: e.code })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}

/** the number of samples of each group and of pairs that would be tested, and why a run would be refused: the
 * client hides its "Run" button when there is an alert, and grays out the paired method when there is a pairAlert */
async function getPreAnalysis(
	q: DiffNumericTermsRequest,
	ds: any,
	deps: Deps
): Promise<DiffNumericTermsPreAnalysisResponse> {
	const values = await getTermValues(q, ds, await getSetTerms(q, ds), deps)
	const groups = await resolveSampleGroups(q, values.samples, ds)
	return {
		data: { [groups.name1]: groups.group1names.length, [groups.name2]: groups.group2names.length },
		pairs: groups.pairs.length,
		...(groups.repeatedSamples ? { repeatedSamples: groups.repeatedSamples } : {}),
		...(groups.alerts.length ? { alert: groups.alerts.join(' | ') } : {}),
		...(groups.pairAlert ? { pairAlert: groups.pairAlert } : {}),
		...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {})
	}
}

export type DiffNumericTermsResult = {
	rows: DiffNumericTermsEntry[]
	sample_size1: number
	sample_size2: number
	sampleAlert?: string
	skipped: { [reason: string]: number }
}

/** tests each term of the request's set between the two groups, by the request's method */
export async function runDiffNumericTerms(
	q: DiffNumericTermsRequest,
	ds: any,
	deps: Deps = defaultDeps
): Promise<DiffNumericTermsResult> {
	const terms = await getSetTerms(q, ds)
	const values = await getTermValues(q, ds, terms, deps)
	const groups = await resolveSampleGroups(q, values.samples, ds)
	// also checked here, as a request may come without the pre-analysis
	const alerts = [...groups.alerts, ...(q.method == 'paired' && groups.pairAlert ? [groups.pairAlert] : [])]
	if (alerts.length) throw new Error(alerts.join(' | '))

	const t0 = Date.now()
	const skipped: { [reason: string]: number } = {}
	const skip = (reason: string) => (skipped[reason] = (skipped[reason] || 0) + 1)
	const tested: { row: Omit<DiffNumericTermsEntry, 'original_p_value' | 'adjusted_p_value'>; input: WilcoxonInput }[] =
		[]
	for (const term of terms) {
		const byName = values.byTerm.get(term.id)
		const t =
			q.method == 'paired'
				? getPairedTest(term, groups.pairs, byName)
				: getGroupTest(term, groups.group1names, groups.group2names, byName)
		if ('skipped' in t) skip(t.skipped)
		else tested.push(t)
	}

	const pValues: (number | null)[] = []
	for (const chunk of chunkWilcoxonPairs(tested.map(t => t.input))) {
		// lets other requests run between chunks, since the program may run in this process
		await new Promise(resolve => setImmediate(resolve))
		pValues.push(...(await deps.runWilcoxon(chunk)).map(o => o.pvalue))
	}
	// adjusted over the terms that have a p-value
	const adjusted = bh(pValues)
	const rows: DiffNumericTermsEntry[] = []
	for (const [i, t] of tested.entries()) {
		const [p, q] = [pValues[i], adjusted[i]]
		if (p === null || q === null) skip(SKIPPED.noPValue)
		else rows.push({ ...t.row, original_p_value: p, adjusted_p_value: q })
	}
	mayLog(
		`diffNumericTerms ${q.method}: ${rows.length} of ${terms.length} terms tested,`,
		formatElapsedTime(Date.now() - t0)
	)

	const paired = q.method == 'paired'
	return {
		rows,
		sample_size1: paired ? groups.pairs.length : groups.group1names.length,
		sample_size2: paired ? groups.pairs.length : groups.group2names.length,
		...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {}),
		skipped
	}
}

/** what tells the terms of a request's set and their values: the set, and what the request may read */
type TermSetQuery = Pick<DiffNumericTermsRequest, 'genome' | 'dslabel' | 'termSet' | 'filter0' | '__protected__'>

/** the term set of the request among those of the dataset: the first when the request names none */
export function getTermSet(q: TermSetQuery, ds: any): NumericDictTermSet {
	const termSets: NumericDictTermSet[] | undefined = ds.cohort?.termdb?.numericDictTermDA?.termSets
	if (!termSets?.length) throw new Error('the dataset has no numeric dictionary terms to test')
	if (q.termSet === undefined) return termSets[0]
	const set = termSets.find(s => s.id === q.termSet)
	if (!set) throw new Error(`unknown term set: ${q.termSet}`)
	return set
}

/** The terms of the request's set: the numeric terms below the term of the set, at any depth, that the request
 * may see. */
export async function getSetTerms(q: TermSetQuery, ds: any): Promise<Term[]> {
	const tq = ds.cohort.termdb.q
	const terms: Term[] = []
	const seen = new Set<string>()
	const parents = [getTermSet(q, ds).id]
	while (parents.length) {
		for (const t of (await tq.getTermChildren({ query: q }, parents.shift())) || []) {
			if (seen.has(t.id)) continue
			seen.add(t.id)
			if (t.type == 'float' || t.type == 'integer') terms.push({ id: t.id, name: t.name })
			// a term without a type is a branch of the dictionary
			else if (!t.type) parents.push(t.id)
		}
	}
	if (!terms.length) throw new Error('the term set has no numeric term')
	return terms
}

/** The names of the samples with a value of a term of a set that the request may read: the samples that the
 * analysis of the set takes its groups from, before it keeps one per patient. For the counts of
 * termdb/dataAvailability. */
export async function getTermSetSamples(
	q: Omit<TermSetQuery, 'termSet'>,
	ds: any,
	termSet: string,
	deps: Pick<Deps, 'getData'> = defaultDeps
): Promise<Set<string>> {
	const ofSet = { ...q, termSet }
	return (await getTermValues(ofSet, ds, await getSetTerms(ofSet, ds), deps)).samples
}

/** The values of the terms that the request may read, by term and sample name. The terms are read some at a time
 * (MAX_TERMS_PER_QUERY), as a dataset with a db reads those of a request in one statement that is limited in size,
 * and all at the same sample types, see getSetSampleTypes(). */
async function getTermValues(
	q: TermSetQuery,
	ds: any,
	terms: Term[],
	deps: Pick<Deps, 'getData'>
): Promise<TermValues> {
	const tws: ContinuousTw[] = terms.map(t => ({
		$id: t.id,
		term: ds.cohort.termdb.q.termjsonByOneid(t.id),
		q: { mode: 'continuous' }
	}))
	const sampleTypes = getSetSampleTypes(tws, ds)
	const values: TermValues = { samples: new Set(), byTerm: new Map() }
	for (let i = 0; i < tws.length; i += MAX_TERMS_PER_QUERY) {
		const some = tws.slice(i, i + MAX_TERMS_PER_QUERY)
		const data = await deps.getData(
			{ terms: some, filter0: q.filter0, __protected__: q.__protected__, ...sampleTypes },
			ds
		)
		if (data.error) throw new Error(data.error)
		const read = readTermValues(data, some)
		for (const name of read.samples) values.samples.add(name)
		for (const [id, byName] of read.byTerm) values.byTerm.set(id, byName)
	}
	return values
}

/** The sample types that the values of the terms of a set are read at, in a dataset with a sample hierarchy: those
 * that a request of all the terms maps their samples to (resolveSampleMapping() of termdb.matrix), e.g. the samples
 * of the lowest types for a set with terms of these and terms of their patients. Each request of some of the terms
 * names them, so that its samples are not those of its own terms only. Nothing in a dataset without a hierarchy. */
function getSetSampleTypes(
	tws: ContinuousTw[],
	ds: any
): { sampleMapping: 'toSampleTypes'; sampleTypes: number[] } | undefined {
	const ofAllTerms: { terms: ContinuousTw[]; sampleTypes?: number[] } = { terms: tws }
	resolveSampleMapping(ofAllTerms, ds)
	if (ofAllTerms.sampleTypes?.length) return { sampleMapping: 'toSampleTypes', sampleTypes: ofAllTerms.sampleTypes }
}

/** a numeric dictionary term as getData() is asked for its values: term.values{} has its categories, if any */
type ContinuousTw = {
	$id: string
	term: { values?: { [value: string]: { uncomputable?: boolean; label?: string } } }
	q: object
}

/** The values to test among those that getData() gives for the terms, by term and sample name. Not a value that
 * is not a number, or one that codes a category of the term that is not computable, such as -9999 for a
 * measurement that is missing: getData() gives it as a value of the sample. Exported for its unit test. */
export function readTermValues(
	data: { samples: { [sid: string]: any }; refs: { bySampleId: { [sid: string]: { label?: string } } } },
	tws: ContinuousTw[]
): TermValues {
	const values: TermValues = { samples: new Set(), byTerm: new Map(tws.map(tw => [tw.$id, new Map()])) }
	for (const sid in data.samples) {
		// a sample without a name of its own is known by its id, as a group lists it
		const name = data.refs.bySampleId[sid]?.label ?? sid
		for (const tw of tws) {
			const v = data.samples[sid][tw.$id]?.value
			if (typeof v != 'number' || !Number.isFinite(v) || tw.term.values?.[v]?.uncomputable) continue
			values.byTerm.get(tw.$id)!.set(name, v)
			values.samples.add(name)
		}
	}
	return values
}

export type TestedSampleGroups = {
	/** names of the two groups, and of their samples that the wilcoxon method tests */
	name1: string
	name2: string
	group1names: string[]
	group2names: string[]
	/** the patients with a sample in each group, as the sample of group 1 and of group 2: what the paired method tests */
	pairs: [string, string][]
	/** number of samples of each group that are left out as another sample of a patient, by group name; absent when
	 * there is none */
	repeatedSamples?: { [groupName: string]: number }
	/** why the groups cannot be compared by either method; empty when they can */
	alerts: string[]
	/** why the paired method cannot run; absent when it can */
	pairAlert?: string
	/** set when samples were dropped from both groups, see droppedSamplesAlert(): the groups are compared without them */
	sampleAlert?: string
}

/** The samples of the two groups that are tested: those with a value of a term of the set (eligible) that the
 * request may read, one per patient in a group. A group may be defined by a filter, and a group of patients stands
 * for their samples. */
export async function resolveSampleGroups(
	q: DiffNumericTermsRequest,
	eligible: Set<string>,
	ds: any
): Promise<TestedSampleGroups> {
	if (q.samplelst?.groups?.length != 2) throw new Error('.samplelst.groups.length!=2')
	const groups = await resolveGroups(q.samplelst.groups, q, ds)
	const all: string[][] = []
	const byPatient: Map<string, string>[] = []
	const dropped: string[][] = []
	for (const [i, g] of groups.entries()) {
		if (!(g.values?.length >= 1)) throw new Error(`samplelst.groups[${i}].values.length<1`)
		const built = await buildGroupValues(g.values, eligible, ds, null, null, null, null, q.__protected__)
		all.push(built.names)
		dropped.push(built.dropped)
		byPatient.push(firstSampleByPatient(built.names, ds))
	}
	const [name1, name2] = groups.map(g => g.name)
	const names = byPatient.map(m => [...m.values()])
	const repeated = all.map((n, i) => n.length - names[i].length)
	const pairs: [string, string][] = []
	for (const [patient, sample1] of byPatient[0]) {
		const sample2 = byPatient[1].get(patient)
		if (sample2 !== undefined) pairs.push([sample1, sample2])
	}

	const termdb = ds.cohort?.termdb
	const noun = termdb?.uiLabels?.samples || 'samples'
	const alerts: string[] = []
	for (const [i, name] of [name1, name2].entries()) {
		if (names[i].length < MIN_GROUP_SAMPLES)
			alerts.push(
				`Group "${name}" has ${names[i].length} ${noun} with data, and at least ${MIN_GROUP_SAMPLES} are needed.`
			)
	}
	// a sample of both groups would be compared with itself
	const inGroup1 = new Set(all[0])
	const common = all[1].filter(n => inGroup1.has(n)).length
	if (common) alerts.push(`Common samples found between both groups: ${common} sample${common == 1 ? '' : 's'}`)
	const limitAlert = sampleLimitAlert(names[0].length + names[1].length, noun)
	if (limitAlert) alerts.push(limitAlert)

	const pairAlert =
		pairs.length < MIN_GROUP_SAMPLES
			? `${pairs.length} patient${
					pairs.length == 1 ? ' has' : 's have'
			  } a sample in each group, and at least ${MIN_GROUP_SAMPLES} are needed.`
			: undefined
	// absent when no sample was dropped
	const sampleAlert = droppedSamplesAlert(dropped, ds)
	return {
		name1,
		name2,
		group1names: names[0],
		group2names: names[1],
		pairs,
		...(repeated[0] || repeated[1] ? { repeatedSamples: { [name1]: repeated[0], [name2]: repeated[1] } } : {}),
		alerts,
		...(pairAlert ? { pairAlert } : {}),
		...(sampleAlert ? { sampleAlert } : {})
	}
}

type TermTest =
	| { row: Omit<DiffNumericTermsEntry, 'original_p_value' | 'adjusted_p_value'>; input: WilcoxonInput }
	| { skipped: string }

/** the rank-sum test of a term between the samples of the two groups that have a value */
function getGroupTest(term: Term, group1: string[], group2: string[], byName?: Map<string, number>): TermTest {
	const [v1, v2] = [group1, group2].map(names => names.flatMap(n => byName?.get(n) ?? []))
	if (v1.length < MIN_GROUP_SAMPLES || v2.length < MIN_GROUP_SAMPLES) return { skipped: SKIPPED.fewValues }
	const pooledSd = Math.sqrt(
		((v1.length - 1) * getVariance(v1) + (v2.length - 1) * getVariance(v2)) / (v1.length + v2.length - 2)
	)
	if (!(pooledSd > 0)) return { skipped: SKIPPED.noVariation }
	const [mean1, mean2] = [getMean(v1), getMean(v2)]
	return {
		row: {
			term_id: term.id,
			term_name: term.name,
			n1: v1.length,
			n2: v2.length,
			mean1,
			mean2,
			cohens_d: (mean2 - mean1) / pooledSd
		},
		input: { group1_id: term.id, group1_values: v1, group2_id: term.id, group2_values: v2 }
	}
}

/** the signed-rank test of a term over the pairs whose two samples have a value */
function getPairedTest(term: Term, pairs: [string, string][], byName?: Map<string, number>): TermTest {
	const v1: number[] = []
	const v2: number[] = []
	for (const [sample1, sample2] of pairs) {
		const [a, b] = [byName?.get(sample1), byName?.get(sample2)]
		if (a === undefined || b === undefined) continue
		v1.push(a)
		v2.push(b)
	}
	if (v1.length < MIN_GROUP_SAMPLES) return { skipped: SKIPPED.fewPairs }
	const differences = v2.map((b, i) => b - v1[i])
	const sd = getStdDev(differences)
	// also when no pair has a difference, which has no p-value
	if (!(sd > 0)) return { skipped: SKIPPED.noVariation }
	return {
		row: {
			term_id: term.id,
			term_name: term.name,
			n1: v1.length,
			n2: v2.length,
			mean1: getMean(v1),
			mean2: getMean(v2),
			cohens_d: getMean(differences) / sd
		},
		input: { group1_id: term.id, group1_values: v1, group2_id: term.id, group2_values: v2, paired: true }
	}
}
