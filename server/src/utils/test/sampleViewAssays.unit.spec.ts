import tape from 'tape'
import { validateSampleViewAssays } from '../sampleViewAssays.ts'

/*
Tests:
	validateSampleViewAssays(): a dataset without assays, and valid assays
	validateSampleViewAssays(): what it rejects
*/

const terms = new Set(['t1', 't2'])
const mkTdb = (sampleView?: any) => ({
	q: { termjsonByOneid: (id: string) => (terms.has(id) ? { id } : undefined) },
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
	test.throws(
		() => validateSampleViewAssays(mkTdb({ termGrids: [{ name: 'Grid', assay: '' }] })),
		/assay of .* Grid is not a name/,
		'should reject a grid with an empty name of its assay'
	)
	test.end()
})
