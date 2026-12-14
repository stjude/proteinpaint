import { getMaxLabelWidth } from '#dom'
import { select } from 'd3-selection'
import { line } from 'd3'
import { ScatterLegend } from './scatterLegend.js'
import { ScatterTooltip } from './scatterTooltip.js'
import { getTitle, getTwTitle } from './scatterLegend.js'
import { getTransformedName } from '#shared/continuousTransform.js'
import { ScatterZoom } from './scatterZoom.js'
import { renderCorrelation } from './scatterCorrelation.ts'
import type { Scatter } from '../scatter.js'
import type { ScatterModelBase } from '../model/ScatterModelBase'

export class ScatterViewModelBase {
	scatter: Scatter
	view: any
	model: ScatterModelBase
	interactivity: any
	legendvm: ScatterLegend
	scatterTooltip: ScatterTooltip
	scatterZoom: ScatterZoom
	canvas: any
	step: any
	legendHeight: any

	constructor(scatter: Scatter) {
		this.scatter = scatter
		this.view = scatter.view
		this.model = scatter.model
		this.interactivity = scatter.interactivity
		this.legendvm = new ScatterLegend(scatter)
		this.scatterTooltip = new ScatterTooltip(scatter)
		this.scatterZoom = new ScatterZoom(scatter)
	}

	render() {
		const chartDivs = this.view.dom.mainDiv.selectAll(':scope > div').data(this.model.charts, chart => chart?.id)
		chartDivs.exit().remove()
		chartDivs.each((chart, i, divs) => {
			const div = select(divs[i])
			this.renderChart(chart, div)
		})
		chartDivs
			.enter()
			.append('div')
			.style('vertical-align', 'top')
			.each((chart, i, divs) => {
				const div = select(divs[i])
				this.renderChart(chart, div)
			})
		if (!this.model.charts?.length) {
			// no data
			this.view.dom.bannerDiv.html(`<span>No visible scatter plot data to render</span>`).style('display', 'block')
			return
		} else {
			this.view.dom.bannerDiv.style('display', 'none')
		}
	}

	renderChart(chart, div, removePrevious = true) {
		const s = this.scatter.settings
		div
			.style('opacity', 0)
			.style('display', 'inline-block')
			.attr('data-testid', `sjpp-scatter-chart-div-${chart?.id ?? 'Default'}`)
		// hover/click are wired by ScatterTooltip onto chart.cover (see fillSvgSubElems), so that
		// the cursor — not whichever dot happens to be painted on top — decides what is picked

		chart.svg = div.select('svg').empty() ? div.append('svg') : div.select('svg')
		this.renderSVG(chart, s, removePrevious)
		div.transition().duration(s.duration).style('opacity', 1)
		chart.chartDiv = div
	}

	async renderSVG(chart, s, removePrevious) {
		const svg = chart.svg
		let step = Math.min((20 * 40) / chart.colorLegend.size, 25)
		if (step < 18) step = 18
		this.step = step
		let colorLegendSize = chart.colorLegend.size * step
		if (chart.colorLegend.get('Ref')?.sampleCount > 0) colorLegendSize += 60
		const scaleHeight = this.scatter.config.scaleDotTW ? 200 : 100
		this.legendHeight = Math.max(colorLegendSize, chart.shapeLegend.size * 25) + scaleHeight //legend step and header

		let fontSize = this.legendvm.getFontSize(chart, chart.colorLegend)

		/** Becomes the x offset for the shape legend.
		 * When in continuous mode, color scale renders with a
		 * default width of 150. */
		const labels: any = []

		if (this.scatter.config.colorTW) labels.push(getTwTitle(this.scatter.config.colorTW, 40) + ' COLOR')
		// a bySample plot colors dots by a file column (no colorTW); reserve legend width for it
		else if (this.scatter.config.colorColumn && this.scatter.config.bySample)
			labels.push(getTitle(this.scatter.config.colorColumn.name, 40) + ' COLOR')
		if (this.scatter.config.scaleDotTW) labels.push(getTwTitle(this.scatter.config.scaleDotTW, 40) + ' SHAPE')
		if (labels.length > 0) {
			const labelsWidth = getMaxLabelWidth(svg, labels) + 40
			chart.colorLegendWidth =
				this.scatter.config?.colorTW?.q.mode == 'continuous'
					? Math.max(175, labelsWidth)
					: Math.max(this.legendvm.getLegendLabelWidth(chart, 'color', svg, `${fontSize}em`), labelsWidth)
		} else chart.colorLegendWidth = 0

		fontSize = this.legendvm.getFontSize(chart, chart.shapeLegend)
		const shapeWidth = this.legendvm.getLegendLabelWidth(chart, 'shape', svg, `${fontSize}em`)
		const width = s.svgw + chart.colorLegendWidth + shapeWidth + 125
		svg

			.attr('width', width)
			.attr('height', Math.max(s.svgh + 200, this.legendHeight)) //leaving some space for axis/ref/ scale legend/padding
			.transition()
			.duration(s.duration)
		this.fillSvgSubElems(chart)

		await this.renderSerie(chart, removePrevious) //wait for legendG to be defined if on 2D large or 3D
		this.legendvm.renderLegend(chart, step)
	}

	fillSvgSubElems(chart) {
		const svg = chart.svg
		let axisG, labelsG
		if (svg.select('.sjpcb-scatter-mainG').size() == 0) {
			chart.G = svg.append('g').attr('class', 'sjpcb-scatter-G')
			chart.mainG = chart.G.append('g').attr('class', 'sjpcb-scatter-mainG')
			axisG = svg.append('g').attr('class', 'sjpcb-scatter-axis')
			labelsG = svg.append('g').attr('class', 'sjpcb-scatter-labelsG')
			chart.xAxis = axisG.append('g').attr('class', 'sjpcb-scatter-x-axis')
			chart.yAxis = axisG
				.append('g')
				.attr('class', 'sjpcb-scatter-y-axis')
				.attr('transform', `translate(${this.model.axisOffset.x}, 0)`)
			chart.mainG
				.append('rect')
				.attr('class', 'zoom')
				.attr('x', this.model.axisOffset.x)
				.attr('y', this.model.axisOffset.y)
				.attr('width', this.scatter.settings.svgw)
				.attr('height', this.scatter.settings.svgh)
				.attr('fill', 'white')
			const id = 'clip' + this.scatter.id
			chart.clipRect = chart.svg
				.append('defs')
				.append('clipPath')
				.attr('id', id)
				.append('rect')
				.attr('x', this.model.axisOffset.x)
				.attr('y', this.model.axisOffset.y)
				.attr('width', this.scatter.settings.svgw + 10)
				.attr('height', this.scatter.settings.svgh)

			chart.serie = chart.mainG.append('g').attr('class', 'sjpcb-scatter-series')

			chart.regressionG = chart.mainG.append('g').attr('class', 'sjpcb-scatter-lowess')
			// Hit area for hover/click, kept as the last child of mainG so it sits above the dots and
			// receives the pointer anywhere in the plot area, not just on a painted dot. It lives in
			// mainG (not serie) so the zoom transform doesn't drag it off the plot, and events still
			// bubble to mainG where d3-zoom and the lasso are bound.
			chart.cover = chart.mainG
				.append('rect')
				.attr('class', 'sjpp-scatter-cover')
				.attr('x', this.model.axisOffset.x)
				.attr('y', this.model.axisOffset.y)
				.attr('width', this.scatter.settings.svgw)
				.attr('height', this.scatter.settings.svgh)
				.attr('fill', 'none')
				.style('pointer-events', 'all')
			chart.legendG = svg.append('g').attr('class', 'sjpcb-scatter-legend')
			if (this.scatter.state.config.transform && chart.mainG.attr('transform') != this.scatter.state.config.transform) {
				chart.mainG.attr('transform', this.scatter.state.config.transform)
			}
			chart.G.attr('clip-path', `url(#${id})`)
		} else {
			chart.G = svg.select('.sjpcb-scatter-G')
			chart.mainG = svg.select('.sjpcb-scatter-mainG')
			chart.serie = chart.mainG.select('.sjpcb-scatter-series')
			chart.regressionG = chart.mainG.select('.sjpcb-scatter-lowess')
			chart.cover = chart.mainG.select('.sjpp-scatter-cover')
			axisG = svg.select('.sjpcb-scatter-axis')
			labelsG = svg.select('.sjpcb-scatter-labelsG')
			chart.xAxis = axisG.select('.sjpcb-scatter-x-axis')
			chart.yAxis = axisG.select('.sjpcb-scatter-y-axis')
			chart.legendG = svg.select('.sjpcb-scatter-legend')
			chart.clipRect = svg.select('defs').select('clipPath').select('rect')
		}

		chart.axisG = axisG
		chart.labelsG = labelsG
		// svgw/svgh are user-adjustable, so keep the hit area in sync on re-render
		chart.cover.attr('width', this.scatter.settings.svgw).attr('height', this.scatter.settings.svgh)
		chart.xAxis.attr('transform', `translate(0, ${this.scatter.settings.svgh + this.model.axisOffset.y})`)

		chart.legendG.attr('transform', `translate(${this.scatter.settings.svgw + this.model.axisOffset.x + 50}, 20)`)
		if (chart.axisBottom) {
			chart.xAxis.call(chart.axisBottom)
			chart.yAxis.call(chart.axisLeft)
		}
		if (this.scatter.config.term) {
			let termName = getTwTitle(this.scatter.config.term, 60)
			if (!this.scatter.config.colorTW && !this.scatter.config.shapeTW && !this.scatter.config.term0)
				termName = `${termName}, n=${chart.cohortSamples.length || chart.totalSampleCount}`

			labelsG.selectAll('*').remove()
			let text = labelsG
				.append('text')
				.attr(
					'transform',
					`translate(${this.model.axisOffset.x + this.scatter.settings.svgw / 2}, ${
						this.scatter.settings.svgh + this.model.axisOffset.y + 40
					})`
				)
				.attr('text-anchor', 'middle')
				.text(termName)
				.style('font-size', '0.9em')

			if (termName.length > 65) {
				text
					.on('mouseenter', event => {
						const tw = this.scatter.config.term
						this.scatter.interactivity.showText(event, getTransformedName(tw.q, tw.term.name))
					})
					.on('mouseleave', () => this.view.dom.tooltip.hide())
			}
			if (this.scatter.config.term0 && !this.scatter.config.colorTW && !this.scatter.config.shapeTW) {
				const term0Name = `${chart.id}, n=${chart.cohortSamples.length}`

				labelsG
					.append('text')
					.attr(
						'transform',
						`translate(${this.model.axisOffset.x + this.scatter.settings.svgw / 2}, ${
							this.scatter.settings.svgh + this.model.axisOffset.y + 65
						})`
					)
					.attr('text-anchor', 'middle')
					.text(term0Name)
			}
			if (this.scatter.config.term2) {
				const term2Name = getTwTitle(this.scatter.config.term2, 60)
				text = labelsG
					.append('text')
					.attr(
						'transform',
						`translate(${this.model.axisOffset.x - 50}, ${
							this.scatter.settings.svgh / 2 + this.model.axisOffset.y
						}) rotate(-90)`
					)
					.attr('text-anchor', 'middle')
					.text(term2Name)
					.style('font-size', '0.9em')
				if (term2Name.length > 60) {
					text
						.on('mouseenter', event => {
							const tw = this.scatter.config.term2
							this.scatter.interactivity.showText(event, getTransformedName(tw.q, tw.term.name))
						})
						.on('mouseleave', () => this.view.dom.tooltip.hide())
				}
			}
		}
		this.mayRenderCorrelation(chart)
	}

	/** the correlation statistics of the chart when it has them, below the title of the x axis and the chart title that may follow it */
	mayRenderCorrelation(chart) {
		const config = this.scatter.config
		const hasChartTitle = config.term0 && !config.colorTW && !config.shapeTW
		renderCorrelation(
			chart.svg,
			chart.data.correlation,
			this.model.axisOffset.x + this.scatter.settings.svgw / 2,
			this.scatter.settings.svgh + this.model.axisOffset.y + (hasChartTitle ? 90 : 65)
		)
	}

	/** names on the plot (e.g. of the cell groups, when the cells are colored by a pathway), with a white
	outline so that they read on the cells. labels[]: x and y in the coordinates of g.
	A long name is set on two lines. xRange: when given, the left and right end of the plot area in g; a
	name that would cross an end is moved inside, as the plot area clips what is drawn outside it */
	renderPlotLabels(g, labels: { text: string; x: number; y: number }[], xRange?: [number, number]) {
		const lineHeight = 14
		for (const label of labels) {
			// two lines for a name of more than 16 characters, broken at the space nearest its middle
			const spaces = [...label.text.matchAll(/ /g)].map(m => m.index!)
			const mid = label.text.length / 2
			const at = label.text.length > 16 && spaces.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0]
			const lines = at ? [label.text.slice(0, at), label.text.slice(at + 1)] : [label.text]
			const text = g
				.append('text')
				.attr('class', 'sjpp-scatter-img-label')
				.attr('x', label.x)
				// the lines are centered on y
				.attr('y', label.y - ((lines.length - 1) * lineHeight) / 2)
				.attr('text-anchor', 'middle')
				.attr('dominant-baseline', 'central')
				.attr('font-size', '13px')
				.attr('font-weight', 600)
				.attr('fill', '#111')
				.attr('stroke', '#fff')
				.attr('stroke-width', 3)
				.attr('stroke-linejoin', 'round')
				.attr('paint-order', 'stroke')
				.style('pointer-events', 'none')
			lines.forEach((line, i) =>
				text
					.append('tspan')
					.attr('x', label.x)
					.attr('dy', i ? lineHeight : 0)
					.text(line)
			)
			if (!xRange) continue
			const box = text.node().getBBox()
			const shift = Math.max(xRange[0] - box.x, 0) || Math.min(xRange[1] - (box.x + box.width), 0)
			if (shift)
				text
					.attr('x', label.x + shift)
					.selectAll('tspan')
					.attr('x', label.x + shift)
		}
	}

	renderSerie(chart, removePrevious) {
		const duration = this.scatter.settings.duration
		if (this.canvas) this.canvas.remove()

		const g = chart.serie

		const data = chart.data
		if (removePrevious) chart.serie.selectAll('*').remove()

		// remove all symbols as there is no data id for privacy
		//g.selectAll('path').remove()
		const labelPointTestId = c => 'sjpp-scatter-dot-' + (c.sample ?? c.sampleId ?? '')
		const symbols = g.selectAll('path[name="serie"]').data(data.samples)
		symbols
			.transition()
			.duration(duration)
			.attr('name', 'serie')
			.attr('data-testid', labelPointTestId)
			.attr('transform', c => this.model.transform(chart, c))
			.attr('d', c => this.model.getShape(chart, c))
			.attr('fill', c => this.model.getColor(c, chart))
			.attr('stroke', c => this.model.getColor(c, chart))
			.attr('stroke-width', c => this.model.getStrokeWidth(c))
			.style('fill-opacity', c => this.model.getOpacity(c))
		symbols
			.enter()
			.append('path')
			.attr('name', 'serie')
			.attr('data-testid', labelPointTestId)
			/*** you'd need to set the symbol position using translate, instead of previously with cx, cy for a circle ***/
			.attr('transform', c => this.model.transform(chart, c))
			.attr('d', c => this.model.getShape(chart, c))
			.attr('fill', c => this.model.getColor(c, chart))
			.attr('stroke', c => this.model.getColor(c, chart))
			.attr('stroke-width', c => this.model.getStrokeWidth(c))
			.style('fill-opacity', c => this.model.getOpacity(c))
			.transition()
			.duration(duration)

		this.mayRenderHighlights(chart)
		this.mayRenderSampleLabels(chart)
		this.mayRenderRegression()
	}

	/** Unfilled rings around the dots of config.highlightSamples, as the hover outline: the same shape a few
	 * screen px larger, thicker for config.emphasizedSample. The rings ignore the mouse, so the dots inside
	 * one can still be hovered. A dot hidden from the legend has no ring */
	mayRenderHighlights(chart) {
		const config = this.scatter.config
		const data = config.highlightSamples?.length
			? (chart.data?.samples || []).filter(c => this.model.getHighlightRank(c) && this.model.getOpacity(c) > 0)
			: []
		let layer = chart.serie.select('g.sjpp-scatter-highlight')
		if (layer.empty()) layer = chart.serie.append('g').attr('class', 'sjpp-scatter-highlight')
		layer.attr('pointer-events', 'none').raise()
		const rings = layer.selectAll('path').data(data, (c: any) => c.sample)
		rings.exit().remove()
		rings
			.enter()
			.append('path')
			.attr('data-testid', 'sjpp-scatter-highlight')
			.attr('fill', 'none')
			.attr('stroke', 'black')
			.style('vector-effect', 'non-scaling-stroke')
			.merge(rings as any)
			.attr('d', (c: any) => this.model.getShape(chart, c))
			.attr('transform', (c: any) => this.model.transform(chart, c, this.getHighlightRingFactor(chart, c)))
			.attr('stroke-width', (c: any) => (this.model.getHighlightRank(c) == 2 ? 2 : 1.25))
	}

	/** scale factor of a highlight ring: a gap of a few screen px outside the dot, as the hover ring */
	getHighlightRingFactor(chart, c) {
		const r = this.scatterTooltip.dotRadius(chart, c)
		if (!r) return 1
		return 1 + 3 / this.scatterTooltip.screenScale(chart) / r
	}

	/** Draw the sample name as a text label next to each cohort (db) sample dot of a per-sample (bySample)
	 * scatterplot, where a single highlighted dot sits among a reference cloud, and next to
	 * config.emphasizedSample among config.highlightSamples */
	mayRenderSampleLabels(chart) {
		const g = chart.serie
		const config = this.scatter.config
		const labelData = !chart.data?.samples
			? []
			: config.bySample
			? chart.data.samples.filter(c => !c.isRef && c.sample)
			: config.highlightSamples?.length
			? chart.data.samples.filter(c => this.model.getHighlightRank(c) == 2 && this.model.getOpacity(c) > 0)
			: []
		const labels = g.selectAll('text[name="sampleLabel"]').data(labelData, (c: any) => c.sample)
		labels.exit().remove()
		labels
			.enter()
			.append('text')
			.attr('name', 'sampleLabel')
			.attr('pointer-events', 'none')
			.attr('font-size', '12px')
			.attr('font-weight', 'bold')
			.attr('paint-order', 'stroke')
			.attr('stroke', 'white')
			.attr('stroke-width', '3px')
			.attr('fill', 'black')
			.merge(labels as any)
			// left of a dot near the right edge of the plot area, so the label is not clipped
			.attr('text-anchor', (c: any) => (this.isLabelOnLeft(chart, c) ? 'end' : 'start'))
			.attr('x', (c: any) => {
				const offset = this.getLabelOffset(chart, c)
				return this.model.getCoordinates(chart, c).x + (this.isLabelOnLeft(chart, c) ? -offset : offset)
			})
			.attr('y', (c: any) => this.model.getCoordinates(chart, c).y + 4)
			.text((c: any) => c.sample)
		g.selectAll('text[name="sampleLabel"]').raise()
	}

	/** a label of a dot in the right third of the plot area goes on its left */
	isLabelOnLeft(chart, c) {
		return this.model.getCoordinates(chart, c).x - this.model.axisOffset.x > (this.scatter.settings.svgw * 2) / 3
	}

	/** x offset of a sample label: past the highlight ring of a highlighted sample, else 8px */
	getLabelOffset(chart, c) {
		if (!this.model.getHighlightRank(c)) return 8
		const r = this.scatterTooltip.dotRadius(chart, c) * this.getHighlightRingFactor(chart, c)
		return r + 4
	}

	async mayRenderRegression() {
		for (const chart of this.model.charts) {
			chart.regressionG?.selectAll('*').remove()
			if (chart.regressionCurve) {
				const l = line()
					.x(d => d[0])
					.y(d => d[1])
				const regressionPath = chart.regressionG!.append('path')
				regressionPath
					.attr('d', l(chart.regressionCurve))
					.attr('stroke', 'blue')
					.attr('fill', 'none')
					.style('stroke-width', '2')
			}
		}
	}

	async addGroup(group) {
		this.model.addGroup(group)
		this.view.dom.tip.hide()
	}

	setTools() {
		if (!this.model.charts[0]) return
		const toolsDiv = this.view.dom.toolsDiv.style('background-color', 'white')
		toolsDiv.selectAll('*').remove()

		//Disabling all zoom functionality for large single cell plots for now
		if (!(this.model.is2DLarge && this.scatter.config.singleCellPlot)) this.scatterZoom.initZoom(toolsDiv)
	}

	/** Applies to the ViewModel only
	 * Note: legendvm.renderLegend called in this file applies to all
	 * inherited classes. The g dimensions are different
	 * between the svg rendered scatter and the 2D Large/3D scatter.
	 * Hence the similar function in scatterViewModel. */
	addLegendSVG(chart) {
		chart.chartDiv.style('margin', '20px 20px')
		chart.legendDiv = this.view.dom.mainDiv
			.insert('div')
			.style('display', 'inline-block')
			.style('vertical-align', 'top')
		chart.legendG = chart.legendDiv
			.append('svg')
			.attr('width', this.scatter.settings.svgw / 2)
			.attr('height', this.scatter.settings.svgh)
			.append('g')
			.attr('transform', 'translate(20, 20)')
	}
}
