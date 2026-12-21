import tape from 'tape'
import { isSameOrUnder } from '#src/tpFiles/pathDataset.ts'

/*
Tests:
	isSameOrUnder() compares whole path segments
*/

tape('\n', test => {
	test.comment('-***- tpFiles/pathDataset specs -***-')
	test.end()
})

tape('isSameOrUnder() compares whole path segments', test => {
	test.equal(isSameOrUnder('a/b', 'a/b'), true, 'should be true for the folder')
	test.equal(isSameOrUnder('a/b/c', 'a/b'), true, 'should be true for a path under it')
	test.equal(isSameOrUnder('a/bc', 'a/b'), false, 'should be false for a name that starts with the folder name')
	test.equal(isSameOrUnder('a', 'a/b'), false, 'should be false for a folder above it')
	test.end()
})
