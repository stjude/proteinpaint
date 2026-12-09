import tape from 'tape'
import { getRowLabel, getLegendText } from '../brainImaging.ts'

/* Tests:
    - getRowLabel: the label above the images of a divide-by category
    - getLegendText: the text of a legend item
*/

tape('\n', function (test) {
	test.comment('-***- plots/brainImaging -***-')
	test.end()
})

tape('getRowLabel: the label above the images of a divide-by category', test => {
	const img = { catNum: 40, url: '' }
	test.equal(getRowLabel('default', img, false), '', 'no label when not divided and not mirrored')
	test.equal(getRowLabel('SHH', img, true), 'SHH (n=40)', 'the category and its sample count when divided')

	const hidden = { ...img, mirror: { mirroredNum: 17, notLateralizedNum: 88, notLateralizedShown: false } }
	test.equal(
		getRowLabel('default', hidden, false),
		'40 lateralized tumors: 17 mirrored to the left; 88 not lateralized, not shown',
		'mirror mode, not divided'
	)
	test.equal(
		getRowLabel('SHH', hidden, true),
		'SHH (n=40): 17 mirrored to the left; 88 not lateralized, not shown',
		'mirror mode, divided'
	)

	const shown = { catNum: 128, url: '', mirror: { mirroredNum: 17, notLateralizedNum: 88, notLateralizedShown: true } }
	test.equal(
		getRowLabel('default', shown, false),
		'128 tumors: 17 mirrored to the left; 88 not lateralized, shown as they are',
		'mirror mode with the tumors that are not lateralized'
	)
	test.end()
})

tape('getLegendText: the text of a legend item', test => {
	test.equal(getLegendText('default', false), 'Combined Intensity', 'no color-by term, number of samples')
	test.equal(getLegendText('default', true), '% of samples', 'no color-by term, percent')
	test.equal(getLegendText('Male', false), 'Male', 'a color-by category, number of samples')
	test.equal(getLegendText('Male', true), 'Male (% of samples)', 'a color-by category, percent')
	test.end()
})
