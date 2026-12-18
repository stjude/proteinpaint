import { fillTermWrapper } from '#termsetting'
import { Menu, formatHeaderText } from '#dom'
import type { Scatter } from '../scatter.js'
import { isNumericTerm, numericTypes, dictionaryNumericTypes } from '#shared/terms.js'
import { roundValueAuto } from '#shared/roundValue.js'
import { getSingleCellSpecialCase } from '#plots/sc/utils/specialCase.ts'
import { getLRPathwayInputs } from './lrPathwayControls.ts'
import { canTestCorrelation } from '../viewmodel/scatterCorrelation.ts'

export const minShapeSize = 0.2
export const maxShapeSize = 6
const chartSizeMin = 200
const chartSizeMax = 800

/* defaultQ for a newly selected shape term, keyed by term type (see TwRouter.fill()).

Only a handful of shapes are available and they are hard to tell apart, so a numeric shape term
must not default to the many bins a regular-bin scheme produces. Non-dictionary numeric terms
(gene expression and the other molecular types) have no dataset-curated bins, so the bins would
be computed from the data range and easily yield 8+ shapes; default them instead to two bins
split at the median, the same default used for a survival/cuminc overlay term. Dictionary
numeric terms (integer/float/date) keep their curated preset bins. */
function getShapeDefaultQ() {
	const defaultQ: { [termType: string]: any } = {}
	for (const type of numericTypes) {
		if (dictionaryNumericTypes.has(type)) continue
		defaultQ[type] = { mode: 'discrete', type: 'custom-bin', preferredBins: 'median' }
	}
	return defaultQ
}
export class ScatterView {
	opts: any
	dom: any
	scatter: Scatter
	loading: any
	loadingDiv: any
	tooltip: any
	tooltipDiv: any
	chart: any
	chartDiv: any

	constructor(scatter: Scatter) {
		this.opts = scatter.opts
		this.scatter = scatter
		this.opts.holder.attr('data-testid', 'sjpp-scatter-holder')
		// the tools and settings stay on the left of the chart, also in a holder narrower than both together
		// (e.g. an expanded sample view tile), which then scrolls instead of moving the chart below them
		const row = this.opts.holder.insert('div').style('display', 'flex').style('align-items', 'flex-start')
		const leftDiv = row.append('div').attr('data-testid', 'sjpp-scatter-tools-div').style('flex', 'none')
		const rightDiv = row.append('div').style('flex', 'none')
		const controlsHolder = leftDiv
			.append('div')
			.style('display', 'inline-block')
			.attr('data-testid', 'sjpp-scatter-controls-div')
		const domOpts = { controls: controlsHolder, mainWrapper: rightDiv }
		const { errdiv, loadingDiv, banner, renderedData } = scatter.getStandardDomLayout(this.opts.holder, domOpts)

		// scatter uses the mainDiv to remove and recreate that charts and legend div on every component update,
		// so the standard charts and legend div inside it will not be needed/persisted
		renderedData.selectAll('*').remove()

		this.dom = {
			controlsHolder,
			toolsDiv: leftDiv.insert('div'),
			errdiv,
			loadingDiv: loadingDiv.attr('data-testid', 'sjpp-scatter-loading-div'),
			bannerDiv: banner,
			headerDiv: renderedData.append('div').attr('data-testid', 'sjpp-scatter-header-div'),
			renderedData: renderedData
				.attr('data-testid', 'sjpp-scatter-main-div')
				.style('display', 'flex')
				.style('flex-direction', 'row')
				.style('flex-wrap', 'wrap')
				.style('max-width', '100vw'),
			mainDiv: renderedData,
			header: this.opts.header,
			tip: new Menu({ padding: '0px' }),
			tooltip: new Menu({ padding: '2px', offsetX: 10, offsetY: 0 })
		}

		if (this.dom.header) {
			const chartName = splitCamelCase(this.scatter.type).toUpperCase()
			formatHeaderText({
				header: this.dom.header,
				chartType: chartName,
				text: this.scatter.config.name || ''
			})
		}
	}

	getControlInputs() {
		const labels = this.scatter.config.controlLabels
		const hasRef = this.scatter.model.charts?.[0]?.data?.samples?.find(s => s.isRef) || false
		const chartType = 'sampleScatter'
		const itemLabel = this.scatter.settings.itemLabel
		const scaleDotOption = {
			type: 'term',
			configKey: 'scaleDotTW',
			chartType,
			usecase: { target: 'sampleScatter', detail: 'numeric' },
			title: `Scale symbol size by term value`,
			label: 'Scale by',
			vocabApi: this.scatter.app.vocabApi,
			numericEditMenuVersion: ['continuous'],
			//Eventually this will be corrected with usecase.detail
			//When single cell, only relevant terms will be displayed
			//in the tree
			getDisplayStyle: () => {
				return this.scatter.config?.singleCellPlot ? 'none' : ''
			}
		}
		const shapeOption = {
			type: 'term',
			configKey: 'shapeTW',
			chartType,
			usecase: { target: 'sampleScatter', detail: 'shapeTW' },
			title: 'Categories to assign a shape',
			label: 'Shape',
			vocabApi: this.scatter.app.vocabApi,
			numericEditMenuVersion: ['discrete'],
			// only applies when a term is first picked from the tree, so a user-chosen binning
			// from the pill's edit menu is not overridden
			defaultQ4fillTW: getShapeDefaultQ(),
			//Eventually this will be corrected with usecase.detail
			//When single cell, only relevant terms will be displayed
			//in the tree
			getDisplayStyle: () => {
				return this.scatter.config?.singleCellPlot ? 'none' : ''
			},
			processInput: async tw => {
				//only discrete mode allowed so set discrete mode and fill term wrapper to add the bins
				if (isNumericTerm(tw?.term)) {
					if (!tw.q) tw.q = {}
					tw.q.mode = 'discrete' //use discrete mode by default, but preserve other q properties like type
					// no defaultQ here: it would re-apply the median bins over the q the user just edited
					await fillTermWrapper(tw, this.scatter.app.vocabApi)
				}
			}
		}
		const shapeSizeOption = {
			label: `${itemLabel} size`,
			type: 'number',
			chartType,
			settingsKey: 'size',
			title: `${itemLabel} size, represents the factor used to scale the ${itemLabel.toLowerCase()}`,
			min: minShapeSize,
			max: maxShapeSize,
			step: 0.1
		}
		const step = (maxShapeSize - minShapeSize) / 10
		const minShapeSizeOption = {
			label: 'Min size',
			type: 'number',
			chartType,
			settingsKey: 'minShapeSize',
			title: 'Minimum symbol size',
			min: minShapeSize,
			max: maxShapeSize,
			step
		}
		const maxShapeSizeOption = {
			label: 'Max size',
			type: 'number',
			chartType,
			settingsKey: 'maxShapeSize',
			title: 'Maximum symbol size',
			min: minShapeSize,
			max: maxShapeSize,
			step
		}
		const orientation = {
			label: 'Scale order',
			type: 'radio',
			chartType,
			settingsKey: 'scaleDotOrder',
			options: [
				{ label: 'Ascending', value: 'Ascending' },
				{ label: 'Descending', value: 'Descending' }
			]
		}
		const refSizeOption = {
			label: 'Reference size',
			type: 'number',
			chartType,
			settingsKey: 'refSize',
			title: 'Set the area of the reference symbol in square pixels.',
			min: 0,
			max: maxShapeSize,
			step: 0.1
		}
		const showAxes = {
			boxLabel: '',
			label: 'Show axes',
			type: 'checkbox',
			chartType,
			settingsKey: 'showAxes',
			title: `Option to show/hide plot axes`,
			testid: 'showAxes'
		}
		const term = this.scatter.config.term ? 'term' : 'colorTW'
		const specialCase = getSingleCellSpecialCase(this.scatter.config, term, true)

		const inputs: any = [
			{
				type: 'term',
				configKey: 'colorTW',
				chartType,
				usecase: { target: 'sampleScatter', detail: 'colorTW', specialCase },
				title: `Categories to color the ${labels.sample} symbol`,
				label: 'Color',
				vocabApi: this.scatter.app.vocabApi,
				numericEditMenuVersion: ['continuous', 'discrete'],
				/** Disabling colorBy when two sc terms present.
				 * Dots overlap and colorBy is not meaningful in this case. */
				getDisplayStyle: () => {
					return this.scatter.config?.singleCellPlot && this.scatter.config.term2 ? 'none' : ''
				}
			},
			// of a single-cell meta result plot whose cells are colored by a pathway; none for every other plot
			...getLRPathwayInputs(this.scatter),

			{
				label: 'Opacity',
				type: 'number',
				chartType,
				settingsKey: 'opacity',
				title: 'Set the opacity of the elements',
				min: 0,
				max: 1,
				step: 0.1
			},
			{
				label: 'Chart width',
				type: 'number',
				chartType,
				min: chartSizeMin,
				max: chartSizeMax,
				step: 10,
				settingsKey: 'svgw'
			},
			{
				label: 'Chart height',
				type: 'number',
				chartType,
				min: chartSizeMin,
				max: chartSizeMax,
				step: 10,
				settingsKey: 'svgh'
			},
			{
				label: 'Show contour map',
				boxLabel: '',
				type: 'checkbox',
				chartType,
				settingsKey: 'showContour',
				title:
					"Shows the density of point clouds. If 'Color' is used in continous mode, it uses it to weight the points when calculating the density contours. If 'Z/Divide by' is added in continous mode, it used it instead.",
				getDisplayStyle: () => {
					//Disabling contour option for large single cell plots for now
					return this.scatter.config?.singleCellPlot && this.scatter.model.is2DLarge ? 'none' : ''
				}
			},
			{
				label: 'Save zoom transform',
				boxLabel: '',
				type: 'checkbox',
				chartType,
				settingsKey: 'saveZoomTransform',
				title: `Option to save the zoom transformation in the state. Needed if you want to save a session with the actual zoom and pan applied`,
				processInput: value => this.saveZoomTransform(value),
				getDisplayStyle: () => {
					//Disabling all zoom functionality for large single cell plots for now
					return this.scatter.config?.singleCellPlot && this.scatter.model.is2DLarge ? 'none' : ''
				}
			}
		]
		if (this.scatter.settings.showContour)
			inputs.push(
				{
					label: 'Color contours',
					boxLabel: '',
					type: 'checkbox',
					chartType,
					settingsKey: 'colorContours'
				},
				{
					label: 'Contour bandwidth',
					type: 'number',
					chartType,
					settingsKey: 'contourBandwidth',
					title: 'Reduce to increase resolution.',
					min: 5,
					max: 50,
					step: 5
				},
				{
					label: 'Contour thresholds',
					type: 'number',
					chartType,
					settingsKey: 'contourThresholds',
					title: 'Increase to enhance contour detail.',
					min: 5,
					max: 30,
					step: 5
				}
			)
		if (this.scatter.config.sampleCategory) {
			const options: any = Object.values(this.scatter.config.sampleCategory.tw.term.values).map((v: any) => ({
				label: v.label || v.key,
				value: v.key
			}))
			if (this.scatter.config.sampleCategory.order)
				options.sort((elem1, elem2) => {
					const i1 = this.scatter.config.sampleCategory.order.indexOf(elem1.value)
					const i2 = this.scatter.config.sampleCategory.order.indexOf(elem2.value)
					if (i1 < i2) return -1
					return 1
				})
			if (!this.scatter.settings.sampleCategory)
				this.scatter.settings.sampleCategory = this.scatter.config.sampleCategory.defaultValue || ''
			options.push({ label: 'All', value: '' })
			const sampleCategory = {
				label: 'Sample type',
				type: 'dropdown',
				chartType,
				settingsKey: 'sampleCategory',
				options
			}
			inputs.push(sampleCategory)
		}

		if (!this.scatter.model.is2DLarge && !this.scatter.config.singleCellPlot) {
			const isPremade = this.scatter.config.name !== undefined && !this.scatter.config.term
			inputs.unshift({
				type: 'term',
				configKey: 'term0',
				chartType,
				usecase: { target: 'sampleScatter', detail: 'term0' },
				title: 'Term to to divide by categories or to use as Z coordinate',
				label: 'Z / Divide by',
				vocabApi: this.scatter.app.vocabApi,
				// do not allow 'continuous' mode for now, even if it can be rendered along z-axis,
				// since clicking to barchart/violin/boxplot tab from the scatter tab does not
				// automatically convert the divide-by term to discrete; a continuous mode in those
				// other charts leads to nonsensical chart per unique float/integer value
				numericEditMenuVersion: ['discrete'],
				processInput: tw => {
					if (!isPremade && isNumericTerm(tw?.term)) tw.q = { mode: 'continuous' } //use continuous mode by default if not premade plot
				}
			})
		} else if (!this.scatter.config.singleCellPlot) {
			inputs.push(
				{
					// below was changed from 'Sample size'
					// TODO: clarify how this is different from `${itemLabel} size`/`Symbol size`?
					label: `${labels.Sample} size`,
					type: 'number',
					chartType,
					settingsKey: 'threeSize',
					title: `${labels.Sample} size`,
					min: 0,
					max: 1,
					step: 0.001
				},
				{
					label: 'Field of Vision',
					type: 'number',
					chartType,
					settingsKey: 'threeFOV',
					title: 'Field of Vision',
					min: 50,
					max: 90,
					step: 1
				}
			)
		}
		if (this.scatter.config.term) {
			inputs.unshift(
				...[
					{
						type: 'term',
						configKey: 'term',
						chartType,
						usecase: { target: 'sampleScatter', detail: 'numeric', specialCase },
						title: `X coordinate to plot the ${labels.samples}`,
						label: 'X',
						vocabApi: this.scatter.app.vocabApi,
						menuOptions: '!remove',
						numericEditMenuVersion: ['continuous']
					},
					{
						type: 'term',
						configKey: 'term2',
						chartType,
						usecase: { target: 'sampleScatter', detail: 'numeric', specialCase },
						title: `Y coordinate to plot the ${labels.samples}`,
						label: 'Y',
						vocabApi: this.scatter.app.vocabApi,
						menuOptions: '!remove',
						numericEditMenuVersion: ['continuous']
					}
				]
			)
			if (!this.scatter.model.is3D) {
				inputs.splice(4, 0, shapeOption)
				inputs.splice(5, 0, scaleDotOption)
				if (this.scatter.config.scaleDotTW) {
					inputs.splice(6, 0, minShapeSizeOption)
					inputs.splice(7, 0, maxShapeSizeOption)
					inputs.splice(8, 0, orientation)
					if (hasRef) inputs.splice(9, 0, refSizeOption)
				} else {
					inputs.splice(6, 0, shapeSizeOption)
					if (hasRef) inputs.splice(7, 0, refSizeOption)
				}

				inputs.push({
					label: 'Show regression',
					title:
						'Draw the regression curve of Y on X: a straight line, a local smoother (Lowess), or a polynomial of order 3',
					type: 'dropdown',
					chartType,
					settingsKey: 'regression',
					options: [
						{ label: 'None', value: 'None' },
						{ label: 'Linear', value: 'Linear' },
						{ label: 'Lowess', value: 'Lowess' },
						{ label: 'Polynomial', value: 'Polynomial' }
					]
				})
				if (canTestCorrelation(this.scatter.config))
					inputs.push({
						label: 'Show correlation',
						title: 'Test the correlation of X and Y, and show the statistics below each chart',
						type: 'dropdown',
						chartType,
						settingsKey: 'correlation',
						options: [
							{ label: 'None', value: 'none' },
							{ label: 'Pearson', value: 'pearson' },
							{ label: 'Spearman', value: 'spearman' }
						]
					})
			} else {
				// TODO set min and max
				inputs.push({
					label: 'Chart depth',
					type: 'number',
					chartType,
					settingsKey: 'svgd'
				})
				inputs.push({
					label: 'Field of vision',
					title: 'Camera field of view, in degrees',
					type: 'number',
					chartType,
					settingsKey: 'fov'
				})
			}

			inputs.push(showAxes, ...this.getMinMaxInputs())

			inputs.push({
				label: 'Default color',
				type: 'color',
				chartType,
				settingsKey: 'defaultColor'
			})
		} else if (!this.scatter.model.is2DLarge) {
			inputs.splice(2, 0, shapeOption)
			inputs.splice(3, 0, scaleDotOption)
			if (this.scatter.config.scaleDotTW) {
				inputs.splice(4, 0, minShapeSizeOption)
				inputs.splice(5, 0, maxShapeSizeOption)
				inputs.splice(6, 0, orientation)
				if (hasRef) inputs.splice(7, 0, refSizeOption)
			} else {
				inputs.splice(4, 0, shapeSizeOption)
				if (hasRef) inputs.splice(5, 0, refSizeOption)
			}
			inputs.push(showAxes)
		}

		this.mayAddControlLabels(inputs)

		// a bySample plot shows a single cohort sample among a reference cloud, so the term-based
		// controls (color/shape/scale/divide-by term) don't apply. Drop them, keeping size/opacity/etc.
		return this.scatter.config.bySample ? inputs.filter(i => i.type != 'term') : inputs
	}

	getMinMaxInputs() {
		const range = this.scatter.model.range
		if (!range) return []
		const xMin = roundValueAuto(range.xMin)
		const xMax = roundValueAuto(range.xMax)
		const xStep = (xMax - xMin) / 10
		const yMin = roundValueAuto(range.yMin)
		const yMax = roundValueAuto(range.yMax)
		const yStep = (yMax - yMin) / 10

		const inputs = [
			{
				label: 'X axis minimum',
				type: 'number',
				chartType: this.scatter.type,
				settingsKey: 'minXScale',
				title: `Set the minimum X axis value between ${xMin} and ${xMax}`,
				placeholder: `${xMin}`,
				min: xMin,
				max: xMax,
				step: xStep
			},
			{
				label: 'X axis maximum',
				type: 'number',
				chartType: this.scatter.type,
				settingsKey: 'maxXScale',
				title: `Set the maximum X axis value between ${xMin} and ${xMax}`,
				placeholder: `${xMax}`,
				min: xMin,
				max: xMax,
				step: xStep,
				processInput: value => {
					/** When the user deletes a value, setNumberInput()
					 * in controls.config.js sets it to input.min. Instead,
					 * reset to default value to allow the user to delete
					 * the value. */
					const n = this.dom.controlsHolder.selectAll('input').filter(function (this: any) {
						return this.placeholder == `${xMax}`
					})
					if (!n.node().value) return xMax
					else return value
				}
			},
			{
				label: 'Y axis minimum',
				type: 'number',
				chartType: this.scatter.type,
				settingsKey: 'minYScale',
				title: `Set the minimum Y axis value between ${yMin} and ${yMax}`,
				placeholder: `${yMin}`,
				min: yMin,
				max: yMax,
				step: yStep
			},
			{
				label: 'Y axis maximum',
				type: 'number',
				chartType: this.scatter.type,
				settingsKey: 'maxYScale',
				title: `Set the maximum Y axis value between ${yMin} and ${yMax}`,
				placeholder: `${yMax}`,
				min: yMin,
				max: yMax,
				step: yStep,
				processInput: value => {
					/** When the user deletes a value, setNumberInput()
					 * in controls.config.js sets it to input.min. Instead,
					 * reset to default value to allow the user to delete
					 * the value. */
					const n = this.dom.controlsHolder.selectAll('input').filter(function (this: any) {
						return this.placeholder == `${yMax}`
					})
					if (!n.node().value) return yMax
					else return value
				}
			}
		]
		return inputs
	}

	mayAddControlLabels(inputs) {
		const controlLabels = structuredClone(this.scatter.config.controlLabels)
		if (!controlLabels) return
		let term1input, term2input, term0input
		for (const i of inputs) {
			if (i.configKey == 'term') term1input = i
			else if (i.configKey == 'term2') term2input = i
			else if (i.configKey == 'term0') term0input = i
		}
		if (term1input && term2input) {
			// term1 and term2 inputs
			// append X/Y/Z labels to controlLabels
			// note: should not append when term1 and term2 inputs
			// are absent (e.g. tSNE), because having only a Z coordinate
			// does not make sense
			if (controlLabels.term1) term1input.label = controlLabels.term1.label + ' (X)'
			if (controlLabels.term2) term2input.label = controlLabels.term2.label + ' (Y)'
			if (term0input && controlLabels.term0) term0input.label = controlLabels.term0.label + ' (Z)'
		}
	}

	saveZoomTransform(value: any) {
		if (value) this.scatter.vm.scatterZoom.saveZoomTransform()
		return value
	}
}

/*
	holder: the holder in the tooltip
	chartsInstance: MassCharts instance
		termdbConfig is accessible at chartsInstance.state.termdbConfig{}
		mass option is accessible at chartsInstance.app.opts{}
	*/
function splitCamelCase(text) {
	return text.split(/(?=[A-Z])/).join(' ')
}
