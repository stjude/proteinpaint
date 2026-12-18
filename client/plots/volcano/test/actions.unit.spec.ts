import tape from 'tape'
import { select } from 'd3-selection'
import { VolcanoPlotView } from '../view/VolcanoPlotView'
import { VolcanoInteractions, getGroupsFilter, groupTrackFilters } from '../interactions/VolcanoInteractions'
import { VolcanoViewModel } from '../viewModel/VolcanoViewModel'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import * as testData from './testData'

/* Tests:
	- the click actions of a dot by data type
	- the click actions of an isoform
	- clustering of the significant rows
	- the samples that clustering keeps
	- the click actions of a single-cell cell type gene
	- the box plot and violin of a gene
	- the download menu by data type
	- the p-value table download of rows finer than the dots
	- the filters of the track of a group
	- the group labels, sample size rows and provenance by data type
*/

const launchers = [
	'launchDNAMethViolin',
	'launchViolinGeneExp',
	'launchMethylationGenomeBrowser',
	'launchSpliceGenomeBrowser',
	'launchDmr',
	'launchBoxPlot',
	'launchMethylationLocus',
	'launchPlot'
]

/** the click actions of dot d, each as [label, the launcher it calls, its arguments] */
async function getActions(termType: string, d: any, queries: any, scan?: any, more: any = {}) {
	const calls: any[] = []
	const { config, termType2terms } = more
	const interactions: any = {
		id: 'v',
		app: {
			vocabApi: { termdbConfig: { queries, termType2terms } },
			getState: () => ({ plots: [{ id: 'v', ...config }] })
		}
	}
	for (const name of launchers) interactions[name] = (...args: any[]) => calls.push([name, ...args])
	const holder = select(document.body).append('div')
	const view: any = new VolcanoPlotView({ holder } as any, interactions, termType)
	view.viewData = { scan }
	const result: any[] = []
	for (const o of view.getActionMenuOpts(d)) {
		calls.length = 0
		await o.onClick()
		result.push([o.label, ...calls.flat()])
	}
	holder.remove()
	return result
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/volcano actions -***-')
	test.end()
})

tape('click actions of a dot by data type', async test => {
	const cpg = { dnaMethylation: { regionAnalysis: 'cpg' }, geneExpression: {} }
	const gene = { gene_name: 'TP53', fold_change: 1 }
	test.deepEqual(
		await getActions(tt.GENE_EXPRESSION, gene, cpg),
		[
			['Violin plot', 'launchViolinGeneExp', 'TP53'],
			['Box plot', 'launchBoxPlot', 'TP53'],
			['Methylation & expression at TP53', 'launchMethylationLocus', { gene: 'TP53' }, undefined]
		],
		'a gene opens its violin, box plot, and methylation with expression on a cpg dataset'
	)
	test.deepEqual(
		await getActions(tt.GENE_EXPRESSION, gene, {}),
		[
			['Violin plot', 'launchViolinGeneExp', 'TP53'],
			['Box plot', 'launchBoxPlot', 'TP53']
		],
		'a gene opens no methylation without per-CpG data'
	)

	const element = { promoter_id: 'A.p1_chr1:1-2', gene_name: 'A, B', chr: 'chr1', start: 1, stop: 2 }
	test.deepEqual(
		await getActions(tt.DNA_METHYLATION, element, cpg),
		[
			['Violin plot', 'launchDNAMethViolin', element],
			['Genome browser', 'launchMethylationGenomeBrowser', element, undefined],
			['Methylation & expression at A', 'launchMethylationLocus', { gene: 'A' }, undefined],
			['Methylation & expression at B', 'launchMethylationLocus', { gene: 'B' }, undefined]
		],
		'an element opens its violin, the browser, and each of its genes'
	)
	// a DMR over an antisense gene and its sense gene, and one whose list the server cut short
	const twoGenes = { promoter_id: 'chr7:1-2', gene_name: 'NPSR1-AS1, NPSR1', chr: 'chr7', start: 1, stop: 2 }
	const cutShort = { promoter_id: 'chr7:3-4', gene_name: 'A, B +4 more', chr: 'chr7', start: 3, stop: 4 }
	const scanWithGenes = { bedjFile: 'scan.bedj' }
	const locusItems = async (row: any) =>
		(await getActions(tt.DNA_METHYLATION, row, cpg, scanWithGenes)).filter(a => a[1] == 'launchMethylationLocus')
	test.deepEqual(
		await locusItems(twoGenes),
		[
			['Methylation & expression at NPSR1-AS1', 'launchMethylationLocus', { gene: 'NPSR1-AS1' }, 'scan.bedj'],
			['Methylation & expression at NPSR1', 'launchMethylationLocus', { gene: 'NPSR1' }, 'scan.bedj']
		],
		'a DMR with two genes opens either gene'
	)
	test.deepEqual(
		(await locusItems(cutShort)).map(a => a[2]),
		[{ gene: 'A' }, { gene: 'B' }],
		'a cut-short gene list opens its named genes, not the "+N more"'
	)
	const dmr = { promoter_id: 'chr1:10-20', gene_name: '', chr: 'chr1', start: 10, stop: 20 }
	const scan = { bedjFile: 'scan.bedj' }
	test.deepEqual(
		await getActions(tt.DNA_METHYLATION, dmr, { dnaMethylation: { regionAnalysis: 'cpg' } }, scan),
		[
			['Violin plot', 'launchDNAMethViolin', dmr],
			['Genome browser', 'launchMethylationGenomeBrowser', dmr, scan],
			['Differentially Methylated Region (DMR) Analysis', 'launchDmr', { chr: 'chr1', start: 10, stop: 20 }, scan],
			['Methylation at chr1:10-20', 'launchMethylationLocus', { chr: 'chr1', start: 10, stop: 20 }, 'scan.bedj']
		],
		'a scan DMR with no gene opens its region'
	)
	const cluster = { cluster_id: 'clu_1', genes: 'A' }
	test.deepEqual(
		await getActions(tt.JUNCTION, cluster, cpg),
		[['Genome browser', 'launchSpliceGenomeBrowser', cluster]],
		'a cluster opens the browser'
	)
	test.deepEqual(await getActions(tt.PROTEOME_DAP, gene, cpg), [], 'a proteome dot has no action')
	test.end()
})

tape('click actions of an isoform', async test => {
	const isoform = { gene_name: 'ENST00000269305', gene: 'TP53', fold_change: 1 }
	const tw = { term: { type: 'samplelst', name: 'groups' }, q: { groups: [{ name: 'g1' }, { name: 'g2' }] } }
	const config = { termType: tt.ISOFORM_EXPRESSION, tw }
	test.deepEqual(
		await getActions(tt.ISOFORM_EXPRESSION, isoform, { geneExpression: {} }, undefined, { config }),
		[],
		'an isoform has no action without isoform expression'
	)
	const actions = await getActions(tt.ISOFORM_EXPRESSION, isoform, { isoformExpression: { unit: 'TPM' } }, undefined, {
		config
	})
	test.deepEqual(
		actions.map(([label, launcher, plot]) => [label, launcher, plot.childType]),
		[
			['Violin plot', 'launchPlot', 'violin'],
			['Box plot', 'launchPlot', 'boxplot']
		],
		'an isoform opens its violin and box plot'
	)
	test.deepEqual(
		actions[0][2].term,
		{
			q: { mode: 'continuous' },
			term: {
				type: 'isoformExpression',
				isoform: 'ENST00000269305',
				gene: 'TP53',
				name: 'ENST00000269305 TPM',
				unit: 'TPM'
			}
		},
		'of its isoform expression'
	)
	test.deepEqual(
		actions[0][2].term2,
		{ q: { groups: tw.q.groups, type: 'custom-samplelst' }, term: tw.term },
		'by the groups of the analysis'
	)
	test.end()
})

tape('clustering of the significant rows', async test => {
	const tw = { term: { type: 'samplelst', name: 'groups' }, q: { groups: [] } }
	/** the hierCluster terms and dataType that the clustering of these rows launches */
	async function getClusterConfig(termType: string, data: any[]) {
		const dispatched: any[] = []
		const app: any = {
			getState: () => ({ plots: [{ id: 'v', termType, tw }] }),
			vocabApi: { termdbConfig: { queries: { geneExpression: { unit: 'FPKM' }, isoformExpression: { unit: 'TPM' } } } },
			dispatch: (action: any) => dispatched.push(action)
		}
		const interactions = new VolcanoInteractions(app, 'v', {} as any)
		interactions.data = data
		await interactions.launchDEGClustering()
		const config = dispatched[0].config
		return { dataType: config.dataType, names: config.termgroups[0].lst.map(tw => tw.term.name) }
	}
	test.deepEqual(
		await getClusterConfig(tt.GENE_EXPRESSION, [
			{ gene_name: 'KRAS', adjusted_p_value: 0.01 },
			{ gene_name: 'TP53', adjusted_p_value: 0.001 }
		]),
		{ dataType: 'geneExpression', names: ['TP53 FPKM', 'KRAS FPKM'] },
		'genes are clustered by their expression, the smallest adjusted p-value first'
	)
	test.deepEqual(
		(
			await getClusterConfig(tt.GENE_EXPRESSION, [
				{ gene_name: 'KRAS', adjusted_p_value: 0.01 },
				{ gene_name: 'AC011767.1', adjusted_p_value: 0.001, unknownGene: true }
			])
		).names,
		['KRAS FPKM'],
		'a gene that the genome does not have is left out'
	)
	test.deepEqual(
		await getClusterConfig(tt.ISOFORM_EXPRESSION, [
			{ gene_name: 'ENST2', gene: 'KRAS', adjusted_p_value: 0.01 },
			{ gene_name: 'ENST1', gene: 'TP53', adjusted_p_value: 0.001 },
			{ gene_name: 'ENST3', adjusted_p_value: 0.0001 }
		]),
		{ dataType: 'isoformExpression', names: ['ENST1 TPM', 'ENST2 TPM'] },
		'isoforms are clustered by their isoform expression, leaving out a transcript without a gene'
	)
	test.end()
})

tape('the samples that clustering keeps', test => {
	const listed = {
		term: { type: 'samplelst', name: 'A vs B', values: { A: { key: 'A', list: [{ sampleId: 1 }] } } },
		q: { groups: [{ name: 'A', in: true, values: [{ sampleId: 1 }] }] }
	}
	test.deepEqual(
		getGroupsFilter(listed),
		{ in: true, join: '', type: 'tvslst', lst: [{ type: 'tvs', tvs: { term: listed.term } }] },
		'are those that the categories of the term list, when the groups list their samples'
	)
	const filterA = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id: 'a' } } }] }
	const filterB = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id: 'b' } } }] }
	const byFilters = {
		term: { type: 'samplelst', name: 'A vs B', values: { A: { key: 'A' }, B: { key: 'B' } } },
		q: {
			groups: [
				{ name: 'A', in: true, filter: filterA },
				{ name: 'B', in: true, filter: filterB }
			]
		}
	}
	test.deepEqual(
		getGroupsFilter(byFilters),
		{ in: true, join: 'or', type: 'tvslst', lst: [filterA, filterB] },
		'are those that pass the filter of either group, when the groups are defined by filters'
	)
	test.end()
})

tape('click actions of a single-cell cell type gene', async test => {
	const gene = { gene_name: 'CD74', fold_change: 1 }
	const sample = { sID: 's1', eID: 'e1' }
	const config = { termType: tt.SINGLECELL_CELLTYPE, sample, termId: 'Cluster', categoryName: 'Cluster 3' }
	const term = {
		q: { mode: 'continuous' },
		term: { type: 'singleCellGeneExpression', gene: 'CD74', name: 'CD74 UMI', sample, unit: 'UMI' }
	}
	const queries = { singleCell: { geneExpression: { unit: 'UMI' } } }
	const plotsOf = (actions: any[]) => actions.map(([label, launcher, plot]) => [label, launcher, plot.childType])

	test.deepEqual(
		await getActions(tt.SINGLECELL_CELLTYPE, gene, {}, undefined, { config }),
		[],
		'a gene has no action without single-cell gene expression'
	)

	const clusterTerm = { type: 'singleCellCellType', name: 'Cluster', plot: 'UMAP', values: {} }
	const all = await getActions(tt.SINGLECELL_CELLTYPE, gene, queries, undefined, {
		config,
		termType2terms: { 'Single-cell Cell Type': [clusterTerm] }
	})
	test.deepEqual(
		plotsOf(all),
		[
			['Violin plot', 'launchPlot', 'violin'],
			['Box plot', 'launchPlot', 'boxplot']
		],
		'a gene opens its violin and box plot'
	)
	test.deepEqual(
		all[0][2],
		{
			chartType: 'summary',
			childType: 'violin',
			term,
			term2: { term: { ...clusterTerm, sample } },
			hidePlotFilter: true
		},
		'of its expression in the sample, by each category of a term that lists none'
	)

	const values = {
		'Cluster 3': { key: 'Cluster 3', label: 'Cluster 3' },
		'Cluster 4': { key: 'Cluster 4', label: 'Cluster 4' },
		'Cluster 5': { key: 'Cluster 5' }
	}
	const split = await getActions(tt.SINGLECELL_CELLTYPE, gene, queries, undefined, {
		config,
		termType2terms: { 'Single-cell Cell Type': [{ ...clusterTerm, values }] }
	})
	test.deepEqual(
		split[1][2].term2.q,
		{
			type: 'custom-groupset',
			customset: {
				groups: [
					{
						name: 'Not in Cluster Cluster 3',
						type: 'values',
						values: [
							{ key: 'Cluster 4', label: 'Cluster 4' },
							{ key: 'Cluster 5', label: 'Cluster 5' }
						]
					},
					{ name: 'Cluster Cluster 3', type: 'values', values: [{ key: 'Cluster 3', label: 'Cluster 3' }] }
				]
			}
		},
		'split into the analyzed category and the rest, named as the volcano names them'
	)

	const noTerm = await getActions(tt.SINGLECELL_CELLTYPE, gene, queries, undefined, {
		config: { ...config, sample: { ...sample, isMetaResult: true } }
	})
	test.deepEqual(
		[noTerm[0][2].term2, noTerm[0][2].hidePlotFilter],
		[undefined, false],
		'of all the cells without the cell type term, and with the filter for a meta result'
	)
	test.end()
})

tape('the box plot and violin of a gene', test => {
	const dispatched: any[] = []
	const tw = { q: { groups: testData.groups }, term: { name: 'groups', type: 'samplelst' } }
	const app: any = {
		getState: () => ({
			plots: [{ id: 'v', termType: tt.GENE_EXPRESSION, samplelst: { groups: testData.groups }, tw }]
		}),
		dispatch: (a: any) => dispatched.push(a)
	}
	const interactions = new VolcanoInteractions(app, 'v', {} as any)
	interactions.launchBoxPlot('TP53')
	interactions.launchViolinGeneExp('TP53')
	const term = { q: { mode: 'continuous' }, term: { gene: 'TP53', name: 'TP53', type: tt.GENE_EXPRESSION } }
	const term2 = { q: { groups: testData.groups, type: 'custom-samplelst' }, term: tw.term }
	test.deepEqual(
		dispatched.map(a => [a.type, a.config.chartType, a.config.childType, a.config.term, a.config.term2]),
		[
			['plot_create', 'summary', 'boxplot', term, term2],
			['plot_create', 'summary', 'violin', term, term2]
		],
		'should plot the expression of the gene by the groups'
	)
	test.end()
})

tape('download menu by data type', test => {
	for (const [termType, tableLabel] of [
		[tt.GENE_EXPRESSION, 'Download p-value table'],
		[tt.DNA_METHYLATION, 'Download p-value table'],
		[tt.JUNCTION, 'Download p-value table'],
		[tt.SINGLECELL_CELLTYPE, 'Download p-value table'],
		[tt.PROTEOME_DAP, 'Download FDR table']
	]) {
		const holder = select(document.body).append('div')
		const tip = holder.append('div')
		const actionsTip: any = { d: tip, clear: () => actionsTip, showunder: () => actionsTip }
		const interactions = new VolcanoInteractions({} as any, 'v', {
			holder: holder.append('div'),
			controls: holder.append('div'),
			actionsTip
		} as any)
		interactions.download(termType)
		test.deepEqual(
			tip
				.selectAll('.sja_menuoption')
				.nodes()
				.map((n: any) => n.textContent),
			['Download plot', tableLabel],
			`${termType} should offer the plot and its ${tableLabel.slice(9)}`
		)
		holder.remove()
	}
	test.end()
})

tape('p-value table download of rows finer than the dots', async test => {
	// keeps the file from being saved, and reads its lines instead
	let lines: string[] = []
	const onClick = (event: any) => {
		const a = event.target.closest?.('a[download]')
		if (!a) return
		event.preventDefault()
		const text = decodeURIComponent(a.getAttribute('href').split(',')[1])
		lines = text
			.replace(/^\uFEFF/, '')
			.split('\n')
			.filter(Boolean)
	}
	document.addEventListener('click', onClick, true)
	const table = (...introns: string[]) => ({ columns: [{ label: 'Intron' }], rows: introns.map(i => [{ value: i }]) })
	const getInteractions = (dots: number, significant: number) => {
		const interactions: any = new VolcanoInteractions({} as any, 'v', {} as any)
		// each cluster shown has 2 introns
		interactions.pValueTableData = table(...Array.from({ length: dots * 2 }, (_, i) => `i${i}`))
		interactions.data = Array.from({ length: dots }, () => ({}))
		interactions.totalSignificantRows = significant
		return interactions
	}
	try {
		// 2 of 3 significant clusters are shown, in 4 rows
		const capped = getInteractions(2, 3)
		let fetched = 0
		capped.fetchAllRows = async () => {
			fetched++
			return table('i0', 'i1', 'i2', 'i3', 'i4', 'i5')
		}
		await capped.downloadPvalueTable(tt.JUNCTION)
		test.equal(fetched, 1, 'should fetch every row when clusters are left out, though the rows outnumber the clusters')
		test.deepEqual(
			lines,
			['Intron', 'i0', 'i1', 'i2', 'i3', 'i4', 'i5'],
			'should write the complete table, without a note'
		)

		const unavailable = getInteractions(2, 3)
		await unavailable.downloadPvalueTable(tt.JUNCTION)
		test.equal(lines.length, 6, 'should write the rows shown when the complete table is unavailable')
		test.ok(
			lines[0].startsWith('# Top 2 of 3 significant results, selected by adjusted p-value and sorted by |ΔPSI|.'),
			`should note the subset in clusters: ${lines[0]}`
		)

		const complete = getInteractions(3, 3)
		complete.fetchAllRows = async () => {
			throw new Error('should not fetch a table that is complete')
		}
		await complete.downloadPvalueTable(tt.JUNCTION)
		test.equal(lines.length, 7, 'should write the rows of a complete table as they are, without a note')

		// one row per dot: the rows are counted
		const ge: any = new VolcanoInteractions({} as any, 'v', {} as any)
		ge.pValueTableData = table('g0', 'g1')
		ge.totalSignificantRows = 3
		await ge.downloadPvalueTable(tt.GENE_EXPRESSION)
		test.ok(
			lines[0].startsWith('# Top 2 of 3 significant results'),
			`should note the subset of a table of one row per dot: ${lines[0]}`
		)
	} finally {
		document.removeEventListener('click', onClick, true)
	}
	test.end()
})

tape('filters of the track of a group', test => {
	const filter = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id: 'a' } } }] }
	const byFilter = { name: 'A', filter }
	const out = groupTrackFilters(byFilter)
	test.deepEqual(out, { filterObj: filter }, 'a group defined by a filter gives its filter')
	test.notEqual(out.filterObj, filter, 'as a copy')
	test.deepEqual(
		groupTrackFilters({ ...byFilter, filter0: { op: 'in' } }),
		{ filterObj: filter, filter0: { op: 'in' } },
		'with the cohort filter that the group was made with'
	)
	test.deepEqual(
		groupTrackFilters({ ...byFilter, filter0: null }),
		{ filterObj: filter, filter0: null },
		'also when it was made with none'
	)
	const listed = groupTrackFilters({ name: 'B', values: [{ sampleId: 1 }, { sampleId: 2 }], filter0: { op: 'in' } })
	test.deepEqual(
		listed.filterObj.lst[0].tvs.term.values[Object.keys(listed.filterObj.lst[0].tvs.term.values)[0]].list,
		[{ sampleId: 1 }, { sampleId: 2 }],
		'a group that lists its samples gives a filter of them'
	)
	test.notOk('filter0' in listed, 'without a cohort filter, as the analysis reads the listed samples')
	test.end()
})

const settings = {
	defaultSignColor: 'red',
	defaultNonSignColor: 'black',
	foldChangeCutoff: 0.3,
	height: 400,
	width: 400,
	pValue: 1.3,
	pValueType: 'adjusted',
	method: 'edgeR',
	elementType: 'promoter',
	xAxis: 'delta_beta',
	deltaBetaCutoff: 0.1,
	minSamplesPerGroup: 3,
	excludeSexChr: false,
	deltaPsiCutoff: 0.05,
	minSamplesPerIntron: 5,
	minCountsPerCluster: 20
}

function getViewModel(termType: string, extra: any = {}) {
	const dot = { gene_name: 'G', promoter_id: 'P', cluster_id: 'C', fold_change: 0.5, delta_beta: 0.2, delta_psi: 0.1 }
	const response: any = {
		data: {
			dots: [{ ...dot, original_p_value: 0.01, adjusted_p_value: 0.02, pixel_x: 1, pixel_y: 1 }],
			volcanoPng: '',
			plotExtent: {
				xMin: -1,
				xMax: 1,
				yMin: 0,
				yMax: 3,
				xMinUnpadded: -1,
				xMaxUnpadded: 1,
				yMinUnpadded: 0,
				yMaxUnpadded: 3,
				dotRadiusPx: 2,
				pixelWidth: 404,
				pixelHeight: 404,
				plotLeft: 0,
				plotTop: 0,
				plotRight: 404,
				plotBottom: 404,
				minNonZeroPValue: 1e-9
			},
			totalRows: 4,
			totalSignificantRows: 1,
			totalSignificantUp: 1,
			totalSignificantDown: 0,
			xOffset: 0,
			centered: false
		},
		images: [],
		...(termType == tt.JUNCTION ? {} : { method: 'edgeR' }),
		sample_size1: 3,
		sample_size2: 4
	}
	const config = {
		termType,
		confounderTws: [],
		highlightedData: [],
		samplelst: { groups: testData.groups },
		tw: { q: { groups: testData.groups }, term: { values: {} } },
		termId: 'cluster',
		categoryName: '3',
		...extra
	}
	return new VolcanoViewModel(config as any, response, settings as any)
}

tape('group labels, sample size rows and provenance by data type', test => {
	const [g1, g2] = testData.groups.map((g: any) => g.name)
	const named = [`${g1} (3)`, `${g2} (4)`]
	const labels = (vm: VolcanoViewModel) => [vm.viewData.termInfo?.first.label, vm.viewData.termInfo?.second.label]
	const sizes = (vm: VolcanoViewModel) => vm.viewData.statsData.slice(3)
	const groupSizes = [
		{ label: `${g1} sample size (control group)`, value: 3 },
		{ label: `${g2} sample size (case group)`, value: 4 }
	]
	const groupsLine = `group1 (control) "${g1}" n=3; group2 (case) "${g2}" n=4; confounders: none`

	const ge = getViewModel(tt.GENE_EXPRESSION)
	test.deepEqual(labels(ge), named, 'gene expression names its groups above the plot')
	test.deepEqual(sizes(ge), groupSizes, 'and in its sample size rows')
	test.equal(
		ge.viewData.provenance,
		`${groupsLine}; method: edgeR; significance: adjusted p < 0.05, |log2(fold-change)| > 0.3`,
		'gene expression provenance'
	)

	const dm = getViewModel(tt.DNA_METHYLATION)
	test.deepEqual(labels(dm), named, 'methylation names its groups')
	test.deepEqual(sizes(dm), groupSizes, 'and its sample sizes')
	test.equal(
		dm.viewData.provenance,
		`${groupsLine}; element class: promoter; x axis: delta-beta; min samples per group: 3; exclude sex chromosomes: no; significance: adjusted p < 0.05, |delta-beta| > 0.1`,
		'methylation provenance'
	)

	const ds = getViewModel(tt.JUNCTION)
	test.deepEqual(labels(ds), named, 'splicing names its groups')
	test.deepEqual(sizes(ds), groupSizes, 'and its sample sizes')
	test.equal(
		ds.viewData.provenance,
		`${groupsLine}; method: leafcutter; min samples per intron: 5; min samples per group: 3; min counts per cluster: 20; significance: adjusted p < 0.05, |delta-PSI| > 0.05`,
		'splicing provenance names leafcutter'
	)

	const dap = getViewModel(tt.PROTEOME_DAP)
	test.deepEqual(labels(dap), ['Control (3)', 'Case (4)'], 'a proteome labels control and case')
	test.deepEqual(
		sizes(dap),
		[
			{ label: 'Control sample size', value: 3 },
			{ label: 'Case sample size', value: 4 }
		],
		'and its sample sizes'
	)
	test.equal(
		dap.viewData.provenance,
		`${groupsLine}; significance: adjusted p < 0.05, |log2(fold-change)| > 0.3`,
		'proteome provenance'
	)

	const scct = getViewModel(tt.SINGLECELL_CELLTYPE)
	test.deepEqual(labels(scct), ['Not in cluster 3', 'cluster 3'], 'a cell type labels its category and the rest')
	test.deepEqual(sizes(scct), [], 'and has no sample size rows')
	test.end()
})
