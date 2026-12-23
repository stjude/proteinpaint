import type { DiffNumericTermsRequest } from '#types'
import type { ControlInputEntry } from '#mass/types/mass'
import { roundValueAuto } from '#shared/roundValue.js'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import type { MethodOption, TooltipRow, VolcanoHandler } from './types'
import type { NumericTermVolcanoSettings } from '../settings/Settings'
import { sampleLevelGroups } from './isoformExpression'

/** the methods, as the pre-analysis panel and the control list them */
const METHODS: MethodOption[] = [
	{ label: 'Wilcoxon rank-sum', value: 'wilcoxon' },
	{ label: 'Wilcoxon signed-rank, paired by patient', value: 'paired' }
]

/** the term sets that the dataset offers, the first is the default */
const getTermSets = (termdbConfig: any): { id: string; label: string }[] =>
	termdbConfig?.numericDictTermDA?.termSets || []

/** Differential analysis of numeric dictionary terms: the numeric terms of a term set of the dataset, compared
 * between two groups of samples */
export const numericTermHandler: VolcanoHandler = {
	termType: tt.NUMERIC_TERM_DA,
	route: 'termdb/diffNumericTerms',
	comparesGroups: true,

	getRequestBody(ctx) {
		const { app, config } = ctx
		const settings: NumericTermVolcanoSettings = ctx.settings
		ctx.setOthersGroup(config.samplelst)
		return {
			genome: app.vocabApi.vocab.genome,
			dslabel: app.vocabApi.vocab.dslabel,
			samplelst: config.samplelst,
			filter0: app.getState().termfilter.filter0,
			termSet: settings.termSet,
			method: settings.method,
			volcanoRender: ctx.getVolcanoRender()
		} satisfies DiffNumericTermsRequest
	},
	// the terms of a set may differ in unit and scale, and may be 0 or below: a row has no fold change
	getEffectAxis(settings) {
		return { xField: 'cohens_d', cutoff: settings.cohensDCutoff }
	},

	getRowNoun: () => 'variables',
	directions: { up: 'higher', down: 'lower' },
	actions: ['statistics', 'pValueTable'],
	// a row is not a gene
	gsea: false,

	getRowKey: d => d.term_id,
	getIdColumns: () => [{ label: 'Variable', value: d => d.term_name }],
	getTableEffectColumn: () => ({ label: "Cohen's d", value: d => roundValueAuto(d.cohens_d) }),
	// of the samples that were tested: with the paired method, the two samples of each pair
	getExtraColumns: () => [
		{ label: 'Mean (group 1)', value: d => roundValueAuto(d.mean1) },
		{ label: 'Mean (group 2)', value: d => roundValueAuto(d.mean2) },
		{ label: 'Samples (group 1)', value: d => d.n1 },
		{ label: 'Samples (group 2)', value: d => d.n2 }
	],
	getTooltipRows(d, _run, shared) {
		const rows: TooltipRow[] = [['Variable', d.term_name], shared.effect]
		for (const i of [1, 2])
			rows.push([`Mean (group ${i})`, `${roundValueAuto(d[`mean${i}`])} of ${d[`n${i}`]} samples`])
		return [...rows, ...shared.pValues]
	},

	addDefaultSettings(defaults, opts) {
		// a dataset without a term set has no analysis to run: the request then fails with the reason
		defaults.termSet = getTermSets(opts.app?.vocabApi?.termdbConfig)[0]?.id || ''
		defaults.method = 'wilcoxon'
		// what Cohen called a small effect
		defaults.cohensDCutoff = 0.2
	},
	getControlInputs({ termdbConfig }) {
		const termSets = getTermSets(termdbConfig)
		const inputs: ControlInputEntry[] = []
		// the term set changes what is tested, so it comes first; hidden without a choice
		if (termSets.length > 1)
			inputs.push({
				label: 'Variables',
				type: 'dropdown',
				chartType: 'volcano',
				settingsKey: 'termSet',
				title: 'The numeric variables of the dictionary that are tested between the two groups.',
				options: termSets.map(s => ({ label: s.label, value: s.id }))
			})
		inputs.push(
			{
				label: 'Method',
				type: 'radio',
				chartType: 'volcano',
				settingsKey: 'method',
				title:
					'Wilcoxon rank-sum: the samples of the two groups are compared, one sample per patient in a group, the first by name. Wilcoxon signed-rank: only the patients with a sample in each group are tested, on the difference between their two samples.',
				options: METHODS.map(m => ({ label: m.label, value: m.value }))
			},
			{
				label: "|Cohen's d|",
				type: 'number',
				chartType: 'volcano',
				settingsKey: 'cohensDCutoff',
				title:
					"A variable must differ at least this much to count as significant. Cohen's d is the difference between the groups in standard deviations: of the two groups pooled, or with the paired method, of the differences within the patients.",
				min: 0,
				max: 10,
				step: 0.1
			}
		)
		return inputs
	},
	/* the plot is thresholded on Cohen's d, with its own control */
	leavesOutControls: ['foldChangeCutoff'],

	/* The value of the variable by the volcano's groups. The plot shows every sample of a group with a value: also the
	repeated samples of a patient, and with the paired method the samples of the patients without a pair, which the
	analysis leaves out */
	getRowActions(d, ctx) {
		const summary = (childType: 'violin' | 'boxplot') => ({
			chartType: 'summary',
			childType,
			// the volcano's plot-local sample filter
			filter: ctx.config.filter,
			term: { id: d.term_id, q: { mode: 'continuous' } },
			// the value is of a sample, so a group of patients asks for their samples
			term2: {
				q: { groups: sampleLevelGroups(ctx.config.tw.q.groups, ctx.termdbConfig), type: 'custom-samplelst' },
				term: ctx.config.tw.term
			}
		})
		return [
			{ label: 'Violin plot', onClick: async () => ctx.interactions.launchPlot(summary('violin')) },
			{ label: 'Box plot', onClick: async () => ctx.interactions.launchPlot(summary('boxplot')) }
		]
	},

	getProvenance(s: NumericTermVolcanoSettings) {
		return [
			`method: ${METHODS.find(m => m.value == s.method)?.label}`,
			`variables: ${s.termSet}`,
			s.method == 'paired' ? 'the first sample of a patient in each group' : 'one sample per patient in a group'
		]
	},

	preAnalysis: {
		/* the paired method is listed also when it cannot run, grayed out with the reason. Each option is a new
		object: the panel grays out the options of a comparison that has an alert, which is not to be kept for
		the next comparison */
		getMethodOptions: ({ pairAlert }) =>
			METHODS.map(m => (m.value == 'paired' && pairAlert ? { ...m, disabled: true, reason: pairAlert } : { ...m }))
	}
}
