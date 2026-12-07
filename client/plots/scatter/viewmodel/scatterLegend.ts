import { ColorScale, getMaxLabelWidth, Menu } from '#dom'
import { select } from 'd3-selection'
import { rgb } from 'd3-color'
import { morigin, dt2label } from '#shared/common.js'
import { shapes } from '../model/scatterModel'
import { roundValueAuto } from '#shared/roundValue.js'
import { getTransformedName } from '#shared/continuousTransform.js'
import { ScatterLegendInteractivity } from './scatterLegendInteractivity'
import { minShapeSize, maxShapeSize } from '../view/scatterView'
import type { Scatter } from '../scatter'
import type { ScatterLegendItem } from '../scatterTypes'

export class ScatterLegend {
	scatter: Scatter
	vm: any
	model: any
	interactivity: any
	legendInteractivity: ScatterLegendInteractivity
	changeGradientColor: any

	constructor(scatter: Scatter) {
		this.scatter = scatter
		this.vm = scatter.vm
		this.model = scatter.model
		this.interactivity = scatter.interactivity
		this.legendInteractivity = new ScatterLegendInteractivity(scatter)
	}
	//Dynamically calculate the length of the legend labels
	getLegendLabelWidth(chart, key, svg, size) {
		const legend: Map<string, ScatterLegendItem> = chart[`${key}Legend`]
		if (!legend) return 0
		const labels: any = []
		for (const [k, v] of legend.entries()) {
			if (k != 'Ref') labels.push(`${k}, n=(${v.sampleCount})`)
		}
		const tw = this.scatter.config[`${key}TW`]
		labels.push(tw?.term?.name ? getTransformedName(tw.q, tw.term.name) : '')

		// Add 70 for icons, paddings, etc.
		const width = getMaxLabelWidth(svg, labels, size) + 70
		return width
	}

	getFontSize(chart, legend) {
		let fontSize = 0.9
		if (chart.colorLegend.size < 10 && chart.shapeLegend.size < 10) return fontSize
		const top = 20
		//legend is a Map<string, ScatterLegendItem>
		if (legend.size > top) {
			fontSize = Math.min(0.9, top / legend.size)
			if (fontSize < 0.7) fontSize = 0.7
		}
		return fontSize
	}

	renderLegend(chart, step) {
		const legendG = chart.legendG
		legendG.selectAll('*').remove()
		let offsetX = 0
		let offsetY = 15
		let legendHeight = 0
		if (!this.scatter.config.colorTW && !this.scatter.config.shapeTW && !this.scatter.config.colorColumn) {
			if (this.scatter.config.scaleDotTW) {
				chart.scaleG = legendG
					.append('g')
					.attr('transform', `translate(${offsetX + 45},${this.scatter.vm.legendHeight - 150})`)
				this.drawScaleDotLegend(chart)
			}
			return
		}

		let title
		let title0
		if (this.scatter.config.term0) {
			title0 = `${this.scatter.config.term0.term.name + ' ' + chart.id}, n=${chart.cohortSamples.length}`
		} else {
			const n = chart.totalSampleCount ?? chart.cohortSamples?.length
			const noun = this.scatter.config.sampleType || this.scatter.settings.itemLabel.toLowerCase()
			title0 = `${n} ${noun}${n == 1 ? '' : 's'}`
		}
		if (this.model.filterSampleStr) title0 += `, search = ${this.model.filterSampleStr}`
		legendG.append('text').attr('x', 0).attr('y', offsetY).text(title0).style('font-weight', 'bold')
		const fontSize = this.getFontSize(chart, chart.colorLegend)
		const scale = chart.colorLegend.size > 20 || chart.shapeLegend.size > 20 ? 0.6 : 0.7 //if many categories, reduce size

		const colorG = legendG.append('g').style('font-size', `${fontSize}em`).attr('data-testid', 'sjpp-color-legend')
		offsetY += step + 20
		if (this.scatter.config.colorTW || this.scatter.config.colorColumn) {
			const complete = this.scatter.config.shapeTW == undefined
			title = this.scatter.config.colorTW?.term?.name
				? getTwTitle(this.scatter.config.colorTW, 40, complete)
				: getTitle(this.scatter.config.colorColumn.name, 40, complete)
			const colorRefCategory = chart.colorLegend.get('Ref')

			if (this.scatter.config.colorTW?.term?.type == 'geneVariant' && this.scatter.config.colorTW?.q.type == 'values') {
				offsetY = this.renderGeneVariantLegend(
					chart,
					offsetX,
					offsetY,
					legendG,
					this.scatter.config.colorTW,
					'category',
					chart.colorLegend,
					scale
				)
			} else {
				this.addLegendTitle(legendG, title, offsetX, offsetY, this.scatter.config.colorTW, 'COLOR')
				offsetY += step

				if (this.scatter.config.colorTW?.q?.mode === 'continuous') {
					// Get the current domain values from our color generator
					// These values represent the minimum and maximum values in our dataset
					let [min, max] = chart.colorGenerator.domain()

					// Extract and sort all sample values for our calculations
					// We filter out any values that are explicitly defined in the term values
					// This gives us the raw numerical data we need for scaling
					const colorValues = chart.colorValues
					const scaleG = colorG.append('g').attr('data-testid', 'sjpp-scale-legend')
					// Create a ColorScale component with enhanced mode functionality
					const colorScale = new ColorScale({
						// Basic visual configuration
						holder: scaleG, // SVG group to contain our color scale
						barheight: 20, // Height of the color gradient bar
						barwidth: 150, // Width of the color gradient bar
						colors: [
							// Start and end colors for our gradient
							this.scatter.config.startColor[chart.id],
							this.scatter.config.stopColor[chart.id]
						],
						domain: [min, max], // Current numerical range of our data
						position: `0, 100`, // Position within the legend
						ticks: 4, // Number of tick marks to show
						tickSize: 5, // Size of tick marks
						topTicks: true, // Display ticks above the gradient bar

						// Callback for when gradient colors are changed via color picker
						setColorsCallback: (val, idx) => {
							this.legendInteractivity.changeGradientColor(chart, val, idx)
						},

						// Configuration for our enhanced scaling modes
						numericInputs: {
							// Start with either the chart's current mode or default to 'auto'
							cutoffMode: this.scatter.settings.colorScaleMode,
							// Default percentile value for percentile mode
							defaultPercentile: this.scatter.settings.colorScalePercentile,

							// This callback handles all mode changes and updates
							callback: (obj: any) => {
								// Handle different modes for color scaling
								if (obj.cutoffMode === 'auto') {
									min = colorValues[0]
									max = colorValues[colorValues.length - 1]
								} else if (obj.cutoffMode === 'fixed') {
									min = obj.min
									max = obj.max
								} else if (obj.cutoffMode === 'percentile') {
									min = colorValues[0]
									const index = Math.floor((colorValues.length * obj.percentile) / 100)
									max = colorValues[index]
								}

								// Dispatch the updated config
								this.scatter.app.dispatch({
									type: 'plot_edit',
									id: this.scatter.id,
									config: {
										settings: {
											sampleScatter: {
												colorScaleMode: obj.cutoffMode,
												colorScaleMinFixed: obj.cutoffMode === 'fixed' ? min : null,
												colorScaleMaxFixed: obj.cutoffMode === 'fixed' ? max : null,
												colorScalePercentile:
													obj.cutoffMode === 'percentile' ? obj.percentile : this.scatter.settings.colorScalePercentile
											}
										}
									}
								})
							}
						}
					})

					// Initialize the color scale with current settings
					colorScale.updateScale()
					offsetY += step * 2
				} else {
					for (const [key, category] of chart.colorLegend) {
						if (key == 'Ref') continue
						const name = key
						const hidden = this.scatter.config.colorTW?.q.hiddenValues
							? key in this.scatter.config.colorTW.q.hiddenValues
							: false
						const [circleG, itemG] = this.addLegendItem(
							chart,
							colorG,
							category,
							name,
							key,
							offsetX,
							offsetY,
							scale,
							hidden
						)
						if (!this.scatter.config.colorColumn) {
							circleG.on('click', e => this.legendInteractivity.onLegendClick(chart, 'colorTW', key, e, category))
							itemG.on('click', event => this.legendInteractivity.onLegendClick(chart, 'colorTW', key, event, category))
						}
						offsetY += step
					}
				}
			}
			if (colorRefCategory?.sampleCount > 0) {
				offsetY = offsetY + step
				const titleG = legendG.append('g')
				titleG.append('text').attr('x', offsetX).attr('y', offsetY).text('Reference').style('font-weight', 'bold')

				offsetY = offsetY + step

				const refColorG = legendG.append('g')
				refColorG
					.append('path')
					.attr('transform', () => `translate(${offsetX - 2}, ${offsetY - 4}) scale(${scale})`)
					.style('fill', colorRefCategory.color)
					.attr('d', shapes[0])
					.style('stroke', rgb(colorRefCategory.color).darker())

				refColorG.on('click', e => this.legendInteractivity.onLegendClick(chart, 'colorTW', 'Ref', e, colorRefCategory))
				const refText = legendG
					.append('g')
					.append('text')
					.attr('name', 'sjpp-scatter-legend-label')
					.attr('data-testid', 'sjpp-scatter-ref-legend-label')
					.attr('x', offsetX + 20)
					.attr('y', offsetY + 4)
					.text(`n=${colorRefCategory.sampleCount}`)
					.style('text-decoration', !this.scatter.settings.showRef ? 'line-through' : 'none')
					.attr('alignment-baseline', 'middle')

				refText.on('click', e => this.legendInteractivity.onLegendClick(chart, 'colorTW', 'Ref', e, colorRefCategory))
			}
			legendHeight = offsetY
		}

		if (this.scatter.config.shapeTW) {
			offsetX = chart.colorLegendWidth
			offsetY = 60
			title = `${getTitle(this.scatter.config.shapeTW.term.name, 40)}`
			if (this.scatter.config.shapeTW.term.type == 'geneVariant' && this.scatter.config.shapeTW.q.type == 'values') {
				// keep offsetY in sync with what was drawn, so legendHeight below (and the scale-dot
				// legend placed under it) accounts for the gene variant rows
				offsetY = this.renderGeneVariantLegend(
					chart,
					offsetX,
					offsetY,
					legendG,
					this.scatter.config.shapeTW,
					'shape',
					chart.shapeLegend,
					scale
				)
			} else {
				const shapeG = legendG
					.append('g')
					.style('font-size', `${this.getFontSize(chart, chart.shapeLegend)}em`)
					.attr('data-testid', 'sjpp-shape-legend')

				this.addLegendTitle(legendG, title, offsetX, offsetY, this.scatter.config.shapeTW, 'SHAPE')

				offsetY += step
				const color = 'gray'
				for (const [key, shape] of chart.shapeLegend) {
					if (key == 'Ref') continue
					const index = shape.shape % shapes.length
					const symbol = shapes[index]
					const name = key
					const count = shape.sampleCount
					const hidden = this.scatter.config.shapeTW.q.hiddenValues
						? key in this.scatter.config.shapeTW.q.hiddenValues
						: false
					const itemG = shapeG.append('g')

					itemG
						.append('path')
						.attr('data-testid', `sjpp-legend-shape-${name}`)
						.attr('transform', () => `translate(${offsetX}, ${offsetY - 4}) scale(${scale + 0.1})`) //shapes are a bit smaller than the circle shape
						.style('pointer-events', 'bounding-box')
						.style('fill', color)
						.attr('d', symbol)
						.style('stroke', rgb(color).darker())

					itemG
						.append('text')
						.attr('name', 'sjpp-scatter-legend-label')
						.attr('data-testid', 'sjpp-scatter-shape-legend-label-' + name)
						.attr('x', offsetX + 25)
						.attr('y', offsetY + 4)
						.text(`${name}, n=${count}`)
						.style('text-decoration', hidden ? 'line-through' : 'none')
						.attr('alignment-baseline', 'middle')
					offsetY += step
					itemG.on('click', event => this.legendInteractivity.onLegendClick(chart, 'shapeTW', key, event, shape))
				}
			}
			if (offsetY > legendHeight) legendHeight = offsetY
		}

		if (this.scatter.config.scaleDotTW) {
			chart.scaleG = legendG.append('g').attr('transform', `translate(${0},${legendHeight + 50})`)

			this.drawScaleDotLegend(chart)
		}
	}

	addLegendItem(chart, g, category, name, key, x, y, scale, hidden = false) {
		const circleG = g.append('g')
		circleG
			.append('path')
			.attr('d', shapes[0])
			.attr('hex-color', category.color)
			.attr('transform', `translate(${x - 2}, ${y - 4}) scale(${scale})`)
			.attr('data-testid', `sjpp-legend-color-dot-${name}`)
			.style('fill', category.color)
			.style('stroke', rgb(category.color).darker())
		if (!this.scatter.config.colorColumn)
			circleG.on('click', e => this.legendInteractivity.onLegendClick(chart, 'colorTW', key, e, category))
		const itemG = g.append('g')
		itemG
			.append('text')
			.attr('name', 'sjpp-scatter-legend-label')
			.attr('data-testid', 'sjpp-scatter-color-legend-label-' + name)
			.attr('x', x + 20)
			.attr('y', y + 4)
			.text(`${name}, n=${category.sampleCount}`)
			.style('text-decoration', hidden ? 'line-through' : 'none')
			.attr('alignment-baseline', 'middle')

		return [circleG, itemG]
	}

	addLegendTitle(G, title, x, y, tw, extraText) {
		const _t = G.append('text')
			.attr('data-testid', 'legendTitle') // may replace id with data-testid to avoid conflict with portal
			.attr('x', x)
			.attr('y', y)
			.text(title)
			.style('font-weight', 'bold')
		//.on('click',()=>{}) TODO allow click on text to get edit/replace options for tw

		if (extraText) {
			_t.append('tspan').text(extraText).attr('dx', 7).style('font-weight', 'normal').attr('font-size', '.7em')
		}
	}

	renderGeneVariantLegend(chart, offsetX, offsetY, legendG, tw, cname, map, scale) {
		const step = 125
		const name = tw.term.name.length > 25 ? tw.term.name.slice(0, 25) + '...' : tw.term.name
		const title = name
		const G = legendG.append('g').style('font-size', '0.9em')

		this.addLegendTitle(G, title, offsetX, offsetY, tw, cname == 'category' ? 'COLOR' : 'SHAPE')

		offsetX += step
		const mutations: any = []
		for (const value of map.values())
			if (value.mutation)
				//if no mutation is Ref
				mutations.push(value.mutation)

		const mutationsLabels = new Set()
		offsetY += 10
		for (const mutation of mutations) {
			const dt = mutation.dt
			const origin = morigin[mutation.origin]?.label
			const dtlabel = origin ? `${origin[0]} ${dt2label[dt]}` : dt2label[dt]
			if (!mutationsLabels.has(dtlabel)) mutationsLabels.add(dtlabel)
			else continue
			offsetY += 15

			G.append('text')
				.attr('x', offsetX - step)
				.attr('y', offsetY)
				.text(origin ? `${origin} ${dt2label[dt]}` : dt2label[dt])
				.style('font-weight', 'bold')
			offsetY += 25
			for (const [key, category] of map) {
				if (key == 'Ref') continue
				if (!key.includes(dtlabel)) continue
				const [mkey, cat_dtlabel] = key.split(', ')

				if (!cat_dtlabel.includes(dtlabel)) continue
				const itemG = G.append('g')
				if (cname == 'shape') {
					const index = category.shape % shapes.length
					itemG
						.append('path')
						.attr('data-testid', 'sjpp-legend-shape')
						.attr('transform', () => `translate(${offsetX - step - 2}, ${offsetY - 8}) scale(${scale})`)
						.style('fill', 'gray')
						.style('pointer-events', 'bounding-box')
						.attr('d', shapes[index])
						.style('stroke', rgb('gray').darker())
					itemG.on('click', e => this.legendInteractivity.onLegendClick(chart, 'shapeTW', key, e, category))
				} else {
					itemG
						.append('path')
						.attr('d', shapes[0])
						.attr('transform', `translate(${-2}, ${offsetY - 8}) scale(${scale})`)
						.style('fill', category.color)
						.style('stroke', rgb(category.color).darker())
					itemG.on('click', e => this.legendInteractivity.onLegendClick(chart, 'colorTW', key, e, category))
				}
				const hidden = tw.q.hiddenValues ? key in tw.q.hiddenValues : false

				const text = mkey.toUpperCase() + (key.includes(dtlabel) ? `, n=${category.sampleCount}` : '')
				G.append('g')
					.append('text')
					.attr('x', offsetX - step + 24)
					.attr('y', offsetY + 4)
					.attr('name', 'sjpp-scatter-legend-label')
					.attr(
						'data-testid',
						(cname == 'shape' ? 'sjpp-scatter-shape-legend-label-' : 'sjpp-scatter-color-legend-label-') + key
					)
					.style('text-decoration', hidden ? 'line-through' : 'none')
					.text(text)
					.on('click', event =>
						this.legendInteractivity.onLegendClick(
							chart,
							cname == 'shape' ? 'shapeTW' : 'colorTW',
							key,
							event,
							category
						)
					)

				offsetY += 25
			}
		}

		return offsetY
	}

	drawScaleDotLegend(chart) {
		const scaleG = chart.scaleG
		scaleG.selectAll('*').remove()
		const width = 70

		const minScale = this.scatter.settings.minShapeSize / 3
		const maxScale = this.scatter.settings.maxShapeSize / 3
		const order = this.scatter.settings.scaleDotOrder
		const isAscending = order == 'Ascending'

		const titleG = scaleG.append('g')

		titleG.append('text').text(getTwTitle(this.scatter.config.scaleDotTW, Infinity)).style('font-weight', 'bold')
		const start = roundValueAuto(chart.ranges.scaleMin).toString()
		const end = roundValueAuto(chart.ranges.scaleMax).toString()
		const x = 30
		const y = 40
		const defaultSize = 16 //icons default size

		const minSize = defaultSize * minScale
		const maxSize = defaultSize * maxScale
		const minRadius = minSize / 2
		const maxRadius = maxSize / 2
		const minG = scaleG
			.append('g')
			.attr('transform', `translate(${x},${y})`)
			.attr('data-testid', 'sjpp-legend-min-scale-g')
		const shift = 30
		minG
			.append('path')
			.attr('data-testid', 'sjpp-legend-min-scale-dot')
			.attr('d', shapes[0])
			.style('fill', '#aaa')
			.style('stroke', '#aaa')
			.attr(
				'transform',
				`translate(${isAscending ? -minRadius : -maxRadius}, ${isAscending ? -minRadius : -maxRadius}) scale(${
					isAscending ? minScale : maxScale
				})`
			)

		const maxG = scaleG.append('g').attr('transform', `translate(${width + x},${y})`)

		maxG
			.append('path')
			.attr('data-testid', 'sjpp-legend-max-scale-dot')
			.attr('d', shapes[0])
			.style('fill', '#aaa')
			.style('stroke', '#aaa')
			.attr(
				'transform',
				`translate(${isAscending ? -maxRadius : -minRadius}, ${isAscending ? -maxRadius : -minRadius}) scale(${
					isAscending ? maxScale : minScale
				})`
			)

		minG
			.append('text')
			.attr('x', isAscending ? -minRadius - shift : -maxRadius - shift)
			.attr('y', 5)
			.style('font-size', '.8em')
			.attr('text-anchor', 'start')
			.text(start)

		maxG
			.append('text')
			.attr('x', isAscending ? maxSize + 5 : minSize + 5)
			.attr('y', 5)
			.style('font-size', '.8em')
			.text(end)

		minG
			.append('line')
			.attr('x1', 0)
			.attr('y1', isAscending ? minRadius : maxRadius)
			.attr('x2', width)
			.attr('y2', isAscending ? maxRadius : minRadius)
			.style('stroke', '#aaa')
		minG
			.append('line')
			.attr('x1', 0)
			.attr('y1', isAscending ? -minRadius : -maxRadius)
			.attr('x2', width)
			.attr('y2', isAscending ? -maxRadius : -minRadius)
			.style('stroke', '#aaa')

		scaleG
			.append('rect')
			.attr('width', 110 * this.scatter.zoom)
			.attr('height', 50)
			.attr('fill', 'transparent')
			.on('click', e => {
				const menu = new Menu({ padding: '3px' })
				const div = menu.d
				div.append('label').text('Min:')
				const minInput: any = div
					.append('input')
					.attr('data-testid', 'sjpp-legend-min-scale-input')
					.attr('type', 'number')
					.attr('min', minShapeSize)
					.attr('step', '0.5')
					.attr('max', maxShapeSize)
					.style('width', '50px')
					.property('value', this.scatter.settings.minShapeSize)
					.on('change', () => {
						let value = parseFloat(minInput.node().value)
						if (!Number.isFinite(value)) return
						value = clampValue(value, minShapeSize, maxShapeSize)
						value =
							value > this.scatter.config.settings.sampleScatter.maxShapeSize
								? this.scatter.config.settings.sampleScatter.maxShapeSize
								: value
						minInput.property('value', value)
						this.scatter.config.settings.sampleScatter.minShapeSize = value
						this.scatter.app.dispatch({
							type: 'plot_edit',
							id: this.scatter.id,
							config: this.scatter.config
						})
					})
				div.append('label').text('Max:')
				const maxInput: any = div
					.append('input')
					.attr('data-testid', 'sjpp-legend-max-scale-input')
					.attr('type', 'number')
					.attr('step', '0.5')
					.attr('min', minShapeSize)
					.attr('max', maxShapeSize)
					.style('width', '50px')
					.property('value', this.scatter.settings.maxShapeSize)
					.on('change', () => {
						let value = parseFloat(maxInput.node().value)
						if (!Number.isFinite(value)) return
						value = clampValue(value, minShapeSize, maxShapeSize)
						value =
							value < this.scatter.config.settings.sampleScatter.minShapeSize
								? this.scatter.config.settings.sampleScatter.minShapeSize
								: value
						maxInput.property('value', value)
						this.scatter.config.settings.sampleScatter.maxShapeSize = value
						this.scatter.app.dispatch({
							type: 'plot_edit',
							id: this.scatter.id,
							config: this.scatter.config
						})
					})
				const divRadios = menu.d.append('div')
				divRadios.append('label').text('Order: ')
				const data = ['Ascending', 'Descending']
				divRadios
					.selectAll('input')
					.data(data)
					.enter()
					.append('div')
					.style('display', 'inline-block')
					.each((text, i, divs) => {
						const div = select(divs[i])
						const input = div
							.append('input')
							.attr('type', 'radio')
							.attr('name', 'order')
							.attr('id', text)
							.attr('value', text)
							.property('checked', text => text == order)

						div.append('label').text(text).attr('for', text)
						input.on('change', e => {
							this.changeScaleDotOrder(e.target.value)
						})
					})
				menu.showunder(e.target)
			})
	}

	changeScaleDotOrder(order) {
		this.scatter.config.settings.sampleScatter.scaleDotOrder = order
		this.scatter.app.dispatch({
			type: 'plot_edit',
			id: this.scatter.id,
			config: this.scatter.config
		})
	}
}
function clampValue(inputValue: number, minValue: number, maxValue: number): number {
	if (maxValue < inputValue) inputValue = maxValue
	if (minValue > inputValue) inputValue = minValue
	return inputValue
}
export function getTitle(name, size = 30, complete = false) {
	if (name.length > size && !complete) name = name.slice(0, size) + '...'
	return name
}

/** The title of a tw's values. The term name is truncated before a q.transform is added to it,
 * so that a long name does not cut off the transform. */
export function getTwTitle(tw, size = 30, complete = false) {
	return getTransformedName(tw.q, getTitle(tw.term.name, size, complete))
}
