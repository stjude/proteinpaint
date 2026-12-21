import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '#plots/PlotBase.ts'
import { controlsInit } from './controls'
import { getT0T2defaultQ } from './summaryQ.ts'
import { fillTermWrapper } from '#termsetting'
import { dofetch3 } from '#common/dofetch'
import { Menu, renderTable, sayerror, type TableRow, type TableColumn } from '#dom'
import { debounce } from 'debounce'
import { getCombinedTermFilter } from '#filter'
import { fetchBrainImagingSamples } from './getBrainImagingSampleSet.ts'
import svgLegend from '#dom/svg.legend'
import { scaleLinear } from 'd3-scale'
import { rgb } from 'd3-color'
import { interpolateRgb } from 'd3-interpolate'

/* the image of one plane of a divide-by category. mirror is set in mirror mode: how many of the catNum
samples are mirrored to the left.
hidden is set when the spots with few samples are not drawn: those with less than `below`, a number of
samples, or with percent a percent of the samples */
type CategoryImg = {
	catNum: number
	url: string
	hidden?: { below: number; percent: boolean }
	mirror?: { mirroredNum: number }
}
// the images of one plane, keyed by divide-by category; {default: ..} when not divided
type ImgData = { dataUrls: { [category: string]: CategoryImg } }

class BrainImaging extends PlotBase implements RxComponent {
	static type = 'brainImaging'

	type: string
	components: { controls: any }
	legendLabelMouseup!: any
	// the images now shown, by plane; unset when none are shown (sample table, or an error message)
	imagesData?: { [index: string]: ImgData }
	legendRenderer!: any
	// the number of image requests of main() that are not answered yet
	loadingNum = 0
	legendItems!: any
	legendValues!: {
		[index: string]: {
			color: string
			colors?: string[]
			maxLength: number
			minLength?: number
			percent?: boolean
			lowOpacity?: number
			crossedOut?: boolean
		}
	}
	config!: any
	settings!: any
	dom!: any
	sampleRequestNum?: number
	// sample table mode: the template chosen by the toolbar radio; persists across re-renders
	tableRefKey?: string

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.type = BrainImaging.type
		this.components = { controls: {} }
		setInteractivity(this)
	}

	/* the chart has two modes, decided by config.selectedSampleFileNames:
	- absent: "sample table" mode, launched from the chart button. lists the imaging samples
	  passing the sandbox's local filter (plus the global filter) for the user to pick from;
	  "Generate image" launches a new sandbox in image mode
	- present: "image" mode, renders the selected samples on a brain template. also launched
	  directly by sample view, matrix and groups, which supply the samples themselves */
	isSampleTableMode(config) {
		return !config.selectedSampleFileNames
	}

	async init(appState) {
		const state = this.getState(appState)
		const holder = this.opts.holder
		if (this.isSampleTableMode(state.config)) {
			if (this.opts.header) {
				this.opts.header.style('padding-left', '7px').style('color', 'rgb(85, 85, 85)').html('Brain Imaging')
			}
			this.dom = { tableHolder: holder.append('div').style('padding', '10px') }
			return
		}
		if (this.opts.header) {
			const fileNames = state.config.selectedSampleFileNames
			// show individual sample names only for small selections; otherwise show the count
			const samplesLabel =
				fileNames.length < 3 ? fileNames.map(f => f.split('.nii')[0]).join(', ') : `${fileNames.length} samples`
			this.opts.header
				.style('padding-left', '7px')
				.style('color', 'rgb(85, 85, 85)')
				.html(`Brain Imaging: ${state.config.queryKey}/${samplesLabel}`)
		}
		const controlsHolder = holder.append('div').style('display', 'inline-block').style('vertical-align', 'top')
		const rightDiv = holder.append('div').style('display', 'inline-block').style('vertical-align', 'top')
		const headerHolder = rightDiv
			.append('div')
			.style('display', 'inline-block')
			.style('vertical-align', 'top')
			.style('padding', '10px')
		// positioned, for the loading text that is laid over the images
		const contentHolder = rightDiv.append('div').style('vertical-align', 'top').style('position', 'relative')
		const table = contentHolder.append('table').style('border-collapse', 'collapse')
		const headerTr = table.append('tr')
		// filled by renderImages(): per divide-by category, a label row and a row of the three plane images
		const imagesBody = table.append('tbody').style('background-color', 'black')
		const legendHolder = contentHolder.append('svg').style('width', '100%').on('mouseup', this.legendLabelMouseup)
		const legendMenu = new Menu({ padding: '0px' })
		/* shown while new images are requested, over the top left corner of the images that are still shown, so
		that nothing moves: the images stay as they are until the new ones replace them */
		const loadingDiv = contentHolder
			.append('div')
			.style('display', 'none')
			.style('position', 'absolute')
			.style('left', '6px')
			.style('padding', '2px 8px')
			.style('color', 'white')
			.style('background-color', 'rgba(0, 0, 0, 0.7)')
			.style('pointer-events', 'none')
			.text('Loading...')

		this.dom = {
			headerHolder,
			contentHolder,
			headerTr,
			imagesBody,
			legendHolder,
			legendMenu,
			loadingDiv
		}
		this.addSliders(state)

		const configInputsOptions = this.getConfigInputsOptions(state)

		this.components = {
			controls: await controlsInit({
				app: this.app,
				id: this.id,
				holder: controlsHolder,
				inputs: configInputsOptions
			})
		}
		this.components.controls.on('downloadClick.brainImaging', () => {
			this.downloadImage().catch(e => sayerror(this.dom.contentHolder, 'Cannot download: ' + (e?.message || e)))
		})
		this.legendRenderer = svgLegend({ holder: this.dom.legendHolder })
	}

	addSliders(state) {
		const settings = state.config.settings.brainImaging
		/* slice index ranges come from the template's voxel counts, read from the NIfTI
		header at server launch */
		const dims = state.RefNIdata?.dimensions
		const maxL = (dims?.l || 193) - 1
		const maxF = (dims?.f || 229) - 1
		const maxT = (dims?.t || 193) - 1

		const tr = this.dom.headerTr
		let td = tr.append('td')
		td.append('label').attr('for', 'saggital').text('Sagittal:')
		this.dom.saggitalSlider = td
			.append('input')
			.attr('id', 'saggital')
			.attr('type', 'range')
			.attr('min', 0)
			.attr('max', maxL)
			.attr('value', settings.brainImageL)
			.on('change', e => {
				this.editBrainImage('brainImageL', e.target.value)
			})
		this.dom.saggitalInput = td
			.append('input')
			.attr('type', 'number')
			.attr('min', 0)
			.attr('max', maxL)
			.attr('value', settings.brainImageL)
			.on('change', e => {
				this.editBrainImage('brainImageL', e.target.value)
			})
			.style('vertical-align', 'top')

		td = tr.append('td')

		td.append('label').attr('for', 'coronal').text('Coronal:')
		this.dom.coronalSlider = td
			.append('input')
			.attr('type', 'range')
			.attr('min', 0)
			.attr('max', maxF)
			.attr('value', settings.brainImageF)
			.on('change', e => {
				this.editBrainImage('brainImageF', e.target.value)
			})
		this.dom.coronalInput = td
			.append('input')
			.attr('type', 'number')
			.attr('min', 0)
			.attr('max', maxF)
			.attr('value', settings.brainImageF)
			.on('change', e => {
				this.editBrainImage('brainImageF', e.target.value)
			})
			.style('vertical-align', 'top')

		td = tr.append('td')

		td.append('label').attr('for', 'axial').text('Axial:')
		this.dom.axialSlider = td
			.append('input')
			.attr('id', 'axial')
			.attr('type', 'range')
			.attr('min', 0)
			.attr('max', maxT)
			.attr('value', settings.brainImageT)
			.on('change', e => {
				this.editBrainImage('brainImageT', e.target.value)
			})
		this.dom.axialInput = td
			.append('input')
			.attr('type', 'number')
			.attr('min', 0)
			.attr('max', maxT)
			.attr('value', settings.brainImageT)
			.on('change', e => {
				this.editBrainImage('brainImageT', e.target.value)
			})
	}

	editBrainImage(key, value) {
		if (!value) return
		const settings = { [key]: Number(value) }

		this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { brainImaging: settings } } })
	}

	/* downloads one png with the images of all planes and divide-by categories, laid out as in the
	plot: a row of sagittal, coronal and axial images per category, labeled when divided. the images
	are drawn at their full png size */
	async downloadImage() {
		if (!this.imagesData) return
		const planes = Object.values(this.imagesData)
		const categories = Object.keys(planes[0].dataUrls)
		if (!categories.length) return
		// rows[category index][plane index]
		const rows = await Promise.all(
			categories.map(category => Promise.all(planes.map(plane => loadImage(plane.dataUrls[category].url))))
		)
		const labels = categories.map(c => getRowLabel(c, planes[0].dataUrls[c], !!this.state.config.divideByTW))
		const labelHeight = labels.some(l => l) ? 40 : 0
		const colWidths = planes.map((_, i) => Math.max(...rows.map(row => row[i].naturalWidth)))
		const rowHeights = rows.map(row => Math.max(...row.map(img => img.naturalHeight)))

		const canvas = document.createElement('canvas')
		canvas.width = colWidths.reduce((a, b) => a + b, 0)
		canvas.height = rowHeights.reduce((a, b) => a + b + labelHeight, 0)
		const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
		ctx.fillStyle = 'black'
		ctx.fillRect(0, 0, canvas.width, canvas.height)
		ctx.fillStyle = 'white'
		ctx.textBaseline = 'middle'

		let y = 0
		for (const [r, row] of rows.entries()) {
			if (labelHeight) {
				// a label wider than the image is drawn in a smaller font
				ctx.font = '600 24px Arial'
				const fontSize = Math.floor(24 * Math.min(1, (canvas.width - 20) / ctx.measureText(labels[r]).width))
				ctx.font = `600 ${fontSize}px Arial`
				ctx.fillText(labels[r], 10, y + labelHeight / 2)
				y += labelHeight
			}
			let x = 0
			for (const [c, img] of row.entries()) {
				ctx.drawImage(img, x, y)
				x += colWidths[c]
			}
			y += rowHeights[r]
		}

		const a = document.createElement('a')
		a.download = 'brainImaging.png'
		a.href = canvas.toDataURL('image/png')
		a.click()
	}

	getConfigInputsOptions(state) {
		// the options of a chart of one sample, and the last ones of a chart of many samples
		const sharedOptions: any[] = []
		// offered when the dataset has the projections of the tumors of this template
		if (state.RefNIdata.projections) {
			sharedOptions.push({
				label: 'Project through all slices',
				type: 'checkbox',
				chartType: 'brainImaging',
				settingsKey: 'projection',
				boxLabel: '',
				title: 'Show the full outline of each tumor in each plane, instead of one slice. The slice sliders are not used'
			})
		}
		sharedOptions.push({
			label: 'Tumor opacity (%)',
			type: 'number',
			chartType: 'brainImaging',
			settingsKey: 'tumorOpacity',
			min: 0,
			max: 100,
			step: 10,
			title:
				'Opacity of the tumors at the top of the color scale. At 100 the template is hidden there; lower it to see the template through the tumors'
		})
		// one sample has no categories to divide or color by, and no other tumor to mirror onto
		if (state.config.selectedSampleFileNames.length == 1) return sharedOptions
		const mandatoryConfigInputOptions: any[] = [
			{
				label: 'Divide by',
				type: 'term',
				chartType: 'brainImaging',
				configKey: 'divideByTW',
				title: 'Categories to divide by',
				usecase: { target: 'brainImaging', detail: 'term0' },
				vocabApi: this.app.vocabApi,
				numericEditMenuVersion: ['discrete'],
				defaultQ4fillTW: getT0T2defaultQ()
			},
			{
				label: 'Color by',
				type: 'term',
				chartType: 'brainImaging',
				configKey: 'overlayTW',
				title: 'Categories to color the samples',
				usecase: { target: 'brainImaging', detail: 'term2' },
				vocabApi: this.app.vocabApi,
				numericEditMenuVersion: ['discrete'],
				defaultQ4fillTW: getT0T2defaultQ()
			},
			{
				label: 'Color scale in percent',
				type: 'checkbox',
				chartType: 'brainImaging',
				settingsKey: 'percentScale',
				boxLabel: '',
				title:
					'The color scale is in percent of the samples, and that of each divide-by and color-by category in percent of its own samples. When not checked, the categories share one scale in number of samples. Click the color scale to change its minimum and maximum'
			}
		]
		// offered when the dataset has the center of mass of the tumors of this template
		if (state.RefNIdata.centerOfMass) {
			mandatoryConfigInputOptions.push({
				label: 'Mirror tumors to the left',
				type: 'checkbox',
				chartType: 'brainImaging',
				settingsKey: 'mirror',
				boxLabel: '',
				title:
					'Show all tumors on one side, by the center of mass method: a tumor is flipped across the midline when its center of mass is on the right side. Tumors on the midline then lean to the left'
			})
		}
		mandatoryConfigInputOptions.push(...sharedOptions)
		return mandatoryConfigInputOptions
	}

	getState(appState) {
		const config = appState.plots.find(p => p.id === this.id)

		// global mass filter combined with this plot's local filter (config.filter,
		// set by the plot wrapper's filter UI); restricts which selected samples render
		const termfilter = getCombinedTermFilter(appState, config.filter)

		return {
			config,
			termfilter,
			dslabel: appState.vocab.dslabel,
			genome: appState.vocab.genome,
			termdbConfig: appState.termdbConfig,
			RefNIdata: appState.termdbConfig.queries.NIdata.references[config.queryKey]
		}
	}

	async main() {
		// set again below once images are rendered, so that a download never saves images no longer shown
		this.imagesData = undefined
		if (this.isSampleTableMode(this.state.config)) {
			await this.renderSampleTable()
			return
		}
		this.config = structuredClone(this.state.config) //to modify config on plot_edit
		this.settings = this.state.config.settings.brainImaging

		/* settings may be edited by the slider or the input, so we update the sliders and inputs to reflect the
		current settings. with projection, the tumors are not drawn from one slice: the sliders are disabled, and
		show the default slices, which are those of the template that is drawn */
		const projection = this.usesProjection()
		const defaults = getDefaultSlices(this.state.RefNIdata)
		const slices = [
			[this.dom.saggitalSlider, this.dom.saggitalInput, projection ? defaults.l : this.settings.brainImageL],
			[this.dom.coronalSlider, this.dom.coronalInput, projection ? defaults.f : this.settings.brainImageF],
			[this.dom.axialSlider, this.dom.axialInput, projection ? defaults.t : this.settings.brainImageT]
		]
		for (const [slider, input, value] of slices) {
			slider.property('value', value).property('disabled', projection)
			input.property('value', value).property('disabled', projection)
		}

		let data
		const stopLoading = this.startLoading()
		try {
			data = await Promise.all([
				this.requestImage('l', this.settings.brainImageL),
				this.requestImage('f', this.settings.brainImageF),
				this.requestImage('t', this.settings.brainImageT)
			])
		} catch (e: any) {
			this.showNoImage(e?.message || e)
			return
		} finally {
			stopLoading()
		}
		// e.g. none of the requested samples has an imaging file (sample view and
		// matrix may request any sample); show the message instead of crashing.
		// the route sends errors as a plain string, so it is not cached by dofetch3
		const failedIdx = data.findIndex(d => !d || typeof d == 'string' || d.error || !d.brainImage)
		if (failedIdx != -1) {
			const failed = data[failedIdx]
			this.showNoImage((typeof failed == 'string' && failed) || failed?.error || 'no brain imaging data')
			return
		}

		this.imagesData = {
			brainImageL: { dataUrls: data[0].brainImage },
			brainImageF: { dataUrls: data[1].brainImage },
			brainImageT: { dataUrls: data[2].brainImage }
		}
		// the legend is the same for the three planes
		this.legendValues = data[0].legend

		this.renderImages(Object.values(this.imagesData))
		this.renderLegend()
	}

	// the color scale is in percent of the samples, instead of in number of samples
	usesPercentScale(): boolean {
		return !!this.settings.percentScale
	}

	/* a click on the bar of a legend item opens the menu of the color scale, which calls this with the min and
	max that the user entered. the numbers are in the unit of the scale: samples, or with percent a percent
	of the samples. the range of each unit is kept on its own, so that the range of one unit is not used for
	the other when the "Color scale in percent" option changes */
	editScale(range: { min?: number; max?: number }, percent: boolean) {
		const min = Number(range.min)
		const max = Number(range.max)
		if (!(min >= 0 && min < max) || (percent && max > 100)) {
			window.alert(`The minimum must be 0 or more, and the maximum above it${percent ? ', up to 100' : ''}`)
			// the menu keeps the number that was entered: draws the legend again, with the range that is in use
			this.renderLegend()
			return
		}
		const settings = { [percent ? 'scaleRangePercent' : 'scaleRangeSamples']: { min, max } }
		this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { brainImaging: settings } } })
	}

	// the projection option is ticked, and the template has projections
	usesProjection(): boolean {
		return !!(this.state.RefNIdata.projections && this.settings.projection)
	}

	/* shows the loading text when the images take longer than LOADING_DELAY_MS, so that it does not flash for
	a request that is answered at once. returns a function to call when the request is done, which hides the
	text when no other request is pending */
	startLoading(): () => void {
		this.loadingNum++
		const timer = setTimeout(() => {
			this.dom.loadingDiv.style('top', `${this.dom.imagesBody.node().offsetTop + 6}px`).style('display', 'block')
		}, LOADING_DELAY_MS)
		return () => {
			clearTimeout(timer)
			this.loadingNum--
			if (!this.loadingNum) this.dom.loadingDiv.style('display', 'none')
		}
	}

	// shown when image data could not be generated, e.g. the sample has no imaging file
	showNoImage(message: any) {
		this.dom.imagesBody.selectAll('*').remove()
		this.dom.imagesBody
			.append('tr')
			.append('td')
			.attr('colspan', 3)
			.append('div')
			.style('color', 'white')
			.style('padding', '20px')
			.style('white-space', 'nowrap')
			.text(String(message))
		this.dom.legendHolder.selectAll('*').remove()
	}

	async requestImage(key, value) {
		const body = {
			genome: this.state.genome,
			dslabel: this.state.dslabel,
			refKey: this.state.config.queryKey,
			[key]: value,
			selectedSampleFileNames: this.state.config.selectedSampleFileNames,
			divideByTW: this.state.config.divideByTW,
			overlayTW: this.state.config.overlayTW,
			legendFilter: this.state.config.legendFilter,
			mirror: this.settings.mirror && this.state.RefNIdata.centerOfMass ? true : undefined,
			percentScale: this.usesPercentScale() ? true : undefined,
			// a single sample is drawn in one color, without a scale
			scaleRange:
				this.state.config.selectedSampleFileNames.length == 1
					? undefined
					: getScaleRange(this.settings, this.usesPercentScale()),
			projection: this.usesProjection() ? true : undefined,
			// the setting is in percent
			tumorOpacity: this.settings.tumorOpacity / 100,
			filter: this.state.termfilter?.filter
		}
		return await dofetch3('termdb/brainImaging', { body })
	}

	/* one row of sagittal, coronal and axial images per divide-by category, in the columns of the
	sliders. the three planes have the same categories, so a category is labeled once, above its row */
	renderImages(planes: ImgData[]) {
		const body = this.dom.imagesBody
		body.selectAll('*').remove()
		/* no image when every sample that could be drawn is in a category hidden in the legend. the legend
		stays, to show the categories again */
		if (!Object.keys(planes[0].dataUrls).length)
			body
				.append('tr')
				.append('td')
				.attr('colspan', planes.length)
				.append('div')
				.style('color', 'white')
				.style('padding', '20px')
				.style('white-space', 'nowrap')
				.text(
					'No tumor to draw in the categories that are shown. Click a crossed-out legend label to show its category.'
				)
		for (const category of Object.keys(planes[0].dataUrls)) {
			const label = getRowLabel(category, planes[0].dataUrls[category], !!this.state.config.divideByTW)
			if (label)
				body
					.append('tr')
					.append('td')
					.attr('colspan', planes.length)
					.attr('class', 'pp-chart-title')
					.style('padding', '10px 10px 0px 10px')
					.style('font-weight', '600')
					.style('color', 'white')
					.style('font-size', '22px')
					.text(label)
			const tr = body.append('tr')
			for (const plane of planes) {
				// shown at 0.9 of the png size, which keeps the full-size png for quality and downloads;
				// zoom applies before the image loads, so it is not first shown at full size
				tr.append('td').append('img').style('zoom', 0.9).attr('src', plane.dataUrls[category]?.url)
			}
		}
	}

	/* sample table mode. re-runs on every state change, in particular when the local filter
	is edited: the table is rebuilt from a fresh sample query and checked rows are reset */
	async renderSampleTable() {
		const NIdata = this.state.termdbConfig.queries.NIdata
		const refKeys = Object.keys(NIdata.references)
		/* the template to render the selected samples on; a radio in the toolbar switches it,
		which refetches the samples and rebuilds the table with that template's sampleColumns
		(templates may differ in samples dir and columns) */
		const refKey = this.tableRefKey && refKeys.includes(this.tableRefKey) ? this.tableRefKey : refKeys[0]
		// guards against an earlier, slower sample query landing after a later one
		const requestNum = (this.sampleRequestNum = (this.sampleRequestNum || 0) + 1)

		const holder = this.dom.tableHolder
		holder.selectAll('*').remove()
		const loadingDiv = holder.append('div').style('opacity', 0.6).text('Loading samples...')

		const body = {
			genome: this.state.genome,
			dslabel: this.state.dslabel,
			refKey,
			// global mass filter combined with this sandbox's local filter
			filter: this.state.termfilter?.filter
		}
		let samples: any[]
		try {
			const result = await fetchBrainImagingSamples(body)
			samples = result.samples || []
		} catch (e: any) {
			if (requestNum != this.sampleRequestNum) return // superseded by a newer render
			loadingDiv.remove()
			sayerror(holder, e?.message || String(e))
			return
		}
		if (requestNum != this.sampleRequestNum) return // superseded by a newer render
		loadingDiv.remove()

		if (!samples.length) {
			holder.append('div').style('opacity', 0.6).text('No imaging samples match the current filter')
			return
		}

		const columns = await getTableColumns(this, refKey)
		if (requestNum != this.sampleRequestNum) return

		// samples currently shown in the table (narrowed by the search box)
		let shownSamples = samples
		// sample names checked by the user; persists across search box re-renders
		const selectedSamples = new Set<string>()

		/* shrink-to-fit container: its width follows the table (also when the user drags
		the table's resize handle), so the toolbar above spans exactly the table width */
		const container = holder.append('div').style('display', 'inline-block')
		/* toolbar above the table, always visible: Generate image + template radios on the
		left, sample count + search on the right, flush with the table's right edge */
		const toolbar = container
			.append('div')
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('gap', '30px')
			.style('padding', '5px 0px')
		const generateBtn = toolbar
			.append('button')
			.attr('data-testid', 'sjpp-brainImaging-generate')
			.property('disabled', true)
			// same pill style as the chart menu buttons, e.g. sample scatter
			.style('padding', '10px 15px')
			.style('border-radius', '20px')
			.style('border-color', '#ededed')
			.text('Generate image')
			.on('click', () => {
				if (!selectedSamples.size) return
				const selectedSampleFileNames = [...selectedSamples].map(s => s + '.nii')
				// launch the images in a new sandbox; this table stays for further launches.
				// default slice positions are resolved by getPlotConfig() from the template's parameters
				this.app.dispatch({
					type: 'plot_create',
					config: {
						chartType: 'brainImaging',
						queryKey: refKey,
						selectedSampleFileNames
					}
				})
			})
		if (refKeys.length > 1) {
			const span = toolbar.append('span')
			span.append('span').style('opacity', 0.6).text('Template: ')
			const name = `sjpp-brainImaging-template-${this.id}`
			for (const k of refKeys) {
				const label = span.append('label').style('margin-right', '10px').style('cursor', 'pointer')
				label
					.append('input')
					.attr('type', 'radio')
					.attr('name', name)
					.attr('value', k)
					.property('checked', k == refKey)
					.on('change', () => {
						this.tableRefKey = k
						this.renderSampleTable()
					})
				label.append('span').text(' ' + k)
			}
		}
		const countLabel = toolbar.append('span').style('margin-left', 'auto').style('opacity', 0.6)
		// debounce: re-rendering a large table on every keystroke is janky
		const debouncedRenderRows = debounce(() => renderRows(), 200)
		const searchInput = toolbar
			.append('input')
			.attr('type', 'search')
			.attr('aria-label', 'Search samples')
			.attr('placeholder', 'Search samples')
			.style('width', '200px')
			.on('input', debouncedRenderRows)
		const tableDiv = container.append('div')

		// line up the button's left edge with the table's checkbox column
		const alignToolbar = () => {
			const checkbox = tableDiv.select('input[type=checkbox]').node()
			if (!checkbox) return
			const offset = checkbox.getBoundingClientRect().left - container.node().getBoundingClientRect().left
			toolbar.style('padding-left', `${Math.max(0, offset)}px`)
		}

		const updateToolbar = (str: string) => {
			countLabel.text(
				(str ? `${shownSamples.length} of ${samples.length} samples` : `${samples.length} samples`) +
					(selectedSamples.size ? `; ${selectedSamples.size} selected` : '')
			)
			// considers all selections, also those hidden by the search
			generateBtn.property('disabled', !selectedSamples.size)
		}

		const renderRows = () => {
			const str = searchInput.property('value').trim().toLowerCase()
			shownSamples = !str
				? samples
				: samples.filter(s => Object.values(s).some(v => v != undefined && String(v).toLowerCase().includes(str)))
			updateToolbar(str)
			const rows = getTableRows(shownSamples, this.state, refKey)
			tableDiv.selectAll('*').remove()
			renderTable({
				rows,
				columns,
				resize: true,
				singleMode: false,
				div: tableDiv,
				maxHeight: '60vh',
				header: { allowSort: true },
				selectedRows: shownSamples.map((s, i) => (selectedSamples.has(s.sample) ? i : -1)).filter(i => i >= 0),
				/* fires per checkbox on any change, incl. check-all. the checkbox value is the
				index into the rows array passed above, i.e. into shownSamples, also after
				sorting. rows hidden by the search keep their recorded state, so selections
				persist across searches */
				noButtonCallback: (_i: number, node: any) => {
					const sample = shownSamples[Number(node.value)]?.sample
					if (!sample) return
					if (node.checked) selectedSamples.add(sample)
					else selectedSamples.delete(sample)
					updateToolbar(str)
				}
			})
			alignToolbar()
		}
		renderRows()
	}

	renderLegend() {
		// with a single sample the intensity color scale carries no information; skip it
		if (this.state.config.selectedSampleFileNames?.length == 1) {
			this.dom.legendHolder.selectAll('*').remove()
			return
		}
		const legendItems: any[] = []
		for (const [label, v] of Object.entries(this.legendValues)) {
			const { colors, domain } = getLegendScale(v)
			legendItems.push({
				text: getLegendText(label, !!v.percent),
				width: 140,
				scale: scaleLinear(domain, colors).clamp(true),
				colors,
				domain,
				key: label,
				crossedOut: v.crossedOut,
				// a click on the bar opens a menu to set the min and the max of the color scale
				numericInputs: {
					cutoffMode: 'fixed',
					fixedOnly: true,
					callback: range => this.editScale(range, !!v.percent)
				}
			})
		}
		this.legendItems = legendItems
		const legendRendererData = [
			{
				items: legendItems
			}
		]

		this.legendRenderer(legendRendererData, {
			settings: {
				fontsize: 16,
				iconh: 14,
				iconw: 14,
				dimensions: {
					xOffset: 0
				}
			}
		})
	}
}

export const brainImaging = getCompInit(BrainImaging)
export const componentInit = brainImaging

/** the colors of the legend bar of a category, and the value of each color. the colors of the image run
from 0 to the top of the scale:
- not colored by a term: the colors of the image layer, evenly spaced
- a color-by category: from a light tint of its color to the color, since its image layer runs from a
  see-through layer, of opacity lowOpacity, to a solid layer of the color
- a category hidden in the legend: from white to its color
when the scale starts above 0 (minLength), since a spot with less is not drawn, the bar is the part of
these colors from there to the top: the color at minLength, then the colors above it at their own values,
so that the bar has the color of the image at every value */
export function getLegendScale(v: {
	color: string
	colors?: string[]
	maxLength: number
	minLength?: number
	lowOpacity?: number
}): {
	colors: string[]
	domain: number[]
} {
	let colors = v.colors
	if (!colors) {
		const low = rgb(v.lowOpacity ? interpolateRgb('white', v.color)(v.lowOpacity) : 'white').formatHex()
		colors = [low, v.color]
	}
	const last = colors.length - 1
	const domain = colors.map((_, i) => (v.maxLength * i) / last)
	if (!v.minLength) return { colors, domain }
	const min = v.minLength
	const scale = scaleLinear(domain, colors).clamp(true)
	const above = domain.map((value, i) => ({ value, color: colors[i] })).filter(stop => stop.value > min)
	return {
		colors: [rgb(scale(min)).formatHex(), ...above.map(stop => stop.color)],
		domain: [min, ...above.map(stop => stop.value)]
	}
}

// how long the images may take before the loading text is shown, in milliseconds
const LOADING_DELAY_MS = 300

/** the range of the color scale of an image request, in the unit of the scale: in percent of the samples,
or in samples. undefined when none is set for the unit, and then the server draws every spot with a sample */
export function getScaleRange(settings: any, percent: boolean): { min: number; max: number } | undefined {
	return percent ? settings.scaleRangePercent : settings.scaleRangeSamples
}

/** the default sagittal (l), coronal (f) and axial (t) slices of a template (an NIdata.references entry):
its parameters, else the volume midpoint, else default numbers */
export function getDefaultSlices(ref: any): { l: number; f: number; t: number } {
	const parameters = ref?.parameters
	const dims = ref?.dimensions
	return {
		l: parameters?.l ?? (dims ? Math.floor(dims.l / 2) : 98),
		f: parameters?.f ?? (dims ? Math.floor(dims.f / 2) : 81),
		t: parameters?.t ?? (dims ? Math.floor(dims.t / 2) : 53)
	}
}

export async function getPlotConfig(opts, app) {
	/* default slice positions come from the template's dataset-configured
	parameters (NIdata.references[queryKey].parameters in e.g. DISCOVER.hg38.ts); a ds
	that omits parameters falls back to the volume midpoint (dimensions are
	read from the NIfTI header at server launch), then to default numbers */
	const ref = app.vocabApi?.termdbConfig?.queries?.NIdata?.references?.[opts.queryKey]
	const slices = getDefaultSlices(ref)
	const settings = {
		brainImaging: {
			brainImageL: slices.l,
			brainImageF: slices.f,
			brainImageT: slices.t,
			// mirror mode: the tumors with their center of mass on the right side are mirrored to the left
			mirror: false,
			// the color scale is in percent of the samples, and that of each divide-by and color-by category in
			// percent of its own samples. when false, the categories share one scale in number of samples
			percentScale: true,
			// each tumor is drawn where it has tumor in any slice of the plane, instead of in one slice
			projection: false,
			/* the range of the color scale in percent, which the user changes from the legend: a spot with less than
			min percent of the samples is not drawn, to leave out the outer reach of the tumors, where few of them
			overlap. the range of the scale in samples is scaleRangeSamples, which is not set until the user sets it */
			scaleRangePercent: { min: 5, max: 100 },
			// opacity of the tumors at the top of their color scale, in percent. starts at the server default
			tumorOpacity: ref?.tumorOpacity * 100
		}
	}
	const config: any = { chartType: 'brainImaging', settings }
	copyMerge(config, opts)
	/* a tw of a saved session is only raw until it is filled here, same as every other
	chart type. required, since a session is serialized without the derived properties
	of a geneVariant term, see trimGvTermsForSave() */
	if (config.overlayTW) config.overlayTW = await fillTermWrapper(config.overlayTW, app.vocabApi)
	if (config.divideByTW) config.divideByTW = await fillTermWrapper(config.divideByTW, app.vocabApi)
	return config
}

/* the label above the images of a divide-by category: the category and its sample count when divided,
then in mirror mode the mirrored count, then the spots that are not drawn. empty when none applies */
export function getRowLabel(category: string, img: CategoryImg, divided: boolean): string {
	const label = getCategoryLabel(category, img, divided)
	if (!img.hidden) return label
	const { below, percent } = img.hidden
	const spots = percent ? `less than ${below}% of the samples` : `fewer than ${below} samples`
	const note = `spots with ${spots} are not shown`
	return label ? `${label}; ${note}` : note[0].toUpperCase() + note.slice(1)
}

function getCategoryLabel(category: string, img: CategoryImg, divided: boolean): string {
	if (!img.mirror) return divided ? `${category} (n=${img.catNum})` : ''
	const head = divided ? `${category} (n=${img.catNum})` : `${img.catNum} tumors`
	return `${head}: ${img.mirror.mirroredNum} mirrored to the left`
}

/* the text of a legend item of an overlay category; 'default' is the only item when there is no overlay
term. percent: the scale is in percent of the samples of each image, instead of a number of samples */
export function getLegendText(category: string, percent: boolean): string {
	if (category == 'default') return percent ? '% of samples' : 'Combined Intensity'
	return percent ? `${category} (% of samples)` : category
}

function getTableRows(samples, state, refKey): TableRow[] {
	const rows: TableRow[] = []
	for (const sample of samples) {
		// first cell is sample name
		const row = [{ value: sample.sample }]

		// optional sample columns
		for (const c of state.termdbConfig.queries.NIdata.references[refKey].sampleColumns || []) {
			row.push({ value: sample[c.termid] })
		}
		rows.push(row)
	}
	return rows
}

async function getTableColumns(self, refKey): Promise<TableColumn[]> {
	// first column is sample and is hardcoded
	const columns: TableColumn[] = [{ label: 'Sample', sortable: true }]

	// add in optional sample columns
	for (const c of self.state.termdbConfig.queries.NIdata.references[refKey].sampleColumns || []) {
		columns.push({
			label: (await self.app.vocabApi.getterm(c.termid)).name,
			sortable: true
		})
	}

	return columns
}

function loadImage(url: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image()
		img.onload = () => resolve(img)
		img.onerror = () => reject(new Error('cannot load brain image'))
		img.src = url
	})
}

function setInteractivity(self) {
	self.legendLabelMouseup = event => {
		// a click on the bar of a legend item opens the menu of the color scale instead, see editScale()
		if (event.target.closest('[data-testid="sjpp-color-scale"]')) return
		const targetData = event.target.__data__
		if (!targetData || targetData.key == 'default') return
		const legendMenu = self.dom.legendMenu.clear()
		const legendMenuDiv = legendMenu.d.append('div')
		const legendFilter = self.state.config.legendFilter ? [...self.state.config.legendFilter] : []

		const legendFilterIndex = legendFilter.indexOf(targetData.key)

		if (legendFilterIndex !== -1 || legendFilter.length + 1 !== self.legendItems.length) {
			// only show the Hide option when the cat is not the last shown cat
			legendMenuDiv
				.append('div')
				.attr('class', 'sja_menuoption sja_sharp_border')
				.text(legendFilterIndex == -1 ? 'Hide' : 'Show')
				.on('click', () => {
					legendMenu.hide()
					if (legendFilterIndex == -1) legendFilter.push(targetData.key)
					else legendFilter.splice(legendFilterIndex, 1)

					self.app.dispatch({
						type: 'plot_edit',
						id: self.id,
						config: { legendFilter }
					})
				})
		}

		legendMenuDiv
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.text('Show only')
			.on('click', () => {
				legendMenu.hide()
				const legendFilter: unknown[] = []
				for (const legendCat of self.legendItems) {
					if (legendCat.key !== targetData.key) legendFilter.push(legendCat.key)
				}
				self.app.dispatch({
					type: 'plot_edit',
					id: self.id,
					config: { legendFilter }
				})
			})

		legendMenuDiv
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.text('Show all')
			.on('click', () => {
				legendMenu.hide()
				self.app.dispatch({
					type: 'plot_edit',
					id: self.id,
					config: { legendFilter: [] }
				})
			})

		//TODO: support changing color for grouped geneVariant term
		if (self.state.config.overlayTW.term.type != 'geneVariant') {
			/* the color as drawn, which for a light category color is a darker one. a hidden category is not
			drawn, and has the color of the term */
			const drawn = self.legendValues[targetData.key]
			let color =
				(!drawn?.crossedOut && drawn?.color) ||
				self.state.config.overlayTW?.term?.values?.[targetData.key]?.color ||
				'red'
			color = rgb(color).formatHex() //so that the color is in the correct format to be shown in the input
			legendMenuDiv
				.append('div')
				.attr('class', 'sja_sharp_border')
				.style('padding', '0px 10px')
				.text('Color:')
				.append('input')
				.attr('type', 'color')
				.attr('value', color)
				.on('change', e => {
					self.changeColor(targetData.key, e.target.value)
				})
		}
		legendMenu.showunder(event.target)
	}

	self.changeColor = async function (key, color) {
		const tw = self.config.overlayTW

		if (!tw.term.values) tw.term.values = {}
		if (!tw.term.values[key]) tw.term.values[key] = {}
		tw.term.values[key].color = color

		await self.app.dispatch({
			type: 'plot_edit',
			id: self.id,
			config: { overlayTW: tw }
		})
	}
}
