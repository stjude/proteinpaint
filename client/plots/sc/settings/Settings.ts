import type { SCSample } from '../SCTypes'

export const GroupByOptions = ['sample', 'plot', 'none'] as const

export type Settings = {
	sc: SCSettings
	hierCluster: {
		unit: string
		yDendrogramHeight: number
		clusterSamples: boolean
	}
}

export type SCSettings = {
	columns: {
		/** Defined column name for 'sample' column*/
		sample: string
	}
	/** Active item chosen by the user */
	item: SCSample | undefined
	groupBy: (typeof GroupByOptions)[number]
	/** no sample table and no button to show it, for an app fixed to .item, e.g. in a sample view tile */
	hideItemTable?: boolean
	/** Whether the sample table is shown. False when it is folded, by the button above it or by selecting an item */
	itemTableOpen: boolean
}
