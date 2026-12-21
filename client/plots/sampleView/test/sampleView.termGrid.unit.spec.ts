import tape from 'tape'
import { select } from 'd3-selection'
import { rgb } from 'd3-color'
import type { SampleTermGridCell, SampleTermGridData } from '#types'
import {
	getTermGridTool,
	getDefaultMode,
	getCellColor,
	getLevelDomain,
	getDetailItems,
	isSameSelection,
	getRowValueLabel,
	getFaceCellSize,
	getTrackScale,
	getRowBarScale,
	getRowBar,
	getFaceCaption,
	formatValue,
	getCompareText,
	getHigherThanText,
	getRangeText,
	renderFace,
	renderExpanded
} from '../sampleView.termGrid.ts'
import { getSampleTools } from '../sampleView.tiles.ts'

/*
Tests:
	getSampleTools(): one tool per grid of the dataset, after those of the term collections
	tool.load(): requests the grid of the sample with the filter
	tool.load(): a sample without a value has no tile, and an error is thrown
	getDefaultMode()
	getCellColor(): compare mode, by the percent of the other samples below
	getCellColor() and getLevelDomain(): level mode, by the value
	getDetailItems(): the values of a column and of a row, and those of the rows by themselves
	isSameSelection() and getRowValueLabel()
	getFaceCellSize()
	getTrackScale()
	formatValue() and the texts of a value
	renderFace(): a cell per cell of the grid, the caption and the legend
	renderFace(): a sample without other samples to compare with
	renderFace(): a grid of more columns or rows than the pixels of the face
	renderExpanded(): the heatmap, the names, the row values and the legend
	renderExpanded(): a click lists the values of a column or a row
	renderExpanded(): the heading of the bars lists the value of each row by itself
	renderExpanded(): the list is a table with headers
	renderExpanded(): the keyboard lists the values of a column or a row, and the focus is kept
	getRowBarScale() and getRowBar()
	renderExpanded(): the bars of negative row values
	renderExpanded(): the mode colors the cells, and is kept with the selection when the tile is opened again
	renderExpanded(): the tooltip of a cell and of a row value
	renderExpanded(): a sample without other samples, and a grid without row values
*/

const TESTID = 'sjpp-sampleview-termgrid'

/** a cell with a reference of 100 other samples: percentile is the percent of them below the value, none of them
 * having the value */
function cell(value: number, percentile: number): SampleTermGridCell {
	return { value, reference: { n: 100, p05: 0.1, median: 0.5, p95: 2, lower: percentile, percentile } }
}

/** two cell types by three markers: cell type B has no value of m3 and none of its own, and its m2 has no reference */
function getData(): SampleTermGridData {
	return {
		rowLabel: 'Cell type',
		columnLabel: 'Marker',
		rows: ['A', 'B'],
		columns: ['m1', 'm2', 'm3'],
		unit: 'mean arcsinh',
		rowValueLabel: 'Fraction of cells',
		cells: [
			[cell(0.5, 0), cell(2, 50), cell(4, 100)],
			[cell(1, 75), { value: 3, reference: null }, null]
		],
		rowCells: [cell(0.25, 90), null]
	}
}

/** the same values without other samples to compare with */
function getUncomparedData(): SampleTermGridData {
	const data = getData()
	for (const row of data.cells) for (const c of row) if (c) c.reference = null
	data.rowCells[0]!.reference = null
	return data
}

function getHolder(width = 900) {
	return select(document.body).append('div').style('width', `${width}px`)
}

function getNodes(holder: any, id: string): HTMLElement[] {
	return holder.selectAll(`[data-testid="${TESTID}-${id}"]`).nodes()
}

function getTexts(holder: any, id: string) {
	return getNodes(holder, id).map(n => n.textContent)
}

/** the own text of the nodes, without that of the tooltip (title) of each */
function getLabels(holder: any, id: string) {
	return getNodes(holder, id).map(n => n.firstChild!.textContent)
}

/** the fill of each cell, as rgb(r, g, b) */
function getFills(holder: any) {
	return getNodes(holder, 'cell').map(n => rgb(n.getAttribute('fill')!).formatRgb())
}

function click(node: Element) {
	node.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

/** presses and releases a key on a node; returns whether the key keeps its own effect, e.g. the space bar to
 * scroll. The key is released on what has the focus by then, as in a browser */
function press(node: Element, key: string): boolean {
	const kept = node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
	const target = document.activeElement && document.activeElement != document.body ? document.activeElement : node
	target.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }))
	return kept
}

const ctx = { onDestroy: () => {} }
const LOW = rgb('#1b64be').formatRgb()
const MID = rgb('#efefef').formatRgb()
const HIGH = rgb('#d43d3e').formatRgb()
const WHITE = rgb('#fff').formatRgb()

tape('\n', function (test) {
	test.comment('-***- plots/sampleView/sampleView.termGrid -***-')
	test.end()
})

tape('getSampleTools()', test => {
	const tools = getSampleTools({
		termCollections: [{ name: 'Mutation Signature', type: 'numeric', termlst: [], propsByTermId: {} }],
		sampleView: { termGrids: [{ name: 'Marker levels' }, { name: 'Other levels' }] }
	})
	test.deepEqual(
		tools.map(t => [t.key, t.title, t.scope]),
		[
			['termCollection:Mutation Signature', 'Mutation Signature', 'sample'],
			['termGrid:Marker levels', 'Marker levels', 'sample'],
			['termGrid:Other levels', 'Other levels', 'sample']
		],
		'Should have one tool per grid, titled by its name, after those of the term collections'
	)
	test.deepEqual(getSampleTools({ sampleView: { dictionary: {} } }), [], 'Should have no tool without grids')
	test.end()
})

tape('tool.load()', async test => {
	const filter = { type: 'tvslst', join: '', in: true, lst: [] }
	const calls: any[] = []
	const fetchOpts = { serverData: {} }
	const vocabApi = {
		opts: { fetchOpts },
		mayGetAuthHeaders: async (route: string) => ({ auth: route }),
		dofetch3: async (path: string, init: any, opts: any) => {
			calls.push({ path, init, opts })
			if (init.body.sampleId === 1) return getData()
			if (init.body.sampleId === 2) return { status: 404, error: 'no data for this sample' }
			return { status: 400, error: 'not supported' }
		}
	}
	const context: any = { app: { vocabApi }, vocab: { genome: 'hg38', dslabel: 'ds' }, filter }
	const tool = getTermGridTool({ name: 'Marker levels' })
	const data = await tool.load([{ sampleId: 1, sampleName: 'S1' }], context)
	test.deepEqual(data, getData(), 'Should load the values of the sample')
	test.equal(calls[0].path, 'termdb/sampleTermGrid', 'Should request the route of the grids')
	test.deepEqual(
		calls[0].init,
		{
			headers: { auth: 'termdb' },
			body: { genome: 'hg38', dslabel: 'ds', grid: 'Marker levels', sampleId: 1, filter }
		},
		'Should request the grid by name, of the sample, with the filter and the auth headers'
	)
	test.equal(calls[0].opts, fetchOpts, 'Should use the fetch options of the app')

	test.equal(
		await tool.load([{ sampleId: 2, sampleName: 'S2' }], context),
		null,
		'Should have no tile for a sample without a value'
	)
	try {
		await tool.load([{ sampleId: 3, sampleName: 'S3' }], context)
		test.fail('Should throw the error of the response')
	} catch (e) {
		test.equal(e, 'not supported', 'Should throw the error of the response')
	}
	test.end()
})

tape('getDefaultMode()', test => {
	test.equal(getDefaultMode(getData()), 'compare', 'Should compare when a value has other samples')
	test.equal(getDefaultMode(getUncomparedData()), 'level', 'Should show the level without other samples')
	const data = getData()
	data.cells = [[null], [null]]
	test.equal(getDefaultMode(data), 'level', 'Should show the level of a grid without values')
	test.end()
})

tape('getCellColor(): compare mode', test => {
	const getColor = getCellColor(getData(), 'compare')
	const color = (percentile: number) => rgb(getColor(cell(1, percentile))!).formatRgb()
	test.equal(color(0), LOW, 'Should be the low color for a value below all other samples')
	test.equal(color(50), MID, 'Should be the neutral color for a value in the middle')
	test.equal(color(100), HIGH, 'Should be the high color for a value above all other samples')
	const [low, lower] = [rgb(color(25)), rgb(color(10))]
	test.ok(low.b > low.r && lower.b - lower.r > low.b - low.r, 'Should be more blue the lower the percent')
	const [high, higher] = [rgb(color(75)), rgb(color(90))]
	test.ok(high.r > high.b && higher.r - higher.b > high.r - high.b, 'Should be more red the higher the percent')
	test.equal(getColor({ value: 1, reference: null }), null, 'Should have no color without other samples')
	test.end()
})

tape('getCellColor() and getLevelDomain(): level mode', test => {
	const data = getData()
	test.deepEqual(getLevelDomain(data), [0, 4], 'Should range from 0 to the greatest value of a cell')
	const getColor = getCellColor(data, 'level')
	const lightness = (value: number) => {
		const c = rgb(getColor({ value, reference: null })!)
		return c.r + c.g + c.b
	}
	test.ok(
		lightness(0) > lightness(1) && lightness(1) > lightness(2) && lightness(2) > lightness(4),
		'Should be darker the greater the value'
	)
	test.equal(lightness(9), lightness(4), 'Should not go beyond the color of the greatest value')
	test.equal(getColor({ value: 3, reference: null }), getColor(cell(3, 10)), 'Should not depend on the other samples')

	data.cells[1][0] = cell(-2, 5)
	test.deepEqual(getLevelDomain(data), [-2, 4], 'Should range from the least value when it is negative')
	data.cells = [[null], [null]]
	test.deepEqual(getLevelDomain(data), [0, 1], 'Should have a range without a value')
	data.cells = [[cell(0, 50)]]
	test.deepEqual(getLevelDomain(data), [0, 1], 'Should have a range when all values are 0')
	test.end()
})

tape('getDetailItems()', test => {
	const data = getData()
	test.deepEqual(
		getDetailItems(data, { kind: 'column', index: 1 }),
		[
			{ name: 'A', cell: data.cells[0][1] },
			{ name: 'B', cell: data.cells[1][1] }
		],
		'Should list the value of each row of a column'
	)
	test.deepEqual(
		getDetailItems(data, { kind: 'row', index: 1 }),
		[
			{ name: 'm1', cell: data.cells[1][0] },
			{ name: 'm2', cell: data.cells[1][1] },
			{ name: 'm3', cell: null }
		],
		'Should list the value of each column of a row, null without a value'
	)
	test.deepEqual(
		getDetailItems(data, { kind: 'rowValues' }),
		[
			{ name: 'A', cell: data.rowCells[0] },
			{ name: 'B', cell: null }
		],
		'Should list the value of each row by itself, null without a value'
	)
	test.end()
})

tape('isSameSelection() and getRowValueLabel()', test => {
	test.ok(isSameSelection({ kind: 'column', index: 1 }, { kind: 'column', index: 1 }), 'Should match a column')
	test.notOk(isSameSelection({ kind: 'column', index: 1 }, { kind: 'column', index: 2 }), 'Should tell two columns')
	test.notOk(
		isSameSelection({ kind: 'column', index: 1 }, { kind: 'row', index: 1 }),
		'Should tell a column from a row'
	)
	test.ok(isSameSelection({ kind: 'rowValues' }, { kind: 'rowValues' }), 'Should match the values of the rows')
	test.notOk(isSameSelection({ kind: 'row', index: 0 }, { kind: 'rowValues' }), 'Should tell a row from these')
	test.notOk(isSameSelection({ kind: 'rowValues' }, { kind: 'row', index: 0 }), 'Should tell these from a row')
	test.notOk(isSameSelection(undefined, { kind: 'rowValues' }), 'Should not match without a selection')
	test.equal(getRowValueLabel(getData()), 'Fraction of cells', 'Should be the label of the grid')
	test.equal(getRowValueLabel({ ...getData(), rowValueLabel: undefined }), 'Value', 'Should have a label without one')
	test.end()
})

tape('getFaceCellSize()', test => {
	test.equal(getFaceCellSize(3, 226), 12, 'Should be at most 12 pixels')
	test.equal(getFaceCellSize(41, 226), 5, 'Should be whole pixels when the cells are fewer than the pixels')
	test.equal(getFaceCellSize(226, 226), 1, 'Should be a pixel for as many cells as pixels')
	test.equal(getFaceCellSize(300, 226), 226 / 300, 'Should be a part of a pixel for more cells than pixels')
	test.ok(getFaceCellSize(1000, 132) * 1000 <= 132.0001, 'Should keep the cells within the length')
	test.end()
})

tape('getTrackScale()', test => {
	const scale = getTrackScale(getDetailItems(getData(), { kind: 'row', index: 0 }))
	test.deepEqual(scale.domain(), [0, 4], 'Should range from 0 over the values and the ranges of the other samples')
	const wide = getTrackScale([
		{ name: 'a', cell: { value: 1, reference: { n: 50, p05: -3.3, median: 0, p95: 9.2, lower: 60, percentile: 60 } } }
	])
	test.deepEqual(wide.domain(), [-4, 10], 'Should include a range of the other samples beyond the value, at round ends')
	test.deepEqual(getTrackScale([{ name: 'a', cell: null }]).domain(), [0, 1], 'Should have a range without a value')
	test.end()
})

tape('formatValue() and the texts of a value', test => {
	test.deepEqual(
		[1234, 1234.56, 12.345, 1.5, 0.6749, 0.05531, 0.00245263, 0, -0.5].map(formatValue),
		['1,234', '1,235', '12.35', '1.5', '0.675', '0.0553', '0.00245', '0', '-0.5'],
		'Should format a value by its size'
	)
	const c: SampleTermGridCell = {
		value: 0.675,
		reference: { n: 1957, p05: 0.211, median: 0.61, p95: 1.274, lower: 57.4, percentile: 57.4 }
	}
	test.equal(
		getCompareText(c),
		'Higher than 57% of 1,957 other samples',
		'Should tell the percent of the other samples below'
	)
	test.equal(getHigherThanText(c), '57% of 1,957 other samples', 'Should tell it without the first words')
	// a value of 0 that most of the other samples have too: in the middle of them, and higher than none
	const tied: SampleTermGridCell = {
		value: 0,
		reference: { n: 200, p05: 0, median: 0, p95: 3, lower: 0, percentile: 45 }
	}
	test.equal(
		getCompareText(tied),
		'Higher than 0% of 200 other samples',
		'Should not count the other samples with the same value as lower'
	)
	test.equal(
		getRangeText(c),
		'median 0.61, 5th to 95th percentile 0.211 to 1.27',
		'Should tell the range of the other samples'
	)
	const alone = { value: 0.675, reference: null }
	test.equal(
		getCompareText(alone),
		'Too few other samples with a value to compare with',
		'Should tell that there are too few'
	)
	test.equal(getHigherThanText(alone), '', 'Should have no percent without other samples')
	test.equal(getRangeText(alone), '', 'Should have no range without other samples')
	test.equal(
		getFaceCaption(getData(), 'compare'),
		'Cell type by marker, compared with other samples',
		'Should caption the compare mode'
	)
	test.equal(
		getFaceCaption(getData(), 'level'),
		'Cell type by marker, mean arcsinh',
		'Should caption the level mode with the unit'
	)
	test.equal(
		getFaceCaption({ ...getData(), unit: undefined }, 'level'),
		'Cell type by marker',
		'Should caption without a unit'
	)
	test.end()
})

tape('renderFace()', test => {
	const holder = getHolder(230)
	const data = getData()
	renderFace(holder, data)
	test.equal(getNodes(holder, 'face').length, 1, 'Should render the face')
	test.deepEqual(
		getFills(holder),
		[LOW, MID, HIGH, rgb(getCellColor(data, 'compare')(data.cells[1][0]!)!).formatRgb(), WHITE, WHITE],
		'Should color a cell by the percent of the other samples below, and leave one without a color white'
	)
	const cells = getNodes(holder, 'cell')
	test.deepEqual(
		cells.map(n => n.hasAttribute('stroke')),
		[false, false, false, false, true, true],
		'Should outline a cell without a color'
	)
	const rects = cells.map(n => n.getBoundingClientRect())
	test.ok(rects[1].left > rects[0].left && rects[2].left > rects[1].left, 'Should lay out the columns left to right')
	test.ok(rects[3].top > rects[0].top && rects[3].left == rects[0].left, 'Should lay out the rows top to bottom')
	const face = getNodes(holder, 'face')[0].getBoundingClientRect()
	test.ok(Math.max(...rects.map(r => r.right)) <= face.right, 'Should fit the cells in the width of the face')
	test.deepEqual(
		cells.map(n => n.querySelector('title')!.textContent),
		[
			'A, m1: 0.5. Higher than 0% of 100 other samples',
			'A, m2: 2. Higher than 50% of 100 other samples',
			'A, m3: 4. Higher than 100% of 100 other samples',
			'B, m1: 1. Higher than 75% of 100 other samples',
			'B, m2: 3',
			'B, m3: no value'
		],
		'Should tell the value of a cell in its tooltip'
	)
	test.deepEqual(
		getTexts(holder, 'caption'),
		['Cell type by marker, compared with other samples'],
		'Should caption the face'
	)
	test.deepEqual(getTexts(holder, 'legend'), ['LowerHigher'], 'Should label the two ends of the colors')
	test.equal(getNodes(holder, 'legend-colors').length, 1, 'Should show the range of the colors')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderFace(): a sample without other samples to compare with', test => {
	const holder = getHolder(230)
	const data = getUncomparedData()
	renderFace(holder, data)
	const getColor = getCellColor(data, 'level')
	test.deepEqual(
		getFills(holder),
		[...[0.5, 2, 4, 1, 3].map(value => rgb(getColor({ value, reference: null })!).formatRgb()), WHITE],
		'Should color a cell by its value'
	)
	test.deepEqual(getTexts(holder, 'caption'), ['Cell type by marker, mean arcsinh'], 'Should caption the level')
	test.deepEqual(getTexts(holder, 'legend'), ['04'], 'Should label the ends of the colors with the range of the values')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderFace(): a grid of more columns or rows than the pixels of the face', test => {
	const c = cell(1, 50)
	for (const [nrows, ncols, what] of [
		[2, 300, 'columns'],
		[200, 2, 'rows']
	] as [number, number, string][]) {
		const holder = getHolder(230)
		const data: SampleTermGridData = {
			rowLabel: 'Cell type',
			columnLabel: 'Marker',
			rows: Array.from({ length: nrows }, (_, i) => `r${i}`),
			columns: Array.from({ length: ncols }, (_, j) => `c${j}`),
			cells: Array.from({ length: nrows }, () => Array.from({ length: ncols }, () => c)),
			rowCells: Array.from({ length: nrows }, () => null)
		}
		renderFace(holder, data)
		const cells = getNodes(holder, 'cell')
		test.equal(cells.length, nrows * ncols, `Should draw each cell of a grid of many ${what}`)
		const svg = (holder.select('svg').node() as Element).getBoundingClientRect()
		const face = getNodes(holder, 'face')[0].getBoundingClientRect()
		const last = cells[cells.length - 1].getBoundingClientRect()
		test.ok(svg.width <= 226.5 && svg.right <= face.right + 0.5, `Should not be wider than the face, with many ${what}`)
		test.ok(svg.height <= 132.5, `Should not be higher than the heatmap of the face, with many ${what}`)
		test.ok(
			last.right <= svg.right + 0.5 && last.bottom <= svg.bottom + 0.5 && last.width > 0 && last.height > 0,
			`Should draw the last cell within the heatmap, with many ${what}`
		)
		if (test['_ok']) holder.remove()
	}
	test.end()
})

tape('renderExpanded(): the heatmap', test => {
	const holder = getHolder()
	const data = getData()
	renderExpanded(holder, data, ctx)
	test.equal(getNodes(holder, 'heatmap').length, 1, 'Should render the heatmap')
	test.deepEqual(getLabels(holder, 'row'), ['A', 'B'], 'Should name the rows')
	test.deepEqual(getLabels(holder, 'column'), ['m1', 'm2', 'm3'], 'Should name the columns')
	test.deepEqual(
		getFills(holder),
		[LOW, MID, HIGH, rgb(getCellColor(data, 'compare')(data.cells[1][0]!)!).formatRgb(), WHITE, WHITE],
		'Should color the cells as on the face'
	)
	const cells = getNodes(holder, 'cell').map(n => n.getBoundingClientRect())
	const rows = getNodes(holder, 'row').map(n => n.getBoundingClientRect())
	const columns = getNodes(holder, 'column').map(n => n.getBoundingClientRect())
	test.ok(
		rows.every((r, i) => r.right < cells[i * 3].left && r.top < cells[i * 3].bottom && r.bottom > cells[i * 3].top),
		'Should name a row left of its cells'
	)
	test.ok(
		columns.every((c, j) => c.bottom <= cells[j].top && c.left < cells[j].right && c.right > cells[j].left),
		'Should name a column above its cells'
	)
	test.ok(cells[1].left - cells[0].right >= 1, 'Should leave a gap between two cells')

	test.deepEqual(getTexts(holder, 'rowvalue'), ['0.25'], 'Should show the value of a row that has one')
	const rowValue = getNodes(holder, 'rowvalue')[0].getBoundingClientRect()
	test.ok(
		rowValue.left > rows[0].right && rowValue.right < cells[0].left,
		'Should show it between the name and the cells'
	)
	test.ok(
		getNodes(holder, 'heatmap')[0].textContent!.includes('Fraction of cells'),
		'Should tell what the value of a row is'
	)

	test.deepEqual(
		getTexts(holder, 'modes'),
		['Color byComparison with other samplesLevel (mean arcsinh)'],
		'Should offer the two modes'
	)
	test.deepEqual(getTexts(holder, 'legend'), ['LowerHigher than other samples'], 'Should label the ends of the colors')
	test.deepEqual(
		getTexts(holder, 'detail'),
		['Select a marker or a cell type to list its values in this sample.'],
		'Should tell how to list the values of a column or a row'
	)
	test.equal(getNodes(holder, 'selected').length, 0, 'Should have no selection')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderExpanded(): a click lists the values of a column or a row', test => {
	const holder = getHolder()
	renderExpanded(holder, getData(), ctx)

	click(getNodes(holder, 'column')[1])
	test.deepEqual(
		getTexts(holder, 'detail-title'),
		['m2, mean arcsinh, by cell type'],
		'Should title the list of a column'
	)
	test.deepEqual(getTexts(holder, 'detail-name'), ['A', 'B'], 'Should list the rows')
	test.deepEqual(getTexts(holder, 'detail-value'), ['2', '3'], 'Should list the values of the sample')
	test.deepEqual(
		getTexts(holder, 'detail-compare'),
		['50% of 100 other samples', 'Too few other samples'],
		'Should list the percent of the other samples below'
	)
	test.deepEqual(
		getTexts(holder, 'detail-range'),
		['median 0.5, 5th to 95th percentile 0.1 to 2', ''],
		'Should list the range of the other samples'
	)
	test.equal(getNodes(holder, 'detail-dot').length, 2, 'Should mark each value of the sample')
	test.equal(
		getNodes(holder, 'detail-range-bar').length,
		1,
		'Should draw the range of the other samples that a value has'
	)
	const bar = getNodes(holder, 'detail-range-bar')[0].getBoundingClientRect()
	const median = getNodes(holder, 'detail-median')[0].getBoundingClientRect()
	const dots = getNodes(holder, 'detail-dot').map(n => n.getBoundingClientRect())
	const center = (r: DOMRect) => (r.left + r.right) / 2
	test.ok(bar.left < center(median) && center(median) < bar.right, 'Should mark the median within the range')
	test.ok(
		Math.abs(center(dots[0]) - bar.right) < 1.5,
		'Should place a value at the 95th percentile at the end of the range'
	)
	test.ok(center(dots[1]) > center(dots[0]), 'Should place a greater value to the right')
	test.equal(getNodes(holder, 'detail-axis').length, 1, 'Should have an axis of the values')
	test.equal(getNodes(holder, 'detail-key').length, 1, 'Should tell what the marks are')
	test.equal(
		getNodes(holder, 'column')[1].getAttribute('font-weight'),
		'bold',
		'Should highlight the name of the column'
	)
	const cells = getNodes(holder, 'cell').map(n => n.getBoundingClientRect())
	let outline = getNodes(holder, 'selected')[0].getBoundingClientRect()
	test.ok(
		outline.left <= cells[1].left && outline.right >= cells[1].right && outline.top <= cells[1].top,
		'Should outline the column from its first cell'
	)
	test.ok(outline.bottom >= cells[4].bottom && outline.right < cells[2].left, 'Should outline it to its last cell only')

	click(getNodes(holder, 'row')[1])
	test.deepEqual(getTexts(holder, 'detail-title'), ['B, mean arcsinh, by marker'], 'Should title the list of a row')
	test.deepEqual(getTexts(holder, 'detail-name'), ['m1', 'm2', 'm3'], 'Should list the columns')
	test.deepEqual(getTexts(holder, 'detail-value'), ['1', '3', 'No value'], 'Should tell that the sample has no value')
	test.equal(getNodes(holder, 'detail-dot').length, 2, 'Should mark the values that the sample has')
	outline = getNodes(holder, 'selected')[0].getBoundingClientRect()
	test.ok(
		outline.top <= cells[3].top && outline.bottom >= cells[3].bottom && outline.top > cells[0].bottom - 3,
		'Should outline the row'
	)
	test.ok(outline.left <= cells[3].left && outline.right >= cells[5].right, 'Should outline all of its cells')
	test.equal(
		getNodes(holder, 'column')[1].getAttribute('font-weight'),
		null,
		'Should not highlight the column any more'
	)

	click(getNodes(holder, 'cell')[2])
	test.deepEqual(
		getTexts(holder, 'detail-title'),
		['m3, mean arcsinh, by cell type'],
		'Should list the column of a clicked cell'
	)

	click(getNodes(holder, 'column')[2])
	test.equal(getNodes(holder, 'detail-title').length, 0, 'Should take the selection back on a second click')
	test.equal(getNodes(holder, 'selected').length, 0, 'Should remove the outline')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderExpanded(): the heading of the bars', test => {
	const holder = getHolder()
	renderExpanded(holder, getData(), ctx)
	const heading = () => getNodes(holder, 'rowvalues')[0]
	test.deepEqual(getLabels(holder, 'rowvalues'), ['Fraction of cells'], 'Should head the bars with what they are')
	test.deepEqual(
		['role', 'tabindex', 'aria-pressed', 'aria-label'].map(a => heading().getAttribute(a)),
		['button', '0', 'false', 'Fraction of cells, list the fraction of cells of each cell type'],
		'Should make the heading a button that Tab moves to, named by what it lists'
	)
	const first = [...getNodes(holder, 'heatmap')[0].querySelectorAll('[tabindex]')][0]
	test.equal(first, heading(), 'Should be the first that Tab moves to in the heatmap')

	click(heading())
	test.deepEqual(
		getTexts(holder, 'detail-title'),
		['Fraction of cells, by cell type'],
		'Should title the list, without the unit of the cells'
	)
	test.deepEqual(getTexts(holder, 'detail-name'), ['A', 'B'], 'Should list the rows')
	test.deepEqual(getTexts(holder, 'detail-value'), ['0.25', 'No value'], 'Should list the value of each row by itself')
	test.deepEqual(
		getTexts(holder, 'detail-compare'),
		['90% of 100 other samples', ''],
		'Should list the percent of the other samples below, which a tooltip tells too'
	)
	test.deepEqual(
		getTexts(holder, 'detail-range'),
		['median 0.5, 5th to 95th percentile 0.1 to 2', ''],
		'Should list the range of the other samples'
	)
	test.equal(heading().getAttribute('aria-pressed'), 'true', 'Should tell that the heading is selected')
	const outline = getNodes(holder, 'selected')[0].getBoundingClientRect()
	const bar = getNodes(holder, 'rowvalue')[0].getBoundingClientRect()
	const cells = getNodes(holder, 'cell').map(n => n.getBoundingClientRect())
	const rows = getNodes(holder, 'row').map(n => n.getBoundingClientRect())
	test.ok(
		outline.left <= bar.left && outline.right >= bar.right && outline.top <= bar.top,
		'Should outline the bars and their numbers'
	)
	test.ok(
		outline.right < cells[0].left && outline.left > rows[0].right && outline.bottom >= cells[3].bottom,
		'Should outline them only, down to the last row'
	)

	heading().focus()
	press(heading(), 'Enter')
	test.equal(getNodes(holder, 'detail-title').length, 0, 'Should take the selection back on Enter')
	test.equal(document.activeElement, heading(), 'Should keep the focus on the heading')
	press(heading(), ' ')
	test.deepEqual(getTexts(holder, 'detail-title'), ['Fraction of cells, by cell type'], 'Should list on the space bar')

	click(getNodes(holder, 'column')[0])
	click(getNodes(holder, 'rowvalue')[0].querySelector('rect:last-child')!)
	test.deepEqual(
		getTexts(holder, 'detail-title'),
		['Fraction of cells, by cell type'],
		'Should list the values of the rows on a click of a bar'
	)

	const unlabeled = getHolder()
	renderExpanded(unlabeled, { ...getData(), rowValueLabel: undefined }, ctx)
	test.deepEqual(getLabels(unlabeled, 'rowvalues'), ['Value'], 'Should head the bars of a grid without a label of them')
	click(getNodes(unlabeled, 'rowvalues')[0])
	test.deepEqual(getTexts(unlabeled, 'detail-title'), ['Value, by cell type'], 'Should title the list of these')
	if (test['_ok']) for (const h of [holder, unlabeled]) h.remove()
	test.end()
})

tape('renderExpanded(): the list is a table with headers', test => {
	const holder = getHolder()
	renderExpanded(holder, getData(), ctx)
	click(getNodes(holder, 'column')[1])
	const table = getNodes(holder, 'detail')[0].querySelector('table')!
	const heads = [...table.querySelectorAll('tr:first-child > *')]
	test.deepEqual(
		heads.map(n => [n.tagName, n.getAttribute('scope'), n.getAttribute('aria-label') || n.textContent]),
		[
			['TH', 'col', 'Cell type'],
			['TH', 'col', 'Value among the other samples'],
			['TH', 'col', 'This sample'],
			['TH', 'col', 'Higher than'],
			['TH', 'col', 'Other samples']
		],
		'Should head each column of the list with a header cell'
	)
	test.deepEqual(
		getNodes(holder, 'detail-name').map(n => [n.tagName, n.getAttribute('scope'), n.textContent]),
		[
			['TH', 'row', 'A'],
			['TH', 'row', 'B']
		],
		'Should head each line with the name of its value'
	)
	const styles = [...heads, ...getNodes(holder, 'detail-name')].map(n => getComputedStyle(n))
	test.ok(
		styles.every(st => Number(st.fontWeight) <= 400 && st.textAlign != 'center'),
		'Should keep the look of the other cells: not bold, not centered'
	)
	test.equal(getComputedStyle(heads[2]).textAlign, 'right', 'Should align the heading of the numbers with them')
	test.deepEqual(
		[...getNodes(holder, 'detail-track'), ...getNodes(holder, 'detail-axis')].map(n => n.getAttribute('aria-hidden')),
		['true', 'true', 'true'],
		'Should leave the drawings of the values to the numbers, for one who does not see them'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderExpanded(): the keyboard', test => {
	const holder = getHolder()
	// as the app does for a holder with a click of its own: the release of Enter within it clicks what has the focus
	holder.on('keyup', (event: KeyboardEvent) => {
		if (event.key == 'Enter') click(event.target as Element)
	})
	renderExpanded(holder, getData(), ctx)
	const column = (j: number) => getNodes(holder, 'column')[j]
	const row = (i: number) => getNodes(holder, 'row')[i]
	test.deepEqual(
		[...getNodes(holder, 'column'), ...getNodes(holder, 'row')].map(n =>
			['role', 'tabindex', 'aria-pressed', 'aria-label'].map(a => n.getAttribute(a))
		),
		[
			['button', '0', 'false', 'Marker m1, list its values'],
			['button', '0', 'false', 'Marker m2, list its values'],
			['button', '0', 'false', 'Marker m3, list its values'],
			['button', '0', 'false', 'Cell type A, list its values'],
			['button', '0', 'false', 'Cell type B, list its values']
		],
		'Should make the name of each column and row a button that Tab moves to, named by what it lists'
	)

	column(1).focus()
	test.equal(document.activeElement, column(1), 'Should give the focus to the name of a column')
	test.equal(press(column(1), 'Enter'), false, 'Should take the Enter key')
	test.deepEqual(
		getTexts(holder, 'detail-title'),
		['m2, mean arcsinh, by cell type'],
		'Should list the values of the column on Enter, once: not taken back by a click from its holder'
	)
	test.equal(column(1).getAttribute('aria-pressed'), 'true', 'Should tell that the column is selected')
	test.equal(document.activeElement, column(1), 'Should keep the focus on the name of the column, drawn again')

	row(1).focus()
	test.equal(press(row(1), ' '), false, 'Should take the space bar, which would scroll the page')
	test.deepEqual(
		getTexts(holder, 'detail-title'),
		['B, mean arcsinh, by marker'],
		'Should list the values of the row on the space bar'
	)
	test.equal(document.activeElement, row(1), 'Should keep the focus on the name of the row')
	test.deepEqual(
		[column(1), row(1)].map(n => n.getAttribute('aria-pressed')),
		['false', 'true'],
		'Should tell that the row is selected, and the column no more'
	)

	test.equal(press(row(1), 'Tab'), true, 'Should leave another key to the browser')
	test.deepEqual(getTexts(holder, 'detail-title'), ['B, mean arcsinh, by marker'], 'Should not change the selection')
	press(row(1), 'Enter')
	test.equal(getNodes(holder, 'detail-title').length, 0, 'Should take the selection back on a second Enter')
	test.equal(document.activeElement, row(1), 'Should still keep the focus')

	// the choice of the mode draws again too
	const radios = () => getNodes(holder, 'modes')[0].querySelectorAll('input')
	radios()[1].focus()
	radios()[1].checked = true
	radios()[1].dispatchEvent(new Event('change', { bubbles: true }))
	test.equal(document.activeElement, radios()[1], 'Should keep the focus on the chosen mode')

	click(getNodes(holder, 'cell')[0])
	test.equal(document.activeElement, radios()[1], 'Should not move the focus on a click of a cell')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('getRowBarScale() and getRowBar()', test => {
	const data = getData()
	const scale = getRowBarScale(data)
	test.deepEqual(scale.domain(), [0, 0.25], 'Should range from 0 to the greatest value of a row')
	test.deepEqual(getRowBar(scale, 0.25), { x: 0, width: 56 }, 'Should fill the width for the greatest value')
	test.deepEqual(getRowBar(scale, 0), { x: 0, width: 1 }, 'Should show a value of 0 as a bar of 1')

	data.rowCells = [cell(-3, 10), cell(1, 90)]
	const signed = getRowBarScale(data)
	test.deepEqual(signed.domain(), [-3, 1], 'Should range from the least value when it is negative')
	test.deepEqual(getRowBar(signed, 1), { x: 42, width: 14 }, 'Should draw a positive value from 0 to the right')
	test.deepEqual(getRowBar(signed, -3), { x: 0, width: 42 }, 'Should draw a negative value from 0 to the left')
	test.deepEqual(
		[getRowBar(signed, -1.5), getRowBar(signed, -0.001)].map(b => Math.round(b.x + b.width)),
		[42, 42],
		'Should end each negative bar at 0, also a narrow one'
	)
	test.ok(
		getRowBar(signed, -3).width > getRowBar(signed, -1.5).width,
		'Should draw a longer bar for a more negative value'
	)

	data.rowCells = [cell(-2, 10), cell(-1, 90)]
	const negative = getRowBarScale(data)
	test.deepEqual(negative.domain(), [-2, 0], 'Should range to 0 when all values are negative')
	test.deepEqual(getRowBar(negative, -1), { x: 28, width: 28 }, 'Should draw from 0 at the right end')
	data.rowCells = [cell(0, 50), null]
	test.deepEqual(getRowBarScale(data).domain(), [0, 1], 'Should have a range when all values are 0')
	data.rowCells = [null, null]
	test.deepEqual(getRowBarScale(data).domain(), [0, 1], 'Should have a range without a value')
	test.end()
})

tape('renderExpanded(): the bars of negative row values', test => {
	const holder = getHolder()
	const data = getData()
	data.rowCells = [cell(-3, 10), cell(1, 90)]
	renderExpanded(holder, data, ctx)
	test.deepEqual(getTexts(holder, 'rowvalue'), ['-3', '1'], 'Should show the values')
	const bars = getNodes(holder, 'rowbar').map(n => n.getBoundingClientRect())
	const zeros = getNodes(holder, 'rowzero').map(n => n.getBoundingClientRect())
	test.equal(zeros.length, 2, 'Should mark 0 in each row')
	test.ok(Math.abs(bars[0].right - zeros[0].left) < 1.5, 'Should end the bar of a negative value at 0')
	test.ok(Math.abs(bars[1].left - zeros[1].left) < 1.5, 'Should start the bar of a positive value at 0')
	test.ok(bars[0].width > bars[1].width * 2.5, 'Should size a bar by its value, not as that of 0')

	const positive = getHolder()
	renderExpanded(positive, getData(), ctx)
	test.equal(getNodes(positive, 'rowzero').length, 0, 'Should not mark 0 when no value is negative')
	test.equal(getNodes(positive, 'rowbar').length, 1, 'Should draw the bar of the row that has a value')
	if (test['_ok']) for (const h of [holder, positive]) h.remove()
	test.end()
})

tape('renderExpanded(): the mode', test => {
	const holder = getHolder()
	const data = getData()
	renderExpanded(holder, data, ctx)
	const radios = () => getNodes(holder, 'modes')[0].querySelectorAll('input')
	test.deepEqual(
		[...radios()].map(r => [r.value, r.checked]),
		[
			['compare', true],
			['level', false]
		],
		'Should open in the compare mode'
	)
	click(getNodes(holder, 'row')[0])
	radios()[1].checked = true
	radios()[1].dispatchEvent(new Event('change', { bubbles: true }))
	const getColor = getCellColor(data, 'level')
	test.deepEqual(
		getFills(holder),
		[...[0.5, 2, 4, 1, 3].map(value => rgb(getColor({ value, reference: null })!).formatRgb()), WHITE],
		'Should color the cells by their value in the level mode, also one without other samples'
	)
	test.deepEqual(
		getTexts(holder, 'legend'),
		['04 mean arcsinh'],
		'Should label the colors with the range of the values'
	)
	test.deepEqual(getTexts(holder, 'detail-title'), ['A, mean arcsinh, by marker'], 'Should keep the selection')

	const reopened = getHolder()
	renderExpanded(reopened, data, ctx)
	test.deepEqual(
		[...getNodes(reopened, 'modes')[0].querySelectorAll('input')].map(r => r.checked),
		[false, true],
		'Should keep the mode when the tile is opened again'
	)
	test.deepEqual(getTexts(reopened, 'detail-title'), ['A, mean arcsinh, by marker'], 'Should keep the selection too')

	const other = getHolder()
	renderExpanded(other, getData(), ctx)
	test.equal(getNodes(other, 'detail-title').length, 0, 'Should not select in the drawing of another sample')
	if (test['_ok']) for (const h of [holder, reopened, other]) h.remove()
	test.end()
})

tape('renderExpanded(): the tooltip', test => {
	const holder = getHolder()
	const destroyers: (() => void)[] = []
	renderExpanded(holder, getData(), { onDestroy: fn => destroyers.push(fn) })
	test.equal(destroyers.length, 1, 'Should register the removal of the tooltip')
	const getTip = () => select(document.body).selectAll(`[data-testid="${TESTID}-tip"]`).nodes() as HTMLElement[]
	const over = (node: Element) =>
		node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 50, clientY: 50 }))
	const lines = () => [...getTip()[0].children].map(n => n.textContent)

	over(getNodes(holder, 'cell')[1])
	test.deepEqual(
		lines(),
		[
			'2 mean arcsinh',
			'Cell type: A',
			'Marker: m2',
			'Higher than 50% of 100 other samples',
			'Other samples: median 0.5, 5th to 95th percentile 0.1 to 2'
		],
		'Should show the value first, then what it is of, and how it compares'
	)
	over(getNodes(holder, 'cell')[4])
	test.deepEqual(
		lines(),
		['3 mean arcsinh', 'Cell type: B', 'Marker: m2', 'Too few other samples with a value to compare with'],
		'Should tell that a value has too few other samples'
	)
	over(getNodes(holder, 'cell')[5])
	test.deepEqual(
		lines(),
		['No value in this sample', 'Cell type: B', 'Marker: m3'],
		'Should tell that a cell has no value'
	)
	over(getNodes(holder, 'rowvalue')[0].querySelector('rect:last-child')!)
	test.deepEqual(
		lines().slice(0, 3),
		['0.25 Fraction of cells', 'Cell type: A', 'Higher than 90% of 100 other samples'],
		'Should show the value of a row'
	)
	getNodes(holder, 'cell')[1].dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
	destroyers[0]()
	test.equal(getTip().length, 0, 'Should remove the tooltip with the drawing')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderExpanded(): a sample without other samples, and a grid without row values', test => {
	const holder = getHolder()
	const data = getUncomparedData()
	data.rowCells = [null, null]
	delete data.rowValueLabel
	renderExpanded(holder, data, ctx)
	test.equal(getNodes(holder, 'modes').length, 0, 'Should not offer the modes without other samples')
	test.deepEqual(getTexts(holder, 'legend'), ['04 mean arcsinh'], 'Should show the colors of the level')
	test.equal(getNodes(holder, 'rowvalue').length, 0, 'Should have no row values')
	test.equal(getNodes(holder, 'rowvalues').length, 0, 'Should have no heading of row values')
	test.notOk(getNodes(holder, 'heatmap')[0].textContent!.includes('Fraction'), 'Should not label row values')
	const rows = getNodes(holder, 'row').map(n => n.getBoundingClientRect())
	const cells = getNodes(holder, 'cell').map(n => n.getBoundingClientRect())
	test.ok(cells[0].left - rows[0].right < 30, 'Should place the cells next to the names of the rows')
	click(getNodes(holder, 'column')[0])
	test.deepEqual(
		getTexts(holder, 'detail-compare'),
		['Too few other samples', 'Too few other samples'],
		'Should tell that there are too few other samples'
	)
	test.equal(getNodes(holder, 'detail-range-bar').length, 0, 'Should draw no range')
	if (test['_ok']) holder.remove()
	test.end()
})
