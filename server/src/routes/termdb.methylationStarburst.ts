import type { RoutePayload, RouteApi, MethylationStarburstRequest, MethylationStarburstResponse } from '#types'
import {
	getDeCacheResult,
	readDeCacheResult,
	resolveDE,
	resolveSampleGroups,
	deSampleLimitAlert,
	deMethodsOverMemory,
	pickDeEngine,
	selectedColumnSpan
} from '#src/routes/termdb.DE.ts'
import { getIsoformDeltas, readIsoformDeltas, isoformLoci, isoformRows } from '#src/routes/termdb.geneBodyMeth.ts'
import { getH5samples, getH5shape } from '#src/utils/h5samples.ts'
import { getAvailableMemoryMB } from '#src/utils/memory.ts'
import { scanChromosomes } from '#src/diffMeth/dmrScan.ts'
import { matchedSamplelst, matchConfounders, eligibleMethylationSamples } from '#src/utils/methylationMatrix.ts'
import { resolveGroups, samplesOfRequest } from '#src/utils/sampleGroups.ts'
import { mayLog } from '#src/helpers.ts'
import { formatElapsedTime, stripAccessionVersion } from '#shared'
import { genomes } from '#src/initGenomesDs.js'
import { hasDnaMethylationDs } from '#src/diffMeth/elementQuery.ts'
import { ISOFORM_EXPRESSION } from '#types'

/* Methylation change against expression change, one point per transcript, for the two groups of a volcano: the
starburst plot (Noushmehr 2010, PMID 20399149). Two regions per transcript, its own core promoter and its own body,
because they relate to transcription in opposite ways, and a gene with an alternative promoter shows as several points.

Nothing here is new computation. Δβ per region is termdb/geneBodyMeth's mean delta over the transcript's region, and the fold change is the isoform DE run (ds.queries.isoformExpressionCount)
the isoform volcano would make on the same patients: both cached, so this joins them. Only for a dataset with
transcript counts: there is no gene-level version. */

export const payload: RoutePayload = {
	// only set up when at least one ds has ds.queries.dnaMethylation, see termdb.diffMeth.ts
	get init() {
		return hasDnaMethylationDs(genomes) ? init : null
	},
	request: { typeId: 'MethylationStarburstRequest' },
	response: { typeId: 'MethylationStarburstResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/methylationStarburst',
	methods: {
		get: payload,
		post: payload
	}
}

function init({ genomes }) {
	return async (req, res): Promise<void> => {
		try {
			res.send(await getStarburst(req.query as MethylationStarburstRequest, genomes))
		} catch (e: any) {
			res.send({ error: e?.message || String(e) })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}

async function getStarburst(q: MethylationStarburstRequest, genomes: any): Promise<MethylationStarburstResponse> {
	const genome = genomes[q.genome]
	if (!genome) throw new Error('unknown genome')
	const ds = genome.datasets?.[q.dslabel]
	if (!ds) throw new Error('unknown dataset')
	const groups = q.samplelst?.groups
	if (groups?.length != 2) throw new Error('Two sample groups are required.')
	if (!ds.queries?.isoformExpressionCount) throw new Error('This dataset has no transcript expression counts.')
	const t0 = Date.now()

	/* Both axes from the same samples: each group cut to the samples that have methylation AND expression. Cut
	to methylation only, DE drops the samples without RNA by itself while the methylation keeps them, which on MMRF is
	312 vs 45 against 276 vs 41 for a t(4;14) contrast. */
	const rna: Set<string> | undefined = ds.queries.isoformExpressionCount.allSampleSet
	if (!rna) throw new Error('This dataset has no transcript expression samples.')
	const eligible = new Set([...eligibleMethylationSamples(ds, undefined)].filter(n => rna.has(n)))
	// of those, the samples that the request's filter leaves, as the methylation track shows them
	const both = new Set(await samplesOfRequest(q, ds, eligible))
	/* and, beside a scan with confounding factors, that have a value of each (samplelst.matchConfounders), as the scan
	compared; the factors only select samples, the DE run below has none */
	const samplelst = await matchedSamplelst(
		{ groups: await resolveGroups(groups, q, ds) },
		both,
		ds,
		q.__protected__,
		await matchConfounders(q, genomes)
	)

	const deReq = {
		genome: q.genome,
		dslabel: q.dslabel,
		samplelst,
		min_count: q.min_count ?? 10,
		min_total_count: q.min_total_count ?? 15,
		cpm_cutoff: q.cpm_cutoff,
		method: q.method,
		termType: ISOFORM_EXPRESSION,
		// part of the DE cache key: sent so this run and the volcano's are one entry
		filter: q.filter,
		filter0: q.filter0,
		__protected__: q.__protected__
	} as any
	// major chromosomes less chrM, which has no CpG shard
	const chromosomes = scanChromosomes({ exclude_sex_chr: q.excludeSexChr } as any, genome)
	const groupArgs = {
		genome: q.genome,
		dslabel: q.dslabel,
		group1: samplelst.groups[0].values,
		group2: samplelst.groups[1].values,
		chromosomes,
		__protected__: q.__protected__
	}
	if (q.preAnalysis) return await preAnalysis(deReq, groupArgs, genomes)

	/* DE first, then the deltas, not both at once: a cohort that DE refuses starts no methylation run, and each run is
	admitted for memory with the other's reservation released (admitRun refuses rather than waits). The deltas are of
	every transcript of the counts file, not only those the DE run keeps. */
	const { result } = await getDeCacheResult(deReq, genomes)
	const isoforms = await countsTranscripts(ds.queries.isoformExpressionCount.file)
	const { promoter, body } = await getIsoformDeltas({ ...groupArgs, isoforms }, genomes)
	const rows: any[] = (result as any)?.geneRows || []
	const out = joinRows(rows, promoter, body)
	if (!out.genes.length) throw new Error('No transcript had both a methylation value and a fold change.')
	mayLog(`methylationStarburst: ${out.genes.length} transcripts,`, formatElapsedTime(Date.now() - t0))
	return {
		...out,
		sampleSize1: (result as any)?.sample_size1,
		sampleSize2: (result as any)?.sample_size2,
		deMethod: (result as any)?.method
	}
}

/** the methylation side is keyed by unversioned upper-case id (termdb/geneBodyMeth isoformLoci); the response keeps the
 * DE run's own id */
function idOf(r: any) {
	return stripAccessionVersion(String(r.gene_name)).toUpperCase()
}

/** the points of the plot: each DE row with a fold change and a Δβ in at least one region */
function joinRows(rows: any[], promoter: Record<string, number>, body: Record<string, number>) {
	const out = {
		genes: [] as string[],
		// the transcript of each point; genes[] holds its gene
		isoforms: [] as string[],
		log2fc: [] as number[],
		q: [] as number[],
		promoter: [] as (number | null)[],
		body: [] as (number | null)[]
	}
	for (const r of rows) {
		const p = promoter[idOf(r)] ?? null
		const b = body[idOf(r)] ?? null
		if ((p == null && b == null) || !Number.isFinite(r.fold_change)) continue
		// a transcript the gene annotation does not name keeps its id as its gene
		out.genes.push(r.gene || idOf(r))
		// as the DE run reports it, with any version suffix: the isoform expression term of the volcano's rows uses the same
		out.isoforms.push(r.gene_name)
		out.log2fc.push(r.fold_change)
		out.q.push(r.adjusted_p_value ?? r.original_p_value ?? 1)
		out.promoter.push(p)
		out.body.push(b)
	}
	return out
}

/* The samples that the starburst would compare, those with methylation and expression, and the alert that the run
would fail with, for the groups menu to gray out its button: fewer than 3 such samples in a group, which the methylation
side needs, or a DE run over its sample limit or, when not cached, over the memory left now. The methylation sample
limit is higher than the DE one, so it needs no check here. And how many transcripts each panel has: exact when these
groups have run before, else the most it can have. */
async function preAnalysis(deReq: any, groupArgs: any, genomes: any): Promise<MethylationStarburstResponse> {
	const genome = genomes[deReq.genome]
	const ds = genome.datasets[deReq.dslabel]
	const { allSampleSet, maxSamples } = resolveDE(deReq, ds)
	const groups = await resolveSampleGroups(deReq, allSampleSet, ds, [], [])
	const alerts = [
		...groups.alerts,
		groupArgs.group1.length < 3 || groupArgs.group2.length < 3
			? 'Each group needs at least 3 samples with both methylation and expression.'
			: '',
		deSampleLimitAlert(groups, ds, maxSamples)
	].filter(Boolean)
	const file = ds.queries.isoformExpressionCount.file
	const de = await readDeCacheResult(deReq, genomes)
	if (!de && !alerts.length && (await deOverMemory(deReq, groups, allSampleSet, file)))
		alerts.push(
			'Server memory is too low to run the expression analysis of these samples now. Select a smaller cohort.'
		)
	const plotted = de && (await plottedTranscripts(de, groupArgs, genomes, file))
	return {
		preAnalysis: true,
		sampleSize1: groups.group1names.length,
		sampleSize2: groups.group2names.length,
		transcripts: plotted
			? { kind: 'plotted', ...plotted }
			: { kind: 'atMost', ...(await transcriptsByRegion(file, genome, groupArgs.chromosomes)) },
		...(alerts.length ? { alert: alerts.join(' | ') } : {})
	}
}

/* Whether the DE run of these groups would be refused now for memory, by the engine that would run, as termdb/DE's
pre-analysis checks it. A failed read says no: the run checks again. */
async function deOverMemory(deReq: any, groups: any, allSampleSet: Set<string>, file: string) {
	try {
		const selected = [...groups.group1names, ...groups.group2names]
		const { DE_method } = pickDeEngine(deReq.method, groups.group1names.length, groups.group2names.length)
		return deMethodsOverMemory(
			selected.length,
			(await getH5shape(file, 'item'))[0],
			selectedColumnSpan([...allSampleSet], selected),
			await getAvailableMemoryMB()
		).includes(DE_method)
	} catch (e: any) {
		mayLog('methylationStarburst: pre-analysis memory check failed:', e?.message || e)
		return false
	}
}

/* The transcripts of each panel, from the cached results of an earlier run of these groups, the DE run (`de`) and the
deltas of both regions, or null when the deltas are not cached: a look that reads files and never runs anything. */
async function plottedTranscripts(de: any, groupArgs: any, genomes: any, file: string) {
	const rows: any[] = (de as any).geneRows || []
	const isoforms = await countsTranscripts(file)
	const deltas = await readIsoformDeltas({ ...groupArgs, isoforms }, genomes)
	if (!deltas) return null
	const out = joinRows(rows, deltas.promoter, deltas.body)
	const count = (values: (number | null)[]) => values.filter(v => v != null).length
	return { promoter: count(out.promoter), body: count(out.body) }
}

/* The transcripts of the counts file that have a core promoter, and a body (longer than its trimmed ends), on the
chromosomes: the most that each panel can plot. Fewer are plotted: the DE run drops transcripts with low counts, and a
region needs 5 CpGs with values. Those take the run itself, while these take a second, and once per server.
ponytail: kept until the server restarts, as the dataset's other file contents are. */
const transcriptsCache = new Map<string, Promise<{ promoter: number; body: number }>>()
function transcriptsByRegion(file: string, genome: any, chromosomes: string[]) {
	const key = `${file}\t${chromosomes.join(',')}`
	if (!transcriptsCache.has(key)) {
		const p = countTranscripts(file, genome, chromosomes)
		// a failed read is tried again on the next request
		p.catch(() => transcriptsCache.delete(key))
		transcriptsCache.set(key, p)
	}
	return transcriptsCache.get(key)!
}

async function countTranscripts(file: string, genome: any, chromosomes: string[]) {
	const db = genome?.genedb?.db
	if (!db) throw new Error('This genome has no gene models.')
	const ids = await countsTranscripts(file)
	const rows = isoformRows(db, ids)
	const chrs = new Set(chromosomes)
	const keep = new Set(ids)
	return {
		promoter: isoformLoci(rows, keep, 'promoter', chrs).size,
		body: isoformLoci(rows, keep, undefined, chrs).size
	}
}

/* The transcript ids of the counts file, as the loci are keyed: upper case, since the gene db matches ids
case-insensitively, and without a version suffix. ponytail: kept until the server restarts, as transcriptsCache is */
const countsIdsCache = new Map<string, Promise<string[]>>()
function countsTranscripts(file: string) {
	if (!countsIdsCache.has(file)) {
		const p = getH5samples(file, 'item').then(ids => ids.map(id => stripAccessionVersion(id).toUpperCase()))
		p.catch(() => countsIdsCache.delete(file))
		countsIdsCache.set(file, p)
	}
	return countsIdsCache.get(file)!
}
