import path from 'path'
import fs from 'fs'
import { randomUUID } from 'crypto'
import serverconfig from '#src/serverconfig.js'
import type { DiffMethRequest } from '#types'
import { runDmrBatch } from '#src/routes/termdb.dmrBatch.ts'
import { dmrScanToRows, restrictScanPayload, dmrBedjLines } from '#src/utils/dmrScanRows.ts'
import {
	resolveDmrCohort,
	matchedSamplelstForResponse,
	eligibleMethylationSamples,
	validateChromosomes
} from '#src/utils/methylationMatrix.ts'
import { resolveGroups } from '#src/utils/sampleGroups.ts'
import type { DmCacheResult } from '#src/routes/types.ts'

// a module-local copy, since serverconfig.cachedir is deleted before the server starts listening
const cachedir = serverconfig.cachedir

/* Which chromosomes a scan covers, from the request. Exported because anything ranking genes off
the same scan has to agree with it: GSEA ranked every gene in the genome while the volcano showed
one chromosome, and said the two matched.

chrM is left out -- 16.5 kb of circular DNA that is not CpG-island methylated cannot carry a domain
-- and chrY stays, because on a mixed-sex cohort an empty chrY is a result rather than an omission,
unless the sex chromosomes were excluded. */
export function scanChromosomes(req: DiffMethRequest, genome: any): string[] {
	const all = (genome.majorchrorder as string[]).filter(c => c != 'chrM' && c != 'chrMT')
	let chromosomes = all
	if (req.scan?.chromosome) {
		/* the genome's own name for it ('1' and 'CHR1' are chr1), so the view filters the run's regions and names its
		track file by it; and only one the genome-wide run covers, or the view is empty */
		chromosomes = validateChromosomes(genome, [req.scan.chromosome])
		if (!all.includes(chromosomes[0])) throw new Error(`${chromosomes[0]} is not among the scanned chromosomes.`)
	}
	if (req.exclude_sex_chr) chromosomes = chromosomes.filter(c => !/^chr[XY]$/i.test(c))
	if (!chromosomes.length) throw new Error('No chromosomes left to scan.')
	return chromosomes
}

/* A genome-wide DMR scan presented as differential methylation.

The scan (termdb/dmrBatch) already does the expensive part and caches it; this maps its DMRs onto
the rows the volcano renders -- delta-beta on x, the chosen DMRcate region statistic on y -- so the PNG, the p-value table, hover,
highlight, download and the region drill-down are the ones every other element class uses, and the
scan needs no UI of its own. Group sizes come from the same resolver the scan uses internally, so
the volcano's caption and the scan agree on who was compared. */
export async function getDmrScanAsDm(
	req: DiffMethRequest,
	genomes: any
): Promise<{ result: DmCacheResult; cacheId: string }> {
	const genome = genomes[req.genome]
	if (!genome) throw new Error('unknown genome')
	const ds = genome.datasets?.[req.dslabel]
	if (!ds) throw new Error('unknown dataset')
	if (req.samplelst?.groups?.length != 2)
		throw new Error('Exactly 2 sample groups are required for differential methylation analysis.')
	// a group may be defined by a filter
	const groups = await resolveGroups(req.samplelst.groups, req, ds)

	/* Every major chromosome except the mitochondrion: 16.5 kb of circular DNA that is not CpG-island
	methylated cannot carry a domain, and on a map scaled to chr1 its track is 0.06 px wide. chrY
	stays -- on a mixed-sex cohort an empty chrY track is a result rather than an omission -- unless
	the sex chromosomes were excluded, which applies here as it does to an element class. */
	const chromosomes = scanChromosomes(req, genome)
	/* DMRcate always runs over the whole genome; a chromosome choice only picks what is shown (see
	restrictScanPayload). One run, cached, serves every chromosome of a contrast. */
	const runChromosomes = scanChromosomes({ ...req, scan: { ...req.scan, chromosome: undefined } }, genome)

	const { payload, cacheId } = await runDmrBatch(
		{
			genome: req.genome,
			dslabel: req.dslabel,
			group1: groups[0].values,
			group2: groups[1].values,
			tw: req.tw,
			tw2: req.tw2,
			filter: (req as any).filter,
			filter0: (req as any).filter0,
			scanChromosomes: runChromosomes,
			// the genome-wide profile: the metric the methylome literature compares cohorts with
			binMethylation: true,
			lambda: positiveOrUndefined(req.scan?.lambda),
			C: positiveOrUndefined(req.scan?.C),
			fdr_cutoff: positiveOrUndefined(req.scan?.fdrCutoff),
			__protected__: req.__protected__
		},
		genomes
	)
	// the analysis-wide eligible set, not whichever one chromosomes[0] happened to resolve
	const eligible = eligibleMethylationSamples(ds, undefined)
	// the run's cohort: with confounding factors, without the samples that lack a value of one
	const { group1, group2 } = await resolveDmrCohort(req, groups[0].values, groups[1].values, eligible, ds, genomes)
	const view = chromosomes.length < runChromosomes.length ? restrictScanPayload(payload, chromosomes) : payload
	const { rows, scan } = dmrScanToRows(view, {
		chromosomes,
		runChromosomes,
		minCpgs: req.scan?.minCpgs,
		yAxis: req.scan?.yAxis,
		minDeltaBeta: req.scan?.minDeltaBeta
	})
	/* the run's cohort, as matchedSamplelst() gives it, so the expression follow-ups also leave out the samples that
	lack a value of a confounding factor */
	const toIds = (names: string[]) => names.map(n => ({ sampleId: ds.cohort?.termdb?.q?.sampleName2id?.(n) ?? n }))
	scan.matchedSamplelst = matchedSamplelstForResponse(
		req.samplelst.groups,
		{
			groups: [
				{ ...groups[0], values: toIds(group1) },
				{ ...groups[1], values: toIds(group2) }
			]
		},
		[req.tw, req.tw2]
	)
	scan.cacheId = cacheId
	/* The DMRs as a track file, so a genome browser opened on the scan is a plain bedj tk. The
	track is optional -- the browser opens without it -- so a failed write (unwritable cachedir,
	full disk) is logged and dropped rather than failing the whole analysis. */
	try {
		// the view's DMRs only, so a one-chromosome scan's track holds that chromosome's
		const viewKey = view === payload ? 'all' : chromosomes.join('_')
		scan.bedjFile = await writeDmrBedjFile(`dmr-${cacheId}-${viewKey}-${scan.minCpgs}-${scan.minDeltaBeta}.txt`, () =>
			dmrBedjLines(view, scan.minCpgs, scan.minDeltaBeta)
		)
	} catch (e: any) {
		console.error('DMR scan: bedj cache write failed, browser track unavailable:', e?.message || e)
	}
	return {
		result: { promoterRows: rows, sample_size1: group1.length, sample_size2: group2.length, scan },
		cacheId
	}
}

/** A tuning knob from the client: a positive finite number, or absent so the binary's default
 * applies. Anything else is dropped rather than handed to rust or into the cache key. */
function positiveOrUndefined(v: unknown): number | undefined {
	const n = Number(v)
	return v != null && Number.isFinite(n) && n > 0 ? n : undefined
}

/** Writes the DMRs as a plain text bedj file in the "bedj" cache subdir, made by CacheManager on startup, which a
 * block track reads with isCache:true, and returns the file name. The name keys the content, so an existing file is
 * reused, and its text, a line per DMR of the genome, is only built when the file is written. */
export async function writeDmrBedjFile(name: string, text: () => string): Promise<string> {
	const file = path.join(cachedir, 'bedj', name)
	if (fs.existsSync(file)) {
		// the subdir is swept by mtime, so touch on reuse: a result that is still in use is not swept
		const now = new Date()
		await fs.promises.utimes(file, now, now).catch(() => {})
		return name
	}
	// written under a unique name and renamed into place, so a concurrent read never sees a partial file
	const tmp = path.join(path.dirname(file), `.tmp-${randomUUID()}-${name}`)
	try {
		await fs.promises.writeFile(tmp, text())
		await fs.promises.rename(tmp, file)
	} finally {
		await fs.promises.rm(tmp, { force: true })
	}
	return name
}
