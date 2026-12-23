import { select } from 'd3-selection'
import type { Sample } from './sampleView.tiles.ts'

/*********************************************************************
 * The switcher of sample view: the control above the tiles that chooses,
 * among the shown samples, the sample whose tiles are shown.
 *
 * - tree: a root sample (e.g. a patient) and the samples under it, of one
 *   level or of more, such as patient > visit > specimen > sample. Each
 *   sample has a row to click, the root too, with its name indented by its
 *   level under the root, with a line from its parent. The rows are those of
 *   a table: after the name are columns of the sample type and of each kind
 *   of data that a sample may have, which mark the samples that have it. A
 *   column of data is shown once a sample has it: none of the samples has
 *   the data of a column that is not shown. What the marks of a sample
 *   tell is also the description of its button, see describeRow()
 * - buttons: a few samples that are not a tree, as those passed in by
 *   another plot
 * - dropdown: many samples that are not a tree
 * - none: a single sample
 *********************************************************************/

/** a sample in the tree of the shown samples */
export type SampleNode = {
	sample: Sample
	children: SampleNode[]
}

/** what a sample has of a kind of data */
export type SampleData =
	/** names: what the sample has of it, when the kind of data is of several, e.g. its tiles: listed in the tooltip */
	| { kind: 'data'; names: string[] }
	| { kind: 'none' }
	/** no data, and a note that tells why, e.g. that the sample was assayed and nothing was found */
	| { kind: 'note'; note: string }

/** a column of the tree for a kind of data that a sample may have; hidden until a sample has it */
export type DataColumn = {
	key: string
	/** the column header */
	label: string
	/** what a sample has of the data; rejects when it cannot be told */
	get: (sample: Sample) => Promise<SampleData>
}

/** what the cell of a sample in a data column shows: of SampleData, or that it is not known yet or cannot be told */
type CellState = SampleData['kind'] | 'pending' | 'unknown'

/** the table of the tree, and what changes of it when a data column is shown */
type TreeTable = {
	div: any
	/** the header row */
	header: any
	/** the number of columns before the data columns, which are always shown: of the sample name and type */
	textColumns: number
	columns: TreeColumn[]
}

/** a data column of the tree */
type TreeColumn = {
	column: DataColumn
	/** its cells: of the header row, then of the samples */
	cells: any[]
	/** a sample has the data of the column */
	shown: boolean
}

/** a row of the tree */
type TreeRow = {
	sample: Sample
	/** of a sample under the root: whether it is the last child of its parent, and, for each of its ancestors under
	 * the root, from the top, whether the ancestor is followed by another child of its own parent, to which a line
	 * goes down through the row */
	branch?: { isLast: boolean; ancestorsContinue: boolean[] }
}

export type SwitcherLayout =
	| { kind: 'none' }
	| { kind: 'tree'; root: SampleNode }
	| { kind: 'buttons'; samples: Sample[] }
	| { kind: 'dropdown'; samples: Sample[] }

export type SwitcherOpts = {
	/** d3 selection; emptied here */
	holder: any
	/** the shown samples, with .parentId when they are the samples related to a sample */
	samples: Sample[]
	/** the root sample of the shown samples, e.g. the patient, when known: one of the samples related to a sample */
	root?: Sample
	/** the sample whose tiles are shown, one of samples */
	active: Sample
	/** termdbConfig.sampleTypes: the name of the sample type of a sample is shown in the tree */
	sampleTypes?: { [id: string]: { name?: string } }
	/** the columns of the tree for the kinds of data that a sample may have */
	dataColumns?: DataColumn[]
	/** called with the name of a sample that is not the active one */
	onChoose: (sampleName: string) => void
}

/** most samples shown as switcher buttons; more are shown in a dropdown */
const buttonsLimit = 8
/** of the tree, in px: the height of a row, the indent of the line to the child samples under the name of their
 * parent, and the indent of a sample from that line, which a line to the sample crosses */
const rowHeight = 22
const childrenIndent = 12
const branchIndent = 16
const lineColor = '#9ca3af'
const mutedColor = '#6b7280'
const markColor = '#4b5563'
const rowTestId = 'sjpp-sampleview-switcher-row'
const dataTestId = 'sjpp-sampleview-switcher-data'
/** the states of a cell with a mark, which the description of the button of its sample tells */
const describedStates = new Set<CellState>(['data', 'note', 'unknown'])
/** the tooltip of the cell of a sample in a data column, after the label of the column, by what the cell shows */
const cellStateText: { [state in Exclude<CellState, 'note'>]: string } = {
	pending: 'checking…',
	data: 'available',
	none: 'none',
	unknown: 'could not be checked'
}

export function renderSampleSwitcher(opts: SwitcherOpts) {
	opts.holder.attr('role', null).selectAll('*').remove()
	const layout = getSwitcherLayout(opts.samples, opts.root)
	switch (layout.kind) {
		case 'none':
			return
		case 'tree':
			return renderTree(layout.root, opts)
		case 'buttons':
			return renderButtons(layout.samples, opts)
		case 'dropdown':
			return renderDropdown(layout.samples, opts)
	}
}

export function getSwitcherLayout(samples: Sample[], root?: Sample): SwitcherLayout {
	if (samples.length < 2) return { kind: 'none' }
	const tree = getSampleTree(samples, root)
	if (tree) return { kind: 'tree', root: tree }
	return { kind: samples.length > buttonsLimit ? 'dropdown' : 'buttons', samples }
}

/** What a sample has of a kind of data that is of several, from what it has of each, or why that cannot be told:
 * the data, when it has that of any of them. Else it cannot be told when it cannot be told of one of them, which is
 * thrown; and else the sample has no data, with the notes of those that have one */
export function combineSampleData(results: PromiseSettledResult<SampleData>[]): SampleData {
	const names: string[] = []
	const notes: string[] = []
	let hasData = false
	for (const result of results) {
		if (result.status == 'rejected') continue
		const data = result.value
		if (data.kind == 'note') notes.push(data.note)
		if (data.kind != 'data') continue
		hasData = true
		names.push(...data.names)
	}
	if (hasData) return { kind: 'data', names }
	const rejected = results.find(result => result.status == 'rejected')
	if (rejected) throw rejected.reason
	return notes.length ? { kind: 'note', note: notes.join(' ') } : { kind: 'none' }
}

/** The tree of the root and the samples under it, by .parentId, in the order of the samples. None when the samples
 * are not the root and samples under it, as the samples that another plot passed in */
function getSampleTree(samples: Sample[], root?: Sample): SampleNode | null {
	if (!root) return null
	const nodes = new Map<any, SampleNode>(samples.map(sample => [sample.sampleId, { sample, children: [] }]))
	// the root as it is among the shown samples: the active sample is one of these
	const rootNode = nodes.get(root.sampleId)
	if (!rootNode) return null
	for (const node of nodes.values()) {
		if (node == rootNode) continue
		const parent = node.sample.parentId == null ? undefined : nodes.get(node.sample.parentId)
		if (!parent) return null
		parent.children.push(node)
	}
	return rootNode
}

/** The tree as a table: a grid whose rows share its columns, of the sample name, with the lines of the tree, then
 * the sample type, when a sample has one, and the data columns that are shown. With a header row when there is such
 * a column */
function renderTree(root: SampleNode, opts: SwitcherOpts) {
	const rows = getTreeRows(root)
	const hasTypes = rows.some(row => getSampleTypeName(row.sample, opts))
	const div = opts.holder
		.attr('role', 'tablist')
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-switcher-tree')
		.style('display', 'inline-grid')
		.style('column-gap', '12px')
	const columns: TreeColumn[] = (opts.dataColumns || []).map(column => ({ column, cells: [], shown: false }))
	const header = renderTreeHeader(div, ['Sample', ...(hasTypes ? ['Type'] : [])], columns)
	const table: TreeTable = { div, header, textColumns: hasTypes ? 2 : 1, columns }
	layoutColumns(table)
	for (const row of rows) {
		const rowDiv = renderTreeRow(div, row.sample, opts)
		renderNameCell(rowDiv, row, opts)
		if (hasTypes) renderSampleType(rowDiv, row.sample, opts)
		for (const column of columns) renderDataCell(rowDiv, table, column, row.sample)
	}
}

/** the rows of the tree, from the root down: a sample, then those under it */
function getTreeRows(node: SampleNode, branch?: TreeRow['branch']): TreeRow[] {
	// a row under this sample has a line through it to the next child of the parent of this sample, when it has one
	const ancestorsContinue = branch ? [...branch.ancestorsContinue, !branch.isLast] : []
	return [
		{ sample: node.sample, branch },
		...node.children.flatMap((child, i) =>
			getTreeRows(child, { isLast: i == node.children.length - 1, ancestorsContinue })
		)
	]
}

/** a row of the table, across its columns */
function appendRow(table: any) {
	return table
		.append('div')
		.style('display', 'grid')
		.style('grid-template-columns', 'subgrid')
		.style('grid-column', '1 / -1')
}

/** the header row: the headers of the columns of text, then those of the data columns, whose cells are centered */
function renderTreeHeader(table: any, textHeaders: string[], columns: TreeColumn[]) {
	const row = appendRow(table)
		.attr('data-testid', 'sjpp-sampleview-switcher-header')
		.style('align-items', 'end')
		.style('margin-bottom', '2px')
		.style('border-bottom', '1px solid #e5e7eb')
		.style('font-size', '.8em')
		.style('color', mutedColor)
	for (const [i, header] of textHeaders.entries())
		row
			.append('div')
			.style('padding', `0 0 2px ${i == 0 ? '6px' : '0'}`)
			.text(header)
	for (const column of columns) {
		// a long header of a data column wraps, so that its column stays narrow
		appendColumnCell(row, column)
			.style('padding', '0 0 2px')
			.style('max-width', '90px')
			.style('white-space', 'normal')
			.style('line-height', '1.15')
			.style('text-align', 'center')
			.text(column.column.label)
	}
	return row
}

/** a cell of a data column, in the header row or in the row of a sample: displayed when the column is shown, with
 * its content at the center */
function appendColumnCell(row: any, column: TreeColumn) {
	const cell = row
		.append('div')
		.style('display', column.shown ? 'flex' : 'none')
		.style('justify-content', 'center')
	column.cells.push(cell)
	return cell
}

/** shows a data column, of which a sample has the data */
function showColumn(table: TreeTable, column: TreeColumn) {
	if (column.shown) return
	column.shown = true
	for (const cell of column.cells) cell.style('display', 'flex')
	layoutColumns(table)
	// a cell of the column that tells something of its sample is now shown
	table.div.selectAll(`[data-testid="${rowTestId}"]`).each((_d, i, rows) => describeRow(select(rows[i])))
}

/** sets the columns of the table to those that are shown; the header row is not, when the sample name is the only
 * column */
function layoutColumns(table: TreeTable) {
	const count = table.textColumns + table.columns.filter(column => column.shown).length
	table.div.style('grid-template-columns', `repeat(${count}, auto)`)
	table.header.style('display', count > 1 ? 'grid' : 'none')
}

/** The row of a sample, to click anywhere: under the cursor it has a background, across its columns */
function renderTreeRow(table: any, sample: Sample, opts: SwitcherOpts) {
	return appendRow(table)
		.attr('data-testid', rowTestId)
		.style('height', rowHeight + 'px')
		.style('align-items', 'center')
		.style('border-radius', '4px')
		.style('cursor', 'pointer')
		.on('mouseover', event => select(event.currentTarget).style('background', '#f3f4f6'))
		.on('mouseout', event => select(event.currentTarget).style('background', null))
		.on('click', () => choose(sample.sampleName, opts))
}

/** the name of a sample, after the lines to it from its parent and those that pass it, see TreeRow.branch */
function renderNameCell(row: any, treeRow: TreeRow, opts: SwitcherOpts) {
	const cell = row.append('div').style('display', 'flex').style('align-self', 'stretch').style('align-items', 'center')
	if (treeRow.branch) {
		for (const continues of treeRow.branch.ancestorsContinue) {
			const level = appendLevel(cell)
			if (continues)
				appendLine(level, 'sjpp-sampleview-switcher-guide')
					.style('height', '100%')
					.style('border-left', `1px solid ${lineColor}`)
		}
		renderBranchLines(appendLevel(cell), treeRow.branch.isLast)
	}
	renderTreeSample(cell, treeRow.sample, opts)
}

/** the space of a level of the tree at the left of a sample name, of the height of the row: for the lines */
function appendLevel(cell: any) {
	return cell
		.append('div')
		.attr('aria-hidden', 'true')
		.style('position', 'relative')
		.style('flex', 'none')
		.style('align-self', 'stretch')
		.style('width', childrenIndent + branchIndent + 'px')
}

/** a line in the space of a level, from its top, under where the name of the parent starts */
function appendLine(level: any, className: string) {
	return level
		.append('div')
		.attr('class', className)
		.style('position', 'absolute')
		.style('left', childrenIndent + 'px')
		.style('top', '0px')
}

/** The lines to a child sample, at the left of its name: a horizontal line to its name, and a vertical line from
 * its parent, which goes on to the next child through the whole row, or stops at the middle of the row of the last
 * child */
function renderBranchLines(level: any, isLast: boolean) {
	const middle = Math.floor(rowHeight / 2)
	appendLine(level, 'sjpp-sampleview-switcher-vline')
		.style('height', isLast ? middle + 'px' : '100%')
		.style('border-left', `1px solid ${lineColor}`)
	appendLine(level, 'sjpp-sampleview-switcher-hline')
		.style('top', middle + 'px')
		.style('width', branchIndent - 3 + 'px')
		.style('border-top', `1px solid ${lineColor}`)
}

/** a sample of the tree, as the button of its row: only the active one has a background, darker than that of the
 * row under the cursor. A click on it is one on its row */
function renderTreeSample(cell: any, sample: Sample, opts: SwitcherOpts) {
	const isActive = sample == opts.active
	cell
		.append('button')
		.attr('role', 'tab')
		.attr('aria-selected', String(isActive))
		.style('padding', '2px 6px')
		.style('border', 'none')
		.style('border-radius', '4px')
		.style('cursor', 'pointer')
		.style('white-space', 'nowrap')
		.style('background', isActive ? '#e5e7eb' : 'transparent')
		.style('font-weight', isActive ? '600' : null)
		.text(sample.sampleName)
}

/** the name of the sample type of a sample, when the dataset gives the sample a type with a name */
function getSampleTypeName(sample: Sample, opts: SwitcherOpts): string | undefined {
	return sample.sampleType == null ? undefined : opts.sampleTypes?.[sample.sampleType]?.name
}

/** the cell of the sample type of a sample, with the name of its type when it has one */
function renderSampleType(row: any, sample: Sample, opts: SwitcherOpts) {
	const cell = row.append('div')
	const name = getSampleTypeName(sample, opts)
	if (!name) return
	cell
		.append('span')
		.attr('data-testid', 'sjpp-sampleview-switcher-sampletype')
		.style('font-size', '.85em')
		.style('white-space', 'nowrap')
		.style('color', mutedColor)
		.text(name)
}

/** the cell of a sample in a data column: marked when the sample has the data, once that is known, which shows the
 * column */
function renderDataCell(row: any, table: TreeTable, treeColumn: TreeColumn, sample: Sample) {
	const column = treeColumn.column
	const cell = appendColumnCell(row, treeColumn)
		.attr('data-testid', dataTestId)
		.attr('data-key', column.key)
		.style('align-items', 'center')
		.style('align-self', 'stretch')
	setDataCell(cell, column, 'pending')
	column
		.get(sample)
		.then(
			data => {
				setDataCell(cell, column, data.kind, getDataDetail(data))
				if (data.kind == 'data') showColumn(table, treeColumn)
			},
			e => setDataCell(cell, column, 'unknown', String(e?.message || e))
		)
		.then(() => describeRow(row))
}

/** Sets the description of the button of the sample of a row to what the marks of the row tell, for a reader of the
 * screen and for the keyboard, where the tooltip of a cell is not shown: of each column that is shown, what the
 * sample has of the data, its note, or why that cannot be told. None for a sample without a mark */
function describeRow(row: any) {
	const cells = row.selectAll(`[data-testid="${dataTestId}"]`).nodes() as HTMLElement[]
	const told = cells
		.filter(cell => cell.style.display != 'none' && describedStates.has(cell.dataset.state as CellState))
		.map(cell => cell.title)
	row.select('[role="tab"]').attr('aria-description', told.join('; ') || null)
}

/** what the tooltip of the cell of a sample tells of what it has of the data, besides that it has it or not: what
 * it has of it, or the note */
function getDataDetail(data: SampleData): string | undefined {
	if (data.kind == 'data') return data.names.join(', ') || undefined
	if (data.kind == 'note') return data.note
}

/** Fills the cell of a data column by its state, which the tooltip of the cell tells after the label of the column:
 * a dot for a sample with the data, a circle for one without, of which there is a note, and nothing for one
 * without. While that is not known the cell has a small pale dot, and a question mark when it cannot be told.
 * detail: what a sample with the data has of it, the note of a sample with a note, or why it cannot be told, as
 * the tile of the sample tells it */
function setDataCell(cell: any, column: DataColumn, state: CellState, detail?: string) {
	cell
		.attr('data-state', state)
		.attr('title', `${column.label}: ${getCellStateText(state, detail)}`)
		.selectAll('*')
		.remove()
	switch (state) {
		case 'none':
			return
		case 'unknown':
			return cell.append('span').style('font-size', '.8em').style('color', '#9ca3af').text('?')
		case 'pending':
			return appendMark(cell, 4).style('background', '#d1d5db')
		case 'data':
			return appendMark(cell, 10).style('background', markColor)
		case 'note':
			return appendMark(cell, 10).style('box-sizing', 'border-box').style('border', '1.5px solid #9ca3af')
	}
}

/** what the tooltip of a cell tells of its state: what the sample has of the data or its note, alone, or the state,
 * with why it cannot be told */
function getCellStateText(state: CellState, detail?: string): string {
	if (state == 'note') return detail || ''
	if (state == 'data') return detail || cellStateText.data
	return detail ? `${cellStateText[state]}: ${detail}` : cellStateText[state]
}

/** a round mark of a size in px */
function appendMark(cell: any, size: number) {
	return cell
		.append('div')
		.style('width', size + 'px')
		.style('height', size + 'px')
		.style('border-radius', '50%')
}

function renderButtons(samples: Sample[], opts: SwitcherOpts) {
	const div = opts.holder
		.attr('role', 'tablist')
		.append('div')
		.style('display', 'flex')
		.style('flex-wrap', 'wrap')
		.style('gap', '4px')
	for (const sample of samples) renderSampleButton(div, sample, opts)
}

function renderSampleButton(holder: any, sample: Sample, opts: SwitcherOpts) {
	const isActive = sample == opts.active
	holder
		.append('button')
		.attr('role', 'tab')
		.attr('aria-selected', String(isActive))
		.style('padding', '3px 10px')
		.style('border', '1px solid #d1d5db')
		.style('border-radius', '4px')
		.style('cursor', 'pointer')
		.style('white-space', 'nowrap')
		.style('background', isActive ? '#e5e7eb' : '#fff')
		.style('font-weight', isActive ? '600' : null)
		.text(sample.sampleName)
		.on('click', () => choose(sample.sampleName, opts))
}

function renderDropdown(samples: Sample[], opts: SwitcherOpts) {
	opts.holder.append('label').style('margin-right', '5px').text(`Sample (${samples.length}):`)
	opts.holder
		.append('select')
		.on('change', event => choose(event.target.value, opts))
		.selectAll('option')
		.data(samples)
		.enter()
		.append('option')
		.attr('value', d => d.sampleName)
		.property('selected', d => d == opts.active)
		.text(d => d.sampleName)
}

function choose(sampleName: string, opts: SwitcherOpts) {
	if (sampleName != opts.active.sampleName) opts.onChoose(sampleName)
}
