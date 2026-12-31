import { bisectRight } from 'd3-array'
import { dtcnv, dtitd } from '#shared/common.js'
import { setCnvColorScale } from './cnv'
import { setSkewerData } from './skewer'
import { buildSampleRows, type SampleRow, type SampleRowsData, type SampleValues } from './sampleRows.data'
import { drawSvgRows } from './sampleRows.svg'
import { drawCanvasRows } from './sampleRows.canvas'
import { testIdPrefix } from './skewer.render.shapes'
import { drawSampleColumns } from './sampleColumns.render'
import { sortRowsByColumn, type LoadedColumn } from './sampleColumns.data'
import { drawSampleGroups, type GroupSpan } from './sampleGroups.render'
import { groupRows, type LoadedDivideBy } from './sampleGroups.data'
import type { RowAssays } from './sampleGroups.mutated'

/*
tk.mode='bySample': one row per sample, with all alterations of the sample in its row. snvindel are crosses,
sv/fusion breakpoints are circles, cnv and itd are bars
in contrast, tk.mode='byDatatype' has a skewer subtrack for snvindel and sv/fusion, over a cnv subtrack

termdb/mds3 is still requested in this mode, as it supplies the legend, left labels, and details of a variant. the rows
are from termdb/matrix, see sampleRows.data.ts

columns on the right of the rows have a value per sample, such as the expression of a gene, see sampleColumns.ts
rows can be divided into groups by a term, see sampleGroups.ts

********************** EXPORTED
canShowSampleRows()
isBySample()
renderSampleRows()
clearSampleRows()
countSampleRows()
getShownVariants()
getRowSize()
placeGroups()
getRowIndex()

********************** tk.sampleRows{}
only present when the rows are showing
.data{}: SampleRowsData
.layout{}: RowLayout
.divideBy{}: LoadedDivideBy
.g, .labelg, .columnsg: holders of rows, of sample names or group labels, and of columns
.labelWidth: width of sample names or group labels, 0 when not shown
.columnsWidth: width of columns, 0 when not shown
*/

/** pitch: height from one row to the next, gap: blank space of a pitch that is between two rows
 * svg: hover over and click on an item. canvas: an image without interactivity */
export type RowSize = { kind: 'svg' | 'canvas'; pitch: number; gap: number; hasNames: boolean }

/** ys[]: top of each row. height: of all rows, and the space between groups */
export type RowLayout = RowSize & { ys: number[]; height: number }

// more items than this are drawn in canvas
export const maxSvgItems = 2000
const maxRowsHeight = 800
const maxPitch = 10
const minSvgPitch = 1 // rows of smaller height are too small to hover over
const minGapPitch = 4 // no gap between rows of smaller height, for these to fill the entire height
const minNamePitch = 7
const groupGap = 8 // between two groups

/* if the track can show this mode. dataset requirements:
- is official and has termdb, for the termdb/matrix request
- allows to show sample names
- snvindel and cnv can be queried by region. some datasets only have gene-level cnv from termdb/matrix, which has no segments
TODO support a track limited to one sample or to some sample types, once termdb/matrix can limit to these */
export function canShowSampleRows(tk): boolean {
	if (!tk.skewer || !tk.mds.label || !tk.mds.termdb) return false
	if (tk.sampleName || tk.sampleTypes) return false
	const { displaySampleIds, variant2samples, queries } = tk.mds.termdbConfig
	if (!displaySampleIds || !variant2samples) return false
	return [queries.snvindel, queries.cnv].every(q => !q || q.methods.includes('coord'))
}

export function isBySample(tk): boolean {
	return tk.mode == 'bySample' && canShowSampleRows(tk)
}

/*
data{}: from termdb/mds3
samples[]: from getSampleValues()
columns[]: from loadSampleColumns()
divideBy{}: from loadDivideBy()
rowAssays{}: for the groups
*/
export function renderSampleRows(
	data,
	samples: SampleValues[],
	columns: LoadedColumn[],
	divideBy: LoadedDivideBy,
	tk,
	block,
	rowAssays: RowAssays = { assays: [], uncountedSamples: new Set(), isIncomplete: false }
) {
	clearSampleRows(tk)
	clearDatatypeSubtracks(data, tk)

	const rowsData = buildSampleRows(samples, data.skewer || [], tk, block)
	rowsData.rows = sortRowsByColumn(rowsData.rows, columns)
	const groups = divideBy.kind == 'groups' ? groupRows(rowsData.rows, divideBy) : []
	if (groups.length) rowsData.rows = groups.flatMap(g => g.rows)
	const { rows } = rowsData
	setCnvOfRows(rows, tk)

	const size = getRowSize(
		rows.length,
		rows.reduce((n, r) => n + r.items.length, 0)
	)
	// labels of groups are in the place of sample names, which are then shown on hovering
	if (groups.length) size.hasNames = false
	const { ys, height, spans } = groups.length
		? placeGroups(
				groups.map(g => g.rows.length),
				size.pitch,
				block.labelfontsize
		  )
		: placeRows(rows.length, size.pitch)
	const layout: RowLayout = { ...size, ys, height }
	const columnsg = tk.gright.append('g')
	const { width: columnsWidth, headerHeight } = drawSampleColumns(
		rows.length ? columns : [],
		rows,
		layout,
		columnsg,
		tk
	)
	// sample names and group labels start below the track name, and rows below the headers of columns
	const top = Math.max(layout.hasNames || groups.length ? block.labelfontsize + 5 : 0, headerHeight)
	columnsg.attr('transform', `translate(0,${top})`)
	const g = tk.glider
		.append('g')
		.attr('data-testid', testIdPrefix + 'samplerows')
		.attr('transform', `translate(0,${top})`)
	const labelg = tk.gleft.append('g').attr('transform', `translate(0,${top})`)
	tk.sampleRows = { data: rowsData, layout, divideBy, g, labelg, columnsg, labelWidth: 0, columnsWidth }
	if (!rows.length) return

	if (layout.kind == 'svg') drawSvgRows(rows, layout, g, tk, block)
	else drawCanvasRows(rows, layout, g, tk, block)
	if (layout.hasNames) tk.sampleRows.labelWidth = drawSampleNames(rows, layout, labelg)
	if (divideBy.kind == 'groups') {
		tk.sampleRows.labelWidth = drawSampleGroups(groups, spans, divideBy, rowAssays, labelg, tk, block)
	}

	tk.subtk2height.sampleRows = top + height
}

export function clearSampleRows(tk) {
	tk.subtk2height.sampleRows = 0
	if (!tk.sampleRows) return
	tk.sampleRows.g.remove()
	tk.sampleRows.labelg.remove()
	tk.sampleRows.columnsg.remove()
	delete tk.sampleRows
}

/* numbers for the variants label. a variant is counted once no matter how many samples have it, same as in the other mode */
export function countSampleRows({ rows, ssmIds, dts }: SampleRowsData) {
	const shown = new Set(rows.flatMap(r => r.items.map(i => i.m.ssm_id)))
	return { totalcount: ssmIds.size, showcount: shown.size, dtset: new Set(dts) }
}

/* snvindel and sv/fusion in the rows, one per variant and with .occurrence, to list in itemtable. cnv and itd are at tk.cnv.cnvLst[] */
export function getShownVariants(tk) {
	const id2variant = new Map(tk.skewer.rawmlst.map(m => [m.ssm_id, m]))
	const shown = new Map<string, any>()
	for (const row of tk.sampleRows.data.rows as SampleRow[]) {
		for (const i of row.items) {
			if (i.shape == 'bar') continue
			const variant: any = id2variant.get(i.m.ssm_id)
			if (variant) {
				shown.set(variant.ssm_id, { ...variant, __x: i.x })
				continue
			}
			// the server limits the number of rawmlst[] and the variant is missing there. count its samples
			const occurrence = (shown.get(i.m.ssm_id)?.occurrence || 0) + 1
			shown.set(i.m.ssm_id, { ...i.m, __x: i.x, occurrence })
		}
	}
	return [...shown.values()]
}

export function getRowSize(rowCount: number, itemCount: number): RowSize {
	const pitch = Math.min(maxPitch, maxRowsHeight / rowCount)
	const kind = pitch < minSvgPitch || itemCount > maxSvgItems ? 'canvas' : 'svg'
	if (pitch < minGapPitch) return { kind, pitch, gap: 0, hasNames: false }
	const p = Math.floor(pitch)
	return { kind, pitch: p, gap: 1, hasNames: p >= minNamePitch }
}

/* rowCounts[]: number of rows of each group. a group with rows of less than minHeight, the height of its label, is in the middle
of that height, for labels to not overlap */
export function placeGroups(
	rowCounts: number[],
	pitch: number,
	minHeight: number
): { ys: number[]; height: number; spans: GroupSpan[] } {
	const ys: number[] = []
	const spans: GroupSpan[] = []
	let top = 0
	for (const count of rowCounts) {
		const height = count * pitch
		const y = top + Math.max(0, Math.round((minHeight - height) / 2))
		for (let i = 0; i < count; i++) ys.push(y + i * pitch)
		spans.push({ y, height })
		top += Math.ceil(Math.max(height, minHeight)) + groupGap
	}
	return { ys, height: Math.max(0, top - groupGap), spans }
}

/* row at a vertical position, undefined for the space between groups */
export function getRowIndex(y: number, { ys, pitch }: RowLayout): number | undefined {
	const i = bisectRight(ys, y) - 1
	return i >= 0 && y < ys[i] + pitch ? i : undefined
}

function placeRows(rowCount: number, pitch: number): { ys: number[]; height: number; spans: GroupSpan[] } {
	return { ys: Array.from({ length: rowCount }, (_, i) => i * pitch), height: Math.ceil(rowCount * pitch), spans: [] }
}

/* the subtracks of the other mode are not shown, but tk.skewer.rawmlst[] is still used by e.g. sample table and labels */
function clearDatatypeSubtracks(data, tk) {
	// lollipops are to be shown on leaving this mode, unless another mode is chosen. also removes the axis of a numeric mode
	for (const n of tk.skewer.viewModes) n.inuse = n.type == 'skewer'
	setSkewerData(data, tk)
	tk.skewer.g.selectAll('*').remove()
	tk.skewer.data = []
	tk.subtk2height.skewer = 0
	tk.cnv?.g.selectAll('*').remove()
	tk.subtk2height.cnv = 0
}

/* set the same attributes of tk.cnv{} as may_render_cnv(), for legend and tables. the rows always have the segments, also when
termdb/mds3 returned cnv density for too many segments */
function setCnvOfRows(rows: SampleRow[], tk) {
	if (!tk.cnv) return
	delete tk.cnv.cnvInDensity
	delete tk.cnv.cnvMsg
	tk.cnv.cnvLst = []
	let max = 0
	for (const { sampleName, items } of rows) {
		for (const { m } of items) {
			if (m.dt != dtcnv && m.dt != dtitd) continue
			tk.cnv.cnvLst.push({ ...m, samples: [{ sample_id: sampleName }], occurrence: 1 })
			if (Number.isFinite(m.value)) max = Math.max(max, Math.abs(m.value))
		}
	}
	setCnvColorScale(tk, Math.min(tk.cnv.absoluteValueRenderMax, max))
}

/* returns the width of the names */
function drawSampleNames(rows: SampleRow[], layout: RowLayout, labelg): number {
	labelg
		.selectAll('text')
		.data(rows)
		.enter()
		.append('text')
		.text(r => r.sampleName)
		.attr('data-testid', testIdPrefix + 'samplerow-name')
		.attr('x', -5)
		.attr('y', (_, i) => layout.ys[i] + layout.pitch / 2)
		.attr('font-size', layout.pitch)
		.attr('text-anchor', 'end')
		.attr('dominant-baseline', 'central')
	return labelg.node().getBBox().width + 5
}
