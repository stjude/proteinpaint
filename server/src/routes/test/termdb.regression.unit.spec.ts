import tape from 'tape'
import { isSupportedByRust } from '../termdb.regression.ts'

/*
Tests:
	isSupportedByRust()
*/

/*************************
 reusable helper functions
**************************/

function getRinput(opts: any = {}): Parameters<typeof isSupportedByRust>[0] {
	const { timeScale = 'time', type = 'other', ...rest } = opts
	return {
		regressionType: 'cox',
		outcome: {
			id: 'outcome',
			name: 'Overall survival',
			rtype: 'numeric',
			timeToEvent: { timeId: 'outcome_time', eventId: 'outcome_event', timeScale }
		},
		independent: [
			{ id: 'id0_', name: 'Sex', type: 'other', rtype: 'factor', refGrp: 'F' },
			{ id: 'id1_', name: 'Age', type, rtype: 'numeric' }
		],
		...rest
	}
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- routes/termdb.regression specs -***-')
	test.end()
})

tape('isSupportedByRust()', test => {
	test.equal(isSupportedByRust(getRinput()), true, 'should be true for cox regression with the time scale of time')
	test.equal(isSupportedByRust(getRinput({ type: 'snplst' })), true, 'should be true with a snplst variable')
	test.equal(isSupportedByRust(getRinput({ type: 'spline' })), false, 'should be false with a spline variable')
	test.equal(isSupportedByRust(getRinput({ type: 'snplocus' })), false, 'should be false with a snplocus variable')
	test.equal(isSupportedByRust(getRinput({ timeScale: 'age' })), false, 'should be false with the time scale of age')
	for (const regressionType of ['linear', 'logistic'])
		test.equal(
			isSupportedByRust(getRinput({ regressionType })),
			false,
			`should be false for ${regressionType} regression`
		)
	test.end()
})
