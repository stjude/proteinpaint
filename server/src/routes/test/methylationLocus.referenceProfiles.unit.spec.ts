import tape from 'tape'
import { meanAcrossFiles } from '../termdb.methylationLocus.ts'

/*
Tests:
	meanAcrossFiles() averages the files that have a value, per bin
	meanAcrossFiles() gives null for a bin no file covers
	meanAcrossFiles() ignores a non-finite value rather than poisoning the mean
*/

tape('meanAcrossFiles() averages the files that have a value, per bin', t => {
	const v = meanAcrossFiles(
		[
			[0.2, 0.8, 1],
			[0.4, 0.6, 0]
		],
		3
	)
	t.deepEqual(
		v.map(x => (x === null ? null : Math.round(x * 100) / 100)),
		[0.3, 0.7, 0.5],
		'two files average'
	)

	const partial = meanAcrossFiles(
		[
			[0.2, null],
			[0.4, 0.6]
		],
		2
	)
	t.equal(Math.round(partial[0]! * 100) / 100, 0.3, 'both files used where both have a value')
	t.equal(partial[1], 0.6, 'only the covering file is used where the other has none')
	t.end()
})

tape('meanAcrossFiles() gives null for a bin no file covers', t => {
	t.deepEqual(meanAcrossFiles([[null], [null]], 1), [null], 'null, not 0, so the line breaks')
	t.deepEqual(meanAcrossFiles([], 2), [null, null], 'no files at all')
	t.deepEqual(meanAcrossFiles([[0.5]], 3), [0.5, null, null], 'bins past the end of a row are null')
	t.end()
})

tape('meanAcrossFiles() ignores a non-finite value', t => {
	const v = meanAcrossFiles([[NaN], [0.4]], 1)
	t.equal(v[0], 0.4, 'NaN of an uncovered bin does not poison the mean')
	t.deepEqual(meanAcrossFiles([[NaN]], 1), [null], 'a bin with only NaN is null')
	t.end()
})
