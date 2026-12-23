import type { LlmConfig } from '#types'
import { TermTypes } from '#types'
import type {
	SummaryPhrase2EntityResult,
	Phrase2EntityResult,
	Entity,
	DEPhrase2EntityResult,
	HierPhrase2EntityResult,
	SurvivalPhrase2EntityResult,
	CoxPhrase2EntityResult,
	MatrixPhrase2EntityResult,
	PrebuiltScatterPhrase2EntityResult,
	MsgToUser
} from './scaffoldTypes.ts'
import { isMsgToUser } from './scaffoldTypes.ts'
import { narrowCandidatesByEmbedding, EMBEDDING_NARROWING_THRESHOLD } from './semanticSearch.ts'
import { extractGenesetsFromPromptNew, extractGenesFromPrompt, getGenesetNames } from './utils.ts'
import { route_to_appropriate_llm_provider } from './routeAPIcall.ts'
import type Database from 'better-sqlite3'
import assert from 'assert'
import { mayLog } from '#src/helpers.ts'
import { parse_dataset_db } from './utils.ts'

export interface DictTerm {
	id: string
	type: string
	name: string
}

export interface GeneTerm {
	gene: string
	type: string
}

export interface GeneSetTerm {
	geneSet: string
	type: typeof TermTypes.SSGSEA | typeof TermTypes.GENE_VARIANT | typeof TermTypes.GENE_EXPRESSION
}

export interface MethTerm {
	chr: string
	startPos: number
	endPos: number
	type: string
}

type Term = DictTerm | GeneTerm | MethTerm | GeneSetTerm

export type Value = {
	term: Term
	phrase: string
	type: string
	logicalOperator?: '&' | '|'
}

function buildNonDictTermObj(twEntity: Entity, genes_list: string[], genome: any): Value | undefined {
	switch (twEntity.termType) {
		case TermTypes.GENE_EXPRESSION: {
			const relevant_genes = extractGenesFromPrompt(twEntity.phrase, genes_list)
			let twResult: Term
			if (relevant_genes.length > 0) {
				twResult = { gene: relevant_genes[0], type: twEntity.termType } as GeneTerm
				if ('logicalOperator' in twEntity) {
					return {
						term: twResult,
						phrase: twEntity.phrase,
						type: twEntity.termType,
						logicalOperator: twEntity.logicalOperator
					}
				} else {
					return { term: twResult, phrase: twEntity.phrase, type: twEntity.termType }
				}
			} else {
				// Check to see if the phrase contains a geneset
				const relevant_genesets = extractGenesetsFromPromptNew(twEntity.phrase, getGenesetNames(genome))
				if (relevant_genesets.length > 0) {
					twResult = { geneSet: relevant_genesets[0], type: twEntity.termType } as GeneSetTerm
				} else {
					throw `No relevant genes or genesets found in phrase "${twEntity.phrase}" for gene expression term.`
				}

				if ('logicalOperator' in twEntity) {
					return {
						term: twResult,
						phrase: twEntity.phrase,
						type: twEntity.termType,
						logicalOperator: twEntity.logicalOperator
					}
				} else {
					return { term: twResult, phrase: twEntity.phrase, type: twEntity.termType }
				}
			}
		}
		case TermTypes.SSGSEA: {
			const geneSetNames = extractGenesetsFromPromptNew(twEntity.phrase, getGenesetNames(genome))
			const twResult: GeneSetTerm = {
				geneSet: geneSetNames.length > 0 ? geneSetNames[0] : 'UNKNOWN_GENESET',
				type: TermTypes.SSGSEA
			}
			if ('logicalOperator' in twEntity) {
				return {
					term: twResult,
					phrase: twEntity.phrase,
					type: twEntity.termType,
					logicalOperator: twEntity.logicalOperator
				}
			} else {
				return { term: twResult, phrase: twEntity.phrase, type: twEntity.termType }
			}
		}
		case 'dnaMethylation': {
			return undefined
		}
		case TermTypes.GENE_VARIANT: {
			return undefined
		}
		case TermTypes.PROTEOME_ABUNDANCE: {
			return undefined
		}
		default: {
			mayLog(`Unrecognized termType "${twEntity.termType}" for phrase "${twEntity.phrase}".`)
			return undefined
		}
	}
}

export async function getTermObj(
	key: string,
	twEntity: Entity,
	llm: LlmConfig,
	db: Database.Database,
	genes_list: string[],
	genome: any
): Promise<Value | MsgToUser | undefined> {
	// Nested LLM-based replacement for semanticSearch.findBestMatch(). Parses the dataset DB
	// via parse_dataset_db() to get the full rag_docs list and hands it to the classifier LLM
	// with the user phrase; the LLM returns the single rag_docs row whose term best matches.

	// Non-dic term types should be resolved accordingly,
	mayLog(`Getting term object for key "${key}" and phrase "${twEntity.phrase}" with term type "${twEntity.termType}"`)
	if (twEntity.termType !== 'dictionary') {
		const twRes = buildNonDictTermObj(twEntity, genes_list, genome)
		if (!twRes) {
			mayLog(`Skipping ${key} — could not build term for type "${twEntity.termType}"`)
			return undefined
		}
		return twRes
	} else {
		/*
const refEmbedding = await loadOrBuildEmbeddings(db, llm)
const topK: number = 3
const match = await findBestMatch(twEntity.phrase, refEmbedding, llm, topK)
*/
		let match: { id: string; type: string; name: string; score: number; msg?: string } | MsgToUser | undefined
		try {
			match = await findBestMatchLLM(twEntity.phrase, db, llm)
		} catch (e) {
			mayLog(`Error in findBestMatchLLM for phrase "${twEntity.phrase}":`, e)
			return { type: 'text', text: `Error in findBestMatchLLM for phrase "${twEntity.phrase}": ${e}` } as MsgToUser
		}
		// findBestMatchLLM returns a MsgToUser when it cannot resolve the phrase; surface it to the client.
		if (isMsgToUser(match)) return match
		if (!match) {
			mayLog(`findBestMatchLLM returned no match for query "${twEntity.phrase}"`)
			return undefined
		}
		const similarityThreshold = 0.85
		if (match.score < similarityThreshold) {
			// Threshold for "good enough" match, can be tuned
			mayLog(`Low similarity score (${(match.score * 100).toFixed(1)}%) for query "${twEntity.phrase}"`)
		} else {
			mayLog(
				`${key}: "${twEntity.phrase}" → best match: id="${match.id}" type="${match.type}" name="${match.name}" score=${(
					match.score * 100
				).toFixed(1)}%`
			)
			const term: DictTerm = {
				id: match.id,
				type: match.type,
				name: match.name
			}
			return { term, type: 'dictionary', phrase: twEntity.phrase }
		}
	}
}

export async function inferTermObjFromEntity(
	entity: Phrase2EntityResult,
	plotType: string,
	llm: LlmConfig,
	db: Database.Database,
	genes_list: string[], // redundant (must be fixed)
	genome: any
): Promise<Record<string, Value | Value[] | string | DbRows[]> | MsgToUser> {
	const twObjects: Record<string, Value | Value[] | string | DbRows[]> = {}
	if (plotType === 'summary') {
		const summaryEntity = entity as SummaryPhrase2EntityResult
		type Job = { key: string; entity: Entity; isFilter: boolean }
		const jobs: Job[] = []
		let hasFilterKey = false

		for (const [key, value] of Object.entries(summaryEntity)) {
			// need special handling for filters, since they can be more complex and nested than other term types
			if (key === 'filter') {
				const filterResult = value as Entity[] | undefined
				if (!filterResult) continue
				hasFilterKey = true

				for (const filterTerm of filterResult) jobs.push({ key, entity: filterTerm, isFilter: true })
			} else {
				const entry = value as [Entity] | undefined
				if (!entry) continue
				jobs.push({ key, entity: entry[0], isFilter: false })
			}
		}

		const results = await Promise.all(jobs.map(j => getTermObj(j.key, j.entity, llm, db, genes_list, genome)))
		const filterValues: Value[] = []
		for (let i = 0; i < results.length; i++) {
			const job = jobs[i]
			const termObj = results[i]
			mayLog('Evaluating term:', job)
			if (isMsgToUser(termObj)) return termObj
			if (job.isFilter) {
				if (!termObj) continue
				if (job.entity.logicalOperator) termObj.logicalOperator = job.entity.logicalOperator
				filterValues.push(termObj)
			} else {
				if (!termObj) throw `Failed to get term object for key "${job.key}" and phrase "${job.entity.phrase}".`
				twObjects[job.key] = termObj
			}
		}
		if (hasFilterKey) {
			twObjects['filter'] = filterValues
			mayLog('Final filter values:', filterValues)
		}
		return twObjects
	} else if (plotType === 'dge') {
		const deEntity = entity as DEPhrase2EntityResult
		for (const [key, value] of Object.entries(deEntity)) {
			if (key === 'method') {
				twObjects[key] = value as string
				continue // method is not a term, so skip it
			}
			assert(value != undefined)
			const filterResult = deEntity[key] as Entity[]
			const results = await Promise.all(
				filterResult.map(filterTerm => getTermObj(key, filterTerm, llm, db, genes_list, genome))
			)
			const filterValues: Value[] = []
			for (let i = 0; i < results.length; i++) {
				const termObj = results[i]
				mayLog(`Evaluating ${key} term:`, filterResult[i])
				if (isMsgToUser(termObj)) return termObj
				if (!termObj) {
					mayLog(`Skipping filter term "${filterResult[i].phrase}" — failed to get term object`)
					continue
				}
				const filterEntity = filterResult[i] as Entity
				if (filterEntity.logicalOperator) termObj.logicalOperator = filterEntity.logicalOperator
				filterValues.push(termObj)
			}
			mayLog('Final filter values:', filterValues)
			twObjects[key] = filterValues
		}
		return twObjects
	} else if (plotType === 'survival') {
		const survivalEntity = entity as SurvivalPhrase2EntityResult

		// term holds the already-resolved survival term(s) (a matched name string, or the full
		// list of dataset survival terms when none/ambiguous). Pass it through unchanged.
		if (survivalEntity.term !== undefined) {
			twObjects['term'] = survivalEntity.term as unknown as Value
		}

		type Job = { key: string; entity: Entity; isFilter: boolean }
		const jobs: Job[] = [{ key: 'term2', entity: survivalEntity.term2, isFilter: false }]
		if (survivalEntity.filter) {
			for (const filterTerm of survivalEntity.filter) jobs.push({ key: 'filter', entity: filterTerm, isFilter: true })
		}

		const results = await Promise.all(jobs.map(j => getTermObj(j.key, j.entity, llm, db, genes_list, genome)))
		const filterValues: Value[] = []
		for (let i = 0; i < results.length; i++) {
			const job = jobs[i]
			const termObj = results[i]
			if (isMsgToUser(termObj)) return termObj
			if (job.isFilter) {
				mayLog('Evaluating survival filter term:', job.entity)
				if (!termObj) continue
				if (job.entity.logicalOperator) termObj.logicalOperator = job.entity.logicalOperator
				filterValues.push(termObj)
			} else {
				if (!termObj) throw `Failed to get term object for key "term2" and phrase "${job.entity.phrase}".`
				twObjects['term2'] = termObj
			}
		}
		if (survivalEntity.filter) {
			mayLog('Final survival filter values:', filterValues)
			twObjects['filter'] = filterValues
		}
		return twObjects
	} else if (plotType === 'cox') {
		const coxEntity = entity as CoxPhrase2EntityResult

		type Job = { key: string; entity: Entity; isFilter: boolean }
		const jobs: Job[] = coxEntity.independent.map(e => ({ key: 'independent', entity: e, isFilter: false }))
		if (coxEntity.filter) {
			for (const filterTerm of coxEntity.filter) jobs.push({ key: 'filter', entity: filterTerm, isFilter: true })
		}

		const results = await Promise.all(jobs.map(j => getTermObj(j.key, j.entity, llm, db, genes_list, genome)))
		const independent: Value[] = []
		const filterValues: Value[] = []
		for (let i = 0; i < results.length; i++) {
			const job = jobs[i]
			const termObj = results[i]
			if (isMsgToUser(termObj)) return termObj
			if (job.isFilter) {
				if (!termObj) continue
				if (job.entity.logicalOperator) termObj.logicalOperator = job.entity.logicalOperator
				filterValues.push(termObj)
			} else {
				if (!termObj) throw `Failed to get term object for Cox predictor "${job.entity.phrase}".`
				independent.push(termObj)
			}
		}

		if (Array.isArray(coxEntity.outcome)) {
			twObjects.outcome = coxEntity.outcome as DbRows[]
		} else {
			twObjects.outcome = {
				term: { id: coxEntity.outcome, name: coxEntity.outcome, type: 'survival' },
				phrase: coxEntity.outcome,
				type: 'dictionary'
			}
		}
		twObjects.independent = independent
		if (coxEntity.filter) twObjects.filter = filterValues
		return twObjects
	} else if (plotType === 'hiercluster') {
		const hierEntity = entity as HierPhrase2EntityResult

		type Job = { key: string; entity: Entity; isFilter: boolean }
		const jobs: Job[] = hierEntity.phrases.map(phrase => ({ key: 'DictPhrases', entity: phrase, isFilter: false }))
		if (hierEntity.filter) {
			for (const filterTerm of hierEntity.filter) jobs.push({ key: 'filter', entity: filterTerm, isFilter: true })
		}

		const results = await Promise.all(jobs.map(j => getTermObj(j.key, j.entity, llm, db, genes_list, genome)))
		const DictValues: Value[] = []
		const filterValues: Value[] = []
		for (let i = 0; i < results.length; i++) {
			const job = jobs[i]
			const termObj = results[i]
			mayLog(job.isFilter ? 'Evaluating hierCluster filter term:' : 'Evaluating hierCluster phrase:', job.entity)
			if (isMsgToUser(termObj)) return termObj
			if (job.isFilter) {
				if (!termObj) continue
				if (job.entity.logicalOperator) termObj.logicalOperator = job.entity.logicalOperator
				filterValues.push(termObj)
			} else {
				if (!termObj) {
					mayLog(`Skipping hierCluster gene "${job.entity.phrase}" — failed to get term object`)
					continue
				}
				DictValues.push(termObj)
			}
		}
		if (DictValues.length === 0) {
			throw 'No valid gene terms could be resolved for hierarchical clustering.'
		}
		twObjects['DictPhrases'] = DictValues
		if (hierEntity.filter) twObjects['filter'] = filterValues
		return twObjects
	} else if (plotType === 'matrix') {
		const matrixEntity = entity as MatrixPhrase2EntityResult
		type Job = { key: string; entity: Entity; kind: 'filter' | 'twLst' | 'single'; index?: number }
		const jobs: Job[] = []
		let hasFilterKey = false
		let hasTwLstKey = false

		for (const [key, value] of Object.entries(matrixEntity)) {
			if (key === 'filter') {
				const filterResult = value as Entity[] | undefined
				if (!filterResult) continue
				hasFilterKey = true
				for (const filterTerm of filterResult) jobs.push({ key, entity: filterTerm, kind: 'filter' })
			} else if (key === 'twLst' && Array.isArray(value)) {
				hasTwLstKey = true
				const twEntities = value as Entity[]
				for (const [index, twEntity] of twEntities.entries()) jobs.push({ key, entity: twEntity, kind: 'twLst', index })
			} else {
				const twEntity = value as Entity | undefined
				if (!twEntity) continue
				jobs.push({ key, entity: twEntity, kind: 'single' })
			}
		}

		const results = await Promise.all(jobs.map(j => getTermObj(j.key, j.entity, llm, db, genes_list, genome)))
		const filterValues: Value[] = []
		const termObjs: Value[] = []
		for (let i = 0; i < results.length; i++) {
			const job = jobs[i]
			const termObj = results[i]
			if (job.kind === 'filter') mayLog('Evaluating filter term:', job.entity)
			else if (job.kind === 'twLst') mayLog(`Evaluating twLst[${job.index}] entity:`, job.entity)
			else mayLog(`Evaluating divide by ${job.key} entity:`, job.entity)

			if (isMsgToUser(termObj)) return termObj

			if (job.kind === 'filter') {
				if (!termObj) continue
				if (job.entity.logicalOperator) termObj.logicalOperator = job.entity.logicalOperator
				filterValues.push(termObj)
			} else if (job.kind === 'twLst') {
				if (!termObj) {
					mayLog(`Skipping twLst[${job.index}] — failed to get term object for phrase "${job.entity.phrase}"`)
					continue
				}
				termObjs.push(termObj)
			} else {
				if (!termObj) throw `Failed to get term object for key "${job.key}" and phrase "${job.entity.phrase}".`
				twObjects[job.key] = termObj
			}
		}

		if (hasFilterKey) {
			mayLog('Final filter values:', filterValues)
			twObjects['filter'] = filterValues
		}
		if (hasTwLstKey) {
			if (termObjs.length > 0) twObjects['twLst'] = termObjs
			else mayLog('No valid term objects could be resolved for any entries in twLst.')
		}
		return twObjects
	} else if (plotType === 'prebuiltscatter') {
		const scatterEntity = entity as PrebuiltScatterPhrase2EntityResult
		if (scatterEntity.name) {
			twObjects['name'] = {
				term: { id: scatterEntity.name, type: 'prebuiltscatter', name: scatterEntity.name },
				type: 'prebuiltscatter',
				phrase: scatterEntity.name
			}
		}
		if (scatterEntity.colorBy === 'null') twObjects['colorBy'] = 'null'
		if (scatterEntity.shapeBy === 'null') twObjects['shapeBy'] = 'null'

		type Job = { key: string; entity: Entity; isFilter: boolean }
		const jobs: Job[] = []
		if (scatterEntity.colorBy && scatterEntity.colorBy !== 'null') {
			jobs.push({ key: 'colorBy', entity: scatterEntity.colorBy, isFilter: false })
		}
		if (scatterEntity.shapeBy && scatterEntity.shapeBy !== 'null') {
			jobs.push({ key: 'shapeBy', entity: scatterEntity.shapeBy, isFilter: false })
		}
		if (scatterEntity.divideBy) jobs.push({ key: 'divideBy', entity: scatterEntity.divideBy, isFilter: false })
		let hasFilterKey = false
		if (scatterEntity.filter) {
			hasFilterKey = true
			for (const filterTerm of scatterEntity.filter as Entity[])
				jobs.push({ key: 'filter', entity: filterTerm, isFilter: true })
		}

		const results = await Promise.all(jobs.map(j => getTermObj(j.key, j.entity, llm, db, genes_list, genome)))
		const filterValues: Value[] = []
		for (let i = 0; i < results.length; i++) {
			const job = jobs[i]
			const termObj = results[i]
			if (isMsgToUser(termObj)) return termObj
			if (job.isFilter) {
				mayLog('Evaluating filter term:', job.entity)
				if (!termObj) continue
				if (job.entity.logicalOperator) termObj.logicalOperator = job.entity.logicalOperator
				filterValues.push(termObj)
			} else if (termObj) {
				twObjects[job.key] = termObj
			} else {
				mayLog(
					`Failed to resolve ${job.key} term "${job.entity.phrase}" for prebuilt scatter — skipping this attribute.`
				)
			}
		}
		if (hasFilterKey) {
			mayLog('Final filter values:', filterValues)
			twObjects['filter'] = filterValues
		}
		return twObjects
	} else {
		throw 'Other plot types other than summary not yet supported'
	}
}

async function findBestMatchLLM(
	phrase: string,
	db: Database.Database,
	llm: LlmConfig
): Promise<{ id: string; type: string; name: string; score: number; msg?: string } | MsgToUser> {
	const dataset_db_output = await parse_dataset_db(db)
	// parse_dataset_db returns a MsgToUser if the dictionary could not be read; propagate it to the client.
	if (isMsgToUser(dataset_db_output)) return dataset_db_output
	const { db_rows, rag_docs } = dataset_db_output
	if (rag_docs.length === 0) {
		mayLog('findBestMatchLLM: no rag_docs in DB')
		return { type: 'text', text: `Could not match "${phrase}" because the dataset dictionary has no terms to search.` }
	}

	// Narrow to the most relevant candidates via embeddings before building the prompt, so a large
	// dictionary doesn't get dumped into the LLM call wholesale. Falls back to the full dictionary
	// below the threshold, if no embeddings are available for this dataset yet, or if narrowing itself
	// fails (e.g. the embedding provider is down) — narrowing is an optimization, not a requirement.
	let candidateDocs = rag_docs
	if (rag_docs.length > EMBEDDING_NARROWING_THRESHOLD) {
		try {
			const narrowed = await narrowCandidatesByEmbedding(phrase, db, llm, db_rows, rag_docs)
			if (narrowed) candidateDocs = narrowed
		} catch (e) {
			mayLog('Embedding narrowing failed, falling back to the full dictionary:', e)
		}
	}
	const prompt = `You are an assistant that maps a user phrase to a dataset dictionary term.
	IMPORTANT: Your goal is NOT to always select a match. Your goal is to AVOID incorrect matches.
	
	You must follow this strict decision rule:
	1. Only select a term if it is a CLEAR, SPECIFIC, and UNIQUE match to the phrase.
	2. If multiple dictionary rows are closely related OR represent subtypes/specializations of the phrase, you MUST return "ambiguous".
	3. If the phrase is broader than the candidate terms (e.g., "chemotherapy" vs specific drug classes), you MUST return "ambiguous".
	4. If two or more candidates differ only by subtype, drug class, or measurement detail, DO NOT pick one — return "ambiguous" and list the three most closely related candidates ordered from most to least relevant.

	Examples of ambiguity:
	- Phrase: "chemotherapy"
	Candidates:
		- alkylating chemotherapy exposure
		- platinum chemotherapy exposure
	→ Return ambiguous (because phrase is general, candidates are specific subtypes)

	- Phrase: "age at diagnosis"
	Candidates:
		- age at diagnosis
		- diagnosis group
	→ Select "age at diagnosis" (clear and unique match)

	Scoring guidance:
	- Keyword overlap is important but NOT sufficient.
	- You must check:
	- specificity (is this too narrow?)
	- exclusivity (is this the only valid match?)
	- competition (are there similar alternatives?)

	Output format:
	- If confident:
	{ "term": "<field name>" }

	- If ambiguous:
	{
		"term": "ambiguous",
		"possible": ["<field1>", "<field2>", "<field3>"]
	}

	Always return ONLY valid JSON. No explanation. No markdown. No code fences.

	Dictionary rows:
	${candidateDocs.map((doc, i) => `Row ${i + 1}: ${doc}`).join('\n')}

	Phrase: "${phrase}"

	JSON response:`

	const response = await route_to_appropriate_llm_provider(prompt, llm, llm.classifierModelConfig, phrase)
	// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
	if (isMsgToUser(response)) return response
	if (!response) {
		// Gracefully handle a missing/empty response instead of throwing (which can crash the server).
		mayLog('findBestMatchLLM: no response from LLM')
		return {
			type: 'text',
			text: `Could not match "${phrase}" to a dataset term: the language model returned no response.`
		}
	}
	// mayLog("Raw Response: ", JSON.stringify(response))

	// Tolerantly parse the LLM output. If the model did not return usable JSON,
	// surface a message to the user rather than throwing.
	let parsed: any
	try {
		parsed = JSON.parse(response)
	} catch {
		mayLog(`findBestMatchLLM: LLM response was not valid JSON, skipping: ${response}`)
		return {
			type: 'text',
			text: `Could not match "${phrase}" to a dataset term: the language model did not return a valid response:${response}`
		}
	}

	let parsedTerm: string
	if (parsed.term === 'ambiguous') {
		mayLog('Ambiguous!!! Possible matches: ')
		if (Array.isArray(parsed.possible) && parsed.possible.length > 0) {
			parsedTerm = String(parsed.possible[0])
			mayLog(parsed.possible)
			mayLog('But choosing the first choice: ', parsedTerm)
		} else {
			parsedTerm = 'ambiguous_no_candidates'
		}
	} else if (typeof parsed.term === 'string' && parsed.term.length > 0) {
		parsedTerm = parsed.term
	} else {
		// JSON parsed, but it doesn't contain a usable "term" field.
		mayLog(`findBestMatchLLM: LLM response missing a valid "term" field: ${response}`)
		return {
			type: 'text',
			text: `Could not match "${phrase}" to a dataset term: the language model response did not identify a term.`
		}
	}
	/*
try {
const parsed = JSON.parse(response) as { term: string }
if (!parsed.term) {
mayLog(`findBestMatchLLM: LLM response missing term: ${response}`)
return undefined
}
parsedTerm = parsed.term
} catch (e) {
mayLog(`findBestMatchLLM: failed to parse LLM response: ${response}`, e)
return undefined
}*/

	const matchedRow = db_rows.find(r => r.name === parsedTerm)
	if (!matchedRow) {
		mayLog(`findBestMatchLLM: LLM returned term "${parsedTerm}" that was not found in db_rows`)
		return {
			type: 'text',
			text: `Could not match "${phrase}" to a dataset term: no dictionary term corresponds to the suggested match.`
		}
	}
	if (!matchedRow.id) {
		mayLog(`findBestMatchLLM: matched row for "${parsedTerm}" has no id`)
		return { type: 'text', text: `Could not match "${phrase}" to a dataset term: the matched term is missing an id.` }
	}
	// db_rows.name is the dictionary term id (see parse_dataset_db in utils.ts).
	// LLM doesn't produce a native similarity score; use 1 so the downstream threshold treats this as confident.
	const retVal = {
		id: matchedRow.id,
		name: matchedRow.name,
		type: matchedRow.term_type,
		score: 1
	}
	return retVal
}

export function parse_db_rows(db_row: DbRows) {
	let output_string: string =
		'Name of the field is:"' +
		db_row.name +
		'". This field is of the type:' +
		db_row.term_type +
		'. Description: ' +
		db_row.description

	if (db_row.values.length > 0) {
		output_string += 'This field contains the following possible values.'
		for (const value of db_row.values) {
			if (value.value && value.value.label) {
				output_string += 'The key is "' + value.key + '" and the label is "' + value.value.label + '".'
			}
		}
	}
	return output_string
}

export type DbRows = {
	/** ID of the term */
	id: string
	/** Name of the term */
	name: string
	/** Description of the term in plain language */
	description: string
	/** The type of variable stored in the DB (e.g. categorical, float) */
	term_type: string
	/** Array of {key,value} terms storing the possible categories for a categorical variable */
	values: DbValue[]
}

export type DbValue = {
	/** Name of the key */
	key: string
	/** Object of values corresponding to the key */
	value: any
}
