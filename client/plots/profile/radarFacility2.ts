import { getCompInit, copyMerge } from '#rx'
import { fillTwLst } from '#termsetting'
import * as d3 from 'd3'
import { dofetch3 } from '#common/dofetch'
import { renderTable } from '../../dom/table.js'
import { getDefaultProfilePlotSettings, makeChartBtnMenu, getProfilePlotConfig, profilePlot } from './profilePlot.js'

export { makeChartBtnMenu }

/*
profileRadarFacility2 — client class for the profile facility-radar chart.

Renders two overlaid polygons: the aggregate median across eligible sites
(the "Global" line, gray dashed) and a single facility's row (the "Facility"
line, blue solid). Both are returned in one response from
termdb/profileRadarFacility2Scores.

- The server derives the facility term id from term ID prefixes — no
  client-supplied facilityTW.
- Minimal payload: scoreTerms stripped to { term: { id }, q } before sending.
- Single round-trip: aggregate + single-site in one response.
- Zero-score sites included in the median.

Auth-gated — chart is hidden from public users via isSupportedChartOverride.
*/

class ProfileRadarFacility2 extends profilePlot {
	static type = 'profileRadarFacility2'

	radius: number
	lineGenerator: any
	arcGenerator: any
	angle?: number
	radarG: any

	constructor(opts) {
		super(opts, 'profileRadarFacility2')
		this.radius = 200
		this.isRadarFacility = true
		// `.defined()` lets per-module series arrays contain `null` entries for modules whose
		// score was omitted by the server (no eligible data). The missing vertex becomes a gap
		// in the polygon instead of an NaN-poisoned `d` attribute. drawPolygon() always passes
		// non-null arrays so it's unaffected.
		this.lineGenerator = d3.line().defined((d: any) => d !== null)
		this.arcGenerator = d3.arc().innerRadius(0)
	}

	async init(appState) {
		await super.init(appState)
		const config = structuredClone(appState.plots.find(p => p.id === this.id))
		for (const row of config.terms) {
			this.scoreTerms.push(row)
		}
		this.angle = (Math.PI * 2) / config.terms.length
	}

	async main() {
		this.dom.loadingDiv.style('display', '')
		try {
			await super.main()
			await this.setControls()
			this.plot()
		} finally {
			this.dom.loadingDiv.style('display', 'none')
		}
	}

	/**
	 * Called by the base class after super.setControls() builds the filter UI
	 * and sets this.filter. One round-trip to termdb/profileRadarFacility2Scores
	 * populates both this.data (aggregate) and this.sampleData (single-site).
	 */
	async fetchRadarFacility2Scores() {
		const response = await dofetch3('termdb/profileRadarFacility2Scores', {
			body: {
				genome: this.state.vocab.genome,
				dslabel: this.state.vocab.dslabel,
				scoreTerms: this.scoreTerms.map((t: any) => ({
					score: { term: { id: t.score.term.id }, q: t.score.q },
					maxScore: typeof t.maxScore === 'number' ? t.maxScore : { term: { id: t.maxScore.term.id }, q: t.maxScore.q }
				})),
				filter: this.filter,
				filterByUserSites: this.settings?.filterByUserSites,
				facilitySite: this.settings?.facilitySite || null
			}
		})
		if (response && 'error' in response) throw response.error
		this.sampleData = response.sampleData
		return response
	}

	plot() {
		// When this.sampleData is absent (public role, or filter excludes all sites, or the
		// chosen facilitySite is no longer eligible), render gracefully: keep the polygons,
		// aggregate line, module labels, and percentage labels, but skip anything that assumes
		// a facility-specific row.
		const hasFacilityData = !!this.sampleData?.site
		const { radarG, rows, data, data2 } = this.createSvgAndGrid(hasFacilityData)
		this.drawLines(radarG, data, data2, hasFacilityData)
		this.drawPercentLabels(radarG)
		this.drawTableAndLegend(rows, hasFacilityData)
	}

	/*
	Two layouts. Normally the legend column sits to the right of the radar inside the svg and
	the score table sits to its right again. In comparison mode two charts share the row, so
	the legend and filter blocks stack under the radar and the table moves below the svg. The
	filter legend grows a row per active filter and site, hence the derived height.
	*/
	private createSvgAndGrid(hasFacilityData: boolean) {
		const isComparison = this.isComparison
		const x = 300
		const y = 330
		// The radar plus its module labels run to about y 575, and the legend items to +75.
		const legendY = 600,
			filterY = 700
		const width = isComparison ? 660 : 1100
		const height = isComparison ? this.getHeightForFilterLegend(filterY) : this.getHeightForFilterLegend(y - 50, 630)
		this.dom.svg = this.dom.plotDiv
			.append('div')
			.style('display', 'inline-block')
			.append('svg')
			.attr('width', width)
			.attr('height', height)
		const rightDiv = this.dom.plotDiv
			.append('div')
			.style('display', isComparison ? 'block' : 'inline-block')
			.style('vertical-align', 'top')
			.style('margin-top', isComparison ? '0' : '80px')
			.style('margin-right', '20px')
		this.dom.tableDiv = rightDiv.append('div').attr('data-testid', 'sjpp-profileRadarFacility2-data-table')

		this.dom.svg
			.append('text')
			.attr('transform', `translate(90, 30)`)
			.attr('font-weight', 'bold')
			.text(this.config.title)
		const radarG = this.dom.svg.append('g').attr('transform', `translate(${x},${y})`)
		this.radarG = radarG

		this.legendG = this.dom.svg
			.append('g')
			.attr('data-testid', 'sjpp-profileRadarFacility2-legend')
			.attr('font-size', '0.9em')
			.attr('transform', isComparison ? `translate(20, ${legendY})` : `translate(${x + 320},${y - 150})`)
		this.filterG = this.dom.svg
			.append('g')
			.attr('transform', isComparison ? `translate(20, ${filterY})` : `translate(${x + 320},${y - 50})`)

		for (let i = 0; i <= 10; i++) this.drawPolygon(i * 10)

		// data / data2 may contain `null` for modules whose score is missing (server omitted
		// the term because no eligible samples had data). `null` vertices are filtered out by
		// `this.lineGenerator.defined(...)`, producing gaps in the radar polygon instead of
		// NaN coordinates.
		const rows: any[] = []
		const data: (number[] | null)[] = []
		const data2: (number[] | null)[] = []
		const angle = this.angle!
		let i = 0
		for (const item of this.config.terms) {
			const iangle = i * angle - Math.PI / 2
			const rawFacility = this.getSamplePercentage(item)
			const rawGlobal = this.getPercentage(item)
			// Treat undefined/null/NaN as missing. A real zero score remains a valid data point.
			const p1: number | null = hasFacilityData && Number.isFinite(rawFacility) ? (rawFacility as number) : null
			const p2: number | null = Number.isFinite(rawGlobal) ? (rawGlobal as number) : null

			// Shared tooltip payload — attached to the arc AND each circle so clicking any of
			// them shows both series values. Previously the circle datum only carried one
			// percentage, which onMouseOver read as percentage1/percentage2 → undefined.
			const tooltipDatum = { module: item.module, percentage1: p1, percentage2: p2 }

			this.radarG
				.append('path')
				.datum(tooltipDatum)
				.attr('fill', 'transparent')
				.attr(
					'd',
					this.arcGenerator({
						outerRadius: this.radius,
						startAngle: i * angle - angle / 2,
						endAngle: (i + 1) * angle - angle / 2
					})
				)
				.on('click', event => this.onMouseOver(event))

			if (p2 !== null) this.addDataPoint(iangle, data2, p2, false, tooltipDatum)
			else data2.push(null)

			if (p1 !== null) this.addDataPoint(iangle, data, p1, true, tooltipDatum)
			else data.push(null)

			const color = item.score.term.color
			const bothPresent = p1 !== null && p2 !== null
			const diff = bothPresent ? Math.abs(p1 - p2) : null
			const diffRow: any = diff !== null ? { value: diff } : { value: '—' }
			if (diff !== null && diff >= 20) diffRow.color = (p2 as number) > (p1 as number) ? 'red' : 'blue'
			rows.push([
				{ color, disabled: true },
				{ value: item.module },
				{ value: p1 !== null ? p1 : '—' },
				{ value: p2 !== null ? p2 : '—' },
				diffRow
			])

			this.drawModuleLabel(item.module, iangle)
			i++
		}

		return { radarG, rows, data, data2 }
	}

	private drawLines(radarG: any, data: (number[] | null)[], data2: (number[] | null)[], hasFacilityData: boolean) {
		// Close each polygon back to its FIRST DEFINED vertex (not blindly data[0]).
		// A missing vertex at position 0 would otherwise push `null` as the closing element,
		// which is fine for `.defined()` but makes the intent less obvious.
		const closePolygon = (arr: (number[] | null)[]) => {
			const firstDefined = arr.find(v => v !== null)
			if (firstDefined) arr.push(firstDefined)
		}
		closePolygon(data2)
		const color1 = 'blue'
		const color2 = 'gray'
		// Facility (blue solid) — only drawn when the response included a single-site row
		if (hasFacilityData) {
			closePolygon(data)
			radarG
				.append('g')
				.append('path')
				.style('stroke', color1)
				.attr('fill', 'none')
				.attr('stroke-width', '2px')
				.attr('d', this.lineGenerator(data as any))
		}
		// Global aggregate (gray dashed) — only for logged-in users
		if (this.state.logged) {
			radarG
				.append('g')
				.append('path')
				.style('stroke', color2)
				.attr('fill', 'none')
				.style('stroke-dasharray', '5, 5')
				.attr('d', this.lineGenerator(data2 as any))
		}
	}

	private drawPercentLabels(radarG: any) {
		for (let i = 0; i <= 10; i++) {
			const percent = i * 10
			radarG
				.append('text')
				.attr('transform', `translate(0, ${(-percent / 100) * this.radius - 2})`)
				.attr('text-anchor', 'end')
				.style('font-size', '0.8rem')
				.text(`${percent}%`)
				.attr('pointer-events', 'none')
		}
	}

	private drawTableAndLegend(rows: any[], hasFacilityData: boolean) {
		const columns = [
			{ label: 'Color' },
			{ label: 'Module' },
			{ label: 'Facility' },
			{ label: 'Global' },
			{ label: 'Difference*' }
		]
		renderTable({
			rows,
			columns,
			div: this.dom.tableDiv,
			showLines: true,
			resize: true
		})
		const note = `* Difference between site and aggregated scores. If bigger than 20 and positive shown in blue, if negative shown in red.`
		this.addDifferenceNote(note)
		this.downloadTable = { columns, rows, note }
		this.addFilterLegend()

		this.legendG.append('text').attr('text-anchor', 'left').style('font-weight', 'bold').text('Legend')
		if (hasFacilityData) {
			const site = this.sampleData.site
			this.addFacilityLegendItem(site.label, 'blue', 0, 'none')
			this.addFacilityLegendItem(this.config.score, 'gray', 1, '5, 5')
		} else {
			// Empty-state note — no single-site row available for the current filter.
			this.legendG
				.append('text')
				.attr('text-anchor', 'start')
				.style('font-style', 'italic')
				.style('font-size', '0.85em')
				.attr('transform', 'translate(0, 25)')
				.text('No institutional data available for the current filter.')
			// Still show the Global legend entry if the aggregate line is drawn.
			if (this.state.logged) {
				this.addFacilityLegendItem(this.config.score, 'gray', 2, '5, 5')
			}
		}
	}

	private addDifferenceNote(text: string) {
		const noteDiv = this.dom.tableDiv
			.append('div')
			.attr('data-testid', 'sjpp-profileRadarFacility2-difference-note')
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('gap', '6px')
			.style('margin-top', '8px')
			.style('font-size', '0.85em')
			.style('font-style', 'italic')
			.style('color', '#555')
		noteDiv
			.append('span')
			.attr('aria-hidden', 'true')
			.style('font-style', 'normal')
			.style('font-size', '1.1em')
			.text('ⓘ')
		noteDiv.append('span').text(text)
	}

	private drawModuleLabel(module: string, iangle: number) {
		const radius = this.radius
		const leftSide = iangle > Math.PI / 2 && iangle <= (3 / 2) * Math.PI
		const dx = radius * 1.1 * Math.cos(iangle)
		let dy = radius * 1.1 * Math.sin(iangle) - 10
		const textElem = this.radarG.append('text').attr('x', `${dx}px`).attr('y', `${dy}px`).attr('font-size', '0.9em')
		const texts = module.split(' ')
		let span: any
		for (const text of texts) {
			if (text != 'and') {
				dy += 15
				span = textElem.append('tspan').attr('x', `${dx}px`).attr('y', `${dy}px`).text(text)
			} else span.append('tspan').text(' and')
		}
		if (leftSide) textElem.attr('text-anchor', 'end')
	}

	private addDataPoint(
		iangle: number,
		data: (number[] | null)[],
		percentage: number,
		isFacility: boolean,
		tooltipDatum: { module: string; percentage1: number | null; percentage2: number | null }
	) {
		const iradius = (percentage / 100) * this.radius
		const x = iradius * Math.cos(iangle)
		const y = iradius * Math.sin(iangle)
		const color = isFacility ? 'blue' : '#aaa'
		this.radarG
			.append('g')
			.attr('transform', `translate(${x}, ${y})`)
			.append('circle')
			.attr('r', 4)
			.attr('fill', color)
			.datum(tooltipDatum)
			.on('click', event => this.onMouseOver(event))
		data.push([x, y])
	}

	private drawPolygon(percent: number) {
		const data: number[][] = []
		for (let i = 0; i < this.config.terms.length; i++) {
			const iangle = i * this.angle! - Math.PI / 2
			const iradius = (percent / 100) * this.radius
			const x = iradius * Math.cos(iangle)
			const y = iradius * Math.sin(iangle)
			data.push([x, y])
		}
		data.push(data[0])
		this.radarG
			.append('g')
			.append('path')
			.style('stroke', '#aaa')
			.attr('fill', 'none')
			.attr('d', this.lineGenerator(data))
			.style('opacity', '0.5')
	}

	private addFacilityLegendItem(text: string, color: string, index: number, strokeDash: string) {
		const step = 25
		const y = step + index * step
		const x = 35
		this.legendG
			.append('path')
			.attr('stroke', color)
			.style('stroke-dasharray', strokeDash)
			.attr('stroke-width', '2px')
			.attr(
				'd',
				this.lineGenerator([
					[0, y - 5],
					[x, y - 5]
				])
			)
		this.legendG
			.append('g')
			.attr('transform', `translate(0, ${y - 5})`)
			.append('circle')
			.attr('r', 4)
			.attr('fill', color)
		this.legendG
			.append('text')
			.attr('font-size', '0.9em')
			.attr('transform', `translate(${x + 5}, ${y})`)
			.attr('text-anchor', 'left')
			.append('tspan')
			.text(text)
	}

	onMouseOver(event) {
		const d = event.target.__data__
		if (d?.module) {
			const label1 = 'Facility'
			const label2 = this.config.score
			const menu = this.tip.clear()
			menu.d.append('div').style('font-weight', 'bold').text(d.module)
			const table = menu.d.append('table')
			let tr = table.append('tr')
			tr.append('td').text(label1)
			tr.append('td').text(d.percentage1 ?? '—')
			tr = table.append('tr')
			tr.append('td').text(label2)
			tr.append('td').text(d.percentage2 ?? '—')
			menu.show(event.clientX, event.clientY, true, true)
		} else this.onMouseOut(event)
	}

	/**
	 * Returns the single-site percentage for term `d` — or `undefined` when the
	 * server omitted the term (no eligible data) OR when `sampleData` is absent.
	 * Callers must treat `undefined` as missing and NOT participate in arithmetic
	 * or coordinate math — coercing to 0 would conflate missing with a real 0 score.
	 */
	getSamplePercentage(d: any): number | undefined {
		if (!d) return undefined
		return this.sampleData?.term2Score?.[d.score.term.id]
	}
}

export async function getPlotConfig(opts, app, _activeCohort) {
	try {
		const activeCohort = _activeCohort === undefined ? app.getState().activeCohort : _activeCohort
		const defaults = await getProfilePlotConfig(activeCohort, app, opts)
		if (!defaults) throw 'default config not found in termdbConfig.plotConfigByCohort.profileRadarFacility2'
		const config = copyMerge(structuredClone(defaults), opts)
		const settings = getDefaultProfilePlotSettings()
		config.settings = {
			profileRadarFacility2: settings,
			controls: { isOpen: true }
		}
		const twlst: any[] = []
		for (const row of config.terms) {
			row.score.q = row.maxScore.q = { mode: 'continuous' }
			twlst.push(row.score)
			twlst.push(row.maxScore)
		}
		await fillTwLst(twlst, app.vocabApi)
		return config
	} catch (e) {
		throw `${e} [profileRadarFacility2 getPlotConfig()]`
	}
}

export const profileRadarFacility2Init = getCompInit(ProfileRadarFacility2)
// this alias will allow abstracted dynamic imports
export const componentInit = profileRadarFacility2Init
