import tape from 'tape'
import { scaleLinear as d3Linear } from 'd3-scale'
import { select } from 'd3-selection'
import { rgb } from 'd3-color'
import { ScatterTooltip, HIT_BUFFER_PX, HOVER_RING_MARGIN_PX } from '../viewmodel/scatterTooltip.ts'
import { ScatterModel } from '../model/scatterModel.ts'
import { getDefaultScatterSettings } from '../settings/defaults.ts'
import { xAxisOffSet, yAxisOffSet } from '#shared'

/** Tests:
 * 	- dotRadius() tracks the rendered dot size
 * 	- Neighbours are the dots that overlap at 100% zoom, held constant in screen px
 * 	- scaleDotTW dots get a neighbourhood matching their larger radius
 * 	- isVisible() excludes hidden dots and the suppressed reference cloud
 * 	- renderSampleRows() labels single-cell samples that only carry sampleId
 * 	- renderSampleRows() and buildTableData() tell the transform of a color term
 * 	- renderSampleRows() and buildTableData() show a color category as a dot and a text label
 * 	- getActions() offers disco only without sample view
 * 	- renderSampleRows() shows the name of a sample of the click menu as a button, or a link
 * 	- getActions() gates sample-specific actions for reference dots and anonymized (sampleId-less) samples
 *
 * These cover what the deleted distance() got wrong. It clamped both points into
 * [xAxisScale.invert(0), xAxisScale.invert(svgw)] — but the axis range starts at
 * xAxisOffSet, so invert(svgw) fell short of the domain max and every sample in the
 * rightmost ~80px collapsed onto one x, reporting unrelated samples as neighbours.
 * It also used a fixed 5/zoom threshold unrelated to the rendered dot size. The old
 * spec's mock (range [0,500] with width 600) is what hid the first bug, so the
 * geometry below deliberately uses the real offsets.
 */

const svgw = 500
const svgh = 500

/** Minimal stand-in for the Scatter component. ScatterModel and ScatterTooltip both only
 * read settings/config/model off it, so the real getScale/getCoordinates/getOpacity run. */
function getScatterStub(settingsOverrides: any = {}, config: any = {}) {
	const scatter: any = {
		settings: Object.assign(getDefaultScatterSettings(), settingsOverrides),
		config,
		view: {}
	}
	scatter.model = new ScatterModel(scatter)
	return scatter
}

/** `zoom` is the on-screen scale d3-zoom applies to chart.serie; hoverRingFactor() reads it
 * back off the composite CTM, so the stub exposes it the same way. */
function getChart(scatter, zoom = 1) {
	return {
		id: 'Default',
		serie: { node: () => ({ getScreenCTM: () => ({ a: zoom }) }) },
		// same construction as ScatterModelBase.initAxes(): the range is offset by the axis gutter
		xAxisScale: d3Linear()
			.domain([0, 100])
			.range([xAxisOffSet, svgw + xAxisOffSet]),
		yAxisScale: d3Linear()
			.domain([100, 0])
			.range([yAxisOffSet, svgh + yAxisOffSet]),
		ranges: { scaleMin: 0, scaleMax: 100 },
		data: { samples: [] },
		cohortSamples: [],
		colorLegend: new Map(),
		shapeLegend: new Map(),
		_scatter: scatter
	}
}

const sample = (x, y, extra: any = {}) => Object.assign({ sampleId: 1, x, y, hidden: {} }, extra)

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/sampleScatter/viewmodel/scatterTooltip -***-')
	test.end()
})

tape('dotRadius() tracks the rendered dot size', function (test) {
	test.timeoutAfter(100)

	const scatter = getScatterStub()
	const tooltip = new ScatterTooltip(scatter)
	const chart = getChart(scatter)

	// transform() draws each shape in a 16x16 box scaled by getScale(), so r = 8 * scale
	// and scale = settings.size / 3
	test.equal(tooltip.dotRadius(chart, sample(0, 0)), (8 * 0.8) / 3, 'default size 0.8 gives r = 2.13')

	const bigger = getScatterStub({ size: 1.6 })
	test.equal(
		new ScatterTooltip(bigger).dotRadius(getChart(bigger), sample(0, 0)),
		(8 * 1.6) / 3,
		'doubling settings.size doubles the radius'
	)

	const ref = getScatterStub({ refSize: 3 })
	test.equal(
		new ScatterTooltip(ref).dotRadius(getChart(ref), { x: 0, y: 0, hidden: {}, isRef: true }),
		(8 * 3) / 3,
		'a reference dot (isRef true) uses refSize'
	)
	test.end()
})

tape('Neighbours are the dots that overlap at 100% zoom', function (test) {
	test.timeoutAfter(100)

	const scatter = getScatterStub()
	const tooltip = new ScatterTooltip(scatter)
	const chart = getChart(scatter)

	// the domain spans 100 over svgw px, so 1 domain unit = 5px
	const seed = sample(100, 50) // hard against the right edge of the domain
	const near = sample(99.5, 50) // 2.5px away — the two r=2.13 circles touch
	const far = sample(90, 50) // 50px away — visibly separate

	test.true(tooltip.isNeighbour(chart, seed, near), 'a dot 2.5px away overlaps the seed')
	test.false(
		tooltip.isNeighbour(chart, seed, far),
		'a dot 50px away at the right edge is not a neighbour (the old clamp collapsed both onto one x)'
	)
	test.true(tooltip.isNeighbour(chart, seed, seed), 'the seed overlaps itself')

	// the same pair near the bottom edge, where the old yAxisOffSet clamp misfired
	const low = sample(50, 0)
	test.false(tooltip.isNeighbour(chart, low, sample(50, 10)), 'a dot 50px away at the bottom edge is not a neighbour')
	test.end()
})

tape('scaleDotTW dots get a neighbourhood matching their larger radius', function (test) {
	test.timeoutAfter(100)

	const scatter = getScatterStub({ maxShapeSize: 4, minShapeSize: 4 }, { scaleDotTW: { term: { name: 'agedx' } } })
	const tooltip = new ScatterTooltip(scatter)
	const chart = getChart(scatter)

	// scale is interpolated to maxShapeSize=minShapeSize=4, so r = 8 * 4/3 = 10.67 each,
	// giving a 21.3px reach vs 2.13/4.27px for a default-sized dot
	const seed = sample(100, 50, { scale: 50 })
	const gap20px = sample(96, 50, { scale: 50 }) // 4 domain units = 20px

	test.equal(tooltip.dotRadius(chart, seed), (8 * 4) / 3, 'scaleDotTW radius comes from the shape size range')
	test.true(tooltip.isNeighbour(chart, seed, gap20px), 'a 20px gap IS a neighbour once the dots are that big')

	// the same pair at the default dot size is not — the reach follows the rendered size,
	// which is the whole point of dropping the fixed 5/zoom threshold
	const small = getScatterStub()
	test.false(
		new ScatterTooltip(small).isNeighbour(getChart(small), sample(100, 50), sample(96, 50)),
		'the same 20px gap is NOT a neighbour at the default dot size'
	)
	test.end()
})

tape('Neighbourhood reach stays a constant screen distance at any zoom', function (test) {
	test.timeoutAfter(100)

	const scatter = getScatterStub()
	const tooltip = new ScatterTooltip(scatter)
	const seed = sample(50, 50)

	// two default dots (r = 2.13 each) reach 4.27px on screen. plain circle overlap looks
	// zoom-invariant, but the dots grow with zoom, so at 11x that same rule spans ~47 screen px
	// and the tooltip starts listing dots strewn across the plot
	const reach = 2 * ((8 * 0.8) / 3)

	for (const zoom of [0.2, 1, 3.4, 11]) {
		const chart = getChart(scatter, zoom)
		// 1 domain unit = 5 serie-local px, so convert the probe distance through both
		const justInside = sample(50 + (reach / zoom / 5) * 0.99, 50)
		const justOutside = sample(50 + (reach / zoom / 5) * 1.01, 50)
		test.true(
			tooltip.isNeighbour(chart, seed, justInside),
			`${reach.toFixed(1)} screen px still reaches at zoom ${zoom}`
		)
		test.false(tooltip.isNeighbour(chart, seed, justOutside), `and stops just past it at zoom ${zoom}`)
	}
	test.end()
})

tape('Cursor detection margin stays a constant screen distance at any zoom', function (test) {
	test.timeoutAfter(100)

	const scatter = getScatterStub({ size: 2 })
	const tooltip = new ScatterTooltip(scatter)
	const dot = sample(50, 50)

	/** how far past the dot's visible edge the cursor can be and still pick it, in screen px */
	const marginAtZoom = zoom => {
		const chart = getChart(scatter, zoom)
		return (tooltip.hitRadiusFor(chart, dot) - tooltip.dotRadius(chart, dot)) * zoom
	}

	// asserted against the constant, not a literal: the property under test is that the margin
	// does not change with zoom, whatever it is set to
	for (const zoom of [0.2, 1, 3.4, 10]) {
		test.ok(
			Math.abs(marginAtZoom(zoom) - HIT_BUFFER_PX) < 1e-9,
			`margin stays ${HIT_BUFFER_PX} screen px at zoom ${zoom}`
		)
	}

	// the dot's own area still counts, so a bigger dot is still easier to hit — only the
	// forgiveness beyond its edge is pinned
	test.true(
		tooltip.hitRadiusFor(getChart(scatter, 1), dot) > tooltip.dotRadius(getChart(scatter, 1), dot),
		'the hit radius is larger than the dot itself'
	)
	test.end()
})

tape('Hover ring keeps a constant screen gap at any zoom', function (test) {
	test.timeoutAfter(100)

	// settings.size 2 as in the ALL-pharmacotyping example, where a fixed 1.6x ring read as a
	// fat halo once zoomed in: the gap has to be measured in screen px, not dot radii
	const scatter = getScatterStub({ size: 2 })
	const tooltip = new ScatterTooltip(scatter)
	const dot = sample(50, 50)

	/** gap between the dot edge and the ring, in screen px */
	const gapAtZoom = zoom => {
		const chart = getChart(scatter, zoom)
		const r = tooltip.dotRadius(chart, dot)
		return (tooltip.hoverRingFactor(chart, dot) * r - r) * zoom
	}

	for (const zoom of [0.2, 1, 3.4, 10]) {
		test.ok(
			Math.abs(gapAtZoom(zoom) - HOVER_RING_MARGIN_PX) < 1e-9,
			`gap stays ${HOVER_RING_MARGIN_PX} screen px at zoom ${zoom}`
		)
	}

	// a fixed multiple would have grown with the dot; confirm the factor shrinks instead
	test.true(
		tooltip.hoverRingFactor(getChart(scatter, 10), dot) < tooltip.hoverRingFactor(getChart(scatter, 1), dot),
		'the ring factor tightens as zoom grows'
	)
	test.end()
})

tape('isVisible() excludes hidden dots and the suppressed reference cloud', function (test) {
	test.timeoutAfter(100)

	const scatter = getScatterStub()
	const tooltip = new ScatterTooltip(scatter)

	test.true(tooltip.isVisible(sample(1, 1)), 'a plain cohort sample is visible')
	test.false(
		tooltip.isVisible(sample(1, 1, { hidden: { category: true } })),
		'a dot hidden by a color legend click is excluded'
	)
	test.true(tooltip.isVisible({ x: 1, y: 1, hidden: {}, isRef: true }), 'a reference dot is visible by default')

	const noRef = new ScatterTooltip(getScatterStub({ showRef: false }))
	test.false(
		noRef.isVisible({ x: 1, y: 1, hidden: {}, isRef: true }),
		'reference dots are excluded when showRef is off'
	)

	const zeroRef = new ScatterTooltip(getScatterStub({ refSize: 0 }))
	test.false(
		zeroRef.isVisible({ x: 1, y: 1, hidden: {}, isRef: true }),
		'reference dots are excluded when refSize is 0'
	)
	test.end()
})

tape('renderSampleRows() labels single-cell samples that only carry sampleId', function (test) {
	test.timeoutAfter(100)

	const scatter = getScatterStub({}, { singleCellPlot: { name: 'umap' } })
	const tooltip = new ScatterTooltip(scatter)
	const holder = select(document.body).append('div')

	tooltip.renderSampleRows({ sampleId: 'cell-1', x: 1, y: 2, hidden: {}, category: 'Ref' }, getChart(scatter), holder)

	const rows = holder.selectAll('tr').nodes() as HTMLTableRowElement[]
	test.equal(rows.length, 1, 'renders one identifier row')
	test.equal(rows[0].children[0].textContent, scatter.settings.itemLabel, 'uses the configured item label')
	test.equal(rows[0].children[1].textContent, 'cell-1', 'uses sampleId when sample and cellId are absent')

	holder.remove()
	test.end()
})

tape('renderSampleRows() and buildTableData() tell the transform of a color term', function (test) {
	test.timeoutAfter(100)

	const getColorTW = (q: any) => ({ term: { name: 'TP53 FPKM', type: 'geneExpression' }, q })
	const dot = { sample: 'S1', sampleId: 1, x: 1, y: 2, hidden: {}, category: 1.5, shape: 'Ref' }
	const holder = select(document.body).append('div')

	for (const [q, name] of [
		[{ mode: 'continuous', transform: 'log10p1' }, 'log10(TP53 FPKM+1)'],
		[{ mode: 'continuous' }, 'TP53 FPKM']
	] as [any, string][]) {
		const scatter = getScatterStub({}, { colorTW: getColorTW(q) })
		scatter.model.getColor = () => 'red'
		const tooltip = new ScatterTooltip(scatter)
		const chart = getChart(scatter)
		chart.shapeLegend.set('Ref', { shape: 0 })

		const div = holder.append('div')
		tooltip.renderSampleRows(dot, chart, div)
		const row = div.select('tr').node() as HTMLTableRowElement
		test.equal(row.children[0].textContent, name, `the tooltip row should be named '${name}'`)
		test.equal(row.children[1].textContent, '1.5', 'the tooltip row should show the value as is')

		const { columns } = tooltip.buildTableData([dot], chart)
		test.deepEqual(
			columns.map(c => c.label),
			[scatter.settings.itemLabel, name],
			`the table column should be named '${name}'`
		)
	}

	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderSampleRows() and buildTableData() show a color category as a dot and a text label', function (test) {
	test.timeoutAfter(100)

	// a label with markup, to tell that it is shown as text
	const label = '<b>Hyperdiploid</b> & more'
	const colorTW = { term: { name: 'Subtype', type: 'categorical' }, q: {} }
	const dot = { sample: 'S1', sampleId: 1, x: 1, y: 2, hidden: {}, category: label, shape: 'Ref' }
	const dot2 = { sample: 'S2', sampleId: 2, x: 1, y: 2, hidden: {}, category: 'Other', shape: 'Ref' }
	const holder = select(document.body).append('div')

	const scatter = getScatterStub({}, { colorTW })
	const tooltip = new ScatterTooltip(scatter)
	const chart = getChart(scatter)
	chart.shapeLegend.set('Ref', { shape: 0 })
	chart.colorLegend.set(label, { color: 'rgb(255, 0, 0)' })
	chart.colorLegend.set('Other', { color: 'rgb(0, 0, 255)' })

	// one item: a row per term
	const single = holder.append('div')
	tooltip.renderSampleRows(dot, chart, single)
	const td = (single.select('tr').node() as HTMLTableRowElement).children[1]
	test.equal(td.querySelectorAll('svg').length, 1, 'the color row should have one svg')
	test.equal(td.querySelector('svg path')?.getAttribute('fill'), 'rgb(255, 0, 0)', 'the dot should have the color')
	const stroke = td.querySelector('svg path')?.getAttribute('stroke')
	test.equal(stroke, 'rgb(213, 0, 0)', 'the border of the dot should be the color, slightly darkened')
	test.equal(td.querySelector('svg')?.textContent, '', 'the svg should not have the label')
	test.equal(td.querySelector('span')?.textContent, label, 'the label should be text outside of the svg')
	test.equal(td.querySelector('b'), null, 'the label should not be parsed as html')

	// multiple items: a row per item
	const { columns, rows } = tooltip.buildTableData([dot, dot2], chart)
	const i = columns.findIndex(c => c.label == 'Subtype')
	test.deepEqual(
		rows.map(r => r[i].value),
		[label, 'Other'],
		'the color cells should keep the category as value'
	)
	const multi = holder.append('div')
	for (const [j, color] of ['rgb(255, 0, 0)', 'rgb(0, 0, 255)'].entries()) {
		const cell = multi.append('div').html(rows[j][i].html).node() as HTMLElement
		const path = cell.querySelector('svg path')
		test.equal(path?.getAttribute('fill'), color, `the dot of row ${j} should have its color`)
		test.equal(
			path?.getAttribute('stroke'),
			rgb(color).darker(0.5).toString(),
			`the border of the dot of row ${j} should be its color, slightly darkened`
		)
		test.equal(cell.textContent, rows[j][i].value, `the cell of row ${j} should show the category after the dot`)
		test.equal(cell.querySelector('b'), null, `the category of row ${j} should not be parsed as html`)
	}
	test.true(
		rows.every(r => r.every((c, k) => k == i || !('html' in c))),
		'the other cells should not have a dot'
	)

	// no color term: no dot
	const plain = new ScatterTooltip(getScatterStub({}, { shapeTW: colorTW }))
	test.false(
		plain.buildTableData([dot], chart).rows[0].some(c => 'html' in c),
		'cells should not have a dot when there is no color term'
	)

	if ((test as any)._ok) holder.remove()
	test.end()
})

/** Stub carrying the fields getActions() and renderSampleRows() read: config, interactivity, and the state used
 * to decide which sample-specific actions apply, and how the name of a sample is shown. The dataset has the
 * disco plot of a sample, and a url template of a sample. */
function getActionsStub(config: any = {}, currentCohortChartTypes: string[] = []) {
	const opened: any[] = []
	const scatter: any = {
		settings: getDefaultScatterSettings(),
		config,
		opened,
		interactivity: { openSampleView: s => opened.push(s), openDiscoPlot() {}, openLollipop() {} },
		state: {
			termdbConfig: {
				queries: { singleSampleMutation: {}, singleSampleGenomeQuantification: { k: {} } },
				urlTemplates: { sample: { base: 'https://site/case/', namekey: 'case_uuid' } }
			},
			currentCohortChartTypes
		},
		view: {}
	}
	scatter.model = new ScatterModel(scatter)
	return scatter
}

tape('getActions() offers disco only without sample view', function (test) {
	test.timeoutAfter(100)
	const s = { isRef: false, sampleId: 1, sample: 'S1' }
	const labels = (scatter: any) => new ScatterTooltip(scatter).getActions(s).map((a: any) => a.label)

	test.deepEqual(
		labels(getActionsStub()),
		['Disco'],
		'without sample view: disco, and no plot of singleSampleGenomeQuantification'
	)
	test.deepEqual(
		labels(getActionsStub({}, ['sampleView'])),
		[],
		'with sample view: no action, as the name of the sample opens it'
	)
	test.end()
})

tape('renderSampleRows() shows the name of a sample of the click menu as a button, or a link', function (test) {
	test.timeoutAfter(100)
	const holder = select(document.body).append('div')
	const dot = { isRef: false, sampleId: 1, sample: 'S1', x: 1, y: 2, hidden: {}, category: 'Ref' }

	{
		const scatter = getActionsStub({}, ['sampleView'])
		const tooltip = new ScatterTooltip(scatter)
		const hover = holder.append('div')
		tooltip.renderSampleRows(dot, getChart(scatter), hover)
		test.equal(hover.selectAll('button, a').size(), 0, 'the hover tooltip has the name as text')
		test.ok(hover.text().includes('S1'), 'with the name')

		const click = holder.append('div')
		tooltip.renderSampleRows(dot, getChart(scatter), click, true)
		const button = click.select('button').node() as HTMLButtonElement
		test.equal(button?.textContent, 'S1', 'with sample view, the click menu has the name as a button')
		button.click()
		test.deepEqual(scatter.opened, [dot], 'that opens the sample in sample view')

		const ref = holder.append('div')
		tooltip.renderSampleRows({ ...dot, isRef: true }, getChart(scatter), ref, true)
		test.equal(ref.selectAll('button, a').size(), 0, 'a reference dot has the name as text')
	}
	{
		const scatter = getActionsStub()
		const tooltip = new ScatterTooltip(scatter)
		const click = holder.append('div')
		tooltip.renderSampleRows({ ...dot, case_uuid: 'abc-1' }, getChart(scatter), click, true)
		test.equal(click.selectAll('button').size(), 0, 'without sample view, the click menu has no button')
		const a = click.select('a').node() as HTMLAnchorElement
		test.equal(a?.textContent, 'S1', 'the name is a link')
		test.equal(a?.getAttribute('href'), 'https://site/case/abc-1', 'to the url of the sample')
	}

	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('getActions() gates sample-specific actions for reference and anonymized samples', function (test) {
	test.timeoutAfter(100)
	const tooltip = new ScatterTooltip(getActionsStub())

	const cohortActions = tooltip.getActions({ isRef: false, sampleId: 1, sample: 'S1' })
	test.ok(
		cohortActions.some((a: any) => a.label === 'Disco'),
		'a real cohort sample offers a sample-specific action'
	)

	test.deepEqual(
		tooltip.getActions({ isRef: false }),
		[],
		'an anonymized cohort dot (isRef false, but no sampleId) offers no sample-specific actions'
	)

	test.deepEqual(tooltip.getActions({ isRef: true }), [], 'a reference dot (isRef true) offers no actions')
	test.end()
})
