import tape from 'tape'
import { getTourErrors } from '../validate.ts'

/* Tests
	a valid tour of every step type
	a tour needs a title, a list of steps, and a string subtitle if any
	a step needs a type, a unique id, and the fields of its type, and no others
	the fields of each step type: highlight target and advanceOn, dispatch action, waitFor conditions
*/

const info = { id: 'intro', type: 'info', title: 'Hi', text: 'x' }
const tour = (...steps: any[]) => ({ title: 'T', steps })

tape('\n', test => {
	test.comment('-***- tutorials/mass/validate -***-')
	test.end()
})

tape('getTourErrors() accepts a valid tour', test => {
	test.deepEqual(getTourErrors(tour(info)), [], 'Should find no problem in a valid tour')
	test.deepEqual(
		getTourErrors(
			tour(
				info,
				{ id: 'a', type: 'highlight', target: 'a', title: 't', text: 'x', advanceOn: { chartType: 'summary' } },
				{ id: 'b', type: 'highlight', target: ['a', 'b'], title: 't', text: 'x', advanceOn: { chartType: ['x', 'y'] } },
				{ id: 'c', type: 'dispatch', action: { type: 'plot_create' } },
				{ id: 'd', type: 'waitFor', chartType: 'summary', timeoutMs: 100 }
			)
		),
		[],
		'Should accept every step type'
	)
	test.end()
})

tape('getTourErrors() checks the tour', test => {
	test.deepEqual(getTourErrors(null), ['the tour is not an object'], 'Should require an object')
	test.deepEqual(
		getTourErrors({ title: ' ', subtitle: 3, steps: [] }),
		['has no title', 'subtitle is not a string', 'has no steps'],
		'Should require a title, a string subtitle and steps'
	)
	test.end()
})

tape('getTourErrors() checks each step', test => {
	test.deepEqual(
		getTourErrors(tour(info, { id: 'x', type: 'wait' })),
		["steps[1] (x): has an unsupported type 'wait'"],
		'Should reject an unknown step type'
	)
	test.deepEqual(
		getTourErrors(tour({ id: 'constructor-test', type: 'constructor' })).length,
		1,
		"Should not take a name of Object's prototype as a step type"
	)
	test.deepEqual(getTourErrors(tour('text')), ['steps[0]: is not an object'], 'Should require an object for a step')
	test.deepEqual(
		getTourErrors(tour({ type: 'info', title: 'Hi', text: 'x' })),
		['steps[0]: has no id'],
		'Should require an id'
	)
	test.deepEqual(
		getTourErrors(tour(info, info)),
		["steps[1] (intro): has the id 'intro' of another step"],
		'Should reject an id that is in another step'
	)
	test.deepEqual(
		getTourErrors(tour({ ...info, target: 'a' })),
		["steps[0] (intro): has the field 'target', which a 'info' step does not use"],
		'Should reject a field that the step type does not use'
	)
	test.end()
})

tape('getTourErrors() checks the fields of each step type', test => {
	test.deepEqual(
		getTourErrors(tour({ id: 'a', type: 'info' })),
		['steps[0] (a): has no title', 'steps[0] (a): has no text'],
		'Should require a title and text of an info step'
	)
	const highlight = { id: 'h', type: 'highlight', title: 't', text: 'x' }
	test.deepEqual(
		getTourErrors(tour({ ...highlight, target: 'a', advanceOn: 'later' })),
		["steps[0] (h): advanceOn is \"later\", not 'next', 'click', {chartType} or {visible}"],
		'Should reject an unknown advanceOn'
	)
	test.equal(getTourErrors(tour({ ...highlight })).length, 1, 'Should require a target of a highlight step')
	test.equal(getTourErrors(tour({ ...highlight, target: [] })).length, 1, 'Should reject an empty list of targets')
	test.equal(
		getTourErrors(tour({ ...highlight, target: 'a', advanceOn: { chartType: [] } })).length,
		1,
		'Should reject an empty list of chart types'
	)
	test.equal(
		getTourErrors(tour({ ...highlight, target: 'a', advanceOn: { visible: '' } })).length,
		1,
		'Should reject an empty testid to wait for'
	)
	test.deepEqual(
		getTourErrors(tour({ ...highlight, target: 'a', advanceOn: { visible: 'b' } })),
		[],
		'Should accept an advanceOn that waits for an element'
	)
	test.deepEqual(
		getTourErrors(tour({ ...highlight, target: 'a', side: 'middle' })),
		["steps[0] (h): side is \"middle\", not 'top', 'right', 'bottom' or 'left'"],
		'Should reject an unknown side'
	)
	test.deepEqual(getTourErrors(tour({ ...highlight, target: 'a', side: 'top' })), [], 'Should accept a side')
	test.deepEqual(
		getTourErrors(tour({ id: 'd', type: 'dispatch' })),
		['steps[0] (d): has no action with a type'],
		'Should require an action of a dispatch step'
	)
	test.deepEqual(
		getTourErrors(tour({ id: 'w', type: 'waitFor' })),
		['steps[0] (w): needs a target or a chartType'],
		'Should require a condition of a waitFor step'
	)
	test.deepEqual(
		getTourErrors(tour({ id: 'w', type: 'waitFor', target: 'a', timeoutMs: -1 })),
		['steps[0] (w): timeoutMs is not a positive number'],
		'Should require a positive timeout'
	)
	test.end()
})
