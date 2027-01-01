import tape from 'tape'
import { select } from 'd3-selection'
import { Menu } from '#dom'
import { getLabels } from '../dotRows'
import { drawDots, getShade, getTopSets, selectSet, type DotsOpts, type EnrichedSet } from '../view'
import { PlotPanel } from '../../plotPanel/PlotPanel'
import { componentInit, getTsv, toSets, type GeneRanking } from '../GeneSetBars'

/*
Tests:
	- toSets: infinite scores and the leading edge of the response, and no set without a score
	- getTsv: every set, the lowest FDR first
	- getTopSets: those with the lowest FDR, ordered by score
	- getLabels: without the shared prefix, and a long name is cut
	- drawDots: the place, color and size of the dots, and the axis over them
	- getShade: from a light tint to the full color
	- drawDots: the shade by the share of the genes in the leading edge
	- drawDots: smaller dots for many sets
	- drawDots: the hover gives the leading edge genes and a tooltip, and a click or Enter the set
	- selectSet: the set whose enrichment plot is shown stays shaded after a hover
	- the panel: another run of the volcano without a change of the plot, and a failed one
	- the panel: the cutoffs of the size, which may leave as many sets
	- the panel: no download while the sets are requested
	- the panel: a slow ranking of genes starts on a click, and the rows of genes are highlighted
The settings of the plot are tested in ../../diffExpression/test/DiffExpression.unit.spec.ts, and its marks in the volcano in
../../volcano/test/VolcanoPlotView.unit.spec.ts
*/

const set = (name: string, nes: number, fdr: number, genes = ['G1'], size = 50): EnrichedSet => ({
	...{ name, nes, fdr, genes, size },
	pval: fdr / 10
})

function draw(sets: EnrichedSet[], opts: Partial<DotsOpts> = {}) {
	const holder: any = select(document.body).append('div')
	const svg = drawDots(holder, sets, {
		groups: ['Control', 'Case'],
		colors: ['#ff0000', '#0000ff'],
		maxFdr: 0.05,
		top: 40,
		height: 400,
		tip: new Menu(),
		onHover: () => undefined,
		onClick: () => undefined,
		...opts
	})
	const hits = svg.selectAll('[data-testid="sjpp-geneSetBars-hit"]').nodes()
	const dots = svg
		.selectAll('circle')
		.nodes()
		.filter((n: any) => !n.closest('[data-testid="sjpp-geneSetBars-sizes"]'))
		.map((n: any) => ({
			x: Number(n.getAttribute('cx')),
			r: Number(n.getAttribute('r')),
			fill: n.getAttribute('fill'),
			stroke: n.getAttribute('stroke')
		}))
	return { holder, svg, hits, dots }
}

tape('\n', test => {
	test.comment('-***- plots/geneSetBars -***-')
	test.end()
})

tape('toSets()', test => {
	const d = { es: 0.5, geneset_size: 40, leading_edge: 'A, B,C', pval: 0, sidak: 0, fdr: 0 }
	const sets = toSets({
		X: { ...d, nes: '-Infinity' },
		Y: { ...d, nes: 2.5, leading_edge: '' },
		Z: { ...d, nes: null }
	})
	test.deepEqual(
		sets.map(s => [s.name, s.nes, s.genes]),
		[
			['X', -Infinity, ['A', 'B', 'C']],
			['Y', 2.5, []]
		],
		'should have the scored sets, with numbers and the genes of the leading edge'
	)
	test.end()
})

tape('getTsv()', test => {
	const lines = getTsv([set('B', -1, 0.5), set('A', 2, 0.01, ['G1', 'G2'])]).split('\n')
	test.deepEqual(
		lines.slice(1).map(l => l.split('\t')),
		[
			['A', '2', '0.01', '0.001', '50', 'G1,G2'],
			['B', '-1', '0.5', '0.05', '50', 'G1']
		],
		'should have a line for each set, the lowest FDR first'
	)
	test.end()
})

tape('getTopSets()', test => {
	const sets = [
		set('weak', 1, 0.5),
		set('down', -3, 0.01),
		set('up', 2, 0.02),
		set('inf1', Infinity, 0),
		set('inf2', Infinity, 0),
		set('mid', 0.5, 0.5)
	]
	const names = (max: number) => getTopSets(sets, max).map(s => s.name)
	test.deepEqual(names(4), ['inf1', 'inf2', 'up', 'down'], 'should have the lowest FDRs, the highest score first')
	test.deepEqual(names(5), ['inf1', 'inf2', 'up', 'weak', 'down'], 'of the same FDR, should have the larger score')
	test.equal(sets[0].name, 'weak', 'should not sort the given sets')
	test.end()
})

tape('getLabels()', test => {
	const labels = (...names: string[]) => getLabels(names.map(n => set(n, 1, 1)))
	test.deepEqual(labels('HALLMARK_A_B', 'HALLMARK_C'), ['A B', 'C'], 'should leave out a prefix that all have')
	test.deepEqual(labels('HALLMARK_A', 'KEGG_C'), ['HALLMARK A', 'KEGG C'], 'should keep prefixes that differ')
	const [long] = labels('GO_' + 'X'.repeat(80))
	test.ok(long.length == 42 && long.endsWith('…'), 'should cut a long name')
	test.equal(
		getLabels([set('GO_' + 'X'.repeat(80), 1, 1)], Infinity)[0].length,
		80,
		'should not cut it without a limit'
	)
	test.end()
})

tape('drawDots(): dots', test => {
	const { holder, svg, dots } = draw([
		set('A', Infinity, 0, ['G1'], 200),
		set('B', 2, 0.01),
		set('C', 1, 0.4),
		set('D', -2, 0.05, ['G1'], 1)
	])
	test.deepEqual(
		dots.map(d => d.stroke),
		['#0000ff', '#0000ff', '#b5b5b5', '#ff0000'],
		'should be in the color of the group with the higher expression, and gray above the FDR cutoff'
	)
	test.deepEqual(
		dots.map(d => d.x),
		[200, 200, 150, 0],
		'should be at the score, and an infinite one at the end of the axis'
	)
	test.deepEqual(
		dots.map(d => d.r),
		[10, 5, 5, 1.5],
		'should have an area by the number of genes, and a smallest size'
	)
	const texts = svg
		.selectAll('text')
		.nodes()
		.map((n: any) => n.textContent)
	test.equal(texts.filter((t: string) => t == '∞').length, 1, 'should mark the infinite score only')
	test.ok(texts.includes('→ higher in Case') && texts.includes('← higher in Control'), 'should name both sides')
	const y = (n: Element) => n.getBoundingClientRect().top
	const nes = svg
		.selectAll('text')
		.nodes()
		.find((n: any) => n.textContent == 'Normalized Enrichment Score')
	test.ok(nes && y(nes) < y(svg.select('circle').node()), 'should have the axis of the score over the dots')
	const sizes = svg.selectAll('[data-testid="sjpp-geneSetBars-sizes"] text').nodes()
	test.deepEqual(
		sizes.map((n: any) => n.textContent),
		['Genes in set:', '50', '200'],
		'should have a key of the sizes'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('getShade()', test => {
	test.equal(getShade('#0000ff', 0), 'rgb(204, 204, 255)', 'should be a light tint without a leading edge')
	test.equal(getShade('#0000ff', 0.75), 'rgb(0, 0, 255)', 'should be the full color at the largest share')
	test.equal(getShade('#0000ff', 1), 'rgb(0, 0, 255)', 'should not go beyond the full color')
	test.end()
})

tape('drawDots(): shades', test => {
	const genes = (n: number) => Array.from({ length: n }, (_, i) => `G${i}`)
	const { holder, svg, dots } = draw([
		set('A', 3, 0.01, genes(40)),
		set('B', 2, 0.01, genes(10)),
		set('C', 1, 0.4, genes(40)),
		set('D', -2, 0.01, genes(10))
	])
	test.deepEqual(
		dots.map(d => d.fill),
		[getShade('#0000ff', 0.8), getShade('#0000ff', 0.2), '#b5b5b5', getShade('#ff0000', 0.2)],
		'should be by the share of the genes in the leading edge, and gray above the FDR cutoff'
	)
	const key = svg.select('[data-testid="sjpp-geneSetBars-shades"]')
	test.equal(key.text(), 'In leading edge:0%≥75%', 'should have a key of the shades')
	const fills = key
		.selectAll('rect')
		.nodes()
		.map((n: any) => n.getAttribute('fill'))
	test.ok(fills.includes('rgb(255, 0, 0)') && fills.includes('rgb(0, 0, 255)'), 'should have both groups in the key')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawDots(): many sets', test => {
	const sets = Array.from({ length: 50 }, (_, i) => set(`S${i}`, 25.5 - i, 0.01, ['G1'], 10 + i))
	const { holder, dots } = draw(sets)
	test.ok(Math.max(...dots.map(d => d.r)) < 5, 'should have smaller dots in low rows')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawDots(): hover and click', test => {
	const hovered: string[][] = []
	const clicked: string[] = []
	const tip = new Menu()
	const { holder, hits } = draw([set('A', 2, 0.01, ['G1', 'G2']), set('B', 1, 0.4)], {
		tip,
		onHover: genes => hovered.push(genes),
		onClick: s => clicked.push(s.name)
	})
	hits[0].dispatchEvent(new MouseEvent('mouseenter'))
	test.ok(tip.d.text().includes('50, 2 in the leading edge (4%)'), 'should show the tooltip of the set')
	hits[0].dispatchEvent(new MouseEvent('mouseleave'))
	test.deepEqual(hovered, [['G1', 'G2'], []], 'should give the leading edge genes, then none')
	hits[1].dispatchEvent(new MouseEvent('click'))
	hits[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
	hits[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
	test.deepEqual(clicked, ['B', 'A'], 'should give the set of a click and of Enter, and not of another key')
	tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('selectSet()', test => {
	const { holder, hits } = draw([set('A', 2, 0.01), set('B', 1, 0.4)])
	const state = () => hits.map(h => [h.getAttribute('aria-pressed'), Number(h.getAttribute('fill-opacity')) > 0])
	selectSet(holder, 'B')
	const selected = [
		['false', false],
		['true', true]
	]
	test.deepEqual(state(), selected, 'should mark the given set only')
	for (const hit of hits) for (const type of ['mouseenter', 'mouseleave']) hit.dispatchEvent(new MouseEvent(type))
	test.deepEqual(state(), selected, 'should stay marked after a hover')
	selectSet(holder)
	test.deepEqual(
		state().map(s => s[0]),
		['false', 'false'],
		'should mark none without a name'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

/** the plot in a panel, of a run of the volcano that a test replaces, with a server that responds one set of each size */
async function getPlot(opts: { getRanking?: (run: any) => GeneRanking; link?: any } = {}) {
	const holder: any = select(document.body).append('div')
	const panel = new PlotPanel(holder, { title: 'Sets', testid: 'sjpp-test-geneSets' })
	const groups = [{ name: 'Control' }, { name: 'Case' }]
	const config = {
		id: 'geneSetBarsTest',
		samplelst: { groups },
		tw: { term: { values: {} } },
		termType: 'geneExpression',
		settings: {
			volcano: {},
			geneSetBars: { collection: '', numSets: 20, geneSet: '', showTable: false },
			gsea: {
				...{ fdr_cutoff: 0.05, min_gene_set_size_cutoff: 0, max_gene_set_size_cutoff: 20000 },
				...{ filter_non_coding_genes: true, num_permutations: 1000 }
			}
		}
	}
	const vocabApi: any = {
		vocab: { genome: 'g', dslabel: 'd' },
		termdbConfig: { queries: { geneSetCollection: 'H' } },
		create: () => vocabApi
	}
	const msigdb = { release: '1', analysisGenesetGroups: [{ label: 'Hallmark', value: 'H' }] }
	const dispatched: any[] = []
	const app: any = {
		vocabApi,
		opts: { genome: { termdbs: { msigdb } } },
		isAbortError: () => false,
		dispatch: (action: any) => void dispatched.push(action.config),
		deregister: () => undefined
	}
	const getRun = (cacheId: string): any => ({ cacheId, daRequest: {}, plotArea: { y: 40, height: 200 } })
	const test = { run: getRun(`run${Math.random()}`) as any, requested: [] as string[], delay: 0 }
	const originalFetch = window.fetch
	window.fetch = async (input: any, init?: any) => {
		const url = typeof input == 'string' ? input : input.url
		if (!url.includes('genesetEnrichment')) return originalFetch(input, init)
		const request = init?.body || (input instanceof Request && (await input.clone().text())) || decodeURIComponent(url)
		test.requested.push(request)
		await new Promise(resolve => setTimeout(resolve, test.delay))
		// the enrichment plot of one gene set is an image
		if (request.includes('geneset_name'))
			return new Response(new Blob(['']), { headers: { 'Content-Type': 'image/png' } })
		const data = Object.fromEntries(
			[10, 20, 30].map(size => [
				`H_SIZE${size}`,
				{ nes: 2, fdr: 0.01, pval: 0.001, geneset_size: size, leading_edge: 'G1' }
			])
		)
		return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' } })
	}
	const api = await componentInit({ app, id: config.id, panel, link: {}, getRun: () => test.run, ...opts })
	let sequenceId = 0
	return {
		test,
		holder,
		dispatched,
		panel,
		config,
		getRun,
		/** as rx does by an action */
		update: async (wait = 50) => {
			await api.update({ action: { type: 'filter_replace', sequenceId: ++sequenceId }, appState: { plots: [config] } })
			await new Promise(resolve => setTimeout(resolve, wait))
		},
		bars: () =>
			holder
				.selectAll('[data-testid="sjpp-geneSetBars-hit"]')
				.nodes()
				.map((n: Element) => n.getAttribute('aria-label')),
		openMenu: () => holder.select('[data-testid="sjpp-test-geneSets-button"]').node().click(),
		getDownload: () => panel.menu.d.select('[title="Download"]').node() as HTMLElement | null,
		end: (t: any) => {
			window.fetch = originalFetch
			if (!t._ok) return
			api.destroy?.()
			panel.destroy()
			holder.remove()
		}
	}
}

tape('panel: another run of the volcano, without a change of the plot', async t => {
	const p = await getPlot()
	await p.update()
	t.equal(p.bars().length, 3, 'should have the sets of the run')
	const header = p.holder.select('[data-testid="sjpp-test-geneSets-header"]')
	t.equal(header.text().trim(), 'Sets: Hallmark', 'should have the collection in the header')
	const note = p.holder.select('[data-testid="sjpp-geneSetBars-note"]').text()
	t.ok(
		note.startsWith('3 of 3 gene sets have an FDR of at most 0.05.'),
		'should have the number of enriched sets under the plot'
	)
	await p.update()
	t.equal(p.test.requested.length, 1, 'should not ask again for the same run')
	const run = p.getRun(`other${Math.random()}`)
	p.test.run = run
	await p.update()
	t.ok(p.test.requested.length == 2 && p.test.requested[1].includes(run.cacheId), 'should ask for those of another run')
	p.test.run = undefined
	await p.update()
	t.ok(p.panel.root.property('hidden'), 'should hide after a run that failed')
	p.test.run = run
	await p.update()
	t.notOk(p.panel.root.property('hidden'), 'should show again after one that did not')
	p.end(t)
	t.end()
})

tape('panel: cutoffs of the size', async t => {
	const p = await getPlot()
	const setSizes = (min: number, max: number) => {
		const gsea = { ...p.config.settings.gsea, min_gene_set_size_cutoff: min, max_gene_set_size_cutoff: max }
		p.config.settings = { ...p.config.settings, gsea }
		return p.update()
	}
	await setSizes(5, 25)
	t.deepEqual(p.bars().sort(), ['H_SIZE10', 'H_SIZE20'], 'should have the sets within the cutoffs')
	await setSizes(15, 35)
	t.deepEqual(p.bars().sort(), ['H_SIZE20', 'H_SIZE30'], 'should have others when as many are within them')
	p.end(t)
	t.end()
})

tape('panel: menu while the sets are requested', async t => {
	const p = await getPlot()
	await p.update()
	p.openMenu()
	t.ok(p.getDownload(), 'should have the download of the result')
	p.test.run = p.getRun(`slow${Math.random()}`)
	p.test.delay = 100
	await p.update(0)
	t.notOk(p.getDownload(), 'should have none while the menu is open and there is no result')
	await new Promise(resolve => setTimeout(resolve, 200))
	t.ok(p.getDownload(), 'should have it again with the result')
	p.end(t)
	t.end()
})

tape('panel: a slow ranking of genes', async t => {
	const rows = { G1: ['chr1:1-2', 'chr1:5-6'] }
	const getRanking = ({ daRequest }: any): GeneRanking => ({
		daRequest: { ranked: daRequest.ranked },
		isSlow: true,
		rowNoun: 'DMRs',
		note: 'Ranked by test.'
	})
	const hovered: string[][] = []
	const loaded: string[][] = []
	const volcano: any = {
		hover: (genes: string[]) => hovered.push(genes),
		getRowKeys: (genes: string[]) => rows[genes[0]],
		loadGenes: async (genes: string[]) => void loaded.push(genes)
	}
	const p = await getPlot({ getRanking, link: { volcano } })
	const ranked = Math.random()
	p.test.run.daRequest = { ranked, volcanoRender: { width: 1 } }
	await p.update()
	const start = p.holder.select('[data-testid="sjpp-geneSetBars-start"]')
	t.deepEqual([start.size(), p.test.requested.length], [1, 0], 'should have a button, and request nothing')
	t.ok(start.text().includes('Ranked by test.'), 'should say how the genes are ranked')
	start.select('button').node().click()
	t.deepEqual(p.dispatched, [{ settings: { geneSetBars: { isStarted: true } } }], 'should start by a click')

	const geneSetBars: any = { ...p.config.settings.geneSetBars, isStarted: true }
	p.config.settings = { ...p.config.settings, geneSetBars }
	await p.update()
	t.equal(p.bars().length, 3, 'should show the gene sets once started')
	const note = p.holder.select('[data-testid="sjpp-geneSetBars-note"]').text()
	t.ok(note.includes('Ranked by test.'), 'should say how the genes are ranked with the result')
	t.ok(note.includes('mark the DMRs of its leading edge genes'), 'should say which rows a gene set marks')
	p.test.run.daRequest = { ranked, volcanoRender: { width: 2 } }
	p.config.settings = { ...p.config.settings, volcano: { width: 2 } }
	await p.update()
	t.equal(p.test.requested.length, 1, 'should not ask again after a change that the ranking does not depend on')
	t.deepEqual(loaded, [['G1'], ['G1']], 'should load the DMRs of the genes of the sets, for each volcano')

	p.dispatched.length = 0
	p.config.settings = { ...p.config.settings, geneSetBars: { ...geneSetBars, geneSet: 'H_SIZE10' } }
	await p.update()
	const getButton = () =>
		p.holder
			.selectAll('button')
			.nodes()
			.find((b: HTMLElement) => b.textContent!.startsWith('Highlight'))
	t.equal(getButton()?.textContent, 'Highlight the DMRs of 1 leading edge genes', 'should say what is highlighted')
	getButton()?.click()
	await new Promise(resolve => setTimeout(resolve, 20))
	t.deepEqual(p.dispatched, [{ highlightedData: rows.G1 }], 'should highlight the DMRs of the genes')

	volcano.loadGenes = async () => {
		throw new Error('no rows now')
	}
	p.config.settings = { ...p.config.settings, volcano: { width: 3 } }
	await p.update()
	t.ok(p.holder.text().includes('The DMRs of the gene sets cannot be marked: no rows now'), 'should show an error')
	p.end(t)
	t.end()
})
