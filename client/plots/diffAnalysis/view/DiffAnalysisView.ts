import type { MassAppApi } from '#mass/types/mass'
import { Tabs, type RenderedTab } from '#dom'
import type { DiffAnalysisDom, DiffAnalysisPlotConfig } from '../DiffAnalysisTypes'
import { findVolcanoHandler } from '../../volcano/handlers'
import { hasGeneSetBars } from '../../volcano/handlers/geneExpression'
import { GENE_EXPRESSION } from '#types'

export class DiffAnalysisView {
	app: MassAppApi
	config: DiffAnalysisPlotConfig
	dom: DiffAnalysisDom
	tabs: Tabs
	tabsData: RenderedTab[]
	getTabsOptions: any
	constructor(app: MassAppApi, config: DiffAnalysisPlotConfig, dom: DiffAnalysisDom) {
		this.app = app
		this.config = config
		this.dom = dom
		setRenderers(this)
		this.tabsData = this.getTabsOptions(this)
		this.tabs = new Tabs({ holder: this.dom.tabsDiv, tabs: this.tabsData })
		this.tabs.main()
		this.showTabs(true)
	}

	/** nothing is shown for one tab, as there is nothing to switch to */
	showTabs(show: boolean) {
		const isShown = show && this.tabsData.filter((tab: any) => tab.isVisible()).length > 1
		this.dom.tabsDiv.style('display', isShown ? 'inline-block' : 'none')
	}

	update(plotConfig) {
		const activeTabIndex = this.tabsData.findIndex(tab => tab.id == plotConfig.childType)
		this.tabs.update(activeTabIndex)
	}
}

function setRenderers(self) {
	self.getTabsOptions = self => {
		const tabs = [
			{
				active: self.config.childType === 'volcano',
				id: 'volcano',
				label: 'Volcano',
				isVisible: () => true,
				// isVisible: () => self.config.termType === TermTypes.GENE_EXPRESSION,
				getPlotConfig: () => {
					return {
						childType: 'volcano'
					}
				},
				callback: self.tabCallback
			},
			{
				active: self.config.childType === 'gsea',
				id: 'gsea',
				label: 'Gene Set Enrichment Analysis',
				/* GSEA ranks the analysis' rows as genes, so a data type whose rows are not genes, such as
				splicing clusters, offers none. One with no volcano handler has no analysis to rank,
				and is left to fail in the volcano, as it did before handlers. Hidden too when the server
				cannot run any GSEA method. */
				isVisible: () => {
					// of a session that was saved on this tab
					if (self.config.childType == 'gsea') return true
					// a gene volcano shows the enriched gene sets beside it instead
					if (self.config.termType == GENE_EXPRESSION && hasGeneSetBars(self.app.vocabApi?.termdbConfig)) return false
					const unavailable = self.app.vocabApi?.termdbConfig?.unavailable || []
					if (['blitzgsea', 'cerno'].every(m => unavailable.includes(m))) return false
					return findVolcanoHandler(self.config.termType)?.gsea ?? true
				},
				// isVisible: () => self.config.termType === TermTypes.GENE_EXPRESSION,
				getPlotConfig: () => {
					return {
						childType: 'gsea'
					}
				},
				callback: self.tabCallback
			}
		]
		return tabs
	}

	self.tabCallback = async (event, tab) => {
		/** When loading a mass session file, the callback for the
		 * tab will trigger before the plot component is initialized.
		 * check for the event before triggering an app.dispatch.*/
		if (!event || !tab || !tab.id) return
		const plotConfig = tab.getPlotConfig()
		await self.app.dispatch({
			type: 'plot_edit',
			id: self.config.id,
			config: plotConfig
		})
	}
}
