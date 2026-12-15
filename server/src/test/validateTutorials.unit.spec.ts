import tape from 'tape'
import { getTutorialErrors, mayValidateTutorials } from '../validateTutorials.ts'

const info = { type: 'info', title: 'Hi', text: 'x' }
const wrap = (...steps: any[]) => ({ items: [{ title: 'T', steps }] })
const dsWith = (tutorials: any) => ({ cohort: { massNav: { tabs: { about: { tutorials } } } } })

tape('getTutorialErrors()', test => {
	test.deepEqual(getTutorialErrors(wrap(info)), [], 'Should find no problem in a valid tour')
	test.deepEqual(
		getTutorialErrors(
			wrap(
				info,
				{ type: 'highlight', target: 'a', title: 't', text: 'x', advanceOn: { chartType: 'summary' } },
				{ type: 'highlight', target: 'a', title: 't', text: 'x', advanceOn: { chartType: ['summary', 'survival'] } },
				{ type: 'dispatch', action: { type: 'plot_create' } },
				{ type: 'waitFor', chartType: 'summary', timeoutMs: 100 }
			)
		),
		[],
		'Should accept every step type'
	)
	test.deepEqual(getTutorialErrors({}), ['items is not an array'], 'Should require items')
	test.deepEqual(getTutorialErrors({ items: [{ steps: [info] }] }), ['items[0] has no title'], 'Should require a title')
	test.deepEqual(getTutorialErrors(wrap()), ['items[0] has no steps'], 'Should require steps')
	test.deepEqual(
		getTutorialErrors(wrap(info, { type: 'highlight', title: 't', text: 'x' })),
		['items[0] steps[1]: target is not a testid, or a list of testids'],
		'Should locate the step with a missing field'
	)
	test.deepEqual(
		getTutorialErrors(wrap({ type: 'constructor' })),
		["items[0] steps[0]: has an unsupported type 'constructor'"],
		'Should not treat an inherited key as a step type'
	)
	test.equal(
		getTutorialErrors(wrap({ type: 'highlight', target: 'a', title: 't', text: 'x', advanceOn: 'later' })).length,
		1,
		'Should reject an unknown advanceOn'
	)
	test.deepEqual(
		getTutorialErrors(wrap({ type: 'highlight', target: ['a', 'b'], title: 't', text: 'x' })),
		[],
		'Should accept a list of targets'
	)
	for (const target of [[], [''], ['a', 3], 5, undefined]) {
		test.deepEqual(
			getTutorialErrors(wrap({ type: 'highlight', target, title: 't', text: 'x' })),
			['items[0] steps[0]: target is not a testid, or a list of testids'],
			`Should reject the target ${JSON.stringify(target)}`
		)
	}
	test.equal(getTutorialErrors(wrap({ type: 'waitFor' })).length, 1, 'Should require a target or chartType in waitFor')
	test.equal(
		getTutorialErrors(wrap({ type: 'waitFor', target: 'a', timeoutMs: -1 })).length,
		1,
		'Should reject a bad timeoutMs'
	)
	test.equal(getTutorialErrors(wrap({ type: 'dispatch' })).length, 1, 'Should require an action in dispatch')
	test.end()
})

tape('mayValidateTutorials()', test => {
	test.doesNotThrow(() => mayValidateTutorials({}), 'Should accept a dataset without tutorials')
	test.doesNotThrow(() => mayValidateTutorials(dsWith(wrap(info))), 'Should accept valid tutorials')
	test.throws(
		() => mayValidateTutorials(dsWith(wrap({ type: 'info' }))),
		/massNav\.tabs\.about\.tutorials is not valid: .*steps\[0\]: has no title; .*has no text/,
		'Should throw one message with all problems'
	)
	test.end()
})
