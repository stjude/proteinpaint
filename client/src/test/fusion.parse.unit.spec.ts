import tape from 'tape'
import { parseFusion } from '../fusion.parse'

/**
 * Tests
 *   parseFusion() should return the correct pairlst object for codon positionType
 *   parseFusion() should return the correct pairlst object for rna positionType
 *   parseFusion() should return the correct pairlst object for genomic positionType
 *   parseFusion() should validate the C-term position against the given genome when positionType is genomic
 *   parseFusion() should properly set the interstitial length
 *   parseFusion() should throw for various forms of invalid input
 */

const genome = {
	chrlookup: {
		CHR1: { name: 'chr1', len: 1000 },
		CHR2: { name: 'chr2', len: 500 }
	}
}

async function getError(args: any) {
	try {
		await parseFusion(args)
	} catch (e) {
		return e
	}
	return undefined
}

tape('\n', function (test) {
	test.comment('-***- src/fusion.parse.ts -***-')
	test.end()
})

tape('parseFusion() should return the correct pairlst object for codon positionType', async test => {
	const m = await parseFusion({
		line: 'PAX5, nm_016734 ,201,JAK2,nm_004972,812',
		genome,
		positionType: 'codon'
	})
	test.equal(m.class, 'Fuserna', 'Should set class')
	test.equal(m.dt, 2, 'Should set dt')
	test.equal(m.isoform, 'NM_016734', 'Should uppercase and trim the N-term isoform')
	test.equal(m.pairlst.length, 1, 'Should have one pair')
	test.deepEqual(
		m.pairlst[0].a,
		{ name: 'PAX5', isoform: 'NM_016734', codon: 201, rnaposition: null, chr: null, position: null },
		'Should parse the N-term gene'
	)
	test.deepEqual(
		m.pairlst[0].b,
		{ name: 'JAK2', isoform: 'NM_004972', codon: 812, rnaposition: null, chr: null, position: null },
		'Should parse the C-term gene'
	)
	test.notOk(m.pairlst[0].interstitial, 'Should not set interstitial')
	test.end()
})

tape('parseFusion() should return the correct pairlst object for rna positionType', async test => {
	const m = await parseFusion({
		line: 'PAX5,NM_016734,1500,JAK2,NM_004972,2600',
		genome,
		positionType: 'rna'
	})
	test.equal(m.pairlst[0].a.rnaposition, 1500, 'Should set N-term rnaposition')
	test.equal(m.pairlst[0].b.rnaposition, 2600, 'Should set C-term rnaposition')
	test.equal(m.pairlst[0].a.codon, null, 'Should not set N-term codon')
	test.equal(m.pairlst[0].b.codon, null, 'Should not set C-term codon')
	test.end()
})

tape('parseFusion() should return the correct pairlst object for genomic positionType', async test => {
	const m = await parseFusion({
		line: 'PAX5,NM_016734,chr1:101,JAK2,NM_004972,chr2:201',
		genome,
		positionType: 'genomic'
	})
	test.equal(m.pairlst[0].a.chr, 'chr1', 'Should set N-term chr')
	test.equal(m.pairlst[0].a.position, 100, 'Should convert N-term position to 0-based')
	test.equal(m.pairlst[0].b.chr, 'chr2', 'Should set C-term chr')
	test.equal(m.pairlst[0].b.position, 200, 'Should convert C-term position to 0-based')
	test.equal(m.pairlst[0].a.codon, null, 'Should not set codon')
	test.equal(m.pairlst[0].a.rnaposition, null, 'Should not set rnaposition')
	test.end()
})

tape(
	'parseFusion() validates the C-term position against the given genome when positionType is genomic',
	async test => {
		// regression: C-term validation previously referenced an undefined variable instead of the genome argument
		let e = await getError({
			line: 'PAX5,NM_016734,chr1:101,JAK2,NM_004972,chr2:501',
			genome,
			positionType: 'genomic'
		})
		test.ok(
			typeof e == 'string' && e.startsWith('C-term genomic position error:'),
			'Should throw for out of range C-term position'
		)

		e = await getError({
			line: 'PAX5,NM_016734,chr1:101,JAK2,NM_004972,chrX:10',
			genome,
			positionType: 'genomic'
		})
		test.ok(
			typeof e == 'string' && e.startsWith('C-term genomic position error:'),
			'Should throw for unknown C-term chr'
		)

		e = await getError({
			line: 'PAX5,NM_016734,chr1:1001,JAK2,NM_004972,chr2:10',
			genome,
			positionType: 'genomic'
		})
		test.ok(
			typeof e == 'string' && e.startsWith('N-term genomic position error:'),
			'Should throw for out of range N-term position'
		)

		// last base of chr2 is 1-based position 500
		const m = await parseFusion({
			line: 'PAX5,NM_016734,chr1:1000,JAK2,NM_004972,chr2:500',
			genome,
			positionType: 'genomic'
		})
		test.equal(m.pairlst[0].b.position, 499, 'Should accept the last base of the chromosome')
		test.end()
	}
)

tape('parseFusion() should properly set the interstitial length', async test => {
	let m = await parseFusion({
		line: 'PAX5,NM_016734,201,JAK2,NM_004972,812, 15',
		genome,
		positionType: 'codon'
	})
	test.deepEqual(m.pairlst[0].interstitial, { aalen: 15 }, 'Should set interstitial aalen')

	m = await parseFusion({
		line: 'PAX5,NM_016734,201,JAK2,NM_004972,812,abc',
		genome,
		positionType: 'codon'
	})
	test.notOk(m.pairlst[0].interstitial, 'Should ignore a non-integer interstitial length')
	test.end()
})

tape('parseFusion() should throw for various forms of invalid input', async test => {
	test.equal(
		await getError({ line: 'A,NM_1,x,B,NM_2,5', genome, positionType: 'codon' }),
		'N-term codon position is not integer',
		'Should throw for non-integer N-term codon'
	)
	test.equal(
		await getError({ line: 'A,NM_1,5,B,NM_2,x', genome, positionType: 'codon' }),
		'C-term codon position is not integer',
		'Should throw for non-integer C-term codon'
	)
	test.equal(
		await getError({ line: 'A,NM_1,x,B,NM_2,5', genome, positionType: 'rna' }),
		'N-term RNA position is not integer',
		'Should throw for non-integer N-term rna position'
	)
	test.equal(
		await getError({ line: 'A,NM_1,5,B,NM_2,x', genome, positionType: 'rna' }),
		'C-term RNA position is not integer',
		'Should throw for non-integer C-term rna position'
	)
	test.equal(
		await getError({ line: 'A,NM_1,chr1,B,NM_2,chr2:5', genome, positionType: 'genomic' }),
		'N-term genomic position format is not chr:position',
		'Should throw for malformed N-term genomic position'
	)
	test.equal(
		await getError({ line: 'A,NM_1,chr1:5,B,NM_2,chr2', genome, positionType: 'genomic' }),
		'C-term genomic position format is not chr:position',
		'Should throw for malformed C-term genomic position'
	)
	test.equal(
		await getError({ line: 'A,NM_1,chr1:x,B,NM_2,chr2:5', genome, positionType: 'genomic' }),
		'invalid N-term genomic position',
		'Should throw for non-integer N-term genomic position'
	)
	test.equal(
		await getError({ line: 'A,NM_1,chr1:5,B,NM_2,chr2:x', genome, positionType: 'genomic' }),
		': invalid C-term genomic position',
		'Should throw for non-integer C-term genomic position'
	)
	test.equal(
		await getError({ line: 'A,NM_1,5,B,NM_2,5', genome, positionType: 'bogus' }),
		'unknown positionType',
		'Should throw for unknown positionType'
	)
	test.end()
})
