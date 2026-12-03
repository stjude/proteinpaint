import type { NumericBaseTerm, PresetNumericBins } from '../index.ts'

/** what a ligand-receptor value describes for a directed pair of cell groups: one interaction, one pathway,
or all interactions */
export const LRFeatureTypes = ['interaction', 'pathway', 'aggregate'] as const
export type LRFeatureType = (typeof LRFeatureTypes)[number]

/** the features of the aggregate feature type: the number of significant interactions, and the sum of their values */
export const LRAggregateFeatures = ['count', 'weight'] as const

/** A ligand-receptor (cell-cell communication) value of a sample, for one directed pair of cell groups.
The data is ds.queries.singleCell.LR, see the type SingleCellLR. The four fields source, target,
featureType and feature name one row of the matrix of that feature type. */
export type LigandReceptorTerm = NumericBaseTerm & {
	type: 'ligandReceptor'
	/** the cell group that sends the signal */
	source: string
	/** the cell group that receives the signal */
	target: string
	featureType: LRFeatureType
	/** by featureType: an interaction id, a pathway name, or one of LRAggregateFeatures */
	feature: string
	bins?: PresetNumericBins
}

/** as received: the client fills in a missing id and name */
export type RawLigandReceptorTerm = Omit<LigandReceptorTerm, 'id' | 'name'> & { id?: string; name?: string }
