import tape from 'tape'
import { select } from 'd3-selection'
import { renderIsoformDots, type DotsOpts } from '../isoformDots'
import type { GeneIsoformScatter, GeneIsoformShares } from '#types'

/*
Tests:
	- renderIsoformDots: the listed isoforms and their order, the area and color of the dots, and the picked isoform
	- renderIsoformDots: a gene without expression
	- renderIsoformDots: a picked isoform below the edge of the table
*/

const opts: DotsOpts = {
	groups: ['Control', 'Case'],
	maxQ: 0.05,
	unit: 'TPM',
	picked: 'ENST_B',
	maxHeight: '60vh'
}

// B is significant, and A is not
const data: GeneIsoformScatter = {
	view: 'scatter',
	isoforms: ['ENST_A', 'ENST_B'],
	genes: ['G1', 'G1'],
	geneFc: [1, 1],
	geneQ: [0.01, 0.01],
	isoformFc: [2, -4],
	isoformQ: [0.2, 0.001],
	withoutGene: { isoforms: [], genes: [], isoformFc: [], isoformQ: [] },
	sampleSize1: 20,
	sampleSize2: 10,
	method: 'wilcoxon'
}

function getHolder() {
	return select(document.body).append('div').style('padding', '20px') as any
}

function getRows(holder: any): any[] {
	return [...holder.node().querySelectorAll('[data-testid="sjpp-geneIsoformScatter-dots"] tbody tr')]
}

tape('\n', test => {
	test.comment('-***- plots/geneIsoformScatter/isoformDots -***-')
	test.end()
})

tape('renderIsoformDots', test => {
	const holder = getHolder()
	const isoforms: GeneIsoformShares['isoforms'] = [
		{ isoform: 'ENST_A', share1: 0.6, share2: 0.3, median1: 4, median2: 1 },
		{ isoform: 'ENST_X', share1: 0.1, share2: null, median1: 0, median2: null },
		{ isoform: 'ENST_B', share1: 0.3, share2: 0.7, median1: 2, median2: 16 },
		{ isoform: 'ENST_Y', share1: 0.001, share2: 0.002, median1: 0, median2: 0 }
	]
	const { numLeft } = renderIsoformDots(holder, { view: 'gene', gene: 'G1', isoforms }, data, opts)
	const rows = getRows(holder)
	const cells = rows.map(tr => [...tr.querySelectorAll('td.sjpp_table_item')])
	test.deepEqual(
		cells.map(tds => tds.map((td: any) => td.textContent)),
		[
			['ENST_B', '', '', '−4.00', '0.0010'],
			['ENST_A', '', '', '+2.00', '0.20'],
			['ENST_X', '0', '—', '', 'not tested']
		],
		'should list the highest median first, and tell a median of 0 and no value from a dot'
	)
	test.equal(numLeft, 1, 'should count the untested isoform with a share under 1%')
	const headers = holder.select('thead').text()
	test.ok(headers.includes('Control') && headers.includes('Case'), 'should have a column for each group')

	const dots = cells.slice(0, 2).map(tds => tds.slice(1, 3).map((td: any) => td.querySelector('circle')))
	const [[b1, b2], [a1]] = dots.map(row => row.map(c => Number(c.getAttribute('r'))))
	test.ok(Math.abs((b2 / a1) ** 2 - 4) < 1e-6, 'should draw 4 times the area for 4 times the median, across rows')
	test.ok(Math.abs((b2 / b1) ** 2 - 8) < 1e-6, 'and across groups')
	const fills = dots.map(row => row.map(c => c.getAttribute('fill')))
	test.ok(fills[0][0] == fills[0][1] && fills[1][0] == fills[1][1], 'should color both dots of an isoform the same')
	test.ok(
		parseInt(fills[0][0].slice(1, 3), 16) < parseInt(fills[1][0].slice(1, 3), 16),
		'should draw a significant isoform darker'
	)
	test.ok(cells[0][2].getAttribute('title').includes('16 TPM'), 'should give the median in the tooltip')
	test.deepEqual(
		rows.map(tr => tr.style.fontWeight),
		['bold', '', ''],
		'should show the picked isoform in bold'
	)
	const key = holder.select('[data-testid="sjpp-geneIsoformScatter-dotsKey"]').text()
	test.ok(key.includes('16') && key.includes('FDR < 0.05'), 'should explain the size and the color')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderIsoformDots: a gene without expression', test => {
	const holder = getHolder()
	const isoforms = [{ isoform: 'ENST_A', share1: null, share2: null, median1: 0, median2: 0 }]
	renderIsoformDots(holder, { view: 'gene', gene: 'G1', isoforms }, data, opts)
	test.equal(getRows(holder)[0].querySelectorAll('circle').length, 0, 'should draw no dot')
	test.notOk(holder.text().includes('NaN'), 'should have no invalid number in the key')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderIsoformDots: a picked isoform below the edge of the table', test => {
	const holder = getHolder()
	const isoforms = Array.from({ length: 40 }, (_, i) => ({
		isoform: i == 30 ? 'ENST_B' : `ENST_${i}`,
		...{ share1: 0.025, share2: 0.025, median1: 40 - i, median2: 40 - i }
	}))
	// the sjpp_show_scrollbar stylesheet that makes the table scroll is not loaded in the test page
	const style = holder.append('style').text('.sjpp_show_scrollbar { overflow: auto }')
	renderIsoformDots(holder, { view: 'gene', gene: 'G1', isoforms }, data, { ...opts, maxHeight: '200px' })
	const tr = getRows(holder)[30]
	const [row, view] = [tr, tr.closest('table').parentElement].map(n => n.getBoundingClientRect())
	test.ok(row.top >= view.top && row.bottom <= view.bottom, 'should scroll the table to the picked isoform')
	style.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})
