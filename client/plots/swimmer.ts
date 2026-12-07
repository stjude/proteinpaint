import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '#plots/PlotBase.ts'
import { controlsInit } from './controls'
import { dofetch3 } from '#common/dofetch'
import { Menu, DownloadMenu, axisstyle, shapes, shapeSelector, make_radios, DataPointInteractions } from '#dom'
import { rgb } from 'd3-color'
import { getCombinedTermFilter } from '#filter'
import { getColors } from '#shared/common.js'
import { scaleLinear } from 'd3-scale'
import { axisBottom } from 'd3-axis'
import { create, pointer } from 'd3-selection'
import type { HoverShapeSpec } from '#dom/hoverShapes'
import type {
	SwimmerLane,
	SwimmerLegendItem,
	SwimmerPoint,
	SwimmerRequest,
	SwimmerResponse,
	SwimmerTimeReference
} from '#types'
import { getTermValue } from './sampleView/sampleView.ts'
import { getT0T2defaultQ } from './summaryQ.ts'
import { fillTermWrapper, termsettingInit } from '#termsetting'

/*
swimmer plot: one horizontal lane per patient. the thin grey base bar spans from
time 0 to the lane end (the terminal event, e.g. death, else the latest event or interval end);
colored segments mark treatment intervals; dots mark clinical events. when the ds has time references
(e.g. birth, diagnosis, treatment start), radio buttons above the plot switch time 0 between them.
*/

type LegendEntry = {
	key: string
	label: string
	color: string
	shape: string
	/** marker height relative to the other events */
	size: number
	sampleTerms?: string[]
	/** hidden by the user in the legend: its segments or markers are not drawn */
	hidden: boolean
}

/** user changes to one legend item, overriding the ds config */
type LegendOverride = { color?: string; shape?: string; hidden?: boolean }

/** legend overrides by legend label (items of several keys merged under one label change together).
hidden is stored as false rather than deleted, since plot_edit merges settings and cannot remove keys */
type LegendOverrides = {
	categories: { [label: string]: LegendOverride }
	events: { [label: string]: LegendOverride }
	/** categories of the "mark by" term on linked points (e.g. ctDNA status of CSF dots) */
	pointCategories: { [label: string]: LegendOverride }
}

/** linked points (with a point sample) that have no value for the "mark by" term */
const noValueCategory = 'No value'

/** pixel gap between a lane name and the lane area */
const labelGap = 14

/** pixel width of the legend column, right of the lanes */
const legendWidth = 190

/** a drawn event marker, in the pixel space of its panel, for the hover and click hit test */
type MarkerHit = {
	p: SwimmerPoint
	lane: SwimmerLane
	entry: LegendEntry
	/** legend entry of the "mark by" category of a marked point */
	mark?: LegendEntry
	shape: string
	color: string
	/** marker center */
	x: number
	y: number
	height: number
	/** half the drawn width of the shape */
	halfWidth: number
}

/** one lane of a panel, for hovering its interval segments and base bar */
type LaneRow = {
	lane: SwimmerLane
	end: number
	/** drawn segments, with their pixel extent incl. the arrowhead of an ongoing interval */
	segments: { r: SwimmerLane['ranges'][number]; entry: LegendEntry; x0: number; x1: number }[]
}

/** bounding box of each shape path within its 16x16 icon box, measured once per shape. the icons fill
that box unevenly (e.g. the cross spans 12px, the circle 16px), so sizing by the box would give markers
of different heights */
const shapeBBox = new Map<string, { x: number; y: number; width: number; height: number }>()

/** the #dom shape of a marker `height` px tall: its path transform, centering the shape at 0,0, and its drawn
half width. uses the measured bbox of the shape, else its 16x16 icon box */
function getMarkerGeometry(shapeKey: string, height: number) {
	const key = shapes[shapeKey] ? shapeKey : 'filledCircle'
	const shape = shapes[key]
	const bb = shapeBBox.get(key) || { x: 0, y: 0, width: 16, height: 16 }
	// solid shapes get a thin white halo, to stand out on segments and on each other; line shapes (cross,
	// outlines) are thin filled paths, so a same-colored stroke thickens them to stay legible. the stroke (px)
	// is subtracted from the height
	const strokePx = shape.isFilled ? Math.min(1, height * 0.1) : Math.max(1, height * 0.08)
	const scale = Math.max(0.1, height - strokePx) / bb.height
	return {
		shape,
		strokePx,
		scale,
		transform: `scale(${scale}) translate(${-(bb.x + bb.width / 2)},${-(bb.y + bb.height / 2)})`,
		halfWidth: (bb.width * scale + strokePx) / 2
	}
}

/** outline of a marker's shape centered at (cx, cy), 2px larger on each side; the hover outline and the
outline of a highlighted sample's event */
function getMarkerOutline(shape: string, cx: number, cy: number, height: number): HoverShapeSpec {
	const m = getMarkerGeometry(shape, height + 4)
	return { path: m.shape.path, transform: `translate(${cx},${cy}) ${m.transform}`, stroke: 'black', fill: 'none' }
}

/** the hover outline around the marker of a highlighted sample's event centered at (cx, cy), with the
sample name above it */
function drawHighlightOutline(holder, shape: string, cx: number, cy: number, height: number, label: string) {
	const o = getMarkerOutline(shape, cx, cy, height)
	holder
		.append('path')
		.attr('data-testid', 'sjpp-swimmer-highlight')
		.attr('d', o.path)
		.attr('transform', o.transform)
		.attr('fill', 'none')
		.attr('stroke', o.stroke!)
		.attr('stroke-width', 1.5)
		.style('vector-effect', 'non-scaling-stroke')
	holder
		.append('text')
		.attr('x', cx)
		.attr('y', cy - (height + 4) / 2 - 3)
		.attr('text-anchor', 'middle')
		.attr('font-size', 10)
		.attr('font-weight', 600)
		.attr('paint-order', 'stroke')
		.attr('stroke', '#fff')
		.attr('stroke-width', 3)
		.attr('fill', '#111827')
		.text(label)
}

/** draw an event marker centered at (cx, cy) inside holder, scaled so the visible shape is `height` px tall.
the shape is a key of the shared #dom shapes */
function drawMarker(holder, shapeKey: string, cx: number, cy: number, height: number, color: string) {
	const key = shapes[shapeKey] ? shapeKey : 'filledCircle'
	const g = holder.append('g').attr('transform', `translate(${cx},${cy})`)
	const path = g.append('path').attr('d', shapes[key].path).attr('fill', color)
	if (!shapeBBox.has(key)) {
		const b = path.node().getBBox()
		// getBBox() is all zeros while the svg is hidden or detached; the icon box is used then, without caching
		if (b.width && b.height) shapeBBox.set(key, { x: b.x, y: b.y, width: b.width, height: b.height })
	}
	const m = getMarkerGeometry(key, height)
	path
		.attr('transform', m.transform)
		.attr('stroke', m.shape.isFilled ? 'white' : color)
		.attr('stroke-width', m.strokePx / m.scale)
		.attr('stroke-linejoin', 'round')
	return g
}

/** a 14px marker icon as svg markup, for html table cells */
function getMarkerIconHtml(shapeKey: string, color: string): string {
	const svg = create('svg').attr('width', 14).attr('height', 14).style('vertical-align', 'middle')
	drawMarker(svg, shapeKey, 7, 7, 12, color)
	return svg.node()!.outerHTML
}

type SwimmerSettings = {
	/** pixel height of one lane, including spacing */
	rowHeight: number
	/** pixel width of the lane area, excluding sample names and legend */
	plotWidth: number
	/** 'end': longest lane first; 'sample': by lane (patient) name */
	sortBy: 'end' | 'sample'
	showSampleNames: boolean
	legend: LegendOverrides
	/** key of a ds time reference (swimmer.timeReferences); unset: the ds default */
	timeReference?: string
}

class Swimmer extends PlotBase implements RxComponent {
	static type = 'swimmer'

	type: string
	components: { controls: any }
	dom!: {
		holder: any
		controlsHolder: any
		errdiv: any
		loadingDiv: any
		plotDiv: any
		noteDiv: any
		tip: Menu
	}
	renderer!: SwimmerRenderer

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.type = Swimmer.type
		this.components = { controls: {} }
		if (this.opts.header) {
			this.opts.header.style('padding-left', '7px').style('color', 'rgb(85, 85, 85)').html('Swimmer Plot')
		}
	}

	getState(appState) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) throw `No plot with id='${this.id}' found`
		return {
			config,
			// global mass filter combined with this plot's local filter (config.filter, set by the plot wrapper's filter UI)
			termfilter: getCombinedTermFilter(appState, config.filter),
			genome: appState.vocab.genome,
			dslabel: appState.vocab.dslabel,
			swimmer: appState.termdbConfig?.queries?.swimmer || {}
		}
	}

	async init() {
		const holder = this.opts.holder.append('div').attr('data-testid', 'sjpp-swimmer-holder')
		const controlsHolder = holder.append('div').style('display', 'inline-block').style('vertical-align', 'top')
		const rightDiv = holder.append('div').style('display', 'inline-block').style('vertical-align', 'top')
		this.dom = {
			holder,
			controlsHolder,
			errdiv: rightDiv.append('div').attr('class', 'sja_errorbar').style('display', 'none'),
			loadingDiv: rightDiv.append('div').style('display', 'none').style('padding', '24px').text('Loading ...'),
			plotDiv: rightDiv.append('div').attr('data-testid', 'sjpp-swimmer-plot').style('padding', '10px'),
			noteDiv: rightDiv
				.append('div')
				.style('padding', '0 10px 10px 10px')
				.style('font-size', '.9em')
				.style('opacity', 0.7),
			tip: new Menu({ padding: '5px' })
		}
		this.renderer = new SwimmerRenderer(
			this.app,
			this.dom,
			settings => this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { swimmer: settings } } }),
			pointTerm => this.app.dispatch({ type: 'plot_edit', id: this.id, config: { pointTerm } })
		)
		const laneName = this.renderer.laneType?.name || 'sample'
		this.components = {
			controls: await controlsInit({
				app: this.app,
				id: this.id,
				holder: controlsHolder,
				inputs: [
					{
						type: 'term',
						configKey: 'term0',
						chartType: 'swimmer',
						usecase: { target: 'swimmer', detail: 'term0' },
						label: 'Divide by',
						title: 'Split lanes into one panel per category',
						vocabApi: this.app.vocabApi,
						numericEditMenuVersion: ['discrete'],
						defaultQ4fillTW: getT0T2defaultQ()
					},
					...this.getPointTermInputs(),
					{
						label: 'Sort lanes by',
						type: 'radio',
						chartType: 'swimmer',
						settingsKey: 'sortBy',
						options: [
							{ label: 'Lane length', value: 'end' },
							{ label: `${laneName[0].toUpperCase()}${laneName.slice(1)} name`, value: 'sample' }
						]
					},
					{
						label: `Show ${laneName} names`,
						type: 'checkbox',
						chartType: 'swimmer',
						settingsKey: 'showSampleNames',
						boxLabel: 'Yes'
					},
					{
						label: 'Row height',
						type: 'number',
						chartType: 'swimmer',
						settingsKey: 'rowHeight',
						min: 6,
						max: 50
					},
					{
						label: 'Plot width',
						type: 'number',
						chartType: 'swimmer',
						settingsKey: 'plotWidth',
						min: 200,
						max: 3000
					}
				]
			})
		}
		this.components.controls.on('downloadClick.swimmer', event => {
			const svg = this.renderer.dom.svg
			if (!svg) return
			new DownloadMenu([{ name: 'Swimmer plot', svg }], 'swimmer_plot').show(event.clientX, event.clientY, event.target)
		})
	}

	/** "Mark <event> by" term input, only when the ds has points linked to samples (e.g. CSF dots). the
	term picker lists only terms of those samples' types */
	getPointTermInputs() {
		const sw = this.app.vocabApi.termdbConfig?.queries?.swimmer
		if (!sw?.pointSampleTypes?.length) return []
		const events = (sw.pointSampleEvents || []).map(k => sw.events?.[k]?.label || k)
		const what = [...new Set(events)].join(' / ') || 'linked samples'
		return [
			{
				type: 'term',
				configKey: 'pointTerm',
				chartType: 'swimmer',
				usecase: { target: 'swimmer', detail: 'pointTerm', sampleTypes: sw.pointSampleTypes },
				label: `Mark ${what} by`,
				title: `Color the ${what} markers by a variable of their own samples`,
				vocabApi: this.app.vocabApi,
				numericEditMenuVersion: ['discrete'],
				defaultQ4fillTW: getT0T2defaultQ()
			}
		]
	}

	async main() {
		try {
			this.toggleLoadingDiv()
			this.dom.errdiv.style('display', 'none')
			const result = await this.fetchLanes()
			this.toggleLoadingDiv('none')
			this.renderer.update({
				swimmer: this.state.swimmer,
				settings: this.state.config.settings.swimmer,
				lanes: result.lanes,
				divideByOrder: result.divideByOrder,
				term0: this.state.config.term0,
				pointTerm: this.state.config.pointTerm,
				pointCategoryOrder: result.pointCategoryOrder,
				timeReference: result.timeReference
			})
		} catch (e: any) {
			this.toggleLoadingDiv('none')
			this.printError(e)
		}
	}

	destroy() {
		this.renderer?.destroy()
	}

	async fetchLanes(): Promise<SwimmerResponse> {
		const body: any = {
			genome: this.state.genome,
			dslabel: this.state.dslabel,
			filter: this.state.termfilter?.filter
		}
		if (this.state.config.term0) body.term0 = this.state.config.term0
		if (this.state.config.pointTerm) body.pointTerm = this.state.config.pointTerm
		const timeReference = this.state.config.settings.swimmer.timeReference
		if (timeReference) body.timeReference = timeReference
		return await fetchSwimmerLanes(body)
	}
}

/** draws swimmer lanes, divide-by panels and the legend into dom.plotDiv, with notes in dom.noteDiv. used by
the swimmer chart and by sample view, which shows the lane of the viewed patient */
export class SwimmerRenderer {
	app: any
	/** client copy of ds.queries.swimmer: timeLabel, timeReferences, categories, events, terminalEvent,
	pointSampleTypes, pointSampleEvents */
	swimmer: any = {}
	settings!: SwimmerSettings
	/** divide-by tw, lanes are then split into one panel per category */
	term0?: any
	lanes: SwimmerLane[] = []
	/** divide-by category order from the server, only with term0 */
	divideByOrder: string[] = []
	/** "mark by" tw of the linked points (e.g. a CSF term); their markers are then colored by point.category */
	pointTerm?: any
	/** point category order from the server, only with pointTerm */
	pointCategoryOrder: string[] = []
	/** name of a sample whose linked events (e.g. its CSF collection) are drawn enlarged, ringed and labeled,
	e.g. the sample chosen in sample view */
	highlightSample?: string
	/** key of the time reference of the lanes, from the server; unset when the ds has none */
	timeReference?: string
	dom: { plotDiv: any; noteDiv: any; tip: Menu; svg?: any }
	/** sample type of the lanes, which are patients: the root sample type when the db has exactly one, e.g.
	{name:'patient', plural_name:'patients'}, to name lanes in messages and controls. */
	laneType?: { name: string; plural_name: string }
	/** annotations of point samples (e.g. CSF) shown on hover, fetched once per sample id */
	pointSampleAnno = new Map<string, Promise<{ label: string; value: string }[]>>()
	/** menu to edit a legend entry, reused across legend clicks */
	legendMenu?: Menu
	/** menu of the "mark by" term pill in the legend, shared with pointTermPill */
	pointTermMenu?: Menu
	/** termsetting behind the legend's "mark by" pill, for the same edit, replace and remove options as the
	controls */
	pointTermPill?: any
	/** hover and click handling of each divide-by panel, replaced on every render */
	interactions: DataPointInteractions<MarkerHit>[] = []

	/** called with changed settings (e.g. legend edits, time reference); without it the renderer keeps legend
	changes itself and redraws, and offers no time reference radio buttons since switching needs new lanes */
	onSettingsChange?: (settings: Partial<SwimmerSettings>) => void
	/** called with the new "mark by" tw, or null when removed, from the legend pill of that term */
	onPointTermChange?: (tw: any) => void

	constructor(
		app: any,
		dom: { plotDiv: any; noteDiv: any; tip: Menu },
		onSettingsChange?: (settings: Partial<SwimmerSettings>) => void,
		onPointTermChange?: (tw: any) => void
	) {
		this.app = app
		this.dom = dom
		this.onSettingsChange = onSettingsChange
		this.onPointTermChange = onPointTermChange
		const roots = Object.values(app.vocabApi?.termdbConfig?.sampleTypes || {}).filter((t: any) => t.parent_id == null)
		if (roots.length == 1) this.laneType = roots[0] as { name: string; plural_name: string }
	}

	update(d: {
		swimmer: any
		settings: SwimmerSettings
		lanes: SwimmerLane[]
		divideByOrder?: string[]
		term0?: any
		pointTerm?: any
		pointCategoryOrder?: string[]
		timeReference?: string
		highlightSample?: string
	}) {
		this.swimmer = d.swimmer || {}
		this.settings = d.settings
		this.lanes = d.lanes
		this.divideByOrder = d.divideByOrder || []
		this.term0 = d.term0
		this.pointTerm = d.pointTerm
		this.pointCategoryOrder = d.pointCategoryOrder || []
		this.timeReference = d.timeReference
		this.highlightSample = d.highlightSample
		this.render()
	}

	/** whether a point is colored by the "mark by" term: a linked point of a markBy event */
	isMarkedPoint(p: SwimmerPoint): boolean {
		return !!this.pointTerm && p.sampleId !== undefined && !!this.swimmer.pointSampleEvents?.includes(p.event)
	}

	/** with pointTerm: legend of the marked points' categories, in server order, then "No value" when some
	marked point lacks a value. colors come from term.values when set there, else a default palette; the shape
	is that of the point's event. user overrides apply as for the other legend sections */
	getPointLegend(events: { byKey: Map<string, LegendEntry> }) {
		if (!this.pointTerm) return { byKey: new Map<string, LegendEntry>(), entries: [] as LegendEntry[] }
		let hasNoValue = false
		let shape: string | undefined
		for (const lane of this.lanes) {
			for (const p of lane.points) {
				if (!this.isMarkedPoint(p)) continue
				shape ||= events.byKey.get(p.event)?.shape
				if (!p.category) hasNoValue = true
			}
		}
		const termColors = new Map<string, string>()
		for (const [k, v] of Object.entries((this.pointTerm.term?.values || {}) as { [k: string]: any }))
			if (v.color) termColors.set(v.label || k, v.color)
		const labels = [...this.pointCategoryOrder, ...(hasNoValue ? [noValueCategory] : [])]
		const palette = getColors(Math.max(labels.length, 1))
		const configured = {}
		for (const label of labels)
			configured[label] = {
				label,
				color: label == noValueCategory ? '#aaa' : termColors.get(label) || palette(label),
				shape
			}
		return this.getLegend(configured, new Set(labels), this.settings.legend?.pointCategories)
	}

	/** lanes split by divide-by category, in server order. without term0 there is one unlabeled group.
	a patient with several categories (a multivalue term, or samples in different categories) is in each
	of its groups; lanes without a value are left out and counted in the note below the plot */
	getGroups<T extends { lane: SwimmerLane }>(lanes: T[]): { label?: string; lanes: T[] }[] {
		if (!this.term0) return [{ lanes }]
		const byLabel = new Map<string, T[]>(this.divideByOrder.map(c => [c, []]))
		let noValue = 0
		for (const l of lanes) {
			if (!l.lane.divideBy?.length) {
				noValue++
				continue
			}
			for (const c of l.lane.divideBy) {
				if (!byLabel.has(c)) byLabel.set(c, [])
				byLabel.get(c)!.push(l)
			}
		}
		if (noValue) {
			const name = this.term0.term?.name || 'the divide-by variable'
			const noun = noValue > 1 ? this.laneType?.plural_name || 'samples' : this.laneType?.name || 'sample'
			this.dom.noteDiv
				.append('div')
				.attr('data-testid', 'sjpp-swimmer-novalue-note')
				.text(`${noValue} ${noun} without a value for ${name} not shown`)
		}
		return [...byLabel].filter(([, l]) => l.length).map(([label, l]) => ({ label, lanes: l }))
	}

	/** lane end: the terminal event time when present, else the latest event or interval time */
	getLaneEnd(lane: SwimmerLane): number {
		const terminal = this.swimmer.terminalEvent
		if (terminal) {
			const t = lane.points.find(p => p.event == terminal)
			if (t) return t.time
		}
		let end = 0
		for (const p of lane.points) end = Math.max(end, p.time)
		for (const r of lane.ranges) end = Math.max(end, r.start, r.end ?? 0)
		return end
	}

	/** legend entries for interval categories or events: configured items first (in config order,
	merged by label), then any key found in the data that the ds did not configure, with a default color. a
	clipBeforeOrigin event with no drawn marker (e.g. birth in a treatment-referenced view) is left out. user
	overrides (by label) take precedence over the ds config */
	getLegend(
		configured: { [key: string]: SwimmerLegendItem } | undefined,
		dataKeys: Set<string>,
		overrides: { [label: string]: LegendOverride } = {}
	) {
		const byKey = new Map<string, LegendEntry>()
		const entries: LegendEntry[] = []
		const seenLabels = new Set<string>()
		const unconfigured = [...dataKeys].filter(k => !configured?.[k])
		const fallback = getColors(Math.max(unconfigured.length, 1))
		const add = (key: string, item: SwimmerLegendItem) => {
			const label = item.label || key
			const o = overrides[label] || {}
			const e: LegendEntry = {
				key,
				label,
				color: o.color || item.color || fallback(key),
				shape: o.shape || item.shape || 'filledCircle',
				size: item.size || 1,
				sampleTerms: item.sampleTerms,
				hidden: !!o.hidden
			}
			byKey.set(key, e)
			if (!seenLabels.has(e.label)) {
				seenLabels.add(e.label)
				entries.push(e)
			}
		}
		for (const [key, item] of Object.entries(configured || {})) {
			if (item.clipBeforeOrigin && !dataKeys.has(key)) continue
			add(key, item)
		}
		for (const key of unconfigured) add(key, {})
		return { byKey, entries }
	}

	render() {
		const s = this.settings
		const plotDiv = this.dom.plotDiv
		plotDiv.selectAll('*').remove()
		this.dom.noteDiv.selectAll('*').remove()
		delete this.dom.svg
		for (const i of this.interactions) i.destroy()
		this.interactions = []

		const ref: SwimmerTimeReference | undefined = this.swimmer.timeReferences?.find(
			(r: SwimmerTimeReference) => r.key == this.timeReference
		)
		this.renderTimeReferences()

		if (!this.lanes.length) {
			plotDiv
				.append('div')
				.style('opacity', 0.6)
				.text(`No ${this.laneType?.plural_name || 'samples'} with timeline data match the current filter`)
			return
		}

		const lanes = this.lanes.map(lane => ({ lane, end: this.getLaneEnd(lane) }))
		if (s.sortBy == 'sample') lanes.sort((a, b) => a.lane.sample.localeCompare(b.lane.sample))
		else lanes.sort((a, b) => b.end - a.end)

		const categoryKeys = new Set<string>()
		const eventKeys = new Set<string>()
		for (const { lane } of lanes) {
			for (const r of lane.ranges) categoryKeys.add(r.category)
			// a clipped event (e.g. birth in a treatment-referenced view) is not drawn
			for (const p of lane.points) if (!this.isClipped(p)) eventKeys.add(p.event)
		}
		const categories = this.getLegend(this.swimmer.categories, categoryKeys, s.legend?.categories)
		const events = this.getLegend(this.swimmer.events, eventKeys, s.legend?.events)
		const pointCategories = this.getPointLegend(events)

		const fontSize = Math.min(12, Math.max(7, s.rowHeight - 3))
		const axisHeight = 45
		// room above the first lane for the label of a highlighted sample's event
		const topPad = this.highlightSample ? 28 : 10
		const rightPad = 20
		// lanes are separated by a thin fixed gap so the bar fills most of the row; segments and
		// event dots scale with the bar rather than the row
		const laneGap = Math.max(1, Math.round(s.rowHeight * 0.1))
		const barH = Math.max(2, s.rowHeight - laneGap)
		const segH = Math.max(1, barH * 0.6)
		// the base bar is a thin line under the segments
		const baseH = Math.max(1, barH * 0.25)
		// event markers are 70% of the bar height, all shapes the same height unless an event sets a relative size
		const markerH = Math.max(4, barH * 0.7)

		const svg = plotDiv.append('svg').attr('data-testid', 'sjpp-swimmer-svg')
		this.dom.svg = svg
		const names = lanes.map(l => l.lane.sample)
		const labelWidth = s.showSampleNames ? getMaxTextWidth(svg, names, fontSize) + labelGap + 6 : 10

		// one shared time scale for all divide-by panels, so they can be compared
		const maxEnd = Math.max(...lanes.map(l => l.end), 1)
		// events before the time origin (e.g. a CSF sample collected before treatment start) have
		// negative times; extend the axis left so they do not overlap the sample names. events with
		// clipBeforeOrigin (e.g. birth in a treatment-referenced view) do not; their markers before time 0 are
		// not drawn
		let minTime = 0
		for (const { lane } of lanes) {
			for (const p of lane.points) {
				if (!this.isClipped(p)) minTime = Math.min(minTime, p.time)
			}
			for (const r of lane.ranges) minTime = Math.min(minTime, r.start)
		}
		const x = scaleLinear()
			.domain([minTime < 0 ? minTime - (maxEnd - minTime) * 0.01 : 0, maxEnd * 1.02])
			.range([0, s.plotWidth])
		const ticks = x.ticks(Math.max(2, Math.floor(s.plotWidth / 90)))

		const tip = this.dom.tip
		const timeLabel = ref?.timeLabel || this.swimmer.timeLabel || 'Time'
		const fmt = (d: number) => (Number.isInteger(d) ? String(d) : d.toFixed(1))

		const groups = this.getGroups(lanes)
		if (!groups.length) {
			svg.remove()
			delete this.dom.svg
			plotDiv
				.append('div')
				.style('opacity', 0.6)
				.text(`No ${this.laneType?.plural_name || 'samples'} have a value for the divide-by variable`)
			return
		}
		const titleH = groups[0].label !== undefined ? 24 : 0
		const groupGap = 16
		let yOffset = topPad
		for (const group of groups) {
			if (group.label !== undefined) {
				svg
					.append('text')
					.attr('data-testid', 'sjpp-swimmer-group-title')
					.attr('x', labelWidth)
					.attr('y', yOffset + 15)
					.attr('font-size', 14)
					.attr('font-weight', 600)
					.attr('fill', '#333')
					.text(`${group.label} (n=${group.lanes.length})`)
				yOffset += titleH
			}
			const plotHeight = group.lanes.length * s.rowHeight
			const mainG = svg.append('g').attr('transform', `translate(${labelWidth},${yOffset})`)
			const markers: MarkerHit[] = []
			const rows: LaneRow[] = []

			// vertical grid lines behind the lanes
			mainG
				.append('g')
				.selectAll('line')
				.data(ticks)
				.enter()
				.append('line')
				.attr('x1', d => x(d))
				.attr('x2', d => x(d))
				.attr('y1', 0)
				.attr('y2', plotHeight)
				.attr('stroke', '#e6e6e6')
				.attr('shape-rendering', 'crispEdges')

			for (const [i, { lane, end }] of group.lanes.entries()) {
				const y = i * s.rowHeight
				const g = mainG.append('g').attr('transform', `translate(0,${y})`)
				const row: LaneRow = { lane, end, segments: [] }
				rows.push(row)

				// base bar: a thin line
				g.append('rect')
					.attr('x', x(0))
					.attr('y', (s.rowHeight - baseH) / 2)
					.attr('width', Math.max(0, x(end) - x(0)))
					.attr('height', baseH)
					.attr('fill', '#999')
					.attr('fill-opacity', 0.5)
					.attr('shape-rendering', 'crispEdges')

				// interval segments. one without an end (blank or NA in the file) is ongoing: drawn up to the lane
				// end, with an arrowhead
				for (const r of lane.ranges) {
					const entry = categories.byKey.get(r.category)!
					if (entry.hidden) continue
					const segEnd = r.end ?? Math.max(end, r.start)
					const segTop = (s.rowHeight - segH) / 2
					const seg = g.append('g')
					// translucent, so overlapping intervals and the base bar show through
					seg.attr('fill-opacity', 0.75)
					seg
						.append('rect')
						.attr('x', x(r.start))
						.attr('y', segTop)
						.attr('width', Math.max(1, x(segEnd) - x(r.start)))
						.attr('height', segH)
						.attr('fill', entry.color)
						.attr('shape-rendering', 'crispEdges')
					const xe = x(r.start) + Math.max(1, x(segEnd) - x(r.start))
					row.segments.push({ r, entry, x0: x(r.start), x1: r.end == null ? xe + segH * 0.8 : xe })
					if (r.end == null) {
						seg
							.append('path')
							.attr(
								'd',
								`M${xe},${segTop - segH / 3}L${xe + segH * 0.8},${s.rowHeight / 2}L${xe},${segTop + segH * 1.33}Z`
							)
							.attr('fill', entry.color)
					}
				}

				// events; the events of the highlighted sample are drawn last, on top of the others
				const isHighlighted = (p: SwimmerPoint) => !!this.highlightSample && p.sample == this.highlightSample
				const points = [...lane.points.filter(p => !isHighlighted(p)), ...lane.points.filter(isHighlighted)]
				for (const p of points) {
					if (this.isClipped(p)) continue
					const entry = events.byKey.get(p.event)!
					if (entry.hidden) continue
					// a marked point is drawn by its "mark by" category
					const mark = this.isMarkedPoint(p) ? pointCategories.byKey.get(p.category || noValueCategory) : undefined
					if (mark?.hidden) continue
					const shape = mark?.shape || entry.shape
					const color = mark?.color || entry.color
					const highlighted = isHighlighted(p)
					const height = markerH * entry.size * (highlighted ? 1.6 : 1)
					const cx = x(p.time)
					// hover and click go through the panel cover, see attachInteractions()
					const dot = drawMarker(g, shape, cx, s.rowHeight / 2, height, color).attr('data-event', p.event)
					if (highlighted) drawHighlightOutline(g, shape, cx, s.rowHeight / 2, height, p.sample!)
					// after drawMarker(), which measures the shape on its first use
					const { halfWidth } = getMarkerGeometry(shape, height)
					markers.push({ p, lane, entry, mark, shape, color, x: cx, y: y + s.rowHeight / 2, height, halfWidth })
					if (p.sample && p.sampleId !== undefined) {
						const sample = { sampleId: p.sampleId, sampleName: p.sample }
						dot
							.attr('data-testid', 'sjpp-swimmer-linked-point')
							.attr('role', 'button')
							.attr('tabindex', 0)
							.attr('aria-label', `Open sample view of ${p.sample}`)
							.on('keydown', (event: KeyboardEvent) => {
								if (event.key === 'Enter' || event.key === ' ') {
									event.preventDefault()
									this.openSampleView(sample)
								}
							})
					}
				}

				if (s.showSampleNames) {
					g.append('text')
						.attr('x', -labelGap)
						.attr('y', s.rowHeight / 2)
						.attr('text-anchor', 'end')
						.attr('dominant-baseline', 'central')
						.attr('font-size', fontSize)
						.attr('fill', '#333')
						.attr('role', 'button')
						.attr('tabindex', 0)
						.attr('aria-label', `Open sample view of ${lane.sample}`)
						.style('cursor', 'pointer')
						.text(lane.sample)
						.on('click', () => this.openSampleView({ sampleId: lane.sampleId, sampleName: lane.sample }, true))
						.on('keydown', (event: KeyboardEvent) => {
							if (event.key === 'Enter' || event.key === ' ') {
								event.preventDefault()
								this.openSampleView({ sampleId: lane.sampleId, sampleName: lane.sample }, true)
							}
						})
						.on('mouseover', event => {
							tip.clear().show(event.clientX, event.clientY)
							tip.d.append('div').text('Click to open sample view')
						})
						.on('mouseout', () => tip.hide())
				}
			}

			this.attachInteractions(mainG, markers, rows, {
				plotWidth: s.plotWidth,
				rowHeight: s.rowHeight,
				segH,
				barH,
				x,
				timeLabel,
				fmt
			})

			// x axis
			const axisG = mainG.append('g').attr('transform', `translate(0,${plotHeight + 2})`)
			axisG.call(axisBottom(x).tickValues(ticks))
			axisstyle({ axis: axisG, showline: true, fontsize: 11 })
			axisG
				.append('text')
				.attr('x', s.plotWidth / 2)
				.attr('y', 34)
				.attr('text-anchor', 'middle')
				.attr('font-size', 12)
				.attr('fill', '#333')
				.text(timeLabel)
			yOffset += plotHeight + axisHeight + groupGap
		}
		const legendHeight = this.renderLegend(
			svg.append('g').attr('transform', `translate(${labelWidth + s.plotWidth + rightPad},${topPad})`),
			categories.entries,
			events.entries,
			pointCategories.entries
		)
		// a few lanes (e.g. one patient in sample view) can be shorter than the legend
		svg
			.attr('width', labelWidth + s.plotWidth + rightPad + legendWidth)
			.attr('height', Math.max(yOffset - groupGap, topPad + legendHeight))
	}

	/** returns the legend height. events linked to samples (e.g. "CSF sample") are listed last. with a "mark
	by" term their markers take the term's category colors and shapes, so the event row has no icon and is
	followed by the term as a pill, as in the controls, then the term's categories, indented:
	  Events
	    Follow-up
	    Mark CSF sample by
	      [term name]
	      category1
	      category2 */
	renderLegend(g, categories: LegendEntry[], events: LegendEntry[], pointCategories: LegendEntry[] = []): number {
		const lineH = 18
		const indent = 20
		let y = 0
		const fit = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1) + '…' : text)
		const title = (text: string) => {
			g.append('text')
				.attr('y', y + 10)
				.attr('font-size', 12)
				.attr('font-weight', 'bold')
				.text(text)
			y += lineH
		}
		const item = (
			type: keyof LegendOverrides,
			e: LegendEntry,
			entries: LegendEntry[],
			drawIcon: (holder: any, e: LegendEntry) => void,
			/** label: shown instead of e.label */
			opts: { x?: number; allowColor?: boolean; allowShape?: boolean; label?: string } = {}
		) => {
			const x = opts.x || 0
			// long labels (e.g. a term name, or a free-text note stored as a category) are cut to fit the legend
			// width, with the full text on hover
			const max = Math.floor((26 * (legendWidth - x)) / legendWidth)
			const row = g
				.append('g')
				.attr('transform', `translate(${x},${y})`)
				.attr('data-testid', 'sjpp-swimmer-legend-item')
				.attr('data-legend-type', type)
				.attr('role', 'button')
				.attr('tabindex', 0)
				.attr('aria-label', `Edit legend item ${opts.label || e.label}`)
				.style('cursor', 'pointer')
				.style('opacity', e.hidden ? 0.4 : 1)
			const showMenu = event =>
				this.showLegendMenu(event, type, e, entries, {
					allowColor: opts.allowColor !== false,
					allowShape: type != 'categories' && opts.allowShape !== false
				})
			row.on('click', showMenu).on('keydown', (event: KeyboardEvent) => {
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault()
					showMenu(event)
				}
			})
			// transparent box so the gap between icon and label is clickable too
			row
				.append('rect')
				.attr('width', legendWidth - 20 - x)
				.attr('height', lineH)
				.attr('fill', 'transparent')
			drawIcon(row, e)
			row
				.append('text')
				.attr('x', 20)
				.attr('y', 10)
				.attr('font-size', 12)
				.attr('fill', '#333')
				.style('text-decoration', e.hidden ? 'line-through' : 'none')
				.text(fit(opts.label || e.label, max))
			if ((opts.label || e.label).length > max) row.append('title').text(opts.label || e.label)
			y += lineH
		}
		const rect = (row, e: LegendEntry) =>
			row.append('rect').attr('x', 0).attr('y', 3).attr('width', 14).attr('height', 8).attr('fill', e.color)
		const marker = (row, e: LegendEntry) => drawMarker(row, e.shape, 7, 7, Math.max(6, 12 * e.size), e.color)

		if (categories.length) {
			title('Intervals')
			for (const e of categories) item('categories', e, categories, rect)
			y += 8
		}
		if (events.length) {
			const linkedKeys = new Set<string>(this.swimmer.pointSampleEvents || [])
			const linked = events.filter(e => linkedKeys.has(e.key))
			const ordered = [...events.filter(e => !linkedKeys.has(e.key)), ...linked]
			const marked = this.pointTerm && pointCategories.length > 0
			title('Events')
			for (const e of ordered) {
				if (!marked || !linkedKeys.has(e.key)) {
					item('events', e, ordered, marker)
					continue
				}
				// markers take the mark-by term's category colors and shapes: no icon. the event's legend options are
				// in the menu of the term pill
				g.append('text')
					.attr('x', 20)
					.attr('y', y + 10)
					.attr('font-size', 12)
					.attr('fill', '#333')
					.style('opacity', e.hidden ? 0.4 : 1)
					.style('text-decoration', e.hidden ? 'line-through' : 'none')
					.text(`Mark ${e.label} by`)
				y += lineH
				const name = this.pointTerm.term?.name || ''
				const pill = g
					.append('g')
					.attr('transform', `translate(${indent},${y})`)
					.attr('data-testid', 'sjpp-swimmer-legend-pointterm')
					.attr('role', 'button')
					.attr('tabindex', 0)
					.attr('aria-label', `Edit ${name}`)
					.style('cursor', 'pointer')
				const pillRect = pill.append('rect').attr('rx', 6).attr('height', 20).attr('fill', '#cfe2f3')
				const max = Math.floor((26 * (legendWidth - indent - 12)) / legendWidth)
				const pillText = pill.append('text').attr('x', 6).attr('y', 14).attr('font-size', 12).text(fit(name, max))
				if (name.length > max) pill.append('title').text(name)
				pillRect.attr('width', (pillText.node().getComputedTextLength() || name.length * 7) + 12)
				const showMenu = () => this.showPointTermMenu(pill.node(), e, ordered)
				pill.on('click', showMenu).on('keydown', (event: KeyboardEvent) => {
					if (event.key === 'Enter' || event.key === ' ') {
						event.preventDefault()
						showMenu()
					}
				})
				y += 24
			}
			if (marked) {
				for (const e of pointCategories) item('pointCategories', e, pointCategories, marker, { x: indent })
			}
			y += 8
		}
		return y
	}

	/** a clipBeforeOrigin event before time 0 (e.g. birth in a treatment-referenced view), not drawn */
	isClipped(p: SwimmerPoint) {
		return p.time < 0 && !!this.swimmer.events?.[p.event]?.clipBeforeOrigin
	}

	/** radio buttons to switch the time reference (e.g. birth, diagnosis, treatment start), above the plot. only
	with two or more ds time references and onSettingsChange, which refetches the lanes */
	renderTimeReferences() {
		const refs: SwimmerTimeReference[] = this.swimmer.timeReferences || []
		if (refs.length < 2 || !this.onSettingsChange) return
		const current = this.timeReference
		const holder = this.dom.plotDiv
			.append('div')
			.attr('data-testid', 'sjpp-swimmer-time-references')
			.attr('role', 'radiogroup')
			.attr('aria-label', 'Time from')
			.style('margin-bottom', '8px')
		holder.append('span').style('margin-right', '8px').style('opacity', 0.8).text('Time from:')
		make_radios({
			holder: holder.append('div').style('display', 'inline-block'),
			options: refs.map(r => ({
				label: r.label || r.key,
				value: r.key,
				checked: r.key == current,
				testid: `sjpp-swimmer-time-reference-${r.key}`
			})),
			styles: { display: 'inline-block', padding: '3px 10px 3px 0' },
			// the lanes are refetched and the plot redrawn, these radios included
			callback: key => this.onSettingsChange!({ timeReference: key })
		})
	}

	/** legend item menu, as in the scatter plot legend: hide/show, show only, show all, color, and shape for
	events. "show only" and "show all" act within the item's own section (intervals, events or mark-by
	categories). color and shape options are left out for an event whose markers are drawn by the mark-by term */
	showLegendMenu(
		event,
		type: keyof LegendOverrides,
		e: LegendEntry,
		entries: LegendEntry[],
		opts: { allowColor: boolean; allowShape: boolean }
	) {
		this.dom.tip.hide()
		if (!this.legendMenu) this.legendMenu = new Menu({ padding: '0px' })
		const menu = this.legendMenu
		this.addLegendOptions(menu, menu.clear().d.append('div'), type, e, entries, opts)
		menu.showunder(event.target)
	}

	/** menu of the "mark by" term pill in the legend: the edit, replace and remove options of the controls'
	"Mark ... by" pill, then the legend options of the marked event (e), without color or shape */
	async showPointTermMenu(node: Element, e: LegendEntry, entries: LegendEntry[]) {
		this.dom.tip.hide()
		this.legendMenu?.hide()
		if (!this.pointTermMenu) this.pointTermMenu = new Menu({ padding: '0px' })
		const menu = this.pointTermMenu
		if (!this.pointTermPill)
			this.pointTermPill = termsettingInit({
				vocabApi: this.app.vocabApi,
				renderAs: 'none',
				tip: menu,
				menuOptions: '*',
				usecase: { target: 'swimmer', detail: 'pointTerm', sampleTypes: this.swimmer.pointSampleTypes },
				numericEditMenuVersion: ['discrete'],
				defaultQ4fillTW: getT0T2defaultQ(),
				callback: tw => {
					menu.hide()
					this.onPointTermChange?.(tw)
				}
			})
		// main() adds .tw to its argument and may fill its nested q in place (e.g. q.type of custom bins), so
		// clone the frozen state wrapper. a .tw in the state (the controls' pill adds one to the tw it dispatches)
		// is a plain copy, not the TwBase instance main() expects there, so it is dropped for main() to rebuild
		const pointTerm = structuredClone(this.pointTerm)
		delete pointTerm.tw
		await this.pointTermPill.main(pointTerm)
		// clears the menu, adds the term options and shows the menu under node
		this.pointTermPill.showMenu(null, node)
		this.addLegendOptions(menu, menu.d.append('div'), 'events', e, entries, { allowColor: false, allowShape: false })
	}

	/** legend options of entry e, appended to div inside menu */
	addLegendOptions(
		menu: Menu,
		div,
		type: keyof LegendOverrides,
		e: LegendEntry,
		entries: LegendEntry[],
		opts: { allowColor: boolean; allowShape: boolean }
	) {
		const option = (text: string, edit: () => { [label: string]: LegendOverride }) =>
			div
				.append('div')
				.attr('class', 'sja_menuoption sja_sharp_border')
				.text(text)
				.on('click', () => {
					menu.hide()
					this.editLegend(type, edit())
				})
		option(e.hidden ? 'Show' : 'Hide', () => ({ [e.label]: { hidden: !e.hidden } }))
		if (entries.length > 1)
			option('Show only', () => Object.fromEntries(entries.map(x => [x.label, { hidden: x.label != e.label }])))
		if (entries.some(x => x.hidden))
			option('Show all', () => Object.fromEntries(entries.map(x => [x.label, { hidden: false }])))
		if (opts.allowColor)
			div
				.append('div')
				.attr('class', 'sja_sharp_border')
				.style('padding', '0px 10px')
				.text('Color:')
				.append('input')
				.attr('type', 'color')
				.attr('value', rgb(e.color).formatHex())
				.on('change', (ev: Event) => {
					menu.hide()
					this.editLegend(type, { [e.label]: { color: (ev.target as HTMLInputElement).value } })
				})
		if (opts.allowShape) {
			div
				.append('div')
				.attr('class', 'sja_menuoption sja_sharp_border')
				.text('Change shape')
				.on('click', () => {
					div.selectAll('*').remove()
					// shapeSelector lists the shapes in the order of the shapes object
					shapeSelector(div, (index: number) => {
						menu.hide()
						this.editLegend(type, { [e.label]: { shape: Object.keys(shapes)[index] } })
					})
				})
		}
	}

	/** remove the body-mounted menus and their body listeners */
	destroy() {
		for (const i of this.interactions) i.destroy()
		this.dom.tip.destroy()
		this.legendMenu?.destroy()
		// also destroys pointTermMenu, its tip
		this.pointTermPill?.destroy()
	}

	/** merge changes into the legend overrides, then save them through onSettingsChange or redraw locally */
	editLegend(type: keyof LegendOverrides, changes: { [label: string]: LegendOverride }) {
		const legend: LegendOverrides = structuredClone(
			this.settings.legend || { categories: {}, events: {}, pointCategories: {} }
		)
		if (!legend[type]) legend[type] = {}
		for (const [label, o] of Object.entries(changes)) legend[type][label] = { ...legend[type][label], ...o }
		if (this.onSettingsChange) this.onSettingsChange({ legend })
		else {
			this.settings = { ...this.settings, legend }
			this.render()
		}
	}

	/** whether a marker opens a sample view on click: a point linked to its own sample (e.g. a CSF dot) */
	isLinked(d: MarkerHit) {
		return !!d.p.sample && d.p.sampleId !== undefined
	}

	/** hover and click of a panel, through a transparent cover over its lanes. the shared DataPointInteractions
	hit-tests the markers; when none is under the cursor, a hover shows the interval segments or the base bar
	under it. a marker is hit when the cursor is within its drawn left and right edges, anywhere in its lane's
	row, so only markers whose shapes overlap at the cursor are listed together. a click on several
	linked markers opens a menu to pick the sample to view */
	attachInteractions(
		mainG,
		markers: MarkerHit[],
		rows: LaneRow[],
		o: {
			plotWidth: number
			rowHeight: number
			segH: number
			barH: number
			x: (t: number) => number
			timeLabel: string
			fmt: (d: number) => string
		}
	) {
		const tip = this.dom.tip
		const time = `(${o.timeLabel.toLowerCase()})`
		const hoverLayer = mainG.append('g').style('pointer-events', 'none')
		const minX = markers.reduce((v, d) => Math.min(v, d.x - d.halfWidth), 0)
		const maxX = rows.reduce(
			(right, row) => row.segments.reduce((v, segment) => Math.max(v, segment.x1), right),
			markers.reduce((v, d) => Math.max(v, d.x + d.halfWidth), o.plotWidth)
		)
		const cover = mainG
			.append('rect')
			.attr('data-testid', 'sjpp-swimmer-cover')
			.attr('x', minX)
			.attr('width', maxX - minX)
			.attr('height', rows.length * o.rowHeight)
			.attr('fill', 'transparent')
			.style('pointer-events', 'all')
		// cursor in panel pixels; the row number of the cursor, and y snapped to the center of that row, where its
		// markers are
		const getCursor = (event: MouseEvent) => {
			const [mx, my] = pointer(event, mainG.node())
			const i = Math.floor(my / o.rowHeight)
			return { mx, my, i, cy: (i + 0.5) * o.rowHeight }
		}
		let hovered: MarkerHit[] = []
		// row of the cursor, set by toLocalCoords() before isHidden() runs on the candidates
		let cursorRow = -1
		const dpi = new DataPointInteractions<MarkerHit>({
			cover,
			hoverLayer,
			hoverTip: tip,
			points: markers,
			getX: d => d.x,
			getY: d => d.y,
			toLocalCoords: event => {
				const { mx, cy, i } = getCursor(event)
				cursorRow = i
				return [mx, cy]
			},
			hitRadius: Math.max(0, ...markers.map(d => d.halfWidth)),
			perDotRadius: d => d.halfWidth,
			// only markers of the cursor's row: a large marker (event size of about 3 or more) would otherwise be
			// within reach from the neighboring lanes. so the hit distance is the horizontal one
			isHidden: d => Math.floor(d.y / o.rowHeight) !== cursorRow,
			// outline of the marker's shape, 2px larger on each side
			toHoverSpec: d => getMarkerOutline(d.shape, d.x, d.y, d.height),
			itemNoun: 'event',
			renderSingleHoverTooltip: (d, container) => this.renderMarkerTip(d, container, time, o.fmt),
			buildMultiHitTableData: dots => this.buildMarkersTable(dots, o.timeLabel, o.fmt),
			onHover: dots => {
				hovered = dots
				cover.style('cursor', dots.some(d => this.isLinked(d)) ? 'pointer' : 'default')
			},
			onSingleClick: (d, event, ctx) => this.openMarkerSamples([d], event, ctx, time, o.fmt),
			onMultiClick: (dots, event, ctx) => this.openMarkerSamples(dots, event, ctx, time, o.fmt)
		})
		dpi.attach()
		this.interactions.push(dpi)

		// runs after the DataPointInteractions mousemove handler, which sets `hovered`
		cover.on('mousemove.lane', (event: MouseEvent) => {
			if (hovered.length || dpi.clickMenu.d.style('display') != 'none') return
			const { mx, my, i, cy } = getCursor(event)
			const row = rows[i]
			if (!row) return tip.hide()
			const dy = Math.abs(my - cy)
			const segments = row.segments.filter(sg => {
				if (mx < sg.x0 || mx > sg.x1) return false
				if (sg.r.end != null) return dy <= o.segH / 2
				const arrowStart = sg.x1 - o.segH * 0.8
				if (mx < arrowStart) return dy <= o.segH / 2
				const fraction = (sg.x1 - mx) / (o.segH * 0.8)
				return my >= cy - (o.segH / 2 + o.segH / 3) * fraction && my <= cy + (o.segH * 1.33 - o.segH / 2) * fraction
			})
			const onBase = dy <= o.barH / 2 && mx >= o.x(0) && mx <= o.x(row.end)
			if (!segments.length && !onBase) return tip.hide()
			tip.clear()
			tip.d.append('div').style('font-weight', 'bold').text(row.lane.sample)
			for (const { r, entry } of segments) {
				const div = tip.d.append('div').attr('data-testid', 'sjpp-swimmer-tip-interval')
				div
					.append('svg')
					.attr('width', 14)
					.attr('height', 10)
					.style('margin-right', '5px')
					.append('rect')
					.attr('y', 1)
					.attr('width', 14)
					.attr('height', 8)
					.attr('fill', entry.color)
				div.append('span').text(`${entry.label}${entry.label != r.category ? ` (${r.category})` : ''}`)
				tip.d
					.append('div')
					.style('margin-left', '19px')
					.text(
						r.end == null ? `From ${o.fmt(r.start)}, ongoing ${time}` : `${o.fmt(r.start)} to ${o.fmt(r.end)} ${time}`
					)
			}
			if (!segments.length) tip.d.append('div').text(`Lane end: ${o.fmt(row.end)} ${time}`)
			tip.show(event.clientX, event.clientY)
		})
	}

	/** hover tooltip of one marker: the lane name, the event with its legend icon, and a linked point's sample
	with its annotations */
	renderMarkerTip(d: MarkerHit, container, time: string, fmt: (d: number) => string) {
		const { p, lane, entry, mark } = d
		container.append('div').style('font-weight', 'bold').text(lane.sample)
		const row = container.append('div').attr('data-testid', 'sjpp-swimmer-tip-event')
		row.append('span').style('margin-right', '5px').html(getMarkerIconHtml(d.shape, d.color))
		row.append('span').text(`${entry.label}: ${fmt(p.time)} ${time}`)
		if (mark) container.append('div').text(`${this.pointTerm.term?.name}: ${mark.label}`)
		if (!p.sample) return
		container.append('div').text(`Sample: ${p.sample}`)
		if (p.sampleId === undefined) return
		if (entry.sampleTerms?.length) this.showPointSampleAnno(container, p.sampleId, entry.sampleTerms)
		container.append('div').style('font-size', '0.8em').style('opacity', 0.7).text('Click to open sample view')
	}

	/** multi-hit hover table of overlapping markers, one row per marker with its legend icon */
	buildMarkersTable(dots: MarkerHit[], timeLabel: string, fmt: (d: number) => string) {
		const hasSample = dots.some(d => d.p.sample)
		const hasMark = dots.some(d => d.mark)
		const columns: any[] = [
			{ label: '' },
			{ label: 'Event' },
			{ label: timeLabel, sortable: true },
			...(hasMark ? [{ label: this.pointTerm.term?.name || '' }] : []),
			...(hasSample ? [{ label: 'Sample' }] : [])
		]
		const rows = dots.map(d => [
			{ html: getMarkerIconHtml(d.shape, d.color) },
			{ value: d.entry.label },
			{ value: fmt(d.p.time) },
			...(hasMark ? [{ value: d.mark?.label || '' }] : []),
			...(hasSample ? [{ value: d.p.sample || '' }] : [])
		])
		return { columns, rows }
	}

	/** click on markers: opens the sample view of the one linked marker, or a menu to pick one of several */
	openMarkerSamples(dots: MarkerHit[], event: MouseEvent, ctx, time: string, fmt: (d: number) => string) {
		const linked = dots.filter(d => this.isLinked(d))
		if (linked.length < 2) {
			ctx.dismiss()
			if (linked.length) this.openSampleView({ sampleId: linked[0].p.sampleId!, sampleName: linked[0].p.sample! })
			return
		}
		const menu: Menu = ctx.clickMenu
		menu.clear()
		menu.d.append('div').style('padding', '5px 10px').style('opacity', 0.7).text('Open sample view of')
		for (const d of linked) {
			const sample = { sampleId: d.p.sampleId!, sampleName: d.p.sample! }
			const option = menu.d
				.append('div')
				.attr('class', 'sja_menuoption sja_sharp_border')
				.attr('data-testid', 'sjpp-swimmer-sample-choice')
				.attr('role', 'button')
				.attr('tabindex', 0)
				.on('click', () => {
					menu.hide()
					this.openSampleView(sample)
				})
				.on('keydown', (e: KeyboardEvent) => {
					if (e.key === 'Enter' || e.key === ' ') {
						e.preventDefault()
						menu.hide()
						this.openSampleView(sample)
					}
				})
			option.append('span').style('margin-right', '5px').html(getMarkerIconHtml(d.shape, d.color))
			option.append('span').text(`${d.p.sample} (${d.entry.label}: ${fmt(d.p.time)} ${time})`)
		}
		menu.show(event.clientX, event.clientY)
	}

	/** list annotations of a point's own sample (e.g. a CSF sample) in container of the open tooltip, using the
	same single-sample query and value formatting as sample view. termIds comes from the event's sampleTerms in
	the dataset config and sets which terms are shown and in what order. the table fills in only if the
	tooltip still shows this point */
	async showPointSampleAnno(container, sampleId: number, termIds: string[]) {
		const holder = container.append('div').attr('data-sampleid', sampleId).style('margin', '4px 0')
		holder.append('div').style('opacity', 0.6).text('Loading annotations ...')
		let rows: { label: string; value: string }[]
		try {
			rows = await this.getPointSampleAnno(sampleId, termIds)
		} catch (e: any) {
			rows = []
			console.warn('swimmer: cannot load sample annotations', e)
		}
		if (!holder.node()?.isConnected) return // tooltip moved on to another element
		holder.selectAll('*').remove()
		if (!rows.length) return
		const table = holder.append('table').style('border-spacing', '0 1px').style('font-size', '0.9em')
		for (const r of rows) {
			const tr = table.append('tr')
			tr.append('td').style('padding-right', '8px').style('opacity', 0.7).text(r.label)
			tr.append('td').text(r.value)
		}
	}

	getPointSampleAnno(sampleId: number, termIds: string[]) {
		const cacheKey = `${sampleId}\t${termIds.join('\t')}`
		let pr = this.pointSampleAnno.get(cacheKey)
		if (!pr) {
			pr = (async () => {
				// the global filter has the subcohort selection, if any, that the server uses as the cohort of the request;
				// the renderer is also used by the sample view, so the filter is not from the swimmer plot state
				const data = await this.app.vocabApi.getSingleSampleData({
					sampleId,
					term_ids: termIds,
					filter: this.app.getState?.()?.termfilter?.filter
				})
				if ('error' in data) throw data.error
				const rows: { label: string; value: string }[] = []
				// configured order; a term without a value for this sample is skipped
				for (const id of termIds.filter(id => data[id])) {
					const term = data[id].term
					const value = getTermValue(term, data)
					if (value != null) rows.push({ label: term.name, value })
				}
				return rows
			})()
			// a failed fetch is not cached, so the next hover retries
			pr.catch(() => this.pointSampleAnno.delete(cacheKey))
			this.pointSampleAnno.set(cacheKey, pr)
		}
		return pr
	}

	/** withRelated: open the sample with its related samples (e.g. a patient lane shows the patient and
	its primary/PDX/CSF samples as columns), as when the sample is picked in the sample view search box;
	otherwise only this sample (e.g. a CSF dot). the sample view's swimmer lane uses the same time reference */
	openSampleView(sample: { sampleId: number; sampleName: string }, withRelated = false) {
		const config: any = { chartType: 'sampleView', ...(withRelated ? { sample } : { samples: [sample] }) }
		if (this.timeReference) config.swimmerTimeReference = this.timeReference
		this.app.dispatch({ type: 'plot_create', config })
	}
}

/** termdb/swimmer request. the route sends errors as a plain string, so they are not cached by dofetch3 */
export async function fetchSwimmerLanes(body: SwimmerRequest): Promise<SwimmerResponse> {
	const result: SwimmerResponse | string = await dofetch3('termdb/swimmer', { body })
	if (typeof result == 'string') throw result
	if (!result?.lanes) throw 'invalid response from termdb/swimmer'
	return result
}

/** default settings of the swimmer chart, reused by sample view */
export function getDefaultSwimmerSettings(): SwimmerSettings {
	return {
		rowHeight: 20,
		plotWidth: 800,
		sortBy: 'end',
		showSampleNames: true,
		legend: { categories: {}, events: {}, pointCategories: {} }
	}
}

/** widest rendered label in px at the given font size (px). getBBox() is 0 when the svg is hidden,
which only shrinks the left margin; the plot is visible when render() runs */
function getMaxTextWidth(svg, labels: string[], fontSize: number): number {
	let max = 0
	for (const label of labels) {
		const t = svg.append('text').attr('font-size', fontSize).text(label)
		max = Math.max(max, t.node().getBBox().width)
		t.remove()
	}
	return max
}

export async function getPlotConfig(opts, app) {
	const settings = getDefaultSwimmerSettings()
	const config: any = {
		chartType: 'swimmer',
		settings: {
			controls: { isOpen: false },
			swimmer: settings
		}
	}
	copyMerge(config, opts)
	// a divide-by or mark-by tw from a saved session or another chart is raw until filled here
	if (config.term0) config.term0 = await fillTermWrapper(config.term0, app.vocabApi)
	if (config.pointTerm) config.pointTerm = await fillTermWrapper(config.pointTerm, app.vocabApi)
	return config
}

export const swimmerInit = getCompInit(Swimmer)
// this alias will allow abstracted dynamic imports
export const componentInit = swimmerInit
