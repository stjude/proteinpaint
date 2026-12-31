import path from 'path'
import { string2pos } from '#shared/common.js'
import { get_samples, get_term_cte, get_active_groupset } from './termdb.sql.js'
import { getFilterCTEs } from './termdb.filter.js'
import serverconfig from './serverconfig.js'
import { sql } from './sql.ts'
import { parseJsonParam } from './routes/common.ts'
import { read_file, snpgtCacheFile, snpgtSampleColumn, trackXfetch } from './utils.js'
import {
	isDictionaryType,
	isNonDictionaryType,
	isSingleCellTerm,
	getBin,
	getTwSampleTypes,
	type TwSampleTypes,
	getDefaultSampleTypes
} from '#shared/terms.js'
import {
	DNA_METHYLATION,
	GENE_EXPRESSION,
	GENE_VARIANT,
	ISOFORM_EXPRESSION,
	METABOLITE_INTENSITY,
	SSGSEA,
	PROTEOME_ABUNDANCE,
	PSEUDOBULK,
	LIGAND_RECEPTOR,
	JUNCTION,
	MULTIVALUE,
	CONDITION
} from '#types'
import type { SampleMapping } from '#types'
import { annotateSingleCellTerm, hydrateMetaResultCellRows } from './singleCell/matrixData.ts'
import { get_bin_label, compute_bins, assignBinColors } from '#shared/termdb.bins.js'
import { getContinuousValueTransform } from '#shared/continuousTransform.js'
import { trigger_getDefaultBins } from './termdb.getDefaultBins.js'
import { getCategories } from './routes/termdb.categories.ts'
import { authApi } from '#src/auth.js'
import { mayCheckSampleAccess, type SampleAccessTerm } from './termdb.sampleAccess.ts'
import {
	expandCustomTermCollection,
	reconstituteCustomTermCollection,
	resolveTermCollectionFractions,
	resolveTermId
} from './termdb.termCollection.ts'
import { mayLimitSamples, combinePPfilterAndTid2value, normalizeSampleId } from './mds3.filter.js'
import { resolveGroups, isFilterGroup, maxFilterGroups } from './utils/sampleGroups.ts'
import { getAssayedSamples, getUncountedSamples } from './utils/assayedSamples.ts'

type AnnotationSampleMapping = {
	source: 'sample_id' | 'ancestor_id'
	target: 'sample_id' | 'ancestor_id'
	targetTypes: number[]
	// the term also has samples of the target types: these keep their own annotations, which are not in the
	// sample ancestry (a sample is not its own ancestor)
	keepTargetSamples: boolean
}

/* centralized resolution of a sample id -> display refs ({ label, ... }) for refs.bySampleId{}.
each dataset implements ds.cohort.termdb.q.id2sampleRefs() (native/gdc/mmrf); it owns any id
coercion since id spaces differ (integer for native/mmrf, case-uuid string for gdc).
the id2sampleName branch is a thin fallback for datasets not yet exposing id2sampleRefs; it must
not assume an integer id space, so it tries the raw id first (string ids, e.g. uuids) and only then
the Number()-coerced id (integer-id datasets whose samples{} key is a stringified integer). */
export function id2sampleRef(id, ds) {
	const q = ds?.cohort?.termdb?.q
	if (q?.id2sampleRefs) return q.id2sampleRefs(id)
	if (q?.id2sampleName) return { label: q.id2sampleName(id) ?? q.id2sampleName(Number(id)) }
	return undefined
}

// get all ancestors of a sample type
export function getSampleTypeAncestors(
	type: number,
	sampleTypes: Record<number, { parent_id: number | null }>
): number[] {
	const ancestors: number[] = []
	const visited = new Set([Number(type)])
	let current = Number(type)
	while (true) {
		const config = sampleTypes[current]
		if (!config) throw new Error(`invalid sample type='${current}' in sample hierarchy`)
		const parent = config.parent_id
		if (parent === null || parent === undefined) return ancestors
		if (!Number.isInteger(parent)) throw new Error(`invalid parent sample type='${parent}'`)
		if (visited.has(parent)) throw new Error(`cycle in sample type hierarchy at '${parent}'`)
		ancestors.push(parent)
		visited.add(parent)
		current = parent
	}
}

// get the root sample type above a sample type, itself when it has no parent
function getRootSampleType(type: number, sampleTypes: Record<number, { parent_id: number | null }>): number {
	const ancestors = getSampleTypeAncestors(type, sampleTypes)
	return ancestors.length ? ancestors[ancestors.length - 1] : Number(type)
}

/* Whether the samples of a term are mapped to the queried sample types, and in which direction, is read from
the sample types of the term: down to their children when a queried type is below one of them, up to their parent
when a queried type is above one. sampleMapping only tells that the request maps samples, not the direction: the
terms of a request may map in different ones, e.g. to the specimen that a case-level term and a sample-level
term share. */
export function shouldMapParent2Children(tw, ds, sampleMapping: SampleMapping | undefined, qSampleTypes) {
	if (!sampleMapping || !qSampleTypes?.length) return false
	const st = getTwSampleTypes(tw, ds)
	const twSampleTypes = st.sampleTypes || []
	return qSampleTypes.some(qSampleType => {
		const ancestors = getSampleTypeAncestors(qSampleType, ds.cohort.termdb.sampleTypes)
		return twSampleTypes.some(twSampleType => ancestors.includes(Number(twSampleType)))
	})
}

export function shouldMapChildren2Parent(tw, ds, sampleMapping: SampleMapping | undefined, qSampleTypes) {
	if (!sampleMapping || !qSampleTypes?.length) return false
	const st = getTwSampleTypes(tw, ds)
	const twSampleTypes = st.sampleTypes || []
	return twSampleTypes.some(twSampleType => {
		const ancestors = getSampleTypeAncestors(twSampleType, ds.cohort.termdb.sampleTypes)
		return qSampleTypes.some(qSampleType => ancestors.includes(Number(qSampleType)))
	})
}

/* validated integer sample type ids as a sql.list() fragment, for use in an IN (...) clause */
export function getSampleTypesSqlList(sampleTypes, ds) {
	return sql.list(
		sampleTypes.map(st => getSampleTypeId(st, ds)),
		{ allowEmpty: true }
	)
}

export function getAnnotationSampleMapping(q, tw): AnnotationSampleMapping | undefined {
	const parent2Children = shouldMapParent2Children(tw, q.ds, q.sampleMapping, q.sampleTypes)
	const children2Parent = shouldMapChildren2Parent(tw, q.ds, q.sampleMapping, q.sampleTypes)
	if (!parent2Children && !children2Parent) return
	// a term with samples both above and below the queried sample types
	if (parent2Children && children2Parent) throw new Error('cannot map samples in both directions')
	const targetTypes: number[] = q.sampleTypes.map(st => getSampleTypeId(st, q.ds))
	const twSampleTypes = getTwSampleTypes(tw, q.ds).sampleTypes || []
	return {
		source: parent2Children ? 'ancestor_id' : 'sample_id',
		target: parent2Children ? 'sample_id' : 'ancestor_id',
		targetTypes,
		keepTargetSamples: twSampleTypes.some(type => targetTypes.includes(Number(type)))
	}
}

export function getSqlAnnotationSampleMapping(mapping: AnnotationSampleMapping) {
	const columns = { sample_id: sql`sa.sample_id`, ancestor_id: sql`sa.ancestor_id` }
	return {
		source: columns[mapping.source],
		target: columns[mapping.target],
		targetTypes: sql.list(mapping.targetTypes, { allowEmpty: true }),
		keepTargetSamples: mapping.keepTargetSamples
	}
}

function getSampleTypeId(st, ds) {
	if (st === null || st === undefined) throw `sample type='${st}' is not defined`
	const n = Number(st)
	if (!Number.isInteger(n)) throw `sample type='${st}' is not an integer`
	if (!ds.cohort.termdb.sampleTypes[n]) throw `invalid sample type='${st}'`
	return n
}

/*
for a list of termwrappers, get the sample annotation data to these terms, by obeying categorization method defined in tw.q{}

this method abstracts away lots of details:
1. term types, including dictionary term and non-dict terms (geneVariant and samplelst etc)
2. data source, including sqlite termdb, gdc api, and md3 mutation


Inputs:
	q{}
		.filter{}
		.filter0
		.terms[] array of tw
		.sampleMapping?: SampleMapping; omitted means automatic inference
	ds{}
		server-side dataset object

Returns:
	- see ValidGetDataResponse type in shared/types/src/termdb.matrix.ts for documentation
	- please update types in shared/types/src/termdb.matrix.ts if the return object is changed

*/

export async function getData(q, ds): Promise<any> {
	if (serverconfig.debugmode && !ds?.cohort?.db) trackXfetch(new Map())

	try {
		validateArg(q, ds)
		// !!! CRITICAL !!!
		// must always call authApi.mayAdjustFilter(), dataset-specific logic exceptions
		// must be coded inside a ds.cohort.termdb.getAdditionalFilter() option
		authApi.mayAdjustFilter(q, ds, q.terms)
		await mayListSamplelstGroups(q, ds)

		const originalTerms = q.terms
		const { expandedTerms, tcMappings } = expandCustomTermCollection(originalTerms)
		q.terms = expandedTerms

		resolveSampleMapping(q, ds)

		const data = await getSampleData(q, ds)
		reconstituteCustomTermCollection(data, tcMappings)
		resolveTermCollectionFractions(data, originalTerms)
		transformContinuousValues(data, originalTerms)
		dropRowsWithoutAnnotation(data)

		mayCheckAccessToSampleData(data, ds, q)

		// get categories within same data request to avoid a separate
		// getCategories() request, which can be time-consuming for
		// datasets without local db (e.g. GDC)
		const categories = mayGetCategories(data, q, ds)
		if (categories) {
			const byTermId = data.refs.byTermId
			for (const k of Object.keys(categories)) {
				if (!Object.keys(byTermId).includes(k)) byTermId[k] = {}
				byTermId[k].categories = categories[k]
			}
		}
		trackXfetch(null)
		return data
	} catch (e: any) {
		//console.log(72, 'termdb.matrix getData() catch')
		trackXfetch(null)
		if (e.stack) console.log(e.stack)
		return { error: e.message || e, code: e.code } // ok for e.code to be undefined
	}
}

/* A group of a samplelst term either lists its samples or is defined by a filter (see
resolveGroups()). Give each group of the request's samplelst terms its list, which is what the
rest of this file reads, on tw.q.groups[].values and on the term's copy at tw.term.values[].list.

The lists go on a copy of the term wrapper, in a new q.terms[]: the caller's term wrapper keeps its
filters. A route may return the term wrappers that it was sent in its response, and the samples of a
group that came as a filter are not for a response. */
async function mayListSamplelstGroups(q, ds) {
	// the limit of resolveGroups() holds for the samplelst terms of the request together
	let filterGroupCount = 0
	for (const tw of q.terms) {
		if (tw.term?.type == 'samplelst' && Array.isArray(tw.q?.groups))
			filterGroupCount += tw.q.groups.filter(isFilterGroup).length
	}
	if (filterGroupCount > maxFilterGroups) throw new Error('too many sample groups defined by a filter')
	let terms
	for (const [i, tw] of q.terms.entries()) {
		if (tw.term?.type != 'samplelst' || !Array.isArray(tw.q?.groups)) continue
		const groups = await resolveGroups(tw.q.groups, q, ds)
		if (groups === tw.q.groups) continue // every group lists its samples
		const values = { ...tw.term.values }
		for (const g of groups) values[g.name] = { key: g.name, label: g.name, ...values[g.name], list: g.values }
		if (!terms) terms = [...q.terms]
		terms[i] = { ...tw, q: { ...tw.q, groups }, term: { ...tw.term, values } }
	}
	if (terms) q.terms = terms
}

function validateArg(q, ds) {
	if (!ds.cohort) throw 'cohort missing from ds'
	if (!q.terms) throw `missing 'terms' parameter`

	// needed by some helper functions
	q.ds = ds

	for (const tw of q.terms) {
		// resolveTermId() coerces tw.$id to a string exactly once and freezes that value back onto
		// tw.$id; a later re-coercion of the original value (e.g. an object with a stateful
		// toString()) could otherwise disagree with this check when byTermId[tw.$id] = {...} runs
		// on a plain, non-null-prototype object further down this file
		tw.$id = resolveTermId(tw.$id)
		// TODO clean up
		if ((tw?.term?.type && isDictionaryType(tw.term.type)) || (!tw.term?.type && tw.term.id)) {
			if (!tw.term.name) tw.term = q.ds.cohort.termdb.q.termjsonByOneid(tw.term.id)
			if (!tw.q) console.log('do something??')
		}
	}
	if (q.currentGeneNames) {
		if (!Array.isArray(q.currentGeneNames)) throw 'currentGeneNames[] is not array'
	}
	if (q.filter0) {
		if (typeof q.filter0 == 'string') q.filter0 = parseJsonParam(q.filter0, 'filter0')
	}
	if (ds.cohort?.termdb?.getRestrictedTermValues) {
		if (!q.__protected__) throw `missing q.__protected__, must be set upstream of getData()`
		// also validated in authApi.mayAdjustFilter()
	}
}

// When maxActiveQueriesBeforeSingleQueryBatch is reached, a request will be allowed
// to have only one active query per batch. If the number is below this,
// then maxConcurrentQueries will be used as the batch size.
const maxActiveQueriesBeforeSingleQueryBatch = serverconfig.features?.maxActiveQueriesBeforeSingleQueryBatch || 10
const maxPendingQueriesBeforeRejectingRequest = serverconfig.features?.maxPendingQueriesBeforeRejectingRequest || 100
let numActiveQueriesAcrossUsers = 0,
	numPendingQueriesAcrossUsers = 0

async function getSampleData(q, ds) {
	// dictionary and non-dictionary terms require different methods for data query
	const [dictTerms, geneVariantTws, nonDictTerms] = divideTerms(q, ds)

	/* a samplelst term carries its own annotation in tw.q.groups[] and has no data source to
	query. a ds with a sqlite db turns those groups into a CTE (termdb.sql.samplelst.js), but a
	ds without one (e.g. GDC) has no such path: its dictionary getter is handed a term it cannot
	know, every sample comes back unannotated, and an overlay of custom groups then matches no
	sample at all. Split them out of dictTerms and annotate them here from the group lists. */
	const sampleLstTws = ds.cohort.db ? [] : dictTerms.filter(tw => tw.term.type == 'samplelst')
	for (const tw of sampleLstTws) dictTerms.splice(dictTerms.indexOf(tw), 1)

	/* a negated group ("everyone not in this list") needs a sample universe to subtract from. the
	sqlite path takes it from sampleidmap; here the only universe is what the other terms of this
	request return, so a request carrying nothing but negated groups would come back silently
	empty. throw before any query work rather than return a wrong answer. */
	if (isNegatedSampleLstOnlyRequest(q.terms, sampleLstTws))
		throw 'a samplelst term with a "not in" group requires another term in the same request, which this dataset needs to define the sample universe'

	// query dictionary term data
	const [samples, byTermId] = await getSampleData_dictionaryTerms(q, dictTerms)
	/* samples={}
	this object collects term annotation data on all samples; even if there's no dict term it still return blank {}
	non-dict term data will be appended to it
	byTermId={}
	collects metadata on terms
	*/

	if (dictTerms.length && !Object.keys(samples).length) {
		// return early if all samples are filtered out by not having matching dictionary term values
		return { samples, refs: { byTermId, bySampleId: Object.create(null) } }
	}

	if (geneVariantTws.length) {
		// special handling of these tws
		if (q.ds.queries?.snvindel?.byisoform?.processTwsInOneQuery) {
			// special ds handling, must make one query with all tws, but not to process one tw a time
			if (ds.cohort.termdb?.hasSampleAncestry)
				throw new Error('sample hierarchy mapping not supported for batch geneVariant query')
			await q.ds.queries.snvindel.byisoform.get(q, geneVariantTws, samples)
		} else {
			if (!q.ds.mayGetGeneVariantData) throw 'not supported by dataset: geneVariant'
			const maxGenesPerUser = ds.cohort.termdb?.maxGenesPerUser || 1000
			const totalNumGenes = geneVariantTws.reduce(twlstGeneCountReducer, 0)
			// throttle a user submitting too many genes
			if (totalNumGenes > maxGenesPerUser) {
				throw `Too many genes submitted. Limit the total number of genes to ${maxGenesPerUser} or fewer.`
			}
			// for current pending requests from all users impacting the next request
			if (numPendingQueriesAcrossUsers + totalNumGenes > maxPendingQueriesBeforeRejectingRequest) {
				// prevent PP server crash, out of memory issue
				throw `The server is too busy, try again in a few minutes.`
			}

			try {
				numPendingQueriesAcrossUsers += totalNumGenes
				// 1 query here means 1 gene query, but downstream code may trigger multiple requests per query;
				// for example, 1 gene query will trigger 3 GDC API requests plus the shared `/cases` request
				const maxConcurrentQueries = ds.cohort.termdb.maxConcurrentQueries || 10
				const promises: Promise<any>[] = []
				let numGenes = 0

				for (const [i, tw] of geneVariantTws.entries()) {
					if (tw.term.gene && q.ds.cohort?.termdb?.getGeneAlias) {
						byTermId[tw.$id] = q.ds.cohort?.termdb?.getGeneAlias(q, tw)
					}
					// a geneVariant term may have 1 more genes
					numGenes += tw.term.genes?.length || 1
					// this may contain 1 or more query promise
					promises.push(setGeneVariantDataForTw(q, tw, samples, byTermId))

					// prevent excessive API calls that may lead to network errors,
					// for example https://gdc-ctds.atlassian.net/browse/SV-2728
					if (
						numActiveQueriesAcrossUsers > maxActiveQueriesBeforeSingleQueryBatch ||
						numGenes >= maxConcurrentQueries ||
						i >= geneVariantTws.length - 1 // detect the end of geneVariantTws array
					) {
						const batchSize = numGenes
						numActiveQueriesAcrossUsers += batchSize
						try {
							const results = await Promise.allSettled(promises)
							const firstRejected = results.find(r => r.status === 'rejected')
							if (firstRejected) {
								throw firstRejected.reason
							}
						} finally {
							numActiveQueriesAcrossUsers -= batchSize
							promises.length = 0 // empty out the array
							numGenes = 0
						}
					}
				}
			} finally {
				numPendingQueriesAcrossUsers -= totalNumGenes
			}
		}
	}
	let processedSingleCellTerm = false
	// for each non dictionary term type
	// query sample data with its own method and append results to "samples"
	const isoformTws = nonDictTerms.filter(isUnbinnedIsoform)
	for (const tw of nonDictTerms) {
		if (isoformTws.includes(tw) && tw !== isoformTws[0]) continue // was queried with the first one
		if (tw.term?.type == 'snp') {
			if (ds.cohort.termdb?.hasSampleAncestry)
				throw new Error(`sample hierarchy mapping not supported for '${tw.term.type}' term`)
			const sampleGTs = await getSnpData(tw, q)
			const groupset = get_active_groupset(tw.term, tw.q)
			for (const s of sampleGTs) {
				const sampleEntry = getOrCreateSampleEntry(samples, s.sample_id, { sample: s.sample_id })
				if (groupset) {
					// groupsetting is active
					const group = groupset.groups.find(group => {
						return group.values.map(v => v.key).includes(s.gt)
					})
					if (!group) throw 'unable to assign sample to group'
					sampleEntry[tw.$id] = { key: group.name, value: group.name }
				} else {
					// groupsetting is not active
					sampleEntry[tw.$id] = { key: s.gt, value: s.gt }
				}
			}
		} else if (tw.term.type == 'snplst' || tw.term.type == 'snplocus') {
			if (ds.cohort.termdb?.hasSampleAncestry)
				throw new Error(`sample hierarchy mapping not supported for '${tw.term.type}' term`)
			const sampleFilterSet = await mayGetSampleFilterSet4snplst(q, nonDictTerms) // conditionally returns a set of sample ids, FIXME *only* for snplst and snplocus data download in supported ds, not for anything else. TODO remove this bad quick fix

			const _samples = new Map()
			await getSampleData_snplstOrLocus(tw, _samples, true, ds)

			for (const [sampleId, value] of _samples) {
				if (sampleFilterSet && !sampleFilterSet.has(sampleId)) continue // filter in use and this sample not in filter

				const sampleEntry = getOrCreateSampleEntry(samples, sampleId, { sample: sampleId })

				// convert value.id2value Map to an object; snp ids are dataset content too, so null-prototype here as well
				const snp2value = Object.create(null)
				for (const [snp, o] of value.id2value) snp2value[snp] = o.value

				sampleEntry[tw.$id] = snp2value
			}
		} else if (
			tw.term.type == GENE_EXPRESSION ||
			tw.term.type == ISOFORM_EXPRESSION ||
			tw.term.type == METABOLITE_INTENSITY ||
			tw.term.type == SSGSEA ||
			tw.term.type == DNA_METHYLATION ||
			tw.term.type == JUNCTION ||
			tw.term.type == PSEUDOBULK ||
			tw.term.type == LIGAND_RECEPTOR ||
			tw.term.type == PROTEOME_ABUNDANCE
		) {
			let queryHandler
			if (tw.term.type == PROTEOME_ABUNDANCE) {
				queryHandler = q.ds.queries?.proteome
			} else if (tw.term.type == PSEUDOBULK) {
				queryHandler = q.ds.queries?.singleCell?.pseudobulk
			} else if (tw.term.type == LIGAND_RECEPTOR) {
				queryHandler = q.ds.queries?.singleCell?.LR
			} else if (tw.term.type == JUNCTION) {
				queryHandler = q.ds.queries?.junction
			} else {
				queryHandler = q.ds.queries?.[tw.term.type]
			}
			if (!queryHandler?.get) throw 'not supported by dataset: ' + tw.term.type
			let lstOfBins // of this tw. only set when q.mode is discrete
			if (tw.q?.mode == 'discrete' || tw.q?.mode == 'binary') {
				lstOfBins = await findListOfBins(q, tw, ds)
				byTermId[tw.$id] = { bins: lstOfBins }
			}
			const args = {
				genome: q.ds.genomename,
				dslabel: q.ds.label,
				// one read of the file for all isoforms, such as those of a gene
				terms: tw === isoformTws[0] ? isoformTws : [tw],
				filter: q.filter,
				filter0: q.filter0,
				dataTypeDetails: tw.term.dataTypeDetails,
				sampleMapping: q.sampleMapping,
				sampleTypes: q.sampleTypes
			}
			const data = await queryHandler.get(args, q.ds) // 2nd ds parameter is needed for ds-supplied getter
			for (const [dataId, values] of data.term2sample2value) {
				for (const [sampleId, sampleValue] of Object.entries(values)) {
					const sampleEntry = getOrCreateSampleEntry(samples, sampleId, { sample: sampleId })
					if (!Number.isFinite(sampleValue)) continue // skip non-numeric values
					const value = Number(sampleValue)
					let key = value
					if (lstOfBins) {
						// term is in binning mode. key should be changed into the label of the bin to which value belongs
						const bin = getBin(lstOfBins, value)
						key = get_bin_label(lstOfBins[bin], tw.q)
					}
					// defineProperty (not sampleEntry[dataId] = ...): sampleEntry may be an existing,
					// non-null-prototype row returned unchanged by getOrCreateSampleEntry() (e.g. from
					// an uncached ds-supplied dictionary getter), and dataId comes from the query
					// handler's term2sample2value keys, not tw.$id -- for pseudobulk with
					// dataTypeDetails.genes, it's a raw client-supplied gene name with no reserved-name check
					Object.defineProperty(sampleEntry, dataId, {
						value: { key, value },
						enumerable: true,
						configurable: true,
						writable: true
					})
				}
			}
		} else if (isSingleCellTerm(tw.term)) {
			await annotateSingleCellTerm(q, tw, samples, byTermId)
		} else {
			throw 'unknown type of non-dictionary term'
		}

		/** Only hydrate meta result cell rows once */
		if (isSingleCellTerm(tw.term) && !processedSingleCellTerm) {
			hydrateMetaResultCellRows(samples)
			processedSingleCellTerm = true
		}
	}

	/* annotate the groups of samplelst terms last, so that a negated group ("not in this list")
	can be resolved against the samples the other terms of this request actually returned.

	scopedSamples is the set of sample ids this request is allowed to see, and bounds which group
	members may be *added* to samples{}: the group lists come straight from the client, and the
	sqlite path intersects them with q.filter in getAnnotationRows(), so this path must not hand
	back a sample that the filter, filter0 or authApi.mayAdjustFilter() excluded. */
	const scopedSamples = sampleLstTws.length ? await getSampleLstScope(q, ds) : undefined
	setSampleLstData(await mapSampleLstGroups(q, sampleLstTws), samples, scopedSamples)

	// resolve each id -> display refs via the dataset's id2sampleRefs() (see id2sampleRef())
	// null-prototype: sid can legitimately be '__proto__' now that samples{} preserves it, and a
	// plain bySampleId[sid] = ref assignment with an object ref would reassign bySampleId's own
	// prototype instead of creating a real entry
	const bySampleId = Object.create(null)
	for (const sid in samples) {
		const ref = id2sampleRef(samples[sid]?.sampleId ?? sid, q.ds)
		if (ref) bySampleId[sid] = ref
	}

	const sampleType = getSampleTypeName(q, ds, samples, processedSingleCellTerm)

	return { samples, refs: { byTermId, bySampleId }, sampleType }
}

/** an isoform term whose values are used as they are: its getter takes any number of them */
function isUnbinnedIsoform(tw): boolean {
	return tw.term?.type == ISOFORM_EXPRESSION && tw.q?.mode != 'discrete' && tw.q?.mode != 'binary'
}

export function getSampleTypeName(q, ds, samples, processedSingleCellTerm = false) {
	let sampleType
	if (processedSingleCellTerm === true) {
		// work around for single cell cases
		// TODO: may support single cell as another
		// sample type in ds.cohort.termdb.sampleTypes
		sampleType = { name: 'cell', plural_name: 'cells' }
	} else if (
		q.terms?.some(tw => tw.term.sampleTypeLabel != null) &&
		q.sampleTypes?.every(st => Number.isInteger(ds.cohort.termdb.sampleTypes[st].parent_id))
	) {
		// sample type label defined and all query sample types are
		// non-root, so only need minimal samples label in plot
		sampleType = { name: 'sample', plural_name: 'samples' }
	} else if (q.sampleTypes) {
		// query sample types defined
		const names: any[] = []
		const plural_names: any[] = []
		for (const st of q.sampleTypes) {
			const config = ds.cohort.termdb.sampleTypes[st]
			names.push(config.name)
			plural_names.push(config.plural_name)
		}
		sampleType = {
			name: names.join(' / '),
			plural_name: plural_names.join(' / ')
		}
	} else {
		// determine sample type based on the returned samples
		const sids = Object.keys(samples)
		if (sids.length) {
			const firstComparableId = samples[sids[0]]?.sampleId
			const sid = Number(firstComparableId ?? sids[0]) || firstComparableId || sids[0]
			const stid = ds.sampleId2Type?.get?.(sid)
			if (stid !== undefined && ds.cohort?.termdb?.sampleTypes) {
				sampleType = ds.cohort.termdb.sampleTypes[stid]
			}
		}
	}
	return sampleType
}

/** map sample hierarchy for non-dictionary data */
export async function mayMapNonDictionaryData(tw, q, sample2value) {
	const mapping = getAnnotationSampleMapping(q, tw)
	if (!mapping) return sample2value
	const sampleIds = Object.keys(sample2value)
	const mappedValues = Object.create(null)
	if (!sampleIds.length) return mappedValues

	if (mapping.keepTargetSamples) {
		// a sample of a target type keeps its own value, over one mapped to it
		for (const id of sampleIds) {
			const type = q.ds.sampleId2Type?.get(Number(id)) ?? q.ds.sampleId2Type?.get(id)
			if (mapping.targetTypes.includes(type)) mappedValues[id] = sample2value[id]
		}
	}

	let rows: { source: string | number; target: string | number; distance?: number }[]
	if (q.ds.cohort?.db) {
		// sqlite db
		const { source, target, targetTypes } = getSqlAnnotationSampleMapping(mapping)
		rows = q.ds.cohort.db.connection
			.prepare(
				sql`SELECT ${source} AS source, ${target} AS target, sa.distance AS distance
					FROM sample_ancestry sa
					JOIN sampleidmap sm ON ${target} = sm.id
					WHERE ${source} IN (${sql.list(sampleIds)})
					AND sm.sample_type IN (${targetTypes})`
			)
			.all()
	} else if (q.ds.cohort.termdb.sampleAncestry) {
		// sample ancestry present on ds
		rows = []
		for (const row of q.ds.cohort.termdb.sampleAncestry) {
			const source = row[mapping.source]
			const target = row[mapping.target]
			if (!Object.hasOwn(sample2value, source)) continue
			const targetType = q.ds.sampleId2Type.get(target)
			if (targetType == null) throw new Error('target sample type missing')
			if (!mapping.targetTypes.includes(targetType)) continue
			rows.push({ source, target, distance: row.distance })
		}
	} else {
		throw new Error('unable to map sample hierarchy')
	}

	/* Several source samples may map to one target sample (e.g. the samples of a case). The target gets the
	value of one: the nearest in the hierarchy, then the lowest sample id, so that the choice does not depend on
	the order of the ancestry rows. getAnnotationRows() chooses the same way. */
	rows.sort(compareAnnotationSources)
	for (const { source, target } of rows) {
		if (Object.hasOwn(mappedValues, target)) continue
		mappedValues[target] = sample2value[source]
	}

	return mappedValues
}

// the order in which the source samples that map to one target sample are used: the nearest, then the lowest id
function compareAnnotationSources(
	a: { source: string | number; distance?: number },
	b: { source: string | number; distance?: number }
) {
	return (a.distance ?? 0) - (b.distance ?? 0) || compareSampleIds(a.source, b.source)
}

// numeric ids by value, others as strings
function compareSampleIds(a: string | number, b: string | number) {
	const [x, y] = [Number(a), Number(b)]
	return Number.isFinite(x) && Number.isFinite(y) ? x - y : String(a).localeCompare(String(b))
}

function twlstGeneCountReducer(sum, tw) {
	return sum + (tw.term.genes?.length || 1)
}

async function setGeneVariantDataForTw(q, tw, samples, byTermId) {
	const alerts: string[] = []
	const term2sample2value = await q.ds.mayGetGeneVariantData(tw, q, alerts)
	if (alerts.length) byTermId[tw.$id] = { ...byTermId[tw.$id], alerts }
	const sample2value = term2sample2value.get(tw.$id)
	if (tw.q.forTrack && tw.q.addAssayedSamples) {
		byTermId[tw.$id] = {
			...byTermId[tw.$id],
			assays: await getAssayedSamples(tw, q, q.ds),
			uncountedSamples: getUncountedSamples(Object.keys(sample2value), q.ds)
		}
	}
	for (const [sid, value] of Object.entries(sample2value)) {
		const sampleId = normalizeSampleId(sid)
		const sampleEntry = getOrCreateSampleEntry(samples, sampleId, { sample: sampleId })
		sampleEntry[tw.$id] = value
	}
}

// function to get sample genotype data for a single snp
export async function getSnpData(tw, q) {
	if (!q.ds.queries?.snvindel?.byrange) throw 'not supported by dataset: snvindel.byrange'
	const arg: any = {
		addFormatValues: true,
		filter0: q.filter0, // hidden filter
		filterObj: q.filter, // pp filter, must change key name to "filterObj" to be consistent with mds3 client
		sessionid: q.sessionid
	}
	if (!tw.term.chr || !Number.isInteger(tw.term.start) || !Number.isInteger(tw.term.stop))
		throw 'snp term does not have valid coordinate'
	arg.rglst = [tw.term]
	// retrieve variant data
	// will include all alleles of any snv or indel
	// that overlaps the given coordinate
	const _mlst = await q.ds.queries.snvindel.byrange.get(arg)
	// filter for alleles of queried variant
	const mlst = _mlst.filter(m => m.pos == tw.term.start && m.ref == tw.term.ref && tw.term.alt.includes(m.alt))
	// parse sample genotypes
	// can use mlst[0].samples because .samples[] will
	// be identical for each element of mlst[]
	const sampleGTs: any[] = []
	for (const s of mlst[0].samples) {
		if (!('GT' in s.formatK2v)) throw 'sample must have GT format'
		const gt = s.formatK2v.GT
		const alleles: any[] = []
		for (const a of gt.split('/')) {
			if (!a || a === '.') {
				// gt is missing
				// TODO: handle missing gt
				continue
			} else {
				// gt is present
				// allele is represented as index
				const i = Number(a)
				if (i === 0) {
					// ref allele
					alleles.push(tw.term.ref)
				} else {
					// alt allele
					const m = mlst.find(m => i === m.altAlleleIdx)
					if (!m) throw 'alt allele idx cannot be found'
					alleles.push(m.alt)
				}
			}
		}
		sampleGTs.push({ sample_id: s.sample_id, gt: alleles.join('/') })
	}
	return sampleGTs
}

async function mayGetSampleFilterSet4snplst(q, nonDictTerms) {
	// // if snplst/snplocus term is present, they will need the set of samples passing filter, to only return gt data for those samples
	if (!nonDictTerms.find(i => i.term.type == 'snplst' || i.term.type == 'snplocus')) {
		// no such term
		return
	}
	if (!q.filter) return // no filter, allow snplst/snplocus to return data for all samples
	return new Set((await get_samples(q, q.ds)).map(i => i.id))
}

/*
True when the request has nothing but samplelst terms and at least one of their groups is
negated. See the call site: such a request has no sample universe for the negation to subtract
from, and would silently resolve to no samples at all.
*/
export function isNegatedSampleLstOnlyRequest(terms, sampleLstTws) {
	if (!sampleLstTws.length || sampleLstTws.length != terms?.length) return false
	return sampleLstTws.some(tw => tw.q?.groups?.some(g => g.in === false))
}

/*
True when q.filter carries a term type that ds.cohort.termdb.filterSamples() does not resolve.
gdc's filter2GDCfilter() silently skips geneVariant/geneExpression/survival tvs -- they are
applied later, in post-processing that filterSamples() never runs -- so with one of them active
its answer is broader than the request's real result set. get_samplecount() (termdb.sql.js)
refuses to use filterSamples for exactly this reason.

survival is a dictionary type, so it is named separately from the isNonDictionaryType() check.
*/
export function hasFilterTermsUnsupportedByFilterSamples(filter) {
	if (!Array.isArray(filter?.lst)) return false
	for (const item of filter.lst) {
		if (item.type == 'tvslst') {
			if (hasFilterTermsUnsupportedByFilterSamples(item)) return true
			continue
		}
		const type = item.tvs?.term?.type
		if (!type) continue // isNonDictionaryType() throws on a missing type
		if (type == 'survival' || isNonDictionaryType(type)) return true
	}
	return false
}

/*
The set of sample ids this request is authorized to see. It bounds which samplelst group members
may be added to samples{} (see setSampleLstData): the group lists come straight from the client,
and the sqlite path intersects them with q.filter in getAnnotationRows(), so this path must not
hand back a sample that q.filter, q.filter0 or authApi.mayAdjustFilter() excluded.

Returns an empty Set when no trustworthy bound can be established, which annotates only the
samples the filtered queries already returned. Returns undefined only when the ds reports no
bound at all, in which case every listed member is accepted.
*/
async function getSampleLstScope(q, ds) {
	if (hasFilterTermsUnsupportedByFilterSamples(q.filter)) return new Set() // see above, fail closed
	if (typeof ds.cohort.termdb.filterSamples != 'function') return new Set() // ds cannot report a scope
	/* returnAllSamples: with no filter in play the authorized scope is the whole cohort, not
	"whatever the client names", so an id that exists in no cohort is still rejected. a ds that
	does not implement the flag returns undefined here and stays permissive. */
	return await ds.cohort.termdb.filterSamples(q, ds, true)
}

/* Scope ids and samples{} keys are strings for every current no-db ds (gdc case uuid, mmrf
submitter id). The Number() fallback mirrors id2sampleRef() above, so a ds that keys its scope
by integer still matches the stringified id. */
function isInSampleLstScope(scopedSamples, sampleId) {
	if (!scopedSamples) return true // ds reported no bound
	return scopedSamples.has(sampleId) || scopedSamples.has(Number(sampleId))
}

/*
The samplelst terms with the samples of their groups mapped to the queried sample types (q.sampleTypes), as the
values of a term of other sample types are (mayMapNonDictionaryData()): the patients of a group stand for their
samples, and the samples of a group for the patient or the specimen that the other terms are mapped to. Without
it a group annotates only the samples that it lists, and matches no sample of a term of another sample type. The
sqlite path maps the CTE of a samplelst term in getAnnotationRows().

The samples of a group need not be of one sample type (e.g. a group that lists a specimen and the tumor sample of
another): each sample is mapped from its own type, and one that is of a queried type stays in its group.

A queried sample that several samples of the groups map to is of the group of the one that it is itself, else of
the nearest one, then of the lowest sample id, as it has the value of that sample for another term. The list of a
negated group is mapped by itself: it only tells the samples that the group does not cover.

A term that needs no mapping is returned as it is, and a mapped one as a copy.
*/
export async function mapSampleLstGroups(q, termWrappers) {
	const mapped: any[] = []
	for (const tw of termWrappers) {
		const groups = tw.q?.groups
		if (!Array.isArray(groups) || !q.sampleMapping || !q.sampleTypes?.length) {
			mapped.push(tw)
			continue
		}
		const idsOf = group => (group.values || []).map(v => v?.sampleId || v?.sample).filter(id => id || id === 0)
		const typeOf = id => q.ds.sampleId2Type?.get(Number(id)) ?? q.ds.sampleId2Type?.get(id)
		// the term as one of the samples of a sample type, which tells how these are mapped
		const twOfType = type => ({ ...tw, term: { ...tw.term, sampleTypes: [type] } })
		const memberTypes = [...new Set(groups.flatMap(idsOf).map(typeOf))].filter(type => type !== undefined)
		if (!memberTypes.some(type => getAnnotationSampleMapping(q, twOfType(type)))) {
			mapped.push(tw)
			continue
		}
		// a sample that several groups list is of the first, as setSampleLstData() annotates it
		const sample2group = Object.create(null)
		for (const [i, group] of groups.entries()) {
			if (group.in === false) continue
			for (const id of idsOf(group)) if (!(id in sample2group)) sample2group[id] = i
		}
		const values: any[][] = groups.map(() => [])
		for (const [sampleId, i] of Object.entries(await mapListedSamples(sample2group)))
			values[i as number].push({ sampleId })
		for (const [i, group] of groups.entries()) {
			if (group.in !== false) continue
			const listed = Object.create(null)
			for (const id of idsOf(group)) listed[id] = true
			values[i] = Object.keys(await mapListedSamples(listed)).map(sampleId => ({ sampleId }))
		}
		mapped.push({ ...tw, q: { ...tw.q, groups: groups.map((group, i) => ({ ...group, values: values[i] })) } })

		/* the samples of the queried sample types that the listed samples stand for, each with the value of one of
		them: the listed samples of each sample type are mapped by themselves, those of the nearest type first */
		async function mapListedSamples(sample2value) {
			const byType = new Map()
			for (const id of Object.keys(sample2value)) {
				const type = typeOf(id)
				if (!byType.has(type)) byType.set(type, Object.create(null))
				byType.get(type)[id] = sample2value[id]
			}
			const targets = q.sampleTypes.map(Number)
			const sampleTypes = q.ds.cohort.termdb.sampleTypes
			// how many levels a sample type is from the queried types: none for one of them, or for an unknown type
			const levels = type => {
				if (type === undefined || targets.includes(type)) return 0
				const up = getSampleTypeAncestors(type, sampleTypes)
				const steps = targets.map(target => {
					if (up.includes(target)) return up.indexOf(target) + 1
					const down = getSampleTypeAncestors(target, sampleTypes).indexOf(type)
					return down == -1 ? Infinity : down + 1
				})
				return Math.min(...steps)
			}
			const types = [...byType.keys()].sort((a, b) => levels(a) - levels(b) || (a ?? -1) - (b ?? -1))
			const result = Object.create(null)
			for (const type of types) {
				// a sample of a type that is neither above nor under a queried type stands for none of the queried samples
				if (levels(type) == Infinity) continue
				// a sample that is of no known type is kept as it is listed
				const ofType =
					type === undefined ? byType.get(type) : await mayMapNonDictionaryData(twOfType(type), q, byType.get(type))
				for (const id of Object.keys(ofType)) if (!(id in result)) result[id] = ofType[id]
			}
			return result
		}
	}
	return mapped
}

/*
Annotate samples with the groups of samplelst terms, for datasets that cannot express those
groups in SQL (see the sampleLstTws comment in getSampleData). Each group writes
{key,value} = group.name onto its samples, and a group with in:false covers the samples that are
*not* listed. A sample already annotated for this term is left alone, so an explicit membership
is never overwritten by a later negated group.

scopedSamples: see getSampleLstScope(). A listed group member that is absent from samples{} is
added only when it is in scope; without that a client could name any sample id and have it
echoed back, e.g. through refs.bySampleId. Samples already in samples{} were returned by the
filtered queries, so they are annotated regardless.

samples{} is modified in place.
*/
export function setSampleLstData(termWrappers, samples, scopedSamples) {
	for (const tw of termWrappers) {
		const groups = tw.q?.groups
		if (!Array.isArray(groups)) throw 'samplelst tw.q.groups[] is not an array'
		for (const group of groups) {
			/* sampleId || sample, deliberately the same falsy-fallback rule as sampleLstSql.getCTE():
			the two paths read the same client tw, so a divergence here would let one dataset annotate
			a sample that another drops. ids are request data, so also normalize to string -- a numeric
			id must still match the always-string keys that for..in yields below -- and drop the blanks,
			including '', which no sampleidmap row can carry and which would otherwise become an
			empty-named sample. */
			const ids = new Set<string>(
				(group.values || [])
					.map(v => v?.sampleId || v?.sample)
					.filter(id => id !== undefined && id !== null && id !== '')
					.map(String)
			)
			if (group.in === false) {
				for (const sampleId in samples) {
					if (ids.has(sampleId) || samples[sampleId][tw.$id]) continue
					samples[sampleId][tw.$id] = { key: group.name, value: group.name }
				}
				continue
			}
			for (const sampleId of ids) {
				// Object.hasOwn(), not `in`: an id such as 'constructor' matches an inherited property,
				// which would skip row creation and write the annotation onto Object itself. A sampleId
				// of '__proto__' is a legitimate, real sample now that samples{} preserves it elsewhere
				// (see getOrCreateSampleEntry()), so it must be annotated like any other id, not skipped
				if (!Object.hasOwn(samples, sampleId) && !isInSampleLstScope(scopedSamples, sampleId)) continue // out of scope, see above
				const sampleEntry = getOrCreateSampleEntry(samples, sampleId, { sample: sampleId })
				if (sampleEntry[tw.$id]) continue
				sampleEntry[tw.$id] = { key: group.name, value: group.name }
			}
		}
	}
}

export function divideTerms(q, ds) {
	/*
	Divide q.terms into dict / gene-variant / non-dict lists by term type. This is the central
	choke point every sample-data route flows through, so role-based term visibility is enforced
	inline at every dict-push site: when the dataset declares an isTermVisible hook, dict terms
	the requester cannot see are dropped before downstream queries are issued. Datasets without
	the hook are unaffected — every dict term flows through.

	A termCollection has no scalar `id` — it's identified by `name` + its member terms. Passing
	the collection term to isTermVisible would yield false for any role consulting an allowlist
	(no id to match), which would silently drop the collection before SQL. Decide visibility
	from the members instead: the collection is visible iff every member term is visible to the
	requesting role. term.termlst — the list of member term objects — is the source of truth
	(mds3.init builds it from termIds, and the client echoes it back in the payload); the legacy
	termIds[] is not consulted.
	*/
	const dict: any[] = [],
		geneVariantTws: any[] = [],
		nonDict: any[] = []
	const isTermCollectionVisible = tw => {
		/*
		Members arrive in the request payload, so normalize each to a consistent term-object
		shape before the visibility hook sees it: a bare id string becomes { id } (the shape
		older clients use), and a member that isn't an object — including a non-array termlst or
		a null/number entry — carries no resolvable identity and drops the whole collection. This
		keeps the hook's input uniform and preserves the fail-closed default for partial lists.
		*/
		const members = Array.isArray(tw.term?.termlst) ? tw.term.termlst : []
		if (!members.length) return false
		return members.every(m => {
			const term = typeof m === 'string' ? { id: m } : m
			if (!term || typeof term !== 'object') return false
			return ds.cohort.termdb.isTermVisible(q.__protected__, term)
		})
	}
	for (const tw of q.terms) {
		const type = tw.term?.type
		// TODO FIXME should require valid term type, reject if not and remove assumptions and guesses
		if (type) {
			if (!tw.$id || tw.$id == 'undefined') tw.$id = tw.term.id || tw.term.name //for tests and backwards compatibility
			// resolve + freeze, not just validate: see the comment at the top-level validateArg() check
			tw.$id = resolveTermId(tw.$id)
			if (type == GENE_VARIANT) {
				geneVariantTws.push(tw) // collect into own list to process separately later
			} else if (isNonDictionaryType(type)) {
				nonDict.push(tw)
			} else if (type == 'termCollection') {
				if (ds.cohort.termdb.isTermVisible) {
					if (isTermCollectionVisible(tw)) dict.push(tw)
				} else {
					dict.push(tw)
				}
			} else {
				if (ds.cohort.termdb.isTermVisible) {
					if (ds.cohort.termdb.isTermVisible(q.__protected__, tw.term)) {
						dict.push(tw)
					}
				} else {
					dict.push(tw)
				}
			}
		} else if (tw.term?.id) {
			// term.type missing and has term.id, assume it is shorthand for coding up dict term on client
			if (ds.cohort.termdb.isTermVisible) {
				if (ds.cohort.termdb.isTermVisible(q.__protected__, tw.term)) {
					dict.push(tw)
				}
			} else {
				dict.push(tw)
			}
		} else {
			nonDict.push(tw)
		}
	}
	return [dict, geneVariantTws, nonDict]
}

/*
Resolve sample hierarchy mapping and target sample types
across terms and filters
	- caller defines q.sampleMapping = 'parentToChildren':
		q.sampleTypes will be child sample types (if defined) or
		default sample types (all leaf sample types)
	- caller defines q.sampleMapping = 'childrenToParent':
		q.sampleTypes will be the root sample type (e.g. case, above
		visit > specimen > sample), which the caller names this
		option by (see matrix.controls.samples.ts)
	- caller does not define q.sampleMapping, or defines 'toSampleTypes':
		q.sampleMapping and q.sampleTypes will be inferred based
		on sample types of terms and filters, see inferSampleMapping()
	- caller defines q.sampleMapping = 'toSampleTypes' and q.sampleTypes:
		the samples are mapped to these sample types, the unit of
		the caller's analysis (e.g. the cases of a survival term)

Once resolved, q.sampleTypes are the sample types that the samples of every term
and filter are mapped to, each from its own sample types (shouldMapParent2Children(),
shouldMapChildren2Parent()), and q.sampleMapping tells which way the request maps:
undefined when no term or filter is mapped.
*/
export function resolveSampleMapping(q, ds) {
	if (!ds.cohort?.termdb?.hasSampleAncestry) {
		// no sample ancestry
		delete q.sampleMapping
		return
	}
	validateSampleMapping(q, ds)
	if (q.sampleMapping && q.sampleTypes) {
		// the caller names the sample types to map to (e.g. those of a survival term): tell which way the request maps
		if (q.sampleMapping === 'toSampleTypes') {
			q.sampleMapping = getSampleMappingDirection(getSampleTypesLst(q, ds), q.sampleTypes, ds)
			if (!q.sampleMapping) delete q.sampleMapping
		}
		return
	}
	const sampleTypesLst = getSampleTypesLst(q, ds)
	if (!sampleTypesLst.length) return
	if (q.sampleMapping === 'parentToChildren') {
		// map to child sample types
		const childTypes = [...new Set(sampleTypesLst.flatMap(st => st.childSampleTypes || []))]
		q.sampleTypes = childTypes.length ? childTypes : getDefaultSampleTypes(ds)
	} else if (q.sampleMapping === 'childrenToParent') {
		// map to the root sample type of the queried sample types
		const sampleTypes = ds.cohort.termdb.sampleTypes
		const types = sampleTypesLst.flatMap(st => st.sampleTypes || [])
		const roots = new Set(types.map(type => getRootSampleType(type, sampleTypes)))
		if (roots.size != 1) throw new Error('multiple root sample types found')
		q.sampleTypes = [...roots]
	} else {
		// q.sampleMapping not defined by caller, or the caller leaves the target sample types to be inferred
		inferSampleMapping(q, sampleTypesLst, ds)
	}
	validateSampleMapping(q, ds)
}

/* Infer the sample types that the samples of every term and filter are mapped to (q.sampleTypes), and which way
the request then maps (q.sampleMapping).

The sample type sets of the terms and filters (sampleTypesLst[]) that are aligned need no mapping. Otherwise the
target is, in this order:
- the lowest queried sample types that every set has data of, or can be mapped down to: a set gives its values to
  the sample types below it without loss (e.g. a case-level term or cohort filter to the samples of a case)
- else the closest common ancestor of the sets that are not above another one: e.g. the specimen of a tumor sample
  and of a microenvironment sample, which are mapped up to it, and a case-level term down to it

A term above the others that names the child sample types that its data are about (childSampleTypes) is taken to
have data of these only. */
function inferSampleMapping(q, sampleTypesLst: TwSampleTypes[], ds): void {
	// determine if sample types are aligned
	if (sampleTypesAreAligned(sampleTypesLst, ds)) {
		// sample types aligned, no need for mapping
		if (!q.sampleTypes) q.sampleTypes = [...new Set(sampleTypesLst.flatMap(st => st.sampleTypes || []))]
		if (q.sampleMapping === 'toSampleTypes') delete q.sampleMapping
		return
	}
	q.sampleTypes = getTargetSampleTypes(sampleTypesLst, ds)
	q.sampleMapping = getSampleMappingDirection(sampleTypesLst, q.sampleTypes, ds)
	if (!q.sampleMapping) delete q.sampleMapping
}

function getTargetSampleTypes(sampleTypesLst: TwSampleTypes[], ds): number[] {
	const sampleTypes = ds.cohort.termdb.sampleTypes
	const unique = (types: any[] = []) => [...new Set(types.map(Number))]
	const lst = sampleTypesLst.map(st => ({ types: unique(st.sampleTypes), childTypes: unique(st.childSampleTypes) }))
	// the sample types above another queried sample type
	const parentTypes = new Set(lst.flatMap(st => st.types).flatMap(type => getSampleTypeAncestors(type, sampleTypes)))
	/* per set:
	lowest: its sample types that are not above another queried one. None for a set of parent types only, unless
		its term names child sample types
	has(): whether the set has data of a sample type, or can be mapped down to it */
	const sets = lst.map(st => {
		const useChildTypes = st.childTypes.length > 0 && st.types.every(type => parentTypes.has(type))
		if (useChildTypes) return { lowest: st.childTypes, has: (type: number) => st.childTypes.includes(type) }
		const has = (type: number) =>
			st.types.includes(type) || getSampleTypeAncestors(type, sampleTypes).some(a => st.types.includes(a))
		return { lowest: st.types.filter(type => !parentTypes.has(type)), has }
	})
	const lowestTypes = [...new Set(sets.flatMap(set => set.lowest))]
	const sharedTypes = lowestTypes.filter(type => sets.every(set => set.has(type)))
	if (sharedTypes.length) return sharedTypes
	const ancestorSets = sets
		.filter(set => set.lowest.length)
		.map(set => set.lowest.flatMap(type => getSampleTypeAncestors(type, sampleTypes)))
	const commonParentTypes = getClosestCommonAncestors(ancestorSets, sampleTypes)
	if (commonParentTypes.length) return commonParentTypes
	throw new Error('unable to infer sample mapping')
}

// which way the terms and filters of sampleTypesLst[] map to the target sample types, undefined when none does
function getSampleMappingDirection(
	sampleTypesLst: TwSampleTypes[],
	targetTypes: number[],
	ds
): SampleMapping | undefined {
	const sampleTypes = ds.cohort.termdb.sampleTypes
	const targetAncestors = new Set(targetTypes.flatMap(type => getSampleTypeAncestors(type, sampleTypes)))
	let parentToChildren = false
	let childrenToParent = false
	for (const st of sampleTypesLst) {
		for (const type of st.sampleTypes || []) {
			if (targetAncestors.has(Number(type))) parentToChildren = true
			if (getSampleTypeAncestors(type, sampleTypes).some(ancestor => targetTypes.includes(ancestor)))
				childrenToParent = true
		}
	}
	if (parentToChildren && childrenToParent) return 'toSampleTypes'
	return parentToChildren ? 'parentToChildren' : childrenToParent ? 'childrenToParent' : undefined
}

function getClosestCommonAncestors(
	ancestorSets: number[][],
	sampleTypes: Record<number, { parent_id: number | null }>
): number[] {
	if (!ancestorSets.length) return []
	const common = [...new Set(ancestorSets[0])].filter(type => ancestorSets.every(set => set.includes(type)))
	const higherAncestors = new Set(common.flatMap(type => getSampleTypeAncestors(type, sampleTypes)))
	return common.filter(type => !higherAncestors.has(type))
}

// sample type sets are aligned when they match and they contain
// a single sample type or sample types that share a parent
function sampleTypesAreAligned(sampleTypesLst: TwSampleTypes[], ds): boolean {
	if (!sampleTypesLst.length) return false
	const [first, ...rest] = sampleTypesLst
	const firstTypes = [...new Set(first.sampleTypes || [])]
	const setsMatch = rest.every(st => {
		const types = [...new Set(st.sampleTypes || [])]
		return types.length === firstTypes.length && types.every(type => firstTypes.includes(type))
	})
	if (!setsMatch) {
		// sample type sets do not match, e.g. [1] [2] OR [2] [2] [3]
		// sets are not aligned
		return false
	}
	// sample type sets match
	if (firstTypes.length === 1) {
		// single common sample type, e.g. [2] [2] [2]
		// sets are aligned
		return true
	}
	// sample type sets match, but contain mixed sample types
	// e.g. [1,2] [1,2] [1,2]
	const sampleTypes = ds.cohort.termdb.sampleTypes
	const ancestorSets = firstTypes.map(type => getSampleTypeAncestors(type, sampleTypes))
	const hasNestedTypes = firstTypes.some(type => ancestorSets.some(ancestors => ancestors.includes(Number(type))))
	if (!hasNestedTypes && getClosestCommonAncestors(ancestorSets, sampleTypes).length) {
		// mixed sample types share same parent, so
		// they are aligned
		return true
	} else {
		// mixed sample types do not share same parent, so
		// they need mapping
		return false
	}
}

function validateSampleMapping(q, ds) {
	if (q.sampleMapping && !['parentToChildren', 'childrenToParent', 'toSampleTypes'].includes(q.sampleMapping)) {
		throw new Error('invalid q.sampleMapping')
	}
	if (q.sampleTypes === undefined) return
	if (!Array.isArray(q.sampleTypes)) throw 'q.sampleTypes is not array'
	q.sampleTypes = q.sampleTypes.map(st => getSampleTypeId(st, ds))
}

// Returns samples[sampleId], creating it as a null-prototype own property first if needed.
// sample id and term id here come from database/dataset content (a SQL row's sample column,
// a dataset-supplied dictionary.get()/getAdHocTermValues() getter, ds.termid2sample2value), not
// directly from the client request, but nothing validates that content against reserved names.
// A sample id of '__proto__' would otherwise make the read resolve to the real Object.prototype
// instead of undefined, and the term data written under it -- even a perfectly ordinary tw.$id --
// would land on that same global object. Using Object.hasOwn (not a truthy read) and
// Object.defineProperty (not samples[id] = ...) keeps this safe regardless of whether the
// samples map itself happens to be null-prototype, and the per-sample entry it creates is also
// null-prototype so a term id of '__proto__' can't do the same thing one level down.
function getOrCreateSampleEntry(samples: Record<string, any>, sampleId: string, initProps: Record<string, any> = {}) {
	if (!Object.hasOwn(samples, sampleId)) {
		Object.defineProperty(samples, sampleId, {
			value: Object.assign(Object.create(null), initProps),
			enumerable: true,
			configurable: true,
			writable: true
		})
	}
	return samples[sampleId]
}

/*
input:

q{}
termWrappers[]
	list of tw objects based on dictionary terms

output:

[
	samples: {}
		key: stringified integer id
		val: {}
			sample: int id
			<tw.$id>: { key: str, value: str }
	byTermId: {}
]
*/
async function getSampleData_dictionaryTerms(q, termWrappers) {
	if (!termWrappers.length) return [Object.create(null), {}]
	// distinguish between dictionary terms with cached or uncached data
	const cachedTermWrappers: any[] = []
	const uncachedTermWrappers: any[] = []
	for (const tw of termWrappers) {
		if (q.ds?.termid2sample2value?.has(tw.term.id)) cachedTermWrappers.push(tw)
		else uncachedTermWrappers.push(tw)
	}
	// query uncached dictionary term data
	const [samples, byTermId] = await getSampleData_dictionaryTerms_uncached(q, uncachedTermWrappers)
	// query cached dictionary term data
	await getSampleData_dictionaryTerms_cached(q, cachedTermWrappers, samples, byTermId)
	// return all queried dictionary term data
	return [samples, byTermId]
}

async function getSampleData_dictionaryTerms_uncached(q, termWrappers) {
	if (!termWrappers.length) return [Object.create(null), {}]
	if (q.ds?.cohort?.db) {
		// dataset uses server-side sqlite db, must use this method for dictionary terms
		return await getSampleData_dictionaryTerms_termdb(q, termWrappers)
	}
	if (q.ds.cohort.termdb.dictionary?.get) {
		// ds-supplied getter to retrieve dictionary term data
		return await q.ds.cohort.termdb.dictionary.get(q, termWrappers)
	}
	if (q.ds.cohort.termdb.q?.getAdHocTermValues) {
		//ds is not using sqlite db but has getAdHocTermValues method
		return await q.ds.cohort.termdb.q?.getAdHocTermValues(q, termWrappers)
	}
	throw 'unknown method for dictionary terms'
}

/* The cached values of a term (ds.termid2sample2value) that a query asks for, as Map(sample id => value): mapped
to the queried sample types when the values are of other sample types, as a getter maps its own, and then of the
samples that the filters keep. Also used to compute the default bins of the term (termdb.getDefaultBins.js), so
that these are of the values that the query returns. */
export async function getCachedTermValues(q, tw, ds = q.ds): Promise<Map<any, any>> {
	return limitCachedValues(await mapCachedTermValues(q, tw, ds), await mayLimitSamples(q, null, ds))
}

/** the cached values of a term, mapped to the queried sample types, before the filters */
async function mapCachedTermValues(q, tw, ds): Promise<Map<any, any>> {
	let sample2value = ds.termid2sample2value.get(tw.term.id)
	const _q = q.ds ? q : { ...q, ds }
	if (getAnnotationSampleMapping(_q, tw)) {
		const mapped = await mayMapNonDictionaryData(tw, _q, Object.fromEntries(sample2value))
		sample2value = new Map(Object.entries(mapped).map(([sid, value]) => [normalizeSampleId(sid), value]))
	}
	return sample2value
}

/** limitSamples: from mayLimitSamples(), undefined without a filter */
function limitCachedValues(sample2value: Map<any, any>, limitSamples?: Set<any>): Map<any, any> {
	if (!limitSamples) return sample2value
	return new Map([...sample2value].filter(([sample]) => limitSamples.has(sample)))
}

export async function getSampleData_dictionaryTerms_cached(q, termWrappers, samples, byTermId) {
	if (!termWrappers.length) return
	/* once for all terms, which have the same filters: a dataset may resolve these by a request to its api, and a query
	may have hundreds of terms */
	const limitSamples = await mayLimitSamples(q, null, q.ds)
	for (const tw of termWrappers) {
		const sample2value = limitCachedValues(await mapCachedTermValues(q, tw, q.ds), limitSamples)
		let lstOfBins // of this tw. only set when q.mode is discrete
		if (tw.q?.mode == 'discrete' || tw.q?.mode == 'binary') {
			lstOfBins = await findListOfBins(q, tw, q.ds)
			byTermId[tw.$id] = { bins: lstOfBins }
		}
		for (const [sample, value] of sample2value) {
			const sampleEntry = getOrCreateSampleEntry(samples, sample, { sample })
			if (sampleEntry[tw.$id]) throw 'should not have multiple values for sample'
			let key = value
			if (lstOfBins) {
				// term is in binning mode, key should be bin label
				const bin = getBin(lstOfBins, value)
				key = get_bin_label(lstOfBins[bin], tw.q)
			}
			sampleEntry[tw.$id] = { key, value }
		}
	}
}

export async function getSampleData_dictionaryTerms_termdb(q, termWrappers) {
	const byTermId = {} // to return
	const filter = await getFilterCTEs(q.filter, q.ds, q.sampleMapping, q.sampleTypes)
	const CTEs = await Promise.all(
		termWrappers.map(async (tw, i) => {
			if (!tw.$id) tw.$id = tw.term.id || tw.term.name
			// resolve + freeze, not just validate: see the comment at the top-level validateArg() check
			tw.$id = resolveTermId(tw.$id)
			const CTE = await get_term_cte(q, i, filter, tw)
			if (CTE.bins) {
				byTermId[tw.$id] = { bins: CTE.bins }
			}
			if (CTE.events) {
				byTermId[tw.$id] = { events: CTE.events }
			}
			if (tw.term.values) {
				const values: any[] = Object.values(tw.term.values)
				if (values.find(v => 'order' in v)) {
					byTermId[tw.$id] = {
						keyOrder: values.sort((a, b) => a.order - b.order).map(v => v.key)
					}
				}
			}
			//if ('id' in tw.term) twBy$id[$id] = tw
			return CTE
		})
	).catch(err => {
		console.error(err)
		throw err
	})

	const rows = await getAnnotationRows(q, termWrappers, filter, CTEs)
	const samples = await getSamples(q, rows, termWrappers)
	return [samples, byTermId]
}

function getSampleTypesLst(q, ds): TwSampleTypes[] {
	const twLst = q.terms ? q.terms : q.tw ? [q.tw] : []
	const filter = combinePPfilterAndTid2value(q, ds) // pp filter
	const filter0 = q.filter0
	const twTypes = getTwSampleTypesLst(twLst, ds)
	const filterTypes = getFilterSampleTypesLst(filter, ds)
	const filter0Types = ds.getFilter0SampleTypesLst ? ds.getFilter0SampleTypesLst(filter0, ds) : []
	for (const st of [...twTypes, ...filterTypes, ...filter0Types]) {
		if (!Array.isArray(st.sampleTypes) || !st.sampleTypes.length) throw new Error('sampleTypes is empty')
		st.sampleTypes.forEach(sampleType => getSampleTypeId(sampleType, ds))
		if (st.childSampleTypes) {
			if (!Array.isArray(st.childSampleTypes) || !st.childSampleTypes.length)
				throw new Error('childSampleTypes is empty')
			st.childSampleTypes.forEach(sampleType => getSampleTypeId(sampleType, ds))
		}
	}
	/* A filter keeps the samples of its term's sample types, and the samples under these: childSampleTypes names
	the samples that the values of a term are about, for a term whose values are shown. So a filter does not use
	it to choose the sample types of a request: e.g. a filter of a patient-level call, made on tumor samples,
	keeps the patients, and all their samples */
	const ofFilter = (st: TwSampleTypes): TwSampleTypes => ({ sampleTypes: st.sampleTypes })
	return [...twTypes, ...filterTypes.map(ofFilter), ...filter0Types.map(ofFilter)]
}

function getTwSampleTypesLst(twLst, ds): TwSampleTypes[] {
	const sampleTypesLst: TwSampleTypes[] = []
	for (const tw of twLst) {
		const sampleTypes = getTwSampleTypes(tw, ds)
		sampleTypesLst.push(sampleTypes)
	}
	return sampleTypesLst
}

function getFilterSampleTypesLst(filter, ds): TwSampleTypes[] {
	const sampleTypesLst: TwSampleTypes[] = []
	if (!filter) return sampleTypesLst
	for (const item of filter.lst) {
		if (item.type == 'tvslst') {
			for (const type of getFilterSampleTypesLst(item, ds)) sampleTypesLst.push(type)
		} else {
			if (item.tag == 'cohortFilter') continue
			const sampleTypes = getTwSampleTypes({ term: item.tvs.term }, ds)
			sampleTypesLst.push(sampleTypes)
		}
	}
	return sampleTypesLst
}

/*
When querying sample annotations for dictionary terms, the query is split into two parts:
1. CTEs are generated for each term, and the CTEs are combined into a single SQL query
2. The SQL query is executed and the results are processed into a map of samples

When sampleMapping is parentToChildren, map parent annotations onto the target child sample types.
When sampleMapping is childrenToParent, map child annotations onto the target parent sample types.
*/
export async function getAnnotationRows(q, termWrappers, filter, CTEs) {
	const filterCTE = filter ? sql.id(filter.CTEname) : null
	const mappedTermIds = new Set()
	const mappings = termWrappers.map(tw => getAnnotationSampleMapping(q, tw))
	// when a term is mapped, a row tells which sample its annotation is of, and how far that sample is from
	// the sample of the row, to keep one annotation per sample below. A sample's own annotation is at distance 0
	const hasMapping = mappings.some(Boolean)
	const ownSource = hasMapping ? sql`, 0 as distance, sample as source` : sql``
	const selects = CTEs.map((t, i) => {
		const tw = termWrappers[i]
		// for "samplelst" term, term.id is missing and must use term.name
		const termId = tw.$id || tw.term.id || tw.term.name
		const table = sql.id(t.tablename)
		const mapping = mappings[i]
		if (mapping) {
			if (![MULTIVALUE, CONDITION].includes(tw.term.type)) {
				// do not include multivalue terms to prevent
				// assigning a single value to target sample
				// see below
				mappedTermIds.add(termId)
			}
			const { source, target, targetTypes } = getSqlAnnotationSampleMapping(mapping)
			const mapped = sql`SELECT ${target} as sample, key, value, ${termId} as term_id,
					sa.distance as distance, ${source} as source
				FROM sample_ancestry sa
				JOIN ${table} ON ${source} = sample
				JOIN sampleidmap sm ON ${target} = sm.id
				WHERE sm.sample_type IN (${targetTypes})
				${filterCTE ? sql`AND ${target} IN ${filterCTE}` : sql``}`
			if (!mapping.keepTargetSamples) return mapped
			// also the samples of a target type: each keeps its own annotation over a mapped one
			return sql`SELECT sample, key, value, ${termId} as term_id ${ownSource}
				FROM ${table}
				JOIN sampleidmap sm ON sample = sm.id
				WHERE sm.sample_type IN (${targetTypes})
				${filterCTE ? sql`AND sample IN ${filterCTE}` : sql``}
				UNION ALL
				${mapped}`
		}
		// query annotations directly
		return sql`SELECT sample, key, value, ${termId} as term_id ${ownSource}
				FROM ${table}
				${filterCTE ? sql`WHERE sample IN ${filterCTE}` : sql``}`
	})
	const query = sql`WITH
		${filter ? sql`${filter.filters},` : sql``}
		${sql.join(
			CTEs.map(t => t.sql),
			sql`,\n`
		)}
		${sql.join(selects, sql`\nUNION ALL\n`)}`

	const rows = q.ds.cohort.db.connection.prepare(query).all()
	if (!hasMapping) return rows

	/* Term data has been mapped to a different sample hierarchy, and several source samples may map to one target
	sample (e.g. the samples of a case). The target keeps one annotation per term: its own, else that of the
	nearest sample in the hierarchy, then of the lowest sample id, as mayMapNonDictionaryData() chooses. */
	const keptRows = new Map() // sample => term id => row
	for (const row of rows) {
		if (!mappedTermIds.has(row.term_id)) continue
		let byTermId = keptRows.get(row.sample)
		if (!byTermId) keptRows.set(row.sample, (byTermId = new Map()))
		const kept = byTermId.get(row.term_id)
		if (!kept || compareAnnotationSources(row, kept) < 0) byTermId.set(row.term_id, row)
	}
	const result: any[] = []
	for (const row of rows) {
		if (mappedTermIds.has(row.term_id) && keptRows.get(row.sample).get(row.term_id) !== row) continue
		// the columns that were added to choose a row
		delete row.distance
		delete row.source
		result.push(row)
	}
	return result
}

const termTypesWithJsonValue = new Set(['termCollection'])

// returns a data object indexed by sampleId then tw.$id
// - may also preprocess data by tw.$id
export async function getSamples(q, rows, termWrappers) {
	// reshapes the data rows into the following:
	// samples = {
	//   [sampleId]: {
	//      [termId]: {key, value} | {key, values[]}
	//   }
	// }
	const tw$idsWithJson = new Set(
		termWrappers
			.filter(tw => termTypesWithJsonValue.has(tw.term?.type) && tw.term?.memberType !== 'categorical')
			.map(tw => tw.$id)
	)

	const samples = Object.create(null) // to return
	// if q.currentGeneNames is in use, must restrict to these samples
	const limitMutatedSamples = await mayQueryMutatedSamples(q)
	for (const { sample, key, term_id, value } of rows) {
		if (limitMutatedSamples && !limitMutatedSamples.has(sample)) {
			// this sample is not mutated for given genes
			continue
		}
		const sampleEntry = getOrCreateSampleEntry(samples, sample, { sample })
		const v = tw$idsWithJson.has(term_id) && typeof value == 'string' ? JSON.parse(value) : value
		// this assumes unique term key/value for a given sample
		// sampleEntry[term_id] = { key, value }
		if (!sampleEntry[term_id]) {
			// first value of term for a sample
			sampleEntry[term_id] = { key, value: v }
		} else {
			// samples has multiple values for a term
			// convert to .values[]
			if (!sampleEntry[term_id].values) {
				const firstvalue = sampleEntry[term_id] // first term value of the sample
				if (firstvalue.key === key && firstvalue.value === v) continue // duplicate
				sampleEntry[term_id] = { values: [firstvalue] } // convert to object with .values[]
			}
			// add next term value to .values[]
			sampleEntry[term_id].values.push({ key, value: v })
		}
	}
	return samples
}

// FIXME change currentGeneNames[] into list of tw (but may increase request payload a lot esp for matrix with many genes)
async function mayQueryMutatedSamples(q) {
	if (!q.currentGeneNames) return // no genes, do not query mutated samples and do not limit
	// has genes. query samples mutated on any of these genes, collect sample id into a set and return
	const sampleSet = new Set()
	for (const geneName of q.currentGeneNames) {
		// TODO: use fillTW() here
		// the string can be either gene name or "chr:start-stop"
		let gene
		const c = string2pos(geneName, q.ds.genomeObj, true)
		if (c) {
			gene = {
				kind: 'coord',
				type: 'geneVariant',
				id: geneName,
				chr: c.chr,
				start: c.start,
				stop: c.stop
			}
		} else {
			gene = {
				kind: 'gene',
				type: 'geneVariant',
				id: geneName,
				gene: geneName,
				name: geneName
			}
		}
		const term2sample2value = await q.ds.mayGetGeneVariantData(
			{
				$id: geneName,
				term: {
					name: geneName,
					genes: [gene],
					type: 'geneVariant',
					groupsetting: { disabled: false }
				},
				q: { type: 'values' }
			},
			q
		)
		for (const sampleId of Object.keys(term2sample2value.get(geneName))) {
			sampleSet.add(normalizeSampleId(sampleId))
		}
	}
	return sampleSet
}

/*
works with "canned" matrix plot in a dataset, e.g. data from a text file
called in mds3.init
*/
export async function mayInitiateMatrixplots(ds) {
	if (!ds.cohort.matrixplots) return
	if (!Array.isArray(ds.cohort.matrixplots.plots)) throw 'cohort.matrixplots.plots is not array'
	for (const p of ds.cohort.matrixplots.plots) {
		if (!p.name) throw '.name missing from one of matrixplots.plots[]'
		if (p.file) {
			const matrixConfig = await read_file(path.join(serverconfig.tpmasterdir, p.file))
			const parsedConfig = JSON.parse(matrixConfig)
			p.matrixConfig = p.getConfig?.(parsedConfig) || parsedConfig
		} else {
			throw 'unknown data source of one of matrixplots.plots[]'
		}
	}
}
/*
works with "canned" NumericDictionaryTerm plot in a dataset, e.g. data from a text file
called in mds3.init
*/
export async function mayInitiateNumericDictionaryTermplots(ds) {
	if (!ds.cohort.termdb?.numericDictTermCluster?.plots) return
	if (!Array.isArray(ds.cohort.termdb.numericDictTermCluster.plots))
		throw 'cohort.termdb.numericDictTermCluster.plots is not array'
	for (const p of ds.cohort.termdb.numericDictTermCluster.plots) {
		if (!p.name) throw '.name missing from one of numericDictTermCluster.plots[]'
		if (p.file) {
			const numericDictTermClusterConfig = await read_file(path.join(serverconfig.tpmasterdir, p.file))
			const parsedConfig = JSON.parse(numericDictTermClusterConfig)
			const config = p.getConfig?.(parsedConfig) || parsedConfig
			normalizeLegacyHierClusterDataType(config)
			p.numericDictTermClusterConfig = config
		} else {
			throw 'unknown data source of one of numericDictTermCluster.plots[]'
		}
	}
}

/*
backward-compat: pre-built numericDictTermCluster plot configs (and old saved sessions) were authored
with the now-removed synthetic dataType 'numericDictTerm'. Rewrite it to the actual
term type of the clustered terms — e.g. 'float' for Drug Sensitivity.
*/
function normalizeLegacyHierClusterDataType(config) {
	if (!config || config.dataType != 'numericDictTerm') return
	const lst = config.termgroups?.find(g => g.type == 'hierCluster')?.lst
	config.dataType = lst?.[0]?.term?.type || 'float'
}

async function findListOfBins(q, tw, ds) {
	// for non-dict terms which may lack tw.term.bins
	if (tw.q.type == 'custom-bin') {
		if (!Array.isArray(tw.q.lst)) throw 'q.type is custom-bin but q.lst is missing' // when mode is custom bin, q.lst must always be present
		// custom bins are used as given and never go through compute_bins(), which is where bins
		// are colored. without this they reach the client colorless and consumers that color by bin
		// (e.g. the scatter color legend) fall back to a scheme of their own that can yield nearly
		// identical bin colors. dictionary numeric terms are already colored this way, as their bins
		// are always computed via get_bins() in termdb.sql.js
		//
		// color a per-bin copy rather than q.lst[] itself: the returned list is handed straight to
		// the response as refs.byTermId[$id].bins, and callers go on to mutate those bins (e.g.
		// termdb.barchart.js overlays q.binColored on them), which would otherwise write back into
		// the request. compute_bins() likewise returns a copy for a custom-bin config
		return assignBinColors(tw.q.lst.map(bin => ({ ...bin })))
	}
	if (tw.q.type == 'regular-bin') {
		// is regular bin. must compute the bins from tw.term.bins
		if (!tw.term.bins) {
			/* term.bins will be missing when initially launching violin plot of such terms
			in such case, edit term1 via termsetting ui (but not summary chart tab Barchart) and change it from continuous to discrete and apply to make barchart,
			tw.term.bins will be missing but tw.q.lst[] will be present.
			in such case, use it
			should be true for both q.type=regular-bin or q.type=custom-bin
			*/
			// term lacks bins. compute it on the fly. expensive step and not supposed to happen?
			await new Promise<void>((resolve, reject) => {
				const _q = {
					tw,
					genome: ds.genomename,
					dslabel: ds.label,
					filter: q.filter,
					filter0: q.filter0,
					sampleMapping: q.sampleMapping,
					sampleTypes: q.sampleTypes
				}
				void trigger_getDefaultBins(_q, ds, {
					send(bins) {
						if (bins.error) {
							reject(bins.error)
							return
						}
						tw.term.bins = bins
						resolve()
					}
				}).catch(reject)
			})
		}
		const min = tw.term.bins.min
		const max = tw.term.bins.max
		const lst = compute_bins(tw.q, () => {
			return { min, max }
		})
		for (const b of lst) {
			if (!('name' in b) && b.label) b.name = b.label
		}
		return lst
	}
	throw 'unknown tw.q.type when q.mode is discrete'
}

/*
tw{}
	term{}
		type
	q{}
		cacheid
		alleleType: 0/1
		geneticModel: 0/1/2/3
		missingGenotype: 0/1
		snp2effAle{}
		snp2refGrp{}
samples {Map}
	contains all samples that have valid data for all dict terms
	only get genotype data for these samples,
	but do not introduce new samples to this map
	as those will miss value for dict terms and ineligible for analysis

useAllSamples true/false
	if true
		-populate "samples" with all of those from cache file
		-do not perform imputation

ds{}
	the request dataset, which must be the one that made the cache file of tw.q.cacheid
*/
async function getSampleData_snplstOrLocus(tw, samples, useAllSamples, ds) {
	// tw.q.cacheid is client-provided, from any route that passes request terms to getData()
	const lines = (await read_file(snpgtCacheFile(tw.q.cacheid, ds))).split('\n')
	// cols: snpid, chr, pos, ref, alt, eff, <s1>, <s2>,...

	// array of sample ids from the cache file; note cache file contains all the samples from the dataset
	const cachesampleheader = lines[0]
		.split('\t')
		.slice(snpgtSampleColumn) // from 7th column
		.map(Number) // sample ids are integer

	if (useAllSamples) {
		for (const i of cachesampleheader) samples.set(i, { id2value: new Map() })
	}

	// make a list of true/false, same length of cachesampleheader
	// to tell if a cache file column (a sample) is in use
	// do not apply q.filter here
	// as samples{} is already computed with q.filter in getSampleData_dictionaryTerms
	const sampleinfilter = cachesampleheader.map(i => samples.has(i))

	// load cache file data into this temporary structure for computing in this function
	const snp2sample = new Map()
	// k: snpid
	// v: { effAle, refAle, altAles, samples: map { k: sample id, v: gt } }

	// load cache file to snp2sample
	for (let i = 1; i < lines.length; i++) {
		const l = lines[i].split('\t')

		const snpid = l[0] // snpid is used as "term id"

		const snpObj: any = {
			// get effect allele from q, but not from cache file
			// column [5] is for user-assigned effect allele
			refAle: l[3],
			altAles: l[4].split(','),
			samples: new Map()
		}

		if (tw.q.snp2effAle) {
			snpObj.effAle = tw.q.snp2effAle[snpid]
		} else {
			// this is missing when generated from data download ui (called from getData)
			// fill in effAle using first ALT so it can return data
			snpObj.effAle = snpObj.altAles[0]
		}

		snp2sample.set(snpid, snpObj)

		for (const [j, sampleid] of cachesampleheader.entries()) {
			if (!sampleinfilter[j]) {
				// this sample is filtered out
				continue
			}
			const gt = l[j + snpgtSampleColumn]
			if (gt) {
				snp2sample.get(snpid).samples.set(sampleid, gt)
			}
		}
	}

	// imputation
	if (tw.term.type == 'snplst' && !useAllSamples) {
		doImputation(snp2sample, tw, cachesampleheader, sampleinfilter)
	}

	// for all snps, count samples by genotypes, keep in snpgt2count, for showing as result.headerRow
	tw.snpgt2count = new Map()
	// k: snpid, v:{gt:INT}
	for (const [snpid, o] of snp2sample) {
		const gt2count = new Map()
		for (const [, gt] of o.samples) {
			// count gt for this snp
			gt2count.set(gt, 1 + (gt2count.get(gt) || 0))
		}
		tw.snpgt2count.set(snpid, gt2count)
	}

	categorizeSnpsByAF(tw, snp2sample)
	// tw.lowAFsnps, tw.highAFsnps, tw.monomorphicLst, tw.snpid2AFstr are created

	// for highAFsnps, write data into "samples{}" for model-fitting
	for (const [snpid, o] of tw.highAFsnps) {
		for (const [sampleid, gt] of o.samples) {
			// for this sample, convert gt to value
			const [gtA1, gtA2] = gt.split('/') // assuming diploid
			const v = applyGeneticModel(tw, o.effAle, gtA1, gtA2)
			// sampleid must be present in samples{map}, no need to check
			samples.get(sampleid).id2value.set(snpid, { key: v, value: v })
		}
	}
}

/* categorize variants to three groups:
lower than cutoff:
	create tw.lowAFsnps and store these, later to be analyzed by Fisher/Wilcox
higher than cutoff:
	keep in snp2sample
monomorphic:
	delete from snp2sample, do not analyze
	// TODO: may report this to user

prev comments on this func:
 creates following on the tw{} to divide the snps
 tw.lowAFsnps{} tw.highAFsnp tw.monomorphicLst[] tw.snpid2AFstr{}
 sample data for high-AF snps are kept in sampledata[]
*/
function categorizeSnpsByAF(tw, snp2sample) {
	// same as snp2sample, to store snps with AF<cutoff, later to use for Fisher
	tw.lowAFsnps = new Map()
	// same as snp2sample, to store snps with AF>=cutoff, to be used for model-fitting
	tw.highAFsnps = new Map()
	// list of snpid for monomorphic ones
	tw.monomorphicLst = []
	tw.snpid2AFstr = new Map()
	// k: snpid, v: af string, '5.1%', for display only, not for computing

	for (const [snpid, o] of snp2sample) {
		if (tw.snpgt2count.get(snpid).size == 1) {
			// monomorphic, not to be used for any analysis
			tw.monomorphicLst.push(snpid)
			continue
		}

		const totalsamplecount = o.samples.size
		// o.effAle is effect allele
		let effAleCount = 0 // count number of effect alleles across samples
		for (const [, gt] of o.samples) {
			const [a1, a2] = gt.split('/') // assuming diploid
			effAleCount += (a1 == o.effAle ? 1 : 0) + (a2 == o.effAle ? 1 : 0)
		}

		const af = effAleCount / (totalsamplecount * 2)
		tw.snpid2AFstr.set(snpid, (af * 100).toFixed(1) + '%')

		if (af < tw.q.AFcutoff / 100) {
			// AF lower than cutoff, will not use for model-fitting
			// move this snp from snp2sample to lowAFsnps
			tw.lowAFsnps.set(snpid, o)
		} else {
			// AF above cutoff, use for model-fitting
			tw.highAFsnps.set(snpid, o)
		}
	}
}

function doImputation(snp2sample, tw, cachesampleheader, sampleinfilter) {
	if (tw.q.missingGenotype == 0) {
		// as homozygous major/ref allele, which is not effect allele
		for (const o of snp2sample.values()) {
			// { effAle, refAle, altAles, samples }
			// find an allele from this snp that is not effect allele
			let notEffAle
			if (o.refAle != o.effAle) {
				notEffAle = o.refAle
			} else {
				for (const a of o.altAles) {
					if (a != o.effAle) {
						notEffAle = a
						break
					}
				}
			}
			if (!notEffAle) throw 'not finding a non-effect allele' // not possible
			for (const [i, sampleid] of cachesampleheader.entries()) {
				if (!sampleinfilter[i]) continue
				if (!o.samples.has(sampleid)) {
					// this sample is missing gt call for this snp
					o.samples.set(sampleid, notEffAle + '/' + notEffAle)
				}
			}
		}
		return
	}
	if (tw.q.missingGenotype == 1) {
		// drop sample
		const incompleteSamples = new Set() // any samples with missing gt
		for (const { samples } of snp2sample.values()) {
			for (const [i, sampleid] of cachesampleheader.entries()) {
				if (!sampleinfilter[i]) continue
				if (!samples.has(sampleid)) {
					// this sample is missing gt
					incompleteSamples.add(sampleid)
				}
			}
		}
		// delete incomplete samples from all snps
		for (const { samples } of snp2sample.values()) {
			for (const s of incompleteSamples) {
				samples.delete(s)
			}
		}
		return
	}
	throw 'invalid missingGenotype value'
}

function applyGeneticModel(tw, effAle, a1, a2) {
	switch (tw.q.geneticModel) {
		case 0:
			// additive
			return (a1 == effAle ? 1 : 0) + (a2 == effAle ? 1 : 0)
		case 1:
			// dominant
			if (a1 == effAle || a2 == effAle) return 1
			return 0
		case 2:
			// recessive
			return a1 == effAle && a2 == effAle ? 1 : 0
		case 3:
			// by genotype
			return a1 + '/' + a2
		default:
			throw 'unknown geneticModel option'
	}
}

// get categories of terms
// for now only considering geneVariant terms and
// categorical terms without .values{}
function mayGetCategories(data, q, ds) {
	const twLst: any[] = []
	for (const _tw of q.terms) {
		const tw = structuredClone({ q: {}, term: _tw.term, $id: _tw.$id })
		let term = tw.term
		if (!term.type) term = q.ds.cohort.termdb.q.termjsonByOneid(tw.term.id)
		if (term.type == 'geneVariant' || (term.type == 'categorical' && !hasValues(term))) twLst.push(tw)
	}
	if (!twLst.length) return
	const categories = {}
	for (const tw of twLst) {
		// deliberately not asking for the mname tally (withMnames): this runs for
		// every geneVariant term of every data request and the result is attached
		// to the response, where no consumer reads mnames. only the
		// termdb/categories route needs them, for the term-editing UIs
		const [lst, orderedLabels] = getCategories(data, { tw }, ds, tw.$id)
		categories[tw.$id] = { lst, orderedLabels }
	}
	return categories
}

function hasValues(term) {
	return term.values && Object.keys(term.values).length
}

/*
	data: return value of getSampleData()
	ds: dataset object
	q: req.query

each term is checked by itself, see termdb.sampleAccess.ts
*/
function mayCheckAccessToSampleData(data, ds, q) {
	if (!ds.cohort?.termdb?.checkAccessToSampleData) return
	const terms: SampleAccessTerm[] = []
	for (const sampleIds of getSampleIdsByTerm(data.samples).values()) terms.push({ sampleIds })
	mayCheckSampleAccess(q, ds, terms)
}

/* false for a row property that is not an annotation, e.g. .sample */
function isAnnotation(v: unknown) {
	return Boolean(v) && typeof v == 'object'
}

/*
remove the rows that have no annotation, along with their refs.bySampleId entries,
such as a row whose only annotation was removed by resolveTermCollectionFractions(),
so that every returned row has an annotation for at least one term
*/
export function dropRowsWithoutAnnotation(data) {
	for (const [sid, sample] of Object.entries(data.samples || {}) as [string, any][]) {
		if (Object.values(sample).some(isAnnotation)) continue
		delete data.samples[sid]
		if (data.refs?.bySampleId) delete data.refs.bySampleId[sid]
	}
}

/*
apply the "Scale values" option of a continuous numeric tw, from the termsetting edit menu, so that every
route that gets the term's data from getData() analyzes and plots the scaled values:
- tw.q.scale=N divides a value by N
- tw.q.transform='log10p1' replaces a value with log10(value+1). a value of -1 or less has no log, and its
  annotation is removed as if the sample had no value for the term

an uncomputable value, such as -9999 coding a missing measurement, is a category and not a quantity, so it
is kept as is. an annotation is replaced with a new object instead of edited in place, since a ds-supplied
getter may return annotation objects that it also caches
*/
export function transformContinuousValues(data, terms) {
	for (const tw of terms) {
		const transform = getContinuousValueTransform(tw.q)
		if (!transform) continue
		for (const sample of Object.values(data.samples || {}) as any[]) {
			const d = sample[tw.$id]
			if (!d || tw.term?.values?.[d.value]?.uncomputable) continue
			// a data source may give a numeric string, but not '' or an object (or null), which Number() would coerce to 0
			if (d.value === '' || typeof d.value == 'object') continue
			const raw = Number(d.value)
			if (!Number.isFinite(raw)) continue
			const v = transform.forward(raw)
			if (Number.isFinite(v)) sample[tw.$id] = { ...d, key: v, value: v }
			else delete sample[tw.$id] // no transformed value, such as the log of a value <= -1
		}
	}
}

/* annotation key, such as tw.$id -> ids of the samples with an annotation for the key */
function getSampleIdsByTerm(samples: Record<string, any>) {
	const idsByTerm = new Map<string, Set<string>>()
	for (const [sid, sample] of Object.entries(samples)) {
		for (const [k, v] of Object.entries(sample)) {
			if (!isAnnotation(v)) continue
			if (!idsByTerm.has(k)) idsByTerm.set(k, new Set())
			idsByTerm.get(k)!.add(sid)
		}
	}
	return idsByTerm
}
