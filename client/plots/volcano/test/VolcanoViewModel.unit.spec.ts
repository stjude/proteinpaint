import tape from 'tape'
import * as testData from './testData'
import { VolcanoViewModel } from '../viewModel/VolcanoViewModel'

/* Tests:
    - init VolcanoViewModel
    - setDataType
    - setMinMaxValues
    - setPlotDimensions
    - setPointData
    - setPointData, when every row is in the browser
    - setStatsData
	- setUserActions
	- pValueLabel per term type (scan, proteome DAP)
	- labels and hidden actions by data type
*/

const mockSettings = {
	defaultSignColor: 'red',
	defaultNonSignColor: 'black',
	defaultHighlightColor: '#ffa200',
	foldChangeCutoff: 0,
	height: 400,
	method: 'edgeR',
	minCount: 10,
	minTotalCount: 15,
	pValue: 1.3,
	pValueType: 'adjusted',
	rankBy: 'abs(foldChange)',
	showImages: false,
	showPValueTable: false,
	width: 400
}

const mockConfig = {
	confounderTws: [],
	highlightedData: [],
	settings: {
		volcano: mockSettings
	},
	termType: 'geneExpression',
	samplelst: {
		groups: testData.groups
	},
	tw: {
		q: {
			groups: testData.groups
		},
		term: {
			name: 'Sensitive vs Resistant',
			type: 'samplelst',
			values: {
				Sensitive: {
					color: '#1b9e77',
					key: 'Sensitive',
					label: 'Sensitive',
					list: testData.group1Values
				},
				Resistant: {
					color: '#d95f02',
					key: 'Resistant',
					label: 'Resistant',
					list: testData.group2Values
				}
			}
		}
	}
}

// The server returns `data: VolcanoData` — threshold-passing rows live at
// `data.dots`, alongside the pre-rendered PNG + extents + total row count.
// Under the legacy fixture (pValue=1.3, foldChangeCutoff=0, pValueType='adjusted')
// only C1orf159 passes, so `dots` mirrors the 1 interactive row the server
// would emit for the old 10-row fixture; totalRows=10 lets numNonSignificant=9
// fall out for the stats tests.
const significantRow = testData.responseData.find((d: any) => d.gene_name === 'C1orf159')
// Server now echoes pixel_x/pixel_y per dot (manhattan trick) so the SVG
// overlay lands exactly on the rasterized PNG dot.
const significantWithPixels = significantRow ? { ...significantRow, pixel_x: 350, pixel_y: 100 } : null
const mockResponse = {
	data: {
		dots: significantWithPixels ? [significantWithPixels] : [],
		volcanoPng: '',
		plotExtent: {
			xMin: -0.1281,
			xMax: 0.6196,
			yMin: -0.192065410979292,
			yMax: 2.677780705266081,
			xMinUnpadded: -0.122,
			xMaxUnpadded: 0.59,
			yMinUnpadded: 0,
			yMaxUnpadded: 2.55,
			dotRadiusPx: 2,
			pixelWidth: 404,
			pixelHeight: 404,
			plotLeft: 0,
			plotTop: 0,
			plotRight: 404,
			plotBottom: 404,
			minNonZeroPValue: 1e-9
		},
		totalRows: testData.responseData.length,
		totalSignificantRows: significantRow ? 1 : 0,
		// C1orf159, the one significant row here, has fold_change -0.0021 — so it counts down
		totalSignificantUp: 0,
		totalSignificantDown: significantRow ? 1 : 0,
		xOffset: 0,
		centered: false // uncentered, so the axis label carries no "− median"
	},
	images: [],
	method: 'edgeR',
	sample_size1: 3,
	sample_size2: 3
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/volcano/Volcano -***-')
	test.end()
})

tape('init VolcanoViewModel', function (test) {
	test.timeoutAfter(100)

	const viewModel = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)
	test.equal(viewModel.config, mockConfig, `Should properly set config`)
	test.equal(viewModel.response, mockResponse, `Should properly set response`)
	test.equal(viewModel.settings, mockSettings, `Should properly set settings`)
	test.equal(viewModel.termType, mockConfig.termType, 'Should properly set termType')
	test.equal(viewModel.numSignificant, 1, 'Should properly set numSignificant')
	test.equal(viewModel.numNonSignificant, 9, 'Should properly set numNonSignificant')

	test.end()
})

tape('setDataType', function (test) {
	test.timeoutAfter(100)

	const viewModel = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)

	viewModel.setDataType()
	test.equal(viewModel.dataType, 'genes', 'Should properly set dataType')

	test.end()
})

tape('setMinMaxValues', function (test) {
	test.timeoutAfter(100)

	const viewModel = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)

	viewModel.setMinMaxValues()
	test.equal(viewModel.minLogFoldChange, -0.1281, 'Should properly set minLogFoldChange')
	test.equal(viewModel.maxLogFoldChange, 0.6196, 'Should properly set maxLogFoldChange')
	test.equal(viewModel.minLogPValue, -0.192065410979292, 'Should properly set minLogPValue')
	test.equal(viewModel.maxLogPValue, 2.677780705266081, 'Should properly set maxLogPValue')
	test.equal(viewModel.minNonZeroPValue, 1e-9, 'Should properly set minNonZeroPValue')

	test.end()
})

tape('setPlotDimensions', function (test) {
	test.timeoutAfter(100)

	const viewModel = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)

	const plotDim = viewModel.setPlotDimensions()
	// Plot rect grows by 2*dotRadiusPx (= 4 px here) on each axis to match the
	// server's PNG padding, so all dependent positions shift by 4.
	test.deepEqual(plotDim.svg, { height: 594, width: 544 }, 'Should properly set svg')
	test.deepEqual(plotDim.xAxisLabel, { x: 282, y: 514 }, 'Should properly set xAxisLabel')
	test.deepEqual(
		plotDim.yAxisLabel,
		{ text: '-log10(adjusted p-value)', x: 23.333333333333332, y: 242 },
		'Should properly set yAxisLabel'
	)
	test.deepEqual(plotDim.plot, { height: 404, width: 404, x: 90, y: 40 }, 'Should properly set plot')
	test.deepEqual(
		plotDim.logFoldChangeLine,
		{ x: 159.2154607462886, y1: 40, y2: 444 },
		'Should properly set logFoldChangeLine'
	)

	test.end()
})

tape('setPointData', function (test) {
	test.timeoutAfter(100)

	const viewModel = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)

	const plotDim = viewModel.setPlotDimensions()
	const { pointData, imagePoints } = viewModel.setPointData(plotDim, 'red', 'blue')
	test.equal(imagePoints, undefined, 'Should have no imagePoints when the server drew every dot in the image')

	// Only significant rows are in response.data; non-significant dots live in the PNG.
	test.equal(pointData.length, 1, 'Should properly set pointData length')
	test.equal(
		pointData.filter((d: any) => d.color === 'black').length,
		0,
		'All overlay circles are significant, so none should be colored as non-significant (black)'
	)
	test.equal(
		pointData.filter((d: any) => d.highlighted === false).length,
		1,
		'Should properly set highlighted property for each data point'
	)
	test.equal(pointData.filter((d: any) => d.radius === 2).length, 1, 'Should properly set radius for each data point')

	// mockSettings has showPValueTable: false. The rows must be collected anyway — "Download p value
	// table" reads them, and gating them on the display toggle shipped a header-only tsv.
	test.equal(
		viewModel.pValueTable.rows.length,
		1,
		'Should collect p value table rows even when the table is not displayed'
	)

	test.end()
})

tape('setPointData: rowKeys map rows to the dot identity', function (test) {
	test.timeoutAfter(100)

	// Gene expression: the Gene Name cell already IS the identity.
	const geVm = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)
	geVm.setPointData(geVm.setPlotDimensions(), 'red', 'blue')
	const geRow = geVm.pValueTable.rows[0]
	test.equal(geVm.pValueTable.rowKeys.get(geRow), 'C1orf159', 'gene expression row should key on gene_name')

	/* DNA methylation: the Promoter cell shows a formatted label, so the identity is
	only recoverable through rowKeys. This is the regression -- hover/click highlighting
	compared the label against promoter_id and never matched a dot. */
	const dmDot = {
		promoter_id: 'NKAP.p4_chrX:119943104-119945251',
		gene_name: 'NKAP',
		chr: 'chrX',
		start: 119943104,
		stop: 119945251,
		fold_change: 0.6196,
		original_p_value: 0.0001,
		adjusted_p_value: 0.001,
		pixel_x: 350,
		pixel_y: 100
	}
	const dmVm = new VolcanoViewModel(
		{ ...mockConfig, termType: 'dnaMethylation' } as any,
		{ ...mockResponse, data: { ...mockResponse.data, dots: [dmDot] as any } },
		mockSettings as any
	)
	dmVm.setPointData(dmVm.setPlotDimensions(), 'red', 'blue')
	const dmRow = dmVm.pValueTable.rows[0]

	test.equal(dmRow[0].value, 'p4 · chrX:119943104-119945251', 'Promoter cell should show the formatted label')
	test.equal(
		dmVm.pValueTable.rowKeys.get(dmRow),
		'NKAP.p4_chrX:119943104-119945251',
		'methylation row should key on the raw promoter_id, not the displayed label'
	)
	test.notEqual(dmRow[0].value, dmVm.pValueTable.rowKeys.get(dmRow), 'label and identity must be distinct here')

	test.end()
})

/* The methylation table builds its columns in setPTableColumns and its cells in setPointData,
in two separate splices that must agree on ordinal position. Nothing enforces that structurally,
and getting it wrong renders Δβ under the "Mean β" header — wrong but entirely plausible on
screen. So assert the pairing by looking each value up through its own column label rather than
by a hardcoded index, which is also what the sort and download helpers do. */
/* The provenance line is what lets a downloaded table be traced back to the run that made it, so
its value is entirely in completeness: a setting that silently stops appearing turns two files
that differ for a real reason into two files that look identically configured. Assert each field
is present rather than matching the whole string, so wording can change but a dropped field
fails. */
tape('setProvenance records groups, sizes and every result-affecting setting', function (test) {
	test.timeoutAfter(100)

	const settings = {
		...mockSettings,
		minSamplesPerGroup: 3,
		excludeSexChr: false,
		xAxis: 'delta_beta',
		deltaBetaCutoff: 0.1
	}
	const vm = new VolcanoViewModel({ ...mockConfig, termType: 'dnaMethylation' } as any, mockResponse, settings as any)
	const p = vm.viewData.provenance

	test.ok(p.includes('Sensitive') && p.includes('Resistant'), 'names both groups')
	test.ok(p.includes('n=3'), 'records the sample size the model actually used')
	test.ok(/group1 \(control\)/.test(p) && /group2 \(case\)/.test(p), 'labels which arm is control vs case')
	test.ok(p.includes('confounders: none'), 'states confounders explicitly rather than omitting them when absent')
	/* The setting that changes WHAT was tested rather than how. Without it an exported
	p-value table cannot be attributed to an element matrix after the fact, and two runs on
	different matrices look interchangeable. Defaults to 'promoter' so a legacy
	single-matrix run is still labelled rather than blank. */
	test.ok(p.includes('element class: promoter'), 'records elementType, defaulting when unset')
	/* Differential methylation always plots and thresholds on delta-beta, so the provenance must
	say so in both places — the axis and the cutoff. A bare "0.1" is ambiguous, since it is a
	plausible value in either unit. */
	test.ok(p.includes('x axis: delta-beta'), 'records that DM plots delta-beta')
	test.ok(p.includes('|delta-beta| > 0.1'), 'names the effect-size measure the cutoff applies to')
	test.ok(p.includes('min samples per group: 3'), 'records minSamplesPerGroup')
	test.ok(p.includes('exclude sex chromosomes: no'), 'records excludeSexChr')
	// pValue is stored as -log10, so the line must show the p a reader would recognise
	test.ok(p.includes('adjusted p < 0.05'), 'converts the -log10 threshold back to a readable p-value')

	test.end()
})

/* "case" and "control" are slot names, not group names, so the old axis label said how big an
effect was but not which direction it pointed. Naming the groups is the only place on the plot
that states the direction -- the provenance line does too, but only inside a downloaded file. */
tape('deltaBetaAxisLabel names the groups in subtraction order', function (test) {
	test.timeoutAfter(100)

	const dmConfig = { ...mockConfig, termType: 'dnaMethylation' } as any
	const vm = new VolcanoViewModel(dmConfig, mockResponse, mockSettings as any)
	const label = vm.viewData.deltaBetaAxisLabel

	// groups[0] is the control and groups[1] the case, and delta_beta is case - control,
	// so the case name must come first for the label to describe the actual subtraction
	test.equal(label, 'Δβ (Resistant − Sensitive)', 'reads case − control using the real group names')

	{
		// a long name must be shortened the same way the group labels above the plot are,
		// or it overflows the centered axis label
		const longName = 'Not in a group with a very long user supplied name'
		const cfg = {
			...dmConfig,
			samplelst: { groups: [{ ...testData.groups[0], name: longName }, testData.groups[1]] }
		}
		const shortened = new VolcanoViewModel(cfg, mockResponse, mockSettings as any).viewData.deltaBetaAxisLabel!
		test.ok(shortened.includes('...'), 'shortens an over-long group name')
		test.ok(!shortened.includes(longName), 'does not emit the full over-long name')
	}

	{
		/* Falls back rather than rendering "Δβ (undefined − undefined)". Called directly rather
		than through the constructor: single-cell DE has no config.samplelst at all, but a
		constructor call cannot reach that state here because setTermInfo() runs first and
		hard-requires groups[0]/[1] for the term types that do use samplelst. */
		const noGroups = (VolcanoViewModel.prototype as any).setDeltaBetaAxisLabel.call({ config: {} })
		test.equal(noGroups, undefined, 'undefined when the config carries no sample groups')
	}

	test.end()
})

tape('setPointData: methylation cells line up with their column headers', function (test) {
	test.timeoutAfter(100)

	const dmDot = {
		promoter_id: 'NKAP.p4_chrX:119943104-119945251',
		gene_name: 'NKAP',
		chr: 'chrX',
		start: 119943104,
		stop: 119945251,
		fold_change: 0.6196,
		mean_beta_control: 0.42,
		mean_beta_case: 0.61,
		delta_beta: 0.19,
		original_p_value: 0.0001,
		adjusted_p_value: 0.001,
		pixel_x: 350,
		pixel_y: 100
	}
	const vm = new VolcanoViewModel(
		{ ...mockConfig, termType: 'dnaMethylation' } as any,
		{ ...mockResponse, data: { ...mockResponse.data, dots: [dmDot] as any } },
		mockSettings as any
	)
	vm.setPointData(vm.setPlotDimensions(), 'red', 'blue')
	const row = vm.pValueTable.rows[0]
	const cols = vm.pValueTable.columns

	test.equal(cols.length, row.length, 'one cell per column')
	const cellFor = (label: string) => row[cols.findIndex(c => c.label == label)]?.value

	test.equal(cellFor('Δβ'), 0.19, 'Δβ cell sits under the Δβ header')
	test.equal(cellFor('Mean β (group 1)'), 0.42, 'group 1 mean beta is the control mean')
	test.equal(cellFor('Mean β (group 2)'), 0.61, 'group 2 mean beta is the case mean')
	// 0.62, not 0.6196: table cells are passed through roundValueAuto for display
	test.equal(cellFor('log₂(fold-change)'), 0.62, 'fold-change stayed put when the beta columns were inserted')
	test.equal(cellFor('Adjusted p-value'), 0.001, 'the p-value columns shifted right rather than being overwritten')

	// Δβ is the interpretable effect size and must sit beside the fold-change, not off in the tail
	test.equal(
		cols.findIndex(c => c.label == 'Δβ') - cols.findIndex(c => c.label == 'log₂(fold-change)'),
		1,
		'Δβ is immediately after log₂(fold-change)'
	)

	test.end()
})

tape('setStatsData', function (test) {
	test.timeoutAfter(100)

	const viewModel = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)

	const statsData = viewModel.setStatsData()
	const expected = [
		{ label: 'Percentage of significant genes', value: 10 },
		{ label: 'Number of significant genes', value: 1 },
		{ label: 'Number of total genes', value: 10 },
		{ label: 'Sensitive sample size (control group)', value: 3 },
		{ label: 'Resistant sample size (case group)', value: 3 }
	]
	test.deepEqual(statsData, expected, 'Should properly set statsData')

	test.end()
})

tape('setUserActions', function (test) {
	test.timeoutAfter(100)

	let result, expected

	const viewModel = new VolcanoViewModel(mockConfig as any, mockResponse, mockSettings as any)

	result = viewModel.setUserActions()
	expected = { noShow: new Set() }
	test.deepEqual(result, expected, `Should properly set user actions when method is ${viewModel.settings.method}`)

	viewModel.settings.method = 'wilcoxon'
	result = viewModel.setUserActions()
	expected = { noShow: new Set(['confounders']) }
	test.deepEqual(result, expected, `Should properly set user actions when method is ${viewModel.settings.method}`)

	test.end()
})

/* A DMR scan reaches the volcano as one more element class, with its own column set. The columns
are built in setPTableColumns and the cells in setPointData, in separate splices, so the pairing
is asserted through the column labels rather than by index -- a swap would render CpG counts under
"Width" and look entirely plausible. The single-p contract (one column, one label everywhere) is
what lets the DAP special case and the scan share one code path. */
tape('DMR scan rows: one p, scan columns paired to their cells, scan stats and provenance', function (test) {
	test.timeoutAfter(100)

	const scanDot = {
		promoter_id: 'chr1:1000-2000',
		element_id: 'chr1:1000-2000',
		element_class: 'dmr',
		gene_name: 'GENEA, GENEB',
		chr: 'chr1',
		start: 1000,
		stop: 2000,
		delta_beta: -0.21,
		fold_change: -0.35,
		original_p_value: 0.012,
		adjusted_p_value: 0.012,
		no_cpgs: 14,
		pixel_x: 10,
		pixel_y: 10
	}
	const scan = {
		chromosomes: ['chr1'],
		totalProbesAnalyzed: 1000,
		called: 3,
		minCpgs: 5,
		kept: 2,
		hyper: 1,
		hypo: 1,
		width: { median: 1000, q1: 800, q3: 1500 }
	}
	const settings = {
		...mockSettings,
		elementType: 'dmr_scan',
		xAxis: 'delta_beta',
		deltaBetaCutoff: 0.1,
		minSamplesPerGroup: 3,
		excludeSexChr: false,
		scanChromosome: '',
		minCpgs: 5
	}
	const scanResponse = { ...mockResponse, scan, data: { ...mockResponse.data, dots: [scanDot] as any } } as any
	// a dataset whose scan runs on a CpG matrix with read depth
	const canAdjust = { queries: { dnaMethylation: { scanCovariates: true } } }
	const vm = new VolcanoViewModel(
		{ ...mockConfig, termType: 'dnaMethylation' } as any,
		scanResponse,
		settings as any,
		canAdjust
	)
	const cols = vm.pValueTable.columns.map(c => c.label)
	const row = vm.pValueTable.rows[0]
	test.equal(row.length, cols.length, 'every column has a cell')
	const cell = (label: string) => row[cols.indexOf(label)]?.value
	test.deepEqual(
		cols,
		['DMR', 'Gene(s)', 'Δβ', 'Peak Δβ', 'CpGs', 'Width (bp)', 'Min smoothed FDR'],
		'scan columns, in order, with a single p column named for the statistic'
	)
	test.equal(cell('DMR'), 'chr1:1000-2000', 'the row is labelled by its coordinate')
	test.equal(cell('Δβ'), -0.21, 'Δβ is the mean delta-beta')
	test.equal(cell('Peak Δβ'), -0.35, 'the peak rides in fold_change')
	test.equal(cell('CpGs'), 14, 'CpG count under CpGs')
	test.equal(cell('Width (bp)'), 1000, 'width under Width')
	test.equal(cell('Min smoothed FDR'), 0.012, 'the one p under the one p column')
	test.ok(vm.viewData.singlePValue, 'a scan has one p per row')
	test.equal(vm.viewData.pValueLabel, 'Min smoothed FDR', 'naming no statistic, the p is DMRcate’s smoothed FDR')
	test.equal(vm.viewData.scan, scan, 'the scan summary is passed through for the view')
	test.notOk(vm.viewData.userActions.noShow.has('confounders'), 'the scan offers confounders')
	const cannotAdjust = { queries: { dnaMethylation: { scanCovariates: false } } }
	const withConf = { ...mockConfig, termType: 'dnaMethylation', confounderTws: [{ term: { name: 'Sex' } }] } as any
	const noConf = new VolcanoViewModel(withConf, scanResponse, settings as any, cannotAdjust)
	test.ok(
		noConf.viewData.userActions.noShow.has('confounders'),
		'the scan of a dataset whose scan cannot take confounders does not offer them'
	)
	test.ok(noConf.viewData.provenance.includes('confounders: none'), 'and its provenance names none')
	test.ok(
		new VolcanoViewModel(withConf, scanResponse, settings as any, canAdjust).viewData.provenance.includes(
			'confounders: Sex'
		),
		'where the scan can take them, its provenance names them'
	)

	const labels = vm.viewData.statsData.map(d => d.label)
	test.ok(labels.includes('DMRs with 5+ CpGs'), 'stats state the CpG floor and the count meeting it')

	const p = vm.viewData.provenance
	test.ok(p.includes('scan: whole genome'), 'provenance names what was scanned')
	test.ok(p.includes('min CpGs per DMR: 5'), 'and the CpG floor')

	const hm = new VolcanoViewModel(
		{ ...mockConfig, termType: 'dnaMethylation' } as any,
		{
			...mockResponse,
			scan: { ...scan, yAxis: 'HMFDR' },
			data: { ...mockResponse.data, dots: [scanDot] as any }
		} as any,
		{ ...settings, scanYAxis: 'HMFDR' } as any
	)
	test.equal(hm.viewData.pValueLabel, 'HMFDR', 'a chosen statistic names the y axis')

	test.end()
})

tape('a proteome DAP volcano calls its single p an FDR', function (test) {
	test.timeoutAfter(1000)
	/* DAP files carry one FDR, and the label is chosen off the term type. It was read before the
	term type had been assigned, so every DAP label read 'adjusted p-value' for data that is an
	FDR -- the numbers were right and every word for them was wrong. */
	const vm = new VolcanoViewModel({ ...mockConfig, termType: 'proteomeDAP' } as any, mockResponse, mockSettings as any)
	test.equal(vm.viewData.pValueLabel, 'FDR', 'the y axis and hover rows say FDR')
	test.ok(vm.singlePValue, 'and DAP reports a single p')
	test.deepEqual(
		vm.pValueTable.columns.map(c => c.label),
		['Identifier', 'Gene', 'log₂(fold-change)', 'FDR'],
		'so the p column is titled FDR, not Adjusted p-value'
	)
	test.end()
})

tape('labels and hidden actions by data type', function (test) {
	test.timeoutAfter(1000)
	const cases: [string, any, string, string, boolean][] = [
		// termType, settings overrides, row noun, p-value label, single p
		['geneExpression', {}, 'genes', 'adjusted p-value', false],
		['dnaMethylation', { elementType: 'promoter_pls' }, 'cCRE promoters', 'adjusted p-value', false],
		['junction', {}, 'clusters', 'adjusted p-value', false],
		['singleCellCellType', {}, 'genes', 'adjusted p-value', false],
		['proteomeDAP', {}, 'proteins', 'FDR', true]
	]
	// a splicing row is a cluster, keyed by its cluster_id
	const spliceResponse = {
		...mockResponse,
		data: { ...mockResponse.data, dots: mockResponse.data.dots.map((d: any) => ({ ...d, cluster_id: 'clu_1' })) }
	}
	for (const [termType, overrides, noun, pLabel, singleP] of cases) {
		const response = termType == 'junction' ? spliceResponse : mockResponse
		const vm = new VolcanoViewModel({ ...mockConfig, termType } as any, response, {
			...mockSettings,
			...overrides
		} as any)
		test.equal(vm.dataType, noun, `${termType} rows should be ${noun}`)
		test.equal(vm.viewData.pValueLabel, pLabel, `${termType} p-values should be labeled "${pLabel}"`)
		test.equal(vm.singlePValue, singleP, `${termType} should ${singleP ? '' : 'not '}report a single p`)
		test.deepEqual(
			vm.viewData.statsData.slice(0, 3).map(d => d.label),
			[`Percentage of significant ${noun}`, `Number of significant ${noun}`, `Number of total ${noun}`],
			`${termType} stats rows should count ${noun}`
		)
	}

	const noShow = (termType: string, settings: any, config: any = {}, response: any = mockResponse) => [
		...new VolcanoViewModel({ ...mockConfig, termType, ...config } as any, response, {
			...mockSettings,
			...settings
		} as any).viewData.userActions.noShow
	]
	test.deepEqual(noShow('geneExpression', { method: 'edgeR' }), [], 'edgeR on few samples may adjust for confounders')
	test.deepEqual(noShow('geneExpression', { method: 'limma' }), [], 'limma may adjust for confounders')
	test.deepEqual(
		noShow('geneExpression', { method: 'wilcoxon' }),
		['confounders'],
		'wilcoxon adjusts for no confounder'
	)
	const many = Array.from({ length: 101 }, (_, i) => ({ sampleId: i, sample: `s${i}` }))
	const bigGroups = [
		{ ...testData.groups[0], values: many },
		{ ...testData.groups[1], values: [] }
	]
	test.deepEqual(
		noShow('geneExpression', { method: 'edgeR' }, { samplelst: { groups: bigGroups } }),
		['confounders'],
		'edgeR on over 100 samples does not offer confounders'
	)
	test.deepEqual(
		noShow('dnaMethylation', { method: 'wilcoxon' }, { samplelst: { groups: bigGroups } }),
		[],
		'the expression method rules do not apply to methylation'
	)
	const dm = new VolcanoViewModel({ ...mockConfig, termType: 'dnaMethylation' } as any, mockResponse, {
		...mockSettings
	} as any)
	dm.scan = { yAxis: 'min_smoothed_fdr' } as any
	test.deepEqual([...dm.setUserActions().noShow], [], 'a DMR scan may adjust for confounders')
	test.end()
})

tape('setPointData, when every row is in the browser', function (test) {
	const other = { ...significantWithPixels, pixel_x: 10, pixel_y: 20 }
	const response: any = {
		...mockResponse,
		data: {
			...mockResponse.data,
			others: [
				{ ...other, gene_name: 'FLAT', significant: false },
				{ ...other, gene_name: 'BEYOND_CAP', fold_change: 2, significant: true },
				{ ...other, gene_name: 'HIGHLIGHTED', significant: false }
			]
		}
	}
	const config: any = { ...mockConfig, highlightedData: ['HIGHLIGHTED'] }
	const { pointData, imagePoints, plotDim, pValueTableData } = new VolcanoViewModel(
		config,
		response,
		mockSettings as any
	).viewData
	test.deepEqual(
		pointData.map((d: any) => [d.gene_name, d.significant, d.highlighted]),
		[
			['C1orf159', true, false],
			['HIGHLIGHTED', false, true]
		],
		'Should draw a highlighted dot as a circle, over the others, also when it is not significant'
	)
	test.deepEqual(
		imagePoints?.map((d: any) => [d.gene_name, d.significant, d.x - plotDim.plot.x, d.y - plotDim.plot.y]),
		[
			['FLAT', false, 10, 20],
			['BEYOND_CAP', true, 10, 20]
		],
		'Should have the other dots at their place in the image'
	)
	test.equal(pValueTableData.rows.length, 1, 'Should list only the significant dots in the p-value table')
	test.end()
})
