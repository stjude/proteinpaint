import { pointer } from 'd3-selection'
import { scaleLinear } from 'd3-scale'
import { axisTop } from 'd3-axis'
import { axisstyle, table2col } from '#dom'
import { roundValueAuto } from '#shared/roundValue.js'
import { fitLabel } from '../src/block.locusHeatmap'
import { testIdPrefix } from './skewer.render.shapes'
import { getColumnWidth, showColumnMenu, type SortOrder } from './sampleColumns'
import type { ColumnContent, LoadedColumn, SampleRank } from './sampleColumns.data'
import type { SampleRow } from './sampleRows.data'
import { getRowIndex, type RowLayout } from './sampleRows'

/*
draw columns on the right of the rows, see sampleColumns.ts. a header is above the rows

********************** EXPORTED
drawSampleColumns()
getBarScale()
*/

/** what is drawn in a row of a column. x and width are in the column */
type Mark = { row: number; x: number; width: number; color: string }

const maxMessageWidth = 150
const maxCellLabelLength = 100
const columnGap = 25 // for half of the last label of an axis, and half of the first label of the next one
const labelGap = 5
const cellGap = 4 // between two columns of cells
const leftPad = 5
const rightPad = 20 // for half of the last label of an axis
const fontSize = 12
const tickSize = 5
const axisHeight = fontSize + tickSize + 4
const tickLabelGap = 3
const barColor = '#555'
// when a column has both. different from the default colors of cnv in the rows
const positiveColor = '#b2182b'
const negativeColor = '#2166ac'
const arrowLength = 15 // for the sort order in a label
const noValue = 'No value'

/* g: its y=0 is at the top of the rows, and headers have negative y. returns the size to make room for */
export function drawSampleColumns(
	columns: LoadedColumn[],
	rows: SampleRow[],
	layout: RowLayout,
	g,
	tk
): { width: number; headerHeight: number } {
	if (!columns.length) return { width: 0, headerHeight: 0 }
	let x = leftPad
	let headerHeight = 0
	for (const [i, column] of columns.entries()) {
		const columng = g
			.append('g')
			.attr('transform', `translate(${x},0)`)
			.attr('data-testid', testIdPrefix + 'samplecolumn')
		const size = drawColumn(column, rows, layout, columng, tk)
		headerHeight = Math.max(headerHeight, size.headerHeight)
		const isBetweenCells = column.content.kind == 'cells' && columns[i + 1]?.content.kind == 'cells'
		x += size.width + (isBetweenCells ? cellGap : columnGap)
	}
	return { width: x - columnGap + rightPad, headerHeight }
}

/* includes 0, from which the bars start */
export function getBarScale(values: number[], width: number) {
	const min = Math.min(0, ...values)
	const max = Math.max(0, ...values)
	return scaleLinear()
		.domain(min == max ? [0, 1] : [min, max])
		.nice(4)
		.range([0, width])
}

function drawColumn(column: LoadedColumn, rows: SampleRow[], layout: RowLayout, g, tk) {
	switch (column.content.kind) {
		case 'bars':
			return drawBars(column, column.content, rows, layout, g, tk)
		case 'ranks':
			return drawRanks(column, column.content, rows, layout, g, tk)
		case 'cells':
			return drawCells(column, column.content, rows, layout, g, tk)
		case 'message':
			return drawMessage(column, column.content.message, g, tk)
	}
}

function drawBars(
	column: LoadedColumn,
	{ values, unit }: Extract<ColumnContent, { kind: 'bars' }>,
	rows: SampleRow[],
	layout: RowLayout,
	g,
	tk
) {
	const scale = getBarScale(
		rows.flatMap(r => values.get(r.sampleId) ?? []),
		getColumnWidth(column.column, 'continuous')
	)
	return drawBarplot(column, values, scale, rows, layout, g, tk, id => {
		const v = values.get(id)
		if (v === undefined) return [[column.label, noValue]]
		return [[column.label, `${roundValueAuto(v)} ${unit && !column.label.includes(unit) ? unit : ''}`.trim()]]
	})
}

function drawRanks(
	column: LoadedColumn,
	{ values, valueLabel }: Extract<ColumnContent, { kind: 'ranks' }>,
	rows: SampleRow[],
	layout: RowLayout,
	g,
	tk
) {
	const bars = new Map([...values].flatMap(([id, r]) => (r.kind == 'ranked' ? [[id, r.rank] as [string, number]] : [])))
	// all ranks have the same axis, to compare to the ranks of another gene
	const scale = scaleLinear()
		.domain([0, 100])
		.range([0, getColumnWidth(column.column, 'continuous')])
	return drawBarplot(column, bars, scale, rows, layout, g, tk, id => {
		const rank = values.get(id)
		if (!rank) return [[column.label, noValue]]
		return [
			[column.label, getRankText(rank, tk)],
			[valueLabel, String(roundValueAuto(rank.value))]
		]
	})
}

/* the samples that the rank is among, as it depends on the filters */
function getRankText(rank: SampleRank, tk): string {
	if (rank.kind == 'noGroup') return 'Not ranked, sample is not in a group'
	const samples = `${rank.sampleCount} ${rank.group} samples with expression`
	const isFiltered = tk.filterObj?.lst?.some(i => i.tag != 'cohortFilter')
	const among = isFiltered ? samples + ', after filters' : samples
	return rank.kind == 'ranked' ? `${rank.rank}% of ${among}` : `Not ranked, only ${among}`
}

/* bars: length of the bar by sample id. getTexts: names and values to show on hovering */
function drawBarplot(
	column: LoadedColumn,
	bars: Map<string, number>,
	scale,
	rows: SampleRow[],
	layout: RowLayout,
	g,
	tk,
	getTexts: (sampleId: string) => [string, string][]
) {
	const [min, max] = scale.domain()
	const barWidth = scale.range()[1]
	const hasBothSigns = min < 0 && max > 0
	const getColor = (v: number) => (!hasBothSigns ? barColor : v < 0 ? negativeColor : positiveColor)
	const marks: Mark[] = []
	for (const [row, { sampleId }] of rows.entries()) {
		const v = bars.get(sampleId)
		if (v === undefined) continue
		const x = scale(Math.min(0, v))
		marks.push({ row, x, width: scale(Math.max(0, v)) - x, color: getColor(v) })
	}
	drawMarks(marks, barWidth, layout, g)

	const axis = g
		.append('g')
		.attr('data-testid', testIdPrefix + 'samplecolumn-axis')
		.attr('transform', 'translate(0,-2)')
		.call(
			axisTop(scale)
				.tickValues(hasBothSigns ? [min, 0, max] : [min, max])
				.tickSize(tickSize)
		)
	axisstyle({ axis, fontsize: fontSize, showline: true })
	removeOverlappingTickLabels(axis, scale, hasBothSigns)
	const label = addLabel(column, g, tk)
		.attr('x', barWidth / 2)
		.attr('y', -axisHeight)
		.attr('text-anchor', 'middle')
	setLabelText(label, column, barWidth + columnGap - labelGap, { ascending: '▲', descending: '▼' })

	addCover(rows, barWidth, layout, g, tk, getTexts)
	return { width: barWidth, headerHeight: axisHeight + fontSize + 2 }
}

/* such as when 0 is close to an end of the axis, or for a small width. the tick itself stays. that of 0 is kept for an axis of
both signs, and then that of the end with the larger value */
function removeOverlappingTickLabels(axis, scale, hasBothSigns: boolean) {
	const labels: { node: SVGTextElement; value: number }[] = []
	axis.selectAll('text').each(function (this: SVGTextElement, value: number) {
		labels.push({ node: this, value })
	})
	const getPriority = (v: number) => (v == 0 && hasBothSigns ? Infinity : Math.abs(v))
	labels.sort((a, b) => getPriority(b.value) - getPriority(a.value))
	const kept: { x: number; halfWidth: number }[] = []
	for (const { node, value } of labels) {
		const x = scale(value)
		const halfWidth = node.getComputedTextLength() / 2
		if (kept.some(k => Math.abs(k.x - x) < k.halfWidth + halfWidth + tickLabelGap)) node.remove()
		else kept.push({ x, halfWidth })
	}
}

function drawCells(
	column: LoadedColumn,
	{ values }: Extract<ColumnContent, { kind: 'cells' }>,
	rows: SampleRow[],
	layout: RowLayout,
	g,
	tk
) {
	const cellWidth = getColumnWidth(column.column, 'discrete')
	const marks: Mark[] = []
	for (const [row, { sampleId }] of rows.entries()) {
		const v = values.get(sampleId)
		if (v) marks.push({ row, x: 0, width: cellWidth, color: v.color })
	}
	drawMarks(marks, cellWidth, layout, g)

	const label = addLabel(column, g, tk)
		.attr('transform', `translate(${cellWidth / 2},-4) rotate(-90)`)
		.attr('dominant-baseline', 'central')
	// the label is rotated, and these point up and down
	setLabelText(label, column, maxCellLabelLength, { ascending: '▶', descending: '◀' })
	const length = label.node().getComputedTextLength()

	addCover(rows, cellWidth, layout, g, tk, id => [[column.label, values.get(id)?.label ?? noValue]])
	return { width: cellWidth, headerHeight: Math.ceil(length) + 6 }
}

/* the message is in the place of the axis */
function drawMessage(column: LoadedColumn, message: string, g, tk) {
	const label = addLabel(column, g, tk).attr('y', -axisHeight)
	const text = g
		.append('text')
		.attr('data-testid', testIdPrefix + 'samplecolumn-message')
		.attr('y', -5)
		.attr('font-size', fontSize - 1)
		.attr('fill', '#858585')
	let width = 0
	for (const [elem, value] of [
		[label, column.label],
		[text, message]
	]) {
		fitLabel(elem.node(), value, maxMessageWidth)
		width = Math.max(width, elem.node().getComputedTextLength())
		elem.append('title').text(value)
	}
	return { width, headerHeight: axisHeight + fontSize + 2 }
}

function addLabel(column: LoadedColumn, g, tk) {
	return g
		.append('text')
		.attr('class', 'sja_clbtext2')
		.attr('data-testid', testIdPrefix + 'samplecolumn-label')
		.attr('font-size', fontSize)
		.on('click', event => showColumnMenu(event, column, tk))
}

/* with an arrow when rows are sorted by the column */
function setLabelText(
	label,
	{ label: text, column }: LoadedColumn,
	maxLength: number,
	arrows: Record<SortOrder, string>
) {
	fitLabel(label.node(), text, column.sort ? maxLength - arrowLength : maxLength)
	if (column.sort) label.text(`${label.text()} ${arrows[column.sort]}`)
	label.append('title').text(text)
}

function drawMarks(marks: Mark[], width: number, layout: RowLayout, g) {
	if (layout.kind == 'svg') drawSvgMarks(marks, layout, g)
	else drawCanvasMarks(marks, width, layout, g)
}

function drawSvgMarks(marks: Mark[], { ys, pitch, gap }: RowLayout, g) {
	g.append('g')
		.selectAll('rect')
		.data(marks)
		.enter()
		.append('rect')
		.attr('data-testid', testIdPrefix + 'samplecolumn-mark')
		.attr('x', d => d.x)
		.attr('y', d => ys[d.row])
		.attr('width', d => d.width)
		.attr('height', pitch - gap)
		.attr('fill', d => d.color)
}

function drawCanvasMarks(marks: Mark[], width: number, { ys, height, pitch, gap }: RowLayout, g) {
	const ratio = Math.max(1, window.devicePixelRatio)
	const canvas = document.createElement('canvas')
	canvas.width = width * ratio
	canvas.height = height * ratio
	const ctx = canvas.getContext('2d')!
	for (const { row, x, width, color } of marks) {
		// from and to a full pixel, for the color of a small row to not fade
		const y1 = Math.floor(ys[row] * ratio)
		const y2 = Math.ceil((ys[row] + pitch - gap) * ratio)
		ctx.fillStyle = color
		ctx.fillRect(x * ratio, y1, width * ratio, y2 - y1)
	}
	g.append('image')
		.attr('data-testid', testIdPrefix + 'samplecolumn-image')
		.attr('width', width)
		.attr('height', height)
		.attr('xlink:href', canvas.toDataURL())
}

/* one cover over all rows, to hover over svg and canvas alike. getTexts: same as that of drawBarplot() */
function addCover(
	rows: SampleRow[],
	width: number,
	layout: RowLayout,
	g,
	tk,
	getTexts: (sampleId: string) => [string, string][]
) {
	g.append('rect')
		.attr('data-testid', testIdPrefix + 'samplecolumn-cover')
		.attr('width', width)
		.attr('height', layout.height)
		.attr('fill-opacity', 0)
		.on('mousemove', event => {
			const i = getRowIndex(pointer(event)[1], layout)
			if (i === undefined) {
				tk.hovertip.hide()
				return
			}
			const row = rows[i]
			tk.hovertip.clear().show(event.clientX, event.clientY)
			const table = table2col({ holder: tk.hovertip.d })
			table.addRow(tk.mds.termdbConfig.lollipop?.sample || 'Sample', row.sampleName)
			for (const [name, value] of getTexts(row.sampleId)) table.addRow(name, value)
		})
		.on('mouseout', () => tk.hovertip.hide())
}
