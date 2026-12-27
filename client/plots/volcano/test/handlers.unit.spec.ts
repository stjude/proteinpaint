import tape from 'tape'
import { VolcanoModel } from '../model/VolcanoModel'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import { getVolcanoHandler } from '../handlers'
import { sendsConfounders } from '../handlers/dnaMethylation'
import { canTestIsoforms } from '../handlers/geneExpression'
import { VolcanoControlInputs } from '../VolcanoControlInputs'
import { DiffAnalysisView } from '../../diffAnalysis/view/DiffAnalysisView'
import { select } from 'd3-selection'

/* Tests:
	- the request body of each data type
	- splicing confounders
	- sendsConfounders(): which scans send confounders, for the scan and its follow-ups
	- the isoform expression handler
	- cell-cell communication request body
	- the cell-cell communication handler
	- cell-cell communication controls by what the dataset has
	- numeric dictionary term request body
	- the numeric dictionary term handler
	- numeric dictionary term controls by what the dataset has
	- an unsupported data type is rejected
	- getVolcanoHandler()
	- p-value controls by data type
	- GSEA tab by data type
	- getRowKey() by data type
	- canTestIsoforms(): the methods that isoforms are compared by
*/

const termfilter = {
	filter: { type: 'tvslst', in: true, join: '', lst: [] },
	filter0: { test: 'filter0' }
}

/** both groups list their samples, so setOthersGroup() leaves them as they are */
function getSamplelst() {
	return {
		groups: [
			{ name: 'group1', in: true, values: [{ sampleId: 1, sample: 'sample1' }] },
			{ name: 'group2', in: true, values: [{ sampleId: 2, sample: 'sample2' }] }
		]
	}
}

const confounderTws = [
	{ term: { id: 'conf1', type: 'categorical' }, q: { mode: 'discrete' } },
	{ term: { id: 'conf2', type: 'float' }, q: { mode: 'continuous' } }
]

function getModel(termType: string, config: any, settings: any, termdbConfig?: any) {
	const plot = {
		app: {
			getState: () => ({ termfilter }),
			vocabApi: { vocab: { genome: 'hg38-test', dslabel: 'TermdbTest' }, termdbConfig }
		}
	}
	const model = new VolcanoModel(plot, termType)
	model.config = config
	model.settings = settings
	return model
}

/** the settings that every volcanoRender reads */
function getRenderSettings(overrides: any = {}) {
	return Object.assign(
		{
			pValue: 2,
			pValueType: 'adjusted',
			foldChangeCutoff: 1,
			width: 400,
			height: 320,
			defaultSignColor: 'red',
			defaultNonSignColor: 'black',
			maxInteractiveDots: 500
		},
		overrides
	)
}

/** the volcanoRender that getRenderSettings() makes, for a config whose term gives the groups no color */
function getExpectedRender(overrides: any = {}, thresholds: any = {}) {
	return Object.assign(
		{
			significanceThresholds: Object.assign(
				{ pValueCutoff: 2, pValueType: 'adjusted', foldChangeCutoff: 1 },
				thresholds
			),
			pixelWidth: 400,
			pixelHeight: 320,
			colorSignificant: '#ff0000',
			colorSignificantUp: '#0000ff',
			colorSignificantDown: '#ff0000',
			colorNonsignificant: '#000000',
			dotRadius: 5,
			maxInteractiveDots: 500,
			devicePixelRatio: window.devicePixelRatio * 2
		},
		overrides
	)
}

async function getRequestBody(model: VolcanoModel) {
	return await getVolcanoHandler(model.termType).getRequestBody(model)
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/volcano/handlers -***-')
	test.end()
})

tape('gene expression request body', async test => {
	const settings = getRenderSettings({ method: 'edgeR', minCount: 10, minTotalCount: 15, cpmCutoff: 1 })
	const config = { samplelst: getSamplelst(), confounderTws }
	const expected = {
		kind: 'DE',
		genome: 'hg38-test',
		dslabel: 'TermdbTest',
		method: 'edgeR',
		min_count: 10,
		min_total_count: 15,
		samplelst: getSamplelst(),
		filter: termfilter.filter,
		filter0: termfilter.filter0,
		cpm_cutoff: 1,
		tw: confounderTws[0],
		tw2: confounderTws[1]
	}
	test.deepEqual(
		await getRequestBody(getModel(tt.GENE_EXPRESSION, config, settings)),
		expected,
		'should send the DE parameters and both confounders'
	)

	const pseudobulk = { assay: 'scRNA', memberId: 'm1', category: 'T cell' }
	const pbConfig = { samplelst: getSamplelst(), tw: { pseudobulk } }
	const pbExpected: any = Object.assign({}, expected, { pseudobulk })
	delete pbExpected.tw
	delete pbExpected.tw2
	test.deepEqual(
		await getRequestBody(getModel(tt.GENE_EXPRESSION, pbConfig, settings)),
		pbExpected,
		'should send the pseudobulk category of the samplelst tw'
	)
	test.end()
})

tape('isoform expression request body', async test => {
	const settings = getRenderSettings({ method: 'edgeR', minCount: 10, minTotalCount: 15, cpmCutoff: 1 })
	const config = { samplelst: getSamplelst(), confounderTws }
	test.deepEqual(
		await getRequestBody(getModel(tt.ISOFORM_EXPRESSION, config, settings)),
		{
			kind: 'DE',
			genome: 'hg38-test',
			dslabel: 'TermdbTest',
			method: 'edgeR',
			min_count: 10,
			min_total_count: 15,
			samplelst: getSamplelst(),
			filter: termfilter.filter,
			filter0: termfilter.filter0,
			cpm_cutoff: 1,
			tw: confounderTws[0],
			tw2: confounderTws[1],
			termType: 'isoformExpression'
		},
		'should send the DE parameters of gene expression, with the isoform term type'
	)
	test.end()
})

tape('splicing confounders', test => {
	test.ok(getVolcanoHandler(tt.JUNCTION).actions.includes('confounders'), 'splicing should offer confounders')
	test.end()
})

tape('the isoform expression handler', test => {
	const h = getVolcanoHandler(tt.ISOFORM_EXPRESSION)
	const d = { gene_name: 'ENST00000269305', gene: 'TP53', fold_change: 1 }
	test.equal(h.route, 'termdb/DE', 'should run on the DE route')
	test.equal(h.getRowNoun({}), 'isoforms', 'should count isoforms')
	test.equal(h.getSignificantNoun!({}), 'DE isoforms', 'should caption the significant isoforms')
	test.deepEqual(
		h.getIdColumns({}).map(c => [c.label, c.value(d)]),
		[
			['Isoform', 'ENST00000269305'],
			['Gene', 'TP53']
		],
		'should name a row by its isoform and its gene'
	)
	const shared: any = { effect: ['effect', 1], pValues: [['p', 0.01]] }
	test.deepEqual(
		h.getTooltipRows(d, { settings: {} }, shared),
		[
			['Isoform', 'ENST00000269305'],
			['Gene', 'TP53'],
			['effect', 1],
			['p', 0.01]
		],
		'should list the isoform and its gene in the tooltip'
	)
	test.deepEqual(
		h.getTooltipRows({ gene_name: 'ENST1' }, { settings: {} }, shared),
		[
			['Isoform', 'ENST1'],
			['effect', 1],
			['p', 0.01]
		],
		'should leave out the gene of a transcript without one'
	)
	test.notOk(h.actions.includes('highlight'), 'should not offer the gene set highlight')
	test.ok(h.actions.includes('clustering'), 'should offer clustering')

	const vocabApi = { termdbConfig: { queries: { isoformExpression: { unit: 'TPM' } } } }
	test.deepEqual(
		h.clusterTerms!.getTerm(d, vocabApi),
		{ type: 'isoformExpression', isoform: 'ENST00000269305', gene: 'TP53', name: 'ENST00000269305 TPM', unit: 'TPM' },
		'should cluster a row by its isoform expression'
	)
	test.equal(
		h.clusterTerms!.getTerm({ gene_name: 'ENST1' }, vocabApi),
		undefined,
		'should leave out of clustering a transcript that the genome does not know'
	)
	test.equal(h.clusterTerms!.dataType, 'isoformExpression', 'should cluster isoform expression')
	test.ok(h.clusterTerms!.isAvailable!(vocabApi.termdbConfig), 'should offer clustering with isoform expression')
	test.notOk(h.clusterTerms!.isAvailable!({ queries: {} }), 'should not offer clustering without isoform expression')

	test.equal(
		h.preAnalysis!.getPreferredMethod!({ queries: { isoformExpressionCount: { defaultMethod: 'wilcoxon' } } }),
		'wilcoxon',
		'should prefer the method of the transcript counts'
	)
	test.equal(
		h.preAnalysis!.getPreferredMethod!({ queries: { rnaseqGeneCount: { defaultMethod: 'wilcoxon' } } }),
		undefined,
		'should not prefer the method of the gene counts'
	)
	test.end()
})

tape('dna methylation request body', async test => {
	const dmSettings = { minSamplesPerGroup: 3, excludeSexChr: true, deltaBetaCutoff: 0.1, centerDeltaBeta: true }
	const base = {
		kind: 'DM',
		genome: 'hg38-test',
		dslabel: 'TermdbTest',
		samplelst: getSamplelst(),
		filter: termfilter.filter,
		filter0: termfilter.filter0,
		min_samples_per_group: 3,
		exclude_sex_chr: true
	}

	{
		const settings = getRenderSettings({ ...dmSettings, elementType: 'promoter', xAxis: 'fold_change' })
		const config = { samplelst: getSamplelst(), confounderTws: [confounderTws[0]] }
		test.deepEqual(
			await getRequestBody(getModel(tt.DNA_METHYLATION, config, settings)),
			{ ...base, volcanoRender: getExpectedRender(), tw: confounderTws[0] },
			'should leave out the default element type, and plot fold-change when that axis is chosen'
		)
	}

	{
		const settings = getRenderSettings({ ...dmSettings, elementType: 'promoter_pls', xAxis: 'delta_beta' })
		const config = { samplelst: getSamplelst() }
		test.deepEqual(
			await getRequestBody(getModel(tt.DNA_METHYLATION, config, settings)),
			{
				...base,
				element_type: 'promoter_pls',
				volcanoRender: getExpectedRender({ xField: 'delta_beta', centerX: true }, { foldChangeCutoff: 0.1 })
			},
			'should send a non-default element type, and threshold and center the delta-beta axis'
		)
	}

	{
		const settings = getRenderSettings({
			...dmSettings,
			elementType: DMR_SCAN_ELEMENT_TYPE,
			xAxis: 'fold_change',
			scanChromosome: 'chr1',
			scanYAxis: 'min_smoothed_fdr',
			minCpgs: 4,
			lambda: 500,
			C: 2,
			fdrCutoff: 0.05
		})
		const config = { samplelst: getSamplelst(), confounderTws }
		const scanBody = {
			...base,
			element_type: DMR_SCAN_ELEMENT_TYPE,
			scan: {
				chromosome: 'chr1',
				yAxis: 'min_smoothed_fdr',
				minCpgs: 4,
				minDeltaBeta: 0.1,
				lambda: 500
			},
			volcanoRender: getExpectedRender({ xField: 'delta_beta' }, { foldChangeCutoff: 0.1 })
		}
		// a dataset whose scan runs on a CpG matrix with read depth
		const canAdjust = { queries: { dnaMethylation: { scanCovariates: true } } }
		test.deepEqual(
			await getRequestBody(getModel(tt.DNA_METHYLATION, config, settings, canAdjust)),
			{ ...scanBody, tw: confounderTws[0], tw2: confounderTws[1] },
			'should send the scan options that differ from the DMRcate defaults, uncentered, and both confounders'
		)
		const cannotAdjust = { queries: { dnaMethylation: { scanCovariates: false } } }
		test.deepEqual(
			await getRequestBody(getModel(tt.DNA_METHYLATION, config, settings, cannotAdjust)),
			scanBody,
			'should send no confounder with the scan of a dataset whose scan cannot take them'
		)
		test.deepEqual(config.confounderTws, confounderTws, 'and keep the confounders in the plot config')
		const promoterSettings = getRenderSettings({ ...dmSettings, elementType: 'promoter', xAxis: 'fold_change' })
		test.deepEqual(
			((await getRequestBody(getModel(tt.DNA_METHYLATION, config, promoterSettings, cannotAdjust))) as any).tw2,
			confounderTws[1],
			'which an element class of that dataset still sends'
		)
	}
	test.end()
})

tape('sendsConfounders(): which scans send confounders, for the scan and its follow-ups', test => {
	const can = { queries: { dnaMethylation: { scanCovariates: true } } }
	const cannot = { queries: { dnaMethylation: { scanCovariates: false } } }
	const scan = { elementType: DMR_SCAN_ELEMENT_TYPE }
	test.equal(sendsConfounders(scan, can), true, 'a scan on a matrix with read depth sends them')
	test.equal(sendsConfounders(scan, cannot), false, 'a scan on another matrix does not')
	test.equal(sendsConfounders(scan, undefined), false, 'nor where termdbConfig does not say')
	test.equal(sendsConfounders({ elementType: 'promoter' }, cannot), true, 'an element class always sends them')
	test.end()
})

tape('splicing request body', async test => {
	const settings = getRenderSettings({
		minSamplesPerIntron: 5,
		minSamplesPerGroup: 3,
		minCountsPerCluster: 30,
		deltaPsiCutoff: 0.05
	})
	const config = { samplelst: getSamplelst(), confounderTws: [confounderTws[0]] }
	test.deepEqual(
		await getRequestBody(getModel(tt.JUNCTION, config, settings)),
		{
			kind: 'DS',
			genome: 'hg38-test',
			dslabel: 'TermdbTest',
			samplelst: getSamplelst(),
			filter: termfilter.filter,
			filter0: termfilter.filter0,
			minSamplesPerIntron: 5,
			minSamplesPerGroup: 3,
			minCountsPerCluster: 30,
			volcanoRender: getExpectedRender({ xField: 'delta_psi' }, { foldChangeCutoff: 0.05 }),
			tw: confounderTws[0]
		},
		'should send the cluster filters and threshold the delta-PSI axis'
	)
	test.end()
})

/** what a dataset tells the client of its ligand-receptor data */
const lrTermdbConfig = {
	hasSampleAncestry: true,
	queries: {
		singleCell: {
			LR: {
				valueLabel: 'Communication probability',
				groups: [{ name: 'T', label: 'T cells' }, { name: 'B' }, { name: 'Treg', parent: 'T' }],
				featureTypes: ['interaction', 'pathway', 'aggregate']
			}
		}
	}
}

tape('cell-cell communication request body', async test => {
	const lrSettings = {
		featureType: 'pathway',
		cellGroupLevel: 'lineage',
		senderGroup: '',
		receiverGroup: '',
		minDetected: 10,
		onePerPatient: true
	}
	const config = { samplelst: getSamplelst() }
	test.deepEqual(
		await getRequestBody(getModel(tt.LIGAND_RECEPTOR, config, getRenderSettings(lrSettings))),
		{
			genome: 'hg38-test',
			dslabel: 'TermdbTest',
			samplelst: getSamplelst(),
			filter0: termfilter.filter0,
			featureType: 'pathway',
			level: 'lineage',
			minDetected: 10,
			allSamples: false,
			volcanoRender: getExpectedRender()
		},
		'should send the settings of the analysis, and no cell group when none is chosen'
	)
	const chosen: any = await getRequestBody(
		getModel(
			tt.LIGAND_RECEPTOR,
			config,
			getRenderSettings({
				...lrSettings,
				featureType: 'interaction',
				cellGroupLevel: 'subtype',
				senderGroup: 'T',
				receiverGroup: 'B',
				onePerPatient: false
			})
		)
	)
	test.deepEqual(
		[chosen.featureType, chosen.level, chosen.source, chosen.target, chosen.allSamples],
		['interaction', 'subtype', 'T', 'B', true],
		'should send the chosen sender and receiver, and ask for all samples without one per patient'
	)
	test.end()
})

tape('the cell-cell communication handler', test => {
	const h = getVolcanoHandler(tt.LIGAND_RECEPTOR)
	test.equal(h.route, 'termdb/singleCell/diffLR', 'should run on its route')
	test.equal(h.getRowNoun({}), 'features', 'should count features')
	test.deepEqual(h.directions, { up: 'higher', down: 'lower' }, 'should name the directions of change')
	test.notOk(h.gsea, 'should not offer gene set enrichment')
	test.notOk(h.actions.includes('highlight'), 'should not offer the gene set highlight')
	test.notOk(h.actions.includes('confounders'), 'should not offer confounding factors')

	const interaction = {
		source: 'T',
		target: 'B',
		feature: 'LIGA_RECA',
		name: 'LIGA - RECA',
		pathway: 'PATHA',
		n1: 20,
		n2: 30,
		mean1: 0.01,
		mean2: 0.04,
		detected1: 0.25,
		detected2: 0.5
	}
	test.equal(h.getRowKey(interaction), 'T|B|LIGA_RECA', 'should key a row by its sender, receiver and feature')
	test.deepEqual(
		h.getIdColumns({ featureType: 'interaction' }, lrTermdbConfig).map(c => [c.label, c.value(interaction)]),
		[
			['Sender', 'T cells'],
			['Receiver', 'B'],
			['Interaction', 'LIGA - RECA'],
			['Pathway', 'PATHA']
		],
		'should name an interaction by the labels of its cell groups, its name and its pathway'
	)
	test.deepEqual(
		h
			.getIdColumns({ featureType: 'pathway' })
			.map(c => [c.label, c.value({ source: 'T', target: 'B', feature: 'PATHA' })]),
		[
			['Sender', 'T'],
			['Receiver', 'B'],
			['Pathway', 'PATHA']
		],
		'should name a pathway by the names of its cell groups without the labels of a dataset'
	)
	const totals = h.getIdColumns({ featureType: 'aggregate' }, lrTermdbConfig)
	test.deepEqual(
		['count', 'weight'].map(feature => totals[2].value({ source: 'T', target: 'B', feature })),
		['Number of interactions', 'Summed communication probability'],
		'should name the totals by what they are'
	)
	test.deepEqual(
		h.getExtraColumns!({ settings: {}, config: {} }).map(c => [c.label, c.value(interaction)]),
		[
			['Mean (group 1)', 0.01],
			['Mean (group 2)', 0.04],
			['Detected % (group 1)', 25],
			['Detected % (group 2)', 50]
		],
		'should list the mean and the detection of each group in the table'
	)
	const shared: any = { effect: ['effect', 2], pValues: [['p', 0.01]] }
	test.deepEqual(
		h.getTooltipRows(interaction, { settings: { featureType: 'interaction' }, termdbConfig: lrTermdbConfig }, shared),
		[
			['Sender', 'T cells'],
			['Receiver', 'B'],
			['Interaction', 'LIGA - RECA'],
			['Pathway', 'PATHA'],
			['effect', 2],
			['Mean (group 1)', 0.01],
			['Detected (group 1)', '25% of 20 samples'],
			['Mean (group 2)', 0.04],
			['Detected (group 2)', '50% of 30 samples'],
			['p', 0.01]
		],
		'should list the feature, and the mean and detection of each group, in the tooltip'
	)

	const defaults: any = {}
	h.addDefaultSettings!(defaults, { app: { vocabApi: { termdbConfig: lrTermdbConfig } } })
	test.deepEqual(
		defaults,
		{
			featureType: 'pathway',
			cellGroupLevel: 'lineage',
			senderGroup: '',
			receiverGroup: '',
			minDetected: 10,
			onePerPatient: true
		},
		'should start on the pathways between lineages, one sample per patient'
	)
	const interactionOnly: any = {}
	h.addDefaultSettings!(interactionOnly, {
		app: { vocabApi: { termdbConfig: { queries: { singleCell: { LR: { featureTypes: ['interaction'] } } } } } }
	})
	test.equal(interactionOnly.featureType, 'interaction', 'should start on a feature type that the dataset has')

	// the plots of a row: the value of its feature by the groups, which ask for the samples of their patients
	const launched: any[] = []
	const filterGroups = [
		{ name: 'g1', in: true, filter: { type: 'tvslst' } },
		{ name: 'g2', in: true, values: [{ sampleId: 1 }] }
	]
	const actions = h.getRowActions!(interaction, {
		interactions: { launchPlot: (c: any) => launched.push(c) },
		config: {
			settings: { volcano: { featureType: 'interaction' } },
			tw: { term: { type: 'samplelst', name: 'groups' }, q: { groups: filterGroups } }
		},
		termdbConfig: lrTermdbConfig,
		queries: lrTermdbConfig.queries
	})
	test.deepEqual(
		actions.map(a => a.label),
		['Violin plot', 'Box plot'],
		'should offer the violin and the box plot of a row'
	)
	for (const a of actions) (a as any).onClick()
	test.deepEqual(
		launched.map(c => [c.chartType, c.childType]),
		[
			['summary', 'violin'],
			['summary', 'boxplot']
		],
		'should launch summary plots'
	)
	test.deepEqual(
		launched[0].term.term,
		{ type: 'ligandReceptor', source: 'T', target: 'B', featureType: 'interaction', feature: 'LIGA_RECA' },
		'should plot the term of the row, of the feature type of the run'
	)
	test.deepEqual(
		launched[0].term2.q.groups.map((g: any) => g.sampleMapping),
		['parentToChildren', undefined],
		'should ask a group defined by a filter for the samples of its patients'
	)

	const s = { ...defaults, senderGroup: 'T' }
	test.deepEqual(
		h.getProvenance!(s, { pseudocount: 0.001, repeatedSamples: { g1: 2, g2: 3 } }),
		[
			'method: Wilcoxon rank-sum test',
			'feature type: pathway',
			'cell groups: lineage',
			'sender: T; receiver: any',
			'min samples detected: 10',
			'one sample per patient (5 repeated samples left out)',
			'fold-change pseudocount: 0.001'
		],
		'should record the settings of a run and the samples left out'
	)
	test.ok(
		h.getProvenance!({ ...s, onePerPatient: false }, { pseudocount: 0.001 }).includes('all samples of a patient'),
		'should record a run on all samples'
	)
	test.end()
})

tape('cell-cell communication controls by what the dataset has', test => {
	const config: any = { samplelst: getSamplelst(), settings: { volcano: {} }, termType: tt.LIGAND_RECEPTOR }
	const getInputs = (termdbConfig?: any) =>
		new VolcanoControlInputs(config, tt.LIGAND_RECEPTOR, undefined, undefined, termdbConfig).inputs
	const keys = (inputs: any[]) => inputs.map(i => i.settingsKey)
	const own = ['featureType', 'cellGroupLevel', 'senderGroup', 'receiverGroup', 'minDetected', 'onePerPatient']

	const all = getInputs(lrTermdbConfig)
	test.deepEqual(keys(all).slice(0, own.length), own, 'should list its controls first')
	test.ok(keys(all).includes('foldChangeCutoff'), 'should keep the fold change cutoff')
	test.deepEqual(
		all.find(i => i.settingsKey == 'featureType')!.options!.map(o => o.value),
		['pathway', 'interaction', 'aggregate'],
		'should offer the feature types of the dataset, pathways first'
	)
	test.deepEqual(
		all.find(i => i.settingsKey == 'senderGroup')!.options,
		[
			{ value: '', label: 'Any' },
			{ value: 'T', label: 'T cells' },
			{ value: 'B', label: 'B' }
		],
		'should offer any sender or a lineage, by its label, and no subtype'
	)
	test.deepEqual(
		all.find(i => i.settingsKey == 'receiverGroup')!.options,
		all.find(i => i.settingsKey == 'senderGroup')!.options,
		'should offer the same cell groups as receiver'
	)

	const LR = lrTermdbConfig.queries.singleCell.LR
	const plain = getInputs({
		queries: { singleCell: { LR: { groups: LR.groups.filter(g => !g.parent), featureTypes: ['pathway'] } } }
	})
	test.deepEqual(
		keys(plain).slice(0, 3),
		['senderGroup', 'receiverGroup', 'minDetected'],
		'should leave out the feature type without a choice, and the level without subtypes'
	)
	test.notOk(
		keys(plain).includes('onePerPatient'),
		'should leave out one sample per patient without a sample hierarchy'
	)
	test.deepEqual(
		keys(getInputs()).slice(0, 3),
		['senderGroup', 'receiverGroup', 'minDetected'],
		'should build its controls without a dataset config'
	)
	test.end()
})

tape('numeric dictionary term request body', async test => {
	const settings = { termSet: 'setB', method: 'paired', cohensDCutoff: 0.5 }
	const config = { samplelst: getSamplelst() }
	test.deepEqual(
		await getRequestBody(getModel(tt.NUMERIC_TERM_DA, config, getRenderSettings(settings))),
		{
			genome: 'hg38-test',
			dslabel: 'TermdbTest',
			samplelst: getSamplelst(),
			filter0: termfilter.filter0,
			termSet: 'setB',
			method: 'paired',
			volcanoRender: getExpectedRender({ xField: 'cohens_d' }, { foldChangeCutoff: 0.5 })
		},
		"should send the term set and the method, and plot and threshold on Cohen's d"
	)
	test.end()
})

tape('the numeric dictionary term handler', test => {
	const h = getVolcanoHandler(tt.NUMERIC_TERM_DA)
	test.equal(h.route, 'termdb/diffNumericTerms', 'should run on its route')
	test.equal(h.getRowNoun({}), 'variables', 'should count variables')
	test.deepEqual(h.directions, { up: 'higher', down: 'lower' }, 'should name the directions of change')
	test.notOk(h.actions.includes('highlight'), 'should not offer the gene set highlight')
	test.notOk(h.actions.includes('confounders'), 'should not offer confounding factors')

	const row = { term_id: 't1', term_name: 'Term 1', n1: 20, n2: 30, mean1: 0.25, mean2: 0.5, cohens_d: 1.5 }
	test.deepEqual(
		h.getIdColumns({}).map(c => [c.label, c.value(row)]),
		[['Variable', 'Term 1']],
		'should name a row by the name of its term'
	)
	const run = { settings: {}, config: {} }
	const effect = h.getTableEffectColumn!(run)!
	test.deepEqual([effect.label, effect.value(row)], ["Cohen's d", 1.5], "should lead the table with Cohen's d")
	test.deepEqual(
		h.getExtraColumns!(run).map(c => [c.label, c.value(row)]),
		[
			['Mean (group 1)', 0.25],
			['Mean (group 2)', 0.5],
			['Samples (group 1)', 20],
			['Samples (group 2)', 30]
		],
		'should list the mean and the number of samples of each group in the table'
	)
	const shared: any = { effect: ['effect', 1.5], pValues: [['p', 0.01]] }
	test.deepEqual(
		h.getTooltipRows(row, { settings: {} }, shared),
		[
			['Variable', 'Term 1'],
			['effect', 1.5],
			['Mean (group 1)', '0.25 of 20 samples'],
			['Mean (group 2)', '0.5 of 30 samples'],
			['p', 0.01]
		],
		'should list the term, and the mean of each group, in the tooltip'
	)

	const termdbConfig = {
		numericDictTermDA: {
			termSets: [
				{ id: 'setA', label: 'Set A' },
				{ id: 'setB', label: 'Set B' }
			]
		}
	}
	const defaults: any = {}
	h.addDefaultSettings!(defaults, { app: { vocabApi: { termdbConfig } } })
	test.deepEqual(
		defaults,
		{ termSet: 'setA', method: 'wilcoxon', cohensDCutoff: 0.2 },
		'should start on the first term set of the dataset, with the rank-sum test'
	)
	const without: any = {}
	h.addDefaultSettings!(without, { app: { vocabApi: { termdbConfig: {} } } })
	test.equal(without.termSet, '', 'should name no term set for a dataset without one')

	// the methods of the pre-analysis panel
	const counts = { numControl: 20, numCase: 30, lowMemoryMethods: [], sampleLabel: 'samples' }
	test.deepEqual(
		h.preAnalysis!.getMethodOptions!(counts),
		[
			{ label: 'Wilcoxon rank-sum', value: 'wilcoxon' },
			{ label: 'Wilcoxon signed-rank, paired by patient', value: 'paired' }
		],
		'should offer both methods when the samples can be paired'
	)
	test.deepEqual(
		h.preAnalysis!.getMethodOptions!({ ...counts, pairAlert: 'too few pairs' }).map(o => [
			o.value,
			o.disabled,
			o.reason
		]),
		[
			['wilcoxon', undefined, undefined],
			['paired', true, 'too few pairs']
		],
		'should gray out the paired method with the reason when it cannot run'
	)
	// the panel grays out the options of a comparison that has an alert, by changing them
	for (const pairAlert of [undefined, 'too few pairs'])
		for (const o of h.preAnalysis!.getMethodOptions!({ ...counts, pairAlert }))
			Object.assign(o, { disabled: true, reason: 'a group is too small' })
	test.deepEqual(
		h.preAnalysis!.getMethodOptions!(counts).map(o => [o.value, o.disabled, o.reason]),
		[
			['wilcoxon', undefined, undefined],
			['paired', undefined, undefined]
		],
		'should offer both methods again after the options of another comparison were grayed out'
	)

	// the plots of a row: the value of its term by the groups, which ask for the samples of their patients
	const launched: any[] = []
	const filterGroups = [
		{ name: 'g1', in: true, filter: { type: 'tvslst' } },
		{ name: 'g2', in: true, values: [{ sampleId: 1 }] }
	]
	const filter = { type: 'tvslst', in: true, join: '', lst: [] }
	const actions = h.getRowActions!(row, {
		interactions: { launchPlot: (c: any) => launched.push(c) },
		config: { filter, tw: { term: { type: 'samplelst', name: 'groups' }, q: { groups: filterGroups } } },
		termdbConfig: { hasSampleAncestry: true },
		queries: {}
	})
	test.deepEqual(
		actions.map(a => a.label),
		['Violin plot', 'Box plot'],
		'should offer the violin and the box plot of a row'
	)
	for (const a of actions) (a as any).onClick()
	test.deepEqual(
		launched.map(c => [c.chartType, c.childType, c.filter]),
		[
			['summary', 'violin', filter],
			['summary', 'boxplot', filter]
		],
		'should launch summary plots with the filter of the volcano'
	)
	test.deepEqual(
		launched[0].term,
		{ id: 't1', q: { mode: 'continuous' } },
		'should plot the values of the term of the row'
	)
	test.deepEqual(
		launched[0].term2.q.groups.map((g: any) => g.sampleMapping),
		['parentToChildren', undefined],
		'should ask a group defined by a filter for the samples of its patients'
	)

	test.deepEqual(
		h.getProvenance!({ ...defaults }, {}),
		['method: Wilcoxon rank-sum', 'variables: setA', 'one sample per patient in a group'],
		'should record the settings of a rank-sum run'
	)
	test.deepEqual(
		h.getProvenance!({ ...defaults, method: 'paired' }, {}),
		[
			'method: Wilcoxon signed-rank, paired by patient',
			'variables: setA',
			'the first sample of a patient in each group'
		],
		'should record the settings of a paired run'
	)
	test.end()
})

tape('numeric dictionary term controls by what the dataset has', test => {
	const config: any = { samplelst: getSamplelst(), settings: { volcano: {} }, termType: tt.NUMERIC_TERM_DA }
	const getInputs = (termdbConfig?: any) =>
		new VolcanoControlInputs(config, tt.NUMERIC_TERM_DA, undefined, undefined, termdbConfig).inputs
	const keys = (inputs: any[]) => inputs.map(i => i.settingsKey)
	const sets = [
		{ id: 'setA', label: 'Set A' },
		{ id: 'setB', label: 'Set B' }
	]

	const all = getInputs({ numericDictTermDA: { termSets: sets } })
	test.deepEqual(keys(all).slice(0, 3), ['termSet', 'method', 'cohensDCutoff'], 'should list its controls first')
	test.notOk(keys(all).includes('foldChangeCutoff'), 'should leave out the fold change cutoff, which it does not plot')
	test.deepEqual(
		all.find(i => i.settingsKey == 'termSet')!.options,
		[
			{ label: 'Set A', value: 'setA' },
			{ label: 'Set B', value: 'setB' }
		],
		'should offer the term sets of the dataset, by their labels'
	)
	test.deepEqual(
		all.find(i => i.settingsKey == 'method')!.options!.map(o => o.value),
		['wilcoxon', 'paired'],
		'should offer both methods'
	)
	test.deepEqual(
		keys(getInputs({ numericDictTermDA: { termSets: sets.slice(0, 1) } })).slice(0, 2),
		['method', 'cohensDCutoff'],
		'should leave out the term set without a choice'
	)
	test.deepEqual(
		keys(getInputs()).slice(0, 2),
		['method', 'cohensDCutoff'],
		'should build its controls without a dataset config'
	)
	test.end()
})

tape('single-cell cell type request body', async test => {
	const config = { sample: 's1', termId: 'cluster', categoryName: '3' }
	test.deepEqual(
		await getRequestBody(getModel(tt.SINGLECELL_CELLTYPE, config, getRenderSettings())),
		{
			genome: 'hg38-test',
			dslabel: 'TermdbTest',
			sample: 's1',
			termId: 'cluster',
			categoryName: '3',
			volcanoRender: getExpectedRender()
		},
		'should send the sample and the cell category'
	)
	test.end()
})

tape('proteome request body', async test => {
	const config = { proteomeDetails: { organism: 'human', assay: 'TMT', cohort: 'c1', other: 'not sent' } }
	test.deepEqual(
		await getRequestBody(getModel(tt.PROTEOME_DAP, config, getRenderSettings())),
		{
			genome: 'hg38-test',
			dslabel: 'TermdbTest',
			organism: 'human',
			assay: 'TMT',
			cohort: 'c1',
			volcanoRender: getExpectedRender()
		},
		'should send the organism, assay and cohort'
	)
	test.end()
})

tape('unsupported data type', async test => {
	const model = getModel(tt.SINGLECELL_GENE_EXPRESSION, {}, getRenderSettings())
	try {
		await model.getData({}, getRenderSettings())
		test.fail('should throw')
	} catch (e: any) {
		test.equal(
			e.message,
			`Volcano plot does not support route for termType='${tt.SINGLECELL_GENE_EXPRESSION}'`,
			'should throw before any request'
		)
	}
	test.end()
})

tape('getVolcanoHandler()', test => {
	for (const termType of [
		tt.GENE_EXPRESSION,
		tt.ISOFORM_EXPRESSION,
		tt.DNA_METHYLATION,
		tt.JUNCTION,
		tt.SINGLECELL_CELLTYPE,
		tt.PROTEOME_DAP,
		tt.LIGAND_RECEPTOR,
		tt.NUMERIC_TERM_DA
	]) {
		test.equal(getVolcanoHandler(termType).termType, termType, `should find the handler of ${termType}`)
	}
	for (const termType of [tt.SINGLECELL_GENE_EXPRESSION, '__proto__', 'toString']) {
		test.throws(() => getVolcanoHandler(termType), /does not support route/, `should find no handler for ${termType}`)
	}
	test.end()
})

tape('p-value controls by data type', test => {
	const config: any = { samplelst: getSamplelst(), settings: { volcano: {} } }
	for (const termType of [
		tt.GENE_EXPRESSION,
		tt.ISOFORM_EXPRESSION,
		tt.DNA_METHYLATION,
		tt.JUNCTION,
		tt.SINGLECELL_CELLTYPE,
		tt.PROTEOME_DAP,
		tt.LIGAND_RECEPTOR,
		tt.NUMERIC_TERM_DA
	]) {
		const inputs = new VolcanoControlInputs({ ...config, termType }, termType).inputs
		const pValue = inputs.find(i => i.settingsKey == 'pValue')!
		const pValueType = inputs.find(i => i.settingsKey == 'pValueType')!
		const isFdr = termType == tt.PROTEOME_DAP
		test.equal(
			pValue.label,
			isFdr ? 'FDR significance (-log₁₀)' : 'P value significance (-log₁₀)',
			`${termType} should label its significance cutoff`
		)
		test.equal(
			pValue.title,
			isFdr
				? 'The FDR threshold to determine statistical significance'
				: 'The p-value threshold to determine statistical significance',
			`${termType} should describe its significance cutoff`
		)
		test.equal(
			(pValueType as any).getDisplayStyle({ settings: { volcano: {} } }),
			isFdr ? 'none' : '',
			`${termType} should ${isFdr ? 'hide' : 'show'} the p-value type`
		)
	}
	test.equal(
		(
			new VolcanoControlInputs({ ...config, termType: tt.DNA_METHYLATION }, tt.DNA_METHYLATION).inputs.find(
				i => i.settingsKey == 'pValueType'
			) as any
		).getDisplayStyle({ settings: { volcano: { elementType: DMR_SCAN_ELEMENT_TYPE } } }),
		'none',
		'a DMR scan should hide the p-value type'
	)
	test.end()
})

tape('GSEA tab by data type', test => {
	const holder: any = select(document.body).append('div')
	for (const [termType, visible] of [
		[tt.GENE_EXPRESSION, true],
		[tt.DNA_METHYLATION, true],
		[tt.SINGLECELL_CELLTYPE, true],
		[tt.JUNCTION, false],
		[tt.PROTEOME_DAP, false],
		[tt.ISOFORM_EXPRESSION, false],
		[tt.LIGAND_RECEPTOR, false],
		[tt.NUMERIC_TERM_DA, false]
	] as [string, boolean][]) {
		const view = new DiffAnalysisView(
			{} as any,
			{ termType, childType: 'volcano' } as any,
			{
				tabsDiv: holder.append('div')
			} as any
		)
		const gsea = view.tabsData.find(t => t.id == 'gsea') as any
		test.equal(gsea.isVisible(), visible, `${termType} should ${visible ? 'show' : 'hide'} the GSEA tab`)
	}
	holder.remove()
	test.end()
})

tape('GSEA tab is hidden when the server cannot run a GSEA method', test => {
	const holder: any = select(document.body).append('div')
	for (const [unavailable, visible] of [
		[['blitzgsea'], true],
		[['cerno', 'ora'], true],
		[['blitzgsea', 'cerno', 'ora'], false]
	] as [string[], boolean][]) {
		const view = new DiffAnalysisView(
			{ vocabApi: { termdbConfig: { unavailable } } } as any,
			{ termType: tt.GENE_EXPRESSION, childType: 'volcano' } as any,
			{
				tabsDiv: holder.append('div')
			} as any
		)
		const gsea = view.tabsData.find(t => t.id == 'gsea') as any
		test.equal(
			gsea.isVisible(),
			visible,
			`unavailable=[${unavailable}] should ${visible ? 'show' : 'hide'} the GSEA tab`
		)
	}
	holder.remove()
	test.end()
})

tape('getRowKey() by data type', test => {
	const cases: [string, any, string][] = [
		[tt.GENE_EXPRESSION, { gene_name: 'TP53' }, 'TP53'],
		[tt.ISOFORM_EXPRESSION, { gene_name: 'ENST00000269305', gene: 'TP53' }, 'ENST00000269305'],
		[tt.SINGLECELL_CELLTYPE, { gene_name: 'CD3E' }, 'CD3E'],
		[tt.PROTEOME_DAP, { gene_name: 'P04637', gene: 'TP53' }, 'P04637'],
		[tt.DNA_METHYLATION, { promoter_id: 'NKAP.p4_chrX:100-200', gene_name: 'NKAP' }, 'NKAP.p4_chrX:100-200'],
		/* a cluster names no gene_name: the p-value table row hover and the hover and click tables
		looked it up by gene_name, and so matched no dot */
		[tt.JUNCTION, { cluster_id: 'clu_1', genes: 'GENEA' }, 'clu_1'],
		// a pathway or an interaction has a row for each sender and receiver
		[tt.LIGAND_RECEPTOR, { source: 'T', target: 'B', feature: 'PATHA' }, 'T|B|PATHA'],
		// a term is named in the row, and identified by its id
		[tt.NUMERIC_TERM_DA, { term_id: 't1', term_name: 'Term 1' }, 't1']
	]
	for (const [termType, d, key] of cases) {
		test.equal(getVolcanoHandler(termType).getRowKey(d), key, `a ${termType} row should be keyed by ${key}`)
	}
	test.end()
})

tape('canTestIsoforms()', test => {
	test.equal(canTestIsoforms('wilcoxon'), true, 'by Wilcoxon')
	test.equal(canTestIsoforms('edgeR', [9, 3]), false, 'not by edgeR')
	test.equal(canTestIsoforms('limma'), false, 'nor by limma, also before the group sizes are known')
	test.equal(canTestIsoforms('edgeR', [8, 8]), true, 'by any method when the groups are too small for Wilcoxon')
	test.end()
})
