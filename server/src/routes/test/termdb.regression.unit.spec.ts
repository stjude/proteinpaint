import tape from 'tape'
import { getCumincPvalue, isSupportedByRust } from '../termdb.regression.ts'

/*
Tests:
	isSupportedByRust()
	getCumincPvalue()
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

tape('getCumincPvalue()', test => {
	test.equal(getCumincPvalue(0.25), 0.25, 'should give a number')
	test.equal(getCumincPvalue('0.25'), 0.25, 'should convert a number that is a string')
	test.equal(getCumincPvalue(0.0000012), 0.0000012, 'should not round a small number to 0')
	test.equal(getCumincPvalue('<0.001'), '<0.001', 'should keep an upper bound')
	for (const v of ['NA', '<', '', 0])
		test.throws(() => getCumincPvalue(v), /invalid pvalue/, `should not accept "${v}"`)
	test.end()
})
