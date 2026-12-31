import tape from 'tape'
import { select } from 'd3-selection'
import { getCategoryBars, renderCategoryFace, renderDensityFace } from '../leftlabel.sample.faces'

/*
Tests:
	getCategoryBars() - with and without totals
	renderCategoryFace() - many categories
	renderDensityFace()
*/

tape('\n', test => {
	test.comment('-***- mds3/leftlabel.sample.faces -***-')
	test.end()
})

tape('getCategoryBars()', test => {
	const term = { values: { a: { label: 'Type A' } } }
	test.deepEqual(
		getCategoryBars(term, [
			['a', 5, 50],
			['b', 4, 8]
		]),
		[
			{ label: 'Type A', count: 5, total: 50, fraction: 0.1 },
			{ label: 'b', count: 4, total: 8, fraction: 0.5 }
		],
		'a bar is the fraction of the total when all categories have it'
	)
	test.deepEqual(
		getCategoryBars(term, [
			['a', 8, 50],
			['b', 4]
		]).map(b => b.fraction),
		[1, 0.5],
		'otherwise it is relative to the category with most samples'
	)
	test.end()
})

tape('renderCategoryFace()', test => {
	const holder = select(document.body).append('div').style('width', '230px')
	const counts = Array.from({ length: 11 }, (_, i): [string, number] => [`category ${i}`, 20 - i])
	renderCategoryFace(holder, {}, counts)
	const text = holder.text()
	test.ok(text.includes('11 categories'), 'shows the number of categories')
	test.ok(text.includes('category 7') && !text.includes('category 8'), 'only shows those that fit')
	test.ok(text.includes('3 more'), 'and the number of the others')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderDensityFace()', test => {
	const holder = select(document.body).append('div').style('width', '230px')
	const bins = [0, 25, 50, 75, 100].map((x0, i) => ({ x0, density: [0, 2, 4, 1, 0][i] }))
	renderDensityFace(
		holder,
		{ valueConversion: { scaleFactor: 0.1 } },
		{ min: 0, max: 100, charts: { '': { plots: [{ density: { bins, densityMin: 0, densityMax: 4 } }] } } }
	)
	const svg = holder.select('svg')
	test.ok(Number.parseInt(svg.attr('width')) <= 230, 'the violin fits in the tile')
	const ticks = svg
		.selectAll('.tick text')
		.nodes()
		.map((n: any) => Number(n.textContent))
	test.equal(Math.max(...ticks), 10, 'the axis has converted values')
	test.ok(svg.select('.overlay').empty(), 'a range cannot be selected on a face')
	if ((test as any)._ok) holder.remove()
	test.end()
})
