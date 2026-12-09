import tape from 'tape'
import { placeLabels } from '../manhattan.ts'

/*
Tests:
	placeLabels() writes a name to the right of its point, to the left where the right is taken, or not at all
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
		// 13 px letters, 0.65 of that wide: 42.25 px, and 8 px from the point
		test.deepEqual(
			placeLabels(
				[
					{ ...at(50, 20), bold: true },
					{ ...at(180, 60), bold: true }
				],
				layout
			).map(l => [l.text, l.x, l.anchor]),
			[
				['ABCDE', 58, 'start'],
				['ABCDE', 172, 'end']
			],
			'should write a bold name further from its point, past its ring, and wider'
		)
		test.end()
	}
)
