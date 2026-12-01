import tape from 'tape'
import { getPlotConfig, mayAdjustConfig, isScatterToggleVisible, isViolinToggleVisible } from '../summary.ts'

/*
Tests:
	mayAdjustConfig() - categorical termCollection should set childType to barchart
	mayAdjustConfig() - numeric termCollection without childType should default to violin
	mayAdjustConfig() - numeric termCollection with boxplot childType should preserve boxplot
	mayAdjustConfig() - numeric termCollection with barchart childType should overwrite to violin
	mayAdjustConfig() - two continuous terms should set childType to sampleScatter
	mayAdjustConfig() - single continuous term should default to violin
	mayAdjustConfig() - discrete terms should default to barchart
	isScatterToggleVisible() - shows the toggle only when both terms are numeric
	isViolinToggleVisible() - shows the toggle when a term is numeric, unless the ds hides violin
	getPlotConfig().mayAdjustConfig() - replaces a hidden violin with a boxplot
*/

/*************************
 reusable helper functions
**************************/

// Create minimal term wrapper for testing
function createTermWrapper(type: string, mode?: string) {
	const tw: any = {
		term: {
			type,
			id: 'test-term',
			name: 'Test Term',
			values: {}
		}
	}
	if (mode) {
		tw.q = { mode }
	}
	return tw
}

// Create termCollection term wrapper
function createTermCollectionWrapper(memberType: 'categorical' | 'numeric') {
	return {
		term: {
			type: 'termCollection',
			id: 'test-collection',
			name: 'Test Collection',
			memberType,
			termlst: [
				{
					id: 'member1',
					name: 'Member 1',
					type: memberType == 'numeric' ? 'float' : 'categorical',
					values: {}
				}
			],
			values: {}
		},
		q: { mode: memberType == 'numeric' ? 'continuous' : 'discrete' }
	}
}

function createFractionWrapper(mode: 'continuous' | 'discrete' = 'continuous') {
	const tw: any = createTermCollectionWrapper('numeric')
	tw.type = 'TermCollectionTWFraction'
	tw.q =
		mode === 'continuous'
			? { mode, denominators: ['member1'], numerators: ['member1'] }
			: {
					mode,
					type: 'custom-bin',
					lst: [
						{ startunbounded: true, stop: 0.5 },
						{ start: 0.5, stopunbounded: true, startinclusive: true }
					],
					denominators: ['member1'],
					numerators: ['member1']
			  }
	return tw
}

// Create a minimal config object for testing
function createConfig(term, term2?, childType?) {
	return {
		chartType: 'summary',
		childType: childType || 'barchart',
		term,
		term2,
		groups: [],
		settings: {}
	}
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- plots/summary -***-')
	test.end()
})

tape('mayAdjustConfig() - categorical termCollection should set childType to barchart', test => {
	test.plan(1)

	const opts = {}
	const term = createTermCollectionWrapper('categorical')
	const config = createConfig(term)

	mayAdjustConfig(config, opts)

	test.equal(config.childType, 'barchart', 'Should set childType to barchart for categorical termCollection')
})

tape('mayAdjustConfig() - numeric termCollection without childType should default to violin', test => {
	test.plan(1)

	const opts = {}
	const term = createTermCollectionWrapper('numeric')
	const config = createConfig(term, undefined, undefined)

	mayAdjustConfig(config, opts)

	test.equal(config.childType, 'violin', 'Should default to violin for numeric termCollection without childType')
})

tape('mayAdjustConfig() - numeric termCollection with boxplot childType should preserve boxplot', test => {
	test.plan(1)

	const opts = {}
	const term = createTermCollectionWrapper('numeric')
	const config = createConfig(term, undefined, 'boxplot')

	mayAdjustConfig(config, opts)

	test.equal(
		config.childType,
		'boxplot',
		'Should preserve boxplot childType for numeric termCollection when explicitly set'
	)
})

tape('mayAdjustConfig() - numeric termCollection with barchart childType should overwrite to violin', test => {
	test.plan(1)

	const opts = {}
	const term = createTermCollectionWrapper('numeric')
	const config = createConfig(term, undefined, 'barchart')

	mayAdjustConfig(config, opts)

	test.equal(config.childType, 'violin', 'Should overwrite barchart to violin for numeric termCollection (wrong type)')
})

tape('mayAdjustConfig() - numeric termCollection with violin childType should preserve violin', test => {
	test.plan(1)

	const opts = {}
	const term = createTermCollectionWrapper('numeric')
	const config = createConfig(term, undefined, 'violin')

	mayAdjustConfig(config, opts)

	test.equal(config.childType, 'violin', 'Should preserve violin childType for numeric termCollection')
})

tape('mayAdjustConfig() - categorical termCollection should always be barchart even if childType provided', test => {
	test.plan(1)

	const opts = {}
	const term = createTermCollectionWrapper('categorical')
	const config = createConfig(term, undefined, 'violin')

	mayAdjustConfig(config, opts)

	test.equal(
		config.childType,
		'barchart',
		'Should overwrite to barchart for categorical termCollection regardless of provided childType'
	)
})

tape('mayAdjustConfig() - two continuous terms should set childType to sampleScatter', test => {
	test.plan(1)

	const opts = {}
	const term = createTermWrapper('float', 'continuous')
	const term2 = createTermWrapper('float', 'continuous')
	const config = createConfig(term, term2)

	mayAdjustConfig(config, opts)

	test.equal(config.childType, 'sampleScatter', 'Should set childType to sampleScatter for two continuous terms')
})

tape('mayAdjustConfig() - single continuous term without termCollection should default to violin', test => {
	test.plan(1)

	const opts = {}
	const term = createTermWrapper('float', 'continuous')
	const config = createConfig(term, undefined, undefined)

	mayAdjustConfig(config, opts)

	test.equal(config.childType, 'violin', 'Should default to violin for single continuous term')
})

tape('mayAdjustConfig() - discrete terms should default to barchart', test => {
	test.plan(1)

	const opts = {}
	const term = createTermWrapper('categorical', 'discrete')
	const config = createConfig(term, undefined, undefined)

	mayAdjustConfig(config, opts)

	test.equal(config.childType, 'barchart', 'Should default to barchart for discrete terms')
})

tape('mayAdjustConfig() - continuous fraction collection behaves as one numeric term', test => {
	const config = createConfig(createFractionWrapper(), undefined, 'barchart')
	mayAdjustConfig(config, {})
	test.equal(config.childType, 'violin', 'routes a single continuous fraction to a scalar violin')
	test.end()
})

tape('mayAdjustConfig() - two continuous fraction/numeric terms use scatter', test => {
	const config = createConfig(createFractionWrapper(), createTermWrapper('float', 'continuous'))
	mayAdjustConfig(config, {})
	test.equal(config.childType, 'sampleScatter', 'routes two scalar continuous terms to scatter')
	test.end()
})

tape('getPlotConfig() applies opts.getPlotConfig_mutateSummary before validating and filling terms', async test => {
	test.plan(3)
	let callbackCalls = 0
	const app: any = {
		opts: {
			getPlotConfig_mutateSummary: async opts => {
				callbackCalls++
				await Promise.resolve()
				opts.term = createTermWrapper('categorical', 'discrete')
			}
		},
		vocabApi: {
			termdbConfig: { uiLabels: {} },
			getTwMinCopy: tw => tw
		},
		getState: () => ({ termdbConfig: {} })
	}

	const config = await getPlotConfig({}, app)

	test.equal(callbackCalls, 1, 'calls the Mass summary-config mutator once')
	test.equal(config.term.term.id, 'test-term', 'uses the primary term supplied asynchronously by the mutator')
	test.equal(config.childType, 'barchart', 'returns a valid summary config after applying the mutation')
})

/*
	isScatterToggleVisible() — the summary "Scatter" toggle plots term against term2, so it is shown
	whenever both terms are numeric, regardless of the chart types enabled for the cohort.
*/

const numericTw = { term: { type: 'float', id: 'x', name: 'X', values: {} } }
const categoricalTw = { term: { type: 'categorical', id: 'c', name: 'C', values: {} } }

tape('isScatterToggleVisible: shows the toggle only when both terms are numeric', test => {
	test.equal(isScatterToggleVisible(numericTw, numericTw), true, 'two numeric terms -> visible')
	test.equal(isScatterToggleVisible(numericTw, categoricalTw), false, 'a non-numeric term2 -> hidden')
	test.equal(isScatterToggleVisible(categoricalTw, numericTw), false, 'a non-numeric term -> hidden')
	test.equal(isScatterToggleVisible(numericTw, undefined), false, 'no term2 -> hidden')
	test.end()
})

tape('isViolinToggleVisible() - shows the toggle when a term is numeric, unless the ds hides violin', test => {
	test.equal(isViolinToggleVisible(numericTw, undefined, {}), true, 'numeric term -> visible')
	test.equal(isViolinToggleVisible(categoricalTw, numericTw, {}), true, 'numeric term2 -> visible')
	test.equal(isViolinToggleVisible(categoricalTw, undefined, {}), false, 'no numeric term -> hidden')
	const hidden = { hiddenSummaryCharts: ['violin'] }
	test.equal(isViolinToggleVisible(numericTw, undefined, hidden), false, 'numeric term, ds hides violin -> hidden')
	test.equal(isViolinToggleVisible(categoricalTw, numericTw, hidden), false, 'numeric term2, ds hides violin -> hidden')
	test.end()
})

tape('getPlotConfig().mayAdjustConfig() - replaces a hidden violin with a boxplot', async test => {
	for (const [hiddenSummaryCharts, expected] of [
		[['violin'], 'boxplot'],
		[undefined, 'violin']
	] as [string[] | undefined, string][]) {
		const termdbConfig = { uiLabels: {}, hiddenSummaryCharts }
		const app: any = {
			opts: {},
			vocabApi: { termdbConfig, getTwMinCopy: tw => tw },
			getState: () => ({ termdbConfig })
		}
		// a categorical term is used so that no data is requested, then is replaced with a continuous one
		const config: any = await getPlotConfig({ term: createTermWrapper('categorical', 'discrete') }, app)
		const label = `hiddenSummaryCharts=${JSON.stringify(hiddenSummaryCharts)}`
		config.term = createTermWrapper('float', 'continuous')
		config.mayAdjustConfig(config)
		test.equal(config.childType, expected, `default childType of a continuous term, ${label}`)
		config.childType = 'violin'
		config.mayAdjustConfig(config, { childType: 'violin' })
		test.equal(config.childType, expected, `explicit violin childType, ${label}`)
		config.childType = 'barchart'
		config.mayAdjustConfig(config, { childType: 'barchart' })
		test.equal(config.childType, 'barchart', `explicit barchart childType, ${label}`)
	}
	test.end()
})
