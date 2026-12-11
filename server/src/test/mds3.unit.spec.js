import tape from 'tape'
import { load_driver, mayUpdatePairlst, finalize_result, getSampleNameFilter } from '../mds3.load.js'
import { dtsv, dtfusionrna, dtsnvindel, mclasscnvgain } from '#shared/common.js'

/* test sections

load_driver()
mayUpdatePairlst()
finalize_result()
getSampleNameFilter()
*/

tape('\n', function (test) {
	test.comment('-***- mds3 unit tests -***-')
	test.end()
})

tape('load_driver()', async function (test) {
	// t.throws() cannot handle async function
	try {
		await load_driver({}, {})
	} catch (e) {
		test.equal(e, 'do not know what client wants', 'should throw')
	}

	const q = { forTrack: 1, skewer: 1, rglst: [{ chr: '1', start: 1, stop: 10 }] }

	// allows cnv to coshow with skewer data
	{
		// should return both skewer and cnv
		const r = await load_driver(q, ds)
		test.equal(r.skewer.length, 1, 'r.skewer.length=1')
		test.equal(r.cnv.cnvs.length, 1, 'r.cnv.length=1')
	}

	test.end()
})

tape('mayUpdatePairlst()', test => {
	const self = { chr: 'chr14', pos: 104779348, strand: '-', name: 'AKT1' }
	const tp53 = (pos, strand = '-') => ({ chr: 'chr17', pos, strand, name: 'TP53' })
	// event with the queried gene AKT1 on the b side, so the partner TP53 is on the a side
	const makeM = (samples, overrides = {}) =>
		Object.assign(
			{
				dt: dtsv,
				pairlstIdx: 1,
				pairlst: samples[0]._pairlst, // as the getter does: the event's pairlst is that of its first sample
				samples
			},
			overrides
		)
	const makeSample = (id, partner) => ({ sample_id: id, _pairlst: [{ a: partner, b: self }] })

	{
		const m = makeM([makeSample(1, tp53(7674289)), makeSample(2, tp53(7674289))])
		mayUpdatePairlst(m)
		test.equal(m.pairlst[0].a.pos, 7674289, 'single partner breakpoint: pairlst is left as is')
		test.notOk(m.pairlst[0].a.breakpoints, 'single partner breakpoint: no breakpoints[]')
	}

	{
		const withImage = (id, partner, eventImage) => Object.assign(makeSample(id, partner), { eventImage })
		const single = makeM([makeSample(1, tp53(7674289)), withImage(2, tp53(7674289), 'img1')], { eventImage: 'img1' })
		mayUpdatePairlst(single)
		test.equal(single.eventImage, 'img1', 'single partner breakpoint: m.eventImage is kept')

		const m = makeM(
			[
				makeSample(1, tp53(7674289)), // first sample of a breakpoint lacks the prefix
				withImage(2, tp53(7674289), 'img1'),
				withImage(3, tp53(7674915), 'img2'),
				withImage(4, tp53(7674915), 'img3'), // later prefix of the same breakpoint is not used
				makeSample(5, tp53(7674915)),
				makeSample(6, tp53(1)) // breakpoint without prefix
			],
			{ eventImage: 'img1' }
		)
		mayUpdatePairlst(m)
		test.deepEqual(
			m.pairlst[0].a.breakpoints.map(b => [b.pos, b.eventImage]),
			[
				[7674915, 'img2'],
				[7674289, 'img1'],
				[1, undefined]
			],
			'multiple partner breakpoints: each breakpoint has the prefix of the first of its samples that has one'
		)
		test.notOk('eventImage' in m, 'multiple partner breakpoints: m.eventImage is deleted')
	}

	{
		const samples = [
			makeSample(1, tp53(7674289)),
			makeSample(2, tp53(7674915)),
			makeSample(3, tp53(7674915)),
			makeSample(2, tp53(7674915)), // 2nd event of sample 2, counted again
			makeSample(4, tp53(7674915, '+')), // same pos, other strand: a distinct breakpoint
			makeSample(5, { chr: 'chr17', strand: '-', name: 'TP53' }) // no coordinate, skipped
		]
		const m = makeM(samples)
		mayUpdatePairlst(m)
		const a = m.pairlst[0].a
		test.deepEqual(
			a,
			{
				chr: 'chr17',
				name: 'TP53',
				breakpoints: [
					{ chr: 'chr17', pos: 7674915, strand: '-', samplecount: 3 },
					{ chr: 'chr17', pos: 7674289, strand: '-', samplecount: 1 },
					{ chr: 'chr17', pos: 7674915, strand: '+', samplecount: 1 }
				]
			},
			'multiple partner breakpoints: partner point has breakpoints[] by count, and no pos/strand'
		)
		test.deepEqual(m.pairlst[0].b, self, 'the point on the queried gene is unchanged')
		test.equal(samples[0]._pairlst[0].a.pos, 7674289, 'the first sample keeps its own breakpoint')
	}

	{
		// queried gene on the a side: the partner is b
		const m = {
			dt: dtfusionrna,
			pairlstIdx: 0,
			pairlst: [{ a: self, b: tp53(1) }],
			samples: [
				{ sample_id: 1, _pairlst: [{ a: self, b: tp53(1) }] },
				{ sample_id: 2, _pairlst: [{ a: self, b: tp53(2) }] }
			]
		}
		mayUpdatePairlst(m)
		test.equal(m.pairlst[0].b.breakpoints?.length, 2, 'pairlstIdx=0: breakpoints[] is built on the b side')
		test.deepEqual(m.pairlst[0].a, self, 'pairlstIdx=0: a side is unchanged')
	}

	{
		const samples = [makeSample(1, tp53(1)), makeSample(2, tp53(2))]
		for (const overrides of [
			{ dt: dtsnvindel },
			{ pairlstIdx: undefined },
			{ pairlst: undefined },
			{
				pairlst: [
					{ a: self, b: tp53(1) },
					{ a: tp53(1), b: self }
				]
			},
			{ samples: undefined }
		]) {
			const m = makeM(samples, overrides)
			const before = JSON.stringify(m.pairlst)
			mayUpdatePairlst(m)
			test.equal(JSON.stringify(m.pairlst), before, 'left as is with ' + JSON.stringify(Object.keys(overrides)))
		}
	}

	test.end()
})

tape('finalize_result() bounds cnv density canvas size', async function (test) {
	const q = {
		rglst: [{ chr: '1', start: 0, stop: 1000, width: 100 }],
		cnvDensity: { width: 999999999, barheight: 100 },
		devicePixelRatio: 1
	}
	const bigDs = { queries: { cnv: { densityViewCutoff: 0 } } }
	const result = { cnv: { cnvs: [{ class: mclasscnvgain, start: 10, stop: 20 }] } }

	try {
		await finalize_result(q, bigDs, result)
		test.fail('should have thrown on an oversized cnvDensity.width')
	} catch (e) {
		test.ok(/width out of bound/.test(e), 'rejects an oversized cnvDensity.width before rendering')
	}

	test.end()
})

tape('getSampleNameFilter()', test => {
	const ids = { S1: 11, 22: 0 }
	const ds = { cohort: { termdb: { q: { sampleName2id: name => ids[name] } } } }
	const tvsOf = (name, list) => ({
		type: 'tvs',
		tvs: { term: { name, type: 'samplelst', values: { [name]: { list } } } }
	})

	test.deepEqual(
		getSampleNameFilter({ sampleName: 'S1' }, ds),
		{ type: 'tvslst', in: true, join: '', lst: [tvsOf('S1', [{ sampleId: 11 }])] },
		'should give a filter that lists the sample by its id'
	)
	test.deepEqual(
		getSampleNameFilter({ sampleName: 22 }, ds).lst,
		[tvsOf('22', [{ sampleId: 0 }])],
		'should find a sample whose name is a number in the request, and one of id 0'
	)
	test.deepEqual(
		getSampleNameFilter({ sampleName: 'none' }, ds).lst,
		[tvsOf('none', [])],
		'should list no sample for a name that is not of a sample'
	)

	const filterObj = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id: 'sex' } } }] }
	test.deepEqual(
		getSampleNameFilter({ sampleName: 'S1', filterObj }, ds),
		{ type: 'tvslst', in: true, join: 'and', lst: [filterObj, tvsOf('S1', [{ sampleId: 11 }])] },
		'should join it with the filter of the request, so that the sample must pass both'
	)
	test.deepEqual(
		getSampleNameFilter({ sampleName: 'S1', filterObj: { type: 'tvslst', in: true, join: '', lst: [] } }, ds).lst,
		[tvsOf('S1', [{ sampleId: 11 }])],
		'should not join it with an empty filter'
	)

	for (const sampleName of ['', null, {}, ['S1']])
		test.throws(
			() => getSampleNameFilter({ sampleName }, ds),
			/sampleName must be a non-empty string/,
			`should reject sampleName=${JSON.stringify(sampleName)}`
		)
	test.throws(
		() => getSampleNameFilter({ sampleName: 'S1' }, { cohort: { termdb: { q: {} } } }),
		/not supported/,
		'should reject a sample name on a dataset that cannot find a sample by its name'
	)
	test.throws(
		() => getSampleNameFilter({ sampleName: 'S1', filterObj: {} }, ds),
		/filterObj.lst/,
		'should reject a filter that is not valid'
	)
	test.end()
})

///////////////////// constants

const ds = {
	queries: {
		snvindel: {
			byrange: {
				get: () => {
					return [{ chr: '1', pos: 5 }]
				}
			}
		},
		cnv: {
			get: () => {
				return { cnvs: [{}] }
			}
		}
	}
}
