import tape from 'tape'
import {
	addLRPathwayColumns,
	getMedianLabels,
	lrPathwayColorDomain,
	lrPathwayColumnName,
	assertLRPathwayValuesAllowed,
	loadUnits,
	mayAllowLRPathwayValues,
	pathwayShare,
	isPlotOfSpatialLR
} from '../lrPathwayColumns.ts'

/**
 * Tests
 *  - pathwayShare(): the share of a pathway in what a group sends, receives or both
 *  - addLRPathwayColumns(): the pathway columns of a meta result plot, and the value of a cell
 *  - addLRPathwayColumns(): a meta result plot of the separate set of the spatial samples
 */

tape('\n', test => {
	test.comment('-***- singleCell/lrPathwayColumns specs -***-')
	test.end()
})

tape('pathwayShare()', test => {
	const u = { send: new Map([['MIF', 3]]), receive: new Map([['MIF', 1]]), sendTotal: 4, receiveTotal: 6 }
	test.equal(pathwayShare(u, 'MIF', 'send'), 75, 'should give the share of what the group sends')
	test.equal(pathwayShare(u, 'MIF', 'receive'), (100 * 1) / 6, 'should give the share of what the group receives')
	test.equal(pathwayShare(u, 'MIF', 'both'), 40, 'should give the share of sent plus received')
	test.equal(pathwayShare(u, 'CD99', 'both'), 0, 'should give 0 for a pathway that the group does not have')
	const none = { send: new Map(), receive: new Map(), sendTotal: 0, receiveTotal: 0 }
	test.equal(pathwayShare(none, 'MIF', 'both'), 0, 'should give 0 for a group without signaling')
	test.end()
})

tape('getMedianLabels()', test => {
	const name2coords = new Map([
		['B', { xs: [1, 3, 100], ys: [10, 30, 20] }],
		['T', { xs: [5, 7], ys: [6, 8] }]
	])
	test.deepEqual(
		getMedianLabels(name2coords),
		[
			{ text: 'B', x: 3, y: 20 },
			{ text: 'T', x: 6, y: 7 }
		],
		'should give each name at the median position of its cells'
	)
	test.deepEqual(getMedianLabels(new Map()), [], 'should give no names without cells that have one')
	test.end()
})

tape('addLRPathwayColumns()', async test => {
	const interactions = { MIF_CD74: { pathway: 'MIF' }, CD99_CD99: { pathway: 'CD99' } }
	const results: any = {
		// B sends MIF 3 and CD99 1 to T; the subtype pair is not counted
		S1: {
			groups: [{ name: 'B' }, { name: 'T' }, { name: 'CD4', parent: 'T' }],
			rows: [
				{ source: 'B', target: 'T', interaction: 'MIF_CD74', prob: 3 },
				{ source: 'B', target: 'T', interaction: 'CD99_CD99', prob: 1 },
				{ source: 'B', target: 'CD4', interaction: 'MIF_CD74', prob: 100 }
			],
			interactions
		},
		// T is not analysed in S2
		S2: { groups: [{ name: 'B' }], rows: [], interactions },
		// a summary over the samples is not the result of a sample
		combined: {
			groups: [{ name: 'B' }, { name: 'T' }],
			rows: [{ source: 'B', target: 'T', interaction: 'MIF_CD74', prob: 9, samples: 1, samplesAnalysed: 1 }],
			interactions,
			isSummary: true
		}
	}
	const plot: any = {
		name: 'Meta',
		isMetaResult: true,
		colorColumns: [
			{ name: 'Sample', index: 1 },
			{ name: 'Lineage', index: 2 }
		]
	}
	const ds: any = {
		queries: {
			singleCell: {
				data: { plots: [plot, { name: 'UMAP', colorColumns: [{ name: 'Lineage', index: 2 }] }] },
				LR: {
					getCellGroup: (row: string[]) => (row[2] == 'LQ' ? undefined : row[2]),
					groupLst: [{ name: 'B' }, { name: 'T' }, { name: 'CD4', parent: 'T' }],
					interactions: new Map(Object.entries(interactions)),
					sample2groups: new Map(Object.keys(results).map(s => [s, results[s].groups])),
					getSample: async (s: string) => results[s]
				}
			}
		}
	}
	addLRPathwayColumns(ds)
	test.equal(plot.colorColumns.length, 2 + 2 * 3, 'should add a column per pathway and role to the meta result plot')
	test.equal(
		ds.queries.singleCell.data.plots[1].colorColumns.length,
		1,
		'should not add columns to the plot of a sample'
	)
	const col = (pathway: string, role: any) => plot.colorColumns.find(c => c.name == lrPathwayColumnName(pathway, role))
	const sent = col('MIF', 'send')
	test.deepEqual(sent.lrPathway, { pathway: 'MIF', role: 'send' }, 'should set the pathway and role of a column')
	test.equal(sent.type, 'numeric', 'should add numeric columns')
	await sent.prepare()
	test.equal(sent.getValue(['c1', 'S1', 'B']), '75.00', 'should give a cell the share of its group in its sample')
	test.equal(col('MIF', 'receive').getValue(['c2', 'S1', 'T']), '75.00', 'should count what the group receives')
	test.equal(
		col('MIF', 'receive').getValue(['c1', 'S1', 'B']),
		'0.00',
		'should give 0 for an analysed group without it'
	)
	test.equal(sent.getValue(['c3', 'S2', 'T']), '', 'should give no value when the group is not analysed in the sample')
	test.equal(sent.getValue(['c4', 'S1', 'LQ']), '', 'should give no value for a cell in no group')
	test.equal(sent.getValue(['c5', 'combined', 'B']), '', 'should not read a summary as a sample')

	test.equal(sent.labelOf, undefined, 'should not name the groups on the plot without groupNamesOnPlot')
	const plot2: any = { name: 'Meta2', isMetaResult: true, colorColumns: [{ name: 'Sample', index: 1 }] }
	ds.queries.singleCell.data.plots = [plot2]
	Object.assign(ds.queries.singleCell.LR, { groupNamesOnPlot: true, groups: { B: { label: 'B cells' } } })
	addLRPathwayColumns(ds)
	const named = plot2.colorColumns[1]
	test.equal(named.labelOf(['c1', 'S1', 'B']), 'B cells', 'should name a group by its label with groupNamesOnPlot')
	test.equal(named.labelOf(['c1', 'S1', 'T']), 'T', 'should name a group without a label by its name')
	test.equal(named.labelOf(['c1', 'S1', 'LQ']), undefined, 'should give no name for a cell in no group')
	ds.queries.singleCell.data.plots = [plot]

	delete ds.queries.singleCell.LR.getCellGroup
	const before = plot.colorColumns.length
	addLRPathwayColumns(ds)
	test.equal(plot.colorColumns.length, before, 'should add no columns without getCellGroup()')
	test.end()
})

tape('addLRPathwayColumns(): a meta result plot of the separate set of the spatial samples', test => {
	const interactions = { MIF_CD74: { pathway: 'MIF' } }
	const columns = () => [
		{ name: 'Sample', index: 1 },
		{ name: 'Cell type', index: 2 }
	]
	// of the samples of LR
	const meta: any = { name: 'Meta', isMetaResult: true, colorColumns: columns() }
	// of the spatial samples, and says so; the set has no summary for it
	const noSummary: any = { name: 'Sections', isMetaResult: true, lrSet: 'spatialLR', colorColumns: columns() }
	// of the spatial samples, without saying so; the set has its summary
	const withSummary: any = { name: 'Sections 2', isMetaResult: true, sampleId: 'sections2', colorColumns: columns() }
	const ds: any = {
		queries: {
			singleCell: {
				data: { plots: [meta, noSummary, withSummary] },
				LR: {
					getCellGroup: (row: string[]) => row[2],
					groupLst: [{ name: 'B' }, { name: 'T' }],
					interactions: new Map(Object.entries(interactions)),
					sample2groups: new Map([['S1', [{ name: 'B' }, { name: 'T' }]]]),
					// a pathway that a plot with its columns opens colored by
					defaultPathway: 'MIF',
					getSample: async () => null
				},
				spatialLR: {
					// the sections and one summary; none for the plot "Sections"
					sample2groups: new Map([
						['X1', [{ name: 'Stroma' }]],
						['sections2', [{ name: 'Stroma' }]]
					])
				}
			}
		}
	}
	test.equal(isPlotOfSpatialLR(noSummary, ds), true, 'a plot that names the set should be of it without a summary')
	test.equal(isPlotOfSpatialLR(withSummary, ds), true, 'a plot whose summary the set has should be of it')
	test.equal(isPlotOfSpatialLR(meta, ds), false, 'a plot of the samples of LR should not be of the set')

	addLRPathwayColumns(ds)
	test.equal(meta.colorColumns.length, 2 + 3, 'should add the pathway columns to the meta result of LR')
	test.deepEqual(noSummary.colorColumns, columns(), 'should add no column to a spatial plot without a summary')
	test.deepEqual(withSummary.colorColumns, columns(), 'should add no column to a spatial plot with a summary')
	test.notOk(
		[noSummary, withSummary].some(p => p.colorColumns.some((c: any) => c.lrPathway)),
		'should leave a spatial plot without a column of the default pathway to open colored by'
	)

	// without the separate set, a plot that does not name it is of LR
	delete ds.queries.singleCell.spatialLR
	test.equal(isPlotOfSpatialLR(withSummary, ds), false, 'without the set, a plot that does not name it is of LR')
	test.end()
})

tape('lrPathwayColorDomain()', test => {
	// 100 cells with the pathway (values 1..100) and many without it (0, or no value)
	const samples = [...Array(100).keys()].map(i => ({ category: i + 1 }))
	for (let i = 0; i < 1000; i++) samples.push({ category: i % 2 ? 0 : ('' as any) })
	test.deepEqual(lrPathwayColorDomain(samples), [0, 96], 'should end at the 95th percentile of the values above 0')
	test.deepEqual(
		lrPathwayColorDomain([{ category: 0 }]),
		[0, 1],
		'should give a valid scale when no cell has the pathway'
	)
	test.end()
})

tape('loadUnits()', async test => {
	const interactions = { MIF_CD74: { pathway: 'MIF' } }
	const groups = [{ name: 'B' }, { name: 'T' }]
	const LR: any = {
		sample2groups: new Map([['S1', groups], ['bad', groups], ['S2', groups]]), // prettier-ignore
		getSample: async (sample: string) => {
			if (sample == 'bad') throw new Error('line 2: prob is not a number')
			return { groups, interactions, rows: [{ source: 'B', target: 'T', interaction: 'MIF_CD74', prob: 0.5 }] }
		}
	}
	const warn = console.warn
	const warnings: string[] = []
	console.warn = (m: string) => warnings.push(m)
	try {
		const units = await loadUnits(LR, new Set(['B', 'T']))
		test.deepEqual(
			[...units.keys()].sort(),
			['S1\tB', 'S1\tT', 'S2\tB', 'S2\tT'],
			'should load the samples before and after a sample whose file cannot be parsed'
		)
		test.equal(units.get('S2\tT')!.receiveTotal, 0.5, 'should sum what a group receives')
		test.ok(warnings.length == 1 && warnings[0].includes('bad'), 'should log the sample that is left out')
	} finally {
		console.warn = warn
	}
	test.end()
})

tape('mayAllowLRPathwayValues() and assertLRPathwayValuesAllowed()', async test => {
	const ds: any = { cohort: { termdb: {} }, queries: { singleCell: { LR: {} } } }
	const request = () => ({ query: { __protected__: {} } })
	const allowed = (q: any) => {
		try {
			assertLRPathwayValuesAllowed(q)
			return true
		} catch (_) {
			return false
		}
	}
	const yes = async () => true
	const no = async () => false

	const unchecked = request()
	test.equal(allowed(unchecked.query), false, 'should refuse a request that was not checked')
	test.equal(allowed({}), false, 'should refuse a request without __protected__')
	test.equal(allowed(undefined), false, 'should refuse a missing request')

	const denied = request()
	await mayAllowLRPathwayValues(denied, ds, no)
	test.equal(allowed(denied.query), false, 'should refuse a request that may not read the results of the samples')

	const ok = request()
	await mayAllowLRPathwayValues(ok, ds, yes)
	test.equal(allowed(ok.query), true, 'should allow a request that may read the results of the samples')
	test.equal(
		allowed({ __protected__: ok.query.__protected__ }),
		true,
		'should allow the arguments that pass the __protected__ of that request on'
	)
	test.equal(allowed({ __protected__: {} }), false, 'should not allow another request by an equal __protected__')

	for (const hook of ['canGetSingleSampleData', 'getAdditionalFilter']) {
		const limited = request()
		await mayAllowLRPathwayValues(limited, { ...ds, cohort: { termdb: { [hook]: () => true } } }, yes)
		test.equal(allowed(limited.query), false, `should refuse every request of a dataset with ${hook}()`)
	}
	test.end()
})
