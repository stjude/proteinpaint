import tape from 'tape'
import { prepareTours } from '../prepare.ts'
import { tours } from '../tours/index.ts'
import { getTourErrors } from '../validate.ts'

/* Tests
	every tour of tours/ is valid, and the key of each is its id
	a tour that a dataset chooses is given with its overrides applied
	a tour that is not valid is left out with a message that starts with its id, and the others are kept in order
*/

tape('\n', test => {
	test.comment('-***- tutorials/mass/prepare -***-')
	test.end()
})

tape('the tours of tours/', test => {
	for (const [id, tour] of Object.entries(tours)) {
		test.equal(tour.id, id, `Should list the tour '${id}' by its id`)
		test.deepEqual(getTourErrors(tour), [], `Should have no problem in the tour '${id}'`)
	}
	test.end()
})

tape('prepareTours()', test => {
	const { tours: shown, errors } = prepareTours([{ id: 'summary' }])
	test.deepEqual([shown.map(t => t.id), errors], [['summary'], []], 'Should give the tour that the dataset chose')

	const changed = prepareTours([{ id: 'summary', overrides: { title: 'Mine', editSteps: { plot: { text: 'Done' } } } }])
	test.equal(changed.tours[0].title, 'Mine', 'Should apply the overrides')
	test.equal(
		changed.tours[0].steps[changed.tours[0].steps.length - 1]['text'],
		'Done',
		'Should apply the edit of a step'
	)
	test.notEqual(tours.summary.title, 'Mine', 'Should not change the tour that every dataset shares')

	const bad = prepareTours([
		{ id: 'nope' },
		{ id: 'constructor' },
		{ id: 'summary', overrides: { editSteps: { missing: null } } },
		{ id: 'summary', overrides: { editSteps: { plot: { title: '' } } } },
		{ id: 'summary', overrides: { subtitle: 'Kept' } }
	])
	test.deepEqual(
		bad.tours.map(t => t.subtitle),
		['Kept'],
		'Should leave out the tours that are not valid, and keep the others'
	)
	test.deepEqual(
		bad.errors,
		[
			"tutorial 'nope': is not a tour, the ids are summary, matrix, survival, cox, customVariable, scatter, genomeBrowser",
			"tutorial 'constructor': is not a tour, the ids are summary, matrix, survival, cox, customVariable, scatter, genomeBrowser",
			"tutorial 'summary': editSteps has the id 'missing', which the tour does not have",
			"tutorial 'summary': steps[5] (plot): has no title"
		],
		'Should say which tour and where the problem is'
	)
	test.end()
})
