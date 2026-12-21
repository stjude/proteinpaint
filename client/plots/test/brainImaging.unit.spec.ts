import tape from 'tape'
import { getRowLabel, getLegendText, getLegendScale, getScaleRange } from '../brainImaging.ts'

/* Tests:
    - getRowLabel: the label above the images of a divide-by category
    - getLegendText: the text of a legend item
    - getLegendScale: the colors of a legend bar and their values
    - getScaleRange: the range of the color scale of an image request
*/

tape('\n', function (test) {
	test.comment('-***- plots/brainImaging -***-')
	test.end()
})

tape('getRowLabel: the label above the images of a divide-by category', test => {
	const img = { catNum: 40, url: '' }
	test.equal(getRowLabel('default', img, false), '', 'no label when not divided and not mirrored')
	test.equal(getRowLabel('SHH', img, true), 'SHH (n=40)', 'the category and its sample count when divided')

	const byCenter = { catNum: 128, url: '', mirror: { mirroredNum: 59 } }
	test.equal(getRowLabel('default', byCenter, false), '128 tumors: 59 mirrored to the left', 'mirror mode, not divided')
	test.equal(getRowLabel('SHH', byCenter, true), 'SHH (n=128): 59 mirrored to the left', 'mirror mode, divided')

	const hiddenSpots = { below: 3, percent: false }
	test.equal(
		getRowLabel('default', { ...img, hidden: hiddenSpots }, false),
		'Spots with fewer than 3 samples are not shown',
		'the spots that are not drawn, when there is no other label'
	)
	test.equal(
		getRowLabel('SHH', { ...byCenter, hidden: hiddenSpots }, true),
		'SHH (n=128): 59 mirrored to the left; spots with fewer than 3 samples are not shown',
		'after the other label'
	)
	test.equal(
		getRowLabel('SHH', { ...img, hidden: { below: 5, percent: true } }, true),
		'SHH (n=40); spots with less than 5% of the samples are not shown',
		'in percent of the samples'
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

tape('getLegendScale: the colors of a legend bar and their values', test => {
	test.deepEqual(
		getLegendScale({ color: '#ffffff', colors: ['#000000', '#ff0000', '#ffffff'], maxLength: 128 }),
		{ colors: ['#000000', '#ff0000', '#ffffff'], domain: [0, 64, 128] },
		'no color-by term: the colors of the image, evenly spaced up to the top of the scale'
	)
	test.deepEqual(
		getLegendScale({ color: '#ff0000', maxLength: 40, lowOpacity: 0.5 }),
		{ colors: ['#ff8080', '#ff0000'], domain: [0, 40] },
		'a color-by category: from a tint of its color'
	)
	test.deepEqual(
		getLegendScale({ color: 'white', maxLength: 1 }),
		{ colors: ['#ffffff', 'white'], domain: [0, 1] },
		'a hidden category: from white'
	)
	const heat = ['#ffe6e6', '#ff0000', '#ff8000', '#ffff00', '#ffffff']
	test.deepEqual(
		getLegendScale({ color: '#ffffff', colors: heat, maxLength: 100, minLength: 5 }),
		{ colors: ['#ffb8b8', '#ff0000', '#ff8000', '#ffff00', '#ffffff'], domain: [5, 25, 50, 75, 100] },
		'a scale that starts above 0: the color at its start, then the colors above it at their own values'
	)
	test.deepEqual(
		getLegendScale({ color: '#ffffff', colors: heat, maxLength: 100, minLength: 25 }),
		{ colors: ['#ff0000', '#ff8000', '#ffff00', '#ffffff'], domain: [25, 50, 75, 100] },
		'a start at the value of a color: that color, once'
	)
	test.deepEqual(
		getLegendScale({ color: '#ffffff', colors: heat, maxLength: 200, minLength: 120 }),
		{ colors: ['#ffb300', '#ffff00', '#ffffff'], domain: [120, 150, 200] },
		'a start above some of the colors, on a scale that tops at 200'
	)
	test.deepEqual(
		getLegendScale({ color: '#ff0000', maxLength: 40, minLength: 20, lowOpacity: 0.5 }),
		{ colors: ['#ff4040', '#ff0000'], domain: [20, 40] },
		'also for a color-by category'
	)
	test.end()
})

tape('getScaleRange: the range of the color scale of an image request', test => {
	const settings = { scaleRangePercent: { min: 5, max: 100 }, scaleRangeSamples: { min: 2, max: 50 } }
	test.deepEqual(getScaleRange(settings, true), { min: 5, max: 100 }, 'the range in percent, for the scale in percent')
	test.deepEqual(getScaleRange(settings, false), { min: 2, max: 50 }, 'the range in samples, for the scale in samples')
	test.equal(
		getScaleRange({ scaleRangePercent: { min: 5, max: 100 } }, false),
		undefined,
		'none for the scale in samples until the user sets one: the range in percent is not used for it'
	)
	test.equal(getScaleRange({}, true), undefined, 'none for a session saved before the setting was added')
	test.end()
})
