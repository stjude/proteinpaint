import tape from 'tape'
import type { GeneArgumentEntry } from '#types'
import {
	getDefaultTopMutatedGenesArgs,
	getTopMutatedGenesParams,
	getUndeclaredTopMutatedGenesArgs
} from '../topMutatedGenesArgs.ts'

/*
Tests:
	getDefaultTopMutatedGenesArgs()
	getTopMutatedGenesParams(): without a request
	getTopMutatedGenesParams(): with a request
	getUndeclaredTopMutatedGenesArgs()
*/

/*************************
 reusable helper functions
**************************/

// the arguments of a dataset: a gene filter that is a checkbox, and a gene count
function getDsParams(): GeneArgumentEntry[] {
	return [
		{ id: 'geneFilter', label: 'Use only cancer census genes', type: 'string', value: 'CGC' },
		{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }
	]
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- dom/GeneSetEdit/topMutatedGenesArgs -***-')
	test.end()
})

tape('getDefaultTopMutatedGenesArgs()', test => {
	test.deepEqual(getDefaultTopMutatedGenesArgs([]), {}, 'should give no argument for a dataset that declares none')
	test.deepEqual(
		getDefaultTopMutatedGenesArgs(getDsParams()),
		{ geneFilter: 'CGC', maxGenes: 30 },
		'should give the value of a string and of a number argument'
	)
	test.deepEqual(
		getDefaultTopMutatedGenesArgs([
			{ id: 'noValueStr', label: 'a', type: 'string' },
			{ id: 'uncheckedStr', label: 'a', type: 'string', value: 'x', checked: false },
			{ id: 'noValueNum', label: 'b', type: 'number' },
			{ id: 'checked', label: 'c', type: 'boolean', value: true },
			{ id: 'unchecked', label: 'd', type: 'boolean' },
			{ id: 'submenu', label: 'e', type: 'boolean', options: [{ type: 'boolean', value: 'x', label: 'x' }] },
			{ id: 'radio', label: 'f', type: 'radio', options: [{ type: 'boolean', value: 'y', label: 'y' }] }
		]),
		{ checked: 1, unchecked: 0 },
		'should leave out an argument without a value, an unchecked string, a submenu and a set of radio buttons, and give 1 or 0 for a checkbox'
	)
	test.throws(
		() => getDefaultTopMutatedGenesArgs([{ id: 'x', label: 'x', type: 'other' as any }]),
		/unknown type of the argument "x"/,
		'should throw on an unknown type of argument'
	)
	test.end()
})

tape('getTopMutatedGenesParams(): without a request', test => {
	const dsParams = getDsParams()
	test.equal(getTopMutatedGenesParams(dsParams), dsParams, 'should give the arguments of the dataset as they are')
	test.end()
})

tape('getTopMutatedGenesParams(): with a request', test => {
	const dsParams = getDsParams()
	const original = structuredClone(dsParams)
	{
		const params = getTopMutatedGenesParams(dsParams, { maxGenes: 7, geneFilter: 'CGC' })
		test.deepEqual(
			params,
			[
				{ id: 'geneFilter', label: 'Use only cancer census genes', type: 'string', value: 'CGC', checked: true },
				{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 7 }
			],
			'should give the gene count of the request, and a checked checkbox for a filter that the request has'
		)
		test.deepEqual(getDefaultTopMutatedGenesArgs(params), { maxGenes: 7, geneFilter: 'CGC' }, 'should give the request')
	}
	{
		const params = getTopMutatedGenesParams(dsParams, { maxGenes: 7 })
		test.equal(params[0].checked, false, 'should uncheck the checkbox of a filter that the request does not have')
		test.deepEqual(getDefaultTopMutatedGenesArgs(params), { maxGenes: 7 }, 'should give the request without the filter')
	}
	{
		const params = getTopMutatedGenesParams(dsParams, { maxGenes: 7, geneFilter: '' })
		test.equal(params[0].checked, false, 'should uncheck the checkbox of a filter that is empty in the request')
	}
	{
		const params = getTopMutatedGenesParams(dsParams, { geneFilter: 'CGC' })
		test.equal(params[1].value, 30, 'should keep the gene count of the dataset when the request has none')
	}
	{
		const booleans: GeneArgumentEntry[] = [
			{ id: 'on', label: 'On', type: 'boolean', value: true },
			{ id: 'off', label: 'Off', type: 'boolean' },
			{ id: 'radio', label: 'f', type: 'radio', options: [{ type: 'boolean', value: 'y', label: 'y' }] }
		]
		const params = getTopMutatedGenesParams(booleans, { on: 0, off: 1, radio: 'y' })
		test.deepEqual(
			[params[0].value, params[1].value],
			[false, true],
			'should check a boolean argument as the request has it'
		)
		test.equal(params[2], booleans[2], 'should give a set of radio buttons as it is')
	}
	test.deepEqual(dsParams, original, 'should not change the arguments of the dataset')
	test.end()
})

tape('getUndeclaredTopMutatedGenesArgs()', test => {
	const request = { maxGenes: 7, geneFilter: 'CGC' }
	test.deepEqual(getUndeclaredTopMutatedGenesArgs(getDsParams()), {}, 'should give no argument without a request')
	test.deepEqual(
		getUndeclaredTopMutatedGenesArgs(getDsParams(), request),
		{},
		'should give no argument when the dataset declares each argument of the request'
	)
	test.deepEqual(
		getUndeclaredTopMutatedGenesArgs([], request),
		request,
		'should give each argument of the request for a dataset that declares none'
	)
	test.deepEqual(
		getUndeclaredTopMutatedGenesArgs([{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }], request),
		{ geneFilter: 'CGC' },
		'should give the argument of the request that the dataset does not declare'
	)
	const submenu: GeneArgumentEntry = {
		id: 'submenu',
		label: 'Submenu',
		type: 'boolean',
		options: [{ id: 'sub', label: 'Sub', type: 'number', value: 1 } as any]
	}
	test.deepEqual(
		getUndeclaredTopMutatedGenesArgs([submenu], { submenu: 1, sub: 2, other: 3 }),
		{ other: 3 },
		'should not give an argument that is an option of a submenu of the dataset'
	)
	test.deepEqual(request, { maxGenes: 7, geneFilter: 'CGC' }, 'should not change the request')
	test.end()
})
