import { TermTypeGroups } from '#shared/common.js'
import type { SampleTool, ToolContext } from './sampleView.tiles.ts'

/*********************************************************************
 * sampleView mutation signatures
 *
 * The values of the mutation signatures of a sample, e.g. the number of its mutations attributed to each SBS
 * signature, for a dataset with a numeric collection named TermTypeGroups.MUTATION_SIGNATURE in
 * ds.cohort.termdb.termCollections[] (termdbConfig.termCollections), as ASH has. The values are the dictionary
 * values of the member terms of the collection (termdb/singleSampleData).
 *
 * One horizontal bar per signature, in the color of the signature of the collection, the most abundant on top,
 * of the same length for a value on the face and in the expanded tile. The face shows the top signatures;
 * expanded is a table of all of them, with the full name of each from its term definition (the "Full name" of
 * the description of the term info, as ASH has, e.g. SBS1: Spontaneous deamination of 5-methylcytosine) and its
 * share of the sum of the values.
 *********************************************************************/

/** a signature of a sample with a value above 0 */
export type SignatureRow = {
	id: string
	name: string
	value: number
	color: string
	/** the term has a definition (term.hashtmldetail), which may give its full name */
	hasInfo?: boolean
}

export type SignatureData = {
	/** the most abundant first; signatures of equal value in the order of the collection */
	rows: SignatureRow[]
	/** the names of the signatures of value 0, in the order of the collection */
	zeros: string[]
	/** the sum of the values of rows[] */
	total: number
}

/** bars on the face of the tile */
const FACE_ROWS = 8
/** the length of the bar of the greatest value, on the face and in the expanded tile */
const BAR_W = 110
/** the color of a signature that the collection has none for; the server gives every member term one */
const DEFAULT_COLOR = '#9ca3af'
const MUTED_COLOR = '#6b7280'
const TEXT_COLOR = '#374151'
/** the label of the entry of the description of a term info that is the full name of a signature */
const FULL_NAME_LABEL = 'full name'

/** the full names of the signatures of a drawing by term id, requested on the first expand */
const fullNameRequests = new WeakMap<SignatureData, Promise<Map<string, string>>>()

/** the collection of mutation signatures of a dataset, if any */
export function getSignatureCollection(termdbConfig: any): any {
	return termdbConfig?.termCollections?.find(
		c => c?.name == TermTypeGroups.MUTATION_SIGNATURE && c.type == 'numeric' && c.termIds?.length
	)
}

/** the tile of the signatures of the collection; left out for a sample with no value of any of them */
export function getSignatureTool(collection: any): SampleTool<SignatureData> {
	return {
		key: 'mutationSignature',
		title: 'Mutation signature',
		scope: 'sample',
		load: async ([sample], ctx) => {
			const data = await ctx.app.vocabApi.getSingleSampleData({
				sampleId: sample.sampleId,
				term_ids: collection.termIds,
				filter: ctx.filter
			})
			if ('error' in data) throw data.error
			return getSignatureData(collection, data)
		},
		renderFace: (face, data) => renderSignatureFace(face, data),
		renderExpanded: async (holder, data, _samples, ctx) =>
			renderSignatureTable(holder, data, await getFullNames(data, ctx))
	}
}

/** the signatures of a sample from its values by term id ({value, term}, as vocabApi.getSingleSampleData() returns
 * them), ranked by value; null when the sample has no value of any signature of the collection */
export function getSignatureData(collection: any, byTermId: Record<string, any>): SignatureData | null {
	const rows: SignatureRow[] = []
	const zeros: string[] = []
	for (const id of collection.termIds) {
		const d = byTermId[id]
		if (d?.value == null) continue
		// a special value of the term, e.g. one of a sample that could not be computed, is not a signature value
		if (d.term?.values?.[d.value]?.uncomputable) continue
		const value = Number(d.value)
		if (!Number.isFinite(value)) continue
		const name = d.term?.name || collection.termlst?.find(t => t.id == id)?.name || id
		if (value <= 0) {
			zeros.push(name)
			continue
		}
		const row: SignatureRow = { id, name, value, color: collection.propsByTermId?.[id]?.color || DEFAULT_COLOR }
		if (d.term?.hashtmldetail) row.hasInfo = true
		rows.push(row)
	}
	if (!rows.length && !zeros.length) return null
	// a stable sort: signatures of equal value stay in the order of the collection
	rows.sort((a, b) => b.value - a.value)
	return { rows, zeros, total: rows.reduce((sum, r) => sum + r.value, 0) }
}

/** the full names of the signatures with a definition, by term id, requested once per drawing. A signature whose
 * definition fails to load, or has no full name, has none: its row shows its name only */
function getFullNames(data: SignatureData, ctx: ToolContext): Promise<Map<string, string>> {
	let request = fullNameRequests.get(data)
	if (!request) {
		request = (async () => {
			const names = new Map<string, string>()
			await Promise.all(
				data.rows
					.filter(r => r.hasInfo)
					.map(async r => {
						try {
							const name = getFullName(await ctx.app.vocabApi.getTermInfo(r.id))
							if (name) names.set(r.id, name)
						} catch (e) {
							console.warn(`sampleView: cannot get the definition of ${r.id}`, e)
						}
					})
			)
			return names
		})()
		fullNameRequests.set(data, request)
	}
	return request
}

/** the full name of a signature in its term info: the description entry labeled Full name */
export function getFullName(info: any): string | undefined {
	const description = info?.terminfo?.description
	if (!Array.isArray(description)) return
	const entry = description.find(d => String(d?.label).trim().toLowerCase() == FULL_NAME_LABEL)
	return typeof entry?.value == 'string' && entry.value.trim() ? entry.value.trim() : undefined
}

/** the face of the tile: bars of the most abundant signatures */
export function renderSignatureFace(face: any, data: SignatureData) {
	const div = face
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-signatures-face')
		.style('padding', '6px 4px 0')
		.style('font-size', '.8em')
	if (!data.rows.length) {
		div.append('div').style('color', MUTED_COLOR).text('No signature has a value above 0 in this sample')
		return
	}
	const max = data.rows[0].value
	for (const row of data.rows.slice(0, FACE_ROWS)) {
		const line = div
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-signatures-row')
			.attr('title', `${row.name}: ${formatValue(row.value)} (${getShareText(row.value, data.total)})`)
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('gap', '6px')
			// with the gap between the bars
			.style('height', '16px')
		line
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-signatures-name')
			.style('flex', '1 1 auto')
			.style('min-width', '0')
			.style('white-space', 'nowrap')
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
			.style('color', TEXT_COLOR)
			.text(row.name)
		appendBar(line.append('div').style('flex', 'none'), row, max)
		line
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-signatures-value')
			.style('flex', 'none')
			.style('width', '44px')
			.style('text-align', 'right')
			.style('color', TEXT_COLOR)
			.text(formatValue(row.value))
	}
	const hidden = data.rows.length - FACE_ROWS
	if (hidden > 0)
		div
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-signatures-more')
			.style('color', MUTED_COLOR)
			.style('font-size', '.9em')
			.style('margin-top', '4px')
			.text(`+${hidden} more, click to see all`)
}

/** the expanded tile: a table of all the signatures with a value, each with its full name left of its bar, its
 * value and its share; and the signatures of value 0 */
export function renderSignatureTable(holder: any, data: SignatureData, fullNames: Map<string, string> = new Map()) {
	const div = holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-signatures-table')
		.style('padding', '5px')
		.style('font-size', '.9em')
	if (data.rows.length) {
		const max = data.rows[0].value
		const table = div.append('table').style('border-collapse', 'collapse')
		for (const row of data.rows) {
			const share = getShareText(row.value, data.total)
			const fullName = fullNames.get(row.id)
			const tr = table
				.append('tr')
				.attr('data-testid', 'sjpp-sampleview-signatures-row')
				.attr('title', `${row.name}${fullName ? `, ${fullName}` : ''}: ${formatValue(row.value)} (${share})`)
			const td = () => tr.append('td').style('padding', '1px 10px 1px 0').style('white-space', 'nowrap')
			td().attr('data-testid', 'sjpp-sampleview-signatures-name').style('color', TEXT_COLOR).text(row.name)
			// a full name longer than the width of a wide card is cut short, and shown in full in the tooltip of the row
			td()
				.attr('data-testid', 'sjpp-sampleview-signatures-fullname')
				.style('max-width', '600px')
				.style('overflow', 'hidden')
				.style('text-overflow', 'ellipsis')
				.style('color', MUTED_COLOR)
				.text(fullName || '')
			appendBar(td(), row, max)
			td()
				.attr('data-testid', 'sjpp-sampleview-signatures-value')
				.style('text-align', 'right')
				.style('color', TEXT_COLOR)
				.text(formatValue(row.value))
			td()
				.attr('data-testid', 'sjpp-sampleview-signatures-share')
				.style('text-align', 'right')
				.style('color', MUTED_COLOR)
				.text(share)
		}
	} else {
		div.append('div').style('color', MUTED_COLOR).text('No signature has a value above 0 in this sample.')
	}
	if (data.zeros.length)
		div
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-signatures-zeros')
			.style('color', MUTED_COLOR)
			.style('margin-top', '8px')
			.text(`Value 0: ${data.zeros.join(', ')}`)
	if (data.rows.length > 1)
		div
			.append('div')
			.style('color', MUTED_COLOR)
			.style('font-size', '.85em')
			.style('margin-top', '6px')
			.text('Share: of the sum of the signature values of the sample')
}

/** the bar of the value of a signature, from 0, of BAR_W for the greatest value: of the same length for a value on
 * the face and in the table */
function appendBar(holder: any, row: SignatureRow, max: number) {
	holder
		.append('div')
		.style('width', `${BAR_W}px`)
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-signatures-bar')
		.style('width', `${(BAR_W * row.value) / max}px`)
		// a value above 0 is not drawn as no bar
		.style('min-width', '1px')
		.style('height', '10px')
		.style('background', row.color)
		// the rounded end of the bar is that of the value; the bar starts at 0
		.style('border-radius', '0 4px 4px 0')
}

/** e.g. 1,234 of a count, 184.5, 0.123 of a fraction */
function formatValue(v: number): string {
	if (Number.isInteger(v) || v >= 1) return Number(v.toFixed(2)).toLocaleString('en-US')
	return String(Number(v.toPrecision(3)))
}

/** e.g. 69.2%; <0.1% for a value above 0 */
function getShareText(value: number, total: number): string {
	const pct = (100 * value) / total
	return pct < 0.05 ? '<0.1%' : `${pct.toFixed(1)}%`
}
