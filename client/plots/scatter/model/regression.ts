import { extent } from 'd3'
import { regressionLinear, regressionPoly } from 'd3-regression'
import { lowess } from './lowess'
import type { Settings } from '../settings/Settings'

/*
The regression curve of a chart, for settings.regression.
*/

type Point = { x: number; y: number }
type Curve = [number, number][]
/** the two ends of the x axis of the plot area, in the coordinates of the points, as the range of its scale */
type XRange = number[]
type RegressionType = Exclude<Settings['regression'], 'None'>

/** The most steps that a curve that is not a line is drawn in, on each side of the plot area: the steps are longer
 * there than in the plot area, so that the number of points of a curve does not grow with how far its points go
 * beyond the axis */
const maxStepsBeyondAxis = 100

/** The fit of each regression type, of y on x: Linear is the least-squares line, which is the line that the R² of
 * the Pearson correlation is of; Polynomial is the least-squares polynomial of order 3; Lowess is the local
 * smoother of R's lowess(). */
const fits: { [type in RegressionType]: (points: Point[], xRange: XRange) => Curve } = {
	Linear: points =>
		regressionLinear()
			.x(p => p.x)
			.y(p => p.y)(points),
	Polynomial: (points, xRange) => {
		const [xMin, xMax] = extent(points, p => p.x) as [number, number]
		// Only the polynomial of d3-regression is used, and not its curve: it adds points to the curve until it
		// is smooth, which are tens of thousands, in seconds, for a curve that is steep, as that of points far
		// beyond an axis. A domain without a width gives no curve to add points to.
		const { predict } = regressionPoly()
			.x(p => p.x)
			.y(p => p.y)
			.order(3)
			.domain([xMin, xMin])(points)
		return getCurveXs(xMin, xMax, xRange).map(x => [x, predict(x)])
	},
	Lowess: points =>
		lowess(
			points.map(p => p.x),
			points.map(p => p.y)
		)
}

/** The regression curve of the points, as [x, y] points in the coordinates of the points given, from the smallest
 * to the largest x. xRange is used for a curve that is not a line, see getCurveXs(). A point with a
 * coordinate that is not finite is left out. undefined when there is no curve: for points that do not differ in x,
 * which y cannot be regressed on, or for a fit without a result, which gives coordinates that are not numbers,
 * such as a polynomial of order 3 through fewer than 4 points. */
export function getRegressionCurve(type: RegressionType, points: Point[], xRange: XRange): Curve | undefined {
	const fit = fits[type]
	if (!fit) throw new Error(`unsupported regression type='${type}'`)
	const finitePoints = points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
	if (new Set(finitePoints.map(p => p.x)).size < 2) return undefined
	const curve = fit(finitePoints, xRange)
	if (curve.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return undefined
	// only the points, without the properties that d3-regression adds to its array
	return curve.map(p => [p[0], p[1]])
}

/** The x values that a curve from xMin to xMax is drawn through, for a curve that is not a line. They are 1
 * apart or less, which is a pixel, within xRange, where the curve is drawn in the plot area. Beyond xRange, where
 * the curve is seen only after zooming out or panning, they are in at most maxStepsBeyondAxis steps on each
 * side. */
function getCurveXs(xMin: number, xMax: number, xRange: XRange): number[] {
	// the part of xRange that the curve is in, which is one of its ends for a curve that is all on one side
	const start = Math.min(Math.max(Math.min(...xRange), xMin), xMax)
	const end = Math.min(Math.max(Math.max(...xRange), xMin), xMax)
	return [
		...getSteps(xMin, start, maxStepsBeyondAxis).slice(0, -1),
		...getSteps(start, end),
		...getSteps(end, xMax, maxStepsBeyondAxis).slice(1)
	]
}

/** The values from one to the other, with both, in steps of the same length, which is 1 or less, or more for
 * values that are more than maxSteps apart. One value when they are the same. */
function getSteps(from: number, to: number, maxSteps = Infinity): number[] {
	const stepCount = Math.min(Math.ceil(to - from), maxSteps)
	if (stepCount < 1) return [from]
	// the last value is `to` itself, and not a sum that is rounded from it
	return Array.from({ length: stepCount + 1 }, (_, i) => (i == stepCount ? to : from + ((to - from) * i) / stepCount))
}
