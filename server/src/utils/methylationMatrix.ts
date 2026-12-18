import { resolveElementQuery } from '#src/diffMeth/elementQuery.ts'
import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import { buildGroupValues, isFilterGroup, resolveDaContext } from '#src/utils/sampleGroups.ts'
import serverconfig from '#src/serverconfig.js'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import { getAvailableMemoryMB, admitRun, estimatePeakMB, type MemoryCost } from '#src/utils/memory.ts'
import { getH5shape } from '#src/utils/h5samples.ts'
import { mapConcurrent } from '#src/utils/concurrencyLimiter.ts'

/* Which methylation matrix a region (DMR) request runs on, and which samples are eligible for it.
Shared by the single-region and batch routes so the two cannot drift: if they disagreed about the
matrix or the sample set, the same contrast would give different answers depending on whether the
user clicked one hit or drilled the whole list, and nothing would surface the difference. */

export type ResolvedMatrix = {
	/** absolute path to the h5 the analysis reads */
	matrixFile: string
	/** the matrix stores M-values rather than betas */
	mvalues: boolean
	/** resolved to an element matrix rather than a CpG one */
	useElement: boolean
	/** the matrix carries per-cell read depth (depth/values), which dmrcate's sequencing model needs: a CpG matrix of
	 * a dataset declaring platform 'wgbs'. An array's CpG matrix (.file) holds betas alone, as does any element
	 * matrix. */
	hasDepth: boolean
	/** sample names eligible for the contrast, with the dataset's exclusions already applied */
	eligible: Set<string>
}

/* Three backings, finest first:

  .cpgByChr   per-chromosome CpG matrices, the resolution region calling actually wants
  .file       one genome-wide CpG matrix
  elements    the element matrix behind the element type the volcano was showing, where one row
              is a cCRE rather than a CpG

The element fallback is what makes the drill-down reachable at all from a hit of ANY cCRE class on
a cohort with no CpG matrix, but it is a fallback: cCREs are median 316bp/4 CpGs against DMRs of
median 737bp/12 CpGs, so element averaging cannot resolve sub-element structure.

The element path is deliberately NOT restricted to that element type's element_class the way the
volcano is: the classes are sparse genome-wide (PLS promoters run ~1 per Mb), so a class-restricted
window would hold two or three elements -- nothing to smooth or segment. Every element in the
matrix is tested instead, which does mean the per-element FDRs come from a larger universe than the
volcano's class-restricted DM and will not match it.

The choice is per CHROMOSOME, not per dataset: a cohort part-way through building its shards
serves CpG resolution where a shard exists and elements everywhere else, rather than failing on the
chromosomes it has not built yet. */
/* The element matrix entry a request implies, or undefined when the dataset has none.

An explicit element_type that names nothing is a caller bug and resolveElementQuery says so
precisely. Its ABSENCE is not: the DMR chart can be launched straight from the group menu with only
a region, and the scan pseudo-class names no matrix at all. So fall back to the dataset's own
default class when one resolves -- not to 'promoter', which a dataset may not declare or may not
mean -- and to nothing when none does. The entry is wanted for its eligible-sample set, and is only
load-bearing when the element matrix is also the analysis matrix. */
function resolveElementEntry(ds: any, elementType: string | undefined): any {
	const dm = ds.queries?.dnaMethylation
	const et = elementType == DMR_SCAN_ELEMENT_TYPE ? undefined : elementType
	if (et) return resolveElementQuery(ds, et).q
	const hasElements = !!(dm.promoter || Object.keys(dm.elements ?? {}).length)
	if (!hasElements) return undefined
	const dEl = dm.defaultElementType
	if (dEl && dEl != DMR_SCAN_ELEMENT_TYPE) {
		try {
			return resolveElementQuery(ds, dEl).q
		} catch {
			// a stale default is no worse than none: fall through to the configured order
		}
	}
	/* No usable default: the order mds3.init.js resolveElementEntryForTerms uses, so a region request
	and a term query nominate the same matrix -- first configured non-promoter entry, then promoter.
	Resolving 'promoter' alone rejected every dataset that declares only other classes, while
	termdb.config advertised element-level region analysis for it. */
	const nonPromoter = Object.entries<any>(dm.elements ?? {}).find(([k, e]) => k != 'promoter' && e?.file)
	if (nonPromoter) return nonPromoter[1]
	return dm.elements?.promoter?.file ? dm.elements.promoter : dm.promoter?.file ? dm.promoter : undefined
}

/** How dmrcate reads a resolved matrix (see rust/src/dmrcate.rs): M-values, betas with read depth (WGBS), or betas
 * alone (an array, or an element matrix of betas). `mvalues` alone cannot tell the last two apart. */
export function dmrcateValues(m: Pick<ResolvedMatrix, 'mvalues' | 'hasDepth'>) {
	return { mvalues: m.mvalues, betas: !m.mvalues && !m.hasDepth }
}

/* Which samples can take part in a methylation contrast, for the whole analysis rather than for one
chromosome.

Every caller that only needs the sample set used to resolve a MATRIX for an arbitrary chromosome
(majorchrorder[0], or 'chr1') to get at this, which made the answer depend on whether that one
chromosome happened to have a shard -- so the expression follow-ups could be handed a different
cohort than the scan they claim to match. It also made a CpG-only dataset throw: the pre-analysis
sample count resolved 'promoter' on a dataset that declares no element matrix at all.

The element entry's set is preferred where there is one, because it already has the dataset's
excludeSampleNamesMatching applied -- a specimen type the volcano withheld must not reappear here.
It is then cut to the samples a CpG matrix actually holds when the dataset has one, since that is
what a region analysis on this dataset reads. */
export function eligibleMethylationSamples(ds: any, elementType: string | undefined): Set<string> {
	const dm = ds.queries?.dnaMethylation
	if (!dm) throw new Error('This dataset does not support DNA methylation region analysis.')
	const elementEntry = resolveElementEntry(ds, elementType)
	const eligible: Set<string> | undefined = elementEntry?.allSampleSet || dm.regionSampleSet
	if (!eligible) throw new Error('This dataset does not support DNA methylation region analysis.')
	const cpgBacked = !!(dm.cpgChroms?.size || dm.file)
	if (cpgBacked && elementEntry?.allSampleSet && dm.regionSampleSet)
		return new Set([...eligible].filter(n => dm.regionSampleSet.has(n)))
	return eligible
}

/* The samples that a methylation term can be read for, by name, as mds3.init.js lists them for the sample types
of a term: those of .file where it serves terms, else those of every element matrix. A matrix's samples are those
from before its excludeSampleNamesMatching, which withholds samples from differential methylation alone: a term
getter reads them, so a plot of a term shows them. For a count of all samples with methylation data. Empty when
no term can be read: with neither a .file nor an element matrix. */
export function methylationTermSamples(ds: any): Set<string> {
	const dm = ds.queries?.dnaMethylation
	if (!dm) throw new Error('This dataset does not support DNA methylation region analysis.')
	if (dm.file) {
		const names: (string | undefined)[] = (dm.samples || []).map((id: number) => ds.cohort.termdb.q.id2sampleName(id))
		return new Set(names.filter((n): n is string => !!n))
	}
	const entries: any[] = [dm.promoter, ...Object.values(dm.elements ?? {})]
	return new Set(entries.flatMap(e => e?.allSampleNames || []))
}

/* The samples with methylation data of any element class: the union of eligibleMethylationSamples() of the
default class and each configured class, as the differential methylation pre-analysis counts each class it
offers. The de novo scan is not listed: eligibleMethylationSamples() gives it the samples of the default class,
which are already counted. For a count of the samples that have any methylation data, where a count of the
default class alone would say 0 for a group whose samples are in another class only. A class that does not
resolve is skipped; throws when none does, as eligibleMethylationSamples() does. */
export function anyMethylationSamples(ds: any): Set<string> {
	const dm = ds.queries?.dnaMethylation
	if (!dm) throw new Error('This dataset does not support DNA methylation region analysis.')
	const classes = new Set<string | undefined>([undefined, ...(dm.scanOnly ? [] : Object.keys(dm.elements ?? {}))])
	if (!dm.scanOnly && dm.promoter) classes.add('promoter')
	const samples = new Set<string>()
	let error: unknown
	let resolved = false
	for (const elementType of classes) {
		try {
			for (const name of eligibleMethylationSamples(ds, elementType)) samples.add(name)
			resolved = true
		} catch (e) {
			error = e
		}
	}
	if (!resolved) throw error
	return samples
}

export function resolveMethylationMatrix(ds: any, chr: string, elementType: string | undefined): ResolvedMatrix {
	const dm = ds.queries?.dnaMethylation
	if (!dm) throw new Error('This dataset does not support DNA methylation region analysis.')
	const elementEntry = resolveElementEntry(ds, elementType)

	let matrixFile: string
	let mvalues = false
	let useElement = false
	if (dm.cpgChroms?.has(chr)) {
		matrixFile = dm.cpgByChr.replace('{chr}', chr)
	} else if (dm.file) {
		matrixFile = dm.file
	} else if (elementEntry) {
		matrixFile = elementEntry.file
		/* M-values unless the entry says beta: the term getter's contract (mds3.init.js storesBeta).
		Testing for "m-value" instead read a missing or differently worded unit as beta, and the
		binary would logit-transform an M-value matrix a second time. */
		mvalues = !/beta/i.test(elementEntry.unit || '')
		useElement = true
	} else {
		throw new Error('This dataset does not support DNA methylation region analysis.')
	}

	/* One definition of who is eligible, shared with every caller that needs it without a
	chromosome in hand. An element-matrix fit reads that matrix's own samples; anything CpG-backed
	is intersected, which is what eligibleMethylationSamples does. */
	const eligible = useElement ? elementEntry.allSampleSet : eligibleMethylationSamples(ds, elementType)
	return { matrixFile, mvalues, useElement, hasDepth: !useElement && dm.platform == 'wgbs', eligible }
}

/** Whether the DMR scan of this dataset can take confounding factors: dmrcate fits them only on a matrix with read
 * depth, so this is hasDepth of the matrix that the scan reads, resolved as the scan resolves it (a CpG shard on a
 * dataset with shards). False when the dataset has no matrix for the scan. */
export function dmrScanTakesCovariates(ds: any): boolean {
	const chr = ds.queries?.dnaMethylation?.cpgChroms?.values().next().value ?? ''
	try {
		return resolveMethylationMatrix(ds, chr, DMR_SCAN_ELEMENT_TYPE).hasDepth
	} catch {
		return false
	}
}

/* Which of these chromosomes a genome-wide analysis may fan out over, on a dataset whose CpG matrix
is sharded per chromosome.

The per-chromosome fallback to the element matrix exists for the single-region view, where dropping
to element resolution on one chromosome is a visible, local trade. A genome-wide run is different:
falling back silently mixes CpG and element resolution across chromosomes of ONE result, and where
the fit cannot read the element matrix it fails deep in rust with an h5 error naming no cause. So a
missing shard is refused up front here, naming the chromosomes.

In debugmode the missing ones are skipped instead, so local dev holding one shard (say chr4) runs on
what it has. A dataset with a genome-wide CpG matrix, or none at all, is not shard-backed and is
returned unchanged. */
export function requireCpgShards(ds: any, chromosomes: string[], route: string): string[] {
	const dm = ds.queries?.dnaMethylation
	// .file is a genome-wide CpG matrix: every chromosome is in it, so nothing can be missing
	if (!dm?.cpgByChr || dm.file) return chromosomes
	const missing = chromosomes.filter(c => !dm.cpgChroms?.has(c))
	if (!missing.length) return chromosomes
	if (!serverconfig.debugmode)
		throw new Error(
			`No CpG matrix for ${missing.join(',')}. A genome-wide analysis needs one shard per chromosome ` +
				`(queries.dnaMethylation.cpgByChr); build the missing ones, or analyse a chromosome that has one.`
		)
	const kept = chromosomes.filter(c => dm.cpgChroms?.has(c))
	console.log(`${route} (debugmode): skipped chromosomes with no CpG h5 file: ${missing.join(',')}`)
	if (!kept.length) throw new Error(`No CpG h5 file for the requested chromosome(s): ${chromosomes.join(',')}`)
	return kept
}

/* A caller-supplied chromosome list, bounded by the genome's own chromosome set and deduplicated,
returned in the genome's order.

Every route taking one of these reads each entry's matrix in full, and none of them caps the list:
a request naming one chromosome five thousand times was five thousand full reads, and because a cache key built from the
raw list is unique per multiset it was five thousand fits every time it was sent. Deduplicating
before anything is built from the list is what makes the cost proportional to the genome rather
than to the request.

Names are canonicalised through chrlookup and returned in the caller's order, first occurrence
winning; a caller wanting a stable cache key sorts the result. */
export function validateChromosomes(genome: any, chromosomes: string[] | undefined, allOnAbsent = false): string[] {
	/* The genome's chromosomes, most authoritative first. majorchrorder carries them in order;
	majorchr is the same set unordered; chrlookup is a last resort that also holds aliases, so it
	bounds the length without being a list to return. */
	const all: string[] = (genome.majorchrorder as string[]) || Object.keys(genome.majorchr || {})
	const known: string[] = all.length ? all : Object.keys(genome.chrlookup || {})
	if (!chromosomes?.length) {
		if (!allOnAbsent) return []
		if (!all.length) throw new Error('This genome declares no chromosomes.')
		return [...all]
	}
	if (chromosomes.length > known.length)
		throw new Error(`Too many chromosomes (${chromosomes.length}); the genome has ${known.length}.`)
	const seen = new Set<string>()
	const out: string[] = []
	for (const c of chromosomes) {
		const info = genome.chrlookup?.[String(c).toUpperCase()]
		if (!info) throw new Error(`Unknown chromosome '${c}' for genome ${genome.name || ''}.`.replace(' .', '.'))
		if (seen.has(info.name)) continue
		seen.add(info.name)
		out.push(info.name)
	}
	return out
}

/* The client sends group membership the way every two-group analysis does -- as termdb sample ids
-- while the matrices are keyed by sample NAME, so the ids are resolved through the same resolver
differential methylation uses. Reading a `sample` field off the request instead silently produced
empty groups for every caller whose group values carry ids alone, which is most of them. */
/* The two groups cut down to the samples that have methylation data, as termdb sample ids.

For any expression step that follows a methylation contrast -- the gene-body expression test, the
DE volcano launched from it -- the comparison is only clean if it is made on the SAME patients.
Otherwise the methylation side is the 365 with WGBS and the expression side the 918 with RNA, and a
difference between the two readings could be the extra 553 patients rather than anything about
methylation. Resolved through the same path the methylation analyses use, then mapped back to ids,
so ancestry mapping and the dataset's specimen exclusions apply identically. */
export async function matchedSamplelst(
	samplelst: { groups: { name: string; values: any[]; [k: string]: any }[] },
	eligible: Set<string>,
	ds: any,
	__protected__?: any,
	confounders?: MatchConfounders
): Promise<{ groups: { name: string; values: { sampleId: number | string }[]; [k: string]: any }[] }> {
	const groups: { name: string; values: { sampleId: number | string }[] }[] = []
	const c = confounders
	for (const g of samplelst.groups) {
		const { names } = await buildGroupValues(
			g.values,
			eligible,
			ds,
			c?.tw,
			c?.tw2,
			c?.term_results,
			c?.term_results2,
			__protected__
		)
		/* Everything but the values is kept as it came, `in: true` included: the volcano treats a
		group without `in` as the "all other samples" group and rebuilds its membership. */
		groups.push({ ...g, values: names.map(n => ({ sampleId: ds.cohort?.termdb?.q?.sampleName2id?.(n) ?? n })) })
	}
	return { groups }
}

/** The confounding factors that a methylation analysis left samples out for, with their values, for matchedSamplelst()
 * to leave out the same samples. They only select samples: they are not factors of the analysis that follows. */
type MatchConfounders = { tw?: any; tw2?: any; term_results?: any; term_results2?: any }

/** The confounding factors of a request's samplelst.matchConfounders, that a methylation analysis left out the samples
 * with no value of, with their values for the request's filter, as the analysis read them (resolveDaContext).
 * Undefined when there are none. */
export async function matchConfounders(q: any, genomes: any): Promise<MatchConfounders | undefined> {
	const [tw, tw2] = q.samplelst?.matchConfounders || []
	if (!tw && !tw2) return
	const { term_results, term_results2 } = await resolveDaContext({ ...q, tw, tw2 }, genomes)
	return { tw, tw2, term_results, term_results2 }
}

/* The matched groups as a response gives them. The samples of a group that the request defined by a
filter are not for a response: such a group goes back as it came, with the number of its samples
that have methylation data, and `matchMethylation` asks the differential expression that follows
to keep to those samples itself (see getDeCacheResult() in routes/termdb.DE.ts). A group that the
request listed goes back as its matched list.

A request with confounding factors left out the samples with no value of one: `matchConfounders` then holds them, so
that the differential expression leaves out the same samples of a filter group.

requestGroups[]: the groups of the request; matched: matchedSamplelst() of those groups, resolved; confounders: the
request's tw and tw2 */
export function matchedSamplelstForResponse(
	requestGroups: any[],
	matched: { groups: { name: string; values: { sampleId: number | string }[]; [k: string]: any }[] },
	confounders: any[] = []
): { groups: any[]; matchMethylation?: boolean; matchConfounders?: any[] } {
	if (!requestGroups.some(isFilterGroup)) return matched
	const tws = confounders.filter(Boolean)
	return {
		matchMethylation: true,
		...(tws.length ? { matchConfounders: tws } : {}),
		groups: requestGroups.map((g, i) =>
			isFilterGroup(g) ? { ...g, sampleCount: matched.groups[i].values.length } : matched.groups[i]
		)
	}
}

export async function resolveGroupNames(
	group1: any[],
	group2: any[],
	eligible: Set<string>,
	ds: any,
	__protected__?: any
): Promise<{ group1: string[]; group2: string[] }> {
	const [g1, g2] = await Promise.all([
		buildGroupValues(group1, eligible, ds, null, null, null, null, __protected__),
		buildGroupValues(group2, eligible, ds, null, null, null, null, __protected__)
	])
	return { group1: g1.names, group2: g2.names }
}

/* The cohort of a DMRcate run: resolveGroupNames() of the request's two groups. When the request has confounding
factors (q.tw, q.tw2), a sample with no value of one is left out, and `covariates` holds the columns they add to
dmrcate's model, each with a value per sample: those of group 2 (dmrcate's cases), then those of group 1.

list1, list2: the request's groups, resolved to sample lists */
export async function resolveDmrCohort(
	q: { genome: string; dslabel: string; tw?: any; tw2?: any; __protected__?: any; [k: string]: any },
	list1: any[],
	list2: any[],
	eligible: Set<string>,
	ds: any,
	genomes: any
): Promise<{ group1: string[]; group2: string[]; covariates?: number[][] }> {
	if (!q.tw && !q.tw2) return resolveGroupNames(list1, list2, eligible, ds, q.__protected__)
	const { term_results, term_results2 } = await resolveDaContext(q as any, genomes)
	const [g1, g2] = await Promise.all(
		[list1, list2].map(l =>
			buildGroupValues(l, eligible, ds, q.tw, q.tw2, term_results, term_results2, q.__protected__)
		)
	)
	return {
		group1: g1.names,
		group2: g2.names,
		covariates: [
			...covariateColumns([...g2.conf1, ...g1.conf1], q.tw),
			...covariateColumns([...g2.conf2, ...g1.conf2], q.tw2)
		]
	}
}

/** The columns that a confounding factor adds to a linear model: the values of a continuous one; for a categorical
 * one, a 0/1 column for each category but the first. */
export function covariateColumns(values: (string | number)[], tw: any): number[][] {
	if (!tw) return []
	const categories = [...new Set(values)].sort()
	if (categories.length < 2)
		throw new Error(`The confounding factor "${tw.term?.name}" has the same value in every sample compared.`)
	if (tw.q.mode == 'continuous') return [values.map(Number)]
	return categories.slice(1).map(c => values.map(v => (v == c ? 1 : 0)))
}

/** Threads of a dmrcate run's compute pool; one more thread reads the matrix files. Measured 2026-12-17 on an MMRF
 * genome scan (16.4M CpGs, 12 cores): 1 thread 44 s, 2 32 s, 3 31 s, 4 to 12 30 s, against 69 s before the reads
 * and the compute overlapped; past 3 the disk is the limit. 1 by default, since the compute pools in CacheManager.ts
 * (dmr, geneBodyMeth) are sized for a 4-core deployment at a core or two a run: a deployment with cores to spare may set
 * serverconfig.dmrcateThreads to 3, as it sets dmrBatchConcurrency. The runs of one request take up to
 * dmrBatchConcurrency x (this + 1) threads. */
export const DMRCATE_THREADS = Math.max(1, Math.round(Number(serverconfig.dmrcateThreads)) || 1)

/** Peak memory of one rust dmrcate run (the DMR scan, termdb/dmr, geneBodyMeth), by the rows of the matrix files it
 * reads and the columns of its read buffers. dmrcate streams the values in 2,000-row blocks, holding each block's every
 * column as f32 beta and u16 depth (6 bytes a cell; ~114 MB at 10,000 columns): up to 2 x DMRCATE_THREADS + 1 blocks
 * at once, a batch being computed, the next batch queued and one being read. Beyond that the selected samples do not
 * count. The rest is a few numbers per row kept for the genome-wide steps. Measured 2026-10-28 on one-, two- and
 * all-chromosome scans of DISCOVER (26.6M CpGs, 125 selected) and MMRF (16.4M CpGs, 200 of 415 selected), as max RSS,
 * and set at or above every run; on 2026-12-17 the MMRF scan with 3 threads peaked at 1,279 MB (1,212 with one). */
export const DMRCATE_MEMORY: MemoryCost = {
	baseMB: 60,
	perUnitMB: { rows: 0.00008, cols: ((2000 * 6) / 1048576) * (2 * DMRCATE_THREADS + 1) }
}

/** The longest one request's dmrcate runs may take, in ms: 5 minutes, since an analysis any longer does not fit an
 * interactive portal. A genome-wide scan takes about half a minute on MMRF (16.4M CpGs) with DMRCATE_THREADS 3. A deployment
 * may set serverconfig.dmrcateTimeoutMs, as it sets dmrBatchConcurrency. */
export const DMRCATE_TIMEOUT_MS = Number(serverconfig.dmrcateTimeoutMs) || 5 * 60_000

/** A deadline for a request's dmrcate runs, to pass to each runDmrcate() of the request, so that a scan and its
 * background run share one limit rather than taking one each */
export function dmrcateDeadline(): AbortSignal {
	return AbortSignal.timeout(DMRCATE_TIMEOUT_MS)
}

/** Runs dmrcate on this input and returns its output, killing the process at the deadline: a run that is stopped
 * fails with a message ending in `hint`, what the user can change to make the analysis smaller. Stopped rather than
 * left running, since the run holds a slot of the DMR compute pool and its memory reservation until it ends. */
export async function runDmrcate(input: object, hint: string, deadline = dmrcateDeadline()): Promise<string> {
	try {
		return await run_rust('dmrcate', JSON.stringify({ threads: DMRCATE_THREADS, ...input }), [], { signal: deadline })
	} catch (e) {
		if (!deadline.aborted) throw e
		const minutes = Math.round(DMRCATE_TIMEOUT_MS / 60_000)
		throw new Error(
			`The DMR analysis was stopped after ${minutes} minute${
				minutes == 1 ? '' : 's'
			}, the limit for one analysis. ${hint}`
		)
	}
}

/** Peak memory of one dmrcate region-mode run (termdb/dmr, the region view), by the rows and columns of the matrix file
 * it reads: it reads every row's position (8 bytes each) to find the window, then fits only the window's rows, which
 * the server's 10 Mb cap on a region bounds, so the base covers them. Measured 2026-10-30 on MMRF chr1 (1,304,718 rows
 * x 415 columns, 200 selected) as max RSS: 43 MB for 100 kb, 64 MB for 5 Mb, 90 MB for its densest 10 Mb (76,344
 * CpGs). */
export const DMRCATE_REGION_MEMORY: MemoryCost = {
	baseMB: 100,
	perUnitMB: { rows: 0.00001, cols: DMRCATE_MEMORY.perUnitMB.cols }
}

/** [rows, columns] of a methylation matrix file, from the header of its beta/values, read once per file: the files do
 * not change while the server runs */
const fileShapes = new Map<string, Promise<number[]>>()
function matrixShape(file: string): Promise<number[]> {
	if (!fileShapes.has(file)) {
		const shape = getH5shape(file, 'beta/values')
		// a failed read is not kept, so the next request tries again
		shape.catch(() => fileShapes.delete(file))
		fileShapes.set(file, shape)
	}
	return fileShapes.get(file)!
}

/** Admits dmrcate jobs over these matrix files, `concurrency` at a time (see admitRun): reserves the memory of the
 * largest jobs that can run together, for the whole run, and returns the release to call in a finally once every
 * job ends. A scan is refused up front, not after some of its chromosomes have run. */
export async function admitDmrcateJobs(
	label: string,
	files: string[],
	concurrency: number,
	refusal: string
): Promise<() => void> {
	// the costliest by the whole estimate, not by rows alone: a wide matrix's read buffer can outweigh a long one's rows
	const cost1 = (s: number[]) => estimatePeakMB(DMRCATE_MEMORY, { rows: s[0], cols: s[1] })
	const largest = (await Promise.all([...new Set(files)].map(matrixShape)))
		.sort((a, b) => cost1(b) - cost1(a))
		.slice(0, concurrency)
	const cost = { baseMB: DMRCATE_MEMORY.baseMB * largest.length, perUnitMB: DMRCATE_MEMORY.perUnitMB }
	const units = { rows: largest.reduce((n, s) => n + s[0], 0), cols: largest.reduce((n, s) => n + s[1], 0) }
	return admitRun(label, cost, units, await getAvailableMemoryMB(), refusal)
}

/** Admits one dmrcate region-mode run on this matrix file (DMRCATE_REGION_MEMORY), reserving its memory until the
 * returned release is called */
export async function admitDmrcateRegion(file: string, refusal: string): Promise<() => void> {
	const [rows, cols] = await matrixShape(file)
	return admitRun('DMR region', DMRCATE_REGION_MEMORY, { rows, cols }, await getAvailableMemoryMB(), refusal)
}

/** Admits one dmrcate run over all of these matrix files -- a DMR scan, which reads every file in one process, one
 * chunk at a time, and holds a few numbers per row of each -- reserving its memory until the returned release is
 * called. */
export async function admitDmrcateRun(label: string, files: string[], refusal: string): Promise<() => void> {
	const shapes = await Promise.all([...new Set(files)].map(matrixShape))
	const units = { rows: shapes.reduce((n, s) => n + s[0], 0), cols: Math.max(0, ...shapes.map(s => s[1])) }
	return admitRun(label, DMRCATE_MEMORY, units, await getAvailableMemoryMB(), refusal)
}

/** Runs `run` on each job, `concurrency` at a time (mapConcurrent), and settles only once every job it started has
 * ended. After a job fails no further job starts, and the first failure is rethrown when the rest have ended, so a
 * caller's finally that releases the jobs' reserved memory never runs while a job is still holding it. */
export async function runJobPool<T>(jobs: T[], concurrency: number, run: (job: T) => Promise<void>): Promise<void> {
	let failed = false
	const results = await mapConcurrent(
		jobs,
		concurrency,
		async job => {
			try {
				await run(job)
			} catch (e) {
				failed = true
				throw e
			}
		},
		{ stopWhen: () => failed }
	)
	const failure = results.find(r => r?.status == 'rejected')
	if (failure) throw (failure as PromiseRejectedResult).reason
}
