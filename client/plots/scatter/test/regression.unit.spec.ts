import tape from 'tape'
import { getRegressionCurve } from '../model/regression.ts'
import { lowess } from '../model/lowess.ts'

/** Tests:
 *  - Linear is the least-squares line of R's lm()
 *  - Polynomial is the least-squares polynomial of order 3
 *  - Polynomial is drawn in steps of a pixel in the plot area, and in longer steps beyond it
 *  - Polynomial of points that are all on one side of the plot area
 *  - Lowess is the curve of lowess()
 *  - a point that is not finite is left out
 *  - there is no curve without a fit
 *  - an unsupported type is rejected
 */

// R's cars dataset
const carsSpeed = [
	4, 4, 7, 7, 8, 9, 10, 10, 10, 11, 11, 12, 12, 12, 12, 13, 13, 13, 13, 14, 14, 14, 14, 15, 15, 15, 16, 16, 17, 17, 17,
	18, 18, 18, 18, 19, 19, 19, 20, 20, 20, 20, 20, 22, 23, 24, 24, 24, 24, 25
]
const carsDist = [
	2, 10, 4, 22, 16, 10, 18, 26, 34, 17, 28, 14, 20, 24, 28, 26, 34, 34, 46, 26, 36, 60, 80, 20, 26, 54, 32, 40, 32, 40,
	50, 42, 56, 76, 84, 36, 46, 68, 32, 48, 52, 56, 64, 66, 54, 70, 92, 93, 120, 85
]
const cars = carsSpeed.map((x, i) => ({ x, y: carsDist[i] }))
// the x axis of a plot area that the points of cars, and of the other tests that use it, are in
const xRange = [-10, 30]

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/scatter/model/regression -***-')
	test.end()
})

tape('Linear is the least-squares line of R', function (test) {
	// from R 4.5.2, coef(lm(dist ~ speed, cars))
	const intercept = -17.5790948905109445
	const slope = 3.9324087591240877
	const curve = getRegressionCurve('Linear', cars, xRange)
	test.equal(curve?.length, 2, 'Should give the two ends of the line.')
	test.deepEqual(
		curve?.map(p => p[0]),
		[4, 25],
		'Should give the line from the smallest to the largest x.'
	)
	const maxDiff = Math.max(...(curve || []).map(p => Math.abs(p[1] - (intercept + slope * p[0]))))
	test.ok(maxDiff < 1e-9, `Should match the line of R's lm() (max difference ${maxDiff}).`)
	test.end()
})

tape('Polynomial is the least-squares polynomial of order 3', function (test) {
	// points of a polynomial of order 3, which the fit goes through
	const cubic = (x: number) => 0.5 * x ** 3 - 2 * x ** 2 + x + 3
	const points = [-3, -2, -1, 0, 1, 2, 3, 4, 5].map(x => ({ x, y: cubic(x) }))
	const curve = getRegressionCurve('Polynomial', points, xRange) || []
	test.ok(curve.length > 2, 'Should give the curve as more than two points.')
	test.equal(curve[0][0], -3, 'Should start the curve at the smallest x.')
	test.equal(curve[curve.length - 1][0], 5, 'Should end the curve at the largest x.')
	const maxDiff = Math.max(...curve.map(p => Math.abs(p[1] - cubic(p[0]))))
	test.ok(maxDiff < 1e-6, `Should give the polynomial that the points are of (max difference ${maxDiff}).`)
	test.end()
})

tape('Polynomial is drawn in steps of a pixel in the plot area, and in longer steps beyond it', function (test) {
	test.timeoutAfter(1000)
	// A plot area of 300 pixels, with a point at each pixel of x, and points far beyond both ends of the x axis.
	// The points are of a polynomial that is steep: in y, it is from 3375 above to 3375 below the middle of the
	// plot area, and more beyond the x axis.
	const plotRange = [80, 380]
	const cubic = (x: number) => 180 + 0.001 * (x - 230) ** 3
	const xs = [-3000, -700, ...Array.from({ length: 301 }, (_, i) => 80 + i), 900, 5000]
	const curve = getRegressionCurve(
		'Polynomial',
		xs.map(x => ({ x, y: cubic(x) })),
		plotRange
	)!
	test.equal(curve[0][0], -3000, 'Should start the curve at the smallest x, beyond the x axis.')
	test.equal(curve[curve.length - 1][0], 5000, 'Should end the curve at the largest x, beyond the x axis.')
	const inPlot = curve.map(p => p[0]).filter(x => x >= plotRange[0] && x <= plotRange[1])
	test.deepEqual([inPlot[0], inPlot[inPlot.length - 1]], plotRange, 'Should have a point at each end of the x axis.')
	const maxStep = Math.max(...inPlot.slice(1).map((x, i) => x - inPlot[i]))
	test.ok(maxStep <= 1, `Should have points that are a pixel apart or less in the plot area (max ${maxStep}).`)
	test.ok(
		curve.every((p, i) => !i || p[0] > curve[i - 1][0]),
		'Should have points of increasing x, without a point twice.'
	)
	// 301 in the plot area, and 100 steps on each side
	test.equal(curve.length, 501, 'Should not have more points for a curve that is steep, or goes far beyond the axis.')
	const maxDiff = Math.max(...curve.map(p => Math.abs(p[1] - cubic(p[0])) / Math.max(1, Math.abs(cubic(p[0])))))
	test.ok(maxDiff < 1e-6, `Should give the polynomial that the points are of (max relative difference ${maxDiff}).`)
	test.end()
})

tape('Polynomial of points that are all on one side of the plot area', function (test) {
	const cubic = (x: number) => 0.001 * x ** 3
	const points = Array.from({ length: 50 }, (_, i) => ({ x: 500 + 40 * i, y: cubic(500 + 40 * i) }))
	for (const plotRange of [
		[80, 380],
		[3000, 3300]
	]) {
		const curve = getRegressionCurve('Polynomial', points, plotRange)!
		test.deepEqual(
			[curve.length, curve[0][0], curve[curve.length - 1][0]],
			[101, 500, 2460],
			`Should give the curve from the smallest to the largest x in 100 steps, for a plot area of ${plotRange}.`
		)
	}
	// less than a pixel apart
	const near = getRegressionCurve(
		'Polynomial',
		[0, 0.1, 0.2, 0.3, 0.4].map(x => ({ x, y: cubic(x) })),
		[80, 380]
	)!
	test.deepEqual(
		near.map(p => p[0]),
		[0, 0.4],
		'Should give the two ends of a curve that is not a pixel wide.'
	)
	test.end()
})

tape('Lowess is the curve of lowess()', function (test) {
	test.deepEqual(
		getRegressionCurve('Lowess', cars, xRange),
		lowess(carsSpeed, carsDist),
		'Should give the fitted value of each point.'
	)
	test.end()
})

tape('a point that is not finite is left out', function (test) {
	const points = [...cars, { x: NaN, y: 5 }, { x: 5, y: Infinity }, { x: undefined as any, y: 1 }]
	for (const type of ['Linear', 'Polynomial', 'Lowess'] as const) {
		test.deepEqual(
			getRegressionCurve(type, points, xRange),
			getRegressionCurve(type, cars, xRange),
			`Should give the ${type} curve of the other points.`
		)
	}
	test.end()
})

tape('there is no curve without a fit', function (test) {
	for (const type of ['Linear', 'Polynomial', 'Lowess'] as const) {
		test.equal(getRegressionCurve(type, [], xRange), undefined, `Should give no ${type} curve for no points.`)
	}
	const sameX = [
		{ x: 2, y: 1 },
		{ x: 2, y: 5 },
		{ x: 2, y: 9 }
	]
	for (const type of ['Linear', 'Polynomial', 'Lowess'] as const) {
		test.equal(
			getRegressionCurve(type, sameX, xRange),
			undefined,
			`Should give no ${type} curve for points of the same x.`
		)
		test.equal(
			getRegressionCurve(type, [{ x: 1, y: 1 }], xRange),
			undefined,
			`Should give no ${type} curve for one point.`
		)
	}
	test.equal(
		getRegressionCurve(
			'Polynomial',
			[
				{ x: 1, y: 1 },
				{ x: 2, y: 3 }
			],
			xRange
		),
		undefined,
		'Should give no polynomial of order 3 through two points.'
	)
	test.deepEqual(
		getRegressionCurve(
			'Linear',
			[
				{ x: 1, y: 1 },
				{ x: 2, y: 3 }
			],
			xRange
		),
		[
			[1, 1],
			[2, 3]
		],
		'Should give the line through two points, as points without other properties.'
	)
	test.end()
})

tape('an unsupported type is rejected', function (test) {
	for (const type of ['None', 'Loess', undefined]) {
		test.throws(
			() => getRegressionCurve(type as any, cars, xRange),
			/unsupported regression type/,
			`Should throw for the type ${type}.`
		)
	}
	test.end()
})
