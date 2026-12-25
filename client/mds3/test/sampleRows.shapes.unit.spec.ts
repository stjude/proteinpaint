import tape from 'tape'
import { getBarY } from '../sampleRows.shapes'

/*
test sections:

getBarY()
*/

tape('\n', test => {
	test.comment('-***- mds3/sampleRows.shapes unit -***-')
	test.end()
})

tape('getBarY()', test => {
	test.deepEqual(getBarY(0, 1, 9), { y: 0, height: 9 }, 'one lane: the bar has the row height')
	test.deepEqual(getBarY(1, 3, 9), { y: 3, height: 3 }, 'three lanes: a third of the row height')
	test.deepEqual(getBarY(4, 5, 3), { y: 1, height: 1 }, 'more lanes than pixels: lanes are 1px and are reused')
	test.deepEqual(getBarY(1, 2, 0.4), { y: 0, height: 0.4 }, 'row is less than 1px: bars overlap')
	test.end()
})
