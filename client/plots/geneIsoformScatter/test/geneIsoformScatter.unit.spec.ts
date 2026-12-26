import tape from 'tape'
import { select } from 'd3-selection'
import { Menu } from '#dom'
import { axisLimit, classify, drawScatter, fmtFc } from '../view'
import { getPlotConfig, getTsv, renderShares } from '../GeneIsoformScatter'
import type { GeneIsoformScatter } from '#types'

/*
Tests:
	- classify: each relation, and both cutoffs
	- fmtFc: the sign, and none for zero
	- drawScatter: the legend counts, the rings of a gene, the axis titles
	- drawScatter: an isoform that follows its gene is on the diagonal
	- axisLimit: leaves out an extreme isoform that does not stand out, and drawScatter counts it
	- drawScatter: a click offers the actions of the point
	- renderShares: tested, untested and minor isoforms
	- getTsv: a line for each point
	- getPlotConfig: defaults, saved settings, and missing input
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
		withoutGene: 0,
		sampleSize1: 20,
		sampleSize2: 10,
		method: 'wilcoxon'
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

tape('fmtFc', test => {
	test.deepEqual([1.234, -1.234, 0, -0.001].map(fmtFc), ['+1.23', '−1.23', '0.00', '0.00'], 'should sign only non-zero')
	test.end()
})

tape('drawScatter: legend, rings and axis titles', test => {
	const holder = getHolder()
	const tip = new Menu()
	const drawn = drawScatter(holder, getData(), cutoffs, names, tip, () => [], 'G1')
	const legend = [...holder.node().querySelectorAll('[data-testid="sjpp-geneIsoformScatter-legend"] text')]
	test.deepEqual(
		legend.map((t: any) => t.textContent.match(/\((\d+)\)$/)[1]),
		['1', '1', '1', '2'],
		'should count the isoforms of each relation'
	)
	const rings = holder.select('[data-testid="sjpp-geneIsoformScatter-rings"]')
	test.equal(rings.selectAll('circle').size(), 2, 'should ring each isoform of the gene')
	test.equal(rings.select('text').text(), 'G1', 'should name the gene')
	const text = holder.select('svg').text()
	for (const what of ['Gene', 'Isoform'])
		test.ok(text.includes(`${what} log2(fold-change, Case / Control)`), `should title the ${what} axis with the groups`)
	drawn.destroy()
	tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawScatter: an isoform that follows its gene is on the diagonal', test => {
	const holder = getHolder()
	const tip = new Menu()
	const drawn = drawScatter(holder, getData(), cutoffs, names, tip, () => [], 'G1')
	const [a, b] = holder.selectAll('[data-testid="sjpp-geneIsoformScatter-rings"] circle').nodes()
	const size = Number(holder.select('[data-testid="sjpp-geneIsoformScatter-hit"]').attr('width'))
	const at = (n: any) => [Number(n.getAttribute('cx')), Number(n.getAttribute('cy'))]
	test.ok(Math.abs(at(a)[0] - (size - at(a)[1])) < 1e-6, 'should draw equal fold changes at equal distances')
	test.equal(at(a)[0], at(b)[0], 'should draw the isoforms of a gene in one column')
	test.ok(at(b)[1] < at(a)[1], 'should draw the higher fold change above')
	drawn.destroy()
	tip.destroy()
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
	const tip = new Menu()
	const drawn = drawScatter(holder, data, cutoffs, names, tip, () => [])
	test.equal(drawn.beyond, 1, 'should count the point beyond the axes')
	drawn.destroy()
	tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawScatter: a click offers the actions of the point', test => {
	const holder = getHolder()
	const tip = new Menu()
	const asked: number[] = []
	const drawn = drawScatter(
		holder,
		getData(),
		cutoffs,
		names,
		tip,
		i => {
			asked.push(i)
			return [{ label: 'Isoforms of G1', onClick: () => undefined }]
		},
		'G1'
	)
	const ring = holder.selectAll('[data-testid="sjpp-geneIsoformScatter-rings"] circle').nodes()[1]
	const cover = holder.select('[data-testid="sjpp-geneIsoformScatter-hit"]').node()
	const box = ring.getBoundingClientRect()
	const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true }
	cover.dispatchEvent(new MouseEvent('mousemove', at))
	cover.dispatchEvent(new MouseEvent('click', at))
	test.ok(asked.length && asked.every(i => i == 1), 'should ask for the actions of the clicked isoform')
	drawn.destroy()
	tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderShares', test => {
	const holder = getHolder()
	const isoforms = [
		{ isoform: 'ENST_A', share1: 0.9, share2: 0.4 },
		{ isoform: 'ENST_X', share1: 0.1, share2: null },
		{ isoform: 'ENST_B', share1: 0.001, share2: 0.002 },
		{ isoform: 'ENST_Y', share1: 0.001, share2: 0.002 }
	]
	renderShares(holder, { view: 'gene', gene: 'G1', isoforms }, getData(), names)
	const rows = [...holder.node().querySelectorAll('tbody tr')].map((tr: any) =>
		[...tr.querySelectorAll('td')].map((td: any) => td.textContent).filter(t => t !== '')
	)
	test.deepEqual(
		rows,
		[
			['ENST_A', '90.0%', '40.0%', '+2.00', '0.0010', '0.00'],
			['ENST_X', '10.0%', '—', 'not tested'],
			['ENST_B', '0.1%', '0.2%', '+4.00', '0.0010', '+2.00']
		],
		'should list the tested isoforms, and the untested ones with a share of 1% or more'
	)
	test.ok(holder.text().includes('G1 log2 fold change +2.00'), 'should give the fold change of the gene')
	test.ok(holder.text().includes('1 more isoforms'), 'should count the isoforms that are not listed')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('getTsv', test => {
	const lines = getTsv(getData(), cutoffs).split('\n')
	test.equal(lines.length, 6, 'should have a header and a line for each point')
	test.deepEqual(
		lines[2].split('\t').slice(0, 7),
		['ENST_B', 'G1', '4', '0.001', '2', '0.001', '2'],
		'should have the values of the point'
	)
	test.end()
})

tape('getPlotConfig', test => {
	const samplelst = { groups: [{ name: 'Control' }, { name: 'Case' }] }
	const settings = { volcano: { method: 'edgeR' } }
	test.deepEqual(
		getPlotConfig({ samplelst, settings }).settings,
		{ volcano: { method: 'edgeR' }, geneIsoformScatter: { minShareChange: 1, maxQ: 0.05 } },
		'should add the default cutoffs to the settings of the volcano'
	)
	test.equal(
		getPlotConfig({ samplelst, settings: { ...settings, geneIsoformScatter: { gene: 'G1' } } }).settings
			.geneIsoformScatter.gene,
		'G1',
		'should keep a saved gene'
	)
	test.throws(
		() => getPlotConfig({ samplelst: { groups: [{}] }, settings }),
		/two sample groups/,
		'should need two groups'
	)
	test.throws(() => getPlotConfig({ samplelst }), /settings of a volcano/, 'should need the settings of a volcano')
	test.end()
})
