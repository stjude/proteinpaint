import tape from 'tape'
import { DTCNV, DTFUSION, DTITD, DTSNVINDEL, DTSV, TermTypes } from '#types'
import { dtTerms, dtsnvindel, dtcnv, dtfusionrna, dtsv, dtitd } from '../common.js'
import {
	canQueryDtByRegion,
	dtTermTypes,
	equals,
	getDtQueryKey,
	getGvGeneKey,
	getGvQCacheKey,
	getGvQueryKey,
	getOriginLabel,
	getTermLabelSuffix,
	getTwSampleTypes,
	matchesGvQueryEntry,
	internGvQueryEntry,
	isSingleCellTerm,
	restoreGvQueryEntry,
	setGroupsetParentTerms,
	trimGvQForCache,
	setQuerySampleTypes,
	trimGvTermsForSave
} from '../terms.js'

/* test sections

dt term types are declared in TermTypes
dt terms are origin agnostic
trimGvTermsForSave()
setGroupsetParentTerms()
getGvGeneKey()
getGvQCacheKey()
trimGvQForCache()
query entry wire format: round trip
query entry wire format: values without an entry
matchesGvQueryEntry()
getDtQueryKey()
canQueryDtByRegion()
*/

// a filled-in geneVariant tw, reduced to the properties the trim reads
function getFilledGvTw() {
	const parentTerm = {
		type: 'geneVariant',
		id: 'TP53',
		name: 'TP53',
		genes: [{ kind: 'gene', id: 'TP53', gene: 'TP53', name: 'TP53', type: 'geneVariant' }]
	}
	const dtTerm = {
		id: 'snvindel_somatic',
		name: 'SNV/indel (somatic)',
		type: 'dtsnvindel',
		dt: DTSNVINDEL,
		origin: 'somatic',
		values: { M: { key: 'M', label: 'MISSENSE' } },
		parentTerm: structuredClone(parentTerm)
	}
	return {
		isAtomic: true,
		type: 'GvPredefinedGsTW',
		$id: 'TwBase_0',
		term: {
			...structuredClone(parentTerm),
			childTerms: [dtTerm],
			groupsetting: {
				disabled: false,
				lst: [
					{
						name: 'SNV/indel (somatic)',
						dt: DTSNVINDEL,
						origin: 'somatic',
						groups: [
							{
								name: 'TP53 SNV/indel Mutated (somatic)',
								type: 'filter',
								filter: {
									type: 'tvslst',
									in: true,
									join: '',
									lst: [{ type: 'tvs', tvs: { term: dtTerm, values: [] } }]
								}
							}
						]
					},
					{ name: 'CNV', dt: DTCNV }
				]
			}
		},
		q: {
			type: 'predefined-groupset',
			predefined_groupset_idx: 0,
			isAtomic: true,
			dtLst: [DTSNVINDEL],
			hiddenValues: {}
		}
	}
}

tape('\n', function (test) {
	test.comment('-***- terms specs -***-')
	test.end()
})

tape('dt term types are declared in TermTypes', t => {
	// TermTypes must list every dt term type at declaration, instead of being filled in at runtime from dtTerms[],
	// so that consumers importing TermTypes from '#types' see the same keys regardless of module load order
	t.deepEqual(
		[...dtTermTypes].sort(),
		[DTCNV, DTFUSION, DTITD, DTSNVINDEL, DTSV].sort(),
		'the dt term types in dtTerms[] match the DT* constants'
	)
	const termTypeValues = new Set(Object.values(TermTypes))
	for (const dtTermType of dtTermTypes) {
		t.ok(termTypeValues.has(dtTermType), `TermTypes has an entry for '${dtTermType}'`)
	}
	t.end()
})

tape('dt terms are origin agnostic', t => {
	t.equal(dtTerms.length, 5, 'declares one term per data type')
	t.deepEqual(
		dtTerms.map(term => term.id),
		['snvindel', 'cnv', 'fusion', 'sv', 'itd'],
		'declares only the base data type terms'
	)
	t.ok(
		dtTerms.every(term => !('origin' in term) && !('name_noOrigin' in term)),
		'does not carry origin annotations'
	)
	t.end()
})

tape('trimGvTermsForSave()', t => {
	const state = { plots: [{ chartType: 'summary', term: getFilledGvTw() }] }
	trimGvTermsForSave(state)
	const tw = state.plots[0].term

	t.equal(tw.term.childTerms, undefined, 'should remove term.childTerms[]')
	t.equal(tw.term.groupsetting, undefined, 'should remove term.groupsetting')
	t.deepEqual(
		tw.term.genes,
		[{ kind: 'gene', id: 'TP53', gene: 'TP53', name: 'TP53', type: 'geneVariant' }],
		'should keep term.genes[], which fill() cannot rebuild'
	)
	t.deepEqual(
		tw.q,
		{ type: 'predefined-groupset', predefined_groupset_idx: 0, isAtomic: true, dtLst: [DTSNVINDEL], hiddenValues: {} },
		'should not touch q, which carries the groupset selection'
	)
	t.equal(tw.$id, 'TwBase_0', 'should keep tw.$id')
	t.end()
})

tape('trimGvTermsForSave(): terms it must not trim', t => {
	// a custom groupset is user-authored and no fill() rebuilds it
	const customTw: any = getFilledGvTw()
	const dtTerm = customTw.term.childTerms[0]
	customTw.q = {
		type: 'custom-groupset',
		customset: {
			groups: [
				{
					name: 'my group',
					type: 'filter',
					filter: { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: dtTerm, values: [] } }] }
				}
			]
		}
	}
	// a tvs holds a term{} without a q{}, and its dt term needs the parentTerm that
	// get_dtTerm() reads in server/src/termdb.filter.js
	const filterTvs = { type: 'tvs', tvs: { term: structuredClone(dtTerm), values: [] } }
	const state = { plots: [{ chartType: 'summary', term: customTw }], termfilter: { filter: { lst: [filterTvs] } } }
	trimGvTermsForSave(state)

	t.ok(state.plots[0].term.q.customset.groups.length, 'should keep q.customset of a custom groupset')
	t.equal(
		state.plots[0].term.q.customset.groups[0].filter.lst[0].tvs.term.parentTerm,
		undefined,
		'should drop the parentTerm of a customset tvs term, which GvCustomGS.fill() re-attaches'
	)
	t.ok(state.termfilter.filter.lst[0].tvs.term.parentTerm, 'should keep the parentTerm of a filter tvs term')
	t.end()
})

tape('setGroupsetParentTerms()', t => {
	const tw: any = getFilledGvTw()
	// a customset built against another term, as a termsetting instance reused across
	// terms produces (see makeGroupUI() in client/termsetting/handlers/geneVariant.ts)
	const staleTerm = { type: 'geneVariant', id: 'KRAS', name: 'KRAS', genes: [{ kind: 'gene', gene: 'KRAS' }] }
	/* a snvindel tvs of a dataset with a maf filter nests a tvs of its own, over a maf term
	rather than a dt term. it is not part of the groupset structure and must be left alone,
	see getNonCnvGroupset() in client/tw/geneVariant.ts */
	const mafFilter = {
		type: 'tvslst',
		join: '',
		in: true,
		lst: [{ type: 'tvs', tvs: { term: { id: 'AD', type: 'float' }, ranges: [{ start: 0.6 }] } }]
	}
	const tvs1: any = { term: { type: 'dtsnvindel', dt: DTSNVINDEL, parentTerm: staleTerm }, values: [], mafFilter }
	const tvs2: any = { term: { type: 'dtcnv', dt: DTCNV }, values: [] }
	const customset = {
		groups: [
			{ name: 'g1', type: 'filter', filter: { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: tvs1 }] } },
			{
				name: 'g2',
				type: 'filter',
				filter: {
					type: 'tvslst',
					in: true,
					join: 'or',
					// a tvs nested in a sublist must be reached too
					lst: [{ type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: tvs2 }] }]
				}
			}
		]
	}
	setGroupsetParentTerms(customset, tw.term)

	t.equal(tvs1.term.parentTerm.name, 'TP53', 'should replace a parentTerm of another term')
	t.equal(tvs2.term.parentTerm.name, 'TP53', 'should attach a parentTerm to a tvs of a sublist')
	t.equal(tvs1.term.parentTerm.childTerms, undefined, 'should not nest childTerms[] in the parentTerm')
	t.equal(tvs1.term.parentTerm.groupsetting, undefined, 'should not nest groupsetting in the parentTerm')
	t.equal(tvs1.term.parentTerm, tvs2.term.parentTerm, 'should share one parentTerm across the tvs')
	t.notEqual(tvs1.term.parentTerm, tw.term, 'should attach a copy, not the term itself')
	t.equal(
		tvs1.mafFilter.lst[0].tvs.term.parentTerm,
		undefined,
		'should not reach the tvs of a maf filter nested in a tvs'
	)

	const notDt = {
		groups: [
			{
				name: 'g',
				type: 'filter',
				filter: {
					type: 'tvslst',
					in: true,
					join: '',
					lst: [{ type: 'tvs', tvs: { term: { id: 'sex', type: 'categorical' }, values: [] } }]
				}
			}
		]
	}
	t.throws(
		() => setGroupsetParentTerms(notDt, tw.term),
		/not a dt term/,
		'should throw on a groupset tvs that does not filter by dt'
	)
	t.end()
})

tape('trimGvTermsForSave(): leaves other term types alone', t => {
	const state = {
		plots: [
			{ term: { term: { id: 'sex', type: 'categorical', values: { 1: { label: 'M' } } }, q: { type: 'values' } } }
		]
	}
	const copy = structuredClone(state)
	trimGvTermsForSave(state)
	t.deepEqual(state, copy, 'should not modify a non-geneVariant tw')
	t.end()
})

tape('equals(): ligandReceptor terms', t => {
	const lr = { type: TermTypes.LIGAND_RECEPTOR, source: 'B', target: 'M', featureType: 'pathway', feature: 'MIF' }
	t.ok(equals(lr, { ...lr, name: 'another name' }), 'the same pair of groups and feature are the same term')
	t.notOk(equals(lr, { ...lr, source: 'M', target: 'B' }), 'the two directions of a pair are different terms')
	t.notOk(equals(lr, { ...lr, feature: 'CD99' }), 'different features of a pair are different terms')
	t.notOk(
		equals(lr, { ...lr, featureType: 'interaction' }),
		'a pathway and an interaction of the same name are different terms'
	)
	t.end()
})

tape('equals(): junction terms', t => {
	const j = { type: TermTypes.JUNCTION, chr: 'chr1', start: 100, stop: 200, strand: '+' }
	t.ok(equals(j, { ...j }), 'the read counts of a junction are the same term')
	t.notOk(equals(j, { ...j, measure: 'IR' }), 'the read count and the IR ratio of a junction are different terms')
	t.ok(equals({ ...j, measure: 'IR' }, { ...j, measure: 'IR' }), 'the IR ratios of a junction are the same term')
	t.notOk(equals(j, { ...j, stop: 300 }), 'junctions of different ends are different terms')
	t.end()
})

tape('getGvGeneKey()', t => {
	const gene = (name: string) => ({ kind: 'gene', id: name, gene: name, name, type: 'geneVariant' })
	t.equal(getGvGeneKey({ type: 'geneVariant', genes: [gene('BCR')] }), 'BCR', 'keys a single gene by its symbol')
	t.equal(
		getGvGeneKey({ type: 'geneVariant', genes: [gene('BCR'), gene('ABL1')] }),
		getGvGeneKey({ type: 'geneVariant', genes: [gene('ABL1'), gene('BCR')] }),
		'keys the same genes picked in a different order alike'
	)
	t.notEqual(
		getGvGeneKey({ type: 'geneVariant', id: 'myset', name: 'myset', genes: [gene('BCR')] }),
		getGvGeneKey({ type: 'geneVariant', id: 'myset', name: 'myset', genes: [gene('BCR'), gene('ABL1')] }),
		'keys two gene sets of the same user-typed name apart, since the key is not the name'
	)
	t.equal(
		getGvGeneKey({ type: 'geneVariant', name: 'BCR', gene: 'BCR' }),
		'BCR',
		'keys a legacy term that describes its gene at the top level'
	)
	t.equal(
		getGvGeneKey({
			type: 'geneVariant',
			genes: [{ kind: 'gene', gene: 'BCR', name: 'BCR', chr: 'chr22', start: 1, stop: 2 }]
		}),
		'BCR',
		'keys a gene entry by symbol even once coordinates are annotated onto it'
	)
	t.equal(
		getGvGeneKey({
			type: 'geneVariant',
			genes: [{ kind: 'coord', chr: 'chr1', start: 100, stop: 200, name: 'chr1:101-200' }]
		}),
		'chr1:101-200',
		'keys a coord entry by its coordinate string'
	)
	/* fill() only auto-names a coord entry that has no name, so a supplied label must not be
	what a coord entry keys by */
	t.equal(
		getGvGeneKey({
			type: 'geneVariant',
			genes: [{ kind: 'coord', chr: 'chr1', start: 100, stop: 200, name: 'my region' }]
		}),
		'chr1:101-200',
		'keys a named coord entry by its region, not its name'
	)
	t.notEqual(
		getGvGeneKey({
			type: 'geneVariant',
			genes: [{ kind: 'coord', chr: 'chr1', start: 100, stop: 200, name: 'my region' }]
		}),
		getGvGeneKey({
			type: 'geneVariant',
			genes: [{ kind: 'coord', chr: 'chr9', start: 500, stop: 600, name: 'my region' }]
		}),
		'keys two different regions sharing a label apart, so neither is offered the other setting'
	)
	t.equal(
		getGvGeneKey({ type: 'geneVariant', genes: [{ chr: 'chr1', start: 100, stop: 200 }] }),
		'chr1:101-200',
		'keys a coord entry that predates term.kind, inferring the kind as fill() does'
	)
	t.equal(getGvGeneKey({ type: 'geneVariant', genes: [{ kind: 'gene' }] }), '', 'returns no key for an unnamed entry')
	t.equal(
		getGvGeneKey({ type: 'geneVariant', genes: [gene('BCR'), { kind: 'gene' }] }),
		'',
		'returns no key rather than a partial one that another term could share'
	)
	t.end()
})

tape('getGvQCacheKey()', t => {
	const gene = (name: string) => ({ kind: 'gene', id: name, gene: name, name, type: 'geneVariant' })
	const cache = {}
	/* gene names a url or an embedder can supply. Kept out of the namespace of the plain
	object the cache is, so that a read finds nothing rather than an inherited property, and
	so that a saved session carries no key that copyMerge() would resolve to Object.prototype
	when it is reopened, see the round trip test in client/mass/test/store.integration.spec.ts */
	for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '0']) {
		const key = getGvQCacheKey({ type: 'geneVariant', genes: [gene(name)] })
		t.equal(key, `gv:${name}`, `prefixes the key of a gene named '${name}'`)
		t.equal(key in cache, false, `does not name an inherited property for a gene named '${name}'`)
	}
	t.equal(
		getGvQCacheKey({ type: 'geneVariant', genes: [gene('BCR'), gene('ABL1')] }),
		'gv:ABL1,BCR',
		'prefixes the whole key of a multi-gene term once'
	)
	t.equal(
		getGvQCacheKey({ type: 'geneVariant', genes: [{ chr: 'chr1', start: 100, stop: 200 }] }),
		'gv:chr1:101-200',
		'prefixes the key of a coord entry'
	)
	t.equal(
		getGvQCacheKey({ type: 'geneVariant', genes: [{ kind: 'gene' }] }),
		'',
		'returns no key, not a bare prefix, for a term that cannot be keyed'
	)
	t.end()
})

tape('trimGvQForCache()', t => {
	const tw = getFilledGvTw()
	const dtTerm = structuredClone(tw.term.childTerms[0])
	dtTerm.mnames = ['G12D']
	const q = {
		type: 'custom-groupset',
		isAtomic: true,
		dtLst: [DTSNVINDEL],
		hiddenValues: { x: 1 },
		customset: {
			groups: [
				{
					name: 'BCR-ABL1 fusion',
					type: 'filter',
					filter: { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: dtTerm, values: [] } }] }
				}
			]
		}
	}
	const original = structuredClone(q)
	const trimmed = trimGvQForCache(q)

	t.deepEqual(q, original, 'does not modify the q it is given')
	t.equal('isAtomic' in trimmed, false, 'drops isAtomic')
	t.equal('hiddenValues' in trimmed, false, 'drops hiddenValues, which set_hiddenvalues() refills')
	t.equal('dtLst' in trimmed, false, 'drops dtLst, which fill() always re-derives from the groups')
	const trimmedTvsTerm = trimmed.customset.groups[0].filter.lst[0].tvs.term
	t.equal('mnames' in trimmedTvsTerm, false, 'drops the mname tally of a customset tvs')
	t.equal('parentTerm' in trimmedTvsTerm, false, 'drops the parent term of a customset tvs')
	t.equal(trimmed.customset.groups[0].name, 'BCR-ABL1 fusion', 'keeps the user-authored groups')
	t.end()
})

/* The geneVariant query entry is stripped from every value on the way out of
termdb.get_matrix.js and put back on the way in by TermdbVocab.js. The two halves are
exercised together here, over a term holding BOTH gene and coordinate entries, which is
what distinguishes the format from the single-gene-per-term keying it replaced. */

// values of a term over KRAS, NRAS and a region, as mayGetGeneVariantData() emits them
function getMixedValues() {
	const kras = { chr: 'chr12', start: 25205245, stop: 25250928 }
	const nras = { chr: 'chr1', start: 114704468, stop: 114716770 }
	const tal1 = { chr: 'chr1', start: 47213990, stop: 47318918 }
	return [
		{ dt: DTSNVINDEL, class: 'M', mname: 'G12D', gene: 'KRAS', region: { ...kras } },
		{ dt: DTCNV, class: 'CNV_loss', value: -0.4, start: 25200000, stop: 25260000, gene: 'KRAS', region: { ...kras } },
		{ dt: DTSNVINDEL, class: 'M', mname: 'G12D', gene: 'NRAS', region: { ...nras } },
		// a coord entry has no gene at all, which is the case the old keying could not carry
		{ dt: DTCNV, class: 'CNV_loss', value: -0.6, start: 47220000, stop: 47230000, region: { ...tal1 } },
		{ dt: DTSNVINDEL, class: 'insertion', region: { ...tal1 } },
		// a second value of an entry already seen must reuse its index, not add one
		{ dt: DTSNVINDEL, class: 'M', mname: 'G12V', gene: 'KRAS', region: { ...kras } }
	]
}

tape('query entry wire format: round trip', t => {
	const original = getMixedValues()
	const values = structuredClone(original)

	// --- server half, as termdb.get_matrix.js applies it
	const queries: any[] = []
	const idxByKey = new Map()
	const interned = values.map(v => internGvQueryEntry(v, queries, idxByKey))

	t.ok(interned.every(Boolean), 'should intern every value that records a query entry')
	t.deepEqual(
		queries,
		[
			{ gene: 'KRAS', region: { chr: 'chr12', start: 25205245, stop: 25250928 } },
			{ gene: 'NRAS', region: { chr: 'chr1', start: 114704468, stop: 114716770 } },
			{ region: { chr: 'chr1', start: 47213990, stop: 47318918 } }
		],
		'should collect one entry per distinct gene or region, in first-seen order'
	)
	t.deepEqual(
		values.map(v => v.$q),
		// KRAS, KRAS, NRAS, region, region, KRAS
		[0, 0, 1, 2, 2, 0],
		'should index each value to its own entry, reusing an index already seen'
	)
	t.ok(
		values.every(v => !('gene' in v) && !('region' in v)),
		'should strip the query entry from every value'
	)

	// --- client half, as TermdbVocab.js applies it
	const restored = values.map(v => restoreGvQueryEntry(v, queries))
	t.ok(restored.every(Boolean), 'should restore every interned value')
	t.ok(
		values.every(v => !('$q' in v)),
		'should leave no index behind'
	)
	t.deepEqual(values, original, 'should round trip to exactly the values the server produced')

	// the region objects are shared with queries[] after a restore, so a term over one
	// region no longer pays for a copy per value
	t.equal(values[3].region, values[4].region, 'values of one entry should share its region object')
	t.end()
})

tape('query entry wire format: values without an entry', t => {
	// a non-geneVariant term's values record no query entry and must pass through untouched
	const values: any[] = [
		{ key: 'F', value: 1 },
		{ key: 'M', value: 2 }
	]
	const before = structuredClone(values)
	const queries: any[] = []
	const idxByKey = new Map()

	t.equal(values.map(v => internGvQueryEntry(v, queries, idxByKey)).filter(Boolean).length, 0, 'should intern nothing')
	t.equal(queries.length, 0, 'should not create a queries[] entry')
	t.deepEqual(values, before, 'should leave the values untouched')

	t.equal(restoreGvQueryEntry(values[0], queries), false, 'should restore nothing')
	t.equal(restoreGvQueryEntry({ $q: 0 }, undefined), false, 'should restore nothing without queries[]')
	t.equal(getGvQueryKey({}), '', 'a value with no entry has no key')
	t.end()
})

tape('matchesGvQueryEntry()', t => {
	const kras = { gene: 'KRAS', region: { chr: 'chr12', start: 25205245, stop: 25250928 } }
	const nras = { gene: 'NRAS', region: { chr: 'chr1', start: 114704468, stop: 114716770 } }
	const tal1 = { region: { chr: 'chr1', start: 47213990, stop: 47318918 } }
	const lmo2 = { region: { chr: 'chr11', start: 33859000, stop: 33913000 } }

	// an entry naming neither is unscoped, which is what a single-entry term emits
	t.equal(matchesGvQueryEntry({}, kras), true, 'an unscoped entry matches a gene value')
	t.equal(matchesGvQueryEntry({}, tal1), true, 'an unscoped entry matches a region value')

	// a gene entry, as a gene-set term emits
	t.equal(matchesGvQueryEntry({ gene: 'KRAS' }, kras), true, 'a gene entry matches its gene')
	t.equal(matchesGvQueryEntry({ gene: 'KRAS' }, nras), false, 'a gene entry does not match another gene')
	t.equal(matchesGvQueryEntry({ gene: 'KRAS' }, tal1), false, 'a gene entry does not match a region value')

	/* a region entry, as a term over several queried regions emits. Before .gene stopped
	holding a coordinate string this had no equivalent, so such an entry matched everywhere */
	t.equal(matchesGvQueryEntry({ region: tal1.region }, tal1), true, 'a region entry matches its region')
	t.equal(matchesGvQueryEntry({ region: tal1.region }, lmo2), false, 'a region entry does not match another region')
	t.equal(
		matchesGvQueryEntry({ region: kras.region }, kras),
		true,
		'a region entry matches on the region even when the value also has a gene'
	)
	t.equal(
		matchesGvQueryEntry({ region: { chr: 'chr1', start: 47213990, stop: 47318918 } }, tal1),
		true,
		'a region entry is compared by value, not by identity'
	)
	t.end()
})

tape('isSingleCellTerm() should throw for an invalid term object', t => {
	t.throws(
		() => isSingleCellTerm(TermTypes.SINGLECELL_CELLTYPE),
		/Term is not an object/,
		'Should throw when term is not an object'
	)
	t.end()
})

tape('isSingleCellTerm() should return false if no term provided', t => {
	t.equal(isSingleCellTerm(null), false, 'Should return false when term is null')
	t.equal(isSingleCellTerm(undefined), false, 'Should return false when term is undefined')
	t.end()
})

tape('isSingleCellTerm() should return correct boolean based on term.type', t => {
	/** False for non-single cell terms */
	t.equal(isSingleCellTerm({ type: TermTypes.CATEGORICAL }), false, 'Should return false for a categorical term')
	t.equal(isSingleCellTerm({ type: TermTypes.SNP }), false, 'Should return false for a SNP term')
	/** Pseudobulk is specifically excluded from singleCellTerm list
	 * despite arising from single cell data. See note in the terms.ts file */
	t.equal(isSingleCellTerm({ type: TermTypes.PSEUDOBULK }), false, 'Should return false for a PSEUDOBULK term')

	/** True for single cell terms */
	t.equal(
		isSingleCellTerm({ type: TermTypes.SINGLECELL_CELLTYPE }),
		true,
		'Should return true for a SINGLECELL_CELLTYPE term'
	)
	t.equal(
		isSingleCellTerm({ type: TermTypes.SINGLECELL_GENE_EXPRESSION }),
		true,
		'Should return true for a SINGLECELL_GENE_EXPRESSION term'
	)
	t.equal(
		isSingleCellTerm({ type: TermTypes.SINGLECELL_NUMERIC_VALUE }),
		true,
		'Should return true for a SINGLECELL_NUMERIC_VALUE term'
	)
	t.end()
})

tape('getOriginLabel()', t => {
	const byOrigin = { germline: { label: 'Inherited' }, somatic: { label: 'Tumor acquired' } }

	t.equal(getOriginLabel(['germline'], byOrigin), 'Inherited', "Should use the dataset's label for the origin")
	t.equal(
		getOriginLabel(['germline', 'somatic'], byOrigin),
		'',
		'Should be empty when every origin of the data type is selected'
	)
	t.equal(getOriginLabel([], byOrigin), '', 'Should be empty when no origin is selected')
	t.equal(getOriginLabel(undefined, byOrigin), '', 'Should be empty when there are no origins to name')
	t.equal(getOriginLabel(['germline'], undefined), '', 'Should be empty for a data type that is not split by origin')
	t.equal(
		getOriginLabel(['germline'], { germline: {}, somatic: {} }),
		'germline',
		'Should fall back to the origin key when the dataset gives no label'
	)
	t.equal(
		getOriginLabel(['germline', 'somatic'], { germline: {}, somatic: {}, relapse: {} }),
		'germline, somatic',
		'Should join a multi-origin subset'
	)
	t.end()
})

tape('getTermLabelSuffix()', t => {
	t.equal(
		getTermLabelSuffix({ sampleTypeLabel: 'Normals' }, { originLabel: 'Inherited' }),
		' (Inherited, Normals)',
		'Should list the origin before the sample type'
	)
	t.equal(getTermLabelSuffix({}, { originLabel: 'Inherited' }), ' (Inherited)', 'Should use the origin label alone')
	t.equal(
		getTermLabelSuffix({ sampleTypeLabel: 'Normals' }, {}),
		' (Normals)',
		'Should use the sample type label alone'
	)
	t.equal(getTermLabelSuffix({}, {}), '', 'Should be empty when there is nothing to qualify')
	// any term with sample types, e.g. geneExpression, dnaMethylation and junction, has no q to pass
	t.equal(getTermLabelSuffix({ sampleTypeLabel: 'Relapses' }), ' (Relapses)', 'Should take the term alone')
	// '' is what both labels use for "every option selected", so it must not render as "()"
	t.equal(
		getTermLabelSuffix({ sampleTypeLabel: '' }, { originLabel: '' }),
		'',
		'Should skip the empty label both selectors use for a full selection'
	)
	t.equal(
		getTermLabelSuffix({ sampleTypeLabel: 'Normals' }, { originLabel: '' }),
		' (Normals)',
		'Should skip only the empty label'
	)
	// a custom groupset has no q.originLabel; its tvs name their own origins
	t.equal(
		getTermLabelSuffix({ sampleTypeLabel: 'Normals' }, { type: 'custom-groupset' }),
		' (Normals)',
		'Should tolerate a q that carries no origin label'
	)
	t.end()
})

tape('getTwSampleTypes(): missing term', t => {
	for (const tw of [undefined, null, {}, { term: undefined }, { term: null }]) {
		t.deepEqual(getTwSampleTypes(tw, undefined), {}, 'Should return no sample types without a term')
	}
	t.end()
})

tape('getTwSampleTypes(): user-defined sample types', t => {
	for (const sampleTypes of [[1, 2], []]) {
		const term = {
			id: 'term',
			type: 'dtsnvindel',
			sampleTypes,
			sampleTypeLabel: 'Custom label',
			parentTerm: { sampleTypes: [3] }
		}
		const ds = { cohort: { termdb: { term2SampleType: new Map([['term', 4]]) } } }

		t.deepEqual(getTwSampleTypes({ term }, ds), { sampleTypes }, 'Should prioritize user-defined sample types')
		t.equal(term.sampleTypeLabel, 'Custom label', 'Should preserve the user-defined label')
	}
	t.end()
})

tape('getTwSampleTypes(): parent sample types', t => {
	for (const type of dtTermTypes) {
		for (const sampleTypes of [[1, 2], []]) {
			const term = { id: 'term', type, parentTerm: { sampleTypes }, sampleTypeLabel: 'Parent label' }
			const ds = { cohort: { termdb: { term2SampleType: new Map([['term', 3]]) } } }

			t.deepEqual(getTwSampleTypes({ term }, ds), { sampleTypes }, `Should prioritize parent sample types for ${type}`)
			t.equal(term.sampleTypeLabel, 'Parent label', 'Should preserve the label when using parent sample types')
		}
	}
	t.end()
})

tape('getTwSampleTypes(): dataset mappings', t => {
	for (const sampleType of [0, 2]) {
		const ds = { cohort: { termdb: { term2SampleType: new Map([['term', sampleType]]) } } }
		for (const term of [
			{ id: 'term', type: 'geneExpression', parentTerm: { sampleTypes: [3] }, sampleTypeLabel: 'Mapped label' },
			{ id: 'term', type: 'dtsnvindel', parentTerm: {}, sampleTypeLabel: 'Mapped label' },
			{ id: 'term', type: 'samplelst', values: {}, sampleTypeLabel: 'Mapped label' }
		]) {
			t.deepEqual(
				getTwSampleTypes({ term }, ds),
				{ sampleTypes: [sampleType] },
				`Should use the dataset mapping for ${term.type}`
			)
			t.equal(term.sampleTypeLabel, 'Mapped label', 'Should preserve the label when using a dataset mapping')
		}
	}
	for (const childSampleTypes of [[2, 3], []]) {
		const term = { id: 'term', type: 'geneExpression' }
		const ds = {
			cohort: { termdb: { term2SampleType: new Map([['term', { sampleType: 0, childSampleTypes }]]) } }
		}
		t.deepEqual(
			getTwSampleTypes({ term }, ds),
			{ sampleTypes: [0], childSampleTypes },
			'Should return both the mapped sample type and its child sample types'
		)
	}
	for (const sampleType of [undefined, null, false, '', '2', 1.5, NaN]) {
		const ds = { cohort: { termdb: { term2SampleType: new Map([['term', sampleType]]) } } }
		t.deepEqual(
			getTwSampleTypes({ term: { id: 'term' } }, ds),
			{},
			`Should return no sample types for invalid mapping ${String(sampleType)}`
		)
	}
	t.end()
})

tape('getTwSampleTypes(): invalid object mappings', t => {
	for (const sampleType of [{}, { sampleType: '1' }, { sampleType: 1.5 }, []]) {
		const ds = { cohort: { termdb: { term2SampleType: new Map([['term', sampleType]]) } } }
		t.throws(
			() => getTwSampleTypes({ term: { id: 'term' } }, ds),
			/sampleType\.sampleType is non-numeric/,
			'Should reject a missing or non-integer sample type'
		)
	}
	for (const childSampleTypes of [undefined, null, '2', {}]) {
		const ds = {
			cohort: { termdb: { term2SampleType: new Map([['term', { sampleType: 1, childSampleTypes }]]) } }
		}
		t.throws(
			() => getTwSampleTypes({ term: { id: 'term' } }, ds),
			/sampleType\.childSampleTypes is not array/,
			'Should reject missing or non-array child sample types'
		)
	}
	t.end()
})

tape('getTwSampleTypes(): sample lists', t => {
	for (const [sampleId, mappedId] of [
		[123, 123],
		['123', 123],
		['sample-a', 'sample-a'],
		['0', '0']
	]) {
		for (const sampleType of [0, 2, undefined, null, '2', 1.5]) {
			const term = {
				id: 'term',
				type: 'samplelst',
				values: {
					first: { list: [{ sampleId }, { sampleId: 'ignored' }] },
					second: { list: [{ sampleId: 'ignored' }] }
				},
				sampleTypeLabel: 'List label'
			}
			const ds = {
				cohort: { termdb: { term2SampleType: new Map() } },
				sampleId2Type: new Map([
					[mappedId, sampleType],
					['ignored', 3]
				])
			}

			t.deepEqual(
				getTwSampleTypes({ term }, ds),
				Number.isInteger(sampleType) ? { sampleTypes: [sampleType] } : {},
				`Should resolve the first sample ID ${JSON.stringify(sampleId)} with mapping ${String(sampleType)}`
			)
			t.equal(term.sampleTypeLabel, 'List label', 'Should preserve the label when resolving a sample ID')
		}
	}
	const ds = { cohort: { termdb: { term2SampleType: new Map() } }, sampleId2Type: new Map([['sample-b', 4]]) }
	for (const first of [{ list: [] }, { list: [{}] }, {}, null]) {
		const term = { type: 'samplelst', values: { first, second: { list: [{ sampleId: 'sample-b' }] } } }
		t.deepEqual(
			getTwSampleTypes({ term }, ds),
			{ sampleTypes: [4] },
			`Should resolve the first sample of a later group when the first group is ${JSON.stringify(first)}`
		)
	}
	t.end()
})

tape('getTwSampleTypes(): defaults', t => {
	const term = { id: 'term', type: 'geneExpression', sampleTypeLabel: 'Custom label' }
	const ds = {
		cohort: {
			termdb: {
				sampleTypes: {
					0: { parent_id: null },
					1: { parent_id: 0 },
					2: { parent_id: 1 },
					3: {},
					4: { parent_id: '0' },
					5: { parent_id: 0 }
				},
				term2SampleType: new Map()
			}
		}
	}

	t.deepEqual(
		getTwSampleTypes({ term }, ds),
		{ sampleTypes: [2, 5] },
		'Should default to the leaf sample types, without the root or an intermediate type'
	)
	t.equal(term.sampleTypeLabel, '', 'Should clear the sample type label when using defaults')
	const dtTerm = { type: 'dtsnvindel', parentTerm: {}, sampleTypeLabel: 'Custom label' }
	t.deepEqual(
		getTwSampleTypes({ term: dtTerm }, ds),
		{ sampleTypes: [2, 5] },
		'Should use defaults when a data-type term has no parent sample types or dataset mapping'
	)
	t.equal(dtTerm.sampleTypeLabel, '', 'Should clear the data-type term label when using defaults')
	for (const list of [[], [{}], [{ sampleId: null }], [{ sampleId: '' }], [{ sampleId: 0 }]]) {
		const sampleTerm = { type: 'samplelst', values: { group: { list } }, sampleTypeLabel: 'List label' }
		t.deepEqual(
			getTwSampleTypes({ term: sampleTerm }, ds),
			{ sampleTypes: [2, 5] },
			'Should use defaults when the sample list has no truthy first sample ID'
		)
		t.equal(sampleTerm.sampleTypeLabel, '', 'Should clear the sample list label when using defaults')
	}
	const emptyDs = { cohort: { termdb: { sampleTypes: {}, term2SampleType: new Map() } } }
	t.deepEqual(getTwSampleTypes({ term }, emptyDs), { sampleTypes: [] }, 'Should support no default sample types')
	t.end()
})

tape('getTwSampleTypes(): sample types of the data of a term', t => {
	const termdb = {
		sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 1 }, 4: { parent_id: 1 } },
		term2SampleType: new Map()
	}
	const pseudobulk = {
		sampleTypes: [2, 3],
		geneExpression: {
			cellType: {
				categories: { T: { sampleTypes: [3] }, B: { sampleTypes: [2, 3] }, NK: { sampleTypes: [] }, M: {} }
			}
		}
	}
	const ds = {
		cohort: { termdb },
		queries: {
			geneExpression: { sampleTypes: [2] },
			isoformExpression: { sampleTypes: [3] },
			ssGSEA: { sampleTypes: [2, 3] },
			dnaMethylation: { sampleTypes: [4] },
			junction: { sampleTypes: [2, 4] },
			metaboliteIntensity: {},
			singleCell: { LR: { sampleTypes: [3] }, pseudobulk }
		}
	}
	const pseudobulkTerm = { type: 'pseudobulk', assay: 'geneExpression', memberId: 'cellType' }
	const cases: [string, any, number[]][] = [
		['a geneExpression term', { type: 'geneExpression', gene: 'TP53' }, [2]],
		['an isoformExpression term', { type: 'isoformExpression', isoform: 'ENST1' }, [3]],
		['an ssGSEA term', { type: 'ssGSEA', id: 'HALLMARK' }, [2, 3]],
		['a dnaMethylation term', { type: 'dnaMethylation' }, [4]],
		['a junction term', { type: 'junction' }, [2, 4]],
		['a ligandReceptor term', { type: 'ligandReceptor' }, [3]],
		['a pseudobulk term, by its category', { ...pseudobulkTerm, category: 'T', gene: 'TP53' }, [3]],
		['a pseudobulk term without a gene, by its id', { ...pseudobulkTerm, id: 'B' }, [2, 3]],
		['a pseudobulk term of a category that lists none', { ...pseudobulkTerm, category: 'NK' }, [2, 3]],
		['a pseudobulk term of a category without sample types', { ...pseudobulkTerm, category: 'M' }, [2, 3]],
		['a pseudobulk term of an unknown category', { ...pseudobulkTerm, category: 'X' }, [2, 3]]
	]
	for (const [label, term, sampleTypes] of cases) {
		term.sampleTypeLabel = 'Custom label'
		t.deepEqual(getTwSampleTypes({ term }, ds), { sampleTypes }, `Should use the sample types of the data of ${label}`)
		t.equal(term.sampleTypeLabel, '', `Should clear the sample type label of ${label}`)
	}

	t.deepEqual(
		getTwSampleTypes({ term: { type: 'metaboliteIntensity' } }, ds),
		{ sampleTypes: [2, 3, 4] },
		'Should use the defaults for a term whose query lists no sample types'
	)
	t.deepEqual(
		getTwSampleTypes({ term: { type: 'geneExpression' } }, { cohort: { termdb }, queries: {} }),
		{ sampleTypes: [2, 3, 4] },
		'Should use the defaults for a term whose query the dataset does not have'
	)
	t.deepEqual(
		getTwSampleTypes(
			{ term: { type: 'geneExpression' } },
			{ cohort: { termdb }, queries: { geneExpression: { sampleTypes: [] } } }
		),
		{ sampleTypes: [2, 3, 4] },
		'Should use the defaults for a term whose query has no sample types'
	)
	t.deepEqual(
		getTwSampleTypes({ term: { id: 'dx', type: 'categorical' } }, ds),
		{ sampleTypes: [2, 3, 4] },
		'Should use the defaults for a term type without a query'
	)

	const mapped = { cohort: { termdb: { ...termdb, term2SampleType: new Map([['HALLMARK', 1]]) } }, queries: ds.queries }
	t.deepEqual(
		getTwSampleTypes({ term: { type: 'ssGSEA', id: 'HALLMARK' } }, mapped),
		{ sampleTypes: [1] },
		'Should prioritize a dataset mapping over the sample types of the data'
	)
	t.end()
})

tape('getTwSampleTypes(): user-defined sample types and the sample types of the data', t => {
	const termdb = {
		sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 1 } },
		term2SampleType: new Map()
	}
	const categories = { T: { sampleTypes: [3] } }
	const ds = {
		cohort: { termdb },
		queries: {
			geneExpression: { sampleTypes: [2, 3] },
			singleCell: { pseudobulk: { sampleTypes: [2, 3], geneExpression: { cellType: { categories } } } }
		}
	}
	const get = (term: any) => {
		const label = (term.sampleTypeLabel = 'Custom label')
		const result = getTwSampleTypes({ term }, ds)
		t.equal(term.sampleTypeLabel, label, 'Should preserve the user-defined label')
		return result
	}
	t.deepEqual(
		get({ type: 'geneExpression', sampleTypes: [2] }),
		{ sampleTypes: [2] },
		'Should keep user-defined sample types that the data have'
	)
	t.deepEqual(
		get({ type: 'geneExpression', sampleTypes: ['3', 1] }),
		{ sampleTypes: ['3'] },
		'Should leave out a user-defined sample type that the data do not have'
	)
	t.deepEqual(
		get({ type: 'pseudobulk', assay: 'geneExpression', memberId: 'cellType', category: 'T', sampleTypes: [2, 3] }),
		{ sampleTypes: [3] },
		'Should leave out a sample type that only another pseudobulk category has'
	)
	t.deepEqual(
		get({ type: 'geneExpression', sampleTypes: [1] }),
		{ sampleTypes: [1] },
		'Should keep user-defined sample types when the data have none of them'
	)
	t.deepEqual(
		get({ type: 'ssGSEA', sampleTypes: [1, 2] }),
		{ sampleTypes: [1, 2] },
		'Should keep user-defined sample types when the query lists no sample types'
	)
	t.end()
})

tape('setQuerySampleTypes()', t => {
	const q: any = {}
	setQuerySampleTypes(q, [1, 2, 3], {
		sampleId2Type: new Map([
			[1, 2],
			[2, 3]
		]),
		cohort: { termdb: {} }
	})
	t.deepEqual(q.sampleTypes, [2, 3], 'Should list the sample types of the samples, skipping a sample without one')

	// a dataset without a termdb, e.g. one serving only a custom junction track, must still load
	const q2: any = {}
	setQuerySampleTypes(q2, [1, 2], {})
	t.deepEqual(q2.sampleTypes, [], 'Should offer no sample types for a dataset without sample types')
	t.end()
})

tape('getDtQueryKey()', t => {
	t.equal(getDtQueryKey(dtsnvindel), 'snvindel', 'snvindel is queried by snvindel')
	t.equal(getDtQueryKey(dtcnv), 'cnv', 'cnv is queried by cnv')
	t.equal(getDtQueryKey(dtfusionrna), 'svfusion', 'fusion is queried by svfusion')
	t.equal(getDtQueryKey(dtsv), 'svfusion', 'sv is queried by svfusion')
	t.equal(getDtQueryKey(dtitd), 'itd', 'itd is queried by itd')
	t.equal(getDtQueryKey(-1), undefined, 'an unknown dt has no query')
	t.end()
})

tape('canQueryDtByRegion()', t => {
	// gdc-like termdbConfig.queries{}: snvindel takes a region, while gene-level cnv does not
	const queries = { snvindel: { methods: ['gene', 'coord'] }, cnv: { methods: ['gene'] }, svfusion: {} }
	t.equal(canQueryDtByRegion(queries, dtsnvindel), true, 'a query listing coord takes a region')
	t.equal(canQueryDtByRegion(queries, dtcnv), false, 'a query listing only gene takes no region')
	t.equal(canQueryDtByRegion(queries, dtsv), false, 'a query listing no methods takes no region')
	t.equal(canQueryDtByRegion(queries, dtitd), false, 'a dt without a query takes no region')
	t.equal(canQueryDtByRegion(undefined, dtsnvindel), false, 'tolerates missing queries')
	t.end()
})
