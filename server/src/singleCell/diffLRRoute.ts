import fs from 'fs'
import type {
	DiffLREntry,
	DiffLRFullResponse,
	DiffLRPreAnalysisResponse,
	DiffLRRequest,
	DiffLRSampleCounts,
	RoutePayload,
	RouteApi,
	SingleCellLR
} from '#types'
import { DiffLRLevels, LRFeatureTypes } from '#types'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import { formatElapsedTime, sampleLimitAlert } from '#shared'
import { validBoolean, validGenomeDs, validString } from '#routes/common.ts'
import type { DiffLRCacheResult } from '#routes/types.ts'
import { genomes } from '#src/initGenomesDs.js'
import { mayLog } from '#src/helpers.ts'
import { renderVolcano } from '#src/renderVolcano.ts'
import { id2sampleRef } from '#src/termdb.matrix.ts'
import { cacheOrRecompute } from '#src/utils/cacheOrRecompute.ts'
import {
	buildGroupValues,
	droppedSamplesAlert,
	canonicalizeSamplelst,
	resolveGroups,
	sampleFilterScope,
	withResolvedGroups
} from '#src/utils/sampleGroups.ts'
import { ITEM_SEPARATOR } from './validateLR.ts'

/*
 termdb/singleCell/diffLR — differential cell-cell communication between two groups of samples: each ligand-receptor
 feature of a matrix of ds.queries.singleCell.LR (see validateLR.ts) is tested for a difference of its
 per-sample value between the groups, for a volcano plot.

 Flow, as the other two-group analyses (routes/termdb.diffSplice.ts):
   init → preAnalysis, or getDiffLRCacheResult → cacheOrRecompute → runDiffLRFresh → rust/src/diffLR.rs

 - The features tested are the rows of the matrix of the feature type, between the cell groups of the level,
   and of the chosen sender and receiver: getScopeItems()
 - The samples of a group are those with a value in the matrix that the request may read. A patient with
   several samples in a group has one of them tested, unless the request asks for all:
   resolveDiffLRSampleGroups()
 - No covariates. The test takes the samples of a group as independent
*/

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated; the route is only set up when at least one ds has a ligand-receptor matrix
	get init() {
		return hasLRMatrixDs(genomes) ? init : null
	},
	request: {
		typeId: 'DiffLRRequest',
		checker: validDiffLRRequest
	},
	response: { typeId: 'DiffLRResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/singleCell/diffLR',
	methods: {
		get: payload,
		post: payload
	}
}

/** a feature is tested when its value is above 0 in at least this many samples of the two groups together */
export const DEFAULT_MIN_DETECTED = 10
/** fewest samples of a group, and fewest values of a group for a feature to be tested */
export const MIN_GROUP_SAMPLES = 3

export function hasLRMatrixDs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some((ds: any) => Object.keys(ds.queries?.singleCell?.LR?.matrixInfo || {}).length)
	)
}

/** checks the settings of the analysis and fills in their defaults, so that a request with a default left out
 * has the same cache key as one that states it. The sample groups are checked when they are resolved */
export function validDiffLRRequest(input): Partial<DiffLRRequest> {
	if (!LRFeatureTypes.includes(input.featureType)) throw `featureType must be one of ${LRFeatureTypes.join(', ')}`
	const level = input.level === undefined ? 'lineage' : input.level
	if (!DiffLRLevels.includes(level)) throw `level must be one of ${DiffLRLevels.join(', ')}`
	const minDetected = input.minDetected === undefined ? DEFAULT_MIN_DETECTED : input.minDetected
	if (!Number.isInteger(minDetected) || minDetected < 1) throw 'minDetected must be a positive integer'
	if (!Array.isArray(input.samplelst?.groups) || input.samplelst.groups.length != 2)
		throw 'samplelst.groups must be two sample groups'
	const preAnalysis = validBoolean(input.preAnalysis, 'preAnalysis must be a boolean')
	if (!preAnalysis && (typeof input.volcanoRender != 'object' || !input.volcanoRender))
		throw 'volcanoRender must be an object'
	const valid: Partial<DiffLRRequest> = {
		...validGenomeDs(input),
		featureType: input.featureType,
		level,
		minDetected,
		allSamples: validBoolean(input.allSamples, 'allSamples must be a boolean'),
		preAnalysis
	}
	for (const k of ['source', 'target'] as const) {
		if (input[k] !== undefined) valid[k] = validString(input[k], `${k} must be a non-empty string`)
	}
	return valid
}

export function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		try {
			const q = req.query as DiffLRRequest
			const ds = genomes[q.genome]?.datasets?.[q.dslabel]
			if (!ds) throw new Error('invalid genome or dataset name')

			if (q.preAnalysis) {
				res.send(await getPreAnalysis(q, ds))
				return
			}

			const { result, cacheId } = await getDiffLRCacheResult(q, ds)
			const rendered = await renderVolcano<DiffLREntry>(result.rows, q.volcanoRender)
			rendered.cacheId = cacheId

			// no row was tested, which the skip counts tell apart from no row being significant
			if (rendered.totalRows === 0) {
				const skipped = Object.entries(result.skipped)
				throw new Error(
					'No ligand-receptor feature could be tested. Try selecting more samples or lowering the minimum number of samples with the feature.' +
						(skipped.length
							? ` Features not tested: ${skipped.map(([reason, n]) => `${reason}=${n}`).join(', ')}.`
							: '')
				)
			}

			res.send({
				data: rendered,
				sample_size1: result.sample_size1,
				sample_size2: result.sample_size2,
				...(result.repeatedSamples ? { repeatedSamples: result.repeatedSamples } : {}),
				...(result.sampleAlert ? { sampleAlert: result.sampleAlert } : {}),
				skipped: result.skipped,
				pseudocount: result.pseudocount
			} satisfies DiffLRFullResponse)
		} catch (e: any) {
			res.status(e.status || 500).send({ status: 'error', error: e.message || e, code: e.code })
			if (e instanceof Error && e.stack) console.log(e)
		}
	}
}

/** the number of samples of each group that would be tested, and why a run would be refused: the client
 * hides its "Run" button when there is an alert */
async function getPreAnalysis(q: DiffLRRequest, ds: any): Promise<DiffLRPreAnalysisResponse> {
	const { samples } = getMatrix(q, ds.queries?.singleCell?.LR)
	const groups = await resolveDiffLRSampleGroups(q, samples, ds)
	return {
		data: { [groups.name1]: groups.group1names.length, [groups.name2]: groups.group2names.length },
		...(groups.repeatedSamples ? { repeatedSamples: groups.repeatedSamples } : {}),
		...(groups.alerts.length ? { alert: groups.alerts.join(' | ') } : {}),
		...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {})
	}
}

/** the settings that the result depends on: the cache key */
function keyInputs(req: DiffLRRequest, fileVersion: string) {
	return {
		genome: req.genome,
		dslabel: req.dslabel,
		samplelst: canonicalizeSamplelst(req.samplelst),
		featureType: req.featureType,
		level: req.level,
		source: req.source ?? null,
		target: req.target ?? null,
		minDetected: req.minDetected,
		allSamples: !!req.allSamples,
		fileVersion
	}
}

/** the result of a run, read from the cache or computed. Exported so that another route can use the rows of a
 * run without running it again */
export async function getDiffLRCacheResult(
	req: DiffLRRequest,
	ds: any
): Promise<{ result: DiffLRCacheResult; cacheId: string }> {
	const LR = ds.queries?.singleCell?.LR
	const matrix = getMatrix(req, LR)
	const items = getScopeItems(req, LR)
	// the size and time of the matrix file, so that a result is not kept past a new build of the file
	const stat = await fs.promises.stat(matrix.file)
	// the cache key holds the samples of the groups, also for a group that is defined by a filter
	req = await withResolvedGroups(req, ds)
	const { result, cacheId } = await cacheOrRecompute<ReturnType<typeof keyInputs>, DiffLRCacheResult>({
		computeArgument: keyInputs(req, `${stat.size}.${stat.mtimeMs}`),
		cacheScope: sampleFilterScope(req, ds),
		cacheSubdir: 'diffLR',
		computeFresh: () => runDiffLRFresh(req, ds, matrix, items)
	})
	return { result, cacheId }
}

type Matrix = { file: string; items: Set<string>; samples: Set<string> }

/** the matrix of the request's feature type */
function getMatrix(req: DiffLRRequest, LR?: SingleCellLR): Matrix {
	const matrixInfo = LR?.matrixInfo
	// the feature type is from the request: only an own key of matrixInfo names a matrix
	if (!matrixInfo || !Object.hasOwn(matrixInfo, req.featureType))
		throw new Error(`no ligand-receptor data of feature type ${req.featureType}`)
	return matrixInfo[req.featureType]!
}

/** The rows of the matrix that the request asks to test: those between the cell groups of the level, sent by
 * source and received by target when given.
 * - lineage level: the groups without a parent
 * - subtype level: the subtypes, and the lineages that have none
 * A chosen source or target is a group of the level, or at the subtype level a lineage, for its subtypes. */
export function getScopeItems(req: DiffLRRequest, LR: SingleCellLR): string[] {
	const parent = new Map(LR.groupLst!.map(g => [g.name, g.parent]))
	for (const k of ['source', 'target'] as const) {
		if (req[k] !== undefined && !parent.has(req[k]!)) throw new Error(`unknown cell group: ${req[k]}`)
	}
	const withSubtypes = new Set([...parent.values()].filter(Boolean))
	const inLevel = (g: string) => (req.level == 'subtype' ? !withSubtypes.has(g) : !parent.get(g))
	const isChosen = (g: string, chosen?: string) => chosen === undefined || g == chosen || parent.get(g) == chosen
	const items = [...getMatrix(req, LR).items].filter(item => {
		const [source, target] = item.split(ITEM_SEPARATOR)
		return inLevel(source) && inLevel(target) && isChosen(source, req.source) && isChosen(target, req.target)
	})
	if (!items.length) throw new Error('no ligand-receptor feature between the chosen cell groups at this level')
	return items
}

/** runs rust/src/diffLR.rs on its input and gives its output. Rejects with what the program reports
 * when it cannot run the input */
type RunScript = (input: object) => Promise<any>
const runScript: RunScript = async input => JSON.parse(await run_rust('diffLR', JSON.stringify(input)))

/** run: injectable so that unit tests do not need the program and a matrix file */
export async function runDiffLRFresh(
	req: DiffLRRequest,
	ds: any,
	matrix: Matrix,
	items: string[],
	run: RunScript = runScript
): Promise<DiffLRCacheResult> {
	const groups = await resolveDiffLRSampleGroups(req, matrix.samples, ds)
	// also checked here, as a request may come without the pre-analysis
	if (groups.alerts.length) throw new Error(groups.alerts.join(' | '))

	const t0 = Date.now()
	const out = await run({
		hdf5_file: matrix.file,
		group1: groups.group1names,
		group2: groups.group2names,
		items,
		min_detected: req.minDetected,
		min_group_values: MIN_GROUP_SAMPLES
	})
	mayLog(
		`diffLR ${req.featureType}: ${groups.group1names.length} vs ${groups.group2names.length} samples,`,
		`${out.items.length} of ${items.length} features tested,`,
		formatElapsedTime(Date.now() - t0)
	)

	const interactions = ds.queries.singleCell.LR.interactions
	const rows: DiffLREntry[] = out.items.map((item: string, i: number) => {
		const [source, target, feature] = item.split(ITEM_SEPARATOR)
		const interaction = req.featureType == 'interaction' ? interactions.get(feature) : undefined
		return {
			source,
			target,
			feature,
			...(interaction ? { name: interaction.name, pathway: interaction.pathway } : {}),
			n1: out.n1[i],
			n2: out.n2[i],
			mean1: out.mean1[i],
			mean2: out.mean2[i],
			detected1: out.detected1[i],
			detected2: out.detected2[i],
			delta_mean: out.delta_mean[i],
			fold_change: out.fold_change[i],
			original_p_value: out.original_p_value[i],
			adjusted_p_value: out.adjusted_p_value[i]
		}
	})
	return {
		rows,
		sample_size1: groups.group1names.length,
		sample_size2: groups.group2names.length,
		...(groups.repeatedSamples ? { repeatedSamples: groups.repeatedSamples } : {}),
		...(groups.sampleAlert ? { sampleAlert: groups.sampleAlert } : {}),
		skipped: out.skipped,
		pseudocount: out.pseudocount
	}
}

export type DiffLRSampleGroups = {
	/** names of the two groups, and of their samples that are tested */
	name1: string
	name2: string
	group1names: string[]
	group2names: string[]
	/** samples left out as another sample of the same patient is tested; absent when none */
	repeatedSamples?: DiffLRSampleCounts
	/** why the groups cannot be compared; empty when they can */
	alerts: string[]
	/** set when samples were dropped from both groups, see droppedSamplesAlert(): the groups are compared without them */
	sampleAlert?: string
}

/** The samples of the two groups that are tested: those with a value in the matrix (eligible) that the request
 * may read, one per patient unless the request asks for all. A group may be defined by a filter, and a group of
 * patients stands for their samples. */
export async function resolveDiffLRSampleGroups(
	req: DiffLRRequest,
	eligible: Set<string>,
	ds: any
): Promise<DiffLRSampleGroups> {
	if (req.samplelst?.groups?.length != 2) throw new Error('.samplelst.groups.length!=2')
	const groups = await resolveGroups(req.samplelst.groups, req, ds)
	const names: string[][] = []
	const repeated: number[] = []
	const dropped: string[][] = []
	for (const [i, g] of groups.entries()) {
		if (!(g.values?.length >= 1)) throw new Error(`samplelst.groups[${i}].values.length<1`)
		const built = await buildGroupValues(g.values, eligible, ds, null, null, null, null, req.__protected__)
		const all = built.names
		dropped.push(built.dropped)
		const tested = req.allSamples ? all : onePerPatient(all, ds)
		names.push(tested)
		repeated.push(all.length - tested.length)
	}
	const [name1, name2] = groups.map(g => g.name)

	const noun = ds.cohort?.termdb?.uiLabels?.samples || 'samples'
	const alerts: string[] = []
	for (const [i, name] of [name1, name2].entries()) {
		if (names[i].length < MIN_GROUP_SAMPLES)
			alerts.push(
				`Group "${name}" has ${names[i].length} ${noun} with cell-cell communication data, and at least ${MIN_GROUP_SAMPLES} are needed.`
			)
	}
	const inGroup1 = new Set(names[0])
	const common = names[1].filter(n => inGroup1.has(n)).length
	if (common) alerts.push(`Common samples found between both groups: ${common} sample${common == 1 ? '' : 's'}`)
	const limitAlert = sampleLimitAlert(names[0].length + names[1].length, noun)
	if (limitAlert) alerts.push(limitAlert)

	// absent when no sample was dropped
	const sampleAlert = droppedSamplesAlert(dropped, ds)
	return {
		name1,
		name2,
		group1names: names[0],
		group2names: names[1],
		...(repeated[0] || repeated[1] ? { repeatedSamples: { [name1]: repeated[0], [name2]: repeated[1] } } : {}),
		alerts,
		...(sampleAlert ? { sampleAlert } : {})
	}
}

/** One sample of each patient: the first by name, numbers in a name compared as numbers, so that the choice
 * does not depend on the order of the samples in a group. The patient of a sample is its farthest ancestor;
 * a sample without ancestors is its own patient. */
export function onePerPatient(names: string[], ds: any): string[] {
	const byPatient = new Map<string, string>()
	for (const name of [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
		const ancestors = id2sampleRef(ds.cohort.termdb.q.sampleName2id(name), ds)?.ancestors
		const patient = ancestors?.length
			? `ancestor ${ancestors.reduce((a, b) => (b.distance > a.distance ? b : a)).ancestor_id}`
			: `sample ${name}`
		if (!byPatient.has(patient)) byPatient.set(patient, name)
	}
	return [...byPatient.values()]
}
