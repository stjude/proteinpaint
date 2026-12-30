import type { LlmConfig, DbRows } from '#types'
import type Database from 'better-sqlite3'
import {
	extractGenesFromPrompt,
	phrase2entitytw,
	collectLeaves,
	evaluateFilterTerm,
	parse_survival_terms_from_db
} from './utils.ts'
import { generateFilterTerm } from './filter.ts'
import { getGeneCoord } from './search.ts'
import { route_to_appropriate_llm_provider } from './routeAPIcall.ts'
import type {
	Scaffold,
	SummaryScaffold,
	GenomeBrowserScaffold,
	DEScaffold,
	SurvivalScaffold,
	HierarchicalScaffold,
	Entity,
	Phrase2EntityResult,
	DEPhrase2EntityResult,
	PrebuiltScatterPhrase2EntityResult,
	HierPhrase2EntityResult,
	SurvivalPhrase2EntityResult,
	CoxScaffold,
	CoxPhrase2EntityResult,
	MsgToUser,
	MatrixScaffold,
	PrebuiltScatterScaffold,
	FilterTreeResult,
	SummaryPhrase2EntityResult
} from './scaffoldTypes.ts'
import { isMsgToUser } from './scaffoldTypes.ts'
import { mayLog } from '#src/helpers.ts'
import { TermTypes } from '#types'
import assert from 'assert'

export async function phrase2entity(
	scaffold: Scaffold,
	plotType: string,
	llm: LlmConfig,
	genes_list: string[],
	dataset_json: any,
	ds: any,
	genome: any,
	db: Database.Database
): Promise<MsgToUser | Phrase2EntityResult | { type: 'plot'; plot: any }> {
	if (plotType === 'summary') {
		const scaffoldResult = scaffold as SummaryScaffold
		type TwJob = { key: 'tw1' | 'tw2' | 'tw3'; phrase: string }
		const twJobs: TwJob[] = [{ key: 'tw1', phrase: scaffoldResult.tw1 }]
		if (scaffoldResult.tw2) twJobs.push({ key: 'tw2', phrase: scaffoldResult.tw2 })
		if (scaffoldResult.tw3) twJobs.push({ key: 'tw3', phrase: scaffoldResult.tw3 })

		const [twResults, parseFilterResult] = await Promise.all([
			Promise.all(twJobs.map(j => phrase2entitytw(j.phrase, llm, genes_list, dataset_json, ds, genome))),
			scaffoldResult.filter ? evaluateFilterTerm(scaffoldResult.filter, llm) : Promise.resolve(undefined)
		])
		const summ_term = {} as SummaryPhrase2EntityResult
		for (let i = 0; i < twJobs.length; i++) {
			const result = twResults[i]
			if ('type' in result && result.type === 'text') return result
			mayLog(`Validation result for ${twJobs[i].key}: `, result)
			summ_term[twJobs[i].key] = [result as Entity]
		}

		if (scaffoldResult.filter) {
			mayLog(`Parsed filter tree:`, JSON.stringify(parseFilterResult, null, 2))
			if (isMsgToUser(parseFilterResult)) return parseFilterResult
			const leafPhrases = collectLeaves((parseFilterResult as FilterTreeResult).tree)
			const leafResults = await Promise.all(
				leafPhrases.map(leaf => phrase2entitytw(leaf.phrase, llm, genes_list, dataset_json, ds, genome))
			)
			summ_term.filter = []
			for (let i = 0; i < leafResults.length; i++) {
				const filterTw = leafResults[i]
				mayLog('filterTw: ', filterTw)
				if ('type' in filterTw && filterTw.type === 'text') return filterTw
				const filterEntity = filterTw as Entity
				if (leafPhrases[i].logicalOperator) filterEntity.logicalOperator = leafPhrases[i].logicalOperator
				summ_term.filter.push(filterEntity)
			}
			mayLog('Validation result for filter term: ', JSON.stringify(summ_term.filter))
		}
		return summ_term
	} else if (plotType === 'dge') {
		const scaffoldResult = scaffold as DEScaffold
		const dge_term: DEPhrase2EntityResult = {
			filter1: [],
			filter2: []
		}

		type FilterJob = { key: 'filter1' | 'filter2' | 'filter'; phrase: string }
		const filterJobs: FilterJob[] = [
			{ key: 'filter1', phrase: scaffoldResult.filter1 },
			{ key: 'filter2', phrase: scaffoldResult.filter2 }
		]
		if (scaffoldResult.filter) filterJobs.push({ key: 'filter', phrase: scaffoldResult.filter })
		// Wave 1: Prase all filter phrases into trees concurrently
		const parseResults = await Promise.all(filterJobs.map(j => evaluateFilterTerm(j.phrase, llm)))

		//Wave 2: Flatten every tree's leaves into one combined job list, tagged by which filter they came from
		type LeafJob = { key: 'filter1' | 'filter2' | 'filter'; phrase: string; logicalOperator?: '&' | '|' }
		const leafJobs: LeafJob[] = []
		for (let i = 0; i < filterJobs.length; i++) {
			const parseFilterResult = parseResults[i]
			if (isMsgToUser(parseFilterResult)) return parseFilterResult
			const leaves = collectLeaves((parseFilterResult as FilterTreeResult).tree)
			for (const leaf of leaves)
				leafJobs.push({ key: filterJobs[i].key, phrase: leaf.phrase, logicalOperator: leaf.logicalOperator })
		}

		const leafResults = await Promise.all(
			leafJobs.map(j => phrase2entitytw(j.phrase, llm, genes_list, dataset_json, ds, genome))
		)
		const byKey: Record<'filter1' | 'filter2' | 'filter', Entity[]> = { filter1: [], filter2: [], filter: [] }
		for (let i = 0; i < leafResults.length; i++) {
			const filterTw = leafResults[i]
			if ('type' in filterTw && filterTw.type === 'text') return filterTw
			const filterEntity = filterTw as Entity
			if (leafJobs[i].logicalOperator) filterEntity.logicalOperator = leafJobs[i].logicalOperator
			byKey[leafJobs[i].key].push(filterEntity)
		}

		dge_term.filter1 = byKey.filter1
		mayLog('Validation result for filter1 term:', JSON.stringify(dge_term.filter1))
		dge_term.filter2 = byKey.filter2
		mayLog('Validation result for filter2 term:', JSON.stringify(dge_term.filter2))
		if (scaffoldResult.filter) {
			dge_term.filter = byKey.filter
			mayLog('Validation result for optional filter term:', JSON.stringify(dge_term.filter))
		}
		if (scaffoldResult.method) {
			const method = scaffoldResult.method.toLowerCase()
			if (method === 'edger' || method === 'limma' || method === 'wilcoxon') {
				dge_term.method = method
			}
		}
		return dge_term
	} else if (plotType === 'survival') {
		const scaffoldResult = scaffold as SurvivalScaffold

		const termPromise: Promise<string | DbRows[] | null | MsgToUser> = scaffoldResult.term
			? find_survival_terms(scaffoldResult.term, llm, db)
			: parse_survival_terms_from_db(db).then(({ db_rows }) => db_rows)

		const [term2Entity, termResult, parseFilterResult] = await Promise.all([
			phrase2entitytw(scaffoldResult.term2, llm, genes_list, dataset_json, ds, genome),
			termPromise,
			scaffoldResult.filter ? evaluateFilterTerm(scaffoldResult.filter, llm) : Promise.resolve(undefined)
		])

		//term 2 (Required stratification variable)
		if ('type' in term2Entity && term2Entity.type === 'text') {
			return term2Entity
		}
		mayLog('Validation result for survival term2:', term2Entity)

		const survival_term: SurvivalPhrase2EntityResult = {
			term2: term2Entity as Entity
		}

		// Resolve term (OPTIONAL survival type)
		if (scaffoldResult.term) {
			const resolved = termResult
			if (resolved === null) {
				return { type: 'text', text: 'No survival terms available in this dataset.' }
			} else if (typeof resolved === 'object' && 'type' in resolved) {
				return resolved // MsgToUser
			}
			// string = matched single term; DbRows[] = ambiguous, list for user disambiguation
			survival_term.term = resolved
		} else {
			// term not named in prompt; send full list to client so user can pick
			const db_rows = termResult as DbRows[]
			if (db_rows.length === 0) {
				return { type: 'text', text: 'No survival terms available in this dataset.' }
			}
			survival_term.term = db_rows
		}

		// Resolve filter (OPTIONAL cohort filter)
		if (scaffoldResult.filter) {
			if (isMsgToUser(parseFilterResult)) return parseFilterResult
			const leaves = collectLeaves((parseFilterResult as FilterTreeResult).tree)
			const leafResults = await Promise.all(
				leaves.map(leaf => phrase2entitytw(leaf.phrase, llm, genes_list, dataset_json, ds, genome))
			)
			const filterValues: Entity[] = []
			for (let i = 0; i < leafResults.length; i++) {
				const filterTw = leafResults[i]
				if ('type' in filterTw && filterTw.type === 'text') return filterTw // MsgToUser
				const filterEntity = filterTw as Entity
				if (leaves[i].logicalOperator) filterEntity.logicalOperator = leaves[i].logicalOperator
				filterValues.push(filterEntity)
			}
			survival_term.filter = filterValues
			mayLog('Validation result for survival filter:', JSON.stringify(survival_term.filter))
		}
		return survival_term
	} else if (plotType === 'cox') {
		const scaffoldResult = scaffold as CoxScaffold

		const [resolvedOutcome, independentResults, filterTree] = await Promise.all([
			find_survival_terms(scaffoldResult.outcome, llm, db),
			Promise.all(
				scaffoldResult.independent.map(phrase => phrase2entitytw(phrase, llm, genes_list, dataset_json, ds, genome))
			),
			scaffoldResult.filter ? evaluateFilterTerm(scaffoldResult.filter, llm) : Promise.resolve(undefined)
		])
		if (resolvedOutcome === null) {
			return { type: 'text', text: 'No survival terms available in this dataset.' }
		}
		if (isMsgToUser(resolvedOutcome)) return resolvedOutcome
		if (!Array.isArray(resolvedOutcome) && typeof resolvedOutcome !== 'string')
			return { type: 'text', text: 'Cox regression requires one unambiguous survival outcome.' }

		// independent (REQUIRED predictor variables)
		const independentEntities: Entity[] = []
		for (const entity of independentResults) {
			if ('type' in entity && entity.type === 'text') return entity
			independentEntities.push(entity as Entity)
		}
		const coxTerm: CoxPhrase2EntityResult = {
			outcome: resolvedOutcome,
			independent: independentEntities
		}

		//filter (OPTIONAL cohort filter)
		if (scaffoldResult.filter) {
			if (isMsgToUser(filterTree)) return filterTree
			const leaves = collectLeaves((filterTree as FilterTreeResult).tree)
			const leafResults = await Promise.all(
				leaves.map(leaf => phrase2entitytw(leaf.phrase, llm, genes_list, dataset_json, ds, genome))
			)
			const filterValues: Entity[] = []
			for (let i = 0; i < leafResults.length; i++) {
				const filterTw = leafResults[i]
				if ('type' in filterTw && filterTw.type === 'text') return filterTw // MsgToUser
				const filterEntity = filterTw as Entity
				if (leaves[i].logicalOperator) filterEntity.logicalOperator = leaves[i].logicalOperator
				filterValues.push(filterEntity)
			}
			coxTerm.filter = filterValues
			mayLog('Validation result for cox filter:', JSON.stringify(coxTerm.filter))
		}
		return coxTerm
	} else if (plotType === 'matrix') {
		const scaffoldResult = scaffold as MatrixScaffold
		assert(scaffoldResult.twLst.length > 0) // 'At least one term is required for matrix plot'

		const [twLstResults, divideByEntity, parseFilterResult] = await Promise.all([
			Promise.all(
				scaffoldResult.twLst.map(phrase => phrase2entitytw(phrase, llm, genes_list, dataset_json, ds, genome))
			),
			scaffoldResult.divideBy
				? phrase2entitytw(scaffoldResult.divideBy, llm, genes_list, dataset_json, ds, genome)
				: Promise.resolve(undefined),
			scaffoldResult.filter ? evaluateFilterTerm(scaffoldResult.filter, llm) : Promise.resolve(undefined)
		])

		// Convert each term in twLst to an entity
		const twLstEntities: Entity[] = []
		for (let i = 0; i < twLstResults.length; i++) {
			const twEntity = twLstResults[i]
			if ('type' in twEntity && twEntity.type === 'text') return twEntity // MsgToUser
			mayLog(`Validation result for term${i + 1} "${scaffoldResult.twLst[i]}":`, twEntity)
			twLstEntities.push(twEntity as Entity)
		}

		const matrix_term: Phrase2EntityResult = {
			twLst: twLstEntities
		}

		// divideBy (OPTIONAL)
		if (scaffoldResult.divideBy) {
			if (divideByEntity && 'type' in divideByEntity && divideByEntity.type === 'text') {
				return divideByEntity // MsgToUser
			}
			mayLog(`Validation result for divideBy "${scaffoldResult.divideBy}":`, divideByEntity)
			matrix_term.divideBy = divideByEntity as Entity
		}

		// filter (OPTIONAL)
		if (scaffoldResult.filter) {
			if (isMsgToUser(parseFilterResult)) return parseFilterResult
			mayLog('Parsed filter tree:', JSON.stringify(parseFilterResult, null, 2))
			const leaves = collectLeaves((parseFilterResult as FilterTreeResult).tree)
			const leafResults = await Promise.all(
				leaves.map(leaf => phrase2entitytw(leaf.phrase, llm, genes_list, dataset_json, ds, genome))
			)
			const filterValues: Entity[] = []
			for (let i = 0; i < leafResults.length; i++) {
				const filterTw = leafResults[i]
				if ('type' in filterTw && filterTw.type === 'text') return filterTw // MsgToUser
				const filterEntity = filterTw as Entity
				if (leaves[i].logicalOperator) filterEntity.logicalOperator = leaves[i].logicalOperator
				filterValues.push(filterEntity)
			}
			matrix_term.filter = filterValues
			mayLog('Validation result for filter term:', JSON.stringify(matrix_term.filter))
		}
		return matrix_term
	} else if (plotType === 'prebuiltscatter') {
		const scaffoldResult = scaffold as PrebuiltScatterScaffold
		const scatter_term: PrebuiltScatterPhrase2EntityResult = { name: scaffoldResult.name }

		const needColorBy = scaffoldResult.colorBy && scaffoldResult.colorBy !== 'null'
		const needShapeBy = scaffoldResult.shapeBy && scaffoldResult.shapeBy !== 'null'

		const [colorByEntity, shapeByEntity, divideByEntity, parseFilterResult] = await Promise.all([
			needColorBy
				? phrase2entitytw(scaffoldResult.colorBy as string, llm, genes_list, dataset_json, ds, genome)
				: Promise.resolve(undefined),
			needShapeBy
				? phrase2entitytw(scaffoldResult.shapeBy as string, llm, genes_list, dataset_json, ds, genome)
				: Promise.resolve(undefined),
			scaffoldResult.divideBy
				? phrase2entitytw(scaffoldResult.divideBy, llm, genes_list, dataset_json, ds, genome)
				: Promise.resolve(undefined),
			scaffoldResult.filter ? evaluateFilterTerm(scaffoldResult.filter, llm) : Promise.resolve(undefined)
		])

		// colorBy
		if (scaffoldResult.colorBy === 'null') {
			scatter_term.colorBy = 'null'
		} else if (needColorBy) {
			if (colorByEntity && 'type' in colorByEntity && colorByEntity.type === 'text') {
				return colorByEntity // MsgToUser
			}
			mayLog(`Validation result for colorBy "${scaffoldResult.colorBy}":`, colorByEntity)
			scatter_term.colorBy = colorByEntity as Entity
		}

		// shapeBy
		if (scaffoldResult.shapeBy === 'null') {
			scatter_term.shapeBy = 'null'
		} else if (needShapeBy) {
			if (shapeByEntity && 'type' in shapeByEntity && shapeByEntity.type === 'text') {
				return shapeByEntity // MsgToUser
			}
			mayLog(`Validation result for shapeBy "${scaffoldResult.shapeBy}":`, shapeByEntity)
			scatter_term.shapeBy = shapeByEntity as Entity
		}

		// divideBy
		if (scaffoldResult.divideBy) {
			if (divideByEntity && 'type' in divideByEntity && divideByEntity.type === 'text') {
				return divideByEntity // MsgToUser
			}
			mayLog(`Validation result for divideBy "${scaffoldResult.divideBy}":`, divideByEntity)
			scatter_term.divideBy = divideByEntity as Entity
		}

		// filter
		if (scaffoldResult.filter) {
			if (isMsgToUser(parseFilterResult)) return parseFilterResult
			const leaves = collectLeaves((parseFilterResult as FilterTreeResult).tree)
			const leafResults = await Promise.all(
				leaves.map(leaf => phrase2entitytw(leaf.phrase, llm, genes_list, dataset_json, ds, genome))
			)
			const filterValues: Entity[] = []
			for (let i = 0; i < leafResults.length; i++) {
				const filterTw = leafResults[i]
				if ('type' in filterTw && filterTw.type === 'text') return filterTw // MsgToUser
				const filterEntity = filterTw as Entity
				if (leaves[i].logicalOperator) filterEntity.logicalOperator = leaves[i].logicalOperator
				filterValues.push(filterEntity)
			}
			mayLog('Validation result for filter term:', JSON.stringify(filterValues))
			scatter_term.filter = filterValues
		}
		return scatter_term
	} else if (plotType === 'genomeBrowser') {
		const scaffoldResult = scaffold as GenomeBrowserScaffold
		if (!scaffoldResult.genomeBrowserPhrase && !scaffoldResult.genePhrase) {
			throw new Error(
				`LLM response is missing both genomeBrowserPhrase as well as genePhrase: ${JSON.stringify(scaffoldResult)}`
			)
		} else if (scaffoldResult.genomeBrowserPhrase && scaffoldResult.genePhrase) {
			throw new Error(
				`LLM response contains both genomeBrowserPhrase as well as genePhrase: ${JSON.stringify(scaffoldResult)}`
			)
		}
		const pp_plot_json: any = {
			chartType: 'genomeBrowser'
		}
		if (scaffoldResult.genomeBrowserPhrase) {
			const genomicCoordinates = await parseGenomicCoordinates(scaffoldResult.genomeBrowserPhrase, llm)
			if ('type' in genomicCoordinates) {
				return genomicCoordinates // MsgToUser
			}
			pp_plot_json.geneSearchResult = {
				chr: genomicCoordinates.chromosome,
				start: genomicCoordinates.start,
				stop: genomicCoordinates.stop
			}
		} else if (scaffoldResult.genePhrase) {
			const scaffoldResultGene = extractGenesFromPrompt(scaffoldResult.genePhrase, genes_list)
			if (scaffoldResultGene.length === 0) {
				throw new Error(`No recognizable gene names found in genomeBrowser prompt: ${scaffoldResult.genePhrase}`)
			} else if (scaffoldResultGene.length > 1) {
				throw new Error(
					`Multiple gene names found in genomeBrowser prompt, expected only one: ${
						scaffoldResult.genePhrase
					} -> ${scaffoldResultGene.join(', ')}`
				)
			} else {
				const tw1 = await phrase2entitytw(scaffoldResult.genePhrase, llm, genes_list, dataset_json, ds, genome)
				if ('type' in tw1 && tw1.type === 'text') {
					return tw1 // MsgToUser
				} else {
					if (
						'termType' in tw1 &&
						(tw1.termType === TermTypes.GENE_EXPRESSION ||
							tw1.termType === TermTypes.DNA_METHYLATION ||
							tw1.termType === TermTypes.PROTEOME_ABUNDANCE ||
							tw1.termType === TermTypes.SSGSEA)
					) {
						throw new Error(
							`The gene phrase "${scaffoldResult.genePhrase}" is of type ${tw1.termType} which is not supported for genome browser plot.`
						)
					} else if ('termType' in tw1 && tw1.termType === TermTypes.GENE_VARIANT) {
						// A gene can be shown in two views: 'protein' (protein/lollipop view, seeded by gene
						// symbol) or 'genomic' (genomic view over the gene's locus, seeded by chr/start/stop).
						// blockIsProteinMode selects between them.
						const geneSymbol = scaffoldResultGene[0]
						// Reconcile the requested view with any dataset restriction (ds.queries.gbRestrictMode,
						// see search.ts). A restricted dataset forces a single view — no view chooser — and a
						// conflicting explicit request returns a message. When unrestricted, honor the explicit
						// viewMode, or leave it undefined to offer the two-button chooser.
						let mode: 'protein' | 'genomic' | undefined = scaffoldResult.viewMode
						const gbRestrictMode = ds.queries?.gbRestrictMode
						if (gbRestrictMode === 'protein') {
							if (mode === 'genomic') {
								return {
									type: 'text',
									text: `This dataset only supports the protein view of gene "${geneSymbol}" in the genome browser.`
								}
							}
							mode = 'protein'
						} else if (gbRestrictMode === 'genomic') {
							if (mode === 'protein') {
								return {
									type: 'text',
									text: `This dataset only supports the genomic view of gene "${geneSymbol}" in the genome browser.`
								}
							}
							mode = 'genomic'
						}
						// Resolve the gene's locus for the genomic view (needed for 'genomic' and the chooser);
						// not needed for a pure protein view. May be null for a gene without a mappable coordinate.
						const coord = mode === 'protein' ? null : getGeneCoord(genome, geneSymbol)
						if (mode === 'genomic') {
							// genomic view (explicitly requested, or forced by gbRestrictMode); requires coordinates
							if (!coord) {
								return { type: 'text', text: `Could not resolve genomic coordinates for gene "${geneSymbol}".` }
							}
							pp_plot_json.geneSearchResult = { chr: coord.chr, start: coord.start, stop: coord.stop }
							pp_plot_json.blockIsProteinMode = false
						} else if (mode === 'protein') {
							// protein view (explicitly requested, or forced by gbRestrictMode)
							pp_plot_json.geneSearchResult = { geneSymbol }
							pp_plot_json.blockIsProteinMode = true
						} else if (!coord) {
							// mode not stated and genomic view is unavailable (no coordinates) -> protein view
							// directly, with no two-button view chooser
							pp_plot_json.geneSearchResult = { geneSymbol }
							pp_plot_json.blockIsProteinMode = true
						} else {
							// mode not stated: return an INCOMPLETE plot state. geneSearchResult carries both the
							// gene symbol (for protein view) and the resolved locus (for genomic view); the client
							// shows "Protein view"/"Genomic view" click buttons (findPossibleOptionsField picks up
							// the blockIsProteinMode.possible_options), and the chosen option's config patch sets
							// blockIsProteinMode to complete the plot. (Same incomplete-plot-state UX as survival.)
							pp_plot_json.geneSearchResult = {
								geneSymbol,
								chr: coord.chr,
								start: coord.start,
								stop: coord.stop
							}
							pp_plot_json.blockIsProteinMode = {
								possible_options: [
									{ id: 'protein', name: 'Protein view', config: { blockIsProteinMode: true } },
									{ id: 'genomic', name: 'Genomic view', config: { blockIsProteinMode: false } }
								]
							}
						}
					} else if ('termType' in tw1) {
						throw new Error(
							`The gene phrase "${
								scaffoldResult.genePhrase
							}" was resolved to an entity of unsupported type for genome browser plot: ${JSON.stringify(tw1.termType)}`
						)
					} else {
						throw new Error(
							`The gene phrase "${
								scaffoldResult.genePhrase
							}" was resolved to an entity missing a termType: ${JSON.stringify(tw1)}`
						)
					}
				}
			}
		} else {
			throw new Error(
				`LLM response is missing both genomeBrowserPhrase as well as genePhrase: ${JSON.stringify(scaffoldResult)}`
			)
		}
		let filterTvs: any
		if (scaffoldResult.filter) {
			if (!genes_list || !dataset_json || !ds || !db) {
				throw 'generateFilterTerm requires genes_list, dataset_json, ds, and db to be provided'
			}
			filterTvs = await generateFilterTerm(scaffoldResult.filter, llm, genes_list, dataset_json, ds, db, genome)
			if (filterTvs && 'type' in filterTvs && filterTvs.type === 'text') {
				return filterTvs as { type: 'text'; text: string }
			}
			pp_plot_json.filter = filterTvs
		}
		return { type: 'plot', plot: pp_plot_json }
	} else if (plotType === 'hiercluster') {
		const scaffoldResult = scaffold as HierarchicalScaffold
		const hier_term: HierPhrase2EntityResult = { phrases: [] }

		const [phraseResults, parseFilterResult] = await Promise.all([
			Promise.all(
				scaffoldResult.hierarchicalPhrases.map(phrase =>
					phrase2entitytw(phrase, llm, genes_list, dataset_json, ds, genome)
				)
			),
			scaffoldResult.filter ? evaluateFilterTerm(scaffoldResult.filter, llm) : Promise.resolve(undefined)
		])

		// hierarchicalPhrases (REQUIRED terms)
		for (const tw1 of phraseResults) {
			if ('type' in tw1 && tw1.type === 'text') return tw1 // MsgToUser
			hier_term.phrases.push(tw1 as Entity)
		}

		// filter (OPTIONAL)
		if (scaffoldResult.filter) {
			mayLog('Parsed filter tree:', JSON.stringify(parseFilterResult, null, 2))
			if (isMsgToUser(parseFilterResult)) return parseFilterResult
			const leafPhrases = collectLeaves((parseFilterResult as FilterTreeResult).tree)
			const leafResults = await Promise.all(
				leafPhrases.map(leaf => phrase2entitytw(leaf.phrase, llm, genes_list, dataset_json, ds, genome))
			)
			hier_term.filter = []
			for (let i = 0; i < leafResults.length; i++) {
				const filterTw = leafResults[i]
				mayLog('filterTw:', filterTw)
				if ('type' in filterTw && filterTw.type === 'text') return filterTw // MsgToUser
				const filterEntity = filterTw as Entity
				if (leafPhrases[i].logicalOperator) filterEntity.logicalOperator = leafPhrases[i].logicalOperator
				hier_term.filter.push(filterEntity)
			}
			mayLog('Validation result for filter term:', JSON.stringify(hier_term.filter))
		}
		return hier_term
	} else {
		const msg: MsgToUser = {
			type: 'text',
			text: `Plot type "${plotType}" is not supported yet.`
		}
		return msg
	}
}

async function parseGenomicCoordinates(
	phrase: string,
	llm: LlmConfig
): Promise<{ chromosome: string; start: number; stop: number } | MsgToUser> {
	const prompt = `You are a ProteinPaint genome browser assistant. Your task is to parse the genomic region phrase extracted from the user's query into its component parts: chromosome, start coordinate, and stop coordinate.

## OUTPUT SCHEMA
Return ONLY a valid JSON object with this structure — no extra fields, no surrounding text, no explanation, no code fences:
{
  "chromosome": "<string>",   // REQUIRED - the chromosome name normalized to include the "chr" prefix (e.g. "chr1", "chrX", "chr17")
  "start": <number>,          // REQUIRED - the start coordinate as a JSON number (1-based integer)
  "stop": <number>            // REQUIRED - the stop coordinate as a JSON number (1-based integer)
}

## FIELD DEFINITIONS
- chromosome (REQUIRED): The chromosome described in the phrase. Always emit it as a string with the "chr" prefix (e.g. "chr1", "chrX", "chrY", "chrM"). If the phrase contains just "1", "X", "chromosome 1", or "Chr1", normalize all of them to "chr1" / "chrX" with lowercase "chr".
- start (REQUIRED): The start coordinate as a JSON NUMBER (not a string). Strip commas, underscores, and unit suffixes ("kb" -> *1000, "Mb" -> *1000000, "Gb" -> *1000000000). Examples: "1,234,567" -> 1234567, "5kb" -> 5000, "2Mb" -> 2000000.
- stop (REQUIRED): The stop coordinate as a JSON NUMBER. Same normalization rules as start.

## EXTRACTION RULES
1. All three fields are REQUIRED. If the phrase is missing any of chromosome, start, or stop, return:
   { "error": "Missing genomic coordinates", "reason": "<brief explanation>" }
2. Always normalize the chromosome to lowercase "chr" + identifier (e.g. "Chromosome 1" -> "chr1", "CHRX" -> "chrX", "chr17" -> "chr17"). Keep the identifier's original case where it matters (X, Y, M).
3. start and stop MUST be JSON numbers, not strings.
4. Strip commas, underscores, and whitespace from numeric literals.
5. Resolve unit suffixes: "kb" / "Kb" / "KB" -> ×1000, "Mb" / "MB" -> ×1000000, "Gb" / "GB" -> ×1000000000.
6. If the phrase uses "chrN:start-stop" syntax, parse the three fields directly from the colon/hyphen separators.
7. If start > stop after normalization, swap them so that start <= stop.

## EXAMPLES

--- Colon/hyphen region string ---
Phrase: "chr17:7,571,720-7,590,868"
Output: {
  "chromosome": "chr17",
  "start": 7571720,
  "stop": 7590868
}

--- Natural language "chromosome N from X to Y" ---
Phrase: "chromosome 1 from 1000000 to 2000000"
Output: {
  "chromosome": "chr1",
  "start": 1000000,
  "stop": 2000000
}

--- Unit suffix normalization (kb) ---
Phrase: "chrX from 5kb to 10kb"
Output: {
  "chromosome": "chrX",
  "start": 5000,
  "stop": 10000
}

--- Unit suffix normalization (Mb) ---
Phrase: "chr1 from 1Mb to 2Mb"
Output: {
  "chromosome": "chr1",
  "start": 1000000,
  "stop": 2000000
}

--- Comma-formatted coordinates without colon ---
Phrase: "chr22 from 16,000,000 to 16,500,000"
Output: {
  "chromosome": "chr22",
  "start": 16000000,
  "stop": 16500000
}

--- Missing "chr" prefix ---
Phrase: "7:140000000-141000000"
Output: {
  "chromosome": "chr7",
  "start": 140000000,
  "stop": 141000000
}

## NEGATIVE EXAMPLES — WHAT NOT TO DO
Phrase: "chr1:1000-2000"
WRONG:
{
  "chromosome": "chr1",
  "start": "1000",          // start must be a NUMBER, not a string
  "stop": "2000"            // stop must be a NUMBER, not a string
}

Phrase: "chromosome 1 from 1000 to 2000"
WRONG:
{
  "chromosome": "1",        // must include the "chr" prefix
  "start": 1000,
  "stop": 2000
}

Phrase: "chr1 from 1Mb to 2Mb"
WRONG:
{
  "chromosome": "chr1",
  "start": "1Mb",           // must resolve unit suffix to a numeric value
  "stop": "2Mb"
}

Parse the following genomic region phrase into the JSON object according to the rules and schema defined above:
Phrase: "${phrase}"
`
	const response = await route_to_appropriate_llm_provider(prompt, llm, llm.classifierModelConfig)
	// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
	if (isMsgToUser(response)) return response
	mayLog(`--> Genomic coordinates parse: ${response}`)
	let parsed: any
	try {
		parsed = JSON.parse(response) as { chromosome: string; start: number; stop: number }
	} catch {
		return {
			type: 'text',
			text: `Failed to parse genomic coordinates from LLM response: ${response}`
		}
	}
	if (!parsed.chromosome || typeof parsed.start !== 'number' || typeof parsed.stop !== 'number') {
		return {
			type: 'text',
			text: `LLM response is missing required chromosome/start/stop fields: ${response}`
		}
	}
	return parsed
}

async function find_survival_terms(
	user_prompt: string,
	llm: LlmConfig,
	db: Database.Database
): Promise<string | DbRows[] | null | MsgToUser> {
	const { db_rows } = await parse_survival_terms_from_db(db)
	if (db_rows.length === 0) return null

	const survivalTermList = db_rows.map(r => `  - "${r.name}": ${r.description}`).join('\n')

	const prompt = `You are a ProteinPaint survival-term classifier. Given a user query and the list of survival terms available in the dataset, identify which survival term the user is referring to.

## AVAILABLE SURVIVAL TERMS
${survivalTermList}

## OUTPUT SCHEMA
Return ONLY a valid JSON object with this structure — no extra fields, no surrounding text, no explanation, no code fences:
{
  "survivalTerm": "<exact name from the list above>" | null
}

## RULES
1. The "survivalTerm" value MUST be an EXACT match (case-sensitive, character-for-character) of one of the names in the AVAILABLE SURVIVAL TERMS list above, or null.
2. Map common abbreviations and synonyms to the corresponding term, e.g.:
   - "overall survival", "os" → the term whose name corresponds to overall survival
   - "event-free survival", "efs" → the term whose name corresponds to event-free survival
   - "progression-free survival", "pfs" → the term whose name corresponds to progression-free survival
   - "relapse-free survival", "rfs" → the term whose name corresponds to relapse-free survival
   - "disease-free survival", "dfs" → the term whose name corresponds to disease-free survival
3. If the user query does not mention or refer to any of the listed survival terms, return { "survivalTerm": null }.
4. If the user query mentions survival generally but is ambiguous between multiple available terms, return { "survivalTerm": null }.
5. Do NOT invent, paraphrase, or modify term names — copy verbatim from the list.

## EXAMPLES
Query: "Show overall survival for AML patients"
Output: { "survivalTerm": "<exact name corresponding to overall survival, or null if not in list>" }

Query: "Plot EFS by sex"
Output: { "survivalTerm": "<exact name corresponding to event-free survival, or null if not in list>" }

Query: "Show gene expression of TP53"
Output: { "survivalTerm": null }

Classify the following user query:
Query: "${user_prompt}"
`
	const response = await route_to_appropriate_llm_provider(prompt, llm, llm.classifierModelConfig)
	// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
	if (isMsgToUser(response)) return response
	mayLog(`--> Survival term classifier: ${response}`)
	let parsed: { survivalTerm: string | null }
	try {
		parsed = JSON.parse(response)
	} catch {
		mayLog(`Failed to parse survival term classifier response: ${response}`)
		return {
			type: 'text',
			text: `Failed to parse survival term classifier response: ${response}`
		}
	}
	const picked = parsed.survivalTerm
	if (!picked || picked === 'null') {
		return db_rows
	}
	const match = db_rows.find(r => r.name === picked)
	if (!match) {
		mayLog(
			`Survival term classifier returned "${picked}" which is not in db_rows; returning full list for user disambiguation.`
		)
		return db_rows
	}
	return match.name
}
