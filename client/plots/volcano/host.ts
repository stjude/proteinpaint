import type { ComponentApi } from '#rx'
import type { GeneLink } from './geneLink'
import type { VolcanoAction } from './handlers'

/** The plot that shows a volcano among other plots of the same analysis, such as ../volcanoPanels. It has the options of the
 * volcano in a menu of its own, so the volcano renders neither its controls nor its action bar. */
export type VolcanoHost = {
	/** The other plots, which rx updates once the volcano has: they are of its run. Read on each update, so the host may
	 * add them after it makes the volcano */
	followers: { [name: string]: ComponentApi }
	link: GeneLink
	/** called when the volcano is drawn, or with undefined when its analysis failed */
	setRun: (run?: VolcanoRun) => void
}

/** The analysis that a volcano shows */
export type VolcanoRun = {
	/** names it for the server, which reads its rows from the cache. A precomputed analysis has none, nor the next two */
	cacheId?: string
	/** the request, to run it again when it is no longer cached */
	daRequest?: any
	/** control, case */
	sampleSizes?: [number, number]
	/** in the svg of the volcano, to draw another plot at the same height */
	plotArea: { y: number; height: number }
	/** the track file of the DMRs of a scan */
	dmrFile?: string
	/** the number of significant rows, when there is any */
	caption?: string
	/** every significant gene by its direction, when the browser has all rows of the analysis */
	significantGenes?: SignificantGenes
	actions: HostedAction[]
	/** opens the menu of the downloads, under the anchor */
	download: (anchor: HTMLElement) => void
}

export type SignificantGenes = { up: string[]; down: string[] }

/** An action of the volcano, for the menu of its host */
export type HostedAction = {
	action: VolcanoAction
	label: string
	/** anchor: what a menu of the action opens under */
	open: (anchor: HTMLElement) => void | Promise<void>
}
