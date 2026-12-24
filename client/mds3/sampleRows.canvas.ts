import { getItemColor, getBarY, rowColor } from './sampleRows.shapes'
import { testIdPrefix } from './skewer.render.shapes'
import type { RowItem, SampleRow } from './sampleRows.data'
import type { RowLayout } from './sampleRows'

/*
draw rows into one image, without interactivity. rows can be less than 1px high

********************** EXPORTED
drawCanvasRows()
*/

const minMarkPitch = 4 // at smaller rows, circles and crosses are drawn as squares
const squareWidth = 4 // extends into the rows next to it, to be visible

export function drawCanvasRows(rows: SampleRow[], layout: RowLayout, g, tk, block) {
	const height = Math.ceil(rows.length * layout.pitch)
	const ratio = Math.max(1, window.devicePixelRatio)
	const canvas = document.createElement('canvas')
	canvas.width = block.width * ratio
	canvas.height = height * ratio
	const ctx = canvas.getContext('2d')!
	ctx.scale(ratio, ratio)

	ctx.fillStyle = rowColor
	for (let i = 0; i < rows.length; i++) ctx.fillRect(0, i * layout.pitch, block.width, layout.pitch - layout.gap)

	// draw one shape in all rows before the next shape, since the marks of a small row extend into the rows next to it
	for (const shape of ['bar', 'circle', 'cross'] as RowItem['shape'][]) {
		for (const [i, row] of rows.entries()) {
			for (const item of row.items) {
				if (item.shape == shape) drawItem(ctx, item, row, i * layout.pitch, layout, tk, block)
			}
		}
	}

	g.append('image')
		.attr('width', block.width)
		.attr('height', height)
		.attr('xlink:href', canvas.toDataURL())
		.attr('data-testid', testIdPrefix + 'samplerows-image')
}

/* y: top of the row */
function drawItem(
	ctx: CanvasRenderingContext2D,
	item: RowItem,
	row: SampleRow,
	y: number,
	layout: RowLayout,
	tk,
	block
) {
	const h = layout.pitch - layout.gap
	const color = getItemColor(item.m, tk)
	ctx.fillStyle = color
	ctx.strokeStyle = color
	if (item.shape == 'bar') {
		const x1 = Math.max(0, item.x1),
			x2 = Math.min(item.x2, block.width)
		const bar = getBarY(item.lane, row.laneCount, h)
		ctx.fillRect(x1, y + bar.y, Math.max(1, x2 - x1), Math.max(1, bar.height))
		return
	}
	if (layout.pitch < minMarkPitch) {
		ctx.fillRect(item.x - squareWidth / 2, y + (h - squareWidth) / 2, squareWidth, squareWidth)
		return
	}
	const cy = y + h / 2
	ctx.beginPath()
	if (item.shape == 'circle') {
		ctx.lineWidth = 1
		ctx.arc(item.x, cy, h / 2, 0, Math.PI * 2)
		ctx.stroke()
		return
	}
	const r = Math.max(2, h / 2 - 0.5)
	ctx.moveTo(item.x - r, cy - r)
	ctx.lineTo(item.x + r, cy + r)
	ctx.moveTo(item.x - r, cy + r)
	ctx.lineTo(item.x + r, cy - r)
	ctx.strokeStyle = 'white'
	ctx.lineWidth = 3.5
	ctx.stroke()
	ctx.strokeStyle = color
	ctx.lineWidth = 1.5
	ctx.stroke()
}
