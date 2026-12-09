import tape from 'tape'
import {
	filterAndConvertSnvIndel,
	filterAndConvertCnv,
	breakpointsToLesions,
	itdToLesion,
	processSampleMlst,
	buildLesionTypeMap,
	getCnvLesionType
} from '../lesions.ts'
import {
	grin2KeyInputs,
	grin2FullTablePath,
	normalizeExcludeOptions,
	resolveExcludeBeds,
	getMaxLesions,
	getCohortSamples,
	getComparisonRows,
	lesionCapHit,
	CEILING_LESIONS,
	init
} from '../main.ts'
import { groupSubjects, resolveComparison, comparisonPoints, type GroupSample } from '../groups.ts'
import type { Lesion } from '../types.ts'
import serverconfig from '../../serverconfig.js'
import { getAuthApi, authApi } from '../../auth.js'
import { generateHash } from '../../utils/cacheOrRecompute.ts'
import fs from 'fs'
import path from 'path'
import {
	dtsnvindel,
	dtcnv,
	dtfusionrna,
	dtsv,
	dtitd,
	mclasscnvgain,
	mclasscnvloss,
	mclasscnvAmp,
	mclasscnvHomozygousDel
} from '#shared'
import type { GRIN2Request } from '#types'

/* test sections

filterAndConvertSnvIndel
filterAndConvertCnv: log2ratio / segmean (baseline 0)
filterAndConvertCnv: copyNumber (baseline 2, absolute thresholds)
filterAndConvertCnv: category (qualitative class, thresholds ignored)
filterAndConvertCnv: maxSegLength + shared guards
breakpointsToLesions: fusion
breakpointsToLesions: sv
itdToLesion
processSampleMlst: routing, breakpoint expansion, cnvType threading
processSampleMlst: itd routing + gating
buildLesionTypeMap
getCnvLesionType
grin2KeyInputs + normalizeExcludeOptions
resolveExcludeBeds
getMaxLesions
lesionCapHit
grin2KeyInputs: two groups
groupSubjects: the subjects and the sizes of two groups
resolveComparison: a dataset whose mutations are read in batches
getComparisonRows
comparisonPoints: the dots of the plot of two groups
exportFullTable: serves the table of the displayed run, named by its fullTableId, without computing again
*/

// Small TermdbTest-style fixtures. CNV objects mirror the dt:4 mlst entries that
// ds.queries.singleSampleMutation.get() returns; one object per quantification shape.
const sample = 'TEST1'
const SEG = { chr: 'chr17', start: 7668419, stop: 7687489 } // ~19kb segment

// log2ratio/segmean: numeric value centered on 0 (gain>0, loss<0)
const log2ratioOpts = { lossThreshold: -0.4, gainThreshold: 0.4, maxSegLength: 0 }
// copyNumber: absolute integer copy number centered on 2 (loss<=1, gain>=3, neutral=2)
const copyNumberOpts = { lossThreshold: 1, gainThreshold: 3, maxSegLength: 0 }
// category: thresholds are not sent by the UI (qualitative call)
const categoryOpts = { maxSegLength: 0 }

tape('\n', function (test) {
	test.comment('-***- server/grin2 main unit specs -***-')
	test.end()
})

tape('filterAndConvertSnvIndel', test => {
	const m = { chr: 'chr17', pos: 7675088, class: 'M' }

	test.deepEqual(
		filterAndConvertSnvIndel(sample, m, { consequences: ['M'] }),
		[sample, 'chr17', m.pos, m.pos, 'mutation'],
		'class in selected consequences => mutation lesion'
	)
	test.equal(
		filterAndConvertSnvIndel(sample, m, { consequences: ['F'] }),
		null,
		'class not in selected consequences => null'
	)
	test.equal(
		filterAndConvertSnvIndel(sample, m, { consequences: [] }),
		null,
		'empty consequences list => include none (mirrors cnvCategories)'
	)
	test.equal(
		filterAndConvertSnvIndel(sample, { chr: 'chr17', pos: 1.5, class: 'M' }, { consequences: [] }),
		null,
		'non-integer pos => null'
	)
	test.equal(filterAndConvertSnvIndel(sample, m, undefined), null, 'missing options => null')
	test.equal(filterAndConvertSnvIndel(sample, m, {}), null, 'options without consequences => null')
	test.end()
})

tape('filterAndConvertSnvIndel: maf filter', test => {
	const m = { chr: 'chr17', pos: 7675088, class: 'M' }
	const lesion = [sample, 'chr17', m.pos, m.pos, 'mutation']
	const atLeast = (start: number) => [{ start, startinclusive: true, stopunbounded: true }]

	// count-based term: allele counts come from vafs[], in either the gdc getter's refCount shape or the
	// per-sample json's totalCount shape (see client/plots/disco/snv/vafTooltip.ts)
	const countOpts = {
		consequences: ['M'],
		mafFilter: {
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: { id: 'TumorAC', name: 'Tumor MAF', parent_id: null, isleaf: true, type: 'float' },
						ranges: atLeast(0.2)
					}
				}
			]
		} as any
	}
	test.deepEqual(
		filterAndConvertSnvIndel(sample, { ...m, vafs: [{ id: 'TumorAC', refCount: 60, altCount: 40 }] }, countOpts),
		lesion,
		'refCount/altCount vaf at 0.4 passes'
	)
	test.deepEqual(
		filterAndConvertSnvIndel(sample, { ...m, vafs: [{ id: 'TumorAC', totalCount: 100, altCount: 40 }] }, countOpts),
		lesion,
		'totalCount/altCount vaf at 0.4 passes'
	)
	test.equal(
		filterAndConvertSnvIndel(sample, { ...m, vafs: [{ id: 'TumorAC', refCount: 95, altCount: 5 }] }, countOpts),
		null,
		'vaf at 0.05 fails'
	)
	test.equal(filterAndConvertSnvIndel(sample, m, countOpts), null, 'record without vafs[] fails as not annotated')

	// value term: the number rides on the record under its FORMAT key, no vafs[] involved
	const valueOpts = {
		consequences: ['M'],
		mafFilter: {
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: {
							id: 'tumor_AF',
							name: 'Tumor allele fraction',
							parent_id: null,
							isleaf: true,
							type: 'float',
							mafFilterMode: 'value'
						},
						ranges: atLeast(0.2)
					}
				}
			]
		} as any
	}
	test.deepEqual(
		filterAndConvertSnvIndel(sample, { ...m, tumor_AF: '0.35' }, valueOpts),
		lesion,
		'value 0.35 on the record passes'
	)
	test.equal(filterAndConvertSnvIndel(sample, { ...m, tumor_AF: 0.1 }, valueOpts), null, 'value 0.1 fails')
	test.equal(filterAndConvertSnvIndel(sample, m, valueOpts), null, 'record without the value fails as not annotated')
	test.end()
})

tape('filterAndConvertCnv: log2ratio / segmean (baseline 0)', test => {
	for (const type of ['log2ratio', 'segmean'] as const) {
		test.deepEqual(
			filterAndConvertCnv(sample, { ...SEG, value: 1.0 }, log2ratioOpts, type),
			[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
			`${type}: value 1.0 >= gainThreshold 0.4 => gain`
		)
		test.deepEqual(
			filterAndConvertCnv(sample, { ...SEG, value: -0.8 }, log2ratioOpts, type),
			[sample, SEG.chr, SEG.start, SEG.stop, 'loss'],
			`${type}: value -0.8 <= lossThreshold -0.4 => loss`
		)
		test.equal(
			filterAndConvertCnv(sample, { ...SEG, value: 0.1 }, log2ratioOpts, type),
			null,
			`${type}: value 0.1 between thresholds => neutral (null)`
		)
	}
	test.end()
})

tape('filterAndConvertCnv: copyNumber (baseline 2, absolute thresholds)', test => {
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, value: 4 }, copyNumberOpts, 'copyNumber'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'copyNumber: CN 4 >= gainThreshold 3 => gain'
	)
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, value: 0 }, copyNumberOpts, 'copyNumber'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'loss'],
		'copyNumber: CN 0 <= lossThreshold 1 => loss'
	)
	test.equal(
		filterAndConvertCnv(sample, { ...SEG, value: 2 }, copyNumberOpts, 'copyNumber'),
		null,
		'copyNumber: CN 2 (diploid) between thresholds => neutral (null)'
	)
	test.equal(
		filterAndConvertCnv(sample, { ...SEG, value: NaN }, copyNumberOpts, 'copyNumber'),
		null,
		'copyNumber: non-finite value => null'
	)
	test.end()
})

tape('filterAndConvertCnv: category (qualitative class, thresholds ignored)', test => {
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, class: mclasscnvgain }, categoryOpts, 'category'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		`category: class ${mclasscnvgain} => gain (no value needed)`
	)
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, class: mclasscnvloss }, categoryOpts, 'category'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'loss'],
		`category: class ${mclasscnvloss} => loss`
	)
	test.equal(
		filterAndConvertCnv(sample, { ...SEG, class: 'SomethingElse' }, categoryOpts, 'category'),
		null,
		'category: unrecognized class => null'
	)
	test.end()
})

tape('processSampleMlst: GDC batched categorical cnv records route to gain/loss', test => {
	// Records shaped exactly as the GDC batchGet (fetchCnvForCases in gdc.hg38.ts) emits: a lean segment
	// carrying valueType:'category' and the finer 5-category class. Gain/Amplification => gain lesion,
	// Loss/Homozygous Deletion => loss lesion. GDC's ds cnvType default resolves to log2ratio, so this also
	// locks that the per-entry valueType wins over that numeric default with no thresholds sent.
	const gdcMlst = [
		{ dt: dtcnv, class: mclasscnvgain, valueType: 'category', ...SEG }, // Gain
		{ dt: dtcnv, class: mclasscnvAmp, valueType: 'category', ...SEG }, // Amplification
		{ dt: dtcnv, class: mclasscnvloss, valueType: 'category', ...SEG }, // Loss
		{ dt: dtcnv, class: mclasscnvHomozygousDel, valueType: 'category', ...SEG } // Homozygous Deletion
	]
	const gdcRequest = { cnvOptions: { maxSegLength: 0 } } as unknown as GRIN2Request
	const gdc = processSampleMlst(sample, gdcMlst, gdcRequest, 'log2ratio')
	test.deepEqual(
		gdc.sampleLesions.map(l => l[4]),
		['gain', 'gain', 'loss', 'loss'],
		'gain/amplification => gain lesion; loss/homozygous deletion => loss lesion (regardless of log2ratio default)'
	)
	test.deepEqual([...gdc.contributedTypes], [dtcnv], 'only cnv contributed')
	test.end()
})

tape('filterAndConvertCnv: category cnvCategories filter (UI checkboxes)', test => {
	const catOpts = (cats?: string[]) => ({ maxSegLength: 0, cnvCategories: cats })
	// class listed in cnvCategories => included
	test.deepEqual(
		filterAndConvertCnv(
			sample,
			{ ...SEG, valueType: 'category', class: mclasscnvAmp },
			catOpts([mclasscnvAmp]),
			'category'
		),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'class in cnvCategories => amplification included as gain'
	)
	// class not listed => dropped
	test.equal(
		filterAndConvertCnv(
			sample,
			{ ...SEG, valueType: 'category', class: mclasscnvloss },
			catOpts([mclasscnvAmp]),
			'category'
		),
		null,
		'class not in cnvCategories => null'
	)
	// empty list => nothing included
	test.equal(
		filterAndConvertCnv(sample, { ...SEG, valueType: 'category', class: mclasscnvgain }, catOpts([]), 'category'),
		null,
		'empty cnvCategories => null'
	)
	// omitted list => all classes included (backward compatible)
	test.deepEqual(
		filterAndConvertCnv(
			sample,
			{ ...SEG, valueType: 'category', class: mclasscnvHomozygousDel },
			catOpts(undefined),
			'category'
		),
		[sample, SEG.chr, SEG.start, SEG.stop, 'loss'],
		'undefined cnvCategories => homozygous deletion included as loss'
	)
	test.end()
})

tape('filterAndConvertCnv: per-entry valueType overrides the ds default', test => {
	// ds default is numeric (log2ratio), but a category-tagged entry must classify by class
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, valueType: 'category', class: mclasscnvgain }, log2ratioOpts, 'log2ratio'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'entry.valueType=category overrides ds log2ratio => classified by class'
	)
	// ds default is category, but a numeric-tagged entry must classify by value/threshold
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, valueType: 'segmean', value: 1.0 }, log2ratioOpts, 'category'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'entry.valueType=segmean overrides ds category => classified by value'
	)
	// absent entry.valueType falls back to the ds default
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, class: mclasscnvloss }, categoryOpts, 'category'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'loss'],
		'no entry.valueType => falls back to ds default (category)'
	)
	test.end()
})

tape('filterAndConvertCnv: per-type thresholds (byType) for a mixed cohort', test => {
	// One cnvOptions object carries the right cutoffs for each value type present in the cohort.
	const mixedOpts = {
		maxSegLength: 0,
		byType: {
			segmean: { lossThreshold: -0.4, gainThreshold: 0.4 },
			copyNumber: { lossThreshold: 1, gainThreshold: 3 }
		}
	}
	// segmean value 1.0 is a gain under segmean cutoffs (>=0.4)...
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, valueType: 'segmean', value: 1.0 }, mixedOpts, 'log2ratio'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'segmean entry classified by byType.segmean cutoffs => gain'
	)
	// ...and copyNumber value 4 is a gain under copyNumber cutoffs (>=3), in the SAME request
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, valueType: 'copyNumber', value: 4 }, mixedOpts, 'log2ratio'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'copyNumber entry classified by byType.copyNumber cutoffs => gain'
	)
	// copyNumber value 1.0 would be a loss under segmean cutoffs but neutral here is not asserted;
	// under copyNumber cutoffs (loss<=1) it is a loss — proves the copyNumber cutoffs are applied
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, valueType: 'copyNumber', value: 1 }, mixedOpts, 'log2ratio'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'loss'],
		'copyNumber CN 1 <= byType.copyNumber loss cutoff => loss'
	)
	// byType falls back to flat thresholds when the resolved type is absent from byType
	test.deepEqual(
		filterAndConvertCnv(
			sample,
			{ ...SEG, valueType: 'segmean', value: 1.0 },
			{ maxSegLength: 0, lossThreshold: -0.4, gainThreshold: 0.4 },
			'log2ratio'
		),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'no byType entry => falls back to flat lossThreshold/gainThreshold'
	)
	test.end()
})

tape('filterAndConvertCnv: maxSegLength + shared guards', test => {
	const segLen = SEG.stop - SEG.start
	test.equal(
		filterAndConvertCnv(sample, { ...SEG, value: 1.0 }, { ...log2ratioOpts, maxSegLength: segLen - 1 }, 'log2ratio'),
		null,
		'segment longer than maxSegLength => null'
	)
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, value: 1.0 }, { ...log2ratioOpts, maxSegLength: segLen + 1 }, 'log2ratio'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'segment within maxSegLength => kept'
	)
	test.equal(
		filterAndConvertCnv(sample, { chr: 'chr17', start: 1.5, stop: 100, value: 1.0 }, log2ratioOpts, 'log2ratio'),
		null,
		'non-integer start => null'
	)
	// omitted maxSegLength must default to 0 (no filter), not silently drop the segment
	test.deepEqual(
		filterAndConvertCnv(sample, { ...SEG, value: 1.0 }, { lossThreshold: -0.4, gainThreshold: 0.4 }, 'log2ratio'),
		[sample, SEG.chr, SEG.start, SEG.stop, 'gain'],
		'omitted maxSegLength => no length filter (kept)'
	)
	test.end()
})

tape('breakpointsToLesions: fusion', test => {
	// single breakpoint (only chrA) => one lesion
	test.deepEqual(
		breakpointsToLesions(sample, { chrA: 'chr12', posA: 25225245 }, dtfusionrna),
		[[sample, 'chr12', 25225245, 25225245, 'fusion']],
		'single breakpoint => one fusion lesion'
	)
	// two breakpoints (chrA + chrB) => two lesions
	test.deepEqual(
		breakpointsToLesions(sample, { chrA: 'chr12', posA: 25225245, chrB: 'chr14', posB: 104779948 }, dtfusionrna),
		[
			[sample, 'chr12', 25225245, 25225245, 'fusion'],
			[sample, 'chr14', 104779948, 104779948, 'fusion']
		],
		'two breakpoints => two fusion lesions'
	)
	test.deepEqual(breakpointsToLesions(sample, { posA: 1 }, dtfusionrna), [], 'missing chrA => []')
	test.deepEqual(breakpointsToLesions(sample, { chrA: 'chr1' }, dtfusionrna), [], 'missing posA => []')
	test.end()
})

tape('breakpointsToLesions: sv', test => {
	test.deepEqual(
		breakpointsToLesions(sample, { chrA: 'chr9', posA: 100 }, dtsv),
		[[sample, 'chr9', 100, 100, 'sv']],
		'single breakpoint => one sv lesion'
	)
	test.deepEqual(
		breakpointsToLesions(sample, { chrA: 'chr9', posA: 100, chrB: 'chr22', posB: 200 }, dtsv),
		[
			[sample, 'chr9', 100, 100, 'sv'],
			[sample, 'chr22', 200, 200, 'sv']
		],
		'two breakpoints => two sv lesions'
	)
	test.deepEqual(breakpointsToLesions(sample, { posA: 1 }, dtsv), [], 'missing chrA => []')
	test.end()
})

tape('itdToLesion', test => {
	// itd is a region event (chr:start-stop) => one lesion, like a cnv segment
	test.deepEqual(
		itdToLesion(sample, { chr: 'chr13', start: 28033900, stop: 28034100 }),
		[sample, 'chr13', 28033900, 28034100, 'itd'],
		'region => one itd lesion'
	)
	test.equal(itdToLesion(sample, { chr: 'chr13', start: 1.5, stop: 100 }), null, 'non-integer start => null')
	test.equal(itdToLesion(sample, { chr: 'chr13', start: 100 }), null, 'missing stop => null')
	test.end()
})

tape('processSampleMlst: itd routing + gating', test => {
	const mlst = [{ dt: dtitd, chr: 'chr13', start: 28033900, stop: 28034100 }]

	// itdOptions present => the itd entry becomes one lesion
	const on = processSampleMlst(sample, mlst, { itdOptions: {} } as unknown as GRIN2Request, 'log2ratio')
	test.deepEqual(on.sampleLesions, [[sample, 'chr13', 28033900, 28034100, 'itd']], 'itdOptions set => one itd lesion')
	test.deepEqual([...on.contributedTypes], [dtitd], 'contributedTypes includes dtitd')

	// itdOptions absent => the itd entry is skipped
	const off = processSampleMlst(sample, mlst, {} as unknown as GRIN2Request, 'log2ratio')
	test.equal(off.sampleLesions.length, 0, 'itdOptions absent => no lesions')
	test.end()
})

tape('processSampleMlst: routing, breakpoint expansion, cnvType threading', test => {
	const mlst = [
		{ dt: dtsnvindel, chr: 'chr17', pos: 7675088, class: 'M' },
		{ dt: dtcnv, ...SEG, value: 4 }, // gain under copyNumber, neutral under log2ratio
		{ dt: dtfusionrna, chrA: 'chr12', posA: 1, chrB: 'chr14', posB: 2 },
		{ dt: dtsv, chrA: 'chr9', posA: 3 },
		{ dt: 999, chr: 'chrX', pos: 1 } // unknown dt is ignored
	]
	const request = {
		snvindelOptions: { consequences: ['M'] }, // include the MISSENSE snv in mlst
		cnvOptions: copyNumberOpts,
		fusionOptions: {},
		svOptions: {}
	} as unknown as GRIN2Request

	const { sampleLesions, contributedTypes } = processSampleMlst(sample, mlst, request, 'copyNumber')
	// 1 snvindel + 1 cnv + 2 fusion breakpoints + 1 sv = 5 lesions
	test.equal(sampleLesions.length, 5, 'expands two-breakpoint fusion and routes each dt')
	test.deepEqual(
		[...contributedTypes].sort(),
		[dtsnvindel, dtfusionrna, dtcnv, dtsv].sort(),
		'contributedTypes reflects every dt that produced a lesion'
	)
	test.ok(
		sampleLesions.some(l => l[4] === 'gain'),
		'cnvType is threaded through: CN 4 classified as gain'
	)

	// when an option group is absent, that dt is skipped entirely
	const snvOnly = processSampleMlst(
		sample,
		mlst,
		{ snvindelOptions: { consequences: ['M'] } } as unknown as GRIN2Request,
		'log2ratio'
	)
	test.deepEqual([...snvOnly.contributedTypes], [dtsnvindel], 'absent option groups are skipped')
	test.equal(snvOnly.sampleLesions.length, 1, 'only the snvindel lesion remains')

	// mixed cohort: one sample carrying both a segmean and a copyNumber segment, each classified
	// under its own byType cutoffs within a single run
	const mixedMlst = [
		{ dt: dtcnv, ...SEG, valueType: 'segmean', value: 1.0 },
		{ dt: dtcnv, ...SEG, valueType: 'copyNumber', value: 4 }
	]
	const mixedRequest = {
		cnvOptions: {
			maxSegLength: 0,
			byType: {
				segmean: { lossThreshold: -0.4, gainThreshold: 0.4 },
				copyNumber: { lossThreshold: 1, gainThreshold: 3 }
			}
		}
	} as unknown as GRIN2Request
	const mixed = processSampleMlst(sample, mixedMlst, mixedRequest, 'log2ratio')
	test.deepEqual(
		mixed.sampleLesions.map(l => l[4]),
		['gain', 'gain'],
		'mixed segmean+copyNumber segments both classify as gain under their own byType cutoffs'
	)
	test.end()
})

tape('processSampleMlst: hypermutator cutoff', test => {
	// 3 snvindel + 1 cnv; snvindel cutoff 2 => snvindel dropped as hypermutated, cnv still kept
	const mlst = [
		{ dt: dtsnvindel, chr: 'chr1', pos: 10, class: 'M' },
		{ dt: dtsnvindel, chr: 'chr1', pos: 20, class: 'M' },
		{ dt: dtsnvindel, chr: 'chr1', pos: 30, class: 'M' },
		{ dt: dtcnv, chr: 'chr1', start: 100, stop: 200, value: 4 }
	]
	const req = {
		snvindelOptions: { consequences: ['M'], hyperMutator: 2 },
		cnvOptions: { lossThreshold: 1, gainThreshold: 3, maxSegLength: 0 }
	} as unknown as GRIN2Request

	const over = processSampleMlst(sample, mlst, req, 'copyNumber')
	test.deepEqual(over.hyperMutatedDt, [dtsnvindel], 'snvindel over cutoff => reported hypermutated')
	test.deepEqual(
		over.sampleLesions.map(l => l[4]),
		['gain'],
		'snvindel dropped, cnv gain kept'
	)
	test.notOk(over.contributedTypes.has(dtsnvindel), 'hypermutated dt not in contributedTypes')

	// at the cutoff (3 <= 3) => not hypermutated, all kept
	const atLimit = processSampleMlst(
		sample,
		mlst,
		{ ...req, snvindelOptions: { consequences: ['M'], hyperMutator: 3 } } as unknown as GRIN2Request,
		'copyNumber'
	)
	test.deepEqual(atLimit.hyperMutatedDt, [], 'count == cutoff is not over the cutoff')
	test.equal(atLimit.sampleLesions.length, 4, '3 snvindel + 1 cnv all kept')

	// cutoff 0 / absent => disabled even with many records
	const disabled = processSampleMlst(
		sample,
		mlst,
		{
			snvindelOptions: { consequences: ['M'] },
			cnvOptions: { lossThreshold: 1, gainThreshold: 3 }
		} as unknown as GRIN2Request,
		'copyNumber'
	)
	test.deepEqual(disabled.hyperMutatedDt, [], 'absent cutoff disables the check')
	test.equal(disabled.sampleLesions.length, 4, 'nothing dropped when cutoff is absent')
	test.end()
})

tape('buildLesionTypeMap', test => {
	test.deepEqual(
		buildLesionTypeMap(['cnvOptions']),
		{ loss: 'Loss', gain: 'Gain' },
		'cnv maps both lesion types to display names'
	)
	test.deepEqual(
		buildLesionTypeMap(['snvindelOptions', 'svOptions']),
		{ mutation: 'Mutation', sv: 'SV' },
		'combines maps across requested option groups'
	)
	test.deepEqual(buildLesionTypeMap(['bogusOptions']), {}, 'unknown option group contributes nothing')
	test.end()
})

tape('getCnvLesionType', test => {
	test.equal(getCnvLesionType(true), 'gain', 'isGain true => gain')
	test.equal(getCnvLesionType(false), 'loss', 'isGain false => loss')
	test.end()
})

tape('grin2FullTablePath', test => {
	const id = 'a'.repeat(32)
	test.ok(grin2FullTablePath(id).endsWith(`${id}.tsv`), 'the table of every gene is kept beside the cached result')
	const runId = `${id}-${'f'.repeat(16)}`
	test.ok(grin2FullTablePath(runId).endsWith(`${runId}.tsv`), 'a reduced run keeps its table under its own id')
	test.throws(() => grin2FullTablePath('../x'), 'an id that is not a cache hash is refused')
	test.throws(() => grin2FullTablePath(`${id}-../x`), 'a run suffix that is not 16 hex digits is refused')
	test.end()
})

tape('grin2KeyInputs + normalizeExcludeOptions', test => {
	const minimal = grin2KeyInputs({ genome: 'hg38', dslabel: 'TermdbTest' } as unknown as GRIN2Request)
	test.equal(minimal.filter, null, 'missing filter nulled in cache key')
	test.equal(minimal.cnvOptions, null, 'missing option groups nulled in cache key')
	test.equal(minimal.excludeOptions, null, 'missing excludeOptions => null')
	test.equal(minimal.statsVersion, 4, 'statistics version in cache key, so results of older statistics are not reused')

	// overlapFrac normalization
	test.equal(normalizeExcludeOptions({ overlapFrac: NaN })?.overlapFrac, 0.5, 'NaN overlapFrac clamped to default 0.5')
	test.equal(normalizeExcludeOptions({ overlapFrac: 5 })?.overlapFrac, 1, 'overlapFrac > 1 clamped to 1')
	test.equal(normalizeExcludeOptions({ overlapFrac: -2 })?.overlapFrac, 0, 'overlapFrac < 0 clamped to 0')
	test.deepEqual(
		normalizeExcludeOptions({ blacklists: ['a'], overlapFrac: 0.3 }),
		{ blacklists: ['a'], overlapFrac: 0.3 },
		'valid blacklists + overlapFrac preserved'
	)
	test.equal(normalizeExcludeOptions(undefined), null, 'undefined excludeOptions => null')
	test.end()
})

tape('grin2KeyInputs: two groups', test => {
	const request = { genome: 'hg38', dslabel: 'TermdbTest' } as unknown as GRIN2Request
	const group = (name: string, ids: number[]) => ({ name, in: true, values: ids.map(sampleId => ({ sampleId })) })
	const key = (groups: any) => generateHash(grin2KeyInputs({ ...request, groups }))
	test.notOk('groups' in grin2KeyInputs(request), 'a run without groups keeps the key that it had')
	const ab = key([group('A', [1, 2]), group('B', [3])])
	test.notEqual(ab, generateHash(grin2KeyInputs(request)), 'a comparison is not the run of the cohort')
	test.equal(ab, key([group('A', [2, 1]), group('B', [3])]), 'the order of the samples of a group does not matter')
	test.notEqual(ab, key([group('B', [3]), group('A', [1, 2])]), 'which group is the reference matters')
	test.notEqual(ab, key([group('A', [1]), group('B', [3])]), 'the samples of a group matter')
	test.end()
})

tape('groupSubjects: the subjects and the sizes of two groups', test => {
	const sample = (name: string, group: 0 | 1, root = name): GroupSample => ({ name, group, root })
	const lesion = (name: string, type: string): Lesion => [name, 'chr1', 1, 2, type]
	const types = ['mutation', 'gain', 'loss']
	const names = (list: GroupSample[]) => new Set(list.map(s => s.name))

	{
		// a1 and a2 are two samples of patient P; c is not assayed for cnv; d is over the snvindel cutoff
		const samples = [sample('a1', 0, 'P'), sample('a2', 0, 'P'), sample('b', 0), sample('c', 1), sample('d', 1)]
		const assayed = new Map([
			[dtsnvindel, names(samples)],
			[dtcnv, new Set(['a1', 'a2', 'b', 'd'])]
		])
		const lesions = [
			lesion('a1', 'mutation'),
			lesion('a2', 'mutation'),
			lesion('a2', 'gain'),
			lesion('c', 'mutation'),
			lesion('c', 'loss'), // of a sample that is not assayed for cnv
			lesion('d', 'gain')
		]
		const r = groupSubjects(
			{ samples, assayed },
			new Set(['a1', 'a2', 'c', 'd']), // b has no file
			new Map([[dtsnvindel, new Set(['d'])]]),
			lesions,
			types
		)
		test.deepEqual(
			r.sizes,
			{ mutation: [2, 1], gain: [2, 1], loss: [2, 1] },
			'a patient counts once; an assayed sample without a file counts; one that is not assayed, or is over the cutoff, does not'
		)
		test.deepEqual(
			lesions,
			[
				lesion('P', 'mutation'),
				lesion('P', 'mutation'),
				lesion('P', 'gain'),
				lesion('c', 'mutation'),
				lesion('d', 'gain')
			],
			'lesions are named by their subject, and those of a sample that is not a subject of the data type are removed'
		)
		test.deepEqual(r.sampleGroup, { P: 0, b: 0, c: 1, d: 1 }, 'the group of each subject')
		test.deepEqual(
			r.noData,
			{ mutation: [1, 0], gain: [1, 0], loss: [1, 0] },
			'the subjects with no sample whose data was read'
		)
		test.deepEqual(
			r.lesionsPerSubject,
			{ mutation: [1, 1], gain: [0.5, 1], loss: [0, 0] },
			'the mean number of lesions of a subject'
		)
		test.deepEqual([r.inBothGroups, r.undeclared], [0, []], 'no patient in both groups, every data type declared')
	}

	{
		// no assay is declared: the subjects are the samples whose data was read
		const samples = [sample('a', 0), sample('b', 0), sample('c', 1)]
		const r = groupSubjects({ samples, assayed: new Map() }, new Set(['a', 'c']), new Map(), [], ['mutation', 'fusion'])
		test.deepEqual(r.sizes, { mutation: [1, 1], fusion: [1, 1] }, 'a sample without a file is not counted')
		test.deepEqual(r.undeclared, [dtsnvindel, dtfusionrna], 'the data types that are not declared')
	}

	{
		// patient P has a sample in each group
		const samples = [sample('p1', 0, 'P'), sample('p2', 1, 'P'), sample('b', 0), sample('c', 1)]
		const lesions = [lesion('p1', 'mutation'), lesion('b', 'mutation')]
		const r = groupSubjects({ samples, assayed: new Map() }, names(samples), new Map(), lesions, ['mutation'])
		test.equal(r.inBothGroups, 1, 'a patient with samples in both groups is counted')
		test.deepEqual(r.sizes, { mutation: [1, 1] }, 'and is of neither group')
		test.deepEqual(lesions, [lesion('b', 'mutation')], 'with its lesions removed')
		test.notOk('P' in r.sampleGroup, 'and no group')
	}
	test.end()
})

tape('resolveComparison: a dataset whose mutations are read in batches', async test => {
	const groups = [{ name: 'A' }, { name: 'B' }] as any
	const ds = { cohort: { db: {} }, queries: { singleSampleMutation: { batchGet: async () => ({}) } } }
	try {
		await resolveComparison({ groups } as any, ds, [])
		test.fail('should refuse the comparison')
	} catch (e: any) {
		test.match(e.message, /not supported for this dataset/, 'the comparison is refused')
	}
	test.end()
})

tape('getComparisonRows', test => {
	test.deepEqual(getComparisonRows(undefined, undefined, {}), [], 'no rows for a run without groups')
	const rows = getComparisonRows(
		{ names: ['WT', 'Mutated'], testable: { mutation: 1234 } },
		{
			sizes: { mutation: [300, 100], fusion: [250, 90] },
			noData: { mutation: [0, 0], fusion: [12, 90] },
			lesionsPerSubject: { mutation: [2.04, 11.26], fusion: [0.5, 0] },
			inBothGroups: 1,
			undeclared: [dtfusionrna]
		},
		{ mutation: 'Mutation', fusion: 'Fusion' }
	)
	const valueOf = (label: string) => rows.find(r => r[0] == label)?.[1]
	test.equal(valueOf('Positive log2 odds ratio'), 'More frequent in Mutated', 'the direction is named by the case')
	test.equal(valueOf('Mutation: subjects compared'), 'WT: 300, Mutated: 100', 'the sizes by group name')
	test.equal(valueOf('Mutation: of them, without a data file'), undefined, 'no row when every subject has data')
	test.equal(valueOf('Fusion: of them, without a data file'), 'WT: 12, Mutated: 90', 'the subjects without data')
	test.equal(valueOf('Mutation: mean lesions per subject'), 'WT: 2, Mutated: 11.3', 'the lesions per subject')
	test.equal(valueOf('Mutation: genes tested'), '1,234', 'the genes tested')
	const notes = rows.filter(r => r[0] == 'Note').map(r => r[1])
	test.ok(
		notes.some(n => n.startsWith('1 patient has samples in both groups')),
		'the patients left out'
	)
	test.ok(
		notes.some(n => n.includes('Fusion')),
		'the data types without declared assays'
	)
	test.end()
})

tape('resolveExcludeBeds', test => {
	const g = {
		blacklists: [
			{ name: 'encode', file: '/tp/anno/encode.bed' },
			{ name: 'segdup', file: '/tp/anno/segdup.bed' }
		]
	}
	test.deepEqual(
		resolveExcludeBeds(g, undefined),
		['/tp/anno/encode.bed', '/tp/anno/segdup.bed'],
		'undefined selection => all declared sources'
	)
	test.deepEqual(resolveExcludeBeds(g, []), [], 'empty selection => none')
	test.deepEqual(resolveExcludeBeds(g, ['segdup']), ['/tp/anno/segdup.bed'], 'named subset')
	test.deepEqual(resolveExcludeBeds(g, ['segdup', 'unknown']), ['/tp/anno/segdup.bed'], 'unknown names ignored')
	test.deepEqual(resolveExcludeBeds({}, undefined), [], 'genome without blacklists => []')
	test.end()
})

tape('getMaxLesions', async test => {
	// a fixed 2 GB, from the cost alone: a low configured maxMB must not lower it, or report mode would trim or refuse
	test.equal(CEILING_LESIONS, 4173333, 'the ceiling is (2048 - 170) / 0.00045 = 4,173,333 lesions, whatever the budget')
	// the configured max, under that ceiling
	const max = Math.min(serverconfig.features.grin2maxLesions || 250000, CEILING_LESIONS)
	const freeMB = (mb: number) => async () => mb
	// the cap of one run at a time: its reservation is released before the next
	const capAt = async (mb: number) => {
		const { cap, releaseMemory } = await getMaxLesions(freeMB(mb))
		releaseMemory()
		return cap
	}
	// cap = floor((free MB, at most the 3,072 MB default maxMB, − 170) / 0.00045), then no higher than max
	test.equal(await capAt(16000), max, 'plentiful memory => the configured max')
	test.equal(await capAt(250), Math.min(max, 177777), '250 MB => 177,777')
	test.equal(await capAt(185), Math.min(max, 33333), '185 MB => 33,333, not raised to a floor')
	test.equal(await capAt(170.1), Math.min(max, 222), '170.1 MB => 222, the smallest cap that is not refused')
	for (const mb of [170, 0]) {
		try {
			await capAt(mb)
			test.fail(`${mb} MB => should throw`)
		} catch (e: any) {
			test.equal(e.code, 'LOW_MEMORY', `${mb} MB => refused, since the base overhead does not fit`)
			test.equal(e.status, 503, `${mb} MB => status 503`)
		}
	}

	// two runs at once: the first reserves its whole 250 MB budget at 250 MB free, so the second does not fit
	const first = await getMaxLesions(freeMB(250))
	try {
		await getMaxLesions(freeMB(250))
		test.fail('a second run while the first holds the budget => should throw')
	} catch (e: any) {
		test.equal(e.code, 'LOW_MEMORY', 'a second run while the first holds the budget => refused')
	}
	first.releaseMemory()
	test.equal(await capAt(250), Math.min(max, 177777), 'after the first run releases => the full cap again')

	// report mode: never trimmed or refused, however little is free
	for (const mb of [1500, 0]) {
		const { cap, releaseMemory } = await getMaxLesions(freeMB(mb), true)
		releaseMemory()
		test.equal(cap, max, `report mode at ${mb} MB => the configured max`)
	}
	test.end()
})

tape('lesionCapHit', test => {
	const full = { totalSamples: 10, processedSamples: 10, failedSamples: 0, unprocessedSamples: 0 }
	const lesions = { totalLesions: 500, processedLesions: 500 }
	test.equal(lesionCapHit({ ...full, ...lesions }), false, 'every sample and lesion used => not hit')
	test.equal(lesionCapHit({ ...full, ...lesions, unprocessedSamples: 3 }), true, 'samples skipped after the cap => hit')
	test.equal(lesionCapHit({ ...full, ...lesions, processedLesions: 499 }), true, 'last sample cut short => hit')
	test.equal(
		lesionCapHit({ ...full, ...lesions, ssmCapReached: true }),
		true,
		'SNV/indel fetch stopped at the cap => hit'
	)
	test.equal(lesionCapHit({ ...full, ...lesions, cnvCapReached: true }), true, 'CNV fetch stopped at the cap => hit')
	test.end()
})

/** the route handler with a dataset that counts every read of sample data, which only computing again does */
function exportHandler() {
	const counter = { computed: 0 }
	const ds = { queries: { singleSampleMutation: { get: () => counter.computed++ } } }
	const handler = init({ genomes: { hg38: { majorchr: { chr1: 1 }, datasets: { TermdbTest: ds } } } })
	const send = async (query: any) => {
		let sent: any
		const res = { json: (r: any) => (sent = r), status: () => res, send: (r: any) => (sent = r) }
		await handler({ query: { ...query, exportFullTable: true } }, res)
		return sent
	}
	return { counter, send }
}

tape(
	'exportFullTable: serves the table of the displayed run, named by its fullTableId, without computing again',
	async test => {
		if (serverconfig.features?.disableFileCache) {
			test.comment('skipped: the file cache is disabled')
			return test.end()
		}
		const request = { genome: 'hg38', dslabel: 'TermdbTest', snvindelOptions: { consequences: ['M'] } }
		const cacheId = generateHash(grin2KeyInputs(request as unknown as GRIN2Request))
		// a reduced run (lesion cap lowered for low memory) has a table of its own and no cached statistics; a later run of
		// the same request wrote the table named by the cache id
		const runId = `${cacheId}-${'1'.repeat(16)}`
		const paths = [grin2FullTablePath(runId), grin2FullTablePath(cacheId)]
		await fs.promises.mkdir(path.dirname(paths[0]), { recursive: true })
		await fs.promises.writeFile(paths[0], 'gene\tq\nKRAS\t0.01\n')
		await fs.promises.writeFile(paths[1], 'gene\tq\nKRAS\t0.5\n')

		const { counter, send } = exportHandler()
		try {
			let sent = await send({ ...request, fullTableId: runId })
			test.equal(sent?.fullTableTsv, 'gene\tq\nKRAS\t0.01\n', "the reduced run's own table, not the later run's")
			sent = await send({ ...request, fullTableId: cacheId })
			test.equal(sent?.fullTableTsv, 'gene\tq\nKRAS\t0.5\n', 'the table named by the cache id')

			await fs.promises.rm(paths[0])
			sent = await send({ ...request, fullTableId: runId })
			test.match(
				sent?.error,
				/no longer kept/,
				"a reduced run's table that is gone is an error, not another run's table"
			)

			sent = await send({ ...request, fullTableId: `${'0'.repeat(32)}-${'1'.repeat(16)}` })
			test.match(sent?.error, /does not match the request/, 'an id of another request is refused')
			sent = await send(request)
			test.match(sent?.error, /does not match the request/, 'an export without an id is refused')
			sent = await send({ ...request, fullTableId: `${cacheId}-../x` })
			test.match(sent?.error, /invalid table id/, 'an id that is not a table id is refused')
			test.equal(counter.computed, 0, 'no sample data was read to compute again')
		} finally {
			for (const p of paths) await fs.promises.rm(p, { force: true })
		}
		test.end()
	}
)

// the cache subdir that CacheManager creates when a server launches: the samples of a filter are kept in it
fs.mkdirSync(path.join(serverconfig.cachedir, 'samplelst'), { recursive: true })

/** A dataset without a db, whose own method gives the ids of the samples of a filter, and records its calls. */
function cohortDs(allSampleSet?: Set<string>) {
	const calls: { filter0: any; returnAllSamples: any }[] = []
	const ds: any = {
		genomename: 'hg38-test',
		label: `spec-${Date.now()}-${Math.random()}`,
		queries: { singleSampleMutation: { allSampleSet } },
		cohort: {
			termdb: {
				q: { id2sampleName: (id: number) => 's' + id },
				async filterSamples(q: any, _ds: any, returnAllSamples: any) {
					calls.push({ filter0: q.filter0, returnAllSamples })
					return new Set([1, 3, 9])
				}
			}
		}
	}
	return { ds, calls }
}

tape('getCohortSamples: a dataset without a db', async test => {
	// a filter is resolved with the shared open-access api of a unit test run, assigned once
	if (!authApi) {
		const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
		await getAuthApi(app, {}, {}, true)
	}
	const request = { genome: 'hg38-test', dslabel: 'spec' } as unknown as GRIN2Request
	const cohort = { ...request, filter0: { in: 'a cohort' } } as unknown as GRIN2Request
	const names = async (req: GRIN2Request, ds: any) => (await getCohortSamples(req, ds)).map(s => s.name)

	const listed = cohortDs(new Set(['s1', 's2', 's3']))
	test.deepEqual(
		await names(request, listed.ds),
		['s1', 's2', 's3'],
		'without a filter, the samples that the mutation query lists'
	)
	test.equal(listed.calls.length, 0, 'which the method of the dataset is not asked for')
	test.deepEqual(
		await names(cohort, listed.ds),
		['s1', 's3'],
		'with a filter, the listed samples among those that the method gives, by name'
	)
	test.deepEqual(
		listed.calls,
		[{ filter0: cohort.filter0, returnAllSamples: true }],
		'from one call of the method, with the filter'
	)

	const unlisted = cohortDs()
	test.deepEqual(
		await names(cohort, unlisted.ds),
		[1, 3, 9],
		'a mutation query that lists no samples reads those that the method gives, as it names them'
	)
	test.deepEqual(
		unlisted.calls,
		[{ filter0: cohort.filter0, returnAllSamples: true }],
		'the method gets the filter, and gives every sample without one'
	)

	delete unlisted.ds.cohort.termdb.filterSamples
	try {
		await getCohortSamples(request, unlisted.ds)
		test.fail('expected a throw for a dataset with neither')
	} catch (e: any) {
		test.match(e.message, /no method available/, 'a dataset with neither is refused')
	}
	test.end()
})

tape('comparisonPoints: the dots of the plot of two groups', test => {
	// loss in 100 reference and 50 case subjects
	const gene = (gene: string, start: number, n: [number, number], q: number | null, grin2Q: [number, number]) => ({
		gene,
		chrom: 'chr1',
		'loc.start': start,
		'loc.end': start + 10,
		'q.nsubj.loss': q,
		'group0.nsubj.loss': n[0],
		'group1.nsubj.loss': n[1],
		'group0.q.loss': grin2Q[0],
		'group1.q.loss': grin2Q[1]
	})
	const points = comparisonPoints(
		[
			gene('A', 100, [10, 30], 0.001, [1, 0.5]), // 10% and 60%: the lead of the event, not significant within the case
			gene('B', 300, [10, 20], 0.04, [1, 0.01]), // 10% and 40%: of the same event
			gene('C', 500, [50, 5], 0.01, [0.001, 1]), // 50% and 10%: the other direction, an event of its own
			gene('D', 700, [20, 10], 0.9, [1, 1]), // the same frequency
			gene('E', 900, [1, 0], null, [1, 1]), // not tested
			gene('F', 950, [0, 0], null, [1, 1]), // no lesion: not compared
			gene('G', 20_000_000, [10, 25], 0.01, [1, 0.01]) // as A and B, but far from them: another event
		],
		{ loss: [100, 50] },
		0.05,
		{ loss: 'blue' }
	)
	const by = Object.fromEntries(points.map(p => [p.gene, p]))
	test.deepEqual(
		points.map(p => p.gene),
		['D', 'E', 'A', 'B', 'C', 'G'],
		'a gene without a lesion has no dot, and the dots that are not significant come first'
	)
	test.deepEqual(
		['A', 'C', 'D'].map(g => by[g].y),
		[50, -40, 0],
		'y is the difference in the percentage of subjects, the case minus the reference'
	)
	test.deepEqual(
		['A', 'D', 'E'].map(g => by[g].color == 'blue'),
		[true, false, false],
		'only a significant dot has the color of its lesion type'
	)
	test.deepEqual(
		by.A.event,
		{ genes: 2, start: 100, end: 310, within: false },
		'the largest difference leads the event of its chromosome, type and direction'
	)
	test.notOk(by.B.event, 'the other dots of an event do not')
	test.equal(by.G.event.genes, 1, 'a dot beyond a long gap is of another event')
	test.deepEqual(
		by.C.event,
		{ genes: 1, start: 500, end: 510, within: true },
		'the other direction is another event, with the GRIN2 q-value of the reference'
	)
	test.end()
})
