import type { RoutePayload, RouteApi } from '#types'
import type {
	CountsFilePreview,
	DEFullResponse,
	DEImage,
	DERequest,
	DETable,
	ExpressionInput,
	GeneDEEntry
} from '#types'
import { mayLog } from '#src/helpers.ts'
import serverconfig from '#src/serverconfig.js'
import { run_R } from '@sjcrh/proteinpaint-r'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import {
	formatElapsedTime,
	isTooSmallForWilcoxon,
	maxDESampleCutoff,
	sampleLimitAlert,
	stripAccessionVersion
} from '#shared'
import { cacheOrRecompute, readCached } from '#src/utils/cacheOrRecompute.ts'
import {
	getAvailableMemoryMB,
	runFitsInMemory,
	admitRun,
	MEMORY_REPORT_ONLY,
	type MemoryCost,
	type MemoryUnits
} from '#src/utils/memory.ts'
import { getH5samples, getH5shape } from '#src/utils/h5samples.ts'
import {
	buildGroupValues,
	droppedSamplesAlert,
	canonicalizeSamplelst,
	resolveDaContext,
	resolveGroups,
	withResolvedGroups,
	sampleFilterScope,
	type SampleGroups
} from '#src/utils/sampleGroups.ts'
import type { DeCacheResult } from './types.ts'
import { matchedSamplelst, matchConfounders, eligibleMethylationSamples } from '#src/utils/methylationMatrix.ts'
import { genomes } from '#src/initGenomesDs.js'
import { GENE_EXPRESSION, ISOFORM_EXPRESSION } from '#types'
import { isGeneRefChecked, isKnownGeneName } from '#src/geneRefValidation.ts'

// a module-local copy, since serverconfig.cachedir is deleted before the server starts listening
const cachedir = serverconfig.cachedir

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated; the route is only set up when at least one ds has one of the count sources supported by
	// resolveDE(): ds.queries.rnaseqGeneCount, ds.queries.isoformExpressionCount or ds.queries.singleCell.pseudobulk
	get init() {
		return hasDeDs(genomes) ? init : null
	},
	request: { typeId: 'DERequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'DEResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/DE',
	methods: {
		get: payload,
		post: payload
	}
}

export function hasDeDs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some(
			(ds: any) =>
				ds.queries?.rnaseqGeneCount || ds.queries?.isoformExpressionCount || ds.queries?.singleCell?.pseudobulk
		)
	)
}

/*
 * Cache flow (uniform across the four cacheOrRecompute consumers):
 *   init  →  xKeyInputs  →  getXCacheResult  →  cacheOrRecompute  →  runXFresh
 *
 *   DE:    init → loadDeForResponse → getDeCacheResult → runDeFresh
 *
 * Within this file the function order mirrors that flow:
 *   init → deKeyInputs → loadDeForResponse → getDeCacheResult → runDeFresh → helpers
 */

export function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		try {
			const q = req.query as DERequest

			// preAnalysis short-circuit: just sample counts, no cache touch.
			if ((q as any).preAnalysis) {
				const { ds, term_results, term_results2 } = await resolveDaContext(q, genomes)
				const { countsFile, allSampleSet, maxSamples, previewCountsFiles } = resolveDE(q, ds)
				const groups = await resolveSampleGroups(q, allSampleSet, ds, term_results, term_results2)
				const group1Name = q.samplelst.groups[0].name
				const group2Name = q.samplelst.groups[1].name
				const alerts = [...groups.alerts]
				/* the sample limit, as runDeFresh() enforces it. reported here too: the client hides the
				"Run" button whenever an alert is present, so the user learns the cohort is too big before
				submitting rather than after waiting on a failed request. */
				const limitAlert = deSampleLimitAlert(groups, ds, maxSamples)
				if (limitAlert) alerts.push(limitAlert)
				/* describe the counts files this run would use. skipped when an alert already stands,
				since the client hides the run button and the preview costs a live metadata query.
				a throw here is not a failed pre-analysis -- the counts are the answer, this is only
				provenance -- so it degrades to no countsFiles{} in the response. */
				let countsFiles: CountsFilePreview | undefined
				if (previewCountsFiles && !alerts.length) {
					try {
						countsFiles = await previewCountsFiles([...groups.group1names, ...groups.group2names], q)
					} catch (e: any) {
						mayLog('[DE] counts file preview failed:', e?.message || e)
					}
				}
				/* the methods that a run of these samples would be refused now for memory, for the client to gray
				out. A built counts file has no gene count until it is built, so a ds that builds one is left
				unchecked, as its run is. A failed read only leaves every method offered: the run checks again. */
				let lowMemoryMethods: string[] = []
				if (countsFile && !alerts.length) {
					try {
						const selected = [...groups.group1names, ...groups.group2names]
						lowMemoryMethods = deMethodsOverMemory(
							selected.length,
							(await getH5shape(countsFile, 'item'))[0],
							selectedColumnSpan([...allSampleSet], selected),
							await getAvailableMemoryMB()
						)
					} catch (e: any) {
						mayLog('[DE] pre-analysis memory check failed:', e?.message || e)
					}
				}
				// the alert is a sibling of data{}, not a key in it: data{} is keyed by group name, and a
				// group named 'alert' would otherwise be indistinguishable from this message
				res.send({
					data: {
						[group1Name]: groups.group1names.length,
						[group2Name]: groups.group2names.length
					},
					...(alerts.length ? { alert: alerts.join(' | ') } : {}),
					...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {}),
					...(countsFiles ? { countsFiles } : {}),
					...(lowMemoryMethods.length ? { lowMemoryMethods } : {})
				})
				return
			}

			const { result, cacheId, images } = await loadDeForResponse(q, genomes)

			const genome = genomes[q.genome]
			const output: DEFullResponse = {
				data: {
					...getDETable(result.geneRows, isIsoformDE(q)),
					...(isIsoformDE(q) ? {} : getUnknownGenes(result.geneRows, genome, genome?.datasets?.[q.dslabel])),
					cacheId
				},
				sample_size1: result.sample_size1,
				sample_size2: result.sample_size2,
				method: result.method
			}
			if (images.length) output.images = images
			if (result.bcv != null) output.bcv = result.bcv
			if (result.sampleAlert) output.sampleAlert = result.sampleAlert
			res.send(output)
		} catch (e: any) {
			res.status(e.status || 500).send({ status: 'error', error: e.message || e, code: e.code })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}

/** The subset of a DERequest that determines the cache identity. Passed
 * to cacheOrRecompute as the computeArgument. */
function deKeyInputs(req: DERequest) {
	return {
		genome: req.genome,
		dslabel: req.dslabel,
		samplelst: canonicalizeSamplelst(req.samplelst),
		min_count: req.min_count,
		min_total_count: req.min_total_count,
		cpm_cutoff: req.cpm_cutoff,
		method: req.method ?? null,
		/* The Wilcoxon run drops genes under the CPM cutoff, as the edgeR run does. A result cached before it did has
		another key; pickDeEngine runs Wilcoxon for every method but these two. */
		...(req.method == 'edgeR' || req.method == 'limma' ? {} : { cpmFilter: true }),
		// left out of a gene run's key, as JSON.stringify drops an undefined value, so its cached results stay valid
		termType: isIsoformDE(req) ? ISOFORM_EXPRESSION : undefined,
		pseudobulk: req.pseudobulk ?? null,
		tw: req.tw ?? null,
		tw2: req.tw2 ?? null,
		filter: (req as any).filter ?? null,
		filter0: (req as any).filter0 ?? null
	}
}

/** Wrap getDeCacheResult with the route-handler-only step of pulling the
 * embedded diagnostic PNGs out of the cache result for the response.
 *
 * gsea bypasses this layer — it calls `getDeCacheResult` directly because
 * it only needs gene_name + fold_change and would waste work shuttling
 * around image payloads it doesn't use. */
async function loadDeForResponse(
	req: DERequest,
	genomes: any
): Promise<{ result: DeCacheResult; cacheId: string; images: DEImage[] }> {
	const { result, cacheId } = await getDeCacheResult(req, genomes)
	const images: DEImage[] = []
	if (result.qlImage) images.push(result.qlImage)
	if (result.mdsImage) images.push(result.mdsImage)
	return { result, cacheId, images }
}

/** Single read-or-recompute entry point for the DE cache. Used both by
 * `loadDeForResponse` above and by genesetEnrichment.ts when it needs
 * to project gene_name + fold_change off a cached DE result. The
 * cacheOrRecompute pending map dedupes concurrent identical calls so
 * doubling up here is free on hits and produces one shared compute on
 * misses. */
export async function getDeCacheResult(
	req: DERequest,
	genomes: any
): Promise<{ result: DeCacheResult; cacheId: string }> {
	const key = await deCacheKey(req, genomes)
	req = key.req
	// ─── cache lookup or recompute ─── //
	const { result, cacheId } = await cacheOrRecompute<ReturnType<typeof deKeyInputs>, DeCacheResult>({
		computeArgument: key.computeArgument,
		cacheScope: key.cacheScope,
		cacheSubdir: 'de',
		computeFresh: async () => {
			const { ds, term_results, term_results2 } = await resolveDaContext(req, genomes)
			const { countsFile, allSampleSet, buildCountsFile, maxSamples } = resolveDE(req, ds)
			const result = await runDeFresh(
				req,
				countsFile,
				allSampleSet,
				ds,
				term_results,
				term_results2,
				buildCountsFile,
				maxSamples
			)
			if (isIsoformDE(req)) addIsoformGenes(result.geneRows, genomes[req.genome])
			return result
		}
	})
	return { result, cacheId }
}

/** The cached result of this DE run, or null when it has not run: it never runs it */
export async function readDeCacheResult(req: DERequest, genomes: any): Promise<DeCacheResult | null> {
	const { computeArgument, cacheScope } = await deCacheKey(req, genomes)
	return await readCached<ReturnType<typeof deKeyInputs>, DeCacheResult>({
		computeArgument,
		cacheScope,
		cacheSubdir: 'de'
	})
}

/** the request as the run takes it, and its cache key inputs, which one run and a look at its cache must share */
async function deCacheKey(req: DERequest, genomes: any) {
	const ds = genomes?.[req.genome]?.datasets?.[req.dslabel]
	// the cache key holds the samples of the groups, also for a group that is defined by a filter
	req = await withResolvedGroups(req, ds)
	/* a contrast that follows a methylation analysis keeps to the samples that have methylation data, and that have a
	value of each of its confounding factors (samplelst.matchConfounders): these only select samples, and are not the
	request's own tw and tw2 */
	if (ds && req.samplelst?.matchMethylation) {
		const samplelst = await matchedSamplelst(
			req.samplelst,
			eligibleMethylationSamples(ds, undefined),
			ds,
			req.__protected__,
			await matchConfounders(req, genomes)
		)
		req = { ...req, samplelst }
	}
	return { req, computeArgument: deKeyInputs(req), cacheScope: sampleFilterScope(req, ds) }
}

/** a counts file built on demand: its path, its samples in file order, and its gene count, without which the memory
 * check is skipped */
type BuiltCounts = { file: string; samples: string[]; genes?: number }

/* the pseudobulk branch below fills in only the first two, so the rest are optional. named
because the two returns have different shapes and the union would otherwise hide the
builder-only fields from callers */
type ResolvedDE = {
	countsFile?: string
	allSampleSet: Set<string>
	buildCountsFile?: (samples: string[], q: any) => Promise<BuiltCounts>
	previewCountsFiles?: (samples: string[], q: any) => Promise<CountsFilePreview>
	maxSamples?: number
}

/** the run tests transcripts, from ds.queries.isoformExpressionCount, rather than genes. Throws for a data type
 * that the route does not test */
export function isIsoformDE(req: DERequest): boolean {
	if (req.termType == undefined || req.termType == 'geneExpression') return false
	if (req.termType == ISOFORM_EXPRESSION) return true
	// a client error: 400, not a server fault
	throw Object.assign(new Error('invalid termType'), { status: 400 })
}

/** Names the gene of each row of an isoform run as row.gene, from the genome's gene annotation. The row keeps its
 * transcript id as gene_name, the item that the DE engines report. The id may carry a version suffix (.8), which the
 * annotation leaves out. A transcript that the annotation does not have gets no gene. */
export function addIsoformGenes(rows: GeneDEEntry[], genome: any) {
	const lookup = genome?.genedb?.getnamebyisoform
	if (!lookup) return
	for (const row of rows) {
		const gene = lookup.get(row.gene_name)?.name || lookup.get(stripAccessionVersion(row.gene_name))?.name
		if (gene) row.gene = gene
	}
}

/** The rows of a run by column, for the response */
export function getDETable(rows: GeneDEEntry[], isIsoform: boolean): Omit<DETable, 'cacheId'> {
	return {
		gene_name: rows.map(r => r.gene_name),
		...(isIsoform ? { gene: rows.map(r => r.gene ?? null) } : {}),
		fold_change: rows.map(r => r.fold_change),
		original_p_value: rows.map(r => r.original_p_value),
		adjusted_p_value: rows.map(r => r.adjusted_p_value ?? null)
	}
}

/** The rows of a gene run whose gene a gene expression term of a later request could not name, by index: one that
 * the genome's gene db does not have, such as a clone-based name (AC011767.1) of the counts file, which the server
 * refuses in a request (geneRefValidation.ts). Not in the cached result, so a cached run has them as well. */
export function getUnknownGenes(rows: GeneDEEntry[], genome: any, ds: any): Pick<DETable, 'unknownGenes'> {
	if (!isGeneRefChecked(genome, ds, GENE_EXPRESSION)) return {}
	const unknownGenes: number[] = []
	for (const [i, row] of rows.entries()) if (!isKnownGeneName(genome, row.gene_name)) unknownGenes.push(i)
	return unknownGenes.length ? { unknownGenes } : {}
}

export function resolveDE(req, ds): ResolvedDE {
	if (isIsoformDE(req)) {
		if (req.pseudobulk) throw 'pseudobulk is not supported for isoform expression'
		const c = ds.queries?.isoformExpressionCount
		if (!c?.file) throw 'no isoformExpressionCount for DE'
		return { countsFile: c.file, allSampleSet: c.allSampleSet, maxSamples: c.maxSamples }
	}
	if (req.pseudobulk) {
		const co =
			ds.queries?.singleCell?.pseudobulk?.[req.pseudobulk.assay]?.[req.pseudobulk.memberId]?.categories?.[
				req.pseudobulk.category
			]
		if (!co) throw 'pseudobulk category obj not found for DE'
		if (!co.totalFile) throw 'pseudobulk category obj totalFile not found'
		return { countsFile: co.totalFile, allSampleSet: co.totalSampleset } as ResolvedDE
	}
	const c = ds.queries?.rnaseqGeneCount
	if (!c) throw 'no rnaseqGeneCount for DE'
	// either a static counts file or a ds-supplied builder will do; gdc has only the latter
	if (!c.file && !c.buildCountsFile) throw 'rnaseqGeneCount has neither .file nor .buildCountsFile'
	// allSampleSet may be a getter on api-backed datasets, so read it here rather than earlier
	return {
		countsFile: c.file,
		allSampleSet: c.allSampleSet,
		buildCountsFile: c.buildCountsFile,
		previewCountsFiles: c.previewCountsFiles,
		maxSamples: c.maxSamples
	}
}

/** Run DE fresh and return the cache result; `cacheOrRecompute` persists
 * it. Mutates param.method to the canonical label ('edgeR' or 'wilcoxon')
 * so the response names the pipeline that actually ran — note this happens
 * after the R call, so it does not shape what R receives; `pickDeEngine`
 * decides that up front. For edgeR/limma, R hands the
 * diagnostic PNGs back inline (base64) in its stdout JSON, so no
 * intermediate files touch disk. */
async function runDeFresh(
	param: DERequest,
	countsFile: string | undefined,
	allSampleSet: Set<string>,
	ds: any,
	term_results: any,
	term_results2: any,
	buildCountsFile?: (samples: string[], q: any) => Promise<BuiltCounts>,
	maxSamples?: number
): Promise<DeCacheResult> {
	const groups = await resolveSampleGroups(param, allSampleSet, ds, term_results, term_results2)
	if (groups.alerts.length) throw new Error(groups.alerts.join(' | '))
	/* checked here and not only in preAnalysis: preAnalysis shapes what the client offers, while this is the gate that
	a direct request also passes through. Before a counts file is built, so a refused run downloads nothing. */
	const limitAlert = deSampleLimitAlert(groups, ds, maxSamples)
	if (limitAlert) throw new Error(limitAlert)

	let input_file = countsFile
	let built: BuiltCounts | undefined
	if (!input_file) {
		/* the ds has no static counts file and assembles one for exactly the samples being compared,
		so this has to run after resolveSampleGroups -- and after the alerts throw above, so a request
		that is about to fail doesn't first download hundreds of files.

		ponytail: no confounder support here. conf1/conf2 are index-aligned with the group name arrays,
		so they would need the same drop-filtering applied below; add a dropMissing() helper in
		sampleGroups.ts when a build-on-demand ds needs tw. */
		if (param.tw || param.tw2) throw new Error('confounding variables are not supported for this dataset')
		built = await buildCountsFile!([...groups.group1names, ...groups.group2names], param)
		input_file = built.file
		// edge_newh5.R fails hard when a requested case/control is absent from the h5 'samples', so
		// drop the samples whose counts file could not be fetched
		const have = new Set(built.samples)
		groups.group1names = groups.group1names.filter(n => have.has(n))
		groups.group2names = groups.group2names.filter(n => have.has(n))
		if (!groups.group1names.length || !groups.group2names.length)
			throw new Error('no gene count data available for one of the groups')
	}

	// must be decided before expression_input is built; see pickDeEngine
	const { engine, DE_method } = pickDeEngine(param.method, groups.group1names.length, groups.group2names.length)

	const expression_input = {
		case: groups.group2names.join(','),
		control: groups.group1names.join(','),
		data_type: 'do_DE',
		input_file,
		cachedir,
		DE_method,
		mds_cutoff: 10000,
		min_count: param.min_count,
		min_total_count: param.min_total_count,
		cpm_cutoff: param.cpm_cutoff
	} as ExpressionInput

	if (param.tw) {
		expression_input.conf1 = [...groups.conf1_group2, ...groups.conf1_group1]
		expression_input.conf1_mode = param.tw.q.mode
		if (new Set(expression_input.conf1).size === 1) throw new Error('Confounding variable 1 has only one value')
	}

	if (param.tw2) {
		expression_input.conf2 = [...groups.conf2_group2, ...groups.conf2_group1]
		expression_input.conf2_mode = param.tw2.q.mode
		if (new Set(expression_input.conf2).size === 1) throw new Error('Confounding variable 2 has only one value')
	}

	/* Refused before R or rust starts when the run would not fit in memory. Dropping genes or samples to make it fit
	would change the statistics, so the user is asked for a smaller cohort instead. A built file is in cachedir, which
	the h5dump tool does not read, so its builder reports the gene count; one that does not is left unchecked.
	ponytail: a built file is checked after it is built, so a refused run has already downloaded its counts files;
	check before building, with the gene axis, if that wasted download matters. */
	const genes = built ? built.genes : (await getH5samples(countsFile!, 'item')).length
	let releaseMemory = () => {}
	if (genes) {
		releaseMemory = admitDeRun({
			method: DE_method,
			n1: groups.group1names.length,
			n2: groups.group2names.length,
			genes,
			// a built file's samples are in file order, as are a static file's in allSampleSet, read at startup
			spanSamples: selectedColumnSpan(built ? built.samples : [...allSampleSet], [
				...groups.group1names,
				...groups.group2names
			]),
			availableMB: await getAvailableMemoryMB(),
			confounded: Boolean(param.tw || param.tw2)
		})
	}

	try {
		if (engine === 'edgeR') {
			const time1 = new Date().valueOf()
			const result = JSON.parse(await run_R('edge_newh5.R', JSON.stringify(expression_input)))
			mayLog('Time taken to run edgeR:', formatElapsedTime(Date.now() - time1))
			// edge_newh5.R reports per-stage elapsed seconds and R's heap MB (gc(), several times below the process's
			// real peak; the [memory] lines carry the estimate that admitted the run) in its JSON. Logged
			// unconditionally (not mayLog) because the point is diagnosing slow runs on deployed
			// servers, where debugmode is off. One line per DE run, and DE runs are rare. Absent from
			// the log means the result came from the de/ cache and the R script never ran.
			console.log(
				`[DE] ${groups.group1names.length}v${groups.group2names.length} samples, stages(s):`,
				JSON.stringify(result.timings),
				'rHeapMB:',
				JSON.stringify(result.memory_mb)
			)
			param.method = 'edgeR'

			const qlImage = deImageFromB64(result.ql_image_b64, 'ql_image')
			const mdsImage = deImageFromB64(result.mds_image_b64, 'mds_image')

			const cacheResult: DeCacheResult = {
				geneRows: result.gene_data,
				sample_size1: result.num_controls[0],
				sample_size2: result.num_cases[0],
				method: param.method,
				bcv: result.bcv && result.bcv[0] != null ? result.bcv[0] : undefined,
				...(qlImage ? { qlImage } : {}),
				...(mdsImage ? { mdsImage } : {}),
				...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {})
			}
			return cacheResult
		}

		const time1 = new Date().valueOf()
		const result: GeneDEEntry[] = JSON.parse(await run_rust('DEanalysis', JSON.stringify(expression_input)))
		mayLog('Time taken to run Wilcoxon DE pipeline:', formatElapsedTime(Date.now() - time1))
		param.method = 'wilcoxon'

		const cacheResult: DeCacheResult = {
			geneRows: result,
			sample_size1: groups.group1names.length,
			sample_size2: groups.group2names.length,
			method: param.method,
			...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {})
		}
		return cacheResult
	} finally {
		releaseMemory()
	}
}

// ─── helpers ─── //

/** The alert for groups over the sample limit of one DE run, or '': maxDESampleCutoff, or the ds's maxSamples when
 * that is lower */
export function deSampleLimitAlert(
	groups: { group1names: string[]; group2names: string[] },
	ds: any,
	maxSamples?: number
) {
	return sampleLimitAlert(
		groups.group1names.length + groups.group2names.length,
		ds.cohort?.termdb?.uiLabels?.samples || 'samples',
		Math.min(maxSamples || Infinity, maxDESampleCutoff)
	)
}

/** The most MB that one DE run may plan for, however much memory the host has: limma, the costliest engine, on the 500
 * samples that a DE run may compare (maxDESampleCutoff in #shared), on ASH's 17,928 genes (≈ 2150 MB). A file with more
 * genes allows fewer samples, e.g. ~158 for limma on ~59,400 genes. */
export const DE_MAX_MB = 2200

/** Peak memory of one DE run by engine, per cell of the samples x genes counts matrix it reads. Measured on ASH (17,928
 * genes, 102 to 4,438 samples, 2026-10-19) as the R or rust child's peak footprint plus the Node server's rise, and
 * set at or above every run. The real curves are not straight: edgeR levels off and limma keeps climbing, so a large
 * edgeR run is overestimated by up to ~3 GB. Only ASH was measured, so the cost per cell on another dataset is unverified.
 * Each has maxMB DE_MAX_MB. */
export const DE_MEMORY: Record<'edgeR' | 'limma' | 'wilcoxon', MemoryCost> = {
	edgeR: { baseMB: 950, perUnitMB: { cells: 1.8 / 17928 }, maxMB: DE_MAX_MB },
	limma: { baseMB: 1100, perUnitMB: { cells: 2.1 / 17928 }, maxMB: DE_MAX_MB },
	/* plus spanCells (genes x the columns from the first to the last selected sample) at 4 bytes each: DEanalysis.rs
	reads that whole span as f32 in one call, so 20 samples spread over 10,000 columns cost 10,000 columns. The runs
	above were measured as selected cells only, so this term only raises the estimate. */
	wilcoxon: { baseMB: 250, perUnitMB: { cells: 0.45 / 17928, spanCells: 4 / 1024 ** 2 }, maxMB: DE_MAX_MB }
}

/** Columns of the counts file from the first selected sample to the last, in file order, which DEanalysis.rs reads
 * in full; `fileSamples` is the file's 'samples' dataset in order */
export function selectedColumnSpan(fileSamples: string[], selected: string[]): number {
	const column = new Map(fileSamples.map((s, i) => [s, i]))
	let first = Infinity,
		last = -Infinity
	for (const s of selected) {
		const i = column.get(s)
		if (i === undefined) continue
		first = Math.min(first, i)
		last = Math.max(last, i)
	}
	return last >= first ? last - first + 1 : selected.length
}

/** The sizes of a DE run of `samples` samples and `genes` genes in the units of DE_MEMORY; `spanSamples` is from
 * selectedColumnSpan() */
function deMemoryUnits(samples: number, genes: number, spanSamples = 0): MemoryUnits {
	return { cells: samples * genes, spanCells: Math.max(samples, spanSamples) * genes }
}

/** The methods whose DE run of these sizes admitDeRun() would refuse now, beside the runs in progress; none in report
 * mode, which refuses nothing. For the pre-analysis, to gray those methods out before the user picks one. */
export function deMethodsOverMemory(
	samples: number,
	genes: number,
	spanSamples: number,
	availableMB: number,
	reportOnly = MEMORY_REPORT_ONLY
): string[] {
	if (reportOnly) return []
	const units = deMemoryUnits(samples, genes, spanSamples)
	return Object.keys(DE_MEMORY).filter(m => !runFitsInMemory(DE_MEMORY[m], units, availableMB))
}

/** Admits a DE run of n1 + n2 samples and `genes` genes (see admitRun): throws LOW_MEMORY when it does not fit beside
 * the runs in progress, or reserves its memory and returns the release, to call in a finally once the engine ends.
 * The refusal suggests wilcoxon too when this run is edgeR or limma without confounders (wilcoxon adjusts for none),
 * wilcoxon would fit, the groups are large enough that wilcoxon would not fall back to edgeR, and this server offers
 * it (features.runDE_methods lists the offered methods). */
export function admitDeRun(opts: {
	method: 'edgeR' | 'limma' | 'wilcoxon'
	n1: number
	n2: number
	genes: number
	/** the columns wilcoxon reads, from selectedColumnSpan(); n1 + n2 when the selected samples are adjacent */
	spanSamples?: number
	availableMB: number
	/** the run adjusts for a confounder (tw or tw2) */
	confounded?: boolean
	runDE_methods?: string[]
}): () => void {
	const { method, n1, n2, genes, availableMB, confounded } = opts
	const runDE_methods = 'runDE_methods' in opts ? opts.runDE_methods : serverconfig.features?.runDE_methods
	const units = deMemoryUnits(n1 + n2, genes, opts.spanSamples)
	return admitRun(`DE ${method}`, DE_MEMORY[method], units, availableMB, () => {
		const tryWilcoxon =
			method != 'wilcoxon' &&
			!confounded &&
			(!runDE_methods || runDE_methods.includes('Wilcoxon')) &&
			pickDeEngine('wilcoxon', n1, n2).engine == 'wilcoxon' &&
			runFitsInMemory(DE_MEMORY.wilcoxon, units, availableMB)
		return (
			`Server memory is too low to run this differential expression analysis on ${(
				n1 + n2
			).toLocaleString()} samples. ` +
			(tryWilcoxon
				? 'Select a smaller cohort, or use the Wilcoxon method, which needs less memory.'
				: 'Select a smaller cohort.')
		)
	})
}

/** Decide which pipeline runs, and the DE_method label handed to R.
 *
 * Below 8 samples per group, edgeR (parametric) is used even when wilcoxon was requested —
 * small groups don't have enough degrees of freedom for the non-parametric test.
 *
 * The two are returned together, and are resolved before expression_input is built, because
 * that object is serialized at the run_R call: a DE_method assigned afterwards never reaches
 * R. edge_newh5.R requires DE_method and rejects anything other than edgeR/limma, so a run
 * forced off wilcoxon by the rule above used to die inside R on the client's own word for it.
 * `method` is optional too, and JSON.stringify drops undefined keys rather than sending null,
 * which R reports as a missing argument. Sending the engine that actually runs avoids both.
 *
 * limma is an edgeR-branch method in its own right, so it is preserved rather than flattened
 * to 'edgeR'. The rust wilcoxon pipeline never reads DE_method, so labelling it costs nothing. */
export function pickDeEngine(
	method: string | undefined,
	group1Size: number,
	group2Size: number
): { engine: 'edgeR' | 'wilcoxon'; DE_method: 'edgeR' | 'limma' | 'wilcoxon' } {
	const small = isTooSmallForWilcoxon(group1Size, group2Size)
	const engine: 'edgeR' | 'wilcoxon' = small || method === 'edgeR' || method === 'limma' ? 'edgeR' : 'wilcoxon'
	return { engine, DE_method: engine === 'edgeR' && method === 'limma' ? 'limma' : engine }
}

/** Resolve the two sample groups + any confounder value arrays for DE.
 * Wraps the shared `buildGroupValues` with DE-specific dataset query
 * lookup and engineer-facing alert messages. */
export async function resolveSampleGroups(
	param: DERequest,
	allSampleSet: Set<string>,
	ds: any,
	term_results: any,
	term_results2: any
): Promise<SampleGroups> {
	if (param.samplelst?.groups?.length != 2) throw new Error('.samplelst.groups.length!=2')
	// a group may be defined by a filter
	const groups = await resolveGroups(param.samplelst.groups, param, ds)
	if (groups[0].values?.length < 1) throw new Error('samplelst.groups[0].values.length<1')
	if (groups[1].values?.length < 1) throw new Error('samplelst.groups[1].values.length<1')

	const g1 = await buildGroupValues(
		groups[0].values,
		allSampleSet,
		ds,
		param.tw,
		param.tw2,
		term_results,
		term_results2,
		param.__protected__
	)
	const g2 = await buildGroupValues(
		groups[1].values,
		allSampleSet,
		ds,
		param.tw,
		param.tw2,
		term_results,
		term_results2,
		param.__protected__
	)

	const alerts: string[] = []
	if (g1.names.length < 1) alerts.push('sample size of group1 < 1')
	if (g2.names.length < 1) alerts.push('sample size of group2 < 1')
	const commonnames = g1.names.filter(x => g2.names.includes(x))
	if (commonnames.length)
		alerts.push(
			`Common samples found between both groups: ${commonnames.length} sample${commonnames.length == 1 ? '' : 's'}`
		)

	// absent when no sample was dropped
	const sampleAlert = droppedSamplesAlert([g1.dropped, g2.dropped], ds)
	return {
		group1names: g1.names,
		group2names: g2.names,
		conf1_group1: g1.conf1,
		conf1_group2: g2.conf1,
		conf2_group1: g1.conf2,
		conf2_group2: g2.conf2,
		alerts,
		...(sampleAlert ? { sampleAlert } : {})
	}
}

/** Wrap a base64 PNG string from R into the `DEImage` shape the client
 * consumes. Returns null if R didn't emit the field (e.g. MDS was
 * skipped because the read counts matrix exceeded `mds_cutoff`). */
function deImageFromB64(b64: string | undefined, key: string): DEImage | null {
	if (!b64) return null
	const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
	const size = Math.floor((b64.length * 3) / 4) - padding
	return { src: `data:image/png;base64,${b64}`, size, key }
}
