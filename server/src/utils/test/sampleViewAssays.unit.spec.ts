import tape from 'tape'
import { validateSampleViewAssays } from '../sampleViewAssays.ts'

/*
Tests:
	validateSampleViewAssays(): a dataset without assays, and valid assays
	validateSampleViewAssays(): what it rejects
*/

// by id: two terms with values, a branch of terms, and a multivalue term
const terms: { [id: string]: any } = {
	t1: { id: 't1', type: 'float' },
	t2: { id: 't2', type: 'categorical' },
	branch: { id: 'branch' },
	multi: { id: 'multi', type: 'multivalue' }
}
const mkTdb = (sampleView?: any) => ({
	q: { termjsonByOneid: (id: string) => terms[id] },
	...(sampleView ? { sampleView } : {})
})
const assay = { name: 'Assay A', termIds: ['t1', 't2'] }

tape('\n', test => {
	test.comment('-***- #src/utils/sampleViewAssays -***-')
	test.end()
})

tape('validateSampleViewAssays(): a dataset without assays, and valid assays', test => {
	test.doesNotThrow(() => validateSampleViewAssays(mkTdb()), 'should accept a dataset without sampleView')
	test.doesNotThrow(() => validateSampleViewAssays(mkTdb({})), 'should accept a dataset without assays')
	test.doesNotThrow(() => validateSampleViewAssays(mkTdb({ assays: [] })), 'should accept no assay')
	test.doesNotThrow(
		() => validateSampleViewAssays(mkTdb({ assays: [assay, { name: 'Assay B', termIds: ['t1'] }] })),
		'should accept assays of dictionary terms, also of a term of two assays'
	)
	test.doesNotThrow(
		() => validateSampleViewAssays(mkTdb({ termGrids: [{ name: 'Grid' }, { name: 'Grid 2', assay: 'Assay A' }] })),
		'should accept a grid without an assay, and one with the name of its assay'
	)
	test.end()
})

tape('validateSampleViewAssays(): what it rejects', test => {
	const rejects = (assays: any, error: RegExp, message: string) =>
		test.throws(() => validateSampleViewAssays(mkTdb({ assays })), error, message)
	rejects({}, /not an array/, 'should reject assays that are not an array')
	rejects([assay, assay], /duplicate name/, 'should reject two assays of one name')
	rejects([{ ...assay, name: '' }], /unnamed/, 'should reject an assay without a name')
	rejects([null], /unnamed/, 'should reject an assay that is not an object')
	rejects([{ name: 'Assay A' }], /termIds\[\] missing/, 'should reject an assay without terms')
	rejects([{ ...assay, termIds: [] }], /termIds\[\] missing/, 'should reject an assay of no term')
	rejects([{ ...assay, termIds: ['t1', 'x'] }], /term x .* is not a dictionary term/, 'should reject an unknown term')
	rejects(
		[{ ...assay, termIds: ['t1', 5] }],
		/term 5 .* is not a dictionary term/,
		'should reject a term id that is not a string'
	)
	rejects([{ ...assay, termIds: ['branch'] }], /term branch .* has no type/, 'should reject a branch of terms')
	rejects(
		[{ ...assay, termIds: ['t1', 'multi'] }],
		/term multi .* is a multivalue term/,
		'should reject a multivalue term, whose values of a sample are not read'
	)
	test.throws(
		() => validateSampleViewAssays(mkTdb({ termGrids: [{ name: 'Grid', assay: '' }] })),
		/assay of .* Grid is not a name/,
		'should reject a grid with an empty name of its assay'
	)
	test.end()
})
