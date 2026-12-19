import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { filterJoin, getCombinedTermFilter } from '#filter'
import { fillTermWrapper } from '#termsetting'
import type { MassState } from '#mass/types/mass'
import { rebaseGroupFilter } from '#mass/groups'
import { getCurrentCohortChartTypes } from '#mass/charts'
import { PlotBase, defaultUiLabels } from '#plots/PlotBase.js'
import { controlsInit } from '../controls'
import { select2Terms, DownloadMenu } from '#dom'
import type { Settings } from './settings/Settings.ts'
import { getDefaultScatterSettings } from './settings/defaults.js'
import { ScatterModel } from './model/scatterModel.js'
import { ScatterSingleCellModel } from './model/ScatterSingleCellModel'
import type { ScatterModelBase } from './model/ScatterModelBase'
import { ScatterViewModel } from './viewmodel/scatterViewModel.js'
import { ScatterInteractivity, downloadImage } from './viewmodel/scatterInteractivity.js'
import { ScatterViewModel2DLarge } from './viewmodel/scatterViewModel2DLarge.js'
import { ScatterViewModel3D } from './viewmodel/scatterViewModel3D.js'
import { ScatterView } from './view/scatterView.js'
import type { ScatterChart } from './scatterTypes'

export class Scatter extends PlotBase implements RxComponent {
	static type = 'sampleScatter'

	type: string
	parentId?: string
	dom!: {
		[index: string]: any
	}
	components: {
		[name: string]: ComponentApi | { [name: string]: ComponentApi }
		controls?: any
	} = {}

	config: any
	view!: ScatterView
	model!: ScatterModelBase
	vm!: any
	interactivity!: ScatterInteractivity
	settings!: Settings
	charts!: ScatterChart[]
	opts: any
	state!: any
	transform: any
	zoom: number
	loadingWait: number

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.type = Scatter.type
		this.zoom = 1
		this.loadingWait = 1000
	}

	async init(appState) {
		this.config = appState.plots.find(p => p.id === this.id)
		this.view = new ScatterView(this)
		this.model = this.config?.singleCellPlot ? new ScatterSingleCellModel(this) : new ScatterModel(this)
		this.interactivity = new ScatterInteractivity(this)
		if (this.config.transform) {
			const scaleRegex = /scale\(([^)]+)\)/
			const match = this.config.transform.match(scaleRegex)
			if (match) {
				this.zoom = parseFloat(match[1])
			}
		}
		this.dom = this.view.dom
	}

	reactsTo(action) {
		if (action.type.startsWith('plot_')) {
			return (
				(action.id === this.id || action.id == this.parentId) &&
				(!action.config?.childType || action.config?.childType == this.type)
			)
		}
		return true
	}

	getState(appState: MassState) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) {
			throw `No plot with id='${this.id}' found. Did you set this.id before this.api = getComponentApi(this)?`
		}
		const parentConfig: any = appState.plots.find(p => p.id === this.parentId)
		const termfilter = getCombinedTermFilter(appState, config.filter || parentConfig?.filter)

		return {
			config,
			termfilter,
			matrixplots: appState.termdbConfig.matrixplots,
			vocab: appState.vocab,
			termdbConfig: appState.termdbConfig,
			currentCohortChartTypes: getCurrentCohortChartTypes(appState),
			groups: rebaseGroupFilter(appState)
		}
	}

	async main() {
		this.config = await this.getMutableConfig()
		if (this.config.chartType != this.type && this.config.childType != this.type) return
		this.settings = structuredClone(this.config.settings.sampleScatter)

		try {
			this.toggleLoadingDiv()
			this.dom.bannerDiv.style('display', '').selectAll('*').remove()
			await this.model.initData()
		} catch (e: any) {
			this.toggleLoadingDiv('none', 'none')
			if (this.app.isAbortError(e)) return
			throw e
		} finally {
			// always show control inputs, even if there is an error,
			// so that a user may edit an invalid plot config/settings
			// to fix an error
			// colorColumn plots hide the termdb controls (color is driven by a data column); the one
			// exception is a per-sample bySample plot, which keeps the settings menu and download button
			if (!this.config.colorColumn || this.config.bySample) await this.setControls()
		}
		if (!this.model.charts?.length) {
			this.toggleLoadingDiv('none')
			this.dom.mainDiv.style('display', 'none')
			this.dom.bannerDiv.style('display', 'block').html(`<span>No visible scatter data to render</span>`)
			return
		}

		// a new view model means a new ScatterTooltip with an empty byChart, so the outgoing one
		// has to release its interactions first — otherwise its click menu survives the
		// re-render (and could act on a sample that is no longer plotted) and its Menu leaks
		this.vm?.scatterTooltip?.detach()
		if (this.model.is3D) this.vm = new ScatterViewModel3D(this)
		else if (this.model.is2DLarge) this.vm = new ScatterViewModel2DLarge(this)
		else this.vm = new ScatterViewModel(this)

		await this.model.processData()
		this.dom.mainDiv.style('display', '')
		this.vm.render()
		this.dom.renderedData.style('display', '')
		this.toggleLoadingDiv('none')

		if (!this.model.is3D) this.vm.setTools()
	}

	getFilter() {
		const tvslst: any = {
			type: 'tvslst',
			in: true,
			join: 'and',
			lst: []
		}
		const sampleCategory =
			'sampleCategory' in this.settings ? this.settings.sampleCategory : this.config.sampleCategory?.defaultValue

		if (sampleCategory) {
			const tw = this.config.sampleCategory.tw
			tvslst.lst.push({
				type: 'tvs',
				tvs: {
					term: tw.term,
					values: [{ key: sampleCategory }]
				}
			})
		}
		const filters = [this.state.termfilter.filter, tvslst]
		if (this.config.filter) filters.push(this.config.filter)
		const filter = filterJoin(filters)
		return filter
	}

	async setControls() {
		this.view.dom.controlsHolder.selectAll('*').remove()
		const inputs = this.view.getControlInputs()
		this.components = {
			controls: await controlsInit({
				app: this.app,
				id: this.id,
				holder: this.view.dom.controlsHolder,
				inputs
			})
		}
		// TODO: handle multiple chart download when there is a divide by term
		this.components.controls.on('downloadClick.scatter', async event => {
			this.download(event)
		})
	}

	async download(event) {
		if (this.model.is2DLarge || this.model.is3D) {
			const url = await this.getWebglImage()
			downloadImage(url)
		} else {
			const name2svg = this.getChartImages()
			const menu = new DownloadMenu(name2svg, 'scatter', () => {
				return this.toText()
			})
			menu.show(event.clientX, event.clientY, event.target)
		}
	}

	/** Build the downloadable image for the webgl (2D large / 3D) plots. The webgl canvas is now
	 * transparent and overlaid on chart.svg, which carries the axes, titles, legend and the white
	 * plot-area background. A plain canvas.toDataURL() would therefore export only the points on a
	 * transparent background, so composite the svg and the webgl canvas onto one export canvas.
	 * For a server-rendered single-cell plot there is no webgl canvas — renderLargeSingleCell() puts
	 * the server image into an SVG <image> — so return that image source directly. When there is no
	 * co-located svg to composite, fall back to serializing the canvas on its own. */
	async getWebglImage(): Promise<string> {
		// this.vm.canvas is an HTMLCanvasElement for the webgl point cloud, but renderLargeSingleCell()
		// assigns a d3 selection wrapping an SVG <image>; normalize either to a DOM node
		const rawCanvas: any = this.vm.canvas
		const canvasNode = typeof rawCanvas?.node === 'function' ? rawCanvas.node() : rawCanvas

		// server-rendered single-cell plot: no HTML canvas to composite, so return the server image's
		// source (the <image> href) directly rather than calling toDataURL() on a non-canvas node
		if (canvasNode instanceof SVGImageElement) {
			const href =
				canvasNode.href?.baseVal || canvasNode.getAttribute('href') || canvasNode.getAttribute('xlink:href') || ''
			// names drawn over the image (renderPlotLabels(), e.g. of the cell groups) are svg text beside it,
			// and not part of the server image: draw them onto a copy of the image
			const labels = [...(canvasNode.parentNode?.querySelectorAll('text.sjpp-scatter-img-label') || [])]
			if (!href || !labels.length) return href
			const img = await new Promise<HTMLImageElement>((resolve, reject) => {
				const i = new Image()
				i.onload = () => resolve(i)
				i.onerror = reject
				i.src = href
			})
			const out = document.createElement('canvas')
			out.width = img.naturalWidth
			out.height = img.naturalHeight
			const ctx = out.getContext('2d')!
			ctx.drawImage(img, 0, 0)
			// the image may have more pixels than its size on screen (device pixel ratio); the names are placed
			// in screen coordinates
			const scale = img.naturalWidth / (Number(canvasNode.getAttribute('width')) || img.naturalWidth)
			ctx.scale(scale, scale)
			ctx.textAlign = 'center'
			ctx.textBaseline = 'middle'
			ctx.lineJoin = 'round'
			for (const text of labels) {
				const style = window.getComputedStyle(text)
				ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
				ctx.strokeStyle = text.getAttribute('stroke') || '#fff'
				ctx.lineWidth = Number(text.getAttribute('stroke-width')) || 3
				ctx.fillStyle = text.getAttribute('fill') || '#111'
				const x = Number(text.getAttribute('x'))
				let y = Number(text.getAttribute('y'))
				// one tspan per line, the second and later ones with the line height as dy
				for (const line of text.querySelectorAll('tspan')) {
					y += Number(line.getAttribute('dy')) || 0
					ctx.strokeText(line.textContent || '', x, y)
					ctx.fillText(line.textContent || '', x, y)
				}
			}
			return out.toDataURL('image/png')
		}

		const canvas = canvasNode as HTMLCanvasElement
		const container = canvas?.parentNode as HTMLElement | null
		const svgNode = container?.querySelector('svg') as SVGSVGElement | null
		if (!svgNode) return canvas.toDataURL('image/png')

		const width = svgNode.width.baseVal.value || Number(svgNode.getAttribute('width'))
		const height = svgNode.height.baseVal.value || Number(svgNode.getAttribute('height'))

		// serialize the svg, copying font styles onto the clone so the axis/legend text renders
		// correctly when the svg is drawn as a standalone image
		const svgClone = svgNode.cloneNode(true) as SVGSVGElement
		svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
		const computed = window.getComputedStyle(svgNode)
		svgClone.style.setProperty('font-family', computed.getPropertyValue('font-family'))
		svgClone.style.setProperty('font-size', computed.getPropertyValue('font-size'))
		const svgStr = new XMLSerializer().serializeToString(svgClone)
		const svgImg = await new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image()
			img.onload = () => resolve(img)
			img.onerror = reject
			img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr)
		})

		const out = document.createElement('canvas')
		out.width = width
		out.height = height
		const ctx = out.getContext('2d')!
		// restore the former opaque white background of the exported image
		ctx.fillStyle = 'white'
		ctx.fillRect(0, 0, width, height)
		// axes, titles, legend and the plot-area background
		ctx.drawImage(svgImg, 0, 0, width, height)
		// the webgl points, overlaid on the plot area at the same axis-margin offset used on screen
		const offsetX = parseFloat(canvas.style.left) || this.model.axisOffset.x
		const offsetY = parseFloat(canvas.style.top) || this.model.axisOffset.y
		ctx.drawImage(canvas, offsetX, offsetY, this.settings.svgw, this.settings.svgh)
		return out.toDataURL('image/png')
	}
	toText() {
		const lines: string[] = []
		const h: string[] = [
			this.settings.itemLabel,
			this.config.term?.term?.name || 'x',
			this.config.term2?.term?.name || 'y'
		]
		if (this.config.colorTW) h.push(this.config.colorTW.term.name)
		if (this.config.shapeTW) h.push(this.config.shapeTW.term.name)
		lines.push(h.join('\t'))
		for (const c of this.model.charts) {
			if (!c.data?.samples) continue
			for (const s of c.data.samples) {
				const l: any[] = [] // one text line for each sample
				l.push(s.sample || s.sampleId)
				l.push(s.x)
				l.push(s.y)
				// these are quick fix and won't give available mutation. need to revise poor choice of "category" key
				if (this.config.colorTW) l.push(s.category)
				if (this.config.shapeTW) l.push(s.shape)
				lines.push(l.join('\t'))
			}
		}
		return lines.join('\n')
	}

	getChartImages() {
		const chartImages: any[] = []
		for (const chart of this.model.charts) {
			const name = `${this.config.name || ''}${chart.id == 'Default' ? '' : ' ' + chart.id}	`
			chartImages.push({ name, svg: chart.svg })
		}
		return chartImages
	}
}

export async function getPlotConfig(opts, app) {
	const plot: any = {
		groups: [],
		// scatter controls may use defaultUiLabels or ignore the defaults for custom labels with a different key-value schema
		controlLabels: Object.assign({}, defaultUiLabels, app.vocabApi.termdbConfig.uiLabels || {}),
		settings: {
			controls: {
				isOpen: false // control panel is hidden by default
			},
			sampleScatter: getDefaultScatterSettings(opts),
			startColor: {}, //dict to store the start color of the gradient for each chart when using continuous color
			stopColor: {} //dict to store the stop color of the gradient for each chart when using continuous color
		}
	}

	try {
		let defaultConfig = {}
		// observe default config specified in ds, if available
		if (opts.name) {
			const p = app.vocabApi?.termdbConfig?.scatterplots?.find(i => i.name == opts.name)
			// a copy, since copyMerge() assigns its objects to plot by reference, and then opts and fillTermWrapper()
			// would change the ds config, which the chart button menu launches this plot from
			if (p) defaultConfig = structuredClone(p)
		}
		copyMerge(plot, defaultConfig, opts)

		// a per-sample (bySample) plot always shows its one cohort sample plus a fixed reference cloud,
		// so the cohort filter doesn't apply — hide the plot's "+Add new filter" UI
		if (plot.bySample) plot.hidePlotFilter = true

		if (plot.colorTW) await fillTermWrapper(plot.colorTW, app.vocabApi)
		if (plot.shapeTW) await fillTermWrapper(plot.shapeTW, app.vocabApi)
		if (plot.term) {
			if (!plot.term.q) plot.term.q = {}
			plot.term.q.mode = 'continuous'
			await fillTermWrapper(plot.term, app.vocabApi)
		}
		if (plot.term2) {
			if (!plot.term2.q) plot.term2.q = {}
			plot.term2.q.mode = 'continuous'
			await fillTermWrapper(plot.term2, app.vocabApi)
		}
		if (plot.term0) await fillTermWrapper(plot.term0, app.vocabApi)
		if (plot.scaleDotTW) await fillTermWrapper(plot.scaleDotTW, app.vocabApi)
		if (plot.sampleCategory) await fillTermWrapper(plot.sampleCategory.tw, app.vocabApi)

		// apply term-specific changes to the default object
		if (!plot.term && !plot.term2) plot.settings.sampleScatter.showAxes = false

		if (plot.term0?.q?.mode == 'continuous' && !app.hasWebGL())
			throw 'Can not load Z/Divide by term in continuous mode as WebGL is not supported'
		return plot
	} catch (e) {
		console.error(e)
		throw `${e} [sampleScatter getPlotConfig()]`
	}
}

export const scatterInit = getCompInit(Scatter)
// this alias will allow abstracted dynamic imports
export const componentInit = scatterInit

export function makeChartBtnMenu(holder, chartsInstance) {
	// the buttons of the pre-built plots, which have different names in each dataset. A guided tour points at them
	const menuDiv = holder.append('div').attr('data-testid', 'sjpp-scatter-plots')
	if (chartsInstance.state.termdbConfig.scatterplots)
		if (chartsInstance.state.termdbConfig.scatterplotsBySample) {
			makeBySampleScatterMenu(menuDiv, chartsInstance)
		} else if (
			chartsInstance.state.termdbConfig.scatterplots.length == 1 &&
			!chartsInstance.state.currentCohortChartTypes.includes('dynamicScatter')
		)
			openScatterPlot(chartsInstance.app, chartsInstance.state.termdbConfig.scatterplots[0])
		else {
			for (const plot of chartsInstance.state.termdbConfig.scatterplots) {
				/* plot:
				{
					name=str,
					dimensions=int,
					term={ id, ... }
				}
				*/
				menuDiv
					.append('button')
					.style('margin', '5px')
					.style('padding', '10px 15px')
					.style('border-radius', '20px')
					.style('border-color', '#ededed')
					.style('display', 'block')
					.text(plot.name)
					.on('click', () => {
						openScatterPlot(chartsInstance.app, plot)
						chartsInstance.dom.tip.hide()
					})
			}
		}

	// if "dynamicScatter" child type is present in currentCohortChartTypes, render the numeric term selection ui for dynamicScatter. if not, do not render ui
	if (chartsInstance.state.currentCohortChartTypes.includes('dynamicScatter')) {
		// dynamicScatter is enabled for this cohort. render ui and break loop
		const callback = (xterm, yterm) => {
			chartsInstance.app.dispatch({
				type: 'plot_create',
				config: {
					chartType: 'sampleScatter',
					term: { term: xterm, q: { mode: 'continuous' } },
					term2: { term: yterm, q: { mode: 'continuous' } },
					name: `${xterm.name} vs ${yterm.name}`
				}
			})
		}
		select2Terms(chartsInstance.dom.tip, chartsInstance.app, 'sampleScatter', 'numeric', callback)
	}
}

/* Render a sample-search UI for per-sample (bySample) scatter plots.
The plot names are sample ids; typing filters matching samples in a dropdown panel,
and selecting one opens that sample's scatter plot. */
function makeBySampleScatterMenu(menuDiv, chartsInstance) {
	const plots = chartsInstance.state.termdbConfig.scatterplots
	const datalistId = `bySampleScatterDatalist_${Math.random().toString(36).slice(2)}`

	menuDiv
		.append('div')
		.style('padding', '3px 5px')
		.style('font-size', '.85em')
		.style('color', '#555')
		.text('Search sample')

	const input = menuDiv
		.append('input')
		.attr('type', 'text')
		.attr('list', datalistId)
		.property('autocomplete', 'off')
		.attr('placeholder', plots[0]?.name || 'sample')
		.style('margin', '5px')
		.style('padding', '5px 8px')
		.style('width', '250px')

	const datalist = menuDiv.append('datalist').attr('id', datalistId)

	// message div shows hit count / no-match feedback
	const msg = menuDiv.append('div').style('padding', '2px 5px').style('font-size', '.8em').style('color', '#888')

	// cap the rendered options to avoid very large <datalist> DOMs for big cohorts
	addOptions(plots.map(p => p.name).slice(0, 500))

	input.on('keyup', () => {
		const str = input.node().value.toLowerCase()
		const startsWith: string[] = []
		const includes: string[] = []
		for (const p of plots) {
			const name = p.name.toLowerCase()
			if (name.startsWith(str)) startsWith.push(p.name)
			else if (name.includes(str)) includes.push(p.name)
		}
		const options = [...startsWith, ...includes].slice(0, 500)
		addOptions(options)
	})

	// fires when a datalist option is chosen or the user presses Enter on an exact match
	input.on('change', () => {
		const val = input.node().value
		const plot = plots.find(p => p.name == val)
		if (plot) open(plot)
	})

	function open(plot) {
		openScatterPlot(chartsInstance.app, plot)
		chartsInstance.dom.tip.hide()
	}

	function addOptions(options) {
		datalist.selectAll('option').remove()
		datalist
			.selectAll('option')
			.data(options)
			.enter()
			.append('option')
			.attr('value', d => d)
		msg.text(options.length == 0 ? 'No matching sample' : `${options.length} sample${options.length > 1 ? 's' : ''}`)
	}
}

export function openScatterPlot(app, plot, filter = null) {
	app.dispatch({
		type: 'plot_create',
		config: getScatterPlotConfig(plot, filter)
	})
}

/** the sampleScatter config of a prebuilt plot, an element of termdbConfig.scatterplots[] */
export function getScatterPlotConfig(plot, filter = null) {
	const config: any = {
		chartType: 'sampleScatter',
		name: plot.name,
		filter
	}
	if (plot.sampleCategory)
		config.sampleCategory = {
			tw: structuredClone(plot.sampleCategory.tw),
			order: plot.sampleCategory.order,
			defaultValue: plot.sampleCategory.defaultValue
		}
	if (plot.sampleType) config.sampleType = plot.sampleType
	// per-sample plot (one cohort sample + reference cloud); drives one-sample-specific UI
	if (plot.bySample) config.bySample = true
	if (plot.colorTW) config.colorTW = structuredClone(plot.colorTW)
	else if (plot.colorColumn) config.colorColumn = structuredClone(plot.colorColumn)

	if ('shapeTW' in plot) config.shapeTW = structuredClone(plot.shapeTW)
	if (plot.settings) config.settings = structuredClone(plot.settings)
	return config
}
