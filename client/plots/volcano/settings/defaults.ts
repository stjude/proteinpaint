import { roundValue } from '#shared/roundValue.js'
// the sample limits of a run, shared with the server, which enforces them
import { sampleLimitAlert } from '#shared'
import { findVolcanoHandler, getSampleNum } from '../handlers'
import { hasIsoformStarburst } from '../handlers/dnaMethylation'
import { DNA_METHYLATION } from '#types'
import type { ValidatedVolcanoSettings, DefaultVolcanoSettings } from '../settings/Settings'

/* The settings of a data type live in its handler (../handlers/). These are exported here too, for
the code that imports them from the volcano's settings. */
export {
	DMRCATE_DEFAULTS,
	SCAN_Y_AXIS_OPTIONS,
	onDeltaBetaAxis,
	getSpliceMethodOptions,
	scaleDsFilters,
	getSampleNum
} from '../handlers'

/*********** Set default settings per termType ***********/
export function getDefaultVolcanoSettings(overrides = {}, opts: any): ValidatedVolcanoSettings {
	const defaults = {
		defaultSignColor: 'red',
		defaultNonSignColor: 'black',
		defaultHighlightColor: '#ffa200', // orange-yellow
		foldChangeCutoff: 0.3,
		height: 400,
		pValue: roundValue(-Math.log10(0.05), 2),
		pValueType: 'adjusted',
		showPValueTable: false,
		width: 400,
		maxInteractiveDots: 5000,
		maxTooltipGenes: 5
	} satisfies DefaultVolcanoSettings

	// the settings of the data type, from its handler
	findVolcanoHandler(opts.termType)?.addDefaultSettings?.(defaults, opts)

	return Object.assign(defaults, overrides)
}

/*********** Setting Validation Functions ***********
 * Validates user input settings after merging with defaults */
export function validateVolcanoSettings(config: any, opts: any) {
	// a data type that compares no groups of its own, such as a precomputed analysis, keeps its settings
	const handler = findVolcanoHandler(config.termType)
	if (!handler?.comparesGroups) return
	if (!config.settings.volcano) return

	const settings = config.settings.volcano
	const sampleNum = getSampleNum(opts)
	const limitAlert = sampleLimitAlert(sampleNum)
	if (limitAlert) throw new Error(limitAlert)

	handler.validateSettings?.(settings, opts)
}

/** The methylation starburst's cutoffs, here and not in its own module, which imports the volcano: also the defaults of
 * a methylation volcano's config, whose embedded starburst's controls read them from settings.methylationStarburst */
export const starburstCutoffDefaults = { minDeltaBeta: 0.05, maxQ: 0.05 }

/** The settings that a plot config embedding the starburst starts with, else none: for a methylation volcano of a
 * dataset with the starburst, whether built by the volcano or by the differential analysis that the groups menu opens */
export function getEmbeddedStarburstSettings(termType: string, termdbConfig: any) {
	return termType == DNA_METHYLATION && hasIsoformStarburst(termdbConfig)
		? { methylationStarburst: { ...starburstCutoffDefaults } }
		: {}
}

/** The isoform DE settings of the methylation starburst, as its request names them: the isoform volcano's count filters,
 * and the dataset's preferred method for transcripts, else the Wilcoxon test, since the methylation groups are large,
 * where edgeR is the slower of the two (the server runs edgeR when neither group has more than 8 samples). Shared by the
 * plot and the groups menu, whose look at the cached run needs the same settings to find it. */
export function getStarburstDeSettings(termdbConfig: any) {
	const de = getDefaultVolcanoSettings({}, { termType: 'isoformExpression' }) as any
	return {
		method: termdbConfig?.queries?.isoformExpressionCount?.defaultMethod || 'wilcoxon',
		min_count: de.minCount,
		min_total_count: de.minTotalCount,
		cpm_cutoff: de.cpmCutoff
	}
}
