import tape from 'tape'
import { select } from 'd3-selection'
import {
	groupByGene,
	geneNameLabels,
	parseGenes,
	withSubsetGroups,
	partLegend,
	cohortText,
	scanText,
	subsetText,
	linksGseaConfig,
	eitherGroup,
	aboutLinks,
	directionText,
	getPlotConfig,
	MethylationLinks
} from '../MethylationLinks'

/*
Tests:
	groupByGene() gives the genes by their strongest link, each with its links strongest first
	geneNameLabels() names the genes with the strongest link, and highlighted genes first
	parseGenes() reads a typed list of gene symbols
	getPlotConfig() opens on the links of a few samples where the dataset has them
	withSubsetGroups() adds the subset of a link and the other scanned samples as two groups
	partLegend() lists where the regions of the links lie, with the number of links of each
	aboutLinks() explains the views that the dataset offers, and the numbers of the links that are drawn
	aboutLinks() explains the two directions and the gene part, for a dataset that has them
	directionText() says what the links at hand are, by their directions
	cohortText() says what the cohort filter did to the links
	scanText() says what a new scan found, and with two groups the links that carry their difference
	subsetText() says what the links of a few samples are colored by
	linksGseaConfig() opens gene set enrichment on the scan's ranking, with the highlighted genes as a gene set
	eitherGroup() gives a filter for the samples of either group
	getActions() offers survival only for links without groups
	getActions() offers the scatter only for links to the expression of the gene
	renderLink() draws a link again when a newer dispatch cut its request short
*/

tape('\n', test => {
	test.comment('-***- plots/methylationLinks/MethylationLinks -***-')
	test.end()
})

tape('groupByGene() gives the genes by their strongest link, each with its links strongest first', test => {
	const link = (gene: string, score: number) => ({ gene, score } as any)
	const genes = groupByGene([link('A', 0.1), link('B', 0.3), link('A', 0.2), link('C', -0.1), link('B', 0.05)])
	test.deepEqual(
		genes.map(g => g.gene),
		['B', 'A', 'C'],
		'should order the genes by their highest score'
	)
	test.deepEqual(
		genes.map(g => g.links.map(l => l.score)),
		[[0.3, 0.05], [0.2, 0.1], [-0.1]],
		'should give each gene all of its links, highest score first'
	)
	test.deepEqual(groupByGene([]), [], 'should give no gene for no link')
	test.end()
})

tape('geneNameLabels() names the genes with the strongest link, and highlighted genes first', test => {
	const link = (gene: string, score: number) => ({ gene, score } as any)
	// A has its strongest link above the zero line and another under it; D has only one under it
	const genes = groupByGene([link('A', 0.4), link('A', -0.2), link('B', 0.3), link('C', -0.1), link('D', -0.3)])
	const names = (n: number) => geneNameLabels(genes, n).map(l => [l.text, l.point.score])
	test.deepEqual(
		names(2),
		[
			['A', 0.4],
			['B', 0.3]
		],
		'should name the strongest genes at their strongest link, and no link under the zero line'
	)
	test.equal(names(10).length, 4, 'should name every gene once when there are fewer than asked for')
	test.deepEqual(names(0), [], 'should name no gene for a count of 0')
	test.deepEqual(
		geneNameLabels(genes, 0, ['b', 'Z']).map(l => [l.text, l.bold]),
		[['B', true]],
		'should name a highlighted gene in bold whatever the case it was typed in, and none without a point'
	)
	test.deepEqual(
		geneNameLabels(genes, 1, ['C', 'A', 'X']).map(l => [l.text, l.bold]),
		[
			['A', true],
			['C', true]
		],
		'should name the highlighted genes first and in bold, once each, and ignore a gene without a link'
	)
	test.deepEqual(
		geneNameLabels(genes, 2, ['B']).map(l => [l.text, l.bold]),
		[
			['B', true],
			['A', undefined]
		],
		'and then the strongest genes, not in bold'
	)
	test.end()
})

tape('getPlotConfig() opens on the links of a few samples where the dataset has them', test => {
	const view = (dnaMethylation: any, opts: any = {}) =>
		getPlotConfig(opts, { vocabApi: { termdbConfig: { queries: { dnaMethylation } } } }).settings.methylationLinks.view
	test.equal(view({ linkSubsets: true }), 'subset', 'should open on the links of a few samples')
	test.equal(view({}), 'known', "should open on the dataset's links where it has no others")
	test.equal(
		view({ linkSubsets: true }, { settings: { methylationLinks: { view: 'known' } } }),
		'known',
		'should keep a view that is asked for'
	)
	test.equal(
		view({ linkSubsets: true, linkScanLayers: { expression: 'Gene expression' } }, { groups: [{}, {}] }),
		'expression',
		"should scan the dataset's first layer for two groups"
	)
	test.end()
})

tape('parseGenes() reads a typed list of gene symbols', test => {
	test.deepEqual(
		parseGenes(' GPRC5D, CD38;C1orf112\nCD38  '),
		['GPRC5D', 'CD38', 'C1orf112'],
		'should split at commas, semicolons and spaces, keep the case, and give each gene once'
	)
	test.deepEqual(parseGenes('  '), [], 'should give no gene for an empty input')
	test.end()
})

tape('withSubsetGroups() adds the subset of a link and the other scanned samples as two groups', test => {
	const link = { gene: 'G', color: '#d6604d', subsetSampleIds: [2, 5] }
	const ids = (g: any) => g.filter.lst[0].tvs.term.values.group.list.map((v: any) => v.sampleId)
	const groups: any[] = withSubsetGroups([{ name: 'Mine' }], link, [1, 2, 3, 5, 8])
	test.deepEqual(
		groups.map(g => g.name),
		['Mine', 'G subset', 'G other samples'],
		'should keep the groups there are and add the two after them'
	)
	test.deepEqual(ids(groups[1]), [2, 5], 'should list the samples of the subset')
	test.deepEqual(ids(groups[2]), [1, 3, 8], 'should list the scanned samples that are not in the subset')
	test.equal(groups[1].color, '#d6604d', 'should give the subset the color of the link')
	test.equal(
		withSubsetGroups(groups, link, [1, 2, 3, 5, 8]).length,
		3,
		'should replace the two groups when added again'
	)
	test.end()
})

tape('partLegend() lists where the regions of the links lie, with the number of links of each', test => {
	const link = (genePart: string | undefined, color: string) => ({ genePart, color })
	test.deepEqual(
		partLegend([link(undefined, 'o'), link('promoter', 'p'), link('gene body', 'b'), link('gene body', 'b')]),
		[
			{ label: 'Gene body (2)', color: 'b' },
			{ label: 'Promoter (1)', color: 'p' },
			{ label: 'Other (1)', color: 'o' }
		],
		'should give each place its color and its count, by name, and Other last for a link without one'
	)
	test.deepEqual(partLegend([]), [], 'should give no entry for no link')
	test.end()
})

tape('cohortText() says what the cohort filter did to the links', test => {
	test.equal(cohortText(undefined, 1462, false), '', 'should say nothing without a filter')
	test.equal(
		cohortText({ samples: 38, scanned: 292, links: 1462 }, 116, true),
		'Cohort: 38 of the 292 samples that the links were found in. 116 of the 1,462 links hold in the cohort, ' +
			'and are shown with their values in it.',
		'should give the samples of the cohort and the links that hold in it'
	)
	test.match(
		cohortText(undefined, 1462, true),
		/those of all samples/,
		'should say that the filter is not applied when the server did not test the links in the cohort'
	)
	test.end()
})

tape('scanText() says what a new scan found, and with two groups the links that carry their difference', test => {
	const scan = { layer: 'expression', samples: 154, pairs: 8228200, fdr: 0.05 }
	test.equal(
		scanText(scan, [{}, {}], 'gene expression'),
		'New scan in 154 samples: 2 links to gene expression, at a false-discovery rate of 5% (8,228,200 pairs tested).',
		'should give the samples, the links and the pairs of a scan of one cohort'
	)
	test.true(
		scanText({ ...scan, screenReached: true }, [{}, {}], 'gene expression').endsWith(
			'(8,228,200 pairs tested); every pair with P < 0.001 is one, and weaker pairs might be links too.'
		),
		'should say when the threshold stopped at the first screen'
	)
	const groups = [
		{ name: 'D1', samples: 104 },
		{ name: 'D2', samples: 50 }
	]
	test.equal(
		scanText({ ...scan, groups }, [{ higherIn: 'first' }, {}, { higherIn: 'second' }], 'gene expression'),
		'New scan in the 154 samples of D1 (104) and D2 (50): 3 links to gene expression, at a false-discovery rate ' +
			"of 5% (8,228,200 pairs tested). 2 of them carry the difference between the groups: the region's " +
			'methylation and the gene expression both differ, in opposite directions. Each is colored by the group with ' +
			'the higher gene expression.',
		'should name the groups with their samples, and count the links that carry their difference'
	)
	test.true(
		scanText({ ...scan, groups }, [{ higherIn: 'first', rho: 0.4 }, { rho: -0.4 }], 'gene expression').includes(
			'both differ, in opposite directions for a negative link and in the same direction for a positive one.'
		),
		'should say how a positive link carries the difference, when there is one'
	)
	test.true(
		scanText({ ...scan, groups }, [{ higherIn: 'first' }, {}], 'gene expression', 9).includes(
			'9 links to gene expression, at a false-discovery rate of 5% (8,228,200 pairs tested). 1 of the 2 shown carry'
		),
		'should give the links that the scan found, and count among those shown, when only some are'
	)
	test.end()
})

tape('subsetText() says what the links of a few samples are colored by', test => {
	const colors =
		'Each link is colored by where the gene expression is higher: in the few samples whose methylation is apart, ' +
		'the subset, or in the other samples. The methylation goes the other way: a subset with more gene expression ' +
		'is less methylated.'
	test.equal(subsetText('gene expression', false), colors, 'should say what the colors are of')
	test.equal(
		subsetText('gene expression', true),
		colors + ' The links are those of all samples: they are not tested in a cohort.',
		'should say under a cohort filter that the links are not of the cohort'
	)
	test.equal(
		subsetText('gene expression', true, { samples: 150, pairs: 595330, fdr: 0.0497 }, 68),
		'New scan in 150 samples: 68 links to gene expression that a few of them carry, at a false-discovery rate ' +
			`of 5% (${(595330).toLocaleString()} pairs tested). ` +
			colors,
		'should say what a scan found, in the samples that it ran in'
	)
	test.end()
})

tape(
	"linksGseaConfig() opens gene set enrichment on the scan's ranking, with the highlighted genes as a gene set",
	test => {
		const filter = { type: 'tvslst', in: true, join: '', lst: [] }
		const o = { genome: 'hg38', dslabel: 'ds', filter, filter0: undefined, rankedGenes: 100 }
		const plain = linksGseaConfig({ ...o, highlight: [] })
		test.equal(plain.chartType, 'gsea', 'should be a gene set enrichment plot')
		test.true(plain.hidePlotFilter, 'should offer no filter of its own, which the ranking would not follow')
		test.deepEqual(
			plain.gsea_params,
			{ genome: 'hg38', dslabel: 'ds', genes_length: 100, linkScan: { filter, filter0: undefined } },
			"should rank the genes by the scan in the chart's cohort, read on the server"
		)
		test.equal(plain.settings, undefined, 'should leave the choice of gene sets open without highlighted genes')
		const highlighted = linksGseaConfig({ ...o, highlight: ['GPRC5D', 'FCRL5'] })
		test.deepEqual(
			highlighted.gsea_params.customGeneSets,
			{ 'Highlighted genes': ['GPRC5D', 'FCRL5'] },
			'should give the highlighted genes as a gene set'
		)
		test.equal(highlighted.settings?.gsea.pathway, 'custom--request', 'and should open on it')
		test.end()
	}
)

tape('eitherGroup() gives a filter for the samples of either group', test => {
	const tvs = (id: string) => ({ type: 'tvs', tvs: { term: { id } } })
	const one = { type: 'tvslst', in: true, join: '', lst: [tvs('a')] }
	const two = { type: 'tvslst', in: true, join: 'and', lst: [tvs('b'), tvs('c')] }
	test.deepEqual(
		eitherGroup([
			{ name: 'A', filter: one },
			{ name: 'B', filter: two }
		]),
		{ type: 'tvslst', in: true, join: 'or', lst: [tvs('a'), two] },
		'should join the two filters by "or", a filter of one item as the item'
	)
	const not = { ...one, in: false }
	test.deepEqual(
		eitherGroup([
			{ name: 'A', filter: not },
			{ name: 'B', filter: two }
		]).lst[0],
		not,
		'should keep a filter that excludes as a list'
	)
	test.end()
})

tape('getActions() offers survival only for links without groups', test => {
	const link = { chr: 'chr1', start: 10, stop: 20, gene: 'A' } as any
	const labels = (groups?: any[]) =>
		MethylationLinks.prototype.getActions.call({ state: { config: { groups } } }, link).map(a => a.label)
	const survival = 'Survival by methylation of the region'
	test.ok(labels().includes(survival), 'should offer survival for the links of the cohort')
	test.notOk(
		labels([{ name: 'g1' }, { name: 'g2' }]).includes(survival),
		'should not offer survival for the links of two groups'
	)
	test.equal(labels([{}, {}]).length, 3, 'and should still offer the other actions')
	test.end()
})

tape('getActions() offers the scatter only for links to the expression of the gene', test => {
	const labels = (feature?: string) =>
		MethylationLinks.prototype.getActions
			.call({ state: { config: {} } }, { chr: 'chr1', start: 10, stop: 20, gene: 'A', feature } as any)
			.map(a => a.label)
	const scatter = 'Methylation against expression'
	test.ok(labels().includes(scatter), 'should offer the scatter for a link to the expression of the gene')
	test.notOk(labels('A start:100').includes(scatter), 'should not offer it for a link to a start site')
	test.end()
})

tape('aboutLinks() explains the views that the dataset offers, and the numbers of the links that are drawn', test => {
	const all = { linkedTo: 'gene expression', canScan: true, hasSubsets: true, groups: false }
	const terms = (o: Parameters<typeof aboutLinks>[0]) => aboutLinks(o).map(e => e.term)
	const text = (o: Parameters<typeof aboutLinks>[0], term: string) => aboutLinks(o).find(e => e.term == term)!.text

	test.deepEqual(
		terms({ ...all, shown: 'known' }),
		[
			'A link',
			'Known links (shown)',
			'New scan',
			'Links in a few samples',
			'Correlation',
			'Methylation difference',
			'Score'
		],
		'should explain every view, mark the one that is drawn, and then the numbers of a link'
	)
	test.deepEqual(
		terms({ ...all, shown: 'known', canScan: false, hasSubsets: false }),
		['A link', 'Known links (shown)', 'Correlation', 'Methylation difference', 'Score'],
		'should leave out the views that the dataset does not offer'
	)
	test.deepEqual(
		terms({ ...all, shown: 'scan', groups: true }),
		['A link', 'New scan (shown)', 'Correlation', 'Methylation difference', 'Score'],
		'should explain only the scan for two groups'
	)
	test.deepEqual(
		terms({ ...all, shown: 'subset' }),
		['A link', 'Known links', 'New scan', 'Links in a few samples (shown)', 'Score'],
		'should give only the score of a subset for the links of a few samples'
	)
	test.true(
		text({ ...all, shown: 'subset' }, 'Score').startsWith('How far the gene expression of the subset'),
		'should give the score of a subset as how far the subset is from the other samples'
	)

	const known = { ...all, shown: 'known' as const }
	test.true(
		text({ ...known, method: 'Found in 10 samples.', covariates: ['Purity'] }, 'Known links (shown)').startsWith(
			'Found in 10 samples. They are the same on every visit. With a cohort filter, each is tested again'
		),
		"should give the dataset's words on how its links were found, and that a cohort tests them again"
	)
	test.true(
		text(known, 'Known links (shown)').endsWith('They are not tested again in a cohort.'),
		'should say that the links are not tested in a cohort where the dataset cannot'
	)
	test.true(
		text({ ...known, covariates: ['Purity', 'Sex'] }, 'Correlation').includes('these explain: Purity; Sex, and'),
		'should name what the correlation is adjusted for'
	)
	test.true(
		text(known, 'Correlation').includes('the covariates of the scan explain'),
		'should not name the covariates where the dataset does not give them'
	)
	test.equal(
		aboutLinks(known).find(e => e.term == 'Score')!.formula,
		'Score = \u2212correlation \u00d7 methylation difference',
		'should give the score as a formula'
	)
	test.equal(
		aboutLinks({ ...all, shown: 'subset' }).find(e => e.term == 'Score')!.formula,
		undefined,
		'should give no formula for the score of a subset, which is not that product'
	)
	test.true(
		text({ ...known, linkedTo: 'start-site usage' }, 'Methylation difference').includes('lowest start-site usage'),
		'should name what the regions are linked to'
	)
	test.end()
})

tape('aboutLinks() explains the two directions and the gene part, for a dataset that has them', test => {
	const o = { shown: 'known' as const, linkedTo: 'gene expression', canScan: true, hasSubsets: false, groups: false }
	const text = (term: string, more: object) => aboutLinks({ ...o, ...more }).find(e => e.term.startsWith(term))?.text
	test.deepEqual(
		aboutLinks({ ...o, directions: true, geneParts: true }).map(e => e.term),
		['A link', 'Region is in', 'Known links (shown)', 'New scan', 'Correlation', 'Methylation difference', 'Score'],
		'should explain where a region lies for its gene, after what a link is'
	)
	test.equal(text('Region is in', {}), undefined, 'should not explain the gene part for links without one')
	test.true(
		text('A link', { directions: true })!.includes('In a positive link, the more methylated, the higher.'),
		'should say what a link of each direction is'
	)
	test.false(text('A link', {})!.includes('positive'), 'should not name a positive link for negative links only')
	test.true(
		text('New scan', {})!.includes('of each direction are the pairs with the strongest correlations'),
		'should say that a scan finds the links of each direction, also when the known links are negative only'
	)
	test.true(
		text('Correlation', { directions: true })!.endsWith(
			'Below zero for a negative link, above zero for a positive one.'
		),
		'should give the sign of the correlation of each direction'
	)
	test.true(
		text('Score', { directions: true })!.includes('So does a positive link'),
		'should say that the score of a positive link is above zero too'
	)
	test.end()
})

tape('directionText() says what the links at hand are, by their directions', test => {
	const [neg, pos] = [{ rho: -0.5 }, { rho: 0.4 }]
	test.equal(
		directionText([neg, neg], 'gene expression'),
		'the lower the gene expression, the more methylated the region.',
		'should describe negative links'
	)
	test.equal(
		directionText([pos], 'gene expression'),
		'the higher the gene expression, the more methylated the region.',
		'should describe positive links'
	)
	test.equal(
		directionText([neg, pos, pos], 'gene expression'),
		'1 negative links, where the lower the gene expression, the more methylated the region, and 2 positive ' +
			'links, where the higher the gene expression, the more methylated.',
		'should count the links of each direction when both are drawn'
	)
	test.end()
})

tape('renderLink() draws a link again when a newer dispatch cut its request short', async test => {
	const holder = select(document.body).append('div')
	let calls = 0
	const vocabApi = {
		termdbConfig: { queries: { dnaMethylation: { unit: 'Average M-value' }, geneExpression: { unit: 'TPM' } } },
		// the first request waits until it is aborted, as a request of a dispatch that a newer one replaced
		getScatterData: (_opts: any, signal?: AbortSignal) => {
			calls++
			if (calls == 1)
				return new Promise((_, reject) => {
					if (signal!.aborted) reject(new Error('aborted'))
					else signal!.addEventListener('abort', () => reject(new Error('aborted')))
				})
			return Promise.resolve({ result: { Default: { samples: [{ x: 0, y: 1 }] } } })
		}
	}
	let ctrl = new AbortController()
	const self: any = Object.assign(Object.create(MethylationLinks.prototype), {
		state: {
			config: { link: { chr: 'chr1', start: 10, stop: 20, gene: 'A' }, settings: { methylationLinks: {} } },
			termfilter: { filter: { type: 'tvslst', in: true, join: '', lst: [] } }
		},
		dom: { link: holder },
		app: { vocabApi },
		api: { getAbortSignal: () => ctrl.signal },
		drawnLink: '',
		linkFinished: false,
		focusLink: false
	})
	const first = self.renderLink()
	ctrl.abort()
	await first
	ctrl = new AbortController()
	await self.renderLink()
	test.equal(calls, 2, 'should request the values again')
	test.equal(holder.selectAll('circle').size(), 1, 'and should draw the scatter')
	await self.renderLink()
	test.equal(calls, 2, 'should not request them again once drawn')
	if ((test as any)._ok) holder.remove()
	test.end()
})
