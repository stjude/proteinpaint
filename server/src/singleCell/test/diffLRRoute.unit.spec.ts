import tape from 'tape'
import {
	DEFAULT_MIN_DETECTED,
	MIN_GROUP_SAMPLES,
	getScopeItems,
	hasLRMatrixDs,
	init,
	onePerPatient,
	resolveDiffLRSampleGroups,
	runDiffLRFresh,
	validDiffLRRequest
} from '../diffLRRoute.ts'

/**
 * Tests
 *  - hasLRMatrixDs()
 *  - validDiffLRRequest(): defaults and rejected settings
 *  - getScopeItems(): the rows of a level, and of a chosen sender and receiver
 *  - onePerPatient()
 *  - resolveDiffLRSampleGroups(): tested samples, repeated samples and alerts
 *  - runDiffLRFresh(): the program input and the rows of the result
 *  - the route handler: pre-analysis, and errors
 */

/* cell groups: B and M are lineages without subtypes, T has the subtypes CD4 and CD8 */
const groupLst = [
	{ name: 'B' },
	{ name: 'M' },
	{ name: 'T' },
	{ name: 'CD4', parent: 'T' },
	{ name: 'CD8', parent: 'T' }
]
const pathwayItems = ['B|M|MIF', 'B|T|MIF', 'T|B|MIF', 'M|B|CD99', 'CD4|B|MIF', 'B|CD8|MIF', 'CD4|CD8|CD99']

/* samples: p1 has the samples 1 and 2, p2 has 3 and 10, the others are of their own patient. Sample ids are the
numbers in the names */
const sampleNames = ['s1', 's2', 's3', 's10', 's4', 's5', 's6', 's7', 's8', 's9']
const patientOf: Record<string, number> = { s1: 101, s2: 101, s3: 102, s10: 102 }

function getDs() {
	const id = (name: string) => Number(name.slice(1))
	return {
		label: 'spec',
		cohort: {
			termdb: {
				q: {
					id2sampleName: (i: number) => (sampleNames.includes('s' + i) ? 's' + i : undefined),
					sampleName2id: id,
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
		},
		queries: {
			singleCell: {
				LR: {
					groupLst,
					interactions: new Map([['MIF_CD74', { name: 'MIF - CD74', pathway: 'MIF' }]]),
					matrixInfo: {
						pathway: { file: '/tp/pathway.h5', items: new Set(pathwayItems), samples: new Set(sampleNames) },
						interaction: { file: '/tp/interaction.h5', items: new Set(['B|M|MIF_CD74']), samples: new Set(sampleNames) }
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
	featureType: 'pathway',
	level: 'lineage',
	minDetected: DEFAULT_MIN_DETECTED,
	samplelst: { groups },
	...more
})
const twoGroups = [
	{ name: 'g1', in: true, values: values('s1', 's2', 's3', 's4', 's5') },
	{ name: 'g2', in: true, values: values('s6', 's7', 's8', 's9', 's10') }
]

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

tape('\n', test => {
	test.comment('-***- singleCell/diffLRRoute specs -***-')
	test.end()
})

tape('hasLRMatrixDs()', test => {
	test.equal(hasLRMatrixDs({}), false, 'should be false when no genome is loaded')
	test.equal(
		hasLRMatrixDs({ hg38: { datasets: { A: {}, B: { queries: { singleCell: { LR: { matrixInfo: {} } } } } } } }),
		false,
		'should be false when the ligand-receptor query of a ds has no matrix'
	)
	test.equal(hasLRMatrixDs({ hg38: { datasets: { A: getDs() } } }), true, 'should be true when a ds has a matrix')
	test.end()
})

tape('validDiffLRRequest(): defaults and rejected settings', test => {
	const input = { genome: 'hg38', dslabel: 'spec', featureType: 'pathway', samplelst: { groups: [{}, {}] } }
	test.deepEqual(
		validDiffLRRequest({ ...input, volcanoRender: {} }),
		{
			genome: 'hg38',
			dslabel: 'spec',
			featureType: 'pathway',
			level: 'lineage',
			minDetected: DEFAULT_MIN_DETECTED,
			allSamples: false,
			preAnalysis: false
		},
		'should fill in the default level, minimum detection and options'
	)
	test.deepEqual(
		validDiffLRRequest({
			...input,
			level: 'subtype',
			minDetected: 3,
			allSamples: true,
			preAnalysis: 1,
			source: 'T',
			target: 'B'
		}),
		{
			genome: 'hg38',
			dslabel: 'spec',
			featureType: 'pathway',
			level: 'subtype',
			minDetected: 3,
			allSamples: true,
			preAnalysis: true,
			source: 'T',
			target: 'B'
		},
		'should keep the given settings, and not need volcanoRender for a pre-analysis'
	)
	const bad: [any, string, string][] = [
		[{ featureType: 'gene' }, 'featureType must be one of', 'an unknown feature type'],
		[{ featureType: undefined }, 'featureType must be one of', 'a missing feature type'],
		[{ level: 'cell' }, 'level must be one of', 'an unknown level'],
		[{ minDetected: 0 }, 'minDetected must be a positive integer', 'a minimum detection of 0'],
		[{ minDetected: 2.5 }, 'minDetected must be a positive integer', 'a fractional minimum detection'],
		[{ minDetected: '5' }, 'minDetected must be a positive integer', 'a minimum detection that is a string'],
		[{ samplelst: { groups: [{}] } }, 'two sample groups', 'one sample group'],
		[{ samplelst: undefined }, 'two sample groups', 'no sample groups'],
		[{ volcanoRender: undefined }, 'volcanoRender must be an object', 'a run without volcanoRender'],
		[{ allSamples: 'yes' }, 'allSamples must be a boolean', 'allSamples that is not a boolean'],
		[{ source: '' }, 'source must be a non-empty string', 'an empty source'],
		[{ target: 5 }, 'target must be a non-empty string', 'a target that is not a string']
	]
	for (const [change, expected, msg] of bad)
		throwsWith(
			test,
			() => validDiffLRRequest({ ...input, volcanoRender: {}, ...change }),
			expected,
			`should reject ${msg}`
		)
	test.end()
})

tape('getScopeItems(): the rows of a level, and of a chosen sender and receiver', test => {
	const LR: any = getDs().queries.singleCell.LR
	const scope = (more: any = {}) => getScopeItems(request([], more), LR)
	test.deepEqual(
		scope(),
		['B|M|MIF', 'B|T|MIF', 'T|B|MIF', 'M|B|CD99'],
		'should give the rows between lineage-level groups at the lineage level'
	)
	test.deepEqual(
		scope({ level: 'subtype' }),
		['B|M|MIF', 'M|B|CD99', 'CD4|B|MIF', 'B|CD8|MIF', 'CD4|CD8|CD99'],
		'should give the rows between subtypes and lineages without subtypes at the subtype level'
	)
	test.deepEqual(scope({ source: 'B' }), ['B|M|MIF', 'B|T|MIF'], 'should limit the rows to a sender')
	test.deepEqual(scope({ source: 'B', target: 'T' }), ['B|T|MIF'], 'should limit the rows to a sender and a receiver')
	test.deepEqual(
		scope({ level: 'subtype', source: 'T' }),
		['CD4|B|MIF', 'CD4|CD8|CD99'],
		'should take a chosen lineage for its subtypes at the subtype level'
	)
	test.deepEqual(
		scope({ level: 'subtype', source: 'CD4', target: 'T' }),
		['CD4|CD8|CD99'],
		'should take a chosen subtype as it is'
	)
	throwsWith(test, () => scope({ source: 'X' }), 'unknown cell group: X', 'should reject an unknown group')
	throwsWith(
		test,
		() => scope({ source: 'CD4' }),
		'no ligand-receptor feature between the chosen cell groups',
		'should reject a subtype at the lineage level, which has no rows'
	)
	throwsWith(
		test,
		() => scope({ featureType: 'aggregate' }),
		'no ligand-receptor data of feature type aggregate',
		'should reject a feature type without a matrix'
	)
	throwsWith(
		test,
		() => scope({ featureType: 'toString' }),
		'no ligand-receptor data of feature type toString',
		'should not take an inherited property for a matrix'
	)
	test.end()
})

tape('onePerPatient()', test => {
	const ds = getDs()
	test.deepEqual(
		onePerPatient(['s10', 's3', 's2', 's1', 's4'], ds),
		['s1', 's3', 's4'],
		'should keep the first sample of each patient by name, with numbers compared as numbers'
	)
	test.deepEqual(onePerPatient(['s2', 's10'], ds), ['s2', 's10'], 'should keep the only sample of a patient')
	test.deepEqual(onePerPatient([], ds), [], 'should give no sample for none')
	test.end()
})

tape('resolveDiffLRSampleGroups(): tested samples, repeated samples and alerts', async test => {
	const ds = getDs()
	const eligible = new Set(sampleNames)

	let out = await resolveDiffLRSampleGroups(request(twoGroups), eligible, ds)
	test.deepEqual(
		out,
		{
			name1: 'g1',
			name2: 'g2',
			group1names: ['s1', 's3', 's4', 's5'],
			group2names: ['s6', 's7', 's8', 's9', 's10'],
			repeatedSamples: { g1: 1, g2: 0 },
			alerts: []
		},
		'should test one sample per patient in each group, and count the others'
	)

	out = await resolveDiffLRSampleGroups(request(twoGroups, { allSamples: true }), eligible, ds)
	test.deepEqual(out.group1names, ['s1', 's2', 's3', 's4', 's5'], 'should test all samples when asked')
	test.notOk('repeatedSamples' in out, 'should not report repeated samples when all are tested')

	out = await resolveDiffLRSampleGroups(request(twoGroups), new Set(['s1', 's2', 's6', 's7', 's8']), ds)
	test.deepEqual(
		[out.group1names, out.group2names],
		[['s1'], ['s6', 's7', 's8']],
		'should test only the samples with a value in the matrix'
	)
	test.deepEqual(
		out.alerts,
		[`Group "g1" has 1 samples with cell-cell communication data, and at least ${MIN_GROUP_SAMPLES} are needed.`],
		'should alert on a group with too few samples'
	)

	out = await resolveDiffLRSampleGroups(
		request([twoGroups[0], { name: 'g3', in: true, values: values('s4', 's5', 's6', 's7') }]),
		eligible,
		ds
	)
	test.deepEqual(
		out.alerts,
		['Common samples found between both groups: 2 samples'],
		'should alert on samples in both groups'
	)

	await rejectsWith(
		test,
		() => resolveDiffLRSampleGroups(request([twoGroups[0], { name: 'empty', in: true, values: [] }]), eligible, ds),
		'samplelst.groups[1].values.length<1',
		'should reject a group that lists no sample'
	)
	await rejectsWith(
		test,
		() => resolveDiffLRSampleGroups(request([twoGroups[0]]), eligible, ds),
		'.samplelst.groups.length!=2',
		'should reject a single group'
	)
	test.end()
})

tape('runDiffLRFresh(): the program input and the rows of the result', async test => {
	const ds = getDs()
	const LR = ds.queries.singleCell.LR
	const inputs: any[] = []
	const output = (items: string[]) => ({
		items,
		n1: items.map(() => 4),
		n2: items.map(() => 5),
		mean1: items.map(() => 0.1),
		mean2: items.map(() => 0.3),
		detected1: items.map(() => 0.5),
		detected2: items.map(() => 1),
		delta_mean: items.map(() => 0.2),
		fold_change: items.map(() => 1.5),
		original_p_value: items.map(() => 0.01),
		adjusted_p_value: items.map(() => 0.02),
		pseudocount: 0.001,
		skipped: { 'detected in too few samples': 1 }
	})

	let result = await runDiffLRFresh(
		request(twoGroups),
		ds,
		LR.matrixInfo.pathway,
		['B|M|MIF', 'T|B|MIF'],
		async input => {
			inputs.push(input)
			return output(['T|B|MIF'])
		}
	)
	test.deepEqual(
		inputs,
		[
			{
				hdf5_file: '/tp/pathway.h5',
				group1: ['s1', 's3', 's4', 's5'],
				group2: ['s6', 's7', 's8', 's9', 's10'],
				items: ['B|M|MIF', 'T|B|MIF'],
				min_detected: DEFAULT_MIN_DETECTED,
				min_group_values: MIN_GROUP_SAMPLES
			}
		],
		'should give the program the matrix file, the tested samples of each group, the rows and the cutoffs'
	)
	test.deepEqual(
		result,
		{
			rows: [
				{
					source: 'T',
					target: 'B',
					feature: 'MIF',
					n1: 4,
					n2: 5,
					mean1: 0.1,
					mean2: 0.3,
					detected1: 0.5,
					detected2: 1,
					delta_mean: 0.2,
					fold_change: 1.5,
					original_p_value: 0.01,
					adjusted_p_value: 0.02
				}
			],
			sample_size1: 4,
			sample_size2: 5,
			repeatedSamples: { g1: 1, g2: 0 },
			skipped: { 'detected in too few samples': 1 },
			pseudocount: 0.001
		},
		'should give a row per tested feature, the sample sizes, and what the program reports of the run'
	)

	result = await runDiffLRFresh(
		request(twoGroups, { featureType: 'interaction', allSamples: true }),
		ds,
		LR.matrixInfo.interaction,
		['B|M|MIF_CD74'],
		async () => output(['B|M|MIF_CD74'])
	)
	test.deepEqual(
		[result.rows[0].feature, result.rows[0].name, result.rows[0].pathway],
		['MIF_CD74', 'MIF - CD74', 'MIF'],
		'should add the name and pathway of an interaction'
	)
	test.notOk('repeatedSamples' in result, 'should not report repeated samples when all are tested')

	await rejectsWith(
		test,
		() =>
			runDiffLRFresh(request(twoGroups), ds, LR.matrixInfo.pathway, ['B|M|MIF'], async () => {
				// as run_rust() rejects: with a string
				throw 'boom'
			}),
		'boom',
		'should throw the error that the program reports'
	)
	let ran = false
	await rejectsWith(
		test,
		() =>
			runDiffLRFresh(
				request([twoGroups[0], { name: 'small', in: true, values: values('s6') }]),
				ds,
				LR.matrixInfo.pathway,
				['B|M|MIF'],
				async () => {
					ran = true
					return output([])
				}
			),
		'Group "small" has 1 samples',
		'should refuse groups that cannot be compared'
	)
	test.notOk(ran, 'should not run the program for such groups')
	test.end()
})

tape('the route handler: pre-analysis, and errors', async test => {
	const handler = init({ genomes: { hg38: { datasets: { spec: getDs() } } } })
	async function send(query: any) {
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
		await handler({ query }, res)
		return sent
	}

	let sent = await send(request(twoGroups, { preAnalysis: true }))
	test.deepEqual(
		sent,
		{ status: 200, body: { data: { g1: 4, g2: 5 }, repeatedSamples: { g1: 1, g2: 0 } } },
		'should give the number of tested samples of each group, and of repeated samples'
	)

	sent = await send(request([twoGroups[0], { name: 'small', in: true, values: values('s6') }], { preAnalysis: true }))
	test.deepEqual(sent.body.data, { g1: 4, small: 1 }, 'should count a group that is too small')
	test.ok(sent.body.alert?.includes('Group "small" has 1 samples'), `should alert on it: ${sent.body.alert}`)

	sent = await send(request(twoGroups, { preAnalysis: true, featureType: 'aggregate' }))
	test.equal(sent.status, 500, 'should respond with an error status for a feature type without a matrix')
	test.equal(sent.body.error, 'no ligand-receptor data of feature type aggregate', 'should give the reason')

	sent = await send(request(twoGroups, { dslabel: 'nope' }))
	test.equal(sent.body.error, 'invalid genome or dataset name', 'should reject an unknown dataset')

	sent = await send(request(twoGroups, { source: 'X' }))
	test.equal(sent.body.error, 'unknown cell group: X', 'should reject an unknown cell group before running')
	test.end()
})
