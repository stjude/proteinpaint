import type { ColorMap, FormattedCell2Sample, SingleCellRange } from '#types'
import { getCoordinate, calculatePadding, xAxisOffSet, yAxisOffSet } from '#shared'
import { scaleLinear } from 'd3-scale'
import { rgb } from 'd3-color'
//Note: use .js extension for imports on server side to avoid tsc error about "Cannot find module"
import { refColor } from '#routes/termdb.sampleScatter.js'
import { SINGLECELL_GENE_EXPRESSION, SINGLECELL_NUMERIC_VALUE } from '#types'
import { ImageData } from 'skia-canvas'
import { makeCanvas, canvasToURL } from '#src/canvas.ts'
import { rasterizeDiscs, maxDiscImagePixels } from './rasterizeDiscs.ts'

export async function renderCellsImage(
	q /*:TermdbSingleCellPlotsRequest*/,
	samples: FormattedCell2Sample[],
	colorMap: ColorMap,
	range: SingleCellRange,
	termType: string,
	colorDomain?: [number, number],
	/** names to draw over the image, at positions in the coordinates of the cells. They are not drawn
	here: their positions in the image are returned, and the client draws them as text */
	labels?: { text: string; x: number; y: number }[]
) {
	const settings = q.canvasSettings
	const dpr = settings.devicePixelRatio || 1
	const extraSpaceX = calculatePadding(settings.minXScale, settings.maxXScale, range.xMin, range.xMax) //extra space added to avoid clipping the particles on the X axis
	const extraSpaceY = calculatePadding(settings.minYScale, settings.maxYScale, range.yMin, range.yMax) //extra space added to avoid clipping the particles on the Y axis
	const width = settings.width + xAxisOffSet + extraSpaceX + 20
	const height = settings.height + yAxisOffSet + extraSpaceY + 20

	/* the canvas is at the device pixel size, which may be at a lower devicePixelRatio than requested: the one
	that keeps the image within the size that the cells can be painted into, which makeCanvas() may lower
	further. The client shows the image at its css size, so a large plot is less sharp instead of failing */
	const { canvas, ctx, devicePixelRatio } = makeCanvas(width, height, fitDevicePixelRatio(width, height, dpr))

	//This accounts for user defined min and max scales values
	const xScale = scaleLinear()
		.domain([range.xMin - extraSpaceX, range.xMax + extraSpaceX])
		.range([xAxisOffSet, settings.width + xAxisOffSet])
	const yScale = scaleLinear()
		.domain([range.yMax + extraSpaceY, range.yMin - extraSpaceY])
		.range([yAxisOffSet, settings.height + yAxisOffSet])

	let colorGenerator
	const domain = colorDomain || [range.geMin, range.geMax]
	if (Number.isFinite(domain[0]) && Number.isFinite(domain[1])) {
		colorGenerator = scaleLinear().domain(domain).clamp(!!colorDomain).range([settings.startColor, settings.stopColor])
	}
	const getCategoryColor = (sample: FormattedCell2Sample) => colorMap[sample.category]?.color || refColor
	const color = (sample: FormattedCell2Sample) => {
		if (q?.coordTWs?.length > 0) return getCategoryColor(sample)
		if (termType == SINGLECELL_NUMERIC_VALUE && q.colorTW?.q.mode == 'continuous') {
			return colorGenerator ? colorGenerator(Number(sample.category)) : settings.startColor
		}
		if (termType == SINGLECELL_GENE_EXPRESSION) {
			if (!Number.isFinite(sample.geneExp)) return settings.startColor
			if (sample.geneExp! > range.geMax!) return settings.stopColor
			if (!colorGenerator) return settings.startColor
			return colorGenerator(sample.geneExp)
		}
		return getCategoryColor(sample)
	}
	const x = (sample: FormattedCell2Sample) => {
		const tmp = getCoordinate(sample.x, settings.minXScale, settings.maxXScale)
		return xScale(tmp)
	}
	const y = (sample: FormattedCell2Sample) => {
		const tmp = getCoordinate(sample.y, settings.minYScale, settings.maxYScale)
		return yScale(tmp)
	}
	/* every cell is drawn, as a disc at its position in device pixels. The discs are painted into the pixels
	of the image instead of as one canvas path per cell, which takes much longer for a plot of many cells */
	if (canvas.width >= 1 && canvas.height >= 1) {
		const xs = new Float64Array(samples.length)
		const ys = new Float64Array(samples.length)
		const colors = new Uint32Array(samples.length)
		const palette: [number, number, number][] = []
		const color2idx = new Map<string, number>()
		for (const [i, sample] of samples.entries()) {
			xs[i] = x(sample) * devicePixelRatio
			ys[i] = y(sample) * devicePixelRatio
			const c = color(sample)
			let idx = color2idx.get(c)
			if (idx === undefined) {
				idx = palette.length
				color2idx.set(c, idx)
				palette.push(getRgb(c))
			}
			colors[i] = idx
		}
		const pixels = rasterizeDiscs({
			width: canvas.width,
			height: canvas.height,
			xs,
			ys,
			colors,
			palette,
			radius: settings.radius * devicePixelRatio,
			opacity: settings.opacity
		})
		ctx.putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0)
	}

	return {
		src: await canvasToURL(canvas),
		canvasWidth: width,
		canvasHeight: height,
		...(labels?.length ? { labels: labels.map(l => ({ text: l.text, x: x(l as any), y: y(l as any) })) } : {})
	}
}

/** the devicePixelRatio, lowered as needed for an image of width x height css pixels to have at most
maxDiscImagePixels device pixels */
function fitDevicePixelRatio(width: number, height: number, devicePixelRatio: number): number {
	if (!(width * height > 0)) return devicePixelRatio
	return Math.min(devicePixelRatio, Math.sqrt(maxDiscImagePixels / (width * height)))
}

/** the channels of a css color, each an integer from 0 to 255, as in the string that d3 makes of the color:
a color that it cannot parse is black. The opacity of the color is not used, the cells have the one of the plot */
function getRgb(color: string): [number, number, number] {
	const c = rgb(color)
	const channel = (v: number) => Math.max(0, Math.min(255, Math.round(v) || 0))
	return [channel(c.r), channel(c.g), channel(c.b)]
}
