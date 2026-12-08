import tape from 'tape'
import { getAllowedTermTypesForUseCase, getAllowedTabs, useCasesExcluded } from '../TermTypeSearch'
import { TermTypeGroups, typeGroup } from '#shared/terms.js'
import { TermTypes } from '#types'

/*
Tests:
	getAllowedTabs() - basic tab creation for allowed term types
	getAllowedTabs() - SNP_LIST and SNP_LOCUS exclusion
	getAllowedTabs() - usecase filtering for survival with detail=term
	getAllowedTabs() - usecase filtering for sunburst
	getAllowedTabs() - usecase filtering for regression with detail=independent
	getAllowedTabs() - regression should only allow non-dictionary term types as independent variables
	getAllowedTabs() - usecase filtering for dataDownload
	getAllowedTabs() - usecase filtering for sampleScatter with numeric detail
	getAllowedTabs() - a ligandReceptor term is offered where a numeric value of a sample can be used
	getAllowedTabs() - term type group deduplication
	getAllowedTabs() - GENE_VARIANT custom label generation
	getAllowedTabs() - should throw for invalid term type without group
	getAllowedTabs() - the pathway terms of a single-cell plot get the "Cell Communication" tab
	getAllowedTabs() - numeric termCollection should show up in dictionary usecase
	getAllowedTabs() - numeric termCollection should show up for a usecase excluding collections, in fraction mode
	getAllowedTabs() - termCollection should stay hidden for a usecase excluding collections, without fraction mode
*/

/*************************
 reusable helper functions
**************************/

// Default state structure with usecase
function getDefaultState(overrides: { [key: string]: any } = {}) {
	const state: { [key: string]: any } = Object.assign(
		{
			vocab: { genome: 'hg38-test', dslabel: 'TermdbTest' },
			tree: { usecase: { target: 'default', detail: 'term' } },
			selectedTerms: []
		},
		overrides
	)
	return state
}

type MockSelfArg = {
	allowedTermTypes: string[]
	queries?: any
	termCollections?: any[]
	termCollectionSelectionMode?: 'fraction'
	termType2terms?: any
}

// Create minimal mock for 'self' parameter needed by getAllowedTabs()
function getMockSelf(opts: MockSelfArg) {
	return {
		types: opts.allowedTermTypes,
		app: {
			// mimics the termdb app opts, where the selection mode is supplied by the caller
			opts: { tree: { termCollectionSelectionMode: opts.termCollectionSelectionMode } },
			vocabApi: {
				termdbConfig: {
					allowedTermTypes: opts.allowedTermTypes,
					queries: opts.queries || {},
					termCollections: opts.termCollections,
					termType2terms: opts.termType2terms
				}
			}
		},
		termCollectionSelectionMode: opts.termCollectionSelectionMode,
		useCasesExcluded,
		setTermTypeGroup: () => {} // Mock callback function
	}
}

function mockSelfAndState(opts: MockSelfArg, stateOverrides = {}) {
	const state = getDefaultState(stateOverrides)
	const self = getMockSelf(opts)
	// below simulates what's done in the store constructor
	state.allowedTermTypes = getAllowedTermTypesForUseCase(state, self.app)
	// below simulates what's done in TermTypeSearch.init()
	self.types = state.allowedTermTypes
	return { self, state }
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- termdb/TermTypeSearch.unit -***-')
	test.end()
})

tape('getAllowedTabs() - basic tab creation for allowed term types', test => {
	const { self, state } = mockSelfAndState({
		allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.INTEGER],
		queries: {}
	})

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should create one tab for DICTIONARY_VARIABLES group')
	test.equal(
		tabs[0].termTypeGroup,
		TermTypeGroups.DICTIONARY_VARIABLES,
		'Both CATEGORICAL and INTEGER should map to DICTIONARY_VARIABLES group'
	)
	test.equal(tabs[0].label, TermTypeGroups.DICTIONARY_VARIABLES, 'Tab label should match term type group')
	test.end()
})

tape('getAllowedTabs() - SNP_LIST and SNP_LOCUS exclusion', test => {
	const { self, state } = mockSelfAndState({
		allowedTermTypes: [TermTypes.SNP_LIST, TermTypes.SNP_LOCUS, TermTypes.CATEGORICAL],
		queries: {}
	})
	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should exclude SNP_LIST and SNP_LOCUS from tabs')
	test.equal(tabs[0].termTypeGroup, TermTypeGroups.DICTIONARY_VARIABLES, 'Should only include CATEGORICAL in tabs')

	test.end()
})

tape('getAllowedTabs() - usecase filtering for survival with detail=term', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.METABOLITE_INTENSITY, TermTypes.GENE_EXPRESSION],
			queries: {}
		},
		{ tree: { usecase: { target: 'survival', detail: 'term' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should only allow DICTIONARY_VARIABLES for survival with detail=term')
	test.equal(tabs[0].termTypeGroup, TermTypeGroups.DICTIONARY_VARIABLES, 'Should exclude non-dictionary term types')

	test.end()
})

tape('getAllowedTabs() - usecase filtering for cuminc with detail=term', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.METABOLITE_INTENSITY, TermTypes.GENE_EXPRESSION],
			queries: {}
		},
		{ tree: { usecase: { target: 'cuminc', detail: 'term' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should only allow DICTIONARY_VARIABLES for cuminc with detail=term')
	test.equal(tabs[0].termTypeGroup, TermTypeGroups.DICTIONARY_VARIABLES, 'Should exclude non-dictionary term types')

	test.end()
})

tape('getAllowedTabs() - usecase filtering for sunburst', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [
				TermTypes.CATEGORICAL,
				TermTypes.GENE_VARIANT,
				TermTypes.GENE_EXPRESSION,
				TermTypes.METABOLITE_INTENSITY
			],
			queries: { snvindel: { dt: 1 }, cnv: {}, svfusion: {} }
		},
		{ tree: { usecase: { target: 'sunburst' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should only allow DICTIONARY_VARIABLES for sunburst')
	test.equal(tabs[0].termTypeGroup, TermTypeGroups.DICTIONARY_VARIABLES, 'Should exclude non-dictionary term types')

	test.end()
})

tape('getAllowedTabs() - usecase filtering for regression with detail=independent', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.GENE_VARIANT, TermTypes.GENE_EXPRESSION, TermTypes.SNP],
			queries: {
				snvindel: { dt: 1 }
			}
		},
		{ tree: { usecase: { target: 'regression', detail: 'independent' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 3, 'Should allow multiple term type groups for regression with detail=independent')
	const groups = tabs.map(t => t.termTypeGroup)
	test.ok(groups.includes(TermTypeGroups.DICTIONARY_VARIABLES), 'Should include DICTIONARY_VARIABLES')
	test.ok(groups.includes(TermTypeGroups.MUTATION_CNV_FUSION), 'Should include MUTATION_CNV_FUSION for GENE_VARIANT')
	test.ok(groups.includes(TermTypeGroups.GENE_EXPRESSION), 'Should include GENE_EXPRESSION')
	test.notOk(groups.includes(TermTypeGroups.SNP), 'Should exclude SNP for regression')

	test.end()
})

tape('getAllowedTabs() - usecase filtering for regression with detail=outcome', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.GENE_VARIANT, TermTypes.GENE_EXPRESSION],
			queries: {
				snvindel: { dt: 1 }
			}
		},
		{ tree: { usecase: { target: 'regression', detail: 'outcome' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should only allow DICTIONARY_VARIABLES for regression with detail=outcome')
	test.equal(
		tabs[0].termTypeGroup,
		TermTypeGroups.DICTIONARY_VARIABLES,
		'Should exclude GENE_VARIANT and GENE_EXPRESSION when detail != independent'
	)

	test.end()
})

tape('getAllowedTabs() - regression should only allow non-dictionary term types as independent variables', test => {
	/* the regression outcome must be a dictionary term, so the tabs of these non-dictionary
	types must only show for detail=independent. listed literally, instead of derived from
	isNonDictionaryType(), so that the expected term types are asserted and not just restated */
	const independentOnlyTypes = [
		TermTypes.GENE_VARIANT,
		TermTypes.GENE_EXPRESSION,
		TermTypes.ISOFORM_EXPRESSION,
		TermTypes.DNA_METHYLATION,
		TermTypes.SSGSEA,
		TermTypes.METABOLITE_INTENSITY,
		TermTypes.PROTEOME_ABUNDANCE,
		TermTypes.PSEUDOBULK,
		TermTypes.JUNCTION
	]
	const opts = {
		allowedTermTypes: [TermTypes.CATEGORICAL, ...independentOnlyTypes],
		queries: { snvindel: { dt: 1 } } // required for the GENE_VARIANT tab to be labeled
	}

	for (const detail of ['outcome', 'independent']) {
		const { self, state } = mockSelfAndState(opts, { tree: { usecase: { target: 'regression', detail } } })
		const groups = getAllowedTabs(state, self).map(t => t.termTypeGroup)

		test.ok(groups.includes(TermTypeGroups.DICTIONARY_VARIABLES), `Should include DICTIONARY_VARIABLES for ${detail}`)
		for (const type of independentOnlyTypes) {
			test.equal(
				groups.includes(typeGroup[type]),
				detail == 'independent',
				`Should ${detail == 'independent' ? 'include' : 'exclude'} ${typeGroup[type]} for regression ${detail}`
			)
		}
	}

	test.end()
})

tape('getAllowedTabs() - usecase filtering for dataDownload', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.SNP, TermTypes.GENE_VARIANT],
			queries: {
				snvindel: { dt: 1 }
			}
		},
		{ tree: { usecase: { target: 'dataDownload', detail: '' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should exclude both SNP and GENE_VARIANT for dataDownload')
	const groups = tabs.map(t => t.termTypeGroup)
	test.ok(groups.includes(TermTypeGroups.DICTIONARY_VARIABLES), 'Should include DICTIONARY_VARIABLES')
	test.notOk(groups.includes(TermTypeGroups.MUTATION_CNV_FUSION), 'Should exclude MUTATION_CNV_FUSION for dataDownload')

	test.end()
})

tape('getAllowedTabs() - usecase filtering for sampleScatter with numeric detail', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.INTEGER, TermTypes.FLOAT, TermTypes.METABOLITE_INTENSITY],
			queries: {}
		},
		{ tree: { usecase: { target: 'sampleScatter', detail: 'numeric' } } }
	)

	const tabs = getAllowedTabs(state, self)

	const groups = tabs.map(t => t.termTypeGroup)
	test.ok(
		groups.includes(TermTypeGroups.DICTIONARY_VARIABLES),
		'Should include DICTIONARY_VARIABLES with numeric types'
	)
	test.ok(
		groups.includes(TermTypeGroups.METABOLITE_INTENSITY),
		'Should include METABOLITE_INTENSITY for numeric detail'
	)

	test.end()
})

tape('getAllowedTabs() - a ligandReceptor term is offered where a numeric value of a sample can be used', test => {
	const hasTab = (usecase: { target: string; detail?: string }) => {
		const { self, state } = mockSelfAndState(
			{ allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.LIGAND_RECEPTOR] },
			{ tree: { usecase } }
		)
		return getAllowedTabs(state, self).some(tab => tab.termTypeGroup == TermTypeGroups.LIGAND_RECEPTOR)
	}
	const offered = [
		{ target: 'dictionary' },
		{ target: 'summary' },
		{ target: 'barchart' },
		{ target: 'violin' },
		{ target: 'filter' },
		{ target: 'matrix' },
		{ target: 'facet' },
		{ target: 'dataDownload' },
		{ target: 'sampleScatter', detail: 'numeric' },
		{ target: 'survival', detail: 'term2' },
		{ target: 'regression', detail: 'independent' },
		{ target: 'default' }
	]
	for (const usecase of offered)
		test.ok(hasTab(usecase), `Should offer the term for ${usecase.target}${usecase.detail ? ' ' + usecase.detail : ''}`)
	const notOffered = [
		// the plot takes terms of one other data type, or needs code for this one
		{ target: 'geneExpression' },
		{ target: 'isoformExpression' },
		{ target: 'metaboliteIntensity' },
		{ target: 'proteomeAbundance' },
		{ target: 'proteinView' },
		{ target: 'correlationVolcano' },
		{ target: 'numericDictTermCluster' },
		{ target: 'termCollections' },
		{ target: 'runChart2' },
		{ target: 'aggregateMatrix' },
		// a dictionary term only
		{ target: 'survival', detail: 'term' },
		{ target: 'regression', detail: 'outcome' },
		{ target: 'sunburst' }
	]
	for (const usecase of notOffered)
		test.notOk(
			hasTab(usecase),
			`Should not offer the term for ${usecase.target}${usecase.detail ? ' ' + usecase.detail : ''}`
		)
	test.end()
})

tape('getAllowedTabs() - term type group deduplication', test => {
	const { self, state } = mockSelfAndState({
		allowedTermTypes: [
			TermTypes.CATEGORICAL,
			TermTypes.INTEGER,
			TermTypes.FLOAT,
			TermTypes.CONDITION,
			TermTypes.SURVIVAL
		],
		queries: {}
	})

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should create only one tab even though multiple term types map to same group')
	test.equal(
		tabs[0].termTypeGroup,
		TermTypeGroups.DICTIONARY_VARIABLES,
		'All specified types should map to DICTIONARY_VARIABLES'
	)

	test.end()
})

tape('getAllowedTabs() - GENE_VARIANT custom label generation with snvindel', test => {
	const { self, state } = mockSelfAndState({
		allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.GENE_VARIANT],
		queries: {
			snvindel: { dt: 1 }
		}
	})

	const tabs = getAllowedTabs(state, self)

	const geneVariantTab = tabs.find(t => t.termTypeGroup == TermTypeGroups.MUTATION_CNV_FUSION)
	test.ok(geneVariantTab, 'Should create tab for GENE_VARIANT')
	test.equal(geneVariantTab?.label, 'Mutation', 'Should use "Mutation" label when only snvindel query is available')

	test.end()
})

tape('getAllowedTabs() - GENE_VARIANT custom label generation with multiple queries', test => {
	const { self, state } = mockSelfAndState({
		allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.GENE_VARIANT],
		queries: {
			snvindel: { dt: 1 },
			cnv: { dt: 2 },
			svfusion: { dt: 3 }
		}
	})

	const tabs = getAllowedTabs(state, self)

	const geneVariantTab = tabs.find(t => t.termTypeGroup == TermTypeGroups.MUTATION_CNV_FUSION)
	test.ok(geneVariantTab, 'Should create tab for GENE_VARIANT')
	test.equal(
		geneVariantTab?.label,
		'Mutation/CNV/Fusion',
		'Should join all available labels with "/" when multiple queries are available'
	)

	test.end()
})

tape('getAllowedTabs() - GENE_VARIANT without queries should skip tab creation', test => {
	const { self, state } = mockSelfAndState({
		allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.GENE_VARIANT],
		queries: {}
	})

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should only create tab for CATEGORICAL')
	test.equal(
		tabs[0].termTypeGroup,
		TermTypeGroups.DICTIONARY_VARIABLES,
		'Should not create tab for GENE_VARIANT without queries'
	)

	test.end()
})

tape('getAllowedTabs() - usecase exclusion using useCasesExcluded', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.SINGLECELL_CELLTYPE],
			queries: {}
		},
		{ tree: { usecase: { target: 'matrix', detail: '' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should exclude SINGLECELL_CELLTYPE for matrix usecase')
	test.equal(tabs[0].termTypeGroup, TermTypeGroups.DICTIONARY_VARIABLES, 'Should only include DICTIONARY_VARIABLES')

	test.end()
})

tape('getAllowedTabs() - usecase filtering for sampleScatter with singleCell special case', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.FLOAT, TermTypes.SINGLECELL_GENE_EXPRESSION, TermTypes.CATEGORICAL],
			queries: {}
		},
		{
			tree: {
				usecase: {
					target: 'sampleScatter',
					detail: 'numeric',
					specialCase: { type: 'singleCell' }
				}
			}
		}
	)

	const tabs = getAllowedTabs(state, self)

	const groups = tabs.map(t => t.termTypeGroup)
	test.ok(
		groups.includes(TermTypeGroups.SINGLECELL_GENE_EXPRESSION),
		'Should include single cell types for singleCell special case'
	)

	test.end()
})

tape('getAllowedTabs() - usecase filtering for sampleScatter without singleCell special case', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.FLOAT, TermTypes.SINGLECELL_GENE_EXPRESSION, TermTypes.CATEGORICAL],
			queries: {}
		},
		{
			tree: {
				usecase: {
					target: 'sampleScatter',
					detail: 'numeric'
				}
			}
		}
	)

	const tabs = getAllowedTabs(state, self)

	const groups = tabs.map(t => t.termTypeGroup)
	test.notOk(
		groups.includes(TermTypeGroups.SINGLECELL_GENE_EXPRESSION),
		'Should exclude single cell types when not in singleCell special case'
	)

	test.end()
})

tape('getAllowedTabs() - the pathway terms of a single-cell plot get the "Cell Communication" tab', test => {
	const pathwayTerm = (plot: string) => ({
		name: 'MIF, % of signaling sent',
		type: TermTypes.SINGLECELL_NUMERIC_VALUE,
		plot,
		lrPathway: { pathway: 'MIF', role: 'send' }
	})
	const nCount = { name: 'nCount', type: TermTypes.SINGLECELL_NUMERIC_VALUE, plot: 'tsne' }
	/** the tabs of the single-cell numeric terms, for the terms of a dataset and the plots of the sample */
	const getTabs = (terms: any[], plots?: string[]) => {
		const { self, state } = mockSelfAndState(
			{
				allowedTermTypes: [TermTypes.SINGLECELL_CELLTYPE, TermTypes.SINGLECELL_NUMERIC_VALUE],
				termType2terms: { [TermTypeGroups.SINGLECELL_NUMERIC_VALUE]: terms }
			},
			{
				tree: {
					usecase: {
						target: 'sampleScatter',
						detail: 'colorTW',
						specialCase: { type: 'singleCell', config: { sample: { sID: 's1', plots } } }
					}
				}
			}
		)
		const called: any[] = []
		self.setTermTypeGroup = (...args: any[]) => called.push(args)
		const tabs = getAllowedTabs(state, self).filter(t => t.termTypeGroup == TermTypeGroups.SINGLECELL_NUMERIC_VALUE)
		return { tabs, called }
	}

	const onlyPathways = getTabs([pathwayTerm('umap')])
	test.deepEqual(
		onlyPathways.tabs.map(t => t.label),
		['Cell Communication'],
		'should give only the "Cell Communication" tab when every term is of a pathway'
	)
	test.equal(onlyPathways.tabs[0].handler, 'singleCellLRPathway', 'should name the handler of the tab')
	test.equal(onlyPathways.tabs[0].termType, TermTypes.SINGLECELL_NUMERIC_VALUE, 'should keep the type of the terms')
	onlyPathways.tabs[0].callback()
	test.deepEqual(
		onlyPathways.called,
		[['singleCellLRPathway', TermTypeGroups.SINGLECELL_NUMERIC_VALUE]],
		'should open the tab with its handler'
	)

	const mixed = getTabs([pathwayTerm('umap'), nCount])
	test.deepEqual(
		mixed.tabs.map(t => [t.label, t.handler]),
		[
			['Cell Communication', 'singleCellLRPathway'],
			[TermTypeGroups.SINGLECELL_NUMERIC_VALUE, undefined]
		],
		'should give both tabs when there are other numeric terms too'
	)
	mixed.tabs[1].callback()
	test.deepEqual(
		mixed.called,
		[[TermTypes.SINGLECELL_NUMERIC_VALUE, TermTypeGroups.SINGLECELL_NUMERIC_VALUE]],
		'should open the tab of the other terms with the handler of the term type'
	)

	test.deepEqual(
		getTabs([nCount]).tabs.map(t => [t.label, t.handler]),
		[[TermTypeGroups.SINGLECELL_NUMERIC_VALUE, undefined]],
		'should give only the tab of the group when no term is of a pathway'
	)
	test.deepEqual(
		getTabs([pathwayTerm('umap'), nCount], ['tsne']).tabs.map(t => t.label),
		[TermTypeGroups.SINGLECELL_NUMERIC_VALUE],
		'should not give the "Cell Communication" tab when the plots of the sample have no pathway term'
	)
	test.deepEqual(
		getTabs([pathwayTerm('umap'), nCount], ['umap']).tabs.map(t => t.label),
		['Cell Communication'],
		'should give only the "Cell Communication" tab when the plots of the sample have only pathway terms'
	)
	test.end()
})

tape('getAllowedTabs() - should throw for invalid term type without group', test => {
	try {
		const { self, state } = mockSelfAndState({
			allowedTermTypes: ['invalidTermType'],
			queries: {}
		})
		getAllowedTabs(state, self)
		test.fail('Should throw error for term type without group mapping')
	} catch (e) {
		test.match(String(e), /no group for a term type/, 'Should throw expected error for invalid term type')
	}

	test.end()
})

tape('getAllowedTabs() - usecase filtering for multiple exclusions', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [
				TermTypes.CATEGORICAL,
				TermTypes.METABOLITE_INTENSITY,
				TermTypes.SINGLECELL_CELLTYPE,
				TermTypes.GENE_EXPRESSION
			],
			queries: {}
		},
		{ tree: { usecase: { target: 'facet', detail: '' } } }
	)

	const tabs = getAllowedTabs(state, self)

	const groups = tabs.map(t => t.termTypeGroup)
	test.equal(tabs.length, 3, 'Should filter out only excluded term type groups')
	test.ok(groups.includes(TermTypeGroups.DICTIONARY_VARIABLES), 'Should include DICTIONARY_VARIABLES')
	test.ok(groups.includes(TermTypeGroups.METABOLITE_INTENSITY), 'Should include METABOLITE_INTENSITY')
	test.notOk(groups.includes(TermTypeGroups.SINGLECELL_CELLTYPE), 'Should exclude SINGLECELL_CELLTYPE for facet')
	test.ok(groups.includes(TermTypeGroups.GENE_EXPRESSION), 'GENE_EXPRESSION is not excluded for facet usecase')

	test.end()
})

tape('getAllowedTabs() - callback execution', test => {
	const { self, state } = mockSelfAndState({
		allowedTermTypes: [TermTypes.CATEGORICAL],
		queries: {}
	})

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 1, 'Should create one tab')
	test.equal(typeof tabs[0].callback, 'function', 'Tab should have a callback function')

	test.end()
})

tape('getAllowedTabs() - numeric termCollection should show up in dictionary usecase', test => {
	const { self, state } = mockSelfAndState(
		{
			allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.TERM_COLLECTION],
			queries: {},
			termCollections: [
				{ name: 'Gene Expression Signature', type: 'numeric' },
				{ name: 'Assay Availability', type: 'categorical' }
			]
		},
		{ tree: { usecase: { target: 'dictionary', detail: '' } } }
	)

	const tabs = getAllowedTabs(state, self)

	test.equal(tabs.length, 2, 'Should create tabs for DICTIONARY_VARIABLES and numeric termCollection')
	const collectionTabs = tabs.filter(t => t.termType == TermTypes.TERM_COLLECTION)
	test.equal(collectionTabs.length, 1, 'Should create one tab for numeric termCollection')
	test.equal(
		collectionTabs[0].label,
		'Gene Expression Signature',
		'Should use termCollection name as label for numeric collection'
	)
	test.notOk(
		tabs.some(t => t.label == 'Assay Availability'),
		'Should exclude categorical termCollection in dictionary usecase'
	)

	test.end()
})

tape(
	'getAllowedTabs() - numeric termCollection should show up for a usecase excluding collections, in fraction mode',
	test => {
		// barchart excludes TERM_COLLECTION, but a numeric collection is selectable as a scalar fraction
		const { self, state } = mockSelfAndState(
			{
				allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.TERM_COLLECTION],
				queries: {},
				termCollections: [
					{ name: 'Gene Expression Signature', type: 'numeric' },
					{ name: 'Assay Availability', type: 'categorical' }
				],
				termCollectionSelectionMode: 'fraction'
			},
			{ tree: { usecase: { target: 'barchart', detail: 'term2' } } }
		)

		test.ok(
			state.allowedTermTypes.includes(TermTypes.TERM_COLLECTION),
			'Should allow TERM_COLLECTION for barchart when the selection mode is fraction'
		)

		const tabs = getAllowedTabs(state, self)

		test.equal(tabs.length, 2, 'Should create tabs for DICTIONARY_VARIABLES and numeric termCollection')
		test.ok(
			tabs.some(t => t.label == 'Gene Expression Signature'),
			'Should create a tab for the numeric termCollection'
		)
		test.notOk(
			tabs.some(t => t.label == 'Assay Availability'),
			'Should exclude the categorical termCollection, which has no scalar form'
		)

		test.end()
	}
)

tape(
	'getAllowedTabs() - termCollection should stay hidden for a usecase excluding collections, without fraction mode',
	test => {
		const { self, state } = mockSelfAndState(
			{
				allowedTermTypes: [TermTypes.CATEGORICAL, TermTypes.TERM_COLLECTION],
				queries: {},
				termCollections: [{ name: 'Gene Expression Signature', type: 'numeric' }]
			},
			{ tree: { usecase: { target: 'barchart', detail: 'term2' } } }
		)

		test.notOk(
			state.allowedTermTypes.includes(TermTypes.TERM_COLLECTION),
			'Should not allow TERM_COLLECTION for barchart without a selection mode'
		)

		const tabs = getAllowedTabs(state, self)

		test.equal(tabs.length, 1, 'Should only create the DICTIONARY_VARIABLES tab')

		test.end()
	}
)
