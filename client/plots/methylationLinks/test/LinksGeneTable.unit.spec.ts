import tape from 'tape'
import { select } from 'd3-selection'
import { LinksGeneTable, fileTimeStamp, signed } from '../LinksGeneTable'

/*
Tests:
	LinksGeneTable shows a gene per row as a button, and sorts a value by number
	LinksGeneTable adds the columns of a link to a feature, of two groups and of a shared region
	LinksGeneTable shows the samples of a subset, and says what its score is
	LinksGeneTable shows where the strongest region lies for the gene
	LinksGeneTable shows what a link's feature is, and the group of samples it differs in
	signed() gives a value its sign and two decimals
	fileTimeStamp() gives the local date and time to the second
*/

tape('\n', test => {
	test.comment('-***- plots/methylationLinks/LinksGeneTable -***-')
	test.end()
})

tape('LinksGeneTable shows a gene per row as a button, and sorts a value by number', test => {
	const holder = select(document.body).append('div')
	const link = (gene: string, score: number) => ({
		gene,
		score,
		chr: 'chr1',
		start: 99,
		stop: 2000,
		rho: -0.5,
		deltaBeta: score * 2,
		nCpg: 4
	})
	const genes = [
		// two links of A are of one region, as a region linked to two start sites of the gene
		{ gene: 'A', links: [link('A', 0.4123), link('A', 0.1), { ...link('A', 0.05), start: 5000, stop: 6000 }] },
		{ gene: 'B', links: [link('B', 0.2)] },
		{ gene: 'C', links: [link('C', -0.15)] }
	]
	const pressed: [number, string][] = []
	const table = new LinksGeneTable({
		holder,
		genes,
		linkedTo: 'gene expression',
		maxHeight: '300px',
		onGene: (geneIdx, button) => pressed.push([geneIdx, button.textContent || ''])
	})
	const buttons = () => [...holder.node()!.querySelectorAll('tbody button')] as HTMLButtonElement[]
	const cells = (rowIdx: number) =>
		[...holder.node()!.querySelectorAll('tbody tr')[rowIdx].querySelectorAll('td')].map(td => td.textContent)

	test.deepEqual(
		buttons().map(b => b.textContent),
		['A', 'B', 'C'],
		'should show each gene as a button, in the order given'
	)
	test.deepEqual(
		cells(0),
		['A', '+0.41', '−0.50', '+0.82', '2', 'chr1:100-2,000', ''],
		'should show the values of the strongest link, signed, the count of linked regions, and the region 1-based'
	)

	// as text, "−0.15" would sort after "+0.41"
	table.sortByColumn(1, true)
	test.deepEqual(
		buttons().map(b => b.textContent),
		['C', 'B', 'A'],
		'should sort the score by number, the one below 0 first when ascending'
	)
	buttons()[0].click()
	test.deepEqual(pressed, [[2, 'C']], 'should report the index of the gene as given, whatever the sort')

	table.setColumnFilter(1, '>0.3')
	test.deepEqual(
		buttons().map(b => b.textContent),
		['A'],
		'should filter the score as a number'
	)

	// the table is sorted and filtered here: the reset button brings back the rows as given
	const reset = holder.node()!.querySelector('[data-testid="sjpp-table-restore-button"]') as HTMLButtonElement
	test.equal(reset.style.visibility, 'visible', 'should show the reset button while the table is sorted or filtered')
	reset.focus()
	reset.click()
	test.deepEqual(
		buttons().map(b => b.textContent),
		['A', 'B', 'C'],
		'should give back every row, in the order given, on a reset'
	)
	test.equal(reset.style.visibility, 'hidden', 'should hide the reset button when nothing is sorted or filtered')
	test.equal(
		document.activeElement?.getAttribute('aria-label'),
		'Download the table',
		'should move the focus from the hidden reset button to the download button'
	)

	// a header's button has a tooltip of its own: the cell around it must not add a second one, nor be see-through
	const th = holder.node()!.querySelectorAll('thead th')[1] as HTMLElement
	test.notOk(th.hasAttribute('title'), 'should not have the tooltip of a column on its whole header cell')
	test.ok(
		th.querySelector('.sjpp-table-header-label')!.getAttribute('title'),
		'should have the tooltip of a column on its name'
	)
	test.equal(getComputedStyle(th).opacity, '1', 'should have an opaque header cell, so that its tooltip is opaque')

	const download = holder.node()!.querySelector('[aria-label="Download the table"]') as HTMLElement
	test.equal(download.tagName, 'BUTTON', 'should have the download icon in a button')
	test.ok(
		+getComputedStyle(download).zIndex > +getComputedStyle(holder.node()!.querySelector('thead')!).zIndex,
		'should have the download button over the header, which its tooltip opens onto'
	)
	test.ok(
		download.getBoundingClientRect().width < 40,
		'should have a download button of the size of its icon, not of the width of the table'
	)

	table.remove()
	test.equal(holder.node()!.childElementCount, 0, 'should leave nothing in the holder when removed')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('LinksGeneTable adds the columns of a link to a feature, of two groups and of a shared region', test => {
	const holder = select(document.body).append('div')
	const link = { chr: 'chr1', start: 99, stop: 2000, rho: -0.5, deltaBeta: 0.2, nCpg: 4, score: 0.1 }
	new LinksGeneTable({
		holder,
		genes: [
			{
				gene: 'A',
				links: [
					{
						...link,
						gene: 'A',
						feature: 'A start at chr1:500',
						methDiff: -0.1,
						featureDiff: 0.3,
						higherIn: 'second',
						otherGenes: ['C', 'D']
					}
				]
			},
			{ gene: 'B', links: [{ ...link, gene: 'B', feature: 'B start at chr1:900', methDiff: 0.02, featureDiff: 0.01 }] }
		],
		linkedTo: 'start-site usage',
		groups: ['D1', 'D2'],
		maxHeight: '300px',
		onGene: () => undefined
	})
	const text = (selector: string) => [...holder.node()!.querySelectorAll(selector)].map(e => e.textContent)
	test.deepEqual(
		text('thead .sjpp-table-header-label'),
		[
			'Gene',
			'Linked to',
			'Score',
			'Correlation',
			'Methylation difference',
			'Methylation, D2 minus D1',
			'Linked value, D2 minus D1',
			'Higher in',
			'Linked regions',
			'Strongest region',
			'On a regulatory element',
			'Region also linked to'
		],
		'should name the columns of the groups by the groups, the second minus the first'
	)
	test.deepEqual(
		text('tbody tr:first-child td').slice(0, 8),
		['A', 'A start at chr1:500', '+0.10', '−0.50', '+0.20', '−0.10', '+0.30', 'D2'],
		'should show what the link is to, the differences signed, and the group that is higher'
	)
	test.equal(text('tbody tr:nth-child(2) td')[7], '', 'should name no group for a link without such a difference')
	test.deepEqual(
		[text('tbody tr:first-child td').pop(), text('tbody tr:nth-child(2) td').pop()],
		['C, D', ''],
		"should list the other genes of a gene's strongest region, and nothing without any"
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('LinksGeneTable shows the samples of a subset, and says what its score is', test => {
	const holder = select(document.body).append('div')
	const link = { chr: 'chr1', start: 99, stop: 2000, rho: -0.2, deltaBeta: 0.1, nCpg: 4, score: 6.5 }
	new LinksGeneTable({
		holder,
		genes: [
			{
				gene: 'A',
				links: [{ ...link, gene: 'A', subsetSamples: 15, methDiff: -0.6, featureDiff: 1.1, higherIn: 'second' }]
			}
		],
		linkedTo: 'gene expression',
		groups: ['other samples', 'the subset'],
		scoreIs: 'How far the subset is',
		maxHeight: '300px',
		onGene: () => undefined
	})
	const labels = [...holder.node()!.querySelectorAll('thead .sjpp-table-header-label')] as HTMLElement[]
	test.deepEqual(
		labels.slice(1, 7).map(e => e.textContent),
		[
			'Score',
			'Correlation',
			'Methylation difference',
			'Samples in the subset',
			'Methylation, the subset minus other samples',
			'Linked value, the subset minus other samples'
		],
		'should add the count of samples, and name the differences by the subset and the other samples'
	)
	test.equal(labels[1].title, 'How far the subset is', 'should say what the score is, as given')
	test.deepEqual(
		[...holder.node()!.querySelectorAll('tbody td')].slice(1, 8).map(td => td.textContent),
		['+6.50', '−0.20', '+0.10', '15', '−0.60', '+1.10', 'the subset'],
		'should show the count as it is, the differences signed, and where the linked value is higher'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('LinksGeneTable shows where the strongest region lies for the gene', test => {
	const holder = select(document.body).append('div')
	const link = { chr: 'chr1', start: 99, stop: 2000, nCpg: 4 }
	new LinksGeneTable({
		holder,
		genes: [
			{ gene: 'A', links: [{ ...link, gene: 'A', rho: 0.7, deltaBeta: -0.5, score: 0.35, genePart: 'gene body' }] },
			{ gene: 'B', links: [{ ...link, gene: 'B', rho: -0.6, deltaBeta: 0.4, score: 0.24, genePart: 'promoter' }] },
			{ gene: 'C', links: [{ ...link, gene: 'C', rho: -0.5, deltaBeta: 0.2, score: 0.1 }] }
		],
		linkedTo: 'gene expression',
		maxHeight: '300px',
		onGene: () => undefined
	})
	const labels = [...holder.node()!.querySelectorAll('thead .sjpp-table-header-label')] as HTMLElement[]
	const col = labels.findIndex(e => e.textContent == 'Region is in')
	test.equal(col, 4, 'should add the column after the methylation difference')
	test.deepEqual(
		[...holder.node()!.querySelectorAll('tbody tr')].map(tr => tr.querySelectorAll('td')[col].textContent),
		['Gene body', 'Promoter', ''],
		'should show the gene part with a capital, and nothing for a link without one'
	)
	test.deepEqual(
		[...holder.node()!.querySelectorAll('tbody tr')].map(tr => tr.querySelectorAll('td')[2].textContent),
		['+0.70', '−0.60', '−0.50'],
		'should show the direction of a link as the sign of its correlation'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape("LinksGeneTable shows what a link's feature is, and the group of samples it differs in", test => {
	const holder = select(document.body).append('div')
	const link = { chr: 'chr1', start: 99, stop: 2000, nCpg: 4, rho: -0.6, deltaBeta: 0.4, score: 0.24 }
	const genes = [
		{ gene: 'A', links: [{ ...link, gene: 'A', feature: 'A start 1', featureClass: 'Same protein' }] },
		{
			gene: 'B',
			links: [
				{
					...link,
					gene: 'B',
					feature: 'B start 2',
					featureClass: 'Other protein start',
					differsIn: 'Subtype 2',
					differsInBy: 0.1
				}
			]
		},
		{ gene: 'C', links: [{ ...link, gene: 'C', feature: 'C start 1', differsIn: 'Subtype 1', differsInBy: -0.25 }] }
	]
	const table = new LinksGeneTable({
		holder,
		genes,
		linkedTo: 'start-site usage',
		featureClass: { label: 'Protein from the start site', tooltip: 'Against the main start site' },
		maxHeight: '300px',
		onGene: () => undefined
	})
	const labels = () => [...holder.node()!.querySelectorAll('thead .sjpp-table-header-label')] as HTMLElement[]
	const column = (label: string) => {
		const col = labels().findIndex(e => e.textContent == label)
		return [...holder.node()!.querySelectorAll('tbody tr')].map(tr => tr.querySelectorAll('td')[col]?.textContent)
	}
	test.deepEqual(
		column('Protein from the start site'),
		['Same protein', 'Other protein start', ''],
		'should show the class under the name that the scan gives the column, and nothing for a link without one'
	)
	test.equal(
		labels().find(e => e.textContent == 'Protein from the start site')?.title,
		'Against the main start site',
		'should explain the column as the scan does'
	)
	test.deepEqual(column('Differs most in'), ['', 'Subtype 2', 'Subtype 1'], 'should name the group of each link')
	test.deepEqual(column('Difference there'), ['', '+0.10', '−0.25'], 'should show the difference, signed')

	table.sortByColumn(
		labels().findIndex(e => e.textContent == 'Difference there'),
		true
	)
	test.equal(
		column('Difference there')
			.filter(v => v)
			.join(' '),
		'−0.25 +0.10',
		'should sort the difference by number'
	)

	holder.selectAll('*').remove()
	new LinksGeneTable({
		holder,
		genes: [{ gene: 'A', links: [{ ...link, gene: 'A' }] }],
		linkedTo: 'gene expression',
		maxHeight: '300px',
		onGene: () => undefined
	})
	test.notOk(
		labels().some(e => ['Differs most in', 'Difference there'].includes(e.textContent || '')),
		'should leave the columns out when no link has a group'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('signed() gives a value its sign and two decimals', test => {
	test.equal(signed(0.416), '+0.42', 'should give a plus to a value above 0')
	test.equal(signed(-0.1), '−0.10', 'should give a minus to a value below 0')
	test.equal(signed(-0.001), '0.00', 'should give no sign to a value that rounds to 0')
	test.end()
})

tape('fileTimeStamp() gives the local date and time to the second', test => {
	test.equal(
		fileTimeStamp(new Date(2026, 11, 4, 9, 5, 7)),
		'2026-12-04_09-05-07',
		'should give the date, then the time, each part with two digits'
	)
	test.match(fileTimeStamp(), /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d$/, 'should stamp the present time by default')
	test.end()
})
