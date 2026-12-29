import { pointer } from 'd3-selection'
import { scaleLinear } from 'd3-scale'
import { axisTop } from 'd3-axis'
import { axisstyle, table2col } from '#dom'
import { roundValueAuto } from '#shared/roundValue.js'
import { fitLabel } from '../src/block.locusHeatmap'
import { testIdPrefix } from './skewer.render.shapes'
import { showColumnMenu, type SortOrder } from './sampleColumns'
import type { ColumnContent, LoadedColumn } from './sampleColumns.data'
import type { SampleRow } from './sampleRows.data'
import type { RowLayout } from './sampleRows'

/*
draw columns on the right of the rows, see sampleColumns.ts. a header is above the rows

********************** EXPORTED
drawSampleColumns()
getBarScale()
*/

/** what is drawn in a row of a column. x and width are in the column */
type Mark = { row: number; x: number; width: number; color: string }

const barWidth = 80
const cellWidth = 14
const maxMessageWidth = 150
const maxCellLabelLength = 100
const columnGap = 15
const cellGap = 4 // between two columns of cells
const leftPad = 5
const rightPad = 20 // for half of the last label of an axis
const fontSize = 12
const tickSize = 5
const axisHeight = fontSize + tickSize + 4
const barColor = '#555'
const arrowLength = 15 // for the sort order in a label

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
export function getBarScale(values: number[]) {
	const min = Math.min(0, ...values)
	const max = Math.max(0, ...values)
	return scaleLinear()
		.domain(min == max ? [0, 1] : [min, max])
		.nice(4)
		.range([0, barWidth])
}

function drawColumn(column: LoadedColumn, rows: SampleRow[], layout: RowLayout, g, tk) {
	switch (column.content.kind) {
		case 'bars':
			return drawBars(column, column.content, rows, layout, g, tk)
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
	const shown = rows.flatMap(r => values.get(r.sampleId) ?? [])
	const scale = getBarScale(shown)
	const marks: Mark[] = []
	for (const [row, { sampleId }] of rows.entries()) {
		const v = values.get(sampleId)
		if (v === undefined) continue
		const x = scale(Math.min(0, v))
		marks.push({ row, x, width: scale(Math.max(0, v)) - x, color: barColor })
	}
	drawMarks(marks, rows.length, barWidth, layout, g)

	const [min, max] = scale.domain()
	axisstyle({
		axis: g
			.append('g')
			.attr('transform', 'translate(0,-2)')
			.call(axisTop(scale).tickValues([min, max]).tickSize(tickSize)),
		fontsize: fontSize,
		showline: true
	})
	const label = addLabel(column, g, tk)
		.attr('x', barWidth / 2)
		.attr('y', -axisHeight)
		.attr('text-anchor', 'middle')
	setLabelText(label, column, barWidth + columnGap, { ascending: '▲', descending: '▼' })

	addCover(column, rows, barWidth, layout, g, tk, id => {
		const v = values.get(id)
		if (v !== undefined) return `${roundValueAuto(v)} ${unit && !column.label.includes(unit) ? unit : ''}`.trim()
	})
	return { width: barWidth, headerHeight: axisHeight + fontSize + 2 }
}

function drawCells(
	column: LoadedColumn,
	{ values }: Extract<ColumnContent, { kind: 'cells' }>,
	rows: SampleRow[],
	layout: RowLayout,
	g,
	tk
) {
	const marks: Mark[] = []
	for (const [row, { sampleId }] of rows.entries()) {
		const v = values.get(sampleId)
		if (v) marks.push({ row, x: 0, width: cellWidth, color: v.color })
	}
	drawMarks(marks, rows.length, cellWidth, layout, g)

	const label = addLabel(column, g, tk)
		.attr('transform', `translate(${cellWidth / 2},-4) rotate(-90)`)
		.attr('dominant-baseline', 'central')
	// the label is rotated, and these point up and down
	setLabelText(label, column, maxCellLabelLength, { ascending: '▶', descending: '◀' })
	const length = label.node().getComputedTextLength()

	addCover(column, rows, cellWidth, layout, g, tk, id => values.get(id)?.label)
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

function drawMarks(marks: Mark[], rowCount: number, width: number, layout: RowLayout, g) {
	if (layout.kind == 'svg') drawSvgMarks(marks, layout, g)
	else drawCanvasMarks(marks, rowCount, width, layout, g)
}

function drawSvgMarks(marks: Mark[], { pitch, gap }: RowLayout, g) {
	g.append('g')
		.selectAll('rect')
		.data(marks)
		.enter()
		.append('rect')
		.attr('data-testid', testIdPrefix + 'samplecolumn-mark')
		.attr('x', d => d.x)
		.attr('y', d => d.row * pitch)
		.attr('width', d => d.width)
		.attr('height', pitch - gap)
		.attr('fill', d => d.color)
}

function drawCanvasMarks(marks: Mark[], rowCount: number, width: number, { pitch, gap }: RowLayout, g) {
	const height = Math.ceil(rowCount * pitch)
	const ratio = Math.max(1, window.devicePixelRatio)
	const canvas = document.createElement('canvas')
	canvas.width = width * ratio
	canvas.height = height * ratio
	const ctx = canvas.getContext('2d')!
	for (const { row, x, width, color } of marks) {
		// from and to a full pixel, for the color of a small row to not fade
		const y1 = Math.floor(row * pitch * ratio)
		const y2 = Math.ceil(((row + 1) * pitch - gap) * ratio)
		ctx.fillStyle = color
		ctx.fillRect(x * ratio, y1, width * ratio, y2 - y1)
	}
	g.append('image')
		.attr('data-testid', testIdPrefix + 'samplecolumn-image')
		.attr('width', width)
		.attr('height', height)
		.attr('xlink:href', canvas.toDataURL())
}

/* one cover over all rows, to hover over svg and canvas alike. getText: by sample id, undefined for no value */
function addCover(
	column: LoadedColumn,
	rows: SampleRow[],
	width: number,
	{ pitch }: RowLayout,
	g,
	tk,
	getText: (sampleId: string) => string | undefined
) {
	g.append('rect')
		.attr('data-testid', testIdPrefix + 'samplecolumn-cover')
		.attr('width', width)
		.attr('height', rows.length * pitch)
		.attr('fill-opacity', 0)
		.on('mousemove', event => {
			const row = rows[Math.floor(pointer(event)[1] / pitch)]
			if (!row) return
			tk.hovertip.clear().show(event.clientX, event.clientY)
			const table = table2col({ holder: tk.hovertip.d })
			table.addRow(tk.mds.termdbConfig.lollipop?.sample || 'Sample', row.sampleName)
			table.addRow(column.label, getText(row.sampleId) ?? 'No value')
		})
		.on('mouseout', () => tk.hovertip.hide())
}
