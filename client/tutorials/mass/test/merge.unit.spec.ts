import tape from 'tape'
import type { TutorialEntry } from '#types'
import { mergeTour } from '../merge.ts'

/* Tests
	no overrides gives a copy of the tour
	the title and subtitle are replaced
	editSteps replaces fields of a step, removes a step with null, and rejects an unknown id, or a change of id or type
	insertSteps adds steps after a step, and rejects an unknown id
	steps replaces all steps, and not together with editSteps or insertSteps
	the tour that is given and the objects of the overrides are not changed or shared with the result
*/

const base: TutorialEntry = {
	id: 't',
	title: 'Title',
	subtitle: 'Sub',
	steps: [
		{ id: 'a', type: 'info', title: 'A', text: 'a' },
		{ id: 'b', type: 'highlight', target: 'x', title: 'B', text: 'b', advanceOn: 'click' },
		{ id: 'c', type: 'info', title: 'C', text: 'c' }
	]
}
const stepIds = (result: any) => result.tour.steps.map(s => s.id)

tape('\n', test => {
	test.comment('-***- tutorials/mass/merge -***-')
	test.end()
})

tape('mergeTour() without overrides, or with a new title', test => {
	const same: any = mergeTour(base)
	test.deepEqual(same, { kind: 'merged', tour: base }, 'Should give the same tour without overrides')
	test.notEqual(same.tour.steps, base.steps, 'Should not share the steps with the tour')

	const titled: any = mergeTour(base, { title: 'New', subtitle: '' })
	test.equal(titled.tour.title, 'New', 'Should replace the title')
	test.equal(titled.tour.subtitle, '', 'Should replace the subtitle with an empty one')
	test.equal(titled.tour.id, 't', 'Should keep the id')
	test.end()
})

tape('mergeTour() editSteps', test => {
	const result: any = mergeTour(base, { editSteps: { b: { text: 'new', target: ['x', 'y'] }, a: null } })
	test.deepEqual(stepIds(result), ['b', 'c'], 'Should remove the step that is null')
	test.deepEqual(
		result.tour.steps[0],
		{ id: 'b', type: 'highlight', target: ['x', 'y'], title: 'B', text: 'new', advanceOn: 'click' },
		'Should replace only the fields of the edit'
	)
	test.equal(base.steps[1].id == 'b' && (base.steps[1] as any).text, 'b', 'Should not change the tour')

	test.deepEqual(
		mergeTour(base, { editSteps: { zz: { text: 'x' } } }),
		{ kind: 'error', errors: ["editSteps has the id 'zz', which the tour does not have"] },
		'Should reject an id that the tour does not have'
	)
	test.deepEqual(
		mergeTour(base, { editSteps: { constructor: { text: 'x' } } }),
		{ kind: 'error', errors: ["editSteps has the id 'constructor', which the tour does not have"] },
		"Should not take a name of Object's prototype as an id"
	)
	test.deepEqual(
		mergeTour(base, { editSteps: { a: { id: 'z', type: 'highlight' } as any } }),
		{
			kind: 'error',
			errors: ["editSteps 'a' changes the id: replace the step", "editSteps 'a' changes the type: replace the step"]
		},
		'Should reject a change of the id or type'
	)
	test.end()
})

tape('mergeTour() insertSteps and steps', test => {
	const added = { id: 'n', type: 'info' as const, title: 'N', text: 'n' }
	const inserts = [{ after: 'a', steps: [added] }]
	const result: any = mergeTour(base, { insertSteps: inserts })
	test.deepEqual(stepIds(result), ['a', 'n', 'b', 'c'], 'Should add the steps after the step')
	test.notEqual(result.tour.steps[1], added, 'Should not share a step with the overrides')

	test.deepEqual(
		mergeTour(base, { insertSteps: [{ after: 'zz', steps: [added] }] }),
		{ kind: 'error', errors: ["insertSteps goes after the id 'zz', which the tour does not have"] },
		'Should reject an id that the tour does not have'
	)
	test.deepEqual(
		mergeTour(base, { editSteps: { a: null }, insertSteps: [{ after: 'a', steps: [added] }] }),
		{ kind: 'error', errors: ["insertSteps goes after the id 'a', which the tour does not have"] },
		'Should apply the edits first, so that a step that was removed is not found'
	)

	const replaced: any = mergeTour(base, { steps: [added] })
	test.deepEqual(stepIds(replaced), ['n'], 'Should replace all the steps')
	test.deepEqual(
		mergeTour(base, { steps: [added], editSteps: { a: null } }),
		{
			kind: 'error',
			errors: ['overrides has steps, which replaces all the steps, and editSteps or insertSteps']
		},
		'Should reject steps together with editSteps'
	)
	test.end()
})
