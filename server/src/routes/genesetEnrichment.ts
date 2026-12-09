import type { RoutePayload, RouteApi } from '#types'
import type { DERequest, DiffMethRequest, GenesetEnrichmentRequest, GenesetEnrichmentResponse } from '#types'
import fs from 'fs'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { run_python } from '@sjcrh/proteinpaint-python'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import { mayLog } from '#src/helpers.ts'
import { formatElapsedTime } from '#shared'
import { getDeCacheResult } from './termdb.DE.ts'
import { getDmCacheResult } from '#src/diffMeth/dmCache.ts'
import { scanChromosomes } from '#src/diffMeth/dmrScan.ts'
import { getGeneBodyDeltas } from './termdb.geneBodyMeth.ts'
import { DMR_SCAN_ELEMENT_TYPE, CUSTOM_GENESET_GROUP } from '#types'
import { subsetGeneScores } from './termdb.methylationLinks.ts'
import { cacheOrRecompute } from '#src/utils/cacheOrRecompute.ts'
import {
	validGeneSetGroup,
	validCustomGeneSets,
	validMsigdbRelease,
	validNumPermutations
} from '#src/utils/genesetGroups.ts'
import { get_ds_tdb } from '#src/termdb.js'
import type { GseaCacheResult } from './types.ts'

// a module-local copy, since serverconfig.cachedir is deleted before the server starts listening
const cachedir = serverconfig.cachedir

const payload: RoutePayload = {
	init,
	request: { typeId: 'GenesetEnrichmentRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'GenesetEnrichmentResponse' }
}

export const api: RouteApi = {
	endpoint: 'genesetEnrichment',
	methods: {
		get: payload,
		post: payload
	}
}

/*
 * Cache flow (uniform across the four cacheOrRecompute consumers):
 *   init  →  xKeyInputs  →  getXCacheResult  →  cacheOrRecompute  →  runXFresh

 *   GSEA:  init → run_genesetEnrichment_analysis →               
 *          { computeGseaInitial | computeGseaImage } → getGseaCacheResult →
 *          runGseaPythonForTable
 *
 * Within this file the function order mirrors that flow:
 *   init → run_genesetEnrichment_analysis → gseaKeyInputs →
 *   getGseaCacheResult → computeGseaInitial → computeGseaImage →
 *   runGseaPythonForTable → runGseaPythonForImage → helpers
 */

export function init({ genomes }) {
	return async (req, res): Promise<void> => {
		try {
			const q: GenesetEnrichmentRequest = req.query
			// TODO: should separate the processing based on if q.geneset_name exists,
			// so that each of the separate function can have definite signature types
			// instead of trying to generalize the same function to do different things
			const results = await run_genesetEnrichment_analysis(q, genomes)
			if (!q.geneset_name) {
				// Initial table request: computeGseaInitial returns the table
				// either fresh or from the JSON cache (no Python on hit). The
				// pickle rides inside the cache result and gets handed back
				// to Python on subsequent detail-image requests.
				if (typeof results != 'object') throw new Error('gsea result is not object')
				res.send(results as GenesetEnrichmentResponse)
				return
			}
			// req.query.geneset_name is present, this will cause the geneset image to be generated.
			// Python receives the cached pickle inline (pickle_b64) and renders
			// the per-geneset plot (gsea_plot_{random_num}.png) without rerunning
			// the gsea computation.
			//
			// gsea.py emits `{error}` (a structured object) when blitzgsea fails
			// on degenerate input — forward that to the client instead of
			// throwing the unhelpful "gsea result is not string".
			if (typeof results === 'object' && (results as any).error) {
				res.send({ status: 'error', error: (results as any).error })
				return
			}
			if (typeof results != 'string') throw new Error('gsea result is not string')
			res.sendFile(results, (err: any) => {
				fs.unlink(results, () => {})
				if (err) {
					res.status(404).send('Image not found')
				}
			})
		} catch (e: any) {
			res.status(e.status || 500).send({ status: 'error', error: e.message || e, code: e.code })
			if (e.stack) console.log(e.stack)
		}
	}
}

async function run_genesetEnrichment_analysis(
	q: GenesetEnrichmentRequest,
	genomes: any
): Promise<GenesetEnrichmentResponse | string | { error: string }> {
	if (!genomes[q.genome].termdbs) throw new Error('termdb database is not available for ' + q.genome)

	if (q.fetchDE) {
		// Client requested the ranked DE list only (used by the cerno detail plot).
		const { genes, fold_change } = await resolveGseaGenesAndFoldChange({ q, genomes })
		return { data: { genes, fold_change } } as unknown as GenesetEnrichmentResponse
	}

	if (q.geneSetGroup === CUSTOM_GENESET_GROUP) {
		// the request's own gene sets, in place of a group of the gene set db: cerno reads the db only
		if (q.method != 'blitzgsea') throw new Error('custom gene sets are tested with blitzgsea only')
		q.customGeneSets = validCustomGeneSets(q.customGeneSets)
	} else {
		// the geneSetGroup value is passed to gsea.py and cerno, which query the msigdb db with it
		validGeneSetGroup(genomes[q.genome], q.geneSetGroup, q.method == 'blitzgsea')
	}
	validMsigdbRelease(genomes[q.genome], q.msigdbRelease)

	if (q.method == 'blitzgsea') {
		// the permutation count sets the blitzgsea compute time
		q.num_permutations = validNumPermutations(q.num_permutations)
		// Initial table requests cache the result as JSON so cache hits skip
		// Python startup entirely. Detail-image requests (geneset_name set)
		// always invoke Python — image generation is per-geneset and not
		// cached on disk.
		if (q.geneset_name) return await computeGseaImage({ q, genomes })
		return await computeGseaInitial({ q, genomes })
	}

	if (q.method == 'cerno') {
		const { genes, fold_change } = await resolveGseaGenesAndFoldChange({ q, genomes })
		const genesetenrichment_input: any = {
			genes,
			fold_change,
			db: genomes[q.genome].termdbs.msigdb.cohort.db.connection.name,
			geneset_group: q.geneSetGroup,
			genedb: path.join(serverconfig.tpmasterdir, genomes[q.genome].genedb.dbfile),
			filter_non_coding_genes: q.filter_non_coding_genes
		}
		const time1 = new Date().valueOf()
		const gsea_output = JSON.parse(await run_rust('cerno', JSON.stringify(genesetenrichment_input)))
		mayLog('Time taken to run CERNO:', formatElapsedTime(Date.now() - time1))
		return gsea_output as GenesetEnrichmentResponse
	}

	throw new Error('Unknown method:' + q.method)
}

/** Inputs that uniquely determine the GSEA enrichment table + pickle.
 * Passed to cacheOrRecompute as the computeArgument. `geneset_name` is
 * deliberately excluded — it picks which row to render as a detail
 * plot, not the underlying enrichment, so initial-table and
 * detail-image requests share one cached result and one pickle. */
export function gseaKeyInputs(q: GenesetEnrichmentRequest, genes: string[], fold_change: number[], genomes: any) {
	return {
		v: GSEA_CACHE_VERSION,
		genes,
		fold_change,
		/* the gene set db file, so a result computed on one MSigDB release is not served after the genome
		switches to another; the same geneSetGroup holds different gene sets in each release */
		msigdb: genomes[q.genome].termdbs.msigdb.cohort.db.file,
		geneSetGroup: q.geneSetGroup,
		num_permutations: q.num_permutations,
		filter_non_coding_genes: q.filter_non_coding_genes,
		/* A scan's gene-body ranking drops sets above this size from the library BEFORE blitzgsea
		fits its null, which is unstable above it on that ranking. Filtering the finished table
		afterwards, as the client default did, left the fit itself unchanged. Only present for a scan,
		so every other caller's cache key is unchanged. */
		...((q.daRequest as Partial<DiffMethRequest> | undefined)?.element_type === DMR_SCAN_ELEMENT_TYPE
			? { max_geneset_size: SCAN_MAX_GENESET_SIZE }
			: {}),
		// the request's own gene sets are what is tested; only present with them, as above
		...(q.geneSetGroup === CUSTOM_GENESET_GROUP ? { customGeneSets: q.customGeneSets } : {})
	}
}

/** Bump when python/src/gsea.py gives a different table for the same inputs, so that a table cached
 * before the change is not served. 2: the null parameters are smoothed without robust iterations. */
const GSEA_CACHE_VERSION = 2

/** Largest gene set a DMR scan's gene-body ranking is fitted against. */
const SCAN_MAX_GENESET_SIZE = 500

/** Single read-or-recompute entry point for the GSEA cache. Both the
 * initial-table path and the detail-image path go through here so they
 * share one cache result (and the pickle inside it). */
async function getGseaCacheResult({
	q,
	genomes
}: {
	q: GenesetEnrichmentRequest
	genomes: any
}): Promise<{ result: GseaCacheResult; cacheId: string }> {
	const { genes, fold_change } = await resolveGseaGenesAndFoldChange({ q, genomes })
	const cacheArg = gseaKeyInputs(q, genes, fold_change, genomes)

	// ─── cache lookup or recompute ─── //
	const { result, cacheId } = await cacheOrRecompute<typeof cacheArg, GseaCacheResult>({
		computeArgument: cacheArg,
		cacheSubdir: 'gsea',
		computeFresh: async () => {
			const { table, pickleB64 } = await runGseaPythonForTable({ q, genomes, cacheArg })
			const cacheResult: GseaCacheResult = { table, pickleB64 }
			return cacheResult
		}
	})
	return { result, cacheId }
}

/** Initial GSEA request (no `geneset_name`): returns the cached or
 * freshly-computed enrichment table. */
async function computeGseaInitial({
	q,
	genomes
}: {
	q: GenesetEnrichmentRequest
	genomes: any
}): Promise<GenesetEnrichmentResponse> {
	const { result } = await getGseaCacheResult({ q, genomes })
	// blitzgsea leaves out a set with under 5 of the ranked genes: say so, when that is all that was asked for
	if (q.geneSetGroup === CUSTOM_GENESET_GROUP && !Object.keys((result.table as any).data || {}).length) {
		throw new Error('No custom gene set has 5 or more of the ranked genes, the fewest that a set is tested with.')
	}
	return result.table
}

/** In-flight detail-image requests keyed by cacheId + geneset_name. The
 * image itself is per-geneset and ephemeral (sent + deleted), so it
 * isn't cached on disk — but concurrent callers asking for the same
 * detail plot on the same cache result should still dedup to one Python run. */
const pendingImageRequests = new Map<string, Promise<string>>()

/** Detail-image GSEA request (`geneset_name` set): pulls the pickled
 * gsea result out of the cache result and hands it to Python to render
 * the per-geneset running-sum plot. Returns the image file path on success
 * or an `{ error }` object when gsea.py emits a structured failure. */
async function computeGseaImage({
	q,
	genomes
}: {
	q: GenesetEnrichmentRequest
	genomes: any
}): Promise<string | { error: string }> {
	const { result, cacheId } = await getGseaCacheResult({ q, genomes })

	const dedupKey = `${cacheId}:${q.geneset_name}`
	const inFlight = pendingImageRequests.get(dedupKey)
	if (inFlight) return inFlight

	const work: Promise<string | { error: string }> = runGseaPythonForImage({
		q,
		genomes,
		pickleB64: result.pickleB64
	}).finally(() => pendingImageRequests.delete(dedupKey))
	// Coerce: pendingImageRequests stores Promise<string> for happy-path dedup.
	// Errors propagate via the same promise; the caller-facing return type
	// widens to include the `{ error }` object that runGseaPythonForImage
	// may surface.
	pendingImageRequests.set(dedupKey, work as Promise<string>)
	return work
}

async function runGseaPythonForTable({
	q,
	genomes,
	cacheArg
}: {
	q: GenesetEnrichmentRequest
	genomes: any
	cacheArg: ReturnType<typeof gseaKeyInputs>
}): Promise<{ table: GenesetEnrichmentResponse; pickleB64: string }> {
	const pyInput = buildPyInput({ ...q, geneset_name: undefined } as GenesetEnrichmentRequest, genomes, cacheArg)
	const time1 = new Date().valueOf()
	const gsea_output: string = await run_python('gsea.py', '/' + JSON.stringify(pyInput))
	mayLog('Time taken to run blitzgsea:', formatElapsedTime(Date.now() - time1))

	for (const line of gsea_output.split('\n')) {
		if (line.startsWith('result: ')) {
			const parsed = JSON.parse(line.replace('result: ', ''))
			// gsea.py reports failures (e.g., degenerate input) on the same
			// `result:` channel as success. Throw rather than return so
			// cacheOrRecompute won't write the error into the cache and
			// serve it as a fake "cache hit" on every subsequent request.
			if (parsed?.error) throw new Error(parsed.error)
			const { pickle_b64, ...table } = parsed
			if (!pickle_b64) throw new Error('gsea.py result missing pickle_b64')
			return { table: table as GenesetEnrichmentResponse, pickleB64: pickle_b64 }
		}
		mayLog(line)
	}
	throw new Error('gsea.py did not emit a result line on the initial path')
}

async function runGseaPythonForImage({
	q,
	genomes,
	pickleB64
}: {
	q: GenesetEnrichmentRequest
	genomes: any
	pickleB64: string
}): Promise<string | { error: string }> {
	// The image path doesn't recompute gsea — only blitz.plot.running_sum
	// needs the signature/library/filter inputs. Resolve genes+fold_change
	// here (the cache result doesn't store them) and reuse buildPyInput.
	const { genes, fold_change } = await resolveGseaGenesAndFoldChange({ q, genomes })
	const cacheArg = gseaKeyInputs(q, genes, fold_change, genomes)
	const pyInput = buildPyInput(q, genomes, cacheArg, pickleB64)
	const time1 = new Date().valueOf()
	const gsea_output: string = await run_python('gsea.py', '/' + JSON.stringify(pyInput))
	mayLog('Time taken to render gsea image:', formatElapsedTime(Date.now() - time1))

	for (const line of gsea_output.split('\n')) {
		if (line.startsWith('image: ')) {
			const parsed = JSON.parse(line.replace('image: ', ''))
			return path.join(cachedir, 'gsea', parsed.image_file)
		}
		// gsea.py emits failures on the `result:` channel even from the
		// detail-image path — forward those structurally so the route can
		// surface a clean error response (matches the prior behavior).
		if (line.startsWith('result: ')) {
			const parsed = JSON.parse(line.replace('result: ', ''))
			if (parsed?.error) return { error: parsed.error }
		}
		mayLog(line)
	}
	throw new Error('gsea.py did not emit an image line on the detail path')
}

// ─── helpers ─── //

/** Build the input object for gsea.py. The pickle (when relevant) rides
 * inline via `pickle_b64`; gsea.py owns no on-disk artifact anymore. */
function buildPyInput(
	q: GenesetEnrichmentRequest,
	genomes: any,
	cacheArg: ReturnType<typeof gseaKeyInputs>,
	pickleB64?: string
) {
	return {
		genes: cacheArg.genes,
		fold_change: cacheArg.fold_change,
		db: genomes[q.genome].termdbs.msigdb.cohort.db.connection.name,
		geneset_group: cacheArg.geneSetGroup,
		genedb: path.join(serverconfig.tpmasterdir, genomes[q.genome].genedb.dbfile),
		filter_non_coding_genes: cacheArg.filter_non_coding_genes,
		cachedir: path.join(cachedir, 'gsea'),
		geneset_name: q.geneset_name,
		num_permutations: cacheArg.num_permutations,
		...(cacheArg.max_geneset_size ? { max_geneset_size: cacheArg.max_geneset_size } : {}),
		...(cacheArg.customGeneSets ? { custom_genesets: cacheArg.customGeneSets } : {}),
		...(pickleB64 ? { pickle_b64: pickleB64 } : {})
	}
}

/* One value per gene from a differential methylation result, which has one row per tested element
and so repeats a gene once for each of its promoters: the mean fold change of the gene's rows.

The rows cannot be ranked as they are. blitzgsea sorts the list by fold change and keeps the first
row of a repeated name, which is the gene's HIGHEST row, so a gene with more promoters ranks higher
whatever the data, and gene sets of multi-promoter genes come out enriched: with every name ranked,
a contrast of two random halves of one group gave 2,847 of 7,647 GO sets at FDR < 0.05, against none
with the mean. Keeping a gene's most significant row instead is biased the same way (723 sets on that
contrast). A row naming several genes counts toward each.

This removes that bias and no more. With only coding genes ranked, blitzgsea's count on that contrast
still depends on its random seed, with the mean as without it (0 to 568 sets over six seeds, against
74 to 526 without), so one run there is not evidence either way. */
export function meanFoldChangeByGene(rows: { gene_name: string; fold_change: number }[]): {
	genes: string[]
	fold_change: number[]
} {
	const sums = new Map<string, { sum: number; n: number }>()
	for (const r of rows) {
		if (typeof r.gene_name != 'string' || !Number.isFinite(r.fold_change)) continue
		for (const name of r.gene_name.split(',')) {
			const gene = name.trim()
			if (!gene) continue
			const s = sums.get(gene)
			if (s) {
				s.sum += r.fold_change
				s.n++
			} else sums.set(gene, { sum: r.fold_change, n: 1 })
		}
	}
	const genes = [...sums.keys()]
	return { genes, fold_change: genes.map(g => sums.get(g)!.sum / sums.get(g)!.n) }
}

/** Resolve the `genes` + `fold_change` inputs that every GSEA path needs.
 * Shared between `computeGSEA` (blitzgsea), the cerno branch, and the
 * `fetchDE` short-circuit — a single source of truth for "where do the
 * arrays come from" so the cacheId/daRequest contract is enforced in one
 * place. */
async function resolveGseaGenesAndFoldChange({
	q,
	genomes
}: {
	q: GenesetEnrichmentRequest
	genomes: any
}): Promise<{ genes: string[]; fold_change: number[] }> {
	if (q.cacheId) {
		// A cacheId without daRequest is malformed — without the DA/DM
		// snapshot there's no way to verify the id or recompute on a cache
		// miss. The 'daCacheMissing' literal matches the client's sayerror
		// regex so stale sessions still get the reopen-the-volcano message.
		if (!q.daRequest) throw new Error('daCacheMissing')
		// Discriminate on the explicit `kind` tag carried by the request
		// types. `daRequest` is typed Partial<DERequest>|Partial<DiffMethRequest>,
		// so `kind` may be absent (legacy snapshots, malformed external
		// callers); validate up-front rather than silently falling through to
		// one branch and producing a confusing cacheId-mismatch error.
		// For DM, multiple promoters can map to the same gene_name, so the
		// rows are reduced to one value per gene (meanFoldChangeByGene).
		const kind = q.daRequest.kind
		if (kind !== 'DE' && kind !== 'DM') throw new Error('daRequest.kind must be "DE" or "DM"')
		// the daRequest, with the q.__protected__ of this request for resolving its sample groups
		const daRequest = { ...q.daRequest, __protected__: q.__protected__ }
		if (kind === 'DE') {
			const { result, cacheId } = await getDeCacheResult(daRequest as DERequest, genomes)
			if (cacheId !== q.cacheId) throw new Error('cacheId does not match daRequest')
			return {
				genes: result.geneRows.map(g => g.gene_name),
				fold_change: result.geneRows.map(g => g.fold_change)
			}
		}
		const dm = daRequest as DiffMethRequest
		const { result, cacheId } = await getDmCacheResult(dm, genomes)
		if (cacheId !== q.cacheId) throw new Error('cacheId does not match daRequest')
		/* A scan's rows are DMRs, not genes: many per gene, none for half of them, and more for long
		genes, so ranking them cannot mean anything gene-set-wise. Rank every gene by the mean
		delta-beta over its body instead -- one signed number per gene, genome-wide, length-free.
		Negative means the body lost methylation in the case group. Same groups as the scan. */
		if (dm.element_type === DMR_SCAN_ELEMENT_TYPE) {
			const groups = dm.samplelst.groups
			const deltas = await getGeneBodyDeltas(
				{
					genome: dm.genome,
					dslabel: dm.dslabel,
					// a group that lists no samples is defined by a filter, and is resolved there
					group1: groups[0].values ?? groups[0],
					group2: groups[1].values ?? groups[1],
					filter0: (dm as any).filter0,
					__protected__: dm.__protected__,
					/* The chromosomes the scan itself ran on. Without this the ranking covered the
					whole genome while the volcano showed one chromosome, and on a sex-imbalanced
					cohort chrX dominated a ranking the header called the scan's own. It also keeps
					chrM out, which has no CpG shard and would fall back to a whole element-matrix
					fit to describe 13 mitochondrial genes. */
					chromosomes: scanChromosomes(dm, genomes[dm.genome])
				},
				genomes
			)
			const genes = Object.keys(deltas)
			return { genes, fold_change: genes.map(g => deltas[g]) }
		}
		return meanFoldChangeByGene(result.promoterRows)
	}
	// the genes that a scan for methylation-expression links ranks, in the cohort of the request's filter
	if (q.linkScan) {
		if (!q.dslabel) throw new Error('linkScan requires dslabel')
		const { filter, filter0, layer } = q.linkScan
		return await subsetGeneScores(
			{ genome: q.genome, dslabel: q.dslabel, filter, filter0, layer, __protected__: q.__protected__ },
			genomes
		)
	}
	// Inline path (legacy single-cell). Reject early so we don't pass
	// undefined down to Python/Rust.
	if (q.dapParams) {
		const genome = genomes[q.genome]
		if (!genome) throw new Error('invalid genome')
		const [ds] = get_ds_tdb(genome, q)
		const { organism, assay, cohort } = q.dapParams
		const cohortConfig = ds.queries?.proteome?.organisms?.[organism]?.assays?.[assay]?.cohorts?.[cohort]
		if (!cohortConfig?.DAPfile) throw new Error('DAP file not configured for this cohort')
		const filePath = path.join(serverconfig.tpmasterdir, cohortConfig.DAPfile)
		const content = await fs.promises.readFile(filePath, 'utf8')
		const lines = content.trim().split('\n')
		const genes: string[] = []
		const fold_change: number[] = []
		for (let i = 1; i < lines.length; i++) {
			const parts = lines[i].split('\t')
			if (parts.length < 4) continue
			const fc = Number(parts[2])
			if (!Number.isFinite(fc)) continue
			genes.push(parts[1])
			fold_change.push(fc)
		}
		return { genes, fold_change }
	}
	if (!q.genes || !q.fold_change) throw new Error('requires genes and fold_change when cacheId is absent')
	return { genes: q.genes, fold_change: q.fold_change }
}
