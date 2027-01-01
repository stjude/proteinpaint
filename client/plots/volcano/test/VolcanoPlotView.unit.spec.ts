import tape from 'tape'
import { select } from 'd3-selection'
import { VolcanoPlotView } from '../view/VolcanoPlotView'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import { Menu } from '#dom'
import type { VolcanoHost } from '../host'

/* Tests:
	- renderUserActions() by data type
	- getHostedActions(): the actions of the action bar, for the menu of a host
	- the marks of genes from the plots of a host
	- the marks of genes whose rows are not genes
*/

function getView(termType: string, queries: any = {}, host?: VolcanoHost) {
	const holder = select(document.body).append('div')
	const dom: any = { holder, actionsTip: { d: holder.append('div'), hide: () => {} } }
	const interactions: any = {
		id: 'test',
		app: { vocabApi: { termdbConfig: { queries }, vocab: {} }, getState: () => ({ plots: [] }) }
	}
	return new VolcanoPlotView(dom, interactions, termType, host)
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
		'should offer the starburst on a scan too, and not say "DM DMRs"'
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

tape('getHostedActions()', async test => {
	const view: any = getView(
		tt.GENE_EXPRESSION,
		{ rnaseqGeneCount: true },
		{ followers: {}, link: {}, setRun: () => {} }
	)
	const calls: any[] = []
	view.dom.actionsTip = new Menu({ testid: 'sjpp-test-actions' })
	view.interactions.launchGeneSetEdit = () => calls.push('highlight')
	view.interactions.launchDEGClustering = () => calls.push('clustering')
	view.settings = { method: 'wilcoxon' }
	view.viewData = {
		userActions: { noShow: new Set(['confounders']) },
		statsData: sigStats('genes', 5),
		numSignificantUp: 3,
		numSignificantDown: 2
	}
	const actions = view.getHostedActions()
	test.deepEqual(
		actions.map(a => [a.action, a.label]),
		[
			['highlight', 'Highlight genes'],
			['statistics', 'Statistics'],
			['pValueTable', 'Show p-value table'],
			['clustering', 'Hierarchical clustering of 5 DE genes']
		],
		'should have the actions of the bar, without the one that the run hides'
	)
	test.equal(view.getCaption(), '5 DE genes (3 up / 2 down)', 'should count the DE genes')
	const anchor = view.dom.holder.append('button').node()
	const isShown = () => view.dom.actionsTip.d.style('display') != 'none'
	await actions[3].open(anchor)
	test.notOk(isShown(), 'should open no menu for an action without one')
	await actions[0].open(anchor)
	test.ok(isShown(), 'should open the menu of an action that has one')
	test.deepEqual(calls, ['clustering', 'highlight'], 'should run the actions')
	view.viewData.statsData = sigStats('genes', 0)
	test.equal(view.getCaption(), undefined, 'should have no caption without a DE gene')
	view.dom.actionsTip.destroy()
	view.dom.holder.remove()

	const dm: any = getView(
		tt.DNA_METHYLATION,
		{ isoformExpressionCount: true, dnaMethylation: { regionAnalysis: 'cpg' } },
		{ followers: {}, link: {}, setRun: () => {} }
	)
	dm.settings = { elementType: DMR_SCAN_ELEMENT_TYPE }
	dm.viewData = { userActions: { noShow: new Set() }, statsData: sigStats('DMRs', 0), scan: {} }
	test.notOk(
		dm.getHostedActions().some(a => a.action == 'starburst'),
		'should not offer the starburst, which the host has beside the volcano'
	)
	dm.dom.holder.remove()
	test.end()
})

tape('marks of genes from the plots of a host', test => {
	const link: any = {}
	const view: any = getView(tt.GENE_EXPRESSION, {}, { followers: {}, link, setRun: () => {} })
	const holder = view.dom.holder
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
	view.linkGenes(link)
	link.volcano.pin('B')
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
	link.volcano.hover(['A', 'B', 'unknown'])
	test.deepEqual(marks('linked').x, [30, 80], 'should mark the genes that are hovered in the other plot')
	link.volcano.hover([])
	link.volcano.pin()
	test.deepEqual([marks('linked').x, marks('pinned').x], [[], []], 'should clear the marks')

	const cover = holder.select('#sjpp-volcano-cover').node()
	const { left, top } = cover.getBoundingClientRect()
	const click = () =>
		cover.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: left + 30, clientY: top + 50 }))
	click()
	const hovered: string[][] = []
	const picked: string[] = []
	link.scatter = { hover: (genes: string[]) => hovered.push(genes), pick: (gene: string) => picked.push(gene) }
	click()
	test.deepEqual(picked, ['A'], 'should give the clicked gene to the other plot, once it is shown')
	document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
	cover.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: left + 80, clientY: top + 50 }))
	test.deepEqual(hovered[hovered.length - 1], ['B'], 'should give the hovered gene to the other plot')

	view.dom.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('marks of genes whose rows are not genes', async test => {
	const link: any = {}
	const view: any = getView(tt.DNA_METHYLATION, {}, { followers: {}, link, setRun: () => {} })
	const holder = view.dom.holder
	view.dom.tip = new Menu()
	// the one dot of the volcano: the other rows come from the server
	const dot = {
		...{ promoter_id: 'chr1:1-2', gene_name: 'A, B', x: 40, y: 50, radius: 5, fold_change: 1 },
		...{ original_p_value: 0.1, adjusted_p_value: 0.2, color: 'red', highlighted: false, significant: true }
	}
	const requested: string[][] = []
	view.interactions.lookUpGenes = async (genes: string[]) => {
		requested.push(genes)
		const rows = [
			['chr1:1-2', 30, 45],
			['chr1:5-6', 50, 45],
			['chr2:1-2', 70, 45]
		]
		return { kind: 'genes', rows, genes: { A: [0, 1], B: [0], D: [2] } }
	}
	view.settings = { elementType: DMR_SCAN_ELEMENT_TYPE, pValueType: 'adjusted', defaultHighlightColor: '#ffa200' }
	view.viewData = {
		pointData: [dot],
		plotExtent: { dotRadiusPx: 5 },
		plotDim: { plot: { x: 10, y: 5, width: 120, height: 100 } },
		pValueLabel: 'adjusted p-value'
	}
	view.initDom()
	view.attachInteractions(view.viewData.plotDim)
	view.linkGenes(link)
	const marked = (genes: string[]) => {
		link.volcano.hover(genes)
		return holder
			.selectAll('[data-testid="sjpp-volcano-linked"] circle')
			.nodes()
			.map((c: any) => Number(c.getAttribute('cx')))
	}
	test.deepEqual(marked(['A']), [], 'should mark nothing before the rows of the genes are loaded')
	await link.volcano.loadGenes(['A', 'B', 'D', 'unknown'])
	test.deepEqual(requested, [['A', 'B', 'D', 'unknown']], 'should request the rows of the genes')
	test.deepEqual(marked(['A']), [40, 60], 'should mark every DMR of a gene, also one that is not a dot')
	test.deepEqual(marked(['A', 'B']), [40, 60], 'should mark a DMR of two of the genes once')
	test.deepEqual(
		link.volcano.getRowKeys(['A', 'D', 'unknown']),
		['chr1:1-2', 'chr1:5-6', 'chr2:1-2'],
		'should give the regions that highlight the DMRs of genes'
	)
	view.dom.tip.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})
