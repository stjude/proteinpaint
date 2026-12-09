import type { GRIN2Request, GRIN2Response } from '#types'
import serverconfig from '../serverconfig.js'
import path from 'path'
import fs from 'fs'
import crypto from 'crypto'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import { renderManhattan, renderManhattanPoints } from '../renderManhattan.ts'
import { mayLog } from '../helpers.ts'
import { get_samples } from '../termdb.sql.js'
import { dtsnvindel, dtcnv, dtfusionrna, dtsv, dtitd, dt2lesion, optionToDt, formatElapsedTime } from '#shared'
import { cacheOrRecompute, cacheFilePath, generateHash } from '../utils/cacheOrRecompute.ts'
import { mapConcurrent } from '../utils/concurrencyLimiter.ts'
import {
	getAvailableMemoryMB,
	estimatePeakMB,
	largestSizeThatFits,
	reserveMemoryMB,
	logMemoryAdmission,
	lowMemoryError,
	MEMORY_REPORT_ONLY,
	RUN_MEMORY_FRACTION,
	type MemoryCost
} from '../utils/memory.ts'
import { processSampleMlst, buildLesionTypeMap } from './lesions.ts'
import type { CnvType, Grin2CacheResult, Grin2Processing, Lesion } from './types.ts'
import { resolveSampleMapping } from '../termdb.matrix.js'
import { samplesOfRequest, canonicalizeSamplelst } from '../utils/sampleGroups.ts'
import { resolveComparison, groupSubjects, comparisonPoints } from './groups.ts'
/* Re-exported because the GRIN2 unit spec and callers import it from here. The definition moved to
utils/regionMask.ts once DMR analysis needed the same selector -- one copy, two consumers. */
export { resolveExcludeBeds } from '../utils/regionMask.ts'
import { resolveExcludeBeds } from '../utils/regionMask.ts'

// Constants for memory-aware lesion cap calculations
// Peak memory of a run (the Node server's rise plus the grin2 binary, at the same moment) was measured on 22 ASH and
// AML runs of 162 to 3,738,033 lesions and 16 to 5,735 samples, listed in utils/test/memoryCosts.unit.spec.ts. They fit
// 82 MB + 0.37 MB per 1,000 lesions (R2 0.99). These values are at or above every run, by 45 MB or more. Node holds
// most of the peak (its lesion array, the input string, and the plot; the binary peaks at ~200 MB on all of ASH), and
// its share varies by up to ~250 MB between identical large runs, so the slope keeps 280 MB or more of room above 3M.
export const GRIN2_MEMORY: MemoryCost = { baseMB: 170, perUnitMB: { lesions: 0.00045 } }
const MIN_LESIONS = 50000 // smallest run worth doing; when memory cannot fit this many, the run is refused
/* Hard ceiling on the memory one run plans for, whatever the config or free memory: 2 GB ≈ 4,173,333 lesions. Computed
from the cost alone, not with largestSizeThatFits(), which applies the configured maxMB: a low maxMB would lower this
ceiling, and so the cap of a report-mode run, which the budget must not affect. */
export const CEILING_LESIONS = Math.floor((2048 - GRIN2_MEMORY.baseMB) / GRIN2_MEMORY.perUnitMB.lesions)
const LOW_MEMORY_MESSAGE =
	'Server memory is too low to run GRIN2 on this cohort right now. Try again later or select a smaller cohort.'
// Maximum total number of lesions to process to avoid overwhelming the production server
const MAX_LESIONS = Math.min(serverconfig.features.grin2maxLesions || 250000, CEILING_LESIONS)
if (serverconfig.features.grin2maxLesions > CEILING_LESIONS)
	console.warn(
		`[GRIN2] grin2maxLesions is above the ${CEILING_LESIONS.toLocaleString()} ceiling, so the ceiling is used`
	)

/**
 * General GRIN2 analysis route
 * Processes user-provided snvindel, CNV, fusion, and sv filters and performs GRIN2 analysis
 *
 * Data Flow:
 * 1. Extract samples via the cohort filter
 * 2. Process and validate file paths for the JSON files:
 *    - Each sample has a JSON file containing mutation data (mlst array)
 *    - Each file is processed to extract lesions in the format:
 *      [ID, chrom, loc.start, loc.end, lsn.type]
 *        - ID: Unique sample ID
 *        - chrom: Chromosome name (e.g., "chr1")
 *        - loc.start: Start position of the lesion
 *        - loc.end: End position of the lesion
 *        - lsn.type: Type of lesion ("mutation", "gain", "loss", "fusion", "sv"). A comprehensive set of lesion types can be found in dt2lesion
 * 3. Read and filter file contents based on snvindelOptions, cnvOptions, fusionOptions, and svOptions:
 *    - SNV/indel: Filter by consequence types and an optional MAF filter. The MAF filter is the refined
 *      replacement for the original minTotalDepth/minAltAlleleCount cutoffs (it covers total depth and
 *      alt-allele count), so those original request fields are superseded and have been removed.
 *    - CNV: Filter by max segment length, then classify each segment as gain/loss according to how the
 *      dataset quantifies cnv values (ds.queries.cnv.type, defaulting to 'log2ratio'):
 *        - 'log2ratio'/'segmean': numeric value, diploid baseline 0 (gain >= gainThreshold, loss <= lossThreshold)
 *        - 'copyNumber': numeric absolute copy number, diploid baseline 2 (e.g. loss <= 1, gain >= 3, neutral = 2)
 *        - 'category': qualitative call carried in the segment's class; thresholds ignored. Gain-like classes
 *          (CNV_amp/CNV_amplification) => gain, loss-like (CNV_loss/CNV_homozygous_deletion) => loss, and
 *          cnvOptions.cnvCategories (UI checkboxes) restricts which classes are included.
 *      See filterAndConvertCnv() and the CnvType type in ./types.ts
 *    - Fusion: No filtering applied; each breakpoint (chrA, and chrB when present) becomes a lesion.
 *    - SV: No filtering applied; same breakpoint-to-lesion conversion as fusion.
 *    - Hypermutator: To be implemented at later date
 * 4. Convert filtered data to lesion format and apply overall lesion cap
 * 5. Pass lesion data and maxGenesToShow to the grin2 Rust binary for GRIN2 statistical analysis, then draw the plot with renderManhattan() at the device pixel ratio, width, and height
 * 6. Return Manhattan plot from renderManhattan() as base64 string, top gene table, timing information, statistically significant results that are displayed as an interactive svg, and cache file name for future use
 */

/*
 * Cache flow (uniform across cacheOrRecompute consumers):
 *   init  →  xKeyInputs  →  getXCacheResult  →  cacheOrRecompute  →  runXFresh
 *   GRIN2 follows this with renderManhattan plot step.
 *
 * Within this file the function order mirrors that flow:
 *   init → runGrin2 → grin2KeyInputs → getGrin2CacheResult →
 *   runGrin2Fresh → helpers
 */

export function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		// __abortSignal is set by maySetAbortCtrl() middleware in app.middlewares.js
		const signal: AbortSignal | undefined = req.query.__abortSignal

		try {
			const request = req.query as GRIN2Request

			// Get genome and dataset from request parameters
			const g = genomes[request.genome]
			if (!g) throw new Error('genome missing')

			const ds = g.datasets?.[request.dslabel]
			if (!ds) throw new Error('ds missing')

			if (typeof ds.queries?.singleSampleMutation?.get != 'function')
				throw new Error('singleSampleMutation query missing from dataset')

			const result = await runGrin2(g, ds, request, signal)
			res.json(result)
		} catch (e: any) {
			if (signal?.aborted && res.destroyed) {
				// Client disconnected, no point sending a response
				mayLog('[GRIN2] Analysis aborted due to client disconnect')
				return
			}
			// The signal can also be aborted while the client is still connected: xfetch() aborts the request
			// signal when any upstream (e.g. GDC) request fails. That is a real error, so fall through and
			// report it instead of hiding it behind a "client disconnect" message.

			console.error('[GRIN2] Error stack:', e?.stack || e) // upstream (xfetch) errors can be plain strings

			const errorResponse: GRIN2Response = {
				status: 'error',
				error: e.message || String(e),
				code: e.code
			}

			res.status(e.status || 500).send(errorResponse)
		}
	}
}

async function runGrin2(g: any, ds: any, request: GRIN2Request, signal?: AbortSignal): Promise<GRIN2Response> {
	// Build the chromosome list once. It depends only on the genome reference,
	// not the request, so it's safe to compute outside the cache (and
	// renderManhattan needs it on every request).
	const chromosomelist: { [key: string]: number } = {}
	for (const c in g.majorchr) {
		chromosomelist[c] = g.majorchr[c]
	}

	// the client's "download all genes": the table of every gene of the displayed run, and no plot
	if (request.exportFullTable) return await exportFullTable(request, g, ds, chromosomelist, signal)

	const cached = await getGrin2CacheResult(request, g, ds, chromosomelist, signal)
	const { result: cacheResult, freshCompute, cohortTime, processingTime, grin2AnalysisTime } = cached
	const { resultData, processing } = cacheResult

	// Step 5: Render Manhattan PNG. Always re-rendered because rendering
	// depends on view params (width, height, etc.) that aren't in the cache key.
	// `geneHits` is read straight from the cached statistics result rather than
	// re-parsed from the cache JSON file.
	const manhattanPlotStart = Date.now()
	const geneHits = resultData?.geneHits ?? []
	const qValueThreshold = request.qValueThreshold ?? 0.05
	const plot = {
		chrSizes: chromosomelist,
		plotWidth: request.width!,
		plotHeight: request.height!,
		devicePixelRatio: request.devicePixelRatio ?? 1,
		pngDotRadius: request.pngDotRadius ?? 2,
		maxCappedPoints: request.maxCappedPoints,
		hardCap: request.hardCap,
		binSize: request.binSize
	}
	/* A comparison of two groups is drawn by the difference between them in the subjects with a lesion, which is
	bounded and mostly above or mostly below zero: the whole range, each side as far as its farthest dot */
	const manhattanPlotData = resultData?.groupComparison
		? await renderManhattanPoints({
				...plot,
				points: comparisonPoints(geneHits, resultData.groupComparison.sizes, qValueThreshold, request.lesionTypeColors),
				interactive: p => p.significant,
				signed: true,
				symmetric: false,
				capping: false
		  })
		: await renderManhattan({ ...plot, geneHits, qValueThreshold, lesionTypeColors: request.lesionTypeColors })
	const manhattanPlotTime = Date.now() - manhattanPlotStart
	mayLog(`[GRIN2] Manhattan plot generation took ${formatElapsedTime(manhattanPlotTime)}`)

	// Validate render output
	if (!manhattanPlotData?.png) {
		throw new Error('Invalid manhattan render output: missing PNG data')
	}

	const totalTime = cohortTime + processingTime + grin2AnalysisTime + manhattanPlotTime

	// compact stat-row helpers: fracOfTotal formats "N / totalSamples"; optRow yields one row only when
	// count > 0 (spread into the summary); note appends a cap/coverage "Note" row.
	const total = processing.totalSamples!
	const fracOfTotal = (n?: number) => `${(n ?? 0).toLocaleString()} / ${total.toLocaleString()}`
	const optRow = (count: number | undefined, label: string): string[][] => (count ? [[label, fracOfTotal(count)]] : [])
	const capWarningRows: string[][] = []
	const note = (msg: string) => capWarningRows.push(['Note', msg])

	// Build lesion type display rows
	const lesionTypeRows: string[][] = []
	const typeLabels: Record<string, string> = {}
	Object.values(dt2lesion).forEach(config => {
		config.lesionTypes.forEach(lt => {
			typeLabels[lt.lesionType] = lt.name
		})
	})
	if (processing.lesionCounts?.byType) {
		for (const [type, data] of Object.entries(processing.lesionCounts.byType)) {
			const { count, samples } = data as { count: number; samples: number }
			lesionTypeRows.push([typeLabels[type] || type, `${count.toLocaleString()} (${samples.toLocaleString()} samples)`])
		}
	}

	const comparisonRows = getComparisonRows(resultData?.groupComparison, processing.comparison, typeLabels)

	// Build region-mask report rows (artifact-region exclude mask). Only shown
	// when the mask actually ran (resultData.maskReport is non-null).
	const maskReport = resultData?.maskReport
	const maskRows: string[][] = []
	if (maskReport) {
		const examples: string[] = maskReport.dropped_examples || []
		const examplesStr = examples.length > 0 ? examples.join(', ') : 'none'
		maskRows.push(
			['Genes In', Number(maskReport.genes_in ?? 0).toLocaleString()],
			['Genes Excluded', Number(maskReport.genes_dropped ?? 0).toLocaleString()],
			['Examples', examplesStr],
			['Genome Fraction Masked', `${((maskReport.genome_fraction_masked ?? 0) * 100).toFixed(2)}%`],
			['Overlap Threshold', `${maskReport.overlap_frac ?? 0.5}`]
		)
	}

	// Build cap warning if applicable
	const cap = processing.lesionCap?.toLocaleString()
	const expectedToProcess = processing.totalSamples! - processing.failedSamples!
	const droppedLesions = processing.totalLesions! - processing.processedLesions!
	const wasWere = droppedLesions == 1 ? 'was' : 'were'
	if (processing.processedSamples! < expectedToProcess) {
		// a lower bound: totalLesions counts only the samples that were read, not the ones skipped after the cap
		note(
			`Lesion cap of ${cap} was reached before all samples could be processed. ` +
				`Analysis ran on ${processing.processedSamples!.toLocaleString()} of ${expectedToProcess.toLocaleString()} samples` +
				(droppedLesions > 0
					? `, and at least ${droppedLesions.toLocaleString()} lesion${
							droppedLesions == 1 ? '' : 's'
					  } ${wasWere} not used.`
					: '.')
		)
	} else {
		// Every sample was read, but the cap was reached on the last one merged, which was cut short. The count is
		// exact here: a sample that came after the cap would be unprocessed, which the branch above handles.
		if (droppedLesions > 0) {
			note(
				`Lesion cap of ${cap} was reached on the last sample processed, so ${droppedLesions.toLocaleString()} ` +
					`of its lesions ${wasWere} not used. Analysis ran on all ${expectedToProcess.toLocaleString()} samples.`
			)
		}
		// The batched SNV/indel fetch hit the cap and skipped some samples' mutations, but the per-sample
		// loop still processed every sample — so the check above won't catch it. Warn the same way.
		if (processing.ssmCapReached) {
			note(
				`Lesion cap of ${cap} was reached while loading mutations. SNV/indel data was not loaded for ` +
					`${(processing.ssmSamplesDropped ?? 0).toLocaleString()} of ${expectedToProcess.toLocaleString()} samples.`
			)
		}
	}
	// The batched CNV fetch has its own cap (independent of ssm's), so warn separately when it truncated.
	if (processing.cnvCapReached) {
		note(
			`Lesion cap of ${cap} was reached while loading CNV segments. CNV data was not loaded for ` +
				`${(processing.cnvSamplesDropped ?? 0).toLocaleString()} of ${expectedToProcess.toLocaleString()} samples.`
		)
	}
	// Explain a cap note above when the cap was below the configured one because memory was low
	if (capWarningRows.length && processing.lesionCap! < processing.lesionCapConfigured!) {
		note(
			`The lesion cap was lowered from ${processing.lesionCapConfigured!.toLocaleString()} to ${cap} because ` +
				`server memory was low. Try again later or select a smaller cohort to analyze all samples.`
		)
	}

	// Coverage note: samples that contributed no open-access SNV/indel lesions, broken down by reason so the
	// user can see why. Independent of the lesion cap above — both can apply — so it's its own note.
	if (processing.ssmSamplesNoOpenAccess || processing.unmatchedSamples) {
		const reasons: string[] = []
		if (processing.ssmSamplesControlledAccess)
			reasons.push(
				`${processing.ssmSamplesControlledAccess.toLocaleString()} are in controlled-access GDC projects ` +
					`(their mutation data requires a logged-in GDC session with the appropriate authorization)`
			)
		if (processing.ssmSamplesNoMutations)
			reasons.push(`${processing.ssmSamplesNoMutations.toLocaleString()} are open-access but had no SNV/indel mutation`)
		if (processing.unmatchedSamples)
			reasons.push(`${processing.unmatchedSamples.toLocaleString()} could not be matched to a GDC case`)
		const affected = (processing.ssmSamplesNoOpenAccess ?? 0) + (processing.unmatchedSamples ?? 0)
		note(
			`${affected.toLocaleString()} of ${total.toLocaleString()} samples contributed no SNV/indel lesions: ${reasons.join(
				'; '
			)}.`
		)
	}

	// Coverage note: samples dropped from a data type by the hypermutator cutoff (too many raw records for
	// that dt). Per-dt, so a sample can appear under both counts; each is shown with its cutoff.
	if (processing.ssmSamplesHypermutated || processing.cnvSamplesHypermutated) {
		const parts: string[] = []
		if (processing.ssmSamplesHypermutated)
			parts.push(
				`${processing.ssmSamplesHypermutated.toLocaleString()} exceeded the SNV/indel cutoff (${request.snvindelOptions?.hyperMutator?.toLocaleString()})`
			)
		if (processing.cnvSamplesHypermutated)
			parts.push(
				`${processing.cnvSamplesHypermutated.toLocaleString()} exceeded the CNV cutoff (${request.cnvOptions?.hyperMutator?.toLocaleString()})`
			)
		note(`Hypermutated samples excluded from a data type: ${parts.join('; ')}.`)
	}

	const response: GRIN2Response = {
		status: 'success',
		fromCache: !freshCompute,
		// names this run's table of every gene, for the export; none when results are not kept on disk
		fullTableId: serverconfig.features?.disableFileCache ? undefined : cacheResult.fullTableId ?? cached.cacheId,
		pngImg: manhattanPlotData.png,
		plotData: manhattanPlotData.plot_data as any,
		topGeneTable: resultData.topGeneTable,
		stats: {
			lst: [
				{
					name: 'Summary',
					rows: [
						['Total Genes', resultData.totalGenes.toLocaleString()],
						['Total Samples', processing.totalSamples!.toLocaleString()],
						['Processed Samples', processing.processedSamples!.toLocaleString()],
						// unique samples that actually had >=1 qualifying lesion — distinct from the cohort size
						// above, so users don't misread "Processed Samples" as "samples with mutations"
						[
							'Samples with data',
							`${(processing.samplesWithData ?? 0).toLocaleString()} / ${processing.processedSamples!.toLocaleString()}`
						],
						// coverage rows, each shown only when non-zero (batched GDC path): controlled-access (data
						// exists but isn't open) vs genuinely no mutation; queried samples with no cnv segment; and
						// samples that matched no GDC case at all — surfaced so the cohort tallies reconcile.
						...optRow(processing.ssmSamplesControlledAccess, 'Samples in controlled-access projects'),
						...optRow(processing.ssmSamplesNoMutations, 'Open-access samples without mutations'),
						...optRow(processing.cnvSamplesNoData, 'Samples without CNV data'),
						...optRow(processing.unmatchedSamples, 'Unmatched samples (no GDC case)'),
						['Unprocessed Samples', (processing.unprocessedSamples ?? 0).toLocaleString()],
						['Failed Samples', processing.failedSamples!.toLocaleString()],
						['Total Lesions', processing.totalLesions!.toLocaleString()],
						['Processed Lesions', processing.processedLesions!.toLocaleString()]
					]
				},
				...(comparisonRows.length > 0 ? [{ name: 'Group Comparison', rows: comparisonRows }] : []),
				{
					name: 'Lesion Counts',
					rows: lesionTypeRows
				},
				...(maskRows.length > 0 ? [{ name: 'Excluded Genes (region mask)', rows: maskRows }] : []),
				{
					name: 'Memory Usage',
					rows: [['Peak', `${resultData.memory?.peak} MB`]]
				},
				{
					name: 'Timing',
					rows: [
						// Sample retrieval is the cohort fetch before processing. For API-backed datasets (GDC)
						// it's a network round-trip; for sqlite it's a fast local query (sub-second).
						['Sample retrieval', freshCompute ? formatElapsedTime(cohortTime) : 'cached'],
						['Processing', freshCompute ? formatElapsedTime(processingTime) : 'cached'],
						['GRIN2', freshCompute ? formatElapsedTime(grin2AnalysisTime) : 'cached'],
						['Plotting', formatElapsedTime(manhattanPlotTime)],
						['Total', formatElapsedTime(totalTime)],
						...capWarningRows
					]
				}
			]
		}
	}

	return response
}

/** The rows of the summary for a comparison of two groups: which group is which, and per lesion type the subjects
 * compared, how many lesions they have, and the genes tested. fromBinary: groupComparison of the grin2 binary. */
export function getComparisonRows(
	fromBinary: { names: [string, string]; testable: Record<string, number> } | undefined,
	comparison: Grin2Processing['comparison'],
	typeLabels: Record<string, string>
): string[][] {
	if (!fromBinary || !comparison) return []
	const [reference, cas] = fromBinary.names
	const both = (v: [number, number], digits = 0) =>
		`${reference}: ${v[0].toLocaleString(undefined, { maximumFractionDigits: digits })}, ` +
		`${cas}: ${v[1].toLocaleString(undefined, { maximumFractionDigits: digits })}`
	const rows: string[][] = [
		['Reference group', reference],
		['Case group', cas],
		['Positive log2 odds ratio', `More frequent in ${cas}`]
	]
	for (const [type, sizes] of Object.entries(comparison.sizes)) {
		const label = typeLabels[type] || type
		rows.push([`${label}: subjects compared`, both(sizes)])
		// these count as without a lesion; all or most of a group here means its data is missing, not that it has none
		if (comparison.noData[type].some(n => n > 0))
			rows.push([`${label}: of them, without a data file`, both(comparison.noData[type])])
		rows.push(
			// a difference in the number of lesions between the groups shows up as a difference at many genes
			[`${label}: mean lesions per subject`, both(comparison.lesionsPerSubject[type], 1)],
			[`${label}: genes tested`, (fromBinary.testable[type] ?? 0).toLocaleString()]
		)
	}
	rows.push([
		'Note',
		'A gene is tested, and has a Q-value, when its subjects with a lesion are enough to give P < 0.05. ' +
			'A subject is a patient: the samples of one patient count once.'
	])
	if (comparison.inBothGroups)
		rows.push([
			'Note',
			`${comparison.inBothGroups.toLocaleString()} patient${
				comparison.inBothGroups == 1 ? ' has' : 's have'
			} samples in both groups and ${comparison.inBothGroups == 1 ? 'is' : 'are'} left out.`
		])
	if (comparison.undeclared.length)
		rows.push([
			'Note',
			`The dataset does not tell which samples were assayed for ${comparison.undeclared
				.map(dt => dt2lesion[dt]?.uilabel || `data type ${dt}`)
				.join(', ')}: every subject whose data was read is counted as one that could have such a lesion.`
		])
	return rows
}

/** Data-determining inputs for the GRIN2 cache key. Passed to
 * cacheOrRecompute as the computeArgument. View/render params (width,
 * height, devicePixelRatio, pngDotRadius, lesionTypeColors,
 * qValueThreshold, logCutoff, maxCappedPoints, hardCap, binSize) are
 * deliberately excluded — they only affect the renderManhattan
 * output, not the underlying statistics. Changing only a render
 * param should still hit the cache; changing a data filter
 * should miss. */
export function grin2KeyInputs(req: GRIN2Request) {
	return {
		// bump when the statistics change their results, so that cached results of the old ones are not reused;
		// 2 = the Rust grin2 binary, which reports tiny p-values and changed the constellation test;
		// 3 = exact subject counts in the top-gene table;
		// 4 = the table of every gene is written beside the cached result (see grin2FullTablePath)
		statsVersion: 4,
		genome: req.genome,
		dslabel: req.dslabel,
		filter: req.filter ?? null,
		filter0: req.filter0 ?? null,
		snvindelOptions: req.snvindelOptions ?? null,
		cnvOptions: req.cnvOptions ?? null,
		fusionOptions: req.fusionOptions ?? null,
		svOptions: req.svOptions ?? null,
		itdOptions: req.itdOptions ?? null,
		excludeOptions: normalizeExcludeOptions(req.excludeOptions),
		maxGenesToShow: req.maxGenesToShow ?? null,
		// only of a comparison of two groups, so that the key of a run without groups is what it was
		...(req.groups ? { groups: canonicalizeSamplelst({ groups: req.groups }).groups } : {})
	}
}

/** Normalize excludeOptions so the cache key and the statistics input always agree and never carry a
 * non-finite overlapFrac. A NaN (e.g. from an empty client input) would be serialized by
 * JSON.stringify to null, which the grin2 binary reads as unset and replaces with 0.5, while the
 * cache key would still differ from a request that sends 0.5. Clamp to a finite
 * value in [0, 1] (default 0.5). Returns null when no excludeOptions are provided. */
export function normalizeExcludeOptions(opts: GRIN2Request['excludeOptions']): {
	blacklists?: string[]
	overlapFrac: number
} | null {
	if (!opts) return null
	const frac = Number(opts.overlapFrac)
	return {
		blacklists: Array.isArray(opts.blacklists) ? opts.blacklists : undefined,
		overlapFrac: Number.isFinite(frac) ? Math.min(Math.max(frac, 0), 1) : 0.5
	}
}

/** Single read-or-recompute entry point for the GRIN2 cache. The plot
 * step lives in `runGrin2` (always rerun because it depends on
 * view params not in the cache key) — this wrapper only owns the
 * statistical step. Returns the cache result plus the telemetry
 * fields the route handler uses to label `fromCache` and the
 * processing/GRIN2 timing rows. */
async function getGrin2CacheResult(
	request: GRIN2Request,
	g: any,
	ds: any,
	chromosomelist: { [key: string]: number },
	signal?: AbortSignal
): Promise<{
	result: Grin2CacheResult
	cacheId: string
	cacheFile: string
	freshCompute: boolean
	cohortTime: number
	processingTime: number
	grin2AnalysisTime: number
}> {
	// Track per-phase timing. On a cache hit these stay 0; on a fresh
	// run they're populated inside the computeFresh closure.
	// `freshCompute` flips to true iff computeFresh ran — used by the
	// route handler to label the retrieval/processing/GRIN2 timing rows as
	// "cached" on cache hits.
	let cohortTime = 0
	let processingTime = 0
	let grin2AnalysisTime = 0
	let freshCompute = false

	// ─── cache lookup or recompute ─── //
	const {
		result,
		cacheId,
		cacheFilePath: cacheFile
	} = await cacheOrRecompute<ReturnType<typeof grin2KeyInputs>, Grin2CacheResult>({
		computeArgument: grin2KeyInputs(request),
		cacheSubdir: 'grin2',
		// a run that hit a cap lowered for low memory is not the full result, so a later request with more memory
		// recomputes it rather than reading it from the cache
		shouldPersist: r => !isReducedRun(r.processing),
		computeFresh: async ({ cacheId }) => {
			freshCompute = true
			const out = await runGrin2Fresh(request, g, ds, chromosomelist, cacheId, signal)
			cohortTime = out.cohortTime
			processingTime = out.processingTime
			grin2AnalysisTime = out.grin2AnalysisTime
			return out.cacheResult
		}
	})

	return { result, cacheId, cacheFile, freshCompute, cohortTime, processingTime, grin2AnalysisTime }
}

/** Compute GRIN2 fresh: pull samples, build lesions, run the grin2 binary.
 * `cacheOrRecompute` persists the returned cacheResult. Returns telemetry
 * alongside the result so `getGrin2CacheResult` can surface it to the
 * route handler. */
async function runGrin2Fresh(
	request: GRIN2Request,
	g: any,
	ds: any,
	chromosomelist: { [key: string]: number },
	cacheId: string,
	signal?: AbortSignal
): Promise<{
	cacheResult: Grin2CacheResult
	cohortTime: number
	processingTime: number
	grin2AnalysisTime: number
}> {
	// QUICKFIX
	// assuming genomic data in mds3 tk is at sample-level, so setting
	// sampleMapping=parentToChildren to allow parent-level term data to be mapped
	// onto tk data (e.g. parent-level terms in variant2sample query or in tk filter)
	resolveSampleMapping(Object.assign(request, { sampleMapping: 'parentToChildren' }), ds)

	const startTime = Date.now()

	// Acquire the cohort's samples, then convert their per-sample mutation data to lesions. Per-sample mlst
	// comes from the general data getter ds.queries.singleSampleMutation.get() inside processSampleData.
	let samples = await getCohortSamples(request, ds, signal)
	// a comparison of two groups reads the samples of the groups only
	const comparison = request.groups ? await resolveComparison(request, ds, samples) : undefined
	if (comparison) samples = comparison.samples

	const cohortTime = Date.now() - startTime
	mayLog(`[GRIN2] Retrieved ${samples.length.toLocaleString()} samples in ${formatElapsedTime(cohortTime)}`)

	if (samples.length === 0) {
		throw new Error('No samples found matching the provided filter criteria')
	}

	// the memory for a run at this cap stays reserved until the statistics step ends
	const { cap: maxLesions, releaseMemory } = await getMaxLesions()
	mayLog(`[GRIN2] Max lesions for this run: ${maxLesions.toLocaleString()}`)
	try {
		// Process sample data, convert to lesion format, and apply overall lesion cap. Time this separately
		// from the cohort retrieval above so the two costs are reported as distinct stats — for API-backed
		// datasets (GDC) the retrieval is a real network step, whereas for sqlite it's a fast local query.
		const processStart = Date.now()
		const { lesions, processing, loaded, hyperMutated } = await processSampleData(
			samples,
			ds,
			request,
			maxLesions,
			signal
		)

		// Guard against undefined processing summary so eslint doesn't complain
		if (!processing) throw new Error('Processing summary is missing')

		const processingTime = Date.now() - processStart
		mayLog(`[GRIN2] Data processing took ${formatElapsedTime(processingTime)}`)
		mayLog(
			`[GRIN2] Processing summary: ${(processing?.processedSamples ?? 0).toLocaleString()}/${(
				processing?.totalSamples ?? 0
			).toLocaleString()} samples processed successfully`
		)

		if (processing?.failedSamples !== undefined && processing.failedSamples > 0) {
			mayLog(`[GRIN2] Warning: ${processing.failedSamples} samples failed to process`)
		}

		if (lesions.length === 0) {
			throw new Error('No lesions found after processing all samples. Check filter criteria and input data.')
		}

		// Step 3: Prepare input for the grin2 binary. Per-gene rows come back
		// in the stdout JSON (geneHits) and get embedded in the cache result.
		const availableDataTypes = Object.keys(optionToDt).filter(key => key in request)
		const lesionTypeMap = buildLesionTypeMap(availableDataTypes)

		let groups
		if (comparison) {
			/* The cap keeps the samples that were read first, whichever group they are of, so the groups of a run that
			reached it are not the groups that were asked for */
			if (lesionCapHit(processing))
				throw new Error(
					`The groups have more lesions than one run can analyze (${maxLesions.toLocaleString()}). ` +
						`Compare smaller groups, or lower the hypermutator cutoffs.`
				)
			const { sampleGroup, ...summary } = groupSubjects(
				comparison,
				loaded,
				hyperMutated,
				lesions,
				Object.keys(lesionTypeMap)
			)
			if (lesions.length === 0) throw new Error('No lesions found in the samples that the two groups compare.')
			processing.comparison = summary
			groups = { names: comparison.names, sampleGroup, sizes: summary.sizes }
		}

		// normalized once so the input matches the cache key (and never carries a non-finite overlapFrac)
		const excludeOpts = normalizeExcludeOptions(request.excludeOptions)
		const excludeBeds = resolveExcludeBeds(g, excludeOpts?.blacklists)
		const excludeEnabled = excludeBeds.length > 0

		// A cached run's table is named by its cache id, like its cached statistics. A reduced run is not cached, so
		// the next run of the same request computes again: its table gets a name of its own, which that run cannot
		// overwrite while this run's results are still on someone's screen.
		const fullTableId = isReducedRun(processing) ? `${cacheId}-${crypto.randomBytes(8).toString('hex')}` : cacheId

		const input = {
			genedb: path.join(serverconfig.tpmasterdir, g.genedb.dbfile),
			chromosomelist,
			lesion: lesions,
			maxGenesToShow: request.maxGenesToShow,
			// the binary also writes every gene's row here; not when results are not kept on disk
			fullTablePath: serverconfig.features?.disableFileCache ? undefined : grin2FullTablePath(fullTableId),
			lesionTypeMap,
			excludeEnabled,
			excludeBeds,
			excludeOverlapFrac: excludeOpts?.overlapFrac ?? 0.5,
			groups
		}

		// Step 4: Run GRIN2 analysis. run_rust rejects with the binary's stderr when it fails.
		const grin2AnalysisStart = Date.now()
		const out = await run_rust('grin2', JSON.stringify(input), [], { signal })

		const grin2AnalysisTime = Date.now() - grin2AnalysisStart
		mayLog(`[GRIN2] Statistics took ${formatElapsedTime(grin2AnalysisTime)}`)

		const resultData = JSON.parse(out)

		const cacheResult: Grin2CacheResult = {
			resultData,
			processing,
			fullTableId
		}
		return { cacheResult, cohortTime, processingTime, grin2AnalysisTime }
	} finally {
		releaseMemory()
	}
}

// ─── helpers ─── //

/** The samples of the cohort of a request, by the names that ds.queries.singleSampleMutation.get() takes.
 * sqlite datasets resolve the cohort via get_samples(); API-backed datasets (e.g. GDC) have no db and
 * instead supply ds.cohort.termdb.filterSamples(), which returns a Set of sample ids (case uuids for
 * GDC) or undefined when no filter is applied (matching get_samples()'s "no filter => all samples").
 * An API-backed dataset whose filterSamples() gives other ids than the names that the getter takes (e.g.
 * those of patients, above the samples with mutation data) lists these names instead, in
 * ds.queries.singleSampleMutation.allSampleSet: the cohort is the listed samples that the filter selects. */
export async function getCohortSamples(request: GRIN2Request, ds: any, signal?: AbortSignal): Promise<{ name: any }[]> {
	if (ds.cohort?.db) {
		return await get_samples(
			request,
			ds,
			true // must set to true to return sample name to be able to access data. FIXME this can let names revealed to grin2 client, may need to apply access control
		)
	}
	if (ds.queries.singleSampleMutation.allSampleSet) {
		const names = await samplesOfRequest(request, ds, ds.queries.singleSampleMutation.allSampleSet)
		return [...names].map(name => ({ name }))
	}
	if (typeof ds.cohort?.termdb?.filterSamples === 'function') {
		// Pass returnAllSamples=true: grin2 must enumerate the cohort explicitly, so an unfiltered
		// cohort should yield all samples (mirroring the sqlite "no filter => all samples" path) rather
		// than undefined. The dataset owns how "all samples" is sourced (and throws if it cannot).
		const ids = await ds.cohort.termdb.filterSamples(
			{ filter: request.filter, filter0: request.filter0, __abortSignal: signal },
			ds,
			true
		)
		return [...(ids ?? [])].map(name => ({ name }))
	}
	throw new Error('no method available to get the sample list for this dataset')
}

/** The table of every gene of the displayed run, for the client's "download all genes". request.fullTableId is the
 * id the analysis response gave; the README in client/plots/grin2 explains how tables are named and kept. */
async function exportFullTable(
	request: GRIN2Request,
	g: any,
	ds: any,
	chromosomelist: { [key: string]: number },
	signal?: AbortSignal
): Promise<GRIN2Response> {
	// results are not kept on disk, so there is no table to serve
	if (serverconfig.features?.disableFileCache)
		throw new Error('The table of all genes is not available: the file cache is disabled')
	const tableId = request.fullTableId
	const cacheId = generateHash(grin2KeyInputs(request))
	// a request reads only a table of the analysis it describes
	if (typeof tableId != 'string' || !tableId.startsWith(cacheId))
		throw new Error('fullTableId does not match the request')

	// The binary writes the table to a temporary file and renames it, so a table that is there is never partial
	const tsv = await readFullTable(tableId)
	if (tsv !== null) return { status: 'success', fromCache: true, fullTableTsv: tsv }

	// A reduced run's table is gone. Computing again could use another lesion cap, so it would not give the displayed
	// results; the same can happen to a cached run's table below, when memory is low now.
	const gone = 'The table of all genes for these results is no longer kept. Run the analysis again.'
	if (tableId != cacheId) throw new Error(gone)
	// the cached statistics outlived their table (the cache sweep removes files one by one): drop them and compute
	// again, which writes the table with them
	await fs.promises.rm(cacheFilePath('grin2', cacheId), { force: true })
	const cached = await getGrin2CacheResult(request, g, ds, chromosomelist, signal)
	if ((cached.result.fullTableId ?? cached.cacheId) != tableId) throw new Error(gone)
	const fresh = await readFullTable(tableId)
	if (fresh === null) throw new Error('The table of all genes was not written')
	return { status: 'success', fromCache: false, fullTableTsv: fresh }
}

/** A run whose lesion cap was lowered for low memory and then reached: it is not the full result, so it is not cached,
 * and a later request with more memory computes it again */
function isReducedRun(processing: Grin2Processing): boolean {
	return lesionCapHit(processing) && processing.lesionCap! < processing.lesionCapConfigured!
}

/** A table id: the cache id of the request, then for a reduced run a dash and 16 hex digits of its own */
const FULL_TABLE_ID = /^([0-9a-f]{32})(-[0-9a-f]{16})?$/

/** Where a table of every gene is kept: in the cache folder of the statistics, named by its table id, so that the
 * cache sweep treats the two alike. The grin2 binary writes it while it computes the result. */
export function grin2FullTablePath(tableId: string): string {
	const m = FULL_TABLE_ID.exec(tableId)
	if (!m) throw new Error('invalid table id')
	return cacheFilePath('grin2', m[1]).replace(/\.json$/, `${m[2] ?? ''}.tsv`)
}

/** The table of every gene as TSV text, or null when its file is not there */
async function readFullTable(tableId: string): Promise<string | null> {
	try {
		return await fs.promises.readFile(grin2FullTablePath(tableId), 'utf8')
	} catch (e: any) {
		if (e?.code === 'ENOENT') return null
		throw e
	}
}

/** The lesion cap for one run, and the release of the memory reserved for a run of that many lesions, to call in a
 * finally once the run ends. The cap leaves out memory that runs in progress have reserved. getAvailable: the
 * free-memory reader, replaced by a fixed value in the unit spec. In report mode the cap is always MAX_LESIONS, and
 * the log says whether a run of that many fits. */
export async function getMaxLesions(
	getAvailable = getAvailableMemoryMB,
	reportOnly = MEMORY_REPORT_ONLY
): Promise<{ cap: number; releaseMemory: () => void }> {
	const availableMemoryMB = await getAvailable()

	// Run even when memory is plentiful, so a configured MAX_LESIONS that would not fit is still reduced
	const fits = largestSizeThatFits(availableMemoryMB, GRIN2_MEMORY, 'lesions')
	const cap = reportOnly ? MAX_LESIONS : Math.min(MAX_LESIONS, fits)
	const neededMB = estimatePeakMB(GRIN2_MEMORY, { lesions: Math.max(0, cap) })
	logMemoryAdmission('GRIN2', cap > 0 && cap <= fits, neededMB, availableMemoryMB, RUN_MEMORY_FRACTION, reportOnly)
	// Refused before any fetch: the budget cannot cover the base overhead, and the GDC batch fetch reads a cap of 0 as no cap
	if (cap <= 0) throw lowMemoryError(LOW_MEMORY_MESSAGE)
	if (cap < MAX_LESIONS) mayLog(`[GRIN2] Reduced lesion cap to ${cap.toLocaleString()} for low memory`)
	// reserved in the same step as the cap, so no other run is admitted against the same reserved total
	return { cap, releaseMemory: reserveMemoryMB(neededMB, 'GRIN2') }
}

/** True when the lesion cap left some lesions out: samples skipped after it, the last sample cut short, or a batched
 * SNV/indel or CNV fetch stopped at it */
export function lesionCapHit(processing: Grin2Processing): boolean {
	return Boolean(
		processing.unprocessedSamples > 0 ||
			processing.totalLesions > processing.processedLesions ||
			processing.ssmCapReached ||
			processing.cnvCapReached
	)
}

/**
 * Process sample data by reading per-sample JSON files and converting to lesion format
 * Each sample has a JSON file containing mutation data (mlst array)
 * Returns a string array of lesions: [ID, chrom, loc.start, loc.end, lsn.type] and processing summary
 * We limit the total number of lesions to avoid overwhelming the production server. The limit is set by MAX_LESIONS
 */
async function processSampleData(
	samples: any[],
	ds: any,
	request: GRIN2Request,
	maxLesions: number,
	signal?: AbortSignal
): Promise<{
	lesions: Lesion[]
	processing: Grin2Processing
	/** the samples whose data was read */
	loaded: Set<string>
	/** per data type, the samples left out of it by the hypermutator cutoff */
	hyperMutated: Map<number, Set<string>>
}> {
	const lesions: Lesion[] = []
	const loaded = new Set<string>()
	const hyperMutated = new Map<number, Set<string>>()
	// How this ds quantifies cnv values; drives gain/loss classification. The ds-level default is used for
	// file-based datasets; else 'log2ratio' (legacy default, diploid baseline 0). GDC's batched cnv records
	// carry their own valueType:'category' per segment, so they classify correctly regardless of this default.
	const cnvType: CnvType = ds.queries?.cnv?.type ?? 'log2ratio'

	// Track unique samples per lesion type for reporting
	const samplesPerType = new Map<number, Set<string>>()
	// Track unique samples per *lesion type* (gain/loss/mutation/...) so the summary can report, e.g.,
	// how many samples have a gain vs a loss — distinct from samplesPerType, which is per data type.
	const samplesPerLesionType = new Map<string, Set<string>>()
	const enabledTypes: number[] = []
	if (request.snvindelOptions) enabledTypes.push(dtsnvindel)
	if (request.cnvOptions) enabledTypes.push(dtcnv)
	if (request.fusionOptions) enabledTypes.push(dtfusionrna)
	if (request.svOptions) enabledTypes.push(dtsv)
	if (request.itdOptions) enabledTypes.push(dtitd)

	for (const type of enabledTypes) {
		samplesPerType.set(type, new Set<string>())
	}

	const processing: Grin2Processing = {
		totalSamples: samples.length,
		processedSamples: 0,
		failedSamples: 0,
		totalLesions: 0,
		processedLesions: 0,
		unprocessedSamples: 0
	}

	// Fetch and convert per-sample mutation data with bounded concurrency. For sqlite datasets each
	// get() is a fast local file read; for API-backed datasets (e.g. GDC) each is a network round-trip,
	// so running them one-at-a-time over a large cohort is prohibitively slow. mapConcurrent() runs a
	// worker pool at the dataset's configured query concurrency (GDC=10 — the same cap the matrix code
	// uses for GDC API calls), keeping exactly that many fetches in flight. Each sample's lesions are
	// merged inline (the merge has no await, so concurrent workers can't interleave the cap math); we
	// handle per-sample errors ourselves so they count toward failedSamples, and stop scheduling new
	// fetches once the overall lesion cap is reached.
	const concurrency = Math.max(1, ds.cohort?.termdb?.maxConcurrentQueries || 10)

	// dt types this query may return but that the caller didn't request; pass to the getter so backends
	// can avoid fetching them. For GDC this skips per-sample snvindel/cnv/fusion file reads (network round-trips)
	// when those options are off; for native ds it filters out unrequested dt before return.
	const skipDt = new Set<number>(Object.values(optionToDt).filter(dt => !enabledTypes.includes(dt)))

	// If the ds offers a batch mutation getter (GDC) and snvindel and/or cnv is requested, fetch those up
	// front in batched requests (GDC: ssm_occurrences + segment_cnv_occurrences POSTs per chunk of cases)
	// instead of one per sample. fusion/sv still come from the per-sample get() below. batchBySample maps
	// sample name -> {mlst} holding the batched snvindel and categorical cnv records.
	const batchGet = ds.queries.singleSampleMutation.batchGet
	const useBatch = typeof batchGet == 'function' && (enabledTypes.includes(dtsnvindel) || enabledTypes.includes(dtcnv))
	let batchBySample: Map<string, { mlst: any[] }> | undefined
	if (useBatch) {
		const batch = await batchGet({
			samples: samples.map(s => s.name),
			skipDt, // getter fetches only the enabled dts among snvindel/cnv
			ds, // batch getter reads ds from q.ds (gdc.hg38.ts convention)
			filter0: request.filter0,
			// cap the up-front fetch at the run's lesion budget so a huge cohort / entire GDC doesn't
			// pull millions of records before the per-sample loop's cap would ever discard them
			maxLesions,
			__abortSignal: signal
		})
		batchBySample = batch.bySample
		// If the cap truncated the batch fetch, some samples got no SNV/indel data even though the loop
		// below still "processes" them — so the loop's "ran on N of M" check won't catch it. Record it here
		// so the summary can warn the user, like the non-batched path does.
		if (batch.capReached) {
			processing.ssmCapReached = true
			processing.ssmSamplesDropped = batch.droppedSamples
		}
		// Samples whose case had no open-access SNV/indel, surfaced so users don't read a partial cohort as
		// complete (not an error, just a coverage note). Split into controlled-access vs genuinely-no-mutation,
		// plus samples that matched no GDC case at all, so they reconcile in the summary.
		processing.ssmSamplesNoOpenAccess = batch.samplesNoOpenSsm
		processing.ssmSamplesControlledAccess = batch.samplesControlledAccess
		processing.ssmSamplesNoMutations = batch.samplesNoMutations
		processing.unmatchedSamples = batch.unresolvedSamples
		// cnv coverage from the same batch (0 when cnv wasn't requested). cnvCapReached mirrors ssmCapReached
		// (the cap skipped some samples' cnv while the loop still "processed" them); cnvSamplesNoData is a
		// coverage note for queried samples that had no cnv segment.
		if (batch.cnvCapReached) {
			processing.cnvCapReached = true
			processing.cnvSamplesDropped = batch.cnvSamplesDropped
		}
		processing.cnvSamplesNoData = batch.cnvSamplesNoData
	}
	// When mutations are batched, skip snvindel + cnv in the per-sample loop so get() doesn't re-fetch them
	// (fusion/sv, if enabled, still flow through get()).
	const loopSkipDt = useBatch ? new Set<number>(skipDt).add(dtsnvindel).add(dtcnv) : skipDt
	// If batching ssm leaves no other enabled dt for this case, the per-sample get() has nothing to
	// fetch — skip the call entirely (avoids one empty round-trip per sample for snvindel-only runs).
	const needPerSampleGet = enabledTypes.some(dt => !loopSkipDt.has(dt))

	await mapConcurrent(
		samples,
		concurrency,
		async sample => {
			try {
				// Worker may start after the client already disconnected/cancelled; bail before doing any
				// per-sample work (including the GDC network call below) once the request is aborted.
				if (signal?.aborted) return

				// batched snvindel + categorical cnv for this sample (fetched up front); [] when not batched / none found
				const batchMlst = batchBySample?.get(sample.name)?.mlst ?? []

				let getMlst: any[] = []
				if (needPerSampleGet) {
					const r = await ds.queries.singleSampleMutation.get({
						sample: sample.name,
						skipDt: loopSkipDt,
						// propagate the request abort signal so the GDC getter's xfetch stops issuing network
						// requests once the client disconnects/cancels (the getter reads q.__abortSignal)
						__abortSignal: signal
					})
					getMlst = r.mlst || []
				}
				const mlst = batchMlst.length ? [...batchMlst, ...getMlst] : getMlst

				const { sampleLesions, contributedTypes, hyperMutatedDt } = processSampleMlst(
					sample.name,
					mlst,
					request,
					cnvType
				)

				// Tally per-dt hypermutator exclusions (a sample can be hypermutated for snvindel, cnv, both,
				// or neither). Synchronous like the counters below, so concurrent workers can't interleave.
				for (const dt of hyperMutatedDt) {
					if (!hyperMutated.has(dt)) hyperMutated.set(dt, new Set())
					hyperMutated.get(dt)!.add(sample.name)
					if (dt === dtsnvindel) processing.ssmSamplesHypermutated = (processing.ssmSamplesHypermutated ?? 0) + 1
					else if (dt === dtcnv) processing.cnvSamplesHypermutated = (processing.cnvSamplesHypermutated ?? 0) + 1
				}

				// Filter out chrM lesions
				const filteredLesions = ds.queries.singleSampleMutation.discoPlot?.skipChrM
					? sampleLesions.filter(lesion => lesion[1].toLowerCase() !== 'chrm')
					: sampleLesions

				// Merge synchronously (no await below) so concurrent workers can't interleave the cap math
				const remainingCapacity = maxLesions - lesions.length
				if (remainingCapacity <= 0) return
				const usedLesions = filteredLesions.slice(0, remainingCapacity)
				lesions.push(...usedLesions)

				// Track samples for each type they contributed to
				for (const type of contributedTypes) {
					samplesPerType.get(type)?.add(sample.name)
				}

				// Track samples per lesion type from the lesions actually used (consistent with lesionTypeCounts)
				for (const lesion of usedLesions) {
					const lt = lesion[4]
					let set = samplesPerLesionType.get(lt)
					if (!set) {
						set = new Set<string>()
						samplesPerLesionType.set(lt, set)
					}
					set.add(sample.name)
				}

				processing.processedSamples! += 1
				loaded.add(sample.name)
				processing.totalLesions! += filteredLesions.length

				const done = processing.processedSamples! + processing.failedSamples!
				// On the batched path (GDC) mutations are fetched up front, so this per-sample loop races to
				// completion and this counter is misleading — progress is logged by the batch getter's
				// per-chunk fetch instead. Native/SQLite datasets do the real work here, so keep the line.
				if (!useBatch && done % 200 === 0) mayLog(`[GRIN2] Processed ${done}/${samples.length} samples`)
			} catch (e: any) {
				processing.failedSamples! += 1
				mayLog(`[GRIN2] Error processing sample ${sample.name}: ${e.message || e}`)
			}
		},
		{ stopWhen: () => lesions.length >= maxLesions }
	)

	// Samples neither processed nor failed were skipped after the lesion cap was reached
	processing.unprocessedSamples = samples.length - processing.processedSamples! - processing.failedSamples!

	processing.processedLesions = lesions.length
	processing.lesionCap = maxLesions
	processing.lesionCapConfigured = MAX_LESIONS

	// A cohort that fits under a low cap runs in full. One that hit a cap below the smallest run worth doing is refused,
	// rather than analyzed on too few lesions. A configured max below MIN_LESIONS is that server's smallest run.
	if (lesionCapHit(processing) && maxLesions < Math.min(MIN_LESIONS, MAX_LESIONS))
		throw lowMemoryError(LOW_MEMORY_MESSAGE)

	// Build lesion counts for summary
	const lesionCounts: any = {
		total: lesions.length,
		byType: {}
	}

	// Count lesions by type in a single pass
	const lesionTypeCounts: Record<string, number> = {}
	for (const lesion of lesions) {
		const lesionType = lesion[4]
		lesionTypeCounts[lesionType] = (lesionTypeCounts[lesionType] || 0) + 1
	}

	for (const type of enabledTypes) {
		const dtConfig = dt2lesion[type]

		if (!dtConfig) continue

		dtConfig.lesionTypes.forEach(lt => {
			lesionCounts.byType[lt.lesionType] = {
				count: lesionTypeCounts[lt.lesionType] || 0,
				// samples with at least one lesion of this specific lesion type (e.g. gain vs loss separately)
				samples: samplesPerLesionType.get(lt.lesionType)?.size || 0
			}
		})
	}

	processing.lesionCounts = lesionCounts

	// Unique samples that contributed at least one lesion (union across all lesion types). Lets the
	// summary show "samples with data" alongside the full cohort size, so users don't read the cohort
	// count (processedSamples) as "samples that had mutations".
	const samplesWithData = new Set<string>()
	for (const set of samplesPerLesionType.values()) {
		for (const s of set) samplesWithData.add(s)
	}
	processing.samplesWithData = samplesWithData.size

	return { lesions, processing, loaded, hyperMutated }
}
