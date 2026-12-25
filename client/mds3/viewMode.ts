/*
choices of tk.skewer.viewModes[], in a form that can be kept outside of the track, e.g. in the state of a genome browser
plot, and given to a new track
- tk.viewMode: id of the mode in use
- tk.axisRanges[]: the numeric modes with a fixed range of the Y axis. for the others the range is by data

********************** EXPORTED
getViewModeId()
getAxisRanges()
mayApplyViewModeChoices()
makeOccurrenceMode()
*/

type ViewMode = {
	type: string
	byAttribute?: string
	byInfo?: string
	label?: string
	isinteger?: boolean
	inuse?: boolean
	axisSetting?: { auto?: number; fixed?: { min: number; max: number } }
}

/** viewMode: id of the mode */
export type AxisRange = { viewMode: string; min: number; max: number }

/* undefined when the track has no view modes. for a track that is not initiated yet, it is the one that the track is to use */
export function getViewModeId(tk): string | undefined {
	if (!tk.skewer?.viewModes) return tk.viewMode
	const mode = tk.skewer.viewModes.find(n => n.inuse)
	return mode && idOf(mode)
}

/* also of the modes that are not in use. undefined and not initiated yet: same as getViewModeId() */
export function getAxisRanges(tk): AxisRange[] | undefined {
	if (!tk.skewer?.viewModes) return tk.axisRanges
	return tk.skewer.viewModes.flatMap((n: ViewMode) => {
		const fixed = n.axisSetting?.fixed
		return fixed ? [{ viewMode: idOf(n), min: fixed.min, max: fixed.max }] : []
	})
}

/* call when initiating the track. the defaults are kept for what is not given, or is not of this track */
export function mayApplyViewModeChoices(tk) {
	const ranges: AxisRange[] = tk.axisRanges || []
	const inuse = findMode(tk, tk.viewMode)
	if (inuse) for (const n of tk.skewer.viewModes) n.inuse = n == inuse
	for (const { viewMode, min, max } of ranges) {
		const mode = findMode(tk, viewMode)
		if (mode) mode.axisSetting = { fixed: { min, max } }
	}
	delete tk.viewMode
	delete tk.axisRanges
}

export function makeOccurrenceMode(): ViewMode {
	return { type: 'numeric', byAttribute: 'occurrence', label: 'Occurrence', isinteger: true }
}

function findMode(tk, id?: string): ViewMode | undefined {
	const modes: ViewMode[] = tk.skewer.viewModes
	const mode = modes.find(n => idOf(n) == id)
	if (mode) return mode
	// this mode is otherwise only added on getting data with occurrence, which is after initiating the track
	const occurrence = makeOccurrenceMode()
	if (id != idOf(occurrence)) return
	modes.push(occurrence)
	return occurrence
}

function idOf(n: ViewMode): string {
	if (n.type != 'numeric') return n.type
	return n.byAttribute ? `numeric.byAttribute.${n.byAttribute}` : `numeric.byInfo.${n.byInfo}`
}
