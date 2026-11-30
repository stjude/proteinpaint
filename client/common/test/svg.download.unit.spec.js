import tape from 'tape'
import { appendChartTable } from '../svg.download'

/*************************
 reusable helper functions
**************************/

function getSvg(holder, width, height) {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	svg.setAttribute('width', `${width}`)
	svg.setAttribute('height', `${height}`)
	holder.appendChild(svg)
	return svg
}

function getHolder() {
	const holder = document.createElement('div')
	document.body.appendChild(holder)
	return holder
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- common/svg.download -***-')
	test.end()
})

tape('appendChartTable() draws the table below the chart and grows the svg', test => {
	const holder = getHolder()
	const svg = getSvg(holder, 300, 200)
	appendChartTable(svg, {
		columns: [{ label: 'Color' }, { label: 'Module' }, { label: 'Score' }],
		rows: [
			[{ color: 'rgb(255, 0, 0)' }, { value: 'Diagnostics' }, { value: 70 }],
			[{ color: 'rgb(0, 0, 255)' }, { value: 'Surgery' }, { value: 0, color: 'red' }]
		],
		note: '* a note'
	})

	const g = svg.lastElementChild
	test.equal(g.getAttribute('transform'), 'translate(20, 210)', 'should start the table below the chart')
	const swatches = [...g.querySelectorAll('rect')].map(r => r.getAttribute('fill'))
	test.deepEqual(swatches, ['rgb(255, 0, 0)', 'rgb(0, 0, 255)'], 'should draw a swatch for each color-only cell')
	const texts = [...g.querySelectorAll('text')].map(t => t.textContent)
	test.deepEqual(
		texts,
		['Color', 'Module', 'Score', 'Diagnostics', '70', 'Surgery', '0', '* a note'],
		'should draw the header, each value including a zero, then the note'
	)
	const zero = [...g.querySelectorAll('text')].find(t => t.textContent === '0')
	test.equal(zero.getAttribute('fill'), 'red', 'should draw a value in its cell color')
	test.ok(Number(svg.getAttribute('height')) > 200 + 3 * 20, 'should grow the svg height to fit the rows and note')
	test.equal(svg.getAttribute('width'), '300', 'should keep the svg width when the table fits')

	if (test._ok) holder.remove()
	test.end()
})

tape('appendChartTable() widens the svg for a wide table', test => {
	const holder = getHolder()
	const svg = getSvg(holder, 50, 100)
	appendChartTable(svg, {
		columns: [{ label: 'Module' }],
		rows: [[{ value: 'A module name that is much wider than the fifty pixel chart' }]]
	})
	test.ok(Number(svg.getAttribute('width')) > 50, 'should widen the svg to fit the table')
	test.equal(svg.querySelectorAll('rect').length, 0, 'should not draw a swatch for a value cell')
	if (test._ok) holder.remove()
	test.end()
})
