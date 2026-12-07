import type { DiffMethRequest } from '#types'
import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import { mayLog } from '#src/helpers.ts'
import { run_R } from '@sjcrh/proteinpaint-r'
import { formatElapsedTime } from '#shared'
import { cacheOrRecompute } from '#src/utils/cacheOrRecompute.ts'
import { getAvailableMemoryMB, admitRun, type MemoryCost } from '#src/utils/memory.ts'
import { getH5samples } from '#src/utils/h5samples.ts'
import {
	canonicalizeSamplelst,
	resolveDaContext,
	withResolvedGroups,
	sampleFilterScope
} from '#src/utils/sampleGroups.ts'
import type { DmCacheResult } from '#src/routes/types.ts'
import { resolveElementQuery } from './elementQuery.ts'
import { getDmrScanAsDm } from './dmrScan.ts'
import { resolveDmSampleGroups, dmSampleLimitAlert } from './sampleGroups.ts'

/*
 * Cache flow (uniform across the four cacheOrRecompute consumers):
 *   init  →  xKeyInputs  →  getXCacheResult  →  cacheOrRecompute  →  runXFresh
 *   DM:    init (src/routes/termdb.diffMeth.ts) → getDmCacheResult → runDmFresh
 *
 * Within this file the function order mirrors that flow:
 *   dmKeyInputs → getDmCacheResult → runDmFresh
 */

/** The subset of a DiffMethRequest that determines the cache identity.
 * Passed to cacheOrRecompute as the computeArgument.
 * preAnalysis is also excluded because it short-circuits before any cache lookup happens. */
function dmKeyInputs(req: DiffMethRequest, imputeMissing: boolean) {
	return {
		genome: req.genome,
		dslabel: req.dslabel,
		/* Which element matrix was tested. Without this field a block request with the
		same sample groups as an earlier promoter request hashes to the same key and is
		served the promoter result — wrong rows, wrong coordinates, no error. Defaulting
		to 'promoter' rather than null keeps pre-existing cache entries valid on deploy. */
		element_type: req.element_type ?? 'promoter',
		/* Derived from ds config rather than sent by the client, but it still belongs in the
		key: flipping a dataset's platform changes every p-value, and without it the on-disk
		cache would keep serving results computed under the old missingness model. */
		impute_missing: imputeMissing,
		samplelst: canonicalizeSamplelst(req.samplelst),
		min_samples_per_group: req.min_samples_per_group ?? null,
		exclude_sex_chr: req.exclude_sex_chr ?? null,
		tw: req.tw ?? null,
		tw2: req.tw2 ?? null,
		filter: (req as any).filter ?? null,
		filter0: (req as any).filter0 ?? null
	}
}

/** Single read-or-recompute entry point for the DM cache. Used by the
 * termdb/diffMeth route handler and by genesetEnrichment.ts when projecting
 * gene_name + fold_change off a cached DM result. cacheOrRecompute's
 * pending map dedupes concurrent identical calls. */
export async function getDmCacheResult(
	req: DiffMethRequest,
	genomes: any
): Promise<{ result: DmCacheResult; cacheId: string }> {
	// a de novo scan is not a matrix of elements: it has its own cache (dmr/) and its own rows
	if (req.element_type === DMR_SCAN_ELEMENT_TYPE) return getDmrScanAsDm(req, genomes)
	/* Cheap map lookup so the platform can reach the cache key without paying for
	resolveDaContext on a cache hit. Absent platform means 'array', keeping every existing
	dataset on the imputing path it was validated under. */
	const ds = genomes?.[req.genome]?.datasets?.[req.dslabel]
	const imputeMissing = ds?.queries?.dnaMethylation?.platform != 'wgbs'
	// the cache key holds the samples of the groups, also for a group that is defined by a filter
	req = await withResolvedGroups(req, ds)

	// ─── cache lookup or recompute ─── //
	const { result, cacheId } = await cacheOrRecompute<ReturnType<typeof dmKeyInputs>, DmCacheResult>({
		computeArgument: dmKeyInputs(req, imputeMissing),
		cacheScope: sampleFilterScope(req, ds),
		cacheSubdir: 'dm',
		computeFresh: async () => {
			const { ds, term_results, term_results2 } = await resolveDaContext(req, genomes)
			return runDmFresh(req, ds, term_results, term_results2, imputeMissing)
		}
	})
	return { result, cacheId }
}

type DiffMethInput = {
	case: string
	control: string
	input_file: string
	/* Restrict a mixed-class matrix to one element class, so several element types can be
	served from ONE h5 rather than one file each. That is what makes cCRE promoter-like (PLS)
	free to offer: its rows already sit in the all-cCRE matrix as element_class='promoter'.
	Comes from the ds config entry, never from the client — the client picks an element_type
	and the server decides which file and which class that means. diffMeth.R errors rather
	than returning an empty result when the value matches no rows. */
	element_class?: string
	min_samples_per_group?: number
	exclude_sex_chr?: boolean
	impute_missing?: boolean
	conf1?: any[]
	conf1_mode?: 'continuous' | 'discrete'
	conf2?: any[]
	conf2_mode?: 'continuous' | 'discrete'
}

/** Peak memory of one diffMeth.R run, by the cells of the matrix file it reads in full (rows x samples in the file) and
 * the cells it then copies for the selected samples (rows x selected samples). Measured on DISCOVER (128,994 and
 * 375,525 rows x 155 samples) and MMRF (114,875 and 267,531 rows x 415 samples), 20 to 400 selected samples,
 * 2026-10-20, as the R child's peak footprint plus the Node server's rise, and set at or above every run. An element
 * type that keeps one class of a shared file (e.g. promoter_pls) still reads every row, but analyzes fewer, so it is
 * overestimated by up to ~2 GB.
 * TODO: benchmark DM against its sample limit (4,000, maxSampleCutoff in #shared) and give it its own maxMB, as DE_MEMORY
 * has; until then a DM run is bounded only by the shared budget (serverconfig memoryBudget, DEFAULT_MAX_MB in memory.ts). */
export const DM_MEMORY: MemoryCost = { baseMB: 880, perUnitMB: { fileCells: 0.0000107, cells: 0.000038 } }

/** Rows and samples of a methylation matrix file, read once per file: a 375,525-row file takes one h5dump of its row
 * labels, and the files do not change while the server runs. Rows are counted from meta/gene_names, which diffMeth.R
 * requires in every layout; meta/chr is optional there, replaced by a chrom_lengths attribute in some files. */
const fileShapes = new Map<string, Promise<{ rows: number; samples: number }>>()
function methylationFileShape(file: string): Promise<{ rows: number; samples: number }> {
	if (!fileShapes.has(file)) {
		const shape = Promise.all([getH5samples(file, 'meta/gene_names'), getH5samples(file, 'meta/samples/names')]).then(
			([rows, samples]) => ({ rows: rows.length, samples: samples.length })
		)
		// a failed read is not kept, so the next request tries again
		shape.catch(() => fileShapes.delete(file))
		fileShapes.set(file, shape)
	}
	return fileShapes.get(file)!
}

async function runDmFresh(
	param: DiffMethRequest,
	ds: any,
	term_results: any,
	term_results2: any,
	imputeMissing: boolean
): Promise<DmCacheResult> {
	const groups = await resolveDmSampleGroups(param, ds, term_results, term_results2)
	if (groups.alerts.length) throw new Error(groups.alerts.join(' | '))
	// checked here and not only in preAnalysis, which shapes what the client offers: a direct request comes here too
	const limitAlert = dmSampleLimitAlert(groups, ds)
	if (limitAlert) throw new Error(limitAlert)

	const { q } = resolveElementQuery(ds, param.element_type)

	const diffMethInput: DiffMethInput = {
		// Group 1 is control, group 2 is case (same convention as DE).
		case: groups.group2names.join(','),
		control: groups.group1names.join(','),
		input_file: q.file,
		// Omitted entirely when the entry does not set it, so an unfiltered request stays
		// byte-identical to what it was before this field existed.
		...(q.element_class ? { element_class: q.element_class } : {}),
		min_samples_per_group: param.min_samples_per_group,
		exclude_sex_chr: param.exclude_sex_chr,
		// ds-derived, not a user setting: see the platform field on queries.dnaMethylation
		impute_missing: imputeMissing
	}

	if (param.tw) {
		diffMethInput.conf1 = [...groups.conf1_group2, ...groups.conf1_group1]
		diffMethInput.conf1_mode = param.tw.q.mode
		if (new Set(diffMethInput.conf1).size === 1) throw new Error('Confounding variable 1 has only one value')
	}

	if (param.tw2) {
		diffMethInput.conf2 = [...groups.conf2_group2, ...groups.conf2_group1]
		diffMethInput.conf2_mode = param.tw2.q.mode
		if (new Set(diffMethInput.conf2).size === 1) throw new Error('Confounding variable 2 has only one value')
	}

	// Refused before R starts when the run would not fit in memory, rather than dropping rows or samples, which would
	// change the statistics. diffMeth.R reads the whole matrix file, so the file's size counts as well as the cohort's.
	const nSamples = groups.group1names.length + groups.group2names.length
	const { rows, samples: fileSamples } = await methylationFileShape(q.file)
	const units = { fileCells: rows * fileSamples, cells: rows * nSamples }
	const releaseMemory = admitRun(
		'DM',
		DM_MEMORY,
		units,
		await getAvailableMemoryMB(),
		`Server memory is too low to run this differential methylation analysis on ${nSamples.toLocaleString()} samples. Select a smaller cohort.`
	)

	const time1 = Date.now()
	let result
	try {
		result = JSON.parse(await run_R('diffMeth.R', JSON.stringify(diffMethInput)))
	} finally {
		releaseMemory()
	}
	mayLog('Time taken to run diffMeth:', formatElapsedTime(Date.now() - time1))

	const cacheResult: DmCacheResult = {
		promoterRows: result.promoter_data,
		sample_size1: groups.group1names.length,
		sample_size2: groups.group2names.length,
		...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {})
	}
	return cacheResult
}
