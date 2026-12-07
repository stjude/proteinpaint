import type { MassAppApi, MassState } from '#mass/types/mass'
import type { SvgG } from '../../types/d3'
import type { ProfilePolarConfig, ProfilePolarDom } from './types/PolarTypes'
import type { TableCell } from '#dom'
import { getCompInit, copyMerge } from '#rx'
import { fillTwLst } from '#termsetting'
import { arc } from 'd3'
import { profilePlot, getDefaultProfilePlotSettings, getProfilePlotConfig } from './profilePlot.js'
import { dofetch3 } from '#common/dofetch'
import { renderTable } from '#dom'

/** TODO: profilePlot must extend RxComponent but file not tsc.
 * Work arounds until profilePlot is migrated to ts.
 */
class ProfilePolar2 extends profilePlot {
	static type = 'profilePolar2'
	readonly radius = 250
	readonly arcGenerator = arc().innerRadius(0)
	angle!: number
	polarG!: SvgG
	declare legendG: SvgG
	declare filterG: SvgG
	declare dom: ProfilePolarDom

	constructor(opts) {
		super(opts, 'profilePolar2')
	}

	async init(appState: MassState) {
		await super.init(appState)
		const config = appState.plots.find(p => p.id === this.id) as ProfilePolarConfig
		this.scoreTerms = config.terms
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
	 * Fetches aggregated module scores from termdb/profilePolar2Scores after
	 * super.setControls() builds the filter UI and sets this.filter. The server
	 * derives the facility term from the request term IDs and returns the median
	 * percentage across all eligible sites.
	 */
	async setControls(additionalInputs: any[] = []) {
		await super.setControls(additionalInputs)
		this.data = await this.fetchAggregatedScores()
		if (this.data && 'error' in this.data) throw this.data.error
	}

	private async fetchAggregatedScores() {
		// No facilityTW — the server derives it from term ID prefixes in the request.
		// scoreTerms stripped to { term: { id }, q } only — server fills the rest via termjsonByOneid.
		return dofetch3('termdb/profilePolar2Scores', {
			body: {
				genome: this.state.vocab.genome,
				dslabel: this.state.vocab.dslabel,
				scoreTerms: this.scoreTerms.map((t: any) => ({
					score: { term: { id: t.score.term.id }, q: t.score.q },
					maxScore: typeof t.maxScore === 'number' ? t.maxScore : { term: { id: t.maxScore.term.id }, q: t.maxScore.q }
				})),
				filterByUserSites: this.settings?.filterByUserSites,
				filter: this.filter
			}
		})
	}

	onMouseOut(event: MouseEvent) {
		const target = event.target as HTMLElement
		if (target.tagName === 'path') {
			target.setAttribute('stroke', 'white')
			if (target.getAttribute('stroke-opacity') === '0') {
				target.setAttribute('stroke-opacity', '1')
			}
		}
		this.tip.hide()
	}

	onMouseOver(event: MouseEvent) {
		const target = event.target as HTMLElement
		if (target.tagName === 'path') {
			target.setAttribute('stroke-opacity', '0')
			const d = (target as any).__data__
			const menu = this.tip.clear()
			const percentage = this.getPercentage(d)
			const label = percentage == null ? 'N/A' : `${percentage}%`
			menu.d.text(`${d.module} ${label}`)
			menu.show(event.clientX, event.clientY, true, true)
		} else {
			this.onMouseOut(event)
		}
	}

	plot() {
		this.createSvg()
		const rows = this.drawArcs()
		this.drawGrid()
		this.drawTable(rows)
		this.drawLegend()
	}

	/*
	Two layouts. Normally the legend column sits to the right of the polar inside the svg and
	the score table sits to its right again. In comparison mode two charts share the row, so
	the legend column and the table stack under the polar and the svg narrows to suit. The
	filter legend grows a row per active filter and site, hence the derived height.
	*/
	private createSvg() {
		const isComparison = this.isComparison
		const x = 280,
			y = 330
		// The polar occupies y up to 580 (cy 330 + r 250), so the stacked blocks start below that.
		const legendY = 620,
			filterY = legendY + 90
		const width = isComparison ? 600 : 1000
		const height = isComparison ? this.getHeightForFilterLegend(filterY) : this.getHeightForFilterLegend(y, 600)
		this.dom.svg = this.dom.plotDiv
			.append('div')
			.style('display', 'inline-block')
			.append('svg')
			.attr('width', width)
			.attr('height', height) as any

		this.dom.tableDiv = this.dom.plotDiv
			.append('div')
			.attr('data-testid', 'sjpp-profilePolar2-data-table')
			.style('display', isComparison ? 'block' : 'inline-block')
			.style('vertical-align', 'top')
			.style('margin', isComparison ? '0 20px 20px' : '45px 20px') as any

		this.dom.svg
			.append('text')
			.attr('transform', `translate(130, 40)`)
			.attr('font-weight', 'bold')
			.text(this.config.title)

		this.polarG = this.dom.svg.append('g').attr('transform', `translate(${x},${y})`)
		this.legendG = this.dom.svg
			.append('g')
			.attr('data-testid', 'sjpp-profilePolar2-legend')
			.attr('transform', isComparison ? `translate(20, ${legendY})` : `translate(${x + 280}, ${y - 200})`)
		this.filterG = this.dom.svg
			.append('g')
			.attr('transform', isComparison ? `translate(20, ${filterY})` : `translate(${x + 280},${y})`)
	}

	private drawGrid() {
		// Background concentric circles at every 10%
		for (let i = 0; i <= 10; i++) this.drawGridCircle(i * 10)

		// Grade boundary circles with grade labels
		this.drawGradeCircle(50, 'C')
		this.drawGradeCircle(75, 'B')
		this.drawGradeCircle(100, 'A')

		// Percentage labels along the left axis
		for (let i = 0; i <= 10; i++) {
			const percent = i * 10
			this.polarG
				.append('text')
				.attr('transform', `translate(-10, ${(-percent / 100) * this.radius + 5})`)
				.attr('text-anchor', 'end')
				.style('font-size', '0.8rem')
				.text(`${percent}%`)
				.attr('pointer-events', 'none')
		}
	}

	private drawGridCircle(percent: number) {
		const circle = this.polarG
			.append('circle')
			.attr('r', (percent / 100) * this.radius)
			.style('fill', 'none')
			.style('opacity', '0.5')
		if (percent != 50) circle.style('stroke', '#aaa')
	}

	private drawGradeCircle(percent: number, label: string) {
		const circle = this.polarG
			.append('circle')
			.attr('r', (percent / 100) * this.radius)
			.style('fill', 'none')
			.style('opacity', '0.5')

		if (percent != 100) circle.style('stroke-dasharray', '5, 5').style('stroke-width', '2').style('stroke', 'black')

		this.polarG
			.append('text')
			.attr('transform', `translate(15, ${-(percent / 100 - 0.125) * this.radius + 10})`)
			.attr('text-anchor', 'middle')
			.text(label)
			.style('font-weight', 'bold')
			.style('font-size', '24px')
			.attr('pointer-events', 'none')
	}

	/** Draws the arc slices and returns table rows for drawTable(). */
	private drawArcs(): TableCell[][] {
		const rows: TableCell[][] = []
		let i = 0
		for (const d of this.config.terms) {
			d.i = i
			const color = d.score.term.color
			const percentage = this.getPercentage(d)
			rows.push([{ color, disabled: true }, { value: d.module }, { value: percentage ?? 'N/A' }])
			this.polarG
				.append('g')
				.append('path')
				.datum(d)
				.attr('fill', color)
				.attr('stroke', 'white')
				.attr(
					'd',
					this.arcGenerator({
						outerRadius: (percentage! / 100) * this.radius,
						startAngle: i * this.angle,
						endAngle: (i + 1) * this.angle
					} as any)
				)
				.on('click', event => this.onMouseOver(event))
			i++
		}
		return rows
	}

	private drawTable(rows: TableCell[][]) {
		const columns = [{ label: 'Color' }, { label: 'Module' }, { label: 'Score', align: 'center' }]
		this.downloadTable = { columns, rows }
		this.dom.tableDiv.selectAll('*').remove()
		renderTable({
			rows,
			columns,
			div: this.dom.tableDiv,
			showLines: true,
			resize: true,
			maxHeight: '50vh'
		})
	}

	private drawLegend() {
		this.legendG
			.append('text')
			.attr('text-anchor', 'left')
			.style('font-weight', 'bold')
			.text('Overall Score')
			.attr('transform', `translate(0, -5)`)
		this.addLegendItem('A', 'More than 75% of possible scorable items', 1)
		this.addLegendItem('B', '50-75% of possible scorable items', 2)
		this.addLegendItem('C', 'Less than 50% of possible scorable items', 3)
		this.addFilterLegend()
	}
}

export async function getPlotConfig(opts: any, app: MassAppApi, _activeCohort: number) {
	try {
		const activeCohort = _activeCohort === undefined ? app.getState().activeCohort : _activeCohort
		const defaults = await getProfilePlotConfig(activeCohort, app, opts)
		if (!defaults) throw 'default config not found in termdbConfig.plotConfigByCohort.profilePolar2'
		const settings = getDefaultProfilePlotSettings()
		defaults.settings = { profilePolar2: settings }

		const config = copyMerge(structuredClone(defaults), opts)
		config.settings.controls = { isOpen: true }
		const twlst: any[] = []
		for (const data of config.terms) {
			data.score.q = { mode: 'continuous' }
			data.maxScore.q = { mode: 'continuous' }
			twlst.push(data.score, data.maxScore)
		}
		await fillTwLst(twlst, app.vocabApi)

		return config
	} catch (e) {
		throw `${e} [profilePolar2 getPlotConfig()]`
	}
}

export const profilePolar2Init = getCompInit(ProfilePolar2)
export const componentInit = profilePolar2Init
