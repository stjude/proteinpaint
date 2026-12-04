import tape from 'tape'
import { addJunctionPsi } from '../tk'

/*
Tests:
	addJunctionPsi: annotates the junctions with a PSI and keeps the others
*/

const data = {
	junctions: [
		{ start: 100, stop: 200, strand: '+', medianReadCount: 10 },
		{ start: 100, stop: 300, strand: '+', medianReadCount: 4 },
		// the same coordinates on the other strand
		{ start: 100, stop: 200, strand: '-', medianReadCount: 7 }
	],
	maxReadCount: 10,
	totalCount: 3
}
const psiJunctions = [
	{ start: 100, stop: 200, strand: '+', psi: 0.7, events: 'SE', splicing_class: 'PR' },
	{ start: 500, stop: 600, strand: '+', psi: 0.2, events: '', splicing_class: 'UP' }
]

tape('addJunctionPsi: annotates the junctions with a PSI and keeps the others', test => {
	const out = addJunctionPsi(data, { psiJunctions })
	test.deepEqual(
		out.junctions,
		[
			{ start: 100, stop: 200, strand: '+', medianReadCount: 10, psi: 0.7, events: 'SE', splicing_class: 'PR' },
			{ start: 100, stop: 300, strand: '+', medianReadCount: 4 },
			{ start: 100, stop: 200, strand: '-', medianReadCount: 7 }
		],
		'a junction matches by start, stop and strand, and every junction is kept'
	)
	test.equal(out.maxReadCount, 10, 'the rest of the data is kept')
	test.equal(out.totalCount, 3, 'the total count is kept')
	test.end()
})
