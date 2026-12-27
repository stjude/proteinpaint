import tape from 'tape'
import { select } from 'd3-selection'
import { VolcanoPlotView } from '../view/VolcanoPlotView'
import { getVolcanoHandler } from '../handlers'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import { Menu } from '#dom'

/* Tests:
	- renderUserActions() by data type
	- the marks of genes from the plot beside the volcano
*/

function getView(termType: string, queries: any = {}) {
	const holder = select(document.body).append('div')
	const dom: any = { holder, actionsTip: { d: holder.append('div'), hide: () => {} } }
	const interactions: any = {
		id: 'test',
		app: { vocabApi: { termdbConfig: { queries }, vocab: {} }, getState: () => ({ plots: [] }) },
		getEmbeddedSettings: () => undefined
	}
	return new VolcanoPlotView(dom, interactions, termType)
}

/** the action bar in order: a button by its text, the caption of the significant count as {caption} */
function renderActions(view: VolcanoPlotView, settings: any, viewData: any) {
	view.settings = settings
	view.viewData = Object.assign(
		{ userActions: { noShow: new Set() }, numSignificantUp: 0, numSignificantDown: 0, xOffset: 0, centered: false },
		viewData
	)
	view.renderUserActions()
	const items = [...view.volcanoDom.actions.node()!.childNodes].map((n: any) =>
		n.tagName == 'BUTTON' ? n.textContent : { caption: n.textContent }
	)
	view.dom.holder.remove()
	return items
}

/** the stats row that the caption reads its count and noun from */
function sigStats(noun: string, n: number) {
	return [{ label: `Number of significant ${noun}`, value: n }]
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/volcano/view/VolcanoPlotView -***-')
	test.end()
})

tape('renderUserActions(): gene expression', test => {
	const queries = { rnaseqGeneCount: true }
	test.deepEqual(
		renderActions(
			getView(tt.GENE_EXPRESSION, queries),
			{ method: 'edgeR' },
			{ statsData: sigStats('genes', 5), numSignificantUp: 3, numSignificantDown: 2 }
		),
		[
			'Confounding factors',
			'Highlight genes',
			'Statistics',
			{ caption: '5 DE genes (3 up / 2 down):' },
			'Show p-value table',
			'Hierarchical clustering of 5 DE genes'
		],
		'should offer every expression action, and caption the DE genes up and down'
	)
	test.deepEqual(
		renderActions(
			getView(tt.GENE_EXPRESSION, queries),
			{ method: 'wilcoxon', showPValueTable: true },
			{ statsData: sigStats('genes', 2), userActions: { noShow: new Set(['confounders']) } }
		),
		['Highlight genes', 'Statistics', { caption: '2 DE genes:' }, 'Hide p-value table'],
		'should leave out a hidden action, the split of no direction, and clustering under 3 genes'
	)
	test.deepEqual(
		renderActions(getView(tt.GENE_EXPRESSION, queries), { method: 'edgeR' }, { statsData: sigStats('genes', 0) }),
		['Confounding factors', 'Highlight genes', 'Statistics'],
		'should leave out the caption and the table button with no significant gene'
	)
	test.end()
})

tape('renderUserActions(): gene against isoform', test => {
	const sums = { rnaseqGeneCount: true, isoformExpressionCount: { sumsToGeneCounts: true } }
	const offers = (termType: string, queries: any, noShow: string[] = []) =>
		renderActions(
			getView(termType, queries),
			{ method: 'edgeR' },
			{ statsData: sigStats('genes', 0), userActions: { noShow: new Set(noShow) } }
		).includes('Gene vs isoform')
	test.ok(offers(tt.GENE_EXPRESSION, sums), 'should be offered in a gene volcano')
	test.notOk(
		offers(tt.ISOFORM_EXPRESSION, sums),
		'should not be offered in an isoform volcano, whose rows are not genes'
	)
	test.notOk(
		offers(tt.GENE_EXPRESSION, { rnaseqGeneCount: true, isoformExpressionCount: true }),
		'should not be offered when the gene counts are not declared to be sums of the isoform counts'
	)
	test.notOk(offers(tt.GENE_EXPRESSION, sums, ['geneIsoform']), 'should not be offered when the run hides it')
	test.notOk(offers(tt.JUNCTION, sums), 'should not be offered for another data type')

	const hidden = (tw: any) =>
		getVolcanoHandler(tt.GENE_EXPRESSION).getHiddenActions!({ settings: { method: 'limma' }, config: { tw } })
	test.deepEqual(hidden({ pseudobulk: { assay: 'a' } }), ['geneIsoform'], 'a pseudobulk run should hide it')
	test.deepEqual(hidden({}), [], 'a bulk run should not hide it')
	test.end()
})

tape('renderUserActions(): enriched gene sets', test => {
	const offered = (termType: string, queries: any, unavailable: string[] = [], open = true) => {
		const view: any = getView(termType, queries)
		view.interactions.app.vocabApi.termdbConfig.unavailable = unavailable
		view.interactions.getEmbeddedSettings = (plot: string) => (plot == 'geneSetBars' ? { open } : undefined)
		return renderActions(view, { method: 'edgeR' }, { statsData: sigStats('genes', 0) }).find(
			b => typeof b == 'string' && /enriched gene sets/i.test(b)
		)
	}
	const queries = { rnaseqGeneCount: true, geneSetCollection: 'H: hallmark gene sets' }
	test.equal(offered(tt.GENE_EXPRESSION, queries), 'Hide enriched gene sets', 'should be offered in a gene volcano')
	test.equal(offered(tt.GENE_EXPRESSION, queries, [], false), 'Enriched gene sets', 'should show them once hidden')
	test.notOk(offered(tt.GENE_EXPRESSION, { rnaseqGeneCount: true }), 'should not be offered without a collection')
	test.notOk(offered(tt.GENE_EXPRESSION, queries, ['blitzgsea']), 'should not be offered when it cannot be run')
	test.notOk(offered(tt.ISOFORM_EXPRESSION, queries), 'should not be offered in an isoform volcano')
	test.end()
})

tape('renderUserActions(): dna methylation', test => {
	const isoformQueries = { isoformExpressionCount: true, dnaMethylation: { regionAnalysis: 'cpg' } }
	test.deepEqual(
		renderActions(
			getView(tt.DNA_METHYLATION, isoformQueries),
			{ elementType: 'promoter' },
			{
				statsData: sigStats('promoters', 7),
				numSignificantUp: 4,
				numSignificantDown: 3,
				centered: true,
				xOffset: 0.0123
			}
		),
		[
			'Confounding factors',
			'Highlight genes',
			'Statistics',
			'Isoform starburst plot',
			{ caption: '7 DM promoters (4 hyper / 3 hypo), centered on median Δβ +0.012:' },
			'Show p-value table'
		],
		'should caption the DM elements hyper and hypo, and offer the isoform starburst with transcript counts'
	)
	test.deepEqual(
		renderActions(
			getView(tt.DNA_METHYLATION, { rnaseqGeneCount: true, dnaMethylation: { regionAnalysis: 'cpg' } }),
			{ elementType: 'promoter' },
			{ statsData: sigStats('promoters', 1) }
		),
		['Confounding factors', 'Highlight genes', 'Statistics', { caption: '1 DM promoters:' }, 'Show p-value table'],
		'should not offer the starburst with gene counts only: there is no gene-level starburst'
	)
	test.deepEqual(
		renderActions(
			getView(tt.DNA_METHYLATION, isoformQueries),
			{ elementType: DMR_SCAN_ELEMENT_TYPE },
			{
				statsData: sigStats('DMRs', 9),
				numSignificantUp: 9,
				scan: { cacheId: 'c1' },
				userActions: { noShow: new Set(['confounders']) }
			}
		),
		[
			'Highlight genes',
			'Statistics',
			'Isoform starburst plot',
			{ caption: '9 DMRs (9 hyper / 0 hypo):' },
			'Show p-value table'
		],
		'should offer the starburst on a scan too, which opens it beside the volcano, and not say "DM DMRs"'
	)
	test.end()
})

tape('renderUserActions(): splicing, single-cell cell type and proteome', test => {
	test.deepEqual(
		renderActions(getView(tt.JUNCTION), {}, { statsData: sigStats('clusters', 4) }),
		['Confounding factors', { caption: '4 significant clusters:' }, 'Show p-value table'],
		'should offer splicing the confounders and the p-value table'
	)
	test.deepEqual(
		renderActions(
			getView(tt.SINGLECELL_CELLTYPE),
			{},
			{ statsData: sigStats('genes', 3), numSignificantUp: 2, numSignificantDown: 1 }
		),
		['Highlight genes', 'Statistics', { caption: '3 significant genes (2 up / 1 down):' }, 'Show p-value table'],
		'should offer a cell type the highlight, statistics and table, but not clustering'
	)
	test.deepEqual(
		renderActions(
			getView(tt.PROTEOME_DAP),
			{},
			{ statsData: sigStats('proteins', 2), numSignificantUp: 1, numSignificantDown: 1 }
		),
		[{ caption: '2 significant proteins (1 up / 1 down):' }],
		'should offer a proteome no action'
	)
	test.end()
})

tape('marks of genes from the plot beside the volcano', test => {
	const view: any = getView(tt.GENE_EXPRESSION)
	const holder = view.dom.holder
	const edits: any[] = []
	let scatter: any = { open: true, gene: 'B' }
	view.interactions.getEmbeddedSettings = () => scatter
	view.interactions.editEmbeddedSettings = (plot: string, s: any) => edits.push([plot, s])
	view.dom.tip = new Menu()
	const dot = (gene_name: string, x: number) => ({
		...{ gene_name, x, y: 50, radius: 5, fold_change: 1, original_p_value: 0.1, adjusted_p_value: 0.2 },
		...{ pixel_x: x, pixel_y: 50, color: 'red', highlighted: false, significant: false }
	})
	view.settings = { method: 'wilcoxon', pValueType: 'adjusted', defaultHighlightColor: '#ffa200', maxTooltipGenes: 5 }
	view.viewData = {
		pointData: [dot('A', 30)],
		imagePoints: [dot('B', 80)],
		plotExtent: { dotRadiusPx: 5 },
		plotDim: { plot: { x: 0, y: 0, width: 120, height: 100 } },
		pValueLabel: 'adjusted p-value'
	}
	view.initDom()
	view.attachInteractions(view.viewData.plotDim)
	view.linkGenes()
	const marks = (name: string) => {
		const g = holder.select(`[data-testid="sjpp-volcano-${name}"]`)
		return {
			x: g
				.selectAll('circle')
				.nodes()
				.map((c: any) => Number(c.getAttribute('cx'))),
			text: g.text()
		}
	}
	test.deepEqual(
		marks('pinned'),
		{ x: [80], text: 'B' },
		'should ring the pinned gene, also one that is not significant'
	)
	view.geneLink.volcano.hover(['A', 'B', 'unknown'])
	test.deepEqual(marks('linked').x, [30, 80], 'should mark the genes that are hovered in the other plot')
	view.geneLink.volcano.hover([])
	view.geneLink.volcano.pin()
	test.deepEqual([marks('linked').x, marks('pinned').x], [[], []], 'should clear the marks')

	const cover = holder.select('#sjpp-volcano-cover').node()
	const { left, top } = cover.getBoundingClientRect()
	const click = () =>
		cover.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: left + 30, clientY: top + 50 }))
	click()
	test.deepEqual(edits, [], 'should pin no gene while the other plot is not shown')
	const hovered: string[][] = []
	view.geneLink.scatter = { hover: (genes: string[]) => hovered.push(genes) }
	click()
	test.deepEqual(edits, [['geneIsoformScatter', { gene: 'A', isoform: '' }]], 'should pin the clicked gene')
	document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
	cover.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: left + 80, clientY: top + 50 }))
	test.deepEqual(hovered[hovered.length - 1], ['B'], 'should give the hovered gene to the other plot')

	scatter = { open: false, gene: 'B' }
	view.initDom()
	view.linkGenes()
	test.deepEqual(marks('pinned').x, [], 'should ring no gene when the other plot is closed')
	view.dom.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})
