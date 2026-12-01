import tape from 'tape'
import { getSites } from '../profile.radarFacility2.ts'

/*
Tests:
	getSites() lists each site once when every site has one sample
	getSites() lists a site once when it has more than one sample
*/

const facilityTW = {
	$id: 'fac',
	term: { id: 'AUNIT', values: { A1: { label: 'Alpha Hospital' }, B1: { label: 'Bravo Hospital' } } }
}

tape('\n', function (test) {
	test.comment('-***- routes/profile.radarFacility2 specs -***-')
	test.end()
})

tape('getSites() lists each site once when every site has one sample', test => {
	// a sample without a site is skipped, and a site without a label is listed by its id
	const samples = [{ fac: { value: 'B1' } }, {}, { fac: { value: 'A1' } }, { fac: { value: 'C1' } }]
	test.deepEqual(
		getSites(samples, facilityTW),
		[
			{ value: 'B1', label: 'Bravo Hospital' },
			{ value: 'A1', label: 'Alpha Hospital' },
			{ value: 'C1', label: 'C1' }
		],
		'one entry per sample, in sample order'
	)
	test.end()
})

tape('getSites() lists a site once when it has more than one sample', test => {
	const samples = [{ fac: { value: 'A1' } }, { fac: { value: 'B1' } }, { fac: { value: 'A1' } }]
	test.deepEqual(
		getSites(samples, facilityTW),
		[
			{ value: 'A1', label: 'Alpha Hospital' },
			{ value: 'B1', label: 'Bravo Hospital' }
		],
		'one entry per site id'
	)
	test.end()
})
