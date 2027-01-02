import { scaleLinear } from 'd3-scale'
import { mclass } from '#shared/common.js'
import { table_cnv, itemtable_oneItem } from './itemtable'
import { table2col } from '#dom'
import { testIdPrefix } from './skewer.render.shapes'
import { sortRowsByStart } from './rowOrder'
import { maxSvgItems } from './sampleRows.shapes'
import { appendCanvasImage } from './sampleRows.canvas'
import { setItemHover } from './itemHover'

/* (important param for cnv tk rendering thus is put at top)
arg is an array. each element is a row of either:
	- all cnv segments per sample (for each sample, all cnv are shown in one row)
	- a stack that will be shown as a row

logic:

	if there are small enough number of rows:
	- max out row height to maxRowHeight with spacing. total subtrack height shouldn't exceed limit

	if number of rows exceeds maxTkHeight:
		return fractional row height (maxTkHeight/#rows) for canvas plotting
	
	else:
		scale 
use same sample number cutoff values in scale and capping
*/
const maxRowHeight = 10
const maxTkHeight = 200 // cnv tk max height when skewer is present
function getRowHeight(rows, tk) {
	let maxh = maxTkHeight
	if (tk.subtk2height.skewer == 0) {
		/* assumes that skewer subtk is already rendered and height already determined. if skewer height=0, allow to double cnv max height due to:
		- tk is hardcoded cnv-only
		- there's no skewer data in view range
		*/
		maxh *= 2
	}

	// v is computed row height and used for deriving actual row height
	const v = maxh / rows.length
	if (v > maxRowHeight) return [maxRowHeight, 1] // small enough number of rows. use max height
	if (v > 3) return [Math.floor(v), 1] // big enough height, round to small integer with spacing
	if (v > 1) return [Math.floor(v), 0] // same above, no spacing
	return [v, 0] // very small height. no spacing
}

/*
tk.cnv = {

	// following are optional setting when tk.cnv.cnvGainCutoff is used (cnv using numeric values)
	presetMax: number // if set, use this to set colorscale domain
	absoluteMax: number // if presetMax is not set, use this for colorscale domain

	isImage: true // only set when there are more than maxSvgItems segments, which are drawn in an image without interactivity
}

to find out if server can return a cnv segment with >1 samples

click cnv legend to:
- hide all cnv
- show only
- hide gain
- hide loss
- set absoluteValueRenderMax
- set cnvMaxLength
also
- subtk maintains same absoluteMax as parent tk
*/
export function may_render_cnv(data, tk, block) {
	if (!tk.cnv) return
	// reset all properties indicative of run state
	tk.cnv?.g.selectAll('*').remove()
	delete tk.cnv.cnvLst
	delete tk.cnv.isImage

	if (data.cnv) {
		if (!Array.isArray(data.cnv.cnvs)) throw 'data.cnv.cnvs[] not array'
		renderSegments(data, tk, block)
		// tk.cnv.cnvLst created
		return
	}

	tk.subtk2height.cnv = 0 // set to 0 in case cnv was showing before and now turned off so as to remove its space
	if (tk.cnv) tk.cnv.cnvLst = [] // a trick to hide legend colorscale
}

function renderSegments(data, tk, block) {
	const [cnvBySample, cnvLst, absoluteMax] = prepData(data, tk, block)
	tk.cnv.cnvLst = cnvLst // raw list of events to be used in itemtable
	setCnvColorScale(tk, absoluteMax)

	const [rowheight, rowspace] = getRowHeight(cnvBySample || cnvLst, tk)
	const rowc = (cnvBySample || cnvLst).length
	tk.subtk2height.cnv = Math.max(0, rowc * rowheight + (rowc - 1) * rowspace)

	/* rendering
	when using samples:
		each sample is a row, all cnv segments of this sample are rendered into this row; number of rows is number of unique samples
		segments have already been sorted. do not consider overlapping segments. sample is not supposed to have that
	when not using samples:
		total number of rows are determined by stacking segments
	{x1,x2} where x1<x2 no matter block is reversed or not, for onscreen rendering
	*/
	const segments = cnvBySample
		? cnvBySample.flatMap(sample => sample.cnvs.map(c => ({ c, y: sample.y * (rowheight + rowspace), sample })))
		: cnvLst.map(c => ({ c, y: c.y * (rowheight + rowspace) }))

	if (segments.length > maxSvgItems) {
		tk.cnv.isImage = true
		drawSegmentsImage(segments, rowheight, tk, block)
		return
	}
	for (const { c, y, sample } of segments) plotOneSegment(c, y, rowheight, tk, block, sample)
}

/* draw all segments into one image, without interactivity. rows can be less than 1px high */
function drawSegmentsImage(segments, rowheight, tk, block) {
	appendCanvasImage(tk.cnv.g, block.width, tk.subtk2height.cnv, testIdPrefix + 'cnv-image', ctx => {
		for (const { c, y } of segments) {
			const { x, width } = clipSegment(c, block)
			ctx.fillStyle = getSegmentColor(c, tk)
			ctx.fillRect(x, y, Math.max(1, width), Math.max(1, rowheight))
		}
	})
}

export function setCnvColorScale(tk, absoluteMax) {
	// FIXME if this tk is subtk keep value from parent tk and do not overwrite
	tk.cnv.absoluteMax = absoluteMax

	tk.cnv.colorScale = scaleLinear(
		tk.cnv.presetMax ? [-tk.cnv.presetMax, 0, tk.cnv.presetMax] : [-absoluteMax, 0, absoluteMax],
		[tk.cnv.lossColor, 'white', tk.cnv.gainColor]
	).clamp(true)
}

/* returns on-screen positions {x1,x2} of a segment, x1<=x2 also when block is reversed. returns undefined if not visible */
export function getSegmentX(v, block) {
	if (!v.chr) return
	if (!Number.isInteger(v.start) || !Number.isInteger(v.stop)) return
	const t1 = block.seekcoord(v.chr, v.start)[0]
	if (!t1) return
	const t2 = block.seekcoord(v.chr, v.stop)[0]
	if (!t2) return
	return { x1: Math.min(t1.x, t2.x), x2: Math.max(t1.x, t2.x) }
}

export function prepData(data, tk, block) {
	// return following 3 variables. contents will vary depends on if sample is present
	let maxAbsoluteValue = 0 // updated if cnv uses numeric value
	const sample2cnv = new Map() // k: sample_id, v: [{chr/start/stop/value/x1/x2}]. only populated when cnv has sample, in order to show cnvs from the same sample grouped together rather than scattered
	const cnvLst = [] // raw list of events passing filter, each has structure of {samples:[]} to be used in itemtable. is used for cnv rendering when there's no sample

	for (const v of data.cnv.cnvs) {
		const seg = getSegmentX(v, block)
		if (!seg) continue

		// the segment is visible

		const j = Object.assign(structuredClone(v), seg)

		// only when cnv uses numeric value
		if (Number.isFinite(v.value)) maxAbsoluteValue = Math.max(maxAbsoluteValue, Math.abs(v.value))

		cnvLst.push(j)

		if (Array.isArray(v.samples)) {
			// this cnv has sample (meaning all events should have sample)
			for (const s of v.samples) {
				// {sample_id}
				if (!sample2cnv.has(s.sample_id)) sample2cnv.set(s.sample_id, [])
				sample2cnv.get(s.sample_id).push(structuredClone(j))
			}
		}
	}

	let samples
	if (sample2cnv.size) {
		// group cnv by samples
		samples = [] // flatten to array. each sample is one elem showing in one row
		for (const [s, cnvs] of sample2cnv) {
			cnvs.sort((a, b) => a.x1 - b.x1) // important to guard against overlapping segments of a sample and allow such to be rendered
			samples.push({
				sample_id: s,
				cnvs,
				x1: Math.min(...cnvs.map(i => i.x1)),
				x2: Math.max(...cnvs.map(i => i.x2))
			})
		}
		sortRowsByStart(samples, ({ sample_id, cnvs }) => {
			const { x1, class: cls, value } = cnvs[0] // leftmost
			return { x: x1, class: cls, value, sampleName: String(sample_id) }
		})
		// each sample will be rendered into one row. no samples will share rows. do not perform stacking
		for (let i = 0; i < samples.length; i++) samples[i].y = i
	} else {
		// not using samples. stack segments to plot
		cnvLst.sort((a, b) => a.x1 - b.x1)
		stackRows(cnvLst, 0)
	}

	return [samples, cnvLst, Math.min(tk.cnv.absoluteValueRenderMax, maxAbsoluteValue)]
}

function plotOneSegment(c, y, rowheight, tk, block, sample) {
	const { x, width } = clipSegment(c, block)
	const rect = tk.cnv.g
		.append('rect')
		.attr('x', x)
		.attr('y', y)
		.attr('data-testid', testIdPrefix + 'cnv-segment-' + c.class)
		.attr('width', width)
		.attr('height', Math.max(rowheight, 1))
		.attr('fill', getSegmentColor(c, tk))
		.on('click', async event => {
			// TODO show more contents in click menu
			tk.itemtip.clear().show(event.clientX, event.clientY)
			await itemtable_oneItem({
				mlst: [c],
				tk,
				block,
				div: tk.itemtip.d
			})

			return

			const table = table2col({ holder: tk.itemtip.d })
			const cnv = structuredClone(c)

			if (sample) {
				// tricky! sample is optional
				cnv.samples = [{ sample_id: sample.sample_id }]
			}

			table_cnv({ mlst: [cnv], tk }, table, true)
		})
	setItemHover(rect, c, sample?.sample_id, tk, on => rect.attr('stroke', on ? 'black' : null))
}

/* apply clip so segment box doesn't go beyond block */
function clipSegment(c, block) {
	const x = Math.max(0, c.x1)
	return { x, width: Math.min(c.x2, block.width) - x }
}

function getSegmentColor(c, tk) {
	return Number.isFinite(c.value) ? tk.cnv.colorScale(c.value) : mclass[c.class].color
}

/* TODO sharable function.
lst:
	each item {x1,x2}. on finish, .y=integer is assigned to every item as stack id, or row number
spacing:
	mininum spacing width between items in one stack
*/
export function stackRows(lst, spacing) {
	const stacks = [] // each value is screen x position of a stack
	for (const item of lst) {
		for (let i = 0; i < stacks.length; i++) {
			if (stacks[i] + spacing < item.x1) {
				// falls into this stack
				stacks[i] = item.x2
				item.y = i
				break
			}
		}
		if (!('y' in item)) {
			// item goes to a new stack
			item.y = stacks.length
			stacks.push(item.x2)
		}
	}
}
