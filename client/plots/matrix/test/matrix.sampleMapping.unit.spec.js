import tape from 'tape'
import { getPlotConfig } from '../matrix.config'
import { getMatrixRequestOpts } from '../matrix.data'
import { getRootSampleTypeName } from '../matrix.controls.samples'

const app = { vocabApi: { termdbConfig: { hasSampleAncestry: true } } }

async function getConfig(settings = {}, appWithTermdbConfig = app) {
	return getPlotConfig({ settings: { matrix: settings } }, appWithTermdbConfig)
}

tape('matrix sample mapping default and legacy root setting', async test => {
	const defaultConfig = await getConfig()
	test.equal(defaultConfig.settings.matrix.sampleMapping, 'parentToChildren', 'defaults to parent-to-children mapping')

	const noAncestryConfig = await getConfig({}, { vocabApi: { termdbConfig: { hasSampleAncestry: false } } })
	test.equal(
		noAncestryConfig.settings.matrix.sampleMapping,
		null,
		'disables mapping when sample ancestry is unavailable'
	)

	const legacyConfig = await getConfig({ mapChildren2Root: true })
	test.equal(legacyConfig.settings.matrix.sampleMapping, 'childrenToParent', 'migrates legacy root mapping')
	test.notOk('mapChildren2Root' in legacyConfig.settings.matrix, 'removes the legacy setting')

	const configWithBothSettings = await getConfig({
		mapChildren2Root: true,
		sampleMapping: 'parentToChildren'
	})
	test.equal(configWithBothSettings.settings.matrix.sampleMapping, 'parentToChildren', 'prefers the new setting')
	test.end()
})

tape('matrix request uses sample mapping only for ancestry-enabled datasets', async test => {
	const state = {
		filter: {},
		filter0: {},
		config: { settings: { matrix: { maxGenes: 50 } } }
	}
	const config = {
		termgroups: [],
		settings: { matrix: { sampleMapping: 'childrenToParent' } }
	}
	const matrix = {
		chartType: 'matrix',
		app: { vocabApi: { termdbConfig: { hasSampleAncestry: true } } }
	}

	test.equal(
		getMatrixRequestOpts.call(matrix, state, config).sampleMapping,
		'childrenToParent',
		'passes the selected mapping to the request'
	)
	matrix.chartType = 'hierCluster'
	test.equal(
		getMatrixRequestOpts.call(matrix, state, config).sampleMapping,
		'childrenToParent',
		'passes the selected mapping for hierarchical clustering'
	)

	matrix.app.vocabApi.termdbConfig.hasSampleAncestry = false
	const optsWithoutAncestry = getMatrixRequestOpts.call(matrix, state, config)
	test.notOk('sampleMapping' in optsWithoutAncestry, 'omits sample mapping when sample ancestry is unavailable')
	test.end()
})

tape('getRootSampleTypeName() names the root sample type of a sample hierarchy', test => {
	// case 1 > visit 2 > tissue 3 > sample 4: more than one sample type is a parent
	const sampleTypes = {
		1: { name: 'case', parent_id: null },
		2: { name: 'visit', parent_id: 1 },
		3: { name: 'Bone Marrow', parent_id: 2 },
		4: { name: 'CD138pos', parent_id: 3 }
	}
	test.equal(
		getRootSampleTypeName({ hasSampleAncestry: true, sampleTypes }),
		'Case',
		'should give the capitalized name of the root sample type of a multilevel hierarchy'
	)
	test.equal(
		getRootSampleTypeName({ hasSampleAncestry: false, sampleTypes }),
		undefined,
		'should give no name without sample ancestry'
	)
	test.throws(
		() => getRootSampleTypeName({ hasSampleAncestry: true, sampleTypes: { 2: { name: 'visit', parent_id: 1 } } }),
		/missing root sample type name/,
		'should throw when the root sample type is not defined'
	)
	test.end()
})
