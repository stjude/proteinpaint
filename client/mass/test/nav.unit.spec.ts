import tape from 'tape'
import { getUserTabLabel } from '../nav.ts'

/**
 * Tests
 *  - getUserTabLabel() without required authorization
 *  - getUserTabLabel() default by the sign-in status
 *  - getUserTabLabel() tabLabel from the ds hook
 *  - getUserTabLabel() for a sign-in rejected for missing access
 */

const requiredAuth = [{ route: 'termdb', type: 'jwt', headerKey: 'x-ds-access-token' }]

/** termdbConfig of a dataset that requires authorization, with the user tab entry as sent by the server */
function getConfig(user?: any, selectCohort?: any) {
	return { requiredAuth, selectCohort, massNav: { tabs: { user } } }
}

tape('\n', test => {
	test.comment('-***- mass/nav -***-')
	test.end()
})

tape('getUserTabLabel() without required authorization', test => {
	const user = { tabLabel: 'ADMIN', missingAccessLabels: { a: 'Incomplete access' } }
	const rejection = { error: 'Missing access', linkKey: 'a' }
	for (const signedIn of [true, false]) {
		test.equal(
			getUserTabLabel({ massNav: { tabs: { user } } }, 0, signedIn, rejection),
			'',
			`should be empty without requiredAuth, signedIn=${signedIn}`
		)
		test.equal(
			getUserTabLabel({ requiredAuth: [], massNav: { tabs: { user } } }, 0, signedIn, rejection),
			'',
			`should be empty for an empty requiredAuth, signedIn=${signedIn}`
		)
		test.equal(
			getUserTabLabel(undefined, 0, signedIn),
			'',
			`should be empty without termdbConfig, signedIn=${signedIn}`
		)
	}
	test.end()
})

tape('getUserTabLabel() default by the sign-in status', test => {
	test.equal(getUserTabLabel({ requiredAuth }, -1, false), 'Not signed in', 'should say when the user is not signed in')
	test.equal(getUserTabLabel({ requiredAuth }, -1, true), 'Signed in', 'should say when the user is signed in')
	test.equal(
		getUserTabLabel(getConfig({ msgs: [{ txt: 'x' }] }), undefined, true),
		'Signed in',
		'should use the default when the ds hook gave no tabLabel'
	)
	test.equal(
		getUserTabLabel(getConfig({ isPublic: true }), undefined, true),
		'Public',
		'should say Public for a signed-in user with only public access'
	)
	test.equal(
		getUserTabLabel(getConfig({ isPublic: true }), undefined, false),
		'Not signed in',
		'should not say Public for a user that is not signed in'
	)
	test.equal(
		getUserTabLabel(getConfig({ isPublic: 'true' }), undefined, true),
		'Signed in',
		'should ignore an isPublic that is not true'
	)
	test.end()
})

tape('getUserTabLabel() tabLabel from the ds hook', test => {
	for (const signedIn of [true, false]) {
		test.equal(
			getUserTabLabel(getConfig({ tabLabel: 'Full access', isPublic: true }), undefined, signedIn),
			'Full access',
			`should show the tabLabel in place of the default, signedIn=${signedIn}`
		)
	}

	// a tabLabel per cohort
	const selectCohort = { values: [{ keys: ['abbrev'] }, { keys: ['full'] }] }
	const user = { byCohort: { 0: { tabLabel: 'USER' }, 1: { tabLabel: 'ADMIN' } } }
	test.equal(getUserTabLabel(getConfig(user, selectCohort), 0, true), 'USER', 'should show the tabLabel of cohort 0')
	test.equal(getUserTabLabel(getConfig(user, selectCohort), 1, true), 'ADMIN', 'should show the tabLabel of cohort 1')
	for (const activeCohort of [-1, 2, undefined]) {
		test.equal(
			getUserTabLabel(getConfig(user, selectCohort), activeCohort, true),
			'Signed in',
			`should use the default without content for activeCohort=${activeCohort}`
		)
	}
	test.equal(
		getUserTabLabel(getConfig({ byCohort: { 1: { tabLabel: 'ADMIN' } } }, selectCohort), 0, false),
		'Not signed in',
		'should use the default for a cohort without content'
	)
	test.end()
})

tape('getUserTabLabel() for a sign-in rejected for missing access', test => {
	const user = { tabLabel: 'Public', missingAccessLabels: { a: 'Incomplete access', b: 'Incomplete access' } }
	const config = getConfig(user)
	for (const linkKey of ['a', 'b']) {
		test.equal(
			getUserTabLabel(config, undefined, false, { error: 'Missing access', linkKey }),
			'Incomplete access',
			`should show the phrase of the ds for the missing dataset ${linkKey}`
		)
	}
	for (const linkKey of ['a,b', 'b,a', 'A', 'c', '', undefined]) {
		test.equal(
			getUserTabLabel(config, undefined, false, { error: 'Missing access', linkKey }),
			'Public',
			`should show the tabLabel without a phrase for linkKey=${linkKey}`
		)
	}
	for (const error of ['Invalid token', 'missing access', '', undefined]) {
		test.equal(
			getUserTabLabel(config, undefined, false, { error, linkKey: 'a' }),
			'Public',
			`should not use the phrase for a rejection with error=${error}`
		)
	}
	test.equal(
		getUserTabLabel(config, undefined, true, { error: 'Missing access', linkKey: 'a' }),
		'Public',
		'should not use the phrase for a signed-in user, such as in an earlier session'
	)
	test.equal(
		getUserTabLabel(getConfig(), undefined, false, { error: 'Missing access', linkKey: 'a' }),
		'Not signed in',
		'should use the default for a ds without missingAccessLabels'
	)
	test.end()
})
