import tape from 'tape'
import { setRoutes } from '@sjcrh/augen'
import { genomes } from '#src/initGenomesDs.js'
import { handle_request_closure } from '#src/termdb.js'
import * as ldRoute from '../termdb.mds3.ld.ts'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import {
	tpFileOf,
	send as sendTo,
	bearer,
	termdbCred,
	burdenCred,
	loginRequired,
	forbidden,
	noLoginCheck
} from '#src/tpFiles/test/dsQueryRequests.ts'

const { validTermdbMds3LDRequest } = ldRoute

function withGenomes(_genomes, callback) {
	for (const name in genomes) delete genomes[name]
	Object.assign(genomes, _genomes)
	try {
		return callback()
	} finally {
		for (const name in genomes) delete genomes[name]
	}
}

function getMounted(_genomes) {
	const mounted: string[] = []
	const app = {}
	for (const method of ['get', 'post', 'put', 'delete']) app[method] = endpoint => mounted.push(method + ' ' + endpoint)
	withGenomes(_genomes, () => setRoutes(app, [ldRoute], { genomes }))
	return mounted
}

tape('\n', test => {
	test.comment('-***- routes/termdb.mds3.ld specs -***-')
	test.end()
})

tape('LD route is mounted only when a dataset has LD tracks', test => {
	test.deepEqual(getMounted({}), [], 'does not mount when no genome is loaded')
	test.deepEqual(
		getMounted({ hg38: { datasets: { A: {}, B: { queries: { ld: { tracks: [{ name: 'ld' }] } } } } } }),
		['get /termdb/mds3/getLDdata', 'post /termdb/mds3/getLDdata'],
		'mounts for datasets with LD tracks'
	)
	test.deepEqual(
		getMounted({ hg38: { termdbs: { A: { queries: { ld: { tracks: [{ name: 'ld' }] } } } } } }),
		[],
		'does not inspect genome-level termdbs'
	)
	test.end()
})

tape('LD request validates shared IDs and request fields', test => {
	const request = {
		genome: 'hg38',
		dslabel: 'test-dataset',
		ldtkname: 'ld',
		m: { chr: 'chr1', pos: 10, ref: 'A', alt: 'T' }
	}
	test.deepEqual(validTermdbMds3LDRequest(request), request, 'preserves valid request')
	test.throws(() => validTermdbMds3LDRequest({ ...request, ldtkname: '' }), /\.ldtkname missing/)
	test.throws(() => validTermdbMds3LDRequest({ ...request, m: undefined }), /q\.m\{\} not object/)
	test.throws(() => validTermdbMds3LDRequest({ ...request, m: { ...request.m, pos: '10' } }), /invalid q\.m\.chr\/pos/)
	test.throws(() => validTermdbMds3LDRequest({ ...request, m: { ...request.m, alt: '' } }), /q\.m\{\} invalid alleles/)
	test.end()
})

tape('legacy termdb getLDdata dispatch is no longer supported', async test => {
	const handler = handle_request_closure({ hg38: { datasets: { testds: { cohort: { termdb: {} } } } } })
	let result
	await handler({ query: { genome: 'hg38', dslabel: 'testds', getLDdata: 1 } }, { send: value => (result = value) })
	test.equal(result?.error, "termdb: doesn't know what to do", 'legacy getLDdata query is rejected')
	test.end()
})

tape('LD route asks the access rule of the dataset before reading a track', async test => {
	// a tabix file, with its full path as after the init of the dataset; none of its lines is of the variant
	const file = path.join(serverconfig.tpmasterdir, 'files/hg38/TermdbTest/TermdbTest_ITD.gz')
	const ld: any = { tracks: [{ name: 'ld', file, nochr: false }] }
	const _genomes = {
		'hg38-test': { chrlookup: { CHR17: { name: 'chr17', len: 83257441 } }, datasets: { testds: { queries: { ld } } } }
	}
	// the route is set up when a loaded dataset has LD tracks
	const route = withGenomes(_genomes, () => ldRoute.api.methods.post!.init!({ genomes: _genomes } as any))
	const tpFile = tpFileOf(_genomes)
	const send = async (__protected__: any = {}) => {
		const query = {
			genome: 'hg38-test',
			dslabel: 'testds',
			ldtkname: 'ld',
			m: { chr: 'chr17', pos: 7675100, ref: 'A', alt: 'T' },
			__protected__
		}
		const sent: any = { status: 200 }
		const res = {
			status: (code: number) => ((sent.status = code), res),
			send: (value: any) => ((sent.body = value), res)
		}
		const req = { query }
		tpFile(req, res, () => {})
		await route(req, res)
		return sent
	}
	const noLine = { status: 200, body: { lst: [] } }
	test.deepEqual(await send(), noLine, 'reads the track of a dataset without an access rule')
	const asked: any[] = []
	ld.checkDataAccess = (q: any) => {
		asked.push(q)
		return q.__protected__?.isUserLoggedIn === true
	}
	test.deepEqual(
		await send(),
		{ status: 403, body: { status: 403, error: 'no access' } },
		'does not read the track when the rule denies, with a status that the client does not keep'
	)
	test.equal(asked[0]?.ldtkname, 'ld', 'gives the rule the query of the request')
	test.deepEqual(await send({ isUserLoggedIn: true }), noLine, 'reads the track when the rule allows')
	ld.tracks[0].name = 'other'
	test.deepEqual(
		await send({ isUserLoggedIn: true }),
		{ status: 200, body: { status: 400, error: 'unknown ld tk' } },
		'keeps the status of the response for another error'
	)
	test.end()
})

tape('LD route asks for the session of a dataset with a credential and without an access rule', async test => {
	const file = path.join(serverconfig.tpmasterdir, 'files/hg38/TermdbTest/TermdbTest_ITD.gz')
	const datasets: any = {}
	for (const dslabel of ['A', 'B']) datasets[dslabel] = { queries: { ld: { tracks: [{ name: 'ld', file }] } } }
	const _genomes = { 'hg38-test': { chrlookup: { CHR17: { name: 'chr17', len: 83257441 } }, datasets } }
	const route = withGenomes(_genomes, () => ldRoute.api.methods.post!.init!({ genomes: _genomes } as any))
	const routePath = '/termdb/mds3/getLDdata'
	const ask = (tpFile: any, dslabel: string, headers?: any, embedder?: string) => {
		const m = { chr: 'chr17', pos: 7675100, ref: 'A', alt: 'T' }
		const query = { genome: 'hg38-test', dslabel, ldtkname: 'ld', m, embedder, __protected__: {} }
		return sendTo(route, tpFile, query, headers, routePath)
	}
	const noLine = [200, { lst: [] }]
	test.equal((ldRoute.api.middlewares?.[0] as any)?.protectedRoute, 'tpFile', 'lists the tpFile middleware')

	const tpFile = tpFileOf(_genomes, { B: { termdb: { '*': termdbCred } } })
	test.deepEqual(await ask(tpFile, 'A'), noLine, 'reads the track of a dataset without a credential')
	test.deepEqual(await ask(tpFile, 'B'), loginRequired, 'does not read the track without a session')
	test.deepEqual(await ask(tpFile, 'B', bearer('B')), noLine, 'reads the track with a session')
	test.deepEqual(await ask(undefined, 'A'), noLoginCheck, 'does not read a track without the middleware')

	datasets.B.queries.ld.checkDataAccess = () => true
	test.deepEqual(await ask(tpFile, 'B'), noLine, 'reads the track without a session when the rule allows')
	datasets.B.queries.ld.checkDataAccess = () => false
	test.deepEqual(
		await ask(tpFile, 'B', bearer('B')),
		[403, { status: 403, error: 'no access' }],
		'does not read the track with a session when the rule denies'
	)

	const byEmbedder = tpFileOf(_genomes, { B: { termdb: { 'embedder.test': termdbCred, '*': { type: 'forbidden' } } } })
	test.deepEqual(
		await ask(byEmbedder, 'B', undefined, 'other.test'),
		forbidden,
		'does not ask the rule for an embedder that the dataset does not allow'
	)
	delete datasets.B.queries.ld.checkDataAccess
	const otherRoute = tpFileOf(_genomes, { B: { burden: { '*': burdenCred } } })
	test.deepEqual(
		await ask(otherRoute, 'B', bearer('B')),
		forbidden,
		'does not read the track of a dataset with a credential for another route only'
	)
	test.end()
})
