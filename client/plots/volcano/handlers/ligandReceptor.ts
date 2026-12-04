import type { DiffLRRequest, LRFeatureType } from '#types'
import type { ControlInputEntry } from '#mass/types/mass'
import { roundValueAuto } from '#shared/roundValue.js'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import type { TooltipRow, VolcanoColumn, VolcanoHandler } from './types'
import type { LRVolcanoSettings } from '../settings/Settings'
import { sampleLevelGroups } from './isoformExpression'

/** what the dataset tells the client of its ligand-receptor data: termdbConfig.queries.singleCell.LR */
type LRConfig = {
	valueLabel?: string
	/** the cell groups, in display order; a subtype names its lineage as parent */
	groups?: { name: string; label?: string; parent?: string }[]
	/** the feature types with a matrix, which are those that can be tested */
	featureTypes?: LRFeatureType[]
}

/** the feature types, as the control lists them, and what a row of each is called in a column header */
const FEATURE_TYPES: { value: LRFeatureType; label: string; column: string }[] = [
	{ value: 'pathway', label: 'Pathways', column: 'Pathway' },
	{ value: 'interaction', label: 'Interactions', column: 'Interaction' },
	{ value: 'aggregate', label: 'Totals', column: 'Total' }
]

function getLRConfig(termdbConfig: any): LRConfig {
	return termdbConfig?.queries?.singleCell?.LR || {}
}

/** The feature type that an analysis starts on: pathways, which are fewer and easier to read than the
 * interactions, where the dataset has their matrix. undefined for a dataset without a matrix */
export function getDefaultLRFeatureType(termdbConfig: any): LRFeatureType | undefined {
	const types = getLRConfig(termdbConfig).featureTypes || []
	return FEATURE_TYPES.find(f => types.includes(f.value))?.value
}

/** the label of a cell group, which is its name when the dataset gives no label */
function getGroupLabel(termdbConfig: any): (group: string) => string {
	const labels = new Map((getLRConfig(termdbConfig).groups || []).map(g => [g.name, g.label || g.name]))
	return group => labels.get(group) || group
}

/** what a row is of, besides its sender and receiver: the name of an interaction, a pathway, or which total */
function getFeatureLabel(d: any, termdbConfig: any): string {
	if (d.feature == 'count') return 'Number of interactions'
	if (d.feature == 'weight') return `Summed ${(getLRConfig(termdbConfig).valueLabel || 'value').toLowerCase()}`
	return d.name || d.feature
}

/** the samples of a group in which the feature is significant, as a percentage of those with a value */
const detectedPercent = (fraction: number) => roundValueAuto(fraction * 100)

/** Differential cell-cell communication: the ligand-receptor features between the cell groups of a sample,
 * compared between two groups of samples */
export const ligandReceptorHandler: VolcanoHandler = {
	termType: tt.LIGAND_RECEPTOR,
	route: 'termdb/diffLR',
	comparesGroups: true,

	getRequestBody(ctx) {
		const { app, config } = ctx
		const settings: LRVolcanoSettings = ctx.settings
		ctx.setOthersGroup(config.samplelst)
		return {
			genome: app.vocabApi.vocab.genome,
			dslabel: app.vocabApi.vocab.dslabel,
			samplelst: config.samplelst,
			filter0: app.getState().termfilter.filter0,
			featureType: settings.featureType,
			level: settings.cellGroupLevel,
			// no cell group is chosen as an empty string, which the request leaves out
			...(settings.senderGroup ? { source: settings.senderGroup } : {}),
			...(settings.receiverGroup ? { target: settings.receiverGroup } : {}),
			minDetected: settings.minDetected,
			allSamples: !settings.onePerPatient,
			volcanoRender: ctx.getVolcanoRender()
		} satisfies DiffLRRequest
	},

	// a row is a feature between a sender and a receiver, so a pathway or an interaction has several rows
	getRowNoun: () => 'features',
	directions: { up: 'higher', down: 'lower' },
	actions: ['statistics', 'pValueTable'],
	// a row is not a gene
	gsea: false,

	getRowKey: d => [d.source, d.target, d.feature].join('|'),
	getIdColumns(settings, termdbConfig) {
		const label = getGroupLabel(termdbConfig)
		const columns: VolcanoColumn[] = [
			{ label: 'Sender', value: d => label(d.source) },
			{ label: 'Receiver', value: d => label(d.target) },
			{
				label: FEATURE_TYPES.find(f => f.value == settings.featureType)?.column || 'Feature',
				value: d => getFeatureLabel(d, termdbConfig)
			}
		]
		if (settings.featureType == 'interaction') columns.push({ label: 'Pathway', value: d => d.pathway || '' })
		return columns
	},
	getExtraColumns: () => [
		{ label: 'Mean (group 1)', value: d => roundValueAuto(d.mean1) },
		{ label: 'Mean (group 2)', value: d => roundValueAuto(d.mean2) },
		{ label: 'Detected % (group 1)', value: d => detectedPercent(d.detected1) },
		{ label: 'Detected % (group 2)', value: d => detectedPercent(d.detected2) }
	],
	getTooltipRows(d, run, shared) {
		const label = getGroupLabel(run.termdbConfig)
		const rows: TooltipRow[] = [
			['Sender', label(d.source)],
			['Receiver', label(d.target)],
			[
				FEATURE_TYPES.find(f => f.value == run.settings.featureType)?.column || 'Feature',
				getFeatureLabel(d, run.termdbConfig)
			]
		]
		if (d.pathway) rows.push(['Pathway', d.pathway])
		rows.push(shared.effect)
		/* Both group means, as a fold change does not tell a change between two small values from one
		between two large values. A feature has a value in the samples where both cell groups were
		analysed, so the number of samples is of the feature */
		for (const i of [1, 2]) {
			rows.push([`Mean (group ${i})`, roundValueAuto(d[`mean${i}`])])
			rows.push([`Detected (group ${i})`, `${detectedPercent(d[`detected${i}`])}% of ${d[`n${i}`]} samples`])
		}
		return [...rows, ...shared.pValues]
	},

	addDefaultSettings(defaults, opts) {
		// a dataset without a matrix has no analysis to run: the request then fails with the reason
		defaults.featureType = getDefaultLRFeatureType(opts.app?.vocabApi?.termdbConfig) || 'pathway'
		defaults.cellGroupLevel = 'lineage'
		defaults.senderGroup = ''
		defaults.receiverGroup = ''
		defaults.minDetected = 10
		defaults.onePerPatient = true
	},
	getControlInputs({ termdbConfig }) {
		const LR = getLRConfig(termdbConfig)
		const groups = LR.groups || []
		const featureTypes = FEATURE_TYPES.filter(f => LR.featureTypes?.includes(f.value))
		/* a lineage is listed for both levels: at the subtype level it stands for its subtypes, while a
		subtype has no feature at the lineage level */
		const lineages = groups.filter(g => !g.parent).map(g => ({ value: g.name, label: g.label || g.name }))
		const groupOptions = [{ value: '', label: 'Any' }, ...lineages]
		const inputs: ControlInputEntry[] = []
		// the feature type changes what is tested, so it comes first; hidden without a choice
		if (featureTypes.length > 1)
			inputs.push({
				label: 'Feature type',
				type: 'radio',
				chartType: 'volcano',
				settingsKey: 'featureType',
				title:
					'What is tested between each sender and receiver: each signaling pathway, each ligand-receptor interaction, or the totals over all interactions (their number and their summed value).',
				options: featureTypes.map(f => ({ label: f.label, value: f.value }))
			})
		// hidden for a dataset whose cell groups have no subtypes
		if (groups.some(g => g.parent))
			inputs.push({
				label: 'Cell groups',
				type: 'radio',
				chartType: 'volcano',
				settingsKey: 'cellGroupLevel',
				title:
					'Test the features between lineages, or between subtypes, in place of the lineages that have them. A subtype is present in fewer samples than its lineage, so fewer features can be tested.',
				options: [
					{ label: 'Lineages', value: 'lineage' },
					{ label: 'Subtypes', value: 'subtype' }
				]
			})
		inputs.push(
			{
				label: 'Sender',
				type: 'dropdown',
				chartType: 'volcano',
				settingsKey: 'senderGroup',
				title:
					'Test only the features sent by this cell group. Fewer features are then tested, so fewer are corrected for.',
				options: groupOptions
			},
			{
				label: 'Receiver',
				type: 'dropdown',
				chartType: 'volcano',
				settingsKey: 'receiverGroup',
				title:
					'Test only the features received by this cell group. Fewer features are then tested, so fewer are corrected for.',
				options: groupOptions
			},
			{
				label: 'Minimum samples detected',
				type: 'number',
				chartType: 'volcano',
				settingsKey: 'minDetected',
				title: 'A feature is tested when it is significant in at least this many samples of the two groups together',
				min: 1,
				max: 10000,
				step: 1
			}
		)
		// without a sample hierarchy every sample is of its own patient
		if (termdbConfig?.hasSampleAncestry)
			inputs.push({
				label: 'One sample per patient',
				type: 'checkbox',
				chartType: 'volcano',
				settingsKey: 'onePerPatient',
				boxLabel: '',
				title:
					'The test takes the samples of a group as independent, so a patient with several samples in a group has one of them tested: the first by name. Uncheck to test all samples.'
			})
		return inputs
	},

	/* The per-sample value of the feature, by the volcano's groups. The plot shows every sample of a group
	with a value, also the repeated samples of a patient that the analysis may leave out */
	getRowActions(d, ctx) {
		const summary = (childType: 'violin' | 'boxplot') => ({
			chartType: 'summary',
			childType,
			// the volcano's plot-local sample filter
			filter: ctx.config.filter,
			term: {
				q: { mode: 'continuous' },
				term: {
					type: tt.LIGAND_RECEPTOR,
					source: d.source,
					target: d.target,
					// the feature type of the rows is that of the run
					featureType: ctx.config.settings.volcano.featureType,
					feature: d.feature
				}
			},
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

	getProvenance(s: LRVolcanoSettings, response) {
		const repeated: number[] = Object.values(response.repeatedSamples || {})
		const left = repeated.reduce((sum, n) => sum + n, 0)
		return [
			'method: Wilcoxon rank-sum test',
			`feature type: ${s.featureType}`,
			`cell groups: ${s.cellGroupLevel}`,
			`sender: ${s.senderGroup || 'any'}; receiver: ${s.receiverGroup || 'any'}`,
			`min samples detected: ${s.minDetected}`,
			// the samples of a group are fewer than its samples with data by those left out here
			s.onePerPatient ? `one sample per patient (${left} repeated samples left out)` : 'all samples of a patient',
			// what the fold change of a feature absent from a group is computed with
			`fold-change pseudocount: ${response.pseudocount}`
		]
	}
}
