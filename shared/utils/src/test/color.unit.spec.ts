import tape from 'tape'
import { contrastColors, hueStepColors, colorDistance, minColorDistance } from '../color.ts'
import { getColorScheme, getColors } from '../common.ts'

tape('\n', function (test) {
	test.comment('-***- color specs -***-')
	test.end()
})

tape('contrastColors()', t => {
	const colors = contrastColors(30)
	t.equal(colors.length, 30, 'should return the requested number of colors')
	t.ok(
		colors.every(c => /^#[0-9a-f]{6}$/.test(c)),
		'should return hex colors'
	)
	t.equal(new Set(colors).size, 30, 'should not repeat a color')
	t.deepEqual(contrastColors(12), colors.slice(0, 12), 'should give the same first colors for a smaller number')
	t.ok(minColorDistance(colors) > 0.1, 'should keep 30 colors apart')
	t.ok(minColorDistance(colors.slice(0, 10)) > 0.18, 'should keep the first 10 colors farther apart')
	t.ok(Math.min(...colors.map(c => colorDistance(c, '#ffffff'))) > 0.15, 'should stay away from the white background')

	const seeds = ['#ff0000', '#0000ff']
	const seeded = contrastColors(6, { seeds })
	t.deepEqual(seeded.slice(0, 2), seeds, 'should start with the seed colors')
	t.ok(minColorDistance(seeded) > 0.2, 'should keep the next colors away from the seeds')

	const light = contrastColors(8, { lightness: [0.7, 0.9], avoid: ['#000000'] })
	t.ok(Math.min(...light.map(c => colorDistance(c, '#000000'))) > 0.6, 'should apply the lightness range')
	t.equal(contrastColors(2000).length, 2000, 'should repeat the sequence when out of candidates')
	t.throws(() => contrastColors(3, { avoid: ['white'] }), /not a hex color/, 'should reject a non-hex color')
	t.end()
})

tape('hueStepColors()', t => {
	const colors = hueStepColors(12)
	t.equal(new Set(colors).size, 12, 'should return distinct colors')
	t.deepEqual(hueStepColors(6), colors.slice(0, 6), 'should give the same first colors for a smaller number')
	t.ok(minColorDistance(colors.slice(0, 6)) > 0.2, 'should keep the first 6 colors apart')
	t.notDeepEqual(hueStepColors(3, { startHue: 200 }), colors.slice(0, 3), 'should apply the start hue')
	t.end()
})

tape('colorDistance()', t => {
	t.equal(colorDistance('#abc', '#aabbcc'), 0, 'should give 0 for the same color')
	t.ok(Math.abs(colorDistance('#000000', '#ffffff') - 1) < 0.001, 'should give 1 for black and white')
	t.end()
})

tape('getColorScheme() contrast option', t => {
	t.deepEqual(getColorScheme(30, { contrast: {} }), contrastColors(30), 'should use contrastColors() above 20 colors')
	t.deepEqual(
		getColorScheme(30, { contrast: { avoid: ['#000000'] } }),
		contrastColors(30, { avoid: ['#000000'] }),
		'should pass the options to contrastColors()'
	)
	t.notDeepEqual(getColorScheme(30), contrastColors(30), 'should keep the rainbow above 20 colors without the option')
	t.deepEqual(getColorScheme(10, { contrast: {} }), getColorScheme(10), 'should keep the fixed scheme up to 20 colors')
	const scale = getColors(30, { contrast: {} })
	t.equal(scale('a'), contrastColors(1)[0], 'should give a scale of the contrasting colors from getColors()')
	t.end()
})
