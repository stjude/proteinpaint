import tape from 'tape'
import { select } from 'd3-selection'
import { DNA_METHYLATION, GENE_EXPRESSION, ISOFORM_EXPRESSION } from '#types'
import { DiffAnalysisView } from '../DiffAnalysisView'

/*
Tests:
	- the tabs show only when there is more than the volcano to switch to
	- showTabs() hides them, such as for a volcano that failed
*/

function getView(config: any, termdbConfig: any = {}) {
	const tabsDiv: any = select(document.body).append('div')
	const view = new DiffAnalysisView(
		{ vocabApi: { termdbConfig } } as any,
		{ id: 'a', childType: 'volcano', ...config },
		{ tabsDiv } as any
	)
	return { view, tabsDiv, isShown: () => tabsDiv.style('display') != 'none' }
}

tape('\n', test => {
	test.comment('-***- plots/diffAnalysis/view -***-')
	test.end()
})

tape('tabs', test => {
	const withSets = { queries: { geneSetCollection: 'H' } }
	const holders: any[] = []
	const isShown = (config: any, termdbConfig?: any) => {
		const v = getView(config, termdbConfig)
		holders.push(v.tabsDiv)
		return v.isShown()
	}
	test.notOk(
		isShown({ termType: GENE_EXPRESSION }, withSets),
		'should not show when the gene sets are beside the volcano'
	)
	test.ok(isShown({ termType: GENE_EXPRESSION }), 'should show for genes without a gene set collection')
	test.ok(
		isShown({ termType: GENE_EXPRESSION }, { ...withSets, unavailable: ['blitzgsea'] }),
		'should show when the gene sets beside the volcano cannot be computed, but another method can'
	)
	test.ok(
		isShown({ termType: DNA_METHYLATION }, withSets),
		'should show for methylation, which has no gene sets beside it'
	)
	test.notOk(isShown({ termType: ISOFORM_EXPRESSION }, withSets), 'should not show for isoforms, which are not ranked')
	test.ok(
		isShown({ termType: GENE_EXPRESSION, childType: 'gsea' }, withSets),
		'should show for a session that was saved on the tab of the enrichment'
	)
	if ((test as any)._ok) for (const h of holders) h.remove()
	test.end()
})

tape('showTabs()', test => {
	const methylation = getView({ termType: DNA_METHYLATION })
	methylation.view.showTabs(false)
	test.notOk(methylation.isShown(), 'should hide the tabs')
	methylation.view.showTabs(true)
	test.ok(methylation.isShown(), 'should show them again')
	const isoforms = getView({ termType: ISOFORM_EXPRESSION })
	isoforms.view.showTabs(true)
	test.notOk(isoforms.isShown(), 'should not show a single tab')
	if ((test as any)._ok) for (const v of [methylation, isoforms]) v.tabsDiv.remove()
	test.end()
})
