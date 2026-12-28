import tape from 'tape'
import { select } from 'd3-selection'
import { Menu } from '#dom'
import { axisLimit, classify, drawScatter, fmtFc, getRadiusScale, getStandouts, type ScatterOpts } from '../view'
import { getTsv, renderStandoutTable } from '../GeneIsoformScatter'
import type { GeneIsoformScatter } from '#types'

/*
Tests:
	- classify: each relation, and both cutoffs
	- getStandouts: the largest change of share first
	- fmtFc: the sign, and none for zero
	- drawScatter: the legend counts, the axis titles, and the size and top of the plot area
	- drawScatter: pin() rings and names the isoforms of a gene, hover() marks those of several
	- drawScatter: an isoform that follows its gene is on the diagonal
	- axisLimit: leaves out an extreme isoform that does not stand out, and drawScatter counts it
	- getRadiusScale: the area by −log10 of the FDR, the lowest FDRs at one size, and drawScatter has its key
	- drawScatter: the hover gives the gene, and a click picks the isoform and renders its menu
	- renderStandoutTable: the rows, and the isoform of a clicked row after a sort
	- getTsv: a line for each point, and for each isoform without a gene
The settings of the plot are tested in ../../diffExpression/test/DiffExpression.unit.spec.ts, and its marks in the volcano in
../../volcano/test/VolcanoPlotView.unit.spec.ts
*/

const cutoffs = { minShareChange: 1, maxQ: 0.05 }
const names: [string, string] = ['Control', 'Case']

/* A follows its gene, B is off the diagonal, C is off while its gene is not significant, D goes the other way, E is off
but not significant */
function getData(): GeneIsoformScatter {
	return {
		view: 'scatter',
		isoforms: ['ENST_A', 'ENST_B', 'ENST_C', 'ENST_D', 'ENST_E'],
		genes: ['G1', 'G1', 'G2', 'G3', 'G3'],
		geneFc: [2, 2, 0.1, 1, 1],
		geneQ: [0.001, 0.001, 0.6, 0.01, 0.01],
		isoformFc: [2, 4, 2, -1, 5],
		isoformQ: [0.001, 0.001, 0.001, 0.001, 0.2],
		withoutGene: { isoforms: ['ENST_F', 'ENST_G'], genes: ['G9', null], isoformFc: [1.5, -1], isoformQ: [0.01, 0.6] },
		sampleSize1: 20,
		sampleSize2: 10,
		method: 'wilcoxon'
	}
}

function getOpts(opts: Partial<ScatterOpts> = {}): ScatterOpts {
	return {
		cutoffs,
		groups: names,
		size: 350,
		top: 40,
		tip: new Menu(),
		renderPicked: () => undefined,
		onHover: () => undefined,
		onPick: () => undefined,
		...opts
	}
}

function getHolder() {
	return select(document.body).append('div').style('padding', '20px') as any
}

tape('\n', test => {
	test.comment('-***- plots/geneIsoformScatter -***-')
	test.end()
})

tape('classify', test => {
	const data = getData()
	const all = c => data.isoforms.map((_, i) => classify(data, i, c))
	test.deepEqual(
		all(cutoffs),
		['follows', 'shifted', 'geneFlat', 'opposite', 'follows'],
		'should relate each isoform to its gene'
	)
	test.deepEqual(
		all({ minShareChange: 2.1, maxQ: 0.05 }),
		['follows', 'follows', 'follows', 'follows', 'follows'],
		'should need the difference from the gene to reach the cutoff'
	)
	test.equal(
		classify(data, 1, { minShareChange: 2, maxQ: 0.05 }),
		'shifted',
		'should include a difference at the cutoff'
	)
	test.equal(classify(data, 4, { minShareChange: 1, maxQ: 0.3 }), 'shifted', 'should use the FDR cutoff')
	test.end()
})

tape('getStandouts', test => {
	test.deepEqual(
		getStandouts(getData(), cutoffs),
		[
			{ i: 1, relation: 'shifted' },
			{ i: 3, relation: 'opposite' },
			{ i: 2, relation: 'geneFlat' }
		],
		'should have the points that stand out, by the size of their difference from the gene'
	)
	test.end()
})

tape('fmtFc', test => {
	test.deepEqual([1.234, -1.234, 0, -0.001].map(fmtFc), ['+1.23', '−1.23', '0.00', '0.00'], 'should sign only non-zero')
	test.end()
})

tape('drawScatter: legend, axis titles and plot area', test => {
	const holder = getHolder()
	const opts = getOpts({ size: 300, top: 55 })
	const drawn = drawScatter(holder, getData(), opts)
	const legend = [...holder.node().querySelectorAll('[data-testid="sjpp-geneIsoformScatter-legend"] text')]
	test.deepEqual(
		legend.map((t: any) => t.textContent.match(/\((\d+)\)$/)[1]),
		['1', '1', '1', '2'],
		'should count the isoforms of each relation'
	)
	const text = holder.select('svg').text()
	for (const what of ['Gene', 'Isoform'])
		test.ok(text.includes(`${what} log2(fold-change, Case / Control)`), `should title the ${what} axis with the groups`)
	const area = holder.select('[data-testid="sjpp-geneIsoformScatter-hit"]').node().getBoundingClientRect()
	test.deepEqual(
		[area.width, area.height, Math.round(area.top - drawn.svg.node().getBoundingClientRect().top)],
		[300, 300, 55],
		'should draw the plot area at the given size and distance from the top'
	)
	drawn.destroy()
	opts.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawScatter: pin() and hover()', test => {
	const holder = getHolder()
	const opts = getOpts()
	const drawn = drawScatter(holder, getData(), opts)
	const pinned = holder.select('[data-testid="sjpp-geneIsoformScatter-rings"]')
	const linked = holder.select('[data-testid="sjpp-geneIsoformScatter-linked"]')
	drawn.pin('G1', 'ENST_B')
	test.equal(pinned.selectAll('circle').size(), 2, 'should ring each isoform of the pinned gene')
	test.equal(pinned.select('text').text(), 'G1', 'should name the gene')
	const [a, b] = pinned
		.selectAll('circle')
		.nodes()
		.map((n: any) => Number(n.getAttribute('stroke-width')))
	test.ok(b > a, 'should ring the picked isoform thicker')
	drawn.hover(['G1', 'G2', 'unknown'])
	test.equal(linked.selectAll('circle').size(), 3, 'should mark the isoforms of the hovered genes')
	test.equal(pinned.selectAll('circle').size(), 2, 'should keep the pinned gene during a hover')
	drawn.hover([])
	drawn.pin('unknown')
	test.equal(linked.selectAll('*').size() + pinned.selectAll('*').size(), 0, 'should mark nothing without an isoform')
	drawn.destroy()
	opts.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawScatter: an isoform that follows its gene is on the diagonal', test => {
	const holder = getHolder()
	const opts = getOpts()
	const drawn = drawScatter(holder, getData(), opts)
	drawn.pin('G1')
	const [a, b] = holder.selectAll('[data-testid="sjpp-geneIsoformScatter-rings"] circle').nodes()
	const at = (n: any) => [Number(n.getAttribute('cx')), Number(n.getAttribute('cy'))]
	test.ok(Math.abs(at(a)[0] - (opts.size - at(a)[1])) < 1e-6, 'should draw equal fold changes at equal distances')
	test.equal(at(a)[0], at(b)[0], 'should draw the isoforms of a gene in one column')
	test.ok(at(b)[1] < at(a)[1], 'should draw the higher fold change above')
	drawn.destroy()
	opts.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('axisLimit', test => {
	const data = getData()
	// enough isoforms on the diagonal that one of them is beyond 99.9%
	for (let i = 0; i < 2000; i++) {
		data.isoforms.push(`ENST_${i}`)
		data.genes.push('G4')
		for (const k of ['geneFc', 'isoformFc'] as const) data[k].push(i ? 0.5 : 20)
		for (const k of ['geneQ', 'isoformQ'] as const) data[k].push(0.5)
	}
	const relation = data.isoforms.map((_, i) => classify(data, i, cutoffs))
	const limit = axisLimit(data, relation)
	test.ok(limit >= 4 && limit < 20, 'should include the isoforms that stand out, and not the extreme gray one')
	const holder = getHolder()
	const opts = getOpts()
	const drawn = drawScatter(holder, data, opts)
	test.equal(drawn.beyond, 1, 'should count the point beyond the axes')
	drawn.destroy()
	opts.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('getRadiusScale', test => {
	// 0.01% of the FDRs are far lower than the others, or zero
	const q = Array.from({ length: 20000 }, (_, i) => (i == 0 ? 0 : i == 1 ? 1e-300 : 10 ** -(i % 21)))
	const radius = getRadiusScale(q)
	test.equal(radius.max, 20, 'should not follow a few extreme FDRs')
	test.ok(Math.abs((radius(20) / radius(5)) ** 2 - 4) < 1e-6, 'should draw 4 times the area for 4 times the −log10')
	test.deepEqual(
		[radius(300), radius(Infinity)],
		[radius(20), radius(20)],
		'should draw a lower FDR at the largest size'
	)
	test.ok(radius(0) > 0, 'should keep a dot of FDR 1 visible')
	test.ok(getRadiusScale([0.5, 0.9])(-Math.log10(0.5)) < radius(20) / 2, 'should have no large dot without a low FDR')

	const holder = getHolder()
	const opts = getOpts()
	const drawn = drawScatter(holder, getData(), opts)
	const key = holder.select('[data-testid="sjpp-geneIsoformScatter-sizes"]')
	const sizes = key
		.selectAll('circle')
		.nodes()
		.map((n: any) => Number(n.getAttribute('r')))
	test.ok(sizes.length > 1 && sizes.every((r, i) => !i || r > sizes[i - 1]), 'should show the sizes in the legend')
	drawn.destroy()
	opts.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawScatter: hover and click', test => {
	const holder = getHolder()
	const menus: any[] = []
	const picked: number[] = []
	const hovered: string[][] = []
	const opts = getOpts({
		renderPicked: (i, holder) => menus.push([i, holder.append('div').text('isoforms')]),
		onHover: genes => hovered.push(genes),
		onPick: i => picked.push(i)
	})
	const drawn = drawScatter(holder, getData(), opts)
	drawn.pin('G1')
	const ring = holder.selectAll('[data-testid="sjpp-geneIsoformScatter-rings"] circle').nodes()[1]
	const cover = holder.select('[data-testid="sjpp-geneIsoformScatter-hit"]').node()
	const box = ring.getBoundingClientRect()
	const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true }
	cover.dispatchEvent(new MouseEvent('mousemove', at))
	test.deepEqual(hovered, [['G1']], 'should give the gene under the cursor')
	cover.dispatchEvent(new MouseEvent('click', at))
	test.deepEqual(picked, [1], 'should pick the clicked isoform')
	test.deepEqual(
		menus.map(m => m[0]),
		[1],
		'should render the menu of the clicked isoform'
	)
	const isShown = () => menus[0][1].node().getClientRects().length > 0
	test.ok(isShown(), 'should show the menu')
	drawn.placeMenu()
	test.ok(isShown(), 'should keep the menu when it is placed again')
	document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
	drawn.placeMenu()
	test.notOk(isShown(), 'should not open a closed menu again')
	drawn.destroy()
	test.deepEqual(hovered[hovered.length - 1], [], 'should end the hover')
	opts.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderStandoutTable', test => {
	const holder = getHolder()
	const data = getData()
	const clicked: number[] = []
	const hovered: string[][] = []
	renderStandoutTable(holder, data, getStandouts(data, cutoffs), {
		onClick: i => clicked.push(i),
		onHover: genes => hovered.push(genes)
	})
	const getRows = () => [...holder.node().querySelectorAll('tbody tr')] as any[]
	const cells = (tr: any) => [...tr.querySelectorAll('td')].map((td: any) => td.textContent).filter(t => t !== '')
	test.deepEqual(
		getRows().map(tr => cells(tr).find(t => t.startsWith('ENST'))),
		['ENST_B', 'ENST_D', 'ENST_C'],
		'should list the isoforms that stand out, the largest difference first'
	)
	test.ok(
		cells(getRows()[0]).join(' ').includes('ENST_B G1 2 4 0.001 2 0.001 Share changed, gene significant too'),
		'should have the values of the isoform and of its gene'
	)
	// by gene, then the other way: G1, G2, G3 or the reverse
	holder
		.node()
		.querySelectorAll('.sjpp-table-sort-button')[1]
		.firstChild.dispatchEvent(new MouseEvent('click', { bubbles: true }))
	const [first] = getRows()
	const isoform = cells(first).find(t => t.startsWith('ENST'))!
	first.dispatchEvent(new MouseEvent('mouseenter'))
	first.dispatchEvent(new MouseEvent('mouseleave'))
	test.deepEqual(hovered, [[data.genes[data.isoforms.indexOf(isoform)]], []], 'should give the gene of the hovered row')
	first.dispatchEvent(new MouseEvent('click', { bubbles: true }))
	test.deepEqual(clicked, [data.isoforms.indexOf(isoform)], 'should give the isoform of the clicked row, after a sort')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('getTsv', test => {
	const lines = getTsv(getData(), cutoffs).split('\n')
	test.equal(lines.length, 8, 'should have a header, a line for each point, and one for each isoform without a gene')
	test.deepEqual(
		lines[2].split('\t').slice(0, 7),
		['ENST_B', 'G1', '4', '0.001', '2', '0.001', '2'],
		'should have the values of the point'
	)
	test.deepEqual(
		lines.slice(6).map(l => l.split('\t')),
		[
			['ENST_F', 'G9', '1.5', '0.01', '', '', '', 'Gene not tested'],
			['ENST_G', '', '-1', '0.6', '', '', '', 'Gene not tested']
		],
		'should have the isoforms whose gene was not tested, without values of the gene'
	)
	test.end()
})
