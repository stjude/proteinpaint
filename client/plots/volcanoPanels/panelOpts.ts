import type { AppApi } from '#rx'
import type { MenuItem, PlotPanel } from '../plotPanel/PlotPanel'
import type { GeneLink } from '../volcano/geneLink'
import type { VolcanoRun } from '../volcano/host'

/** What the plots beside the volcano of VolcanoPanels.ts are made with */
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

/** In place of a plot whose first run is long: what it shows, and a button that starts it */
export function renderStart(holder: any, { text, label, testid }: StartOpts, onClick: () => unknown) {
	const div = holder.append('div').attr('data-testid', testid)
	div.style('padding', '20px 0').style('min-inline-size', '24em')
	div.append('div').style('margin-bottom', '10px').text(text)
	div.append('button').attr('type', 'button').text(label).on('click', onClick)
}

type StartOpts = { text: string; label: string; testid: string }
