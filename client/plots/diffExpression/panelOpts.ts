import type { AppApi } from '#rx'
import type { MenuItem, PlotPanel } from '../plotPanel/PlotPanel'
import type { GeneLink } from '../volcano/geneLink'
import type { VolcanoRun } from '../volcano/host'

/** What the plots beside the volcano of DiffExpression.ts are made with */
export type PanelOpts = {
	panel: PlotPanel
	link: GeneLink
	/** the analysis that the volcano shows. None before the first, and after one that failed */
	getRun: () => VolcanoRun | undefined
}

/** first in the menu of each panel */
export function getDownloadItem(onClick: (anchor: HTMLElement) => unknown): MenuItem {
	return { kind: 'action', icon: 'download', label: 'Download', onClick }
}

/** Sets some settings of one of the plots, which share the plot config. key: of the plot, in settings */
export function editSettings(plot: { app: AppApi; id: string }, key: string, settings: { [key: string]: any }) {
	return plot.app.dispatch({ type: 'plot_edit', id: plot.id, config: { settings: { [key]: settings } } })
}
