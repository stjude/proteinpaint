import tape from 'tape'
import {
	dmrScanToRows,
	restrictScanPayload,
	summarizeProfile,
	dmrBedjLines,
	emptyScanMessage
} from '#src/utils/dmrScanRows.ts'

/*
test sections:

scan: CpG floor, one p per row, direction split, widths
summarizeProfile: quantiles and moved-fraction of the genome-wide binned profile
dmrBedjLines: the plain text bedj file of the kept DMRs
y follows the requested region statistic, the smoothed FDR by default
restrictScanPayload: a chromosome view keeps the run calls and counts only its own
restrictScanPayload keeps the facts of the whole run, which the client labels as such
emptyScanMessage: names the step that left no row
*/

/** The scan reaches the volcano only through this mapping, so a mistake here is a wrong figure
 * with nothing to flag it: a DMR counted in the caption but missing from the plot, or a gene in the
 * expression test that only clipped a promoter. */

const dmr = (o: Partial<any>) => ({
	chr: 'chr1',
	start: 1000,
	stop: 2000,
	no_cpgs: 10,
	min_smoothed_fdr: 1e-10,
	HMFDR: 1e-300,
	delta_beta_max: 0.3,
	delta_beta_mean: 0.2,
	direction: 'hyper',
	...o
})

const payload = (dmrs: any[], extra: any = {}) =>
	({
		status: 'ok',
		regions: [
			{ chr: 'chr1', start: 0, stop: 20e6, members: [0], n_probes: 1, n_sig_probes: 1, dmrs, elementResolution: false }
		],
		chromosomes: 1,
		totalProbesAnalyzed: 12345,
		...extra
	} as any)

const opts = { chromosomes: ['chr1'] }

tape('\n', t => {
	t.comment('-***- dmrScanRows specs -***-')
	t.end()
})

tape('scan: CpG floor, one p per row, summary counts', t => {
	const p = payload([
		dmr({ start: 0, stop: 500, no_cpgs: 2 }), // below the floor
		dmr({ start: 1000, stop: 2000, genes: ['A', 'B'] }),
		dmr({ start: 10_000_000, stop: 10_005_000 }),
		dmr({
			start: 15_000_000,
			stop: 15_003_000,
			delta_beta_mean: -0.1,
			delta_beta_max: -0.2,
			direction: 'hypo',
			inGeneBody: true,
			bodyGenes: ['LOSS'],
			// NEIGHBOUR only clips the region with its promoter, so it is not a body gene
			genes: ['LOSS', 'NEIGHBOUR']
		})
	])
	const { rows, scan } = dmrScanToRows(p, opts)
	t.equal(scan.called, 4, 'every called DMR is counted')
	t.equal(scan.kept, 3, 'the 2-CpG call is dropped at the default floor of 5')
	t.equal(rows.length, 3, 'and is not a row')
	t.deepEqual([scan.hyper, scan.hypo], [2, 1], 'direction split is over kept DMRs')
	t.equal(rows[0].promoter_id, 'chr1:1000-2000', 'the row key is the coordinate')
	t.equal(rows[0].gene_name, 'A, B', 'genes are joined for the Gene(s) column')
	t.equal(rows[0].delta_beta, 0.2, 'x is the mean delta-beta')
	t.equal(rows[0].fold_change, 0.3, 'fold_change carries the peak delta-beta, same sign')
	t.equal(rows[0].original_p_value, 1e-10, "p is DMRcate's min smoothed FDR by default")
	t.equal(rows[0].adjusted_p_value, 1e-10, 'and is the same under either p-value type')
	t.deepEqual(scan.width, { median: 3000, q1: 1000, q3: 3000 }, 'width quantiles over kept DMRs')
	t.equal(scan.resources, undefined, 'a result computed before cost accounting carries no resources')
	const res = {
		workers: 2,
		threadsPerWorker: 1,
		wallMs: 1,
		peakWorkerMemoryMb: 1,
		peakPoolMemoryMb: 2,
		workerCpuSeconds: 1,
		nodeRssDeltaMb: 0,
		nodeCpuSeconds: 0,
		perChromosome: []
	}
	t.equal(
		dmrScanToRows(payload([], { resources: res }), opts).scan.resources,
		res,
		'and one with them passes them through to the panel'
	)
	t.end()
})

tape('summarizeProfile reports how much of the measured methylome moved', t => {
	/* The number a reader quotes from the profile figure. It exists because a DMR count does not
	answer it: a cohort that drifted a little everywhere produces a huge DMR count, and the
	fraction of bins that actually moved is what separates that from real, concentrated change. */
	const bin = (control: number, caseV: number) => ({ chr: 'chr1', start: 0, n_probes: 10, control, case: caseV })
	// nine bins: deltas -0.2 -0.1 -0.04 -0.01 0 +0.01 +0.04 +0.1 +0.2
	const deltas = [-0.2, -0.1, -0.04, -0.01, 0, 0.01, 0.04, 0.1, 0.2]
	const pf = summarizeProfile({ binBp: 100000, bins: deltas.map(d => bin(0.5, 0.5 + d)) })!
	t.equal(pf.bins, 9, 'every bin is counted, including the ones that did not move')
	t.ok(Math.abs(pf.median) < 1e-9, 'the median is the middle bin, not the mean of the extremes')
	t.ok(Math.abs(pf.q1 + 0.04) < 1e-9 && Math.abs(pf.q3 - 0.04) < 1e-9, 'quartiles bracket the bulk')
	// strictly beyond: the two at exactly 0.1 do not count, the two at 0.2 do
	t.ok(Math.abs(pf.fractionBeyond10 - 2 / 9) < 1e-9, '|delta| > 0.10 is a strict threshold')
	t.ok(Math.abs(pf.fractionBeyond05 - 4 / 9) < 1e-9, 'and so is |delta| > 0.05')
	t.ok(Math.abs(pf.fractionHyper - 4 / 9) < 1e-9, 'a bin at exactly zero is not counted as hyper')
	t.equal(summarizeProfile({ binBp: 100000, bins: [] }), undefined, 'no bins is no summary, not a zero')
	t.end()
})

tape('dmrBedjLines', t => {
	const p: any = {
		regions: [
			{
				chr: 'chr1',
				dmrs: [
					dmr({ start: 2000, stop: 2500, delta_beta_mean: 0.21, no_cpgs: 8, genes: ['AAA'] }),
					// out of order on purpose: bedj.js stops reading a plain text file past the region in view
					dmr({ start: 900, stop: 1000, delta_beta_mean: -0.3, no_cpgs: 6, direction: 'hypo' }),
					// under the floor
					dmr({ start: 3000, stop: 3100, delta_beta_mean: 0.5, no_cpgs: 2 })
				]
			},
			{ chr: 'chr2', dmrs: [dmr({ chr: 'chr2', start: 10, stop: 99, delta_beta_mean: 0.1, no_cpgs: 5 })] }
		]
	}
	const lines = dmrBedjLines(p, 5).trim().split('\n')
	t.equal(lines.length, 3, 'the 2-CpG call is dropped by the floor of 5')
	t.deepEqual(
		lines.filter(l => l.startsWith('chr1\t')).map(l => Number(l.split('\t')[1])),
		[900, 2000],
		'lines are sorted by start, not lexically'
	)
	t.deepEqual(
		JSON.parse(lines[1].split('\t')[3]),
		{ name: 'Δβ +0.210, 8 CpGs, AAA', category: 'hyper', delta_beta: 0.21, no_cpgs: 8 },
		'column 4 is the bedj item: hover label, the category the legend counts, and the two values of the label'
	)
	t.equal(dmrBedjLines({ regions: [] } as any, 5), '', 'a scan with no calls makes an empty file, not a stray newline')
	t.end()
})

tape('y follows the requested region statistic, the smoothed FDR by default', t => {
	const p = payload([dmr({ HMFDR: 0.003, Stouffer: 0.02, Fisher: null, min_smoothed_fdr: 1e-40 })])
	const y = (yAxis?: string) => {
		const { rows, scan } = dmrScanToRows(p, { chromosomes: ['chr1'], yAxis })
		return [rows[0].original_p_value, scan.yAxis]
	}
	t.deepEqual(y(), [1e-40, 'min_smoothed_fdr'], 'default: the smoothed FDR DMRcate calls regions by')
	t.deepEqual(y('HMFDR'), [0.003, 'HMFDR'])
	t.deepEqual(y('Stouffer'), [0.02, 'Stouffer'])
	const fisher = dmrScanToRows(p, { chromosomes: ['chr1'], yAxis: 'Fisher' })
	t.deepEqual(
		[fisher.rows.length, fisher.scan.withoutStatistic, fisher.scan.kept],
		[0, 1, 1],
		'a statistic the run could not compute leaves the DMR off the rows, counted, rather than at p = 1'
	)
	t.notOk(dmrScanToRows(p, { chromosomes: ['chr1'] }).scan.withoutStatistic, 'absent when every DMR has it')
	t.deepEqual(y('no_cpgs'), [1e-40, 'min_smoothed_fdr'], 'anything else from the request gets the default')
	t.equal(
		dmrScanToRows(p, { chromosomes: ['chr1'] }).rows[0].min_smoothed_fdr,
		1e-40,
		'the smoothed FDR rides along for the tooltip'
	)
	t.end()
})

tape('restrictScanPayload: a chromosome view keeps the run calls and counts only its own', t => {
	const run: any = payload([dmr({ chr: 'chr1' }), dmr({ chr: 'chr2', start: 5000, stop: 6000 })], {
		regionMask: { sources: ['Segmental duplications'], overlapFrac: 0.5, dmrsDropped: 3 },
		binMethylation: {
			binBp: 100000,
			bins: [
				{ chr: 'chr1', start: 0, n_probes: 5, control: 0.5, case: 0.6 },
				{ chr: 'chr2', start: 0, n_probes: 5, control: 0.5, case: 0.6 }
			]
		}
	})
	// one window per chromosome, the second with masked DMRs and its own probe count
	run.regions = [
		{ ...run.regions[0], chr: 'chr1', n_probes: 100, dmrs: [run.regions[0].dmrs[0]] },
		{ ...run.regions[0], chr: 'chr2', n_probes: 40, dmrs: [run.regions[0].dmrs[1]], masked: [{}, {}] }
	]
	const view = restrictScanPayload(run, ['chr2'])
	t.deepEqual(
		view.regions.map(r => r.chr),
		['chr2'],
		'only the chosen chromosome'
	)
	t.equal(view.totalProbesAnalyzed, 40, 'CpGs counted on the chosen chromosome')
	t.equal(view.regionMask!.dmrsDropped, 2, 'masked DMRs counted on the chosen chromosome')
	t.deepEqual(
		view.binMethylation!.bins.map(b => b.chr),
		['chr2'],
		'profile bins of the chosen chromosome'
	)
	const { scan } = dmrScanToRows(view, { chromosomes: ['chr2'], runChromosomes: ['chr1', 'chr2'] })
	t.deepEqual(
		[scan.chromosomes, scan.runChromosomes],
		[['chr2'], ['chr1', 'chr2']],
		'the view and the run are both named'
	)
	t.end()
})

tape('restrictScanPayload keeps the facts of the whole run, which the client labels as such', t => {
	const globalMethylation = { controlMeanBeta: 0.5, caseMeanBeta: 0.52, shift: 0.02, valuesCounted: 9 }
	const resources = { workers: 1, wallMs: 60000 }
	const run: any = payload([dmr({ chr: 'chr1' }), dmr({ chr: 'chr2', start: 5000, stop: 6000 })], {
		globalMethylation,
		resources,
		constants: { lambda: 1000, C: 2, fdr_cutoff: 0.05 }
	})
	const view = restrictScanPayload(run, ['chr2'])
	t.deepEqual(view.globalMethylation, globalMethylation, 'global methylation is the run, measured genome-wide')
	t.deepEqual(view.resources, resources, 'the cost is the run')
	t.deepEqual(view.constants, run.constants, 'the constants a region view needs are the run')
	t.end()
})

tape('minDeltaBeta: DMRs under the floor stay in the rows but are not counted or tracked', t => {
	const p = payload([
		dmr({ delta_beta_mean: 0.3, direction: 'hyper' }),
		dmr({ start: 5000, stop: 6000, delta_beta_mean: -0.01, direction: 'hypo', inGeneBody: true, bodyGenes: ['G'] })
	])
	const { rows, scan } = dmrScanToRows(p, { chromosomes: ['chr1'], minDeltaBeta: 0.1 })
	t.equal(rows.length, 2, 'both on the volcano, where its own threshold shows the second as not significant')
	t.deepEqual([scan.kept, scan.shown, scan.minDeltaBeta], [2, 1, 0.1], 'kept by CpGs, shown by |Δβ|')
	t.deepEqual([scan.hyper, scan.hypo], [1, 0], 'counts are over the shown DMRs')
	t.equal(dmrBedjLines(p, 5, 0.1).trim().split('\n').length, 1, 'the browser track holds the shown DMR only')
	const atFloor = dmrScanToRows(payload([dmr({ delta_beta_mean: 0.1 })]), { chromosomes: ['chr1'], minDeltaBeta: 0.1 })
	t.equal(atFloor.scan.shown, 0, 'a DMR exactly at the floor is not counted, as the volcano calls |Δβ| > cutoff')
	const zero = dmrScanToRows(payload([dmr({ delta_beta_mean: 0 }), dmr({ start: 5000, stop: 6000 })]), {
		chromosomes: ['chr1']
	})
	t.equal(zero.scan.shown, 1, 'at no floor too: a Δβ of exactly 0 is not counted, as the volcano calls |Δβ| > 0')
	t.end()
})

tape('a DMR with no Δβ is left out of the rows, counts and track, and counted on its own', t => {
	const p = payload([
		dmr({ delta_beta_mean: 0.3 }),
		dmr({ start: 5000, stop: 6000, delta_beta_mean: null, delta_beta_max: null, direction: 'hypo' })
	])
	const { rows, scan } = dmrScanToRows(p, { chromosomes: ['chr1'] })
	t.equal(rows.length, 1, 'not on the volcano at Δβ 0')
	t.deepEqual([scan.kept, scan.shown, scan.withoutDeltaBeta], [2, 1, 1], 'kept, but not shown, at no floor either')
	t.deepEqual([scan.hyper, scan.hypo], [1, 0], 'and not counted by its fallback direction')
	t.equal(dmrBedjLines(p, 5).trim().split('\n').length, 1, 'nor on the browser track')
	t.end()
})

tape('emptyScanMessage: names the step that left no row', t => {
	const constants = { nsig: 1, fdr_cutoff: 0.05 }
	const none = dmrScanToRows(payload([], { constants, totalProbesAnalyzed: 16374220 }), opts).scan
	t.equal(none.sigCpgs, 1, 'the significant CpG count is carried into the summary')
	const msg = emptyScanMessage(none, 260, 14)
	t.ok(msg.startsWith('The scan called no DMRs.'), 'nothing called is not blamed on the CpG floor')
	t.ok(msg.includes('1 of 16,374,220 CpGs passed the per-CpG FDR cutoff of 0.05'), 'gives the significant CpGs')
	t.ok(msg.includes('260 vs 14 samples'), 'gives the group sizes')

	const view = dmrScanToRows(payload([]), { chromosomes: ['chr1'], runChromosomes: ['chr1', 'chr2'] }).scan
	const viewMsg = emptyScanMessage(view, 5, 5)
	t.ok(viewMsg.startsWith('The scan called no DMRs on chr1.'), 'a chromosome view names its chromosome')
	t.notOk(viewMsg.includes('passed the per-CpG FDR'), 'no CpG count when the run reported no constants')
	const viewOfRun = dmrScanToRows(payload([], { constants, totalProbesAnalyzed: 1000 }), {
		chromosomes: ['chr1'],
		runChromosomes: ['chr1', 'chr2']
	}).scan
	t.notOk(
		emptyScanMessage(viewOfRun, 5, 5).includes('passed the per-CpG FDR'),
		"no whole-run CpG count over a chromosome's CpGs"
	)

	const regionMask = { sources: ['blacklist'], overlapFrac: 0.5, dmrsDropped: 2 }
	const masked = dmrScanToRows(payload([], { constants, regionMask }), opts).scan
	t.equal(
		emptyScanMessage(masked, 5, 5),
		'The scan called 2 DMRs, but the region masks (blacklist) excluded all of them.',
		'all called DMRs masked is not reported as none called'
	)

	const small = dmrScanToRows(payload([dmr({ no_cpgs: 2 })]), { ...opts, minCpgs: 3 }).scan
	t.equal(
		emptyScanMessage(small, 5, 5),
		'The scan called 1 DMR, but none has the minimum of 3 CpGs. Lower "Min CpGs per DMR" to see it.',
		'called but under the floor'
	)

	const noDelta = dmrScanToRows(payload([dmr({ delta_beta_mean: null })]), opts).scan
	t.ok(emptyScanMessage(noDelta, 5, 5).includes('has a measurable Δβ'), 'kept but no Δβ')

	const mixed = { ...noDelta, kept: 5, withoutDeltaBeta: 2, withoutStatistic: 3 }
	t.equal(
		emptyScanMessage(mixed, 5, 5),
		`Of the 5 DMRs meeting the CpG floor, 2 have no measurable Δβ and the other 3 have no ${mixed.yAxis} value. Choose another Y axis to see those 3.`,
		'some without Δβ and the rest without the statistic are counted apart'
	)
	t.end()
})
