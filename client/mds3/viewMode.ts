/*
which one of tk.skewer.viewModes[] is in use, as a string that can be kept outside of the track, e.g. in the state of a
genome browser plot, and given to a new track as tk.viewMode

********************** EXPORTED
getViewModeId()
mayUseViewMode()
makeOccurrenceMode()
*/

type ViewMode = {
	type: string
	byAttribute?: string
	byInfo?: string
	label?: string
	isinteger?: boolean
	inuse?: boolean
}

/* undefined when the track has no view modes. for a track that is not initiated yet, it is the one that the track is to use */
export function getViewModeId(tk): string | undefined {
	if (!tk.skewer?.viewModes) return tk.viewMode
	const mode = tk.skewer.viewModes.find(n => n.inuse)
	return mode && idOf(mode)
}

/* call when initiating the track. the default is kept when tk.viewMode is not set, or is not of this track */
export function mayUseViewMode(tk) {
	if (!tk.viewMode) return
	const modes: ViewMode[] = tk.skewer.viewModes
	// this mode is otherwise only added on getting data with occurrence, which is after initiating the track
	const occurrence = makeOccurrenceMode()
	if (tk.viewMode == idOf(occurrence) && !modes.some(n => idOf(n) == tk.viewMode)) modes.push(occurrence)

	const mode = modes.find(n => idOf(n) == tk.viewMode)
	delete tk.viewMode
	if (!mode) return
	for (const n of modes) n.inuse = n == mode
}

export function makeOccurrenceMode(): ViewMode {
	return { type: 'numeric', byAttribute: 'occurrence', label: 'Occurrence', isinteger: true }
}

function idOf(n: ViewMode): string {
	if (n.type != 'numeric') return n.type
	return n.byAttribute ? `numeric.byAttribute.${n.byAttribute}` : `numeric.byInfo.${n.byInfo}`
}
