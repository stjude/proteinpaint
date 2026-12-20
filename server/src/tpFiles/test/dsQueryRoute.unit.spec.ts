import tape from 'tape'
import { dsQueryRoute, checkDsQueryRequest, mayReadDsQuery } from '#src/tpFiles/dsQueryRoute.ts'
import {
	tpFileOf,
	makeReq,
	makeRes,
	send,
	bearer,
	termdbCred,
	burdenCred,
	loginRequired,
	forbidden,
	noLoginCheck,
	noDataset
} from './dsQueryRequests.ts'

/*
Tests:
	a dataset without a credential: the handler is called
	a dataset with a credential: the handler is called with a session, or for a query with its own rule
	a dataset that does not allow the embedder of a request: the handler is not called
	a dataset with a credential for another route only: the handler is not called without a rule of the query
	a request that names no loaded dataset is not given to the handler
	a request without the login check of the middleware is not given to the handler
	mayReadDsQuery() is true for a request that passes checkDsQueryRequest()
*/

const genome = 'g'

/** datasets A and B, each with a query x without a rule and a query y with one */
function makeGenomes() {
	const datasets: any = {}
	for (const dslabel of ['A', 'B']) {
		datasets[dslabel] = { label: dslabel, queries: { x: {}, y: { checkDataAccess: () => true } } }
	}
	return { [genome]: { datasets } }
}

/** a request for the query of the dataset by this key, through the middleware: 'handler' when the handler
 * of the route was called, otherwise the status and the body of the response */
async function call(genomes: any, tpFile: any, key: string, query: any, headers?: any) {
	let called = false
	const route = dsQueryRoute(
		genomes,
		ds => ds.queries?.[key],
		() => {
			called = true
		}
	)
	const answer = await send(route, tpFile, query, headers)
	return called ? 'handler' : answer
}

tape('\n', function (test) {
	test.comment('-***- tpFiles/dsQueryRoute specs -***-')
	test.end()
})

tape('a dataset without a credential: the handler is called', async test => {
	const genomes = makeGenomes()
	for (const [tpFile, why] of [
		[tpFileOf(genomes), 'on a server without credentials'],
		[tpFileOf(genomes, { B: { termdb: { '*': termdbCred } } }), 'on a server with credentials for another dataset']
	] as [any, string][]) {
		for (const key of ['x', 'y', 'none']) {
			test.equal(
				await call(genomes, tpFile, key, { genome, dslabel: 'A' }),
				'handler',
				`should call the handler ${why}, for the query ${key}`
			)
		}
	}
	test.end()
})

tape(
	'a dataset with a credential: the handler is called with a session, or for a query with its own rule',
	async test => {
		const genomes = makeGenomes()
		const tpFile = tpFileOf(genomes, { B: { termdb: { '*': termdbCred } } })
		const q = { genome, dslabel: 'B' }
		test.deepEqual(await call(genomes, tpFile, 'x', q), loginRequired, 'should not call the handler without a session')
		test.deepEqual(
			await call(genomes, tpFile, 'none', q),
			loginRequired,
			'should not call the handler without a session, for a query that the dataset does not have'
		)
		test.deepEqual(
			await call(genomes, tpFile, 'x', q, bearer('A')),
			loginRequired,
			'should not call the handler with a session of another dataset'
		)
		test.equal(await call(genomes, tpFile, 'x', q, bearer('B')), 'handler', 'should call the handler with a session')
		test.equal(
			await call(genomes, tpFile, 'y', q),
			'handler',
			'should call the handler without a session for a query with its own rule'
		)
		for (const rule of [true, 'yes', {}, null]) {
			genomes[genome].datasets.B.queries.x.checkDataAccess = rule
			test.deepEqual(
				await call(genomes, tpFile, 'x', q),
				loginRequired,
				`should not call the handler without a session for a rule that is not a function: ${JSON.stringify(rule)}`
			)
		}
		test.end()
	}
)

tape('a dataset that does not allow the embedder of a request: the handler is not called', async test => {
	const genomes = makeGenomes()
	const tpFile = tpFileOf(genomes, { B: { termdb: { 'embedder.test': termdbCred, '*': { type: 'forbidden' } } } })
	const allowed = { genome, dslabel: 'B', embedder: 'embedder.test' }
	const other = { genome, dslabel: 'B', embedder: 'other.test' }
	for (const key of ['x', 'y']) {
		test.deepEqual(
			await call(genomes, tpFile, key, other),
			forbidden,
			`should not call the handler for the query ${key}, without a session`
		)
		test.deepEqual(
			await call(genomes, tpFile, key, other, bearer('B')),
			forbidden,
			`should not call the handler for the query ${key}, with a session`
		)
	}
	test.deepEqual(
		await call(genomes, tpFile, 'x', allowed),
		loginRequired,
		'should ask an allowed embedder for a session'
	)
	test.equal(await call(genomes, tpFile, 'x', allowed, bearer('B')), 'handler', 'should call the handler with it')
	test.equal(await call(genomes, tpFile, 'y', allowed), 'handler', 'should call the handler for a query with a rule')
	test.equal(
		await call(genomes, tpFile, 'x', { genome, dslabel: 'A', embedder: 'other.test' }),
		'handler',
		'should call the handler for that embedder and a dataset without a credential'
	)
	test.end()
})

tape(
	'a dataset with a credential for another route only: the handler is not called without a rule of the query',
	async test => {
		const genomes = makeGenomes()
		const tpFile = tpFileOf(genomes, { B: { burden: { '*': burdenCred } } })
		const q = { genome, dslabel: 'B' }
		test.deepEqual(await call(genomes, tpFile, 'x', q), forbidden, 'should not call the handler without a session')
		test.deepEqual(await call(genomes, tpFile, 'x', q, bearer('B')), forbidden, 'should not call it with a session')
		test.equal(await call(genomes, tpFile, 'y', q), 'handler', 'should call the handler for a query with its own rule')
		test.end()
	}
)

tape('a request that names no loaded dataset is not given to the handler', async test => {
	const genomes = makeGenomes()
	for (const tpFile of [tpFileOf(genomes), tpFileOf(genomes, { B: { termdb: { '*': termdbCred } } })]) {
		for (const query of [
			{},
			{ genome },
			{ dslabel: 'B' },
			{ genome, dslabel: 'none' },
			{ genome: 'none', dslabel: 'B' },
			{ genome, dslabel: ['B'] },
			{ genome: [genome], dslabel: 'B' },
			{ genome, dslabel: 'constructor' },
			{ genome: '__proto__', dslabel: 'B' },
			undefined
		]) {
			test.deepEqual(
				await call(genomes, tpFile, 'y', query, bearer('B')),
				noDataset,
				`should not call the handler for ${JSON.stringify(query)}`
			)
		}
	}
	test.end()
})

tape('a request without the login check of the middleware is not given to the handler', async test => {
	const genomes = makeGenomes()
	for (const [dslabel, key] of [
		['A', 'x'],
		['A', 'y'],
		['B', 'y']
	]) {
		test.deepEqual(
			await call(genomes, undefined, key, { genome, dslabel }),
			noLoginCheck,
			`should not call the handler for the query ${key} of ${dslabel}`
		)
	}
	test.end()
})

tape('mayReadDsQuery() is true for a request that passes checkDsQueryRequest()', test => {
	const genomes = makeGenomes()
	const tpFile = tpFileOf(genomes, { B: { termdb: { '*': termdbCred } } })
	const { A, B } = genomes[genome].datasets
	const request = (headers?: any, withCheck = true) => {
		const req = makeReq({ genome, dslabel: 'B' }, headers)
		if (withCheck) tpFile(req, makeRes(), () => {})
		return req
	}
	const b = { genome, dslabel: 'B', ds: B }
	test.equal(mayReadDsQuery(request(), { genome, dslabel: 'A', ds: A }, A.queries.x), true, 'for an open dataset')
	test.equal(mayReadDsQuery(request(), b, B.queries.x), false, 'not without a session')
	test.equal(mayReadDsQuery(request(), b, undefined), false, 'not without a session, for no query')
	test.equal(mayReadDsQuery(request(bearer('B')), b, B.queries.x), true, 'with a session')
	test.equal(mayReadDsQuery(request(), b, B.queries.y), true, 'for a query with its own rule')
	test.equal(mayReadDsQuery(request(undefined, false), b, B.queries.y), false, 'not without the login check')
	test.throws(
		() => checkDsQueryRequest(request(), b, B.queries.x),
		(e: any) => e.kind == 'loginRequired' && e.status === 401 && e.dslabel == 'B',
		'checkDsQueryRequest() should throw the failure of the login of the dataset'
	)
	test.end()
})
