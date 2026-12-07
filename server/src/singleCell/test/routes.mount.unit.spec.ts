import tape from 'tape'
import { setRoutes } from '@sjcrh/augen'
import { genomes } from '#src/initGenomesDs.js'
import * as dataRoute from '../dataRoute.ts'
import * as DEgenesRoute from '../DEgenesRoute.ts'
import * as diffLRRoute from '../diffLRRoute.ts'
import * as lrFeaturesRoute from '../lrFeaturesRoute.ts'
import * as lrRoute from '../lrRoute.ts'
import * as plotsRoute from '../plotsRoute.ts'
import * as samplesRoute from '../samplesRoute.ts'

/*
Tests:
	single cell routes are not set up when no ds has ds.queries.singleCell
	single cell routes are set up when a ds has ds.queries.singleCell
	the ligand-receptor route is set up only when a ds has ds.queries.singleCell.LR
	the differential ligand-receptor route and the feature list route are set up only when a ds has a ligand-receptor matrix

the single cell routes check the loaded genomes when augen sets up the routes, so each case
sets the genomes before calling setRoutes()
*/

const routes = [dataRoute, DEgenesRoute, plotsRoute, samplesRoute]

// returns the route methods that augen sets up from the single cell routes for the given genomes
function getMounted(_genomes, _routes: any[] = routes) {
	for (const n in genomes) delete genomes[n]
	Object.assign(genomes, _genomes)
	const mounted: string[] = []
	const app = {}
	for (const method of ['get', 'post', 'put', 'delete']) app[method] = endpoint => mounted.push(method + ' ' + endpoint)
	try {
		setRoutes(app, _routes, { genomes })
	} finally {
		for (const n in genomes) delete genomes[n]
	}
	return mounted
}

tape('\n', function (test) {
	test.comment('-***- singleCell route mount specs -***-')
	test.end()
})

tape('single cell routes are not set up when no ds has ds.queries.singleCell', test => {
	test.deepEqual(getMounted({}), [], 'should not set up the routes when no genome is loaded')
	test.deepEqual(
		getMounted({ hg38: { datasets: { A: {}, B: { queries: { rnaseqGeneCount: {} } } } } }),
		[],
		'should not set up the routes when no ds has ds.queries.singleCell'
	)
	test.end()
})

tape('single cell routes are set up when a ds has ds.queries.singleCell', test => {
	const mounted = getMounted({ hg19: {}, hg38: { datasets: { A: {}, B: { queries: { singleCell: {} } } } } })
	const expected: string[] = []
	for (const e of ['data', 'DEgenes', 'plots', 'samples']) {
		expected.push('get /termdb/singleCell/' + e, 'post /termdb/singleCell/' + e)
	}
	test.deepEqual(
		mounted,
		expected,
		'should set up the GET and POST routes when at least one ds has ds.queries.singleCell'
	)
	test.end()
})

tape('the ligand-receptor route is set up only when a ds has ds.queries.singleCell.LR', test => {
	test.deepEqual(
		getMounted({ hg38: { datasets: { A: {}, B: { queries: { singleCell: {} } } } } }, [lrRoute]),
		[],
		'should not set up the route when no ds has ds.queries.singleCell.LR'
	)
	test.deepEqual(
		getMounted({ hg38: { datasets: { A: {}, B: { queries: { singleCell: { LR: {} } } } } } }, [lrRoute]),
		['get /termdb/singleCell/LR', 'post /termdb/singleCell/LR'],
		'should set up the GET and POST routes when a ds has ds.queries.singleCell.LR'
	)
	test.end()
})

tape(
	'the differential ligand-receptor route and the feature list route are set up only when a ds has a ligand-receptor matrix',
	test => {
		const withLR = (LR: any) => ({ hg38: { datasets: { A: {}, B: { queries: { singleCell: { LR } } } } } })
		test.deepEqual(
			getMounted(withLR({ matrixInfo: {} }), [diffLRRoute, lrFeaturesRoute]),
			[],
			'should not set up the routes when the ligand-receptor query of a ds has no matrix'
		)
		test.deepEqual(
			getMounted(withLR({ matrixInfo: { pathway: {} } }), [diffLRRoute, lrFeaturesRoute]),
			[
				'get /termdb/singleCell/diffLR',
				'post /termdb/singleCell/diffLR',
				'get /termdb/singleCell/LRfeatures',
				'post /termdb/singleCell/LRfeatures'
			],
			'should set up the GET and POST routes when a ds has a ligand-receptor matrix'
		)
		test.end()
	}
)
