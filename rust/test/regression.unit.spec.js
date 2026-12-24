/********************************************
Test script for 'rust/src/regression.rs'

Run test script as follows (from 'proteinpaint/'):

    npx tape rust/test/regression.unit.spec.js

The expected values are from R/src/regression.R with the same input.
*********************************************/

import tape from 'tape'
import { run_rust } from '@sjcrh/proteinpaint-rust'

/*
Tests:
	cox regression, multivariable model
	cox regression, Wald test of a rescaled variable
	cox regression, univariate and multivariable models
	cox regression, interaction
	cox regression, samples with a missing value
	cox regression, coefficients that cannot be estimated
	unsupported input
*/

/*************************
 reusable helper functions
**************************/

// [time, event, age, sex, stage] of each sample, with tied event times
const samples = [
	[17, 0, 79, 'F', 'III'],
	[27, 1, 44, 'M', 'III'],
	[60, 0, 27, 'F', 'II'],
	[60, 0, 24, 'M', 'II'],
	[0, 1, 35, 'F', 'III'],
	[17, 1, 68, 'M', 'I'],
	[9, 0, 40, 'F', 'III'],
	[2, 1, 78, 'M', 'II'],
	[26, 1, 30, 'F', 'II'],
	[17, 1, 48, 'M', 'III'],
	[60, 0, 30, 'F', 'II'],
	[51, 1, 34, 'M', 'II'],
	[2, 1, 66, 'F', 'III'],
	[60, 0, 26, 'M', 'I'],
	[2.5, 0, 47, 'F', 'III'],
	[60, 0, 25, 'M', 'II'],
	[27.5, 0, 54, 'F', 'I'],
	[51, 1, 21, 'M', 'III'],
	[60, 0, 79, 'F', 'I'],
	[34.5, 1, 39, 'M', 'I'],
	[44.5, 1, 58, 'F', 'I'],
	[60, 0, 38, 'M', 'I'],
	[26, 1, 80, 'F', 'II'],
	[60, 0, 74, 'M', 'I']
]

function getData() {
	return samples.map(([time, event, age, sex, stage]) => ({
		outcome_time: time,
		outcome_event: event,
		id0_: age,
		id1_: sex,
		id2_: stage
	}))
}

const getAge = () => ({ id: 'id0_', name: 'Age', type: 'other', rtype: 'numeric' })
const getSex = () => ({ id: 'id1_', name: 'Sex', type: 'other', rtype: 'factor', refGrp: 'F' })
const getStage = () => ({ id: 'id2_', name: 'Stage', type: 'other', rtype: 'factor', refGrp: 'I' })

function getInput(opts = {}) {
	return {
		regressionType: 'cox',
		data: getData(),
		outcome: {
			timeToEvent: { timeScale: 'time', timeId: 'outcome_time', eventId: 'outcome_event' }
		},
		independent: [getAge(), getSex(), getStage()],
		...opts
	}
}

async function run(input) {
	const output = JSON.parse(await run_rust('regression', JSON.stringify(input)))
	return output.data[0].data
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- rust regression specs -***-')
	test.end()
})

tape('cox regression, multivariable model', async test => {
	const data = await run(getInput())
	test.equal(data.sampleSize, 24, 'should count the samples')
	test.equal(data.eventCnt, 12, 'should count the events')
	test.deepEqual(
		data.coefficients.header,
		[
			'Variable',
			'Category',
			'Sample Size (ref/non-ref)',
			'Events (ref/non-ref)',
			'HR',
			'95% CI (low)',
			'95% CI (high)',
			'P'
		],
		'should give the header of the coefficients'
	)
	test.deepEqual(
		data.coefficients.rows,
		[
			['id0_', '', 'NA', 'NA', '1.036', '1', '1.074', '0.04828'],
			['id1_', 'M', '12/12', '5/7', '1.44', '0.365', '5.683', '0.6024'],
			['id2_', 'II', '8/8', '3/4', '3.35', '0.5724', '19.6', '0.1799'],
			['id2_', 'III', '8/8', '3/5', '9.312', '1.605', '54.03', '0.01287']
		],
		'should match the coefficients of R'
	)
	test.deepEqual(
		data.type3.rows,
		[
			['id0_', '1', '3.846', '0.04986'],
			['id1_', '1', '0.273', '0.601'],
			['id2_', '2', '6.916', '0.03149']
		],
		'should match the type III statistics of R'
	)
	test.deepEqual(
		data.tests.rows,
		[
			['Likelihood ratio test', '8.44', '4', '0.07666'],
			['Wald test', '7.73', '4', '0.102'],
			['Score (log rank) test', '9.22', '4', '0.05588']
		],
		'should match the tests of R'
	)
	test.deepEqual(data.other.rows, [0.749, 0.065, 65], 'should match the concordance and AIC of R')
	test.notOk(data.warnings, 'should not give a warning')

	const withoutType3 = await run(getInput({ skipType3: true }))
	test.notOk('type3' in withoutType3, 'should not give the type III statistics with skipType3')
	test.deepEqual(withoutType3.coefficients, data.coefficients, 'should give the same coefficients with skipType3')
	test.end()
})

tape('cox regression, Wald test of a rescaled variable', async test => {
	// the unit of a variable does not change the statistic, so it is that of the model above, where R is correct. With these
	// scales, the variances of the coefficients are of very different size, and coxph() of R gives 3.9 and 6.56
	for (const scale of [1e-8, 1e8]) {
		const data = await run(getInput({ data: getData().map(d => ({ ...d, id0_: d.id0_ * scale })) }))
		test.deepEqual(
			data.tests.rows[1],
			['Wald test', '7.73', '4', '0.102'],
			`should give the same Wald test with age multiplied by ${scale}`
		)
	}
	test.end()
})

tape('cox regression, univariate and multivariable models', async test => {
	const data = await run(getInput({ independent: [getAge(), getStage()], includeUnivariate: true }))
	test.deepEqual(
		data.coefficients_uni.rows,
		[
			['id0_', '', 'NA', 'NA', '1.017', '0.9901', '1.044', '0.2223'],
			['id2_', 'II', '8/8', '3/4', '1.396', '0.3115', '6.253', '0.6631'],
			['id2_', 'III', '8/8', '3/5', '4.537', '1.037', '19.85', '0.04467']
		],
		'should match the univariate coefficients of R'
	)
	test.deepEqual(
		data.coefficients_multi.rows,
		[
			['id0_', '', 'NA', 'NA', '1.032', '1', '1.064', '0.04886'],
			['id2_', 'II', '8/8', '3/4', '2.981', '0.536', '16.58', '0.2122'],
			['id2_', 'III', '8/8', '3/5', '8.944', '1.565', '51.11', '0.01376']
		],
		'should match the multivariable coefficients of R'
	)
	test.notOk(data.coefficients || data.type3 || data.tests || data.other, 'should not give the other tables')
	test.end()
})

tape('cox regression, interaction', async test => {
	const age = { ...getAge(), interactions: ['id1_'] }
	const sex = { ...getSex(), interactions: ['id0_'] }
	const data = await run(getInput({ independent: [age, sex, getStage()] }))
	test.deepEqual(
		data.coefficients.rows,
		[
			['id0_', '', 'NA', 'NA', '1.016', '0.9712', '1.063', '0.4918'],
			['id1_', 'M', '12/12', '5/7', '0.1549', '0.00548', '4.375', '0.2739'],
			['id2_', 'II', '8/8', '3/4', '3.892', '0.5602', '27.04', '0.1694'],
			['id2_', 'III', '8/8', '3/5', '14.77', '1.959', '111.4', '0.008996'],
			['id0_:id1_', ':M', 'NA', 'NA', '1.044', '0.9828', '1.109', '0.1623']
		],
		'should match the coefficients of R'
	)
	test.deepEqual(
		data.type3.rows,
		[
			['id0_', 'NA', 'NA', 'NA'],
			['id1_', 'NA', 'NA', 'NA'],
			['id2_', '2', '8.386', '0.0151'],
			['id0_:id1_', '1', '2.003', '0.157']
		],
		'should match the type III statistics of R, without those of the interacting variables'
	)
	test.end()
})

tape('cox regression, samples with a missing value', async test => {
	const input = getInput()
	input.data[0].id0_ = null
	input.data[1].id2_ = null
	const data = await run(input)
	test.equal(data.sampleSize, 22, 'should not count the samples with a missing value')
	test.equal(data.eventCnt, 11, 'should not count the events of the samples with a missing value')
	test.deepEqual(
		data.coefficients.rows,
		[
			['id0_', '', 'NA', 'NA', '1.047', '1.009', '1.087', '0.01532'],
			['id1_', 'M', '11/11', '5/6', '1.287', '0.3203', '5.176', '0.7219'],
			['id2_', 'II', '8/8', '3/4', '3.919', '0.6832', '22.48', '0.1254'],
			['id2_', 'III', '8/6', '3/4', '20.27', '2.515', '163.4', '0.004714']
		],
		'should match the coefficients of R'
	)

	const both = await run({ ...input, independent: [getAge(), getStage()], includeUnivariate: true })
	test.equal(both.sampleSize, 22, 'should count the samples of the multivariable model')
	test.deepEqual(
		both.coefficients_uni.rows,
		[
			['id0_', '', 'NA', 'NA', '1.018', '0.9919', '1.046', '0.1749'],
			['id2_', 'II', '8/8', '3/4', '1.363', '0.3045', '6.102', '0.6855'],
			['id2_', 'III', '8/7', '3/4', '4.354', '0.9212', '20.58', '0.0634']
		],
		'should match the univariate coefficients of R, which only leave out the samples without a value of the variable'
	)
	test.deepEqual(
		both.coefficients_multi.rows,
		[
			['id0_', '', 'NA', 'NA', '1.044', '1.009', '1.081', '0.01253'],
			['id2_', 'II', '8/8', '3/4', '3.66', '0.6647', '20.16', '0.136'],
			['id2_', 'III', '8/6', '3/4', '19.78', '2.461', '158.9', '0.005']
		],
		'should match the multivariable coefficients of R'
	)
	test.end()
})

tape('cox regression, coefficients that cannot be estimated', async test => {
	{
		const input = getInput({ independent: [getAge(), getStage()] })
		for (const d of input.data) if (d.id2_ == 'II') d.outcome_event = 0
		const data = await run(input)
		test.deepEqual(
			data.warnings,
			['The hazard ratio of "Stage, II" is unreliable, such as when a category has no events'],
			'should warn about a category without events'
		)
		const univariate = await run({ ...input, includeUnivariate: true })
		test.deepEqual(
			univariate.warnings,
			[
				'The hazard ratio of "Stage, II" in the multivariable model is unreliable, such as when a category has no events',
				'The hazard ratio of "Stage, II" in the univariate model is unreliable, such as when a category has no events'
			],
			'should name the model in the warnings of a univariate analysis'
		)
	}
	{
		const input = getInput({ independent: [getAge(), { ...getAge(), id: 'id1_', name: 'Age in months' }] })
		for (const d of input.data) d.id1_ = d.id0_ * 12
		const data = await run(input)
		test.deepEqual(
			data.coefficients.rows[1],
			['id1_', '', 'NA', 'NA', 'NA', 'NA', 'NA', 'NA'],
			'should not estimate a variable that is determined by another variable'
		)
		test.deepEqual(
			data.warnings,
			['The hazard ratio of "Age in months" cannot be estimated'],
			'should warn about a variable without an estimate'
		)
	}
	test.end()
})

tape('unsupported input', async test => {
	const age = getInput()
	age.outcome.timeToEvent.timeScale = 'age'
	const noEvents = getInput()
	for (const d of noEvents.data) d.outcome_event = 0
	const noReference = getInput({ independent: [{ ...getStage(), refGrp: 'IV' }] })
	const spline = getInput({ independent: [{ ...getAge(), type: 'spline', spline: { knots: [30, 50, 70] } }] })
	for (const [input, message, name] of [
		[getInput({ regressionType: 'linear' }), /unsupported regression type: linear/, 'another regression type'],
		[age, /unsupported time scale: age/, 'the age time scale'],
		[spline, /unsupported variable type: spline/, 'a spline variable'],
		[noEvents, /no events in the data/, 'data without events'],
		[noReference, /needs its reference category/, 'a missing reference category']
	]) {
		try {
			await run_rust('regression', JSON.stringify(input))
			test.fail(`should reject ${name}`)
		} catch (e) {
			test.ok(message.test(String(e)), `should reject ${name}`)
		}
	}
	test.end()
})
