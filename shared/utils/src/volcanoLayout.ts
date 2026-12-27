import type { PlotExtent, SignificanceThresholds, VolcanoRenderRequest, VolcanoRow } from '#types'

/** Which rows of a volcano are significant and where each is drawn. Used by the server, which draws the image of a
 * volcano (server/src/renderVolcano.ts), and by the client, which draws one of all the rows of a run
 * (client/plots/volcano/view/drawVolcano.ts), so that a run looks the same from either. */

export type VolcanoLayoutRequest = {
	significanceThresholds: SignificanceThresholds
	xField?: VolcanoRenderRequest['xField']
	centerX?: boolean
	pixelWidth: number
	pixelHeight: number
	/** an integer of at least 1, see getDotRadiusPx() */
	radiusPx: number
}

export type VolcanoPoint = {
	/** the effect size on the x axis, less the median when centered */
	fc: number
	p: number
	/** -log10(p) */
	y: number
	significant: boolean
	/** in the image, whose origin is its top left corner */
	pixel_x: number
	pixel_y: number
}

export type VolcanoLayout = {
	/** in the order of the rows */
	points: VolcanoPoint[]
	/** indexes of the significant rows, by ascending p */
	significant: number[]
	plotExtent: PlotExtent
	totalSignificantUp: number
	totalSignificantDown: number
	xOffset: number
}

/** The dot radius as it is drawn: a whole number of pixels, of at least 1 so that a dot does not collapse. It sets both
 * the padding of the image and the size of a dot. */
export function getDotRadiusPx(dotRadius: number): number {
	return Math.max(1, Math.floor(dotRadius))
}

export function layoutVolcano(rows: VolcanoRow[], req: VolcanoLayoutRequest): VolcanoLayout {
	const { pField, pValueCutoff, foldChangeCutoff } = checkThresholds(req.significanceThresholds)

	// One pass: extract fc, p, find the smallest non-zero p so rows with p == 0
	// can be drawn at a finite height; see zeroY below.
	const points: VolcanoPoint[] = new Array(rows.length)
	let minNonZeroP = Infinity
	/* Which field is the x coordinate. Defaults to fold_change; differential methylation may ask for delta_beta
	instead. foldChangeCutoff is already in this field's units -- the client sends the cutoff that matches the axis. */
	const xField = req.xField ?? 'fold_change'
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i] as any
		const fc = row[xField]
		if (typeof fc !== 'number' || !Number.isFinite(fc)) throw new Error(`row ${i} ${xField} is not finite (${fc})`)
		const p = row[pField]
		if (typeof p !== 'number' || !Number.isFinite(p) || p < 0)
			throw new Error(`row ${i} ${pField} must be a finite value >= 0 (got ${p})`)
		if (p > 0 && p < minNonZeroP) minNonZeroP = p
		points[i] = { fc, p, y: 0, significant: false, pixel_x: 0, pixel_y: 0 }
	}
	if (!Number.isFinite(minNonZeroP)) minNonZeroP = 1e-300

	const xOffset = req.centerX ? centerOnMedian(points) : 0

	/* p = 0 (an underflow, e.g. DMRcate's region statistics) is as significant as a p can be, so it passes any p cutoff
	and is drawn at the top of the data: the smallest non-zero p's height, or the cutoff's when that is higher, so a dot
	called significant never sits under the cutoff it passed. The client places dots by the pixel_y returned here. */
	const zeroY = Math.max(-Math.log10(minNonZeroP), pValueCutoff)

	// Classify + compute y; track axis extents in the same pass.
	let xAbsMax = 0
	let yMaxData = 0
	const significant: number[] = []
	/* Split by direction, using the sign rule that colors the dots (fc == 0 falls in with 'down'), or the caption would
	contradict the picture. */
	let totalSignificantUp = 0
	for (const [i, pt] of points.entries()) {
		pt.y = pt.p <= 0 ? zeroY : -Math.log10(pt.p)
		pt.significant = (pt.p <= 0 || pt.y > pValueCutoff) && Math.abs(pt.fc) > foldChangeCutoff
		if (pt.significant) {
			significant.push(i)
			if (pt.fc > 0) totalSignificantUp++
		}
		if (Math.abs(pt.fc) > xAbsMax) xAbsMax = Math.abs(pt.fc)
		if (pt.y > yMaxData) yMaxData = pt.y
	}
	significant.sort((a, b) => points[a].p - points[b].p)

	const plotExtent = placePoints(points, xAbsMax, yMaxData, minNonZeroP, req)
	return {
		points,
		significant,
		plotExtent,
		totalSignificantUp,
		totalSignificantDown: significant.length - totalSignificantUp,
		xOffset
	}
}

/** The thresholds, checked, so that a value that is not a number does not quietly classify every row as not
 * significant, and another pValueType does not fall through to the original p-value. Both cutoffs are >= 0
 * (pValueCutoff is on the -log10 scale, foldChangeCutoff is a magnitude); neither has a meaningful upper bound. */
function checkThresholds(t: SignificanceThresholds) {
	if (t.pValueType !== 'adjusted' && t.pValueType !== 'original')
		throw new Error(`pValueType must be 'adjusted' or 'original' (got ${JSON.stringify(t.pValueType)})`)
	return {
		pField: t.pValueType === 'adjusted' ? ('adjusted_p_value' as const) : ('original_p_value' as const),
		pValueCutoff: finiteAtLeast(t.pValueCutoff, 0, 'pValueCutoff'),
		foldChangeCutoff: finiteAtLeast(t.foldChangeCutoff, 0, 'foldChangeCutoff')
	}
}

// `Number.isFinite` rejects non-numbers (string/undefined/NaN) without coercion
function finiteAtLeast(value: number, min: number, name: string): number {
	if (!Number.isFinite(value) || value < min) throw new Error(`${name} must be a finite number >= ${min}`)
	return value
}

/* Recentres x on the median effect size across ALL tested rows, so the origin is the typical row rather than zero, and
returns the median.

Why it matters for the direction counts: a contrast can carry a baseline offset affecting
every row -- on MMRF NSD2-high the median delta-beta over 202,499 distal enhancers is +0.0125,
not 0. Counting "up vs down" at a symmetric +/-cutoff around ZERO then asks a row with no
locus-specific effect to travel 0.0875 to be called up but 0.1125 to be called down, and with
200k tests that alone skews the ratio (9.3:1 raw vs 3.5:1 centred, on that contrast).

This is a sensitivity check, NOT a correction to leave on: if the shift is real biology (a
genuine genome-wide gain), centring subtracts the effect being measured. Hence a toggle that
reports both, rather than a silent adjustment.

The MEDIAN, not the mean, so a heavy tail on one side does not drag the origin toward it.
Only the plotted/classified value moves -- p-values are untouched, and the returned rows keep
their raw effect sizes, so the p-value table and its download stay the raw source of truth. */
function centerOnMedian(points: VolcanoPoint[]): number {
	if (!points.length) return 0
	const xs = points.map(pt => pt.fc).sort((a, b) => a - b)
	const m = xs.length
	const median = m % 2 ? xs[(m - 1) / 2] : (xs[m / 2 - 1] + xs[m / 2]) / 2
	if (median !== 0) for (const pt of points) pt.fc -= median
	return median
}

/** Sets pixel_x and pixel_y of each point, and returns the extent of the axes that they are on */
function placePoints(
	points: VolcanoPoint[],
	xAbsMax: number,
	yMaxData: number,
	minNonZeroPValue: number,
	{ pixelWidth, pixelHeight, radiusPx }: VolcanoLayoutRequest
): PlotExtent {
	// Unpadded axis extents — symmetric on x, raw data bounds on y. Fallback
	// to 1.0 when the data has zero spread to keep the scale valid.
	const xSpan = xAbsMax > 0 ? xAbsMax : 1
	const xMinUnpadded = -xSpan
	const xMaxUnpadded = xSpan
	const yMinUnpadded = 0
	const yMaxUnpadded = yMaxData > 0 ? yMaxData : 1

	// Pad the image by radiusPx on each side so dots at the data edges stay fully visible.
	const w = pixelWidth + 2 * radiusPx
	const h = pixelHeight + 2 * radiusPx

	// Convert pixel padding to data units against the unpadded pixel range so
	// the data/pixel ratio stays identical between padded and unpadded space.
	const xPadData = (radiusPx * (xMaxUnpadded - xMinUnpadded)) / pixelWidth
	const yPadData = (radiusPx * (yMaxUnpadded - yMinUnpadded)) / pixelHeight
	const xMin = xMinUnpadded - xPadData
	const xMax = xMaxUnpadded + xPadData
	const yMin = yMinUnpadded - yPadData
	const yMax = yMaxUnpadded + yPadData

	// The padded data domain maps to the whole image. It has no axis offset or margin: the svg of the client has those.
	for (const pt of points) {
		pt.pixel_x = ((pt.fc - xMin) / (xMax - xMin)) * w
		pt.pixel_y = h - ((pt.y - yMin) / (yMax - yMin)) * h
	}

	return {
		xMin,
		xMax,
		yMin,
		yMax,
		xMinUnpadded,
		xMaxUnpadded,
		yMinUnpadded,
		yMaxUnpadded,
		dotRadiusPx: radiusPx,
		pixelWidth: w,
		pixelHeight: h,
		plotLeft: 0,
		plotTop: 0,
		plotRight: w,
		plotBottom: h,
		minNonZeroPValue
	}
}

/** The part of a canvas context that drawVolcanoRings() uses, of the browser and of skia-canvas alike */
type RingContext = {
	strokeStyle: any
	lineWidth: number
	beginPath(): void
	moveTo(x: number, y: number): void
	arc(x: number, y: number, r: number, start: number, end: number): void
	stroke(): void
}

/* The time to stroke a path grows faster than its number of overlapping rings, to seconds in a browser for the tens of
thousands of a volcano, and a path per ring is slow for its number of calls */
const RINGS_PER_PATH = 200

/** Draws a ring for each of these points, in one color, some of them (RINGS_PER_PATH) at a time as one path. moveTo()
 * breaks the line that would join a ring to the start of the next. */
export function drawVolcanoRings(ctx: RingContext, points: Iterable<VolcanoPoint>, radiusPx: number, color: string) {
	ctx.strokeStyle = color
	ctx.lineWidth = 1
	let inPath = 0
	for (const { pixel_x, pixel_y } of points) {
		if (!inPath) ctx.beginPath()
		ctx.moveTo(pixel_x + radiusPx, pixel_y)
		ctx.arc(pixel_x, pixel_y, radiusPx, 0, Math.PI * 2)
		if (++inPath < RINGS_PER_PATH) continue
		ctx.stroke()
		inPath = 0
	}
	if (inPath) ctx.stroke()
}
