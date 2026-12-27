import type { RoutePayload, RouteApi, DERequest, GeneDEEntry } from '#types'
import type { GeneIsoformDERequest, GeneIsoformDEResponse, GeneIsoformScatter, GeneIsoformShares } from '#types'
import { ISOFORM_EXPRESSION } from '#types'
import { stripAccessionVersion } from '#shared'
import { median } from 'd3'
import { genomes } from '#src/initGenomesDs.js'
import { getDeCacheResult, resolveDE, resolveSampleGroups } from '#src/routes/termdb.DE.ts'
import { queryHDF5 } from '#src/routes/termdb.cluster.ts'
import { resolveDaContext } from '#src/utils/sampleGroups.ts'

/* The fold change of each transcript against that of its gene, for the two groups of a differential expression run: a
transcript off the diagonal takes another share of its gene's expression in one group than in the other.

The fold changes are those of the gene and the isoform run of termdb/DE, both cached, so this only joins them. Each run
normalizes its own counts. The two agree where the gene counts are sums of the transcript counts: on MMRF, 100 against
200 samples, the 708 genes with one transcript had a median difference of 0.01 (1st to 99th percentile -0.07 to 0.04).
So the route is only for a dataset that declares it (isoformExpressionCount.sumsToGeneCounts). */

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, see termdb.DE.ts
	get init() {
		return hasGeneIsoformDs(genomes) ? init : null
	},
	request: { typeId: 'GeneIsoformDERequest' },
	response: { typeId: 'GeneIsoformDEResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/geneIsoformDE',
	methods: {
		get: payload,
		post: payload
	}
}

function hasGeneIsoformDs(genomes: any) {
	return Object.values(genomes).some((g: any) => Object.values(g.datasets || {}).some(offersGeneIsoform))
}

function offersGeneIsoform(ds: any): boolean {
	return !!ds?.queries?.isoformExpressionCount?.sumsToGeneCounts
}

function init({ genomes }) {
	return async (req, res): Promise<void> => {
		try {
			res.send(await getGeneIsoformDE(req.query as GeneIsoformDERequest, genomes))
		} catch (e: any) {
			res.status(e.status || 500).send({ error: e?.message || String(e) })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}

async function getGeneIsoformDE(q: GeneIsoformDERequest, genomes: any): Promise<GeneIsoformDEResponse> {
	const ds = genomes[q.genome]?.datasets?.[q.dslabel]
	if (!ds) throw badRequest('unknown genome or dataset')
	if (!offersGeneIsoform(ds)) throw badRequest('This dataset has no gene counts that are sums of its isoform counts.')
	switch (q.view) {
		case 'scatter':
			return await getScatter(getRun(q), genomes)
		case 'gene':
			return await getShares(getRun(q), q.gene, genomes)
		default:
			throw badRequest('invalid view')
	}
}

/** the request as termdb/DE takes it for a gene run, without the properties that only this route has */
function getRun(q: GeneIsoformDERequest): DERequest {
	const { genome, dslabel, samplelst, min_count, min_total_count, cpm_cutoff, method, tw, tw2, __protected__ } = q
	const { filter, filter0 } = q as any
	const run = { kind: 'DE', genome, dslabel, samplelst, min_count, min_total_count, cpm_cutoff, method, tw, tw2 }
	return { ...run, filter, filter0, __protected__ } as unknown as DERequest
}

async function getScatter(run: DERequest, genomes: any): Promise<GeneIsoformScatter> {
	/* One after the other: each is admitted for memory with the reservation of the other released (admitRun refuses
	rather than waits). Isoforms first, as the run of more rows, which is refused at fewer samples. Each gets its own
	copy, since a run writes the method that it used to its request. */
	const isoform = (await getDeCacheResult({ ...run, termType: ISOFORM_EXPRESSION }, genomes)).result
	const gene = (await getDeCacheResult({ ...run }, genomes)).result
	const joined = joinRows(gene.geneRows, isoform.geneRows)
	if (!joined.isoforms.length) throw new Error('No isoform was tested together with its gene.')
	return {
		view: 'scatter',
		...joined,
		sampleSize1: isoform.sample_size1,
		sampleSize2: isoform.sample_size2,
		method: isoform.method,
		...(isoform.sampleAlert ? { sampleAlert: isoform.sampleAlert } : {})
	}
}

/** Each transcript of an isoform run with its gene of the gene run. A transcript whose gene is not in the gene run, or
 * which the annotation gives no gene, is in withoutGene. */
export function joinRows(geneRows: GeneDEEntry[], isoformRows: GeneDEEntry[]) {
	const byName = new Map(geneRows.map(r => [r.gene_name, r]))
	const out = {
		isoforms: [] as string[],
		genes: [] as string[],
		geneFc: [] as number[],
		geneQ: [] as number[],
		isoformFc: [] as number[],
		isoformQ: [] as number[],
		withoutGene: {
			isoforms: [] as string[],
			genes: [] as (string | null)[],
			isoformFc: [] as number[],
			isoformQ: [] as number[]
		}
	}
	for (const r of isoformRows) {
		// it has no value to show
		if (!Number.isFinite(r.fold_change)) continue
		const g = r.gene ? byName.get(r.gene) : undefined
		const isPlotted = g && Number.isFinite(g.fold_change)
		const to = isPlotted ? out : out.withoutGene
		to.isoforms.push(r.gene_name)
		to.isoformFc.push(r.fold_change)
		// every engine gives one; without it a change is not called significant
		to.isoformQ.push(r.adjusted_p_value ?? 1)
		if (!isPlotted) {
			out.withoutGene.genes.push(r.gene ?? null)
			continue
		}
		out.genes.push(g.gene_name)
		out.geneFc.push(g.fold_change)
		out.geneQ.push(g.adjusted_p_value ?? 1)
	}
	return out
}

/* The median expression of each transcript, and its share in the expression of its gene, in the samples that the run compared. From the isoform
expression, such as TPM, and not the counts: a long transcript has more reads than a short one at the same number of
molecules. Also of the transcripts that the run left out for low counts, so that the shares add up to 1. */
async function getShares(run: DERequest, gene: string, genomes: any): Promise<GeneIsoformShares> {
	if (typeof gene != 'string' || !gene) throw badRequest('invalid gene')
	const { ds, term_results, term_results2 } = await resolveDaContext(run, genomes)
	const q = ds.queries.isoformExpression
	if (!q?.file || !q.availableItems) throw badRequest('This dataset has no isoform expression file.')
	const ids = isoformsOfGene(q, genomes[run.genome]).get(gene)
	if (!ids) throw badRequest('This gene has no isoform in the isoform expression of the dataset.')

	const { allSampleSet } = resolveDE({ ...run, termType: ISOFORM_EXPRESSION }, ds)
	const groups = await resolveSampleGroups(run, allSampleSet, ds, term_results, term_results2)
	const { query_output } = JSON.parse(await queryHDF5(q.file, ids))
	const values = new Map<string, { [sample: string]: number }>(ids.map(id => [id, query_output?.[id]?.samples || {}]))
	return { view: 'gene', gene, isoforms: computeShares(values, groups.group1names, groups.group2names) }
}

/** The shares and medians of each group. values: of each transcript of one gene, its expression by sample name. Highest
 * share in either group first */
export function computeShares(
	values: Map<string, { [sample: string]: number }>,
	group1: string[],
	group2: string[]
): GeneIsoformShares['isoforms'] {
	const [share1, share2] = [group1, group2].map(names => {
		const sums = new Map<string, number>()
		for (const [id, bySample] of values) {
			let sum = 0
			for (const n of names) if (Number.isFinite(bySample[n])) sum += bySample[n]
			sums.set(id, sum)
		}
		// each transcript is summed over the same samples, so shares of the sums are shares of the means
		const total = [...sums.values()].reduce((a, b) => a + b, 0)
		return (id: string) => (total > 0 ? sums.get(id)! / total : null)
	})
	const medianOf = (id: string, names: string[]) => median(names, n => values.get(id)![n]) ?? null
	const top = r => Math.max(r.share1 ?? 0, r.share2 ?? 0)
	return [...values.keys()]
		.map(isoform => ({
			isoform,
			share1: share1(isoform),
			share2: share2(isoform),
			median1: medianOf(isoform, group1),
			median2: medianOf(isoform, group2)
		}))
		.sort((a, b) => top(b) - top(a))
}

/* The transcripts of each gene in the isoform expression file of a dataset, by the genome's annotation, which is also
what names the gene of a row of the isoform run (addIsoformGenes in termdb.DE.ts). Made once per dataset. */
const isoformsOfGeneCache = new WeakMap<object, Map<string, string[]>>()
function isoformsOfGene(q: { availableItems: string[] }, genome: any): Map<string, string[]> {
	let byGene = isoformsOfGeneCache.get(q)
	if (byGene) return byGene
	byGene = new Map()
	const lookup = genome.genedb.getnamebyisoform
	for (const id of q.availableItems) {
		const gene = lookup.get(id)?.name || lookup.get(stripAccessionVersion(id))?.name
		if (!gene) continue
		const ids = byGene.get(gene)
		if (ids) ids.push(id)
		else byGene.set(gene, [id])
	}
	isoformsOfGeneCache.set(q, byGene)
	return byGene
}

/** a client error: 400, not a server fault */
function badRequest(message: string) {
	return Object.assign(new Error(message), { status: 400 })
}
