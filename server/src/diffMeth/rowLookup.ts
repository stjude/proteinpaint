import type { DiffMethEntry, DiffMethLookup, DiffMethLookupResponse, VolcanoRenderRequest } from '#types'
import { layoutVolcanoRows } from '#src/renderVolcano.ts'
import { buildGeneIndex, genesAt } from '#src/utils/dmrGenes.ts'

/** Some rows of an analysis, with their place in the volcano that `render` draws: the response of termdb/diffMeth to a
 * request with lookup{}. The volcano itself comes with its most significant rows only, and a plot beside it marks the rows
 * of a gene whether or not they are among those. */
export function lookUpRows(
	rows: DiffMethEntry[],
	lookup: DiffMethLookup,
	render: VolcanoRenderRequest,
	genome: any
): DiffMethLookupResponse {
	const { points } = layoutVolcanoRows(rows, render)
	if (lookup.kind == 'genes') return findByGenes(rows, points, lookup.genes, genome)
	if (lookup.kind == 'rows') return findById(rows, points, lookup.ids)
	throw new Error('unknown kind of lookup')
}

type Point = { pixel_x: number; pixel_y: number; significant: boolean }

function findByGenes(rows: DiffMethEntry[], points: Point[], genes: string[], genome: any): DiffMethLookupResponse {
	if (!Array.isArray(genes)) throw new Error('lookup.genes is not an array')
	const wanted = new Set(genes)
	const genesOf = getGeneReader(genome)
	const found: [string, number, number][] = []
	const rowsOf = new Map<string, number[]>()
	for (const [i, row] of rows.entries()) {
		const matched = genesOf(row).filter(g => wanted.has(g))
		if (!matched.length) continue
		for (const gene of new Set(matched)) {
			const indexes = rowsOf.get(gene)
			if (indexes) indexes.push(found.length)
			else rowsOf.set(gene, [found.length])
		}
		found.push([row.promoter_id, points[i].pixel_x, points[i].pixel_y])
	}
	return { kind: 'genes', rows: found, genes: Object.fromEntries(rowsOf) }
}

function findById(rows: DiffMethEntry[], points: Point[], ids: string[]): DiffMethLookupResponse {
	if (!Array.isArray(ids)) throw new Error('lookup.ids is not an array')
	const wanted = new Set(ids)
	const found = rows.flatMap((row, i) => {
		if (!wanted.has(row.promoter_id)) return []
		const { pixel_x, pixel_y, significant } = points[i]
		return [{ ...row, pixel_x, pixel_y, significant }]
	})
	return { kind: 'rows', rows: found }
}

/** The genes of a row. gene_name is a label: a DMR over many genes ends in the number of those left out, as "A, B +3 more",
 * and then they are read from the genome */
function getGeneReader(genome: any): (row: DiffMethEntry) => string[] {
	let index: ReturnType<typeof buildGeneIndex> | undefined
	return row => {
		const label = row.gene_name || ''
		const listed = label.replace(/ \+\d+ more$/, '')
		if (listed != label) {
			if (index === undefined) index = buildGeneIndex(genome)
			if (index) return genesAt(index, row.chr, row.start, row.stop)
		}
		return listed
			.split(',')
			.map(g => g.trim())
			.filter(Boolean)
	}
}
