/** what a row or subtrack of a mds3 track stands for, as tk.mode, see sampleRows.ts */
export type TrackMode = 'byDatatype' | 'bySample'

export const defaultTrackMode: TrackMode = 'byDatatype'

/** whether the mds3 track of a dataset can have one row per sample. This needs no track, e.g. for a choice of the mode
 * before a track is made; canShowSampleRows() tells it of a track */
export function hasSampleRows(termdbConfig): boolean {
	const { displaySampleIds, variant2samples, queries } = termdbConfig || {}
	if (!displaySampleIds || !variant2samples) return false
	// the rows are of the variants in a region
	return [queries?.snvindel, queries?.cnv].every(q => !q || !!q.methods?.includes('coord'))
}
