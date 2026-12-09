import { scaleLinear } from 'd3-scale'
import * as d3axis from 'd3-axis'
import { select } from 'd3-selection'
import {
	Menu,
	icons,
	axisstyle,
	table2col,
	showResultsTable,
	createLollipopFromGene,
	DataPointInteractions,
	drawHoverShapes,
	type ActionMenuItem
} from '#dom'
import { to_svg } from '#src/client'
import type { ManhattanPoint } from './manhattanTypes'

/**
 * Creates an interactive Manhattan plot on top of a PNG background plot image.
 *
 * @param {Object} div - div element to contain the plot
 * @param {Object} data - Plot data
 * @param {Object} settings - Display configuration options:
 *   @param {number} [settings.plotWidth=500] - Plot area width
 *   @param {number} [settings.plotHeight=200] - Plot area height
 *   @param {boolean} [settings.showLegend=true] - Whether to display legend
 *   @param {boolean} [settings.showDownload=true] - Whether to show download button
 *   @param {boolean} [settings.showInteractiveDots=true] - Whether to show hoverable data points
 *   @param {number} [settings.yAxisX=70] - Y-axis positioning
 *   @param {number} [settings.yAxisSpace=40] - Space between Y-axis and plot
 *   @param {number} [settings.yAxisY=40] - Top margin
 *   @param {number} [settings.fontSize=12] - Base font size
 *   @param {number} [settings.pngDotRadius=2] - Radius of dots in PNG plot
 *   @param {number} [settings.legendItemWidth=80] - Horizontal space per legend item
 *   @param {number} [settings.legendDotRadius=3] - Size of legend dots
 *   @param {number} [settings.legendRightOffset=15] - Offset from right edge
 *   @param {number} [settings.legendTextOffset=12] - Distance between dot and text
 *   @param {number} [settings.legendVerticalOffset=4] - Vertical offset for legend items
 *   @param {number} [settings.legendFontSize=12] - Font size for legend text
 *   @param {number} [settings.interactiveDotRadius=2] - Radius of interactive dots
 *   @param {number} [settings.xAxisLabelPad=20] - Amount of padding we give for x-axis title padding
 *   @param {number} [settings.interactiveDotStrokeWidth=1] - Stroke width for interactive dots
 *   @param {string} [settings.axisColor='#545454'] - Color for y-axis
 *   @param {boolean} [settings.showYAxisLine=true] - Whether to show y-axis line
 *   @param {number} [settings.interactiveDotsCap=5000] - Interactive dots cap
 *   @param {number} [settings.maxTooltipGenes=5] - Maximum number of genes to show in tooltip
 * @param {Object} [app] - Optional app context for dispatching events
 *
 *
 * @description
 * Renders a genomic Manhattan plot by overlaying interactive elements on the base PNG plot image.
 * Features include chromosome labels, legend, hoverable data points with tooltips,
 * and proper axis scaling. The plot combines a static PNG plot image of all points with dynamic SVG elements
 * including axes, labels, legend, and top genes (represented as interactive dots) for detailed information on hover.
 */

/** What a caller other than GRIN2 supplies: the plot is drawn the same way, but what a dot IS --
 * what its tooltip says, what clicking it offers, what the axis is called -- belongs to the caller.
 * Every field is optional and defaults to the GRIN2 behaviour, so GRIN2 passes nothing. */
export type ManhattanCustom<T = any> = {
	title?: string
	yAxisLabel?: string
	/** legend entries; default derives one per point `type` from the data. `hollow` draws the
	 * swatch as an open circle, for a plot whose dots are drawn that way */
	legend?: { label: string; color: string; hollow?: boolean }[]
	itemNoun?: string
	renderSingleHoverTooltip?: (d: T, container: any) => void
	buildMultiHitTableData?: (dots: T[]) => { columns: any[]; rows: any[] }
	/** Given, clicking a dot opens the standard action menu (buttons over the info table) rather
	 * than GRIN2's lollipop launch; multi-hit clicks open the standard pick-a-row menu. */
	getActions?: (d: T) => ActionMenuItem[]
	renderSingleHitInfo?: (d: T, container: any) => void
	getRowKey?: (d: T) => string
	/** Names to write beside some of the points, the first ones first: a name that would cover one already written
	 * is left out, see placeLabels(). */
	labels?: { point: { pixel_x: number; pixel_y: number }; text: string }[]
	/** Larger circles over some of the points, for the few that stand for many: filled with their color, or open
	 * when `hollow` */
	marks?: { point: { pixel_x: number; pixel_y: number }; color: string; hollow?: boolean }[]
	/** see DataPointInteractionsOpts.onHover */
	onHover?: (dots: T[]) => void
}

/** Returned by plotManhattan: the live points, and a way to ring some of them from outside -- for a
 * hover on another plot showing the same items. Separate from the plot's own hover layer, so the two
 * never erase each other. */
export type ManhattanHandle = {
	points: any[]
	highlight: (dots: any[]) => void
	/** Removes the plot's hover and click menus, which are in <body> and so outlive the plot's holder. To call
	 * before the plot is drawn again or its holder is removed. */
	destroy: () => void
}

/** Where the names of some points go, in the plot's pixels: each to the right of its point, or to its left where
 * that is free and the right is not. The names are taken in order, and one is left out when on either side it would
 * leave the plot, or cover a name already placed or another of the points to name. A name's width is taken as 0.6 of
 * the font size a letter, which is about that of the plot's font. */
export function placeLabels(
	labels: { point: { pixel_x: number; pixel_y: number }; text: string }[],
	layout: { plotWidth: number; gap: number; fontSize: number }
) {
	type Box = [number, number, number, number]
	const overlap = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
	const half = layout.fontSize / 2
	// the points themselves, each the size of the gap that a name keeps from its own
	const dots = labels.map(
		({ point: p }): Box => [
			p.pixel_x - layout.gap,
			p.pixel_y - layout.gap,
			p.pixel_x + layout.gap,
			p.pixel_y + layout.gap
		]
	)
	const placed: { text: string; x: number; y: number; anchor: 'start' | 'end'; box: Box }[] = []
	for (const [i, { point, text }] of labels.entries()) {
		const width = text.length * layout.fontSize * 0.6
		for (const anchor of ['start', 'end'] as const) {
			const left = anchor == 'start' ? point.pixel_x + layout.gap : point.pixel_x - layout.gap - width
			const box: Box = [left, point.pixel_y - half, left + width, point.pixel_y + half]
			if (box[0] < 0 || box[2] > layout.plotWidth) continue
			if (placed.some(p => overlap(box, p.box)) || dots.some((d, j) => j != i && overlap(box, d))) continue
			placed.push({ text, x: anchor == 'start' ? left : left + width, y: point.pixel_y, anchor, box })
			break
		}
	}
	return placed
}

/** Layout settings shared by every caller. GRIN2 keeps its own copy in its settings (they are
 * part of its persisted state); a caller without such state spreads these. */
export const manhattanLayoutDefaults = {
	plotWidth: 1000,
	plotHeight: 400,
	pngDotRadius: 2,
	yAxisX: 70,
	yAxisY: 40,
	yAxisSpace: 20,
	xAxisLabelPad: 30,
	yAxisPad: 5,
	axisColor: '#545454',
	showYAxisLine: true,
	fontSize: 12,
	showLegend: true,
	legendItemWidth: 80,
	legendDotRadius: 3,
	legendRightOffset: 15,
	legendTextOffset: 12,
	legendVerticalOffset: 4,
	legendFontSize: 12,
	showInteractiveDots: true,
	interactiveDotRadius: 2,
	interactiveDotStrokeWidth: 1,
	showDownload: true,
	interactiveDotsCap: 5000,
	maxTooltipGenes: 5
}

export function plotManhattan(
	div: any,
	data: any,
	settings: any,
	app?: any,
	custom: ManhattanCustom = {}
): ManhattanHandle {
	const handle: ManhattanHandle = { points: [], highlight: () => {}, destroy: () => geneTip.destroy() }
	// Get our settings
	settings = {
		...settings
	}

	// Check size of interactive data. Ranked by |y| so a signed plot (hypomethylation below the
	// line) keeps its strongest dots on both sides rather than only the positive ones.
	let interactivePoints = data.plotData.points
	if (data.plotData.points.length > settings.interactiveDotsCap) {
		interactivePoints = data.plotData.points
			.sort((a: any, b: any) => Math.abs(b.y) - Math.abs(a.y))
			.slice(0, settings.interactiveDotsCap)
	}
	// A signed plot has y_min below zero, and a zero line: mid-plot, or where the server's range puts it.
	const signed = data.plotData.y_min < 0

	// Set the  positioning up for download button to work properly
	div.style('position', 'relative')

	// Hover tooltip menu — DataPointInteractions writes into this on hover.
	const geneTip = new Menu({ padding: '' })

	const svg = div
		.append('svg')
		.attr('data-testid', 'sjpp-manhattan')
		.attr('width', settings.plotWidth + 2 * settings.pngDotRadius + settings.yAxisX + settings.yAxisSpace)
		.attr('height', settings.plotHeight + 2 * settings.pngDotRadius + settings.yAxisY * 4) // Extra space for x-axis labels, legend, and title

	// Add y-axis
	// yPlot       → full padded scale, aligns exactly with PNG coordinates
	// yAxisScale  → trimmed scale for axis labels, ignores PNG padding
	// --- Y-Axis Setup ---
	// This section builds two linked scales:
	//
	//   1) yPlot       → full PNG-aligned scale (includes padding added by Rust)
	//   2) yAxisScale  → visual axis scale (no padding; shows only real data values)
	//
	// The reason for two scales is that the PNG image itself was rendered
	// with top/bottom padding for dot radius. We need one scale to stay
	// pixel-perfect with the PNG (for dots, overlays, etc.), and another
	// scale to make the visible y-axis line up only with the *real* data region.

	// 1) yPlot: true positioning scale used for all pixel-aligned elements
	//    - Domain = padded range from Rust (includes buffer above/below real data)
	//    - Range  = full PNG pixel height (0 is top, png_height is bottom)
	const yPlot = scaleLinear()
		.domain([data.plotData.y_min, data.plotData.y_max]) // padded domain from Rust
		.range([settings.plotHeight + 2 * settings.pngDotRadius, 0]) // full PNG height

	// 2) yAxisScale: used only for the visible axis labels/ticks
	//    - Domain = true data values (no padding)
	//    - Range  = subset of pixel space between yPlot(0) and yPlot(realMax [data.plotData.y_max - data.plotData.png_dot_radius])
	//               so the axis sits entirely within the real data area
	// the PNG pads its y range by the dot radius; older renders had that padding equal the radius
	// in y units, newer ones state it
	const yPad = data.plotData.y_pad ?? settings.pngDotRadius
	const yAxisLow = signed ? data.plotData.y_min + yPad : 0
	const yAxisScale = scaleLinear()
		.domain([yAxisLow, data.plotData.y_max - yPad])
		.range([yPlot(yAxisLow), yPlot(data.plotData.y_max - yPad)])

	// Axis group
	const axisG = svg
		.append('g')
		.attr('transform', `translate(${settings.yAxisX + settings.yAxisSpace - settings.yAxisPad},${settings.yAxisY})`)

	axisG.call(
		d3axis.axisLeft(yAxisScale).tickSizeOuter(0) // removes top/bottom cap lines for clean look
	)

	axisstyle({
		axis: axisG,
		color: settings.axisColor,
		fontsize: settings.fontSize + 2,
		showline: settings.showYAxisLine
	})

	// Add y-axis label
	svg
		.append('text')
		.attr('x', -((settings.plotHeight + 2 * settings.pngDotRadius) / 2) - settings.yAxisY)
		.attr('y', settings.yAxisX / 2)
		.attr('transform', 'rotate(-90)')
		.attr('text-anchor', 'middle')
		.attr('font-size', `${settings.fontSize + 4}px`)
		.attr('fill', 'black')
		.text((custom.yAxisLabel ?? '-log₁₀(q-value)') + (data.plotData.has_capped_points ? ' [capped]' : ''))

	// Add png image
	svg
		.append('image')
		.attr('transform', `translate(${settings.yAxisX + settings.yAxisSpace},${settings.yAxisY})`)
		.attr('width', settings.plotWidth + 2 * settings.pngDotRadius)
		.attr('height', settings.plotHeight + 2 * settings.pngDotRadius)
		.attr('href', `data:image/png;base64,${data.pngImg || data.png}`)

	// Larger circles over some points, under their names and the hover layer
	const markRadius = settings.pngDotRadius + 2
	if (custom.marks?.length) {
		const marks = svg
			.append('g')
			.attr('data-testid', 'sjpp-manhattan-marks')
			.attr('transform', `translate(${settings.yAxisX + settings.yAxisSpace},${settings.yAxisY})`)
			.style('pointer-events', 'none')
		for (const m of custom.marks) {
			marks
				.append('circle')
				.attr('cx', m.point.pixel_x)
				.attr('cy', m.point.pixel_y)
				.attr('r', markRadius)
				// the white of an open circle, and the white edge of a filled one, keep it apart from the dots under it
				.attr('fill', m.hollow ? 'white' : m.color)
				.attr('stroke', m.hollow ? m.color : 'white')
				.attr('stroke-width', m.hollow ? 1.5 : 1)
		}
	}

	// Names beside some points, under the hover layer
	if (custom.labels?.length) {
		const fontSize = settings.fontSize
		const names = svg
			.append('g')
			.attr('transform', `translate(${settings.yAxisX + settings.yAxisSpace},${settings.yAxisY})`)
			.attr('font-size', `${fontSize}px`)
			.style('pointer-events', 'none')
		const placed = placeLabels(custom.labels, {
			plotWidth: settings.plotWidth + 2 * settings.pngDotRadius,
			// clear of a mark, which is larger than its point
			gap: (custom.marks?.length ? markRadius + 1 : settings.pngDotRadius) + 3,
			fontSize
		})
		for (const l of placed) {
			names
				.append('text')
				.attr('x', l.x)
				.attr('y', l.y)
				.attr('dy', '0.35em')
				.attr('text-anchor', l.anchor)
				// a white edge, so that a name over other points stays readable
				.attr('paint-order', 'stroke')
				.attr('stroke', 'white')
				.attr('stroke-width', 3)
				.attr('fill', 'black')
				.text(l.text)
		}
	}

	// Create scales for positioning elements
	const xScale = scaleLinear()
		.domain([-data.plotData.x_buffer, data.plotData.total_genome_length + data.plotData.x_buffer])
		.range([0, settings.plotWidth + 2 * settings.pngDotRadius])

	// Add interactive dots layer
	if (settings.showInteractiveDots && data.plotData.points && data.plotData.points.length > 0) {
		// Hover-ring layer — `pointer-events: none` so rings never intercept clicks.
		const hoverLayer = svg
			.append('g')
			.attr('transform', `translate(${settings.yAxisX + settings.yAxisSpace},${settings.yAxisY})`)
			.style('pointer-events', 'none')

		// Cover as a sibling HTML div positioned over the plot area — avoids
		// the mouse-event quirks of nesting inside SVG.
		const cover = select(svg.node().parentNode as HTMLElement)
			.append('div')
			.style('position', 'absolute')
			.style('left', `${settings.yAxisX + settings.yAxisSpace}px`)
			.style('top', `${settings.yAxisY}px`)
			.style('width', `${settings.plotWidth + 2 * settings.pngDotRadius}px`)
			.style('height', `${settings.plotHeight + 2 * settings.pngDotRadius}px`)
			.style('pointer-events', 'all')

		// Circle as an SVG path so it flows through the generic `drawHoverShapes`.
		const circlePath = (r: number) => `M${r},0 A${r},${r} 0 1,1 ${-r},0 A${r},${r} 0 1,1 ${r},0 Z`

		const linkedLayer = svg
			.append('g')
			.attr('transform', `translate(${settings.yAxisX + settings.yAxisSpace},${settings.yAxisY})`)
			.style('pointer-events', 'none')
		handle.points = interactivePoints
		handle.highlight = dots =>
			drawHoverShapes(
				linkedLayer,
				dots.map(d => ({
					path: circlePath(settings.pngDotRadius + 2),
					transform: `translate(${d.pixel_x},${d.pixel_y})`,
					stroke: 'black',
					strokeWidth: 2
				}))
			)

		const grin2Hover = (d: ManhattanPoint, container: any) => {
			const table = table2col({ holder: container.append('div'), margin: '10px' })
			table.addRow('Gene', d.gene)
			table.addRow('Position', `${d.chrom}:${d.start}-${d.end}`)
			const [t1, t2] = table.addRow()
			t1.text('Type')
			t2.html(`<span style="color:${d.color}">●</span> ${d.type.charAt(0).toUpperCase() + d.type.slice(1)}`)
			table.addRow('Q-value', d.q_value.toPrecision(3))
			table.addRow('Subject count', d.nsubj)
		}
		const grin2Table = (dots: ManhattanPoint[]) => ({
			columns: [
				{ label: 'Gene' },
				{ label: 'Position' },
				{ label: 'Type' },
				{ label: 'Q-value', sortable: true },
				{ label: 'Subject count', sortable: true }
			],
			rows: dots.map(d => [
				{ value: d.gene },
				{ value: `${d.chrom}:${d.start}-${d.end}` },
				{
					html: `<span style="color:${d.color}">●</span> ${d.type.charAt(0).toUpperCase() + d.type.slice(1)}`
				},
				{ value: d.q_value.toPrecision(3) },
				{ value: d.nsubj }
			])
		})

		const interactions = new DataPointInteractions<ManhattanPoint>({
			cover,
			hoverLayer,
			hoverTip: geneTip,
			points: interactivePoints,
			getX: d => d.pixel_x,
			getY: d => d.pixel_y,
			hitRadius: settings.pngDotRadius + 3,
			toHoverSpec: d => ({
				path: circlePath(settings.pngDotRadius),
				transform: `translate(${d.pixel_x},${d.pixel_y})`,
				fill: 'none',
				stroke: 'black',
				strokeWidth: settings.interactiveDotStrokeWidth
			}),
			maxTooltipRows: settings.maxTooltipGenes,
			onHover: custom.onHover,
			itemNoun: custom.itemNoun ?? 'gene',
			renderSingleHoverTooltip: custom.renderSingleHoverTooltip ?? grin2Hover,
			buildMultiHitTableData: custom.buildMultiHitTableData ?? grin2Table,
			// A caller with actions gets the module's standard click flow: an action menu for one
			// dot, a pick-a-row menu for several. Without one, GRIN2's behaviour below.
			...(custom.getActions
				? {
						getActions: custom.getActions,
						renderSingleHitInfo: custom.renderSingleHitInfo ?? custom.renderSingleHoverTooltip,
						getRowKey: custom.getRowKey
				  }
				: {
						// Manhattan single-click goes straight to a lollipop launch — no menu.
						// Release hover-suppression immediately so the cursor's next move re-engages.
						onSingleClick: (d, _event, ctx) => {
							ctx.dismiss()
							if (app && d.gene) createLollipopFromGene(d.gene, app)
						},
						// Manhattan multi-click shows showResultsTable directly with `app + clickMenu`
						// so the table renders inline Matrix/Lollipop buttons. Reuses the module's
						// clickMenu so its onHide cleanup (clear flag, clear hover) fires on dismiss.
						// Content is built BEFORE show2 so Menu can measure the populated rect for
						// its right-edge clamp — otherwise the wide table is placed at cursor+offsetX
						// and extends off the right edge of the viewport.
						onMultiClick: (dots, event, ctx) => {
							if (!app) {
								ctx.dismiss()
								return
							}
							ctx.clickMenu.clear()
							const holder = ctx.clickMenu.d.append('div').style('margin', '10px')
							showResultsTable({ tableDiv: holder, hits: dots, app, clickMenu: ctx.clickMenu })
							ctx.clickMenu.show2(event.clientX, event.clientY)
						}
				  })
		})

		interactions.attach()
		handle.destroy = () => {
			interactions.destroy()
			geneTip.destroy()
		}
	}

	// One chromosome: a position axis in Mb, since a lone chromosome label says nothing about where
	const chroms = Object.entries(data.plotData.chrom_data || {}) as [string, any][]
	const oneChrom = chroms.length == 1 ? chroms[0] : undefined
	if (oneChrom) {
		const [, chromData] = oneChrom
		const xAxisG = svg
			.append('g')
			.attr(
				'transform',
				`translate(${settings.yAxisX + settings.yAxisSpace},${
					settings.yAxisY + settings.plotHeight + 2 * settings.pngDotRadius
				})`
			)
			.call(
				d3axis
					.axisBottom(xScale.copy().domain(xScale.domain().map(v => (v - chromData.start) / 1e6)))
					.ticks(8)
					.tickSizeOuter(0)
			)
		axisstyle({ axis: xAxisG, color: settings.axisColor, fontsize: settings.fontSize + 2 })
	} else if (data.plotData.chrom_data) {
		// Add chromosome labels
		const chromLabelY = settings.plotHeight + 2 * settings.pngDotRadius + settings.yAxisY + 10

		chroms.forEach(([chrom, chromData]) => {
			const chromLabel = chrom.replace('chr', '')

			// Skip chrM
			if (chromLabel === 'M') return

			// Calculate center position for label
			const centerPos = settings.yAxisX + settings.yAxisSpace + xScale(chromData.center)

			// Append chromosome label
			svg
				.append('text')
				.attr('x', centerPos)
				.attr('y', chromLabelY)
				.attr('text-anchor', 'middle')
				.attr('font-size', `${settings.fontSize + 2}px`)
				.text(chromLabel)
		})
	}

	// Add x-axis label
	svg
		.append('text')
		.attr('x', settings.yAxisX + settings.yAxisSpace + (settings.plotWidth + 2 * settings.pngDotRadius) / 2)
		.attr(
			'y',
			// below the Mb tick labels, which the chromosome names it replaces did not have
			settings.plotHeight + 2 * settings.pngDotRadius + settings.yAxisY + settings.xAxisLabelPad + (oneChrom ? 14 : 0)
		)
		.attr('text-anchor', 'middle')
		.attr('font-size', `${settings.fontSize + 4}px`)
		.attr('fill', 'black')
		.text(oneChrom ? `${oneChrom[0]} position (Mb)` : 'Chromosomes')

	// Add title
	const title = svg
		.append('text')
		.attr('x', settings.yAxisX + settings.yAxisSpace)
		.attr('y', settings.yAxisY / 2)
		.attr('font-weight', 'bold')
		.attr('font-size', `${settings.fontSize + 2}px`)
		.text(custom.title ?? 'Manhattan Plot')
	// the download icon follows the title, whatever its length; 108 was the width of the default
	const titleWidth = (title.node() as SVGTextElement).getBBox?.().width || 100

	if (settings.showDownload) {
		const downloadDiv = div
			.append('div')
			.style('position', 'absolute')
			.style('top', '5px')
			.style('left', `${settings.yAxisX + settings.yAxisSpace + titleWidth + 8}px`)

		icons['download'](downloadDiv, {
			width: 16,
			height: 16,
			title: 'Download Manhattan plot',
			handler: () =>
				downloadManhattanSvg(
					svg.node() as SVGSVGElement,
					`manhattan_plot_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5)}`
				)
		})
	}

	// Generate legend data: the caller's, or one entry per point type
	const mutationTypes = [...new Set(data.plotData.points.map((p: any) => p.type).filter(Boolean))]
	const legendData: { type: string; color: string; hollow?: boolean }[] =
		custom.legend?.map(l => ({ type: l.label, color: l.color, hollow: l.hollow })) ??
		mutationTypes.map(type => {
			const point = data.plotData.points.find((p: any) => p.type === type)
			return {
				type: String(type).charAt(0).toUpperCase() + String(type).slice(1),
				color: point?.color
			}
		})

	// Add legend
	if (settings.showLegend && legendData.length > 0) {
		const plotLeft = settings.yAxisX + settings.yAxisSpace
		const plotWidth = settings.plotWidth + 2 * settings.pngDotRadius
		const rowHeight = settings.legendFontSize + 8
		const legend = svg.append('g').attr('data-testid', 'sjpp-manhattan-legend')
		let x = 0
		let row = 0
		let width = 0
		for (const item of legendData) {
			const g = legend.append('g')
			g.append('circle')
				.attr('cx', 8)
				.attr('r', settings.legendDotRadius)
				.attr('fill', item.hollow ? 'none' : item.color)
				.attr('stroke', item.hollow ? item.color : 'none')
			const text = g
				.append('text')
				.attr('x', 8 + settings.legendTextOffset)
				.attr('y', settings.legendVerticalOffset)
				.attr('font-size', `${settings.legendFontSize + 2}px`)
				.text(item.type)
			// a name longer than the width of an item takes the room that it needs
			const textWidth = (text.node() as SVGTextElement).getBBox?.().width || 0
			const itemWidth = Math.max(settings.legendItemWidth, 8 + settings.legendTextOffset + textWidth + 8)
			// on the next row, when the plot is not wide enough for one row
			if (x > 0 && x + itemWidth > plotWidth) {
				x = 0
				row++
			}
			g.attr('transform', `translate(${x},${row * rowHeight})`)
			x += itemWidth
			width = Math.max(width, x)
		}
		// right of the title; under the x-axis label when the title leaves it no room
		if (row == 0 && titleWidth + 30 + width + settings.legendRightOffset <= plotWidth)
			legend.attr(
				'transform',
				`translate(${plotLeft + plotWidth - width - settings.legendRightOffset},${settings.yAxisY / 2})`
			)
		else {
			const top =
				settings.plotHeight +
				2 * settings.pngDotRadius +
				settings.yAxisY +
				settings.xAxisLabelPad +
				(oneChrom ? 14 : 0) +
				24
			legend.attr('transform', `translate(${plotLeft + Math.max(0, (plotWidth - width) / 2)},${top})`)
			svg.attr('height', Math.max(Number(svg.attr('height')), top + row * rowHeight + 12))
		}
	}
	return handle
}

/** Save a Manhattan svg cropped to its drawn content: the svg reserves room below the plot for a
 * legend that may be absent. Clones it so the displayed plot is left as it is. */
export function downloadManhattanSvg(svgNode: SVGSVGElement, fileName: string) {
	const clone = svgNode.cloneNode(true) as SVGSVGElement
	const bbox = svgNode.getBBox()
	clone.setAttribute('width', bbox.width.toString())
	clone.setAttribute('height', bbox.height.toString())
	clone.setAttribute('viewBox', `${bbox.x} ${bbox.y} ${bbox.width} ${bbox.height}`)
	to_svg(clone, fileName, { apply_dom_styles: true })
}
