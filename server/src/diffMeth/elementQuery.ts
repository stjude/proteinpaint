/*
Reads the ds.queries.dnaMethylation config: whether a dataset has methylation data, and which element matrix a
differential methylation request refers to.
*/

/* used by the methylation routes (termdb.diffMeth, termdb.dmr*, termdb.geneBodyMeth, termdb.methylation*) to decide
if they are set up */
export function hasDnaMethylationDs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some((ds: any) => ds.queries?.dnaMethylation)
	)
}

/** Resolve which element matrix a request refers to.
 *
 * Single point of truth for the promoter/elements config shapes, used by the cache key,
 * the fresh run, and the sample-group resolver. They MUST agree: if the key and the run
 * disagree about which matrix was used, the cache silently serves the wrong element type's
 * results, which no error surfaces.
 *
 * Absent element_type means 'promoter'. A dataset with only the legacy `promoter` key
 * behaves exactly as before, and its cache entries stay valid because 'promoter' is also
 * what the key defaults to.
 */
export function resolveElementQuery(ds: any, elementType: string | undefined): { key: string; q: any } {
	const key = elementType ?? 'promoter'
	const dm = ds?.queries?.dnaMethylation
	if (!dm) throw new Error('This dataset does not have methylation data configured.')

	const q = dm.elements?.[key] ?? (key === 'promoter' ? dm.promoter : undefined)
	if (!q) {
		const available = [
			...Object.keys(dm.elements ?? {}),
			...(dm.promoter && !dm.elements?.promoter ? ['promoter'] : [])
		]
		throw new Error(
			available.length
				? `Unknown element type '${key}'. This dataset offers: ${available.join(', ')}.`
				: 'This dataset does not have element-level methylation data configured.'
		)
	}
	if (!q.file) throw new Error(`Methylation matrix file is not configured for element type '${key}'.`)
	return { key, q }
}

/** The element types this dataset can serve, with display labels, for a client picker. */
export function listElementTypes(ds: any): { key: string; label: string }[] {
	const dm = ds?.queries?.dnaMethylation
	if (!dm) return []
	const out: { key: string; label: string }[] = []
	for (const [key, e] of Object.entries<any>(dm.elements ?? {})) {
		if (e?.file) out.push({ key, label: e.label || key })
	}
	if (dm.promoter?.file && !dm.elements?.promoter) {
		out.unshift({ key: 'promoter', label: dm.promoter.label || 'Promoters' })
	}
	return out
}
