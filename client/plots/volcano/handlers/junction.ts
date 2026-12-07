import type { DiffSpliceEntry, DiffSpliceIntron, DiffSpliceRequest } from '#types'
import { DATermTypes as tt } from '../../diffAnalysis/enabledTermTypes'
import { roundValueAuto } from '#shared/roundValue.js'
import type { PValueTableRows, TooltipRow, VolcanoHandler } from './types'
import type { DSVolcanoSettings } from '../settings/Settings'
import { countGroupSamples } from './shared'

/** The method of differential splicing, for the launch menu and the volcano's control: only leafcutter,
 * listed so that the user sees which test runs. A new array each time, as the launch menu marks its
 * options as disabled. */
export function getSpliceMethodOptions(): { label: string; value: DSVolcanoSettings['method'] }[] {
	return [{ label: 'leafcutter', value: 'leafcutter' }]
}

/** Default sample thresholds for n samples: max(5, 2% of n) per intron and max(4, 1% of n)
 * per group. n should be the number of samples with splicing data; a larger raw count can
 * push the thresholds above the group sizes and drop every cluster. */
export function scaleDsFilters(n: number): { minSamplesPerIntron: number; minSamplesPerGroup: number } {
	return {
		minSamplesPerIntron: Math.max(5, Math.round(n * 0.02)),
		minSamplesPerGroup: Math.max(4, Math.round(n * 0.01))
	}
}

/** A row of the p-value table of introns */
type IntronRow = {
	intron: string
	gene: string
	events: string
	splicing_class: string
	/** null when either group's PSI is undefined */
	delta_psi: number | null
	/** the cluster's: the test is of the cluster, and leafcutter has no p of an intron */
	p: number
	fdr?: number
	/** the cluster's, see DiffSpliceEntry */
	n_eff_control?: number
	n_eff_case?: number
	/** the intron's, see DiffSpliceIntron */
	n_detect_control?: number
	n_detect_case?: number
}

/* The p-value table of introns: a cluster splits into its introns that shift by more than the |ΔPSI|
cutoff, and the rows are sorted by the intron's |ΔPSI|. 
*/
const intronTableRows: PValueTableRows = {
	getColumns: () => ({
		columns: [
			{ label: 'Intron', value: (r: IntronRow) => r.intron },
			{ label: 'Gene', value: (r: IntronRow) => r.gene },
			{ label: 'Event', value: (r: IntronRow) => r.events },
			{ label: 'ΔPSI', value: (r: IntronRow) => (r.delta_psi == null ? '' : roundValueAuto(r.delta_psi)) },
			{ label: 'FDR', value: (r: IntronRow) => (r.fdr == null ? '' : roundValueAuto(r.fdr)) },
			{ label: 'p-value', value: (r: IntronRow) => roundValueAuto(r.p) },
			{ label: 'Splicing class', value: (r: IntronRow) => r.splicing_class },
			{ label: 'n_detect/n_eff (group 1)', value: (r: IntronRow) => fraction(r.n_detect_control, r.n_eff_control) },
			{ label: 'n_detect/n_eff (group 2)', value: (r: IntronRow) => fraction(r.n_detect_case, r.n_eff_case) }
		],
		effectIndex: 3
	}),
	getRows(d: DiffSpliceEntry, run) {
		const cutoff = run.settings.deltaPsiCutoff ?? 0
		const rows = d.introns?.length ? d.introns.map(i => getIntronRow(d, i)) : [getTopIntronRow(d)]
		// strictly over the cutoff, as renderVolcano calls a dot significant
		const shifted = rows.filter(r => r.delta_psi != null && Math.abs(r.delta_psi) > cutoff)
		// a cluster that passed always has a row, also when rounding put its top intron under the cutoff
		return shifted.length ? shifted : [rows.reduce((a, b) => (absDeltaPsi(b) > absDeltaPsi(a) ? b : a))]
	},
	compare: (a: IntronRow, b: IntronRow) => absDeltaPsi(b) - absDeltaPsi(a) || (a.fdr ?? 1) - (b.fdr ?? 1),
	sortedBy: '|ΔPSI|'
}

/** n_detect/n_eff as a fraction, such as 11/14: of the group's samples covered in the cluster, those with
 * reads in the intron. Empty for a result cached before n_detect */
function fraction(n_detect: number | undefined, n_eff: number | undefined): string {
	return n_detect == null || n_eff == null ? '' : `${n_detect}/${n_eff}`
}

function absDeltaPsi(r: IntronRow): number {
	return r.delta_psi == null ? -1 : Math.abs(r.delta_psi)
}

function getIntronRow(d: DiffSpliceEntry, i: DiffSpliceIntron): IntronRow {
	const [start, stop, splicing_class, gene, events, psi_control, psi_case, n_detect_control, n_detect_case] = i
	return {
		intron: `${d.chr}:${start}-${stop}`,
		gene,
		events,
		splicing_class,
		delta_psi: psi_control == null || psi_case == null ? null : psi_case - psi_control,
		p: d.original_p_value,
		fdr: d.adjusted_p_value,
		n_eff_control: d.n_eff_control,
		n_eff_case: d.n_eff_case,
		n_detect_control,
		n_detect_case
	}
}

/** The row of the top intron, for a result cached before the clusters carried their introns. Its id
 * is chr:start:stop:cluster[:class]. */
function getTopIntronRow(d: DiffSpliceEntry): IntronRow {
	const f = (d.top_intron || '').split(':')
	return {
		intron: f.length >= 3 ? `${f[0]}:${f[1]}-${f[2]}` : d.top_intron || d.cluster_id,
		gene: d.genes || '',
		events: d.events || '',
		splicing_class: f[4] || '',
		delta_psi: d.delta_psi,
		p: d.original_p_value,
		fdr: d.adjusted_p_value,
		n_eff_control: d.n_eff_control,
		n_eff_case: d.n_eff_case
	}
}

/** Differential splicing of junction clusters */
export const junctionHandler: VolcanoHandler = {
	termType: tt.JUNCTION,
	route: 'termdb/diffSplice',
	comparesGroups: true,

	getRequestBody(ctx) {
		const { app, config, settings } = ctx
		ctx.setOthersGroup(config.samplelst)
		const state = app.getState()
		const body = {
			kind: 'DS',
			genome: app.vocabApi.vocab.genome,
			dslabel: app.vocabApi.vocab.dslabel,
			samplelst: config.samplelst,
			filter: state.termfilter.filter,
			filter0: state.termfilter.filter0,
			/* leafcutter's cluster filters. Sent already scaled to cohort size by validateDSSettings --
			as absolute counts they silently loosen as N grows. */
			minSamplesPerIntron: settings.minSamplesPerIntron,
			minSamplesPerGroup: settings.minSamplesPerGroup,
			minCountsPerCluster: settings.minCountsPerCluster,
			volcanoRender: ctx.getVolcanoRender()
		} as Partial<DiffSpliceRequest>

		ctx.addConfounderTw(body)

		return body
	},

	// splicing always plots delta_psi
	getEffectAxis(settings) {
		return { xField: 'delta_psi', cutoff: settings.deltaPsiCutoff }
	},

	getRowNoun: () => 'clusters',
	// leafcutter fits tw and tw2 as covariates
	actions: ['confounders', 'pValueTable'],
	// a cluster is not a gene, and may map to several genes or none
	gsea: false,

	getRowKey: d => d.cluster_id,
	getIdColumns: () => [
		{ label: 'Cluster', value: d => d.cluster_id },
		{ label: 'Gene(s)', value: d => d.genes || '' },
		{ label: 'Events', value: d => d.events || '' }
	],
	// the p-value table lists introns, in columns of its own
	pValueTableRows: intronTableRows,
	getTooltipRows(d, _run, shared) {
		const rows: TooltipRow[] = [['Cluster', d.cluster_id]]
		// the gene(s) and events of the top intron
		if (d.genes) rows.push(['Gene(s)', d.genes])
		if (d.events) rows.push(['Events', d.events])
		if (d.chr) rows.push(['Position', `${d.chr}:${d.start}-${d.stop}`])
		rows.push(shared.effect)
		/* Both group means, because a ΔPSI of 0.2 means something different depending on the
		underlying changes (e.g., 0.1→0.3 vs. 0.7→0.9) */
		if (d.psi_control != null) rows.push(['PSI (group 1)', roundValueAuto(d.psi_control)])
		if (d.psi_case != null) rows.push(['PSI (group 2)', roundValueAuto(d.psi_case)])
		// the samples of each group with coverage >= minCountsPerCluster in the cluster
		if (d.n_eff_control != null) rows.push(['n_eff (group 1)', d.n_eff_control])
		if (d.n_eff_case != null) rows.push(['n_eff (group 2)', d.n_eff_case])
		if (d.n_junc != null) rows.push(['Junctions', d.n_junc])
		if (d.top_intron) rows.push(['Top intron', d.top_intron])
		return [...rows, ...shared.pValues]
	},

	addDefaultSettings(defaults) {
		defaults.method = 'leafcutter'
		defaults.minSamplesPerIntron = 5
		defaults.minSamplesPerGroup = 4
		defaults.minCountsPerCluster = 20
		/* 0.05 = a 5-point PSI shift. */
		defaults.deltaPsiCutoff = 0.05
	},
	/* Read groups from opts; config.samplelst is populated only after copyMerge().
	Apply caps to eligible counts rather than raw groups, and enforce them in 
	preAnalysis and at run time. */
	validateSettings(settings, opts) {
		/* A session saved when edgeR was also a method may carry it. The saved settings are laid over these by
		copyMerge(config, opts), so the method is set in them too: it limits the number of confounders. */
		settings.method = 'leafcutter'
		if (opts.settings?.volcano?.method) opts.settings.volcano.method = 'leafcutter'

		const groups = opts.samplelst?.groups || []

		/* Leafcutter’s -i/-g thresholds are absolute sample counts, so their effective stringency decreases 
	as cohort size grows. Scale the defaults as a floor plus a fraction of N to keep filtering comparable 
	across cohort sizes. These are defaults only: opts.overrides takes precedence, followed by saved settings 
	via copyMerge(config, opts) */
		/* The Run button in groups.js scales from the eligible pre-analysis counts
	instead and passes the result in settings, which copyMerge lays over these values. */
		const sampleNum = countGroupSamples(groups)
		if (sampleNum > 0) {
			const scaled = scaleDsFilters(sampleNum)
			if (opts.overrides?.minSamplesPerIntron == undefined) settings.minSamplesPerIntron = scaled.minSamplesPerIntron
			if (opts.overrides?.minSamplesPerGroup == undefined) settings.minSamplesPerGroup = scaled.minSamplesPerGroup
		}
	},
	getControlInputs: () => [
		{
			label: 'Method',
			type: 'radio',
			chartType: 'volcano',
			settingsKey: 'method',
			title: 'leafcutter is a Dirichlet-multinomial test of each intron cluster.',
			options: getSpliceMethodOptions()
		},
		{
			label: 'Minimum counts per cluster',
			type: 'number',
			chartType: 'volcano',
			settingsKey: 'minCountsPerCluster',
			title: "Threshold on each sample's total read count in the cluster",
			min: 0,
			max: 10000
		},
		{
			/* leafcutter's -i: an intron must be seen in at least this many samples. Defaulted by
			validateDSSettings to a fraction of cohort size rather than a fixed count, because a
			fixed one silently loosens as N grows -- 5 samples is a third of a 15-sample run and
			0.2% of a 2,500-sample one. Editable here so a user can override that default. */
			label: 'Minimum samples per intron',
			type: 'number',
			chartType: 'volcano',
			settingsKey: 'minSamplesPerIntron',
			title:
				'An intron must be observed in at least this many samples to be kept. Defaults to 2% of the cohort, floor 5.',
			min: 1,
			max: 10000
		},
		{
			// leafcutter's -g: the same floor, applied within each of the two groups
			label: 'Minimum samples per group',
			type: 'number',
			chartType: 'volcano',
			settingsKey: 'minSamplesPerGroup',
			title:
				'A cluster must have sufficient coverage in at least this many samples in EACH group. Defaults to 1% of the cohort, floor 4.',
			min: 1,
			max: 10000
		},
		{
			/* The cutoff that actually matters for this term type. At large cohorts the p-value
			stops discriminating -- at ~1000 per group most "significant" clusters shift under a
			percentage point of PSI -- so the effect size is the filter, not the p. The unit is
			named in the title because 0.05 here is 5 percentage points, not a p-value. */
			label: 'Minimum |ΔPSI|',
			type: 'number',
			chartType: 'volcano',
			settingsKey: 'deltaPsiCutoff',
			title: 'Clusters must shift at least this much in PSI to count as significant. 0.05 = 5 percentage points.',
			min: 0,
			max: 1,
			step: 0.01
		}
	],
	/* splicing plots and thresholds on delta-PSI, and supplies its own |dPSI| control */
	leavesOutControls: ['foldChangeCutoff'],

	getRowActions: (d, ctx) => [
		{ label: 'Genome browser', onClick: async () => ctx.interactions.launchSpliceGenomeBrowser(d) }
	],

	getProvenance(s) {
		const parts: string[] = []
		// an exported file names the test, so that it is not taken for the result of another method
		parts.push('method: leafcutter')
		// the cluster filters decide what was TESTED, so two exports are not comparable without them
		parts.push(`min samples per intron: ${s.minSamplesPerIntron}; min samples per group: ${s.minSamplesPerGroup}`)
		parts.push(`min counts per cluster: ${s.minCountsPerCluster}`)
		return parts
	},

	preAnalysis: {
		getMethodOptions: () => getSpliceMethodOptions(),
		/* the splicing filters scale with the samples that will actually be tested, which only the
		pre-analysis counts know: the raw groups include samples absent from the splicing h5 */
		getLaunchSettings: numSamples => scaleDsFilters(numSamples)
	}
}
