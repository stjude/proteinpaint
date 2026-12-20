import tape from 'tape'
import { setRoutes } from '@sjcrh/augen'
import { genomes } from '#src/initGenomesDs.js'
import * as brainImaging from '../termdb.brainImaging.ts'
import * as brainImagingSamples from '../termdb.brainImagingSamples.ts'
import {
	tpFileOf,
	send,
	bearer,
	termdbCred,
	burdenCred,
	loginRequired,
	forbidden
} from '#src/tpFiles/test/dsQueryRequests.ts'

/*
Tests:
	brainImaging routes are not set up when no ds has ds.queries.NIdata
	brainImaging routes are set up when a ds has ds.queries.NIdata
	brainImaging routes ask for the session of a dataset with a credential and without an access rule

the brainImaging routes check the loaded genomes when augen sets up the route, so each case
sets the genomes before calling setRoutes()
*/

// returns the route methods that augen sets up from routes/termdb.brainImaging*.ts for the given genomes
function getMounted(_genomes) {
	for (const n in genomes) delete genomes[n]
	Object.assign(genomes, _genomes)
	const mounted: string[] = []
	const app = {}
	for (const method of ['get', 'post', 'put', 'delete']) app[method] = endpoint => mounted.push(method + ' ' + endpoint)
	try {
		setRoutes(app, [brainImaging, brainImagingSamples], { genomes })
	} finally {
		for (const n in genomes) delete genomes[n]
	}
	return mounted
}

tape('\n', function (test) {
	test.comment('-***- routes/termdb.brainImaging* mount specs -***-')
	test.end()
})

tape('brainImaging routes are not set up when no ds has ds.queries.NIdata', test => {
	test.deepEqual(getMounted({}), [], 'should not set up the routes when no genome is loaded')
	test.deepEqual(
		getMounted({ hg38: { datasets: { A: {}, B: { queries: { proteome: {} } } } } }),
		[],
		'should not set up the routes when no ds has ds.queries.NIdata'
	)
	test.end()
})

tape('brainImaging routes are set up when a ds has ds.queries.NIdata', test => {
	const mounted = getMounted({ hg19: {}, hg38: { datasets: { A: {}, B: { queries: { NIdata: {} } } } } })
	test.deepEqual(
		mounted,
		[
			'get /termdb/brainImaging',
			'post /termdb/brainImaging',
			'get /termdb/brainImagingSamples',
			'post /termdb/brainImagingSamples'
		],
		'should set up the GET and POST routes when at least one ds has ds.queries.NIdata'
	)
	test.end()
})

tape(
	'brainImaging routes ask for the session of a dataset with a credential and without an access rule',
	async test => {
		const datasets: any = {}
		for (const dslabel of ['A', 'B']) datasets[dslabel] = { queries: { NIdata: { references: {} } } }
		const _genomes = { g: { datasets } }
		// the handler of a route was called when it answers that the request has no reference of the dataset
		const called = [404, 'invalid refKey']
		for (const route of [brainImaging, brainImagingSamples]) {
			const name = route.api.endpoint
			for (const n in genomes) delete genomes[n]
			Object.assign(genomes, _genomes)
			let handler
			try {
				handler = route.api.methods.post!.init!({ genomes: _genomes } as any)
			} finally {
				for (const n in genomes) delete genomes[n]
			}
			const ask = (tpFile: any, dslabel: string, headers?: any, embedder?: string) =>
				send(handler, tpFile, { genome: 'g', dslabel, refKey: 'none', embedder }, headers, '/' + name)
			test.equal(
				(route.api.middlewares?.[0] as any)?.protectedRoute,
				'tpFile',
				`${name} should list the tpFile middleware`
			)

			const tpFile = tpFileOf(_genomes, { B: { termdb: { '*': termdbCred } } })
			test.deepEqual(
				await ask(tpFile, 'A'),
				called,
				`${name} should call the handler for a dataset without a credential`
			)
			test.deepEqual(await ask(tpFile, 'B'), loginRequired, `${name} should not call the handler without a session`)
			test.deepEqual(await ask(tpFile, 'B', bearer('B')), called, `${name} should call the handler with a session`)

			datasets.B.queries.NIdata.checkDataAccess = () => true
			test.deepEqual(await ask(tpFile, 'B'), called, `${name} should call it without a session when the rule allows`)
			datasets.B.queries.NIdata.checkDataAccess = () => false
			test.deepEqual(
				await ask(tpFile, 'B', bearer('B')),
				[404, 'no access'],
				`${name} should not read the data with a session when the rule denies`
			)

			const byEmbedder = tpFileOf(_genomes, {
				B: { termdb: { 'embedder.test': termdbCred, '*': { type: 'forbidden' } } }
			})
			test.deepEqual(
				await ask(byEmbedder, 'B', undefined, 'other.test'),
				forbidden,
				`${name} should not ask the rule for an embedder that the dataset does not allow`
			)
			delete datasets.B.queries.NIdata.checkDataAccess
			const otherRoute = tpFileOf(_genomes, { B: { burden: { '*': burdenCred } } })
			test.deepEqual(
				await ask(otherRoute, 'B', bearer('B')),
				forbidden,
				`${name} should not call the handler for a dataset with a credential for another route only`
			)
		}
		test.end()
	}
)
