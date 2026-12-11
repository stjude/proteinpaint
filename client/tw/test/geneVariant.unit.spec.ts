import tape from 'tape'
import {
	GvBase,
	getGvQLabel,
	getValuesSampleTypes,
	getPredefinedGsSampleTypes,
	getCustomGsSampleTypes,
	isCustomizedGvQ,
	isGvRegionTerm,
	canQueryGvTermDt,
	canQueryGvGroupset
} from '../geneVariant.ts'
import { dtsnvindel, dtcnv, dtfusionrna, dtTerms } from '#shared/common.js'

/* test sections

isCustomizedGvQ()
getGvQLabel()
isGvRegionTerm()
canQueryGvTermDt()
canQueryGvGroupset()
getValuesSampleTypes()
getPredefinedGsSampleTypes()
getCustomGsSampleTypes()
GvBase.fill(): sample types
GvBase.fill(): sample types of a custom groupset
GvBase.fill(): sample types after a change of q
*/

const geneTerm = { type: 'geneVariant', genes: [{ kind: 'gene', gene: 'TP53' }] }
const regionTerm = { type: 'geneVariant', genes: [{ kind: 'coord', chr: 'chr17', start: 7661778, stop: 7687538 }] }
// gdc-like: snvindel takes a region, while gene-level cnv does not, see getGvQueryMethods() in the server
const gdcLikeVocabApi = {
	termdbConfig: { queries: { snvindel: { methods: ['gene', 'coord'] }, cnv: { methods: ['gene'] } } }
}

function getCustomGsQ(...groupNames: string[]) {
	return {
		type: 'custom-groupset',
		customset: { groups: groupNames.map(name => ({ name, type: 'filter', filter: {} })) }
	}
}

tape('\n', function (test) {
	test.comment('-***- tw/geneVariant helpers -***-')
	test.end()
})

tape('isCustomizedGvQ()', t => {
	t.equal(isCustomizedGvQ(getCustomGsQ('BCR-ABL1 fusion', 'Others')), true, 'a custom groupset is a user setting')
	t.equal(
		isCustomizedGvQ({ type: 'custom-groupset', customset: { groups: [] } }),
		false,
		'a custom groupset with no groups is not'
	)
	t.equal(
		isCustomizedGvQ({ type: 'predefined-groupset', predefined_groupset_idx: 1 }),
		false,
		'a predefined groupset is not, being what the gene search radio already selects'
	)
	t.equal(isCustomizedGvQ({ type: 'values' }), false, 'a plain values q is the default, not a setting')
	t.equal(
		isCustomizedGvQ({ type: 'values', variantFilter: { type: 'tvslst', lst: [] } }),
		false,
		'a variantFilter is left out until a UI authors one'
	)
	t.equal(isCustomizedGvQ(undefined), false, 'tolerates a missing q')
	t.end()
})

tape('getGvQLabel()', t => {
	const term = {
		type: 'geneVariant',
		name: 'BCR',
		groupsetting: { disabled: false, lst: [{ name: 'SNV/indel' }, { name: 'Fusion' }] }
	}
	t.equal(
		getGvQLabel(term, getCustomGsQ('BCR-ABL1 fusion', 'Others')),
		'BCR-ABL1 fusion / Others',
		'names a custom groupset by its groups, so two settings of one gene can be told apart'
	)
	t.equal(getGvQLabel(term, getCustomGsQ()), 'custom groups', 'falls back for a custom groupset with no groups')
	t.equal(
		getGvQLabel(term, { type: 'predefined-groupset', predefined_groupset_idx: 1 }),
		'Fusion',
		'names a predefined groupset by the selected groupset'
	)
	t.equal(
		getGvQLabel({ type: 'geneVariant', name: 'BCR' }, { type: 'predefined-groupset', predefined_groupset_idx: 1 }),
		'predefined groups',
		'falls back when the term carries no groupset listing, e.g. before it is filled'
	)
	t.equal(getGvQLabel(term, { type: 'values' }), 'any variant class', 'names a plain values q')
	t.end()
})

tape('isGvRegionTerm()', t => {
	t.equal(isGvRegionTerm(regionTerm), true, 'a term over a coordinate is a region term')
	t.equal(isGvRegionTerm(geneTerm), false, 'a term over a gene is not')
	t.equal(isGvRegionTerm({ type: 'geneVariant' }), false, 'tolerates a term without genes[]')
	t.end()
})

tape('canQueryGvTermDt()', t => {
	t.equal(canQueryGvTermDt(regionTerm, dtsnvindel, gdcLikeVocabApi), true, 'a region by a query that takes one')
	t.equal(canQueryGvTermDt(regionTerm, dtcnv, gdcLikeVocabApi), false, 'not a region by a query that takes none')
	t.equal(canQueryGvTermDt(geneTerm, dtcnv, gdcLikeVocabApi), true, 'a gene by any query')
	t.end()
})

tape('canQueryGvGroupset()', t => {
	t.equal(canQueryGvGroupset(regionTerm, { dt: dtsnvindel } as any, gdcLikeVocabApi), true, 'a region, one dt')
	t.equal(canQueryGvGroupset(regionTerm, { dt: dtcnv } as any, gdcLikeVocabApi), false, 'not a region, one dt')
	t.equal(
		canQueryGvGroupset(regionTerm, { dts: [dtsnvindel, dtcnv] } as any, gdcLikeVocabApi),
		false,
		'not a region when any dt of the groupset cannot take one, as for bi/mono-allelic'
	)
	t.equal(canQueryGvGroupset(geneTerm, { dt: dtcnv } as any, gdcLikeVocabApi), true, 'a gene, any groupset')
	t.end()
})

// snvindel is split by origin; cnv and fusion are not
function getSampleTypeConfig() {
	const yes = { hasSamples: true }
	const no = { hasSamples: false }
	return {
		hasSampleAncestry: true,
		sampleTypes: {
			1: { name: 'Patient', plural_name: 'Patients' },
			2: { name: 'Diagnosis', plural_name: 'Diagnoses', parent_id: 1 },
			3: { name: 'Relapse', plural_name: 'Relapses', parent_id: 1 },
			4: { name: 'Normal', plural_name: 'Normals', parent_id: 1 },
			5: { name: 'PDX', plural_name: 'PDXs', parent_id: 1 }
		},
		queries: { snvindel: {}, cnv: {}, svfusion: { dtLst: [dtfusionrna] } },
		assayAvailability: {
			byDt: {
				[dtsnvindel]: {
					byOrigin: { somatic: { bySampleType: { 2: yes, 3: yes, 4: no } }, germline: { bySampleType: { 4: yes } } }
				},
				[dtcnv]: { bySampleType: { 2: no, 3: yes, 5: yes } },
				[dtfusionrna]: { bySampleType: { 2: yes } }
			}
		}
	}
}

// a custom groupset with one group for each tvs
function getSampleTypeCustomset(...tvsLst: { dt: number; origins?: string[] }[]) {
	const groups = tvsLst.map(({ dt, origins }, i) => {
		const term = structuredClone(dtTerms.find(t => t.dt == dt))
		const tvs = { type: 'tvs', tvs: { term, values: [], ...(origins ? { origins } : {}) } }
		return { name: `group ${i}`, type: 'filter', filter: { type: 'tvslst', in: true, join: '', lst: [tvs] } }
	})
	return { groups }
}

tape('getValuesSampleTypes()', t => {
	const termdbConfig = getSampleTypeConfig()
	const term = { type: 'geneVariant', childTerms: [{ dt: dtsnvindel }, { dt: dtfusionrna }, { dt: dtcnv }] }
	t.deepEqual(getValuesSampleTypes(term, termdbConfig), [2, 3, 4, 5], 'the sample types of any dt of the term')
	t.equal(
		getValuesSampleTypes({ ...term, childTerms: [{ dt: 99 }] }, termdbConfig),
		undefined,
		'none for a dt that declares no sample types'
	)
	t.equal(
		getValuesSampleTypes(term, { ...termdbConfig, assayAvailability: undefined }),
		undefined,
		'none without assay availability'
	)
	t.end()
})

tape('getPredefinedGsSampleTypes()', t => {
	const termdbConfig = getSampleTypeConfig()
	const get = (q: any) => getPredefinedGsSampleTypes(q, termdbConfig)

	t.deepEqual(get({ dtLst: [dtcnv] }), [3, 5], 'a groupset of one dt: the sample types that the dt has samples for')
	t.deepEqual(get({ dtLst: [dtsnvindel] }), [2, 3, 4], 'an origin-split dt: the sample types of every origin')
	t.deepEqual(get({ dtLst: [dtsnvindel], origins: [] }), [2, 3, 4], 'a seed without an origin is every origin')
	t.deepEqual(get({ dtLst: [dtsnvindel], origins: ['somatic'] }), [2, 3], 'the sample types of the origins of the q')
	t.deepEqual(get({ dtLst: [dtcnv], origins: ['somatic'] }), [3, 5], 'origins do not apply to a dt that is not split')
	t.deepEqual(get({ dtLst: [dtsnvindel, dtcnv] }), [3], 'a groupset of several dts: the sample types of every dt')
	t.equal(get({ dtLst: [dtfusionrna, dtcnv] }), undefined, 'none when the dts share no sample type')
	t.equal(get({ dtLst: [dtcnv, 99] }), undefined, 'none when a dt declares no sample types')
	t.equal(get({ dtLst: [99] }), undefined, 'none for a dt that declares no sample types')
	t.throws(() => get({ dtLst: [dtsnvindel], origins: ['x'] }), /unknown origin 'x'/, 'throws for an unknown origin')
	t.end()
})

tape('getCustomGsSampleTypes()', t => {
	const termdbConfig = getSampleTypeConfig()
	const get = (...tvsLst: { dt: number; origins?: string[] }[]) =>
		getCustomGsSampleTypes(getSampleTypeCustomset(...tvsLst), termdbConfig)

	t.deepEqual(get({ dt: dtcnv }), [3, 5], 'groups of one dt: the sample types that the dt has samples for')
	t.deepEqual(
		get({ dt: dtfusionrna }, { dt: dtcnv }),
		[2, 3, 5],
		'groups of different dts: the sample types of any dt, also those that the dts do not share'
	)
	t.deepEqual(get({ dt: dtsnvindel }), [2, 3, 4], 'an origin-split dt: the sample types of every origin')
	t.deepEqual(
		get({ dt: dtsnvindel, origins: ['germline'] }, { dt: dtcnv }),
		[3, 4, 5],
		'the sample types of the origins of each tvs'
	)
	t.deepEqual(
		get({ dt: dtsnvindel, origins: ['somatic'] }, { dt: dtsnvindel, origins: ['germline'] }),
		[2, 3, 4],
		'the sample types of the origins of any tvs of a dt'
	)
	t.equal(get({ dt: dtcnv }, { dt: dtsnvindel, origins: ['somatic'] })?.join(), '2,3,5', 'lists them in order of id')
	t.equal(getCustomGsSampleTypes({ groups: [] }, termdbConfig), undefined, 'none without a tvs')
	t.throws(() => get({ dt: dtsnvindel, origins: ['x'] }), /unknown origin 'x'/, 'throws for an unknown origin')
	t.end()
})

tape('GvBase.fill(): sample types', async t => {
	const termdbConfig = getSampleTypeConfig()
	const vocabApi: any = { termdbConfig }
	const getTw = (term = {}): any => ({ term: { type: 'geneVariant', gene: 'TP53', ...term }, q: { type: 'values' } })

	const tw = await GvBase.fill(getTw(), { vocabApi })
	t.deepEqual(tw.term.sampleTypes, [2, 3, 4, 5], 'fills in the sample types that the tw has samples for')
	t.equal(tw.term.sampleTypeLabel, '', 'uses an empty label for every one of them')

	const subset = await GvBase.fill(getTw({ sampleTypes: [3], sampleTypeLabel: 'Diagnoses' }), { vocabApi })
	t.deepEqual(subset.term.sampleTypes, [3], 'keeps the sample types that a term states')
	t.equal(subset.term.sampleTypeLabel, 'Relapses', 'sets the label from the sample types of the term')

	const noAncestry = await GvBase.fill(getTw({ sampleTypeLabel: 'Diagnoses' }), {
		vocabApi: { termdbConfig: { ...termdbConfig, hasSampleAncestry: false } } as any
	})
	t.equal(noAncestry.term.sampleTypes, undefined, 'fills in no sample types without sample ancestry')
	t.equal(noAncestry.term.sampleTypeLabel, 'Diagnoses', 'leaves the label alone without sample ancestry')

	const noSampleTypes = await GvBase.fill(getTw({ sampleTypeLabel: 'Diagnoses' }), {
		vocabApi: { termdbConfig: { ...termdbConfig, assayAvailability: undefined } } as any
	})
	t.equal(noSampleTypes.term.sampleTypes, undefined, 'fills in no sample types without assay availability')
	t.equal('sampleTypeLabel' in noSampleTypes.term, false, 'deletes the label of a term without sample types')
	t.end()
})

tape('GvBase.fill(): sample types of a custom groupset', async t => {
	const vocabApi: any = { termdbConfig: getSampleTypeConfig() }
	const getTw = (term = {}): any => ({
		term: { type: 'geneVariant', gene: 'TP53', ...term },
		q: {
			type: 'custom-groupset',
			customset: getSampleTypeCustomset({ dt: dtsnvindel, origins: ['somatic'] }, { dt: dtcnv })
		}
	})

	const tw = await GvBase.fill(getTw(), { vocabApi })
	t.deepEqual(tw.term.sampleTypes, [2, 3, 5], 'fills in the sample types that any group has samples for')
	t.equal(tw.term.sampleTypeLabel, '', 'uses an empty label for every one of them')

	const subset = await GvBase.fill(getTw({ sampleTypes: [2, 5] }), { vocabApi })
	t.deepEqual(subset.term.sampleTypes, [2, 5], 'keeps sample types that the dts of the groups do not share')
	t.equal(subset.term.sampleTypeLabel, 'Diagnoses, PDXs', 'sets the label from the sample types of the term')
	t.end()
})

tape('GvBase.fill(): sample types after a change of q', async t => {
	const vocabApi: any = { termdbConfig: getSampleTypeConfig() }
	const cnvQ = () => ({ type: 'custom-groupset', customset: getSampleTypeCustomset({ dt: dtcnv }) })
	const fill = async (tw: any, q: any) => await GvBase.fill({ term: tw.term, q } as any, { vocabApi })

	const unrestricted = { term: { type: 'geneVariant', gene: 'TP53' } }
	let tw: any = await fill(unrestricted, { type: 'values' })
	t.deepEqual(tw.term.sampleTypes, [2, 3, 4, 5], 'fills in the sample types of every dt')
	tw = await fill(tw, cnvQ())
	t.deepEqual(tw.term.sampleTypes, [3, 5], 'narrows them to those of a groupset')
	t.equal(tw.term.sampleTypeLabel, '', 'keeps an empty label')
	tw = await fill(tw, { type: 'values' })
	t.deepEqual(tw.term.sampleTypes, [2, 3, 4, 5], 'widens them again without the groupset')
	t.equal(tw.term.sampleTypeLabel, '', 'keeps an empty label')

	const restricted = { term: { type: 'geneVariant', gene: 'TP53', sampleTypes: [2, 3] } }
	tw = await fill(restricted, { type: 'values' })
	t.equal(tw.term.sampleTypeLabel, 'Diagnoses, Relapses', 'names the sample types that a term states')
	tw = await fill(tw, cnvQ())
	t.deepEqual(tw.term.sampleTypes, [2, 3], 'keeps the sample types that a term states, with a groupset')
	t.equal(tw.term.sampleTypeLabel, 'Diagnoses, Relapses', 'keeps their label')
	tw = await fill(tw, { type: 'values' })
	t.deepEqual(tw.term.sampleTypes, [2, 3], 'keeps them without the groupset')
	t.end()
})
