import type {
	NumericTerm,
	NumericQ,
	NumTW,
	NumTWRegularBin,
	NumTWCustomBin,
	NumTWCont,
	NumTWSpline,
	RawNumTW,
	RawNumTWRegularBin,
	RawNumTWCustomBin,
	RawNumTWCont,
	RawNumTWSpline,
	ContinuousNumericQ,
	SplineNumericQ,
	StartUnboundedBin,
	StopUnboundedBin,
	RegularNumericBinConfig,
	CustomNumericBinConfig
} from '#types'
import { TwBase, type TwOpts } from './TwBase.ts'
import { isNumeric, toUserUnit } from '#shared/helpers.js'
import { roundValueAuto } from '#shared/roundValue.js'
import { copyMerge } from '#rx'
import { GeneExpBase } from './geneExpression.ts'
import { IsoformExpBase } from './isoformExpression.ts'
import { MetaboliteIntensityBase } from './metaboliteIntensity.ts'
import { ProteomeAbundanceBase } from './proteomeAbundance.ts'
import { DateBase } from './date.ts'
import { SsGSEABase } from './ssGSEA.ts'
import { DnaMethylationBase } from './dnaMethylation.ts'
import { SingleCellGeneExpressionBase } from './singleCellGeneExpression.ts'
import { PseudobulkBase } from './pseudobulk.ts'
import { LigandReceptorBase } from './ligandReceptor.ts'
import * as tt from '#types'
import { SingleCellNumericValueBase } from './singleCellNumericValue.ts'
import { getTermLabelSuffix } from '#shared/terms.js'

export class NumericBase extends TwBase {
	// type is set by TwBase constructor
	term: NumericTerm
	type: 'NumTWRegularBin' | 'NumTWCustomBin' | 'NumTWCont' | 'NumTWBinary' | 'NumTWSpline'
	static termTypes = new Set([
		tt.INTEGER,
		tt.FLOAT,
		tt.DATE,
		tt.GENE_EXPRESSION,
		tt.ISOFORM_EXPRESSION,
		tt.JUNCTION,
		tt.METABOLITE_INTENSITY,
		tt.PROTEOME_ABUNDANCE,
		tt.SSGSEA,
		tt.DNA_METHYLATION,
		tt.SINGLECELL_NUMERIC_VALUE,
		tt.SINGLECELL_GENE_EXPRESSION,
		tt.PSEUDOBULK,
		tt.LIGAND_RECEPTOR
	])

	constructor(tw: NumTW, opts: TwOpts) {
		super(tw, opts)
		this.type = tw.type
		this.term = tw.term
	}

	static async fill(tw: RawNumTW, opts: TwOpts = {}): Promise<NumTW> {
		if (!tw.term) throw `missing tw.term, must already be filled in`
		if (!NumericBase.termTypes.has(tw.term.type)) throw `non-numeric term.type='${tw.term.type}'`

		switch (tw.term.type) {
			case 'integer':
			case 'float':
				if (!tw.q.mode) tw.q.mode = 'discrete'
				break

			case 'geneExpression':
				GeneExpBase.fill(tw.term, opts)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case 'isoformExpression':
				IsoformExpBase.fill(tw.term, opts)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case tt.JUNCTION:
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case 'metaboliteIntensity':
				MetaboliteIntensityBase.fill(tw.term)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case 'proteomeAbundance':
				ProteomeAbundanceBase.fill(tw.term)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case 'date':
				DateBase.fill(tw.term)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case 'ssGSEA':
				SsGSEABase.fill(tw.term)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case 'dnaMethylation':
				DnaMethylationBase.fill(tw.term, opts)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case tt.SINGLECELL_GENE_EXPRESSION:
				SingleCellGeneExpressionBase.fill(tw.term, opts)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case tt.PSEUDOBULK:
				PseudobulkBase.fill(tw.term)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case tt.LIGAND_RECEPTOR:
				LigandReceptorBase.fill(tw.term, opts)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			case tt.SINGLECELL_NUMERIC_VALUE:
				SingleCellNumericValueBase.fill(tw.term)
				if (!tw.q.mode) tw.q.mode = 'continuous'
				break

			// default:
			// 	// should never be reached if TwRouter.fill() routes correctly
			// 	throw `unexpected numeric term.type='${tw.term.type}'`
		}

		if (opts.defaultQ) {
			opts.defaultQ.isAtomic = true
			tw.q.isAtomic = true
			if (opts.defaultQ.preferredBins == 'median') {
				if (!opts.defaultQ.type) opts.defaultQ.type = 'custom-bin'
				else if (opts.defaultQ.type != 'custom-bin') throw '.type must be custom-bin when .preferredBins=median'
			}
			// merge defaultQ into tw.q
			copyMerge(tw.q, opts.defaultQ)
		}

		// set q.type based on q.mode
		switch (tw.q.mode) {
			case 'discrete':
				if (tw.q.type != 'regular-bin') {
					// support malformed tw.q that combines properties from different modes, such as continuous and discrete
					if (Array.isArray((tw as RawNumTWCustomBin).q.lst)) tw.q.type = 'custom-bin'
				}
				if (!tw.q.type) {
					if (tw.term.bins && !tw.term.bins.default?.isDummyPreset) mayFillQWithPresetBins(tw)
					else tw.q.type = 'regular-bin'
				}
				break

			case 'binary':
				tw.q.type = 'custom-bin'
				break

			case 'continuous':
			case 'spline':
				delete tw.q.type
				break

			default:
				throw 'numeric tw.q.mode not supported'
		}

		/* 
			Pre-fill the tw.type, since it's required for ROUTING to the
			correct fill() function. Tsc will be able to use tw.type as a 
			discriminant property for the RawNumTW union type, enabling 
			static type checks on the input raw tw.

			NOTE: tw.type is NOT required when calling a specialized fill() 
			function directly, outside of TwRouter.fill(). The input tw.type
			does not have to be discriminated in that case.
		*/
		tw.type =
			tw.q.type == 'regular-bin'
				? 'NumTWRegularBin'
				: tw.q.type == 'custom-bin' || tw.q.mode == 'binary'
				? 'NumTWCustomBin'
				: tw.q.mode == 'continuous'
				? 'NumTWCont'
				: tw.q.mode == 'spline'
				? 'NumTWSpline'
				: tw.type
		/*
			For each of fill() functions below:
			1. The `tw` argument must already have a tw.type string value, 
			   which corresponds to the RawNumTW* equivalent of the full NumTW* type 

			2. The fill() function must fill-in any expected missing values,
			   validate the tw.q shape at runtime, and throw on any error or mismatched expectation.
			   Runtime validation is required because the input raw tw can come from anywhere,
			   like term.bins.default, which is a runtime variable that is not possible to statically check.

			3. The filled-in tw, when returned, must be **coerced** to the full NumTW* type, 
			   in order to match the function signature's return type.
		*/
		switch (tw.type) {
			case 'NumTWRegularBin':
				return await NumRegularBin.fill(tw, opts)

			case 'NumTWCustomBin':
				return await NumCustomBins.fill(tw, opts)

			case 'NumTWCont':
				return await NumCont.fill(tw)

			case 'NumTWSpline':
				return await NumSpline.fill(tw)

			default:
				throw `tw.type='${tw.type} (q.mode:q.type=${tw.q.mode}:${tw.q.type}' is not supported by NumericBase.fill()`
		}
	}

	getTitleText() {
		let text = this.term.name
		// other term types with sample types name them in term.name, see getTermLabelSuffix()
		if (this.term.type == 'geneExpression') text += getTermLabelSuffix(this.term)
		return text
	}
}

export class NumRegularBin extends NumericBase {
	// type, isAtomic, $id are set in ancestor base classes
	q: RegularNumericBinConfig
	#tw: NumTWRegularBin

	// declare a constructor, to narrow the tw type
	constructor(tw: NumTWRegularBin, opts: TwOpts = {}) {
		super(tw, opts)
		//this.term = tw.term // already set by base constructor
		this.q = tw.q
		this.#tw = tw
	}

	getTw() {
		return this.#tw
	}

	getStatus() {
		// bin size is stored in the term's own unit; the pill states it in the user-facing one
		const vc = this.term.valueConversion
		if (vc) return { text: `bin size=${toUserUnit(this.q.bin_size, this.term)} ${vc.toUnit}s` }
		return { text: 'bin size=' + this.q.bin_size }
	}

	// See the relevant comments in the NumericBase.fill() function above
	static async fill(tw: RawNumTWRegularBin, opts: TwOpts = {}): Promise<NumTWRegularBin> {
		if (!tw.type) tw.type = 'NumTWRegularBin'
		else if (tw.type != 'NumTWRegularBin') throw `expecting tw.type='NumTWRegularBin', got '${tw.type}'`

		if (!tw.q.mode) tw.q.mode = 'discrete'
		else if (tw.q.mode != 'discrete' && tw.q.mode != 'binary' && tw.q.mode != 'continuous')
			throw `expecting tw.q.mode='discrete'|'binary'|'continous', got '${tw.q.mode}'`

		if (tw.q.type && tw.q.type != 'regular-bin') throw `expecting tw.q.type='regular-bin', got '${tw.q.type}'`

		if (!tw.term.bins || tw.term.bins.default?.isDummyPreset) {
			/* non-dictionary term (e.g. gene term) may be missing bin definition, this is expected as it's not valid to apply same bin to genes with vastly different exp range,
			and not worth it to precompute each gene's default bin with its actual exp data as cohort filter can not be predicted
			here make a request to determine default bin for this term based on its data

			do not do this when tw.q.mode is continuous:
			1. it will add significant delay to gene exp clustering, esp for gdc. bins are useless for hiercluster and the request will lock up server
			2. the way setTermBins works, tw.q.type won't be filled and errors out
			*/
			await opts.vocabApi.setTermBins(tw)
		}

		if (tw.q.isDummyPreset || !tw.q.first_bin || !isNumeric(tw.q.bin_size)) mayFillQWithPresetBins(tw)

		if (tw.q.bin_size === null) throw new Error(`No ${tw.term.name} numeric data to create bins`)
		if (!isNumeric(tw.q.bin_size)) throw `tw.q.bin_size=${tw.q.bin_size} is not numeric`
		if (!tw.q.first_bin) throw `missing tw.q.first_bin`
		if (!isNumeric(tw.q.first_bin?.stop)) throw `tw.q.first_bin.stop is not numeric`

		TwBase.setHiddenValues(tw.q as NumericQ, tw.term)
		return tw as NumTWRegularBin
	}
}

export class NumCustomBins extends NumericBase {
	// term, type, isAtomic, $id are set in ancestor base classes
	q: CustomNumericBinConfig
	#tw: NumTWCustomBin

	// declare a constructor, to narrow the tw type
	constructor(tw: NumTWCustomBin, opts: TwOpts = {}) {
		super(tw, opts)
		//this.term = tw.term // already set by base constructor
		this.q = tw.q
		this.#tw = tw
	}

	getTw() {
		return this.#tw
	}

	getStatus(opts?: any, data?: any) {
		if (this.q.mode == 'binary') {
			const regressionStatus =
				opts.usecase?.target == 'regression' && this.q.lst.find(x => x.label != data.refGrp)?.label
			return { text: regressionStatus || 'binary' }
		}
		return { text: this.q.lst.length + ' bins' }
	}

	// See the relevant comments in the NumericBase.fill() function above
	static async fill(tw: RawNumTWCustomBin, opts: TwOpts = {}): Promise<NumTWCustomBin> {
		if (!tw.type) tw.type = 'NumTWCustomBin'
		else if (tw.type != 'NumTWCustomBin') throw `expecting tw.type='NumTWCustomBin', got '${tw.type}'`

		if (!tw.q.mode) tw.q.mode = 'discrete'
		else if (tw.q.mode != 'discrete' && tw.q.mode != 'binary' && tw.q.mode != 'continuous')
			throw `expecting tw.q.mode='discrete'|binary|continuous', got '${tw.q.mode}'`

		if (tw.q.mode == 'binary' && !tw.q.preferredBins) tw.q.preferredBins = 'median'

		if (!tw.term.bins) {
			/* non-dictionary term (e.g. gene term) may be missing bin definition, this is expected as it's not valid to apply same bin to genes with vastly different exp range,
			and not worth it to precompute each gene's default bin with its actual exp data as cohort filter can not be predicted
			here make a request to determine default bin for this term based on its data

			do not do this when tw.q.mode is continuous:
			1. it will add significant delay to gene exp clustering, esp for gdc. bins are useless for hiercluster and the request will lock up server
			2. the way setTermBins works, tw.q.type won't be filled and errors out
			*/
			await opts.vocabApi.setTermBins(tw)
		}

		if (tw.q.preferredBins == 'median' && !tw.q.lst?.length) await fillQWithMedianBin(tw, opts.vocabApi)
		else if (tw.q.type != 'custom-bin') throw `expecting tw.q.type='custom-bin', got '${tw.q.type}'`

		if (!Array.isArray(tw.q.lst)) mayFillQWithPresetBins(tw)

		if (!tw.q.lst || !tw.q.lst.length) throw `missing or empty q.lst[] for custom-bin`
		if (tw.q.mode == 'binary' && tw.q.lst.length != 2) throw `numeric q.mode='binary' requires exactly 2 bins`

		TwBase.setHiddenValues(tw.q as NumericQ, tw.term)
		tw.type = 'NumTWCustomBin'
		return tw as NumTWCustomBin
	}
}

export class NumCont extends NumericBase {
	// term, type, isAtomic, $id are set in ancestor base classes
	q: ContinuousNumericQ
	#tw: NumTWCont

	// declare a constructor, to narrow the tw type
	constructor(tw: NumTWCont, opts: TwOpts = {}) {
		super(tw, opts)
		//this.term = tw.term // already set by base constructor
		this.q = tw.q
		this.#tw = tw
	}

	getTw() {
		return this.#tw
	}

	getStatus() {
		if (this.q.transform == 'log10p1') return { text: 'log10(X+1)' }
		return { text: this.q.scale ? `scale=${this.q.scale}` : 'continuous' } // FIXME not effective
	}

	// See the relevant comments in the NumericBase.fill() function above
	static async fill(tw: RawNumTWCont): Promise<NumTWCont> {
		if (!tw.type) tw.type = 'NumTWCont'
		else if (tw.type != 'NumTWCont') throw `expecting tw.type='NumTWCont', got '${tw.type}'`

		if (tw.q.mode != 'continuous') throw `tw.q.mode='${tw.q.mode}', expecting 'continuous'`

		TwBase.setHiddenValues(tw.q as NumericQ, tw.term)
		tw.type = 'NumTWCont'
		return tw as NumTWCont
	}
}

export class NumSpline extends NumericBase {
	// term, type, isAtomic, $id are set in ancestor base classes
	q: SplineNumericQ

	// declare a constructor, to narrow the tw type
	constructor(tw: NumTWSpline, opts: TwOpts = {}) {
		super(tw, opts)
		//this.term = tw.term // already set by base constructor
		this.q = tw.q
	}

	getStatus() {
		return { text: 'cubic spline' }
	}

	static async fill(tw: RawNumTWSpline): Promise<NumTWSpline> {
		if (!tw.type) tw.type = 'NumTWSpline'
		else if (tw.type != 'NumTWSpline') throw `expecting tw.type='NumTWSpline', got '${tw.type}'`

		if (tw.q.mode != 'spline') throw `tw.q.mode='${tw.q.mode}', expecting 'spline'`
		if (!tw.q.knots) throw `missing tw.q.knots`
		if (!tw.q.knots.length) throw `empty tw.q.knots[]`

		TwBase.setHiddenValues(tw.q as NumericQ, tw.term)
		tw.type = 'NumTWSpline'
		return tw as NumTWSpline
	}
}

/* termfilter: the filter that the median is of, when not the app's, as that of a plot with a filter of its own */
export async function fillQWithMedianBin(tw, vocabApi, termfilter = vocabApi.state.termfilter) {
	const result = await vocabApi.getPercentile(tw.term, [50], termfilter)
	if (!result.values) throw '.values[] missing from vocab.getPercentile()'
	const median = roundValueAuto(result.values[0])

	/* do not check if median is numeric here because median will be null
	if term has no data in dataset, so instead of throwing error, should
	proceed to plot code, which will report to user that no data is available */
	//if (!isNumeric(median)) throw 'median value not a number'

	tw.q.type = 'custom-bin'
	tw.q.lst = [
		{
			startunbounded: true,
			stop: median,
			stopinclusive: false,
			label: '<' + median // if label is missing, cuminc will break with "unexpected seriesId", cuminc.js:367
		} as StartUnboundedBin,
		{
			start: median,
			startinclusive: true,
			stopunbounded: true,
			label: '≥' + median
		} as StopUnboundedBin
	]
	delete tw.q.preferredBins
}

const validPreferredBins = new Set(['default', 'less', 'median'])

function mayFillQWithPresetBins(tw) {
	if (!tw.term.bins) throw `missing tw.term.bins`
	// preprocessing the preferredBins to make sure that q.type is set
	// and can be used to route the raw tw to the correct subclass fill() function
	const preferredBins = tw.q.preferredBins || 'default'
	if (!validPreferredBins.has(preferredBins)) throw `invalid preferredBins='${preferredBins}'`
	if (preferredBins != 'median') {
		if (!Object.keys(tw.term.bins).includes(preferredBins))
			throw `term.bins does not have a preset '${preferredBins}' key`
		const bins = structuredClone(tw.term.bins[preferredBins])
		if (!bins.mode) bins.mode = 'discrete'
		if (tw.q.type && tw.q.type != bins.type) throw `mismatched tw.q.type and term.bins[preferredBins].type`
		if (tw.q.isDummyPreset) {
			tw.q = bins // replace atomically
			delete tw.q.descrStats
		} else {
			const qkeys = Object.keys(tw.q)
			for (const [k, v] of Object.entries(bins)) {
				// only override tw.q values that don't already exist in tw.q;
				// NOTES:
				// - Object.hasOwn(tw.q, k) will work with lib: ["es2022"], but that causes other tsc errors
				// - using tw.q.hasOwnProperty(k) causes an eslint error, no-prototype-builtins
				if (!qkeys.includes(k)) tw.q[k] = v
			}
			delete tw.q.preferredBins
		}
	}
}
