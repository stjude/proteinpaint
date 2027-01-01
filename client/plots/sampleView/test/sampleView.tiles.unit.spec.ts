import tape from 'tape'
import {
	getAssayedNote,
	getSampleAssays,
	getSampleTools,
	getSingleCellItemMap,
	getSplicingGbConfig,
	isOnlyLRPlot,
	toSampleMutations
} from '../sampleView.tiles.ts'
import { getPlotConfig } from '../../gb/GB.ts'
import { View, getGbSampleTypes } from '../../gb/view/View.ts'
import { SectionsRenderer } from '../../gb/view/SectionsRenderer.ts'

/**
 Tests:
	- single-cell selection matches sample and experiment names exactly, without combined results
	- the single-cell tile is left out when cell-cell communication is the only single-cell data of a sample
	- the RNA splicing tile is of a dataset with junctions
	- the RNA splicing tile expands to a genome browser of the junction track of the sample alone
	- the browser of the RNA splicing tile offers the mutation track of the sample
	- a sample without mutation data that has assays is told from a sample with events and from an error
	- the assays of a dataset are those of its tools of a sample and of its terms
 */

tape('\n', function (test) {
	test.comment('-***- plots/sampleView.tiles -***-')
	test.end()
})

tape('single-cell selection matches sample and experiment names exactly, without combined results', function (test) {
	const map = getSingleCellItemMap([
		{ sample: 'All_leukemic_cells', isMetaResult: true },
		{ sample: 'S1' },
		{
			sample: 'S2',
			experiments: [
				{ experimentID: 'E1', sampleName: 'S2_a' },
				{ experimentID: 'E2', sampleName: 'S2_b' }
			]
		}
	])
	test.deepEqual(map.get('S1'), { sID: 'S1' }, 'Should select a sample without experiments by its name.')
	test.deepEqual(map.get('S2'), { sID: 'S2', eID: 'E1' }, 'Should select the first experiment of a sample.')
	test.deepEqual(map.get('S2_b'), { sID: 'S2_b', eID: 'E2' }, 'Should select an experiment by its own sample name.')
	test.notOk(map.has('All_leukemic_cells'), 'Should leave out combined results.')
	test.notOk(map.has('s1'), 'Should match names exactly, not ignoring case.')
	test.end()
})

tape(
	'the single-cell tile is left out when cell-cell communication is the only single-cell data of a sample',
	function (test) {
		test.ok(
			isOnlyLRPlot([{ name: 'ligandReceptor' }]),
			'Should be true when the ligand-receptor plot is the only plot.'
		)
		test.notOk(
			isOnlyLRPlot([{ name: 'umap' }, { name: 'ligandReceptor' }]),
			'Should be false when the sample has another plot: the single-cell tile is shown too.'
		)
		test.notOk(isOnlyLRPlot([{ name: 'umap' }]), 'Should be false without the ligand-receptor plot.')
		test.notOk(isOnlyLRPlot([]), 'Should be false for a sample without any plot.')
		test.end()
	}
)

tape('the RNA splicing tile is of a dataset with junctions', function (test) {
	const getTool = (queries: any) => getSampleTools({ queries }).find(t => t.key == 'rnaSplicing')
	const tool = getTool({ junction: {} })
	test.equal(tool?.title, 'RNA splicing', 'Should have the tile on a dataset with junctions.')
	test.equal(tool?.scope, 'sample', 'Should be of the chosen sample.')
	test.notOk(getTool({ geneExpression: {} }), 'Should have no tile on a dataset without junctions.')
	test.end()
})

tape(
	'the RNA splicing tile expands to a genome browser of the junction track of the sample alone',
	async function (test) {
		const sample = { sampleId: 1, sampleName: 'S1' }
		const tool = getSampleTools({ queries: { junction: {} } }).find(t => t.key == 'rnaSplicing')!
		const mounted: { holder: any; key: string; config: any }[] = []
		const termdbConfig = getTermdbConfig()
		const ctx: any = {
			termdbConfig,
			mountChildPlot: async (holder, key, config) => void mounted.push({ holder, key, config })
		}
		const holder = document.createElement('div')
		await tool.renderExpanded(holder, {}, [sample], ctx, sample)
		test.equal(mounted.length, 1, 'Should mount one child plot.')
		const { key, config } = mounted[0]
		test.equal(mounted[0].holder, holder, 'Should mount it in the expanded tile.')
		test.equal(key, 'rnaSplicing:S1', 'Should key the child plot by the sample, so that each sample keeps its own.')
		test.equal(config.chartType, 'genomeBrowser', 'Should be a genome browser.')

		const own = await getBrowser({ chartType: 'genomeBrowser', sampleTypes: [2] }, termdbConfig)
		test.ok(
			own.tklst.length > 1 && own.sections.length > 1 && own.sampleTypes,
			'Should have, in the browser of the dataset, tracks and choices of the samples of the dataset.'
		)

		const browser = await getBrowser({ ...config, sampleTypes: [2] }, termdbConfig)
		test.deepEqual(
			browser.tklst.map(t => [t.type, t.dslabel, t.sampleName]),
			[['j2', 'ds', 'S1']],
			'Should have the junction track of the sample as the only track.'
		)
		test.deepEqual(
			browser.sections,
			['Mutation'],
			'Should have no checkbox of a track of the samples of the dataset, only that of the mutations of the sample.'
		)
		test.equal(browser.sampleTypes, undefined, 'Should not choose sample types.')
		test.end()
	}
)

tape('the browser of the RNA splicing tile offers the mutation track of the sample', async function (test) {
	const sample = { sampleId: 1, sampleName: 'S1' }
	const termdbConfig = getTermdbConfig()
	const config = getSplicingGbConfig(sample, { termdbConfig })
	test.deepEqual(
		config.snvindel,
		{ sampleTypes: [2, 3], shown: false, sampleName: 'S1' },
		'Should have the mutation query of the dataset, hidden, and of the sample.'
	)
	config.snvindel!.sampleTypes.push(4)
	test.deepEqual(termdbConfig.queries.snvindel.sampleTypes, [2, 3], 'Should not share it with the dataset config.')

	const hidden = await getBrowser(config, termdbConfig)
	test.deepEqual(hidden.sections, ['Mutation'], 'Should have the Mutation checkbox, to show the track.')
	test.deepEqual(
		hidden.tklst.map(t => t.type),
		['j2'],
		'Should not show the mutation track to start with.'
	)

	const shown = await getBrowser({ ...config, snvindel: { ...config.snvindel, shown: true } }, termdbConfig)
	test.deepEqual(
		shown.tklst.map(t => [t.type, t.dslabel, t.sampleName]),
		[
			['mds3', 'ds', 'S1'],
			['j2', 'ds', 'S1']
		],
		'Should show the mutation track of the sample, once switched on, with its junction track.'
	)

	test.equal(
		getSplicingGbConfig(sample, { termdbConfig }, undefined, true).snvindel?.shown,
		true,
		'Should show the mutation track to start with when asked to.'
	)

	for (const [name, snvindel] of [
		['without mutations', undefined],
		['whose mutation track is of data computed for groups', { details: { groups: [] } }]
	] as [string, any][]) {
		const c = getSplicingGbConfig(sample, { termdbConfig: { queries: { junction: {}, snvindel } } })
		test.equal(c.snvindel, null, `Should not offer the mutation track on a dataset ${name}.`)
		const browser = await getBrowser(c, { queries: { junction: {}, snvindel } })
		test.deepEqual(browser.sections, [], `Should have no section on a dataset ${name}.`)
	}
	test.end()
})

tape(
	'a sample without mutation data that has assays is told from a sample with events and from an error',
	function (test) {
		const error = 'no mutation data for this sample'
		const events = { mlst: [{ dt: 1 }] }
		test.deepEqual(
			toSampleMutations(events),
			{ kind: 'events', data: events },
			'Should give the response of a sample with events.'
		)
		test.deepEqual(
			toSampleMutations({ mlst: [] }),
			{ kind: 'events', data: { mlst: [] } },
			'Should give the response of a sample with a list of no events.'
		)
		test.deepEqual(
			toSampleMutations({ status: 400, error, assayDts: [1, 4] }),
			{ kind: 'assayed', assayDts: [1, 4] },
			'Should give the assays of a sample without mutation data.'
		)
		const getError = (response: any) => {
			try {
				toSampleMutations(response)
			} catch (e) {
				return e
			}
		}
		test.equal(
			getError({ status: 400, error, assayDts: [] }),
			error,
			'Should throw the error of a sample without an assay.'
		)
		test.equal(
			getError({ status: 400, error }),
			error,
			'Should throw the error of a dataset that does not tell the assays.'
		)
		test.equal(getError({}), 'data.mlst is not array', 'Should throw for a response without events.')
		test.equal(
			getAssayedNote([1, 4, 2]),
			'No alterations found. Assayed for: SNV/indel, CNV, Fusion RNA',
			'Should name the assays in the note of the tile.'
		)
		test.end()
	}
)

/** a dataset with every kind of track and choice of samples that the genome browser has by default */
function getTermdbConfig() {
	return {
		sampleTypes: {
			1: { name: 'Patient', plural_name: 'patients', parent_id: null },
			2: { name: 'Diagnosis', plural_name: 'diagnosis samples', parent_id: 1 },
			3: { name: 'Relapse', plural_name: 'relapse samples', parent_id: 1 }
		},
		queries: {
			snvindel: { sampleTypes: [2, 3] },
			svfusion: { dtLst: [2] },
			junction: { sampleTypes: [2, 3] },
			trackLst: { facets: [{ name: 'Tracks' }] },
			ld: { tracks: [{ name: 'LD', shown: true }] }
		}
	}
}

/** the tracks, sections of the control panel and sample types of the genome browser of a config, on a dataset */
async function getBrowser(config: any, termdbConfig: any) {
	const app = { vocabApi: { termdbConfig, get_variantFilter: async () => ({}) } }
	const plot = await getPlotConfig(config, app, 0)
	const state = { config: plot, vocab: { dslabel: 'ds' }, sampleTypes: getGbSampleTypes(plot, termdbConfig) }
	const tklst = await new View(state, null, null, {}, app, {}).generateTracks()
	const sections = new SectionsRenderer(state, {}, app, {}).getSections().map(s => s.label)
	return { tklst, sections, sampleTypes: state.sampleTypes }
}

tape('the assays of a dataset are those of its tools of a sample and of its terms', function (test) {
	const termdbConfig = {
		queries: {
			singleSampleMutation: { driverRank: true },
			singleSampleGenomeQuantification: { MethylationArray: {} },
			swimmer: {},
			singleCell: { LR: {} },
			junction: {}
		},
		termCollections: [
			{ name: 'Cell abundance', type: 'numeric', termlst: [] },
			{ name: 'Mutation Signature', type: 'numeric', termlst: [] }
		],
		scatterplots: [{ name: 'UMAP' }],
		sampleView: {
			outliers: { ssGSEA: true, geneExpression: true },
			termGrids: [{ name: 'Marker levels', assay: 'CyTOF' }, { name: 'Protein levels' }],
			assays: [
				{ name: 'TCR', termIds: ['t1', 't2'] },
				{ name: 'CyTOF', termIds: ['t3'] }
			]
		}
	}
	const getAssays = (config: any) =>
		getSampleAssays(getSampleTools(config), config).map(assay => [
			assay.name,
			assay.tools.map(tool => tool.key),
			assay.termIds
		])
	test.deepEqual(
		getAssays(termdbConfig),
		[
			['DNA alteration', ['disco', 'drivers', 'termCollection:Mutation Signature'], []],
			['Gene expression', ['outliers:ssGSEA', 'outliers:geneExpression', 'rnaSplicing'], []],
			['scRNA', ['singleCell', 'ligandReceptor'], []],
			['Cell abundance', ['termCollection:Cell abundance'], []],
			['CyTOF', ['termGrid:Marker levels'], ['t3']],
			['Protein levels', ['termGrid:Protein levels'], []],
			['Methylation Array', ['ssgq:MethylationArray'], []],
			['TCR', [], ['t1', 't2']]
		],
		'Should have the assays of the tools of all datasets first, each with its tools in the order of the tiles, then an assay per other tool of a sample, by the name that the dataset gives it or else by its title, with the terms that the dataset gives an assay of that name, then the assays of terms alone; and none of a tool of all shown samples.'
	)
	test.deepEqual(
		getAssays({ queries: { junction: {} }, sampleView: { outliers: { geneExpression: true } } }),
		[['Gene expression', ['outliers:geneExpression', 'rnaSplicing'], []]],
		'Should only have the assays that the dataset has a tool of.'
	)
	test.deepEqual(getAssays({}), [], 'Should have no assay for a dataset without a tool of a sample.')
	test.end()
})
