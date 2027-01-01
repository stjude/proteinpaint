import tape from 'tape'
import {
	getDsAllowedTermTypes,
	getLoneTermByType,
	getUserTab,
	getClientMassNav,
	addNonDictionaryQueries,
	getNumericDictTermCluster,
	getSampleView,
	init
} from '../termdb.config.ts'
import { getAuthApi, authApi } from '../../auth.js'
import serverconfig from '../../serverconfig.js'
import {
	CATEGORICAL,
	FLOAT,
	SURVIVAL,
	TERM_COLLECTION,
	GENE_EXPRESSION,
	ISOFORM_EXPRESSION,
	METABOLITE_INTENSITY,
	PROTEOME_ABUNDANCE,
	SSGSEA,
	DNA_METHYLATION,
	SINGLECELL_CELLTYPE,
	SINGLECELL_GENE_EXPRESSION,
	JUNCTION,
	LIGAND_RECEPTOR,
	SINGLECELL_NUMERIC_VALUE
} from '#types'

/**
 * Tests for getDsAllowedTermTypes()
 *
 * This function extracts the unique list of term types from a dataset configuration
 * by examining multiple sources:
 * - termtypeByCohort object of per-cohort term type counts
 * - allowedTermTypes array (optional)
 * - queries object (various data types)
 * - termCollections (optional)
 */

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- #routes/termdb.config getDsAllowedTermTypes -***-')
	test.end()
})

tape('getNumericDictTermCluster() - premade plots by name only', test => {
	const plots = [
		{ name: 'plot A', file: 'a/b.json', numericDictTermClusterConfig: { termgroups: [] }, getConfig: () => {} },
		{ name: 'plot B', file: 'a/c.json', settings: { x: 1 } }
	]
	const tdb: any = { numericDictTermCluster: { appName: 'App', settings: { y: 2 }, exclude: ['t1'], plots } }
	test.deepEqual(
		getNumericDictTermCluster(tdb),
		{ appName: 'App', settings: { y: 2 }, exclude: ['t1'], plots: [{ name: 'plot A' }, { name: 'plot B' }] },
		'should return the config with only the name of each plot'
	)
	test.equal(tdb.numericDictTermCluster.plots, plots, 'should not change the plots of the dataset')
	test.equal(plots[0].file, 'a/b.json', 'should not change a plot of the dataset')

	const noPlots = { appName: 'App' }
	test.equal(
		getNumericDictTermCluster({ numericDictTermCluster: noPlots }),
		noPlots,
		'should return a config without plots as it is'
	)
	test.equal(getNumericDictTermCluster({}), undefined, 'should return undefined for a dataset without the config')
	test.end()
})

tape('getSampleView() - the sample view settings for the client', test => {
	const dictionary = { coverTermIds: ['a', 'b'] }
	const termGrids = [
		{ name: 'Grid A', rowLabel: 'Row', columnLabel: 'Column', rows: [{ name: 'r', termId: 't0' }], termIds: [['t1']] },
		{ name: 'Grid B', rowLabel: 'Row', columnLabel: 'Column', rows: [{ name: 'r' }], termIds: [['t2']], assay: 'B' }
	]
	const assays = [{ name: 'Assay C', termIds: ['t3', 't4'] }]
	const files: any = { queries: { ssGSEA: { file: 'a.h5' }, geneExpression: { file: 'b.h5' } } }
	test.deepEqual(
		getSampleView({ sampleView: { outliers: {}, dictionary, termGrids, assays } }, files),
		{
			outliers: { ssGSEA: true, geneExpression: true },
			dictionary,
			termGrids: [{ name: 'Grid A' }, { name: 'Grid B', assay: 'B' }],
			assays
		},
		'should return the outlier tiles with a data file, the dictionary settings, the grids by name and assay only, and the assays of terms'
	)
	test.equal(termGrids[0].termIds[0][0], 't1', 'should not change a grid of the dataset')
	test.deepEqual(
		getSampleView({ sampleView: { outliers: { ssGSEA: false } } }, { queries: { ssGSEA: { file: 'a.h5' } } }),
		{ outliers: { ssGSEA: false, geneExpression: false } },
		'should turn off an outlier tile that is set to false, or that has no data file'
	)
	test.deepEqual(
		getSampleView({ sampleView: { termGrids: [termGrids[1]] } }, {}),
		{ termGrids: [{ name: 'Grid B', assay: 'B' }] },
		'should return the grids of a dataset without other settings'
	)
	test.deepEqual(
		getSampleView({ sampleView: { assays } }, {}),
		{ assays },
		'should return the assays of a dataset without other settings'
	)
	test.deepEqual(
		getSampleView({ sampleView: { dictionary } }, {}),
		{ dictionary },
		'should return the dictionary alone'
	)
	test.equal(getSampleView({ sampleView: { termGrids: [] } }, {}), undefined, 'should return undefined without a grid')
	test.equal(getSampleView({ sampleView: { assays: [] } }, {}), undefined, 'should return undefined without an assay')
	test.equal(getSampleView({ sampleView: {} }, {}), undefined, 'should return undefined for empty settings')
	test.equal(getSampleView({}, {}), undefined, 'should return undefined for a dataset without the settings')
	test.end()
})

tape('addNonDictionaryQueries() - mutation sample types', test => {
	const ds: any = {
		queries: {
			snvindel: { sampleTypes: [2], allowSNPs: true },
			cnv: { sampleTypes: [2, 3], type: 'copyNumber' },
			svfusion: { sampleTypes: [3], dtLst: [2, 5] },
			itd: { sampleTypes: [] }
		}
	}
	const c: any = {}
	addNonDictionaryQueries(c, ds, { defaultcoord: {} })
	for (const type of ['snvindel', 'cnv', 'svfusion', 'itd']) {
		test.deepEqual(c.queries[type].sampleTypes, ds.queries[type].sampleTypes, `${type} exposes its sample types`)
	}
	test.equal(c.queries.snvindel.allowSNPs, true, 'preserves SNV/indel settings')
	test.equal(c.queries.cnv.type, 'copyNumber', 'preserves CNV settings')
	test.deepEqual(c.queries.svfusion.dtLst, [2, 5], 'preserves SV/fusion settings')
	test.end()
})

tape('addNonDictionaryQueries() - ligand-receptor query', test => {
	const LR = { method: 'CellChat', sample2groups: new Map([['S1', []]]), groupLst: [{ name: 'B' }], folder: 'a/b' }
	// samples{} and data{} are required of a single-cell query
	function dsWith(LR: any): any {
		return { queries: { singleCell: { samples: {}, data: { plots: [] }, LR } } }
	}
	{
		// no matrix: plots of a sample only
		const c: any = {}
		addNonDictionaryQueries(c, dsWith(LR), { defaultcoord: {} })
		const p = c.queries.singleCell.LR
		test.deepEqual(p.featureTypes, [], 'has no feature types for terms without a matrix')
		test.notOk('sampleTypes' in p, 'has no sample types without a matrix')
		test.notOk('folder' in p, 'does not expose a file path')
	}
	{
		const withMatrix = {
			...LR,
			matrixInfo: {
				pathway: { file: '/tp/p.h5', items: new Set(['B|B|MIF']) },
				aggregate: { file: '/tp/a.h5', items: new Set() }
			},
			get: async () => ({}),
			sampleTypes: [7]
		}
		const c: any = {}
		addNonDictionaryQueries(c, dsWith(withMatrix), { defaultcoord: {} })
		const p = c.queries.singleCell.LR
		test.deepEqual(p.featureTypes, ['pathway', 'aggregate'], 'exposes the feature types that have a matrix')
		test.deepEqual(p.sampleTypes, [7], 'exposes the sample types of the matrix samples')
		test.notOk('matrixInfo' in p, 'does not expose the matrix files')
	}
	test.end()
})

tape('addNonDictionaryQueries() - junction query', test => {
	{
		const c: any = {}
		const junction = { file: 'a/j.gz', sampleTypes: [5], sampleEvents: { folder: 'a/b' } }
		addNonDictionaryQueries(c, { queries: { junction } } as any, { defaultcoord: {} })
		test.deepEqual(
			c.queries.junction,
			{ sampleTypes: [5], sampleEvents: true },
			'tells that the ds has the splice events of each sample, without a file path'
		)
	}
	{
		const c: any = {}
		addNonDictionaryQueries(c, { queries: { junction: { file: 'a/j.gz' } } } as any, { defaultcoord: {} })
		test.notOk('sampleEvents' in c.queries.junction, 'has no sampleEvents for a ds without them')
	}
	test.end()
})

tape('addNonDictionaryQueries() - chat query', test => {
	const getChat = (queries: any) => {
		const c: any = { queries: {} }
		addNonDictionaryQueries(c, { queries } as any, { defaultcoord: {} })
		return c.queries.chat
	}
	const llm = serverconfig.llm
	try {
		serverconfig.llm = { provider: 'ollama' }
		test.deepEqual(getChat({ chat: true }), {}, 'should tell the client about chat')
		test.equal(getChat({}), undefined, 'should not have chat for a dataset that does not enable it')
		delete serverconfig.llm
		test.equal(getChat({ chat: true }), undefined, 'should not have chat when the server has no llm')
	} finally {
		if (llm) serverconfig.llm = llm
		else delete serverconfig.llm
	}
	test.end()
})

tape('addNonDictionaryQueries() - ld query', test => {
	const c: any = {}
	// as after the init of the dataset
	const ld = {
		tracks: [
			{ name: 'European ancestry', file: '/tp/a/CEU.gz', shown: false, viewrangelimit: 200000, nochr: false },
			{ name: 'African ancestry', file: '/tp/a/YRI.gz', nochr: true }
		],
		overlay: { color_0: 'blue', color_1: 'red' }
	}
	addNonDictionaryQueries(c, { queries: { ld } } as any, { defaultcoord: {} })
	test.deepEqual(
		c.queries.ld,
		{
			tracks: [
				{ name: 'European ancestry', shown: false },
				{ name: 'African ancestry', shown: undefined }
			],
			overlay: { color_0: 'blue', color_1: 'red' }
		},
		'gives the name of each track and whether it is shown, without a file path'
	)
	test.notOk(JSON.stringify(c.queries.ld).includes('.gz'), 'has no file path in what is sent')
	test.notEqual(c.queries.ld.overlay, ld.overlay, 'gives a copy of the overlay')
	test.end()
})

tape('addNonDictionaryQueries() - geneVariant query methods', test => {
	{
		const c: any = {}
		const queries = { snvindel: { byrange: {} }, svfusion: { dtLst: [2], byrange: {}, byname: {} }, cnv: {}, itd: {} }
		addNonDictionaryQueries(c, { queries } as any, { defaultcoord: {} })
		test.deepEqual(c.queries.snvindel.methods, ['gene', 'coord'], 'exposes the methods of snvindel')
		test.deepEqual(c.queries.svfusion.methods, ['gene'], 'exposes the methods of svfusion')
		test.deepEqual(c.queries.cnv.methods, ['gene', 'coord'], 'exposes the methods of cnv')
		test.deepEqual(c.queries.itd.methods, ['gene', 'coord'], 'exposes the methods of itd')
	}
	{
		// gdc: the cnv{} exposed is segment cnv, while a geneVariant term queries gene-level geneCnv
		const c: any = {}
		const queries = { snvindel: { byrange: {} }, cnv: {}, geneCnv: { bygene: {} } }
		addNonDictionaryQueries(c, { queries } as any, { defaultcoord: {} })
		test.deepEqual(c.queries.cnv.methods, ['gene'], 'cnv takes the methods of geneCnv, which a term queries')
	}
	{
		// geneCnv alone is not exposed as cnv{}, so there is no cnv{} to carry its methods
		const c: any = {}
		addNonDictionaryQueries(c, { queries: { geneCnv: { bygene: {} } } } as any, { defaultcoord: {} })
		test.notOk('cnv' in c.queries, 'does not add cnv{} for geneCnv alone')
	}
	test.end()
})

tape('getDsAllowedTermTypes() - basic termtypeByCohort', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: { '': { categorical: 2, float: 1, integer: 1, numeric: 2 } }
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.deepEqual(
		result.sort(),
		['categorical', 'float', 'integer'].sort(),
		'Should extract term types from termtypeByCohort'
	)
	test.end()
})

tape('getDsAllowedTermTypes() - with allowedTermTypes', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: { '': { categorical: 1, numeric: 0 } },
				allowedTermTypes: ['survival', 'condition']
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.deepEqual(
		result.sort(),
		['categorical', 'survival', 'condition'].sort(),
		'Should merge termtypeByCohort and allowedTermTypes'
	)
	test.end()
})

tape('getDsAllowedTermTypes() - with junction query', function (test) {
	const ds: any = {
		cohort: { termdb: { termtypeByCohort: {} } },
		queries: { junction: {} }
	}
	test.deepEqual(getDsAllowedTermTypes(ds), [JUNCTION], 'adds the junction numeric term type')
	test.end()
})

tape('getDsAllowedTermTypes() - with geneExpression query', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: { '': { categorical: 1, numeric: 0 } }
			}
		},
		queries: {
			geneExpression: { unit: 'TPM' }
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(GENE_EXPRESSION), 'Should include GENE_EXPRESSION term type')
	test.ok(result.includes('categorical'), 'Should also include categorical from termtypeByCohort')
	test.end()
})

tape('getDsAllowedTermTypes() - with isoformExpression query', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			isoformExpression: { unit: 'TPM' }
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(ISOFORM_EXPRESSION), 'Should include ISOFORM_EXPRESSION term type')
	test.end()
})

tape('getDsAllowedTermTypes() - with metaboliteIntensity query', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			metaboliteIntensity: {}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(METABOLITE_INTENSITY), 'Should include METABOLITE_INTENSITY term type')
	test.end()
})

tape('getDsAllowedTermTypes() - with proteome query', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			proteome: {
				assays: {
					someAssay: {}
				}
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(PROTEOME_ABUNDANCE), 'Should include PROTEOME_ABUNDANCE term type')
	test.end()
})

tape('getDsAllowedTermTypes() - with ssGSEA query', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			ssGSEA: {}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(SSGSEA), 'Should include SSGSEA term type')
	test.end()
})

tape('getDsAllowedTermTypes() - with dnaMethylation query', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			dnaMethylation: { unit: 'beta', get: async () => ({}) }
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(DNA_METHYLATION), 'Should include DNA_METHYLATION term type')
	test.end()
})

tape('getDsAllowedTermTypes() - with singleCell query', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			singleCell: {
				samples: {},
				data: {}
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(SINGLECELL_CELLTYPE), 'Should include SINGLECELL_CELLTYPE term type')
	test.end()
})

tape('getDsAllowedTermTypes() - with singleCell and geneExpression', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			singleCell: {
				samples: {},
				data: {},
				geneExpression: { unit: 'CPM' }
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(SINGLECELL_CELLTYPE), 'Should include SINGLECELL_CELLTYPE term type')
	test.ok(result.includes(SINGLECELL_GENE_EXPRESSION), 'Should include SINGLECELL_GENE_EXPRESSION term type')
	test.end()
})

tape('getDsAllowedTermTypes() - singleCell without geneExpression', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			singleCell: {
				samples: {},
				data: {}
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(SINGLECELL_CELLTYPE), 'Should include SINGLECELL_CELLTYPE')
	test.notOk(
		result.includes(SINGLECELL_GENE_EXPRESSION),
		'Should not include SINGLECELL_GENE_EXPRESSION without geneExpression'
	)
	test.end()
})

tape('getDsAllowedTermTypes() - singleCell with ligand-receptor data', function (test) {
	const withLR = (LR: any): any => ({
		cohort: { termdb: { termtypeByCohort: {} } },
		queries: { singleCell: { samples: {}, data: {}, LR } }
	})
	test.ok(
		getDsAllowedTermTypes(withLR({ matrixInfo: { pathway: {} }, get: async () => ({}) })).includes(LIGAND_RECEPTOR),
		'Should include LIGAND_RECEPTOR when the ligand-receptor query can give the values of a term'
	)
	test.notOk(
		getDsAllowedTermTypes(withLR({ matrixInfo: {} })).includes(LIGAND_RECEPTOR),
		'Should not include LIGAND_RECEPTOR for ligand-receptor data without a matrix'
	)
	test.end()
})

tape('getDsAllowedTermTypes() - singleCell with numeric but without geneExpression', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {}
			}
		},
		queries: {
			singleCell: {
				terms: [{ name: 'fake', type: SINGLECELL_NUMERIC_VALUE }],
				samples: {},
				data: {}
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes(SINGLECELL_CELLTYPE), 'Should include SINGLECELL_CELLTYPE')
	test.ok(result.includes(SINGLECELL_NUMERIC_VALUE), 'Should include SINGLECELL_NUMERIC_VALUE')
	test.notOk(
		result.includes(SINGLECELL_GENE_EXPRESSION),
		'Should not include SINGLECELL_GENE_EXPRESSION without geneExpression'
	)
	test.end()
})

tape('getDsAllowedTermTypes() - with termCollections', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: {},
				termCollections: [{ name: 'Collection1' }, { name: 'Collection2' }]
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.ok(result.includes('termCollection'), 'Should include termCollection term type')
	test.end()
})

tape('getDsAllowedTermTypes() - termtypeByCohort with only zero counts', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: { '': { categorical: 0, numeric: 0 } }
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.equal(result.length, 0, 'Should skip zero counts and the precomputed .numeric total')
	test.end()
})

tape('getDsAllowedTermTypes() - mixed termTypes with duplicates', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: { A: { categorical: 1, float: 1, numeric: 1 }, B: { categorical: 3, numeric: 0 } },
				allowedTermTypes: ['categorical', 'survival']
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.deepEqual(
		result.sort(),
		['categorical', 'float', 'survival'].sort(),
		'Should return unique term types without duplicates'
	)
	test.end()
})

tape('getDsAllowedTermTypes() - comprehensive dataset', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: { '': { categorical: 1, float: 1, numeric: 1 } },
				allowedTermTypes: ['survival'],
				termCollections: [{ name: 'Collection1' }]
			}
		},
		queries: {
			geneExpression: { unit: 'TPM' },
			isoformExpression: { unit: 'TPM' },
			proteome: { assays: { someAssay: {} } },
			dnaMethylation: { unit: 'beta', get: async () => ({}) },
			ssGSEA: {},
			singleCell: {
				terms: [{ name: 'fake', type: SINGLECELL_NUMERIC_VALUE }],
				samples: {},
				data: {},
				geneExpression: { unit: 'CPM' }
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	const expectedTypes = [
		CATEGORICAL,
		FLOAT,
		SURVIVAL,
		TERM_COLLECTION,
		GENE_EXPRESSION,
		ISOFORM_EXPRESSION,
		PROTEOME_ABUNDANCE,
		DNA_METHYLATION,
		SSGSEA,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE
	]
	test.equal(result.length, expectedTypes.length, 'Should have correct number of term types')
	for (const type of expectedTypes) {
		test.ok(result.includes(type), `Should include ${type}`)
	}
	test.end()
})

tape('getDsAllowedTermTypes() - no queries object', function (test) {
	const ds: any = {
		cohort: {
			termdb: {
				termtypeByCohort: { '': { categorical: 1, numeric: 0 } }
			}
		}
	}
	const result = getDsAllowedTermTypes(ds)
	test.deepEqual(result, ['categorical'], 'Should handle missing queries object')
	test.end()
})

/**************
 getLoneTermByType()
***************/
tape('\n', function (test) {
	test.comment('-***- #routes/termdb.config getLoneTermByType -***-')
	test.end()
})

const loneTermByType = {
	ABC: { survival: { id: 'os', type: 'survival' }, condition: { id: 'grade', type: 'condition' } },
	XYZ: { survival: { id: 'os', type: 'survival' } }
}

tape('getLoneTermByType() - returns the launch-time object when the ds hides no term', function (test) {
	const ds: any = { cohort: { termdb: {} } }
	test.equal(getLoneTermByType({}, ds, loneTermByType), loneTermByType, 'Should return the same object without copying')
	test.equal(getLoneTermByType({}, ds, undefined), undefined, 'Should return undefined when nothing was computed')
	test.end()
})

tape('getLoneTermByType() - drops a lone term hidden from the requesting user', function (test) {
	const ds: any = {
		cohort: { termdb: { isTermVisible: (_protected: any, term: any) => term.id != 'os' } }
	}
	const result = getLoneTermByType({ query: {} }, ds, loneTermByType)
	test.deepEqual(
		result,
		{ ABC: { condition: { id: 'grade', type: 'condition' } } },
		'Should keep only the visible term, and drop a cohort left with none'
	)
	test.end()
})

tape('getLoneTermByType() - returns undefined when every lone term is hidden', function (test) {
	const ds: any = { cohort: { termdb: { isTermVisible: () => false } } }
	test.equal(getLoneTermByType({ query: {} }, ds, loneTermByType), undefined, 'Should not send an empty loneTermByType')
	test.end()
})

/**************
 getUserTab()
***************/
tape('\n', function (test) {
	test.comment('-***- #routes/termdb.config getUserTab -***-')
	test.end()
})

const getDs = (getContent: any): any => ({ cohort: { massNav: { tabs: { user: { getContent } } } } })

tape('getUserTab() - computes the content from clientAuthResult', function (test) {
	const ds = getDs(q =>
		q.clientAuthResult.datasets?.length
			? { msgs: [{ txt: 'authorized' }] }
			: { msgs: [{ txt: 'public only' }], isPublic: true }
	)
	test.deepEqual(
		getUserTab(ds, { datasets: ['a'] }, {}),
		{ msgs: [{ txt: 'authorized' }] },
		'Should return the message for an authorized user'
	)
	test.deepEqual(
		getUserTab(ds, {}, {}),
		{ msgs: [{ txt: 'public only' }], isPublic: true },
		'Should return the message and isPublic for a user without authorization'
	)
	test.end()
})

tape(
	'getUserTab() - passes the login status and datasets from __protected__, and the ds, to the hook',
	function (test) {
		const received: any[] = []
		const ds = getDs((q, ds) => {
			received.push({ q, ds })
			return { msgs: [{ txt: 'msg' }], isPublic: false }
		})
		const datasets = Object.freeze(['sjlife', 'ccss'])
		const __protected__ = Object.freeze({
			clientAuthResult: { x: 1 },
			datasets,
			isUserLoggedIn: true,
			sessionid: 'abc',
			ignoredTermIds: []
		})
		test.deepEqual(
			getUserTab(ds, { y: 2 }, __protected__),
			{ msgs: [{ txt: 'msg' }] },
			'Should leave out isPublic when it is false'
		)
		test.equal(received.length, 1, 'Should call the hook once')
		test.deepEqual(
			received[0].q,
			{ clientAuthResult: { y: 2 }, datasets: ['sjlife', 'ccss'], isUserLoggedIn: true, cohortKeys: [] },
			'Should pass only clientAuthResult, datasets, isUserLoggedIn, and no cohortKeys without selectCohort'
		)
		test.true(Object.isFrozen(received[0].q), 'Should pass a frozen argument')
		test.equal(received[0].q.datasets, datasets, 'Should pass the frozen datasets of __protected__ as they are')
		test.equal(received[0].ds, ds, 'Should pass the ds')

		// missing or partial __protected__, such as when the server has no auth
		for (const p of [undefined, {}, { sessionid: 'abc' }, { datasets: 'sjlife', isUserLoggedIn: 'true' }]) {
			received.length = 0
			getUserTab(ds, {}, p)
			test.deepEqual(
				received[0].q,
				{ clientAuthResult: {}, datasets: [], isUserLoggedIn: false, cohortKeys: [] },
				`Should default to no datasets and not logged in for __protected__=${JSON.stringify(p)}`
			)
		}
		test.end()
	}
)

tape('getUserTab() - returns the status, message, and list without the empty or invalid items', function (test) {
	const ds = getDs(() => ({
		status: 'Administrator',
		msgs: [{ txt: 'msg' }, { email: "o'connor@example.org" }, { label: 'Docs', link: 'https://example.org' }],
		list: { label: 'Sites', items: ['a', '', 7, 'b'] },
		tabLabel: 'ADMIN',
		other: 1
	}))
	test.deepEqual(
		getUserTab(ds, {}, {}),
		{
			status: 'Administrator',
			msgs: [{ txt: 'msg' }, { email: "o'connor@example.org" }, { label: 'Docs', link: 'https://example.org' }],
			list: { label: 'Sites', items: ['a', 'b'] },
			tabLabel: 'ADMIN'
		},
		'Should return only the known fields, and the list without the empty or invalid items'
	)
	test.end()
})

tape('getUserTab() - returns undefined or leaves out a field without a usable value', function (test) {
	for (const massNav of [
		undefined,
		{},
		{ tabs: {} },
		{ tabs: { user: {} } },
		{ tabs: { user: { missingAccessLabels: { a: 'Incomplete access' } } } },
		{ tabs: { user: { getContent: { msgs: [{ txt: 'x' }] } } } }
	]) {
		const ds: any = { cohort: { massNav } }
		test.equal(getUserTab(ds, {}, {}), undefined, `Should return undefined for massNav=${JSON.stringify(massNav)}`)
	}
	for (const content of [undefined, null, 'x', 7, {}]) {
		test.equal(
			getUserTab(
				getDs(() => content),
				{},
				{}
			),
			undefined,
			`Should ignore content=${JSON.stringify(content)}`
		)
	}
	const fields = {
		status: ['', 7, { text: 'x' }],
		msgs: [
			'x',
			[],
			[{}, null, 7, { txt: '' }, { email: '' }, { link: '' }, { label: 'x', txt: '' }],
			[{ email: 'a b@c.org' }, { email: 'a@b@c.org' }, { email: '"a@c.org' }, { email: 'a@' }, { email: '@c.org' }],
			[{ link: 'javascript:alert(1)' }, { link: 'data:text/html,x' }, { link: '//example.org' }, { link: 'not a url' }],
			[
				{ email: 'a@b.org', link: 'https://a.org' },
				{ txt: 'x', email: 'a@b.org' },
				{ txt: 'x', link: 'https://a.org' },
				{ label: 'x' },
				{ label: '', txt: 'x' },
				{ label: 7, txt: 'x' }
			]
		],
		isPublic: ['true', 1, false],
		tabLabel: ['', 7, { text: 'x' }],
		list: [
			'a',
			{ items: ['a'] },
			{ label: '', items: ['a'] },
			{ label: 'x' },
			{ label: 'x', items: 'a' },
			{ label: 'x', items: [] },
			{ label: 'x', items: ['', null, 7] }
		]
	}
	for (const [field, values] of Object.entries(fields)) {
		for (const value of values) {
			test.deepEqual(
				getUserTab(
					getDs(() => ({ [field]: value, msgs: field == 'msgs' ? value : [{ txt: 'm' }] })),
					{},
					{}
				),
				field == 'msgs' ? undefined : { msgs: [{ txt: 'm' }] },
				`Should leave out ${field}=${JSON.stringify(value)}`
			)
		}
	}
	test.deepEqual(
		getUserTab(
			getDs(() => ({ isPublic: true })),
			{},
			{}
		),
		{ isPublic: true },
		'Should return isPublic alone'
	)
	test.deepEqual(
		getUserTab(
			getDs(() => ({ tabLabel: 'Full access' })),
			{},
			{}
		),
		{ tabLabel: 'Full access' },
		'Should return tabLabel alone'
	)

	const log = console.log
	console.log = () => {}
	try {
		test.equal(
			getUserTab(
				getDs(() => {
					throw 'hook error'
				}),
				{},
				{}
			),
			undefined,
			'Should not throw when the hook throws'
		)
	} finally {
		console.log = log
	}
	test.end()
})

tape('getUserTab() - keeps the valid parts of msgs, with the value of an email or link as it is', function (test) {
	const ds = getDs(() => ({
		msgs: [
			{ txt: 'a' },
			{ label: 'Team', email: "o'connor@example.org" },
			{ link: 'http://example.org/x?y=1' },
			{ link: 'javascript:alert(1)' },
			{ email: 'a b@c.org' },
			7
		]
	}))
	test.deepEqual(
		getUserTab(ds, {}, {}),
		{
			msgs: [{ txt: 'a' }, { label: 'Team', email: "o'connor@example.org" }, { link: 'http://example.org/x?y=1' }]
		},
		'Should leave out the invalid parts, and keep the apostrophe in the address'
	)
	test.end()
})

tape('getUserTab() - computes the content for each value of selectCohort, by index', function (test) {
	const received: any[] = []
	const ds: any = getDs((q, _) => {
		received.push(q.cohortKeys)
		return {
			status: q.cohortKeys.join('+') || 'none',
			msgs: [{ txt: q.clientAuthResult[q.cohortKeys[0]]?.role || 'public' }],
			tabLabel: q.clientAuthResult[q.cohortKeys[0]]?.role?.toUpperCase()
		}
	})
	ds.cohort.termdb = { selectCohort: { values: [{ keys: ['abbrev'] }, { keys: ['full'] }, { keys: ['x', 'y'] }, {}] } }
	test.deepEqual(
		getUserTab(ds, { abbrev: { role: 'admin' }, full: { role: 'user' } }, {}),
		{
			byCohort: {
				0: { status: 'abbrev', msgs: [{ txt: 'admin' }], tabLabel: 'ADMIN' },
				1: { status: 'full', msgs: [{ txt: 'user' }], tabLabel: 'USER' },
				2: { status: 'x+y', msgs: [{ txt: 'public' }] },
				3: { status: 'none', msgs: [{ txt: 'public' }] }
			}
		},
		'Should return the content of each cohort, with its own role and tabLabel, and no tabLabel without a role'
	)
	test.deepEqual(received, [['abbrev'], ['full'], ['x', 'y'], []], 'Should pass the keys of each value to the hook')

	const log = console.log
	console.log = () => {}
	try {
		ds.cohort.massNav.tabs.user.getContent = q => {
			if (q.cohortKeys[0] == 'abbrev') throw 'hook error'
			return q.cohortKeys[0] == 'full' ? { isPublic: true } : undefined
		}
		test.deepEqual(
			getUserTab(ds, {}, {}),
			{ byCohort: { 1: { isPublic: true } } },
			'Should leave out a cohort where the hook throws or has no content'
		)
	} finally {
		console.log = log
	}
	test.end()
})

tape(
	'getClientMassNav() - sends the content in massNav.tabs.user, without the hook, and does not change the ds',
	function (test) {
		const getContent = () => ({})
		const missingAccessLabels = { a: 'Incomplete access' }
		const massNav = { title: 't', tabs: { about: { top: 'A' }, user: { missingAccessLabels, getContent } } }
		const out = getClientMassNav(massNav, { status: 's', byCohort: { 0: { isPublic: true } } })
		test.deepEqual(
			out,
			{
				title: 't',
				tabs: { about: { top: 'A' }, user: { missingAccessLabels, status: 's', byCohort: { 0: { isPublic: true } } } }
			},
			'Should merge the content into the user tab entry, and keep its static fields such as missingAccessLabels'
		)
		test.equal(massNav.tabs.user.getContent, getContent, 'Should not remove the hook from the ds')
		test.deepEqual(
			getClientMassNav(massNav, undefined).tabs.user,
			{ missingAccessLabels },
			'Should still leave out the hook'
		)
		test.equal(getClientMassNav(undefined, { status: 's' }), undefined, 'Should not add a massNav to a ds without one')
		const noUser = { tabs: { about: {} } }
		test.equal(getClientMassNav(noUser, { status: 's' }), noUser, 'Should not add a user tab to a ds without one')
		test.end()
	}
)

tape('\n', function (test) {
	test.comment('-***- #routes/termdb.config mds3 track settings -***-')
	test.end()
})

/* a mds3 ds with genomic data and no termdb, such as clinvar */
function getGenomeWithMds3NoTermdb() {
	const ds: any = {
		isMds3: true,
		label: 'NoTermdbDs',
		viewModes: [{ type: 'numeric', byInfo: 'AF' }],
		noGenomicMode4lollipopTk: true,
		queries: {
			snvindel: {
				forTrack: true,
				byrange: { get: () => {} },
				info: { CLNSIG: { ID: 'CLNSIG', Type: 'String' } },
				m2csq: { by: 'ssm_id', get: () => {} }
			}
		}
	}
	return { name: 'hg38', defaultcoord: { chr: 'chr1' }, datasets: { NoTermdbDs: ds, LegacyDs: { label: 'LegacyDs' } } }
}

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

async function callInit(genome, dslabel) {
	await ensureOpenAuth()
	let sent: any
	const res: any = { send: d => (sent = d) }
	await init({ genomes: { hg38: genome } })({ query: { genome: 'hg38', dslabel } }, res)
	return sent
}

tape('init() - serves the mds3 track settings of a mds3 ds without termdb', async function (test) {
	const data = await callInit(getGenomeWithMds3NoTermdb(), 'NoTermdbDs')
	const c = data.termdbConfig
	test.ok(c, 'Should send termdbConfig')
	test.equal(c.noTermdb, true, 'Should flag that the ds has no termdb')
	test.deepEqual(c.title, { text: 'NoTermdbDs' }, 'Should use the ds label as the title')
	test.deepEqual(c.viewModes, [{ type: 'numeric', byInfo: 'AF' }], 'Should send viewModes')
	test.equal(c.noGenomicMode4lollipopTk, true, 'Should send noGenomicMode4lollipopTk')
	test.equal(c.queries.snvindel.forTrack, true, 'Should send snvindel.forTrack')
	test.deepEqual(c.queries.snvindel.info, { CLNSIG: { ID: 'CLNSIG', Type: 'String' } }, 'Should send snvindel.info')
	test.deepEqual(c.queries.snvindel.m2csq, { by: 'ssm_id' }, 'Should send m2csq.by without the getter')
	test.equal(c.supportedChartTypes, undefined, 'Should not send dictionary attributes')
	test.end()
})

tape('init() - still rejects a non-mds3 ds without termdb', async function (test) {
	const data = await callInit(getGenomeWithMds3NoTermdb(), 'LegacyDs')
	test.equal(data.error, '.cohort.termdb not found on this dataset', 'Should send the error')
	test.end()
})

tape('addNonDictionaryQueries() - copies the snvindel settings of the mds3 track', function (test) {
	const ds: any = {
		queries: {
			snvindel: {
				vcfid4skewerName: true,
				skewerRim: { type: 'format', formatKey: 'origin', rim1value: 'germline', noRimValue: 'somatic' },
				ssmUrl: { base: 'https://example.org/', key: 'ssm_id' },
				format: { origin: { ID: 'origin', Description: 'Origin' } }
			}
		}
	}
	const c: any = {}
	addNonDictionaryQueries(c, ds, { defaultcoord: {} })
	const q = c.queries.snvindel
	test.equal(q.vcfid4skewerName, true, 'Should copy vcfid4skewerName')
	test.deepEqual(q.skewerRim, ds.queries.snvindel.skewerRim, 'Should copy skewerRim')
	test.deepEqual(q.ssmUrl, ds.queries.snvindel.ssmUrl, 'Should copy ssmUrl')
	test.deepEqual(q.format, ds.queries.snvindel.format, 'Should copy format')
	test.notOk('m2csq' in q, 'Should not add m2csq when the ds has none')
	test.end()
})

tape('addNonDictionaryQueries() - singleSampleMutation sampleTrack', function (test) {
	const queries = { singleSampleMutation: { sample_id_key: 'sample_id' } }
	const get = (ds: any) => {
		const c: any = {}
		addNonDictionaryQueries(c, ds, { defaultcoord: {} })
		return c.queries.singleSampleMutation
	}
	test.equal(
		get({ queries, cohort: { termdb: { q: { sampleName2id: () => 1 } } } }).sampleTrack,
		true,
		'Should be set on a ds that finds a sample by its name'
	)
	test.notOk(
		'sampleTrack' in get({ queries, cohort: { termdb: { q: {} } } }),
		'Should not be set on a ds that does not'
	)
	test.notOk('sampleTrack' in get({ queries }), 'Should not be set on a ds without a termdb')
	test.end()
})

tape('addNonDictionaryQueries() - the gene sets beside a gene volcano', test => {
	const hallmark = 'H: hallmark gene sets'
	const genome = { termdbs: { msigdb: { analysisGenesetGroups: [{ label: hallmark, value: hallmark }] } } }
	const collection = (queries: any, _genome: any = genome) => {
		const c: any = {}
		addNonDictionaryQueries(c, { queries, cohort: { termdb: {} } } as any, _genome)
		return c.queries.geneSetCollection
	}
	test.equal(collection({ rnaseqGeneCount: { file: 'a.h5' } }), hallmark, 'should be sent with gene counts')
	test.equal(
		collection({ singleCell: { samples: {}, data: { plots: [] }, DEgenes: { termId: 'Cluster' } } }),
		hallmark,
		'should be sent with precomputed genes of a cell cluster'
	)
	test.equal(collection({}), undefined, 'should not be sent without gene counts')
	test.equal(
		collection({ rnaseqGeneCount: { file: 'a.h5' } }, {}),
		undefined,
		'should not be sent without a gene set db'
	)
	test.end()
})
