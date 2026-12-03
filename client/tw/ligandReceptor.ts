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
and a generic label are used without it */
export function getLigandReceptorTermName(
	term: RawLigandReceptorTerm,
	LR?: { valueLabel?: string; groups?: { name: string; label?: string }[] }
): string {
	const label = (group: string) => LR?.groups?.find(g => g.name == group)?.label || group
	const pair = `${label(term.source)} → ${label(term.target)}`
	if (term.featureType == 'pathway') return `${pair}, ${term.feature} pathway`
	if (term.featureType == 'aggregate') {
		if (term.feature == 'count') return `${pair}, number of interactions`
		return `${pair}, summed ${(LR?.valueLabel || 'value').toLowerCase()}`
	}
	return `${pair}, ${term.feature}`
}
