import { Canvas } from 'skia-canvas'
import { scaleLinear } from 'd3-scale'
import { mayLog } from './helpers.ts'
import { formatElapsedTime, dt2lesion } from '#shared'
import { createConcurrencyLimiter } from './utils/concurrencyLimiter.ts'

/**
 * Rasterize a GRIN2 Manhattan PNG and return interactive points (rows that
 * passed the q-value threshold) with `pixel_x`/`pixel_y` in CSS space so the
 * client SVG overlay can line up rings on top of the PNG.
 *
 * This is the TypeScript replacement for `rust/src/manhattan_plot.rs`. The
 * algorithm mirrors that file step-for-step: cumulative chromosome map,
 * default log cutoff (mean of -log10 q below the hard cap, floored at 40),
 * dynamic y-cap via histogram walk, placement of zero-q rows at the cap,
 * alternating chromosome background bands, anti-aliased dots, and hi-DPR
 * oversampling. Output keys (`png` / `plot_data`) are preserved so the
 * client renderer in client/plots/manhattan/manhattan.ts is unchanged.
 *
 * Modelled on server/src/renderVolcano.ts — see that file for the rationale
 * of the concurrency gate and device-pixel cap.
 */

const MAX_PIXEL_DIM = 4000
const MAX_DOT_RADIUS = 20
// See renderVolcano.ts: hard-cap one-side device-pixel canvas to keep
// worst-case bitmap memory bounded (~256 MB at 8192² × 4 bytes).
const MAX_DEVICE_PIXELS_PER_SIDE = 8192

const renderLimiter = createConcurrencyLimiter({
	maxConcurrent: 5,
	maxQueued: 50,
	taskName: 'manhattan render'
})

function clampedInt(value: number, min: number, max: number, name: string): number {
	if (!Number.isFinite(value) || value < min || value > max)
		throw new Error(`${name} must be a finite number between ${min} and ${max}`)
	return Math.round(value)
}

function clampedFloat(value: number, min: number, max: number, name: string): number {
	if (!Number.isFinite(value) || value < min || value > max)
		throw new Error(`${name} must be a finite number between ${min} and ${max}`)
	return value
}

function finiteAtLeast(value: number, min: number, name: string): number {
	if (!Number.isFinite(value) || value < min) throw new Error(`${name} must be a finite number >= ${min}`)
	return value
}

// Default lesion-type colors, derived from the shared dt2lesion source of truth so every
// GRIN2 data type (mutation/loss/gain/fusion/sv/itd, and any future dt) is covered without a
// parallel hardcoded list here. Overridable per-request via `lesionTypeColors`.
export const DEFAULT_COLORS: Record<string, string> = Object.fromEntries(
	Object.values(dt2lesion).flatMap((d: any) => d.lesionTypes.map((lt: any) => [lt.lesionType, lt.color]))
)
const DEFAULT_FALLBACK_COLOR = '#888888'

// The lesion types to plot are discovered from the geneHits columns (`q.nsubj.<type>`), so
// whatever data types the run produced get rendered — no whitelist to keep in sync with dt2lesion.
function collectLesionTypes(geneHits: Array<Record<string, any>>): string[] {
	const types = new Set<string>()
	for (const row of geneHits) {
		for (const key in row) {
			if (key.startsWith('q.nsubj.')) types.add(key.slice('q.nsubj.'.length))
		}
	}
	return [...types].sort()
}

export type ManhattanPoint = {
	x: number
	y: number
	color: string
	chrom: string
	pixel_x: number
	pixel_y: number
	/** GRIN2 fields; a generic caller's own fields ride along the same way */
	type?: string
	gene?: string
	start?: number
	end?: number
	pos?: number
	q_value?: number
	nsubj?: number | null
	[k: string]: any
}

export type ManhattanChromInfo = {
	start: number
	size: number
	center: number
}

export type ManhattanPlotData = {
	points: ManhattanPoint[]
	chrom_data: Record<string, ManhattanChromInfo>
	total_genome_length: number
	x_buffer: number
	y_min: number
	y_max: number
	/** padding inside y_min/y_max, in y units, that the dot radius occupies: the client's visible
	 * axis stops this far short of the PNG's edges */
	y_pad: number
	device_pixel_ratio: number
	default_log_cutoff: number
	has_capped_points: boolean
}

export type ManhattanRenderResult = {
	png: string
	plot_data: ManhattanPlotData
}

/** One dot for the generic renderer. `y` is the plotted value, normally -log10 of a p or q. It may be
 * signed (a negative y draws below the zero line, which is how the DMR scan puts hypomethylation
 * under the axis) and may be Infinity, which places the dot at the cap (a q of exactly 0). Whatever
 * else the caller puts on the point comes back unchanged on the interactive points, so the client
 * tooltip can read its own fields. */
export type ManhattanInputPoint = {
	chrom: string
	/** position within the chromosome that sets the dot's x */
	pos: number
	y: number
	color: string
	[k: string]: any
}

export type ManhattanPointsRequest = {
	points: ManhattanInputPoint[]
	/** chrom -> length in bases (e.g. genome.majorchr). */
	chrSizes: Record<string, number>
	plotWidth: number
	plotHeight: number
	devicePixelRatio: number
	pngDotRadius: number
	maxCappedPoints: number
	hardCap: number
	binSize: number
	/** Which points come back with pixel coordinates for the client's hover/click layer. A
	 * predicate keeps the caller's rule (GRIN2: q under a threshold); a number keeps the top N by
	 * |y|, which is what a scan with 120,000 dots wants -- and on a signed plot the top N on EACH
	 * side, so the direction with the weaker evidence is not crowded out of interactivity by the
	 * other. Default: every point. */
	interactive?: number | ((p: ManhattanInputPoint) => boolean)
	/** Draw the y axis symmetric about zero and a zero line, for signed y. Default: y >= 0 only. */
	signed?: boolean
	/** Signed, false lets each side of the zero line reach its own farthest dot instead of the same distance: for
	 * a plot with few values below zero, or small ones, which a symmetric axis would squeeze into its upper half.
	 * Default true. */
	symmetric?: boolean
	/** Draw dots as open circles, stroke only, as the volcano draws its dots. Default filled. */
	hollow?: boolean
	/** Ranks points for the top-N rule. Default |y|. A plot whose y is an effect size passes the
	 * evidence here, so the live dots are the best-supported rather than the largest. */
	rank?: (p: ManhattanInputPoint) => number
	/** The dynamic y-cap and its headroom are for a -log10 axis, where a few extreme values would
	 * flatten the rest. A bounded axis such as delta-beta wants none of it: false draws the full
	 * range, padded by the dot radius so edge dots stay whole. Default true. */
	capping?: boolean
}

export type ManhattanRenderRequest = {
	/** Per-gene rows from GRIN2 (resultData.geneHits). Uses string keys
	 * `chrom`, `gene`, `loc.start`, `loc.end`, `q.nsubj.<type>`,
	 * `nsubj.<type>` — matches the cache JSON the Rust binary read. */
	geneHits: Array<Record<string, any>>
	/** chrom -> length in bases (e.g. genome.majorchr). */
	chrSizes: Record<string, number>
	/** Inner plot area width in CSS pixels (PNG is plot+2*radius wide). */
	plotWidth: number
	/** Inner plot area height in CSS pixels (PNG is plot+2*radius tall). */
	plotHeight: number
	/** Hi-DPI scale factor; PNG rasterized at plotWidth*dpr × plotHeight*dpr. */
	devicePixelRatio: number
	/** Dot radius in CSS pixels (also drives PNG padding). */
	pngDotRadius: number
	/** q-value cutoff; rows with q <= threshold become interactive points. */
	qValueThreshold: number
	/** Max points allowed above the dynamic y-cap before raising the cap. */
	maxCappedPoints: number
	/** Absolute hard cap (-log10 q) above which points are always clamped. */
	hardCap: number
	/** Histogram bin width on the -log10 scale used by the dynamic y-cap walk. */
	binSize: number
	/** Optional override of `MutationType -> hex color`. */
	lesionTypeColors?: Record<string, string>
}

// Sort chromosomes: numeric first (chr1..chr22), then X, Y, M/MT, then anything else.
// Matches the Rust `cumulative_chrom` ordering so chrom_data and pixel positions agree.
function sortChroms(chroms: string[]): string[] {
	return [...chroms].sort((a, b) => {
		const ka = chromSortKey(a)
		const kb = chromSortKey(b)
		if (ka[0] !== kb[0]) return ka[0] - kb[0]
		return ka[1] - kb[1]
	})
}
function chromSortKey(chr: string): [number, number] {
	const s = chr.startsWith('chr') ? chr.slice(3) : chr
	const n = Number(s)
	if (Number.isInteger(n) && n >= 0 && /^\d+$/.test(s)) return [0, n]
	if (s === 'X') return [1, 23]
	if (s === 'Y') return [1, 24]
	if (s === 'M' || s === 'MT') return [1, 100]
	return [2, Number.MAX_SAFE_INTEGER]
}

function buildCumulativeChrom(chrSizes: Record<string, number>): {
	chromData: Record<string, ManhattanChromInfo>
	totalGenomeLength: number
	sortedChroms: string[]
} {
	const sortedChroms = sortChroms(Object.keys(chrSizes))
	const chromData: Record<string, ManhattanChromInfo> = {}
	let cumulative = 0
	for (const chrom of sortedChroms) {
		const size = chrSizes[chrom]
		if (typeof size !== 'number' || !Number.isFinite(size) || size < 0)
			throw new Error(`chrSizes[${chrom}] must be a non-negative finite number (got ${size})`)
		chromData[chrom] = { start: cumulative, size, center: cumulative + Math.floor(size / 2) }
		cumulative += size
	}
	return { chromData, totalGenomeLength: cumulative, sortedChroms }
}

// Mean of -log10(q) values that are below the hard cap (with zero-q rows
// excluded so their placeholder doesn't drag the mean down), floored at 40.
// Mirrors `get_log_cutoff` in the Rust file — the floor keeps the histogram
// of `calculate_dynamic_y_cap` from collapsing to a single bin.
function getLogCutoff(ys: number[], hardCap: number, excludeIdx: Set<number>): number {
	let sum = 0
	let count = 0
	for (let i = 0; i < ys.length; i++) {
		if (excludeIdx.has(i)) continue
		const y = ys[i]
		if (y < hardCap) {
			sum += y
			count++
		}
	}
	if (count === 0) return hardCap
	return Math.max(40, sum / count)
}

// Histogram-walk dynamic y-cap. Mirrors `calculate_dynamic_y_cap` in Rust.
// See that function for the full algorithm + parameter notes.
function calculateDynamicYCap(
	ys: number[],
	maxCappedPoints: number,
	defaultCap: number,
	hardCap: number,
	binSize: number
): number {
	let numBins = Math.floor((hardCap - defaultCap) / binSize)
	if (numBins <= 0) numBins = 1
	const histogram = new Array<number>(numBins).fill(0)
	let maxY = -Infinity
	let maxYBelowHardCap = -Infinity
	let pointsAboveDefault = 0

	for (const y of ys) {
		if (y > maxY) maxY = y
		if (y > defaultCap) {
			pointsAboveDefault++
			if (y > hardCap) {
				histogram[numBins - 1]++
			} else {
				if (y > maxYBelowHardCap) maxYBelowHardCap = y
				let binIdx = Math.floor((y - defaultCap) / binSize)
				if (binIdx >= numBins) binIdx = numBins - 1
				if (binIdx < 0) binIdx = 0
				histogram[binIdx]++
			}
		}
	}

	if (maxY <= defaultCap) return maxY

	let pointsAbove = pointsAboveDefault
	for (let i = 0; i < histogram.length; i++) {
		if (pointsAbove <= maxCappedPoints) {
			const binUpperBound = defaultCap + (i + 1) * binSize
			const cap =
				maxYBelowHardCap > binUpperBound
					? Math.min(maxYBelowHardCap + binSize, hardCap)
					: Math.min(binUpperBound, hardCap)
			return cap
		}
		pointsAbove -= histogram[i]
	}
	return hardCap
}

export async function renderManhattan(req: ManhattanRenderRequest): Promise<ManhattanRenderResult> {
	return await renderLimiter.run(async () => {
		return await renderManhattan_actual(req)
	})
}

async function renderManhattan_actual(req: ManhattanRenderRequest): Promise<ManhattanRenderResult> {
	const qValueThreshold = finiteAtLeast(req.qValueThreshold, 0, 'qValueThreshold')
	if (!Array.isArray(req.geneHits)) throw new Error('geneHits must be an array')

	// Walk geneHits; for each gene emit one point per mutation type with a finite, non-negative
	// q-value. A zero q becomes y = Infinity, which the core places at the cap.
	const colors = { ...DEFAULT_COLORS, ...(req.lesionTypeColors ?? {}) }
	const lesionTypes = collectLesionTypes(req.geneHits)
	const points: ManhattanInputPoint[] = []
	for (const row of req.geneHits) {
		const chrom = row.chrom
		if (typeof chrom !== 'string' || !chrom) continue
		const geneStart = row['loc.start']
		const geneEnd = row['loc.end']
		if (typeof geneStart !== 'number' || !Number.isFinite(geneStart)) continue
		if (typeof geneEnd !== 'number' || !Number.isFinite(geneEnd)) continue
		const gene = typeof row.gene === 'string' ? row.gene : ''
		for (const mtype of lesionTypes) {
			const qRaw = row[`q.nsubj.${mtype}`]
			if (typeof qRaw !== 'number' || !Number.isFinite(qRaw) || qRaw < 0) continue
			const nsubjRaw = row[`nsubj.${mtype}`]
			points.push({
				chrom,
				pos: geneStart,
				y: qRaw === 0 ? Infinity : -Math.log10(qRaw),
				color: colors[mtype] ?? DEFAULT_FALLBACK_COLOR,
				type: mtype,
				gene,
				start: geneStart,
				end: geneEnd,
				q_value: qRaw,
				nsubj: typeof nsubjRaw === 'number' && Number.isFinite(nsubjRaw) ? Math.trunc(nsubjRaw) : null
			})
		}
	}
	return await renderManhattanPoints_actual({
		points,
		chrSizes: req.chrSizes,
		plotWidth: req.plotWidth,
		plotHeight: req.plotHeight,
		devicePixelRatio: req.devicePixelRatio,
		pngDotRadius: req.pngDotRadius,
		maxCappedPoints: req.maxCappedPoints,
		hardCap: req.hardCap,
		binSize: req.binSize,
		interactive: p => p.q_value <= qValueThreshold
	})
}

/** Rasterize any set of genome-positioned points into a Manhattan PNG plus the interactive subset
 * with pixel coordinates. The GRIN2 entry point above is one caller; the DMR scan is another. */
export async function renderManhattanPoints(req: ManhattanPointsRequest): Promise<ManhattanRenderResult> {
	return await renderLimiter.run(async () => {
		return await renderManhattanPoints_actual(req)
	})
}

async function renderManhattanPoints_actual(req: ManhattanPointsRequest): Promise<ManhattanRenderResult> {
	const pixelWidth = clampedInt(req.plotWidth, 1, MAX_PIXEL_DIM, 'plotWidth')
	const pixelHeight = clampedInt(req.plotHeight, 1, MAX_PIXEL_DIM, 'plotHeight')
	const dotRadius = clampedInt(req.pngDotRadius ?? 2, 1, MAX_DOT_RADIUS, 'pngDotRadius')
	const devicePixelRatio = clampedFloat(req.devicePixelRatio ?? 1.0, 1.0, 6.0, 'devicePixelRatio')
	const hardCap = finiteAtLeast(req.hardCap, 0, 'hardCap')
	const binSize = finiteAtLeast(req.binSize, Number.EPSILON, 'binSize')
	const maxCappedPoints = clampedInt(req.maxCappedPoints, 0, 1_000_000, 'maxCappedPoints')

	if (!Array.isArray(req.points)) throw new Error('points must be an array')
	if (!req.chrSizes || typeof req.chrSizes !== 'object') throw new Error('chrSizes is required')

	const t0 = Date.now()

	// 1. Cumulative chromosome map.
	const { chromData, totalGenomeLength, sortedChroms } = buildCumulativeChrom(req.chrSizes)
	// 0.5% buffer on each side of the x-domain (matches Rust's `x_buffer`).
	const xBuffer = Math.floor(totalGenomeLength * 0.005)

	// 2. Keep the points on a known chromosome. The cap arithmetic runs on |y| so a signed plot
	// caps both directions alike; `sign` restores the side afterwards. Infinite y (a q of 0) is
	// tracked so it can be excluded from the cutoff mean and parked at the cap.
	const pts: ManhattanInputPoint[] = []
	const ys: number[] = []
	// |y| before any clamping, for the top-N rule: after the cap every point above it ties
	const rankYs: number[] = []
	const signs: number[] = []
	const infIndices: number[] = []
	for (const p of req.points) {
		if (typeof p.chrom !== 'string' || !chromData[p.chrom]) continue
		if (typeof p.pos !== 'number' || !Number.isFinite(p.pos)) continue
		if (typeof p.y !== 'number' || Number.isNaN(p.y)) continue
		if (!req.signed && p.y < 0) continue
		const idx = pts.length
		pts.push(p)
		rankYs.push(Math.abs(p.y))
		signs.push(p.y < 0 ? -1 : 1)
		if (!Number.isFinite(p.y)) {
			infIndices.push(idx)
			ys.push(0) // placeholder; replaced with the cap after step 4
		} else ys.push(Math.abs(p.y))
	}

	// 3. Default log cutoff (mean of below-hard-cap values, floor 40), with
	// infinite placeholders excluded so they don't drag the mean down.
	const infSet = new Set<number>(infIndices)
	const logCutoff = getLogCutoff(ys, hardCap, infSet)

	// 4. Dynamic y-cap and the y extent. The data span is padded by the dot radius CONVERTED to y
	// units at this plot height, so a dot on the cap is drawn whole whatever the scale. The Rust
	// port padded by the radius in -log10 units, which is about the right number of pixels on a
	// 0..200 axis and half that on a signed one, where the top row of dots was cut in half.
	let yCap = calculateDynamicYCap(ys, maxCappedPoints, logCutoff, hardCap, binSize)
	/* With no finite y above 0 (every row q = 0, or the rest q = 1) the walk returns that largest finite y, 0, and the
	zero-q rows would be parked on the baseline as if they had no evidence. Park them at the default cutoff instead,
	which is the hard cap when no row is finite. */
	if (infIndices.length && yCap <= 0) yCap = logCutoff
	// the stroke of an open circle reaches half a pixel past the radius
	const edgePx = dotRadius + (req.hollow ? 1 : 0)
	let top: number // the largest plotted |y|, plus headroom
	let hasCappedPoints = false
	if (req.capping === false) {
		// the full range
		const maxY = ys.reduce((a, b) => (Number.isFinite(b) && b > a ? b : a), 0) || 1
		for (const idx of infIndices) ys[idx] = maxY
		// a q of 0 drawn at the top is drawn at a cap, whatever the setting
		hasCappedPoints = infIndices.length > 0
		top = maxY
	} else if (ys.length > 0) {
		const maxY = ys.reduce((a, b) => (b > a ? b : a), -Infinity)
		// a q of 0 parked at the cap below is capped too, though its placeholder of 0 is not above anything
		hasCappedPoints = maxY > logCutoff || infIndices.length > 0
		for (const idx of infIndices) ys[idx] = yCap
		if (maxY > yCap) {
			for (let i = 0; i < ys.length; i++) if (ys[i] > yCap) ys[i] = yCap
		}
		// The top must clear the highest plotted value. That is yCap whenever anything reached it —
		// a clamped point (maxY > yCap) OR an infinite row parked there — otherwise the natural max.
		// Without the infinite branch, a run whose only top signal is q=0 (e.g. FLT3 in an ITD run)
		// places those dots at yCap but sizes the top from the lower non-zero max, clipping them off.
		const effectiveMax = maxY > yCap || infIndices.length > 0 ? yCap : maxY
		top = effectiveMax + 0.35
	} else {
		top = 1.0
	}
	// Signed: the same reach below zero as above, so the axis reads symmetrically and a hyper and
	// a hypo dot of equal evidence sit equally far from the line.
	let bottom = req.signed ? top : 0
	if (req.signed && req.symmetric === false) {
		/* Each side reaches its own farthest dot (ys are already capped), with the headroom that the top has. Equal
		values still sit equally far from the line: the scale is one, only the line is no longer in the middle. */
		const reach = (sign: number) => ys.reduce((m, y, i) => (signs[i] == sign && y > m ? y : m), 0)
		const [up, down] = [reach(1), reach(-1)]
		// uncapped values have no unit to add 0.35 of: a twentieth of the farther reach keeps a dot off the plot's edge
		const headroom = req.capping === false ? 0.05 * Math.max(up, down) : 0.35
		bottom = down > 0 ? down + headroom : 0
		// with no dot at all, the default top stays
		if (up > 0 || down > 0) top = up > 0 ? up + headroom : 0
	}
	const yPadding = (edgePx * (top + bottom)) / pixelHeight
	const yMax = top + yPadding
	const yMin = -bottom - yPadding
	const plottedY = ys.map((y, i) => y * signs[i])

	// 5. Canvas dims. PNG includes 2*radius of padding on each axis so dots at
	// the data edges stay fully visible (matches Rust + renderVolcano).
	const radiusPx = Math.max(1, Math.floor(dotRadius))
	const w = pixelWidth + 2 * radiusPx
	const h = pixelHeight + 2 * radiusPx
	if (w > MAX_PIXEL_DIM || h > MAX_PIXEL_DIM)
		throw new Error(`pixel dimensions ${w}x${h} out of range (1–${MAX_PIXEL_DIM})`)

	// 6. Scales: full padded data domain → full canvas rect (in CSS pixels).
	// The PNG has no axis offset — that's drawn by the SVG overlay on the client.
	const xScale = scaleLinear()
		.domain([-xBuffer, totalGenomeLength + xBuffer])
		.range([0, w])
	const yScale = scaleLinear().domain([yMin, yMax]).range([h, 0])

	// Precompute pixel coords once — used for both the PNG draw loop and the
	// returned interactive `points` overlay positions.
	const pxCss: Array<[number, number]> = new Array(pts.length)
	for (let i = 0; i < pts.length; i++)
		pxCss[i] = [xScale(chromData[pts[i].chrom].start + pts[i].pos), yScale(plottedY[i])]

	// Clamp DPR downward when device-pixel canvas would exceed
	// MAX_DEVICE_PIXELS_PER_SIDE; CSS-space outputs unaffected (see renderVolcano).
	const effectiveDpr = Math.min(devicePixelRatio, MAX_DEVICE_PIXELS_PER_SIDE / Math.max(w, h))

	const canvas = new Canvas(w * effectiveDpr, h * effectiveDpr)
	const ctx = canvas.getContext('2d')
	ctx.scale(effectiveDpr, effectiveDpr)

	// White background (matches Rust root.fill(WHITE)).
	ctx.fillStyle = '#ffffff'
	ctx.fillRect(0, 0, w, h)

	// 7. Alternating chromosome backgrounds. Even bands are white (already
	// painted), odd bands are light gray rendered with 0.5 alpha — matches
	// the `RGBColor(211,211,211).mix(0.5).filled()` from the Rust port,
	// which on a white background yields ~rgb(233,233,233).
	const bandTop = yScale(yMax - yPadding)
	const bandBottom = yScale(yMin + yPadding)
	ctx.save()
	ctx.fillStyle = 'rgba(211,211,211,0.5)'
	for (let i = 0; i < sortedChroms.length; i++) {
		if (i % 2 === 0) continue
		const info = chromData[sortedChroms[i]]
		const x0 = xScale(info.start)
		const x1 = xScale(info.start + info.size)
		ctx.fillRect(x0, bandTop, x1 - x0, bandBottom - bandTop)
	}
	ctx.restore()
	if (req.signed) {
		// the line the two directions hang off; drawn under the dots so it never hides one
		ctx.save()
		ctx.strokeStyle = '#999'
		ctx.lineWidth = 1
		ctx.beginPath()
		ctx.moveTo(0, yScale(0))
		ctx.lineTo(w, yScale(0))
		ctx.stroke()
		ctx.restore()
	}

	// 8. Filled, anti-aliased dots. skia-canvas anti-aliases fills by
	// default, replacing the tiny-skia step in the Rust port. Group by
	// color so each strokeStyle/fillStyle change happens once per type.
	const byColor = new Map<string, number[]>()
	for (let i = 0; i < pts.length; i++) {
		const c = pts[i].color
		let bucket = byColor.get(c)
		if (!bucket) {
			bucket = []
			byColor.set(c, bucket)
		}
		bucket.push(i)
	}
	for (const [color, idxs] of byColor) {
		ctx.fillStyle = color
		ctx.strokeStyle = color
		ctx.lineWidth = 1
		ctx.beginPath()
		for (const i of idxs) {
			const [px, py] = pxCss[i]
			// `moveTo` before each `arc` breaks the implicit line from the
			// previous subpath's endpoint to (cx+r, cy) — see renderVolcano.ts.
			ctx.moveTo(px + radiusPx, py)
			ctx.arc(px, py, radiusPx, 0, Math.PI * 2)
		}
		if (req.hollow) ctx.stroke()
		else ctx.fill()
	}

	// Async rasterize+encode on skia's thread pool.
	const png = (await canvas.toBuffer('png')).toString('base64')

	// 9. Interactive points, in CSS pixel space so the SVG overlay aligns with the PNG. Either the
	// caller's predicate, or the top N by |y| -- ties broken by input order.
	let sigIndices: number[]
	if (typeof req.interactive === 'function') {
		const keep = req.interactive
		sigIndices = pts.map((p, i) => i).filter(i => keep(pts[i]))
	} else if (typeof req.interactive === 'number') {
		const n = Math.max(0, Math.floor(req.interactive))
		const score = req.rank ? pts.map(p => req.rank!(p)) : rankYs
		const top = (idx: number[]) => idx.sort((a, b) => score[b] - score[a]).slice(0, n)
		const all = pts.map((_, i) => i)
		sigIndices = req.signed ? [...top(all.filter(i => signs[i] > 0)), ...top(all.filter(i => signs[i] < 0))] : top(all)
	} else sigIndices = pts.map((_, i) => i)
	const interactivePoints: ManhattanPoint[] = sigIndices.map(i => {
		const p = pts[i]
		const [px, py] = pxCss[i]
		return { ...p, x: chromData[p.chrom].start + p.pos, y: plottedY[i], pixel_x: px, pixel_y: py } as ManhattanPoint
	})

	mayLog(
		`Time taken to render manhattan PNG (${pts.length.toLocaleString()} points):`,
		formatElapsedTime(Date.now() - t0)
	)

	return {
		png,
		plot_data: {
			points: interactivePoints,
			chrom_data: chromData,
			total_genome_length: totalGenomeLength,
			x_buffer: xBuffer,
			y_min: yMin,
			y_max: yMax,
			y_pad: yPadding,
			device_pixel_ratio: effectiveDpr,
			default_log_cutoff: logCutoff,
			has_capped_points: hasCappedPoints
		}
	}
}
