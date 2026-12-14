import tape from 'tape'
import { getRegressionCurve } from '../model/regression.ts'
import { lowess } from '../model/lowess.ts'

/** Tests:
 *  - Linear is the least-squares line of R's lm()
 *  - Polynomial is the least-squares polynomial of order 3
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
	const curve = getRegressionCurve('Linear', cars)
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
	const curve = getRegressionCurve('Polynomial', points) || []
	test.ok(curve.length > 2, 'Should give the curve as more than two points.')
	test.equal(curve[0][0], -3, 'Should start the curve at the smallest x.')
	test.equal(curve[curve.length - 1][0], 5, 'Should end the curve at the largest x.')
	const maxDiff = Math.max(...curve.map(p => Math.abs(p[1] - cubic(p[0]))))
	test.ok(maxDiff < 1e-6, `Should give the polynomial that the points are of (max difference ${maxDiff}).`)
	test.end()
})

tape('Lowess is the curve of lowess()', function (test) {
	test.deepEqual(
		getRegressionCurve('Lowess', cars),
		lowess(carsSpeed, carsDist),
		'Should give the fitted value of each point.'
	)
	test.end()
})

tape('a point that is not finite is left out', function (test) {
	const points = [...cars, { x: NaN, y: 5 }, { x: 5, y: Infinity }, { x: undefined as any, y: 1 }]
	for (const type of ['Linear', 'Polynomial', 'Lowess'] as const) {
		test.deepEqual(
			getRegressionCurve(type, points),
			getRegressionCurve(type, cars),
			`Should give the ${type} curve of the other points.`
		)
	}
	test.end()
})

tape('there is no curve without a fit', function (test) {
	for (const type of ['Linear', 'Polynomial', 'Lowess'] as const) {
		test.equal(getRegressionCurve(type, []), undefined, `Should give no ${type} curve for no points.`)
	}
	const sameX = [
		{ x: 2, y: 1 },
		{ x: 2, y: 5 },
		{ x: 2, y: 9 }
	]
	for (const type of ['Linear', 'Polynomial', 'Lowess'] as const) {
		test.equal(getRegressionCurve(type, sameX), undefined, `Should give no ${type} curve for points of the same x.`)
		test.equal(getRegressionCurve(type, [{ x: 1, y: 1 }]), undefined, `Should give no ${type} curve for one point.`)
	}
	test.equal(
		getRegressionCurve('Polynomial', [
			{ x: 1, y: 1 },
			{ x: 2, y: 3 }
		]),
		undefined,
		'Should give no polynomial of order 3 through two points.'
	)
	test.deepEqual(
		getRegressionCurve('Linear', [
			{ x: 1, y: 1 },
			{ x: 2, y: 3 }
		]),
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
			() => getRegressionCurve(type as any, cars),
			/unsupported regression type/,
			`Should throw for the type ${type}.`
		)
	}
	test.end()
})
