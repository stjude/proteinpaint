import tape from 'tape'
import { getTermValue, hasTermValue } from '../sampleView.ts'

/*
Tests:
	getTermValue() of a categorical term: the label of the category, else its key, else the value as is
	getTermValue() of a sample without a value of the term: null
	hasTermValue(): any value but one that could not be computed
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

tape('hasTermValue(): any value but one that could not be computed', function (test) {
	const term = { id: 'a', type: 'float', values: { '-9999': { label: 'Not computed', uncomputable: true }, '-1': {} } }
	test.equal(hasTermValue({ value: 1.5, term }), true, 'should tell a value of the term')
	test.equal(hasTermValue({ value: 0, term }), true, 'should tell a value of 0')
	test.equal(hasTermValue({ value: -1, term }), true, 'should tell a special value that is not marked as uncomputable')
	test.equal(hasTermValue({ value: 'A', term: { id: 'b', type: 'categorical' } }), true, 'should tell a category')
	test.equal(hasTermValue({ value: -9999, term }), false, 'should not tell a value that could not be computed')
	test.equal(hasTermValue({ value: '-9999', term }), false, 'should not tell such a value given as a string')
	test.equal(hasTermValue({ term }), false, 'should not tell a missing value')
	test.equal(hasTermValue({ value: null, term }), false, 'should not tell a null value')
	test.equal(hasTermValue(undefined), false, 'should not tell a term that the sample has no entry of')
	test.end()
})
