import { regressionLinear, regressionPoly } from 'd3-regression'
import { lowess } from './lowess'
import type { Settings } from '../settings/Settings'

/*
The regression curve of a chart, for settings.regression.
*/

type Point = { x: number; y: number }
type Curve = [number, number][]
type RegressionType = Exclude<Settings['regression'], 'None'>

/** The fit of each regression type, of y on x: Linear is the least-squares line, which is the line that the R² of
 * the Pearson correlation is of; Polynomial is the least-squares polynomial of order 3; Lowess is the local
 * smoother of R's lowess(). */
const fits: { [type in RegressionType]: (points: Point[]) => Curve } = {
	Linear: points =>
		regressionLinear()
			.x(p => p.x)
			.y(p => p.y)(points),
	Polynomial: points =>
		regressionPoly()
			.x(p => p.x)
			.y(p => p.y)
			.order(3)(points),
	Lowess: points =>
		lowess(
			points.map(p => p.x),
			points.map(p => p.y)
		)
}

/** The regression curve of the points, as [x, y] points in the coordinates of the points given. A point with a
 * coordinate that is not finite is left out. undefined when there is no curve: for points that do not differ in x,
 * which y cannot be regressed on, or for a fit without a result, which gives coordinates that are not numbers,
 * such as a polynomial of order 3 through fewer than 4 points. */
export function getRegressionCurve(type: RegressionType, points: Point[]): Curve | undefined {
	const fit = fits[type]
	if (!fit) throw new Error(`unsupported regression type='${type}'`)
	const finitePoints = points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
	if (new Set(finitePoints.map(p => p.x)).size < 2) return undefined
	const curve = fit(finitePoints)
	if (curve.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return undefined
	// only the points, without the properties that d3-regression adds to its array
	return curve.map(p => [p[0], p[1]])
}
