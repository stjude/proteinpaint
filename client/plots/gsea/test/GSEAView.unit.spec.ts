import tape from 'tape'
import { select } from 'd3-selection'
import { sleep } from '../../../test/test.helpers.js'
import { GSEAViewModel } from '../viewModel/GSEAViewModel'
import { GSEAView, searchDelay } from '../view/GSEAView'
import { getMockGSEA } from './mockData'

/*
Tests:
	- search box should filter the rows of the results table by gene set name
	- search box should not match the genes of a row
	- a click on a row of a filtered and sorted table should select the gene set of that row
	- search string should stay when the table is rendered again
	- no search box over a table without rows
 */

/*************************
 reusable helper functions
**************************/

const genesets = {
	HALLMARK_APOPTOSIS: { geneset_size: 10, leading_edge: 'KRAS,TP53', fdr: 0.001, pval: 0.0001, nes: 2.1 },
	HALLMARK_KRAS_SIGNALING_UP: { geneset_size: 30, leading_edge: 'G1,G2', fdr: 0.002, pval: 0.0002, nes: -1.4 },
	HALLMARK_TNFA_SIGNALING_VIA_NFKB: { geneset_size: 20, leading_edge: 'G3', fdr: 0.003, pval: 0.0003, nes: 1.2 }
}

/** renders the view of a mock GSEA, with the gene sets above as the rows of its results table */
async function getView(data: any = genesets) {
	const holder = select(document.body).append('div').style('margin', '20px')
	const dispatched: any[] = []
	const gsea: any = getMockGSEA({ runEnrichment: async () => ({ data }) })
	gsea.id = 'gseaViewTest'
	gsea.dom = {
		actionsDiv: holder.append('div'),
		holder: holder.append('div'),
		detailsDiv: holder.append('div'),
		tableDiv: holder.append('div')
	}
	gsea.app.dispatch = async (action: any) => {
		dispatched.push(action)
	}
	gsea.viewModel = new GSEAViewModel(gsea)
	await gsea.viewModel.processData()
	const view = new GSEAView(gsea)
	view.initRender()
	view.update()
	// table is the div of the search box and the results table: the holder also has the table of the stats
	return { holder, table: gsea.dom.tableDiv, view, gsea, dispatched }
}

function getInput(div: any): HTMLInputElement {
	return div.select('input[data-testid="sjpp-gsea-table-search"]').node()
}

async function search(div: any, str: string) {
	const input = getInput(div)
	input.value = str
	input.dispatchEvent(new Event('input', { bubbles: true }))
	await sleep(searchDelay + 100)
}

/** the gene set names of the rows of the table, in the order shown. The first cell of a row is its
line number, the second has its radio button, and the third is the name */
function getNames(div: any): string[] {
	return div
		.selectAll('tbody tr')
		.nodes()
		.map((tr: any) => tr.querySelectorAll('td')[2].textContent)
}

function getStatus(div: any): string {
	return div.select('[data-testid="sjpp-gsea-table-search-status"]').text()
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/gsea/view/GSEAView -***-')
	test.end()
})

tape('search box should filter the rows of the results table by gene set name', async function (test) {
	test.timeoutAfter(5000)
	const { holder, table } = await getView()
	const allNames = Object.keys(genesets)

	test.ok(getInput(table), 'Should render a search box')
	test.equal(
		getInput(table).compareDocumentPosition(table.select('table').node()) & Node.DOCUMENT_POSITION_FOLLOWING,
		Node.DOCUMENT_POSITION_FOLLOWING,
		'Search box should be over the table'
	)
	test.deepEqual(getNames(table), allNames, 'Should show every gene set before a search')
	test.equal(getStatus(table), '', 'Should show no count before a search')

	await search(table, 'signaling')
	test.deepEqual(
		getNames(table),
		['HALLMARK_KRAS_SIGNALING_UP', 'HALLMARK_TNFA_SIGNALING_VIA_NFKB'],
		'Should show the gene sets with the string in the name, in any case'
	)
	test.equal(getStatus(table), '2 of 3 gene sets', 'Should show the count of the rows found')
	test.equal(table.selectAll('table').size(), 1, 'Should replace the table, not add one')

	await search(table, 'tnfa signaling')
	test.deepEqual(getNames(table), ['HALLMARK_TNFA_SIGNALING_VIA_NFKB'], 'Should require every word')

	await search(table, 'no such gene set')
	test.deepEqual(getNames(table), [], 'Should show no row when no name matches')
	test.equal(table.selectAll('thead th').size() > 0, true, 'Should still show the table header')
	test.equal(getStatus(table), 'No matching gene set', 'Should say that no gene set matches')

	await search(table, '')
	test.deepEqual(getNames(table), allNames, 'Should show every gene set after the search box is cleared')
	test.equal(getStatus(table), '', 'Should show no count after the search box is cleared')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('search box should not match the genes of a row', async function (test) {
	test.timeoutAfter(5000)
	const { holder, table } = await getView()

	await search(table, 'kras')
	test.deepEqual(
		getNames(table),
		['HALLMARK_KRAS_SIGNALING_UP'],
		'Should not show HALLMARK_APOPTOSIS, which has KRAS as a gene'
	)
	await search(table, 'tp53')
	test.deepEqual(getNames(table), [], 'Should show no row for a string that is only a gene of a row')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('a click on a row of a filtered and sorted table should select the gene set of that row', async function (test) {
	test.timeoutAfter(5000)
	const { holder, table, dispatched } = await getView()

	await search(table, 'signaling')
	table.selectAll('tbody tr').nodes()[1].click()
	test.equal(dispatched.length, 1, 'Should dispatch once on a click on a row')
	test.deepEqual(
		dispatched[0]?.config,
		{ gsea_params: { geneset_name: 'HALLMARK_TNFA_SIGNALING_VIA_NFKB' }, highlightGenes: ['G3'] },
		'Should select the gene set of the row clicked, and not the row at that position without the search'
	)

	// sort by gene set size, from the smallest: the order of the 2 rows found is then the reverse
	const sizeTh = table
		.selectAll('thead th')
		.nodes()
		.find((th: any) => th.textContent.startsWith('Gene Set Size'))
	sizeTh.querySelector('.sjpp-table-sort-button').click()
	test.deepEqual(
		getNames(table),
		['HALLMARK_TNFA_SIGNALING_VIA_NFKB', 'HALLMARK_KRAS_SIGNALING_UP'],
		'Should sort the rows found, and keep the search'
	)
	table.selectAll('tbody tr').nodes()[0].click()
	test.equal(
		dispatched[1]?.config.gsea_params.geneset_name,
		'HALLMARK_TNFA_SIGNALING_VIA_NFKB',
		'Should select the gene set of the row clicked after the table is sorted'
	)

	if (test['_ok']) holder.remove()
	test.end()
})

tape('search string should stay when the table is rendered again', async function (test) {
	test.timeoutAfter(5000)
	const { holder, table, view, gsea } = await getView()

	await search(table, 'signaling')
	// as after a click on a row: the gene set is selected and the plot is updated
	gsea.state.config.gsea_params.geneset_name = 'HALLMARK_TNFA_SIGNALING_VIA_NFKB'
	view.update()

	test.equal(table.selectAll('input[data-testid="sjpp-gsea-table-search"]').size(), 1, 'Should render one search box')
	test.equal(getInput(table).value, 'signaling', 'Search box should keep the string')
	test.deepEqual(
		getNames(table),
		['HALLMARK_KRAS_SIGNALING_UP', 'HALLMARK_TNFA_SIGNALING_VIA_NFKB'],
		'Table should still show the rows found'
	)
	test.equal(getStatus(table), '2 of 3 gene sets', 'Should still show the count of the rows found')
	const checked = table.selectAll('tbody input:checked').nodes()
	test.equal(checked.length, 1, 'Should select one row')
	test.equal(
		checked[0]?.closest('tr').querySelectorAll('td')[2].textContent,
		'HALLMARK_TNFA_SIGNALING_VIA_NFKB',
		'Should select the row of the selected gene set, at its position in the rows found'
	)

	await search(table, 'apoptosis')
	test.equal(
		table.selectAll('tbody input:checked').size(),
		0,
		'Should select no row when the selected gene set is not in the rows found'
	)

	if (test['_ok']) holder.remove()
	test.end()
})

tape('no search box over a table without rows', async function (test) {
	test.timeoutAfter(5000)
	const { holder, table } = await getView({})

	test.equal(table.selectAll('table').size(), 1, 'Should render the table')
	test.equal(getNames(table).length, 0, 'Table should have no rows')
	test.equal(getInput(table), null, 'Should not render a search box')

	if (test['_ok']) holder.remove()
	test.end()
})
