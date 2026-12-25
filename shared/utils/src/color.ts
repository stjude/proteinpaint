/*
	Color sequences for an arbitrary number of categorical values, where each color contrasts
	with the colors before it. So the first k colors of a sequence are a good palette for k
	categories, and a category keeps its color when more categories are added.

	Contrast is measured in the OKLab color space, where the straight-line distance of two colors
	approximates how different they look. Equal steps of an HSL hue angle do not: the greens
	between 90 and 150 look alike, and a yellow is much lighter than a blue of the same HSL lightness.

	contrastColors()  picks each next color as the one farthest from all colors picked so far
	hueStepColors()   cheaper: walks the hue circle as 0, 120, 240, then the angles between, and so on
	colorDistance()   the perceived difference of two colors, to check a palette
*/

export type ContrastColorsOpts = {
	/** range of OKLCH lightness, 0 (black) to 1 (white); narrow it to keep colors readable on the background */
	lightness?: [number, number]
	/** range of OKLCH chroma, 0 (gray) to about 0.3 (most vivid); raise the minimum to avoid grayish colors */
	chroma?: [number, number]
	/** degrees between candidate hues; smaller is slower, with slightly better spacing */
	hueStep?: number
	/** number of lightness levels in the range */
	lightnessSteps?: number
	/** number of chroma levels in the range */
	chromaSteps?: number
	/** more than 1 favors colors that differ in lightness, less than 1 favors colors that differ in hue */
	lightnessWeight?: number
	/** hex colors to start the sequence with, such as colors that are already assigned */
	seeds?: string[]
	/** hex colors to stay away from but not return, such as the background */
	avoid?: string[]
}

export type HueStepColorsOpts = {
	/** hue angle of the first color, in degrees of the OKLCH hue circle */
	startHue?: number
	/** lightness levels to cycle through, one per color, so that hue neighbors also differ in lightness */
	lightness?: number[]
	/** OKLCH chroma; reduced for a color where the screen cannot show it */
	chroma?: number
}

type Lab = [number, number, number]
type Candidate = { hex: string; lab: Lab }

/*
	Returns n hex colors. Each color is the candidate that is farthest, in OKLab, from the nearest
	of the colors before it (greedy farthest-point selection), which keeps the minimum contrast
	of the first k colors high for every k.
*/
export function contrastColors(n: number, opts: ContrastColorsOpts = {}): string[] {
	const lightnessWeight = opts.lightnessWeight ?? 1
	const scale = (lab: Lab): Lab => [lab[0] * lightnessWeight, lab[1], lab[2]]
	const candidates = getCandidates(opts).map(c => ({ hex: c.hex, lab: scale(c.lab) }))
	const seeds = (opts.seeds || []).slice(0, n)
	const anchors = [...seeds, ...(opts.avoid || ['#ffffff'])].map(hex => scale(hexToOklab(hex)))

	// nearest[i] is the distance of candidate i to the closest color that is picked or avoided
	const nearest = candidates.map(c => Math.min(Infinity, ...anchors.map(a => distance(c.lab, a))))
	const colors = [...seeds]
	while (colors.length < n) {
		const i = indexOfMax(nearest)
		if (i == -1 || nearest[i] == 0) break // out of candidates
		const picked = candidates[i]
		colors.push(picked.hex)
		for (const [j, c] of candidates.entries()) nearest[j] = Math.min(nearest[j], distance(c.lab, picked.lab))
	}
	// more colors were requested than there are candidates: repeat the sequence
	for (let i = 0; colors.length < n; i++) colors.push(colors[i])
	return colors
}

/*
	Returns n hex colors by walking the OKLCH hue circle in thirds and then in the angles between:
	0, 120, 240, 60, 180, 300, 30, 150, ... Consecutive colors also step through the lightness levels,
	since later hues land close to earlier ones.
*/
export function hueStepColors(n: number, opts: HueStepColorsOpts = {}): string[] {
	const startHue = opts.startHue ?? 30
	const lightness = opts.lightness?.length ? opts.lightness : [0.62, 0.8, 0.45]
	const chroma = opts.chroma ?? 0.17
	const colors: string[] = []
	for (let i = 0; i < n; i++) {
		const round = Math.floor(i / 3)
		const hue = startHue + 120 * (i % 3) + 120 * bisect(round)
		colors.push(oklchToHex(lightness[round % lightness.length], chroma, hue).hex)
	}
	return colors
}

/** The perceived difference of two hex colors: 0 for the same color, about 1 for black and white */
export function colorDistance(hex1: string, hex2: string): number {
	return distance(hexToOklab(hex1), hexToOklab(hex2))
}

/** The smallest colorDistance() of any two colors in the list: how alike its two most similar colors are */
export function minColorDistance(colors: string[]): number {
	let min = Infinity
	for (let i = 0; i < colors.length; i++) {
		for (let j = i + 1; j < colors.length; j++) min = Math.min(min, colorDistance(colors[i], colors[j]))
	}
	return min
}

/************
   helpers
************/

// the colors to pick from: a grid of hue, lightness and chroma, without the ones a screen cannot show
function getCandidates(opts: ContrastColorsOpts): Candidate[] {
	const lightness = levels(opts.lightness || [0.45, 0.85], opts.lightnessSteps ?? 5)
	const chroma = levels(opts.chroma || [0.08, 0.26], opts.chromaSteps ?? 3)
	const hueStep = Math.max(1, opts.hueStep ?? 10)
	const byHex = new Map<string, Candidate>()
	for (const l of lightness) {
		for (const c of chroma) {
			for (let h = 0; h < 360; h += hueStep) {
				const color = oklchToHex(l, c, h)
				// the chroma was reduced to fit the screen: skip if that made it too gray
				if (color.chroma < chroma[0]) continue
				byHex.set(color.hex, { hex: color.hex, lab: hexToOklab(color.hex) })
			}
		}
	}
	return [...byHex.values()]
}

function levels([min, max]: [number, number], steps: number): number[] {
	if (steps < 2 || min == max) return [(min + max) / 2]
	return Array.from({ length: steps }, (_, i) => min + ((max - min) * i) / (steps - 1))
}

// 0, 1/2, 1/4, 3/4, 1/8, 5/8, ...: each value is in the middle of a gap that the earlier values left
function bisect(i: number): number {
	let value = 0
	for (let fraction = 0.5; i > 0; i = Math.floor(i / 2), fraction /= 2) value += (i % 2) * fraction
	return value
}

function indexOfMax(values: number[]): number {
	let index = -1
	for (const [i, v] of values.entries()) if (index == -1 || v > values[index]) index = i
	return index
}

function distance(a: Lab, b: Lab): number {
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

// hex is #rgb or #rrggbb
function hexToOklab(hex: string): Lab {
	const h = hex.trim().replace(/^#/, '')
	const full = h.length == 3 ? [...h].map(c => c + c).join('') : h
	if (!/^[0-9a-f]{6}$/i.test(full)) throw new Error(`not a hex color: '${hex}'`)
	const [r, g, b] = [0, 2, 4].map(i => toLinear(parseInt(full.slice(i, i + 2), 16) / 255))
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
	]
}

// reduces the chroma until the color is one that an sRGB screen can show
function oklchToHex(lightness: number, chroma: number, hue: number): { hex: string; chroma: number } {
	const radians = (hue * Math.PI) / 180
	for (let c = chroma; c > 0; c -= 0.005) {
		const rgb = oklabToLinearRgb([lightness, c * Math.cos(radians), c * Math.sin(radians)])
		if (rgb.every(v => v >= -0.0005 && v <= 1.0005)) return { hex: rgbToHex(rgb), chroma: c }
	}
	return { hex: rgbToHex(oklabToLinearRgb([lightness, 0, 0])), chroma: 0 }
}

function oklabToLinearRgb([L, a, b]: Lab): number[] {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
	]
}

function rgbToHex(linearRgb: number[]): string {
	const toByte = (v: number) => Math.round(255 * fromLinear(Math.min(1, Math.max(0, v))))
	return '#' + linearRgb.map(v => toByte(v).toString(16).padStart(2, '0')).join('')
}

function toLinear(v: number): number {
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function fromLinear(v: number): number {
	return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
}
