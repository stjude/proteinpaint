export type DiscsToRasterize = {
	/** size of the image, in pixels */
	width: number
	height: number
	/** center of each disc, in pixels of the image. Pixel i covers [i, i+1). The discs are in draw order:
	a disc is painted over those before it */
	xs: ArrayLike<number>
	ys: ArrayLike<number>
	/** of each disc, the index of its color in palette[] */
	colors: ArrayLike<number>
	/** [r, g, b], each 0 to 255 */
	palette: [number, number, number][]
	/** of every disc, in pixels */
	radius: number
	/** of every disc, 0 to 1 */
	opacity: number
}

/** the largest image, in pixels. Painting takes 20 bytes per pixel, for the pixels as they are blended and
as they are returned, so about 160 MB for an image of this size */
export const maxDiscImagePixels = 8_000_000
/** a disc up to this radius is drawn from a precomputed coverage stamp, a larger one by the distance to its center */
const maxStampRadius = 16
/** a pixel with this alpha or more is not changed by what is under it: the change is under 1/4 of a color level */
const opaque = 1 - 0.25 / 255

/**
 * Paint many same-size discs, such as the cells of a single cell plot, into an image, and return its rgba
 * pixels (not premultiplied). Same result as filling one circle per disc on a canvas, in the order given,
 * but much faster for a large number of discs: a canvas takes one path per disc, while here the pixels
 * that a disc covers are blended directly.
 *
 * Every disc is painted, none is sampled out. The discs are blended from the last to the first, each one
 * under what is already painted, which gives the same colors as painting them first to last. This way a
 * pixel that is already opaque is skipped, so the work on discs that are hidden under later ones is small.
 *
 * The image can have up to maxDiscImagePixels pixels: the caller makes a larger image at a lower resolution.
 */
export function rasterizeDiscs(d: DiscsToRasterize): Uint8ClampedArray {
	if (!Number.isInteger(d.width) || !Number.isInteger(d.height) || d.width < 0 || d.height < 0)
		throw new Error(`invalid image size: ${d.width} x ${d.height}`)
	if (d.width * d.height > maxDiscImagePixels)
		throw new Error(`image of ${d.width} x ${d.height} pixels is over the limit of ${maxDiscImagePixels} pixels`)
	const rgba = new Uint8ClampedArray(d.width * d.height * 4)
	const opacity = Math.min(1, Math.max(0, d.opacity))
	if (!(d.radius > 0) || !(opacity > 0) || !d.xs.length) return rgba

	// the painted pixels, as premultiplied rgba from 0 to 1
	const acc = new Float32Array(d.width * d.height * 4)
	const palette = getPaletteChannels(d.palette)
	if (d.radius <= maxStampRadius) blendDiscsByStamp(d, opacity, palette, acc)
	else blendDiscsByDistance(d, opacity, palette, acc)
	fillRgba(acc, rgba)
	return rgba
}

type PaletteChannels = { r: Float32Array; g: Float32Array; b: Float32Array }

/** the palette colors as channels from 0 to 1 */
function getPaletteChannels(palette: [number, number, number][]): PaletteChannels {
	const r = new Float32Array(palette.length),
		g = new Float32Array(palette.length),
		b = new Float32Array(palette.length)
	for (const [i, c] of palette.entries()) {
		r[i] = c[0] / 255
		g[i] = c[1] / 255
		b[i] = c[2] / 255
	}
	return { r, g, b }
}

/*
for small discs: the share of each pixel that a disc covers is looked up from a stamp. A disc of a few
pixels is mostly edge, so the stamps are antialiased by supersampling, and there is one for each
sub-pixel position of the disc center
*/
function blendDiscsByStamp(d: DiscsToRasterize, opacity: number, palette: PaletteChannels, acc: Float32Array) {
	const { width, height, xs, ys, colors } = d
	const { stamps, side, half, positions } = getDiscStamps(d.radius)
	const stampSize = side * side
	for (let i = xs.length - 1; i >= 0; i--) {
		const x = xs[i],
			y = ys[i]
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue
		const ix = Math.floor(x),
			iy = Math.floor(y)
		// the top left pixel of the stamp, and the part of the stamp that is inside the image
		const x0 = ix - half,
			y0 = iy - half
		const sx0 = Math.max(0, -x0),
			sx1 = Math.min(side, width - x0),
			sy0 = Math.max(0, -y0),
			sy1 = Math.min(side, height - y0)
		if (sx0 >= sx1 || sy0 >= sy1) continue
		const stamp = (Math.floor((y - iy) * positions) * positions + Math.floor((x - ix) * positions)) * stampSize
		const c = colors[i]
		const r = palette.r[c],
			g = palette.g[c],
			b = palette.b[c]
		for (let sy = sy0; sy < sy1; sy++) {
			let p = ((y0 + sy) * width + x0 + sx0) * 4
			let s = stamp + sy * side + sx0
			for (let sx = sx0; sx < sx1; sx++, p += 4, s++) {
				const coverage = stamps[s]
				if (coverage === 0) continue
				const alpha = acc[p + 3]
				if (alpha >= opaque) continue
				const a = coverage * opacity * (1 - alpha)
				acc[p] += r * a
				acc[p + 1] += g * a
				acc[p + 2] += b * a
				acc[p + 3] = alpha + a
			}
		}
	}
}

/*
returns the coverage stamps of a disc of this radius: stamps[] has positions * positions stamps of
side * side pixels each, one for each sub-pixel position of the disc center, which is in the pixel at
half, half of its stamp. A value is the share of the pixel that the disc covers, 0 to 1
*/
function getDiscStamps(radius: number) {
	// sub-pixel positions of the disc center per axis, fewer for a larger disc where a pixel is a smaller part of it
	const positions = radius <= 4 ? 8 : 4
	// sample points per axis in a pixel
	const samples = 16
	const half = Math.ceil(radius)
	const side = 2 * half + 1
	const stamps = new Float32Array(positions * positions * side * side)
	const r2 = radius * radius
	for (let oy = 0; oy < positions; oy++) {
		for (let ox = 0; ox < positions; ox++) {
			const cx = half + (ox + 0.5) / positions,
				cy = half + (oy + 0.5) / positions
			const stamp = (oy * positions + ox) * side * side
			for (let py = 0; py < side; py++) {
				for (let px = 0; px < side; px++) {
					let inside = 0
					for (let a = 0; a < samples; a++) {
						const dy = py + (a + 0.5) / samples - cy
						for (let b = 0; b < samples; b++) {
							const dx = px + (b + 0.5) / samples - cx
							if (dx * dx + dy * dy <= r2) inside++
						}
					}
					stamps[stamp + py * side + px] = inside / (samples * samples)
				}
			}
		}
	}
	return { stamps, side, half, positions }
}

/*
for large discs, where stamps would take much memory: the coverage of a pixel is from the distance of its
center to the disc center, as a 1 pixel wide ramp over the disc edge, which is close to the covered share
when the edge is nearly straight within a pixel
*/
function blendDiscsByDistance(d: DiscsToRasterize, opacity: number, palette: PaletteChannels, acc: Float32Array) {
	const { width, height, xs, ys, colors, radius } = d
	const outer = radius + 0.5
	const outer2 = outer * outer
	const inner2 = (radius - 0.5) * (radius - 0.5)
	for (let i = xs.length - 1; i >= 0; i--) {
		const x = xs[i],
			y = ys[i]
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue
		// the pixels whose center is within the outer edge, and inside the image
		const px0 = Math.max(0, Math.ceil(x - outer - 0.5)),
			px1 = Math.min(width - 1, Math.floor(x + outer - 0.5)),
			py0 = Math.max(0, Math.ceil(y - outer - 0.5)),
			py1 = Math.min(height - 1, Math.floor(y + outer - 0.5))
		if (px0 > px1 || py0 > py1) continue
		const c = colors[i]
		const r = palette.r[c],
			g = palette.g[c],
			b = palette.b[c]
		for (let py = py0; py <= py1; py++) {
			const dy = py + 0.5 - y
			let p = (py * width + px0) * 4
			for (let px = px0; px <= px1; px++, p += 4) {
				const alpha = acc[p + 3]
				if (alpha >= opaque) continue
				const dx = px + 0.5 - x
				const d2 = dx * dx + dy * dy
				if (d2 >= outer2) continue
				const coverage = d2 <= inner2 ? 1 : outer - Math.sqrt(d2)
				const a = coverage * opacity * (1 - alpha)
				acc[p] += r * a
				acc[p + 1] += g * a
				acc[p + 2] += b * a
				acc[p + 3] = alpha + a
			}
		}
	}
}

/** premultiplied rgba from 0 to 1 -> rgba from 0 to 255, not premultiplied; rounded by the clamped array */
function fillRgba(acc: Float32Array, rgba: Uint8ClampedArray) {
	for (let p = 0; p < acc.length; p += 4) {
		const alpha = acc[p + 3]
		if (alpha === 0) continue
		const k = 255 / alpha
		rgba[p] = acc[p] * k
		rgba[p + 1] = acc[p + 1] * k
		rgba[p + 2] = acc[p + 2] * k
		rgba[p + 3] = alpha * 255
	}
}
