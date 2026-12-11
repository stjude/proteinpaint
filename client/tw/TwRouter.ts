import type { TermWrapper } from '#types'
import type { TwOpts, TwBase } from './TwBase'
import { mayHydrateDictTwLst, get$id } from '#termsetting'
import { getTermDataSampleTypes } from '#shared/terms.js'
import { fillTermSampleTypes } from '#dom/sampleTypeSelect'
// TODO: may convert these to dynamic imports
import { QualValues, QualPredefinedGS, QualCustomGS } from './qualitative.ts'
import { GvBase, GvValues, GvPredefinedGS, GvCustomGS } from './geneVariant.ts'
import { NumericBase, NumRegularBin, NumCustomBins, NumCont, NumSpline } from './numeric.ts'
import { CollectionBase, CollectionCont, CollectionFraction, CollectionQual } from './termCollection'
import * as tt from '#types'

export const routedTermTypes = new Set([
	tt.CATEGORICAL,
	tt.INTEGER,
	tt.FLOAT,
	tt.GENE_VARIANT,
	tt.GENE_EXPRESSION,
	tt.ISOFORM_EXPRESSION,
	tt.JUNCTION,
	tt.DATE,
	tt.METABOLITE_INTENSITY,
	tt.PROTEOME_ABUNDANCE,
	tt.SSGSEA,
	tt.SNP,
	tt.SINGLECELL_GENE_EXPRESSION,
	tt.SINGLECELL_NUMERIC_VALUE,
	tt.SINGLECELL_CELLTYPE,
	tt.PSEUDOBULK,
	tt.LIGAND_RECEPTOR,
	tt.TERM_COLLECTION,
	tt.DNA_METHYLATION
])

export type UseCase = {
	target: string
	detail: string
}

export type TwInitOpts = {
	useCase?: UseCase
}

export class TwRouter {
	opts: any

	constructor(opts) {
		this.opts = opts
	}

	static init(tw: TermWrapper, opts: TwOpts = {}): TwBase {
		switch (tw.type) {
			case 'NumTWRegularBin':
				return new NumRegularBin(tw, opts)
			case 'NumTWCustomBin':
				return new NumCustomBins(tw, opts)
			case 'NumTWCont':
				return new NumCont(tw, opts)
			case 'NumTWSpline':
				return new NumSpline(tw, opts)

			case 'GvValuesTW':
				return new GvValues(tw, opts)
			case 'GvPredefinedGsTW':
				return new GvPredefinedGS(tw, opts)
			case 'GvCustomGsTW':
				return new GvCustomGS(tw, opts)

			case 'QualTWValues':
				return new QualValues(tw, opts)
			case 'QualTWPredefinedGS':
				return new QualPredefinedGS(tw, opts)
			case 'QualTWCustomGS':
				return new QualCustomGS(tw, opts)

			case 'TermCollectionTWCont':
				return new CollectionCont(tw, opts)
			case 'TermCollectionTWFraction':
				return new CollectionFraction(tw, opts)
			case 'TermCollectionTWQual':
				return new CollectionQual(tw, opts)

			default:
				throw `unable to init(tw)`
		}
	}

	static async initRaw(rawTw /*: RawTW*/, opts: TwOpts = {}): Promise<TwBase> {
		const tw = await TwRouter.fill(rawTw, opts)
		const xtw = TwRouter.init(tw, opts)
		if (!xtw.$id) xtw.$id = await get$id(xtw.getMinCopy())
		return xtw
	}

	static async fill(tw /*: RawTW*/, opts: TwOpts = {}): Promise<TermWrapper> {
		await TwRouter.preprocess(tw, opts?.vocabApi)
		const type = tw.term.type == 'float' || tw.term.type == 'integer' ? 'numeric' : tw.term.type
		opts.defaultQ = opts.defaultQByTsHandler?.[type] || null

		switch (tw.term.type) {
			case 'categorical':
			case tt.SINGLECELL_CELLTYPE:
			case 'snp': {
				const { QualitativeBase } = await import('./qualitative')
				return await QualitativeBase.fill(tw, opts)
			}

			case 'integer':
			case 'float':
			case 'geneExpression':
			case 'isoformExpression':
			case tt.JUNCTION:
			case 'metaboliteIntensity':
			case 'proteomeAbundance':
			case 'date':
			case 'ssGSEA':
			case tt.SINGLECELL_GENE_EXPRESSION:
			case tt.SINGLECELL_NUMERIC_VALUE:
			case tt.PSEUDOBULK:
			case tt.LIGAND_RECEPTOR:
			case 'dnaMethylation':
				return await NumericBase.fill(tw, opts)

			// case 'condition':
			// 	return

			// case 'survival':
			// 	return

			case 'geneVariant':
				return await GvBase.fill(tw, opts)

			case 'termCollection':
				return await CollectionBase.fill(tw, opts)

			default:
				throw `unrecognized tw.term?.type='${tw.term?.type}'`
		}
	}

	// can reuse this function to generate valid preprocessed tw
	// for term-type specific unit tests
	static async preprocess(tw /*: RawTW*/, vocabApi?: any) {
		const keys = Object.keys(tw)
		if (!keys.length) throw `empty tw object`
		if (tw.id && !tw.term) {
			// for dev work, testing, and URLs, it's convenient to only specify tw.id for a dictionary tw,
			// must support creating a hydrated tw.term from a minimal dict tw
			await mayHydrateDictTwLst([tw], vocabApi)
			delete tw.id
		}

		if (!tw.q) tw.q = {}
		if (!tw.q.isAtomic) tw.q.isAtomic = true
		TwRouter.reshapeLegacyTw(tw)
		TwRouter.mayFillSampleTypes(tw, vocabApi?.termdbConfig)
	}

	// For a dataset with sample ancestry, fills in the sample types of a term that states none, and sets the
	// label from the term's sample types, see fillTermSampleTypes(). A term picker sets both, but a term stated
	// in a url or a session may have neither, or a stale label
	static mayFillSampleTypes(tw, termdbConfig?: any) {
		if (!termdbConfig?.hasSampleAncestry) return
		// the fill() of its q type fills these for a geneVariant term, once it has set the dts and origins that the
		// tw reads, see mayFillSampleTypes() in ./geneVariant.ts
		if (tw.term.type == tt.GENE_VARIANT) return
		fillTermSampleTypes(tw.term, getTermDataSampleTypes(tw.term, termdbConfig), termdbConfig)
	}

	// check for legacy tw structure that could be
	// present in old saved sessions
	static reshapeLegacyTw(tw) {
		// check for legacy q.groupsetting{}
		if (Object.keys(tw.q).includes('groupsetting')) {
			if (!tw.q.groupsetting.inuse) {
				tw.q.type = 'values'
			} else if (tw.q.type == 'predefined-groupset') {
				tw.q.predefined_groupset_idx = tw.q.groupsetting.predefined_groupset_idx
			} else if (tw.q.type == 'custom-groupset') {
				tw.q.customset = tw.q.groupsetting.customset
			} else {
				throw 'invalid q.type'
			}
			delete tw.q['groupsetting']
		}
	}
}
