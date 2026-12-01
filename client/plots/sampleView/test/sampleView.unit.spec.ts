import tape from 'tape'
import { getTermValue } from '../sampleView.ts'

/*
Tests:
	getTermValue() of a categorical term: the label of the category, else its key, else the value as is
	getTermValue() of a sample without a value of the term: null
*/

tape('\n', function (test) {
	test.comment('-***- plots/sampleView/sampleView -***-')
	test.end()
})

tape('getTermValue() of a categorical term', function (test) {
	const term = { id: 'a', type: 'categorical', values: { '1': { label: 'One' }, '2': { key: 'two' } } }
	test.equal(getTermValue(term, { a: { value: '1' } }), 'One', 'should give the label of the category')
	test.equal(getTermValue(term, { a: { value: '2' } }), 'two', 'should give the key of a category without a label')
	test.equal(
		getTermValue(term, { a: { value: '3' } }),
		'3',
		'should give the value as is, of a category that term.values does not describe'
	)
	test.equal(
		getTermValue({ id: 'a', type: 'categorical' }, { a: { value: 'female' } }),
		'female',
		'should give the value as is, of a term without preset categories'
	)
	test.end()
})

tape('getTermValue() of a sample without a value of the term', function (test) {
	const term = { id: 'a', type: 'categorical', values: { '1': { label: 'One' } } }
	test.equal(getTermValue(term, {}), null, 'should give null without the term')
	test.equal(getTermValue(term, { a: {} }), null, 'should give null without a value')
	test.end()
})
