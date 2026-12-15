import tape from 'tape'
import { select } from 'd3-selection'
import { renderQueriedRows } from '../sampleView.outliers.ts'

/*
Tests:
	renderQueriedRows(): a ranked gene, a gene of low value, and a gene that is not in the data
	renderQueriedRows(): the button of a row removes the gene by the name searched for
*/

const box = { min: 0, w1: 1, p25: 4, p50: 8, p75: 16, w2: 40, max: 90 }
const response = {
	reference: { id: 'all', label: 'All samples', n: 99 },
	references: [{ id: 'all', label: 'All samples', n: 99 }],
	high: [],
	low: [],
	total: 12345,
	unit: 'FPKM',
	queried: [
		// searched for in lower case, named as in the data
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

tape('renderQueriedRows(): a ranked gene, a gene of low value, and a gene that is not in the data', test => {
	const holder = getHolder()
	renderQueriedRows(holder, response, () => {})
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
		'Should show a gene that is not in the data by the name searched for.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderQueriedRows(): the button of a row removes the gene by the name searched for', test => {
	const holder = getHolder()
	const removed: string[] = []
	renderQueriedRows(holder, response, gene => removed.push(gene))
	const buttons = holder.selectAll('button').nodes() as HTMLButtonElement[]
	test.equal(buttons.length, 3, 'Should give each row a button.')
	test.equal(buttons[0].getAttribute('aria-label'), 'Remove tp53', 'Should label a button with its gene.')
	buttons[0].click()
	buttons[2].click()
	test.deepEqual(removed, ['tp53', 'NOSUCHGENE'], 'Should call back with the name searched for of the row clicked.')
	if (test['_ok']) holder.remove()
	test.end()
})
