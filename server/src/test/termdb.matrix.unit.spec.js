import tape from 'tape'
import Database from 'better-sqlite3'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
	divideTerms,
	getData,
	getSamples,
	getSampleData_dictionaryTerms_cached,
	getSampleData_dictionaryTerms_termdb,
	getAnnotationRows,
	id2sampleRef,
	setSampleLstData,
	mapSampleLstGroups,
	isNegatedSampleLstOnlyRequest,
	hasFilterTermsUnsupportedByFilterSamples,
	resolveSampleMapping,
	getSampleTypeAncestors,
	shouldMapParent2Children,
	dropRowsWithoutAnnotation,
	transformContinuousValues,
	shouldMapChildren2Parent,
	getAnnotationSampleMapping,
	getSqlAnnotationSampleMapping,
	mayMapNonDictionaryData,
	getSampleTypeName
} from '../termdb.matrix.js'
import { getAuthApi, authApi } from '../auth.js'
import { init } from './load.testds.js'
import { server_init_db_queries } from '../termdb.server.init.ts'
import { sql, guardDb } from '../sql.ts'
import { getFilterCTEs } from '../termdb.filter.js'
import { trigger_getDefaultBins } from '../termdb.getDefaultBins.js'
import { makeCacheid } from '../termdb.snp.js'
import { snpgtCacheFile } from '../utils.js'
import { mayLimitSamples } from '../mds3.filter.js'

/*
test sections:

divideTerms: sorts terms by type
divideTerms: assigns $id if missing
divideTerms: assigns $id from term.name if id missing
divideTerms: drops role-restricted dict terms via isTermVisible
divideTerms: shorthand dict terms (no type, just id) are also gated by isTermVisible
divideTerms: q.__protected__ is forwarded to the isTermVisible hook
divideTerms: termCollection visibility decided by member terms (term.termlst)
setSampleLstData: annotates group members, adds missing samples when unfiltered
setSampleLstData: scopedSamples bounds which missing samples may be added
setSampleLstData: negated group covers the samples that are not listed
setSampleLstData: an explicit membership is not overwritten by a later negated group
setSampleLstData: accepts value.sample as well as value.sampleId
setSampleLstData: normalizes ids and ignores values without one
setSampleLstData: a prototype-named sample id cannot write outside samples{}
setSampleLstData: handles multiple samplelst terms and empty/missing group values
setSampleLstData: throws when q.groups is not an array
mapSampleLstGroups: the groups of a samplelst term are mapped to the queried sample types
isNegatedSampleLstOnlyRequest: only fires when a negation has no universe to subtract from
hasFilterTermsUnsupportedByFilterSamples: detects filter terms filterSamples() cannot resolve
getData: samplelst overlay resolves on a dataset without a sqlite db
getData: alerts of a geneVariant term are returned with the term
getData: a categorical groupset with filter groups is assigned by each group filter
getData: an untrustworthy scope adds no absent group member
getData: a request of only a negated samplelst group is rejected
shouldMapParent2Children: handles object sample type metadata with child sample types
getData: custom bins of a non-dict numeric term come back colored and distinct
getData: custom bins of a single-cell gene expression term come back colored and distinct
getData: single-cell terms take precedence over configured sample type labels
*/

tape('id2sampleRef(): prefers id2sampleRefs, else id2sampleName raw-then-Number, no NaN on string ids', test => {
	// dataset exposing id2sampleRefs -> its object is returned as-is (raw id passed through)
	const dsRefs = { cohort: { termdb: { q: { id2sampleRefs: id => ({ label: 'R' + id, extra: 1 }) } } } }
	test.deepEqual(id2sampleRef('abc', dsRefs), { label: 'Rabc', extra: 1 }, 'id2sampleRefs wins and gets the raw id')

	// integer-keyed id2sampleName (native-like): a stringified samples{} key resolves via the Number() fallthrough
	const ints = new Map([[7, 'seven']])
	const dsInt = { cohort: { termdb: { q: { id2sampleName: id => ints.get(id) } } } }
	test.deepEqual(
		id2sampleRef('7', dsInt),
		{ label: 'seven' },
		'integer-keyed id2sampleName resolves stringified key via Number()'
	)

	// string-keyed id2sampleName (uuid): raw lookup works, never coerced to NaN (regression guard for the review)
	const strs = new Map([['case-uuid', 'CASE-1']])
	const dsStr = { cohort: { termdb: { q: { id2sampleName: id => strs.get(id) } } } }
	test.deepEqual(id2sampleRef('case-uuid', dsStr), { label: 'CASE-1' }, 'non-numeric string id resolves raw, not NaN')

	// neither method -> undefined (caller skips assignment)
	test.equal(id2sampleRef('x', { cohort: { termdb: { q: {} } } }), undefined, 'no method -> undefined')
	test.equal(id2sampleRef('x', {}), undefined, 'missing termdb.q -> undefined, no throw')

	test.end()
})

tape('getSamples: currentGeneNames retains nonnumeric string sample IDs', async t => {
	const id = 'case-uuid'
	const q = {
		currentGeneNames: ['TP53'],
		ds: {
			genomeObj: { chrlookup: {} },
			mayGetGeneVariantData: async tw => new Map([[tw.$id, { [id]: { key: 'TP53', values: [] } }]])
		}
	}
	const rows = [
		{ sample: id, key: 'Status', term_id: 'status', value: 'keep' },
		{ sample: 'case-other', key: 'Status', term_id: 'status', value: 'drop' }
	]
	const samples = await getSamples(q, rows, [])
	t.deepEqual(Object.keys(samples), [id], 'string sample ID matches the gene-variant result')
	t.equal(samples[id].status.value, 'keep', 'matching sample annotation is retained')
	t.end()
})

tape('\n', function (test) {
	test.comment('-***- modules/termdb.matrix specs -***-')
	test.end()
})

const emptyDs = { cohort: { termdb: {} } }

tape('getSampleTypeName: selects labels from query and returned sample types', t => {
	const sampleTypes = {
		1: { name: 'patient', plural_name: 'patients', parent_id: null },
		2: { name: 'child', plural_name: 'children', parent_id: 1 },
		3: { name: 'other child', plural_name: 'other children', parent_id: 1 }
	}
	const ds = { cohort: { termdb: { sampleTypes } }, sampleId2Type: new Map([[20, 2]]) }

	t.deepEqual(
		getSampleTypeName({ terms: [] }, ds, {}, true),
		{ name: 'cell', plural_name: 'cells' },
		'uses cell labels for single-cell data'
	)
	t.deepEqual(
		getSampleTypeName({ terms: [{ term: { sampleTypeLabel: 'patient' } }], sampleTypes: [2] }, ds, {}),
		{ name: 'sample', plural_name: 'samples' },
		'uses generic labels for labeled terms at non-root sample types'
	)
	t.deepEqual(
		getSampleTypeName({ terms: [], sampleTypes: [2, 3] }, ds, {}),
		{ name: 'child / other child', plural_name: 'children / other children' },
		'combines labels for configured sample types'
	)
	t.equal(
		getSampleTypeName({ terms: [] }, ds, { 20: { sampleId: 20 } }),
		sampleTypes[2],
		'infers the type from a returned sample ID'
	)
	t.end()
})

tape('divideTerms: sorts terms by type', t => {
	const dictTerm = { term: { type: 'categorical', id: 'd1' } }
	const dictTerm2 = { term: { type: 'float', id: 'd1' } }
	const geneVariantTerm = { term: { type: 'geneVariant', id: 'g1' } }
	const nonDictTerm = { term: { type: 'geneExpression', id: 'n1' } }
	const unknownTypeTerm = { term: { id: 'u1' } }
	const noTerm = {}

	const q = {
		terms: [dictTerm, dictTerm2, geneVariantTerm, nonDictTerm, unknownTypeTerm, noTerm]
	}
	const [dict, geneVariant, nonDict] = divideTerms(q, emptyDs)

	t.deepEqual(dict, [dictTerm, dictTerm2, unknownTypeTerm], 'Dictionary terms and terms with only id go to dict')
	t.deepEqual(geneVariant, [geneVariantTerm], 'Gene variant terms go to geneVariantTws')
	t.deepEqual(nonDict, [nonDictTerm, noTerm], 'Non-dictionary and unknown terms go to nonDict')
	t.end()
})

tape('resolveSampleMapping: explicit direction overrides automatic inference', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { name: 'Root', parent_id: null },
					2: { name: 'Child A', parent_id: 1 },
					3: { name: 'Child B', parent_id: 1 }
				}
			}
		}
	}

	const query = {
		sampleMapping: 'parentToChildren',
		terms: [{ term: { id: 'gene', sampleTypes: [2, 3] } }]
	}
	resolveSampleMapping(query, ds)
	t.equal(query.sampleMapping, 'parentToChildren', 'an explicit direction is preserved')
	t.deepEqual(query.sampleTypes, [2, 3], 'sample types are derived from the query')

	const unmapped = {
		terms: [{ term: { id: 'gene', sampleTypes: [2, 3] } }]
	}
	resolveSampleMapping(unmapped, ds)
	t.notOk(Object.hasOwn(unmapped, 'sampleMapping'), 'a single term leaves the mapping property absent')
	t.deepEqual(unmapped.sampleTypes, [2, 3], 'the same query-derived sample types are preserved')
	t.end()
})

tape('resolveSampleMapping: does not invent sample types without a query scope', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { name: 'Root', parent_id: null },
					2: { name: 'Child A', parent_id: 1 },
					3: { name: 'Child B', parent_id: 1 }
				}
			}
		}
	}

	const mapParents = { sampleMapping: 'parentToChildren' }
	resolveSampleMapping(mapParents, ds)
	t.equal(mapParents.sampleMapping, 'parentToChildren', 'explicit intent is preserved without a query scope')
	t.equal(mapParents.sampleTypes, undefined, 'no sample types are synthesized without a query scope')
	const automatic = {}
	resolveSampleMapping(automatic, ds)
	t.notOk(Object.hasOwn(automatic, 'sampleMapping'), 'an empty query leaves the mapping property absent')
	t.end()
})

tape('resolveSampleMapping: maps sister sample types to their common parent', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { name: 'Root', parent_id: null },
					2: { name: 'Child A', parent_id: 1 },
					3: { name: 'Child B', parent_id: 1 },
					4: { name: 'Unrelated', parent_id: 5 },
					5: { name: 'Other root', parent_id: null }
				}
			}
		}
	}

	const sisterTerms = {
		terms: [{ term: { id: 'a', sampleTypes: [2] } }, { term: { id: 'b', sampleTypes: [3] } }]
	}
	resolveSampleMapping(sisterTerms, ds)
	t.equal(sisterTerms.sampleMapping, 'childrenToParent', 'sister sample types enable mapping')
	t.deepEqual(sisterTerms.sampleTypes, [1], 'query sample type becomes the common parent')

	const oneTerm = { terms: [{ term: { id: 'a', sampleTypes: [2] } }] }
	resolveSampleMapping(oneTerm, ds)
	t.notOk(Object.hasOwn(oneTerm, 'sampleMapping'), 'one term does not enable mapping')
	resolveSampleMapping(oneTerm, ds)
	t.notOk(Object.hasOwn(oneTerm, 'sampleMapping'), 'repeated resolution still leaves mapping absent')
	t.deepEqual(oneTerm.sampleTypes, [2], 'repeated resolution preserves the sample types')

	const unrelatedTerms = {
		terms: [{ term: { id: 'a', sampleTypes: [2] } }, { term: { id: 'b', sampleTypes: [4] } }]
	}
	t.throws(
		() => resolveSampleMapping(unrelatedTerms, ds),
		/unable to infer sample mapping/,
		'unrelated sample types without a common parent reject automatic mapping'
	)
	t.end()
})

tape('resolveSampleMapping: finds parents shared across sample type sets', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { name: 'Shared parent', parent_id: null },
					4: { name: 'Parent A', parent_id: null },
					5: { name: 'Parent B', parent_id: null },
					2: { name: 'Child A', parent_id: 1 },
					3: { name: 'Child B', parent_id: 1 },
					6: { name: 'Child C', parent_id: 4 },
					7: { name: 'Child D', parent_id: 5 }
				}
			}
		}
	}
	const q = {
		terms: [{ term: { id: 'a', sampleTypes: [2, 6] } }, { term: { id: 'b', sampleTypes: [3, 7] } }]
	}
	resolveSampleMapping(q, ds)
	t.equal(q.sampleMapping, 'childrenToParent', 'shared parent enables children-to-parent mapping')
	t.deepEqual(q.sampleTypes, [1], 'query sample types are the intersection of per-set parents')
	t.end()
})

tape('resolveSampleMapping: childrenToParent targets the root sample type', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { name: 'Root', parent_id: null },
					2: { name: 'Child A', parent_id: 1 },
					3: { name: 'Child B', parent_id: 1 },
					4: { name: 'Grandchild', parent_id: 2 },
					5: { name: 'Other root', parent_id: null }
				}
			}
		}
	}
	const resolve = types => {
		const q = {
			sampleMapping: 'childrenToParent',
			terms: types.map((sampleTypes, i) => ({ term: { id: 't' + i, sampleTypes } }))
		}
		resolveSampleMapping(q, ds)
		return q
	}
	t.deepEqual(resolve([[2], [3]]).sampleTypes, [1], 'sister sample types map to their root')
	t.deepEqual(resolve([[2]]).sampleTypes, [1], 'a single child-level term maps to its root')
	t.deepEqual(
		resolve([[1], [2]]).sampleTypes,
		[1],
		'a term without a parent is not mapped and does not change the target'
	)
	t.deepEqual(resolve([[4]]).sampleTypes, [1], 'a term below an intermediate type maps to the root, not to its parent')
	t.deepEqual(resolve([[4], [1]]).sampleTypes, [1], 'the target is the root, not the parent of the deepest term')
	t.deepEqual(resolve([[1], [1]]).sampleTypes, [1], 'nothing is mapped when no sample type has a parent')
	t.throws(() => resolve([[1], [5]]), /multiple root sample types found/, 'several root sample types are rejected')
	t.deepEqual(resolve([[2], [4]]).sampleTypes, [1], 'different levels map to their root')
	t.equal(resolve([[2], [3]]).sampleMapping, 'childrenToParent', 'the explicit mapping is preserved')
	t.end()
})

tape('sample mapping traverses multilevel sample hierarchies', t => {
	const sampleTypes = {
		0: { parent_id: null },
		1: { parent_id: 0 },
		2: { parent_id: 1 },
		3: { parent_id: 1 },
		4: { parent_id: 2 },
		5: { parent_id: 2 },
		6: { parent_id: 3 },
		7: { parent_id: null },
		8: { parent_id: 7 },
		9: { parent_id: 7 }
	}
	const ds = {
		cohort: { termdb: { hasSampleAncestry: true, sampleTypes } },
		getFilter0SampleTypesLst: filter0 => filter0 || []
	}
	const tw = (...types) => ({ term: { sampleTypes: types } })
	const resolve = (terms, sampleMapping) => {
		const q = { terms, sampleMapping }
		resolveSampleMapping(q, ds)
		return q
	}
	t.deepEqual(getSampleTypeAncestors(4, sampleTypes), [2, 1, 0], 'ancestors are nearest first, including root 0')
	t.deepEqual(getSampleTypeAncestors(0, sampleTypes), [], 'a root has no ancestors')
	t.throws(
		() => getSampleTypeAncestors(1, { 1: { parent_id: 2 }, 2: { parent_id: 1 } }),
		/cycle/,
		'cycles are rejected'
	)
	t.throws(
		() => getSampleTypeAncestors(1, { 1: { parent_id: 2 } }),
		/invalid sample type/,
		'missing parents are rejected'
	)

	const downward = resolve([tw(0), tw(4)])
	t.equal(downward.sampleMapping, 'parentToChildren', 'a distant ancestor maps down')
	t.deepEqual(downward.sampleTypes, [4], 'the deepest queried type is targeted')
	t.ok(
		shouldMapParent2Children(tw(0), ds, 'parentToChildren', ['4']),
		'annotation mapping recognizes a distant ancestor'
	)
	t.ok(
		shouldMapChildren2Parent(tw(4), ds, 'childrenToParent', [0]),
		'annotation mapping recognizes a distant descendant'
	)
	t.notOk(shouldMapChildren2Parent(tw(4), ds, 'childrenToParent', [3]), 'a different branch is not an ancestor')

	for (const [terms, mapping, target] of [
		[[tw(4), tw(5)], undefined, [2]],
		[[tw(4), tw(6)], undefined, [1]]
	]) {
		const q = resolve(terms, mapping)
		t.equal(q.sampleMapping, 'childrenToParent', 'divergent child types map upward')
		t.deepEqual(q.sampleTypes, target, 'only the nearest shared ancestor is targeted')
	}
	for (const terms of [[tw(4), tw(6)], [tw(4)], [tw(1), tw(5)]]) {
		const q = resolve(terms, 'childrenToParent')
		t.equal(q.sampleMapping, 'childrenToParent', 'the explicit mapping is preserved')
		t.deepEqual(q.sampleTypes, [0], 'explicit upward mapping targets the root, above the nearest shared ancestor')
	}
	const aligned = resolve([tw(4, 6), tw(6, 4)])
	t.notOk(aligned.sampleMapping, 'matching sets in different branches remain aligned')
	t.deepEqual(aligned.sampleTypes, [4, 6], 'matching sets retain their types')
	const filtered = { terms: [tw(4)], filter0: [{ sampleTypes: [6] }] }
	resolveSampleMapping(filtered, ds)
	t.equal(filtered.sampleMapping, 'childrenToParent', 'filter types participate in ancestor inference')
	t.deepEqual(filtered.sampleTypes, [1], 'term and filter target their nearest shared ancestor')
	const multipleTrees = resolve([tw(4, 8), tw(5, 9)])
	t.equal(multipleTrees.sampleMapping, 'childrenToParent', 'multiple shared branches map upward')
	t.deepEqual(multipleTrees.sampleTypes, [2, 7], 'the closest shared ancestor in each tree is retained')
	t.throws(() => resolve([tw(4), tw(8)]), /unable to infer sample mapping/, 'unrelated trees do not map')
	t.throws(
		() => resolve([tw(4), tw(8)], 'childrenToParent'),
		/multiple root sample types found/,
		'explicit upward mapping rejects unrelated trees'
	)
	t.end()
})

tape('resolveSampleMapping: a term without sample types reads the leaf types of a multilevel hierarchy', async t => {
	// case 1 > visit 2 > tissue 3 > samples 4 and 5
	const sampleTypes = {
		1: { parent_id: null },
		2: { parent_id: 1 },
		3: { parent_id: 2 },
		4: { parent_id: 3 },
		5: { parent_id: 3 }
	}
	const ds = {
		sampleId2Type: new Map([
			[30, 3],
			[40, 4]
		]),
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes,
				term2SampleType: new Map(),
				sampleAncestry: [{ sample_id: 40, ancestor_id: 30, distance: 1 }]
			}
		}
	}
	const tw = { $id: 'x', term: { type: 'geneExpression', gene: 'TP53' } }
	const q = { ds, terms: [tw] }
	resolveSampleMapping(q, ds)
	t.equal(q.sampleMapping, undefined, 'should not map the term between sample levels')
	t.deepEqual(q.sampleTypes, [4, 5], 'should read the leaf sample types, without the intermediate levels')
	t.deepEqual(
		{ ...(await mayMapNonDictionaryData(tw, q, { 40: 7 })) },
		{ 40: 7 },
		'should keep the values of the leaf samples'
	)
	t.end()
})

/* a case with visits, the specimens of a visit, and the samples of a specimen:
1 case > 2 visit > 3 marrow > 5 tumor, 7 microenvironment
                 > 4 blood  > 6 tumor, 8 plasma */
const specimenSampleTypes = {
	1: { parent_id: null },
	2: { parent_id: 1 },
	3: { parent_id: 2 },
	4: { parent_id: 2 },
	5: { parent_id: 3 },
	6: { parent_id: 4 },
	7: { parent_id: 3 },
	8: { parent_id: 4 }
}

tape('resolveSampleMapping: maps terms above and below to the sample type they share', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: specimenSampleTypes,
				// a case-level term whose data are about the tumor samples
				term2SampleType: new Map([['risk', { sampleType: 1, childSampleTypes: [5, 6] }]])
			}
		},
		getFilter0SampleTypesLst: filter0 => filter0 || []
	}
	const tw = (...types) => ({ term: { sampleTypes: types } })
	const riskTw = { term: { id: 'risk' } }
	const filter = (...types) => ({ type: 'tvslst', lst: [{ type: 'tvs', tvs: { term: { sampleTypes: types } } }] })
	const [caseTw, tumorTw, envTw] = [tw(1), tw(5, 6), tw(7)]
	const riskFilter = { type: 'tvslst', lst: [{ type: 'tvs', tvs: { term: { id: 'risk' } } }] }
	for (const [label, query, sampleMapping, sampleTypes] of [
		['tumor and microenvironment terms', { terms: [tumorTw, envTw] }, 'childrenToParent', [3]],
		['with a case-level term', { terms: [tumorTw, envTw, caseTw] }, 'toSampleTypes', [3]],
		['with a case-level filter', { terms: [tumorTw, envTw], filter: filter(1) }, 'toSampleTypes', [3]],
		['with a case-level filter0', { terms: [tumorTw, envTw], filter0: [{ sampleTypes: [1] }] }, 'toSampleTypes', [3]],
		['with a visit-level term', { terms: [tumorTw, envTw, tw(2)] }, 'toSampleTypes', [3]],
		['with a term of the specimen itself', { terms: [tumorTw, envTw, tw(3)] }, 'childrenToParent', [3]],
		['a case-level term and a tumor term', { terms: [caseTw, tumorTw] }, 'parentToChildren', [5, 6]],
		[
			'a case-level and a specimen term over a tumor term',
			{ terms: [caseTw, tw(3), tumorTw] },
			'parentToChildren',
			[5]
		],
		['terms of marrow and blood samples', { terms: [tw(7), tw(8)] }, 'childrenToParent', [2]],
		['a term about the tumor samples, and a tumor term', { terms: [riskTw, tw(5, 6, 8)] }, 'parentToChildren', [5, 6]],
		['a term about the tumor samples, and a microenvironment term', { terms: [riskTw, envTw] }, 'toSampleTypes', [3]],
		['a term about the tumor samples, and a case-level term', { terms: [riskTw, caseTw] }, undefined, [1]],
		// a filter keeps the cases and their samples, whichever of these its term is about
		[
			'a filter about the tumor samples, and a microenvironment term',
			{ terms: [envTw], filter: riskFilter },
			'parentToChildren',
			[7]
		],
		[
			'a filter0 about the tumor samples, and a microenvironment term',
			{ terms: [envTw], filter0: [{ sampleTypes: [1], childSampleTypes: [5, 6] }] },
			'parentToChildren',
			[7]
		],
		[
			'a filter about the tumor samples, and tumor and microenvironment terms',
			{ terms: [tumorTw, envTw], filter: riskFilter },
			'toSampleTypes',
			[3]
		],
		[
			'a filter about the tumor samples, and a case-level term mapped to its samples',
			{ terms: [caseTw], filter: riskFilter, sampleMapping: 'parentToChildren' },
			'parentToChildren',
			[5, 6, 7, 8]
		],
		[
			'a term about the tumor samples, mapped to its samples',
			{ terms: [riskTw], sampleMapping: 'parentToChildren' },
			'parentToChildren',
			[5, 6]
		],
		[
			'toSampleTypes without sample types',
			{ terms: [tumorTw, envTw, caseTw], sampleMapping: 'toSampleTypes' },
			'toSampleTypes',
			[3]
		],
		[
			'toSampleTypes of aligned terms',
			{ terms: [tumorTw, tumorTw], sampleMapping: 'toSampleTypes' },
			undefined,
			[5, 6]
		],
		[
			'toSampleTypes to the cases, of terms below them',
			{ terms: [caseTw, tumorTw, envTw], sampleMapping: 'toSampleTypes', sampleTypes: [1] },
			'childrenToParent',
			[1]
		],
		[
			'toSampleTypes to the cases, of case-level terms',
			{ terms: [caseTw, caseTw], sampleMapping: 'toSampleTypes', sampleTypes: [1] },
			undefined,
			[1]
		],
		[
			'toSampleTypes to the specimen, of terms above and below it',
			{ terms: [caseTw, envTw], sampleMapping: 'toSampleTypes', sampleTypes: ['3'] },
			'toSampleTypes',
			[3]
		]
	]) {
		const q = structuredClone(query)
		resolveSampleMapping(q, ds)
		t.equal(q.sampleMapping, sampleMapping, `${label}: mapping`)
		t.deepEqual(q.sampleTypes, sampleTypes, `${label}: target types`)
	}
	t.throws(
		() => resolveSampleMapping({ terms: [caseTw], sampleMapping: 'toParent' }, ds),
		/invalid q.sampleMapping/,
		'an unknown mapping is rejected'
	)
	t.end()
})

tape('sample mapping direction of a term is read from its sample types', t => {
	const ds = { cohort: { termdb: { hasSampleAncestry: true, sampleTypes: specimenSampleTypes } } }
	const tw = (...types) => ({ term: { sampleTypes: types } })
	// to the marrow specimen [3], by term sample types: [maps down, maps up]
	const cases = [
		['a case-level term', tw(1), true, false],
		['a visit-level term', tw(2), true, false],
		['a marrow sample term', tw(5), false, true],
		['a marrow and blood sample term', tw(5, 6), false, true],
		['a term of the specimen', tw(3), false, false],
		['a blood sample term', tw(8), false, false],
		['a blood specimen term', tw(4), false, false]
	]
	for (const sampleMapping of ['toSampleTypes', 'parentToChildren', 'childrenToParent']) {
		for (const [label, term, down, up] of cases) {
			t.equal(shouldMapParent2Children(term, ds, sampleMapping, [3]), down, `${sampleMapping}, ${label}: maps down`)
			t.equal(shouldMapChildren2Parent(term, ds, sampleMapping, [3]), up, `${sampleMapping}, ${label}: maps up`)
		}
	}
	t.equal(shouldMapParent2Children(tw(1), ds, undefined, [3]), false, 'no mapping down without q.sampleMapping')
	t.equal(shouldMapChildren2Parent(tw(5), ds, undefined, [3]), false, 'no mapping up without q.sampleMapping')
	t.equal(shouldMapParent2Children(tw(1), ds, 'toSampleTypes', []), false, 'no mapping without target sample types')

	const q = { ds, sampleMapping: 'toSampleTypes', sampleTypes: [3] }
	t.deepEqual(
		getAnnotationSampleMapping(q, tw(1)),
		{ source: 'ancestor_id', target: 'sample_id', targetTypes: [3], keepTargetSamples: false },
		'a case-level term maps down to the specimen'
	)
	t.deepEqual(
		getAnnotationSampleMapping(q, tw(7)),
		{ source: 'sample_id', target: 'ancestor_id', targetTypes: [3], keepTargetSamples: false },
		'a sample term maps up to the specimen, in the same request'
	)
	t.deepEqual(
		getAnnotationSampleMapping(q, tw(3, 5)),
		{ source: 'sample_id', target: 'ancestor_id', targetTypes: [3], keepTargetSamples: true },
		'a term of the specimen and its samples keeps the specimen samples'
	)
	t.equal(getAnnotationSampleMapping(q, tw(3)), undefined, 'a term of the specimen is not mapped')
	t.throws(
		() => getAnnotationSampleMapping(q, tw(1, 5)),
		/cannot map samples in both directions/,
		'a term with samples above and below the target is rejected'
	)
	t.end()
})

// samples of specimenSampleTypes: case 10 > visit 11 > marrow 12 > tumor 15 and 14; marrow 13 (same visit) > tumor 16
function makeSpecimenDs() {
	return {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: specimenSampleTypes,
				// the rows of the higher sample id first: the order must not decide which source is used
				sampleAncestry: [
					{ sample_id: 15, ancestor_id: 12, distance: 1 },
					{ sample_id: 15, ancestor_id: 11, distance: 2 },
					{ sample_id: 15, ancestor_id: 10, distance: 3 },
					{ sample_id: 14, ancestor_id: 12, distance: 1 },
					{ sample_id: 14, ancestor_id: 11, distance: 2 },
					{ sample_id: 14, ancestor_id: 10, distance: 3 },
					{ sample_id: 16, ancestor_id: 13, distance: 1 },
					{ sample_id: 16, ancestor_id: 11, distance: 2 },
					{ sample_id: 16, ancestor_id: 10, distance: 3 },
					{ sample_id: 13, ancestor_id: 11, distance: 1 },
					{ sample_id: 13, ancestor_id: 10, distance: 2 },
					{ sample_id: 12, ancestor_id: 11, distance: 1 },
					{ sample_id: 12, ancestor_id: 10, distance: 2 },
					{ sample_id: 11, ancestor_id: 10, distance: 1 }
				]
			}
		},
		sampleId2Type: new Map([
			[10, 1],
			[11, 2],
			[12, 3],
			[13, 3],
			[14, 5],
			[15, 5],
			[16, 5]
		])
	}
}

tape('mayMapNonDictionaryData: keeps target samples and picks one source by distance, then id', async t => {
	const ds = makeSpecimenDs()
	const tw = (...types) => ({ term: { type: 'geneExpression', sampleTypes: types } })
	const map = async (term, sampleTypes, values) => ({
		...(await mayMapNonDictionaryData(term, { ds, sampleMapping: 'toSampleTypes', sampleTypes }, values))
	})
	t.deepEqual(
		await map(tw(5), [3], { 15: 'b', 14: 'a', 16: 'c' }),
		{ 12: 'a', 13: 'c' },
		'a specimen gets the value of its sample with the lowest id'
	)
	t.deepEqual(
		await map(tw(3, 5), [1], { 16: 'sample', 13: 'specimen' }),
		{ 10: 'specimen' },
		'a case gets the value of the nearest sample below it, over a lower one'
	)
	t.deepEqual(
		await map(tw(3, 5), [3], { 12: 'own', 14: 'a', 16: 'c' }),
		{ 12: 'own', 13: 'c' },
		'a sample of a target type keeps its own value, and another gets a mapped one'
	)
	t.deepEqual(
		await map(tw(1), [3], { 10: 'case' }),
		{ 12: 'case', 13: 'case' },
		'a case gives its value to each specimen below it'
	)
	t.deepEqual(await map(tw(3), [3], { 12: 'own' }), { 12: 'own' }, 'values of the target type are returned as they are')
	t.end()
})

tape('getSampleData_dictionaryTerms_cached: maps cached values to the queried sample types', async t => {
	const ds = makeSpecimenDs()
	// a term of the tumor samples, with cached values
	ds.cohort.termdb.term2SampleType = new Map([['fraction', 5]])
	ds.termid2sample2value = new Map([
		[
			'fraction',
			new Map([
				[15, 0.5],
				[14, 0.2],
				[16, 0.4]
			])
		]
	])
	const tw = { $id: 'fraction', term: { id: 'fraction', type: 'float' }, q: { mode: 'continuous' } }
	const get = async q => {
		const samples = Object.create(null)
		await getSampleData_dictionaryTerms_cached({ ds, ...q }, [tw], samples, {})
		return Object.fromEntries(Object.entries(samples).map(([id, sample]) => [id, sample.fraction.value]))
	}
	t.deepEqual(
		await get({ sampleMapping: 'childrenToParent', sampleTypes: [3] }),
		{ 12: 0.2, 13: 0.4 },
		'a specimen gets the cached value of a sample below it'
	)
	t.deepEqual(
		await get({ sampleMapping: 'toSampleTypes', sampleTypes: [1] }),
		{ 10: 0.2 },
		'a case gets the cached value of a sample below it'
	)
	t.deepEqual(
		await get({ sampleTypes: [5] }),
		{ 14: 0.2, 15: 0.5, 16: 0.4 },
		'the samples keep their values without mapping'
	)
	t.deepEqual(await get({ sampleTypes: [3] }), {}, 'no value is of another sample type without mapping')
	t.end()
})

tape('getSampleData_dictionaryTerms_cached: resolves the filters once for all terms', async t => {
	const filters = []
	const ds = {
		validate_filter0: f => f,
		cohort: {
			termdb: {
				// as of a dataset that resolves a filter by its api
				filterSamples: async q => {
					filters.push(q.filter0)
					return new Set([1, 2, 9])
				}
			}
		},
		termid2sample2value: new Map([
			[
				'a',
				new Map([
					[1, 0.1],
					[3, 0.3]
				])
			],
			[
				'b',
				new Map([
					[1, 1],
					[2, 2]
				])
			],
			['c', new Map([[3, 30]])]
		])
	}
	const tws = ['a', 'b', 'c'].map(id => ({ $id: id, term: { id, type: 'float' }, q: { mode: 'continuous' } }))
	const get = async (q, twLst) => {
		const samples = Object.create(null)
		await getSampleData_dictionaryTerms_cached({ ds, ...q }, twLst, samples, {})
		return Object.fromEntries(
			Object.entries(samples).map(([id, s]) => [id, twLst.filter(tw => s[tw.$id]).map(tw => s[tw.$id].value)])
		)
	}
	const filter0 = { and: [] }
	t.deepEqual(await get({ filter0 }, tws), { 1: [0.1, 1], 2: [2] }, 'each term has the values of the kept samples')
	t.deepEqual(filters, [filter0], 'the filter is resolved once')
	t.deepEqual(await get({ filter0 }, []), {}, 'no term has no value')
	t.equal(filters.length, 1, 'and no filter is resolved for it')
	t.deepEqual(await get({}, tws), { 1: [0.1, 1], 2: [2], 3: [0.3, 30] }, 'all values are given without a filter')
	t.end()
})

tape('sample mapping in a database: a sample gets the value of the nearest source, then of the lowest id', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	// case 10 > visits 20 and 21 > specimens 30 (of 20) and 31 (of 21)
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		INSERT INTO sampleidmap VALUES (10, 1), (20, 2), (21, 2), (30, 3), (31, 3);
		INSERT INTO sample_ancestry VALUES (31, 10, 2), (31, 21, 1), (30, 10, 2), (30, 20, 1), (21, 10, 1), (20, 10, 1);
	`)
	const ds = {
		cohort: {
			db: { connection },
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 2 } }
			}
		},
		sampleId2Type: new Map([
			[10, 1],
			[20, 2],
			[21, 2],
			[30, 3],
			[31, 3]
		])
	}
	try {
		// values of a getter
		const tw = (...types) => ({ term: { type: 'geneExpression', sampleTypes: types } })
		const map = async (term, sampleTypes, values) => ({
			...(await mayMapNonDictionaryData(term, { ds, sampleMapping: 'toSampleTypes', sampleTypes }, values))
		})
		t.deepEqual(
			await map(tw(1, 2), [3], { 10: 'case', 20: 'visit' }),
			{ 30: 'visit', 31: 'case' },
			'a specimen gets the value of its visit over that of its case, which has a lower id'
		)
		t.deepEqual(
			await map(tw(2, 3), [1], { 21: 'visit', 30: 'specimen' }),
			{ 10: 'visit' },
			'a case gets the value of a visit over that of a specimen under another visit'
		)
		t.deepEqual(
			await map(tw(3), [1], { 31: 'b', 30: 'a' }),
			{ 10: 'a' },
			'a case gets the value of the specimen with the lowest id'
		)

		// annotations of the dictionary, of the samples of the term's types: those of the higher ids are listed first
		const annotations = { 31: 'specimen 31', 30: 'specimen 30', 21: 'visit 21', 10: 'case' }
		const getRows = async (termTypes, sampleTypes) => {
			const selects = [31, 30, 21, 10]
				.filter(id => termTypes.includes(ds.sampleId2Type.get(id)))
				.map(id => sql`SELECT ${id} AS sample, ${annotations[id]} AS key, ${annotations[id]} AS value`)
			const CTEs = [{ tablename: 'm', sql: sql`m AS (${sql.join(selects, sql` UNION ALL `)})` }]
			const q = { ds, sampleMapping: 'toSampleTypes', sampleTypes }
			const term = { $id: 'm', term: { type: 'categorical', sampleTypes: termTypes } }
			return (await getAnnotationRows(q, [term], undefined, CTEs)).sort((a, b) => a.sample - b.sample)
		}
		t.deepEqual(
			(await getRows([1, 2], [3])).map(row => [row.sample, row.value]),
			[
				[30, 'case'],
				[31, 'visit 21']
			],
			'a specimen gets the annotation of its visit over that of its case, and else that of its case'
		)
		t.deepEqual(
			(await getRows([3], [1])).map(row => [row.sample, row.value]),
			[[10, 'specimen 30']],
			'a case gets the annotation of the specimen with the lowest id, whichever row is first'
		)
		t.deepEqual(
			(await getRows([2, 3], [1])).map(row => [row.sample, row.value]),
			[[10, 'visit 21']],
			'a case gets the annotation of a visit over that of a specimen'
		)
		t.deepEqual(
			Object.keys((await getRows([3], [1]))[0]),
			['sample', 'key', 'value', 'term_id'],
			'a row has the columns of an annotation only'
		)
	} finally {
		connection.close()
	}
	t.end()
})

tape('getAnnotationRows: a term of the target type and of a type below it keeps its own annotations', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		INSERT INTO sampleidmap VALUES (10, 1), (20, 2), (21, 2), (30, 3), (31, 3);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (21, 10, 1), (30, 20, 1), (30, 10, 2), (31, 21, 1), (31, 10, 2);
	`)
	const ds = {
		cohort: {
			db: { connection },
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 2 } }
			}
		}
	}
	try {
		// annotations of sample 20 (type 2) and of the samples below 20 and 21 (type 3)
		const mixedTw = { $id: 'm', term: { type: 'categorical', sampleTypes: [2, 3] } }
		const CTEs = [
			{
				tablename: 'm',
				sql: sql`m AS (
					SELECT 20 AS sample, 'own' AS key, 'own' AS value
					UNION ALL SELECT 30, 'below 20', 'below 20'
					UNION ALL SELECT 31, 'below 21', 'below 21')`
			}
		]
		const q = { ds, sampleMapping: 'toSampleTypes', sampleTypes: [2] }
		const rows = await getAnnotationRows(q, [mixedTw], undefined, CTEs)
		t.deepEqual(
			rows.map(row => [row.sample, row.value]),
			[
				[20, 'own'],
				[21, 'below 21']
			],
			'a sample of the target type keeps its own annotation, and another gets a mapped one'
		)
		const filter = { CTEname: 'f', filters: sql`f AS (SELECT 21 AS sample)` }
		t.deepEqual(
			(await getAnnotationRows(q, [mixedTw], filter, CTEs)).map(row => [row.sample, row.value]),
			[[21, 'below 21']],
			'the filter applies to the kept and to the mapped samples'
		)
		const typeTw = { $id: 'm', term: { type: 'categorical', sampleTypes: [3] } }
		t.deepEqual(
			(await getAnnotationRows(q, [typeTw], undefined, CTEs)).map(row => [row.sample, row.value]),
			[
				[20, 'below 20'],
				[21, 'below 21']
			],
			'a term of the lower type only is mapped as before'
		)
	} finally {
		connection.close()
	}
	t.end()
})

tape('resolveSampleMapping: resolves automatic and explicit mapping with validated target types', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { parent_id: null },
					2: { parent_id: 1 },
					3: { parent_id: 1 }
				}
			}
		}
	}
	const terms = [{ term: { sampleTypes: [1] } }, { term: { sampleTypes: [2] } }]
	const automatic = { terms }
	resolveSampleMapping(automatic, ds)
	t.equal(automatic.sampleMapping, 'parentToChildren', 'parent and child terms infer downward mapping')
	t.deepEqual(automatic.sampleTypes, [2], 'only the queried child type is targeted')

	const upward = { terms: [{ term: { sampleTypes: [2] } }], sampleMapping: 'childrenToParent' }
	resolveSampleMapping(upward, ds)
	t.equal(upward.sampleMapping, 'childrenToParent', 'explicit upward mapping overrides single-term inference')
	t.deepEqual(upward.sampleTypes, [1], 'explicit upward mapping targets the parent')
	const sisters = { terms: [{ term: { sampleTypes: [2, 3] } }], sampleMapping: 'childrenToParent' }
	resolveSampleMapping(sisters, ds)
	t.deepEqual(sisters.sampleTypes, [1], 'explicit upward mapping accepts several sample types with the same parent')

	const noAncestry = { terms, sampleMapping: 'parentToChildren' }
	resolveSampleMapping(noAncestry, emptyDs)
	t.notOk(Object.hasOwn(noAncestry, 'sampleMapping'), 'datasets without ancestry leave the mapping property absent')
	for (const sampleMapping of [true, 'invalid', 'none', {}, []]) {
		t.throws(
			() => resolveSampleMapping({ terms, sampleMapping }, ds),
			/invalid q\.sampleMapping/,
			'invalid intent rejected'
		)
	}
	for (const sampleMapping of [false, null]) {
		const implicit = { terms, sampleMapping }
		resolveSampleMapping(implicit, ds)
		t.equal(implicit.sampleMapping, 'parentToChildren', 'falsy intent allows automatic mapping')
		t.deepEqual(implicit.sampleTypes, [2], 'automatic mapping targets the child sample type')
	}
	t.throws(
		() => resolveSampleMapping({ terms, sampleMapping: 'none', sampleTypes: [1] }, ds),
		/invalid q\.sampleMapping/,
		'removed mapping is rejected when target sample types are supplied'
	)
	t.throws(
		() => resolveSampleMapping({ sampleMapping: 'none' }, ds),
		/invalid q\.sampleMapping/,
		'removed mapping is rejected without a query scope'
	)
	for (const sampleMapping of ['parentToChildren', 'childrenToParent']) {
		const explicit = { sampleMapping, sampleTypes: [1] }
		resolveSampleMapping(explicit, ds)
		t.equal(explicit.sampleMapping, sampleMapping, 'valid direction with supplied sample types is preserved')
		t.deepEqual(explicit.sampleTypes, [1], 'supplied sample types are preserved')
	}
	const mixed = { terms, sampleMapping: 'childrenToParent' }
	resolveSampleMapping(mixed, ds)
	t.deepEqual(mixed.sampleTypes, [1], 'a term without a parent is left as is when mapping the other terms upward')
	t.end()
})

tape('resolveSampleMapping: compares type sets across terms, filter, and filter0', t => {
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: {
					1: { parent_id: null },
					2: { parent_id: 1 },
					3: { parent_id: 1 },
					4: { parent_id: 5 },
					5: { parent_id: null }
				}
			}
		},
		getFilter0SampleTypesLst: filter0 => filter0 || []
	}
	const tw = sampleTypes => ({ term: { sampleTypes } })
	const filter = (...sets) => ({
		type: 'tvslst',
		lst: sets.map(sampleTypes => ({ type: 'tvs', tvs: tw(sampleTypes) }))
	})
	const cases = [
		['matching single-type root sets are aligned', { terms: [tw([1]), tw([1, 1])], sampleTypes: [2] }, undefined, [2]],
		['one mixed-level term', { terms: [tw([1, 2])] }, 'parentToChildren', [2]],
		['identical mixed-level terms', { terms: [tw([1, 2]), tw([2, 1, 2])] }, 'parentToChildren', [2]],
		['identical sibling terms', { terms: [tw([2, 3]), tw([3, 2])] }, undefined, [2, 3]],
		[
			'identical sibling sets with a common parent are aligned',
			{ terms: [tw([2, 3]), tw([3, 2])], sampleTypes: [1] },
			undefined,
			[1]
		],
		['identical sets without a common parent', { terms: [tw([2, 4]), tw([4, 2])] }, undefined, [2, 4]],
		['intersecting sets without a common parent', { terms: [tw([2, 4]), tw([2, 3])] }, undefined, [2]],
		[
			'matching mixed-level filters without terms',
			{ filter: filter([1, 2]), filter0: [{ sampleTypes: [2, 1] }] },
			'parentToChildren',
			[2]
		],
		[
			'matching terms and both filters',
			{ terms: [tw([2, 3])], filter: filter([3, 2]), filter0: [{ sampleTypes: [2, 3] }] },
			undefined,
			[2, 3]
		],
		['a term and a sibling filter', { terms: [tw([2])], filter: filter([3]) }, 'childrenToParent', [1]],
		['a term and a sibling filter0', { terms: [tw([2])], filter0: [{ sampleTypes: [3] }] }, 'childrenToParent', [1]],
		[
			'sibling filters without terms',
			{ filter: filter([2]), filter0: [{ sampleTypes: [3] }] },
			'childrenToParent',
			[1]
		],
		['nested sibling filter terms', { filter: { type: 'tvslst', lst: [filter([2], [3])] } }, 'childrenToParent', [1]],
		[
			'sibling filter0 terms without chart terms',
			{ filter0: [{ sampleTypes: [2] }, { sampleTypes: [3] }] },
			'childrenToParent',
			[1]
		],
		['different multi-type sibling sets', { terms: [tw([2, 3]), tw([2])] }, undefined, [2]],
		[
			'different multi-type sets containing parent and child',
			{ terms: [tw([1, 2]), tw([2, 3])] },
			'parentToChildren',
			[2, 3]
		],
		['a child term and parent filter', { terms: [tw([2])], filter: filter([1]) }, 'parentToChildren', [2]],
		['a parent term and child filter0', { terms: [tw([1])], filter0: [{ sampleTypes: [3] }] }, 'parentToChildren', [3]],
		[
			'explicit direction with sibling sets',
			{ terms: [tw([2]), tw([3])], sampleMapping: 'childrenToParent' },
			'childrenToParent',
			[1]
		]
	]
	for (const [label, q, mapping, sampleTypes] of cases) {
		resolveSampleMapping(q, ds)
		t.equal(q.sampleMapping, mapping, `${label}: mapping direction`)
		t.deepEqual(q.sampleTypes, sampleTypes, `${label}: target types`)
		if (mapping === undefined) t.notOk(Object.hasOwn(q, 'sampleMapping'), `${label}: mapping remains absent`)
	}
	t.throws(
		() => resolveSampleMapping({ terms: [tw([2])], filter: filter([4]) }, ds),
		/unable to infer sample mapping/,
		'unrelated term and filter types reject automatic mapping'
	)
	for (const [label, q, error] of [
		['empty term types', { terms: [tw([2]), tw([])] }, /sampleTypes is empty/],
		['missing filter0 types', { terms: [tw([2, 3])], filter0: [{}] }, /sampleTypes is empty/],
		['empty filter0 types', { terms: [tw([2, 3])], filter0: [{ sampleTypes: [] }] }, /sampleTypes is empty/],
		['non-integer term type', { terms: [tw([2, 3.5])] }, /sample type='3.5' is not an integer/],
		['non-integer filter type', { filter: filter([2.5]) }, /sample type='2.5' is not an integer/],
		['non-integer filter0 type', { filter0: [{ sampleTypes: [null] }] }, /sample type='null' is not defined/]
	]) {
		t.throws(() => resolveSampleMapping(q, ds), error, label)
	}
	const dsWithZeroSampleType = {
		cohort: { termdb: { hasSampleAncestry: true, sampleTypes: { 0: { parent_id: null } } } }
	}
	t.throws(
		() => resolveSampleMapping({ sampleTypes: [null] }, dsWithZeroSampleType),
		/sample type='null' is not defined/,
		'null sample type is rejected before numeric conversion'
	)
	t.throws(
		() => resolveSampleMapping({ sampleTypes: [undefined] }, dsWithZeroSampleType),
		/sample type='undefined' is not defined/,
		'undefined sample type is rejected before numeric conversion'
	)
	t.throws(
		() => resolveSampleMapping({ filter0: [{ sampleTypes: [2], childSampleTypes: [3, 4.5] }] }, ds),
		/sample type='4.5' is not an integer/,
		'non-integer child sample type is rejected'
	)
	t.throws(
		() => resolveSampleMapping({ terms: [tw([6])] }, ds),
		/invalid sample type='6'/,
		'unknown term sample type is rejected'
	)
	t.throws(
		() => resolveSampleMapping({ filter0: [{ sampleTypes: [2], childSampleTypes: [6] }] }, ds),
		/invalid sample type='6'/,
		'unknown child sample type is rejected'
	)
	t.end()
})

tape('shouldMapChildren2Parent: maps annotations from child term types to queried parent types', t => {
	const ds = {
		cohort: {
			termdb: {
				sampleTypes: {
					1: { name: 'Parent', parent_id: null },
					2: { name: 'Child', parent_id: 1 },
					4: { name: 'Unrelated', parent_id: null }
				}
			}
		}
	}
	t.equal(
		shouldMapChildren2Parent({ term: { id: 'child', sampleTypes: [2] } }, ds, 'childrenToParent', [1]),
		true,
		'a child term maps to its queried parent type'
	)
	t.equal(
		shouldMapChildren2Parent({ term: { id: 'unrelated', sampleTypes: [4] } }, ds, 'childrenToParent', [1]),
		false,
		'unrelated term types do not map'
	)
	t.equal(
		shouldMapChildren2Parent({ term: { id: 'child', sampleTypes: [2] } }, ds, undefined, [1]),
		false,
		'absent mapping never maps'
	)
	t.end()
})

tape('getAnnotationRows: maps child annotations onto parent samples', async t => {
	let preparedQuery
	const ds = {
		cohort: {
			db: {
				connection: {
					prepare(query) {
						preparedQuery = query
						return { all: () => [] }
					}
				}
			},
			termdb: {
				sampleTypes: {
					1: { name: 'Parent', parent_id: null },
					2: { name: 'Child A', parent_id: 1 },
					3: { name: 'Child B', parent_id: 1 }
				}
			}
		}
	}
	const termWrappers = [
		{ $id: 'a', term: { id: 'a', sampleTypes: [2] } },
		{ $id: 'b', term: { id: 'b', sampleTypes: [3] } }
	]
	const CTEs = [
		{ tablename: 'anno_categorical', sql: sql`SELECT sample, key, value FROM anno_categorical` },
		{ tablename: 'anno_categorical', sql: sql`SELECT sample, key, value FROM anno_categorical` }
	]
	const filter = { CTEname: 'filter_samples', filters: sql`filter_samples AS (SELECT 1 AS sample)` }
	await getAnnotationRows({ ds, sampleMapping: 'childrenToParent', sampleTypes: [1] }, termWrappers, filter, CTEs)
	t.ok(preparedQuery.text.includes('SELECT sa.ancestor_id as sample'), 'selects the parent sample id')
	t.ok(preparedQuery.text.includes('JOIN "anno_categorical" ON sa.sample_id = sample'), 'joins child annotations')
	t.ok(preparedQuery.text.includes('JOIN sampleidmap sm ON sa.ancestor_id = sm.id'), 'checks the parent sample type')
	t.ok(preparedQuery.text.includes('AND sa.ancestor_id IN "filter_samples"'), 'filters by parent sample ids')
	t.deepEqual(preparedQuery.values, ['a', 1, 'b', 1], 'both terms bind their term id and queried parent sample type')
	t.end()
})

tape('getAnnotationRows: keeps the first value when mapping multiple sources to a sample', async t => {
	const rows = [
		{ sample: 10, key: 'first', value: 'first', term_id: 'child' },
		{ sample: 10, key: 'second', value: 'second', term_id: 'child' },
		{ sample: 11, key: 'third', value: 'third', term_id: 'child' },
		{ sample: 10, key: 'parent-first', value: 'parent-first', term_id: 'parent' },
		{ sample: 10, key: 'parent-second', value: 'parent-second', term_id: 'parent' }
	]
	const ds = {
		cohort: {
			db: { connection: { prepare: () => ({ all: () => rows }) } },
			termdb: {
				sampleTypes: {
					1: { parent_id: null },
					2: { parent_id: 1 }
				}
			}
		}
	}
	const termWrappers = [
		{ $id: 'child', term: { sampleTypes: [2] } },
		{ $id: 'parent', term: { sampleTypes: [1] } }
	]
	const CTEs = [
		{ tablename: 'child', sql: sql`child AS (SELECT 10 AS sample, 'first' AS key, 'first' AS value)` },
		{ tablename: 'parent', sql: sql`parent AS (SELECT 10 AS sample, 'parent-first' AS key, 'parent-first' AS value)` }
	]

	const result = await getAnnotationRows(
		{ ds, sampleMapping: 'childrenToParent', sampleTypes: [1] },
		termWrappers,
		undefined,
		CTEs
	)
	t.deepEqual(
		result,
		[rows[0], rows[2], rows[3], rows[4]],
		'keeps the first mapped value per target sample and term while preserving unmapped rows'
	)
	t.end()
})

tape('getAnnotationRows: resolved direction maps actual annotations and omission keeps their original ids', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		INSERT INTO sampleidmap VALUES (10, 1), (20, 2), (30, 3), (40, 4);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (30, 10, 1), (40, 20, 1), (40, 10, 2);
		INSERT INTO anno_categorical VALUES (10, 'p', 'P');
	`)
	const ds = {
		cohort: {
			db: { connection },
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 1 }, 4: { parent_id: 2 } }
			}
		}
	}
	try {
		const parentTw = { $id: 'p', term: { sampleTypes: [1] } }
		const childTw = { $id: 'c', term: { sampleTypes: [2] } }
		const CTEs = [
			{ tablename: 'p', sql: sql`p AS (SELECT 10 AS sample, 'P' AS key, 'P' AS value)` },
			{ tablename: 'c', sql: sql`c AS (SELECT 20 AS sample, 'C' AS key, 'C' AS value)` }
		]
		for (const [sampleMapping, sampleTypes, expected] of [
			['parentToChildren', [2], [20, 20]],
			['childrenToParent', [1], [10, 10]],
			[undefined, [1, 2], [10, 20]]
		]) {
			const rows = await getAnnotationRows({ ds, sampleMapping, sampleTypes }, [parentTw, childTw], undefined, CTEs)
			t.deepEqual(
				rows.map(row => row.sample),
				expected,
				`${sampleMapping} returns the expected annotation ids`
			)
		}
		const grandchildTw = { $id: 'g', term: { sampleTypes: [4] } }
		const grandchildCTEs = [CTEs[0], { tablename: 'g', sql: sql`g AS (SELECT 40 AS sample, 'G' AS key, 'G' AS value)` }]
		for (const [sampleMapping, sampleTypes, expected] of [
			['parentToChildren', [4], [40, 40]],
			['childrenToParent', [1], [10, 10]]
		]) {
			const rows = await getAnnotationRows(
				{ ds, sampleMapping, sampleTypes },
				[parentTw, grandchildTw],
				undefined,
				grandchildCTEs
			)
			t.deepEqual(
				rows.map(row => row.sample),
				expected,
				`${sampleMapping} maps across multiple levels`
			)
		}
		const filter = {
			type: 'tvslst',
			in: true,
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: { id: 'p', name: 'Parent', type: 'categorical', sampleTypes: [1] },
						values: [{ key: 'P' }]
					}
				}
			]
		}
		for (const [sampleMapping, expected] of [
			['parentToChildren', [20]],
			[undefined, [10]]
		]) {
			const cte = await getFilterCTEs(filter, ds, sampleMapping, [2])
			const rows = connection.prepare(sql`WITH ${cte.filters} SELECT sample FROM ${sql.id(cte.CTEname)}`).all()
			t.deepEqual(
				rows.map(row => row.sample),
				expected,
				`${sampleMapping} also controls filter sample ids`
			)
		}
		const cte = await getFilterCTEs(filter, ds, 'parentToChildren', [4])
		const rows = connection.prepare(sql`WITH ${cte.filters} SELECT sample FROM ${sql.id(cte.CTEname)}`).all()
		t.deepEqual(
			rows.map(row => row.sample),
			[40],
			'filters map across multiple levels'
		)
	} finally {
		connection.close()
	}
	t.end()
})

tape('dictionary numeric bins use only annotations whose mapped samples pass the filter', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	try {
		connection.exec(`
			CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
			CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
			CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
			CREATE TABLE anno_float (sample INTEGER, term_id TEXT, value REAL);
			INSERT INTO sampleidmap VALUES (10, 1), (11, 1), (12, 1), (20, 2), (21, 2), (22, 2);
			INSERT INTO sample_ancestry VALUES (20, 10, 1), (21, 11, 1), (22, 12, 1);
			INSERT INTO anno_categorical VALUES (10, 'group', 'keep'), (11, 'group', 'keep'),
				(20, 'group', 'keep'), (21, 'group', 'keep');
			INSERT INTO anno_float VALUES (10, 'parent', 7.6), (11, 'parent', 2.4), (12, 'parent', 30),
				(20, 'child', 7.6), (21, 'child', 2.4), (22, 'child', 30);
		`)
		const ds = {
			cohort: {
				db: { connection },
				termdb: { sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } } }
			}
		}
		for (const [mapping, id, sourceType, targetType, high, low] of [
			['childrenToParent', 'child', 2, 1, 10, 11],
			['parentToChildren', 'parent', 1, 2, 20, 21],
			[undefined, 'child', 2, 2, 20, 21]
		]) {
			const filter = {
				type: 'tvslst',
				lst: [
					{
						type: 'tvs',
						tvs: {
							term: { id: 'group', type: 'categorical', name: 'Group', sampleTypes: [targetType] },
							values: [{ key: 'keep' }]
						}
					}
				]
			}
			const tw = {
				$id: id,
				term: { id, type: 'float', sampleTypes: [sourceType] },
				q: {
					type: 'regular-bin',
					bin_size: 5,
					startinclusive: true,
					first_bin: { startunbounded: true, stop: 5 }
				}
			}
			const [samples, refs] = await getSampleData_dictionaryTerms_termdb(
				{ ds, filter, sampleMapping: mapping, sampleTypes: [targetType] },
				[tw]
			)
			const label = mapping || 'unmapped'
			t.deepEqual(Object.keys(samples), [String(high), String(low)], `${label}: only filtered samples are returned`)
			t.deepEqual(samples[high]?.[id], { key: '≥5', value: 7.6 }, `${label}: value above 5 is in the upper bin`)
			t.deepEqual(samples[low]?.[id], { key: '<5', value: 2.4 }, `${label}: value below 5 is in the lower bin`)
			t.equal(refs[id].bins.length, 2, `${label}: the filtered-out outlier does not extend the bin range`)
		}

		// a term with annotations of the target type (parents 11 and 12) and of the type below it (child 20, of parent 10)
		connection.exec(`INSERT INTO anno_float VALUES (20, 'mixed', 7.6), (11, 'mixed', 2.4), (12, 'mixed', 30)`)
		const filter = {
			type: 'tvslst',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: { id: 'group', type: 'categorical', name: 'Group', sampleTypes: [1] },
						values: [{ key: 'keep' }]
					}
				}
			]
		}
		const tw = {
			$id: 'mixed',
			term: { id: 'mixed', type: 'float', sampleTypes: [1, 2] },
			q: { type: 'regular-bin', bin_size: 5, startinclusive: true, first_bin: { startunbounded: true, stop: 5 } }
		}
		const [samples, refs] = await getSampleData_dictionaryTerms_termdb(
			{ ds, filter, sampleMapping: 'childrenToParent', sampleTypes: [1] },
			[tw]
		)
		t.deepEqual(Object.keys(samples), ['10', '11'], 'mixed levels: a mapped and a kept sample are returned')
		t.deepEqual(samples[10]?.mixed, { key: '≥5', value: 7.6 }, 'mixed levels: the mapped value is binned')
		t.deepEqual(samples[11]?.mixed, { key: '<5', value: 2.4 }, 'mixed levels: the value of a target sample is binned')
		t.equal(refs.mixed.bins.length, 2, 'mixed levels: the filtered-out outlier does not extend the bin range')
	} finally {
		connection.close()
	}
	t.end()
})

tape('shouldMapParent2Children: handles object sample type metadata with child sample types', t => {
	const ds = {
		cohort: {
			termdb: {
				sampleTypes: {
					1: { name: 'Parent', parent_id: null },
					2: { name: 'Child', parent_id: 1 },
					4: { name: 'Unrelated', parent_id: null }
				},
				term2SampleType: new Map([
					['expression', { sampleType: 1, childSampleTypes: [2] }],
					['legacy', 1]
				])
			}
		}
	}

	t.equal(
		shouldMapParent2Children({ term: { id: 'expression' } }, ds, 'parentToChildren', [2]),
		true,
		'parent sample type from object metadata maps to a requested child type'
	)
	t.equal(
		shouldMapParent2Children({ term: { id: 'expression' } }, ds, 'parentToChildren', [4]),
		false,
		'unrelated requested sample types do not map'
	)
	t.equal(
		shouldMapParent2Children({ term: { id: 'expression' } }, ds, undefined, [2]),
		false,
		'absent mapping never maps'
	)
	t.equal(
		shouldMapParent2Children({ term: { id: 'expression' } }, ds, 'parentToChildren', []),
		false,
		'without requested sample types there is nothing to map'
	)
	t.equal(
		shouldMapParent2Children({ term: { id: 'legacy' } }, ds, 'parentToChildren', [2]),
		true,
		'legacy numeric sample type metadata remains supported'
	)
	t.end()
})

tape('divideTerms: assigns $id if missing', t => {
	const term = { term: { type: 'dict', id: 'd2' } }
	const [dict] = divideTerms({ terms: [term] }, emptyDs)
	t.equal(dict[0].$id, 'd2', 'Should assign $id from term.id')
	t.end()
})

tape('divideTerms: assigns $id from term.name if id missing', t => {
	const term = { term: { type: 'dict', name: 'foo' } }
	const [dict] = divideTerms({ terms: [term] }, emptyDs)
	t.equal(dict[0].$id, 'foo', 'Should assign $id from term.name if id missing')
	t.end()
})

tape('divideTerms: rejects a reserved $id', t => {
	const term = { $id: '__proto__', term: { type: 'dict', id: 'd2' } }
	t.throws(() => divideTerms({ terms: [term] }, emptyDs), /invalid \$id/, 'throws instead of assigning a reserved $id')
	t.end()
})

tape('getData: rejects a term wrapper whose $id is a non-string that coerces to a reserved key', async t => {
	const tw = { $id: ['__proto__'], term: { id: 'agedx', name: 'Age', type: 'float' }, q: { mode: 'continuous' } }
	const result = await getData({ terms: [tw] }, { cohort: { db: null, termdb: {} } })
	t.ok(result.error, 'returns an error instead of writing through the coerced key')
	t.end()
})

// String coercion of an object $id is not guaranteed pure (a custom toString() can return a
// different value on every call), so validating it once and later re-keying byTermId{} (a plain,
// non-null-prototype object) with a SEPARATE coercion of the same object could validate one string
// while actually writing under another. validateArg() must resolve $id to a string exactly once
// and freeze that value onto tw.$id, so every later use is a no-op re-coercion of an already-string.
tape('getData: an object $id with a stateful toString() is resolved exactly once and frozen', async t => {
	await ensureOpenAuth()
	let calls = 0
	const statefulId = {
		toString() {
			calls++
			return calls === 1 ? 'safeName' : '__proto__'
		}
	}
	const tw = {
		$id: statefulId,
		term: { gene: 'CLN8', name: 'CLN8', type: 'geneExpression' },
		q: {
			mode: 'discrete',
			type: 'custom-bin',
			lst: [
				{ startunbounded: true, stopinclusive: false, stop: 6, label: '<6' },
				{ start: 6, startinclusive: true, stopunbounded: true, label: '≥6' }
			]
		}
	}
	const data = await getData({ terms: [tw], filter: emptyFilter() }, makeNoDbDs())
	t.notOk(data.error, 'no error')
	t.ok(
		Object.hasOwn(data.refs.byTermId, 'safeName'),
		'byTermId is keyed by the single resolved value validateArg() checked, not a later re-coercion'
	)
	t.notOk({}.bins, 'does not pollute Object.prototype even though a later coercion would have been dangerous')
	t.end()
})

// mds3.variant2samples.js calls this function directly, bypassing getData()/validateArg() entirely,
// so it must reject a dangerous $id on its own rather than relying on an upstream caller to have checked
tape(
	'getSampleData_dictionaryTerms_termdb: rejects a reserved or coercible $id independently of getData()',
	async t => {
		const q = { ds: emptyDs, filter: null }
		try {
			await getSampleData_dictionaryTerms_termdb(q, [{ $id: '__proto__', term: { id: 'x' } }])
			t.fail('should have thrown for a reserved $id')
		} catch (e) {
			t.ok(String(e).includes('invalid $id'), 'rejects a reserved $id called the way mds3.variant2samples.js calls it')
		}
		try {
			await getSampleData_dictionaryTerms_termdb(q, [{ $id: ['__proto__'], term: { id: 'x' } }])
			t.fail('should have thrown for a coercible $id')
		} catch (e) {
			t.ok(String(e).includes('invalid $id'), 'rejects a non-string $id that would coerce to a reserved key')
		}
		t.end()
	}
)

// The sample id here comes from a SQL row's `sample` column (dataset content, not the client
// request), but nothing guarantees it can never be '__proto__'. Both getSamples() and
// getSampleData_dictionaryTerms_cached() index a plain samples{} map by this value, which is
// the exact read-through-then-write shape that caused the original prototype pollution bug --
// just keyed by sample id instead of term $id.
tape('getSamples: a sample id of __proto__ does not pollute Object.prototype', async t => {
	const rows = [{ sample: '__proto__', key: 'k1', term_id: 'agedx', value: 42 }]
	const samples = await getSamples({}, rows, [])
	t.ok(Object.hasOwn(samples, '__proto__'), 'stores the sample as a real own __proto__ key')
	t.equal(samples['__proto__'].agedx.value, 42, 'the term value is stored under the correct sample entry')
	t.notOk({}.agedx, 'does not pollute Object.prototype')
	t.end()
})

tape('getSamples: a term id of __proto__ is stored as real per-sample data, not a prototype reassignment', async t => {
	const rows = [{ sample: 's1', key: 'k1', term_id: '__proto__', value: 99 }]
	const samples = await getSamples({}, rows, [])
	t.ok(Object.hasOwn(samples.s1, '__proto__'), 'stores the term value as a real own __proto__ key on the sample')
	t.equal(samples.s1['__proto__'].value, 99, 'the value is retrievable rather than lost to a prototype swap')
	t.notOk({}.key, 'does not pollute Object.prototype')
	t.end()
})

tape(
	'getSampleData_dictionaryTerms_cached: a sample id of __proto__ does not pollute Object.prototype, even given a plain samples map',
	async t => {
		const tw = { $id: 'agedx', term: { id: 'agedx' } }
		const ds = { termid2sample2value: new Map([['agedx', new Map([['__proto__', 42]])]]) }
		const q = { ds }
		// a plain {} (not the null-prototype map our own code creates) simulates what a
		// dataset-supplied dictionary.get()/getAdHocTermValues() getter could hand this function
		const samples = {}
		const byTermId = {}
		await getSampleData_dictionaryTerms_cached(q, [tw], samples, byTermId)
		t.ok(Object.hasOwn(samples, '__proto__'), 'stores the sample as a real own __proto__ key')
		t.equal(samples['__proto__'].agedx.value, 42, 'the term value is stored under the correct sample entry')
		t.notOk({}.agedx, 'does not pollute Object.prototype')
		t.end()
	}
)

tape('getData: refs.bySampleId does not pollute Object.prototype for a sample id of __proto__', async t => {
	await ensureOpenAuth()
	const tw = { $id: 'agedx', term: { id: 'agedx', name: 'Age', type: 'float' }, q: { mode: 'continuous' } }
	const ds = {
		cohort: { db: null, termdb: { q: { id2sampleName: id => 'Case-' + id } } },
		// the cached path Copilot's finding traces through: a sample id of '__proto__' now survives
		// into refs.bySampleId, which must not resolve it through Object.prototype either
		termid2sample2value: new Map([['agedx', new Map([['__proto__', 42]])]])
	}
	const data = await getData({ terms: [tw] }, ds)
	t.notOk(data.error, 'no error')
	t.ok(Object.hasOwn(data.refs.bySampleId, '__proto__'), 'stores the sample ref under a real own __proto__ key')
	t.equal(data.refs.bySampleId['__proto__'].label, 'Case-__proto__', 'the ref is retrievable rather than lost')
	t.notOk({}.label, 'does not pollute Object.prototype')
	t.end()
})

tape('divideTerms: drops role-restricted dict terms via isTermVisible', t => {
	const visible = { term: { type: 'categorical', id: 'ok' } }
	const hidden = { term: { type: 'categorical', id: 'blocked' } }
	const ds = {
		cohort: {
			termdb: {
				isTermVisible(_clientAuth, term) {
					return term.id !== 'blocked'
				}
			}
		}
	}
	const q = { terms: [visible, hidden], __protected__: { clientAuthResult: { role: 'public' } } }
	const [dict] = divideTerms(q, ds)
	t.deepEqual(dict, [visible], 'Only terms passing isTermVisible reach the dict list')
	t.end()
})

tape('divideTerms: shorthand dict terms (no type, just id) are also gated by isTermVisible', t => {
	// Covers the `else if (tw.term?.id)` branch — terms posted without an explicit type
	// fall back to the dict list, and that fallback must run through the same role gate.
	const shorthandVisible = { term: { id: 'ok' } }
	const shorthandHidden = { term: { id: 'blocked' } }
	const ds = {
		cohort: {
			termdb: {
				isTermVisible(_clientAuth, term) {
					return term.id !== 'blocked'
				}
			}
		}
	}
	const q = {
		terms: [shorthandVisible, shorthandHidden],
		__protected__: { clientAuthResult: { role: 'public' } }
	}
	const [dict, , nonDict] = divideTerms(q, ds)
	t.deepEqual(dict, [shorthandVisible], 'Visible shorthand term reaches dict')
	t.deepEqual(nonDict, [], 'Hidden shorthand term is dropped, not redirected to nonDict')
	t.end()
})

tape('divideTerms: q.__protected__ is forwarded to the isTermVisible hook', t => {
	// Locks in the call convention: the hook receives the full __protected__ payload
	// (clientAuthResult, activeCohort, ignoredTermIds), not just clientAuthResult, so
	// cohort-aware datasets like profile can destructure activeCohort.
	let receivedAuth
	const ds = {
		cohort: {
			termdb: {
				isTermVisible(auth, _term) {
					receivedAuth = auth
					return true
				}
			}
		}
	}
	const expectedAuth = { clientAuthResult: { role: 'public' }, activeCohort: 'full' }
	divideTerms({ terms: [{ term: { type: 'categorical', id: 'x' } }], __protected__: expectedAuth }, ds)
	t.equal(receivedAuth, expectedAuth, 'Hook called with q.__protected__ object by reference')
	t.end()
})

/*
termCollection terms have no scalar .id — they're identified by .name + their member terms.
Passing the collection term to isTermVisible yields false for any role consulting an
allowlist (no id to match), silently dropping the collection. The fix decides visibility
from the members instead: visible iff every member term is visible to the role. term.termlst
(the list of member term objects, populated server-side) is the source of truth; the legacy
termIds[] is not consulted. Each member term object is forwarded to isTermVisible as-is.
*/
function buildRestrictedDs(allowlist) {
	const allow = new Set(allowlist)
	return {
		cohort: {
			termdb: {
				isTermVisible(_auth, term) {
					return allow.has(term.id)
				}
			}
		}
	}
}

tape('divideTerms: termCollection visible when every member term is visible', t => {
	const collection = {
		term: {
			type: 'termCollection',
			name: 'Yes/No flags',
			termlst: [{ id: 'A' }, { id: 'B' }, { id: 'C' }]
		}
	}
	const ds = buildRestrictedDs(['A', 'B', 'C'])
	const [dict] = divideTerms({ terms: [collection], __protected__: { clientAuthResult: { role: 'public' } } }, ds)
	t.deepEqual(dict, [collection], 'termCollection passes through to dict when all members are visible')
	t.end()
})

tape('divideTerms: termCollection dropped when any member term is not visible', t => {
	const collection = {
		term: {
			type: 'termCollection',
			name: 'Yes/No flags',
			termlst: [{ id: 'A' }, { id: 'B' }, { id: 'C' }]
		}
	}
	// 'C' is missing from the allowlist
	const ds = buildRestrictedDs(['A', 'B'])
	const [dict] = divideTerms({ terms: [collection], __protected__: { clientAuthResult: { role: 'public' } } }, ds)
	t.deepEqual(dict, [], 'termCollection is dropped when any member is not visible')
	t.end()
})

tape('divideTerms: termCollection forwards the full member term object to isTermVisible', t => {
	// Locks in the review contract: members come from termlst as term objects, and each is
	// passed to the hook as-is (the same instance, not reduced to an id), so future non-dict
	// members keeping visibility state on other props still work.
	const member = { id: 'A', type: 'categorical' }
	const collection = {
		term: {
			type: 'termCollection',
			name: 'Members',
			termlst: [member]
		}
	}
	const received = []
	const ds = {
		cohort: {
			termdb: {
				isTermVisible(_auth, term) {
					received.push(term)
					return true
				}
			}
		}
	}
	divideTerms({ terms: [collection], __protected__: { clientAuthResult: { role: 'public' } } }, ds)
	t.equal(received.length, 1, 'hook called once for the single member')
	t.equal(received[0], member, 'the exact member instance from termlst is forwarded, not a structural copy')
	t.end()
})

tape('divideTerms: empty-member termCollection is dropped (fail-closed)', t => {
	// A collection with no resolvable members cannot be authorized for a restricted role.
	// Better to drop it than to expose a query whose membership is unknown.
	const collection = {
		term: {
			type: 'termCollection',
			name: 'Empty',
			termlst: []
		}
	}
	const ds = buildRestrictedDs(['A', 'B'])
	const [dict] = divideTerms({ terms: [collection], __protected__: { clientAuthResult: { role: 'public' } } }, ds)
	t.deepEqual(dict, [], 'empty-member termCollection is dropped under a restricted role')
	t.end()
})

tape('divideTerms: termCollection flows through when dataset has no isTermVisible hook', t => {
	// Datasets that don't opt into role-based visibility are unaffected by the new branch.
	const collection = {
		term: {
			type: 'termCollection',
			name: 'No-hook collection',
			termlst: [{ id: 'A' }, { id: 'B' }]
		}
	}
	const [dict] = divideTerms({ terms: [collection] }, emptyDs)
	t.deepEqual(dict, [collection], 'termCollection passes through unconditionally when no hook is declared')
	t.end()
})

tape('divideTerms: malformed termCollection (termlst is not an array) is dropped, not thrown', t => {
	// A payload that arrives with termlst as a string/object must not crash the whole request
	// with a TypeError. Fail-closed: drop the collection instead.
	const collection = {
		term: {
			type: 'termCollection',
			name: 'Bad termlst',
			termlst: { id: 'A' } // not an array
		}
	}
	const ds = buildRestrictedDs(['A'])
	const q = { terms: [collection], __protected__: { clientAuthResult: { role: 'public' } } }
	t.doesNotThrow(() => divideTerms(q, ds), 'does not throw on non-array termlst')
	const [dict] = divideTerms(q, ds)
	t.deepEqual(dict, [], 'malformed termCollection is dropped under a restricted role')
	t.end()
})

tape('divideTerms: termCollection normalizes bare id-string members to { id }', t => {
	// The payload is client-supplied; an older client may list members as bare id strings.
	// Each is normalized to { id } so the visibility hook always receives a term object.
	const collection = {
		term: {
			type: 'termCollection',
			name: 'String members',
			termlst: ['A', 'B']
		}
	}
	const ds = buildRestrictedDs(['A', 'B'])
	const q = { terms: [collection], __protected__: { clientAuthResult: { role: 'public' } } }
	const [dict] = divideTerms(q, ds)
	t.deepEqual(dict, [collection], 'string members are normalized and authorized when visible')
	t.end()
})

tape('divideTerms: termCollection with a non-object member is dropped, not thrown', t => {
	// null/number entries carry no resolvable identity. A hook that reads term.id would throw
	// on null; normalization drops such members and the collection fails closed instead.
	const collection = {
		term: {
			type: 'termCollection',
			name: 'Bad member',
			termlst: [{ id: 'A' }, null, 42]
		}
	}
	const ds = buildRestrictedDs(['A'])
	const q = { terms: [collection], __protected__: { clientAuthResult: { role: 'public' } } }
	t.doesNotThrow(() => divideTerms(q, ds), 'does not throw on null/number member')
	const [dict] = divideTerms(q, ds)
	t.deepEqual(dict, [], 'collection with an unresolvable member is dropped')
	t.end()
})

/* setSampleLstData() annotates a samplelst term from its own tw.q.groups[], for datasets
that cannot express those groups in SQL. It must match what sampleLstSql.getCTE() produces
for a ds with a sqlite db, so these specs pin the group semantics rather than the mechanics. */

tape('setSampleLstData: annotates group members, adds missing samples when unfiltered', t => {
	const tw = {
		$id: 'grp',
		term: { type: 'samplelst', name: 'Male vs Female' },
		q: {
			groups: [
				{ name: 'Male', in: true, values: [{ sampleId: 'c1' }, { sampleId: 'c2' }] },
				{ name: 'Female', in: true, values: [{ sampleId: 'c3' }] }
			]
		}
	}
	// c1 and c3 already carry a value from another term of the same request; c2 does not
	const samples = {
		c1: { sample: 'c1', geneExp: { key: 1, value: 1 } },
		c3: { sample: 'c3', geneExp: { key: 3, value: 3 } }
	}
	// undefined scope = the ds reported that no filter applies, so every member is in scope
	setSampleLstData([tw], samples, undefined)

	t.deepEqual(samples.c1.grp, { key: 'Male', value: 'Male' }, 'listed sample is annotated with its group name')
	t.deepEqual(samples.c3.grp, { key: 'Female', value: 'Female' }, 'second group is annotated too')
	// spread first: a newly-created row is intentionally null-prototype (see getOrCreateSampleEntry),
	// which deepEqual treats as unequal to a {} literal even with identical own properties
	t.deepEqual(
		{ ...samples.c2 },
		{ sample: 'c2', grp: { key: 'Male', value: 'Male' } },
		'with no filter applied, a group member absent from samples{} is added'
	)
	t.deepEqual(samples.c1.geneExp, { key: 1, value: 1 }, 'values from other terms are left alone')
	t.end()
})

tape('setSampleLstData: scopedSamples bounds which missing samples may be added', t => {
	// the group lists are client-supplied. The sqlite path intersects them with q.filter in the
	// samplelst CTE, so a no-db ds must not invent a row for a sample the filter excluded.
	const makeTw = () => ({
		$id: 'grp',
		term: { type: 'samplelst', name: 'G' },
		q: { groups: [{ name: 'Cases', in: true, values: [{ sampleId: 'inScope' }, { sampleId: 'outOfScope' }] }] }
	})

	const samples = {}
	setSampleLstData([makeTw()], samples, new Set(['inScope']))
	t.deepEqual(Object.keys(samples), ['inScope'], 'only the in-scope member is added')
	t.deepEqual(samples.inScope.grp, { key: 'Cases', value: 'Cases' }, 'the in-scope member is annotated')

	// a sample the filtered queries already returned is in scope by construction
	const returned = { outOfScope: { sample: 'outOfScope', geneExp: { key: 2, value: 2 } } }
	setSampleLstData([makeTw()], returned, new Set(['inScope']))
	t.deepEqual(
		returned.outOfScope.grp,
		{ key: 'Cases', value: 'Cases' },
		'a sample already in samples{} is annotated regardless of the scope set'
	)

	// an empty set is how getSampleData fails closed for a ds that cannot report its scope
	const none = {}
	setSampleLstData([makeTw()], none, new Set())
	t.deepEqual(none, {}, 'an empty scope set adds nothing')

	// a ds that keys its scope by integer still matches the stringified group id
	const numericScope = {}
	setSampleLstData(
		[
			{
				$id: 'grp',
				term: { type: 'samplelst', name: 'G' },
				q: { groups: [{ name: 'Cases', values: [{ sampleId: 7 }, { sampleId: 8 }] }] }
			}
		],
		numericScope,
		new Set([7])
	)
	t.deepEqual(Object.keys(numericScope), ['7'], 'an integer-keyed scope set matches the stringified id')
	t.end()
})

tape('setSampleLstData: negated group covers the samples that are not listed', t => {
	// in:false is the SQL "NOT IN" group. Without a db there is no sample universe to negate
	// against, so it resolves against the samples the rest of the request returned.
	const tw = {
		$id: 'grp',
		term: { type: 'samplelst', name: 'In vs out' },
		q: { groups: [{ name: 'Others', in: false, values: [{ sampleId: 'c1' }] }] }
	}
	const samples = { c1: { sample: 'c1' }, c2: { sample: 'c2' }, c3: { sample: 'c3' } }
	setSampleLstData([tw], samples)

	t.equal(samples.c1.grp, undefined, 'a listed sample is excluded from a negated group')
	t.deepEqual(samples.c2.grp, { key: 'Others', value: 'Others' }, 'unlisted sample joins the negated group')
	t.deepEqual(samples.c3.grp, { key: 'Others', value: 'Others' }, 'every other queried sample joins it')
	t.end()
})

tape('setSampleLstData: an explicit membership is not overwritten by a later negated group', t => {
	const tw = {
		$id: 'grp',
		term: { type: 'samplelst', name: 'Cases vs rest' },
		q: {
			groups: [
				{ name: 'Cases', in: true, values: [{ sampleId: 'c1' }] },
				{ name: 'Rest', in: false, values: [{ sampleId: 'c2' }] }
			]
		}
	}
	const samples = { c1: { sample: 'c1' }, c2: { sample: 'c2' }, c3: { sample: 'c3' } }
	setSampleLstData([tw], samples)

	t.deepEqual(samples.c1.grp, { key: 'Cases', value: 'Cases' }, 'c1 keeps the group it was explicitly listed in')
	t.equal(samples.c2.grp, undefined, 'c2 is excluded by the negated group it is listed in')
	t.deepEqual(samples.c3.grp, { key: 'Rest', value: 'Rest' }, 'c3 falls into the negated group')
	t.end()
})

tape('setSampleLstData: accepts value.sample as well as value.sampleId', t => {
	// sampleLstSql.getCTE() reads value.sampleId || value.sample; both shapes reach the server
	const tw = {
		$id: 'grp',
		term: { type: 'samplelst', name: 'One group' },
		q: { groups: [{ name: 'G1', values: [{ sample: 'c1' }, { sampleId: 'c2' }] }] }
	}
	const samples = {}
	setSampleLstData([tw], samples)

	t.deepEqual(samples.c1.grp, { key: 'G1', value: 'G1' }, 'value.sample is read')
	t.deepEqual(samples.c2.grp, { key: 'G1', value: 'G1' }, 'value.sampleId is read')
	t.end()
})

tape('setSampleLstData: normalizes ids and ignores values without one', t => {
	// for..in below yields string keys, so a numeric sample id must be compared as a string or a
	// listed sample would fall into its own negated group
	const negated = {
		$id: 'g',
		term: { type: 'samplelst', name: 'N' },
		q: { groups: [{ name: 'Others', in: false, values: [{ sampleId: 1 }] }] }
	}
	const samples = { 1: { sample: '1' }, 2: { sample: '2' } }
	setSampleLstData([negated], samples)
	t.equal(samples[1].g, undefined, 'a numeric id listed in a negated group is excluded from it')
	t.deepEqual(samples[2].g, { key: 'Others', value: 'Others' }, 'the unlisted sample still joins')

	// a value carrying neither sampleId nor sample must not become an "undefined" row
	const blanks = {
		$id: 'g',
		term: { type: 'samplelst', name: 'B' },
		q: { groups: [{ name: 'G1', values: [{}, null, { sampleId: 3 }] }] }
	}
	const samples2 = {}
	setSampleLstData([blanks], samples2)
	t.deepEqual(Object.keys(samples2), ['3'], 'blank values are dropped, numeric id is keyed as a string')

	/* the falsy-fallback rule is sampleLstSql.getCTE()'s: '' falls through to value.sample, and a
	0 id resolves to nothing on either path. '' must never become a row -- no sampleidmap row can
	carry it */
	const fallback = {
		$id: 'g',
		term: { type: 'samplelst', name: 'E' },
		q: { groups: [{ name: 'G1', values: [{ sampleId: '', sample: 'c1' }, { sampleId: 0 }, { sample: '' }] }] }
	}
	const samples3 = {}
	setSampleLstData([fallback], samples3)
	t.deepEqual(
		Object.keys(samples3),
		['c1'],
		'an empty sampleId falls through to value.sample, and 0 / blank ids create no row'
	)
	t.end()
})

tape('setSampleLstData: a prototype-named sample id becomes a safe, real row', t => {
	// sampleId and $id are unvalidated request data on this route. A sample named '__proto__' is a
	// legitimate, real sample now that samples{} preserves it elsewhere (see getOrCreateSampleEntry()),
	// so it must be annotated like any other id instead of being silently skipped.
	const tw = name => ({
		$id: 'polluted',
		term: { type: 'samplelst', name: 'P' },
		q: { groups: [{ name: 'G', values: [{ sampleId: name }] }] }
	})

	const samples = {}
	setSampleLstData([tw('__proto__')], samples)
	t.equal({}.polluted, undefined, '__proto__ as a sample id does not pollute Object.prototype')
	t.equal(Object.getPrototypeOf(samples), Object.prototype, "does not re-point samples{}'s own prototype")
	t.ok(Object.hasOwn(samples, '__proto__'), 'creates a real own __proto__ row instead of skipping it')
	// spread first: a newly-created row is intentionally null-prototype, which deepEqual treats as
	// unequal to a {} literal even with identical own properties
	t.deepEqual(
		{ ...samples['__proto__'] },
		{ sample: '__proto__', polluted: { key: 'G', value: 'G' } },
		'the row is a normal, annotated entry'
	)

	const samples2 = {}
	setSampleLstData([tw('constructor')], samples2)
	t.equal(Object.polluted, undefined, 'constructor as a sample id does not write onto the Object constructor')
	t.deepEqual(
		{ ...samples2.constructor },
		{ sample: 'constructor', polluted: { key: 'G', value: 'G' } },
		'it becomes an ordinary own row instead'
	)
	t.end()
})

tape('setSampleLstData: handles multiple samplelst terms and empty/missing group values', t => {
	const tw1 = {
		$id: 'a',
		term: { type: 'samplelst', name: 'A' },
		q: { groups: [{ name: 'A1', values: [{ sampleId: 'c1' }] }] }
	}
	const tw2 = {
		$id: 'b',
		term: { type: 'samplelst', name: 'B' },
		q: { groups: [{ name: 'B1', values: [{ sampleId: 'c1' }] }, { name: 'B2' }, { name: 'B3', values: [] }] }
	}
	const samples = { c1: { sample: 'c1' } }
	t.doesNotThrow(() => setSampleLstData([tw1, tw2], samples), 'a group without values[] does not throw')

	t.deepEqual(samples.c1.a, { key: 'A1', value: 'A1' }, 'first term is annotated under its own $id')
	t.deepEqual(samples.c1.b, { key: 'B1', value: 'B1' }, 'second term is annotated independently')
	t.equal(Object.keys(samples).length, 1, 'empty groups add no samples')
	t.end()
})

tape('setSampleLstData: throws when q.groups is not an array', t => {
	const samples = {}
	t.throws(
		() => setSampleLstData([{ $id: 'grp', term: { type: 'samplelst' }, q: {} }], samples),
		/groups/,
		'missing q.groups is reported, not silently skipped'
	)
	t.throws(
		() => setSampleLstData([{ $id: 'grp', term: { type: 'samplelst' }, q: { groups: {} } }], samples),
		/groups/,
		'non-array q.groups is reported'
	)
	t.deepEqual(setSampleLstData([], samples), undefined, 'an empty tw list is a no-op')
	t.end()
})

tape('mapSampleLstGroups: the groups of a samplelst term are mapped to the queried sample types', async t => {
	const ds = makeSpecimenDs()
	ds.cohort.termdb.term2SampleType = new Map()
	// groups of tumor samples: 15 and 14 are of marrow 12, 16 is of marrow 13
	const makeTw = groups => ({
		$id: 'grp',
		term: {
			type: 'samplelst',
			values: Object.fromEntries(groups.map(g => [g.name, { key: g.name, list: g.values }]))
		},
		q: { groups }
	})
	const ids = (mapped, i) => mapped[0].q.groups[i].values.map(v => Number(v.sampleId)).sort()
	const toSpecimens = { ds, sampleMapping: 'toSampleTypes', sampleTypes: [3] }

	const tw = makeTw([
		{ name: 'A', in: true, values: [{ sampleId: 15 }, { sampleId: 14 }] },
		{ name: 'B', in: true, values: [{ sampleId: 16 }] }
	])
	const mapped = await mapSampleLstGroups(toSpecimens, [tw])
	t.deepEqual([ids(mapped, 0), ids(mapped, 1)], [[12], [13]], 'each group lists the specimens of its tumor samples')
	t.deepEqual(
		tw.q.groups.map(g => g.values.map(v => v.sampleId)),
		[[15, 14], [16]],
		'the groups of the request are not modified'
	)
	t.equal(mapped[0].$id, 'grp', 'the mapped term keeps its $id')

	const between = await mapSampleLstGroups(toSpecimens, [
		makeTw([
			{ name: 'A', in: true, values: [{ sampleId: 15 }] },
			{ name: 'B', in: true, values: [{ sampleId: 14 }, { sampleId: 16 }] }
		])
	])
	t.deepEqual(
		[ids(between, 0), ids(between, 1)],
		[[], [12, 13]],
		'a specimen with a tumor sample in each group is of one group only, as for the value of any other term'
	)

	const negated = await mapSampleLstGroups(toSpecimens, [
		makeTw([
			{ name: 'A', in: true, values: [{ sampleId: 16 }] },
			{ name: 'not A', in: false, values: [{ sampleId: 16 }] }
		])
	])
	t.deepEqual(
		[ids(negated, 0), ids(negated, 1)],
		[[13], [13]],
		'the list of a negated group is mapped too, so that it covers the specimens that are not listed'
	)

	const mixed = await mapSampleLstGroups(toSpecimens, [
		makeTw([
			{ name: 'A', in: true, values: [{ sampleId: 15 }] },
			{ name: 'B', in: true, values: [{ sampleId: 13 }] }
		])
	])
	t.deepEqual(
		[ids(mixed, 0), ids(mixed, 1)],
		[[12], [13]],
		'a group that lists a specimen keeps it, when the first group lists a tumor sample'
	)
	const targetFirst = await mapSampleLstGroups(toSpecimens, [
		makeTw([
			{ name: 'A', in: true, values: [{ sampleId: 13 }] },
			{ name: 'B', in: true, values: [{ sampleId: 15 }] }
		])
	])
	t.deepEqual(
		[ids(targetFirst, 0), ids(targetFirst, 1)],
		[[13], [12]],
		'a tumor sample is mapped when the first group lists a specimen'
	)
	const oneGroup = await mapSampleLstGroups(toSpecimens, [
		makeTw([{ name: 'A', in: true, values: [{ sampleId: 10 }, { sampleId: 16 }] }]),
		makeTw([
			{ name: 'A', in: true, values: [{ sampleId: 10 }] },
			{ name: 'B', in: true, values: [{ sampleId: 16 }, { sampleId: 12 }] }
		]),
		makeTw([
			{ name: 'A', in: true, values: [{ sampleId: 12 }] },
			{ name: 'not B', in: false, values: [{ sampleId: 13 }, { sampleId: 15 }] }
		])
	])
	t.deepEqual(
		oneGroup[0].q.groups[0].values.map(v => Number(v.sampleId)).sort(),
		[12, 13],
		'a case and a tumor sample of one group give the specimens of both'
	)
	t.deepEqual(
		oneGroup[1].q.groups.map(g => g.values.map(v => Number(v.sampleId)).sort()),
		[[], [12, 13]],
		'a specimen is of the group that lists it, then of that of its tumor sample, over that of its case'
	)
	t.deepEqual(
		oneGroup[2].q.groups[1].values.map(v => Number(v.sampleId)).sort(),
		[12, 13],
		'a negated group that lists a specimen and a tumor sample excludes the specimens of both'
	)

	// 20: a blood specimen (type 4) of the visit, beside the marrow specimens
	ds.sampleId2Type.set(20, 4)
	const beside = await mapSampleLstGroups(toSpecimens, [
		makeTw([{ name: 'A', in: true, values: [{ sampleId: 15 }, { sampleId: 20 }, { sampleId: 'unknown' }] }])
	])
	t.deepEqual(
		beside[0].q.groups[0].values.map(v => v.sampleId).sort(),
		['12', 'unknown'],
		'a sample beside the queried type is left out, and one of no known type is kept as it is listed'
	)

	const asListed = makeTw([{ name: 'A', in: true, values: [{ sampleId: 15 }] }])
	t.deepEqual(
		await mapSampleLstGroups({ ds, sampleMapping: 'toSampleTypes', sampleTypes: [5] }, [asListed]),
		[asListed],
		'a term of the queried sample type is returned as it is'
	)
	t.end()
})

tape('isNegatedSampleLstOnlyRequest: only fires when a negation has no universe to subtract from', t => {
	const negated = { q: { groups: [{ name: 'Others', in: false, values: [] }] } }
	const listed = { q: { groups: [{ name: 'Cases', in: true, values: [] }] } }
	const geneExp = { term: { type: 'geneExpression' } }

	t.equal(isNegatedSampleLstOnlyRequest([negated], [negated]), true, 'a lone negated samplelst term is rejected')
	t.equal(
		isNegatedSampleLstOnlyRequest([negated, geneExp], [negated]),
		false,
		'another term in the request supplies the universe, so it is allowed'
	)
	t.equal(isNegatedSampleLstOnlyRequest([listed], [listed]), false, 'a lone in:true samplelst term is fine')
	t.equal(
		isNegatedSampleLstOnlyRequest([negated, listed], [negated, listed]),
		true,
		'a second samplelst term is not a universe either'
	)
	t.equal(isNegatedSampleLstOnlyRequest([geneExp], []), false, 'no samplelst term, nothing to reject')
	t.end()
})

tape('hasFilterTermsUnsupportedByFilterSamples: detects filter terms filterSamples() cannot resolve', t => {
	const tvs = type => ({ type: 'tvs', tvs: { term: { type, id: 'x' } } })

	t.equal(hasFilterTermsUnsupportedByFilterSamples(undefined), false, 'no filter is supported')
	t.equal(hasFilterTermsUnsupportedByFilterSamples({ lst: [] }), false, 'an empty filter is supported')
	t.equal(
		hasFilterTermsUnsupportedByFilterSamples({ lst: [tvs('categorical'), tvs('float')] }),
		false,
		'dictionary terms are resolved by filterSamples'
	)
	// filter2GDCfilter() skips each of these and defers them to post-processing
	for (const type of ['geneVariant', 'geneExpression', 'survival']) {
		t.equal(
			hasFilterTermsUnsupportedByFilterSamples({ lst: [tvs('categorical'), tvs(type)] }),
			true,
			`${type} makes the scope untrustworthy`
		)
	}
	t.equal(
		hasFilterTermsUnsupportedByFilterSamples({ lst: [{ type: 'tvslst', lst: [tvs('geneVariant')] }] }),
		true,
		'a nested filter is inspected too'
	)
	t.equal(
		hasFilterTermsUnsupportedByFilterSamples({ lst: [{ type: 'tvs', tvs: {} }] }),
		false,
		'a tvs without a term type is skipped rather than thrown on'
	)
	t.end()
})

/* ---- getData() orchestration for a dataset without a sqlite db ----
The helper specs above cover the pieces in isolation; these drive the whole path the way a
violin request off the DE volcano does: samplelst is split out of dictTerms, the gene-expression
query supplies the samples, the scope is resolved, and the groups are annotated onto the result.
*/

// getData calls authApi.mayAdjustFilter(). Assign the shared open-access api once, the same
// idempotent way omnisearch.unit.spec.ts does -- for a ds with no credentials it is a no-op.
async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

const geneTw = () => ({
	$id: 'exp',
	term: { gene: 'CLN8', name: 'CLN8', type: 'geneExpression' },
	q: { mode: 'continuous' }
})

// 'outsider' is listed by the client but is not in the dataset's filtered scope below
const sampleLstTw = () => ({
	$id: 'grp',
	term: {
		name: 'Male vs Female',
		type: 'samplelst',
		values: { Male: { key: 'Male', label: 'Male' }, Female: { key: 'Female', label: 'Female' } }
	},
	q: {
		type: 'custom-samplelst',
		groups: [
			{ name: 'Male', in: true, values: [{ sampleId: 'c1' }, { sampleId: 'c2' }] },
			{ name: 'Female', in: true, values: [{ sampleId: 'c3' }, { sampleId: 'outsider' }] }
		]
	}
})

/* a gdc-like ds: no cohort.db, dictionary terms come from a ds getter, gene expression from
ds.queries, and the authorized sample scope from ds.cohort.termdb.filterSamples() */
function makeNoDbDs({
	scope = new Set(['c1', 'c2', 'c3']),
	expValues = { c1: 5, c2: 6, c3: 7 },
	dictCalls,
	scExpValues,
	sampleTypes
} = {}) {
	const ds = {
		label: 'MockNoDb',
		genomename: 'hg38',
		cohort: {
			termdb: {
				dictionary: {
					get: async (q, twLst) => {
						dictCalls?.push(twLst.map(tw => tw.term.type))
						return [{}, {}]
					}
				},
				filterSamples: async () => scope,
				q: { id2sampleName: id => 'submitter-' + id },
				sampleTypes
			}
		},
		queries: {
			geneExpression: {
				get: async args => ({ term2sample2value: new Map([[args.terms[0].$id, expValues]]) })
			}
		}
	}
	// single cell gene expression is keyed by cell, not sample, and is served by its own query
	if (scExpValues) ds.queries.singleCell = { geneExpression: { get: async () => scExpValues } }
	return ds
}

function makeSampleMappingDs(valuesByTerm) {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		INSERT INTO sampleidmap VALUES (10, 1), (20, 2), (30, 3), (40, 2);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (30, 10, 1), (40, 10, 1);
	`)
	const ds = makeNoDbDs()
	ds.cohort.db = { connection }
	ds.cohort.termdb.hasSampleAncestry = true
	ds.cohort.termdb.sampleTypes = {
		1: { name: 'Parent', plural_name: 'Parents', parent_id: null },
		2: { name: 'Child A', plural_name: 'Children A', parent_id: 1 },
		3: { name: 'Child B', plural_name: 'Children B', parent_id: 1 }
	}
	ds.cohort.termdb.term2SampleType = new Map([['parentExpression', { sampleType: 1, childSampleTypes: [2] }]])
	const sampleTypesById = new Map([
		[10, 1],
		[20, 2],
		[30, 3],
		[40, 2]
	])
	const getterArgs = []
	ds.queries.geneExpression.get = async args => {
		getterArgs.push(args)
		const tw = args.terms[0]
		const values = Object.fromEntries(
			Object.entries(valuesByTerm[tw.term.id]).filter(
				([id]) => !tw.term.sampleTypes || tw.term.sampleTypes.includes(sampleTypesById.get(Number(id)))
			)
		)
		return { term2sample2value: new Map([[tw.$id, await mayMapNonDictionaryData(tw, { ...args, ds }, values)]]) }
	}
	return { ds, connection, getterArgs }
}

const emptyFilter = () => ({ type: 'tvslst', in: true, join: '', lst: [] })

function useMockGeneExpressionData(ds) {
	const rows = [
		{ sample: '2646', value: 5 },
		{ sample: '2660', value: 7 }
	]
	ds.queries.geneExpression.get = async param => {
		const tw = param.terms[0]
		const values = Object.create(null)
		for (const row of rows) {
			const id = ds.cohort.termdb.q.sampleName2id(row.sample)
			if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(id))) continue
			values[id] = row.value
		}
		const mapped = await mayMapNonDictionaryData(tw, { ...param, ds }, values)
		const limit = await mayLimitSamples(param, null, ds)
		const filtered = Object.fromEntries(Object.entries(mapped).filter(([id]) => !limit || limit.has(Number(id))))
		if (!Object.keys(filtered).length) throw new Error('No data available')
		const bySampleId = Object.fromEntries(Object.keys(filtered).map(id => [id, id2sampleRef(id, ds)]))
		return { term2sample2value: new Map([[tw.$id, filtered]]), bySampleId }
	}
}

tape('mock geneExpression data: source sample types limit data before mapping', async t => {
	const { ds, connection } = makeSampleMappingDs({})
	ds.sampleId2Type = new Map([
		[10, 1],
		[20, 2],
		[30, 3]
	])
	ds.cohort.termdb.q.sampleName2id = name => (name === '2646' ? 20 : 30)
	useMockGeneExpressionData(ds)
	const tw = {
		$id: 'expression',
		term: { type: 'geneExpression', gene: 'DDX11L1', sampleTypes: [2] }
	}
	try {
		const aligned = await ds.queries.geneExpression.get({ terms: [tw] })
		t.deepEqual(Object.keys(aligned.term2sample2value.get(tw.$id)), ['20'], 'source types select data')
		const parent = await ds.queries.geneExpression.get({
			terms: [tw],
			sampleTypes: [1],
			sampleMapping: 'childrenToParent'
		})
		t.deepEqual(Object.keys(parent.term2sample2value.get(tw.$id)), ['10'], 'source expression maps to parent targets')
		const untyped = await ds.queries.geneExpression.get({
			terms: [{ ...tw, term: { ...tw.term, sampleTypes: undefined } }]
		})
		t.deepEqual(
			Object.keys(untyped.term2sample2value.get(tw.$id)),
			['20', '30'],
			'missing term types keep all source data'
		)
	} finally {
		connection.close()
	}
	t.end()
})

tape('mock geneExpression data: maps before target sample filtering', async t => {
	await ensureOpenAuth()
	const { ds, connection } = makeSampleMappingDs({})
	connection.exec(`
		ALTER TABLE sampleidmap ADD COLUMN name TEXT;
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		INSERT INTO anno_categorical VALUES (10, 'status', 'include'), (20, 'status', 'include'),
			(30, 'status', 'include'), (40, 'status', 'exclude');
	`)
	ds.sampleId2Type = new Map([
		[10, 1],
		[20, 2],
		[30, 3],
		[40, 2]
	])
	ds.cohort.termdb.q.sampleName2id = name => (name === '2646' ? 20 : 40)
	useMockGeneExpressionData(ds)
	const tw = {
		$id: 'expression',
		term: { gene: 'DDX11L1', name: 'Expression', type: 'geneExpression', sampleTypes: [2] },
		q: { mode: 'continuous' }
	}
	const filter = sampleTypes => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: { id: 'status', name: 'Status', type: 'categorical', sampleTypes },
					values: [{ key: 'include' }]
				}
			}
		]
	})
	try {
		const parent = await getData({ terms: [tw], filter: filter([3]) }, ds)
		t.notOk(parent.error, 'parent filter is applied after child expression data maps')
		t.deepEqual(Object.keys(parent.samples), ['10'], 'matrix keeps the mapped parent without mapping a second time')
		t.ok(Number.isFinite(parent.samples[10].expression.value), 'mapped parent retains an expression value')

		await ds.queries.geneExpression
			.get({
				terms: [tw],
				sampleMapping: 'childrenToParent',
				sampleTypes: [1],
				filter: {
					...filter([3]),
					lst: [{ type: 'tvs', tvs: { ...filter([3]).lst[0].tvs, values: [{ key: 'absent' }] } }]
				}
			})
			.then(
				() => t.fail('gene expression retains its no-data error when all values are filtered out'),
				error => t.ok(String(error).includes('No data available'), 'gene expression retains its no-data error')
			)

		const child = await ds.queries.geneExpression.get({
			terms: [tw],
			sampleTypes: [2],
			filter: filter([2])
		})
		t.deepEqual(Object.keys(child.term2sample2value.get(tw.$id)), ['20'], 'aligned sample types are filtered normally')
		t.deepEqual(Object.keys(child.bySampleId), ['20'], 'references contain only retained samples')

		ds.cohort.termdb.q.sampleName2id = () => 10
		const parentTw = { ...tw, term: { ...tw.term, sampleTypes: [1] } }
		const children = await ds.queries.geneExpression.get({
			terms: [parentTw],
			sampleMapping: 'parentToChildren',
			sampleTypes: [2],
			filter: filter([2])
		})
		t.deepEqual(
			Object.keys(children.term2sample2value.get(tw.$id)),
			['20'],
			'parent expression maps to children before the child filter removes excluded children'
		)
		t.deepEqual(Object.keys(children.bySampleId), ['20'], 'downward mapping references use filtered child IDs')
	} finally {
		connection.close()
	}
	t.end()
})

tape('mayMapNonDictionaryData: accepts and returns sample2value objects', async t => {
	const { ds, connection } = makeSampleMappingDs({})
	const tw = { term: { type: 'geneExpression', sampleTypes: [2] } }
	try {
		const values = Object.freeze({ 20: 0, 40: 13 })
		const q = { ds, sampleMapping: 'childrenToParent', sampleTypes: [1] }
		const mapped = await mayMapNonDictionaryData(tw, q, values)
		t.notOk(Array.isArray(mapped), 'mapped output is an object, not an entries array')
		t.deepEqual({ ...mapped }, { 10: 0 }, 'the first value wins even when it is zero')
		t.equal(Object.getPrototypeOf(mapped), null, 'mapped object has no inherited sample keys')
		t.deepEqual(values, { 20: 0, 40: 13 }, 'source object is unchanged')
		const parentTw = { term: { ...tw.term, sampleTypes: [1] } }
		const mappedChildren = await mayMapNonDictionaryData(
			parentTw,
			{ ds, sampleMapping: 'parentToChildren', sampleTypes: [2, 3] },
			{ 10: 5 }
		)
		t.deepEqual(
			{ ...mappedChildren },
			{ 20: 5, 30: 5, 40: 5 },
			'parent values map to children of the requested sample types'
		)
		t.equal(
			await mayMapNonDictionaryData(tw, { ds, sampleTypes: [2] }, values),
			values,
			'no-op returns the original object'
		)
		const empty = await mayMapNonDictionaryData(tw, q, {})
		t.deepEqual(Object.keys(empty), [], 'empty input returns an empty object')
		t.notOk(Array.isArray(empty), 'empty output is not an array')

		const inherited = Object.create({ 20: 5 })
		inherited[40] = 7
		const ownValues = await mayMapNonDictionaryData(tw, q, inherited)
		t.deepEqual({ ...ownValues }, { 10: 7 }, 'inherited source values are ignored')
	} finally {
		connection.close()
	}
	t.end()
})

tape('mayMapNonDictionaryData: maps in-memory sample ancestry without a database', async t => {
	const { ds, connection } = makeSampleMappingDs({})
	const ancestry = [
		{ sample_id: 20, ancestor_id: 10, distance: 1 },
		{ sample_id: 30, ancestor_id: 10, distance: 1 },
		{ sample_id: 40, ancestor_id: 10, distance: 1 }
	]
	ds.sampleId2Type = new Map([
		[10, 1],
		[20, 2],
		[30, 3],
		[40, 2]
	])
	const childTw = { term: { type: 'geneExpression', sampleTypes: [2] } }
	const parentTw = { term: { type: 'geneExpression', sampleTypes: [1] } }
	const cases = [
		[childTw, { sampleMapping: 'childrenToParent', sampleTypes: [1] }, { 20: 0, 40: 13, 99: 8 }, { 10: 0 }],
		[parentTw, { sampleMapping: 'parentToChildren', sampleTypes: [2] }, { 10: 5 }, { 20: 5, 40: 5 }],
		[parentTw, { sampleMapping: 'parentToChildren', sampleTypes: ['2'] }, { 10: 5 }, { 20: 5, 40: 5 }],
		[parentTw, { sampleMapping: 'parentToChildren', sampleTypes: [2, 3] }, { 10: 5 }, { 20: 5, 30: 5, 40: 5 }]
	]
	try {
		for (const [tw, query, values, expected] of cases) {
			const sqlResult = await mayMapNonDictionaryData(tw, { ...query, ds }, values)
			ds.cohort.termdb.sampleAncestry = []
			const sqlWithAncestry = await mayMapNonDictionaryData(tw, { ...query, ds }, values)
			t.deepEqual({ ...sqlWithAncestry }, { ...sqlResult }, 'SQL remains authoritative when both sources exist')
			ds.cohort.termdb.sampleAncestry = ancestry
			const db = ds.cohort.db
			delete ds.cohort.db
			const actual = await mayMapNonDictionaryData(tw, { ...query, ds }, values)
			t.deepEqual({ ...actual }, expected, 'maps only matching sources and requested target types')
			t.deepEqual({ ...actual }, { ...sqlResult }, 'in-memory mapping matches SQL')
			t.equal(Object.getPrototypeOf(actual), null, 'mapped values have no prototype')
			ds.cohort.db = db
			delete ds.cohort.termdb.sampleAncestry
		}
		ds.cohort.termdb.sampleAncestry = ancestry
		delete ds.cohort.db
		const inherited = Object.create({ 20: 5 })
		inherited[40] = 7
		const q = { ds, sampleMapping: 'childrenToParent', sampleTypes: [1] }
		t.deepEqual({ ...(await mayMapNonDictionaryData(childTw, q, inherited)) }, { 10: 7 }, 'ignores inherited values')
		t.deepEqual(Object.keys(await mayMapNonDictionaryData(childTw, q, {})), [], 'handles empty input')
		delete ds.sampleId2Type
		await mayMapNonDictionaryData(childTw, q, { 20: 1 }).then(
			() => t.fail('requires target sample types'),
			() => t.pass('requires target sample types')
		)
		delete ds.cohort.termdb.sampleAncestry
		await mayMapNonDictionaryData(childTw, q, { 20: 1 }).then(
			() => t.fail('requires ancestry without a database'),
			error => t.match(error.message, /unable to map sample hierarchy/, 'requires ancestry without a database')
		)
	} finally {
		connection.close()
	}
	t.end()
})

tape('getAnnotationSampleMapping: identifies in-memory source and target fields', t => {
	const ds = makeNoDbDs({
		sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } }
	})
	const childTw = { term: { type: 'geneExpression', sampleTypes: [2] } }
	const parentTw = { term: { type: 'geneExpression', sampleTypes: [1] } }
	const upward = getAnnotationSampleMapping({ ds, sampleMapping: 'childrenToParent', sampleTypes: [1] }, childTw)
	const downward = getAnnotationSampleMapping({ ds, sampleMapping: 'parentToChildren', sampleTypes: [2] }, parentTw)
	t.deepEqual(
		upward,
		{ source: 'sample_id', target: 'ancestor_id', targetTypes: [1], keepTargetSamples: false },
		'maps children to parents without SQL fragments'
	)
	t.deepEqual(
		downward,
		{ source: 'ancestor_id', target: 'sample_id', targetTypes: [2], keepTargetSamples: false },
		'maps parents to children without SQL fragments'
	)
	t.equal(getAnnotationSampleMapping({ ds, sampleTypes: [2] }, childTw), undefined, 'aligned samples need no mapping')
	ds.cohort.db = { connection: {} }
	for (const [tw, query, expected, source, target] of [
		[childTw, { sampleMapping: 'childrenToParent', sampleTypes: [1] }, upward, sql`sa.sample_id`, sql`sa.ancestor_id`],
		[
			parentTw,
			{ sampleMapping: 'parentToChildren', sampleTypes: [2] },
			downward,
			sql`sa.ancestor_id`,
			sql`sa.sample_id`
		]
	]) {
		const mapping = getAnnotationSampleMapping({ ...query, ds }, tw)
		t.deepEqual(mapping, expected, 'mapping is independent of database presence')
		t.deepEqual(
			getSqlAnnotationSampleMapping(mapping),
			{ source, target, targetTypes: sql.list(query.sampleTypes), keepTargetSamples: false },
			'converts to SQL fragments'
		)
	}
	t.end()
})

tape('getData: geneExpression values map in both sample hierarchy directions', async t => {
	await ensureOpenAuth()
	const valuesByTerm = {
		parentExpression: { 10: 5 },
		childExpressionA: { 20: 6 },
		childExpressionB: { 30: 7 }
	}
	const { ds, connection, getterArgs } = makeSampleMappingDs(valuesByTerm)
	try {
		const parentTerm = {
			$id: 'parentExpression',
			term: { id: 'parentExpression', name: 'Parent expression', gene: 'P', type: 'geneExpression' },
			q: { mode: 'continuous' }
		}
		const filter = emptyFilter()
		const filter0 = {}
		const children = await getData({ terms: [parentTerm], sampleMapping: 'parentToChildren', filter, filter0 }, ds)
		t.equal(getterArgs[0].filter, filter, 'the request filter is passed unchanged to the getter')
		t.equal(getterArgs[0].filter0, filter0, 'the hidden filter is passed unchanged to the getter')
		t.equal(getterArgs[0].sampleMapping, 'parentToChildren', 'the resolved mapping direction is passed to the getter')
		t.deepEqual(getterArgs[0].sampleTypes, [2], 'gene expression getter receives target sample types')
		t.notOk(children.error, 'parent-to-children mapping succeeds')
		t.deepEqual(
			Object.keys(children.samples).sort(),
			['20', '40'],
			'parent values are copied to the requested child type'
		)
		t.equal(children.samples[20].parentExpression.value, 5, 'the first child receives the parent value')
		t.equal(children.samples[40].parentExpression.value, 5, 'the second child receives the parent value')

		const childTerms = [
			{
				$id: 'childExpressionA',
				term: {
					id: 'childExpressionA',
					name: 'Child A expression',
					gene: 'A',
					type: 'geneExpression',
					sampleTypes: [2]
				},
				q: { mode: 'continuous' }
			},
			{
				$id: 'childExpressionB',
				term: {
					id: 'childExpressionB',
					name: 'Child B expression',
					gene: 'B',
					type: 'geneExpression',
					sampleTypes: [3]
				},
				q: { mode: 'continuous' }
			}
		]
		const parentQuery = { terms: childTerms }
		const parent = await getData(parentQuery, ds)
		t.deepEqual(getterArgs[1].sampleTypes, [1], 'the first getter receives parent target types')
		t.deepEqual(getterArgs[2].sampleTypes, [1], 'the sister getter receives the same parent target types')
		t.deepEqual(parentQuery.sampleTypes, [1], 'mapping retains the parent target type')
		t.notOk(parent.error, 'children-to-parent mapping succeeds')
		t.deepEqual(Object.keys(parent.samples), ['10'], 'sibling term values map to their common parent')
		t.equal(parent.samples[10].childExpressionA.value, 6, 'the first term keeps its value')
		t.equal(parent.samples[10].childExpressionB.value, 7, 'the second term keeps its value')
		t.equal(parent.sampleType.name, 'Parent', 'the response reports the mapped sample type')
		const sameGeneTerms = childTerms.map(tw => ({ ...tw, term: { ...tw.term, gene: 'TP53' } }))
		const sameGene = await getData({ terms: sameGeneTerms }, ds)
		t.notOk(sameGene.error, 'the original getter returns data for the same gene with sister sample types')
		t.equal(sameGene.samples[10].childExpressionA.value, 6, 'the first term keeps its source value after mapping')
		t.equal(sameGene.samples[10].childExpressionB.value, 7, 'the second term keeps its source value after mapping')
		t.deepEqual(Object.keys(parent.refs.bySampleId), ['10'], 'sample references use the mapped parent IDs')

		valuesByTerm.childExpressionA = { 20: 6, 40: 8 }
		const collision = await getData(
			{
				terms: [childTerms[0]],
				sampleMapping: 'childrenToParent'
			},
			ds
		)
		t.notOk(collision.error, 'multiple source values can map to one sample')
		t.equal(collision.samples[10].childExpressionA.value, 6, 'the first mapped value is retained')
	} finally {
		connection.close()
	}
	t.end()
})

tape('getData: other numeric getters receive target sample types', async t => {
	await ensureOpenAuth()
	const ds = makeNoDbDs()
	let getterArgs
	ds.queries.isoformExpression = {
		get: async args => {
			getterArgs = args
			return { term2sample2value: new Map([['isoform', { c1: 5 }]]) }
		}
	}
	const tw = {
		$id: 'isoform',
		term: { type: 'isoformExpression', isoform: 'ENST1', sampleTypes: [2] },
		q: { mode: 'continuous' }
	}
	ds.cohort.termdb.sampleTypes = { 3: { name: 'Other', plural_name: 'Others' } }
	const data = await getData({ terms: [tw], sampleTypes: [3] }, ds)
	t.notOk(data.error, 'the non-expression numeric getter still succeeds')
	t.deepEqual(getterArgs.sampleTypes, [3], 'other getters receive query target types')
	t.end()
})

tape('getData: non-dictionary numeric types retain getter-mapped target values', async t => {
	await ensureOpenAuth()
	const { ds, connection } = makeSampleMappingDs({})
	try {
		for (const type of [
			'isoformExpression',
			'metaboliteIntensity',
			'proteomeAbundance',
			'ssGSEA',
			'dnaMethylation',
			'junction',
			'pseudobulk'
		]) {
			let args
			const getter = {
				get: async param => {
					args = param
					return { term2sample2value: new Map([['value', { 10: 6 }]]) }
				}
			}
			if (type === 'proteomeAbundance') ds.queries.proteome = getter
			else if (type === 'pseudobulk') ds.queries.singleCell = { pseudobulk: getter }
			else ds.queries[type] = getter
			const data = await getData(
				{
					sampleMapping: 'childrenToParent',
					terms: [{ $id: 'value', term: { type, sampleTypes: [2] }, q: { mode: 'continuous' } }]
				},
				ds
			)
			t.notOk(data.error, `${type}: mapping succeeds`)
			t.deepEqual(args.sampleTypes, [1], `${type}: getter receives target types`)
			t.deepEqual(Object.keys(data.samples), ['10'], `${type}: values use target sample IDs`)
			t.equal(data.samples[10].value.value, 6, `${type}: preserves the numeric value`)
		}
	} finally {
		connection.close()
	}
	t.end()
})

tape('getData: non-dictionary mapping preserves dictionary rows and numeric payload keys', async t => {
	await ensureOpenAuth()
	const { ds, connection } = makeSampleMappingDs({})
	connection.exec(`
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		INSERT INTO anno_categorical VALUES (30, 'status', 'D');
	`)
	ds.queries.geneExpression.get = async () => ({
		term2sample2value: new Map([
			['geneA', { 10: 6 }],
			['geneB', { 10: 9 }]
		])
	})
	const terms = [
		{ $id: 'status', term: { id: 'status', name: 'Status', type: 'categorical', sampleTypes: [3] }, q: {} },
		{ $id: 'expression', term: { type: 'geneExpression', gene: 'G', sampleTypes: [2] }, q: { mode: 'continuous' } }
	]
	try {
		const data = await getData({ terms }, ds)
		t.notOk(data.error, 'inferred mapping succeeds')
		t.deepEqual(Object.keys(data.samples), ['10'], 'dictionary and non-dictionary data share one target row')
		t.deepEqual(data.samples[10].status, { key: 'D', value: 'D' }, 'dictionary annotation is not mapped again')
		t.equal(data.samples[10].geneA.value, 6, 'first numeric payload key maps independently')
		t.equal(data.samples[10].geneB.value, 9, 'second numeric payload key maps independently')
		t.notOk(Object.hasOwn(data.samples[10], 'expression'), 'getter payload keys are not replaced with tw.$id')
	} finally {
		connection.close()
	}
	t.end()
})

tape('getData: SNP-list and locus reject sample ancestry and preserve non-hierarchical data', async t => {
	await ensureOpenAuth()
	const { ds, connection } = makeSampleMappingDs({})
	const cacheFile = snpgtCacheFile(makeCacheid(ds), ds)
	try {
		await mkdir(dirname(cacheFile), { recursive: true })
		for (const type of ['snplst', 'snplocus']) {
			await writeFile(
				cacheFile,
				[
					'snp\tchr\tpos\tref\talt\teff\t20\t40',
					'rs1\tchr1\t100\tA\tT\tT\tA/T\tT/T',
					'rs2\tchr1\t200\tC\tG\tG\tC/C\tC/G'
				].join('\n')
			)
			const tw = {
				$id: 'snps',
				term: { type, sampleTypes: [2] },
				q: { cacheid: cacheFile.split('/').pop(), AFcutoff: 0, geneticModel: 0 }
			}
			for (const sampleMapping of [undefined, 'childrenToParent', 'parentToChildren']) {
				const rejected = await getData({ terms: [tw], sampleMapping }, ds)
				t.equal(
					rejected.error,
					`sample hierarchy mapping not supported for '${type}' term`,
					`${type}: rejects ancestry even when mapping is ${sampleMapping}`
				)
			}
			ds.cohort.termdb.hasSampleAncestry = false
			try {
				const data = await getData({ terms: [tw] }, ds)
				t.notOk(data.error, `${type}: non-hierarchical query succeeds`)
				t.deepEqual(Object.keys(data.samples), ['20', '40'], `${type}: source sample IDs are preserved`)
				t.deepEqual({ ...data.samples[20].snps }, { rs1: 1, rs2: 0 }, `${type}: first genotype map is preserved`)
				t.deepEqual({ ...data.samples[40].snps }, { rs1: 2, rs2: 1 }, `${type}: second genotype map is preserved`)
			} finally {
				ds.cohort.termdb.hasSampleAncestry = true
			}
		}
	} finally {
		await unlink(cacheFile)
		connection.close()
	}
	t.end()
})

tape('default bins: numeric getters receive target types', async t => {
	const ds = makeNoDbDs()
	let args
	ds.queries.isoformExpression = {
		get: async param => {
			args = param
			return { term2sample2value: new Map([['isoform', { c1: 1, c2: 2, c3: 3 }]]) }
		}
	}
	let response
	await trigger_getDefaultBins(
		{
			sampleTypes: [1],
			tw: { $id: 'isoform', term: { type: 'isoformExpression', sampleTypes: [2] }, q: {} }
		},
		ds,
		{
			send: data => {
				response = data
			}
		}
	)
	t.notOk(response.error, 'bin calculation succeeds')
	t.deepEqual(args.sampleTypes, [1], 'bins query the resolved target sample types')
	t.end()
})

tape('getData: samplelst overlay resolves on a dataset without a sqlite db', async t => {
	await ensureOpenAuth()
	const dictCalls = []
	const q = { terms: [geneTw(), sampleLstTw()], filter: emptyFilter() }
	const data = await getData(q, makeNoDbDs({ dictCalls }))

	t.equal(data.error, undefined, 'no error')
	// the original bug: samplelst reached the ds dictionary getter, which cannot know the term,
	// so every sample came back without a group and the overlay matched nothing
	t.deepEqual(dictCalls, [], 'the samplelst term is never handed to the dictionary getter')
	// spread to a plain object first: data.samples.c1 is intentionally null-prototype
	// (see getOrCreateSampleEntry()), which deepEqual treats as unequal to a {} literal
	// even with identical own properties
	t.deepEqual(
		{ ...data.samples.c1 },
		{ sample: 'c1', exp: { key: 5, value: 5 }, grp: { key: 'Male', value: 'Male' } },
		'a sample carries both its expression value and its group'
	)
	t.equal(data.samples.c3.grp.key, 'Female', 'the second group is annotated')
	t.deepEqual(Object.keys(data.samples).sort(), ['c1', 'c2', 'c3'], 'only in-scope samples are returned')
	t.equal('outsider' in data.samples, false, 'a listed member outside the authorized scope is not added')
	t.equal('outsider' in data.refs.bySampleId, false, 'and it cannot be echoed back through bySampleId')
	t.equal(data.refs.bySampleId.c1.label, 'submitter-c1', 'in-scope samples still resolve their display ref')
	t.end()
})

tape('getData: geneVariant sample preserves nonnumeric string ID', async t => {
	await ensureOpenAuth()
	const id = 'case-uuid'
	const ds = makeNoDbDs()
	ds.mayGetGeneVariantData = async tw => new Map([[tw.$id, { [id]: { key: 'TP53', values: [] } }]])
	const tw = {
		$id: 'variant',
		term: {
			type: 'geneVariant',
			name: 'TP53',
			sampleTypes: [],
			genes: [{ kind: 'gene', type: 'geneVariant', id: 'TP53', gene: 'TP53', name: 'TP53' }]
		},
		q: { type: 'values' }
	}
	const data = await getData({ terms: [tw] }, ds)
	t.notOk(data.error, 'query succeeds')
	t.equal(data.samples[id].sample, id, 'sample row keeps the original string ID')
	t.end()
})

tape('getData: alerts of a geneVariant term are returned with the term', async t => {
	await ensureOpenAuth()
	const ds = makeNoDbDs()
	const makeVariantTw = $id => ({
		$id,
		term: {
			type: 'geneVariant',
			name: 'TP53',
			sampleTypes: [],
			genes: [{ kind: 'gene', type: 'geneVariant', id: 'TP53', gene: 'TP53', name: 'TP53' }]
		},
		q: { type: 'values', forTrack: true }
	})
	ds.mayGetGeneVariantData = async (tw, _q, alerts) => {
		if (tw.$id == 'a') alerts.push('incomplete')
		return new Map([[tw.$id, { c1: { key: 'TP53', values: [] } }]])
	}
	const data = await getData({ terms: [makeVariantTw('a'), makeVariantTw('b')] }, ds)
	t.notOk(data.error, 'query succeeds')
	t.deepEqual(data.refs.byTermId.a.alerts, ['incomplete'], 'the term has its alerts')
	t.notOk(data.refs.byTermId.b?.alerts, 'a term without an alert has none')
	t.end()
})

tape('getData: an untrustworthy scope adds no absent group member', async t => {
	await ensureOpenAuth()
	// c4 is in the dataset scope but has no expression value, so it is only ever added by the
	// samplelst annotation itself
	const scope = new Set(['c1', 'c2', 'c3', 'c4'])
	const withC4 = () => {
		const tw = sampleLstTw()
		tw.q.groups[0].values.push({ sampleId: 'c4' })
		return tw
	}

	const ok = await getData({ terms: [geneTw(), withC4()], filter: emptyFilter() }, makeNoDbDs({ scope }))
	t.equal(ok.samples.c4?.grp?.key, 'Male', 'an in-scope member with no other data is still added')

	/* filterSamples() cannot resolve a geneVariant tvs -- gdc defers it to post-processing -- so the
	scope it reports is wider than the request's real result set and must not be trusted */
	const filter = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term: { type: 'geneVariant', id: 'TP53' } } }]
	}
	const guarded = await getData({ terms: [geneTw(), withC4()], filter }, makeNoDbDs({ scope }))
	t.equal('c4' in guarded.samples, false, 'with such a filter active, no absent member is added')
	t.equal(guarded.samples.c1.grp.key, 'Male', 'samples the queries did return are still annotated')
	t.end()
})

tape('getData: a request of only a negated samplelst group is rejected', async t => {
	await ensureOpenAuth()
	const tw = sampleLstTw()
	tw.q.groups = [{ name: 'Others', in: false, values: [{ sampleId: 'c1' }] }]
	const data = await getData({ terms: [tw], filter: emptyFilter() }, makeNoDbDs())

	// nothing in the request defines the universe to subtract from, so this would otherwise
	// resolve to an empty result with no explanation
	t.ok(data.error, 'an error is returned')
	t.ok(/not in/.test(data.error), `the error names the unsupported shape: ${data.error}`)
	t.end()
})

tape('getData: uses generic sample labels for non-root sample types', async t => {
	await ensureOpenAuth()
	const ds = makeNoDbDs({
		sampleTypes: {
			2: {
				name: 'Baseline Bone Marrow CD138pos sample',
				plural_name: 'Baseline Bone Marrow CD138pos samples',
				parent_id: 1
			},
			3: {
				name: 'Baseline Peripheral Blood CD138pos sample',
				plural_name: 'Baseline Peripheral Blood CD138pos samples',
				parent_id: 1
			}
		}
	})
	const tw = geneTw()
	tw.term.sampleTypeLabel = ''
	const data = await getData({ terms: [tw], filter: emptyFilter(), sampleTypes: [2, 3] }, ds)

	t.equal(data.error, undefined, 'no error')
	t.deepEqual(
		data.sampleType,
		{ name: 'sample', plural_name: 'samples' },
		'a term sample type label makes generic labels sufficient for non-root types'
	)

	const unlabeledData = await getData({ terms: [geneTw()], filter: emptyFilter(), sampleTypes: [2, 3] }, ds)
	t.deepEqual(
		unlabeledData.sampleType,
		{
			name: 'Baseline Bone Marrow CD138pos sample / Baseline Peripheral Blood CD138pos sample',
			plural_name: 'Baseline Bone Marrow CD138pos samples / Baseline Peripheral Blood CD138pos samples'
		},
		'sample type metadata alone does not replace labels when the term has no sample type label'
	)
	t.end()
})

tape('getData: a non-dict term data id of __proto__ does not corrupt an existing sample row', async t => {
	await ensureOpenAuth()
	const dictTw = { $id: 'grp2', term: { type: 'categorical', id: 'grp2', name: 'Group' }, q: {} }
	const expTw = geneTw() // $id: 'exp', term.type: geneExpression (non-dict)
	const ds = makeNoDbDs()
	// an uncached ds-supplied dictionary getter can hand back an existing, ordinary (non-null-
	// prototype) row -- getOrCreateSampleEntry() must return it unchanged since it already exists
	ds.cohort.termdb.dictionary.get = async () => [{ c1: { sample: 'c1', grp2: { key: 'A', value: 'A' } } }, {}]
	// the query handler's term2sample2value key is not necessarily tw.$id (e.g. pseudobulk with
	// dataTypeDetails.genes uses a raw, unvalidated client-supplied gene name as the key)
	ds.queries.geneExpression.get = async () => ({ term2sample2value: new Map([['__proto__', { c1: 5 }]]) })

	const data = await getData({ terms: [dictTw, expTw], filter: emptyFilter() }, ds)
	t.notOk(data.error, 'no error')
	t.ok(
		Object.hasOwn(data.samples.c1, '__proto__'),
		'stores the value under a real own __proto__ key on the existing row'
	)
	t.equal(data.samples.c1['__proto__'].value, 5, 'the value is retrievable rather than corrupting the row prototype')
	t.equal(
		data.samples.c1.grp2.key,
		'A',
		'the row created by the ds-supplied dictionary getter is preserved, not replaced'
	)
	t.end()
})

tape('getData: custom bins of a non-dict numeric term come back colored and distinct', async t => {
	await ensureOpenAuth()
	const tw = geneTw()
	tw.q = {
		mode: 'binary',
		type: 'custom-bin',
		lst: [
			{ startunbounded: true, stopinclusive: false, stop: 6, label: '<6' },
			{ start: 6, startinclusive: true, stopunbounded: true, label: '≥6' }
		]
	}
	const data = await getData({ terms: [tw], filter: emptyFilter() }, makeNoDbDs())
	const bins = data.refs.byTermId.exp.bins

	/* custom bins are used as given and never go through compute_bins(), which is where bins are
	colored. without a color of their own, consumers that color by bin (e.g. the scatter color
	legend) fall back to a scheme of their own that can yield nearly identical bin colors */
	t.equal(bins.filter(b => b.color).length, 2, 'every bin carries a color')
	t.equal(new Set(bins.map(b => b.color)).size, 2, 'the two bins are colored differently')
	// the other half of what the bin list feeds: sample values are keyed by their bin label
	t.equal(data.samples.c1.exp.key, '<6', 'a sample below the cutoff is keyed by the first bin')
	t.equal(data.samples.c3.exp.key, '≥6', 'a sample at or above the cutoff is keyed by the last bin')

	/* the response bins are a copy: callers go on to mutate them (termdb.barchart.js overlays
	q.binColored on them), which must not write back into the request */
	t.notEqual(bins[0], tw.q.lst[0], 'the response bins are not the request bins')
	t.equal(tw.q.lst.filter(b => 'color' in b).length, 0, 'no color leaks onto the request q.lst[]')
	t.end()
})

tape('getData: custom bins of a single-cell gene expression term come back colored and distinct', async t => {
	await ensureOpenAuth()
	// this term type does not route through findListOfBins(), so it needs its own coloring guard
	const tw = {
		$id: 'scexp',
		term: {
			type: 'singleCellGeneExpression',
			gene: 'CLN8',
			name: 'CLN8',
			sample: { sID: 'sample1' },
			bins: { min: 0, max: 10 }
		},
		q: {
			mode: 'discrete',
			type: 'custom-bin',
			lst: [
				{ startunbounded: true, stopinclusive: false, stop: 6, label: '<6' },
				{ start: 6, startinclusive: true, stopunbounded: true, label: '≥6' }
			]
		}
	}
	const ds = makeNoDbDs({ scExpValues: { cell1: 5, cell2: 7 } })
	const data = await getData({ terms: [tw], filter: emptyFilter() }, ds)
	const bins = data.refs.byTermId.scexp.bins

	t.equal(bins.filter(b => b.color).length, 2, 'every bin carries a color')
	t.equal(new Set(bins.map(b => b.color)).size, 2, 'the two bins are colored differently')
	// the other half of what the bin list feeds: cell values are keyed by their bin label
	t.equal(data.samples.cell1.scexp.key, '<6', 'a cell below the cutoff is keyed by the first bin')
	t.equal(data.samples.cell2.scexp.key, '≥6', 'a cell at or above the cutoff is keyed by the last bin')
	t.equal(tw.q.lst.filter(b => 'color' in b).length, 0, 'no color leaks onto the request q.lst[]')
	t.end()
})

tape('getData: single-cell terms take precedence over configured sample type labels', async t => {
	await ensureOpenAuth()
	const tw = {
		$id: 'scexp',
		term: {
			type: 'singleCellGeneExpression',
			gene: 'CLN8',
			name: 'CLN8',
			sample: { sID: 'sample1' },
			sampleTypeLabel: ''
		},
		q: { mode: 'continuous' }
	}
	const sampleTypes = {
		2: { name: 'tumor', plural_name: 'tumors', parent_id: 1 },
		3: { name: 'normal', plural_name: 'normals', parent_id: 1 }
	}
	const ds = makeNoDbDs({ scExpValues: { cell1: 5 }, sampleTypes })
	const data = await getData({ terms: [tw], filter: emptyFilter(), sampleTypes: [2, 3] }, ds)

	t.equal(data.error, undefined, 'no error')
	t.deepEqual(data.sampleType, { name: 'cell', plural_name: 'cells' }, 'single-cell results are labeled as cells')
	t.end()
})

// the filter groups of a groupset are built as extra CTEs by termdb.sql.categorical.js,
// which previously failed with a ReferenceError since getFilterCTEs() was not imported
tape('getData: a categorical groupset with filter groups is assigned by each group filter', async t => {
	await ensureOpenAuth()
	const tdb = await init('termdb.test.ts')
	server_init_db_queries(tdb.ds)
	const termjson = id => structuredClone(tdb.ds.cohort.termdb.q.termjsonByOneid(id))
	const sexFilter = key => ({
		type: 'tvslst',
		join: '',
		in: true,
		lst: [{ type: 'tvs', tvs: { term: termjson('sex'), values: [{ key }] } }]
	})
	const tw = {
		$id: 'diaggrp',
		term: { ...termjson('diaggrp'), groupsetting: { disabled: false } },
		q: {
			type: 'custom-groupset',
			groupsetting: { activeCohort: 0 },
			customset: {
				groups: [
					{ name: 'males', type: 'filter', filter4activeCohort: [sexFilter('1')] },
					{ name: 'females', type: 'filter', filter4activeCohort: [sexFilter('2')] }
				]
			}
		}
	}
	const data = await getData({ terms: [tw] }, tdb.ds)
	t.notOk(data.error, 'no error')
	const counts = {}
	for (const s of Object.values(data.samples)) counts[s.diaggrp.key] = (counts[s.diaggrp.key] || 0) + 1
	const sexCounts = {}
	for (const r of tdb.ds.cohort.db.connection
		.prepare('SELECT value, count(*) AS n FROM anno_categorical WHERE term_id = ? GROUP BY value')
		.all('sex'))
		sexCounts[r.value] = r.n
	t.deepEqual(counts, { males: sexCounts['1'], females: sexCounts['2'] }, 'assigns samples by each group filter')
	t.end()
})

tape('getData: sampleMapping childrenToParent returns one entry per parent sample', async t => {
	await ensureOpenAuth()
	const tdb = await init('termdb.test.ts')
	server_init_db_queries(tdb.ds)
	const termjson = id => structuredClone(tdb.ds.cohort.termdb.q.termjsonByOneid(id))
	// in the test db, sex annotates patients and diaggrp annotates their child samples
	const terms = () => [
		{ $id: 'sex', term: termjson('sex'), q: { type: 'values' } },
		{ $id: 'diaggrp', term: termjson('diaggrp'), q: { type: 'values' } }
	]
	const bySample = await getData({ terms: terms() }, tdb.ds)
	const byParent = await getData({ terms: terms(), sampleMapping: 'childrenToParent' }, tdb.ds)
	t.notOk(byParent.error, 'no error')
	const parentIds = Object.keys(byParent.samples)
	t.ok(parentIds.length < Object.keys(bySample.samples).length, 'child samples are combined into parent samples')
	t.deepEqual(Object.keys(byParent.refs.bySampleId).sort(), [...parentIds].sort(), 'the sample refs are of the parents')
	t.equal(byParent.sampleType.name, 'patient', 'the sample type is the parent type')
	t.deepEqual(byParent.samples[102].sex, { key: '2', value: '2' }, 'a term annotating the parent samples is not mapped')
	t.ok(byParent.samples[102].diaggrp, 'a term annotating the child samples is mapped onto the parent')
	t.end()
})

tape('getData: a fraction termCollection returns only the rows with a fraction value', async t => {
	await ensureOpenAuth()
	const tdb = await init('termdb.test.ts')
	server_init_db_queries(tdb.ds)
	const tw = lst => ({
		$id: 'frac',
		type: 'TermCollectionTWFraction',
		term: {
			type: 'termCollection',
			name: 'Fake Collection 1',
			memberType: 'numeric',
			termlst: ['agedx', 'a_death'].map(id => ({ id, type: 'float' }))
		},
		q: { mode: 'discrete', type: 'custom-bin', denominators: ['agedx', 'a_death'], numerators: ['agedx'], lst }
	})
	const counts = data => ({
		rows: Object.keys(data.samples).length,
		annotated: Object.values(data.samples).filter(s => s.frac).length,
		refs: Object.keys(data.refs.bySampleId).length
	})
	{
		const lst = [
			{ startunbounded: true, stop: 0.5, label: 'low' },
			{ start: 0.5, startinclusive: true, stopunbounded: true, label: 'high' }
		]
		const data = await getData({ terms: [tw(lst)] }, tdb.ds)
		t.notOk(data.error, 'should not return an error when the bins cover the values')
		const c = counts(data)
		t.ok(c.rows > 0, 'should return rows when the bins cover the values')
		t.deepEqual(
			c,
			{ rows: c.rows, annotated: c.rows, refs: c.rows },
			'every returned row has a fraction value and a ref'
		)
	}
	{
		const data = await getData({ terms: [tw([{ start: 1e9, startinclusive: true, stopunbounded: true }])] }, tdb.ds)
		t.notOk(data.error, 'should not return an error when no value is in a bin')
		t.deepEqual(
			counts(data),
			{ rows: 0, annotated: 0, refs: 0 },
			'should return no row or ref when no value is in a bin'
		)
	}
	t.end()
})

tape('dropRowsWithoutAnnotation()', t => {
	const data = {
		samples: {
			1: { sample: 1, sex: { key: 'M', value: 'M' } },
			2: { sample: 2 },
			3: { sample: 3, sex: undefined }
		},
		refs: { byTermId: {}, bySampleId: { 1: { label: 'a' }, 2: { label: 'b' }, 3: { label: 'c' } } }
	}
	dropRowsWithoutAnnotation(data)
	t.deepEqual(Object.keys(data.samples), ['1'], 'should keep only the row with an annotation')
	t.deepEqual(Object.keys(data.refs.bySampleId), ['1'], 'should remove the refs of the removed rows')
	t.end()
})

tape('transformContinuousValues()', t => {
	const term = { type: 'float', values: { '-9999': { label: 'missing', uncomputable: true } } }
	{
		const cached = { key: 100, value: 100 }
		const data = { samples: { 1: { sample: 1, a: cached }, 2: { sample: 2, a: { key: -9999, value: -9999 } } } }
		transformContinuousValues(data, [{ $id: 'a', term, q: { mode: 'continuous', scale: 10 } }])
		t.deepEqual(data.samples[1].a, { key: 10, value: 10 }, 'q.scale should divide the key and value')
		t.deepEqual(cached, { key: 100, value: 100 }, 'should replace an annotation object instead of editing it')
		t.deepEqual(data.samples[2].a, { key: -9999, value: -9999 }, 'should not scale an uncomputable value')
	}
	{
		const data = {
			samples: {
				1: { sample: 1, a: { key: 99, value: 99 } },
				2: { sample: 2, a: { key: 0, value: 0 } },
				3: { sample: 3, a: { key: '9', value: '9' } },
				4: { sample: 4, a: { key: -1, value: -1 } },
				5: { sample: 5, a: { key: -5, value: -5 } },
				6: { sample: 6, a: { key: -9999, value: -9999 } },
				7: { sample: 7, a: { key: '', value: '' } }
			}
		}
		transformContinuousValues(data, [{ $id: 'a', term, q: { mode: 'continuous', transform: 'log10p1' } }])
		const values = Object.fromEntries(Object.entries(data.samples).map(([k, s]) => [k, s.a?.value]))
		t.deepEqual(
			values,
			{ 1: 2, 2: 0, 3: 1, 4: undefined, 5: undefined, 6: -9999, 7: '' },
			"q.transform='log10p1' should give log10(value+1), and remove a value <= -1 that has no log"
		)
		t.equal(data.samples[1].a.key, 2, 'should transform the key as well')
	}
	{
		const data = { samples: { 1: { sample: 1, a: { key: 100, value: 100 } } } }
		transformContinuousValues(data, [
			{ $id: 'a', term, q: { mode: 'discrete', scale: 10, transform: 'log10p1' } },
			{ $id: 'a', term, q: { mode: 'continuous', scale: 1 } },
			{ $id: 'a', term, q: { mode: 'continuous' } }
		])
		t.deepEqual(data.samples[1].a, { key: 100, value: 100 }, 'should not change a value without a continuous transform')
	}
	{
		const data = { samples: { 1: { sample: 1, a: { key: 1, value: 1 } } } }
		t.throws(
			() => transformContinuousValues(data, [{ $id: 'a', term, q: { mode: 'continuous', transform: 'xyz' } }]),
			/unknown tw.q.transform/,
			'should throw on an unknown transform'
		)
	}
	t.end()
})

tape('getData: a continuous numeric tw gets the values scaled or transformed by its q', async t => {
	await ensureOpenAuth()
	const tdb = await init('termdb.test.ts')
	server_init_db_queries(tdb.ds)
	const tw = q => ({
		$id: 'agedx',
		term: structuredClone(tdb.ds.cohort.termdb.q.termjsonByOneid('agedx')),
		q: { mode: 'continuous', ...q }
	})
	const raw = await getData({ terms: [tw()] }, tdb.ds)
	const scaled = await getData({ terms: [tw({ scale: 10 })] }, tdb.ds)
	const logged = await getData({ terms: [tw({ transform: 'log10p1' })] }, tdb.ds)
	t.notOk(raw.error || scaled.error || logged.error, 'no error')
	const sids = Object.keys(raw.samples)
	t.ok(sids.length > 0, 'should return samples')
	t.deepEqual(Object.keys(scaled.samples), sids, 'should return the same samples when scaled')
	// the test db has an agedx value below -1, which has no log
	const hasLog = sids.filter(sid => raw.samples[sid].agedx.value > -1)
	t.ok(hasLog.length < sids.length, 'the test data should have a value <= -1')
	t.deepEqual(Object.keys(logged.samples), hasLog, 'should drop the samples with a value <= -1 when transformed')
	const close = (a, b) => Math.abs(a - b) < 1e-9
	const wrong = sids.filter(sid => {
		const v = Number(raw.samples[sid].agedx.value)
		if (!close(scaled.samples[sid].agedx.value, v / 10)) return true
		return hasLog.includes(sid) && !close(logged.samples[sid].agedx.value, Math.log10(v + 1))
	})
	t.deepEqual(wrong, [], 'every value should be divided by q.scale, or be log10(value+1) for q.transform')
	t.end()
})

tape('getData: checkAccessToSampleData and the assayed samples of the term of a track', async t => {
	await ensureOpenAuth()
	const get = async sampleCount => {
		const values = {}
		for (let i = 1; i <= sampleCount; i++) values[i] = { key: 'r', values: [{ dt: 1, class: 'M' }] }
		const yesSamples = n => new Set(Array.from({ length: n }, (_, i) => i + 1))
		const ds = {
			queries: { snvindel: {} },
			sampleId2Type: new Map(),
			mayGetGeneVariantData: async tw => new Map([[tw.$id, values]]),
			assayAvailability: { byDt: { 1: { yesSamples: yesSamples(3) }, 4: { yesSamples: yesSamples(20) } } },
			cohort: {
				termdb: {
					q: { id2sampleRefs: () => ({ label: 'x' }) },
					sampleTypes: {},
					checkAccessToSampleData: {
						need: 'count',
						assess: (q, { count }) => ({ minSize: 10, canAccess: count >= 10 })
					}
				}
			}
		}
		const genes = [{ kind: 'coord', chr: 'chr1', start: 1, stop: 2 }]
		const term = { type: 'geneVariant', id: 'r', name: 'r', genes }
		const q = { type: 'values', forTrack: true, addAssayedSamples: true, dtLst: [1, 4] }
		return await getData({ terms: [{ $id: 'track', term, q }], __protected__: { ignoredTermIds: [] } }, ds)
	}
	for (const sampleCount of [0, 12]) {
		const data = await get(sampleCount)
		t.deepEqual(
			data.refs.byTermId.track.assays.map(a => a.dt),
			[4],
			`should only have the assayed samples that are allowed, with ${sampleCount} samples with a variant`
		)
		t.equal(Object.keys(data.samples).length, sampleCount, 'and all samples with a variant')
	}
	t.equal((await get(1)).code, 'ERR_MIN_SIZE', 'should reject the request when the samples with a variant are too few')
	t.end()
})

tape("getData: checkAccessToSampleData.need='count' checks the sample count of each term", async t => {
	await ensureOpenAuth()
	const tdb = await init('termdb.test.ts')
	server_init_db_queries(tdb.ds)
	const termdb = tdb.ds.cohort.termdb
	const termjson = id => structuredClone(termdb.q.termjsonByOneid(id))
	const terms = () => [
		{ $id: 'relapse_site', term: termjson('relapse_site'), q: { type: 'values' } },
		{ $id: 'diaggrp', term: termjson('diaggrp'), q: { type: 'values' } }
	]
	const saved = termdb.checkAccessToSampleData
	const calls = []
	try {
		termdb.checkAccessToSampleData = {
			need: 'count',
			assess: (q, data) => {
				calls.push(data)
				return { minSize: 1, canAccess: true }
			}
		}
		const data = await getData({ terms: terms() }, tdb.ds)
		t.notOk(data.error, 'should not return an error')
		const counts = ['relapse_site', 'diaggrp'].map(
			$id => Object.values(data.samples).filter(s => s[$id] && typeof s[$id] == 'object').length
		)
		t.notEqual(counts[0], counts[1], 'the test terms should have data on different numbers of samples')
		// the terms are not checked in a set order
		const byCount = (a, b) => a.count - b.count
		t.deepEqual(
			calls.sort(byCount),
			counts.map(count => ({ count })).sort(byCount),
			'should call assess() with only the sample count of each term'
		)

		// a minSize between the two counts rejects the term with fewer samples
		const minSize = Math.min(...counts) + 1
		termdb.checkAccessToSampleData = {
			need: 'count',
			assess: (q, data) => ({ minSize, canAccess: data.count >= minSize })
		}
		const data2 = await getData({ terms: terms() }, tdb.ds)
		t.equal(data2.code, 'ERR_MIN_SIZE', 'should reject the request when one term has fewer than minSize samples')
	} finally {
		termdb.checkAccessToSampleData = saved
	}
	t.end()
})
