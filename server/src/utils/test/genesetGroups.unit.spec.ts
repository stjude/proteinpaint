import tape from 'tape'
import {
	validGeneSetGroup,
	validCustomGeneSets,
	validMsigdbRelease,
	validNumPermutations,
	MAX_PERMUTATIONS,
	MAX_CUSTOM_GENESETS
} from '#src/utils/genesetGroups.ts'

/*
test sections:

validGeneSetGroup(): genome analysisGenesetGroups and blitzgsea libraries
validCustomGeneSets(): named lists of gene symbols, within the limits
validMsigdbRelease(): only the genome's current release
validNumPermutations(): integer range
*/

const genome = {
	termdbs: {
		msigdb: {
			release: '2026.2.Hs',
			analysisGenesetGroups: [
				{ label: '-', value: '-' },
				{ label: 'H: hallmark gene sets', value: 'H: hallmark gene sets' }
			]
		}
	}
}

tape('\n', test => {
	test.comment('-***- utils/genesetGroups specs -***-')
	test.end()
})

tape('validGeneSetGroup()', test => {
	test.equal(
		validGeneSetGroup(genome, 'H: hallmark gene sets'),
		'H: hallmark gene sets',
		'should accept a listed group'
	)
	test.equal(
		validGeneSetGroup(genome, 'KEGG--blitzgsea', true),
		'KEGG--blitzgsea',
		'should accept a blitzgsea library for blitzgsea'
	)
	test.throws(
		() => validGeneSetGroup(genome, 'KEGG--blitzgsea'),
		/invalid geneSetGroup/,
		'should reject a blitzgsea library for another method'
	)
	for (const group of ["x' UNION SELECT name FROM sqlite_master--", 'CGP: chemical and genetic perturbations', ''])
		test.throws(() => validGeneSetGroup(genome, group, true), `should reject geneSetGroup=${group}`)
	test.throws(() => validGeneSetGroup(genome, ['H: hallmark gene sets']), 'should reject a non-string')
	test.throws(
		() => validGeneSetGroup({}, 'H: hallmark gene sets'),
		'should reject when the genome has no msigdb groups'
	)
	test.end()
})

tape('validCustomGeneSets()', test => {
	test.deepEqual(
		validCustomGeneSets({ Targets: ['GPRC5D', ' FCRL5 ', 'GPRC5D', ''] }),
		{ Targets: ['GPRC5D', 'FCRL5'] },
		'should give the sets with their symbols trimmed, once each'
	)
	for (const bad of [undefined, null, 'A,B', ['A'], {}, { ' ': ['A'] }, { S: 'A' }, { S: [] }, { S: [1] }, { S: [''] }])
		test.throws(() => validCustomGeneSets(bad), /custom/i, `should reject ${JSON.stringify(bad)}`)
	const many = Object.fromEntries(Array.from({ length: MAX_CUSTOM_GENESETS + 1 }, (_, i) => [`s${i}`, ['A']]))
	test.throws(() => validCustomGeneSets(many), /1 to 50 gene sets/, 'should reject more sets than the limit')
	test.end()
})

tape('validMsigdbRelease()', test => {
	test.doesNotThrow(() => validMsigdbRelease(genome, undefined), 'a request without a release is run')
	test.doesNotThrow(() => validMsigdbRelease(genome, '2026.2.Hs'), 'the current release is run')
	test.throws(() => validMsigdbRelease(genome, '2023.2.Hs'), /now MSigDB 2026.2.Hs/, 'should reject another release')
	test.throws(() => validMsigdbRelease(genome, ['2026.2.Hs']), /now MSigDB/, 'should reject a non-string')
	test.end()
})

tape('validNumPermutations()', test => {
	test.equal(validNumPermutations(1000), 1000, 'should accept an integer')
	test.equal(validNumPermutations('250'), 250, 'should convert a string from a GET request')
	for (const n of [undefined, '', -1, 1.5, MAX_PERMUTATIONS + 1, '1e9', 'abc'])
		test.throws(() => validNumPermutations(n), /num_permutations/, `should reject num_permutations=${n}`)
	test.end()
})
