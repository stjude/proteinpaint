import { axisstyle, Menu } from '#dom'
import { axisTop } from 'd3-axis'
import { scaleLinear, type ScaleLinear } from 'd3-scale'
import { getNormalRoot } from '#filter'
import type { SampleTermGridCell, SampleTermGridData } from '#types'
import type { Sample, SampleTool, ToolContext } from './sampleView.tiles.ts'

/*********************************************************************
 * sampleView term grids
 *
 * One tile per grid of numeric dictionary terms of the dataset (ds.cohort.termdb.sampleView.termGrids[], by name
 * as termdbConfig.sampleView.termGrids), titled by the name of the grid: the values of a sample of the terms, as a
 * heatmap of the rows and columns of the grid, e.g. the level of each protein (the columns) in each cell type (the
 * rows). The values, and those of the other samples that each is compared with, are of termdb/sampleTermGrid. A
 * sample with no value of any term of the grid has no tile.
 *
 * A cell is colored in one of two ways:
 * - compare: by where the value is among those of the other samples, from blue (lower than all) over gray (the
 *   middle, also of a value that all have) to red (higher than all). This is what stands out in the sample. The
 *   default, when there are other samples to compare with.
 * - level: by the value itself, light to dark, over the values of the grid of the sample. This is what is high or
 *   low within the sample, e.g. which cell types have a protein.
 *
 * The face is the heatmap in small. Expanded, the heatmap has the names of the rows and columns, the value of each
 * row by itself as a bar (e.g. the fraction of the cells of the cell type), and a click on a column, a row or a
 * cell lists the values of that column or row: each on the range of the other samples, with the numbers, which
 * are thus not only read from a color or a tooltip.
 *
 * The name of a column or of a row is a button, for the keyboard too: Tab moves to it, and Enter or the space bar
 * lists its values. The cells are not: each value is in the list of its column and in that of its row.
 *********************************************************************/

/** how the cells are colored, see above */
export type ColorMode = 'compare' | 'level'

/** the column or the row whose values are listed under the heatmap */
export type Selection = { kind: 'column'; index: number } | { kind: 'row'; index: number }

/** a value of the selected column or row */
export type DetailItem = {
	/** of the row of a value of the selected column, or of the column of a value of the selected row */
	name: string
	/** null: the sample has no value */
	cell: SampleTermGridCell | null
}

type ViewState = { mode: ColorMode; selection?: Selection }

const TESTID = 'sjpp-sampleview-termgrid'
const MUTED_COLOR = '#6b7280'
const TEXT_COLOR = '#374151'
/** of a cell without a color: no value, or in the compare mode, no other samples to compare with */
const EMPTY_STROKE = '#e5e7eb'
/** the ends and the middle of the colors of the compare mode: a neutral middle between two opposite hues */
const LOW_COLOR = '#1b64be'
const MID_COLOR = '#efefef'
const HIGH_COLOR = '#d43d3e'
/** the colors of the level mode: one hue, light to dark */
const LEVEL_COLORS = ['#e3effd', '#338ced', '#0e3d7e']
/** of the range of the other samples in the list of a column or row, and of the bar of a row */
const RANGE_COLOR = '#d1d5db'
const BAR_COLOR = '#9ca3af'

/** width of the face of a card */
const FACE_W = 226
/** most height of the heatmap of the face */
const FACE_H = 132
/** of the expanded heatmap: the side of a cell, and the gap between two cells */
const CELL = 16
const GAP = 2
const FONT_SIZE = 12
/** an estimate of the width of a character of a label, to leave room for the labels */
const CHAR_W = 6.6
/** of the expanded heatmap: the bar of the value of a row, and the number beside it */
const ROW_BAR_W = 56
const ROW_VALUE_W = 50
/** of the list of a column or row: the width of the range of the values */
const TRACK_W = 240
const TRACK_H = 16
const AXIS_FONT_SIZE = 10

/** attribute of a part of the expanded drawing that can have the focus, by which the part that replaces it is
 * found when the drawing is drawn again */
const FOCUS_KEY = 'data-focus-key'

/** what is shown of a drawing, kept when its tile is closed and opened again */
const viewStates = new WeakMap<object, ViewState>()
/** the tooltip of a drawing */
const tips = new WeakMap<object, Menu>()

/** the tile of a grid of the dataset */
export function getTermGridTool(grid: { name: string }): SampleTool<SampleTermGridData> {
	return {
		key: 'termGrid:' + grid.name,
		title: grid.name,
		scope: 'sample',
		load: ([sample], ctx) => fetchGrid(grid.name, sample, ctx),
		renderFace: (face, data) => renderFace(face, data),
		renderExpanded: (holder, data, _samples, ctx) => renderExpanded(holder, data, ctx)
	}
}

/** the values of a sample of a grid; null when the sample has no value of any of its terms */
async function fetchGrid(name: string, sample: Sample, ctx: ToolContext): Promise<SampleTermGridData | null> {
	const vocabApi = ctx.app.vocabApi
	const headers = await vocabApi.mayGetAuthHeaders('termdb')
	const body = {
		genome: ctx.vocab.genome,
		dslabel: ctx.vocab.dslabel,
		grid: name,
		sampleId: sample.sampleId,
		filter: getNormalRoot(ctx.filter)
	}
	const r = await vocabApi.dofetch3('termdb/sampleTermGrid', { headers, body }, vocabApi.opts.fetchOpts)
	if (r?.status == 404) return null
	if (r?.error) throw r.error
	return r as SampleTermGridData
}

/** the face of the tile: the heatmap in small, and what its colors are */
export function renderFace(face: any, data: SampleTermGridData) {
	const mode = getDefaultMode(data)
	const getColor = getCellColor(data, mode)
	const div = face.append('div').attr('data-testid', `${TESTID}-face`).style('padding', '6px 2px 0')
	const nrows = data.rows.length
	const ncols = data.columns.length
	// a gap between the cells only when they are wide enough to keep most of their width
	const w = Math.max(1, Math.min(12, Math.floor(FACE_W / ncols)))
	const h = Math.max(1, Math.min(12, Math.floor(FACE_H / nrows)))
	const gap = Math.min(w, h) >= 4 ? 1 : 0
	const svg = div
		.append('svg')
		.attr('width', ncols * w)
		.attr('height', nrows * h)
		.style('display', 'block')
	for (const [i, row] of data.cells.entries()) {
		for (const [j, cell] of row.entries()) {
			const color = cell && getColor(cell)
			const rect = svg
				.append('rect')
				.attr('data-testid', `${TESTID}-cell`)
				.attr('x', j * w)
				.attr('y', i * h)
				.attr('width', w - gap)
				.attr('height', h - gap)
				.attr('fill', color || '#fff')
			if (!color) rect.attr('stroke', EMPTY_STROKE).attr('stroke-width', 0.5)
			rect.append('title').text(getCellTitle(data, i, j))
		}
	}
	div
		.append('div')
		.attr('data-testid', `${TESTID}-caption`)
		.style('margin-top', '6px')
		.style('font-size', '.8em')
		.style('color', MUTED_COLOR)
		.text(getFaceCaption(data, mode))
	renderLegend(div.append('div').style('margin-top', '4px'), data, mode, FACE_W - 20, true)
}

/** the expanded tile: how to color the cells, the heatmap, and the values of the selected column or row */
export function renderExpanded(holder: any, data: SampleTermGridData, ctx: Pick<ToolContext, 'onDestroy'>) {
	let state = viewStates.get(data)
	if (!state) {
		state = { mode: getDefaultMode(data) }
		viewStates.set(data, state)
	}
	let tip = tips.get(data)
	if (!tip) {
		tip = new Menu({ padding: '8px' })
		tips.set(data, tip)
		const menu = tip
		ctx.onDestroy(() => menu.destroy())
	}
	const div = holder
		.append('div')
		.attr('data-testid', `${TESTID}-expanded`)
		.style('padding', '5px')
		.style('font-size', '.9em')
		.style('color', TEXT_COLOR)
		// a grid of many columns is wider than a narrow window
		.style('overflow-x', 'auto')
	const draw = () => {
		// what has the focus is drawn again: the focus goes to what replaces it, for one who uses the keyboard
		const focused = getFocusKey(div.node())
		div.selectAll('*').remove()
		const view = state!
		renderControls(div, data, view, draw)
		renderHeatmap(div, data, view, tip!, draw)
		renderDetail(div, data, view)
		if (focused) div.select(`[${FOCUS_KEY}="${focused}"]`).node()?.focus()
	}
	draw()
}

/** the key (FOCUS_KEY) of the part of a drawing that has the focus; null when none has */
function getFocusKey(node: Element): string | null {
	const active = document.activeElement
	return active && node.contains(active) ? active.getAttribute(FOCUS_KEY) : null
}

/** the mode a drawing opens in: compare, unless no value of the sample has other samples to compare with */
export function getDefaultMode(data: SampleTermGridData): ColorMode {
	return data.cells.some(row => row.some(cell => cell?.reference)) ? 'compare' : 'level'
}

/** the color of a cell with a value, by mode; null for a value that has no color: one without other samples, in
 * the compare mode */
export function getCellColor(data: SampleTermGridData, mode: ColorMode): (cell: SampleTermGridCell) => string | null {
	if (mode == 'compare') {
		const scale = scaleLinear<string>().domain([0, 50, 100]).range([LOW_COLOR, MID_COLOR, HIGH_COLOR]).clamp(true)
		return cell => (cell.reference ? scale(cell.reference.percentile) : null)
	}
	const [min, max] = getLevelDomain(data)
	const scale = scaleLinear<string>()
		.domain([min, (min + max) / 2, max])
		.range(LEVEL_COLORS)
		.clamp(true)
	return cell => scale(cell.value)
}

/** the range of the colors of the level mode: from 0, or the least value when it is negative, to the greatest
 * value of a cell of the sample */
export function getLevelDomain(data: SampleTermGridData): [number, number] {
	let min = 0
	let max = -Infinity
	for (const row of data.cells) {
		for (const cell of row) {
			if (!cell) continue
			if (cell.value < min) min = cell.value
			if (cell.value > max) max = cell.value
		}
	}
	// no value, or all values the same as the least: a range of some width, so that the scale has two ends
	if (!(max > min)) max = min + 1
	return [min, max]
}

/** the values of the selected column, one per row, or of the selected row, one per column, in the order of the grid */
export function getDetailItems(data: SampleTermGridData, selection: Selection): DetailItem[] {
	if (selection.kind == 'column')
		return data.rows.map((name, i) => ({ name, cell: data.cells[i]?.[selection.index] ?? null }))
	return data.columns.map((name, j) => ({ name, cell: data.cells[selection.index]?.[j] ?? null }))
}

/** e.g. 1,234, 12.35, 0.675, 0.0553 */
export function formatValue(v: number): string {
	if (Number.isInteger(v) || Math.abs(v) >= 100) return Math.round(v).toLocaleString('en-US')
	if (Math.abs(v) >= 1) return String(Number(v.toFixed(2)))
	return String(Number(v.toPrecision(3)))
}

/** what the face shows, e.g. Cell type by marker, compared with other samples */
export function getFaceCaption(data: SampleTermGridData, mode: ColorMode): string {
	const of = mode == 'compare' ? ', compared with other samples' : data.unit ? `, ${data.unit}` : ''
	return `${data.rowLabel} by ${data.columnLabel.toLowerCase()}${of}`
}

/** how the value of a cell compares, e.g. Higher than 58% of 957 other samples */
export function getCompareText(cell: SampleTermGridCell): string {
	if (!cell.reference) return 'Too few other samples with a value to compare with'
	return `Higher than ${getHigherThanText(cell)}`
}

/** the other samples with a lower value than a cell, e.g. 58% of 957 other samples; '' without other samples.
 * Those with the same value are not counted: a value that all others have is higher than 0% of them */
export function getHigherThanText(cell: SampleTermGridCell): string {
	const r = cell.reference
	if (!r) return ''
	return `${Math.round(r.lower)}% of ${r.n.toLocaleString()} other samples`
}

/** the values of the other samples, e.g. median 0.61, 5th to 95th percentile 0.21 to 1.27 */
export function getRangeText(cell: SampleTermGridCell): string {
	const r = cell.reference
	if (!r) return ''
	return `median ${formatValue(r.median)}, 5th to 95th percentile ${formatValue(r.p05)} to ${formatValue(r.p95)}`
}

/** the browser tooltip of a cell of the face, e.g. CD8 T cells, PD-1: 0.675. Higher than 58% of 957 other samples */
function getCellTitle(data: SampleTermGridData, i: number, j: number): string {
	const cell = data.cells[i][j]
	const name = `${data.rows[i]}, ${data.columns[j]}`
	if (!cell) return `${name}: no value`
	return `${name}: ${formatValue(cell.value)}${cell.reference ? '. ' + getCompareText(cell) : ''}`
}

/** the choice of the mode, when a value of the sample has other samples to compare with, and the legend of the
 * colors of the mode */
function renderControls(div: any, data: SampleTermGridData, state: ViewState, draw: () => void) {
	const row = div
		.append('div')
		.style('display', 'flex')
		.style('flex-wrap', 'wrap')
		.style('align-items', 'center')
		.style('gap', '6px 24px')
		.style('margin-bottom', '10px')
	if (getDefaultMode(data) == 'compare') {
		const modes = row.append('div').attr('data-testid', `${TESTID}-modes`)
		modes.append('span').style('color', MUTED_COLOR).style('margin-right', '8px').text('Color by')
		const labels: [ColorMode, string][] = [
			['compare', 'Comparison with other samples'],
			['level', data.unit ? `Level (${data.unit})` : 'Level']
		]
		// one group of radio buttons per drawing
		const name = `${TESTID}-mode-${Math.random().toString(36).slice(2)}`
		for (const [mode, text] of labels) {
			const label = modes.append('label').style('margin-right', '12px').style('cursor', 'pointer')
			label
				.append('input')
				.attr('type', 'radio')
				.attr('name', name)
				.attr('value', mode)
				.attr(FOCUS_KEY, `mode:${mode}`)
				.property('checked', state.mode == mode)
				.style('margin-right', '4px')
				.on('change', () => {
					state.mode = mode
					draw()
				})
			label.append('span').text(text)
		}
	}
	renderLegend(row.append('div'), data, state.mode, 180)
}

/** the legend of the colors of a mode: the range of the colors between the labels of its two ends. short: on the
 * face, whose caption tells what the colors are of */
function renderLegend(holder: any, data: SampleTermGridData, mode: ColorMode, width: number, short = false) {
	const [low, high] =
		mode == 'compare'
			? ['Lower', short ? 'Higher' : 'Higher than other samples']
			: getLevelDomain(data).map((v, i) => formatValue(v) + (i && data.unit && !short ? ' ' + data.unit : ''))
	const colors = mode == 'compare' ? [LOW_COLOR, MID_COLOR, HIGH_COLOR] : LEVEL_COLORS
	const div = holder
		.attr('data-testid', `${TESTID}-legend`)
		.style('display', 'flex')
		.style('align-items', 'center')
		.style('gap', '6px')
		.style('font-size', '.8em')
		.style('color', MUTED_COLOR)
		.style('white-space', 'nowrap')
	div.append('span').text(low)
	div
		.append('span')
		.attr('data-testid', `${TESTID}-legend-colors`)
		.style('flex', 'none')
		.style('display', 'inline-block')
		.style('width', `${Math.max(40, width - CHAR_W * (low.length + high.length))}px`)
		.style('height', '8px')
		.style('border-radius', '4px')
		.style('background', `linear-gradient(to right, ${colors.join(', ')})`)
	div.append('span').text(high)
}

/** the heatmap: a row per row of the grid, with its name and the bar of its own value, under the names of the columns */
function renderHeatmap(div: any, data: SampleTermGridData, state: ViewState, tip: Menu, draw: () => void) {
	const getColor = getCellColor(data, state.mode)
	const pitch = CELL + GAP
	const hasRowValues = data.rowCells.some(c => c)
	const nameW = Math.ceil(Math.max(...data.rows.map(n => n.length), data.rowLabel.length) * CHAR_W) + 8
	const rowValueW = hasRowValues ? ROW_BAR_W + ROW_VALUE_W + 14 : 0
	const x0 = nameW + rowValueW + 8
	const y0 = Math.ceil(Math.max(...data.columns.map(n => n.length)) * CHAR_W) + 10
	const select = (selection: Selection) => {
		const s = state.selection
		// a click on what is selected takes the selection back
		state.selection = s?.kind == selection.kind && s.index == selection.index ? undefined : selection
		tip.hide()
		draw()
	}
	const isSelected = (kind: Selection['kind'], index: number) =>
		state.selection?.kind == kind && state.selection.index == index

	const svg = div
		.append('svg')
		.attr('data-testid', `${TESTID}-heatmap`)
		.attr('width', x0 + data.columns.length * pitch + 4)
		.attr('height', y0 + data.rows.length * pitch + 4)
		.style('display', 'block')
		.style('font-size', `${FONT_SIZE}px`)

	// what the rows and their bars are, above them
	const header = svg
		.append('g')
		.attr('fill', MUTED_COLOR)
		.style('font-size', `${AXIS_FONT_SIZE + 1}px`)
	header
		.append('text')
		.attr('x', nameW)
		.attr('y', y0 - 6)
		.attr('text-anchor', 'end')
		.text(data.rowLabel)
	if (hasRowValues && data.rowValueLabel)
		header
			.append('text')
			.attr('x', nameW + 10)
			.attr('y', y0 - 6)
			.text(data.rowValueLabel)

	for (const [j, name] of data.columns.entries()) {
		const x = x0 + j * pitch + CELL / 2
		const label = svg
			.append('text')
			.attr('data-testid', `${TESTID}-column`)
			.attr('transform', `translate(${x + FONT_SIZE / 3},${y0 - 6}) rotate(-90)`)
			.attr('fill', TEXT_COLOR)
			.text(name)
		setSelectable(label, { kind: 'column', index: j }, name, data.columnLabel, isSelected('column', j), select)
	}

	const rowBar = getRowBarScale(data)
	const hasNegativeRowValue = rowBar.domain()[0] < 0
	for (const [i, name] of data.rows.entries()) {
		const y = y0 + i * pitch
		const label = svg
			.append('text')
			.attr('data-testid', `${TESTID}-row`)
			.attr('x', nameW)
			.attr('y', y + CELL / 2)
			.attr('dominant-baseline', 'central')
			.attr('text-anchor', 'end')
			.attr('fill', TEXT_COLOR)
			.text(name)
		setSelectable(label, { kind: 'row', index: i }, name, data.rowLabel, isSelected('row', i), select)

		const rowCell = data.rowCells[i]
		if (rowCell) {
			const g = svg
				.append('g')
				.attr('data-testid', `${TESTID}-rowvalue`)
				.attr('transform', `translate(${nameW + 10},${y})`)
			const bar = getRowBar(rowBar, rowCell.value)
			g.append('rect')
				.attr('data-testid', `${TESTID}-rowbar`)
				.attr('x', bar.x)
				.attr('y', 3)
				.attr('width', bar.width)
				.attr('height', CELL - 6)
				.attr('rx', 2)
				.attr('fill', BAR_COLOR)
			// where 0 is, when a bar may be to its left
			if (hasNegativeRowValue)
				g.append('line')
					.attr('data-testid', `${TESTID}-rowzero`)
					.attr('x1', rowBar(0))
					.attr('x2', rowBar(0))
					.attr('y1', 0)
					.attr('y2', CELL)
					.attr('stroke', MUTED_COLOR)
			g.append('text')
				.attr('x', ROW_BAR_W + 6)
				.attr('y', CELL / 2)
				.attr('dominant-baseline', 'central')
				.attr('fill', TEXT_COLOR)
				.text(formatValue(rowCell.value))
			// the bar and its number together are under the mouse
			g.append('rect')
				.attr('width', ROW_BAR_W + ROW_VALUE_W)
				.attr('height', CELL)
				.attr('fill', 'transparent')
				.on('mouseover', event => showTip(tip, event, rowCell, [[data.rowLabel, name]], data.rowValueLabel))
				.on('mouseout', () => tip.hide())
		}

		for (const [j, cell] of data.cells[i].entries()) {
			const color = cell && getColor(cell)
			const rect = svg
				.append('rect')
				.attr('data-testid', `${TESTID}-cell`)
				.attr('x', x0 + j * pitch)
				.attr('y', y)
				.attr('width', CELL)
				.attr('height', CELL)
				.attr('rx', 2)
				.attr('fill', color || '#fff')
				.style('cursor', 'pointer')
				.on('mouseover', event =>
					showTip(
						tip,
						event,
						cell,
						[
							[data.rowLabel, name],
							[data.columnLabel, data.columns[j]]
						],
						data.unit
					)
				)
				.on('mouseout', () => tip.hide())
				.on('click', () => select({ kind: 'column', index: j }))
			if (!color) rect.attr('stroke', EMPTY_STROKE)
		}
	}

	// the selected column or row is outlined, in the middle of the gaps around its cells
	const s = state.selection
	if (s) {
		const [width, height] = [data.columns.length * pitch - GAP, data.rows.length * pitch - GAP]
		svg
			.append('rect')
			.attr('data-testid', `${TESTID}-selected`)
			.attr('x', (s.kind == 'column' ? x0 + s.index * pitch : x0) - GAP / 2)
			.attr('y', (s.kind == 'column' ? y0 : y0 + s.index * pitch) - GAP / 2)
			.attr('width', (s.kind == 'column' ? CELL : width) + GAP)
			.attr('height', (s.kind == 'column' ? height : CELL) + GAP)
			.attr('rx', 3)
			.attr('fill', 'none')
			.attr('stroke', TEXT_COLOR)
			.attr('stroke-width', 1.5)
			.style('pointer-events', 'none')
	}
}

/** makes the name of a column or of a row a button that lists its values: by a click, and for the keyboard, by
 * Enter or the space bar when it has the focus. label: what the column or the row is, e.g. Marker */
function setSelectable(
	text: any,
	selection: Selection,
	name: string,
	label: string,
	selected: boolean,
	select: (selection: Selection) => void
) {
	text
		.attr('role', 'button')
		.attr('tabindex', 0)
		.attr('aria-pressed', String(selected))
		.attr('aria-label', `${label} ${name}, list its values`)
		.attr(FOCUS_KEY, `${selection.kind}:${selection.index}`)
		.attr('font-weight', selected ? 'bold' : null)
		.style('cursor', 'pointer')
		.on('click', () => select(selection))
		.on('keydown', (event: KeyboardEvent) => {
			if (!isActivationKey(event)) return
			// the space bar would scroll the page
			event.preventDefault()
			select(selection)
		})
		// the release of the key ends here: a holder of the drawing may turn that of Enter into a click on what has
		// the focus (src/app.observer.js), which would take the selection back
		.on('keyup', (event: KeyboardEvent) => {
			if (isActivationKey(event)) event.stopPropagation()
		})
		.append('title')
		.text(`Click for the values of ${name}`)
}

/** Enter or the space bar, which press a button */
function isActivationKey(event: KeyboardEvent): boolean {
	return event.key == 'Enter' || event.key == ' '
}

/** the scale of the bars of the values of the rows: over 0 and the values, so that a bar is from 0 to its value,
 * to the left for a negative one */
export function getRowBarScale(data: SampleTermGridData): ScaleLinear<number, number> {
	const values = data.rowCells.flatMap(c => (c ? [c.value] : []))
	const [min, max] = [Math.min(0, ...values), Math.max(0, ...values)]
	return scaleLinear()
		.domain([min, max > min ? max : min + 1])
		.range([0, ROW_BAR_W])
}

/** where the bar of a value of a row is: from 0 to the value, at least 1 wide so that a value of 0 shows */
export function getRowBar(scale: ScaleLinear<number, number>, value: number): { x: number; width: number } {
	const zero = scale(0)
	const width = Math.max(1, Math.abs(scale(value) - zero))
	return { x: value < 0 ? zero - width : zero, width }
}

/** the tooltip of a value: the value first, then what it is of (the names, each with its label), then how it
 * compares with the other samples. cell: null when the sample has no value */
function showTip(
	tip: Menu,
	event: MouseEvent,
	cell: SampleTermGridCell | null,
	names: [string, string][],
	unit?: string
) {
	tip.clear()
	const div = tip.d.append('div').attr('data-testid', `${TESTID}-tip`).style('font-size', '.9em')
	const value = div.append('div').style('margin-bottom', '4px')
	if (cell) {
		value.append('span').style('font-weight', 'bold').text(formatValue(cell.value))
		if (unit)
			value
				.append('span')
				.style('color', MUTED_COLOR)
				.text(' ' + unit)
	} else {
		value.style('color', MUTED_COLOR).text('No value in this sample')
	}
	for (const [label, name] of names) {
		const line = div.append('div')
		line.append('span').style('color', MUTED_COLOR).text(`${label}: `)
		line.append('span').text(name)
	}
	if (cell) {
		div.append('div').style('margin-top', '4px').text(getCompareText(cell))
		if (cell.reference)
			div
				.append('div')
				.style('color', MUTED_COLOR)
				.text(`Other samples: ${getRangeText(cell)}`)
	}
	tip.show(event.clientX, event.clientY)
}

/** the values of the selected column or row: a table of one line per value, on the range of the other samples
 * and as numbers; without a selection, how to make one */
function renderDetail(div: any, data: SampleTermGridData, state: ViewState) {
	const holder = div.append('div').attr('data-testid', `${TESTID}-detail`).style('margin-top', '14px')
	const s = state.selection
	if (!s) {
		holder
			.style('color', MUTED_COLOR)
			.text(
				`Select a ${data.columnLabel.toLowerCase()} or a ${data.rowLabel.toLowerCase()} to list its values in this sample.`
			)
		return
	}
	const items = getDetailItems(data, s)
	const [name, by] =
		s.kind == 'column' ? [data.columns[s.index], data.rowLabel] : [data.rows[s.index], data.columnLabel]
	holder
		.append('div')
		.attr('data-testid', `${TESTID}-detail-title`)
		.style('font-weight', 'bold')
		.style('margin-bottom', '6px')
		.text(`${name}${data.unit ? ', ' + data.unit : ''}, by ${by.toLowerCase()}`)

	const scale = getTrackScale(items)
	const table = holder.append('table').style('border-collapse', 'collapse')
	const head = table.append('tr').style('color', MUTED_COLOR).style('font-size', '.85em')
	const th = () => head.append('td').style('padding', '0 14px 2px 0').style('vertical-align', 'bottom')
	th().text(by)
	appendAxis(th(), scale)
	th().style('text-align', 'right').text('This sample')
	th().text('Higher than')
	th().text('Other samples')

	for (const item of items) {
		const tr = table.append('tr').attr('data-testid', `${TESTID}-detail-row`)
		const td = () => tr.append('td').style('padding', '1px 14px 1px 0').style('white-space', 'nowrap')
		const cell = item.cell
		td()
			.attr('data-testid', `${TESTID}-detail-name`)
			.style('color', cell ? TEXT_COLOR : MUTED_COLOR)
			.text(item.name)
		appendTrack(td(), cell, scale)
		td()
			.attr('data-testid', `${TESTID}-detail-value`)
			.style('text-align', 'right')
			.style('color', cell ? TEXT_COLOR : MUTED_COLOR)
			.text(cell ? formatValue(cell.value) : 'No value')
		td()
			.attr('data-testid', `${TESTID}-detail-compare`)
			.text(cell ? getHigherThanText(cell) || 'Too few other samples' : '')
		td()
			.attr('data-testid', `${TESTID}-detail-range`)
			.style('color', MUTED_COLOR)
			.text(cell ? getRangeText(cell) : '')
	}

	// what the marks of a line are
	const key = holder
		.append('div')
		.attr('data-testid', `${TESTID}-detail-key`)
		.style('display', 'flex')
		.style('align-items', 'center')
		.style('gap', '6px')
		.style('margin-top', '6px')
		.style('font-size', '.85em')
		.style('color', MUTED_COLOR)
	const mark = (width: number, height: number, color: string, radius: string) =>
		key
			.append('span')
			.style('display', 'inline-block')
			.style('flex', 'none')
			.style('width', `${width}px`)
			.style('height', `${height}px`)
			.style('border-radius', radius)
			.style('background', color)
	mark(9, 9, TEXT_COLOR, '50%')
	key.append('span').style('margin-right', '10px').text('this sample')
	mark(22, 8, RANGE_COLOR, '4px')
	key.append('span').style('margin-right', '10px').text('5th to 95th percentile of the other samples')
	mark(2, 12, MUTED_COLOR, '0')
	key.append('span').text('their median')
}

/** the scale of the lines of a list: from 0, or the least value when it is negative, over the values of the
 * sample and the ranges of the other samples */
export function getTrackScale(items: DetailItem[]): ScaleLinear<number, number> {
	const values = [0]
	for (const { cell } of items) {
		if (!cell) continue
		values.push(cell.value)
		if (cell.reference) values.push(cell.reference.p05, cell.reference.p95)
	}
	const [min, max] = [Math.min(...values), Math.max(...values)]
	return scaleLinear()
		.domain([min, max > min ? max : min + 1])
		.range([0, TRACK_W])
		.nice()
}

/** the axis of the lines of a list, above their column */
function appendAxis(td: any, scale: ScaleLinear<number, number>) {
	const svg = td
		.append('svg')
		.attr('data-testid', `${TESTID}-detail-axis`)
		.attr('width', TRACK_W)
		.attr('height', AXIS_FONT_SIZE + 6)
		.style('display', 'block')
		// the end labels may reach past the axis
		.style('overflow', 'visible')
	const axis = svg
		.append('g')
		.attr('transform', `translate(0,${AXIS_FONT_SIZE + 6})`)
		.call(axisTop(scale).ticks(4).tickSize(3))
	axisstyle({ axis, color: MUTED_COLOR, fontsize: AXIS_FONT_SIZE, showline: true })
}

/** the line of a value: the range of the other samples, their median, and the value of the sample over them */
function appendTrack(td: any, cell: SampleTermGridCell | null, scale: ScaleLinear<number, number>) {
	const svg = td
		.append('svg')
		.attr('data-testid', `${TESTID}-detail-track`)
		.attr('width', TRACK_W)
		.attr('height', TRACK_H)
		.style('display', 'block')
		.style('overflow', 'visible')
	if (!cell) return
	const r = cell.reference
	if (r) {
		svg
			.append('rect')
			.attr('data-testid', `${TESTID}-detail-range-bar`)
			.attr('x', scale(r.p05))
			.attr('y', TRACK_H / 2 - 4)
			.attr('width', Math.max(1, scale(r.p95) - scale(r.p05)))
			.attr('height', 8)
			.attr('rx', 4)
			.attr('fill', RANGE_COLOR)
		svg
			.append('rect')
			.attr('data-testid', `${TESTID}-detail-median`)
			.attr('x', scale(r.median) - 1)
			.attr('y', TRACK_H / 2 - 6)
			.attr('width', 2)
			.attr('height', 12)
			.attr('fill', MUTED_COLOR)
	}
	svg
		.append('circle')
		.attr('data-testid', `${TESTID}-detail-dot`)
		.attr('cx', scale(cell.value))
		.attr('cy', TRACK_H / 2)
		.attr('r', 4.5)
		.attr('fill', TEXT_COLOR)
		// a ring of the background, so that the dot stands out over the range and the median
		.attr('stroke', '#fff')
		.attr('stroke-width', 2)
}
