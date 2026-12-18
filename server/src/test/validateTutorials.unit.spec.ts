import tape from 'tape'
import { getTutorialConfigErrors, mayValidateTutorials } from '../validateTutorials.ts'

const dsWith = (tutorials: any) => ({ label: 'T', cohort: { massNav: { tabs: { about: { tutorials } } } } })

tape('getTutorialConfigErrors()', test => {
	test.deepEqual(getTutorialConfigErrors({ tours: [{ id: 'summary' }] }), [], 'Should accept a tour without overrides')
	test.deepEqual(
		getTutorialConfigErrors({
			title: 'Tutorials',
			tours: [
				{
					id: 'summary',
					overrides: {
						title: 'T',
						subtitle: 's',
						editSteps: { plot: { text: 'x' }, intro: null },
						insertSteps: [{ after: 'intro', steps: [] }]
					}
				},
				{ id: 'other', overrides: { steps: [] } }
			]
		}),
		[],
		'Should accept every kind of override'
	)

	test.deepEqual(getTutorialConfigErrors(undefined), ['is not an object'], 'Should require an object')
	test.deepEqual(getTutorialConfigErrors({}), ['has no list of tours'], 'Should require a list of tours')
	test.deepEqual(
		getTutorialConfigErrors({ tours: ['summary', { id: '' }, {}] }),
		['tours[0]: is not an object', 'tours[1]: has no id', 'tours[2]: has no id'],
		'Should require an object with an id for each tour'
	)
	test.deepEqual(
		getTutorialConfigErrors({
			tours: [
				{
					id: 'a',
					overrides: { step: {}, title: 4, steps: {}, editSteps: { x: 'text' }, insertSteps: [{ after: 'a' }] }
				},
				{ id: 'b', overrides: [] }
			]
		}),
		[
			"tours[0].overrides: has the key 'step', not one of title, subtitle, steps, editSteps, insertSteps",
			'tours[0].overrides: title is not a string',
			'tours[0].overrides: steps is not a list',
			"tours[0].overrides: editSteps 'x' is not an object or null",
			'tours[0].overrides: insertSteps[0] is not {after, steps}',
			'tours[1].overrides: is not an object'
		],
		'Should say where each problem of the overrides is'
	)
	test.end()
})

tape('mayValidateTutorials()', test => {
	const warn = console.warn
	const logged: string[] = []
	console.warn = (m: string) => void logged.push(m)
	try {
		mayValidateTutorials({ cohort: {} })
		mayValidateTutorials(dsWith({ tours: [{ id: 'summary' }] }))
		test.deepEqual(logged, [], 'Should say nothing for a dataset without tutorials, or with valid ones')

		test.doesNotThrow(() => mayValidateTutorials(dsWith({ tours: [{}] })), 'Should not stop the server for a mistake')
		test.deepEqual(
			logged,
			['T: massNav.tabs.about.tutorials tours[0]: has no id'],
			'Should log the mistake with the dataset and where it is'
		)
	} finally {
		console.warn = warn
	}
	test.end()
})
