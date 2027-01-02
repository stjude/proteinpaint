import tape from 'tape'
import { prepData } from '../cnv'
import { mayInitCnv } from '../makeTk'

/***
test sections:

prepData()
prepData() - row order of samples
mayInitCnv()
*/

tape('\n', test => {
	test.comment('-***- mds3/cnv unit-***-')
	test.end()
})

tape('mayInitCnv()', test => {
	{
		const tk: any = {
			hiddenMclassDt: new Set(),
			mds: {},
			custom_variants: [{ dt: 1 }]
		}
		mayInitCnv(tk)
		test.false(tk.cnv, 'tk.cnv{} is not set')
	}
	{
		const tk: any = {
			hiddenMclassDt: new Set(),
			mds: { termdbConfig: { queries: { cnv: {} } } },
			glider: { append: () => {} }
		}
		mayInitCnv(tk)
		test.true(tk.cnv, 'tk.cnv{} is set from native ds')
	}
	{
		const tk: any = {
			hiddenMclassDt: new Set(),
			mds: { termdbConfig: { queries: { cnv: {} } } },
			hardcodeCnvOnly: true,
			glider: { append: () => {} }
		}
		mayInitCnv(tk)
		test.true(tk.cnv, 'tk.cnv{} is set')
	}
	{
		const tk: any = {
			hiddenMclassDt: new Set(),
			mds: { has_cnv: true },
			custom_variants: [{ dt: 4, class: 's' }],
			glider: { append: () => {} }
		}
		mayInitCnv(tk)
		test.true(tk.cnv, 'tk.cnv{} is set from custom cnv data')
		test.false(tk.cnv.cnvGainCutoff, 'tk.cnv.cnvGainCutoff is not set for custom non-numeric cnv')
	}
	{
		const tk: any = {
			hiddenMclassDt: new Set(),
			mds: { has_cnv: true },
			custom_variants: [{ dt: 4, class: 's', value: 1 }],
			glider: { append: () => {} }
		}
		mayInitCnv(tk)
		test.true(tk.cnv, 'tk.cnv{} is set from custom cnv data')
		test.equal(tk.cnv.cnvGainCutoff, 0, 'tk.cnv.cnvGainCutoff=0 for custom numeric cnv')
	}
	{
		const tk: any = {
			hiddenMclassDt: new Set(),
			mds: { has_cnv: true, has_itd: true },
			custom_variants: [{ dt: 4, class: 's', value: 1 }, { dt: 6 }],
			glider: { append: () => {} }
		}
		mayInitCnv(tk)
		test.true(tk.cnv, 'tk.cnv{} is set from custom cnv & itd data')
	}
	{
		const tk: any = {
			hiddenMclassDt: new Set(),
			mds: { has_itd: true },
			glider: { append: () => {} }
		}
		mayInitCnv(tk)
		test.true(tk.cnv, 'tk.cnv{} is set from custom itd')
	}
	test.end()
})

tape('prepData()', test => {
	{
		const [samples, cnvLst, absoluteMax] = prepData({ cnv: { cnvs: cnvNumeric } }, mockTk, mockBlock)
		test.deepEqual(cnvLst, cnvNumericProcessed, 'get expected processed cnv data')
		test.equal(samples, undefined, 'no sample')
		test.equal(absoluteMax, 1, 'absoluteMax=1')
	}
	{
		const [samples, cnvLst, absoluteMax] = prepData({ cnv: { cnvs: cnvSample } }, mockTk, mockBlock)
		test.deepEqual(cnvLst, cnvSampleProcessed, 'get expected processed cnv data')
		test.equal((samples as any[]).length, 1, 'returned 1 sample') // avoid tsc err

		test.equal(absoluteMax, 1, 'absoluteMax=1')
	}
	{
		const [samples, cnvLst, absoluteMax] = prepData({ cnv: { cnvs: cnvCategory } }, mockTk, mockBlock)
		test.deepEqual(cnvLst, cnvCategoryProcessed, 'get expected processed cnv data')
		test.equal(samples, undefined, 'no sample')
		test.equal(absoluteMax, 0, 'absoluteMax=0')
	}

	test.end()
})

tape('prepData() - row order of samples', test => {
	const cnv = (sample_id, start, value) => ({
		chr: 'chr1',
		start,
		stop: 90,
		value,
		class: value > 0 ? 'CNV_amp' : 'CNV_loss',
		samples: [{ sample_id }]
	})
	const cnvs = [
		cnv('inView', 20, 1),
		cnv('loss', -30, -1),
		cnv('low', -20, 0.5),
		cnv('b', -5, 1),
		cnv('a', 0, 1),
		cnv('strongLoss', -10, -2)
	]
	const block = { seekcoord: (_, pos) => [{ x: pos }] }
	const [samples] = prepData({ cnv: { cnvs } }, mockTk, block)
	test.deepEqual(
		(samples as any[]).map(s => [s.sample_id, s.y]),
		[
			['a', 0],
			['b', 1],
			['low', 2],
			['loss', 3],
			['strongLoss', 4],
			['inView', 5]
		],
		'by start, and by class, from high to low value, then by name, for cnv that start at or before the view range'
	)
	test.end()
})

const mockTk = {
	hiddenMclassDt: new Set(),
	cnv: {
		absoluteValueRenderMax: 1
	}
}
const mockBlock = {
	seekcoord: () => {
		return [{ x: 1 }]
	}
}

function helpProcessCnv(lst) {
	const out: any = structuredClone(lst)
	for (let i = 0; i < out.length; i++) {
		out[i].x1 = out[i].x2 = 1
		out[i].y = i
	}
	return out
}

// cnv data by numeric values
const cnvNumeric = [
	{ chr: 'chr1', start: 100, stop: 200, value: 1, class: 'CNV_amp' },
	{ chr: 'chr1', start: 200, stop: 300, value: -1, class: 'CNV_loss' },
	{ chr: 'chr1', start: 300, stop: 400, value: -1, class: 'CNV_loss' }
]
const cnvNumericProcessed = helpProcessCnv(cnvNumeric)

// cnv with sample
const cnvSample = [
	{ chr: 'chr1', start: 100, stop: 201, value: 1, class: 'CNV_amp', samples: [{ sample_id: '1' }] },
	{ chr: 'chr1', start: 200, stop: 301, value: -1, class: 'CNV_loss', samples: [{ sample_id: '1' }] },
	{ chr: 'chr1', start: 300, stop: 400, value: -1, class: 'CNV_loss', samples: [{ sample_id: '1' }] }
]
const cnvSampleProcessed = helpProcessCnv(cnvSample)
for (const c of cnvSampleProcessed) delete c.y // FIXME why .y is missing

// cnv data not using numeric values but by class (category)
const cnvCategory = [
	{ chr: 'chr1', start: 100, stop: 200, class: 'CNV_amp' },
	{ chr: 'chr1', start: 200, stop: 300, class: 'CNV_loss' },
	{ chr: 'chr1', start: 300, stop: 400, class: 'CNV_loss' }
]
const cnvCategoryProcessed = helpProcessCnv(cnvCategory)
