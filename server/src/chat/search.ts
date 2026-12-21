import type { GeneMatch, GeneDataTypeAvailability, OmnisearchResult, OmnisearchResultKey, SampleMatch } from '#types'
import { filterTerms } from '#src/termdb.server.init.ts'
import { copy_term } from '#src/termdb.js'
import { getSamplesByName } from '#routes/termdb.getSamplesByName.ts'
import { sampleHasPlainSlides } from '../routes/termdb.wsiBySample.ts'
import { authApi } from '#src/auth.js'
import { getDsAllowedTermTypes } from '../routes/termdb.config.ts'
import { GENE_EXPRESSION, DNA_METHYLATION } from '#types'
import { string2pos } from '#shared/common.js'
/** Determine which gene data types a dataset supports. Deliberately independent of the AI chat
 * pipeline (run_chat_pipeline): a synchronous, read-only capability probe for the mass omnisearch.
 * Gene expression and DNA methylation are read from getDsAllowedTermTypes() (the shared source of
 * truth); the gene variant sub-types (snvindel/cnv/svfusion) are read directly from ds.queries,
 * since getDsAllowedTermTypes() does not report them. */
export function getGeneDataTypes(ds: any): GeneDataTypeAvailability {
	const allowedTermTypes = getDsAllowedTermTypes(ds) as string[]
	const snvindel = Boolean(ds.queries?.snvindel)
	const cnv = Boolean(ds.queries?.cnv)
	const svfusion = Boolean(ds.queries?.svfusion)
	return {
		geneExpression: allowedTermTypes.includes(GENE_EXPRESSION),
		dnaMethylation: allowedTermTypes.includes(DNA_METHYLATION),
		snvindel,
		cnv,
		svfusion,
		// genome browser is offered whenever any genomic-alteration data type is available
		genomeBrowser: snvindel || cnv || svfusion,
		junction: Boolean(ds.queries?.junction)
	}
}

/** Handle a single mass omnisearch request: search dictionary variables and genes together, without
 * invoking the AI chat pipeline. Dictionary search reuses the dataset's term-search query (the same
 * path as the termdb findterm route); gene search uses searchGeneNames() below. */
export async function runOmnisearch(q: any, req: any, ds: any, genome: any): Promise<OmnisearchResult> {
	const prompt = typeof q.prompt == 'string' ? q.prompt.trim() : ''
	// The client decides which result kinds to search (client/mass/search/search.ts) and lists them in q.include
	// (see OmnisearchRequest). Without a list only the cheap searches run: sample search is an all-samples scan
	// and a coordinate needs the client's candidates, so each is searched only when explicitly listed.
	const include = new Set<OmnisearchResultKey>(q.include ?? DEFAULT_INCLUDE)

	// Dictionary variables — mirror trigger_findterm()'s DICTIONARY_VARIABLES path in server/src/termdb.js
	let terms: any[] = []
	let dictionaryTotal = 0
	if (include.has('dictionaryTerms')) {
		const str = prompt.toUpperCase()
		const found = (await ds.cohort.termdb.q.findTermByName(str, q.cohortStr || '', q.usecase, q.treeFilter)) || []
		const allTerms = filterTerms(req, ds, found.map(copy_term))
		dictionaryTotal = allTerms.length
		terms = allTerms.slice(0, MAX_DICT_MATCHES) // cap displayed terms; dictionaryTotal reports the full count
		for (const term of terms) {
			term.__ancestors = ds.cohort.termdb.q.getAncestorIDs(term.id)
			term.__ancestorNames = ds.cohort.termdb.q.getAncestorNames(term.id)
		}
	}

	// Genes — only search when the dataset has at least one gene data type to act on. The dataset-level
	// availability is the basis for the per-gene data types resolved below. Splice junction data counts only
	// when the genome browser has a region view (gbRestrictMode !== 'protein'), the only place it is shown.
	const datasetDataTypes = getGeneDataTypes(ds)
	const hasGeneData =
		datasetDataTypes.geneExpression ||
		datasetDataTypes.dnaMethylation ||
		datasetDataTypes.snvindel ||
		datasetDataTypes.cnv ||
		datasetDataTypes.svfusion ||
		(datasetDataTypes.junction && ds.queries?.gbRestrictMode !== 'protein')
	const allGeneNames = include.has('genes') && prompt && hasGeneData ? searchGeneNames(genome, prompt) : []
	const genesTotal = allGeneNames.length
	const geneNames = allGeneNames.slice(0, MAX_GENE_MATCHES) // cap displayed genes; genesTotal reports the full count
	// Resolve data types per gene (one gene may have e.g. SNV/indel data while another does not), and
	// resolve a default genomic coordinate for genes that can seed a genome browser (DNA methylation
	// region picker or the genome browser genomic view) so the client can seed the browser without a
	// separate genelookup request.
	const genes: GeneMatch[] = geneNames.map(gene => {
		const dataTypes = getGeneDataTypesForEachGene(ds, gene, datasetDataTypes)
		// resolve a default genomic coordinate for genes that can seed a genome browser: the DNA
		// methylation region picker and the genome browser's genomic view both need chr/start/stop
		// gbRestrictMode='protein' restricts the genome browser to the protein view (no genomic view), so the genomic
		// view needs no coordinate. The methylation region picker has its own genome browser and always needs one.
		const needsCoord =
			dataTypes.dnaMethylation ||
			((dataTypes.genomeBrowser || dataTypes.junction) && ds.queries?.gbRestrictMode !== 'protein')
		const coord = needsCoord ? getGeneCoord(genome, gene) : null
		return { gene, dataTypes, coord }
	})

	// Genomic coordinate typed as the prompt (e.g. "chr7:100000-200000") — resolved here (not on the
	// client) so string2pos and the genome object stay server-side. Only resolved when 'coord' is included, the
	// client sent candidate spellings (q.coordCandidates, i.e. its coordinate regex passed), AND the dataset has
	// a genome browser genomic view (snvindel/cnv/svfusion and gbRestrictMode !== 'protein').
	const coord =
		include.has('coord') &&
		(datasetDataTypes.genomeBrowser || datasetDataTypes.junction) &&
		ds.queries?.gbRestrictMode !== 'protein'
			? resolveCoordFromCandidates(q.coordCandidates, genome)
			: null

	// Samples — returns [] when the dataset does not allow displaying sample ids, or when 'samples' is not
	// included (not an Enter press). sampleTotal is the full match count (before the cap).
	const { matches: samples, total: sampleTotal } =
		include.has('samples') && prompt ? await searchSamples(req, ds, prompt) : { matches: [], total: 0 }

	// Per-type total match counts (before each type's display cap) so the client can show a
	// "Displaying N out of M" note when a type's results were truncated.
	const totals = { dictionaryTerms: dictionaryTotal, genes: genesTotal, samples: sampleTotal }

	// Will later add support for other NonDict terms such as genesets etc.
	return { dictionaryTerms: terms, genes: genes, coord, samples, totals }
}

/** Decide whether sample search may run for this request and, when the dataset restricts sample-level
 * access by role, the filter that limits results to the samples this user is authorized to see.
 * Returns { allowed, restrictFilter? } (restrictFilter is applied by searchSamples via get_samples).
 *
 * The sign-in gate (userCanAccessDsData) must pass first. Then:
 *   - Role-restricted datasets — those that define `ds.cohort.termdb.getAdditionalFilter` (e.g. profile):
 *       admin                                  -> allowed, no restriction (all samples)
 *       a role with an authorization filter    -> allowed, restricted to those samples (e.g. profile user's
 *         (non-empty authorized Sites)            authorized Sites, which for profile are 1:1 with samples)
 *       a role authorized for nothing          -> denied (e.g. profile public)
 *   - Other datasets — gated by the `displaySampleIds` policy (SJLife/TermdbTest -> true; a ds forbidding
 *     sample IDs -> false).
 *
 * Deliberately NOT used:
 *   - authApi.canDisplaySampleIds(): it only checks displaySampleIds is *defined* plus isUserLoggedIn, and
 *     that login check is a no-op on the /termdb/chat path, so it returns true regardless of role.
 *   - the "Data download"/"Sample View" supported-chart check: those charts are shown even when sign-in is
 *     required, and profile offers "Sample View" to non-admin users. */
function resolveSampleAccess(ds: any, req: any): { allowed: boolean; restrictFilter?: any } {
	if (!userCanAccessDsData(req)) return { allowed: false }

	let clientAuthResult: any = {}
	try {
		clientAuthResult = (authApi as any)?.getNonsensitiveInfo?.(req)?.clientAuthResult || {}
	} catch {
		clientAuthResult = {}
	}

	const getAdditionalFilter = ds?.cohort?.termdb?.getAdditionalFilter
	if (typeof getAdditionalFilter == 'function') {
		// Role-restricted dataset. The dataset — NOT a hardcoded role name — decides each role's scope via
		// getAdditionalFilter(clientAuthResult, cohort):
		//   - a filter with values  -> restricted to those samples (e.g. profile user's authorized Sites)
		//   - no filter (undefined) -> no site restriction for this role, i.e. the "unrestricted" role,
		//                              whatever it is named (admin, superuser, …)
		//   - an empty-value filter -> authorized for nothing (e.g. profile public)
		const restrictFilter = computeUnionAuthFilter(getAdditionalFilter, clientAuthResult)
		if (restrictFilter) return { allowed: true, restrictFilter } // restricted role (e.g. profile user)

		// No value-bearing filter: either an unrestricted role or a role authorized for nothing.
		// "Unrestricted" = the dataset returned no filter for at least one of this request's cohorts.
		const unrestricted = Object.keys(clientAuthResult).some(cohort => {
			try {
				return getAdditionalFilter({ clientAuthResult, activeCohort: cohort }) == undefined
			} catch {
				return false
			}
		})
		// An unrestricted role sees ALL samples, but only if the dataset's displaySampleIds policy also
		// permits this role to see sample IDs. (getAdditionalFilter returns "no filter" for BOTH e.g. the
		// admin role AND carereg's public role — displaySampleIds is what separates them: admin sees IDs,
		// carereg public does not.) An empty-value filter (profile public) falls through to deny.
		if (unrestricted && evalDisplaySampleIds(ds, clientAuthResult)) return { allowed: true }
		return { allowed: false }
	}

	// non-restricted dataset (no getAdditionalFilter, e.g. SJLife/TermdbTest/ProtectedTest): the
	// displaySampleIds policy alone decides. That policy is a per-dataset function of the role — it never
	// hardcodes a role name here.
	return { allowed: evalDisplaySampleIds(ds, clientAuthResult) }
}

/** Evaluate the dataset's displaySampleIds policy (a boolean or a function of the request's auth payload)
 * for this request. Fail closed (false) when it is undefined or throws. */
function evalDisplaySampleIds(ds: any, clientAuthResult: any): boolean {
	const displaySampleIds = ds?.cohort?.termdb?.displaySampleIds
	if (!displaySampleIds) return false
	try {
		return typeof displaySampleIds == 'function' ? !!displaySampleIds(clientAuthResult) : !!displaySampleIds
	} catch {
		return false
	}
}

/** For a role-restricted dataset, build the filter limiting results to the samples this request is
 * authorized for, by unioning the dataset's per-cohort getAdditionalFilter output (each cohort's authorized
 * Sites). An admin cohort yields no filter and an unauthorized role yields empty values; both are dropped.
 * Returns undefined when the request is authorized for nothing. Computing per cohort (rather than a single
 * activeCohort) is what makes this work in the /termdb/chat context, where activeCohort is not resolved. */
export function computeUnionAuthFilter(getAdditionalFilter: (arg: any) => any, clientAuthResult: any): any {
	const perCohort = Object.keys(clientAuthResult)
		.map(cohort => {
			try {
				return getAdditionalFilter({ clientAuthResult, activeCohort: cohort })
			} catch {
				return undefined
			}
		})
		// keep only filters that actually authorize something (a tvs with non-empty values)
		.filter((f: any) => f?.lst?.some((entry: any) => entry?.tvs?.values?.length))
	if (!perCohort.length) return undefined
	if (perCohort.length == 1) return perCohort[0]
	return { type: 'tvslst', in: true, join: 'or', lst: perCohort }
}

/** True when the request may access the dataset's (sample-level) data without an unmet sign-in. Mirrors
 * the "Data download requires sign-in" state so sample search is gated the same way that chart is:
 *   - open dataset (no required credential)                                  -> allow
 *   - sign-in required, no/expired session (e.g. a role with no valid demo   -> deny
 *     token, like SJLife role=public)
 *   - sign-in required, valid session but NEITHER a real authorization       -> deny
 *     payload NOR an authorized demo referer (e.g. a demo session carried
 *     into bare massnative — in-session, but that context is not authorized
 *     to use it)
 *   - sign-in required, valid session AND (a real authorization payload OR   -> allow
 *     the request comes from an authorized demo-token referer): a real login
 *     / profile admin, or a demo login such as SJLife role=user from
 *     /demo-login.html
 * `auth` defaults to the shared authApi; it is injectable so unit tests can exercise the sign-in branches. */
export function userCanAccessDsData(req: any, auth: any = authApi): boolean {
	const dslabel = req?.query?.dslabel
	// getRequiredCredForDsEmbedder returns the credential(s) the ds requires for this embedder, or undefined
	// for an open dataset (AuthApiOpen also returns undefined). No credential required -> freely accessible.
	const reqCred = auth?.getRequiredCredForDsEmbedder?.(dslabel, req?.query?.embedder)
	if (!reqCred?.length) return true
	// sign-in required: need a valid session for this ds's data route (getDsAuth reports insession per
	// ds/route for the current request's token/cookie). A role with no valid token (e.g. SJLife public) is
	// not in-session -> deny.
	const dsAuth = auth?.getDsAuth?.(req) || []
	const entry = dsAuth.find((a: any) => (a.dslabel == dslabel || a.dslabel == '*') && a.route == 'termdb')
	if (entry?.insession !== true) return false
	// in-session; allow only with real authorization or from an authorized demo referer:
	//  - real authorization payload (non-empty clientAuthResult), e.g. a production login or profile admin
	//  - the request is from a referer the ds's demoToken authorizes (getDsAuth sets demoTokenRoles when the
	//    referer matches, e.g. /demo-login.html or the ds portal). A demo session dragged into an
	//    unauthorized context (bare massnative) has neither and is denied.
	const clientAuthResult = auth?.getNonsensitiveInfo?.(req)?.clientAuthResult
	const hasRealAuth = !!clientAuthResult && Object.keys(clientAuthResult).length > 0
	const fromAuthorizedDemoReferer = Array.isArray(entry?.demoTokenRoles) && entry.demoTokenRoles.length > 0
	return hasRealAuth || fromAuthorizedDemoReferer
}

/** Match the prompt against sample names and aliases using the name->id map from getSamplesByName(). */
async function searchSamples(req: any, ds: any, prompt: string): Promise<{ matches: SampleMatch[]; total: number }> {
	// Fail closed if auth has not been initialized.
	if (!authApi) return { matches: [], total: 0 }

	// Gate + per-role restriction. `restrictFilter` is set only for a role-restricted dataset's non-admin
	// user (e.g. profile user), limiting the sample set to their authorized Sites; admin and non-restricted
	// datasets get no filter (all samples). We do NOT forward the middleware-injected q.filter — it resolves
	// the active cohort's role incorrectly on the /termdb/chat path and would exclude everyone; the filter
	// computed here (union across cohorts) is the correct restriction.
	const access = resolveSampleAccess(ds, req)
	if (!access.allowed) return { matches: [], total: 0 }

	const q2: any = access.restrictFilter ? { filter: access.restrictFilter } : {}
	const sampleName2Id = await getSamplesByName(q2, ds)
	const singleCellSamples = await getSingleCellSamples(ds, {
		filter: access.restrictFilter
	})
	const sampleAssayIndex = getSampleAssayIndex(ds)

	const str = prompt.toLowerCase()
	const collected: { name: string; v: any }[] = []
	let total = 0
	// ponytail: O(all samples) substring scan per keystroke; count every match for `total` (no early break)
	// but only collect up to the cap. Index the names if counting all matches gets slow on a large ds.
	for (const [name, v] of Object.entries(sampleName2Id as { [k: string]: any })) {
		if (!sampleMatches(name, v.aliases, str)) continue
		total++
		if (collected.length < MAX_SAMPLE_MATCHES) collected.push({ name, v })
	}
	// plain-slide probes for the capped matches only (never all samples), run
	// concurrently so the response waits ~one readdir round-trip, not up to ten
	// serial ones; a ds without queries.w2.wsiFolder answers false with no disk
	// access. ponytail: still walks the disk per request; cache a per-ds
	// slide-sample set (invalidated by wsiFolder mtime) if search-as-you-type
	// latency shows up on network storage.
	const slideFlags = await Promise.all(collected.map(m => sampleHasPlainSlides(ds, m.name)))
	const matches: SampleMatch[] = collected.map((m, i) => {
		const scSample = singleCellSamples.get(m.name.toLowerCase())
		const assays = sampleAssayIndex.get(String(m.name)) || []
		return {
			id: m.v.id,
			name: m.name,
			...(m.v.aliases?.length ? { aliases: m.v.aliases } : {}),
			...(scSample ? { singleCell: scSample } : {}),
			...(assays.length ? { assays } : {}),
			...(slideFlags[i] ? { wsimages: true } : {})
		}
	})
	return { matches, total }
}

/** Whether the name or an alias of a sample includes str, which is in lower case. */
function sampleMatches(name: string, aliases: string[] | undefined, str: string): boolean {
	if (name?.toLowerCase().includes(str)) return true
	return !!aliases?.some(alias => alias.toLowerCase().includes(str))
}

/** Index assay names by sample from the parsed track-list facet configuration. `validate_query_trackLst()`
 * loads trackLst.jsonFile into ds.queries.trackLst.facets during startup and removes jsonFile, so the
 * parsed facets are the runtime source of truth. Build this once per search rather than rescanning every
 * track for each matched sample. */
function getSampleAssayIndex(ds: any): Map<string, { facet: string; names: string[] }[]> {
	// `facets` is the in-memory facet configuration (typically loaded from trackLst.jsonFile at startup, or injected directly in tests).
	const facets = ds?.queries?.trackLst?.facets
	// Datasets without track facets have no assay metadata to index.
	if (!Array.isArray(facets)) return new Map()
	// Temporary index: sample name -> facet name -> unique assay names.
	// Example: "3416" -> Map("Test Facet" -> Set("Assay1")).
	const index = new Map<string, Map<string, Set<string>>>()
	// Visit each configured track facet once.
	for (const facet of facets) {
		// The outer result groups assays by this facet name.
		const facetName = String(facet?.name || '')
		// Ignore malformed or unnamed facets because they cannot be displayed.
		if (!facetName) continue
		// Each track describes one assay/sample track in this facet.
		for (const track of facet?.tracks || []) {
			// A track without both fields cannot contribute to a sample assay column.
			if (track?.sample == null || !track.assay) continue
			// Track-facet sample values are sample names, not numeric cohort IDs.
			const sampleName = String(track.sample)
			// Get the facet map for this sample, if one has already been created.
			let facetIndex = index.get(sampleName)
			if (!facetIndex) {
				// This sample is seen for the first time: create its facet-name map.
				facetIndex = new Map()
				// Store sampleName -> facetName -> assay names in the temporary index.
				index.set(sampleName, facetIndex)
			}
			// Get the assay set for this sample/facet pair, if it already exists.
			let assays = facetIndex.get(facetName)
			if (!assays) {
				// Use a Set so multiple tracks from one assay appear only once in the response.
				assays = new Set()
				// Store facetName -> unique assay names for this sample.
				facetIndex.set(facetName, assays)
			}
			// Add this track's assay to the sample/facet set.
			assays.add(String(track.assay))
		}
	}
	// Convert the temporary nested Map/Set index to the API shape:
	// sampleName -> [{ facet: facetName, names: [assayName, ...] }].
	return new Map(
		// Convert each sample's facet map into an array of response objects.
		[...index.entries()].map(([sampleName, facetIndex]) => [
			// Keep the original sample name as the lookup key.
			sampleName,
			// Convert each facet's Set of assays into a serializable string array.
			[...facetIndex.entries()].map(([facet, names]) => ({ facet, names: [...names] }))
		])
	)
}

/** Return the sample identifiers needed to open the single-cell viewer. The single-cell sample getter
 * is the source of truth because some cohort samples do not have single-cell data. */
async function getSingleCellSamples(ds: any, q: any): Promise<Map<string, { sID: string; eID?: string }>> {
	const get = ds?.queries?.singleCell?.samples?.get
	if (typeof get != 'function') return new Map()
	try {
		const result = await get(q)
		const samples = Array.isArray(result?.samples) ? result.samples : []
		const sampleMap = new Map<string, { sID: string; eID?: string }>()
		for (const sample of samples) {
			if (sample?.sample == null) continue
			const experiments = Array.isArray(sample.experiments) ? sample.experiments : []
			const defaultSelection = {
				sID: String(sample.sample),
				...(experiments[0]?.experimentID ? { eID: String(experiments[0].experimentID) } : {})
			}
			sampleMap.set(String(sample.sample).toLowerCase(), defaultSelection)
			for (const experiment of experiments) {
				if (experiment?.sampleName == null) continue
				sampleMap.set(String(experiment.sampleName).toLowerCase(), {
					sID: String(experiment.sampleName),
					...(experiment.experimentID ? { eID: String(experiment.experimentID) } : {})
				})
			}
		}
		return sampleMap
	} catch {
		// Single-cell availability is optional; a failed capability check must not hide sample search.
		return new Map()
	}
}
/** the result kinds searched when a request does not list any */
const DEFAULT_INCLUDE: OmnisearchResultKey[] = ['dictionaryTerms', 'genes']
const MAX_SAMPLE_MATCHES = 10
const MAX_GENE_MATCHES = 50
const MAX_DICT_MATCHES = 10

/** Resolve a typed genomic coordinate to { chr, start, stop } from the client-provided candidate spellings
 * (e.g. ["7:100000-200000", "chr7:100000-200000"]). The client (mass/search.ts) runs the shape regex and
 * the "chr" prefix toggling and only sends candidates when its regex passed; here we just run string2pos
 * against the genome, which validates the chromosome name and position range (returns null on invalid
 * input). Returns the first candidate that resolves, or null (including when no candidates were sent). */
function resolveCoordFromCandidates(candidates: any, genome: any): { chr: string; start: number; stop: number } | null {
	if (!genome || !Array.isArray(candidates)) return null
	for (const c of candidates) {
		if (typeof c != 'string') continue
		try {
			const coord = string2pos(c, genome, true)
			if (coord) return { chr: coord.chr, start: coord.start, stop: coord.stop }
		} catch {
			// try the next candidate spelling
		}
	}
	return null
}

/** Determine the gene data types available for a SPECIFIC gene in a dataset. This is the harness for
 * per-gene data-type filtering: e.g. one gene may have SNV/indel data while another does not.
 *
 * NOTE: the per-gene determination strategy is not yet implemented — every gene currently reports the
 * dataset-level availability (datasetDataTypes) as a placeholder. Add the per-gene filtering criteria
 * inside this function (e.g. consult assay availability such as gene panels or query results for `gene` and set each data
 * type to false when that gene lacks it). A fresh object is returned per gene so callers can safely
 * mutate/narrow it. */
function getGeneDataTypesForEachGene(
	_ds: any,
	_gene: string,
	datasetDataTypes: GeneDataTypeAvailability
): GeneDataTypeAvailability {
	// TODO: replace this dataset-level fallback with per-gene filtering using `ds` and `gene`. This could happen in case of gene panels, or if the dataset has only a subset of genes with SNV/indel data, etc.
	const dt = { ...datasetDataTypes }
	// keep genomeBrowser consistent with the (possibly narrowed) genomic-alteration flags for this gene
	dt.genomeBrowser = dt.snvindel || dt.cnv || dt.svfusion
	return dt
}

/** Match a search string to gene symbols via the genome's gene db. Copied from the shallow branch of
 * getResult() in server/src/gene.js so the omnisearch can resolve genes within this route instead of
 * the client making a separate genelookup request. Tries direct name, then alias, then isoform.
 * Returns gene-name strings, or [] for no match / invalid input (never throws). */
function searchGeneNames(genome: any, input: string): string[] {
	try {
		if (genome.genomicNameRegexp.test(input)) return [] // invalid character in gene name → no gene match
		const upper = input.toUpperCase()
		const byName = genome.genedb.getnameslike.all(upper + '%')
		if (byName.length) {
			byName.sort()
			return byName.map((i: any) => i.name)
		}
		// no direct name match, try alias
		if (genome.genedb.getNameByAlias) {
			const byAlias = genome.genedb.getNameByAlias.all(upper)
			if (byAlias.length) return byAlias.map((i: any) => i.name)
		}
		// no hit by alias; see if input is an isoform that maps to a symbol
		const byIsoform = genome.genedb.getnamebynameorisoform.get(input, input)
		if (byIsoform) return [byIsoform.name]
		return []
	} catch {
		return []
	}
}

/** Resolve a gene symbol to its default genomic coordinate { chr, start, stop } from the genome's gene
 * db. Copied from the deep branch of getResult() in server/src/gene.js (including its stop-- gene-model
 * adjustment), then merges the gene's isoform models into loci with gmlst2loci() and returns the first
 * locus — mirroring the client's previous behavior (gene2loci → loci[0]) so a gene whose isoforms span
 * discontinuous loci opens the genome browser at the same region as before. Lets the omnisearch seed a
 * genome browser track without a separate genelookup request. `gene` is already a resolved symbol (from
 * searchGeneNames). Returns null if it cannot be resolved. */
export function getGeneCoord(genome: any, gene: string): { chr: string; start: number; stop: number } | null {
	try {
		const rows = genome.genedb.getjsonbyname.all(gene)
		if (!rows?.length) return null
		// build the gmlst as getResult()'s deep branch does (parse each gene model, adjust stop)
		const gmlst = rows.map((r: any) => {
			const m = JSON.parse(r.genemodel)
			m.stop-- // match getResult()'s stop-- (gene models are stored with a not-included stop)
			return m
		})
		const locus = gmlst2loci(gmlst)[0]
		if (!locus?.chr || !Number.isInteger(locus.start) || !Number.isInteger(locus.stop)) return null
		return { chr: locus.chr, start: locus.start, stop: locus.stop }
	} catch {
		return null
	}
}

/** Merge a gene's isoform models into non-overlapping loci. Copied verbatim from gmlst2loci() in
 * client/src/client.js (which is client-only and cannot be imported server-side) so the omnisearch's
 * coordinate resolution matches the client's previous behavior: isoforms overlapping on the same chr
 * are merged, and isoforms on discontinuous loci yield more than one entry (first locus is used). */
function gmlst2loci(gmlst: any[]): { name: string; chr: string; start: number; stop: number }[] {
	const locs: { name: string; chr: string; start: number; stop: number }[] = []
	for (const f of gmlst) {
		let nooverlap = true
		for (const r of locs) {
			if (f.chr == r.chr && Math.max(f.start, r.start) < Math.min(f.stop, r.stop)) {
				r.start = Math.min(r.start, f.start)
				r.stop = Math.max(r.stop, f.stop)
				nooverlap = false
			}
		}
		if (nooverlap) {
			locs.push({ name: f.isoform, chr: f.chr, start: f.start, stop: f.stop })
		}
	}
	return locs
}
