import tape from 'tape'
import { select } from 'd3-selection'
import { getOwnAxisLabel, getOwnAxisTicks, renderSelectedRows } from '../sampleView.outliers.ts'

/*
Tests:
	renderSelectedRows(): a ranked gene, a gene of low value, and a gene that is not in the data
	renderSelectedRows(): the button of a row removes the gene by the name selected
	renderSelectedRows(): the axis of values over the box of a gene
	renderSelectedRows(): the axis of a gene with values below 0
	getOwnAxisTicks(): round values with room on the log scale, else linear ticks
	getOwnAxisTicks(): a range of values below 0
	getOwnAxisLabel()
*/

const box = { min: 0, w1: 1, p25: 4, p50: 8, p75: 16, w2: 40, max: 90 }
const response = {
	reference: { id: 'all', label: 'All samples', n: 99 },
	references: [{ id: 'all', label: 'All samples', n: 99 }],
	high: [],
	low: [],
	total: 12345,
	unit: 'FPKM',
	selected: [
		// selected in lower case, named as in the data
		{ query: 'tp53', row: { name: 'TP53', value: 60.5, z: 1.234, box }, rank: 1234 },
		{
			query: 'MYOD1',
			row: { name: 'MYOD1', value: 0.2, z: -0.1 },
			unranked: 'below 5 FPKM in the sample and the group'
		},
		{ query: 'NOSUCHGENE', unranked: 'not in the data' }
	]
}

function getHolder() {
	return select('body').append('div').style('margin', '20px')
}

/** the text of each cell of the rows under the header */
function getCells(holder: any): string[][] {
	return [...holder.selectAll('tr').nodes()]
		.slice(1)
		.map((tr: any) => [...tr.querySelectorAll('td')].map((td: any) => td.textContent))
}

tape('\n', test => {
	test.comment('-***- plots/sampleView/sampleView.outliers -***-')
	test.end()
})

tape('renderSelectedRows(): a ranked gene, a gene of low value, and a gene that is not in the data', test => {
	const holder = getHolder()
	renderSelectedRows(holder, response, 'geneExpression', () => {})
	const header = [...holder.selectAll('th').nodes()].map((th: any) => th.textContent)
	test.deepEqual(
		header.slice(0, 5),
		['Gene', 'FPKM', 'z-score', 'Rank by z-score, highest first', 'FPKM vs group'],
		'Should name the columns with the unit of the values.'
	)
	const rows = getCells(holder)
	test.deepEqual(
		rows[0].slice(0, 4),
		['TP53', '60.50', '1.23', `${(1234).toLocaleString()} of ${(12345).toLocaleString()}`],
		'Should show a ranked gene by its name in the data, with its value, z-score and rank of all ranked genes.'
	)
	test.equal(
		holder.selectAll('tr:nth-child(2) [data-testid="sjpp-sampleview-outliers-sample"]').size(),
		1,
		"Should show the sample's value on the box of the group."
	)
	test.deepEqual(
		rows[1].slice(0, 5),
		['MYOD1', '0.20', '-0.10', 'Not ranked: below 5 FPKM in the sample and the group', 'Distribution unavailable'],
		'Should show the value of a gene that is not ranked and why, and that it has no box.'
	)
	test.deepEqual(
		rows[2].slice(0, 2),
		['NOSUCHGENE', 'Not ranked: not in the data'],
		'Should show a gene that is not in the data by the name selected.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSelectedRows(): the button of a row removes the gene by the name selected', test => {
	const holder = getHolder()
	const removed: string[] = []
	renderSelectedRows(holder, response, 'geneExpression', gene => removed.push(gene))
	const buttons = holder.selectAll('button').nodes() as HTMLButtonElement[]
	test.equal(buttons.length, 3, 'Should give each row a button.')
	test.equal(buttons[0].getAttribute('aria-label'), 'Remove tp53', 'Should label a button with its gene.')
	buttons[0].click()
	buttons[2].click()
	test.deepEqual(removed, ['tp53', 'NOSUCHGENE'], 'Should call back with the name selected of the row clicked.')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSelectedRows(): the axis of values over the box of a gene', test => {
	const holder = getHolder()
	renderSelectedRows(holder, response, 'geneExpression', () => {})
	const axes = holder.selectAll('[data-testid="sjpp-sampleview-outliers-ownaxis"]').nodes() as SVGElement[]
	test.equal(axes.length, 1, 'Should give an axis to the gene with a box, and none to a gene without one.')
	const boxCell = axes[0].parentNode as HTMLElement
	test.equal(
		axes[0].nextElementSibling,
		boxCell.querySelector('[data-testid="sjpp-sampleview-outliers-sample"]')?.closest('svg'),
		'Should show the axis over the box.'
	)
	const ticks = [...axes[0].querySelectorAll('.tick')] as SVGGElement[]
	test.deepEqual(
		ticks.map(t => t.textContent),
		['0', '1', '10', '50'],
		'Should label the axis with values of the unit of the file, from the least to the greatest of the box.'
	)
	// the sample's value of 60.5 is between the ticks of 50 and the end of the axis at 90, the greatest of the group
	const left = (e: Element) => e.getBoundingClientRect().left
	const sample = boxCell.querySelector('[data-testid="sjpp-sampleview-outliers-sample"]') as SVGLineElement
	test.ok(
		left(sample) > left(ticks[3].querySelector('line')!) && left(sample) < axes[0].getBoundingClientRect().right,
		"Should place the ticks on the scale of the box, the sample's value after the last tick below it."
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSelectedRows(): the axis of a gene with values below 0', test => {
	const holder = getHolder()
	// a file with values below 0: on log2(value+1), 0 is halfway from -0.5 to 1
	const row = {
		name: 'G1',
		value: 0.2,
		z: 0.5,
		box: { min: -0.5, w1: -0.5, p25: -0.2, p50: 0, p75: 0.4, w2: 1, max: 1 }
	}
	renderSelectedRows(holder, { ...response, selected: [{ query: 'G1', row, rank: 5 }] }, 'geneExpression', () => {})
	const axis = holder.select('[data-testid="sjpp-sampleview-outliers-ownaxis"]').node() as SVGElement
	const zero = [...axis.querySelectorAll('.tick')].find(t => t.textContent == '0')
	const left = (e: Element) => e.getBoundingClientRect().left
	// the median of the group is 0: its line is the last of the box svg but the sample's
	const boxLines = [...axis.nextElementSibling!.querySelectorAll('line')]
	const median = boxLines[boxLines.length - 2]
	test.ok(zero, 'Should have a tick at 0.')
	test.ok(
		zero && Math.abs(left(zero.querySelector('line')!) - left(median)) < 1.5,
		'Should place the tick of 0 where the box has 0, here its median.'
	)
	test.ok(
		zero && Math.abs(left(zero.querySelector('line')!) - (left(axis) + 90)) < 1.5,
		'Should place 0 at the middle of the axis, as on the scale of the box.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('getOwnAxisTicks(): round values with room on the log scale, else linear ticks', test => {
	// positions on a log2(value+1) axis of 176 px, as the box of a gene has
	const getX = (lo: number, hi: number) => (v: number) =>
		((Math.log2(v + 1) - Math.log2(lo + 1)) / (Math.log2(hi + 1) - Math.log2(lo + 1))) * 176
	test.deepEqual(
		getOwnAxisTicks(0, 45, getX(0, 45), 26),
		[0, 1, 5, 10, 20],
		'Should give 0 and the round values that are apart enough, in ascending order.'
	)
	test.deepEqual(
		getOwnAxisTicks(0, 45, getX(0, 45), 50),
		[0, 2, 10],
		'Should give fewer values when they need more room.'
	)
	test.deepEqual(
		getOwnAxisTicks(0, 0.66, getX(0, 0.66), 26),
		[0, 0.1, 0.2, 0.5],
		'Should give values below 1 to a gene of low values.'
	)
	test.deepEqual(
		getOwnAxisTicks(0, 52000, getX(0, 52000), 26),
		[0, 10, 100, 1000, 10000, 50000],
		'Should give the powers of 10 to a gene of a wide range.'
	)
	test.deepEqual(
		getOwnAxisTicks(11, 14, getX(11, 14), 26),
		[11, 12, 13, 14],
		'Should give linear ticks to a range without two round values.'
	)
	test.deepEqual(
		getOwnAxisTicks(3, 3, () => 88, 26),
		[3],
		'Should give its value to a gene of one value.'
	)
	test.end()
})

tape('getOwnAxisTicks(): a range of values below 0', test => {
	const getX = (lo: number, hi: number) => (v: number) =>
		((Math.log2(v + 1) - Math.log2(lo + 1)) / (Math.log2(hi + 1) - Math.log2(lo + 1))) * 176
	test.deepEqual(
		getOwnAxisTicks(-0.5, 0, getX(-0.5, 0), 26),
		[-0.4, -0.2, 0],
		'Should give linear ticks to a range from below 0 up to 0.'
	)
	test.deepEqual(
		getOwnAxisTicks(-0.6, -0.2, getX(-0.6, -0.2), 26),
		[-0.6, -0.5, -0.4, -0.3, -0.2],
		'Should give linear ticks to a range below 0.'
	)
	test.deepEqual(
		getOwnAxisTicks(-0.5, 1, getX(-0.5, 1), 26),
		[0, 0.5, 1],
		'Should give 0 and the round values above it to a range from below 0 to above it.'
	)
	test.end()
})

tape('getOwnAxisLabel()', test => {
	test.deepEqual(
		[0, 0.5, 20, 9000, 10000, 50000, 2000000].map(getOwnAxisLabel),
		['0', '0.5', '20', '9000', '10k', '50k', '2M'],
		'Should shorten a round value of 10000 or more.'
	)
	test.deepEqual(
		[10500, 10000.1, 10000.15, 10000.2].map(getOwnAxisLabel),
		['10500', '10000.1', '10000.15', '10000.2'],
		'Should give in full a value that is not a round thousand, so that close values have their own labels.'
	)
	test.end()
})
