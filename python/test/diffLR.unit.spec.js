/**
 * diffLR.unit.spec.js
 * Run test script as follows (from 'proteinpaint/'):
 *  	node python/test/diffLR.unit.spec.js
 *
 * Unit test for python/src/diffLR.py, the two-group test of ligand-receptor values.
 *
 * The script's offline selftest writes a matrix of 6 rows and 10 samples, with missing values, and asserts
 * which rows are tested, why the others are not, and every value of the tested rows: the counts, means and
 * detected fractions, the fold change with the pseudocount, the p-value of each row against the test run on
 * that row alone, and the adjusted p-values.
 */

import tape from 'tape'
import { run_python, setPythonBinPath } from '@sjcrh/proteinpaint-python'

// local convenience: use the same interpreter the dev server is configured with
if (process.env.PP_PYTHON) setPythonBinPath(process.env.PP_PYTHON)

const python_script = 'diffLR.py'

/**************
 * Test sections
 **************/
tape('\n', function (test) {
	test.comment('-***- diffLR specs -***-')
	test.end()
})

tape('selftest: tested and skipped rows, values, p-values, row and sample order, bad input', async t => {
	const out = JSON.parse(await run_python(python_script, JSON.stringify({ selftest: true })))
	t.equal(out.selftest, 'ok', out.error || 'offline run passed')
	t.end()
})

tape('a bad request is reported in the body, not thrown', async t => {
	const out = JSON.parse(
		await run_python(
			python_script,
			JSON.stringify({
				hdf5_file: '/tmp/sjpp-diffLR-should-not-exist.h5',
				group1: ['a'],
				group2: ['b'],
				min_detected: 1,
				min_group_values: 1
			})
		)
	)
	t.equal(out.status, 'error', 'should report an error')
	t.ok(out.message, `should give the reason: ${out.message}`)
	t.end()
})
