import type { LlmConfig, DbRows } from '#types'
import type Database from 'better-sqlite3'
import type { Value, DictTerm, GeneSetTerm } from './entity2termObj.ts'
import type { MsgToUser } from './scaffoldTypes.ts'
import { isMsgToUser } from './scaffoldTypes.ts'
import { route_to_appropriate_llm_provider } from './routeAPIcall.ts'
import { parse_dataset_db, getGenesForGeneset } from './utils.ts'
import { mayLog } from '#src/helpers.ts'
import { TermTypes } from '#types'

//>>>> Bin Config Types Definitions start
interface BinEntry {
	start?: number
	stop?: number
	startunbounded?: boolean
	stopunbounded?: boolean
	startinclusive: boolean
	stopinclusive: boolean
	label: string
}

interface RegularBinConfig {
	type: 'regular-bin'
	mode: 'discrete' | 'continuous'
}

interface CustomBinConfig {
	type: 'custom-bin'
	mode: 'discrete' | 'continuous'
	startinclusive: boolean
	lst: BinEntry[]
}
type BinConfig = RegularBinConfig | CustomBinConfig
//<<< Bin Config Types Definitions end

export function convert2TwTvs(
	match: { id: string; name: string; score: number }, // Dictionary match result
	type: string, // 'summary', 'de', or 'matrix'
	key: string, // tw1, tw2, tw3, or filter
	ds: any
) {
	if (type === 'summary') {
		const term = ds.cohort.termdb.q.termjsonByOneid(match.id)
		if (key === 'tw1' || key === 'tw2' || key === 'tw3') {
			// Generate tw object
			if (!term) throw new Error(`Invalid term id: ${match.id}`)
			const tw: any = { id: term.id }
			if (term.type == 'float' || term.type == 'integer') {
				tw.q = { mode: 'continuous' }
			}
			return tw
		} else if (key === 'filter') {
			// Generate tvslst object for filter
			if (!term) throw new Error(`Invalid filter term id: ${match.id}`)
			return {
				type: 'tvslst',
				in: true,
				lst: [{ type: 'tvs', tvs: { term } }]
			}
		} else {
			throw new Error(`Unknown key: ${key}`)
		}
	} else {
		throw 'Other plot types other than summary not yet supported'
	}
}

// Intermediate shapes produced after LLM resolution, before being turned into tvs nodes.
type ResolvedCatFilter = {
	kind: 'categorical'
	termObj: Value
	values: { key: string; label: string }[] // array so multi-category merges work (mirrors sortSameCategoricalFilterKeys)
	logicalOperator?: '&' | '|'
}
type ResolvedNumFilter = {
	kind: 'numeric'
	termObj: Value
	start?: string
	stop?: string
	logicalOperator?: '&' | '|'
}
type ResolvedFilter = ResolvedCatFilter | ResolvedNumFilter

/** Stable id for a term — matches on id for DictTerm, gene for GeneTerm, region for MethTerm. */
function getTermId(term: Value['term']): string {
	if ('id' in term) return term.id
	if ('gene' in term) return term.gene
	if ('chr' in term) return `${term.chr}:${term.startPos}-${term.endPos}`
	return ''
}

/**
 * sortSameCategoricalFilterKeys-equivalent for ResolvedFilter[]: when the same categorical term
 * appears multiple times (e.g. "males or females"), collapse them into a single entry with
 * merged value keys. Mirrors filter.ts's sortSameCategoricalFilterKeys(), but operates on our
 * pre-resolved intermediate shape (so we don't need ds for termdb lookups).
 */
function sortSameCategoricalFilterKeys(resolved: ResolvedFilter[]): ResolvedFilter[] {
	const sorted: ResolvedFilter[] = []
	const seenCatIdx = new Map<string, number>() // term id -> index into sorted[]
	for (const r of resolved) {
		if (r.kind === 'categorical') {
			const id = getTermId(r.termObj.term)
			const existingIdx = seenCatIdx.get(id)
			if (existingIdx !== undefined) {
				const existing = sorted[existingIdx] as ResolvedCatFilter
				for (const v of r.values) {
					if (!existing.values.some(ev => ev.key === v.key && ev.label === v.label)) existing.values.push(v)
				}
				continue
			}
			seenCatIdx.set(id, sorted.length)
		}
		sorted.push(r)
	}
	return sorted
}

/** Build a single tvs node from one ResolvedFilter (categorical → values[], numeric → ranges[]). */
function buildTvsNode(r: ResolvedFilter): any {
	if (r.kind === 'categorical') {
		return {
			type: 'tvs',
			tvs: {
				term: r.termObj.term,
				values: r.values.map(v => ({ key: v.key, label: v.label }))
			}
		}
	}
	const range: any = {}
	if (r.start && !r.stop) {
		range.start = Number(r.start)
		range.stopunbounded = true
	} else if (r.stop && !r.start) {
		range.stop = Number(r.stop)
		range.startunbounded = true
	} else if (r.start && r.stop) {
		range.start = Number(r.start)
		range.stop = Number(r.stop)
	}
	return {
		type: 'tvs',
		tvs: {
			term: r.termObj.term,
			ranges: [range]
		}
	}
}

/**
 * generate_filter_term-equivalent: build a flat tvslst from a list whose items are either a
 * ResolvedFilter (leaf) or a previously-assembled tvslst (nested child). Mirrors filter.ts's
 * generate_filter_term(): nested tvslst items are pushed as-is; ResolvedFilter items are
 * converted to tvs nodes; join is taken from any ResolvedFilter's logicalOperator (last wins),
 * defaulting to 'and' when items.length > 1 and nothing was set.
 */
function generateFlatTvslst(items: Array<ResolvedFilter | any>): any {
	const localfilter: any = { type: 'tvslst', in: true, lst: [] as any[] }
	for (const f of items) {
		if (f && f.type === 'tvslst') {
			localfilter.lst.push(f)
			continue
		}
		const r = f as ResolvedFilter
		if (r.logicalOperator) {
			localfilter.join = r.logicalOperator === '&' ? 'and' : 'or'
		}
		localfilter.lst.push(buildTvsNode(r))
	}
	if (items.length > 1 && !localfilter.join) {
		throw 'join term missing for multiple filter items:' + JSON.stringify(items)
	}
	return localfilter
}

export async function resolveToTvs(
	tvsValues: Value[],
	db: Database.Database,
	llm: LlmConfig
): Promise<any | MsgToUser> {
	// Resolve each filter phrase via the LLM helpers into an intermediate ResolvedFilter, then
	// assemble a tvslst matching filter.ts's validate_filter() + generate_filter_term() output:
	//   { type: 'tvslst', in: true, join?: 'and'|'or',
	//     lst: [ { type: 'tvs', tvs: { term, values|ranges } }, ... ] }
	// Categorical leaves get tvs.values[{ key }]; numeric leaves get
	// tvs.ranges[{ start?, stop?, startunbounded?, stopunbounded? }].
	// Each phrase's resolution is independent of the others, so they run concurrently instead of
	// one LLM round-trip at a time.
	const results: (ResolvedFilter | MsgToUser | null)[] = await Promise.all(
		tvsValues.map(async (termObj): Promise<ResolvedFilter | MsgToUser | null> => {
			if (termObj.term.type === 'categorical') {
				const categoricalFilterTerm = await getCategoricalFilterTermValues(termObj, db, llm)
				if (isMsgToUser(categoricalFilterTerm)) return categoricalFilterTerm
				if (!categoricalFilterTerm) {
					mayLog(`resolveToTvs: skipping categorical filter term (no result): "${termObj.phrase}"`)
					return null
				}
				// Validate the category value against the term's actual values
				// (similar logic to generate_filter_term() in filter.ts)
				let cat: string | undefined
				if ('id' in termObj.term) {
					const dataset_db_output = await parse_dataset_db(db)
					if (isMsgToUser(dataset_db_output)) return dataset_db_output
					const { db_rows } = dataset_db_output
					const dbRow = db_rows.find(r => r.id === (termObj.term as DictTerm).id)
					if (dbRow) {
						for (const dbVal of dbRow.values) {
							if (dbVal.key.toLowerCase() === categoricalFilterTerm.value.toLowerCase()) cat = dbVal.value?.label
							else if (dbVal.value?.label?.toLowerCase() === categoricalFilterTerm.value.toLowerCase())
								cat = dbVal.value?.label
						}
					}
				}
				if (!cat) {
					return {
						type: 'text',
						text: `Invalid category "${categoricalFilterTerm.value}" for filter term "${termObj.phrase}"`
					} as MsgToUser
				}
				return {
					kind: 'categorical',
					termObj,
					values: [{ key: categoricalFilterTerm.value, label: cat }],
					logicalOperator: termObj.logicalOperator
				}
			} else if (
				termObj.term.type === 'integer' ||
				termObj.term.type === 'float' ||
				termObj.term.type === TermTypes.GENE_EXPRESSION ||
				termObj.term.type === TermTypes.SSGSEA // Will need to add more nonDict term types here as needed, e.g. methylation, CNV, etc.
			) {
				const numericFilterTerm = await getNumericFilterTermValues(termObj, db, llm)
				if (isMsgToUser(numericFilterTerm)) return numericFilterTerm
				if (!numericFilterTerm) {
					mayLog(`resolveToTvs: skipping numeric filter term (no result): "${termObj.phrase}"`)
					return null
				}
				return {
					kind: 'numeric',
					termObj,
					start: numericFilterTerm.start,
					stop: numericFilterTerm.stop,
					logicalOperator: termObj.logicalOperator
				}
			}
			return null
		})
	)

	for (const r of results) {
		if (isMsgToUser(r)) return r
	}
	const resolved: ResolvedFilter[] = results.filter((r): r is ResolvedFilter => r !== null)

	// Merge duplicate categorical term ids into a single entry (sortSameCategoricalFilterKeys).
	const sorted = sortSameCategoricalFilterKeys(resolved)

	// Assemble. Mirrors validate_filter() in filter.ts:
	//   - 0 entries: empty tvslst
	//   - 1 or 2 entries: single generateFlatTvslst() call producing a flat tvslst
	//   - >2 entries: iteratively pair the accumulated tvslst with the next leaf to nest them,
	//     so each additional filter adds one wrapping tvslst layer.
	if (sorted.length === 0) {
		const empty = { type: 'tvslst', in: true, lst: [] as any[] }
		mayLog('localfilter:', JSON.stringify(empty))
		return empty
	}

	if (sorted.length <= 2) {
		const out = generateFlatTvslst(sorted)
		mayLog('localfilter:', JSON.stringify(out))
		return out
	}

	let current: any = null
	for (let i = 0; i < sorted.length - 1; i++) {
		const pair: Array<ResolvedFilter | any> = []
		if (i === 0) {
			pair.push(sorted[0])
		} else {
			pair.push(current)
		}
		pair.push(sorted[i + 1])
		current = generateFlatTvslst(pair)
	}
	mayLog('localfilter:', JSON.stringify(current))
	return current
}

// This function's main task is to detect if custom binning is requested in the user prompt
async function parseBinConfig(phrase: string, llm: LlmConfig): Promise<BinConfig | MsgToUser> {
	const prompt = `You are a bioinformatics visualization assistant specialized in data binning configuration.
Your task is to analyze a user phrase and determine if it contains a request for custom binning of a numeric variable.
Respond ONLY with a valid JSON object. No explanation, no markdown, no code blocks.

## Output formats

### Format 1 — No custom binning requested:
Use this when the phrase simply names a variable without specifying any grouping or binning criteria.
{
  "type": "regular-bin",
  "mode": "discrete"
}

### Format 2 — Custom binning requested:
Use this when the phrase specifies groups, thresholds, ranges, quartiles, or any custom segmentation.
{
  "type": "custom-bin",
  "mode": "discrete",
  "lst": [
    {
      "startunbounded": true,
      "stop": <number>,
      "startinclusive": true,
      "stopinclusive": false,
      "label": "<label>"
    },
    {
      "start": <number>,
      "stop": <number>,
      "startinclusive": true,
      "stopinclusive": false,
      "label": "<label>"
    },
    {
      "start": <number>,
      "startinclusive": true,
      "stopunbounded": true,
      "stopinclusive": true,
      "label": "<label>"
    }
  ]
}

## Rules
- The first bin must always have "startunbounded": true
- The last bin must always have "stopunbounded": true
- Every bin must have a descriptive "label"
- Bins must be contiguous — the "stop" of one bin must equal the "start" of the next
- All numeric values must be numbers, not strings
- If the phrase only contains a variable name with no grouping criteria, always use Format 1

## Examples

Input: "age at diagnosis"
Output: {"type":"regular-bin","mode":"discrete"}

Input: "early (<10) and late (>=10) onset age at diagnosis"
Output:
{
  "type": "custom-bin",
  "mode": "discrete",
  "lst": [
    {
      "startunbounded": true,
      "stop": 10,
      "startinclusive": true,
      "stopinclusive": false,
      "label": "early onset (<10)"
    },
    {
      "start": 10,
      "startinclusive": true,
      "stopunbounded": true,
      "stopinclusive": true,
      "label": "late onset (>=10)"
    }
  ]
}

Input: "survival divided into 3 groups: short (<12 months), medium (12-60 months), long (>60 months)"
Output:
{
  "type": "custom-bin",
  "mode": "discrete",
  "lst": [
    {
      "startunbounded": true,
      "stop": 12,
      "startinclusive": true,
      "stopinclusive": false,
      "label": "short (<12 months)"
    },
    {
      "start": 12,
      "stop": 60,
      "startinclusive": true,
      "stopinclusive": false,
      "label": "medium (12-60 months)"
    },
    {
      "start": 60,
      "startinclusive": true,
      "stopunbounded": true,
      "stopinclusive": true,
      "label": "long (>60 months)"
    }
  ]
}

Analyze this phrase and return the appropriate JSON object: "${phrase}"
`
	const raw = await route_to_appropriate_llm_provider(prompt, llm, llm.classifierModelConfig)
	// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
	if (isMsgToUser(raw)) return raw

	// ── Parse and validate response ───────────────────────────────────────
	const text = raw
		.trim()
		.replace(/```json/g, '')
		.replace(/```/g, '')
		.trim()

	let parsed: RegularBinConfig | CustomBinConfig

	try {
		parsed = JSON.parse(text)
	} catch {
		mayLog('Failed to parse bin config response:', text)
		// Safe fallback — return regular bin if parsing fails
		return { type: 'regular-bin', mode: 'discrete' } as RegularBinConfig
	}

	// ── Validate structure ────────────────────────────────────────────────
	if (parsed.type === 'custom-bin') {
		if (!Array.isArray(parsed.lst) || parsed.lst.length === 0) {
			mayLog('custom-bin response missing lst array — falling back to regular-bin')
			return { type: 'regular-bin', mode: 'discrete' } as RegularBinConfig
		}
		// Ensure first bin has startunbounded and last bin has stopunbounded
		parsed.lst[0].startunbounded = true
		parsed.lst[parsed.lst.length - 1].stopunbounded = true
	}
	return parsed
}

async function resolveToTw(twValue: Value, llm: LlmConfig, genome: any, regressionType?: string) {
	// Main objective is to support bin configs
	if (twValue.type === 'dictionary') {
		const twValueTerm = twValue.term as DictTerm
		if (regressionType === 'cox' && (twValueTerm.type === 'survival' || twValueTerm.type === 'condition')) {
			// Cox outcomes are time-to-event/condition terms. Do not send them through the numeric
			// bin-config parser; the regression client expects the cox mode explicitly.
			return { id: twValueTerm.id, type: twValueTerm.type, q: { mode: 'cox' }, isDictionary: true }
		}
		// If it's a dictionary term and it is categorical, it doesn't support bins?
		// Check if this assumption is true with Robin/Colleen/Xin
		if (twValueTerm.type === 'categorical') {
			return { id: twValueTerm.id, type: 'categorical', q: { mode: 'discrete' }, isDictionary: true }
		} else if (regressionType === 'cox' && (twValueTerm.type === 'integer' || twValueTerm.type === 'float')) {
			// Cox predictors use continuous numeric covariates; do not ask the generic term resolver to
			// invent bins for them.
			return { id: twValueTerm.id, type: twValueTerm.type, q: { mode: 'continuous' }, isDictionary: true }
		} else {
			// For numeric terms, check if the phrase contains any binning language (e.g. "binned into 5 groups", "divided into quartiles", etc.)
			const binConfig = await parseBinConfig(twValue.phrase, llm)
			// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
			if (isMsgToUser(binConfig)) return binConfig
			if (!binConfig) throw new Error(`Failed to parse bin config from phrase: ${twValue.phrase}`)
			mayLog('Parsed bin config:', JSON.stringify(binConfig))
			return { id: twValueTerm.id, type: twValueTerm.type, q: binConfig, isDictionary: true }
		}
	} else {
		if (twValue.type === TermTypes.GENE_EXPRESSION) {
			const twValueTerm = twValue.term
			if ('gene' in twValueTerm && twValueTerm.gene) {
				return {
					gene: twValueTerm.gene.toUpperCase(),
					name: twValueTerm.gene.toUpperCase(),
					type: twValueTerm.type,
					q: { mode: 'continuous' }
				}
			} else if ('geneSet' in twValueTerm && twValueTerm.geneSet) {
				const genesForGeneset = getGenesForGeneset(genome, twValueTerm.geneSet)
				const genes: any[] = []
				if (!genesForGeneset || genesForGeneset.length === 0) {
					throw new Error(`No genes found for gene set "${twValueTerm.geneSet}"`)
				}
				for (const gene of genesForGeneset) {
					genes.push({
						gene: gene.symbol.toUpperCase(),
						name: gene.symbol.toUpperCase(),
						type: twValueTerm.type,
						q: { mode: 'continuous' }
					})
				}
				return {
					geneSet: genes,
					name: twValueTerm.geneSet,
					type: twValueTerm.type
				}
			} else {
				throw new Error(
					`Invalid ${TermTypes.GENE_EXPRESSION} term: missing gene or geneSet field in ${TermTypes.GENE_EXPRESSION} term for phrase "${twValue.phrase}"`
				)
			}
		} else if (twValue.type === TermTypes.SSGSEA) {
			const twValueTerm = twValue.term as GeneSetTerm
			return {
				id: twValueTerm.geneSet.toUpperCase(),
				name: twValueTerm.geneSet.toUpperCase(),
				type: twValueTerm.type
			}
		}
	}
}

export async function resolveToTwTvs(
	entity: Record<string, Value | Value[] | string | DbRows[] | undefined>,
	plotType: string,
	llm: LlmConfig,
	db: Database.Database,
	genome: any
) {
	if (!entity) throw new Error('Undefined entity provided')

	const twTvsObjects: Record<string, any> = {}

	if (plotType === 'summary') {
		// Every key's resolution is independent of the others, so they run concurrently.
		const entries = Object.entries(entity)
		const results = await Promise.all(
			entries.map(([key, value]) => {
				if (key === 'filter') {
					const filterValues = value as Value[] | undefined
					if (!filterValues) throw new Error(`Invalid term entity for key ${key}`)
					return resolveToTvs(filterValues, db, llm)
				}
				// For other keys (tw1, tw2, tw3), we expect a single Term in the array
				const twValue = value as Value | undefined
				if (!twValue) throw new Error(`Invalid term entity for key ${key}`)
				return resolveToTw(twValue, llm, genome)
			})
		)
		for (let i = 0; i < entries.length; i++) {
			const [key] = entries[i]
			const termWrapper = results[i]
			if (termWrapper && 'type' in termWrapper && (termWrapper as any).type === 'text') return termWrapper as MsgToUser
			mayLog(`Resolved term for key ${key}:`, JSON.stringify(termWrapper))
			twTvsObjects[key] = termWrapper
		}
	} else if (plotType === 'dge') {
		type Job = { key: string; filterValues: Value[] }
		const jobs: Job[] = []
		for (const [key, value] of Object.entries(entity)) {
			if (key === 'method') {
				twTvsObjects[key] = typeof value === 'string' ? value.toLowerCase() : value
				continue
			}
			const filterValues = value as Value[] | undefined
			if (!filterValues) throw new Error(`Invalid term entity for key ${key}`)
			jobs.push({ key, filterValues })
		}

		const results = await Promise.all(jobs.map(job => resolveToTvs(job.filterValues, db, llm)))
		for (let i = 0; i < jobs.length; i++) {
			const termWrapper = results[i]
			if (termWrapper && 'type' in termWrapper && termWrapper.type === 'text') return termWrapper as MsgToUser
			twTvsObjects[jobs[i].key] = termWrapper
		}
	} else if (plotType === 'hiercluster') {
		// Dicts → array of tws; filter → single tvslst
		const DictValues = entity['DictPhrases'] as Value[] | undefined
		if (!DictValues || DictValues.length === 0) throw new Error('Invalid Dict term entity for hierCluster')

		const [dictResults, filterResult] = await Promise.all([
			Promise.all(DictValues.map(gv => resolveToTw(gv, llm, genome))),
			entity['filter'] ? resolveToTvs(entity['filter'] as Value[], db, llm) : Promise.resolve(undefined)
		])

		const DictTws: any[] = []
		for (let i = 0; i < dictResults.length; i++) {
			const tw = dictResults[i]
			if (isMsgToUser(tw)) return tw
			if (!tw) throw new Error(`Failed to resolve Dict tw for phrase "${DictValues[i].phrase}"`)
			if (tw.type != 'float' && tw.type != 'integer' && tw.type != TermTypes.SSGSEA) {
				return {
					type: 'text',
					text: `Only numeric terms can be used in hierarchical clustering. Term "${DictValues[i].phrase}" is of type "${tw.type}". Please rephrase your request using only numeric terms for hierarchical clustering.`
				} as MsgToUser
			}
			DictTws.push(tw)
		}
		twTvsObjects['HierTerms'] = DictTws

		if (entity['filter']) {
			if (filterResult && 'type' in filterResult && filterResult.type === 'text') return filterResult as MsgToUser
			twTvsObjects['filter'] = filterResult
		}
	} else if (plotType === 'survival') {
		// term holds the already-resolved survival term(s) (a matched name string, or the full
		// list of dataset survival terms when none/ambiguous). Pass it through unchanged.
		if (entity['term'] !== undefined) {
			twTvsObjects['term'] = entity['term']
		}

		// term2 is the required stratification variable; resolve it like a single tw.
		const term2Value = entity['term2'] as Value | undefined
		if (!term2Value) throw new Error('Invalid term2 entity for survival')
		const term2Wrapper = await resolveToTw(term2Value, llm, genome)
		if (isMsgToUser(term2Wrapper)) return term2Wrapper
		if (!term2Wrapper) throw new Error(`Failed to resolve term2 for phrase "${term2Value.phrase}"`)
		mayLog('Resolved survival term2:', JSON.stringify(term2Wrapper))
		twTvsObjects['term2'] = term2Wrapper

		// optional cohort filter
		if (entity['filter']) {
			const filterValues = entity['filter'] as Value[]
			const termWrapper = await resolveToTvs(filterValues, db, llm)
			if (termWrapper && 'type' in termWrapper && termWrapper.type === 'text') return termWrapper as MsgToUser
			twTvsObjects['filter'] = termWrapper
		}
	} else if (plotType === 'cox') {
		const outcome = Array.isArray(entity.outcome) ? undefined : (entity.outcome as Value | undefined)
		const independent = entity.independent as Value[] | undefined
		if (!independent?.length) throw new Error('Cox regression requires at least one independent variable')
		// outcome, every independent predictor, and the filter are all independent of each other.
		const [outcomeWrapper, independentWrappers, filterWrapper] = await Promise.all([
			outcome ? resolveToTw(outcome, llm, genome, 'cox') : Promise.resolve(undefined),
			Promise.all(independent.map(value => resolveToTw(value, llm, genome, 'cox'))),
			entity.filter ? resolveToTvs(entity.filter as Value[], db, llm) : Promise.resolve(undefined)
		])
		if (outcome) {
			if (isMsgToUser(outcomeWrapper)) return outcomeWrapper
			twTvsObjects.outcome = outcomeWrapper
		} else {
			twTvsObjects.outcome = entity.outcome
		}
		twTvsObjects.independent = []
		for (let i = 0; i < independent.length; i++) {
			const wrapper = independentWrappers[i]
			if (isMsgToUser(wrapper)) return wrapper
			if (!wrapper) throw new Error(`Failed to resolve Cox predictor "${independent[i].phrase}"`)
			twTvsObjects.independent.push(wrapper)
		}
		if (entity.filter) {
			if (filterWrapper && 'type' in filterWrapper && (filterWrapper as any).type === 'text')
				return filterWrapper as MsgToUser
			twTvsObjects.filter = filterWrapper
		}
	} else if (plotType === 'matrix') {
		type Job =
			| { kind: 'filter'; key: string; filterValues: Value[] }
			| { kind: 'twLstItem'; key: string; twValue: Value }
			| { kind: 'single'; key: string; twValue: Value }

		const jobs: Job[] = []
		let hasTwLstKey = false
		for (const [key, value] of Object.entries(entity)) {
			if (key === 'filter') {
				const filterValues = value as Value[] | undefined
				if (!filterValues) throw new Error(`Invalid term entity for key ${key}`)
				jobs.push({ kind: 'filter', key, filterValues })
			} else if (key === 'twLst') {
				hasTwLstKey = true
				const twValues = value as Value[] | undefined
				if (!twValues || twValues.length === 0) throw new Error(`Invalid term entity for key ${key}`)
				// TOOD: better to restrict the types for twLst values
				for (const twValue of twValues) {
					if (!twValue) throw new Error(`Invalid term entity for key ${key}`)
					jobs.push({ kind: 'twLstItem', key, twValue })
				}
			} else {
				const twValue = value as Value | undefined
				if (!twValue) throw new Error(`Invalid term entity for key ${key}`)
				jobs.push({ kind: 'single', key, twValue })
			}
		}

		const results = await Promise.all(
			jobs.map(job =>
				job.kind === 'filter' ? resolveToTvs(job.filterValues, db, llm) : resolveToTw(job.twValue, llm, genome)
			)
		)

		const twLst: any[] = []
		for (let i = 0; i < jobs.length; i++) {
			const job = jobs[i]
			const result = results[i]
			if (job.kind === 'filter') {
				if (result && 'type' in result && result.type === 'text') return result as MsgToUser
				twTvsObjects[job.key] = result
			} else if (job.kind === 'twLstItem') {
				if (isMsgToUser(result)) return result
				if (!result) throw new Error(`Failed to resolve tw for phrase "${job.twValue.phrase}"`)
				mayLog(`Resolved term for twLst item:`, JSON.stringify(result))
				twLst.push(result)
			} else {
				if (isMsgToUser(result)) return result
				if (!result) throw new Error(`Failed to resolve tw for phrase "${job.twValue.phrase}"`)
				mayLog(`Resolved term for key ${job.key}:`, JSON.stringify(result))
				twTvsObjects[job.key] = result
			}
		}
		if (hasTwLstKey) twTvsObjects['twLst'] = twLst
	} else if (plotType === 'prebuiltscatter') {
		// prebuiltScatter handling
		if (entity['name']) {
			const nameValue = entity['name'] as Value | undefined
			if (!nameValue) throw new Error('Invalid name term entity for prebuiltScatter')
			twTvsObjects['name'] = nameValue.phrase
		}

		if (entity['colorBy'] && entity['colorBy'] === 'null') {
			twTvsObjects['colorBy'] = 'null'
		} else if (entity['colorBy']) {
			const colorByValue = entity['colorBy'] as Value | undefined
			if (!colorByValue) throw new Error('Invalid colorBy term entity for prebuiltScatter')
			const termWrapper = await resolveToTw(colorByValue, llm, genome)
			if (isMsgToUser(termWrapper)) return termWrapper
			if (!termWrapper) throw new Error(`Failed to resolve colorBy term for phrase "${colorByValue.phrase}"`)
			twTvsObjects['colorBy'] = termWrapper
		}

		if (entity['shapeBy'] && entity['shapeBy'] === 'null') {
			twTvsObjects['shapeBy'] = 'null'
		} else if (entity['shapeBy']) {
			const shapeByValue = entity['shapeBy'] as Value | undefined
			if (!shapeByValue) throw new Error('Invalid shapeBy term entity for prebuiltScatter')
			const termWrapper = await resolveToTw(shapeByValue, llm, genome)
			if (isMsgToUser(termWrapper)) return termWrapper
			if (!termWrapper) throw new Error(`Failed to resolve shapeBy term for phrase "${shapeByValue.phrase}"`)
			twTvsObjects['shapeBy'] = termWrapper
		}

		if (entity['divideBy']) {
			const divideByValue = entity['divideBy'] as Value | undefined
			if (!divideByValue) throw new Error('Invalid divideBy term entity for prebuiltScatter')
			const termWrapper = await resolveToTw(divideByValue, llm, genome)
			if (isMsgToUser(termWrapper)) return termWrapper
			if (!termWrapper) throw new Error(`Failed to resolve divideBy term for phrase "${divideByValue.phrase}"`)
			twTvsObjects['divideBy'] = termWrapper
		}

		if (entity['filter']) {
			const filterValues = entity['filter'] as Value[] | undefined
			if (!filterValues) throw new Error(`Invalid term entity for key filter`)
			const termWrapper = await resolveToTvs(filterValues, db, llm)
			if (termWrapper && 'type' in termWrapper && termWrapper.type === 'text') return termWrapper as MsgToUser
			twTvsObjects['filter'] = termWrapper
		}
	} else {
		throw 'Other plot types other than summary not yet supported'
	}
	return twTvsObjects
}

async function getCategoricalFilterTermValues(
	termObj: Value,
	db: Database.Database,
	llm: LlmConfig
): Promise<{ term: string; value: string } | MsgToUser | undefined> {
	// For categorical filters, we need to determine both the term and the specific value being filtered on
	// (e.g. "T cell" → term="cell_type" value="T_cell"). We ask an LLM to pick the rag_docs row whose
	// term + one of its enumerated values best matches termObj.phrase.
	if ('id' in termObj.term) {
		// Assuming categorical terms from the dictionary will have an 'id' field, while non-dictionary terms won't.
		const dataset_db_output = await parse_dataset_db(db)
		if (isMsgToUser(dataset_db_output)) return dataset_db_output
		const { db_rows, rag_docs } = dataset_db_output

		// Narrow to rows that actually describe a categorical term with enumerated values,
		// so the LLM is not distracted by numeric/condition/etc. rows.
		const candidateDocs: string[] = []
		for (let i = 0; i < db_rows.length; i++) {
			if (db_rows[i].term_type === 'categorical' && db_rows[i].values.length > 0) {
				candidateDocs.push(rag_docs[i])
			}
		}
		if (candidateDocs.length === 0) {
			mayLog('getCategoricalFilterTermValues: no categorical rows in DB')
			return undefined
		}

		const prompt = `You are an assistant that selects the best matching categorical dictionary term and its value for a user-supplied filter phrase.

You will be given:
1. A phrase describing a filter condition (e.g. "T cell", "male patients", "AML").
2. A list of dictionary rows. Each row describes one term: its field name, its type, its description, and the possible (key, label) values it can take.

Your job:
- Select the SINGLE row whose term (and one of its enumerated values) is most semantically similar to the phrase.
- From that row's possible values, select the SINGLE key whose label (or key) the phrase refers to.
- Return ONLY a JSON object conforming to this schema, with no explanation, no markdown, no extra keys:
  { "term": "<the field name of the selected row>", "value": "<the key of the selected value within that row>" }

Dictionary rows:
${candidateDocs.map((doc, i) => `Row ${i + 1}: ${doc}`).join('\n')}

Phrase: "${termObj.phrase}"

JSON response:`

		const response = await route_to_appropriate_llm_provider(prompt, llm, llm.classifierModelConfig)
		// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
		if (isMsgToUser(response)) return response
		let parsed: { term: string; value: string }
		try {
			parsed = JSON.parse(response) as { term: string; value: string }
		} catch (e) {
			mayLog(`getCategoricalFilterTermValues: failed to parse LLM response: ${response}`, e)
			return {
				type: 'text',
				text: `getCategoricalFilterTermValues: failed to parse LLM response: ${response}` + e
			}
		}
		if (!parsed.term || !parsed.value) {
			mayLog(`getCategoricalFilterTermValues: LLM response missing term/value: ${response}`)
			return undefined
		}
		mayLog(`getCategoricalFilterTermValues: phrase="${termObj.phrase}" → term="${parsed.term}" value="${parsed.value}"`)
		return parsed
	} else {
		throw 'getCategoricalFilterTermValues: termObj.term is not from dictionary, cannot determine categorical filter values'
	}
}

async function getNumericFilterTermValues(
	termObj: Value,
	db: Database.Database,
	llm: LlmConfig
): Promise<{ term: string; start?: string; stop?: string } | MsgToUser | undefined> {
	// For numeric filters, we need to determine the term being filtered on and any specified cutoffs
	// (e.g. "age > 60" → term="age" start="60"). Branch by termObj.term shape:
	//   - DictTerm: a single LLM call picks the term AND extracts cutoffs together
	//   - GeneTerm / MethTerm: the term identifier is already known; only extract cutoffs
	let termName: string

	if ('id' in termObj.term) {
		const dataset_db_output = await parse_dataset_db(db)
		if (isMsgToUser(dataset_db_output)) return dataset_db_output
		const { db_rows, rag_docs } = dataset_db_output

		const candidateDocs: string[] = []
		for (let i = 0; i < db_rows.length; i++) {
			if (db_rows[i].term_type === 'integer' || db_rows[i].term_type === 'float') {
				candidateDocs.push(rag_docs[i])
			}
		}
		if (candidateDocs.length === 0) {
			mayLog('getNumericFilterTermValues: no numeric rows in DB')
			return undefined
		}

		const prompt = `You are an assistant that selects the best matching numeric dictionary term for a user-supplied filter phrase, and extracts any numeric cutoffs from that phrase.

You will be given:
1. A phrase describing a numeric filter condition (e.g. "age > 60", "BMI between 20 and 30").
2. A list of dictionary rows. Each row describes one numeric term: its field name, its type (integer/float), and its description.

## Step 1: Select the term
- Select the SINGLE row whose term is most semantically similar to the phrase.

## Step 2: Extract cutoffs
- "> N", ">= N", "above N", "greater than N", "older than N", "higher than N", "at least N" → start = N
- "< N", "<= N", "below N", "less than N", "younger than N", "lower than N", "at most N" → stop = N
- "between A and B", "from A to B", "A to B", "in the range A-B" → start = A, stop = B
- Return numeric values as strings without units (e.g. "60" not "60 years").
- If the phrase contains implied cutoffs with ("early onset of cancer" → stop = 15), ("senior citizens" → start = 65), ("young patients" → stop = 30), use your best judgment to assign reasonable numeric values.
- Omit the "start" key if no lower bound is mentioned. Omit the "stop" key if no upper bound is mentioned.

Return ONLY a JSON object conforming to this schema, with no explanation, no markdown, no extra keys:
{ "term": "<the field name of the selected row>", "start": "<number>", "stop": "<number>" }


Dictionary rows:
${candidateDocs.map((doc, i) => `Row ${i + 1}: ${doc}`).join('\n')}

Phrase: "${termObj.phrase}"

JSON response:`

		const termResponse = await route_to_appropriate_llm_provider(prompt, llm, llm.classifierModelConfig)
		// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
		if (isMsgToUser(termResponse)) return termResponse
		let parsed: { term: string; start?: string; stop?: string }
		try {
			parsed = JSON.parse(termResponse) as { term: string; start?: string; stop?: string }
		} catch (e) {
			mayLog(`getNumericFilterTermValues: failed to parse term response: ${termResponse}`, e)
			return {
				type: 'text',
				text: `getNumericFilterTermValues: failed to parse term response: ${termResponse}` + e
			} as MsgToUser
		}
		if (!parsed.term) {
			mayLog(`getNumericFilterTermValues: LLM response missing term: ${termResponse}`)
			return undefined
		}
		if (!parsed.start && !parsed.stop) {
			throw `getNumericFilterTermValues: no start or stop could be extracted from phrase "${termObj.phrase}"`
		}
		mayLog(
			`getNumericFilterTermValues: phrase="${termObj.phrase}" → term="${parsed.term}" start="${
				parsed.start ?? ''
			}" stop="${parsed.stop ?? ''}"`
		)
		return { term: parsed.term, start: parsed.start, stop: parsed.stop }
	}
	if ('gene' in termObj.term) {
		termName = termObj.term.gene
	} else if ('chr' in termObj.term) {
		termName = `${termObj.term.chr}:${termObj.term.startPos}-${termObj.term.endPos}`
	} else {
		throw 'getNumericFilterTermValues: unknown term shape — expected DictTerm, GeneTerm, or MethTerm'
	}

	const cutoffPrompt = `You are an assistant that extracts numeric cutoffs from a filter phrase.

Given a phrase describing a numeric filter, extract any lower bound (start) and/or upper bound (stop).

Interpretation rules:
- "> N", ">= N", "above N", "greater than N", "older than N", "higher than N", "at least N" → start = N
- "< N", "<= N", "below N", "less than N", "younger than N", "lower than N", "at most N" → stop = N
- "between A and B", "from A to B", "A to B", "in the range A-B" → start = A, stop = B
- Return numeric values as strings without units (e.g. "60" not "60 years").
- If the phrase contains implied cutoffs with ("early onset of cancer" → stop = 15), ("senior citizens" → start = 65), ("young patients" → stop = 30), use your best judgment to assign reasonable numeric values.
- Omit the "start" key if no lower bound is mentioned. Omit the "stop" key if no upper bound is mentioned.
- Return ONLY a JSON object, with no explanation, no markdown, no extra keys:
  { "start": "<number>", "stop": "<number>" }

Phrase: "${termObj.phrase}"

JSON response:`

	const cutoffResponse = await route_to_appropriate_llm_provider(cutoffPrompt, llm, llm.classifierModelConfig)
	// The LLM provider call failed and returned a user-facing message; propagate it for UI display.
	if (isMsgToUser(cutoffResponse)) return cutoffResponse
	let start: string | undefined
	let stop: string | undefined
	try {
		const parsed = JSON.parse(cutoffResponse) as { start?: string; stop?: string }
		start = parsed.start
		stop = parsed.stop
	} catch (e) {
		mayLog(`getNumericFilterTermValues: failed to parse cutoff response: ${cutoffResponse}`, e)
		return {
			type: 'text',
			text: `getNumericFilterTermValues: failed to parse cutoff response: ${cutoffResponse}` + e
		} as MsgToUser
	}

	if (!start && !stop) {
		throw `getNumericFilterTermValues: no start or stop could be extracted from phrase "${termObj.phrase}"`
	}

	mayLog(
		`getNumericFilterTermValues: phrase="${termObj.phrase}" → term="${termName}" start="${start ?? ''}" stop="${
			stop ?? ''
		}"`
	)
	return { term: termName, start, stop }
}
