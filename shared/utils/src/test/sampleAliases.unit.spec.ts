import tape from 'tape'
import { parseSampleAliases } from '../sampleAliases'

/*
Tests:
	parseSampleAliases() - a sample without an alias
	parseSampleAliases() - a list of names
	parseSampleAliases() - a value that is not a list of names
*/

tape('\n', function (test) {
	test.comment('-***- parseSampleAliases specs -***-')
	test.end()
})

tape('parseSampleAliases(): a sample without an alias', t => {
	t.deepEqual(parseSampleAliases(null, 'S1'), [], 'should give no alias for null')
	t.deepEqual(parseSampleAliases(undefined, 'S1'), [], 'should give no alias for a missing column')
	t.deepEqual(parseSampleAliases('', 'S1'), [], 'should give no alias for an empty value')
	t.deepEqual(parseSampleAliases('  ', 'S1'), [], 'should give no alias for a blank value')
	t.deepEqual(parseSampleAliases('[]', 'S1'), [], 'should give no alias for an empty list')
	t.end()
})

tape('parseSampleAliases(): a list of names', t => {
	t.deepEqual(parseSampleAliases('["A1"]', 'S1'), ['A1'], 'should give the one alias')
	t.deepEqual(parseSampleAliases('["A1", "B 2"]', 'S1'), ['A1', 'B 2'], 'should give the aliases in their order')
	t.deepEqual(parseSampleAliases('[" A1 "]', 'S1'), ['A1'], 'should trim an alias')
	t.end()
})

tape('parseSampleAliases(): a value that is not a list of names', t => {
	const wrongValues: unknown[] = ['A1', '{"a":"A1"}', '"A1"', '[1]', '[""]', '[null]', '["A1", ["B2"]]', 5]
	for (const raw of wrongValues) {
		t.throws(
			() => parseSampleAliases(raw, 'S1'),
			/aliases of sample S1/,
			`should throw an error that names the sample for ${JSON.stringify(raw)}`
		)
	}
	t.end()
})
