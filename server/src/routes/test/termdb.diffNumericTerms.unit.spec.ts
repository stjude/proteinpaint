import tape from 'tape'
import {
	MIN_GROUP_SAMPLES,
	getSetTerms,
	getTermSet,
	getTermSetSamples,
	hasNumericDictTermDADs,
	init,
	readTermValues,
	resolveSampleGroups,
	runDiffNumericTerms,
	validDiffNumericTermsRequest,
	validateNumericDictTermDA,
	type Deps
} from '../termdb.diffNumericTerms.ts'
import { MAX_TERMS_PER_QUERY } from '../termdb.sampleTermGrid.ts'

/**
 * Tests
 *  - hasNumericDictTermDADs()
 *  - validateNumericDictTermDA(): the option of a dataset, with and without it
 *  - validDiffNumericTermsRequest(): defaults and rejected settings
 *  - getTermSet() and getSetTerms(): the numeric terms below the term of a set
 *  - getTermSetSamples(): the samples with a value of a term of a set
 *  - readTermValues(): the values to test, without those that are not computable
 *  - the terms of a set are read some at a time, at the same sample types
 *  - resolveSampleGroups(): tested samples, pairs and alerts
 *  - runDiffNumericTerms(): the program input and the rows, by method
 *  - the route handler: pre-analysis, and errors
 */

/* the dictionary: the folder A has the numeric terms t1, t3 and t4, and the folder A/sub with the numeric term t2 and
the categorical term c1. The folder B has only a categorical term */
const children: Record<string, any[]> = {
	A: [
		{ id: 't1', name: 'Term 1', type: 'float' },
		{ id: 'A/sub', name: 'sub' },
		{ id: 't3', name: 'Term 3', type: 'float' },
		{ id: 't4', name: 'Term 4', type: 'float' }
	],
	'A/sub': [
		{ id: 't2', name: 'Term 2', type: 'integer' },
		{ id: 'c1', name: 'Category 1', type: 'categorical' }
	],
	B: [{ id: 'c2', name: 'Category 2', type: 'categorical' }]
}
const folders: Record<string, string> = { A: 'Folder A', B: 'Folder B' }

/* samples: the patients 101 to 103 have a sample in each group, 104 has two samples in group 1 and one in group 2,
and s11 is of its own patient. Sample ids are the numbers in the names */
const sampleNames = ['s1', 's2', 's3', 's4', 's5', 's7', 's8', 's9', 's10', 's11']
const patientOf: Record<string, number> = {
	s1: 101,
	s7: 101,
	s2: 102,
	s8: 102,
	s3: 103,
	s9: 103,
	s4: 104,
	s5: 104,
	s10: 104
}

/* term values by sample. t2 has too few values in group 1, and t3 does not vary */
const termValues: Record<string, Record<string, number>> = {
	t1: { s1: 1, s2: 2, s3: 3, s4: 4, s5: 100, s7: 2, s8: 4, s9: 6, s10: 8, s11: 10 },
	t2: { s1: 1, s2: 2, s7: 3, s8: 4, s9: 5, s10: 6, s11: 7 },
	t3: Object.fromEntries(sampleNames.map(n => [n, 5])),
	t4: { s1: 5, s2: 3, s3: 8, s4: 1, s7: 4, s8: 5, s9: 7, s10: 3, s11: 6 }
}

function getDs(
	numericDictTermDA: any = {
		termSets: [
			{ id: 'A', label: 'Folder A' },
			{ id: 'B', label: 'Folder B' }
		]
	}
) {
	return {
		label: 'spec',
		cohort: {
			termdb: {
				...(numericDictTermDA ? { numericDictTermDA } : {}),
				q: {
					termjsonByOneid: (id: string) =>
						folders[id]
							? { id, name: folders[id] }
							: Object.values(children)
									.flatMap(c => c)
									.find(t => t.id == id),
					getTermChildren: (_req: any, id: string) => children[id],
					id2sampleName: (i: number) => (sampleNames.includes('s' + i) ? 's' + i : undefined),
					sampleName2id: (name: string) => Number(name.slice(1)),
					id2sampleRefs: (i: number) => {
						const patient = patientOf['s' + i]
						return {
							label: 's' + i,
							...(patient
								? { ancestors: [{ ancestor_id: patient, ancestor_name: 'p' + patient, sample_type: 1, distance: 1 }] }
								: {})
						}
					}
				}
			}
		}
	}
}

const values = (...names: string[]) => names.map(n => ({ sampleId: Number(n.slice(1)) }))
const request = (groups: any[], more: any = {}): any => ({
	genome: 'hg38',
	dslabel: 'spec',
	method: 'wilcoxon',
	samplelst: { groups },
	...more
})
const twoGroups = [
	{ name: 'g1', in: true, values: values('s1', 's2', 's3', 's4', 's5') },
	{ name: 'g2', in: true, values: values('s7', 's8', 's9', 's10', 's11') }
]

/* What getData() gives for the terms that it is asked for, of the values by term and sample name: a term without
values fails, so that a change of what is read is noticed. queries[] keeps what it was asked */
function fakeGetData(valuesByTerm: Record<string, Record<string, number>>, queries: any[] = []) {
	return async (q: any) => {
		queries.push(q)
		const samples: Record<string, any> = {}
		const bySampleId: Record<string, { label: string }> = {}
		for (const tw of q.terms) {
			if (!valuesByTerm[tw.$id]) throw new Error(`no values of the term ${tw.$id}`)
			for (const [name, value] of Object.entries(valuesByTerm[tw.$id])) {
				// the id of a sample is the number in its name
				const sid = name.slice(1)
				if (!samples[sid]) samples[sid] = {}
				samples[sid][tw.$id] = { key: value, value }
				bySampleId[sid] = { label: name }
			}
		}
		return { samples, refs: { bySampleId } }
	}
}

/* The values of the terms that are asked for, and a p-value for each term that is expected to be tested: a term
without one fails, so that a change of what is tested is noticed. inputs[] keeps what the program was given */
function getDeps(pValues: Record<string, number | null>) {
	const inputs: any[] = []
	const deps: Deps = {
		getData: fakeGetData(termValues),
		runWilcoxon: async input => {
			inputs.push(...input)
			return input.map(i => {
				if (!(i.group1_id in pValues)) throw new Error(`no p-value of the term ${i.group1_id}`)
				return { pvalue: pValues[i.group1_id] }
			})
		}
	}
	return { deps, inputs }
}

function throwsWith(test, fn: () => any, expected: string, msg: string) {
	try {
		fn()
		test.fail(msg + ' (did not throw)')
	} catch (e: any) {
		test.ok(String(e.message || e).includes(expected), `${msg}: ${e.message || e}`)
	}
}

async function rejectsWith(test, fn: () => Promise<any>, expected: string, msg: string) {
	try {
		await fn()
		test.fail(msg + ' (did not throw)')
	} catch (e: any) {
		test.ok(String(e.message || e).includes(expected), `${msg}: ${e.message || e}`)
	}
}

const round = (v: number) => Number(v.toFixed(4))

tape('\n', test => {
	test.comment('-***- routes/termdb.diffNumericTerms specs -***-')
	test.end()
})

tape('hasNumericDictTermDADs()', test => {
	test.equal(hasNumericDictTermDADs({}), false, 'should be false when no genome is loaded')
	test.equal(
		hasNumericDictTermDADs({ hg38: { datasets: { A: {}, B: getDs(null) } } }),
		false,
		'should be false when no ds has the option'
	)
	test.equal(hasNumericDictTermDADs({ hg38: { datasets: { A: getDs() } } }), true, 'should be true when a ds has it')
	test.end()
})

tape('validateNumericDictTermDA(): the option of a dataset', test => {
	const without: any = getDs(null)
	validateNumericDictTermDA(without)
	test.equal(without.cohort.termdb.numericDictTermDA, undefined, 'should not add the option to a ds without it')

	const ds: any = getDs({ termSets: [{ id: 'A' }, { id: 'B', label: 'Categories' }] })
	validateNumericDictTermDA(ds)
	test.deepEqual(
		ds.cohort.termdb.numericDictTermDA.termSets,
		[
			{ id: 'A', label: 'Folder A' },
			{ id: 'B', label: 'Categories' }
		],
		'should name a set without a label after its term, and keep a label'
	)

	const invalid = (option: any) => () => validateNumericDictTermDA(getDs(option))
	throwsWith(test, invalid({}), 'termSets[] is not a non-empty array', 'should reject an option without term sets')
	throwsWith(test, invalid({ termSets: [] }), 'termSets[] is not a non-empty array', 'should reject no term set')
	throwsWith(test, invalid({ termSets: [{}] }), 'id is not a non-empty string', 'should reject a set without an id')
	throwsWith(
		test,
		invalid({ termSets: [{ id: 'A' }, { id: 'A' }] }),
		'duplicate id "A"',
		'should reject a repeated set'
	)
	throwsWith(test, invalid({ termSets: [{ id: 'X' }] }), 'invalid term id "X"', 'should reject an unknown term')
	const cohorts: any = getDs()
	cohorts.cohort.termdb.selectCohort = {}
	throwsWith(
		test,
		() => validateNumericDictTermDA(cohorts),
		'not supported with termdb.selectCohort',
		'should reject the option on a dataset with sub-cohorts'
	)
	test.end()
})

tape('validDiffNumericTermsRequest(): defaults and rejected settings', test => {
	const input = { genome: 'hg38', dslabel: 'spec', samplelst: { groups: [{}, {}] } }
	test.deepEqual(
		validDiffNumericTermsRequest({ ...input, volcanoRender: {} }),
		{ genome: 'hg38', dslabel: 'spec', method: 'wilcoxon', preAnalysis: false },
		'should default to the wilcoxon method, and leave out a term set that is not given'
	)
	test.deepEqual(
		validDiffNumericTermsRequest({ ...input, method: 'paired', termSet: 'B', preAnalysis: true }),
		{ genome: 'hg38', dslabel: 'spec', method: 'paired', preAnalysis: true, termSet: 'B' },
		'should keep the settings of a request, and need no volcanoRender for a pre-analysis'
	)
	const invalid = (more: any) => () => validDiffNumericTermsRequest({ ...input, volcanoRender: {}, ...more })
	throwsWith(test, invalid({ method: 't-test' }), 'method must be one of', 'should reject an unknown method')
	throwsWith(test, invalid({ termSet: '' }), 'termSet must be a non-empty string', 'should reject an empty term set')
	throwsWith(test, invalid({ termSet: 3 }), 'termSet must be a non-empty string', 'should reject a term set number')
	throwsWith(
		test,
		invalid({ preAnalysis: 'yes' }),
		'preAnalysis must be a boolean',
		'should reject a preAnalysis string'
	)
	throwsWith(test, invalid({ samplelst: { groups: [{}] } }), 'two sample groups', 'should reject one group')
	throwsWith(
		test,
		invalid({ volcanoRender: undefined }),
		'volcanoRender must be an object',
		'should need volcanoRender'
	)
	test.end()
})

tape('getTermSet() and getSetTerms(): the numeric terms below the term of a set', async test => {
	const ds = getDs()
	test.equal(getTermSet(request(twoGroups), ds).id, 'A', 'should be the first set when the request names none')
	test.equal(getTermSet(request(twoGroups, { termSet: 'B' }), ds).id, 'B', 'should be the set that the request names')
	throwsWith(
		test,
		() => getTermSet(request(twoGroups, { termSet: 'A/sub' }), ds),
		'unknown term set: A/sub',
		'should reject a term that is not a set of the dataset'
	)
	throwsWith(
		test,
		() => getTermSet(request(twoGroups), getDs(null)),
		'no numeric dictionary terms to test',
		'should reject a dataset without the option'
	)

	test.deepEqual(
		await getSetTerms(request(twoGroups), ds),
		[
			{ id: 't1', name: 'Term 1' },
			{ id: 't3', name: 'Term 3' },
			{ id: 't4', name: 'Term 4' },
			{ id: 't2', name: 'Term 2' }
		],
		'should list the float and integer terms of the folder and of a folder under it, without a categorical term'
	)
	await rejectsWith(
		test,
		() => getSetTerms(request(twoGroups, { termSet: 'B' }), ds),
		'the term set has no numeric term',
		'should reject a set without a numeric term'
	)
	test.end()
})

tape('getTermSetSamples(): the samples with a value of a term of a set', async test => {
	const ds = getDs()
	const { deps } = getDeps({})
	const q = { genome: 'hg38', dslabel: 'spec' }
	const expected = new Set(['t1', 't2', 't3', 't4'].flatMap(id => Object.keys(termValues[id])))
	test.deepEqual(
		await getTermSetSamples(q, ds, 'A', deps),
		expected,
		'should give the samples with a value of a numeric term of the set'
	)
	await rejectsWith(
		test,
		() => getTermSetSamples(q, ds, 'B', deps),
		'the term set has no numeric term',
		'should reject a set without a numeric term'
	)
	await rejectsWith(test, () => getTermSetSamples(q, ds, 'C', deps), 'unknown term set: C', 'and an unknown set')
	test.end()
})

tape('readTermValues(): the values to test, without those that are not computable', test => {
	const tws = [
		{ $id: 'n1', term: { values: { '-9999': { uncomputable: true }, '0': { label: 'none' } } }, q: {} },
		{ $id: 'n2', term: {}, q: {} }
	]
	const data = {
		samples: {
			1: { n1: { value: 1.5 }, n2: { value: -9999 } },
			2: { n1: { value: -9999 }, n2: { value: 2 } },
			3: { n1: { value: -9999 } },
			4: { n1: { value: 0 }, n2: { value: 'x' } },
			5: { n1: { value: NaN }, n2: { value: null } }
		},
		refs: { bySampleId: { 1: { label: 's1' }, 2: { label: 's2' }, 3: { label: 's3' }, 4: { label: 's4' } } }
	}
	const values = readTermValues(data, tws)
	test.deepEqual(
		[...values.byTerm.get('n1')!],
		[
			['s1', 1.5],
			['s4', 0]
		],
		'should leave out a value that codes a category that is not computable, and keep one of a computable category'
	)
	test.deepEqual(
		[...values.byTerm.get('n2')!],
		[
			['s1', -9999],
			['s2', 2]
		],
		'should keep the same number of a term that it is no category of, and leave out a value that is not a number'
	)
	test.deepEqual(
		[...values.samples].sort(),
		['s1', 's2', 's4'],
		'should not count a sample whose only value is not computable, or that has no value'
	)
	test.deepEqual(
		[...readTermValues({ samples: { 7: { n2: { value: 3 } } }, refs: { bySampleId: {} } }, tws).samples],
		['7'],
		'should name a sample without a name of its own by its id'
	)
	test.end()
})

tape('the terms of a set are read some at a time, at the same sample types', async test => {
	// a set of more terms than one request reads: the term n<i> has the value i in the sample s<i>
	const n = MAX_TERMS_PER_QUERY * 2 + 1
	const ids = Array.from({ length: n }, (_, i) => 'n' + i)
	const valuesByTerm = Object.fromEntries(ids.map((id, i) => [id, { ['s' + i]: i }]))
	const terms = ids.map(id => ({ id, name: id, type: 'float' }))
	const makeDs = (more: any = {}): any => ({
		cohort: {
			termdb: {
				numericDictTermDA: { termSets: [{ id: 'N' }] },
				q: {
					termjsonByOneid: (id: string) => terms.find(t => t.id == id),
					getTermChildren: (_req: any, id: string) => (id == 'N' ? terms : [])
				},
				...more
			}
		}
	})
	const q = { genome: 'hg38', dslabel: 'spec' }

	let queries: any[] = []
	let samples = await getTermSetSamples(q, makeDs(), 'N', { getData: fakeGetData(valuesByTerm, queries) })
	test.deepEqual(
		queries.map(query => query.terms.length),
		[MAX_TERMS_PER_QUERY, MAX_TERMS_PER_QUERY, 1],
		'should read at most the terms of one request at a time'
	)
	test.deepEqual(
		queries.flatMap(query => query.terms.map((tw: any) => tw.$id)),
		ids,
		'should read each term once'
	)
	test.equal(samples.size, n, 'should give the samples of the terms of every request')
	test.notOk(
		queries.some(query => 'sampleTypes' in query || 'sampleMapping' in query),
		'should not name sample types in a dataset without a sample hierarchy'
	)

	/* a hierarchy of patients (1) and their samples (2): the first term is of the patients and the others of the
	samples, so that the values of all are read at the samples */
	const withHierarchy = makeDs({
		hasSampleAncestry: true,
		sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } },
		term2SampleType: new Map(ids.map((id, i) => [id, i == 0 ? 1 : 2]))
	})
	queries = []
	samples = await getTermSetSamples(q, withHierarchy, 'N', { getData: fakeGetData(valuesByTerm, queries) })
	test.equal(queries.length, 3, 'should read the terms of a dataset with a hierarchy some at a time too')
	test.deepEqual(
		queries.map(query => [query.sampleMapping, query.sampleTypes]),
		queries.map(() => ['toSampleTypes', [2]]),
		'should read every request at the sample types of all the terms, also one without a term of the patients'
	)

	await rejectsWith(
		test,
		() => getTermSetSamples(q, makeDs(), 'N', { getData: async () => ({ error: 'cannot read' }) }),
		'cannot read',
		'should reject when the values cannot be read'
	)
	test.end()
})

tape('resolveSampleGroups(): tested samples, pairs and alerts', async test => {
	const ds = getDs()
	const eligible = new Set(sampleNames)
	let g = await resolveSampleGroups(request(twoGroups), eligible, ds)
	test.deepEqual(g.group1names, ['s1', 's2', 's3', 's4'], 'should test the first sample of a patient in group 1')
	test.deepEqual(g.group2names, ['s7', 's8', 's9', 's10', 's11'], 'should test every patient of group 2')
	test.deepEqual(
		g.pairs,
		[
			['s1', 's7'],
			['s2', 's8'],
			['s3', 's9'],
			['s4', 's10']
		],
		'should pair the first samples of the patients with a sample in each group'
	)
	test.deepEqual([g.alerts, g.pairAlert, g.sampleAlert], [[], undefined, undefined], 'should have no alert')
	test.deepEqual(
		g.repeatedSamples,
		{ g1: 1, g2: 0 },
		'should count the samples of each group that are left out as another sample of a patient'
	)

	g = await resolveSampleGroups(request(twoGroups), new Set(['s1', 's2', 's3', 's7', 's8', 's11']), ds)
	test.deepEqual(
		[g.group1names, g.group2names],
		[
			['s1', 's2', 's3'],
			['s7', 's8', 's11']
		],
		'should leave out a sample without data'
	)
	test.equal(
		g.repeatedSamples,
		undefined,
		'should not count repeated samples when each patient has one sample with data'
	)
	test.deepEqual(g.alerts, [], 'should not refuse groups of the least size')
	test.equal(
		g.pairAlert,
		`2 patients have a sample in each group, and at least ${MIN_GROUP_SAMPLES} are needed.`,
		'should tell why the paired method cannot run'
	)

	g = await resolveSampleGroups(
		request([twoGroups[0], { name: 'small', in: true, values: values('s7', 's8') }]),
		eligible,
		ds
	)
	test.ok(g.alerts[0]?.includes('Group "small" has 2 samples with data'), `should alert on a small group: ${g.alerts}`)

	g = await resolveSampleGroups(
		request([twoGroups[0], { name: 'g2', in: true, values: values('s5', 's7', 's8', 's9') }]),
		eligible,
		ds
	)
	test.ok(
		g.alerts.includes('Common samples found between both groups: 1 sample'),
		`should alert on a sample of both groups, also when it is not the tested sample of its patient: ${g.alerts}`
	)

	await rejectsWith(
		test,
		() => resolveSampleGroups(request([twoGroups[0], { name: 'empty', in: true, values: [] }]), eligible, ds),
		'samplelst.groups[1].values.length<1',
		'should reject a group that lists no sample'
	)
	test.end()
})

tape('runDiffNumericTerms(): the wilcoxon method', async test => {
	const { deps, inputs } = getDeps({ t1: 0.01, t4: 0.04 })
	const result = await runDiffNumericTerms(request(twoGroups), getDs(), deps)
	test.deepEqual(
		inputs,
		[
			{ group1_id: 't1', group1_values: [1, 2, 3, 4], group2_id: 't1', group2_values: [2, 4, 6, 8, 10] },
			{ group1_id: 't4', group1_values: [5, 3, 8, 1], group2_id: 't4', group2_values: [4, 5, 7, 3, 6] }
		],
		'should give the program the values of one sample per patient, of the terms that can be tested'
	)
	test.deepEqual(
		result.rows.map(r => ({ ...r, cohens_d: round(r.cohens_d) })),
		[
			{
				term_id: 't1',
				term_name: 'Term 1',
				n1: 4,
				n2: 5,
				mean1: 2.5,
				mean2: 6,
				// (6 - 2.5) / sqrt((3 * 1.6667 + 4 * 10) / 7)
				cohens_d: 1.3804,
				original_p_value: 0.01,
				adjusted_p_value: 0.02
			},
			{
				term_id: 't4',
				term_name: 'Term 4',
				n1: 4,
				n2: 5,
				mean1: 4.25,
				mean2: 5,
				cohens_d: 0.3273,
				original_p_value: 0.04,
				adjusted_p_value: 0.04
			}
		],
		'should give a row per tested term, with the difference in pooled standard deviations and the adjusted p-value'
	)
	test.deepEqual(
		result.skipped,
		{ [`fewer than ${MIN_GROUP_SAMPLES} samples with a value in a group`]: 1, 'no variation of the values': 1 },
		'should count the terms that are not tested, by reason'
	)
	test.deepEqual([result.sample_size1, result.sample_size2], [4, 5], 'should report the tested samples of each group')

	const none = getDeps({ t1: null, t4: 0.04 })
	const withNull = await runDiffNumericTerms(request(twoGroups), getDs(), none.deps)
	test.deepEqual(
		withNull.rows.map(r => [r.term_id, r.adjusted_p_value]),
		[['t4', 0.04]],
		'should leave out a term without a p-value, and adjust over the others'
	)
	test.equal(withNull.skipped['no p-value'], 1, 'should count it as not tested')
	test.end()
})

tape('runDiffNumericTerms(): the paired method', async test => {
	const { deps, inputs } = getDeps({ t1: 0.125, t4: 0.5 })
	const result = await runDiffNumericTerms(request(twoGroups, { method: 'paired' }), getDs(), deps)
	test.deepEqual(
		inputs,
		[
			{ group1_id: 't1', group1_values: [1, 2, 3, 4], group2_id: 't1', group2_values: [2, 4, 6, 8], paired: true },
			{ group1_id: 't4', group1_values: [5, 3, 8, 1], group2_id: 't4', group2_values: [4, 5, 7, 3], paired: true }
		],
		'should give the program the two values of each pair, in the order of the pairs, without the unpaired s11'
	)
	test.deepEqual(
		result.rows.map(r => ({ ...r, cohens_d: round(r.cohens_d) })),
		[
			{
				term_id: 't1',
				term_name: 'Term 1',
				n1: 4,
				n2: 4,
				mean1: 2.5,
				mean2: 5,
				// the differences 1, 2, 3, 4: mean 2.5, sd 1.291
				cohens_d: 1.9365,
				original_p_value: 0.125,
				adjusted_p_value: 0.25
			},
			{
				term_id: 't4',
				term_name: 'Term 4',
				n1: 4,
				n2: 4,
				mean1: 4.25,
				mean2: 4.75,
				cohens_d: 0.2887,
				original_p_value: 0.5,
				adjusted_p_value: 0.5
			}
		],
		'should give a row per tested term, with the mean difference of the pairs in standard deviations'
	)
	test.deepEqual(
		result.skipped,
		{ [`fewer than ${MIN_GROUP_SAMPLES} pairs with values`]: 1, 'no variation of the values': 1 },
		'should count the terms that are not tested, by reason'
	)
	test.deepEqual([result.sample_size1, result.sample_size2], [4, 4], 'should report the number of pairs')

	const fewPairs = [twoGroups[0], { name: 'g2', in: true, values: values('s7', 's8', 's11') }]
	await rejectsWith(
		test,
		() => runDiffNumericTerms(request(fewPairs, { method: 'paired' }), getDs(), getDeps({}).deps),
		'2 patients have a sample in each group',
		'should refuse the paired method with too few pairs'
	)
	const unpaired = getDeps({ t1: 0.3, t4: 0.4 })
	const rows = (await runDiffNumericTerms(request(fewPairs), getDs(), unpaired.deps)).rows
	test.equal(rows.length, 2, 'should still run the wilcoxon method on the same groups')
	test.end()
})

tape('the route handler: pre-analysis, and errors', async test => {
	const genomes = { hg38: { datasets: { spec: getDs() } } }
	async function send(query: any, deps = getDeps({}).deps) {
		const sent: any = { status: 200 }
		const res = {
			status(code: number) {
				sent.status = code
				return res
			},
			send(body: any) {
				sent.body = body
			}
		}
		await init({ genomes }, deps)({ query }, res)
		return sent
	}

	let sent = await send(request(twoGroups, { preAnalysis: true }))
	test.deepEqual(
		sent,
		{ status: 200, body: { data: { g1: 4, g2: 5 }, pairs: 4, repeatedSamples: { g1: 1, g2: 0 } } },
		'should give the number of tested samples of each group, of pairs, and of the samples left out as repeated'
	)

	const small = [twoGroups[0], { name: 'small', in: true, values: values('s7') }]
	sent = await send(request(small, { preAnalysis: true }))
	test.deepEqual([sent.body.data, sent.body.pairs], [{ g1: 4, small: 1 }, 1], 'should count a group that is too small')
	test.ok(sent.body.alert?.includes('Group "small" has 1 samples'), `should alert on it: ${sent.body.alert}`)
	test.ok(
		sent.body.pairAlert?.includes('1 patient has a sample in each group'),
		`and on the pairs: ${sent.body.pairAlert}`
	)

	sent = await send(request(small, { volcanoRender: {} }))
	test.equal(sent.status, 500, 'should respond with an error status for a run of groups with an alert')
	test.ok(sent.body.error.includes('Group "small" has 1 samples'), `should give the reason: ${sent.body.error}`)

	sent = await send(request(twoGroups, { dslabel: 'nope' }))
	test.equal(sent.body.error, 'invalid genome or dataset name', 'should reject an unknown dataset')

	sent = await send(request(twoGroups, { termSet: 'X', preAnalysis: true }))
	test.equal(sent.body.error, 'unknown term set: X', 'should reject an unknown term set')

	// a run whose request does not name the field of the effect size
	const volcanoRender = {
		significanceThresholds: { pValueCutoff: 1.3, pValueType: 'adjusted', foldChangeCutoff: 0 },
		pixelWidth: 100,
		pixelHeight: 100
	}
	sent = await send(request(twoGroups, { volcanoRender }), getDeps({ t1: 0.01, t4: 0.04 }).deps)
	test.equal(sent.status, 200, `should run a request without volcanoRender.xField: ${sent.body.error}`)
	test.equal(sent.body.data?.totalRows, 2, "should draw the tested terms by their Cohen's d")

	// only the terms that cannot be tested have values
	const untestable: Deps = {
		...getDeps({}).deps,
		getData: fakeGetData({ t1: {}, t2: {}, t3: termValues.t3, t4: {} })
	}
	sent = await send(request(twoGroups, { volcanoRender: {} }), untestable)
	test.ok(
		sent.body.error?.startsWith('No term could be tested.') && sent.body.error.includes('no variation of the values=1'),
		`should tell when no term could be tested, and why: ${sent.body.error}`
	)
	test.end()
})
