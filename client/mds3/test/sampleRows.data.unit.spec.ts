import tape from 'tape'
import { gmmode } from '#shared/common.js'
import { skewerLstMaxSize } from '#shared/mds3tk.js'
import { getSampleValues, buildSampleRows, getRowAlerts } from '../sampleRows.data'

/*
test sections:

getSampleValues() - request
getSampleValues() - hidden values of format fields
getSampleValues() - no request when all data types are hidden
getSampleValues() - not signed in
buildSampleRows() - rows, items and positions
buildSampleRows() - row order at the same position
buildSampleRows() - overlapping bars are in lanes
buildSampleRows() - filters of the legend
buildSampleRows() - skewer data at the max size
buildSampleRows() - annotation on the isoform in view
buildSampleRows() - out of cds in protein mode
getRowAlerts()
*/

tape('\n', test => {
	test.comment('-***- mds3/sampleRows.data unit -***-')
	test.end()
})

tape('getSampleValues() - request', async test => {
	const { tk, requests } = getTk({
		samples: {
			1: { sample: '1', _ref_: { label: 'S1' }, sampleRows: { values: [snv(10)] } },
			2: { sample: '2', _ref_: { label: 'S2' } }
		},
		alerts: ['incomplete']
	})
	tk.cnv = { cnvMaxLength: 1000, cnvGainCutoff: 0.1, cnvLossCutoff: 0 }
	tk.filterObj = { type: 'tvslst' }

	const result = await getSampleValues(tk, getBlock())
	test.deepEqual(
		result,
		{
			samples: [{ sampleId: '1', sampleName: 'S1', values: [snv(10)] }],
			alerts: ['incomplete'],
			assays: [],
			uncountedSamples: []
		},
		'returns samples with values, by name, and the alerts'
	)
	const { terms, filter } = requests[0]
	test.equal(filter, tk.filterObj, 'sends the filter of the track')
	test.deepEqual(
		terms[0].term.genes.map(g => [g.kind, g.chr, g.start, g.stop]),
		[['coord', 'chr1', 0, 100]],
		'queries the view range by coordinate'
	)
	test.deepEqual(
		terms[0].q,
		{ type: 'values', forTrack: true, dtLst: [1, 5, 2, 4, 6], cnvMaxLength: 1000, cnvGainCutoff: 0.1 },
		'q has all data types of the dataset, and the cnv cutoffs that are not 0'
	)

	const assays = [{ kind: 'dt', dt: 1, samples: [1, 2] }]
	const divided = getTk({ samples: {}, assays })
	divided.tk.sampleDivideBy = { kind: 'term', tw: {} }
	test.deepEqual((await getSampleValues(divided.tk, getBlock())).assays, assays, 'returns the assayed samples')
	test.ok(divided.requests[0].terms[0].q.addAssayedSamples, 'which are requested when the samples are divided')

	tk.hiddenMclassDt.add(4)
	tk.legend.mclass.hiddenvalues.add('SV')
	await getSampleValues(tk, getBlock())
	test.deepEqual(requests[1].terms[0].q.dtLst, [1, 2, 6], 'does not query hidden data types')
	test.end()
})

tape('getSampleValues() - hidden values of format fields', async test => {
	const { tk, requests } = getTk({ samples: {} })
	tk.mds.termdbConfig.queries.snvindel.skewerRim = { type: 'format', formatKey: 'origin', rim1value: 'germline' }
	tk.legend.formatFilter = { DP: { hiddenvalues: new Set() } }
	await getSampleValues(tk, getBlock())
	test.notOk('formatFilter' in requests[0].terms[0].q, 'q has no formatFilter when nothing is hidden')

	tk.legend.formatFilter.DP.hiddenvalues.add('low')
	tk.legend.skewerRim = { hiddenvaluelst: ['germline'] }
	await getSampleValues(tk, getBlock())
	test.deepEqual(
		requests[1].terms[0].q.formatFilter,
		{ DP: ['low'], origin: ['germline'] },
		'q.formatFilter has the hidden values of format fields and of the rim'
	)
	test.end()
})

tape('getSampleValues() - no request when all data types are hidden', async test => {
	const { tk, requests } = getTk({ samples: {} })
	tk.mds.termdbConfig.queries = { snvindel: {} }
	tk.legend.mclass.hiddenvalues.add(1)
	test.deepEqual(
		await getSampleValues(tk, getBlock()),
		{ samples: [], alerts: [], assays: [], uncountedSamples: [] },
		'returns no samples'
	)
	test.equal(requests.length, 0, 'without a request')
	test.end()
})

tape('getSampleValues() - not signed in', async test => {
	const { tk } = getTk(undefined)
	try {
		await getSampleValues(tk, getBlock())
		test.fail('should throw')
	} catch (e) {
		test.equal(e, 'Sign in to show one row per sample', 'throws a message to show in the track')
	}
	test.end()
})

tape('getRowAlerts()', test => {
	const { tk } = getTk({})
	const get = () => getRowAlerts(['rows'], ['skewer'], tk)
	test.deepEqual(get(), ['rows'], 'has only those of the rows, which do not depend on skewer data')
	tk.legend.bcfInfo = { CLNSIG: { hiddenvalues: new Set() } }
	test.deepEqual(get(), ['rows'], 'also with an info field that has no hidden value')
	tk.legend.bcfInfo.CLNSIG.hiddenvalues.add('x')
	test.deepEqual(get(), ['skewer', 'rows'], 'has those of skewer data when filtering by info field, which uses it')
	test.end()
})

tape('buildSampleRows() - rows, items and positions', test => {
	const { tk } = getTk({})
	const samples = [
		{ sampleId: 'late', sampleName: 'late', values: [snv(50)] },
		{ sampleId: 'mixed', sampleName: 'mixed', values: [snv(40), fusion(30), cnv(20, 60), cnv(20, 60)] },
		{ sampleId: 'outside', sampleName: 'outside', values: [snv(150)] }
	]
	// has what is not in the values of a sample
	const skewer = [{ ...snv(40), ref: 'A', alt: 'T', occurrence: 3 }, snv(50), snv(150), fusion(30)]
	const { rows, ssmIds, dts, sampleCount } = buildSampleRows(samples, skewer, tk, getBlock())

	test.deepEqual(
		rows.map(r => r.sampleName),
		['mixed', 'late'],
		'one row per sample with items in view range, ordered by the leftmost item'
	)
	test.deepEqual(
		rows[0].items.map(i => i.shape),
		['bar', 'circle', 'cross'],
		'a row has all data types in the order to draw, and a repeated segment once'
	)
	const [bar, , cross] = rows[0].items as any[]
	test.deepEqual([bar.x1, bar.x2, cross.x], [20, 60, 40], 'items have on-screen positions')
	test.deepEqual([cross.m.ref, cross.m.alt], ['A', 'T'], 'a variant has ref and alt from skewer data')
	test.notOk('occurrence' in cross.m, 'and not the number of samples with the variant')
	test.equal(ssmIds.size, 5, 'counts all variants, with the one outside of the view range')
	test.deepEqual([...dts].sort(), [1, 2, 4], 'and their data types')
	test.equal(sampleCount, 3, 'and the samples with these')

	const reversed = buildSampleRows(samples, skewer, tk, getBlock({ reverse: true })).rows.find(
		r => r.sampleName == 'mixed'
	)!
	const b = reversed.items[0] as any
	test.deepEqual([b.x1, b.x2], [40, 80], 'x1<x2 when the block is reversed')
	test.end()
})

tape('buildSampleRows() - row order at the same position', test => {
	const { tk } = getTk({})
	const loss = { ...cnv(-30, 90), class: 'CNV_loss', value: -1 }
	const samples = [
		{ sampleId: 'loss', sampleName: 'loss', values: [loss] },
		{ sampleId: 'low', sampleName: 'low', values: [{ ...cnv(-10, 90), value: 0.5 }] },
		{ sampleId: 'b', sampleName: 'b', values: [cnv(-5, 90)] },
		{ sampleId: 'a', sampleName: 'a', values: [cnv(0, 90)] }
	]
	test.deepEqual(
		buildSampleRows(samples, [], tk, getBlock()).rows.map(r => r.sampleName),
		['a', 'b', 'low', 'loss'],
		'by class, from high to low value, then by name, for cnv that start at or before the view range'
	)
	test.end()
})

tape('buildSampleRows() - overlapping bars are in lanes', test => {
	const { tk } = getTk({})
	const values = [cnv(10, 40), cnv(20, 50), cnv(60, 70)]
	const [row] = buildSampleRows([{ sampleId: 's', sampleName: 's', values }], [], tk, getBlock()).rows
	test.deepEqual(
		row.items.map((i: any) => i.lane),
		[0, 1, 0],
		'only an overlapping bar is in another lane'
	)
	test.equal(row.laneCount, 2, 'laneCount=2')
	const [noBar] = buildSampleRows(
		[{ sampleId: 's', sampleName: 's', values: [snv(10)] }],
		[snv(10)],
		tk,
		getBlock()
	).rows
	test.equal(noBar.laneCount, 1, 'laneCount=1 without bars')
	test.end()
})

tape('buildSampleRows() - filters of the legend', test => {
	const values = [snv(10), snv(20), snv(30), cnv(40, 50)]
	const getStarts = (tk, skewer = [snv(10), snv(20), snv(30)]) =>
		buildSampleRows([{ sampleId: 's', sampleName: 's', values }], skewer, tk, getBlock()).rows.flatMap(r =>
			r.items.map((i: any) => i.x ?? i.x1)
		)

	test.deepEqual(getStarts(getTk({}).tk), [40, 10, 20, 30], 'no filter: shows all')
	{
		const { tk } = getTk({})
		tk.legend.mclass.hiddenvalues.add('CNV_amp')
		test.deepEqual(getStarts(tk), [10, 20, 30], 'hides cnv by mclass')
	}
	{
		const { tk } = getTk({})
		tk.hiddenMclassDt.add(4)
		test.deepEqual(getStarts(tk), [10, 20, 30], 'hides by dt')
	}
	test.deepEqual(
		getStarts(getTk({}).tk, [snv(10), snv(30)]),
		[40, 10, 30],
		'hides snvindel that the server left out of skewer data'
	)
	test.end()
})

tape('buildSampleRows() - skewer data at the max size', test => {
	// snv(10) and snv(20) are missing in skewer[], for the filters or for the limit
	const skewer = Array.from({ length: skewerLstMaxSize }, (_, i) => snv(30 + i))
	const samples = [{ sampleId: 's', sampleName: 's', values: [snv(10), snv(20, { class: 'N' }), snv(30)] }]
	const getX = tk => buildSampleRows(samples, skewer, tk, getBlock()).rows[0].items.map((i: any) => i.x)

	const { tk } = getTk({})
	test.deepEqual(getX(tk), [10, 20, 30], 'shows variants that are missing in skewer data')
	tk.legend.mclass.hiddenvalues.add('N')
	test.deepEqual(getX(tk), [10, 30], 'hides these by their own mclass')
	tk.legend.bcfInfo = { CLNSIG: { hiddenvalues: new Set() } }
	test.deepEqual(getX(tk), [10, 30], 'an info field without hidden values does not filter')
	tk.legend.bcfInfo.CLNSIG.hiddenvalues.add('x')
	test.deepEqual(getX(tk), [30], 'hides all of these when filtering by info field, which is not known')
	test.end()
})

tape('buildSampleRows() - annotation on the isoform in view', test => {
	const { tk } = getTk({})
	const values = [snv(10, { class: 'M', mname: 'R273H', isoform: 'default' })]
	const skewer = [snv(10, { class: 'S', mname: 'R141H', isoform: 'inView' })]
	const getItem = () =>
		buildSampleRows([{ sampleId: 's', sampleName: 's', values }], skewer, tk, getBlock()).rows[0]?.items[0].m
	const m = getItem()
	test.deepEqual([m.class, m.mname, m.isoform], ['S', 'R141H', 'inView'], 'is that of skewer data')
	tk.legend.mclass.hiddenvalues.add('M')
	test.ok(getItem(), 'and is not hidden by the class on another isoform')
	test.end()
})

tape('buildSampleRows() - out of cds in protein mode', test => {
	const { tk } = getTk({})
	const block: any = getBlock()
	block.gmmode = gmmode.protein
	block.usegm = { codingstart: 20, codingstop: 80 }
	const { rows, ssmIds } = buildSampleRows(
		[{ sampleId: 's', sampleName: 's', values: [snv(10), snv(30)] }],
		[snv(10), snv(30)],
		tk,
		block
	)
	test.deepEqual(
		rows[0].items.map((i: any) => i.x),
		[30],
		'does not show a variant out of cds'
	)
	test.equal(ssmIds.size, 2, 'and still counts it')
	test.end()
})

/**************** helpers ****************/

function snv(pos: number, more = {}) {
	return { dt: 1, class: 'M', mname: 'm' + pos, chr: 'chr1', pos, ssm_id: `snv${pos}`, ...more }
}
function fusion(pos: number) {
	return { dt: 2, class: 'Fuserna', mname: 'f', chr: 'chr1', pos, ssm_id: `fusion${pos}`, pairlst: [{ a: {}, b: {} }] }
}
function cnv(start: number, stop: number) {
	return { dt: 4, class: 'CNV_amp', value: 1, chr: 'chr1', start, stop, ssm_id: `cnv${start}_${stop}` }
}

/* view range is chr1:0-100 at 1 pixel per bp */
function getBlock({ reverse = false } = {}) {
	return {
		width: 100,
		regionspace: 0,
		subpanels: [],
		gmmode: gmmode.genomic,
		tkarg_rglst: () => [{ chr: 'chr1', start: 0, stop: 100, width: 100, reverse }],
		seekcoord: (_, pos: number) => [{ x: reverse ? 100 - pos : pos }]
	}
}

/* response: what the fake request returns */
function getTk(response) {
	const requests: any[] = []
	const tk: any = {
		subpanels: [],
		hiddenMclassDt: new Set(),
		legend: { mclass: { hiddenvalues: new Set() } },
		mds: {
			termdbConfig: { queries: { snvindel: {}, svfusion: {}, cnv: {}, itd: {} } },
			termdb: {
				vocabApi: {
					getAnnotatedSampleData: async opts => {
						requests.push(opts)
						if (!response) return
						return {
							samples: response.samples,
							refs: { byTermId: { sampleRows: { alerts: response.alerts, assays: response.assays } } }
						}
					}
				}
			}
		}
	}
	return { tk, requests }
}
