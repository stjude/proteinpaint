import tape from 'tape'
import { lookUpRows } from '../rowLookup.ts'
import { renderVolcano } from '#src/renderVolcano.ts'

/*
Tests:
	- lookUpRows(): the rows of genes, in the place that the image has them
	- lookUpRows(): a DMR whose label leaves out genes
	- lookUpRows(): rows by their id
	- lookUpRows(): a request that is not valid
*/

const render = {
	significanceThresholds: { pValueCutoff: 1.3, pValueType: 'adjusted' as const, foldChangeCutoff: 0.1 },
	xField: 'delta_beta' as const,
	pixelWidth: 300,
	pixelHeight: 200,
	maxInteractiveDots: 1
}

const row = (start: number, gene_name: string, delta_beta: number, p: number): any => ({
	...{ promoter_id: `chr1:${start}-${start + 10}`, gene_name, chr: 'chr1', start, stop: start + 10 },
	...{ delta_beta, fold_change: delta_beta, original_p_value: p, adjusted_p_value: p }
})
const rows = [row(0, 'A, B', 0.5, 1e-9), row(100, 'A', -0.4, 1e-5), row(200, '', 0.3, 1e-4), row(300, 'B', 0.01, 0.9)]

tape('\n', test => {
	test.comment('-***- diffMeth/rowLookup -***-')
	test.end()
})

tape('lookUpRows(): genes', async test => {
	const found: any = lookUpRows(rows, { kind: 'genes', genes: ['A', 'B', 'unknown'] }, render, {})
	test.deepEqual(found.genes, { A: [0, 1], B: [0, 2] }, 'should have every row of a gene, and a row of two genes once')
	test.deepEqual(
		found.rows.map(r => r[0]),
		['chr1:0-10', 'chr1:100-110', 'chr1:300-310'],
		'should have rows past the cap of the dots and rows that are not significant, and none without the genes'
	)
	const { dots } = await renderVolcano(rows, { ...render, maxInteractiveDots: null })
	const placeOf = new Map(dots.map((d: any) => [d.promoter_id, [d.pixel_x, d.pixel_y]]))
	for (const [id, x, y] of found.rows.slice(0, 2))
		test.deepEqual([x, y], placeOf.get(id), `should place ${id} where the image has it`)
	test.end()
})

tape('lookUpRows(): a label that leaves out genes', test => {
	const genes = ['A', 'B', 'C'].map(name => ({ name, chr: 'chr1', start: 0, stop: 50 }))
	let numReads = 0
	const db = { prepare: () => ({ all: () => (numReads++, genes) }) }
	const genome = { genedb: { db } }
	const truncated = [row(0, 'A, B +1 more', 0.5, 1e-9), row(20, 'A, B +1 more', 0.5, 1e-9), ...rows.slice(1)]
	const found: any = lookUpRows(truncated, { kind: 'genes', genes: ['C'] }, render, genome)
	test.deepEqual(found.genes, { C: [0, 1] }, 'should find a gene that the label leaves out')
	test.equal(numReads, 1, 'should read the genes of the genome once')
	lookUpRows(rows, { kind: 'genes', genes: ['A'] }, render, genome)
	test.equal(numReads, 1, 'should not read them when no label leaves out genes')
	const without: any = lookUpRows(truncated, { kind: 'genes', genes: ['B', '+1 more'] }, render, {})
	test.deepEqual(without.genes, { B: [0, 1, 2] }, 'should use the label for a genome without genes')
	test.end()
})

tape('lookUpRows(): ids', test => {
	const found: any = lookUpRows(rows, { kind: 'rows', ids: ['chr1:100-110', 'chr1:300-310', 'x'] }, render, {})
	test.deepEqual(
		found.rows.map(r => [r.promoter_id, r.gene_name, r.significant]),
		[
			['chr1:100-110', 'A', true],
			['chr1:300-310', 'B', false]
		],
		'should have these rows, and whether each is significant'
	)
	test.ok(
		found.rows.every(r => Number.isFinite(r.pixel_x) && Number.isFinite(r.pixel_y)),
		'should place them'
	)
	test.end()
})

tape('lookUpRows(): not valid', test => {
	test.throws(() => lookUpRows(rows, { kind: 'genes' } as any, render, {}), /not an array/, 'should need genes')
	test.throws(() => lookUpRows(rows, { kind: 'rows' } as any, render, {}), /not an array/, 'should need ids')
	test.throws(() => lookUpRows(rows, { kind: 'x' } as any, render, {}), /unknown kind/, 'should need a kind')
	test.end()
})
