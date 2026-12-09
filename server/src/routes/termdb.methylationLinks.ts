import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import type {
	RoutePayload,
	RouteApi,
	MethylationLink,
	MethylationLinkValues,
	MethylationLinksRequest,
	MethylationLinksResponse
} from '#types'
import serverconfig from '#src/serverconfig.js'
import { genomes } from '#src/initGenomesDs.js'
import { hasDnaMethylationDs } from '#src/diffMeth/elementQuery.ts'
import { renderManhattanPoints } from '#src/renderManhattan.ts'
import { mayLimitSamples } from '#src/mds3.filter.js'
import { resolveSampleMapping } from '#src/termdb.matrix.ts'
import { chiSquareLogSf } from '#src/utils/pValues.ts'
import { createConcurrencyLimiter } from '#src/utils/concurrencyLimiter.ts'
import { authApi } from '#src/auth.js'

/* A dataset's links between the methylation of a region and the expression of a nearby gene, one dot per link along
the genome, as high as the link's score. The links are found outside the portal, by a scan of the whole genome, and
read from the dataset's file (ds.queries.dnaMethylation.expressionLinks.file) at startup.

A link has a direction, the sign of its correlation: negative, the more methylated the region the lower the
expression, or positive. A file can have both, a scan looks for both, and a request can ask for one (direction).

Without a cohort filter the links are drawn as the file has them, and nothing is computed here. With one, and when the
dataset has the per-sample values behind its links (.valuesFile), each link is tested again in the cohort's samples
(retestLinks), and the links that hold there are drawn with their values there. That says which of the known links
hold in a cohort: a link that only the cohort has is not found, since the genome is not scanned again.

A dataset with a scan file (.scan) can also have the genome scanned again (rust/src/linkScan.rs, about a second),
on request (mode 'scan'): in the cohort's samples, for the links of one of the file's layers, such as the expression
of a gene or the use of a start site. With two groups of samples the scan is run in both together, and each link
gets the difference between the groups of its region's methylation and of what the region is linked to.

The response holds no sample-level data. */

/* The fewest samples of a cohort to test the links in: fewer leave too few degrees of freedom beside the covariates,
and fifths of under four samples. */
export const minCohortSamples = 20

// a link on a candidate cis-regulatory element, and any other
export const linkColors = { ccre: '#2166ac', other: '#8c8c8c' }
/* When links of both directions are drawn: by direction. The blue and red-orange of two groups, which are not drawn
with these. */
export const directionColors = { negative: '#2166ac', positive: '#d6604d' }
/* When asked for: by where a link's region lies for its gene. Start sites in two blues, gene body and outside in
vermillion and green: every pair stays apart without red-green vision. Any other word of a dataset is gray. */
export const partColors = {
	promoter: '#2166ac',
	'internal start site': '#56b4e9',
	'gene body': '#d55e00',
	'outside the gene': '#009e73'
}
/* With two groups: a link whose region and feature both differ between the groups, the feature higher in the second
group or in the first, and any other link. Blue against red-orange, which stay apart without red-green vision. */
export const groupColors = { second: '#d6604d', first: '#2166ac', neither: '#8c8c8c' }
/** q under which a difference between two groups counts */
export const groupDifferenceQ = 0.05

export const payload: RoutePayload = {
	// only set up when at least one ds has ds.queries.dnaMethylation, see termdb.diffMeth.ts
	get init() {
		return hasDnaMethylationDs(genomes) ? init : null
	},
	request: { typeId: 'MethylationLinksRequest' },
	response: { typeId: 'MethylationLinksResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/methylationLinks',
	methods: {
		get: payload,
		post: payload
	}
}

function init({ genomes }) {
	return async (req, res): Promise<void> => {
		try {
			res.send(await getLinks(req.query as MethylationLinksRequest, genomes, req))
		} catch (e: any) {
			// a scan turned away when too many are waiting is a 429, for the client to try again later
			if (e?.statusCode) res.status(e.statusCode)
			res.send({ error: e?.message || String(e) })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}

async function getLinks(q: MethylationLinksRequest, genomes: any, req?: any): Promise<MethylationLinksResponse> {
	const genome = genomes[q.genome]
	if (!genome) throw new Error('unknown genome')
	const ds = genome.datasets?.[q.dslabel]
	if (!ds) throw new Error('unknown dataset')
	const config = ds.queries?.dnaMethylation?.expressionLinks
	if (!config?.links) throw new Error('This dataset has no links between methylation and expression.')
	/* The links of a subset are scanned for in the cohort's samples, as those of all samples together. A dataset
	without a scan file can have them in a file instead: those of all its samples, as they are. No groups for them. */
	const subset = q.mode == 'subset' && !q.groups
	if (subset && !config.scan && !config.subsetLinks) {
		throw new Error('This dataset has no links of a subset of its samples.')
	}
	const scanned =
		(subset && config.scan) || (!subset && (q.groups || q.mode == 'scan'))
			? await scanLinks(q, ds, config.scan, subset)
			: undefined
	const known = subset || scanned ? [] : inDirection(config.links, q.direction)
	const cohort = subset || scanned ? undefined : await linksInCohort(q, ds, known, config.values)
	const all: MethylationLink[] = scanned?.links || (subset ? config.subsetLinks : cohort?.links || known)
	/* Links that say where their region lies are counted by place, and when one place is asked for only its links are
	drawn. They are tested and scanned before, as without it. A place that none of them has is not asked for: the
	links of a cohort or a layer can be without one that those of another have. */
	const counts = subset ? [] : partCounts(all)
	const part = counts.find(c => c.part == q.genePart)?.part
	const links = part ? all.filter(l => l.genePart == part) : all
	const others = otherGenes(all)
	const othersOf = new Map(all.map((l, i) => [l, others[i]]))
	// links of both directions are told apart by color; those of one direction by where their region is
	const bothDirections = !q.groups && !subset && links.some(l => l.rho > 0) && links.some(l => l.rho < 0)
	if (q.colorBy && q.colorBy != 'genePart') throw new Error('unknown colorBy')
	const byPart = q.colorBy == 'genePart' && !q.groups && !subset && links.some(l => l.genePart)
	const colorOf = (l: MethylationLink) =>
		q.groups || subset
			? groupColors[l.higherIn || 'neither']
			: byPart
			? partColors[l.genePart || ''] || linkColors.other
			: bothDirections
			? directionColors[l.rho > 0 ? 'positive' : 'negative']
			: l.ccre
			? linkColors.ccre
			: linkColors.other
	/* The samples of a subset, as the dataset's sample ids, for the client to draw them apart: only for a request
	that may see sample ids, as the sample scatter decides it. Their names never leave the server. */
	const toId = subset && req && authApi.canDisplaySampleIds(req, ds) ? ds.cohort.termdb.q.sampleName2id : undefined
	const { png, plot_data } = await renderManhattanPoints({
		points: links.map(({ subsetSampleNames, ...l }) => ({
			...l,
			subsetSampleIds: toId && subsetSampleNames ? sampleIdsOf(subsetSampleNames, toId) : undefined,
			otherGenes: othersOf.get(l as MethylationLink),
			chrom: l.chr,
			pos: (l.start + l.stop) / 2,
			y: l.score,
			// two groups, or a subset and the other samples: by where the linked feature is higher
			color: colorOf(l)
		})),
		chrSizes: linkChromosomes(genome.majorchr, links),
		plotWidth: q.plotWidth,
		plotHeight: q.plotHeight,
		pngDotRadius: q.pngDotRadius,
		devicePixelRatio: q.devicePixelRatio ?? 1,
		/* A link can have a score below 0: its correlation is negative with the covariates of the scan, while the
		unadjusted methylation difference is the other way. It is drawn under a zero line, which sits where the scores
		put it: few links are below 0, and not far. */
		signed: true,
		symmetric: false,
		// a score is bounded: the full range is drawn, and the cap's settings, though required, are not used
		capping: false,
		maxCappedPoints: 0,
		hardCap: 1,
		binSize: 1
	})
	return {
		png,
		plotData: plot_data,
		cohort: cohort?.cohort,
		// with the samples of a scan for subsets, as ids and under the same condition as a subset's: a subset's other
		// samples are the rest of them
		scan: scanned?.scan && {
			...scanned.scan,
			...(toId && scanned.sampleNames ? { sampleIds: sampleIdsOf(scanned.sampleNames, toId) } : {})
		},
		parts: counts.length ? { links: all.length, colors: directionColors, counts } : undefined
	}
}

/** The ids of the samples of a subset, by their names; none when a name is not one of the dataset's, so that a
 * subset is never drawn with fewer samples than it has */
export function sampleIdsOf(names: string[], toId: (name: string) => number | undefined): number[] | undefined {
	const ids = names.map(toId)
	return ids.every(i => Number.isInteger(i)) ? (ids as number[]) : undefined
}

/** How many links have their region at each place for its gene, by direction: the places of partColors in that
 * order, then any other of the dataset. Nothing for links that do not say where their region lies. */
export function partCounts(links: { genePart?: string; rho?: number | null }[]) {
	const counts = new Map<string, { part: string; negative: number; positive: number }>()
	for (const l of links) {
		if (!l.genePart) continue
		if (!counts.has(l.genePart)) counts.set(l.genePart, { part: l.genePart, negative: 0, positive: 0 })
		counts.get(l.genePart)![(l.rho ?? -1) > 0 ? 'positive' : 'negative']++
	}
	const order = Object.keys(partColors)
	const rank = (part: string) => (order.includes(part) ? order.indexOf(part) : order.length)
	return [...counts.values()].sort((a, b) => rank(a.part) - rank(b.part))
}

/** The links of one direction, by the sign of their correlation; all of them without one. Throws when the dataset
 * has none of that direction. */
export function inDirection(links: MethylationLink[], direction?: 'negative' | 'positive'): MethylationLink[] {
	if (!direction) return links
	if (direction != 'negative' && direction != 'positive') throw new Error('unknown direction')
	const kept = links.filter(l => (direction == 'positive' ? l.rho > 0 : l.rho < 0))
	if (!kept.length) throw new Error(`This dataset has no ${direction} links.`)
	return kept
}

/** For each link, the other genes among the links that its region is linked to: nothing when there is none */
export function otherGenes(links: { chr: string; start: number; stop: number; gene: string }[]) {
	const region = (l: (typeof links)[number]) => `${l.chr}:${l.start}-${l.stop}`
	const genes = new Map<string, Set<string>>()
	for (const l of links) genes.set(region(l), (genes.get(region(l)) || new Set<string>()).add(l.gene))
	return links.map(l => {
		const others = [...genes.get(region(l))!].filter(g => g != l.gene)
		return others.length ? others : undefined
	})
}

/** Which group a link's feature is higher in, when its region's methylation and the feature both differ between
 * the two groups as the link has them across samples: in opposite directions for a negative link, which a link
 * without a correlation is taken as, and in the same direction for a positive one. Nothing otherwise */
export function higherIn(l: {
	rho?: number | null
	methDiff?: number | null
	methQ?: number | null
	featureDiff?: number | null
	featureQ?: number | null
}): 'first' | 'second' | undefined {
	const differ = (q?: number | null) => typeof q == 'number' && q < groupDifferenceQ
	if (!differ(l.methQ) || !differ(l.featureQ) || !l.methDiff || !l.featureDiff) return
	const together = Math.sign(l.methDiff) == Math.sign(l.featureDiff)
	if (together != (l.rho ?? -1) > 0) return
	return l.featureDiff > 0 ? 'second' : 'first'
}

/** Of the groups of samples that a scan gives a link's feature in, each with the difference from the other samples
 * and its q: the one that differs (q under groupDifferenceQ) by the most. Nothing when none differs. */
export function mostDifferentGroup(
	diffs?: { group: string; diff: number; q: number }[]
): { differsIn: string; differsInBy: number } | undefined {
	let top: { group: string; diff: number } | undefined
	for (const d of diffs || []) {
		if (d.q < groupDifferenceQ && (!top || Math.abs(d.diff) > Math.abs(top.diff))) top = d
	}
	return top && { differsIn: top.group, differsInBy: top.diff }
}

/* ---- a new scan, on request ---- */

/** The links that a scan of the genome finds in the request's samples: those of its cohort (all of the scan file's
 * samples without a filter), or those of its two groups together, each link then with the groups' difference. */
/** A new scan in the request's samples: for the links of all of them together, or with `subset` for those that a
 * few of them carry (the engine's subset mode, which has no direction and no groups) */
async function scanLinks(
	q: MethylationLinksRequest,
	ds: any,
	scan?: { file: string; layers: Record<string, string> },
	subset = false
) {
	const input = await scanInput(q, ds, scan, subset)
	const layer: string = input.layer
	const out = await runScan(input)
	if (!out.links.length) {
		throw new Error(
			`The scan found no link ${subset ? 'that a few of' : 'in'} the ${out.samples} samples ` +
				`${subset ? 'carry ' : ''}at a false-discovery rate of ` +
				`${Math.round(scanFdr * 100)}%. Fewer samples give fewer links.`
		)
	}
	const links: MethylationLink[] = out.links.map((l: any) => ({
		...{ chr: l.chr, start: l.start, stop: l.stop, gene: l.gene, rho: l.rho, deltaBeta: l.deltaBeta },
		...{ score: l.score, nCpg: l.nCpg, ccre: l.ccre, distance: l.distance },
		...(l.genePart ? { genePart: l.genePart } : {}),
		// the same as the gene in a layer of genes
		...(l.feature != l.gene ? { feature: l.feature } : {}),
		...(l.featureClass ? { featureClass: l.featureClass } : {}),
		...mostDifferentGroup(l.groupDiffs),
		...(q.groups ? { methDiff: l.methDiff, methQ: l.methQ, featureDiff: l.featureDiff, featureQ: l.featureQ } : {}),
		...(q.groups && higherIn(l) ? { higherIn: higherIn(l) } : {}),
		// of a subset against the other samples, which are the first group; the names stay on the server
		...(subset
			? {
					...{ subsetSamples: l.subsetSamples, subsetSampleNames: l.subsetSampleNames },
					...{ methDiff: l.methDiff, featureDiff: l.featureDiff },
					higherIn: l.featureDiff > 0 ? ('second' as const) : ('first' as const)
			  }
			: {})
	}))
	return {
		links,
		// of a scan for subsets; the names stay on the server
		sampleNames: subset ? (out.sampleNames as string[] | undefined) : undefined,
		scan: {
			...{ layer, samples: out.samples as number, pairs: out.pairs as number, fdr: out.fdr as number },
			...(out.screen_reached ? { screenReached: true } : {}),
			// the genes that the scan ranks, for a test of gene sets
			...(out.ranked ? { rankedGenes: new Set(out.ranked.genes).size } : {}),
			...(out.feature_class_column ? { featureClass: out.feature_class_column } : {}),
			...(q.groups ? { groups: q.groups.map((g, i) => ({ name: g.name, samples: out.group_sizes[i] as number })) } : {})
		}
	}
}

/** What the engine is asked: the same request gives the same input, which a scan is kept by (runScan) */
async function scanInput(
	q: MethylationLinksRequest,
	ds: any,
	scan: { file: string; layers: Record<string, string> } | undefined,
	subset: boolean
) {
	if (!scan) throw new Error('This dataset cannot scan for links in a cohort.')
	const layer = q.layer || Object.keys(scan.layers)[0]
	// the layer names a group of the file: only one that the dataset lists
	if (!Object.hasOwn(scan.layers, layer)) throw new Error('unknown layer')
	const direction = q.direction || 'both'
	if (!['negative', 'positive', 'both'].includes(direction)) throw new Error('unknown direction')
	const input: any = {
		...{ file: path.join(serverconfig.tpmasterdir, scan.file), layer },
		...(subset ? { mode: 'subset' } : { direction })
	}
	if (q.groups) {
		if (q.groups.length != 2) throw new Error('two groups are required')
		input.groups = []
		for (const g of q.groups) {
			const names = await sampleNames({ ...q, filter: g.filter, filter0: g.filter0 }, ds)
			if (!names) throw new Error(`group ${g.name} has no filter`)
			input.groups.push(names)
		}
	} else {
		// without a filter: every sample of the file
		const names = await sampleNames(q, ds)
		if (names) input.samples = names
	}
	return input
}

/** Every gene that a scan for the links of a few samples tested, with its score there (rust/src/link_subset.rs):
 * what a test of gene sets ranks the genes by. The scan is the one that the chart draws for the same cohort, kept
 * from then or run again. A gene with several features has its highest score. */
export async function subsetGeneScores(
	q: Pick<MethylationLinksRequest, 'genome' | 'dslabel' | 'filter' | 'filter0' | 'layer'> & { __protected__?: any },
	genomes: any
): Promise<{ genes: string[]; fold_change: number[] }> {
	const ds = genomes[q.genome]?.datasets?.[q.dslabel]
	if (!ds) throw new Error('unknown dataset')
	const scan = ds.queries?.dnaMethylation?.expressionLinks?.scan
	const { filter, filter0, layer } = q
	const cohort: any = { genome: q.genome, dslabel: q.dslabel, filter, filter0, layer, __protected__: q.__protected__ }
	const out = await runScan(await scanInput(cohort, ds, scan, true))
	const best = new Map<string, number>()
	out.ranked.genes.forEach((gene: string, i: number) => {
		best.set(gene, Math.max(best.get(gene) ?? -Infinity, out.ranked.scores[i]))
	})
	return { genes: [...best.keys()], fold_change: [...best.values()] }
}

/** the false-discovery rate that a scan calls its links at */
const scanFdr = 0.05

/** names of the samples that pass the request's filter; nothing without a filter */
async function sampleNames(q: any, ds: any): Promise<string[] | undefined> {
	const passing = await passingSamples(q, ds)
	if (!passing) return
	return [...passing].map(id => ds.cohort.termdb.q.id2sampleName(id)).filter(name => typeof name == 'string')
}

/** ids of the samples that pass the request's filter; nothing without a filter. The data are of samples: a filter
 * on a term of the patient, such as a subtype, passes the patient's samples where the dataset relates the two. */
async function passingSamples(q: any, ds: any): Promise<Set<number> | undefined> {
	const mapped = { ...q, sampleMapping: 'parentToChildren' }
	// as getFilterSampleIdSet(): the sample types to map to, of the filter's terms; no mapping without sample ancestry
	resolveSampleMapping(mapped, ds)
	return await mayLimitSamples(mapped, null, ds)
}

/* The last scans, by what was asked: a plot of another size asks for the same scan again. A scan that fails is not
kept, and one that is still running is not let go of, so that a request for it waits for it rather than running it
again. */
const scans = new Map<string, Promise<any>>()
const finished = new WeakSet<Promise<any>>()
const maxScans = 20
/* A scan reads the whole file and can take a minute or more: a few at a time, the others wait, and past that a request
is turned away (429). No time limit: a slow scan is not a hung one */
const scanLimiter = createConcurrencyLimiter({
	maxConcurrent: 2,
	maxQueued: 10,
	taskName: 'methylation link scan',
	taskTimeoutMs: Infinity
})

async function runScan(input: any): Promise<any> {
	const stat = await fs.promises.stat(input.file)
	// a file that is built again is another file
	const key = crypto
		.createHash('sha1')
		.update(JSON.stringify([input, stat.size, stat.mtimeMs]))
		.digest('hex')
	let run = scans.get(key)
	if (!run) {
		const scan = scanLimiter
			.run(() => run_rust('linkScan', JSON.stringify({ ...input, fdr: scanFdr })))
			.then((text: string) => {
				const out = JSON.parse(text)
				if (out.error) throw new Error(out.error)
				return out
			})
		run = scan
		scans.set(key, scan)
		scan.then(
			() => finished.add(scan),
			() => scans.delete(key)
		)
		// the oldest finished scan makes room
		if (scans.size > maxScans) {
			for (const [k, p] of scans) {
				if (finished.has(p)) {
					scans.delete(k)
					break
				}
			}
		}
	}
	return await run
}

/** The links that hold in the request's cohort, with their values there. Nothing when the request has no filter, or
 * the dataset no values to test a link with: the links are then the dataset's. */
async function linksInCohort(
	q: MethylationLinksRequest,
	ds: any,
	links: MethylationLink[],
	values?: MethylationLinkValues
) {
	if (!values) return
	const passing = await passingSamples(q, ds)
	if (!passing) return
	const sampleIdx = values.samples.flatMap((name, i) =>
		passing.has(ds.cohort.termdb.q.sampleName2id(name)) ? [i] : []
	)
	const cohort = { samples: sampleIdx.length, scanned: values.samples.length, links: links.length }
	if (sampleIdx.length < minCohortSamples) {
		throw new Error(
			`The cohort has ${cohort.samples} of the ${cohort.scanned} samples that the links were found in. ` +
				`Testing the links in a cohort takes at least ${minCohortSamples}.`
		)
	}
	const holding = retestLinks(links, values, sampleIdx)
	if (!holding.length) {
		throw new Error(
			`None of the ${cohort.links} links holds in the cohort, which has ${cohort.samples} of the ` +
				`${cohort.scanned} samples that the links were found in.`
		)
	}
	return { links: holding, cohort }
}

/** Test each link again in some of the scan's samples, given by their index in values.samples, as the scan tested
it: the rank correlation of the region's methylation with the gene's expression, adjusted for the covariates and for
the methylation of the domain around the region, and the methylation difference between the fifths of the samples
with the gene's lowest and highest expression. Ranks, covariates and fifths are those of these samples.

Returns the links that hold in these samples, each with its rho, deltaBeta and score there. A link holds when its
correlation has the sign that it has in the file, with a one-tailed P under 0.05 over the number of links of that
sign: the negative links are tested as they are without the positive ones. P is from Fisher's z of the partial
correlation: z squared is chi-square with one degree of freedom. */
export function retestLinks(links: MethylationLink[], values: MethylationLinkValues, sampleIdx: number[]) {
	const n = sampleIdx.length
	const pick = <T>(a: T[]) => sampleIdx.map(i => a[i])
	// a covariate that is the same in all of these samples, or that the earlier ones give, adds no column
	const basis = orthonormal([new Array(n).fill(1), ...values.covariates.map(c => ranks(pick(c.values)))])
	// what is left for the correlation beside the covariates and the domain
	const df = n - basis.length - 2
	const fifth = Math.floor(n / 5)
	if (df < 2 || fifth < 1) throw new Error(`${n} samples are too few to test a link in`)
	const positive = links.filter(l => l.rho > 0).length
	const logAlpha = { positive: Math.log(0.05 / positive), negative: Math.log(0.05 / (links.length - positive)) }

	// a region or a gene can be in several links: its residuals are computed once
	const cache = new Map<string, number[]>()
	const residualRanks = (key: string, get: () => number[]) => {
		if (!cache.has(key)) cache.set(key, unit(residual(ranks(get()), basis)))
		return cache.get(key)!
	}

	const holding: MethylationLink[] = []
	for (const link of links) {
		const regionKey = `${link.chr}:${link.start}-${link.stop}`
		const region = values.regions[regionKey]
		const beta = pick(region.beta)
		// as the scan: a region with more of its values missing in these samples is not tested
		if (beta.filter(b => b === null).length > maxMissing * n) continue
		const expression = pick(values.expression[link.gene])
		const x = residualRanks(`beta ${regionKey}`, () => missingAsMedian(beta))
		const l = residualRanks(`domain ${regionKey}`, () => pick(region.domain))
		const y = residualRanks(`expression ${link.gene}`, () => expression)
		// rounding can take a perfect correlation just past 1, where Fisher's z is not a number
		const rho = clamp(partialCorrelation(dot(x, y), dot(x, l), dot(y, l)))
		// not the link's direction; also a rho that is not a number, as with a gene that no sample here expresses
		if (!(rho * link.rho > 0)) continue
		const z = Math.atanh(rho) * Math.sqrt(df - 1)
		if (!(Math.log(0.5) + chiSquareLogSf(z * z, 1) < logAlpha[link.rho > 0 ? 'positive' : 'negative'])) continue
		// sort() is stable: samples with the same expression stay in the order of the file, as in the scan
		const byExpression = beta.map((_, i) => i).sort((a, b) => expression[a] - expression[b])
		const deltaBeta =
			mean(byExpression.slice(0, fifth).map(i => beta[i])) - mean(byExpression.slice(-fifth).map(i => beta[i]))
		if (!Number.isFinite(deltaBeta)) continue // a fifth without one methylation value
		holding.push({ ...link, rho, deltaBeta, score: -rho * deltaBeta })
	}
	return holding
}

/** the largest share of a region's methylation values that can be missing for it to be tested, as in the scan
 * (MAX_MISSING of rust/src/linkScan.rs) */
const maxMissing = 0.2

/** The correlation of x and y, unit vectors, beside the domain l, from their dot products: NaN when the domain
 * explains either of them whole, where only rounding would be left to correlate. As partial_correlation() of
 * rust/src/linkScan.rs */
function partialCorrelation(xy: number, xl: number, yl: number): number {
	const vx = 1 - xl * xl
	const vy = 1 - yl * yl
	if (!(vx > 1e-9 && vy > 1e-9)) return NaN
	return (xy - xl * yl) / Math.sqrt(vx * vy)
}

/** a correlation inside (-1, 1), where Fisher's z is finite; NaN stays NaN */
function clamp(rho: number): number {
	const edge = 1 - 1e-12
	return Math.max(-edge, Math.min(edge, rho))
}

/** ranks from 1, the mean rank for equal values */
function ranks(v: number[]): number[] {
	const order = v.map((_, i) => i).sort((a, b) => v[a] - v[b])
	const r = new Array<number>(v.length)
	for (let i = 0; i < order.length; ) {
		let j = i
		while (j + 1 < order.length && v[order[j + 1]] == v[order[i]]) j++
		for (let t = i; t <= j; t++) r[order[t]] = (i + j) / 2 + 1
		i = j + 1
	}
	return r
}

/** a missing value is given the median of the others, so that it ranks in the middle */
function missingAsMedian(v: (number | null)[]): number[] {
	const present = v.filter((x): x is number => x !== null).sort((a, b) => a - b)
	const mid = present.length >> 1
	const median = present.length % 2 ? present[mid] : (present[mid - 1] + present[mid]) / 2
	return v.map(x => x ?? median)
}

/** an orthonormal basis of what the columns span (Gram-Schmidt): a column that the earlier ones give is left out */
function orthonormal(columns: number[][]): number[][] {
	const basis: number[][] = []
	for (const column of columns) {
		const rest = residual(column, basis)
		const norm = Math.sqrt(dot(rest, rest))
		if (norm > 1e-8 * Math.sqrt(dot(column, column))) basis.push(rest.map(x => x / norm))
	}
	return basis
}

/** v without its part along each vector of an orthonormal basis */
function residual(v: number[], basis: number[][]): number[] {
	let r = v
	for (const q of basis) {
		const along = dot(r, q)
		r = r.map((x, i) => x - along * q[i])
	}
	return r
}

/** v at length 1. One of length 0, as the residual of values that are all the same, gives values that are not
 * numbers, and with them a correlation that is not one */
function unit(v: number[]): number[] {
	const norm = Math.sqrt(dot(v, v))
	/* values that the covariates explain whole leave only rounding: as the scan (unit() of rust/src/linkScan.rs), no
	correlation, which NaN gives */
	if (!(norm > 1e-9)) return v.map(() => NaN)
	return v.map(x => x / norm)
}

function dot(a: number[], b: number[]): number {
	let sum = 0
	for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
	return sum
}

/** mean of the values that are not missing */
function mean(v: (number | null)[]): number {
	const present = v.filter((x): x is number => x !== null)
	return present.reduce((a, b) => a + b, 0) / present.length
}

/** The chromosomes to draw. The scan that makes the links may leave some out, as the sex chromosomes: every numbered
 * chromosome is drawn, so that one without a link shows as empty, and any other only when it has a link. */
export function linkChromosomes(majorchr: Record<string, number>, links: MethylationLink[]): Record<string, number> {
	const withLink = new Set(links.map(l => l.chr))
	return Object.fromEntries(Object.entries(majorchr).filter(([chr]) => /^(chr)?\d+$/i.test(chr) || withLink.has(chr)))
}

/** Read a dataset's links file, at startup: a bad file stops the dataset from loading, with the reason. */
export async function loadExpressionLinks(file: string): Promise<MethylationLink[]> {
	const text = await fs.promises.readFile(path.join(serverconfig.tpmasterdir, file), 'utf8')
	return parseExpressionLinks(text)
}

/** Read a dataset's file of the values behind its links, at startup: a bad file stops the dataset from loading, with
 * the reason. */
export async function loadExpressionLinkValues(file: string, links: MethylationLink[]): Promise<MethylationLinkValues> {
	const text = await fs.promises.readFile(path.join(serverconfig.tpmasterdir, file), 'utf8')
	return checkExpressionLinkValues(JSON.parse(text), links)
}

/** Throws unless the values have, for every link, the link's region and gene, with one value per sample. */
export function checkExpressionLinkValues(
	values: MethylationLinkValues,
	links: MethylationLink[]
): MethylationLinkValues {
	const at = 'expressionLinks values file'
	const n = values?.samples?.length
	if (!n || !Array.isArray(values.covariates)) throw new Error(`${at}: samples and covariates are required`)
	const check = (v: any, what: string, mayMiss = false) => {
		if (!Array.isArray(v) || v.length != n) throw new Error(`${at}: ${what} does not have ${n} values`)
		if (!v.every(x => Number.isFinite(x) || (mayMiss && x === null)))
			throw new Error(`${at}: ${what} has a value that is not a number`)
	}
	for (const c of values.covariates) check(c.values, `covariate ${c.name}`)
	for (const link of links) {
		const key = `${link.chr}:${link.start}-${link.stop}`
		check(values.regions?.[key]?.beta, `regions ${key} beta`, true)
		check(values.regions[key].domain, `regions ${key} domain`)
		check(values.expression?.[link.gene], `expression ${link.gene}`)
	}
	return values
}

/** The rows of a links file, see MethylationLink for its columns. Throws on a missing column or a value that is
 * not what its column holds, naming the line. */
export function parseExpressionLinks(text: string): MethylationLink[] {
	const lines = text.split(/\r?\n/).filter(l => l.trim() != '')
	if (lines.length < 2) throw new Error('expressionLinks file has no rows')
	const header = lines[0].split('\t')
	const required = ['chr', 'start', 'stop', 'gene', 'rho', 'delta_beta', 'score', 'n_cpg']
	for (const name of required) {
		if (!header.includes(name)) throw new Error(`expressionLinks file has no ${name} column`)
	}
	const links: MethylationLink[] = []
	for (const [i, line] of lines.slice(1).entries()) {
		const fields = line.split('\t')
		const at = `expressionLinks file line ${i + 2}`
		if (fields.length != header.length) throw new Error(`${at}: ${fields.length} fields, ${header.length} expected`)
		const get = (name: string) => fields[header.indexOf(name)]
		const num = (name: string) => {
			const v = get(name) === '' ? NaN : Number(get(name))
			if (!Number.isFinite(v)) throw new Error(`${at}: ${name} is not a number`)
			return v
		}
		const link: MethylationLink = {
			chr: get('chr'),
			start: num('start'),
			stop: num('stop'),
			gene: get('gene'),
			rho: num('rho'),
			deltaBeta: num('delta_beta'),
			score: num('score'),
			nCpg: num('n_cpg')
		}
		if (!link.chr || !link.gene) throw new Error(`${at}: chr and gene are required`)
		if (!(link.start >= 0 && link.stop > link.start)) throw new Error(`${at}: invalid start and stop`)
		if (header.includes('ccre')) {
			if (get('ccre') != '1' && get('ccre') != '0') throw new Error(`${at}: ccre is not 1 or 0`)
			link.ccre = get('ccre') == '1'
		}
		if (header.includes('distance')) link.distance = num('distance')
		if (header.includes('gene_part') && get('gene_part')) link.genePart = get('gene_part')
		if (header.includes('subset_samples')) {
			link.subsetSamples = num('subset_samples')
			if (!(Number.isInteger(link.subsetSamples) && link.subsetSamples > 0)) {
				throw new Error(`${at}: subset_samples is not a count`)
			}
			link.methDiff = num('meth_diff')
			link.featureDiff = num('feature_diff')
			// the subset is the second group, the other samples the first
			link.higherIn = link.featureDiff > 0 ? 'second' : 'first'
			if (header.includes('subset_sample_names')) {
				link.subsetSampleNames = get('subset_sample_names').split(',').filter(Boolean)
				if (link.subsetSampleNames.length != link.subsetSamples) {
					throw new Error(`${at}: subset_sample_names has ${link.subsetSampleNames.length} names, not subset_samples`)
				}
			}
		}
		links.push(link)
	}
	return links
}
