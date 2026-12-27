import tape from 'tape'
import { drawVolcanoRings, getDotRadiusPx, layoutVolcano, type VolcanoLayoutRequest } from '../volcanoLayout.ts'

/* Tests
	- getDotRadiusPx()
	- layoutVolcano(): significant rows and their counts by direction
	- layoutVolcano(): positions
	- layoutVolcano(): p of 0
	- layoutVolcano(): centerX
	- layoutVolcano(): invalid input
	- drawVolcanoRings()

The use of these by the server is tested in server/src/test/renderVolcano.unit.spec.ts, and by the client in
client/plots/volcano/test/drawVolcano.unit.spec.ts. */

const row = (fold_change: number, p: number) => ({ fold_change, original_p_value: p / 10, adjusted_p_value: p })

function getRequest(over: Partial<VolcanoLayoutRequest> = {}): VolcanoLayoutRequest {
	return {
		significanceThresholds: { pValueCutoff: 2, pValueType: 'adjusted', foldChangeCutoff: 1 },
		pixelWidth: 100,
		pixelHeight: 100,
		radiusPx: 5,
		...over
	}
}

tape('\n', test => {
	test.comment('-***- volcanoLayout -***-')
	test.end()
})

tape('getDotRadiusPx()', test => {
	test.deepEqual([0.2, 1, 5.9].map(getDotRadiusPx), [1, 1, 5], 'should be a whole number of at least 1')
	test.end()
})

tape('layoutVolcano(): significant rows and their counts by direction', test => {
	const rows = [row(2, 1e-3), row(-2, 1e-5), row(3, 0.5), row(0.5, 1e-9), row(4, 1e-4), row(1, 1e-9), row(2, 0.01)]
	const { significant, points, totalSignificantUp, totalSignificantDown } = layoutVolcano(rows, getRequest())
	test.deepEqual(significant, [1, 4, 0], 'should have the rows past both cutoffs, not at them, by ascending p')
	test.deepEqual(
		points.map(p => p.significant),
		[true, true, false, false, true, false, false],
		'should mark the same points'
	)
	test.deepEqual([totalSignificantUp, totalSignificantDown], [2, 1], 'should count them by direction')

	const original = getRequest()
	original.significanceThresholds.pValueType = 'original'
	test.deepEqual(layoutVolcano(rows, original).significant, [1, 4, 0, 6], 'should use the original p-value when asked')
	test.end()
})

tape('layoutVolcano(): positions', test => {
	const { points, plotExtent } = layoutVolcano([row(-4, 1), row(2, 1e-10)], getRequest())
	test.deepEqual([plotExtent.pixelWidth, plotExtent.pixelHeight], [110, 110], 'should pad the image by the radius')
	const at = points.map(p => [p.pixel_x, p.pixel_y].map(v => Math.round(v * 1e6) / 1e6))
	test.deepEqual(at[0], [5, 105], 'should place the lowest fold change and p=1 at the bottom left, inside the padding')
	test.deepEqual(at[1], [80, 5], 'should place the smallest p at the top, on an x axis that is symmetric around 0')
	test.deepEqual(
		[plotExtent.xMinUnpadded, plotExtent.xMaxUnpadded, plotExtent.yMinUnpadded, plotExtent.yMaxUnpadded],
		[-4, 4, 0, 10],
		'should have the extent of the data for the axes'
	)
	test.end()
})

tape('layoutVolcano(): p of 0', test => {
	const { points, significant } = layoutVolcano([row(2, 0), row(2, 1e-6)], getRequest())
	test.deepEqual(significant, [0, 1], 'should be the most significant')
	test.equal(points[0].y, points[1].y, 'should be drawn at the height of the smallest p above 0')
	test.end()
})

tape('layoutVolcano(): centerX', test => {
	const rows = [row(1, 1e-3), row(1.5, 1e-3), row(4, 1e-3)]
	const { xOffset, significant } = layoutVolcano(rows, getRequest({ centerX: true }))
	test.equal(xOffset, 1.5, 'should be the median')
	test.deepEqual(significant, [2], 'should apply the cutoff to the distance from the median')
	test.end()
})

tape('layoutVolcano(): invalid input', test => {
	const cutoff = getRequest()
	cutoff.significanceThresholds.foldChangeCutoff = -1
	test.throws(() => layoutVolcano([], cutoff), /foldChangeCutoff/, 'should refuse a cutoff below 0')
	test.throws(
		() => layoutVolcano([row(NaN, 1)], getRequest()),
		/fold_change/,
		'should refuse a row without fold change'
	)
	const noAdjusted = { fold_change: 1, original_p_value: 0.1 }
	test.throws(() => layoutVolcano([noAdjusted], getRequest()), /adjusted_p_value/, 'should refuse a row without the p')
	test.equal(layoutVolcano([], getRequest()).points.length, 0, 'should take no rows')
	test.end()
})

tape('drawVolcanoRings()', test => {
	const calls: any[] = []
	const log =
		(name: string) =>
		(...args: number[]) =>
			calls.push([name, ...args.slice(0, 3)])
	const ctx = {
		strokeStyle: '',
		lineWidth: 0,
		beginPath: log('beginPath'),
		moveTo: log('moveTo'),
		arc: log('arc'),
		stroke: log('stroke')
	}
	const point = { fc: 1, p: 1, y: 0, significant: false }
	const points = [
		{ ...point, pixel_x: 10, pixel_y: 20 },
		{ ...point, pixel_x: 30, pixel_y: 40 }
	]
	drawVolcanoRings(ctx, points, 3, '#ff0000')
	test.equal(ctx.strokeStyle, '#ff0000', 'should use the color')
	test.deepEqual(
		calls,
		[['beginPath'], ['moveTo', 13, 20], ['arc', 10, 20, 3], ['moveTo', 33, 40], ['arc', 30, 40, 3], ['stroke']],
		'should stroke a few rings as one path, without a line between them'
	)

	const count = (name: string) => calls.filter(c => c[0] == name).length
	for (const [numRings, numPaths] of [
		[0, 0],
		[200, 1],
		[401, 3]
	]) {
		calls.length = 0
		drawVolcanoRings(ctx, Array(numRings).fill(points[0]), 3, '#ff0000')
		test.deepEqual(
			['arc', 'beginPath', 'stroke'].map(count),
			[numRings, numPaths, numPaths],
			`should stroke ${numRings} rings as ${numPaths} paths, as a path of too many is slow`
		)
	}
	test.end()
})
