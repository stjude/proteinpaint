import tape from 'tape'
import { validateTutorials, stepValidators } from '../tutorial/validateTutorials.ts'
import { stepTypes } from '../tutorial/runTutorial.ts'

/* Tests

	the validator and the runner support the same step types
	a valid config keeps every tour
	a config without items
	a tour with a bad title, subtitle or steps is left out, and the others are kept
	the problems of each step type, with where they are
	a step type that is not an own key of the validators, such as 'constructor'
*/

/**************
 helper functions
***************/

const info = { type: 'info', title: 'Hi', text: 'text' }

/** the messages of a config that has one tour with these steps */
function errorsOf(...steps: any[]) {
	return validateTutorials({ items: [{ title: 't', steps }] }).errors
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- mass/tutorial/validateTutorials -***-')
	test.end()
})

tape('the validator and the runner support the same step types', test => {
	test.deepEqual(
		Object.keys(stepValidators).sort(),
		[...stepTypes].sort(),
		'Should have a validator for each step type'
	)
	test.end()
})

tape('a valid config keeps every tour', test => {
	const items = [
		{
			title: 'Summary chart',
			subtitle: 'Make one',
			steps: [
				info,
				{ type: 'highlight', target: 'charts-tab', title: 'Charts', text: 'x', advanceOn: 'click' },
				{ type: 'highlight', target: 'tree', title: 'Pick', text: 'x', advanceOn: { chartType: 'summary' } },
				{ type: 'dispatch', action: { type: 'tab_set', activeTab: 1 } },
				{ type: 'waitFor', target: 'a', chartType: 'summary', timeoutMs: 1000 }
			]
		},
		{ title: 'Second', steps: [info] }
	]
	const result = validateTutorials({ items })
	test.deepEqual(result.errors, [], 'Should have no errors')
	test.deepEqual(result.tutorials, items, 'Should keep the tours as they are')
	test.end()
})

tape('a config without items', test => {
	for (const config of [undefined, null, {}, { items: 'x' }]) {
		const result = validateTutorials(config)
		test.deepEqual(
			result.errors,
			['tutorials.items is not an array'],
			`Should report items for ${JSON.stringify(config)}`
		)
		test.deepEqual(result.tutorials, [], 'Should have no tours')
	}
	test.end()
})

tape('a tour with a bad title, subtitle or steps is left out, and the others are kept', test => {
	const good = { title: 'Good', steps: [info] }
	const result = validateTutorials({
		items: [
			{ title: ' ', steps: [info] },
			{ title: 'A', subtitle: 5, steps: [info] },
			{ title: 'B', steps: [] },
			{ title: 'C' },
			'not an object',
			good
		]
	})
	test.deepEqual(result.tutorials, [good], 'Should keep only the valid tour')
	test.deepEqual(
		result.errors,
		[
			'tutorials.items[0] has no title',
			'tutorials.items[1] subtitle is not a string',
			'tutorials.items[2] has no steps',
			'tutorials.items[3] has no steps',
			'tutorials.items[4] is not an object'
		],
		'Should say which tour has which problem'
	)
	test.end()
})

tape('the problems of each step type, with where they are', test => {
	test.deepEqual(
		errorsOf(info, 'x'),
		['tutorials.items[0] steps[1]: is not an object'],
		'Should report a step that is not an object'
	)
	test.deepEqual(
		errorsOf({ type: 'bogus' }),
		["tutorials.items[0] steps[0]: has an unsupported type 'bogus'"],
		'Should report an unknown type'
	)
	test.deepEqual(
		errorsOf({}),
		["tutorials.items[0] steps[0]: has an unsupported type 'undefined'"],
		'Should report a missing type'
	)

	test.deepEqual(
		errorsOf({ type: 'info', title: 'x' }),
		['tutorials.items[0] steps[0]: has no text'],
		'Should need the text of an info step'
	)
	test.deepEqual(
		errorsOf({ type: 'highlight', title: '', text: 'x', advanceOn: 'hover' }),
		[
			'tutorials.items[0] steps[0]: has no target',
			'tutorials.items[0] steps[0]: has no title',
			"tutorials.items[0] steps[0]: advanceOn is \"hover\", not 'next', 'click' or {chartType}"
		],
		'Should report all the problems of a highlight step'
	)
	test.deepEqual(
		errorsOf({ type: 'highlight', target: 'a', title: 'x', text: 'x', advanceOn: { chartType: '' } }),
		['tutorials.items[0] steps[0]: advanceOn is {"chartType":""}, not \'next\', \'click\' or {chartType}'],
		'Should need a chartType in an advanceOn object'
	)
	test.deepEqual(
		errorsOf({ type: 'dispatch' }, { type: 'dispatch', action: {} }, { type: 'dispatch', action: { type: 'tab_set' } }),
		[
			'tutorials.items[0] steps[0]: has no action with a type',
			'tutorials.items[0] steps[1]: has no action with a type'
		],
		'Should need an action with a type'
	)
	test.deepEqual(
		errorsOf(
			{ type: 'waitFor' },
			{ type: 'waitFor', target: '' },
			{ type: 'waitFor', chartType: 3 },
			{ type: 'waitFor', target: 'a', timeoutMs: 0 },
			{ type: 'waitFor', target: 'a', timeoutMs: '5' }
		),
		[
			'tutorials.items[0] steps[0]: needs a target or a chartType',
			'tutorials.items[0] steps[1]: target is not a non-empty string',
			'tutorials.items[0] steps[2]: chartType is not a non-empty string',
			'tutorials.items[0] steps[3]: timeoutMs is not a positive number',
			'tutorials.items[0] steps[4]: timeoutMs is not a positive number'
		],
		'Should report the problems of waitFor steps'
	)
	test.end()
})

tape("a step type that is not an own key of the validators, such as 'constructor'", test => {
	test.deepEqual(
		errorsOf({ type: 'constructor' }, { type: 'toString' }),
		[
			"tutorials.items[0] steps[0]: has an unsupported type 'constructor'",
			"tutorials.items[0] steps[1]: has an unsupported type 'toString'"
		],
		'Should not treat a property of Object as a step type'
	)
	test.end()
})
