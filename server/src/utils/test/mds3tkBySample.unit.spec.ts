import tape from 'tape'
import { validateMds3tkBySample } from '../mds3tkBySample.ts'

/*
Tests:
	validateMds3tkBySample(): valid settings
	validateMds3tkBySample(): what it rejects
*/

const terms: { [id: string]: any } = {
	age: { id: 'age', type: 'float' },
	dx: { id: 'dx', type: 'categorical' },
	branch: { id: 'branch' },
	multi: { id: 'multi', type: 'multivalue' }
}
const validate = (mds3tkBySample?: any) =>
	validateMds3tkBySample({
		q: { termjsonByOneid: (id: string) => terms[id] },
		sampleTypes: { 1: {}, 4: {} },
		mds3tkBySample
	})
const discrete = { mode: 'discrete' }

tape('\n', test => {
	test.comment('-***- #src/utils/mds3tkBySample -***-')
	test.end()
})

tape('validateMds3tkBySample(): valid settings', test => {
	test.doesNotThrow(() => validate(), 'should accept a dataset without the settings')
	test.doesNotThrow(() => validate({}), 'should accept empty settings')
	test.doesNotThrow(() => validate({ percentExcludeSampleTypes: [4] }), 'should accept a sample type of the dataset')
	test.doesNotThrow(
		() => validate({ divideBy: { id: 'dx', q: discrete }, columns: [{ id: 'age', q: { mode: 'continuous' } }] }),
		'should accept dictionary terms'
	)
	const term = { type: 'geneVariant', name: 'TP53' }
	test.doesNotThrow(
		() => validate({ divideBy: { term, q: { ...discrete, type: 'predefined-groupset' } }, columns: [{ term }] }),
		'should accept other terms'
	)
	test.end()
})

tape('validateMds3tkBySample(): what it rejects', test => {
	const rejects = (settings: any, error: RegExp, message: string) =>
		test.throws(() => validate(settings), error, message)
	rejects([], /not an object/, 'should reject settings that are not an object')
	rejects({ percentExcludeSampleTypes: 4 }, /not an array/, 'should reject sample types that are not an array')
	rejects({ percentExcludeSampleTypes: [5] }, /unknown sample type 5/, 'should reject an unknown sample type')
	rejects({ columns: {} }, /not an array/, 'should reject columns that are not an array')
	rejects({ columns: [null] }, /id or term/, 'should reject a column that is not an object')
	rejects({ columns: [{ q: {} }] }, /id or term/, 'should reject a column without a term')
	rejects({ columns: [{ term: {} }] }, /term.type missing/, 'should reject a term without a type')
	rejects({ columns: [{ id: 'x' }] }, /term x of .* not a dictionary term/, 'should reject an unknown term')
	rejects({ columns: [{ id: 'branch' }] }, /has no type/, 'should reject a branch of terms')
	rejects({ divideBy: { id: 'x', q: discrete } }, /not a dictionary term/, 'should reject to divide by an unknown term')
	rejects({ divideBy: { id: 'dx' } }, /not discrete/, 'should reject to divide by a term without q.mode')
	rejects({ divideBy: { id: 'age', q: { mode: 'continuous' } } }, /not discrete/, 'or with another mode')
	rejects({ divideBy: { id: 'multi', q: discrete } }, /multivalue/, 'should reject to divide by a multivalue term')
	rejects(
		{ divideBy: { term: { type: 'geneVariant' }, q: { ...discrete, type: 'values' } } },
		/not a groupset/,
		'should reject to divide by a geneVariant term without groups'
	)
	test.end()
})
