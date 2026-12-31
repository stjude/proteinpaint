import { make_radios } from '#dom'
import { makeTermPill, copyTw, type TermPill } from './termPill'
import { testIdPrefix } from './skewer.render.shapes'
import type { ColumnContent, LoadedColumn } from './sampleColumns.data'

/*
columns on the right of the rows of tk.mode='bySample', each with one value per sample. sampleColumns.data.ts requests the
values and sampleColumns.render.ts draws them

********************** EXPORTED
validateSampleColumns()
getSampleColumns()
copySampleColumns()
getColumnWidth()
showColumnMenu()
addColumnOptions()

********************** tk.sampleColumns[]
SampleColumn objects. undefined until the user, or whoever creates the track, sets the columns, and the default is used:
expression of the gene in view, and the columns of the dataset
*/

/** order of the rows by the values of a column, for the one column that has it. without such a column, rows are in the order
 * of buildSampleRows() */
export type SortOrder = 'ascending' | 'descending'

/** width in pixels, for each way to draw the values. the default is used for one that is not set.
 * continuous: length of the axis of a barplot. discrete: width of the colored cells */
export type ColumnWidths = { continuous?: number; discrete?: number }
export type ColumnMode = keyof ColumnWidths

/** expression of a gene in the view range. another gene is chosen on going to another locus.
 * gene: chosen by the user, and is used for as long as it is in the view range */
export type AutoGeneColumn = { kind: 'autoGene'; gene?: string; sort?: SortOrder; widths?: ColumnWidths }

/** a term. a barplot for q.mode=continuous, otherwise a colored cell per sample */
export type TermColumn = { kind: 'term'; tw: any; sort?: SortOrder; widths?: ColumnWidths }

export type SampleColumn = AutoGeneColumn | TermColumn

const kinds: SampleColumn['kind'][] = ['autoGene', 'term']
const sortOrders: SortOrder[] = ['descending', 'ascending']
// a barplot has a higher minimum, for its axis and label
const widthLimits: Record<ColumnMode, { default: number; min: number; max: number }> = {
	continuous: { default: 80, min: 20, max: 500 },
	discrete: { default: 14, min: 2, max: 500 }
}

/* call when initiating the track */
export function validateSampleColumns(tk) {
	if (tk.sampleColumns === undefined) return
	if (!Array.isArray(tk.sampleColumns)) throw new Error('tk.sampleColumns is not array')
	for (const c of tk.sampleColumns) {
		if (!kinds.includes(c?.kind)) throw new Error('unknown kind of tk.sampleColumns[]')
		if (c.kind == 'term' && !c.tw) throw new Error('tw missing from tk.sampleColumns[]')
		if (c.sort !== undefined && !sortOrders.includes(c.sort)) throw new Error('unknown sort of tk.sampleColumns[]')
		if (c.widths) validateWidths(c.widths)
	}
	if (tk.sampleColumns.filter(c => c.sort).length > 1) throw new Error('more than one of tk.sampleColumns[] has sort')
}

export function getSampleColumns(tk): SampleColumn[] {
	if (tk.sampleColumns) return tk.sampleColumns
	return [...(hasExpression(tk) ? [{ kind: 'autoGene' as const }] : []), ...getDatasetColumns(tk)]
}

/* a copy to give to another track, or to keep in state. undefined when the default is used */
export function copySampleColumns(tk): SampleColumn[] | undefined {
	return tk.sampleColumns?.map((c: SampleColumn) => {
		const copy = c.kind == 'term' ? { ...c, tw: copyTw(c.tw) } : { ...c }
		if (c.widths) copy.widths = { ...c.widths }
		return copy
	})
}

export function getColumnWidth(column: SampleColumn, mode: ColumnMode): number {
	return column.widths?.[mode] ?? widthLimits[mode].default
}

/* on clicking the header of a column */
export async function showColumnMenu(event, loaded: LoadedColumn, tk) {
	if (loaded.kind == 'autoGene') return showAutoGeneMenu(event, loaded, tk)
	if (!loaded.tw.q || !loaded.tw.term) {
		// not a valid term, which the menu of terms cannot show
		tk.menutip.clear().showunder(event.target)
		addSortOptions(loaded, tk)
		addRemoveOption(loaded.column, tk)
		return
	}
	const pill = getPill(tk)
	const api = pill.use(tw => {
		if (tw) replaceColumn(loaded.column, { kind: 'term', tw: copyTw(tw) }, tk)
		else removeColumn(loaded.column, tk)
	})
	pill.customMenuOptions.push(
		...getSortOptions(loaded).map(({ label, sort }) => ({
			label,
			callback: () => {
				pill.tip.hide()
				sortByColumn(loaded.column, sort, tk)
			}
		}))
	)
	await api.main({ ...copyTw(loaded.tw), filter: tk.filterObj })
	api.showMenu(event, event.target)
	addWidthInput(pill.tip.d.insert('div', ':first-child'), loaded, tk)
}

/* options in the menu of the samples label */
export function addColumnOptions(holder, tk) {
	const label = tk.leftlabels.doms.samples.node()
	addOption(holder, 'Add column', 'addcolumn', event => {
		tk.menutip.hide()
		getPill(tk)
			.use(tw => tw && addColumn({ kind: 'term', tw: copyTw(tw) }, tk))
			.showTree(label, event)
	})
	if (!hasExpression(tk) || getSampleColumns(tk).some(c => c.kind == 'autoGene')) return
	addOption(holder, 'Add expression of the gene in view', 'addautogene', () => {
		tk.menutip.hide()
		addColumn({ kind: 'autoGene' }, tk)
	})
}

function validateWidths(widths: ColumnWidths) {
	for (const [mode, width] of Object.entries(widths)) {
		if (!(mode in widthLimits)) throw new Error('unknown mode of tk.sampleColumns[].widths')
		if (width === undefined) continue
		if (width !== limitWidth(width, mode as ColumnMode)) throw new Error('invalid width of tk.sampleColumns[].widths')
	}
}

function showAutoGeneMenu(event, loaded: Extract<LoadedColumn, { kind: 'autoGene' }>, tk) {
	const { column, genes } = loaded
	tk.menutip.clear().showunder(event.target)
	addWidthInput(tk.menutip.d.append('div'), loaded, tk)
	if (genes.length > 1) {
		const chosen = genes.includes(column.gene!) ? column.gene : undefined
		make_radios({
			holder: tk.menutip.d
				.append('div')
				.attr('data-testid', testIdPrefix + 'samplecolumn-genes')
				.style('margin', '10px')
				.style('max-height', '200px')
				.style('overflow-y', 'auto'),
			styles: { display: 'block' },
			options: [
				{ label: 'Automatic', value: '', checked: !chosen },
				...genes.map(g => ({ label: g, value: g, checked: g == chosen }))
			],
			callback: gene => {
				tk.menutip.hide()
				replaceColumn(column, gene ? { kind: 'autoGene', gene } : { kind: 'autoGene' }, tk)
			}
		})
	}
	addSortOptions(loaded, tk)
	addRemoveOption(column, tk)
}

/* the menu stays open on changing the width, to try different ones */
function addWidthInput(holder, { column, content }: LoadedColumn, tk) {
	const mode = getContentMode(content)
	if (!mode) return
	const { min, max } = widthLimits[mode]
	const label = holder.style('margin', '10px').append('label')
	label.append('span').style('margin-right', '5px').text('Bar width')
	label
		.append('input')
		.attr('type', 'number')
		.attr('data-testid', testIdPrefix + 'samplecolumn-width')
		.attr('min', min)
		.attr('max', max)
		.attr('step', 1)
		// options of the menu of a term have an index from 1
		.attr('tabindex', 1)
		.style('width', '60px')
		.property('value', getColumnWidth(column, mode))
		.on('change', event => {
			const { value } = event.target
			// the default is used when it is blank
			const width = value === '' ? undefined : limitWidth(Number(value), mode)
			setColumnWidth(column, mode, width, tk)
			event.target.value = getColumnWidth(column, mode)
		})
}

/* undefined when there are no values to draw */
function getContentMode({ kind }: ColumnContent): ColumnMode | undefined {
	if (kind == 'message') return
	return kind == 'cells' ? 'discrete' : 'continuous'
}

function limitWidth(width: number, mode: ColumnMode): number {
	const { min, max } = widthLimits[mode]
	return Math.min(max, Math.max(min, Math.round(width)))
}

function addSortOptions(loaded: LoadedColumn, tk) {
	for (const { label, sort } of getSortOptions(loaded)) {
		addOption(tk.menutip.d, label, 'sort-' + (sort || 'none'), () => {
			tk.menutip.hide()
			sortByColumn(loaded.column, sort, tk)
		})
	}
}

/* without the order in use. sort is undefined for not sorting by the column */
function getSortOptions({ column, content }: LoadedColumn): { label: string; sort: SortOrder | undefined }[] {
	const options: { label: string; sort: SortOrder | undefined }[] = []
	if (content.kind == 'bars' || content.kind == 'ranks') {
		options.push({ label: 'Sort samples, high to low', sort: 'descending' })
		options.push({ label: 'Sort samples, low to high', sort: 'ascending' })
	} else if (content.kind == 'cells') {
		options.push({ label: 'Sort samples', sort: 'ascending' })
	}
	if (column.sort) options.push({ label: 'Do not sort samples', sort: undefined })
	return options.filter(o => !o.sort || o.sort != column.sort)
}

function addRemoveOption(column: SampleColumn, tk) {
	addOption(tk.menutip.d, 'Remove', 'removecolumn', () => {
		tk.menutip.hide()
		removeColumn(column, tk)
	})
}

function addOption(holder, text: string, testId: string, callback: (event) => void) {
	holder
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.attr('data-testid', testIdPrefix + 'samplecolumn-' + testId)
		.attr('tabindex', 0)
		.text(text)
		.on('click', callback)
}

function addColumn(column: SampleColumn, tk) {
	setColumns([...getSampleColumns(tk), column], tk)
}

/* the column is changed in place and not copied, as the menu that is still open refers to it */
function setColumnWidth(column: SampleColumn, mode: ColumnMode, width: number | undefined, tk) {
	column.widths = { ...column.widths, [mode]: width }
	setColumns(
		getSampleColumns(tk).map(c => (isSame(c, column) ? column : c)),
		tk
	)
}

/* rows stay sorted by the column, and the widths are kept, also that of the mode that is not in use */
function replaceColumn(old: SampleColumn, column: SampleColumn, tk) {
	setColumns(
		getSampleColumns(tk).map(c =>
			isSame(c, old) ? withSort(c.widths ? { ...column, widths: c.widths } : column, c.sort) : c
		),
		tk
	)
}

function sortByColumn(column: SampleColumn, sort: SortOrder | undefined, tk) {
	setColumns(
		getSampleColumns(tk).map(c => withSort(c, isSame(c, column) ? sort : undefined)),
		tk
	)
}

function withSort(column: SampleColumn, sort: SortOrder | undefined): SampleColumn {
	const copy = { ...column }
	if (sort) copy.sort = sort
	else delete copy.sort
	return copy
}

function removeColumn(column: SampleColumn, tk) {
	setColumns(
		getSampleColumns(tk).filter(c => !isSame(c, column)),
		tk
	)
}

function setColumns(columns: SampleColumn[], tk) {
	tk.sampleColumns = columns
	return tk.load()
}

/* the default auto gene column is a new object each time, and there is only one auto gene column */
function isSame(a: SampleColumn, b: SampleColumn) {
	return a === b || (a.kind == 'autoGene' && b.kind == 'autoGene')
}

/* made once per track, for isSame() to find the column that the user changes */
function getDatasetColumns(tk): TermColumn[] {
	tk.datasetColumns ??= (tk.mds.termdbConfig.mds3tkBySample?.columns || []).map(tw => ({ kind: 'term', tw }))
	return tk.datasetColumns
}

function hasExpression(tk): boolean {
	return !!tk.mds.termdbConfig.queries?.geneExpression
}

/* one instance per track, to choose a term and to edit the term of a column */
function getPill(tk): TermPill {
	tk.columnPill ??= makeTermPill(tk, {
		// same need as the color of a scatter plot: one value per sample
		usecase: { target: 'sampleScatter', detail: 'colorTW' },
		numericEditMenuVersion: ['continuous', 'discrete']
	})
	return tk.columnPill
}
