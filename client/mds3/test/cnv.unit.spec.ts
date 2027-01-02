import tape from 'tape'
import { select } from 'd3-selection'
import { prepData, may_render_cnv } from '../cnv'
import { Menu } from '#dom'
import { renderSampleRows } from '../sampleRows'
import { maxSvgItems } from '../sampleRows.shapes'
import { mayInitCnv } from '../makeTk'

/***
test sections:

prepData()
prepData() - row order of samples
may_render_cnv() - svg and image
may_render_cnv() - hover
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

tape('may_render_cnv() - svg and image', test => {
	const holder: any = select(document.body).append('div')
	const g = holder.append('svg').attr('width', 100).attr('height', 400).append('g')
	const tk: any = {
		cnv: { g, absoluteValueRenderMax: 5, gainColor: 'red', lossColor: 'blue' },
		subtk2height: { skewer: 0, cnv: 0 }
	}
	const block = { width: 100, seekcoord: (_, pos) => [{ x: pos }] }
	const getData = (count: number) => ({
		cnv: {
			cnvs: Array.from({ length: count }, (_, i) => ({
				dt: 4,
				chr: 'chr1',
				start: -10,
				stop: 50,
				value: 1,
				class: 'CNV_amp',
				ssm_id: 'cnv' + i,
				samples: [{ sample_id: 's' + i }]
			}))
		}
	})
	const count = () => [
		g.selectAll('[data-testid="sjpp-mds3tk-cnv-segment-CNV_amp"]').size(),
		g.selectAll('[data-testid="sjpp-mds3tk-cnv-image"]').size()
	]

	may_render_cnv(getData(maxSvgItems), tk, block)
	test.deepEqual(count(), [maxSvgItems, 0], 'one element per segment for the max number of segments')
	test.notOk(tk.cnv.isImage, 'isImage is not set')

	may_render_cnv(getData(maxSvgItems + 1), tk, block)
	test.deepEqual(count(), [0, 1], 'one image for more segments')
	test.ok(tk.cnv.isImage, 'isImage is set')
	test.equal(tk.cnv.cnvLst.length, maxSvgItems + 1, 'all segments are available to list')
	const image = g.select('image')
	test.equal(Number(image.attr('width')), 100, 'image is as wide as the block')
	test.ok(Math.abs(Number(image.attr('height')) - 400) < 0.01, 'image has the max height of the subtrack')
	test.equal(tk.subtk2height.cnv, Number(image.attr('height')), 'subtrack height is that of the image')

	may_render_cnv(getData(2), tk, block)
	test.deepEqual(count(), [2, 0], 'the image is replaced by segments')
	test.notOk(tk.cnv.isImage, 'isImage is unset')

	may_render_cnv({}, tk, block)
	test.deepEqual(count(), [0, 0], 'nothing is shown without cnv data')
	test.equal(tk.subtk2height.cnv, 0, 'subtrack has no height')

	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('may_render_cnv() - hover', test => {
	const holder: any = select(document.body).append('div')
	const svg = holder.append('svg').attr('width', 300).attr('height', 200)
	const glider = svg.append('g').attr('transform', 'translate(150,0)')
	const tk: any = {
		glider,
		gleft: svg.append('g').attr('transform', 'translate(140,0)'),
		gright: svg.append('g').attr('transform', 'translate(260,0)'),
		cnv: { g: glider.append('g'), absoluteValueRenderMax: 5, gainColor: 'red', lossColor: 'blue' },
		skewer: { g: glider.append('g'), viewModes: [{ type: 'skewer', inuse: true }] },
		subtk2height: { skewer: 0, cnv: 0, sampleRows: 0 },
		hiddenMclassDt: new Set(),
		legend: { mclass: { hiddenvalues: new Set() } },
		hovertip: new Menu(),
		mds: { termdbConfig: { lollipop: { sample: 'Case' } } }
	}
	const block = { width: 100, labelfontsize: 14, seekcoord: (_, pos) => [{ x: pos }] }
	const cnv = { dt: 4, chr: 'chr1', start: 10, stop: 50, value: 1, class: 'CNV_amp', ssm_id: 'cnv1' }
	const hover = (testId: string) => {
		const rect = glider.select(`[data-testid="${testId}"]`)
		rect.node().dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
		const shown = { text: tk.hovertip.d.text(), html: tk.hovertip.d.html(), stroke: rect.attr('stroke') }
		rect.node().dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
		return { ...shown, strokeAfter: rect.attr('stroke') }
	}

	may_render_cnv({ cnv: { cnvs: [{ ...cnv, samples: [{ sample_id: 's1' }] }] } }, tk, block)
	const byDatatype = hover('sjpp-mds3tk-cnv-segment-CNV_amp')
	test.ok(byDatatype.text.startsWith('Cases1'), 'the sample is shown first, with the label of the dataset')
	test.ok(byDatatype.text.includes('chr1:10-50'), 'position is shown')
	test.deepEqual(
		[byDatatype.stroke, byDatatype.strokeAfter],
		['black', null],
		'segment is highlighted only on hovering'
	)

	renderSampleRows(
		{ skewer: [] },
		[{ sampleId: '1', sampleName: 's1', values: [cnv] }],
		[],
		{ kind: 'none' } as any,
		tk,
		block
	)
	const bySample = hover('sjpp-mds3tk-samplerow-bar')
	test.equal(bySample.html, byDatatype.html, 'tooltip is the same as that of one row per sample')

	// custom track
	tk.mds = {}
	may_render_cnv({ cnv: { cnvs: [cnv] } }, tk, block)
	const custom = hover('sjpp-mds3tk-cnv-segment-CNV_amp')
	test.notOk(custom.text.includes('Sample'), 'no sample is shown for cnv without samples')
	test.ok(custom.text.includes('chr1:10-50'), 'but position is')

	if ((test as any)._ok) {
		holder.remove()
		tk.hovertip.d.remove()
	}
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
