import tape from 'tape'
import { select } from 'd3-selection'
import { Menu } from '#dom'
import {
	canShowSampleRows,
	isBySample,
	getRowSize,
	renderSampleRows,
	clearSampleRows,
	placeGroups,
	getRowIndex,
	getShownVariants
} from '../sampleRows'
import { maxSvgItems } from '../sampleRows.shapes'

/*
test sections:

canShowSampleRows() and isBySample()
getRowSize()
placeGroups() and getRowIndex()
renderSampleRows() - svg, and clear
renderSampleRows() - svg, rows of 1px
renderSampleRows() - canvas
renderSampleRows() - groups
renderSampleRows() - groups in canvas
getShownVariants()
*/

tape('\n', test => {
	test.comment('-***- mds3/sampleRows unit -***-')
	test.end()
})

tape('canShowSampleRows() and isBySample()', test => {
	const getTk = (tkProps = {}, configProps = {}) => ({
		skewer: {},
		mds: {
			label: 'ds',
			termdb: {},
			termdbConfig: {
				displaySampleIds: true,
				variant2samples: {},
				queries: { cnv: { methods: ['gene', 'coord'] } },
				...configProps
			}
		},
		...tkProps
	})
	test.ok(canShowSampleRows(getTk()), 'true for a dataset with all requirements')
	test.ok(canShowSampleRows(getTk({}, { queries: {} })), 'true without cnv')
	test.notOk(canShowSampleRows(getTk({ skewer: undefined })), 'false without snvindel and sv/fusion')
	test.notOk(canShowSampleRows(getTk({ sampleName: 's' })), 'false for the track of one sample')
	test.notOk(canShowSampleRows(getTk({ sampleTypes: [1] })), 'false when limited to some sample types')
	test.notOk(canShowSampleRows(getTk({ mds: { termdbConfig: { queries: {} } } })), 'false for custom track')
	test.notOk(canShowSampleRows(getTk({}, { displaySampleIds: false })), 'false when sample names are not to be shown')
	test.notOk(canShowSampleRows(getTk({}, { variant2samples: undefined })), 'false without variant2samples')
	test.notOk(
		canShowSampleRows(getTk({}, { queries: { cnv: { methods: ['gene'] } } })),
		'false when cnv cannot be queried by region'
	)
	test.ok(
		canShowSampleRows(getTk({}, { queries: { snvindel: { methods: ['coord'] } } })),
		'true with snvindel by region'
	)
	test.notOk(
		canShowSampleRows(getTk({}, { queries: { snvindel: { methods: ['gene'] } } })),
		'false when snvindel cannot be queried by region'
	)

	test.ok(isBySample(getTk({ mode: 'bySample' })), 'isBySample is true for tk.mode=bySample')
	test.notOk(isBySample(getTk({ mode: 'byDatatype' })), 'and false for the other mode')
	test.notOk(isBySample(getTk({ mode: 'bySample', sampleTypes: [1] })), 'or when the track cannot show it')
	test.end()
})

tape('getRowSize()', test => {
	test.deepEqual(getRowSize(1, 1), { kind: 'svg', pitch: 10, gap: 1, hasNames: true }, 'few rows: max height')
	test.deepEqual(getRowSize(150, 300), { kind: 'svg', pitch: 5, gap: 1, hasNames: false }, 'small rows have no names')
	test.deepEqual(
		getRowSize(320, 400),
		{ kind: 'svg', pitch: 2.5, gap: 0, hasNames: false },
		'smaller rows have no gap, and fill the max total height'
	)
	test.deepEqual(getRowSize(800, 800), { kind: 'svg', pitch: 1, gap: 0, hasNames: false }, 'svg rows are at least 1px')
	test.equal(getRowSize(801, 801).kind, 'canvas', 'canvas for one more row')
	test.deepEqual(
		getRowSize(1600, 1600),
		{ kind: 'canvas', pitch: 0.5, gap: 0, hasNames: false },
		'canvas rows can be less than 1px'
	)
	test.equal(getRowSize(100, maxSvgItems).kind, 'svg', 'svg for the max number of items')
	test.equal(getRowSize(100, maxSvgItems + 1).kind, 'canvas', 'canvas for more items')
	test.equal(getRowSize(500, maxSvgItems + 1).kind, 'canvas', 'also with rows that fit in svg')
	test.end()
})

tape('placeGroups() and getRowIndex()', test => {
	const { ys, height, spans } = placeGroups([3, 1], 10, 14)
	test.deepEqual(ys, [0, 10, 20, 40], 'rows of a group are together, and groups are apart')
	test.deepEqual(
		spans,
		[
			{ y: 0, height: 30 },
			{ y: 40, height: 10 }
		],
		'a group of less height than a label is in the middle of that height'
	)
	test.equal(height, 52, 'height includes that of the last label')

	const layout: any = { ys, height, pitch: 10 }
	test.deepEqual(
		[0, 9.9, 10, 29, 45].map(y => getRowIndex(y, layout)),
		[0, 0, 1, 2, 3],
		'getRowIndex() finds the row at a position'
	)
	test.deepEqual(
		[-1, 35, 51].map(y => getRowIndex(y, layout)),
		[undefined, undefined, undefined],
		'and none between the groups'
	)
	test.end()
})

tape('renderSampleRows() - svg, and clear', test => {
	const { tk, block, holder } = getArg()
	renderSampleRows({ skewer }, getSamples(3), [], { kind: 'none' }, tk, block)

	test.equal(holder.selectAll('[data-testid="sjpp-mds3tk-samplerow"]').size(), 3, 'has one <g> per sample')
	test.deepEqual(
		holder
			.selectAll('[data-testid="sjpp-mds3tk-samplerow-name"]')
			.nodes()
			.map((n: any) => n.textContent),
		['s0', 's1', 's2'],
		'and sample names'
	)
	test.equal(holder.selectAll('[data-testid="sjpp-mds3tk-samplerow-bar"]').size(), 3, 'each with a bar')
	test.equal(holder.selectAll('[data-testid="sjpp-mds3tk-samplerow-cross"]').size(), 3, 'and a cross')

	const row: any = holder.select('[data-testid="sjpp-mds3tk-samplerow"]').node()
	const bg = row.querySelector('rect')
	test.equal(bg.getAttribute('fill'), 'transparent', 'a row has no background')
	row.dispatchEvent(new Event('mouseover'))
	test.equal(bg.getAttribute('fill'), '#ddd', 'and has one on hover')
	row.dispatchEvent(new Event('mouseout'))
	test.equal(bg.getAttribute('fill'), 'transparent', 'which is gone after')

	test.ok(tk.sampleRows.labelWidth > 0, 'width of names is measured')
	test.ok(tk.subtk2height.sampleRows >= 30, 'height of the rows is set')
	test.deepEqual([tk.subtk2height.skewer, tk.subtk2height.cnv], [0, 0], 'other subtracks have no height')
	test.equal(tk.cnv.cnvLst.length, 3, 'tk.cnv.cnvLst[] is set')
	test.equal(tk.cnv.absoluteMax, 2, 'tk.cnv.absoluteMax is from the rows')
	test.notOk(tk.cnv.isImage, 'the image of the cnv subtrack is not shown')
	test.deepEqual(
		tk.skewer.viewModes.map(i => i.inuse),
		[true, false],
		'lollipop is the skewer mode to go back to'
	)

	clearSampleRows(tk)
	test.equal(holder.selectAll('[data-testid^="sjpp-mds3tk-samplerow"]').size(), 0, 'clearSampleRows() removes all')
	test.notOk(tk.sampleRows, 'and tk.sampleRows')
	test.equal(tk.subtk2height.sampleRows, 0, 'and resets the height')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderSampleRows() - svg, rows of 1px', test => {
	const { tk, block, holder } = getArg()
	const samples = getSamples(800)
	samples[0].values.push({ dt: 2, class: 'Fuserna', mname: 'f', chr: 'chr1', pos: 90, ssm_id: 'fusion' } as any)
	renderSampleRows({ skewer }, samples, [], { kind: 'none' }, tk, block)

	const getItem = shape => holder.select(`[data-testid="sjpp-mds3tk-samplerow-${shape}"]`).node()
	test.equal(getItem('bar').getAttribute('height'), '1', 'a bar is 1px high')
	test.equal(getItem('circle').getBBox().height, 5, 'a circle is higher than the row')
	test.equal(getItem('cross').getBBox().height, 5, 'a cross is higher than the row')

	const bars = holder.selectAll('[data-testid="sjpp-mds3tk-samplerow-bar"]').nodes()
	test.ok(
		bars[799].compareDocumentPosition(getItem('cross')) & Node.DOCUMENT_POSITION_FOLLOWING,
		'and is drawn over the bars of all rows'
	)

	const outlines = holder.selectAll('path[stroke="white"]').nodes()
	test.equal(outlines.length, 800, 'each cross has an outline')
	test.ok(
		outlines[799].compareDocumentPosition(getItem('cross')) & Node.DOCUMENT_POSITION_FOLLOWING,
		'which does not cover the crosses of other rows'
	)

	const bg = holder.select('[data-testid="sjpp-mds3tk-samplerow"]').node().querySelector('rect')
	getItem('cross').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
	test.equal(bg.getAttribute('fill'), '#ddd', 'hovering over a cross also highlights its row')
	getItem('cross').dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
	test.equal(bg.getAttribute('fill'), 'transparent', 'until leaving it')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderSampleRows() - canvas', async test => {
	const { tk, block, holder } = getArg()
	renderSampleRows({ skewer }, getSamples(1000), [], { kind: 'none' }, tk, block)

	const image: any = holder.select('[data-testid="sjpp-mds3tk-samplerows-image"]').node()
	test.ok(image, 'has one image')
	test.equal(holder.selectAll('[data-testid="sjpp-mds3tk-samplerow"]').size(), 0, 'and no <g> of samples')
	test.equal(tk.subtk2height.sampleRows, 800, 'height is limited')

	// the bar of each sample is at x=20-60, its cross at x=80
	const img = new Image()
	img.src = image.getAttribute('href')
	await img.decode()
	const ctx = Object.assign(document.createElement('canvas'), { width: 100, height: 800 }).getContext('2d')!
	ctx.drawImage(img, 0, 0, 100, 800)
	const getColor = x => [...ctx.getImageData(x, 400, 1, 1).data].join()
	test.equal(getColor(40), '255,0,0,255', 'the image has bars')
	test.equal(getColor(80), '0,128,0,255', 'and variants')
	test.deepEqual([getColor(10), getColor(70)], ['0,0,0,0', '0,0,0,0'], 'and is blank where there is no alteration')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderSampleRows() - groups', test => {
	const { tk, block, holder } = getArg()
	const a = { label: 'A', color: 'rgb(0, 0, 255)', order: 0 }
	const b = { label: 'B', color: 'rgb(255, 0, 0)', order: 1 }
	const values = new Map([
		['0', b],
		['1', a],
		['3', b],
		['notInView', b]
	])
	const tw = { id: 'dx' }
	const rowAssays: any = {
		assays: [
			{ kind: 'dt', dt: 1, samples: [0, 1, 3, 'notInView'] },
			{ kind: 'dt', dt: 4, samples: [0, 3] }
		],
		uncountedSamples: new Set(),
		isIncomplete: true
	}
	tk.mds.termdbConfig = {
		mds3tkBySample: { percentExcludeSampleTypes: [4] },
		sampleTypes: { 4: { plural_name: 'germline samples' } }
	}
	renderSampleRows(
		{ skewer },
		getSamples(4),
		[],
		{ kind: 'groups', tw, label: 'Diagnosis', values },
		tk,
		block,
		rowAssays
	)

	const labels = holder.selectAll('[data-testid="sjpp-mds3tk-samplegroup-label"]').nodes()
	test.deepEqual(
		labels.map(n => n.textContent),
		['A (1)', 'B (2)', 'Not annotated (1)'],
		'has a label with the number of rows for each group, in the order of the term'
	)
	test.deepEqual(
		tk.sampleRows.data.rows.map(r => r.sampleName),
		['s1', 's0', 's3', 's2'],
		'rows are in the order of the groups'
	)
	const getY = elem => elem.getBoundingClientRect().top
	const rowYs = holder.selectAll('[data-testid="sjpp-mds3tk-samplerow"]').nodes().map(getY)
	test.equal(Math.round(rowYs[2] - rowYs[1]), 10, 'rows of a group are next to each other')
	test.ok(rowYs[1] - rowYs[0] > 15, 'and apart from those of another group')
	const line = holder.selectAll('[data-testid="sjpp-mds3tk-samplegroup"]').nodes()[1].querySelector('line')
	test.equal(
		new Set(
			holder
				.selectAll('[data-testid="sjpp-mds3tk-samplegroup"] line')
				.nodes()
				.map(n => n.getAttribute('stroke'))
		).size,
		1,
		'lines of all groups have the same color'
	)
	test.equal(Math.round(getY(line)), Math.round(rowYs[1]), 'the line of a group starts at its first row')
	test.equal(line.getAttribute('y2') - line.getAttribute('y1'), 20, 'and spans its rows')

	test.equal(holder.selectAll('[data-testid="sjpp-mds3tk-samplerow-name"]').size(), 0, 'sample names are not shown')
	holder
		.select('[data-testid="sjpp-mds3tk-samplerow"] rect')
		.node()
		.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
	test.equal(tk.hovertip.d.text(), 's1', 'but on hovering over a row')
	labels[1].dispatchEvent(new Event('mouseover'))
	test.equal(
		tk.hovertip.d.text(),
		'DiagnosisBSamples in view2 of 3 in the group' +
			'SNV/indel2 of 3 assayed (67%)CNV2 of 2 assayed (100%)' +
			'Percents do not include germline samples' +
			'Some alterations are missing, and the number of mutated samples may be higher',
		'hovering over a label shows the number of samples in the group, and the percents of those that were assayed'
	)
	test.ok(tk.sampleRows.labelWidth > 50, 'width of the labels is measured')

	clearSampleRows(tk)
	test.equal(holder.selectAll('[data-testid^="sjpp-mds3tk-samplegroup"]').size(), 0, 'labels are cleared')
	tk.hovertip.d.remove()
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderSampleRows() - groups in canvas', async test => {
	const { tk, block, holder } = getArg()
	const getCategory = i => (i < 500 ? { label: 'A', color: 'blue', order: 0 } : { label: 'B', color: 'red', order: 1 })
	const values = new Map(Array.from({ length: 1000 }, (_, i) => [String(i), getCategory(i)]))
	renderSampleRows({ skewer }, getSamples(1000), [], { kind: 'groups', tw: {}, label: 'Dx', values }, tk, block)

	const image: any = holder.select('[data-testid="sjpp-mds3tk-samplerows-image"]').node()
	const height = Number(image.getAttribute('height'))
	test.equal(height, 808, 'the image has space between the two groups')
	const img = new Image()
	img.src = image.getAttribute('href')
	await img.decode()
	const ctx = Object.assign(document.createElement('canvas'), { width: 100, height }).getContext('2d')!
	ctx.drawImage(img, 0, 0, 100, height)
	const getAlpha = y => ctx.getImageData(40, y, 1, 1).data[3]
	test.deepEqual([200, 404, 600].map(getAlpha), [255, 0, 255], 'which is blank')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('getShownVariants()', test => {
	const { tk, block, holder } = getArg()
	const samples = getSamples(3)
	samples[0].values.push({ dt: 1, class: 'M', mname: 'm2', chr: 'chr1', pos: 90, ssm_id: 'snv2' } as any)
	renderSampleRows({ skewer }, samples, [], { kind: 'none' }, tk, block)
	const get = () => getShownVariants(tk).map(m => [m.ssm_id, m.occurrence])

	tk.skewer.rawmlst = [{ ...skewer[0], occurrence: 5 }]
	test.deepEqual(
		get(),
		[
			['snv', 5],
			['snv2', 1]
		],
		'has each variant once, and the occurrence from the server'
	)
	tk.skewer.rawmlst = []
	test.deepEqual(
		get(),
		[
			['snv', 3],
			['snv2', 1]
		],
		'occurrence is the number of rows for a variant that is not in tk.skewer.rawmlst[]'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

/**************** helpers ****************/

// from termdb/mds3: the variants of the samples
const skewer = [
	{ dt: 1, class: 'M', mname: 'm', chr: 'chr1', pos: 80, ssm_id: 'snv' },
	{ dt: 1, class: 'M', mname: 'm2', chr: 'chr1', pos: 90, ssm_id: 'snv2' },
	{ dt: 2, class: 'Fuserna', mname: 'f', chr: 'chr1', pos: 90, ssm_id: 'fusion' }
]

function getSamples(count: number) {
	return Array.from({ length: count }, (_, i) => ({
		sampleId: String(i),
		sampleName: 's' + i,
		values: [
			{ dt: 1, class: 'M', mname: 'm', chr: 'chr1', pos: 80, ssm_id: 'snv' },
			{ dt: 4, class: 'CNV_amp', value: 2, chr: 'chr1', start: 20, stop: 60, ssm_id: 'cnv' + i }
		]
	}))
}

function getArg() {
	const holder: any = select(document.body).append('div')
	const svg = holder.append('svg').attr('width', 300).attr('height', 850)
	const glider = svg.append('g').attr('transform', 'translate(150,0)')
	const tk: any = {
		glider,
		gleft: svg.append('g').attr('transform', 'translate(140,0)'),
		gright: svg.append('g').attr('transform', 'translate(260,0)'),
		subtk2height: { skewer: 100, cnv: 100, leftlabels: 0, sampleRows: 0 },
		skewer: { g: glider.append('g'), viewModes: [{ type: 'skewer' }, { type: 'numeric', inuse: true }] },
		cnv: { g: glider.append('g'), absoluteValueRenderMax: 5, gainColor: 'red', lossColor: 'blue', isImage: true },
		hiddenMclassDt: new Set(),
		legend: { mclass: { hiddenvalues: new Set() } },
		color4disc: () => 'green',
		hovertip: new Menu(),
		mds: { termdbConfig: {} }
	}
	const block = { width: 100, labelfontsize: 14, tkleftlabel_xshift: -10, seekcoord: (_, pos: number) => [{ x: pos }] }
	return { tk, block, holder }
}
