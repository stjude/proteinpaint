import { axisstyle } from '#dom'
import { axisTop } from 'd3-axis'
import { scaleLinear, type ScaleLinear } from 'd3-scale'
import type { SampleTool, ToolContext } from './sampleView.tiles.ts'

/*********************************************************************
 * sampleView term collections
 *
 * One tile per term collection of the dataset (ds.cohort.termdb.termCollections[], as termdbConfig.termCollections),
 * titled by the name of the collection, of the values of a sample of the member terms of the collection: their
 * dictionary values (termdb/singleSampleData). A sample with no value of any member term has no tile.
 *
 * A numeric collection, e.g. the number of mutations attributed to each mutation signature, or the abundance of each
 * cell type: one horizontal bar per member term, in the color of the term of the collection, the greatest value on
 * top, of the same length for a value on the face and in the expanded tile. A bar starts at 0, so that of a negative
 * value points left. The face shows the top terms; expanded is a table of all of them under the axis of the bars,
 * each with its share of the sum of the values when none is negative.
 *
 * A categorical collection, e.g. whether a patient had each of a set of treatments: the member terms with the
 * category of the sample. The face lists those of a category that the collection shows (categoryKeys[].shown);
 * expanded is a table of all of them, those first.
 *
 * The expanded table also has the description of each member term with a definition (term.hashtmldetail): the first
 * entry of the description of its term info.
 *********************************************************************/

/** a member term of a collection that a sample has a value of */
type MemberRow = {
	id: string
	name: string
	/** of the term in the collection; the server gives every member term one */
	color: string
	/** the term has a definition (term.hashtmldetail), which may give its description */
	hasInfo?: boolean
}

/** a member term of a numeric collection with a value of a sample other than 0 */
export type NumericRow = MemberRow & { value: number }

export type NumericData = {
	/** the greatest value first; terms of equal value in the order of the collection */
	rows: NumericRow[]
	/** the names of the terms of value 0, in the order of the collection */
	zeros: string[]
	/** the sum of the values of rows[], which the share of a value is of; none when a value is negative */
	total?: number
}

/** a member term of a categorical collection with a category of a sample */
export type CategoricalRow = MemberRow & {
	/** the label of the category of the sample */
	label: string
	/** the category is one that the collection shows (categoryKeys[].shown) */
	shown: boolean
}

export type CategoricalData = {
	/** the terms of a shown category first; otherwise in the order of the collection */
	rows: CategoricalRow[]
}

/** how the tile of a collection of a type gets and draws the values of a sample */
type CollectionKind<T> = {
	/** null when the sample has no value of any member term */
	getData: (collection: any, byTermId: Record<string, any>) => T | null
	renderFace: (face: any, data: T) => void
	renderTable: (holder: any, data: T, descriptions: Map<string, string>) => void
}

/** rows on the face of the tile */
const FACE_ROWS = 8
/** the length of the bar of the widest range of values from 0, on the face and in the expanded tile */
const BAR_W = 110
/** of the axis of the bars of the expanded tile */
const AXIS_TICKS = 3
const AXIS_FONT_SIZE = 10
const MUTED_COLOR = '#6b7280'
const TEXT_COLOR = '#374151'
const TESTID = 'sjpp-sampleview-termcollection'

/** the descriptions of the member terms of a drawing by term id, requested on the first expand */
const descriptionRequests = new WeakMap<object, Promise<Map<string, string>>>()

/** the tile of a collection of the dataset */
export function getTermCollectionTool(collection: any): SampleTool {
	const kind = getCollectionKind(collection)
	return {
		key: 'termCollection:' + collection.name,
		title: collection.name,
		scope: 'sample',
		load: async ([sample], ctx) => {
			const byTermId = await ctx.app.vocabApi.getSingleSampleData({
				sampleId: sample.sampleId,
				term_ids: collection.termlst.map(t => t.id),
				filter: ctx.filter
			})
			if ('error' in byTermId) throw byTermId.error
			return kind.getData(collection, byTermId)
		},
		renderFace: (face, data) => kind.renderFace(face, data),
		renderExpanded: async (holder, data, _samples, ctx) =>
			kind.renderTable(holder, data, await getDescriptions(data, ctx))
	}
}

function getCollectionKind(collection: any): CollectionKind<any> {
	if (collection.type == 'numeric')
		return { getData: getNumericData, renderFace: renderNumericFace, renderTable: renderNumericTable }
	if (collection.type == 'categorical')
		return { getData: getCategoricalData, renderFace: renderCategoricalFace, renderTable: renderCategoricalTable }
	throw `unknown type "${collection.type}" of the term collection ${collection.name}`
}

/** the member terms of a numeric collection with a value of a sample, from its values by term id ({value, term}, as
 * vocabApi.getSingleSampleData() returns them), ranked by value; null when the sample has no value of any of them */
export function getNumericData(collection: any, byTermId: Record<string, any>): NumericData | null {
	const rows: NumericRow[] = []
	const zeros: string[] = []
	for (const term of collection.termlst) {
		const d = byTermId[term.id]
		if (d?.value == null) continue
		// a special value of the term, e.g. one of a sample that could not be computed, is not a number of the sample
		if (d.term.values?.[d.value]?.uncomputable) continue
		const value = Number(d.value)
		if (!Number.isFinite(value)) continue
		if (value == 0) zeros.push(term.name)
		else rows.push({ ...getMemberRow(collection, term, d), value })
	}
	if (!rows.length && !zeros.length) return null
	// a stable sort: terms of equal value stay in the order of the collection
	rows.sort((a, b) => b.value - a.value)
	const data: NumericData = { rows, zeros }
	// the share of a sum is only of values that add up: none of them below 0
	if (rows.length && rows[rows.length - 1].value > 0) data.total = rows.reduce((sum, r) => sum + r.value, 0)
	return data
}

/** the member terms of a categorical collection with a category of a sample, from its values by term id (as
 * getNumericData()), those of a shown category first; null when the sample has no category of any of them */
export function getCategoricalData(collection: any, byTermId: Record<string, any>): CategoricalData | null {
	const shownKeys = new Set(collection.categoryKeys.filter(k => k.shown).map(k => k.key))
	const rows: CategoricalRow[] = []
	for (const term of collection.termlst) {
		const d = byTermId[term.id]
		if (d?.value == null) continue
		const key = String(d.value)
		rows.push({
			...getMemberRow(collection, term, d),
			label: d.term.values?.[key]?.label || key,
			shown: shownKeys.has(key)
		})
	}
	if (!rows.length) return null
	// a stable sort: the terms stay in the order of the collection
	rows.sort((a, b) => Number(b.shown) - Number(a.shown))
	return { rows }
}

/** a member term with a value of a sample (d, of the values by term id) */
function getMemberRow(collection: any, term: any, d: any): MemberRow {
	const row: MemberRow = { id: term.id, name: term.name, color: collection.propsByTermId[term.id].color }
	if (d.term.hashtmldetail) row.hasInfo = true
	return row
}

/** the descriptions of the member terms with a definition, by term id, requested once per drawing. A term whose
 * definition fails to load, or has no description, has none: its row shows its name only */
function getDescriptions(data: { rows: MemberRow[] }, ctx: ToolContext): Promise<Map<string, string>> {
	let request = descriptionRequests.get(data)
	if (!request) {
		request = (async () => {
			const descriptions = new Map<string, string>()
			await Promise.all(
				data.rows
					.filter(r => r.hasInfo)
					.map(async r => {
						try {
							const description = getDescription(await ctx.app.vocabApi.getTermInfo(r.id))
							// a description that only repeats the name is not shown beside it
							if (description && description != r.name) descriptions.set(r.id, description)
						} catch (e) {
							console.warn(`sampleView: cannot get the definition of ${r.id}`, e)
						}
					})
			)
			return descriptions
		})()
		descriptionRequests.set(data, request)
	}
	return request
}

/** the description of a term in its term info: the value of the first entry of the description, e.g. that labeled
 * Full name of a mutation signature, or Cell type of a cell type */
export function getDescription(info: any): string | undefined {
	const value = info?.terminfo?.description?.[0]?.value
	return typeof value == 'string' && value.trim() ? value.trim() : undefined
}

/** the face of the tile of a numeric collection: bars of the terms of the greatest values */
export function renderNumericFace(face: any, data: NumericData) {
	const div = appendFace(face)
	if (!data.rows.length) {
		div.append('div').style('color', MUTED_COLOR).text('All values are 0 in this sample')
		return
	}
	const scale = getBarScale(data.rows)
	for (const row of data.rows.slice(0, FACE_ROWS)) {
		const line = appendFaceRow(div, getNumericTitle(row, data))
		appendFaceName(line, row.name)
		appendBar(line.append('div').style('flex', 'none'), row, scale)
		line
			.append('div')
			.attr('data-testid', `${TESTID}-value`)
			.style('flex', 'none')
			.style('width', '44px')
			.style('text-align', 'right')
			.style('color', TEXT_COLOR)
			.text(formatValue(row.value))
	}
	appendMoreNote(div, data.rows.length - FACE_ROWS)
}

/** the expanded tile of a numeric collection: a table of all the terms with a value other than 0, each with its
 * description left of its bar, its value and, when the values have a sum, its share, under the axis of the bars;
 * and the terms of value 0 */
export function renderNumericTable(holder: any, data: NumericData, descriptions: Map<string, string> = new Map()) {
	const div = appendTableHolder(holder)
	if (data.rows.length) {
		const table = div.append('table').style('border-collapse', 'collapse')
		const scale = getBarScale(data.rows)
		appendAxisRow(table, scale)
		for (const row of data.rows) {
			const td = appendTableRow(table, getNumericTitle(row, data, descriptions.get(row.id)))
			td().attr('data-testid', `${TESTID}-name`).style('color', TEXT_COLOR).text(row.name)
			appendDescription(td(), descriptions.get(row.id))
			appendBar(td(), row, scale)
			td()
				.attr('data-testid', `${TESTID}-value`)
				.style('text-align', 'right')
				.style('color', TEXT_COLOR)
				.text(formatValue(row.value))
			if (data.total)
				td()
					.attr('data-testid', `${TESTID}-share`)
					.style('text-align', 'right')
					.style('color', MUTED_COLOR)
					.text(getShareText(row.value, data.total))
		}
	} else {
		div.append('div').style('color', MUTED_COLOR).text('All values are 0 in this sample.')
	}
	if (data.zeros.length)
		div
			.append('div')
			.attr('data-testid', `${TESTID}-zeros`)
			.style('color', MUTED_COLOR)
			.style('margin-top', '8px')
			.text(`Value 0: ${data.zeros.join(', ')}`)
	if (data.total && data.rows.length > 1)
		div
			.append('div')
			.style('color', MUTED_COLOR)
			.style('font-size', '.85em')
			.style('margin-top', '6px')
			.text('Share: of the sum of the values of the sample')
}

/** the face of the tile of a categorical collection: the terms of a shown category, each with the category */
export function renderCategoricalFace(face: any, data: CategoricalData) {
	const div = appendFace(face)
	const shown = data.rows.filter(r => r.shown)
	if (!shown.length) {
		div.append('div').style('color', MUTED_COLOR).text('None in this sample')
		return
	}
	for (const row of shown.slice(0, FACE_ROWS)) {
		const line = appendFaceRow(div, `${row.name}: ${row.label}`)
		appendDot(line, row)
		appendFaceName(line, row.name)
		line
			.append('div')
			.attr('data-testid', `${TESTID}-category`)
			.style('flex', 'none')
			.style('max-width', '50%')
			.style('white-space', 'nowrap')
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
			.style('color', TEXT_COLOR)
			.text(row.label)
	}
	appendMoreNote(div, shown.length - FACE_ROWS)
}

/** the expanded tile of a categorical collection: a table of all the terms with a category, each with its
 * description and the category; a term of a category that the collection does not show is muted */
export function renderCategoricalTable(
	holder: any,
	data: CategoricalData,
	descriptions: Map<string, string> = new Map()
) {
	const table = appendTableHolder(holder).append('table').style('border-collapse', 'collapse')
	for (const row of data.rows) {
		const description = descriptions.get(row.id)
		const td = appendTableRow(table, `${row.name}${description ? `, ${description}` : ''}: ${row.label}`)
		const color = row.shown ? TEXT_COLOR : MUTED_COLOR
		const name = td().attr('data-testid', `${TESTID}-name`).style('color', color)
		appendDot(name, row).style('margin-right', '6px')
		name.append('span').text(row.name)
		appendDescription(td(), description)
		td().attr('data-testid', `${TESTID}-category`).style('color', color).text(row.label)
	}
}

function appendFace(face: any) {
	return face
		.append('div')
		.attr('data-testid', `${TESTID}-face`)
		.style('padding', '6px 4px 0')
		.style('font-size', '.8em')
}

/** a row of the face, of one member term */
function appendFaceRow(div: any, title: string) {
	return (
		div
			.append('div')
			.attr('data-testid', `${TESTID}-row`)
			.attr('title', title)
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('gap', '6px')
			// with the gap between the rows
			.style('height', '16px')
	)
}

/** the name of a member term in a row of the face, cut short to leave the width of the row to its value */
function appendFaceName(line: any, name: string) {
	line
		.append('div')
		.attr('data-testid', `${TESTID}-name`)
		.style('flex', '1 1 auto')
		.style('min-width', '0')
		.style('white-space', 'nowrap')
		.style('overflow', 'hidden')
		.style('text-overflow', 'ellipsis')
		.style('color', TEXT_COLOR)
		.text(name)
}

/** the note of the rows beyond the face */
function appendMoreNote(div: any, hidden: number) {
	if (hidden <= 0) return
	div
		.append('div')
		.attr('data-testid', `${TESTID}-more`)
		.style('color', MUTED_COLOR)
		.style('font-size', '.9em')
		.style('margin-top', '4px')
		.text(`+${hidden} more, click to see all`)
}

function appendTableHolder(holder: any) {
	return holder.append('div').attr('data-testid', `${TESTID}-table`).style('padding', '5px').style('font-size', '.9em')
}

/** a row of the expanded table, of one member term; returns the function that appends a cell to it */
function appendTableRow(table: any, title: string) {
	const tr = table.append('tr').attr('data-testid', `${TESTID}-row`).attr('title', title)
	return () => tr.append('td').style('padding', '1px 10px 1px 0').style('white-space', 'nowrap')
}

/** a description longer than the width of a wide card is cut short, and shown in full in the tooltip of the row */
function appendDescription(td: any, description?: string) {
	td.attr('data-testid', `${TESTID}-description`)
		.style('max-width', '600px')
		.style('overflow', 'hidden')
		.style('text-overflow', 'ellipsis')
		.style('color', MUTED_COLOR)
		.text(description || '')
}

/** the dot of a member term of a categorical collection: in the color of the term for a shown category, otherwise
 * an empty ring */
function appendDot(holder: any, row: CategoricalRow) {
	return holder
		.append('span')
		.attr('data-testid', `${TESTID}-dot`)
		.style('display', 'inline-block')
		.style('flex', 'none')
		.style('box-sizing', 'border-box')
		.style('width', '10px')
		.style('height', '10px')
		.style('border-radius', '50%')
		.style('border', `1px solid ${row.shown ? row.color : '#d1d5db'}`)
		.style('background', row.shown ? row.color : 'transparent')
}

/** the scale of the bars of the rows (ranked): BAR_W is the range of their values and 0, so a bar is of the same
 * length for a value on the face and in the table */
function getBarScale(rows: NumericRow[]): ScaleLinear<number, number> {
	return scaleLinear()
		.domain([Math.min(0, rows[rows.length - 1].value), Math.max(0, rows[0].value)])
		.range([0, BAR_W])
}

/** the first row of the expanded table of a numeric collection: the axis of the bars, above their column */
function appendAxisRow(table: any, scale: ScaleLinear<number, number>) {
	const tr = table.append('tr')
	// the name and the description
	tr.append('td').attr('colspan', 2)
	const svg = tr
		.append('td')
		.style('padding', '0 10px 2px 0')
		.append('svg')
		.attr('data-testid', `${TESTID}-axis`)
		.attr('width', BAR_W)
		.attr('height', AXIS_FONT_SIZE + 6)
		.style('display', 'block')
		// the end labels may reach past the axis
		.style('overflow', 'visible')
	const axis = svg
		.append('g')
		.attr('transform', `translate(0,${AXIS_FONT_SIZE + 6})`)
		.call(axisTop(scale).ticks(AXIS_TICKS).tickSize(3))
	axisstyle({ axis, color: MUTED_COLOR, fontsize: AXIS_FONT_SIZE, showline: true })
}

/** the bar of the value of a member term, from 0 of the scale. The bar of a negative value points left of 0 */
function appendBar(holder: any, row: NumericRow, scale: ScaleLinear<number, number>) {
	holder
		.append('div')
		.style('width', `${BAR_W}px`)
		.append('div')
		.attr('data-testid', `${TESTID}-bar`)
		.style('margin-left', `${scale(Math.min(0, row.value))}px`)
		.style('width', `${Math.abs(scale(row.value) - scale(0))}px`)
		// a value other than 0 is not drawn as no bar
		.style('min-width', '1px')
		.style('height', '10px')
		.style('background', row.color)
		// the rounded end of the bar is that of the value; the bar starts at 0
		.style('border-radius', row.value < 0 ? '4px 0 0 4px' : '0 4px 4px 0')
}

/** the tooltip of a row of a numeric collection, e.g. SBS1, Spontaneous deamination: 1,234 (69.2%) */
function getNumericTitle(row: NumericRow, data: NumericData, description?: string): string {
	const share = data.total ? ` (${getShareText(row.value, data.total)})` : ''
	return `${row.name}${description ? `, ${description}` : ''}: ${formatValue(row.value)}${share}`
}

/** e.g. 1,234 of a count, 184.5, 0.123 of a fraction */
function formatValue(v: number): string {
	if (Number.isInteger(v) || Math.abs(v) >= 1) return Number(v.toFixed(2)).toLocaleString('en-US')
	return String(Number(v.toPrecision(3)))
}

/** e.g. 69.2%; <0.1% for a value above 0 */
function getShareText(value: number, total: number): string {
	const pct = (100 * value) / total
	return pct < 0.05 ? '<0.1%' : `${pct.toFixed(1)}%`
}
