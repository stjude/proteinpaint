import {
	type LigandReceptorTerm,
	type RawLigandReceptorTerm,
	type LRFeatureType,
	LRFeatureTypes,
	LRAggregateFeatures,
	LIGAND_RECEPTOR
} from '#types'
import { type TwOpts } from './TwBase.ts'

const termType = LIGAND_RECEPTOR

/** what the dataset tells the client of its ligand-receptor data: termdbConfig.queries.singleCell.LR */
export type LRConfig = {
	valueLabel?: string
	/** the cell groups, in display order; a subtype names its lineage as parent */
	groups?: { name: string; label?: string; parent?: string }[]
	/** the feature types with a matrix, which are those that a term can be made of and that can be tested */
	featureTypes?: LRFeatureType[]
}

export function getLRConfig(termdbConfig: any): LRConfig {
	return termdbConfig?.queries?.singleCell?.LR || {}
}

/** the feature types, in the order a control lists them, and what a feature of each is called in a column header */
export const LR_FEATURE_TYPES: { value: LRFeatureType; label: string; column: string }[] = [
	{ value: 'pathway', label: 'Pathways', column: 'Pathway' },
	{ value: 'interaction', label: 'Interactions', column: 'Interaction' },
	{ value: 'aggregate', label: 'Totals', column: 'Total' }
]

/** The feature type that a control starts on: pathways, which are fewer and easier to read than the
 * interactions, where the dataset has their matrix. undefined for a dataset without a matrix */
export function getDefaultLRFeatureType(termdbConfig: any): LRFeatureType | undefined {
	const types = getLRConfig(termdbConfig).featureTypes || []
	return LR_FEATURE_TYPES.find(f => types.includes(f.value))?.value
}

/** the label of a cell group, which is its name when the dataset gives no label */
export function getLRGroupLabel(LR?: LRConfig): (group: string) => string {
	const labels = new Map((LR?.groups || []).map(g => [g.name, g.label || g.name]))
	return group => labels.get(group) || group
}

/** what a feature is, besides its sender and receiver: the name of an interaction, a pathway, or which total.
 * d.name: the display label of an interaction, where known */
export function getLRFeatureLabel(d: { feature: string; name?: string }, LR?: LRConfig): string {
	if (d.feature == 'count') return 'Number of interactions'
	if (d.feature == 'weight') return `Summed ${(LR?.valueLabel || 'value').toLowerCase()}`
	return d.name || d.feature
}

export class LigandReceptorBase {
	type = termType
	source: string
	target: string
	featureType: LRFeatureType
	feature: string

	/** fills in a missing id and name, in place */
	static fill(term: RawLigandReceptorTerm, opts: TwOpts = {}) {
		if (term instanceof LigandReceptorBase) return
		LigandReceptorBase.validate(term)
		if (!term.id) term.id = [term.featureType, term.source, term.target, term.feature].join('|')
		if (!term.name) term.name = getLigandReceptorTermName(term, opts.vocabApi?.termdbConfig?.queries?.singleCell?.LR)
		return term as LigandReceptorTerm
	}

	static validate(term: RawLigandReceptorTerm) {
		if (!term || typeof term !== 'object') throw new Error('term is not an object')
		if (term.type != termType) throw new Error(`incorrect term.type='${term?.type}', expecting '${termType}'`)
		for (const k of ['source', 'target', 'feature'] as const) {
			if (!term[k] || typeof term[k] !== 'string') throw new Error(`term.${k} is missing or not a string`)
		}
		if (!LRFeatureTypes.includes(term.featureType)) throw new Error('term.featureType is missing or invalid')
		if (term.featureType == 'aggregate' && !(LRAggregateFeatures as readonly string[]).includes(term.feature))
			throw new Error(`term.feature must be 'count' or 'weight' when term.featureType is 'aggregate'`)
	}

	constructor(term: RawLigandReceptorTerm | LigandReceptorTerm) {
		LigandReceptorBase.validate(term)
		this.source = term.source
		this.target = term.target
		this.featureType = term.featureType
		this.feature = term.feature
	}
}

/** the default name of a term: the pair of cell groups, then what the value is.
LR: termdbConfig.queries.singleCell.LR, for the labels of the cell groups and of the value; the group names
and a generic label are used without it.
interactionName: the display label of the interaction of the term, where known; its id is used without it */
export function getLigandReceptorTermName(
	term: RawLigandReceptorTerm,
	LR?: LRConfig,
	interactionName?: string
): string {
	const label = getLRGroupLabel(LR)
	const pair = `${label(term.source)} → ${label(term.target)}`
	if (term.featureType == 'pathway') return `${pair}, ${term.feature} pathway`
	if (term.featureType == 'aggregate') {
		if (term.feature == 'count') return `${pair}, number of interactions`
		return `${pair}, summed ${(LR?.valueLabel || 'value').toLowerCase()}`
	}
	return `${pair}, ${interactionName || term.feature}`
}
