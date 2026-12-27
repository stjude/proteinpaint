import tape from 'tape'
import { select } from 'd3-selection'
import { Menu } from '#dom'
import { drawBars, getLabels, getTopSets, selectBar, type BarsOpts, type EnrichedSet } from '../view'
import { getTsv, toSets } from '../GeneSetBars'

/*
Tests:
	- toSets: infinite scores and the leading edge of the response, and no set without a score
	- getTsv: every set, the lowest FDR first
	- getTopSets: those with the lowest FDR, ordered by score
	- getLabels: without the shared prefix, and a long name is cut
	- drawBars: the side, color and length of the bars
	- drawBars: the hover gives the leading edge genes and a tooltip, and a click or Enter the set
	- selectBar: the set whose enrichment plot is shown stays shaded after a hover
The settings of the plot are tested in ../../diffExpression/test/DiffExpression.unit.spec.ts, and its marks in the volcano in
../../volcano/test/VolcanoPlotView.unit.spec.ts
*/

const set = (name: string, nes: number, fdr: number, genes = ['G1']): EnrichedSet => ({
	...{ name, nes, fdr, genes },
	pval: fdr / 10,
	size: 50
})

function draw(sets: EnrichedSet[], opts: Partial<BarsOpts> = {}) {
	const holder: any = select(document.body).append('div')
	const svg = drawBars(holder, sets, {
		title: 'Sets',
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
	const bars = svg
		.selectAll('rect:not([data-testid])')
		.nodes()
		.map((n: any) => ({
			x: Number(n.getAttribute('x')),
			width: Number(n.getAttribute('width')),
			fill: n.getAttribute('fill')
		}))
	return { holder, svg, hits, bars }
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

tape('drawBars(): bars', test => {
	const { holder, svg, bars } = draw([set('A', Infinity, 0), set('B', 2, 0.01), set('C', 1, 0.4), set('D', -2, 0.05)])
	test.deepEqual(
		bars.map(b => b.fill),
		['#0000ff', '#0000ff', '#b5b5b5', '#ff0000'],
		'should be in the color of the group with the higher expression, and gray above the FDR cutoff'
	)
	test.deepEqual(
		bars.map(b => b.x),
		[100, 100, 100, 0],
		'should start at zero, to the right or the left'
	)
	test.deepEqual(
		bars.map(b => b.width),
		[100, 100, 50, 100],
		'should be as long as the score, and an infinite one up to the edge'
	)
	const texts = svg
		.selectAll('text')
		.nodes()
		.map((n: any) => n.textContent)
	test.equal(texts.filter((t: string) => t == '∞').length, 1, 'should mark the infinite score only')
	test.ok(texts.includes('→ higher in Case') && texts.includes('← higher in Control'), 'should name both sides')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawBars(): hover and click', test => {
	const hovered: string[][] = []
	const clicked: string[] = []
	const tip = new Menu()
	const { holder, hits } = draw([set('A', 2, 0.01, ['G1', 'G2']), set('B', 1, 0.4)], {
		tip,
		onHover: genes => hovered.push(genes),
		onClick: s => clicked.push(s.name)
	})
	hits[0].dispatchEvent(new MouseEvent('mouseenter'))
	test.ok(tip.d.text().includes('50, 2 in the leading edge'), 'should show the tooltip of the set')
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

tape('selectBar()', test => {
	const { holder, hits } = draw([set('A', 2, 0.01), set('B', 1, 0.4)])
	const state = () => hits.map(h => [h.getAttribute('aria-pressed'), Number(h.getAttribute('fill-opacity')) > 0])
	selectBar(holder, 'B')
	const selected = [
		['false', false],
		['true', true]
	]
	test.deepEqual(state(), selected, 'should mark the given set only')
	for (const hit of hits) for (const type of ['mouseenter', 'mouseleave']) hit.dispatchEvent(new MouseEvent(type))
	test.deepEqual(state(), selected, 'should stay marked after a hover')
	selectBar(holder)
	test.deepEqual(
		state().map(s => s[0]),
		['false', 'false'],
		'should mark none without a name'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})
