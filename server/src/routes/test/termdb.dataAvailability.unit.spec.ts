import tape from 'tape'
import {
	api,
	getDataTypeLabel,
	getImagingSamples,
	getLongitudinalLanes,
	getTermSets
} from '../termdb.dataAvailability.ts'
import { mayReadDsQuery } from '#src/tpFiles/dsQueryRoute.ts'
import { tpFileOf, makeReq, makeRes, send, bearer, termdbCred, burdenCred } from '#src/tpFiles/test/dsQueryRequests.ts'

/*
Tests:
	the imaging and the longitudinal data are left out for a request that may not read the query
	the term sets of numeric dictionary terms, each with its samples
	the label of the gene counts, by whether the isoforms are compared with the genes
	the route leaves out the data of a query without an access rule, without a session of the dataset
*/

const genome = 'g'
const routePath = '/termdb/dataAvailability'

/** datasets A and B, each with imaging data without a sample and longitudinal data of one patient. asked[]
 * gets the label of a dataset whose access rule was asked, once rules are set with setRules() */
function makeGenomes() {
	const datasets: any = {}
	for (const dslabel of ['A', 'B']) {
		datasets[dslabel] = {
			label: dslabel,
			cohort: { termdb: { q: { id2sampleName: (id: number) => `s${id}`, id2descendantIds: () => [] } } },
			queries: {
				NIdata: { references: {} },
				swimmer: { data: new Map([['p1', { sampleId: 1, ranges: [], points: [] }]]) }
			}
		}
	}
	return { [genome]: { datasets } }
}

function setRules(ds: any, answer: boolean, asked: string[]) {
	for (const key of ['NIdata', 'swimmer']) {
		ds.queries[key].checkDataAccess = () => {
			asked.push(key)
			return answer
		}
	}
}

tape('\n', function (test) {
	test.comment('-***- routes/termdb.dataAvailability specs -***-')
	test.end()
})

tape('the imaging and the longitudinal data are left out for a request that may not read the query', async test => {
	const genomes = makeGenomes()
	const B = genomes[genome].datasets.B
	const q: any = { genome, dslabel: 'B' }
	const asked: any[] = []
	const mayRead = (answer: boolean) => (query: any) => {
		asked.push(query)
		return answer
	}
	test.equal(await getImagingSamples(q, B, mayRead(false)), undefined, 'should leave out the imaging data')
	test.equal(await getLongitudinalLanes(q, B, mayRead(false)), undefined, 'should leave out the longitudinal data')
	test.deepEqual(asked, [B.queries.NIdata, B.queries.swimmer], 'should ask for the query of each kind of data')
	test.deepEqual(await getImagingSamples(q, B, mayRead(true)), new Set(), 'should give the imaging samples')
	test.deepEqual(
		await getLongitudinalLanes(q, B, mayRead(true)),
		[{ sample: 'p1', sampleId: 1, ranges: [], points: [] }],
		'should give the lanes of the longitudinal data'
	)

	const rulesAsked: string[] = []
	setRules(B, false, rulesAsked)
	test.equal(await getImagingSamples(q, B, mayRead(false)), undefined, 'should leave out the imaging data')
	test.equal(await getLongitudinalLanes(q, B, mayRead(false)), undefined, 'should leave out the longitudinal data')
	test.deepEqual(rulesAsked, [], 'should not ask the rule of a query that the request may not read')
	test.equal(
		await getImagingSamples(q, B, mayRead(true)),
		undefined,
		'should leave out imaging data that a rule denies'
	)
	test.equal(await getLongitudinalLanes(q, B, mayRead(true)), undefined, 'should leave out lanes that a rule denies')
	test.deepEqual(rulesAsked, ['NIdata', 'swimmer'], 'should ask the rule of a query that the request may read')

	const none = { cohort: B.cohort, queries: {} }
	const never = () => {
		throw 'asked'
	}
	test.equal(await getImagingSamples(q, none, never), undefined, 'should not ask for a dataset without imaging data')
	test.equal(await getLongitudinalLanes(q, none, never), undefined, 'should not ask without longitudinal data')
	test.end()
})

tape('the term sets of numeric dictionary terms, each with its samples', async test => {
	const q: any = { genome, dslabel: 'A' }
	const A = makeGenomes()[genome].datasets.A
	const asked: any[] = []
	const getSamples = async (q2: any, ds: any, id: string) => {
		asked.push([q2, ds, id])
		if (id == 'bad') throw new Error('the term set has no numeric term')
		return new Set([`${id}-sample`])
	}
	test.deepEqual(await getTermSets(q, A, getSamples), [], 'should give none for a dataset without term sets')
	test.deepEqual(asked, [], 'and not ask for samples')

	A.cohort.termdb.numericDictTermDA = {
		termSets: [{ id: 'a', label: 'Set A' }, { id: 'bad', label: 'Bad' }, { id: 'c' }]
	}
	test.deepEqual(
		await getTermSets(q, A, getSamples),
		[
			{ id: 'a', label: 'Set A', samples: new Set(['a-sample']) },
			{ id: 'c', label: 'c', samples: new Set(['c-sample']) }
		],
		'should give each set with its label and samples, in order, without a set whose samples cannot be listed'
	)
	test.deepEqual(
		asked,
		[
			[q, A, 'a'],
			[q, A, 'bad'],
			[q, A, 'c']
		],
		'should ask for the samples of each set with the request, so that they are those it may read'
	)
	test.end()
})

tape(
	'the route leaves out the data of a query without an access rule, without a session of the dataset',
	async test => {
		const genomes = makeGenomes()
		const { A, B } = genomes[genome].datasets
		test.equal((api.middlewares?.[0] as any)?.protectedRoute, 'tpFile', 'should list the tpFile middleware')

		// whether a request may read the two queries of a dataset, as the handler of the route asks
		const mayRead = (tpFile: any, dslabel: string, headers?: any, embedder?: string) => {
			const req = makeReq({ genome, dslabel, embedder }, headers, routePath)
			if (tpFile) tpFile(req, makeRes(), () => {})
			const ds = genomes[genome].datasets[dslabel]
			const dataset = { genome, dslabel, ds }
			return ['NIdata', 'swimmer'].map(key => mayReadDsQuery(req, dataset, ds.queries[key]))
		}
		const both = [true, true]
		const neither = [false, false]
		const tpFile = tpFileOf(genomes, { B: { termdb: { '*': termdbCred } } })
		test.deepEqual(mayRead(tpFile, 'A'), both, 'should read the queries of a dataset without a credential')
		test.deepEqual(mayRead(tpFile, 'B'), neither, 'should not read the queries without a session')
		test.deepEqual(mayRead(tpFile, 'B', bearer('B')), both, 'should read the queries with a session')
		test.deepEqual(mayRead(undefined, 'A'), neither, 'should not read the queries without the middleware')
		const otherRoute = tpFileOf(genomes, { B: { burden: { '*': burdenCred } } })
		test.deepEqual(
			mayRead(otherRoute, 'B', bearer('B')),
			neither,
			'should not with a credential for another route only'
		)

		// the route: no kind of data is left to count, so that the groups are not resolved
		const route = api.methods.post!.init!({ genomes } as any)
		const ask = (tp: any, dslabel: string, headers?: any, embedder?: string) =>
			send(route, tp, { genome, dslabel, embedder, groups: [{ name: 'g1', values: [] }] }, headers, routePath)
		const nothing = [200, { dataTypes: [], groups: [{ name: 'g1', data: {} }] }]
		test.deepEqual(await ask(tpFile, 'B'), nothing, 'should respond without the two kinds of data, without a session')
		test.deepEqual(await ask(undefined, 'A'), nothing, 'should respond without them, without the middleware')
		test.deepEqual(await ask(otherRoute, 'B', bearer('B')), nothing, 'should for a credential for another route only')

		const asked: string[] = []
		setRules(B, false, asked)
		test.deepEqual(await ask(tpFile, 'B'), nothing, 'should respond without them when the rules of the dataset deny')
		test.deepEqual(asked.sort(), ['NIdata', 'swimmer'], 'should ask the rules of the dataset without a session')
		asked.length = 0
		const byEmbedder = tpFileOf(genomes, { B: { termdb: { 'embedder.test': termdbCred, '*': { type: 'forbidden' } } } })
		test.deepEqual(await ask(byEmbedder, 'B', undefined, 'other.test'), nothing, 'should respond without them')
		test.deepEqual(asked, [], 'should not ask the rules for an embedder that the dataset does not allow')
		setRules(A, false, asked)
		test.deepEqual(await ask(byEmbedder, 'A', undefined, 'other.test'), nothing, 'should respond without them')
		test.deepEqual(asked.sort(), ['NIdata', 'swimmer'], 'should ask the rules of a dataset without a credential')
		test.end()
	}
)

tape('getDataTypeLabel()', test => {
	const label = (isoformExpressionCount?: any) =>
		getDataTypeLabel('rnaseqGeneCount', { queries: { rnaseqGeneCount: {}, isoformExpressionCount } })
	test.equal(label(), 'Differential Gene Expression', 'should be of genes')
	test.equal(label({ file: 'a.h5' }), 'Differential Gene Expression', 'also with isoforms that cannot be compared')
	test.equal(
		label({ file: 'a.h5', sumsToGeneCounts: true }),
		'Differential Gene and Isoform Expression',
		'should be of both when the gene counts are the sums of the isoform counts'
	)
	test.end()
})
