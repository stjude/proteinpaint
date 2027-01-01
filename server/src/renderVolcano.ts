import { Canvas } from 'skia-canvas'
import type { VolcanoData, VolcanoRenderRequest, VolcanoRow } from '#types'
import { mayLog } from './helpers.ts'
import { drawVolcanoRings, formatElapsedTime, getDotRadiusPx, layoutVolcano } from '#shared'
import { createConcurrencyLimiter } from './utils/concurrencyLimiter.ts'

/**
 * Rasterize a volcano scatter PNG and return the threshold-passing rows
 * (sorted ascending by the chosen p-value column) as `dots`, with each dot
 * carrying `pixel_x`/`pixel_y` in CSS space so the client SVG overlay can
 * line up rings on top of the PNG.
 *
 * The returned `VolcanoData<T>` is meant to be nested under `data` on each
 * route's response — sibling to route-specific metadata (sample sizes, method).
 */
const MAX_PIXEL_DIM = 4000
const MAX_INTERACTIVE_DOTS = 50000
const MAX_DOT_RADIUS = 20
// Hard cap on per-side device-pixel canvas dimension. 8192² × 4 bytes ≈
// 256 MB worst case — comfortable server headroom and well above the
// common 400 CSS × DPR 6 = 2400 device px case. The CSS-space cap
// (MAX_PIXEL_DIM) and the DPR cap alone are not enough: at 4000 CSS ×
// DPR 6 the canvas would be 24000² × 4 ≈ 2.3 GB, an easy DoS vector. We
// instead clamp the effective DPR downward when (w × dpr) or (h × dpr)
// would exceed this, so big plots just get less PNG oversampling
// without changing the CSS-space contract.
const MAX_DEVICE_PIXELS_PER_SIDE = 8192

// Volcano's policy for the generic gating device (see utils/concurrencyLimiter.ts).
// The module owns the mechanism; this block owns the volcano-specific caps and
// busy signal — tuned to the render+encode section's memory profile.
const renderLimiter = createConcurrencyLimiter({
	// skia's `canvas.toBuffer('png')` runs the rasterize+encode on skia's own
	// thread pool, so it doesn't block the event loop, but each in-flight render
	// still holds a device-pixel bitmap (worst case ~256 MB). Cap how many run at
	// once so a burst of requests can't pile bitmaps up and spike memory. 5 is a
	// pragmatic value for a server that also handles unrelated traffic and matches
	// our max pending requests in cacheOrRecompute.ts; raise it to trade memory
	// for throughput under heavier concurrent volcano load.
	maxConcurrent: 5,
	// Hard cap on renders waiting for a slot. Past this we reject immediately with
	// a 429 rather than letting the wait-queue grow without bound — an unbounded
	// queue is a memory/DoS risk and holds HTTP requests open indefinitely under
	// sustained overload. Sized to absorb the anticipated concurrent burst (~20)
	// with headroom while still shedding a runaway flood.
	maxQueued: 50,
	// Names the pool in the 429 busy / 504 timeout messages ("The volcano render
	// pool is full…", "The volcano render exceeded its time limit…").
	taskName: 'volcano render'
	// taskTimeoutMs is left unset, so it inherits the limiter's 30s default — a
	// safety net for a render that somehow hangs (it would otherwise hold its
	// slot forever and stall the queue). skia's toBuffer can't observe the
	// AbortSignal, so an evicted render keeps running until it finishes; freeing
	// the slot is what keeps the queue alive.
})

const DEFAULT_REQ: VolcanoRenderRequest = {
	significanceThresholds: { pValueCutoff: 1.3, pValueType: 'adjusted', foldChangeCutoff: 0.3 },
	pixelWidth: 400,
	pixelHeight: 400,
	maxInteractiveDots: 5000
}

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

export async function renderVolcano<T extends VolcanoRow>(
	rows: T[],
	req: VolcanoRenderRequest = DEFAULT_REQ
): Promise<VolcanoData<T>> {
	const maxInteractiveDots =
		req.maxInteractiveDots == null
			? null
			: clampedInt(req.maxInteractiveDots, 0, MAX_INTERACTIVE_DOTS, 'maxInteractiveDots')

	// Clamp to a sane band. The client oversamples by 2× to keep post-render
	// browser zoom sharp, so retina (DPR 2) sends 4 at base zoom and up to ~10
	// at 250% zoom. Cap at 6 so the bitmap memory stays bounded (a 400px plot
	// at DPR 6 is a 2400×2400 pixmap ≈ 23MB) while still oversampling the
	// common cases. Without the upper bound, a malformed client value would
	// blow up bitmap memory quadratically.
	const devicePixelRatio = clampedFloat(req.devicePixelRatio ?? 1.0, 1.0, 6.0, 'devicePixelRatio')

	const colorSignificant = req.colorSignificant ?? '#d62728'
	const colorSignificantUp = req.colorSignificantUp ?? colorSignificant
	const colorSignificantDown = req.colorSignificantDown ?? colorSignificant
	const colorNonsignificant = req.colorNonsignificant ?? '#000000'

	const t0 = Date.now()

	// Done before the concurrency gate so the cheap JS work doesn't sit behind the queue.
	const { w, h, radiusPx, points, significant, plotExtent, totalSignificantUp, totalSignificantDown, xOffset } =
		layoutVolcanoRows(rows, req)

	// Clamp DPR downward when the resulting device-pixel canvas would
	// exceed MAX_DEVICE_PIXELS_PER_SIDE on either axis. CSS-space outputs
	// (plotExtent dims, dots pixel_x/y) are unaffected — only PNG
	// oversampling degrades, which is the right tradeoff for pathological
	// inputs. With the current MAX_PIXEL_DIM=4000 and cap=8192, the
	// effective DPR floor is ≥ 2.048, so well-behaved retina requests
	// still come through unchanged.
	const effectiveDpr = Math.min(devicePixelRatio, MAX_DEVICE_PIXELS_PER_SIDE / Math.max(w, h))

	// Gate the heavy render+encode so a burst of requests can't pile up canvases
	// and spike memory. skia's toBuffer runs the rasterize+encode on its own
	// thread pool, so the event loop stays responsive — only the lightweight
	// path-building below is synchronous on the main thread.
	const png = await renderLimiter.run(async () => {
		const canvas = new Canvas(w * effectiveDpr, h * effectiveDpr)
		const ctx = canvas.getContext('2d')
		ctx.scale(effectiveDpr, effectiveDpr)
		ctx.fillStyle = '#ffffff'
		ctx.fillRect(0, 0, w, h)
		// Non-significant first so significant rings sit on top. A line of 1 CSS px is effectiveDpr device px.
		const significantPoints = significant.map(i => points[i])
		drawVolcanoRings(
			ctx,
			points.filter(p => !p.significant),
			radiusPx,
			colorNonsignificant
		)
		drawVolcanoRings(
			ctx,
			significantPoints.filter(p => p.fc <= 0),
			radiusPx,
			colorSignificantDown
		)
		drawVolcanoRings(
			ctx,
			significantPoints.filter(p => p.fc > 0),
			radiusPx,
			colorSignificantUp
		)

		// Async rasterize+encode on skia's thread pool. Base64 here to preserve
		// the `volcanoPng` string contract on the route response.
		return (await canvas.toBuffer('png')).toString('base64')
	})

	/* The interactive `dots` list: threshold-passers sorted asc by the chosen p-value column, optionally capped at
	maxInteractiveDots. The totals are over every significant row rather than over `dots`, as the strongest hits skew
	hard to one direction: on MMRF NSD2-high distal enhancers the full set runs 90% up while the top of the ranking is
	near 100%, so counting the capped list would overstate the imbalance. */
	const keep = maxInteractiveDots == null ? significant : significant.slice(0, maxInteractiveDots)
	const dots = keep.map(i => {
		const { pixel_x, pixel_y } = points[i]
		return { ...(rows[i] as any), pixel_x, pixel_y } as T
	})

	mayLog(`Time taken to render volcano PNG (${rows.length.toLocaleString()} rows):`, formatElapsedTime(Date.now() - t0))

	return {
		dots,
		volcanoPng: png,
		plotExtent,
		totalRows: rows.length,
		totalSignificantRows: significant.length,
		totalSignificantUp,
		totalSignificantDown,
		xOffset,
		// explicit, because a centred run whose median is exactly 0 has xOffset 0 too
		centered: !!req.centerX
	}
}

/** Where each row is in the image of renderVolcano(), and whether it is significant. w, h: of the image, in CSS px */
export function layoutVolcanoRows(rows: VolcanoRow[], req: VolcanoRenderRequest) {
	const pixelWidth = clampedInt(req.pixelWidth, 1, MAX_PIXEL_DIM, 'pixelWidth')
	const pixelHeight = clampedInt(req.pixelHeight, 1, MAX_PIXEL_DIM, 'pixelHeight')
	const radiusPx = getDotRadiusPx(clampedFloat(req.dotRadius ?? 2.0, 0.1, MAX_DOT_RADIUS, 'dotRadius'))
	// the image is padded so that dots at the data edges stay fully visible, see layoutVolcano()
	const w = pixelWidth + 2 * radiusPx
	const h = pixelHeight + 2 * radiusPx
	if (w > MAX_PIXEL_DIM || h > MAX_PIXEL_DIM)
		throw new Error(`pixel dimensions ${w}x${h} out of range (1–${MAX_PIXEL_DIM})`)
	const layout = layoutVolcano(rows, {
		significanceThresholds: req.significanceThresholds,
		xField: req.xField,
		centerX: req.centerX,
		pixelWidth,
		pixelHeight,
		radiusPx
	})
	return { ...layout, w, h, radiusPx }
}
