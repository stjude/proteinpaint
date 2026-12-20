import { select } from 'd3-selection'
import { icons, axisstyle, make_one_checkbox } from '#dom'
import { axisTop } from 'd3-axis'
import { format as d3format } from 'd3-format'
import { scaleLinear } from 'd3-scale'
import type { Th } from '../types/d3'
import type { AxisDomain } from 'd3-axis'
import type { TableArgs, TableBarplot, TableCell, TableColumn } from './types/table'

/** incremented input ID will guarantee no collision from using getUniqueNameOrId()*/
let idIncr = 0
/** random suffix will minimize the chance of collission of other code that
happen to use the same prefix/beginning substring for element ID  */
const randomSuffix = Math.random()
/** generate unique input name or id string */
function getUniqueNameOrId(str = 'elem') {
	return `sjpp-${str}-${idIncr++}-${randomSuffix}`
}

/*
Prints an html table, using the specified columns and rows
See the paramters in TableArgs; function has no return
*/
export function renderTable({
	columns,
	rows,
	div,
	columnButtons,
	buttons,
	buttonsToLeft,
	noButtonCallback,
	singleMode = false,
	noRadioBtn = false,
	showLines = true,
	striped = true,
	showHeader = true,
	header = {},
	maxWidth = '90vw',
	maxHeight = '40vh',
	selectedRows = [],
	selectAll = false,
	resize = false,
	selectedRowStyle = {},
	inputName = null,
	dataTestId = null,
	download = undefined,
	noAutoScroll = false,
	hoverEffects,
	afterRender,
	allowRestoreRowOrder = false,
	restoreButtonInFooter = false,
	pagination,
	footerRow
}: TableArgs) {
	validateInput()
	let _selectedRowStyle = selectedRowStyle

	/** make a shallow copy of the rows[] array to preserve the original index for the rows, not affected by sorting
	table may allow to sort rows by a column. in such case, table still needs to report original index of selected rows
	to a callback, so that the downstream code can correctly access data for the selected rows after sorting
	*/
	const rowsCopy = rows.map(i => i)

	/** Store reset functions for all sort buttons so we can reset their state when restore is clicked */
	const sortButtonResetFns: Array<() => void> = []

	function validateInput() {
		if (!columns || columns?.length == 0) throw `Missing columns data`
		if (!rows) throw `Missing rows data`
		if (!div) throw `Missing div argument`
		const lineNumsWithDataProbs: number[] = []
		for (const [i, row] of rows.entries()) {
			if (row.length != columns.length) lineNumsWithDataProbs.push(i + 1)
		}
		if (lineNumsWithDataProbs.length > 0)
			throw `Num of row objects != num of cols. Line num(s) = ${lineNumsWithDataProbs}`
		if (buttons) {
			for (const [i, btn] of buttons.entries()) {
				if (!btn.text) throw `Missing button.text in buttons, line #${i + 1}`
				if (!btn.callback) throw `Missing button.callback in buttons, line #${i + 1}`
			}
		}

		// Validate allowRestoreRowOrder can only be true when at least one column is sortable
		if (allowRestoreRowOrder) {
			const hasSortableColumn = columns.some(col => col.sortable === true)
			if (!hasSortableColumn) {
				throw `allowRestoreRowOrder can only be true when at least one column has sortable:true`
			}
		}

		// this check is disabled for now as it breaks gdc bam slicing ui
		//if (singleMode == true && (!buttons || !noButtonCallback)) throw `Missing buttons array and noButtonCallback but singleMode = true`
	}

	const uniqueInputName = inputName || getUniqueNameOrId('input')

	// Store the original row order to restore
	const originalRows = rows.map(i => i)

	const parentDiv = div.append('div').style('background-color', 'white').style('display', 'inline-block')

	// Create restore button container (will be shown/hidden based on sort state)
	// If restoreButtonInFooter is true, we'll create it later with the footer buttons
	let restoreButtonDiv: any
	let restoreButton: any
	if (allowRestoreRowOrder && !restoreButtonInFooter) {
		restoreButtonDiv = div
			.append('div')
			.style('display', 'none') // Initially hidden
			.style('padding', '5px')
			.style('vertical-align', 'top')

		restoreButton = restoreButtonDiv
			.append('button')
			.text('Restore row order')
			.attr('data-testid', 'sjpp-table-restore-button')
			.on('click', () => {
				// Restore original row order
				restoreButtonDiv.style('display', 'none')

				const checked = getCheckedRowIndex()
				const idxMap = new Map(rowsCopy.map((val, idx) => [val, idx]))
				selectedRows = checked.map(i => originalRows.findIndex((v: TableCell[]) => idxMap.get(v) === i))

				/** Must override caller setting once user selects row(s) */
				if (selectedRows.length) selectAll = false

				// Reset all sort button states
				for (const resetFn of sortButtonResetFns) resetFn()

				rows = originalRows.map(i => i) // Create a copy
				updateRows()
			})
	}

	if (download) {
		const downloadDiv = div
			.append('div')
			.style('display', 'inline-block')
			.style('padding', '5px')
			.style('vertical-align', 'top')

		icons['download'](downloadDiv, {
			width: 15,
			height: 15,
			title: 'Download table',
			handler: () => {
				// no fileName supplied -> let downloadTable's date-stamped default apply. '' has to
				// become undefined for the default parameter to fire; otherwise link.download is empty
				// and the browser names the file after the data: url
				downloadTable(rows, columns, download.fileName || undefined)
			}
		})
	}

	if (resize) {
		if (rows.length > 15) parentDiv.style('height', maxHeight)
		parentDiv.style('max-width', maxWidth)
		parentDiv.style('resize', 'both')
	} else {
		parentDiv.style('max-height', maxHeight).style('max-width', maxWidth)
		if (columns.length > 2) parentDiv.style('resize', 'horizontal')
	}
	parentDiv.attr('class', 'sjpp_show_scrollbar')

	const table = parentDiv.append('table').style('width', '100%')

	if (dataTestId) {
		table.attr('data-testid', dataTestId)
	}
	// should not use "fixed", it does not make sense to force equal width of all columns. also sample name column is a bit longer than most fields but we do want it to be entirely visible
	//.style('table-layout', 'fixed')

	// header div
	const thead = table
		.append('thead')
		.style('position', 'sticky')
		.style('top', '0')
		.style('background-color', 'white')
		.style('padding', '5px')

	const theadRow = thead.append('tr')
	if (showLines) theadRow.append('td').style('width', '1vw')

	if (buttons || noButtonCallback) {
		// rows are clickable
		if (noRadioBtn) {
			// should be in singleMode and do not want to show radio buttons
		} else {
			// create column for radio button
			const cell = theadRow.append('td').attr('class', 'sjpp_table_header').style('width', '1.5vw')
			if (!singleMode) {
				make_one_checkbox({
					holder: cell,
					checked: selectAll,
					testid: 'sjpp-table-checkall',
					callback: checked => {
						const nodes = tbody.selectAll('input[type=checkbox]').nodes() // must restrict to type=checkbox and avoid selecting color button <input>
						tbody.selectAll('input').property('checked', checked)
						if (buttons) updateButtons()
						if (noButtonCallback) for (const [i, node] of nodes.entries()) noButtonCallback(i, node)
					}
				})
				if (!showHeader)
					theadRow.append('th').text('Check/Uncheck All').attr('class', 'sjpp_table_header sjpp_table_item')
			}
		}
	}

	if (columnButtons && columnButtons.length > 0) {
		const th = theadRow.append('th').text('Actions').attr('class', 'sjpp_table_item sjpp_table_header')
		if (header?.style) {
			for (const k in header.style) th.style(k, header.style[k])
		}
	}

	if (showHeader) {
		for (const [i, c] of columns.entries()) {
			const th = theadRow.append('th').attr('class', 'sjpp_table_item sjpp_table_header')
			if (c.headerTestId) th.attr('data-testid', c.headerTestId)
			if (c.labelVertical) {
				th.style('vertical-align', 'bottom')
				th.append('span')
					.text(c.label)
					.style('display', 'inline-block')
					.style('writing-mode', 'vertical-rl')
					.style('text-orientation', 'mixed')
					.style('transform', 'rotate(180deg)')
					.style('white-space', 'nowrap')
			} else {
				th.text(c.label)
			}
			if (c.width) th.style('width', c.width)
			if (c.tooltip) th.attr('title', c.tooltip)
			if (header?.allowSort) {
				//Only create sort button for columns with data
				//(i.e. not html columns)
				if (c.sortable) addSort(th, i)
			}
			if (header?.style) {
				for (const k in header.style) th.style(k, header.style[k])
			}
			if (c.barplot) {
				// barplot column
				th.text('') // quick fix; th.text() has been assigned above in order that sort button can show. here clear the text to render axis svg instead
				prepareBarPlot(c.barplot, i, rows)
				drawBarplotAxis(c, th)
				if (c.sortable) addSort(th, i) //Add the sort after the scale and title is created
				continue
			}
		}
	}

	const tbody = table.append('tbody')

	if (footerRow) {
		// one cell for all of the columns: the line number, radio button and actions columns, and the data columns
		const numColumns =
			(showLines ? 1 : 0) +
			((buttons || noButtonCallback) && !noRadioBtn ? 1 : 0) +
			(columnButtons?.length ? 1 : 0) +
			columns.length
		// sticky like the header, so that it is seen without scrolling to the last row
		const td = table
			.append('tfoot')
			.style('position', 'sticky')
			.style('bottom', '0')
			.style('background-color', 'white')
			.append('tr')
			.append('td')
			.attr('colspan', numColumns)
			.attr('data-testid', 'sjpp-table-footer-row')
			.text(footerRow.text)
		if (footerRow.className) td.attr('class', footerRow.className)
	}

	// Pagination state (only used when `pagination` is set)
	const pageSizeOptions = pagination?.pageSizeOptions || [10, 25, 50, 100]
	let pageSize = pagination?.pageSize ?? pageSizeOptions[0]
	let currentPage = pagination?.currentPage ?? 1

	function getPageSlice() {
		if (!pagination) return { startIdx: 0, slice: rows }
		const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
		if (currentPage > totalPages) currentPage = totalPages
		if (currentPage < 1) currentPage = 1
		const startIdx = (currentPage - 1) * pageSize
		return { startIdx, slice: rows.slice(startIdx, startIdx + pageSize) }
	}

	function updateRows() {
		tbody.selectAll('tr').remove()
		const { startIdx, slice } = getPageSlice()
		for (const [sliceIdx, row] of slice.entries()) {
			const rowIdx = pagination ? startIdx + sliceIdx : sliceIdx
			let checkbox
			const tr = tbody
				.append('tr')
				.attr('class', 'sjpp_row_wrapper')
				.attr('tabindex', 0)
				.attr('data-testid', row.testId ?? 'sjpp-table-row-item')
			if (striped && rowIdx % 2 == 1) tr.style('background-color', 'rgb(245,245,245)')

			// by default, assume that the first data cell with text should be used to label the input to its left,
			// and should create an element id on it as needed
			const labelCell = row.find(c => c.value !== '')
			// for Section 508 compliance: always create an aria-labelledby attribute on an input
			// NOTE: a title attribute, wrapping with a label element, or other solutions are possible,
			// but using aria-labelled by is less likely to conflict with existing elem attributes or layout
			// derive the reference from the label cell itself, so an existing id is reused instead of
			// duplicated and a generated id is always attached to the cell it points to
			const ariaLabelledBy = row.ariaLabelledBy || labelCell?.elemId || getUniqueNameOrId('td')
			if (!row.ariaLabelledBy && labelCell && !labelCell.elemId) labelCell.elemId = ariaLabelledBy

			if (buttons || noButtonCallback) {
				const clickHandler = (e: any) => {
					// fix for clicking on <a> check/unchecking box to the left
					if (e.target.tagName == 'A' || e.target.tagName == 'BUTTON' || e.target.tagName === 'INPUT') {
						e.stopPropagation()
						return
					}
					if (e.target !== checkbox.node()) {
						if (singleMode)
							//not a checkbox
							checkbox.node().checked = true
						else checkbox.node().checked = !checkbox.node().checked
						checkbox.dispatch('change')
					}
				}
				tr.on('click', clickHandler)
				tr.on('keydown', event => {
					// ignore this event if it bubbled up from a descendant element
					if (event.target.tagName != 'TR') return
					if (event.key == 'Enter') clickHandler(event)
				})
			}

			if (showLines) {
				tr.append('td')
					.text(rowIdx + 1)
					.style('text-align', 'center')
					.style('width', '1vw')
					.style('font-size', '0.8rem')
			}

			if (buttons || noButtonCallback) {
				const td = tr.append('td').style('width', '1.5vw').style('float', 'center')
				if (noRadioBtn) {
					// should be in singleMode and do not want to show radio buttons for cleaner look. <input> elements are still rendered since "checkbox" element is required for selection. thus simply hide <td>.
					td.style('display', 'none')
				}
				const checkboxValue = rowsCopy.findIndex(r => row == r)
				checkbox = td
					.append('input')
					.attr('type', singleMode ? 'radio' : 'checkbox')
					.attr('name', uniqueInputName)
					.attr('value', checkboxValue)
					.attr('aria-labelledby', ariaLabelledBy)
					.property('checked', selectAll || selectedRows.includes(rowIdx))
					.on('change', () => {
						if (buttons) updateButtons()
						else noButtonCallback!(rowIdx, checkbox.node())

						const checked = checkbox.property('checked')
						for (const key in _selectedRowStyle) {
							tr.style(key, checked ? _selectedRowStyle[key] : '')
						}
					})
				if (noAutoScroll) {
					// this setting prevents auto scrolling. this is needed due to an unresolved defect that on showing a small table e.g. categorical tvs, the page scrolls undesirably
					// Edgar's comment: so the fix should just be to take the table height/table cell screen position into account. Somehow, scrollIntoView() is not accurate for the embedded table row
				} else {
					// table is allowed to auto scroll to selected rows. this is desirable to auto-show selected rows from a large table
					//Do not scroll when all rows are selected. Problem appears when sorting.
					if (selectedRows.length != rows.length && rowIdx === selectedRows[0] && tr.node()) {
						// if there is at least one selected row (but not all rows are selected),
						// scroll to the  table row,so that it's visible and obvious to the user
						// which rows are pre-selected
						setTimeout(() => {
							tr.node()?.scrollIntoView({ behavior: 'smooth', block: 'center' })
						}, 500)
					}
				}

				const checked = checkbox.property('checked')
				for (const key in selectedRowStyle) {
					tr.style(key, checked ? selectedRowStyle[key] : '')
				}
			}
			if (columnButtons && columnButtons.length > 0) {
				const td = tr.append('td').attr('class', 'sjpp_table_item')
				// Assuming x is your variable
				for (const button of columnButtons) {
					button.button = td
						.append('button')
						.style('white-space', 'normal')
						.text(button.text)
						.on('click', event => button.callback(event, rowIdx))
					if (button.dataTestId) {
						button.button.attr('data-testid', button.dataTestId)
					}
					if (button.class) button.button.attr('class', button.class)
					if ('disabled' in button) button.button.node().disabled = button.disabled!(rowIdx)
				}
			}
			for (const [colIdx, cell] of row.entries()) {
				const td = tr
					.append('td')
					.attr('id', cell.elemId || null)
					.attr('class', 'sjpp_table_item')
					.attr('data-testid', cell.dataTestId || 'sjpp-table-cell-item')

				// attach <td> for external code to modify
				cell.__td = td

				const column = columns[colIdx]

				if (column.barplot) {
					if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
						drawBarplotInCell(cell.value, td, column.barplot)
					} else if (cell.value != null && cell.value !== '') {
						/* a value no bar can express: ±Infinity, or a label like '∞' or 'NA' that the
						caller substituted for one. Falling through to text keeps it visible -- drawing
						nothing left a blank cell indistinguishable from a missing value. */
						td.text(cell.value)
					}
					continue
				}

				// column is not barplot
				if (column.editCallback && cell.value) {
					td.on('click', (event: MouseEvent) => {
						event.stopImmediatePropagation()
						const isEdit = td.select('input').empty()
						if (!isEdit) return
						td.html('')
						const input = td
							.append('input')
							.attr('value', cell.value)
							.on('change', () => {
								const value = input.node().value
								cell.value = value
								td.text(cell.value)
								column.editCallback!(rowIdx, cell)
							})
						input.node().focus()
						input.node().select()
					})
				}
				if (column.width) td.style('width', column.width)
				if (column.align) td.style('text-align', column.align)

				if (column.nowrap) td.style('white-space', 'nowrap')
				if (cell.url) {
					td.append('a')
						.text(cell.value || cell.value == 0 ? cell.value : cell.url) //Fix for if .value missing, url does not display
						.attr('href', cell.url)
						.attr('target', '_blank')
						// prevent reverse tabnabbing: the opened page must not get window.opener, nor the referrer
						.attr('rel', 'noopener noreferrer')
				} else if (cell.button) {
					// the click of a <button> is not a click of the row, see clickHandler above
					const { onClick, title, dataTestId } = cell.button
					td.append('button')
						.attr('title', title || null)
						.attr('data-testid', dataTestId || null)
						.style('white-space', 'normal')
						.text(cell.value ?? '')
						.on('click', (event: MouseEvent) => onClick(event))
				} else if (cell.html) {
					td.html(cell.html)
				} else if ('value' in cell) {
					td.text(cell.value)
					if (cell.color) td.style('color', cell.color)
				} else if (cell.color) {
					if (cell.disabled) {
						td.style('background-color', cell.color)
					} else {
						const input = td
							.append('input')
							.attr('type', 'color')
							.attr('value', cell.color)
							.on('change', () => {
								const color = input.node().value
								cell.color = color
								if (column.editCallback) column.editCallback(rowIdx, cell)
							})
					}
				} else if (column.fillCell) {
					column.fillCell(td, rowIdx)
				}
			}
			//Table code may update when the caller code does not (e.g. sorting)
			//Added event listeners in caller code will be lost when the rows update.
			//Allows for hover effects to remain consistent when the rows are updated.
			if (hoverEffects) hoverEffects(tr, row)
		}
		if (afterRender) afterRender()
	}

	updateRows()

	// Pagination controls (rendered below the table)
	let pagerDiv: any
	let pagerInfo: any
	let pagerNav: any
	let pageSizeSelect: any

	function renderPager() {
		if (!pagination) return
		pagerNav.selectAll('*').remove()
		const total = rows.length
		const totalPages = Math.max(1, Math.ceil(total / pageSize))
		if (currentPage > totalPages) currentPage = totalPages
		if (currentPage < 1) currentPage = 1
		const startIdx = (currentPage - 1) * pageSize
		const endIdx = Math.min(startIdx + pageSize, total)
		pagerInfo.text(
			total === 0
				? 'Showing 0 entries'
				: `Showing ${(
						startIdx + 1
				  ).toLocaleString()} to ${endIdx.toLocaleString()} of ${total.toLocaleString()} entries`
		)

		const goTo = (p: number) => {
			if (p < 1 || p > totalPages || p === currentPage) return
			currentPage = p
			updateRows()
			renderPager()
			pagination!.onChange?.({ currentPage, pageSize })
		}

		const addBtn = (label: string, page: number, opts: { disabled?: boolean; active?: boolean } = {}) => {
			const btn = pagerNav
				.append('button')
				.text(label)
				.style('margin', '0 2px')
				.style('padding', '3px 8px')
				.style('border', '1px solid #ccc')
				.style('background-color', opts.active ? '#000' : 'white')
				.style('color', opts.active ? 'white' : opts.disabled ? '#999' : '#000')
				.style('cursor', opts.disabled ? 'not-allowed' : 'pointer')
				.style('border-radius', '3px')
			if (opts.disabled) btn.attr('disabled', 'disabled')
			else btn.on('click', () => goTo(page))
			return btn
		}

		const addEllipsis = () => {
			pagerNav.append('span').text('…').style('margin', '0 4px').style('color', '#999')
		}

		addBtn('Previous', currentPage - 1, { disabled: currentPage === 1 })

		const pages = new Set<number>()
		pages.add(1)
		pages.add(totalPages)
		for (let p = currentPage - 2; p <= currentPage + 2; p++) {
			if (p >= 1 && p <= totalPages) pages.add(p)
		}
		const ordered = [...pages].sort((a, b) => a - b)
		let prev = 0
		for (const p of ordered) {
			if (prev && p - prev > 1) addEllipsis()
			addBtn(String(p), p, { active: p === currentPage })
			prev = p
		}

		addBtn('Next', currentPage + 1, { disabled: currentPage === totalPages })
	}

	if (pagination) {
		pagerDiv = parentDiv
			.append('div')
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('justify-content', 'space-between')
			.style('flex-wrap', 'wrap')
			.style('padding', '8px 4px')
			.style('font-size', '0.9em')

		const left = pagerDiv.append('div').style('display', 'flex').style('align-items', 'center').style('gap', '8px')
		left.append('span').text('Show')
		pageSizeSelect = left
			.append('select')
			.style('padding', '2px 4px')
			.on('change', function (this: HTMLSelectElement) {
				pageSize = Number(this.value)
				currentPage = 1
				updateRows()
				renderPager()
				pagination!.onChange?.({ currentPage, pageSize })
			})
		for (const opt of pageSizeOptions) {
			pageSizeSelect
				.append('option')
				.attr('value', opt)
				.property('selected', opt === pageSize)
				.text(opt)
		}
		left.append('span').text('entries')

		pagerInfo = pagerDiv.append('div')
		pagerNav = pagerDiv.append('div')

		renderPager()
	}

	// Create footer div if we have buttons OR if restore button should be in footer
	if (buttons || (allowRestoreRowOrder && restoreButtonInFooter)) {
		const footerDiv = div
			.append('div')
			.insert('div')
			.style('display', 'inline-block')
			.style('float', buttonsToLeft ? 'left' : 'right')
			.style('padding-bottom', '5px')

		// Add restore button to footer if requested (so button is grouped with other action buttons instead of separately below the table)
		if (allowRestoreRowOrder && restoreButtonInFooter) {
			restoreButton = footerDiv
				.append('button')
				.text('Restore row order')
				.attr('data-testid', 'sjpp-table-restore-button')
				.style('display', 'none') // Initially hidden
				.on('click', () => {
					// Restore original row order
					restoreButton.style('display', 'none')

					const checked = getCheckedRowIndex()
					const idxMap = new Map(rowsCopy.map((val, idx) => [val, idx]))
					selectedRows = checked.map(i => originalRows.findIndex((v: TableCell[]) => idxMap.get(v) === i))

					/** Must override caller setting once user selects row(s) */
					if (selectedRows.length) selectAll = false

					// Reset all sort button states
					for (const resetFn of sortButtonResetFns) resetFn()

					rows = originalRows.map(i => i) // Create a copy
					updateRows()
				})
		}

		if (buttons) {
			for (const bCfg of buttons) {
				bCfg.button = footerDiv
					.append('button')
					.text(bCfg.text)
					.style('margin', '10px 10px 0 0')
					.on('click', () => {
						bCfg.callback(getCheckedRowIndex(), bCfg.button.node())
					})
				if (bCfg.class) bCfg.button.attr('class', bCfg.class)
				if (bCfg.dataTestId) bCfg.button.attr('data-testid', bCfg.dataTestId)
				bCfg.button.node().disabled = selectedRows.length == 0 && !selectAll
			}

			// call function to update buttons with .onChange(), so their text can reflect default checkbox selection
			updateButtons()
		}
	}

	function updateButtons() {
		if (!buttons) return
		const idxlst = getCheckedRowIndex()
		for (const b of buttons) {
			b.button.node().disabled = idxlst.length == 0
			if (b.onChange) b.onChange(idxlst, b.button.node())
		}
	}

	/** Returns the index from the original input array
	 * (captured in rowsCopy) not the current array index. */
	function getCheckedRowIndex() {
		const checkboxes = tbody.selectAll('input:checked')
		const idxlst: number[] = []
		if (!checkboxes.empty()) {
			checkboxes.each((d, i, nodes) => {
				const node = nodes[i]
				idxlst.push(Number.parseInt(node.value))
			})
		}
		return idxlst
	}

	function addSort(th: Th, i: number) {
		const callback = (isAscending: boolean) => sortTableCallBack(i, rows, isAscending)
		const updateTable = (newRows: TableCell[][]) => {
			const checked = getCheckedRowIndex()
			const idxMap = new Map(rowsCopy.map((val, idx) => [val, idx]))
			selectedRows = checked.map(i => newRows.findIndex((v: TableCell[]) => idxMap.get(v) === i))

			/** Must override caller setting once user selects row(s) */
			if (selectedRows.length) selectAll = false

			rows = newRows
			updateRows()
			if (pagination) {
				currentPage = 1
				renderPager()
				pagination.onChange?.({ currentPage, pageSize })
			}

			// Show restore button when table is sorted (and allowRestoreRowOrder is true)
			if (allowRestoreRowOrder) {
				if (restoreButtonInFooter && restoreButton) {
					restoreButton.style('display', 'inline-block')
				} else if (restoreButtonDiv) {
					restoreButtonDiv.style('display', 'block')
				}
			}
		}
		const resetFn = createSortButton(th, callback, updateTable)
		sortButtonResetFns.push(resetFn)
	}

	const api = {
		update(opts) {
			if (opts.selectedRowStyle) {
				_selectedRowStyle = opts.selectedRowStyle
				const trs = tbody.selectAll('tr')
				for (const key in _selectedRowStyle) {
					trs.style(key, function (this: any) {
						return select(this).select('td input').property('checked') ? _selectedRowStyle[key] : ''
					})
				}
			}
		}
	}

	return api
}

/** utf-8 byte order mark, written as an escape rather than the literal character so it is visible
 * to anyone reading this file. See its use in downloadTable(). */
const BOM = '\ufeff'

/** YYYY-MM-DD in the viewer's own timezone, for stamping downloaded filenames.
 *
 * Deliberately not `toISOString().split('T')[0]`, which is UTC: anyone west of Greenwich
 * downloading in the evening gets tomorrow's date on the file, and the stamp then disagrees with
 * the date their own filesystem puts on it. Built from the local getters rather than
 * toLocaleDateString('en-CA') so the format cannot shift with ICU locale data. */
export function fileDateStamp(d = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0')
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Downloads table data as a TSV (Tab-Separated Values) file.
 *
 * @param {Array<Array<Cell>>} rows - Array of rows, where each row is an array of cell objects.
 *        Each cell object can have one of the following properties:
 *        - value: The primary content to display (can be string, number, including 0)
 *        - url: A URL to be used if value is not present
 *        - color: A color value to be used if neither value nor url is present
 * @param {Array<TableColumn>} cols - Array of column definition objects.
 *        Each column object must have:
 *        - label: string - The header text for the column
 * @param {string} [filename] - Optional custom filename. Defaults to table-YYYY-MM-DD.tsv; callers
 *        with a more specific name should pass one, since a folder of "table.tsv (3)" is useless.
 * @param {string} [note] - Optional one-line caveat, written above the header as a '#' comment.
 *        For what a reader must know to interpret the file (e.g. that the rows are a truncated
 *        subset), not for provenance trivia.
 *
 * @example
 * // Basic usage
 * const rows = [
 *   [{ value: "John" }, { value: 25 }, { value: "New York" }],
 *   [{ value: "Jane" }, { value: 0 }, { value: "Boston" }]
 * ];
 * const cols = [
 *   { label: "Name" },
 *   { label: "Age" },
 *   { label: "City" }
 * ];
 * await downloadTable(rows, cols, "users.tsv");
 *
 * @example
 * // Using different cell property types
 * const rows = [
 *   [{ value: "Doc" }, { url: "https://example.com" }, { color: "#FF0000" }]
 * ];
 * const cols = [
 *   { label: "Name" },
 *   { label: "Link" },
 *   { label: "Color" }
 * ];
 * await downloadTable(rows, cols);
 *
 * @returns {Promise<void>} - The function creates and triggers a download in the browser
 */
export async function downloadTable(rows, cols, filename = `table-${fileDateStamp()}.tsv`, note?: string) {
	const cellValue = cell => {
		// Check for cell.value existence to properly handle zero values
		if ('value' in cell) return cell.value
		if (cell.url) return cell.url
		if (cell.color) return cell.color
		return ''
	}

	/* RFC 4180 quoting, with tab as the delimiter: a value carrying a tab or newline would
	otherwise split its row into extra columns or extra rows, silently shifting every field after
	it. Quote when the value holds a tab, newline or double quote, and double any inner quotes.
	Excel, pandas (read_csv sep='\t') and R (read.delim) all read this back correctly. A value
	merely containing a quote is quoted too -- parsers treat a field opening with " as quoted. */
	const escapeCell = (v: any) => {
		const s = String(v ?? '')
		return /[\t\r\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
	}

	/* A caller-supplied note goes above the header as a '#' comment -- the convention vcf, gtf and bed
	all use, and what R's read.delim skips by default. Only pass one for something a reader must know
	to interpret the file correctly (that it is truncated, say); it does cost a `comment='#'` in
	pandas, so a file that says nothing important should say nothing at all. Newlines are stripped so
	the note cannot become a second line and shift the header. */
	const header = cols.map(column => escapeCell(column.label)).join('\t')
	const noteLine = note ? `# ${note.replace(/[\r\n]+/g, ' ')}\n` : ''

	// join rather than append: a trailing tab on every line reads as an extra empty column in
	// excel and pandas alike
	const lines =
		noteLine + [header, ...rows.map(row => row.map(cell => escapeCell(cellValue(cell))).join('\t'))].join('\n') + '\n'

	/* Create and trigger download. The leading BOM is required: without it excel on windows decodes
	the file with the system codepage, and utf-8 in the content -- column labels like
	"log₂(fold-change)", non-ascii sample names -- arrives as mojibake. R's read.delim strips it and
	pandas' C parser strips it, but python's own csv module does not: open(p, encoding='utf-8') makes
	the first header '\ufeffGene'. Read these with encoding='utf-8-sig', which is a no-op on a file
	without a BOM. */
	const dataStr = 'data:text/tsv;charset=utf-8,' + encodeURIComponent(BOM + lines)
	const link = document.createElement('a')
	link.setAttribute('href', dataStr)
	// If you don't know the name or want to use
	// the webserver default set name = ''
	link.setAttribute('download', filename)
	document.body.appendChild(link)
	link.click()
	link.remove()
}

/** Toggles between ascending and descending sort
 * Returns a reset function to reset the sort state */
function createSortButton(th: Th, callback, updateTable) {
	let isAscending = false
	const sortDiv = th.append('div').style('display', 'inline-block').attr('class', 'sjpp-table-sort-button')
	icons['updown'](sortDiv, {
		handler: () => {
			isAscending = !isAscending
			const newRows = callback(isAscending)
			updateTable(newRows)
		}
	})
	// Return a function to reset this sort button's state
	return () => {
		isAscending = false
	}
}

/** Detects the type of values in a column and sorts accordingly */
export function sortTableCallBack(i: number, rows: any, isAscending: boolean) {
	/** Some values always returned as strings may be numeric values
	 * (e.g. file names used as either alphanumeric or numeric ids).
	 * In the latter case, sorting fails.
	 * Detect such columns and sort the value as numbers */
	let allNumStrs = true
	for (let r = 0; r < rows.length; r++) {
		const v = rows[r][i].value
		if (typeof v !== 'string' || !Number.isFinite(+v)) {
			allNumStrs = false
			break
		}
	}
	const newRows = rows.sort((a: TableCell, b: TableCell) => {
		const aVal = a[i].value
		const bVal = b[i].value

		if ((aVal == null && aVal !== 0) || (bVal == null && bVal !== 0)) return 0
		// numbers
		if (typeof aVal === 'number' && typeof bVal === 'number') {
			return isAscending ? aVal - bVal : bVal - aVal
		}
		// numeric strings, detected above
		if (allNumStrs) {
			const aNum = +aVal
			const bNum = +bVal
			return isAscending ? aNum - bNum : bNum - aNum
		}
		// regular strings
		if (typeof aVal === 'string' && typeof bVal === 'string') {
			return isAscending ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal)
		}
		return 0
	})
	return newRows
}

function prepareBarPlot(cb: TableBarplot, i: number, rows: any) {
	if (!cb.axisWidth) cb.axisWidth = 130
	if (!cb.colorPositive) cb.colorPositive = '#d49353'
	if (!cb.colorNegative) cb.colorNegative = '#5256d1'
	if (!cb.xpadding) cb.xpadding = 5
	let min: number | null = null,
		max: number | null = null
	for (const r of rows) {
		const v = r[i].value
		if (!Number.isFinite(v)) continue // ignore invalid value
		if (min == null) {
			min = v
			max = v
		} else {
			min = Math.min(min as number, v)
			max = Math.max(max as number, v)
		}
	}
	if (min !== null && max !== null && min < 0 && max > 0) {
		// force equal span on both sides
		const a = Math.max(-min, max)
		min = -a
		max = a
	}
	cb.scale = scaleLinear()
		.domain([min ?? 0, max ?? 0])
		.range([0, cb.axisWidth])
}

function drawBarplotAxis(c: TableColumn, th: any) {
	const cb = c.barplot! // assert it is truthy
	const labfontsize = 14
	const ypad = 5 // padding between axis label and axis
	const tickfontsize = 12
	const ticksize = 4 // where is ticksize applied in axis?
	const svg = th
		.append('svg')
		.attr('width', 2 * (cb.xpadding || 0) + (cb.axisWidth || 0))
		.attr('height', labfontsize + ypad + tickfontsize + ticksize + 1) // plus 1 so axis bottom line can fully show
	const axis = axisTop(cb.scale).ticks(cb.tickCount || 4)
	if (cb.tickFormat) axis.tickFormat(d3format(cb.tickFormat) as (domainValue: AxisDomain, index: number) => string)

	axisstyle({
		axis: svg
			.append('g')
			.attr('transform', `translate(0,${labfontsize + ypad + tickfontsize + ticksize})`)
			.call(axis),
		color: 'black',
		showline: true
	})
	svg
		.append('text')
		.attr('fill', 'black')
		.attr('font-size', labfontsize)
		.attr('text-anchor', 'middle')
		.text(c.label)
		.attr('x', (cb.xpadding || 0) + (cb.axisWidth || 0) / 2)
		.attr('y', labfontsize)
}

function drawBarplotInCell(value: number, td: any, c: TableBarplot) {
	if (!Number.isFinite(value)) return
	const [min, max] = c.scale.domain()
	let x1, x2, color
	if (min >= 0) {
		// all positive values
		x1 = 0 // bar starts at left and extends to right
		x2 = c.scale(value)
		color = c.colorPositive
	} else if (max <= 0) {
		// all neg values
		x2 = c.axisWidth //bar starts at right and extends to left
		x1 = c.scale(value)
		color = c.colorNegative
	} else {
		const x0 = c.scale(0)
		const xv = c.scale(value)
		x1 = Math.min(x0, xv)
		x2 = Math.max(x0, xv)
		color = value > 0 ? c.colorPositive : c.colorNegative
	}
	const height = 14
	td.append('svg')
		.style('margin-top', '4px') // poor fix for the svg to appear in middle of <td> vertically
		.attr('width', 2 * (c.xpadding ?? 0) + (c.axisWidth ?? 0))
		.attr('height', height)
		.append('rect')
		.attr('data-testid', 'sjpp-table-barplot-item')
		.attr('x', x1)
		.attr('y', 0)
		.attr('width', Math.max(1, x2 - x1)) // avoid bar width of fraction of pixel
		.attr('height', height)
		.attr('fill', color)
}
