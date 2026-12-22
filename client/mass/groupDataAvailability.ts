import { dofetch3 } from '#common/dofetch'
import type { DataAvailabilityGroup, DataAvailabilityResponse, DataAvailabilityType } from '#types'

/*
The samples with data of sample groups, from termdb/dataAvailability: the kinds of data, the term sets of numeric
dictionary terms, then the assays of mutation data (availabilityRows()). For the shared menu of sample groups (groupMenu.ts), used by a custom variable
and by the sunburst: a table of how many samples of each group have each kind of data, whose rows may open a plot
or an analysis of the groups.
*/

/** a line of the available data: a kind of data and the count of each group */
export type AvailabilityRow = {
	/** what the row is of: a kind of data (DataAvailabilityType), a term set of numeric dictionary terms, or an
	 *  assay */
	kind: 'data' | 'termSet' | 'assay'
	/** the data type, the id of the term set, or the assay key */
	key: string
	label: string
	/** of the counts, when not the unit of the groups, e.g. "patients" */
	unit?: string
	/** in the order of the groups */
	counts: (number | undefined)[]
}

/** the rows of the counts: the kinds of data, the term sets of numeric dictionary terms, then the assays of
 *  mutation data. A row is left out when no group has a sample with the data */
export function availabilityRows(
	res: DataAvailabilityResponse,
	exclude: DataAvailabilityType[] = []
): AvailabilityRow[] {
	const data: AvailabilityRow[] = res.dataTypes
		.filter(d => !exclude.includes(d.type))
		.map(d => ({
			kind: 'data',
			key: d.type,
			label: d.label,
			...(d.unit ? { unit: d.unit } : {}),
			counts: res.groups.map(g => g.data[d.type])
		}))
	const termSets: AvailabilityRow[] = (res.groups[0]?.termSets || []).map(s => ({
		kind: 'termSet',
		key: s.id,
		label: s.label,
		counts: res.groups.map(g => g.termSets?.find(t => t.id == s.id)?.count)
	}))
	const assays: AvailabilityRow[] = (res.groups[0]?.assays || []).map(a => ({
		kind: 'assay',
		key: a.key,
		label: a.label,
		counts: res.groups.map(g => g.assays?.find(b => b.key == a.key)?.count)
	}))
	return [...data, ...termSets, ...assays].filter(r => r.counts.some(n => n && n > 0))
}

/** what a row of the counts table does when clicked, if anything */
export type RowAction = {
	run?: (anchor: HTMLElement) => void
	/** the tooltip of the row: what it opens, or why it cannot be clicked */
	title?: string
}

/** a line at the end of the table that is not a count: an action of the data of the rows, e.g. Run GRIN2 under
 *  the assays of mutation data, with its label and run() */
export type TableAction = {
	testid: string
	label: string
	run: (anchor: HTMLElement) => void
}

/** what the counts tell of the data of the groups */
export type AvailabilityCounts = {
	/** the kinds of data that the server counted, also those that no group has */
	counted: DataAvailabilityType[]
	/** the rows drawn */
	rows: AvailabilityRow[]
}

type DataAvailabilityArg = {
	/** the table is drawn here, replacing its content */
	holder: any
	vocabApi: any
	groups: DataAvailabilityGroup[]
	/** colors of the groups, by name, for the column headers */
	colors?: { [name: string]: string | undefined }
	/** labels of the column headers, by group name; the group name by default */
	labels?: { [name: string]: string | undefined }
	filter0?: any
	/** kinds of data that are not listed */
	exclude?: DataAvailabilityType[]
	/** the action of a row, if any */
	rowAction?: (row: AvailabilityRow) => RowAction | undefined
	/** the action lines at the end of the table, if any */
	endActions?: (rows: AvailabilityRow[]) => TableAction[]
}

/** draw the counts of the groups' samples with data, for the kinds of data that a group has, under "Loading..."
 *  until they arrive; nothing is drawn when no group has data. Resolves when done, to the counts, or to undefined
 *  when there are none: without groups, or when the request failed, whose error is then shown */
export async function renderDataAvailability(arg: DataAvailabilityArg): Promise<AvailabilityCounts | undefined> {
	const { holder, vocabApi } = arg
	holder.selectAll('*').remove()
	if (!arg.groups.length) return
	holder.attr('data-testid', 'sjpp-group-data-availability').style('padding', '5px 8px')
	const wait = holder
		.append('div')
		.attr('data-testid', 'sjpp-group-data-loading')
		.style('opacity', 0.6)
		.text('Loading...')
	let res: DataAvailabilityResponse
	try {
		res = await fetchDataAvailability(vocabApi, arg.groups, arg.filter0)
	} catch (e: any) {
		wait
			.attr('class', 'sja_errorbar')
			.style('opacity', 1)
			.text(e?.message || String(e))
		return
	}
	wait.remove()

	const rows = availabilityRows(res, arg.exclude)
	const counts: AvailabilityCounts = { counted: res.dataTypes.map(d => d.type), rows }
	if (!rows.length) return counts
	const table = holder.append('table').style('width', '100%').style('border-collapse', 'collapse')
	const cell = (tr: any) => tr.append('td').style('padding', '2px 6px')
	if (res.groups.length > 1) {
		const tr = table.append('tr')
		cell(tr)
		for (const g of res.groups) {
			// a group name is supplied by the user, so it is set as text; a long one is cut, in full in the tooltip
			const td = cell(tr)
				.style('text-align', 'right')
				.style('max-width', '130px')
				.style('overflow', 'hidden')
				.style('text-overflow', 'ellipsis')
				.style('white-space', 'nowrap')
				.style('opacity', 0.8)
				.attr('title', g.name)
			const color = arg.colors?.[g.name]
			if (color)
				td.append('span')
					.style('display', 'inline-block')
					.style('width', '9px')
					.style('height', '9px')
					.style('margin-right', '4px')
					.style('background-color', color)
			td.append('span').text(arg.labels?.[g.name] || g.name)
		}
	}
	for (const row of rows) {
		const tr = table.append('tr').attr('data-testid', `sjpp-group-${row.kind}-${row.key}`)
		const label = cell(tr)
			.style('white-space', 'nowrap')
			.text(row.label + (row.unit ? ` (${row.unit})` : ''))
		for (const n of row.counts) {
			cell(tr)
				.style('text-align', 'right')
				.style('opacity', n ? 1 : 0.45)
				.text(n === undefined ? '' : n.toLocaleString())
		}
		const action = arg.rowAction?.(row)
		if (!action) continue
		if (!action.run) {
			if (action.title) tr.attr('title', action.title)
			continue
		}
		label.append('span').style('margin-left', '6px').text('›')
		makeClickable(tr, action.title || `Open the ${row.label} of the groups`, action.run)
	}
	for (const a of arg.endActions?.(rows) || []) {
		const tr = table.append('tr').attr('data-testid', a.testid)
		const td = cell(tr)
			.attr('colspan', res.groups.length + 1)
			.text(a.label)
		td.append('span').style('margin-left', '6px').text('›')
		makeClickable(tr, a.label, a.run)
	}
	return counts
}

/** a row that runs `run` on a click or on Enter or Space */
function makeClickable(tr: any, title: string, run: (anchor: HTMLElement) => void) {
	tr.attr('class', 'sja_menuoption')
		.attr('title', title)
		.attr('role', 'button')
		.attr('tabindex', 0)
		.style('cursor', 'pointer')
		.on('click', (event: any) => run(event.currentTarget))
		.on('keydown', (event: KeyboardEvent) => {
			if (event.key == 'Enter' || event.key == ' ') {
				event.preventDefault()
				run(event.currentTarget as HTMLElement)
			}
		})
}

export async function fetchDataAvailability(
	vocabApi: any,
	groups: DataAvailabilityGroup[],
	filter0?: any
): Promise<DataAvailabilityResponse> {
	const body: any = { genome: vocabApi.vocab.genome, dslabel: vocabApi.vocab.dslabel, groups }
	if (filter0 !== undefined) body.filter0 = filter0
	const res: any = await dofetch3('termdb/dataAvailability', { body })
	if (res?.error) throw res.error
	if (!Array.isArray(res?.groups)) throw 'invalid response from termdb/dataAvailability'
	return res
}
