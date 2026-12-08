import { dofetch3 } from '#common/dofetch'

/** Open a genome browser with the dnameth track (./tk.ts): on a gene and its 5 kb flanks, with the gene's
 * expression in the track, or on a region, alone or with the expression of a gene: then with the gene in view too,
 * when it is near (regionWindow).
 *
 * groupTw: the groups of the track
 * dmrFile: the track file of a scan of those groups, for the track's DMR row
 * filter: the sample filter of the plot this is opened from, when that plot has its own */
export async function launchMethylationBrowser(
	app: any,
	at: { gene: string } | { chr: string; start: number; stop: number; gene?: string },
	groupTw?: any,
	dmrFile?: string,
	filter?: any
) {
	const gene = at.gene
	const region =
		'chr' in at
			? // a gene that cannot be looked up leaves the region on its own, as without a gene
			  regionWindow(at, gene ? await geneModel(app, gene).catch(() => undefined) : undefined)
			: geneWindow(await geneModel(app, at.gene))
	/* the dataset's mutation and junction tracks start off, so that the heatmap is next to the gene. Each is the
	dataset's own config with shown:false, and only when the dataset has it: the genome browser takes these keys
	whole, so a bare {shown:false} would drop the rest of the config, or add a tab for a track the dataset lacks */
	const queries = app.vocabApi.termdbConfig?.queries || {}
	const off: any = {}
	for (const k of ['snvindel', 'junction']) if (queries[k]) off[k] = { ...structuredClone(queries[k]), shown: false }
	app.dispatch({
		type: 'plot_create',
		config: {
			chartType: 'genomeBrowser',
			// genomic mode: the CpGs of interest are mostly outside the exons
			blockIsProteinMode: false,
			geneSearchResult: region,
			filter,
			...off,
			tracks: [{ type: 'dnameth', name: 'Methylation', gene, groupTw, dmrFile }]
		}
	})
}

/** the gene's default model */
async function geneModel(app: any, gene: string): Promise<Span> {
	const data = await dofetch3('genelookup', { body: { deep: 1, input: gene, genome: app.vocabApi.vocab.genome } })
	if (data.error) throw new Error(data.error)
	const gm = data.gmlst?.find((g: any) => g.isdefault) || data.gmlst?.[0]
	if (!gm) throw new Error(`Unknown gene: ${gene}`)
	return gm
}

type Span = { chr: string; start: number; stop: number }

/** a gene and its 5 kb flanks */
const geneWindow = (g: Span): Span => ({ chr: g.chr, start: Math.max(0, g.start - 5000), stop: g.stop + 5000 })

/** The most that a region and its gene may span to be shown together: wider, the heatmap's bins get too coarse to
 * show the region. Nearly every link is within it. ponytail: a fixed width; a second view for a far gene if needed */
export const maxRegionGeneSpan = 100_000

/** The window for a region: with its gene, when given, near and on the same chromosome, so that what the region is
 * linked to is in view, the gene's 5 kb flanks around both; otherwise the region with room on each side as wide as
 * the region itself */
export function regionWindow(r: Span, gene?: Span): Span {
	if (gene && gene.chr == r.chr) {
		const start = Math.min(r.start, gene.start)
		const stop = Math.max(r.stop, gene.stop)
		if (stop - start <= maxRegionGeneSpan) return geneWindow({ chr: r.chr, start, stop })
	}
	const pad = Math.max(5000, r.stop - r.start)
	return { chr: r.chr, start: Math.max(0, r.start - pad), stop: r.stop + pad }
}
