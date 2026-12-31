import tape from 'tape'
import { select } from 'd3-selection'
import { Menu } from '#dom'
import { drawSampleColumns, getBarScale } from '../sampleColumns.render'

/*
test sections:

getBarScale()
drawSampleColumns() - bars and cells
drawSampleColumns() - colors and axis
drawSampleColumns() - widths
drawSampleColumns() - ranks
drawSampleColumns() - sorted
drawSampleColumns() - canvas
drawSampleColumns() - message, and no columns
*/

const svgLayout: any = { kind: 'svg', pitch: 10, gap: 1, hasNames: true, ys: [0, 10, 20], height: 30 }

tape('\n', test => {
	test.comment('-***- mds3/sampleColumns.render unit -***-')
	test.end()
})

tape('getBarScale()', test => {
	test.deepEqual(getBarScale([4, 10], 80).domain(), [0, 10], 'starts from 0 for positive values')
	test.deepEqual(getBarScale([-10, -4], 80).domain(), [-10, 0], 'ends at 0 for negative values')
	test.deepEqual(getBarScale([-10, 10], 80).domain(), [-10, 10], 'has 0 in the middle for both')
	test.deepEqual(getBarScale([0], 80).domain(), [0, 1], 'is not empty when all values are 0')
	test.deepEqual(getBarScale([], 80).domain(), [0, 1], 'or without values')
	test.deepEqual(getBarScale([4, 10], 200).range(), [0, 200], 'has the given width')
	test.end()
})

tape('drawSampleColumns() - bars and cells', test => {
	const { holder, g, tk } = getArg()
	const columns = [getBars({ a: 10, b: -10 }), getCells({ b: 'red' })]
	const size = drawSampleColumns(columns, getRows('a', 'b', 'c'), svgLayout, g, tk)

	const [bars, cells] = g.selectAll('[data-testid="sjpp-mds3tk-samplecolumn"]').nodes()
	const getMarks = elem =>
		[...elem.querySelectorAll('[data-testid="sjpp-mds3tk-samplecolumn-mark"]')].map(n =>
			['x', 'y', 'width', 'height'].map(k => Number(n.getAttribute(k)))
		)
	test.deepEqual(
		getMarks(bars),
		[
			[40, 0, 40, 9],
			[0, 10, 40, 9]
		],
		'bars of positive and negative values are on the two sides of 0, and a sample without value has none'
	)
	test.deepEqual(getMarks(cells), [[0, 10, 14, 9]], 'cell is in the row of its sample')
	test.ok(size.width > 94, 'width includes all columns')
	const top = Math.min(...[bars, cells].map(n => n.getBBox().y))
	test.ok(size.headerHeight >= -top - 1, 'header height is enough for the labels and axis')

	const cover = bars.querySelector('[data-testid="sjpp-mds3tk-samplecolumn-cover"]')
	const { left, top: y } = cover.getBoundingClientRect()
	const getTip = (row: number) => {
		cover.dispatchEvent(new MouseEvent('mousemove', { clientX: left + 1, clientY: y + row * 10 + 5 }))
		return tk.hovertip.d.text()
	}
	test.equal(getTip(1), 'SamplebBar-10', 'hovering shows the sample and value')
	test.equal(getTip(2), 'SamplecBarNo value', 'also when the sample has no value')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawSampleColumns() - colors and axis', test => {
	const { holder, g, tk } = getArg()
	const draw = (values: { [id: string]: number }, continuous?: number) => {
		g.selectAll('*').remove()
		const column = { ...getBars(values), column: { widths: { continuous } } }
		drawSampleColumns([column], getRows('a', 'b', 'c'), svgLayout, g, tk)
		const axis = g.select('[data-testid="sjpp-mds3tk-samplecolumn-axis"]')
		return {
			colors: g
				.selectAll('[data-testid="sjpp-mds3tk-samplecolumn-mark"]')
				.nodes()
				.map(n => n.getAttribute('fill')),
			tickCount: axis.selectAll('.tick').size(),
			labels: axis
				.selectAll('text')
				.nodes()
				.map(n => n.textContent.replace('−', '-'))
		}
	}
	const both = draw({ a: 10, b: -10, c: 5 })
	test.deepEqual(both.labels, ['-10', '0', '10'], 'axis of negative and positive values shows 0')
	test.equal(both.colors[0], both.colors[2], 'positive values have the same color')
	test.notEqual(both.colors[0], both.colors[1], 'which is not that of negative values')

	const positive = draw({ a: 10, b: 5 })
	const negative = draw({ a: -10, b: -5 })
	test.deepEqual(
		[positive.labels, negative.labels],
		[
			['0', '10'],
			['-10', '0']
		],
		'otherwise 0 is an end of the axis'
	)
	test.equal(new Set([...positive.colors, ...negative.colors]).size, 1, 'and all bars have the same color')
	test.notOk(both.colors.includes(positive.colors[0]), 'which is neither of the two colors')

	const uneven = draw({ a: 1, b: -100 }, 60)
	test.equal(uneven.tickCount, 3, 'has a tick at 0 also when it is close to an end')
	test.deepEqual(uneven.labels, ['-100', '0'], 'and the label of that end is not shown, to not overlap with 0')
	test.deepEqual(draw({ a: 10, b: -10 }, 20).labels, ['0'], 'only 0 is labeled when there is no space for others')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawSampleColumns() - widths', test => {
	const { holder, g, tk } = getArg()
	const widths = { continuous: 200, discrete: 30 }
	const draw = (column, widths?) => {
		g.selectAll('*').remove()
		const size = drawSampleColumns([{ ...column, column: { widths } }], getRows('a'), svgLayout, g, tk)
		const getWidth = name =>
			Number(g.select(`[data-testid="sjpp-mds3tk-samplecolumn-${name}"]`).node().getAttribute('width'))
		return { total: size.width, mark: getWidth('mark'), cover: getWidth('cover') }
	}
	const bars = getBars({ a: 10 })
	const cells = getCells({ a: 'red' })
	const [bars1, bars2, cells1, cells2] = [draw(bars), draw(bars, widths), draw(cells), draw(cells, widths)]
	test.deepEqual([bars1.mark, bars1.cover, cells1.mark, cells1.cover], [80, 80, 14, 14], 'default widths')
	test.deepEqual([bars2.mark, bars2.cover], [200, 200], 'bars have the width of the continuous mode')
	test.deepEqual([cells2.mark, cells2.cover], [30, 30], 'cells have that of the discrete mode')
	test.deepEqual([bars2.total - bars1.total, cells2.total - cells1.total], [120, 16], 'space is made for these')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawSampleColumns() - ranks', test => {
	const { holder, g, tk } = getArg()
	const values = new Map<string, any>([
		['a', { kind: 'ranked', rank: 50, value: 3, group: 'AML', sampleCount: 8 }],
		['b', { kind: 'tooFew', value: 2, group: 'ALL', sampleCount: 4 }],
		['c', { kind: 'noGroup', value: 1 }]
	])
	const content = { kind: 'ranks', values, valueLabel: 'G1 TPM' }
	const column: any = { kind: 'autoGene', column: {}, label: 'G1 rank', content }
	// a space between the first two rows
	const layout = { ...svgLayout, ys: [0, 20, 30, 40], height: 50 }
	drawSampleColumns([column], getRows('a', 'b', 'c', 'd'), layout, g, tk)

	const marks = g.selectAll('[data-testid="sjpp-mds3tk-samplecolumn-mark"]').nodes()
	test.deepEqual(
		marks.map(n => Number(n.getAttribute('width'))),
		[40],
		'only a ranked sample has a bar, on an axis from 0 to 100'
	)
	const cover = g.select('[data-testid="sjpp-mds3tk-samplecolumn-cover"]').node()
	const { left, top } = cover.getBoundingClientRect()
	const getTip = (y: number) => {
		cover.dispatchEvent(new MouseEvent('mousemove', { clientX: left + 1, clientY: top + y }))
		return tk.hovertip.d.style('display') == 'none' ? '' : tk.hovertip.d.text()
	}
	test.equal(
		getTip(5),
		'SampleaG1 rank50% of 8 AML samples with expressionG1 TPM3',
		'hovering shows the rank, the samples it is among, and the value'
	)
	test.equal(
		getTip(25),
		'SamplebG1 rankNot ranked, only 4 ALL samples with expressionG1 TPM2',
		'or why there is no rank'
	)
	test.equal(getTip(35), 'SamplecG1 rankNot ranked, sample is not in a groupG1 TPM1', 'also without a group')
	test.equal(getTip(45), 'SampledG1 rankNo value', 'and that a sample has no expression')

	tk.filterObj = { type: 'tvslst', lst: [{ tag: 'cohortFilter' }] }
	test.notOk(getTip(5).includes('after filters'), 'the filter of a cohort is not mentioned')
	tk.filterObj.lst.push({ type: 'tvs' })
	test.ok(getTip(5).includes('samples with expression, after filters'), 'but that of the user is')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawSampleColumns() - sorted', test => {
	const { holder, g, tk } = getArg()
	const getLabel = (column, sort?: string) => {
		g.selectAll('*').remove()
		drawSampleColumns([{ ...column, column: { sort } }], getRows('a'), svgLayout, g, tk)
		const label = g.select('[data-testid="sjpp-mds3tk-samplecolumn-label"]').node()
		return label.firstChild.textContent
	}
	const bars = getBars({ a: 1 })
	test.deepEqual(
		[getLabel(bars), getLabel(bars, 'descending'), getLabel(bars, 'ascending')],
		['Bar', 'Bar ▼', 'Bar ▲'],
		'label of bars has an arrow for the sort order'
	)
	test.ok(getLabel(getCells({ a: 'red' }), 'ascending').endsWith(' ▶'), 'and that of cells too, in rotated text')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawSampleColumns() - canvas', async test => {
	const { holder, g, tk } = getArg()
	const ids = Array.from({ length: 200 }, (_, i) => 's' + i)
	const cells = getCells(Object.fromEntries(ids.slice(0, 100).map(id => [id, 'rgb(255,0,0)'])))
	const ys = ids.map((_, i) => i * 0.5)
	const layout = { kind: 'canvas' as const, pitch: 0.5, gap: 0, hasNames: false, ys, height: 100 }
	drawSampleColumns([cells], getRows(...ids), layout, g, tk)

	const image: any = g.select('[data-testid="sjpp-mds3tk-samplecolumn-image"]').node()
	test.ok(image, 'has an image')
	test.equal(g.selectAll('[data-testid="sjpp-mds3tk-samplecolumn-mark"]').size(), 0, 'and no elements of samples')
	const img = new Image()
	img.src = image.getAttribute('href')
	await img.decode()
	const ctx = Object.assign(document.createElement('canvas'), { width: 14, height: 100 }).getContext('2d')!
	ctx.drawImage(img, 0, 0, 14, 100)
	const getColor = y => [...ctx.getImageData(7, y, 1, 1).data].join()
	test.deepEqual([getColor(25), getColor(75)], ['255,0,0,255', '0,0,0,0'], 'which is blank for samples without value')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawSampleColumns() - message, and no columns', test => {
	const { holder, g, tk } = getArg()
	test.deepEqual(
		drawSampleColumns([], getRows('a'), svgLayout, g, tk),
		{ width: 0, headerHeight: 0 },
		'no columns take no space'
	)
	const column: any = { ...getBars({}), content: { kind: 'message', message: 'fake failure' } }
	drawSampleColumns([column], getRows('a'), svgLayout, g, tk)
	const text = g.select('[data-testid="sjpp-mds3tk-samplecolumn-message"]')
	test.ok(text.text().startsWith('fake failure'), 'message is shown')
	test.ok(g.select('[data-testid="sjpp-mds3tk-samplecolumn-label"]').size(), 'with the label, to open the menu')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

/**************** helpers ****************/

function getArg() {
	const holder: any = select(document.body).append('div')
	const g = holder
		.append('svg')
		.attr('width', 300)
		.attr('height', 300)
		.append('g')
		.attr('transform', 'translate(0,120)')
	const tk: any = { hovertip: new Menu(), mds: { termdbConfig: {} } }
	return { holder, g, tk }
}

function getRows(...ids: string[]): any[] {
	return ids.map(id => ({ sampleId: id, sampleName: id, items: [], laneCount: 1 }))
}

function getBars(values: { [id: string]: number }): any {
	return {
		kind: 'term',
		column: {},
		label: 'Bar',
		content: { kind: 'bars', values: new Map(Object.entries(values)), unit: '' }
	}
}

function getCells(colors: { [id: string]: string }): any {
	const values = new Map(Object.entries(colors).map(([id, color]) => [id, { label: id, color }]))
	return { kind: 'term', column: {}, label: 'Cell with a long name', content: { kind: 'cells', values } }
}
