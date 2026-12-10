import tape from 'tape'
import { rasterizeDiscs, maxDiscImagePixels } from '../rasterizeDiscs.ts'

/**
 * Tests
 *  - a disc is painted in its color, antialiased, with the area of a circle
 *  - discs are painted in the order given, same as painting one after the other
 *  - a disc that is partly or fully outside the image, or has no position
 *  - a large disc
 *  - nothing to paint
 *  - the size of the image
 */

type Disc = { x: number; y: number; color: number }

const palette: [number, number, number][] = [
	[255, 0, 0],
	[0, 0, 255],
	[0, 200, 100]
]

function rasterize(discs: Disc[], radius: number, opacity: number, width = 40, height = 30) {
	return rasterizeDiscs({
		width,
		height,
		xs: discs.map(d => d.x),
		ys: discs.map(d => d.y),
		colors: discs.map(d => d.color),
		palette,
		radius,
		opacity
	})
}

const pixelAt = (rgba: Uint8ClampedArray, x: number, y: number, width = 40) => [
	...rgba.slice((y * width + x) * 4, (y * width + x) * 4 + 4)
]

/** the sum of the alpha of all pixels, in pixels: the painted area of opaque discs that do not overlap */
function paintedArea(rgba: Uint8ClampedArray) {
	let sum = 0
	for (let p = 3; p < rgba.length; p += 4) sum += rgba[p]
	return sum / 255
}

/** the share of the pixel that a disc covers, from 16 x 16 sample points */
function coverage(px: number, py: number, d: Disc, radius: number) {
	let inside = 0
	for (let a = 0; a < 16; a++) {
		for (let b = 0; b < 16; b++) {
			if ((px + (b + 0.5) / 16 - d.x) ** 2 + (py + (a + 0.5) / 16 - d.y) ** 2 <= radius * radius) inside++
		}
	}
	return inside / 256
}

/** paints the discs one after the other, first to last, each over what is already painted */
function paintInOrder(discs: Disc[], radius: number, opacity: number, width: number, height: number) {
	const rgba = new Float64Array(width * height * 4)
	for (const d of discs) {
		for (let py = 0; py < height; py++) {
			for (let px = 0; px < width; px++) {
				const a = coverage(px, py, d, radius) * opacity
				if (!a) continue
				const p = (py * width + px) * 4
				const alpha = a + rgba[p + 3] * (1 - a)
				for (let k = 0; k < 3; k++)
					rgba[p + k] = (palette[d.color][k] * a + rgba[p + k] * rgba[p + 3] * (1 - a)) / alpha
				rgba[p + 3] = alpha
			}
		}
	}
	return rgba.map((v, i) => (i % 4 == 3 ? v * 255 : v))
}

tape('\n', function (test) {
	test.comment('-***- #singleCell/rasterizeDiscs -***-')
	test.end()
})

tape('rasterizeDiscs: paints a disc in its color, antialiased', test => {
	const radius = 3
	const rgba = rasterize([{ x: 20.3, y: 15.6, color: 0 }], radius, 1)
	test.equal(rgba.length, 40 * 30 * 4, 'returns the rgba of every pixel of the image')
	test.deepEqual(pixelAt(rgba, 20, 15), [255, 0, 0, 255], 'paints the pixel at the center in the color of the disc')
	test.deepEqual(pixelAt(rgba, 26, 15), [0, 0, 0, 0], 'leaves a pixel outside the disc blank')
	const [r, g, b, a] = pixelAt(rgba, 23, 15)
	test.deepEqual([r, g, b], [255, 0, 0], 'paints a pixel on the edge in the color of the disc')
	test.ok(a > 0 && a < 255, `paints a pixel on the edge by the share that the disc covers (alpha ${a})`)
	const area = paintedArea(rgba)
	const expected = Math.PI * radius * radius
	test.ok(
		Math.abs(area - expected) < 0.2,
		`paints the area of a circle of the radius (${area.toFixed(2)} pixels, ${expected.toFixed(2)} expected)`
	)

	const half = rasterize([{ x: 20.3, y: 15.6, color: 0 }], radius, 0.5)
	test.deepEqual(pixelAt(half, 20, 15), [255, 0, 0, 128], 'applies the opacity')
	test.end()
})

tape('rasterizeDiscs: paints the discs in the order given', test => {
	const over = rasterize(
		[
			{ x: 20.5, y: 15.5, color: 0 },
			{ x: 20.5, y: 15.5, color: 1 }
		],
		3,
		1
	)
	test.deepEqual(pixelAt(over, 20, 15), [0, 0, 255, 255], 'paints a later disc over an earlier one')

	/* overlapping discs that are not opaque, of a small and a medium radius (which differ in the number of
	sub-pixel positions of a center). The centers are on these positions, so the image is the one expected */
	for (const [radius, positions] of [
		[1.6, 8],
		[6, 4]
	]) {
		const at = (pixel: number, position: number) => pixel + (position + 0.5) / positions
		const discs: Disc[] = [
			{ x: at(10, 0), y: at(10, 3), color: 0 },
			{ x: at(11, 2), y: at(10, 1), color: 1 },
			{ x: at(10, 3), y: at(11, 0), color: 2 },
			{ x: at(11, 1), y: at(11, 2), color: 0 },
			{ x: at(10, 2), y: at(10, 2), color: 1 },
			{ x: at(25, 1), y: at(20, 3), color: 2 }
		]
		const rgba = rasterize(discs, radius, 0.6)
		const expected = paintInOrder(discs, radius, 0.6, 40, 30)
		let maxDiff = 0
		for (let i = 0; i < rgba.length; i++) {
			// the color of a pixel that is nearly transparent is not compared: it is not visible, and not precise
			if (i % 4 != 3 && expected[i - (i % 4) + 3] < 8) continue
			maxDiff = Math.max(maxDiff, Math.abs(rgba[i] - expected[i]))
		}
		const diff = `max difference ${maxDiff.toFixed(2)} of 255`
		test.ok(maxDiff <= 1, `radius ${radius}: same image as painting the discs one after the other (${diff})`)
	}
	test.end()
})

tape('rasterizeDiscs: a disc that is partly or fully outside the image, or has no position', test => {
	for (const radius of [3, 20]) {
		const rgba = rasterize(
			[
				{ x: 0, y: 0, color: 0 },
				{ x: 40, y: 30, color: 1 },
				{ x: -500, y: 15, color: 2 },
				{ x: 1e12, y: -1e12, color: 2 },
				{ x: NaN, y: 15, color: 2 },
				{ x: 20, y: Infinity, color: 2 }
			],
			radius,
			1
		)
		test.deepEqual(pixelAt(rgba, 0, 0), [255, 0, 0, 255], `radius ${radius}: paints the part of a disc that is inside`)
		test.deepEqual(pixelAt(rgba, 39, 29), [0, 0, 255, 255], `radius ${radius}: paints up to the last pixel`)
		let other = 0
		for (let p = 0; p < rgba.length; p += 4) if (rgba[p + 1]) other++
		test.equal(other, 0, `radius ${radius}: does not paint a disc that is outside or has no position`)
	}
	test.end()
})

tape('rasterizeDiscs: paints a large disc', test => {
	const radius = 40
	const width = 120,
		height = 110
	const rgba = rasterize([{ x: 60.2, y: 55.7, color: 1 }], radius, 1, width, height)
	test.deepEqual(pixelAt(rgba, 60, 55, width), [0, 0, 255, 255], 'paints the center')
	test.deepEqual(pixelAt(rgba, 95, 55, width), [0, 0, 255, 255], 'paints a pixel inside the edge')
	test.deepEqual(pixelAt(rgba, 102, 55, width), [0, 0, 0, 0], 'leaves a pixel outside the edge blank')
	const area = paintedArea(rgba)
	const expected = Math.PI * radius * radius
	test.ok(
		Math.abs(area - expected) / expected < 0.005,
		`paints the area of a circle of the radius (${area.toFixed(0)} pixels, ${expected.toFixed(0)} expected)`
	)
	test.end()
})

tape('rasterizeDiscs: nothing to paint', test => {
	const disc = [{ x: 20, y: 15, color: 0 }]
	for (const [label, rgba] of [
		['no disc', rasterize([], 3, 1)],
		['a radius of 0', rasterize(disc, 0, 1)],
		['a negative radius', rasterize(disc, -3, 1)],
		['a radius that is not a number', rasterize(disc, NaN, 1)],
		['an opacity of 0', rasterize(disc, 3, 0)]
	] as [string, Uint8ClampedArray][]) {
		test.equal(rgba.length, 40 * 30 * 4, `${label}: returns the rgba of every pixel of the image`)
		test.ok(
			rgba.every(v => v === 0),
			`${label}: returns a blank image`
		)
	}
	test.deepEqual(pixelAt(rasterize(disc, 3, 5), 20, 15), [255, 0, 0, 255], 'an opacity over 1 is opaque')
	test.end()
})

tape('rasterizeDiscs: the size of the image', test => {
	const disc = [{ x: 1, y: 1, color: 0 }]
	const side = Math.floor(Math.sqrt(maxDiscImagePixels))
	const rgba = rasterize(disc, 3, 1, side, side)
	test.equal(rgba.length, side * side * 4, 'paints an image up to the limit')
	test.deepEqual(pixelAt(rgba, 1, 1, side), [255, 0, 0, 255], 'paints a disc in an image at the limit')
	test.throws(() => rasterize(disc, 3, 1, side + 1, side + 1), /over the limit/, 'throws for an image over the limit')
	for (const [width, height] of [
		[40.5, 30],
		[40, -1],
		[NaN, 30],
		[40, Infinity]
	]) {
		test.throws(
			() => rasterize(disc, 3, 1, width, height),
			/invalid image size/,
			`throws for an image of ${width} x ${height} pixels`
		)
	}
	test.equal(rasterize(disc, 3, 1, 0, 30).length, 0, 'returns no pixel for an image without a width')
	test.end()
})
