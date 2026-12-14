/********************************************
Unit tests for the sample-id exposure guard in the /termdb/sampleScatter route
(server/src/routes/termdb.sampleScatter.ts).

Sample coordinates are retrieved from one of two sources, and BOTH must hide the sample
name/id when the request is not authorized to display sample ids
(authApi.canDisplaySampleIds):
  1. getSampleCoordinatesByTerms() — coordinates derived from two numeric terms
  2. getSamples()                  — a prebuilt plot, read from the plot's in-memory samples

Rather than load the full genome/ds (CI has no tp/ data dir or R/htslib binaries), the two
helper functions are called directly with hardcoded, minimal inputs. Under open access
authApi.canDisplaySampleIds keys off ds.cohort.termdb.displaySampleIds, which is exactly the
allowed-vs-not-allowed toggle these tests exercise (see omnisearch.unit.spec.ts for the same
approach).

Run with (must use tsx + the sjpp/dev condition):
  cd proteinpaint/server && npx tsx --conditions=sjpp/dev src/routes/test/sampleScatter.unit.spec.ts
or run the whole unit suite (as CI does):
  cd proteinpaint/server && npm run test:unit
*********************************************/
import tape from 'tape'
import {
	getSampleCoordinatesByTerms,
	getSamples,
	markRefDots,
	anonymizeSampleIds,
	validTermdbSampleScatterRequest,
	getCorrelationInput,
	mayAddCorrelation
} from '../termdb.sampleScatter.ts'
import { getAuthApi, authApi } from '../../auth.js'

// assign the shared open-access authApi once (idempotent — the live-binding is process-global)
async function ensureOpenAuth() {
	if (authApi) return
	// minimal express-app stand-in; getAuthApi only stores it in a WeakMap for open access
	const app: any = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

// displaySampleIds is the dataset's per-role sample-ID visibility policy — the same value
// /termdb/config computes; under open access canDisplaySampleIds returns it (plus isUserLoggedIn).
function makeDs(displaySampleIds: boolean): any {
	return { cohort: { termdb: { displaySampleIds } } }
}

const req: any = { query: {} }

// a request carrying a clientAuthResult role, for exercising a function-based displaySampleIds policy
function reqWithRole(role: string): any {
	return { query: { __protected__: { clientAuthResult: { role } } } }
}

// a per-request policy: only the admin role may see sample ids. A truthy-but-denying function like this
// is exactly what must NOT leak names — canDisplaySampleIds evaluates it rather than treating it as a
// blanket allow (see AuthApi/AuthApiOpen.canDisplaySampleIds).
function makeDsPolicy(): any {
	return { cohort: { termdb: { displaySampleIds: (car: any) => car?.role == 'admin' } } }
}

/*** coordinate branch: getSampleCoordinatesByTerms() ***/

// data as returned by getData(): samples keyed by id, coord values under each term's $id, plus
// refs.bySampleId providing the human-readable label.
function makeCoordData(): any {
	return {
		samples: {
			'1': { x_id: { value: 10 }, y_id: { value: 20 } },
			'2': { x_id: { value: 30 }, y_id: { value: 40 } }
		},
		refs: { bySampleId: { '1': { label: 'SampleA' }, '2': { label: 'SampleB' } } }
	}
}

const coordQ: any = {
	coordTWs: [
		{ $id: 'x_id', term: {} },
		{ $id: 'y_id', term: {} }
	]
}

tape('getSampleCoordinatesByTerms: exposes sample name when displaying sample ids is allowed', async t => {
	await ensureOpenAuth()
	const [samples] = await getSampleCoordinatesByTerms(req, coordQ, makeDs(true), makeCoordData())
	t.equal(samples.length, 2, 'should return both samples')
	t.equal((samples[0] as any).sample, 'SampleA', 'first sample should carry its label')
	t.equal((samples[1] as any).sample, 'SampleB', 'second sample should carry its label')
	t.end()
})

tape('getSampleCoordinatesByTerms: hides sample name when displaying sample ids is not allowed', async t => {
	await ensureOpenAuth()
	const [samples] = await getSampleCoordinatesByTerms(req, coordQ, makeDs(false), makeCoordData())
	t.equal(samples.length, 2, 'should still return both samples (coordinates are shown)')
	t.notOk('sample' in (samples[0] as any), 'first sample should not carry a sample name')
	t.notOk('sample' in (samples[1] as any), 'second sample should not carry a sample name')
	// the raw sampleId is intentionally still present at the helper level — it is the internal lookup key
	// used by colorAndShapeSamples during annotation, and is only anonymized at the response boundary
	// (see the end-to-end test below). Dropping the name alone is NOT sufficient: the client exports
	// `sample || sampleId`, so a raw sampleId here would still leak an identifier.
	t.deepEqual(
		samples.map((s: any) => s.sampleId),
		['1', '2'],
		'the raw sampleId (the internal lookup key) should still be present in the helper output'
	)
	t.end()
})

tape('coordinate branch response is anonymized end-to-end when access is denied', async t => {
	// getSampleCoordinatesByTerms returns the raw sampleId (needed for annotation), so the route must
	// classify (markRefDots) then anonymize (delete sampleId + name) before responding — otherwise the
	// client export `sample || sampleId` still leaks an identifier. This is the assertion the name-only
	// checks above cannot make.
	await ensureOpenAuth()
	const [samples] = await getSampleCoordinatesByTerms(req, coordQ, makeDs(false), makeCoordData())
	// mirror the route: classify each dot, then anonymize, on the response result
	const result: any = { Default: { samples } }
	markRefDots(result)
	anonymizeSampleIds(result)
	const out = result.Default.samples

	t.ok(
		out.every((s: any) => s.isRef === false),
		'coordinate-branch dots are cohort dots (isRef false), so the client still distinguishes them from reference dots after the sampleId is gone'
	)
	t.notOk(
		out.some((s: any) => 'sampleId' in s),
		'no sampleId (real or surrogate) should remain in the anonymized response'
	)
	t.notOk(
		out.some((s: any) => 'sample' in s),
		'and no sample name should be present either (so `sample || sampleId` exposes nothing)'
	)
	t.end()
})

tape('getSampleCoordinatesByTerms: hides sample name for a non-admin under a function policy', async t => {
	await ensureOpenAuth()
	const [denied] = await getSampleCoordinatesByTerms(reqWithRole('public'), coordQ, makeDsPolicy(), makeCoordData())
	t.notOk('sample' in (denied[0] as any), 'a role the policy denies should not receive sample names')
	const [allowed] = await getSampleCoordinatesByTerms(reqWithRole('admin'), coordQ, makeDsPolicy(), makeCoordData())
	t.equal((allowed[0] as any).sample, 'SampleA', 'a role the policy allows should receive sample names')
	t.end()
})

/*** prebuilt-plot branch: getSamples() ***/

// a plot already loaded in memory (filterableSamples set => loadFile is skipped). Cohort entries carry
// the real integer .sampleId that loadFile() assigns (needed for the server-side annotation join), plus
// a .sample name that must be dropped when display is not allowed.
function makePlot(): any {
	return {
		referenceSamples: [{ sample: 'Ref1', x: 1, y: 2 }],
		filterableSamples: [
			{ sampleId: 41, sample: 'Cohort1', x: 3, y: 4 },
			{ sampleId: 52, sample: 'Cohort2', x: 5, y: 6 }
		]
	}
}

tape('getSamples: exposes sample names when displaying sample ids is allowed', async t => {
	await ensureOpenAuth()
	const [refSamples, cohortSamples] = await getSamples(req, makeDs(true), makePlot())
	t.equal((refSamples[0] as any).sample, 'Ref1', 'reference sample should carry its name')
	t.deepEqual(
		cohortSamples.map((s: any) => s.sample),
		['Cohort1', 'Cohort2'],
		'cohort samples should carry their names'
	)
	t.end()
})

tape('getSamples: hides sample names when displaying sample ids is not allowed', async t => {
	await ensureOpenAuth()
	const [refSamples, cohortSamples] = await getSamples(req, makeDs(false), makePlot())
	t.notOk('sample' in (refSamples[0] as any), 'reference sample should not carry a name')
	t.equal(cohortSamples.length, 2, 'should still return both cohort samples (coordinates are shown)')
	t.notOk(
		cohortSamples.some((s: any) => 'sample' in s),
		'no cohort sample should carry a name'
	)
	// the real sampleId is intentionally kept here — it is needed for the server-side annotation join and
	// is only anonymized out of the final response by anonymizeSampleIds()
	t.deepEqual(
		cohortSamples.map((s: any) => s.sampleId),
		[41, 52],
		'cohort samples should keep their real sampleId for server-side annotation'
	)
	t.end()
})

/*** dot classification and response anonymization ***/

tape('markRefDots: classifies dots by sampleId presence, mirroring the old cohort-vs-reference test', t => {
	// Cohort dots carry a real sampleId; reference-cloud dots carry none — EXCEPT colorColumn (non-bySample)
	// reference dots, which carry a sampleId so they render at the regular size and must stay isRef=false.
	const result: any = {
		Default: {
			samples: [
				{ sampleId: 41, x: 3, y: 4 }, // cohort dot
				{ x: 7, y: 8 }, // plain reference-cloud dot, no sampleId
				{ sampleId: 'CC-1', x: 9, y: 10 } // colorColumn reference dot with a sampleId
			]
		}
	}
	markRefDots(result)
	const samples = result.Default.samples
	t.equal(samples[0].isRef, false, 'a dot with a sampleId is a cohort dot (isRef false)')
	t.equal(samples[1].isRef, true, 'a dot without a sampleId is a reference-cloud dot (isRef true)')
	t.equal(samples[2].isRef, false, 'a colorColumn reference dot keeps isRef false so it renders regular size')
	t.end()
})

tape('anonymizeSampleIds: deletes sampleId and name so no identifier leaves the server', t => {
	// a response shape as built after annotation: cohort entries carry a real sampleId, reference entries
	// (e.g. the "Ref" cloud) carry none. Each entry here still carries a .sample name — this models the
	// fail-closed case where the name was copied into result while the request was authorized, then the
	// final auth decision at the response boundary is "denied" (see the fail-closed test below). Classify
	// first (as the route does) so we can assert the client can still tell cohort from reference dots.
	const result: any = {
		Default: {
			samples: [
				{ sampleId: 41, sample: 'SampleA', x: 3, y: 4 },
				{ sampleId: 52, sample: 'SampleB', x: 5, y: 6 },
				{ sample: 'RefName', x: 7, y: 8 } // reference dot, no sampleId
			]
		}
	}
	markRefDots(result)
	anonymizeSampleIds(result)
	const samples = result.Default.samples

	t.notOk(
		samples.some((s: any) => 'sampleId' in s),
		'no sampleId (real or surrogate) should remain on any dot'
	)
	t.notOk(
		samples.some((s: any) => 'sample' in s),
		'no sample name should survive, on cohort or reference dots (fail-closed at the response boundary)'
	)
	t.deepEqual(
		samples.map((s: any) => s.isRef),
		[false, false, true],
		'isRef still distinguishes cohort dots from the reference dot after the sampleId is gone'
	)
	t.deepEqual(
		samples.map((s: any) => [s.x, s.y]),
		[
			[3, 4],
			[5, 6],
			[7, 8]
		],
		'coordinates should be preserved'
	)
	t.end()
})

tape('anonymizeSampleIds: is fail-closed — deletes sampleId and name unconditionally', t => {
	// Guards the response-boundary sanitizer. Authorization is evaluated twice: once while building samples
	// and again here at the boundary. If a session expires (or a function policy flips) between those two
	// points, the id and name may already have been copied into result. anonymizeSampleIds must strip both
	// unconditionally so the final denied decision wins.
	const result: any = {
		Group1: { samples: [{ sampleId: 7, sample: 'Alice', x: 1, y: 2 }] },
		Group2: { samples: [{ sample: 'Bob', x: 3, y: 4 }] } // a name with no sampleId must also be removed
	}
	anonymizeSampleIds(result)
	t.notOk('sampleId' in result.Group1.samples[0], 'the real sampleId copied in before the auth flip should be removed')
	t.notOk('sample' in result.Group1.samples[0], 'the cohort name copied in before the auth flip should be removed')
	t.notOk('sample' in result.Group2.samples[0], 'a name without a sampleId should be removed too')
	t.end()
})

tape('getSamples: hides sample names for a non-admin under a function policy', async t => {
	await ensureOpenAuth()
	const [, deniedCohort] = await getSamples(reqWithRole('public'), makeDsPolicy(), makePlot())
	t.notOk(
		deniedCohort.some((s: any) => 'sample' in s),
		'a role the policy denies should not receive sample names'
	)
	const [, allowedCohort] = await getSamples(reqWithRole('admin'), makeDsPolicy(), makePlot())
	t.deepEqual(
		allowedCohort.map((s: any) => s.sample),
		['Cohort1', 'Cohort2'],
		'a role the policy allows should receive sample names'
	)
	t.end()
})

/*** correlation test of x and y ***/

tape('validTermdbSampleScatterRequest: correlationMethod is one of the supported methods, or not given', t => {
	const input = { genome: 'hg38-test', dslabel: 'TermdbTest' }
	for (const method of ['pearson', 'spearman']) {
		t.equal(
			validTermdbSampleScatterRequest({ ...input, correlationMethod: method }).correlationMethod,
			method,
			`should accept ${method}`
		)
	}
	t.equal(validTermdbSampleScatterRequest(input).correlationMethod, undefined, 'should stay not given')
	for (const method of ['kendall', 'Pearson', '', 1, null, ['pearson']]) {
		t.throws(
			() => validTermdbSampleScatterRequest({ ...input, correlationMethod: method }),
			/invalid correlationMethod/,
			`should reject ${JSON.stringify(method)}`
		)
	}
	t.end()
})

// two charts, as of a divide-by term: A has a reference dot, a sample hidden from each legend and a sample
// without a y; B has no sample to test
function makeCorrelationResult(): any {
	return {
		A: {
			samples: [
				{ isRef: true, x: 100, y: 100 },
				{ isRef: false, x: 1, y: 2, hidden: { category: false, shape: false } },
				{ isRef: false, x: 2, y: 4, hidden: {} },
				{ isRef: false, x: 3, y: 5 },
				{ isRef: false, x: 50, y: 50, hidden: { category: true } },
				{ isRef: false, x: 60, y: 60, hidden: { shape: true } },
				{ isRef: false, x: 4, y: NaN }
			]
		},
		B: { samples: [{ isRef: true, x: 1, y: 1 }] }
	}
}

const correlationTerms = [
	{ id: 'A', v1: [1, 2, 3], v2: [2, 4, 5] },
	{ id: 'B', v1: [], v2: [] }
]

tape('getCorrelationInput: the x and y of the cohort samples that are not hidden, for each chart', t => {
	t.deepEqual(
		getCorrelationInput(makeCorrelationResult()),
		correlationTerms,
		'should leave out the reference dots, the samples hidden from a legend, and those without a number'
	)
	t.end()
})

// stands in for the corr binary: gives the output set for the one input it expects, and throws on any other
function fakeCorr(method: string, output: any[]) {
	const calls: string[] = []
	const run = async (input: string) => {
		calls.push(input)
		const expected = JSON.stringify({ method, terms: correlationTerms })
		if (input != expected) throw new Error(`unexpected corr input: ${input}`)
		return JSON.stringify(output)
	}
	return { run, calls }
}

tape('mayAddCorrelation: sets the test result of each chart', async t => {
	const result = makeCorrelationResult()
	const corr = fakeCorr('spearman', [
		{ id: 'A', correlation: 1, original_p_value: 0.25, adjusted_p_value: 0.25, sample_size: 3 },
		{ id: 'B', correlation: null, original_p_value: null, adjusted_p_value: null, sample_size: 0 }
	])
	await mayAddCorrelation(result, { ...coordQ, correlationMethod: 'spearman' }, corr.run)
	t.deepEqual(
		result.A.correlation,
		{ method: 'spearman', coefficient: 1, pvalue: 0.25, sampleSize: 3 },
		'should set the coefficient, the p-value that is not adjusted, and the sample size'
	)
	t.deepEqual(
		result.B.correlation,
		{ method: 'spearman', coefficient: null, pvalue: null, sampleSize: 0 },
		'should set a result without numbers for a chart where the test cannot be computed'
	)
	t.end()
})

tape('mayAddCorrelation: does not test when the request has no correlationMethod', async t => {
	const result = makeCorrelationResult()
	const corr = fakeCorr('pearson', [])
	await mayAddCorrelation(result, coordQ, corr.run)
	t.equal(corr.calls.length, 0, 'should not run corr')
	t.notOk('correlation' in result.A || 'correlation' in result.B, 'should not set a result')
	t.end()
})

tape('mayAddCorrelation: rejects what it cannot test', async t => {
	const corr = fakeCorr('pearson', [
		{ id: 'A', correlation: 0.5, original_p_value: 0.5, adjusted_p_value: 0.5, sample_size: 3 }
	])
	for (const coordTWs of [undefined, [], [coordQ.coordTWs[0]]]) {
		try {
			await mayAddCorrelation(makeCorrelationResult(), { coordTWs, correlationMethod: 'pearson' } as any, corr.run)
			t.fail(`should throw for ${coordTWs?.length} coordTWs`)
		} catch (e: any) {
			t.match(e.message, /requires two coordTWs/, `should throw for ${coordTWs?.length} coordTWs`)
		}
	}
	t.equal(corr.calls.length, 0, 'should not run corr without two coordTWs')
	const result = makeCorrelationResult()
	try {
		await mayAddCorrelation(result, { ...coordQ, correlationMethod: 'pearson' }, corr.run)
		t.fail('should throw when corr gives one result for two charts')
	} catch (e: any) {
		t.match(e.message, /unexpected number/, 'should throw when corr gives one result for two charts')
	}
	t.notOk('correlation' in result.A, 'should not set a result from an output that does not match the charts')
	t.end()
})
