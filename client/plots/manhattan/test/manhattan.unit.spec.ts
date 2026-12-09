import tape from 'tape'
import { select } from 'd3-selection'
import { placeLabels, plotManhattan, manhattanLayoutDefaults } from '../manhattan.ts'

/*
Tests:
	placeLabels() writes a name to the right of its point, to the left where the right is taken, or not at all
	plotManhattan() draws the marks of a caller, and its legend under the plot when the title leaves no room
*/

tape('\n', test => {
	test.comment('-***- plots/manhattan/manhattan -***-')
	test.end()
})

tape(
	'placeLabels() writes a name to the right of its point, to the left where the right is taken, or not at all',
	test => {
		// a name of 5 letters is 30 px wide and 10 high
		const layout = { plotWidth: 200, gap: 5, fontSize: 10 }
		const at = (pixel_x: number, pixel_y: number, text = 'ABCDE') => ({ point: { pixel_x, pixel_y }, text })
		const place = (...labels: ReturnType<typeof at>[]) =>
			placeLabels(labels, layout).map(l => [l.text, l.x, l.y, l.anchor])

		test.deepEqual(
			place(at(50, 20)),
			[['ABCDE', 55, 20, 'start']],
			'should start a name a gap to the right of its point'
		)
		test.deepEqual(
			place(at(180, 20)),
			[['ABCDE', 175, 20, 'end']],
			'should end it a gap to the left where the plot ends'
		)
		test.deepEqual(
			place(at(50, 20, 'FIRST'), at(100, 22, 'OTHER')),
			[
				['FIRST', 55, 20, 'start'],
				['OTHER', 105, 22, 'start']
			],
			'should write both names to the right where they are apart'
		)
		test.deepEqual(
			place(at(50, 20, 'FIRST'), at(60, 24, 'OTHER')),
			[
				['FIRST', 45, 20, 'end'],
				['OTHER', 65, 24, 'start']
			],
			'should write a name to the left where to the right it would cover another point to name'
		)
		test.deepEqual(
			place(at(150, 20, 'FIRST'), at(190, 20, 'OTHER')),
			[['FIRST', 155, 20, 'start']],
			'should leave out a name that to the right leaves the plot and to the left covers a name already written'
		)
		test.deepEqual(place(at(10, 20, 'A'.repeat(40))), [], 'should leave out a name that the plot has no room for')
		test.deepEqual(placeLabels([], layout), [], 'should place nothing for no name')
		test.end()
	}
)

tape(
	'plotManhattan() draws the marks of a caller, and its legend under the plot when the title leaves no room',
	test => {
		const holder = select('body').append('div')
		const data = {
			png: '',
			plotData: { points: [], y_min: -10, y_max: 50, y_pad: 1, x_buffer: 0, total_genome_length: 1000, chrom_data: {} }
		}
		const settings = { ...manhattanLayoutDefaults, plotWidth: 300, plotHeight: 100 }
		const legend = ['Loss', 'a name much longer than the width of an item', 'another long name of the legend'].map(
			label => ({ label, color: 'blue' })
		)
		const plot = plotManhattan(holder, data, settings, undefined, {
			title: 'A title',
			legend,
			marks: [
				{ point: { pixel_x: 10, pixel_y: 20 }, color: 'red' },
				{ point: { pixel_x: 30, pixel_y: 40 }, color: 'red', hollow: true }
			]
		})
		const marks = holder.selectAll('[data-testid="sjpp-manhattan-marks"] circle').nodes() as SVGCircleElement[]
		test.deepEqual(
			marks.map(m => [m.getAttribute('cx'), m.getAttribute('fill'), m.getAttribute('stroke')]),
			[
				['10', 'red', 'white'],
				['30', 'white', 'red']
			],
			'should fill a mark with its color, and draw an open one with it'
		)
		const svg = holder.select('[data-testid="sjpp-manhattan"]').node() as SVGSVGElement
		const box = (node: Element) => node.getBoundingClientRect()
		const items = holder.selectAll('[data-testid="sjpp-manhattan-legend"] > g').nodes() as SVGGElement[]
		test.equal(items.length, 3, 'should draw each item of the legend')
		test.ok(box(items[0]).top > box(holder.select('image').node() as Element).bottom, 'should draw it under the plot')
		test.ok(box(items[2]).top > box(items[1]).top, 'should start a row for an item that the row has no room for')
		test.ok(
			items.every(g => box(g).right <= box(svg).right && box(g).bottom <= box(svg).bottom),
			'should keep every item inside the svg'
		)
		plot.destroy()
		if ((test as any)._ok) holder.remove()
		test.end()
	}
)
