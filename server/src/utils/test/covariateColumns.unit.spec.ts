import tape from 'tape'
import { covariateColumns } from '#src/utils/methylationMatrix.ts'

/*
test sections:

covariateColumns: a continuous factor is one column, a categorical one a column per category after the first
*/

tape('\n', t => {
	t.comment('-***- covariateColumns specs -***-')
	t.end()
})

tape(
	'covariateColumns: a continuous factor is one column, a categorical one a column per category after the first',
	t => {
		const tw = (mode: string) => ({ term: { name: 'x' }, q: { mode } })
		t.deepEqual(covariateColumns([1, 2], undefined), [], 'no factor adds no column')
		t.deepEqual(covariateColumns([0.5, 0.25, 0.75], tw('continuous')), [[0.5, 0.25, 0.75]], 'the values as they are')
		t.deepEqual(
			covariateColumns(['b', 'a', 'c', 'a'], tw('discrete')),
			[
				[1, 0, 0, 0],
				[0, 0, 1, 0]
			],
			'category a is the reference; b and c each have a 0/1 column'
		)
		t.throws(
			() => covariateColumns(['a', 'a'], tw('discrete')),
			/same value in every sample/,
			'one category has no effect to fit'
		)
		t.throws(() => covariateColumns([3, 3], tw('continuous')), /same value in every sample/, 'nor has a constant')
		t.end()
	}
)
