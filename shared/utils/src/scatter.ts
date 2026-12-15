/** The scatter renders both on the client and the server.
 * The consts and functions below are data processing and formatting utils used
 * in both contexts. */

export const xAxisOffSet = 80
export const yAxisOffSet = 30

export function getCoordinate(val: number, min: number | null, max: number | null) {
	if (min != null && val < min) return min
	if (max != null && val > max) return max
	return val
}

/** True for a sample that the regression curve and the correlation test of a chart are computed from: a cohort
 * sample that is drawn. That is a sample that is not a reference dot, and whose category is not hidden from the
 * color legend or the shape legend. */
export function isAnalyzedSample(sample: { isRef?: boolean; hidden?: { [legend: string]: any } }): boolean {
	return !sample.isRef && !sample.hidden?.category && !sample.hidden?.shape
}

/** Extra space prevents clipping data points on the scale (i.e. plot axis) */
export function calculatePadding(minScale: number | null, maxScale: number | null, min: number, max: number) {
	return minScale != null || maxScale != null ? 0 : (max - min) * 0.01
}
