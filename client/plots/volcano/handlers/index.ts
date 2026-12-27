import type { VolcanoHandler } from './types'
import { maxSampleCutoff } from '#shared'
import { termType2label } from '#shared/terms.js'
import { countGroupSamples } from './shared'
import { geneExpressionHandler } from './geneExpression'
import { dnaMethylationHandler } from './dnaMethylation'
import { junctionHandler } from './junction'
import { singleCellCellTypeHandler } from './singleCellCellType'
import { proteomeDAPHandler } from './proteomeDAP'
import { isoformExpressionHandler } from './isoformExpression'
import { ligandReceptorHandler } from './ligandReceptor'
import { numericTermHandler } from './numericTerm'

export type {
	VolcanoHandler,
	VolcanoRequestContext,
	EffectAxis,
	VolcanoAction,
	VolcanoRunContext,
	VolcanoColumn,
	TooltipRow,
	SharedTooltipRows
} from './types'
export type { ControlContext, RowActionContext, MethodOption, PreAnalysisHandler, ClusterTerms } from './types'
export { getPlottedEffect, countGroupSamples } from './shared'
export { DMRCATE_DEFAULTS, SCAN_Y_AXIS_OPTIONS, onDeltaBetaAxis, isScanPlot } from './dnaMethylation'
export { getSpliceMethodOptions, scaleDsFilters } from './junction'

/* One handler per data type of a differential analysis, keyed by config.termType. A Map, not a
plain object, so a termType such as '__proto__' or 'toString' finds no handler.
SINGLECELL_GENE_EXPRESSION is enabled in diffAnalysis/enabledTermTypes but has no route yet, so it
has no handler. */
const handlers = new Map<string, VolcanoHandler>(
	[
		geneExpressionHandler,
		isoformExpressionHandler,
		dnaMethylationHandler,
		junctionHandler,
		singleCellCellTypeHandler,
		proteomeDAPHandler,
		ligandReceptorHandler,
		numericTermHandler
	].map(h => [h.termType, h])
)

/** the handler of a data type, or undefined when the volcano does not support it. For code that
 * runs before any data is requested, such as the controls and the tabs, where an unsupported type
 * fails later, when the volcano requests its data */
export function findVolcanoHandler(termType: string): VolcanoHandler | undefined {
	return handlers.get(termType)
}

/** the handler of a data type, or a throw when the volcano does not support it */
export function getVolcanoHandler(termType: string): VolcanoHandler {
	const handler = handlers.get(termType)
	if (!handler) throw new Error(`Volcano plot does not support route for termType='${termType}'`)
	return handler
}

/** What a differential analysis of this data type is of, as in "Differential Gene Expression Analysis". tw: the samplelst
 * tw of its groups, which may have the counts that it reads (tw.pseudobulk) */
export function getAnalysisLabel(termType: string, termdbConfig: any, tw?: any): string {
	return findVolcanoHandler(termType)?.getLabel?.(termdbConfig, tw) || termType2label(termType)
}

/** The plot that shows a differential analysis of this data type */
export function getAnalysisChartType(termType: string): string {
	return findVolcanoHandler(termType)?.chartType || 'differentialAnalysis'
}

/** The samples that a run compares, for the sample limit: those of the groups of a data type that
 * compares groups. Any other data type is not limited, and reports the limit itself */
export function getSampleNum(config: any): number {
	return findVolcanoHandler(config.termType)?.comparesGroups
		? countGroupSamples(config.samplelst.groups)
		: maxSampleCutoff
}
