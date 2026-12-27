import type { DERequest } from '#types'
import { isTooSmallForWilcoxon, maxSmallGroup } from '#shared'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import type { VolcanoAction, VolcanoHandler } from './types'
import { countGroupSamples, geneIdColumns, geneTooltipRows, methylationLocusAction } from './shared'

/** Differential gene expression on bulk RNA-seq counts, or on a single-cell pseudobulk category */
export const geneExpressionHandler: VolcanoHandler = {
	termType: tt.GENE_EXPRESSION,
	getLabel: (termdbConfig, tw) => (comparesIsoforms(termdbConfig, tw) ? 'Gene and Isoform Expression' : undefined),
	route: 'termdb/DE',
	returnsAllRows: true,
	comparesGroups: true,

	getRequestBody(ctx) {
		const { app, config, settings } = ctx
		ctx.setOthersGroup(config.samplelst)
		const state = app.getState()
		const body = {
			kind: 'DE',
			genome: app.vocabApi.vocab.genome,
			dslabel: app.vocabApi.vocab.dslabel,
			method: settings.method,
			min_count: settings.minCount,
			min_total_count: settings.minTotalCount,
			samplelst: config.samplelst,
			filter: state.termfilter.filter,
			filter0: state.termfilter.filter0,
			cpm_cutoff: settings.cpmCutoff
		} as Partial<DERequest> //remove Partial when storage_type is removed from DERequest
		const pseudobulk = config.tw?.pseudobulk
		if (pseudobulk) body.pseudobulk = pseudobulk

		ctx.addConfounderTw(body)

		return body
	},

	getRowNoun: () => 'genes',
	getSignificantNoun: () => 'DE genes',
	actions: ['confounders', 'highlight', 'statistics', 'pValueTable', 'clustering', 'geneIsoform', 'geneSets'],
	// wilcoxon adjusts for no covariate, and edgeR is offered confounders on up to 100 samples only
	getHiddenActions({ settings, config }) {
		const hidden: VolcanoAction[] = []
		if (settings.method == 'wilcoxon') hidden.push('confounders')
		if (settings.method == 'edgeR' && countGroupSamples(config.samplelst.groups) > 100) hidden.push('confounders')
		// the isoform counts are of bulk samples
		if (config.tw?.pseudobulk) hidden.push('geneIsoform')
		return hidden
	},
	gsea: true,

	getRowKey: d => d.gene_name,
	getIdColumns: () => geneIdColumns,
	getTooltipRows: (d, _run, shared) => geneTooltipRows(d, shared),
	getProvenance: s => [`method: ${s.method}`],

	addDefaultSettings(defaults, opts) {
		const features = JSON.parse(sessionStorage.getItem('optionalFeatures') as string)
		const usesWilcoxon =
			features?.runDE_methods?.includes('Wilcoxon') || comparesIsoforms(opts?.app?.vocabApi?.termdbConfig, opts?.tw)
		const method = usesWilcoxon ? 'wilcoxon' : 'edgeR'

		defaults.cpmCutoff = 1
		defaults.method = method
		defaults.minCount = 10
		defaults.minTotalCount = 15
		defaults.rankBy = 'abs(foldChange)'
	},
	getControlInputs: () => [
		{
			label: 'Minimum read count',
			type: 'number',
			chartType: 'volcano',
			settingsKey: 'minCount',
			title: 'The smallest number of reads required for a gene to be considered in the analysis',
			min: 0,
			max: 10000
		},
		{
			label: 'Minimum total read count',
			type: 'number',
			chartType: 'volcano',
			settingsKey: 'minTotalCount',
			title: 'The smallest total number of reads required for a gene to be considered in the analysis',
			min: 0,
			max: 10000
		},
		{
			label: 'CPM cutoff',
			type: 'number',
			chartType: 'volcano',
			settingsKey: 'cpmCutoff',
			title: 'The minimum normalized expression threshold to retain only genes with sufficient expression',
			min: 0
		},
		{
			label: 'Method',
			type: 'radio',
			chartType: 'volcano',
			settingsKey: 'method',
			title: 'Toggle between analysis methods',
			options: getMethodOptions()
		}
		// {
		// 	label: 'Rank Genes by',
		// 	type: 'radio',
		// 	chartType: 'volcano',
		// 	settingsKey: 'rankBy',
		// 	title: 'Rank genes by either the absolute value of the fold change or the variance',
		// 	options: [
		// 		{ label: 'abs(Fold Change)', value: 'abs(foldChange)' },
		// 		{ label: 'Variance', value: 'variance' }
		// 	],
		// 	//TODO: will enable this feature when there is backhand support
		// 	getDisplayStyle: () => 'none'
		// }
	],

	getRowActions: (d, ctx) => [
		{ label: 'Violin plot', onClick: async () => ctx.interactions.launchViolinGeneExp(d.gene_name) },
		{ label: 'Box plot', onClick: async () => ctx.interactions.launchBoxPlot(d.gene_name) },
		...methylationLocusAction(d.gene_name, ctx)
	],

	preAnalysis: {
		/* Every method is listed, and one that cannot run on these groups is grayed out with the reason
		as its tooltip: small groups rule out wilcoxon here, and the server lists the methods that would
		be refused for memory */
		getMethodOptions({ numControl, numCase, lowMemoryMethods, sampleLabel }) {
			const total = numControl + numCase
			return [
				{ label: 'edgeR', value: 'edgeR' },
				{ label: 'Wilcoxon', value: 'wilcoxon' },
				{ label: 'Limma', value: 'limma' }
			].map(o => {
				const reason =
					o.value == 'wilcoxon' && isTooSmallForWilcoxon(numControl, numCase)
						? `Wilcoxon needs more than ${maxSmallGroup} ${sampleLabel} in at least one group`
						: lowMemoryMethods.includes(o.value)
						? `Server memory is too low to run ${o.label} on ${total} ${sampleLabel}`
						: ''
				return reason ? { ...o, disabled: true, reason } : o
			})
		},
		/* gdc prefers wilcoxon because its cohorts are large enough that edgeR's estimateDisp dominates
		(measured ~25x slower on a 1370-case cohort). The isoforms are compared with it only, see canTestIsoforms() */
		getPreferredMethod: (termdbConfig, tw) =>
			termdbConfig?.queries?.rnaseqGeneCount?.defaultMethod ||
			(comparesIsoforms(termdbConfig, tw) ? 'wilcoxon' : undefined),
		getMethodNote({ termdbConfig, tw, numControl, numCase }) {
			if (!comparesIsoforms(termdbConfig, tw) || isTooSmallForWilcoxon(numControl, numCase)) return
			return 'Isoforms are compared with Wilcoxon only. The other methods give the results of genes only.'
		}
	}
}

/** Whether the dataset offers the plot of gene against isoform fold changes, beside a gene volcano. Its gene and isoform
 * expression are then one analysis */
export function hasGeneIsoformScatter(termdbConfig: any): boolean {
	return !!termdbConfig?.queries?.isoformExpressionCount?.sumsToGeneCounts
}

/** Whether an analysis of the groups of this samplelst tw has the isoforms too. Not of pseudobulk counts, which are of
 * genes only */
export function comparesIsoforms(termdbConfig: any, tw?: any): boolean {
	return hasGeneIsoformScatter(termdbConfig) && !tw?.pseudobulk
}

/** Whether the isoforms are compared by this method: there are several times more of them than genes, which edgeR and limma
 * need too much memory for, unless the groups are too small for the Wilcoxon test. sampleSizes: of the run of genes */
export function canTestIsoforms(method: string, sampleSizes?: [number, number]): boolean {
	return method == 'wilcoxon' || (!!sampleSizes && isTooSmallForWilcoxon(...sampleSizes))
}

/** Whether the enriched gene sets are shown beside a gene volcano: the server names the collection when the genome has it,
 * and lists the enrichment as unavailable when it cannot run it */
export function hasGeneSetBars(termdbConfig: any): boolean {
	return !!termdbConfig?.queries?.geneSetCollection && !termdbConfig.unavailable?.includes('blitzgsea')
}

/** the analysis methods of the volcano's control: the ones that the server offers, or all of them */
function getMethodOptions() {
	const features = JSON.parse(sessionStorage.getItem('optionalFeatures') as string)
	if (features?.runDE_methods?.length) {
		const opts: { label: string; value: string }[] = []
		for (const m of features.runDE_methods) {
			opts.push({ label: m, value: m.toLowerCase() })
		}
		return opts
	}
	// every method has the same sample limit (maxDESampleCutoff in #shared), which the run was already within
	return [
		{ label: 'edgeR', value: 'edgeR' },
		{ label: 'Wilcoxon', value: 'wilcoxon' },
		{ label: 'Limma', value: 'limma' }
	]
}
