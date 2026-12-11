import { scaleLinear, scaleLog, scaleOrdinal } from 'd3-scale'
import { select as d3select, selectAll as d3selectAll } from 'd3-selection'
import { axisRight } from 'd3-axis'
import * as d3force from 'd3-force'
import { axisstyle, table2col } from '#dom'
import {
	bplen,
	IN_frame,
	JTypes,
	JT_canonical,
	JT_exonskip,
	JT_exonaltuse,
	JT_a5ss,
	JT_a3ss,
	JT_mxe,
	JT_ir,
	junctionShareMeasure
} from '#shared/common.js'
import { getParameter } from './tk'
import { mayAddCompareMutationButton } from './compareMutation'
import { getMxeLayout, junctionKey, mergeMxeEvents, renderMxeDiagram, setExonNumbers } from './mxeDiagram'
import { dofetch3 } from '#common/dofetch'
import { TermTypes } from '#types'
import { makeJunctionCustomTerm, withSampleTypes } from '#termdb/handlers/junction.customTerm'
import { roundValueAuto } from '#shared/roundValue.js'
import { interpolateBlues } from 'd3-scale-chromatic'
import { renderLocusHeatmap, locusHeatmapHeight } from '../src/block.locusHeatmap'

/*
 */

const minfontsize = 12
const lineopacity = 0.5
const discopacity = 0.5
const cohortLegendDotColor = '#858585' // '#EBBD5B' // also for sample percentage bar foreground color
const notAnnotatedLabel = 'Unannotated'
const junctionNoSpliceeventLabel = 'None'
const labyspace = 5

const hardcode_infoKey_type = 'type' // currently the only infoFilter key
const hardcode_infoValue_canonical = 'canonical'

/////////////  __render begins

export function renderTk(data, tk, block) {
	if (data) {
		// server returned fresh data
		// set yAxisKey
		tk.rows.jug.yAxisKey = getYAxisKey(data, tk)
		// kept for redraws without data
		tk.rows.heatmap.data = data.matrix
		// from the server, of the junctions in the file including those filtered out; absent for custom junctions
		tk.totalJunctionCount = data.totalCount
		if (data.junctions?.length == 0) {
			tk.data = []
			tk.leftlabels?.doms?.jug?.text(junctionCountLabel(0, tk))
			renderHeatmap(tk, block)
			return
		}
		if (tk.rows.jug.yAxisKey == 'medianReadCount' && !Number.isFinite(data.maxReadCount))
			throw new Error('data.maxReadCount is not number')
		if (rawdata2track(data.junctions, tk, block)) {
			// none in view range, e.g. custom junctions after navigating away from them
			tk.data = []
			data.junctions = [] // for tk._finish() to show "No splice junctions"
			tk.leftlabels.doms.jug.text(junctionCountLabel(0, tk))
			renderHeatmap(tk, block)
			return
		}
		// tk.data[] set
	} else {
		// this is called from config menu. server data is already parsed at tk.data[]
	}

	tk.leftlabels.doms.jug.text(junctionCountLabel(tk.data.length, tk))

	const viewpxwidth = block.width + block.subpanels.reduce((i, j) => i + j.leftpad + j.width, 0)

	setColor(tk)

	tk.rows.jug.g.selectAll('*').remove()

	// do not clear leftaxis, leave it to transition

	// all graphs go in here
	const mg = tk.rows.jug.g

	tk.data.sort((a, b) => {
		return a._x - b._x
	})

	setDiscRadius(tk, mg)

	/* the top of the read count axis is the highest p95 of the junctions in view, so that the hover boxplot,
	which spans p5 to p95, always fits; for a junction without a boxplot, e.g. of a single sample, its median */
	tk.rows.jug.yscale =
		tk.rows.jug.yAxisKey == 'medianReadCount'
			? (tk.yscaleUseLog ? scaleLog() : scaleLinear()).domain([
					tk.readcountCutoff || 1,
					tk.data.reduce((max, j) => Math.max(max, j.readcountBoxplot?.[4] ?? j.medianReadCount), 0)
			  ])
			: scaleLinear()
					.domain([
						0,
						getYDomainMax(
							tk.rows.jug.yAxisKey,
							tk.data.map(j => yValue(j, tk))
						)
					])
					.nice()
	tk.rows.jug.yscale.range([tk.rows.jug.axisheight, getYRangeTop(tk)])

	// fill axis-y for those junction without previous axisy
	for (const j of tk.data) {
		if (j.axisy == undefined) {
			j.axisy = tk.rows.jug.axisheight - tk.rows.jug.yscale(yValue(j, tk))
		}
	}

	// set y position, also pad height for lower discs
	// all vertical heights set
	tk.rows.jug.height = tk.rows.jug.axisheight + tk.rows.jug.neckheight + tk.rows.jug.legheight

	// svg, its origin at the feet of the junctions: at the bottom of the section, or at its top with tk.pointDown
	mg.attr('transform', `translate(0,${tk.pointDown ? 0 : tk.rows.jug.height})`)

	{
		const dir = jugDirection(tk)
		// px from the feet to the start of the axis, next to the necks, and to its end
		const axisStart = tk.rows.jug.legheight + tk.rows.jug.neckheight
		const axisEnd = axisStart + tk.rows.jug.axisheight
		// line at the end of the axis
		mg.append('line')
			.attr('x1', 0)
			.attr('y1', dir * axisEnd)
			.attr('y2', dir * axisEnd)
			.attr('x2', viewpxwidth)
			.attr('stroke', '#858585')
			.attr('stroke-opacity', 0.2)
			.attr('shape-rendering', 'crispEdges')
		// line at the start of the axis
		mg.append('line')
			.attr('x1', 0)
			.attr('y1', dir * axisStart)
			.attr('y2', dir * axisStart)
			.attr('x2', viewpxwidth)
			.attr('stroke', '#858585')
			.attr('stroke-opacity', 0.2)
			.attr('shape-rendering', 'crispEdges')
		const [minv, maxv] = tk.rows.jug.yscale.domain()
		// from the first power of 10 above the start of the axis, as one below it would be drawn past the start
		let v = 10
		while (v <= minv) v *= 10
		while (tk.rows.jug.yAxisKey == 'medianReadCount' && v <= maxv) {
			// order of magnitude line, yscale is the px from the end of the axis
			const y = dir * (axisEnd - tk.rows.jug.yscale(v))
			mg.append('line')
				.attr('x1', 0)
				.attr('y1', y)
				.attr('y2', y)
				.attr('x2', viewpxwidth)
				.attr('stroke', '#858585')
				.attr('stroke-opacity', 0.2)
				.attr('stroke-dasharray', '4,4')
				.attr('shape-rendering', 'crispEdges')
			v *= 10
		}
	}

	const jug = mg
		.selectAll()
		.data(tk.data)
		.enter()
		.append('g')
		.attr('class', 'sja_jug')
		.attr('transform', d => set_jug(d))
		.each(function (j) {
			j.jugg = this
		})

	// leg 1
	// leg y1/y2 are constant
	jug
		.append('line')
		.attr('stroke', d => d.color)
		.attr('x1', d => set_leg_x1(d))
		.attr('y2', jugDirection(tk) * tk.rows.jug.legheight)
		.attr('stroke-opacity', lineopacity)
		.attr('class', 'sja_jug_leg1')
		.each(function (d) {
			d.leg1 = this
		})

	// leg 2
	jug
		.append('line')
		.attr('stroke', d => d.color)
		.attr('x2', d => set_leg_x2(d))
		.attr('y1', jugDirection(tk) * tk.rows.jug.legheight)
		.attr('stroke-opacity', lineopacity)
		.attr('class', 'sja_jug_leg2')
		.each(function (d) {
			d.leg2 = this
		})

	// jug2
	const jug2 = jug
		.append('g')
		.attr('class', 'sja_jug_jug2')
		.attr('transform', d => set_jug2(d, tk))

	// stem - jug2
	// stem may transit to reflect change in yscale / read count
	// from the disc toward the feet, opposite to jugDirection()
	jug2
		.append('line')
		.attr('stroke', d => d.color)
		.attr('class', 'sja_jug_stem')
		.attr('stroke-dasharray', '2,2')
		.attr('shape-rendering', 'crispEdges')
		.attr('y1', d => -jugDirection(tk) * d.radius)
		.attr('y2', d => {
			// use previous value
			return -jugDirection(tk) * (tk.rows.jug.neckheight + d.axisy)
		})
		.attr('stroke-opacity', lineopacity)
		.each(function (d) {
			d.stem = this
		})

	// disc
	jug2
		.append('circle')
		.each(function (d) {
			d.disc = this
		})
		.attr('r', d => d.radius)
		.attr('fill', d => d.color)
		.attr('stroke', 'white')
		.attr('fill-opacity', discopacity)

	// text in disc
	jug2
		.filter(d => d.sampleCount > 1)
		.append('text')
		.text(d => d.sampleCount)
		.attr('font-size', d => Math.max(minfontsize, d.radius))
		.attr('class', 'sja_jug_discnum')
		.attr('fill', 'white')
		.attr('font-family', 'Arial')
		.attr('text-anchor', 'middle')
		.attr('dominant-baseline', 'central')

	/*
	arcs, not in use

var arcfunc=d3.svg.arc()
	.innerRadius(function(d){return d.radius+1})
	.outerRadius(function(d){return d.radius+1+d.rimwidth})
	.startAngle(0)
	.endAngle(function(d){return Math.PI*2*d.rimcount/d.data.length})
jug2.filter(function(d){return d.rimwidth>0})
	.append('path')
	.attr('d',arcfunc)
	.attr('fill',function(d){return d.color})
	.attr('fill-opacity',function(d){return set_rim(d)})
	.attr('class','sja_jug_rim')
*/

	// kick
	jug2
		.append('circle')
		.attr('r', d => d.radius)
		.attr('stroke', d => d.color)
		//.attr('class','sja_aa_disckick')
		.attr('fill', 'white')
		.attr('fill-opacity', 0)
		.attr('stroke-opacity', 0)
		.on('mouseover', (event, d) => {
			// stop default trigger for block.cursorhlbar
			event.stopPropagation()
			d3select(d.disc).attr('fill-opacity', 0.8)
			d3select(d.stem).attr('stroke-opacity', 1)
			d3select(d.leg1).attr('stroke-opacity', 1)
			d3select(d.leg2).attr('stroke-opacity', 1)

			mouseoverSpanBackground(d, tk, block, viewpxwidth)
			mouseoverBoxplot(d, tk)
			// the heatmap column of the junction and its linkage line, when the junction is in the heatmap
			const col = tk.rows.heatmap.colOf?.get(d)
			if (col !== undefined) tk.rows.heatmap.highlight?.(col)

			showTipBesideDisc(tk.hovertip, event)
			showOneJunction(d, tk, tk.hovertip.d, block)
		})
		.on('mouseout', (event, d) => {
			tk.hovertip.hide()
			tk.rows.heatmap.highlight?.(-1)
			tk.pica.g.selectAll('*').remove()
			block.cursorhlbar.attr('fill', block.cursorhlbarFillColor) // restore
			d3select(d.disc).attr('fill-opacity', discopacity)
			d3select(d.stem).attr('stroke-opacity', lineopacity)
			d3select(d.leg1).attr('stroke-opacity', lineopacity)
			d3select(d.leg2).attr('stroke-opacity', lineopacity)
		})
		.on('mousedown', event => {
			event.stopPropagation()
		})
		.on('mousemove', event => {
			event.stopPropagation()
		})
		.on('click', (event, d) => {
			tk.hovertip.hide()
			showTipBesideDisc(tk.itemtip, event)
			showOneJunction(d, tk, tk.itemtip.d.append('div'), block, true)
		})

	// now for the track's height, and again once the layout has moved the discs
	renderHeatmap(tk, block)

	doForceLayout(tk, block, viewpxwidth).then(() => {
		// done layout
		set_all(tk)
		renderHeatmap(tk, block)
		tk.rows.jug.axis.selectAll('.sjpp-j2-ytitle').remove()
		const yTitle = getYAxisTitle(tk.rows.jug.yAxisKey, tk)
		/* left of the axis, as the tick labels are on the right, reading up from its bottom: centered, a title would
		reach the track's left labels at its top, of a short axis. The axis is at the bottom of the section with tk.pointDown */
		const axisBottom = tk.pointDown ? tk.rows.jug.height : tk.rows.jug.axisheight
		if (yTitle)
			tk.rows.jug.axis
				.append('text')
				.attr('class', 'sjpp-j2-ytitle')
				.attr('text-anchor', 'start')
				.attr('transform', `translate(-8, ${axisBottom}) rotate(-90)`)
				.text(yTitle)
		const tickCount = tk.rows.jug.yAxisKey ? Math.floor(tk.rows.jug.axisheight / 20) : 0
		const yAxis = axisRight()
			.scale(sectionYscale(tk))
			.ticks(tickCount, tk.rows.jug.yAxisKey == 'medianReadCount' ? '.0f' : undefined)
		/* read counts are integers: of a small range, the ticks are not, and the '.0f' labels would repeat,
		e.g. 1, 1.5, 2 as 1, 2, 2. the format is kept for the log scale to leave out labels of crowded ticks */
		if (tk.rows.jug.yAxisKey == 'medianReadCount')
			yAxis.tickValues(tk.rows.jug.yscale.ticks(tickCount).filter(Number.isInteger))
		axisstyle({
			axis: tk.rows.jug.axis.transition().call(yAxis),
			color: 'black',
			showline: true
		})
	})
}

/* With tk.sampleHeatmap, a heatmap above the junctions: samples are rows, and the columns are the junctions in view
that are found in the most samples (tk.heatmapTop of them, by the server), each linked to its disc. With tk.pointDown,
there are no links, as one would cross the feet to the disc at the bottom; hovering still highlights the column and
the disc of each other. A cell is the read count of the junction in the sample, on a log scale from white (none) to
dark blue (the highest shown).
The junctions, their axis and left labels move down by its height, which tk._finish() adds to the track's. The read
counts are tk.rows.heatmap.data, kept for redraws without a request. */
export function renderHeatmap(tk, block) {
	const jug = tk.rows.jug
	const cols = []
	const matrix = tk.rows.heatmap.data
	if (tk.sampleHeatmap && matrix && tk.data?.length) {
		const byKey = new Map(tk.data.map(j => [j.chr + '.' + j.start + '.' + j.stop + '.' + j.strand, j]))
		for (const m of matrix.junctions) {
			// absent when the junction is not in the view range, see rawdata2track()
			const j = byKey.get(m.chr + '.' + m.start + '.' + m.stop + '.' + m.strand)
			if (j) cols.push({ j, readcounts: m.readcounts })
		}
		// as the discs are laid out, so that the links cross less
		cols.sort((a, b) => a.j.x - b.j.x)
	}
	// k: junction of a heatmap column, v: column index, for highlighting the column on hovering the disc
	tk.rows.heatmap.colOf = new Map(cols.map((c, i) => [c.j, i]))
	if (!cols.length && !locusHeatmapHeight(tk)) return // not drawn: nothing to clear or move back
	const n = cols.length ? cols[0].readcounts.length : 0
	// samples with the most reads over these junctions on top
	const weight = Array.from({ length: n }, (_, i) => cols.reduce((sum, c) => sum + c.readcounts[i], 0))
	const idx = weight.map((_, i) => i).sort((a, b) => weight[b] - weight[a])
	const max = Math.max(1, ...cols.flatMap(c => c.readcounts))
	const coord = j => `${j.chr}:${j.start + 1}-${j.stop + 1} ${j.strand}`
	const h = renderLocusHeatmap(tk, block, {
		rows: idx.map(i => String(matrix.samples?.[i] ?? '')),
		cols: cols.map(c => {
			const col = { values: idx.map(i => Math.log(c.readcounts[i] + 1) / Math.log(max + 1)) }
			if (!tk.pointDown) {
				// the link, to the top of the disc: its center is at the y of its value on the axis
				col.x = c.j.x
				col.dy = jug.axisheight - c.j.axisy - c.j.radius
			}
			return col
		}),
		color: v => (v ? interpolateBlues(0.15 + 0.85 * v) : 'white'),
		missingColor: 'white',
		note: [`${n} samples`, `${cols.length} most frequent junctions`, `read count 0 to ${max}, log scale`],
		onHover: (event, col, row) => {
			const c = cols[col]
			tk.data.forEach(j => d3select(j.disc).attr('fill-opacity', j == c.j ? 0.9 : discopacity))
			tk.hovertip.clear()
			const table = table2col({ holder: tk.hovertip.d })
			if (row >= 0 && matrix.samples) table.addRow('Sample', matrix.samples[idx[row]])
			table.addRow('Junction', coord(c.j))
			if (row >= 0) table.addRow('Read count', c.readcounts[idx[row]])
			table.addRow('Samples', c.j.sampleCount)
			tk.hovertip.show(event.clientX, event.clientY)
		},
		onOut: () => {
			tk.hovertip.hide()
			tk.data.forEach(j => d3select(j.disc).attr('fill-opacity', discopacity))
		}
	})
	d3select(jug.g.node().parentNode).attr('transform', `translate(0,${h})`)
	tk.leftlabels.g.attr('transform', `translate(0,${17 + h})`)
}

/* the count that sizes the disc of a junction: the number of its samples. In a track of one sample (tk.sampleName)
every junction is of one sample, so there it is the read count of the junction, which the server gives as
medianReadCount. A custom junction may have no sample count */
export function discCount(j, tk) {
	return (tk.sampleName ? j.medianReadCount : j.sampleCount) ?? 1
}

/* sets the disc radius of each junction of tk.data[] by its count, see discCount(): j.radius, j.radius2 with the
rim, and tk.maxradius. A sample count above 1 is shown in the disc, whose radius is raised to fit it
mg: a <g> in the page, to measure the text of a count
TODO may show piechart for sample stratification */
export function setDiscRadius(tk, mg) {
	const maxcount = tk.data.reduce((max, j) => Math.max(max, discCount(j, tk)), 0)
	const radius = 5
	let mrd = 0 // max radius
	const w = Math.pow(radius, 2) * Math.PI // unit area
	if (maxcount <= 10) {
		mrd = w * maxcount * 0.9
	} else if (maxcount <= 100) {
		mrd = w * 10
	} else if (maxcount <= 1000) {
		mrd = w * 14
	} else {
		mrd = w * 20
	}
	const sf_discradius = scaleLinear()
		.domain([1, maxcount * 0.5 + 0.1, maxcount * 0.6 + 0.1, maxcount * 0.7 + 0.1, maxcount * 0.8 + 0.1, maxcount])
		.range([w, w + (mrd - w) * 0.8, w + (mrd - w) * 0.85, w + (mrd - w) * 0.9, w + (mrd - w) * 0.95, mrd])
	let maxradius = 0
	for (const j of tk.data) {
		j.radius = Math.sqrt(sf_discradius(discCount(j, tk)) / Math.PI)
		if (j.sampleCount > 1) {
			// more than 1 sample, to show #sample in disc, so to adjust disc radius
			mg.append('text')
				.attr('font-family', 'Arial')
				.attr('font-size', Math.max(minfontsize, j.radius))
				.text(j.sampleCount)
				.each(function () {
					const b = this.getBBox()
					const newrad = Math.sqrt(Math.pow(b.width, 2) + Math.pow(b.height, 2)) / 2
					j.radius = Math.max(j.radius, newrad)
				})
				.remove()
		}
		j.rimwidth = j.rimcount ? Math.max(2, j.radius / 6) : 0
		j.radius2 = j.radius + j.rimwidth + (j.rimwidth > 0 ? 1 : 0)
		maxradius = Math.max(maxradius, j.radius2)
	}
	tk.maxradius = maxradius
}

function rawdata2track(raw, tk, block) {
	/*
	run only once, to parse new junctions to tk.data
	a junction could be following:
		splicing:
			on same chromosome, j.start - j.stop
		sv:
			break ends: j.chr - j.start, j.sv.mate.chr - j.sv.mate.start
	*/

	const viewpxwidth = block.width + block.subpanels.reduce((i, j) => i + j.leftpad + j.width, 0)

	const junctions = []
	for (const j of raw) {
		if (j.sv && j.chr == j.sv.mate.chr) {
			// same-chr sv, may need to swap start/stop
			if (j.start > j.sv.mate.start) {
				const p = j.start
				j.start = j.stop = j.sv.mate.start
				j.sv.mate.start = j.sv.mate.stop = p
				const q = j.strand
				j.strand = j.sv.mate.strand
				j.sv.mate.strand = q
			}
		}

		const e = j2block(j, block, viewpxwidth)
		if (e) {
			console.log(
				'junction not in view range: ' +
					j.chr +
					':' +
					j.start +
					'-' +
					(j.sv ? j.sv.mate.chr + ':' + j.sv.mate.start : j.stop)
			)
			continue
		}
		junctions.push(j)
	}
	if (tk.data) {
		/*
		there has been old junctions, reserve old settings for transitioning on both X and Y
		*/
		const map = new Map()
		tk.data.forEach(j => map.set(j.chr + '.' + j.start + '.' + j.stop + '.' + j.strand, j))

		const pannedpx = Number.isInteger(block.pannedpx) ? block.pannedpx : 0
		for (const i of junctions) {
			const j = map.get(i.chr + '.' + i.start + '.' + i.stop + '.' + i.strand)
			if (j) {
				i.x = j.x + pannedpx
				i.axisy = j.axisy
			}
		}
	}
	if (junctions.length == 0) {
		return 'no junctions in view range'
	}
	tk.data = junctions
}

/* show a menu beside the hovered/clicked disc, on its right side by default,
or on its left side when the disc is within 200px of the right border of the viewport;
menu contents are added after this, so Menu.show() can't detect the overflow by itself
*/
function showTipBesideDisc(tip, event) {
	const p = event.target.getBoundingClientRect()
	tip.clear().show(p.right, p.top - 50)
	if (window.innerWidth - p.right < 200) {
		// same right-anchoring as in Menu.show(), so the menu's right edge is offsetX left of the disc
		tip.d.style('left', null).style('right', window.innerWidth - p.left - window.scrollX + tip.offsetX + 'px')
	}
}

/* "N junctions" for the left label, or "N/Total junctions" when the server reports the total in the file,
which includes the junctions filtered out e.g. by read count cutoff */
function junctionCountLabel(n, tk) {
	const total = tk.totalJunctionCount
	const hasTotal = Number.isInteger(total)
	return `${hasTotal ? n + '/' + total : n} junction${(hasTotal ? total : n) == 1 ? '' : 's'}`
}

function j2block(j, block, viewpxwidth) {
	let starthit
	let stophit
	{
		const l = block.seekcoord(j.chr, j.start)
		for (const hit of l) {
			if (hit.ridx != undefined && block.subpanels) {
				// hit in rglst and also has subpanels:
				if (hit.x < 0 || hit.x > block.width) {
					// hit position is actually out of block range, do not use it
					continue
				}
			}
			starthit = hit
		}
	}

	{
		const l = block.seekcoord(j.sv ? j.sv.mate.chr : j.chr, j.sv ? j.sv.mate.start : j.stop)
		for (const hit of l) {
			if (hit.ridx != undefined && block.subpanels) {
				if (hit.x < 0 || hit.x > block.width) {
					continue
				}
			}
			stophit = hit
		}
	}

	// an unmapped end, e.g. sv mate on a chr not in view, counts as out of view range
	const startMapped = !!starthit,
		stopMapped = !!stophit
	if (starthit) {
		if (!stophit) {
			stophit = starthit // stop not mapped, use start
		}
	} else {
		if (stophit) {
			starthit = stophit
		} else {
			return true
		}
	}

	const startout = !startMapped || starthit.x < 0 || starthit.x > viewpxwidth
	const stopout = !stopMapped || stophit.x < 0 || stophit.x > viewpxwidth
	if (startout && stopout) {
		// both start/stop are out of view range, drop
		return true
	}

	// flag the end out of view range, to highlight its coordinate in showOneJunction()
	j.startOut = startout
	j.stopOut = stopout
	j.x0 = starthit.x
	j.x1 = stophit.x
	j.x = (j.x0 + j.x1) / 2 // adjusted by force layout
	j._x = j.x // constant
	return false
}

/* y of a junction, see tk.rows.jug.yAxisKey in renderTk(); on the PSI axis, 0 for a junction without a PSI */
function yValue(j, tk) {
	if (tk.rows.jug.yAxisKey == 'psi') return Number.isFinite(j.psi) ? j.psi : 0
	return tk.rows.jug.yAxisKey ? j[tk.rows.jug.yAxisKey] : 0
}

/* y of junctions: median read count for junctions from the server, PSI for a track with tk.diffSplice, or the
difference of the groups' shares for junctions tested between groups (tk.groupTw)
for custom junctions, the first that every junction has of -log10 p, |ΔPSI| and median read count,
otherwise none and all are at the bottom
*/
function getYAxisKey(data, tk) {
	// junctions tested between two groups, see setGroupTest() in tk.js
	if (data.groups) return 'absDeltaPsi'
	/* a track with PSI may be at the PSI of the junctions, see tk.yAxis; at their read count when the PSI could not be
	read, see tk.psiError, as every junction would be at 0 */
	if (!tk.custom_data) return tk.diffSplice && !tk.psiError ? tk.yAxis : 'medianReadCount'
	if (data.junctions.every(j => Number.isFinite(j.negLog10p))) return 'negLog10p'
	if (data.junctions.every(j => Number.isFinite(j.absDeltaPsi))) return 'absDeltaPsi'
	return Number.isFinite(data.maxReadCount) ? 'medianReadCount' : undefined
}

/* title of the y axis, to tell PSI, significance, effect size or the difference of the groups' shares from read count,
as junctions look the same with either; none for read count */
function getYAxisTitle(yAxisKey, tk) {
	if (yAxisKey == 'psi') return 'PSI'
	// junctions tested between groups: the difference of the groups' shares of the junction's gene, see setGroupTest()
	if (yAxisKey == 'absDeltaPsi' && tk.groupTw && !tk.custom_data) return '|Δ share|, points'
	if (yAxisKey == 'negLog10p') return '-log10(p)'
	if (yAxisKey == 'absDeltaPsi') return '|ΔPSI|'
}

/* top of the linear y axis: 1 for PSI, so that the tracks of two groups compare; the largest |ΔPSI| or difference of
the groups' shares, or 1 if all are 0; at least 1 for other values */
function getYDomainMax(yAxisKey, values) {
	if (yAxisKey == 'psi') return 1
	const max = Math.max(0, ...values)
	return yAxisKey == 'absDeltaPsi' ? max || 1 : Math.max(1, max)
}

/* top of the y range: a disc is centered at its value, so a disc less than its radius from the top of the axis
would go above it; lower the top by the largest radius of those, or 0 for none. needs the domain of
tk.rows.jug.yscale, and j.radius2 */
function getYRangeTop(tk) {
	const y = tk.rows.jug.yscale.range([tk.rows.jug.axisheight, 0])
	return tk.data.reduce((top, j) => (y(yValue(j, tk)) < j.radius2 ? Math.max(top, j.radius2) : top), 0)
}

function setColor(tk) {
	for (const j of tk.data) {
		// remove prior color, as color may be reassigned by switching infoFilter and then calling renderTk()
		delete j.color
		// with tk.deltaPsiGroups, a junction with PSI of both groups is colored by the group with higher PSI
		const d = tk.deltaPsiGroups && j.psi_case != null && j.psi_control != null ? j.psi_case - j.psi_control : 0
		j.higherPsiIn = d > 0 ? 'case' : d < 0 ? 'control' : undefined
		if (j.higherPsiIn) {
			j.color = tk.deltaPsiGroups[j.higherPsiIn].color
		} else if (tk.deltaPsiGroups || (tk.custom_data && !j.types.length)) {
			j.color = tk.deltaPsiGroups?.noneColor || '#858585'
		} else {
			j.color = JTypes[j.types[0]]?.color
			if (j.color == undefined) throw new Error('unknown j.type')
		}
	}
}

function set_jug(d) {
	return 'translate(' + d.x + ',0)'
}
function set_leg_x1(d) {
	return d.x0 - d.x
}
function set_leg_x2(d) {
	return d.x1 - d.x
}
function set_stem_y2(d, tk) {
	return tk.rows.jug.neckheight + tk.rows.jug.axisheight - tk.rows.jug.yscale(d.medianReadCount)
}
function set_jug2(d, tk) {
	return `translate(0,${jugDirection(tk) * (tk.rows.jug.legheight + tk.rows.jug.neckheight + d.axisy)})`
}

/* the y direction from the feet of a junction to its disc: -1 for up, or 1 for down with tk.pointDown, which draws
the junctions upside down, as a mirror image: the feet at the top, then the legs, the necks, and the axis, which
increases downward. e.g. for contrasting the junctions of two sample groups, the track of one above the other.
the layout is the same either way, as j.axisy, in px from the start of the axis, and tk.rows.jug.yscale, in px from
the end of the axis; only the drawing is flipped */
function jugDirection(tk) {
	return tk.pointDown ? 1 : -1
}

/* tk.rows.jug.yscale for the y in the section of the junctions, from its top, as for the axis and the hover boxplot:
the same with the axis at the top, and its mirror image with tk.pointDown */
function sectionYscale(tk) {
	const { yscale, height } = tk.rows.jug
	return tk.pointDown ? yscale.copy().range(yscale.range().map(y => height - y)) : yscale
}

function set_all(tk) {
	// must update axisy to current value
	const mg = tk.rows.jug
	tk.data.forEach(j => (j.axisy = mg.axisheight - mg.yscale(yValue(j, tk))))

	const dur = 500
	const dir = jugDirection(tk)
	mg.g
		.selectAll('.sja_jug_leg1')
		.transition()
		.duration(dur)
		.attr('y2', dir * mg.legheight)
		.attr('x1', d => set_leg_x1(d))
	mg.g
		.selectAll('.sja_jug_leg2')
		.transition()
		.duration(dur)
		.attr('y1', dir * mg.legheight)
		.attr('x2', d => set_leg_x2(d))
	mg.g
		.selectAll('.sja_jug_jug2')
		.transition()
		.duration(dur)
		.attr('transform', d => set_jug2(d, tk))
	/*
	mg.g.selectAll('.sja_jug_rim')
		.transition().duration(dur)
		.attr('fill-opacity',(d)=> set_rim(d))
		*/
	mg.g
		.selectAll('.sja_jug')
		.transition()
		.duration(dur)
		.attr('transform', d => set_jug(d))
	mg.g
		.selectAll('.sja_jug_stem')
		.transition()
		.duration(dur)
		.attr('y2', d => -dir * (mg.neckheight + d.axisy))
}

function doForceLayout(tk, block, viewpxwidth) {
	// may return promise
	const nodes = [] // nodes in simulation
	let sumdiscwidth = 0 // sum of disc width, for comparing with view range width
	tk.data.map(j => {
		let tox // ideal x
		if (j.x0 < 0) {
			// left foot out of range
			tox = j.x1 - j.radius2 * 2
		} else if (j.x1 > viewpxwidth) {
			// right foot out
			tox = j.x0 + j.radius2 * 2
		} else {
			tox = j._x
		}
		nodes.push({
			junction: j,
			tox: tox,
			x: tox,
			y: tk.rows.jug.axisheight - tk.rows.jug.yscale(yValue(j, tk))
		})
		sumdiscwidth += j.radius2 * 2
	})

	// must sort nodes, must apply index by ascending order!!
	nodes.sort((i, j) => i.tox - j.tox)
	nodes.forEach((n, i) => (n.index = i))

	const collidestrength = sumdiscwidth <= viewpxwidth ? 1 : viewpxwidth / sumdiscwidth

	return new Promise((resolve, reject) => {
		d3force
			.forceSimulation(nodes)
			.force(
				'y',
				d3force
					.forceY(d => {
						return tk.rows.jug.axisheight - tk.rows.jug.yscale(yValue(d.junction, tk))
					})
					.strength(1)
			)
			.force('x', d3force.forceX(d => d.tox).strength(0.1))
			.force(
				'collide',
				d3force
					.forceCollide(d => {
						return d.junction.radius2 + 2
					})
					.strength(collidestrength)
			)
			.alphaMin(0.5)
			.on('end', () => {
				nodes.forEach(n => {
					n.junction.x = n.x
				})
				resolve()
			})
	})
}

function mouseoverSpanBackground(j, tk, block, viewpxwidth) {
	/*
	in genome mode, j.x0 is on left, j.x1 is on right
	in gm mode of reverse strand gene, j.x1 is on left, j.x0 is on right
	*/

	let xleft = Math.min(j.x0, j.x1)
	let xright = Math.max(j.x0, j.x1)

	if (block.usegm && block.usegm.strand == '-') {
		xleft = j.x1
		xright = j.x0
	}

	if (xleft >= 0 && xright <= viewpxwidth) {
		// two feet within view range
		block.cursorhlbar
			.attr('x', block.leftheadw + block.lpad + xleft)
			.attr('y', 0)
			.attr('width', xright - xleft)
			.attr('height', block.totalheight())
			.attr('fill', 'url(#' + tk.gradient4spanBackground.mid.id + ')')
		return
	}

	// one foot is out of view range

	const boxwidth = 50

	if (xleft >= 0) {
		block.cursorhlbar
			.attr('x', block.leftheadw + block.lpad + xleft)
			.attr('fill', 'url(#' + tk.gradient4spanBackground.left.id + ')')
	} else {
		block.cursorhlbar
			.attr('x', block.leftheadw + block.lpad + xright - boxwidth)
			.attr('fill', 'url(#' + tk.gradient4spanBackground.right.id + ')')
	}
	block.cursorhlbar.attr('y', 0).attr('width', boxwidth).attr('height', block.totalheight())
}

function mouseoverBoxplot(j, tk) {
	// mouse over disc show boxplot for read count, only on a read count axis: on another, e.g. the Δ share of a group test,
	// read counts placed by its scale land outside the track
	if (!j.readcountBoxplot || tk.rows.jug.yAxisKey != 'medianReadCount') return
	const color = 'black'
	// p95 is below p5 with tk.pointDown
	const yscale = sectionYscale(tk)
	const p5 = yscale(j.readcountBoxplot[0])
	const p25 = yscale(j.readcountBoxplot[1])
	const p50 = yscale(j.readcountBoxplot[2])
	const p75 = yscale(j.readcountBoxplot[3])
	const p95 = yscale(j.readcountBoxplot[4])
	const w = 10
	tk.pica.g.selectAll('*').remove()
	// tk.pica.g is not in the junctions' g, which renderHeatmap() moves down by the height of the heatmap
	tk.pica.g.attr('transform', 'translate(' + j.x + ',' + (locusHeatmapHeight(tk) + p50) + ')')
	const g = tk.pica.g.append('g').attr('transform', 'translate(' + (-5 - w - j.radius2) + ',0)')
	// v line
	g.append('line')
		.attr('x1', w / 2)
		.attr('x2', w / 2)
		.attr('y1', p95 - p50)
		.attr('y2', p5 - p50)
		.attr('stroke', color)
		.attr('shape-rendering', 'crispEdges')
	g.append('line')
		.attr('x1', 0)
		.attr('x2', w)
		.attr('y1', p5 - p50)
		.attr('y2', p5 - p50)
		.attr('stroke', color)
		.attr('shape-rendering', 'crispEdges')
	g.append('line')
		.attr('x1', 0)
		.attr('x2', w)
		.attr('y1', p95 - p50)
		.attr('y2', p95 - p50)
		.attr('stroke', color)
		.attr('shape-rendering', 'crispEdges')
	g.append('rect')
		.attr('y', Math.min(p25, p75) - p50)
		.attr('width', w)
		.attr('height', Math.abs(p25 - p75))
		.attr('stroke', color)
		.attr('fill', 'white')
		.attr('shape-rendering', 'crispEdges')
	// median
	if (Math.abs(p25 - p75) > 3) {
		g.append('line').attr('x2', w).attr('stroke', color).attr('shape-rendering', 'crispEdges')
	}
}

/////////////  __render ENDS

/************* __eventdiagram

exon skip or a5ss events, junctionB has a number of samples passing current filter from which median read count is generated on previous view-range request
to illustrate canonical junctionAlst, the same set of samples from junctionB should be used to find out median read count for each of them
thus the query
*/

function showOneJunction(j, tk, holder, block, isClickMenu = false) {
	const table = table2col({ holder, margin: '0px' })
	{
		const [t1, t2] = table.addRow()
		t1.text('Junction')
		const div = t2.append('div')
		// coordinate of a splice site out of view range is highlighted
		const pos = (text, out) =>
			out ? `<span style="background-color:black;color:white;padding:0px 2px;">${text}</span>` : text
		if (!j.sv || j.chr == j.sv.mate.chr) {
			// same chr
			const stop = j.sv ? j.sv.mate.start : j.stop
			div.html(
				bplen(Math.abs(j.start - stop)) +
					' <span style="font-size:.8em;">' +
					j.chr +
					':' +
					pos(j.start + 1, j.startOut) +
					'-' +
					pos(stop + 1, j.stopOut) +
					'</span>'
			)
		} else {
			// inter-chr sv
			div.html(
				'<span style="font-size:.8em;">' +
					pos(j.chr + ':' + (j.start + 1), j.startOut) +
					'-' +
					pos(j.sv.mate.chr + ':' + (j.sv.mate.start + 1), j.stopOut) +
					'</span>'
			)
		}
		// print all types in 2nd row
		const d2 = t2.append('div')
		if (j.strand) {
			d2.append('span') // strand
				.attr('class', 'sja_mcdot')
				.style('padding', '1px 5px')
				.style('background-color', '#555')
				.style('margin-right', '5px')
				.text(j.strand)
		}
		if (j.info.site) {
			d2.append('span') // strand
				.style('font-size', '.7em')
				.style('margin-right', '5px')
				.text(j.info.site)
		}
		for (const t of j.types) {
			d2.append('span')
				.attr('class', 'sja_mcdot')
				.style('padding', '1px 5px')
				.style('background-color', JTypes[t]?.color || 'black')
				.style('margin-right', '5px')
				.text(JTypes[t]?.name || '?')
		}
	}
	// optional fields of a custom junction
	if (Number.isFinite(j.p)) table.addRow('p-value', roundValueAuto(j.p))
	if (Number.isFinite(j.q)) table.addRow('q-value', roundValueAuto(j.q))
	// PSI, or with junctions tested between groups, each group's mean share of the junction reads of its gene, which
	// a junction has whether or not the difference is significant
	const [psiControl, psiCase] = j.groupShares || [j.psi_control, j.psi_case]
	if (j.groupShares || 'psi_control' in j || 'psi_case' in j) {
		// the shares of a gene's junction reads as percentages, PSI as it is
		const psi = v => (v == null ? 'NA' : j.groupShares ? `${roundValueAuto(v * 100)}%` : roundValueAuto(v))
		const label = j.gene ? `Share of ${j.gene} junction reads` : tk.deltaPsiGroups?.label || 'PSI'
		table.addRow(`${label}, ${tk.deltaPsiGroups?.control.name || 'control'}`, psi(psiControl))
		table.addRow(`${label}, ${tk.deltaPsiGroups?.case.name || 'case'}`, psi(psiCase))
		if (psiControl != null && psiCase != null)
			table.addRow(
				j.groupShares ? 'Difference' : 'ΔPSI',
				j.groupShares
					? `${roundValueAuto((psiCase - psiControl) * 100)} percentage points`
					: roundValueAuto(psiCase - psiControl)
			)
	}
	/* a junction that is an intron tested by the analysis of tk.diffSplice, 
	   matched by start, stop and strand: the PSI that leafcutter fitted for the track's group */
	if ('psi' in j) {
		table.addRow('PSI', j.psi == null ? 'NA' : roundValueAuto(j.psi))
		if (j.events) table.addRow('Event', j.events)
		if (j.splicing_class) table.addRow('Splicing class', j.splicing_class)
	}
	let samplesCell // shows the buttons of the term of the read count of each sample, when there are samples
	if (Number.isFinite(j.medianReadCount)) {
		const [t1, t2] = table.addRow()
		if (!(j.sampleCount > 1)) {
			t1.text('Sample')
			const sndiv = t2.append('div')
			sndiv.text(j.sampleName || 'single sample')
			t2.append('div').html(j.medianReadCount + ' <span style="font-size:.7em">read count</span>')
		} else {
			t1.text('Samples')
			t2.append('div').html(`${j.sampleCount} <span style="font-size:.7em">samples</span>
			<br>${j.medianReadCount} <span style="font-size:.7em">median read count</span>`)
		}
		samplesCell = t2
	}
	if (isClickMenu && tk.massApp) {
		const buttonCell = samplesCell ? samplesCell.append('div') : table.addRow()[1]
		// with the group test, Details also shows the share of the gene's junction reads that was tested
		const share =
			tk.groupTw && j.gene && tk.groupRegion ? makeJunctionTerm(j, junctionShareMeasure, tk.groupRegion) : null
		addTermButtons(buttonCell, tk, makeJunctionTerm(j), 'sjpp-junction', share)
	}
	// whether the samples with the junction have a mutation at the locus, see compareMutation.ts
	if (isClickMenu && samplesCell) mayAddCompareMutationButton(samplesCell.append('div'), makeJunctionTerm(j), tk, block)
	if (j.IR) {
		// of the samples above, those retaining the intron between the two ends of this junction
		const [t1, t2] = table.addRow()
		t1.text('Intron retention')
		const n = j.IR.sampleCount
		t2.append('div').html(`${n} <span style="font-size:.7em">sample${n > 1 ? 's' : ''}</span>`)
		t2.append('div').html(
			`${roundValueAuto(j.IR.medianRatio)} <span style="font-size:.7em">${n > 1 ? 'median ' : ''}IR ratio</span>`
		)
		// a term of the IR ratio of each sample, rather than its read count
		if (isClickMenu && tk.massApp) addTermButtons(t2.append('div'), tk, makeJunctionTerm(j, JT_ir), 'sjpp-junction-ir')
	}

	const type2elst = new Map() // k: event.type, v: list of events of that type
	for (const e of j.info?.events || []) {
		// an intron retention event is shown by the type above and by j.IR, it has no gene or isoform to list
		if (e.type == JT_ir) continue
		if (!type2elst.has(e.type)) type2elst.set(e.type, [])
		type2elst.get(e.type).push(e)
	}

	// an end of the junction mapped to a gene, of the free diagram of a junction without event, see showJunctionDiagram()
	const endInGene = ['exonleft', 'exonleftin', 'intronleft', 'exonright', 'exonrightin', 'intronright'].some(
		k => j.info?.[k]?.length
	)
	const hasDiagram = type2elst.size > 0 || endInGene
	if (!isClickMenu) {
		/* no events on hover, whose types are shown above: their gene and isoforms say little, and an event diagram
		requests the read counts of its other junctions, of which a gene of many isoforms may have many */
		if (hasDiagram)
			holder.append('div').style('font-size', '.7em').style('opacity', 0.7).text('Click the junction to show diagrams.')
		return
	}
	for (const [type, elst] of type2elst) {
		if (type == JT_mxe) listMxeEvents(elst, table, j, tk, block)
		else listAllEvents(elst, table, j, tk, block)
	}
	if (type2elst.size == 0 && j.info && Object.keys(j.info).length) {
		// no events. it's either canonical or not annotated, show free diagram
		const [t1, t2] = table.addRow()
		t1.text('Diagram')
		showJunctionDiagram(j, tk, t2)
	}
}

/* measure: optional, JT_ir for a term of the IR ratio of each sample, or junctionShareMeasure for its share of the reads of
its gene's junctions in region (j.gene, as the group test takes it), see JunctionTerm.measure; absent for its read count.
The id and name tell the terms of a junction apart */
export function makeJunctionTerm(j, measure, region) {
	const position = `${j.chr}:${j.start + 1}-${j.stop + 1}`
	const term = {
		type: TermTypes.JUNCTION,
		id: `${j.chr}:${j.start}-${j.stop}:${j.strand}`,
		name: j.name || `${position} (${j.strand})`,
		chr: j.chr,
		start: j.start,
		stop: j.stop,
		strand: j.strand,
		info: j.info || {}
	}
	if (measure == JT_ir) {
		term.measure = JT_ir
		term.id += `:${JT_ir}`
		term.name += ' IR ratio'
	} else if (measure == junctionShareMeasure) {
		if (!j.gene || !region) throw new Error('a junction share term needs the gene and region')
		term.measure = junctionShareMeasure
		term.gene = j.gene
		term.region = { chr: region.chr, start: region.start, stop: region.stop }
		term.id += `:${junctionShareMeasure}`
		term.name += `, % of ${j.gene} junction reads`
	} else if (measure) {
		throw new Error(`invalid junction term measure='${measure}'`)
	}
	return term
}

/* Details opens a summary plot of the term, and before it one of shareTerm when given; Select adds the term as a custom
term, to be found in the term picker. testidPrefix: of the data-testid of the buttons */
function addTermButtons(holder, tk, term, testidPrefix, shareTerm = null) {
	holder
		.append('button')
		.attr('data-testid', `${testidPrefix}-details`)
		.text('Details')
		.on('click', async () => {
			tk.itemtip.hide()
			/* with the groups the junctions are tested between: the junction's read count per group, and over it, as the
			newest plot shows first, its share of the gene's junction reads, the value the track tests. They can differ, e.g.
			a start whose reads do not change while the rest of the gene's rise */
			// beside the share, the read count says what it is
			const counts = shareTerm ? { ...term, name: `${term.name}, read count` } : term
			for (const t of [counts, shareTerm]) {
				if (!t) continue
				await tk.massApp.dispatch({
					type: 'plot_create',
					config: {
						chartType: 'summary',
						// read for the sample types the track shows, chosen in the genome browser's sample type row
						term: { term: tk.sampleTypes ? withSampleTypes(t, tk) : t, q: { mode: 'continuous' } },
						...(tk.groupTw ? { term2: structuredClone(tk.groupTw) } : {})
					}
				})
			}
		})
	holder
		.append('button')
		.attr('data-testid', `${testidPrefix}-select`)
		.text('Select')
		.on('click', async event => {
			await addJunctionCustomTerm(tk, [term], event.currentTarget, msgDiv)
		})
	const msgDiv = holder.append('div').style('font-size', '.7em')
}

function showJunctionDiagram(j, tk, holder) {
	/* a junction with no known event, show diagram with respect to either end mapping to gene
	here just use first isoform
	TODO allow choosing an isoform/event
	if start/stop are on same gene, render using one function
	if no different genes, show with another  function
	*/
	if (typeof j.info != 'object' || Object.keys(j.info).length == 0) {
		// either missing j.info, or is empty object
		return
	}

	const leftgenes = new Map()
	if (j.info.exonleft) j.info.exonleft.forEach(i => leftgenes.set(i.isoform, { gene: i.gene, strand: i.strand }))
	if (j.info.exonleftin) j.info.exonleftin.forEach(i => leftgenes.set(i.isoform, { gene: i.gene, strand: i.strand }))
	if (j.info.intronleft) j.info.intronleft.forEach(i => leftgenes.set(i.isoform, { gene: i.gene, strand: i.strand }))

	const rightgenes = new Map()
	if (j.info.exonright) j.info.exonright.forEach(i => rightgenes.set(i.isoform, { gene: i.gene, strand: i.strand }))
	if (j.info.exonrightin) j.info.exonrightin.forEach(i => rightgenes.set(i.isoform, { gene: i.gene, strand: i.strand }))
	if (j.info.intronright) j.info.intronright.forEach(i => rightgenes.set(i.isoform, { gene: i.gene, strand: i.strand }))

	let isoform // the one with both start/stop in it
	let strand

	if (leftgenes.size) {
		if (rightgenes.size) {
			// start/stop both in genes
			for (const [n, a] of leftgenes) {
				if (rightgenes.has(n)) {
					isoform = n
					strand = a.strand
					break
				}
			}
		} else {
			// stop not in a gene, use start
			const a = [...leftgenes][0]
			isoform = a[0]
			strand = a[1].strand
		}
	} else if (rightgenes.size) {
		// start not in a gene, use stop
		const a = [...rightgenes][0]
		isoform = a[0]
		strand = a[1].strand
	}

	if (isoform) {
		if (strand != '+' && strand != '-') {
			holder.text('unknown strand for ' + isoform)
			return
		}
		import('../src/spliceevent.noeventdiagram').then(p => {
			p.samegene({
				isoform: isoform,
				reverse: strand == '-',
				ongene: j.info,
				holder: holder
			})
		})
		return
	}

	// here start/stop are on different genes
	import('../src/spliceevent.noeventdiagram').then(p => {
		p.differentgenes({
			ongene: j.info,
			holder: holder
		})
	})
}

function showEventdiagram_a53ss(j, e, tk, holder, block) {
	// a5ss, a3ss
	const e2 = {
		junctionB: {
			start: j.start,
			stop: j.stop,
			strand: j.strand,
			v: j.medianReadCount
		},
		a5ss: e.type == JT_a5ss,
		a3ss: e.type == JT_a3ss,
		altinintron: e.altinintron,
		altinexon: e.altinexon,
		frame: e.frame,
		exon5idx: e.exon5idx,
		strand: e.strand,
		sitedist: e.sitedist
	}
	const otherJs = []
	if (e.junctionA) {
		e2.junctionA = { start: e.junctionA.start, stop: e.junctionA.stop, strand: e.junctionA.strand, v: '...' }
		const aj = structuredClone(e.junctionA)
		aj.name = `E${e.exon5idx + 1}-E${e.exon5idx + 1 + 1}`
		otherJs.push(aj)
	}

	mayGroupSelect(tk, block, j, otherJs, `${e.gene} ${e.isoform} E${e.exon5idx + 1} ${e.type}`, holder)

	import('../src/spliceevent.a53ss.diagram').then(p => {
		const text = p.default({
			event: e2,
			holder: holder
		})
		if (!text) return
		setTimeout(() => {
			if (text.node().getBoundingClientRect().top == 0) return
			const strandA = e.junctionA.strand
			fetchReadcount4junctionAbyjunctionBsamples(
				tk,
				block,
				j,
				new Map([[e.junctionA.start + '.' + e.junctionA.stop + '.' + strandA, text]]),
				[[e.junctionA.start, e.junctionA.stop, strandA]]
			)
		}, 1000)
	})
}

function showEventdiagram_skipalt_fetchreadcount(j, e, tk, holder, block) {
	/*
	j is the junctionB of this event
	event is as from j.info.spliceEvent, either skip or alt
	*/
	const e2 = {
		gm: {
			// confirm if can delete
			name: e.gene,
			isoform: e.isoform
		},
		junctionB: {
			data: [{ v: j.medianReadCount }]
		},
		skippedexon: e.skippedexon,
		isskipexon: e.type == JT_exonskip,
		isaltexon: e.type == JT_exonaltuse,
		frame: e.frame,
		junctionAlst: [],
		color: '#99004d'
	}

	const otherJs = []

	/* e.skippedexon[] is an array of one or more 0-based exon index, in 5'->3' order of the isoform
	convert to 1-based exon number of the first and last skipped exon, for naming junctions by the pair of
	exons they join, e.g. exon 3 skipping gives "E2-E4" for junction B, and "E2-E3"/"E3-E4" for junction A
	*/
	const firstSkipped = Math.min(...e.skippedexon) + 1
	const lastSkipped = Math.max(...e.skippedexon) + 1

	if (e.junctionAlst) {
		/* the canonical junctions skipped by junction B, ordered 5'->3' and with missing ones kept as null,
		thus array index tells which pair of exons a junction joins:
		idx0 joins E(firstSkipped-1) and E(firstSkipped), and the last one joins E(lastSkipped) and E(lastSkipped+1)
		*/
		for (const [i, jA] of e.junctionAlst.entries()) {
			if (jA) {
				const aj = structuredClone(jA)
				aj.name = `E${firstSkipped - 1 + i}-E${firstSkipped + i}`
				otherJs.push(aj)
				jA.data = [{ v: '...' }]
				e2.junctionAlst.push(jA)
				continue
			}
			// this canonical junction is missing from data; must keep the slot as the diagram indexes
			// junctionAlst[] by exon position and draws a dashed junction for a null
			e2.junctionAlst.push(null)
		}
	}
	if (e.up1junction) {
		// junction upstream of the first skipped exon
		const uj = structuredClone(e.up1junction)
		uj.name = `E${firstSkipped - 2}-E${firstSkipped - 1}`
		otherJs.push(uj)
		e.up1junction.data = [{ v: '...' }] // needed for read count fetching in diagram
		e2.up1junction = e.up1junction
	}
	if (e.down1junction) {
		// junction downstream of the last skipped exon
		const dj = structuredClone(e.down1junction)
		dj.name = `E${lastSkipped + 1}-E${lastSkipped + 2}`
		otherJs.push(dj)
		e.down1junction.data = [{ v: '...' }]
		e2.down1junction = e.down1junction
	}

	const jc = structuredClone({
		// duplicate j.info{} just in case
		chr: j.chr,
		start: j.start,
		stop: j.stop,
		strand: j.strand,
		info: j.info
	})
	// junction B joins the exons flanking the skipped ones
	jc.name = `E${firstSkipped - 1}-E${lastSkipped + 1}`
	mayGroupSelect(
		tk,
		block,
		jc,
		otherJs,
		`${e.gene} ${e.isoform} ${e.skippedexon.map(i => 'E' + (i + 1)).join(',')} ${e.type}`,
		holder
	)

	import('../src/spliceevent.exonskip.diagram').then(p => {
		const [junction2readcounttext, junctionlst] = p.default({
			event: e2,
			holder: holder,
			nophrase: true
		})
		setTimeout(() => {
			// if the diagram already disappears, don't make query
			for (const [k, text] of junction2readcounttext) {
				if (text.node().getBoundingClientRect().top == 0) {
					return
				}
			}
			fetchReadcount4junctionAbyjunctionBsamples(tk, block, j, junction2readcounttext, junctionlst)
		}, 1000)
	})
}

/*
mainJ:
	the one with event and already has j.info
otherJs[]:
	array of auxiliary junctions from the mainJ event and lacks .chr, .info
grouplabel:
	human readable label of the event
*/
function mayGroupSelect(tk, block, mainJ, otherJs, eventlabel, holder) {
	if (!tk.massApp) return

	// assuming otherJs are all canonical junctions!
	for (const j of otherJs) {
		j.chr = mainJ.chr
		j.info = {
			type: JT_canonical
		}
	}

	holder
		.append('button')
		.attr('data-testid', 'sjpp-junction-select')
		.text(`Select ${otherJs.length + 1} junctions`)
		.on('click', async event => {
			await addJunctionCustomTerm(
				tk,
				[makeJunctionTerm(mainJ), ...otherJs.map(o => makeJunctionTerm(o))],
				event.currentTarget,
				msgDiv,
				eventlabel
			)
		})
	const msgDiv = holder.append('div').style('font-size', '.7em')
}

async function addJunctionCustomTerm(tk, junctions, button, msgDiv, eventlabel) {
	await tk.massApp.dispatch({
		type: 'add_customTerm',
		// read for the sample types the track shows, as Details is
		obj: makeJunctionCustomTerm(junctions, eventlabel, tk)
	})
	button.remove()
	msgDiv.text(
		eventlabel
			? `${junctions.length} junctions can now be found through variable selection under ${eventlabel}.`
			: 'This junction can now be found through variable selection.'
	)
}

// only in the click menu, see showOneJunction()
function listAllEvents(lst, table, j, tk, block) {
	if (lst.length == 1) {
		const [t1, t2] = table.addRow()
		const e = lst[0]
		t1.append('div').text(e.gene)
		t1.append('div').text(e.isoform).style('font-size', '.8em')
		showEvent(j, e, tk, t2, block)
		return
	}

	// multiple events
	// for events on different isoform that may be showing identical events, group them
	const map = new Map() // k: stringified event less isoform, v: isoform
	for (const e of lst) {
		const f = structuredClone(e)
		const v = e.isoform
		delete f.isoform
		const key = JSON.stringify(f)
		if (map.has(key)) map.get(key).push(e.isoform)
		else map.set(key, [e.isoform])
	}
	for (const [key, isolst] of map) {
		const eo = JSON.parse(key)

		eo.isoform = isolst[0] // hack! add back so it can get printed as eventlabel in mayGroupSelect()

		const [t1, t2] = table.addRow()
		t1.append('div').text(eo.gene)
		{
			const s = isolst.length >= 5 ? 0.7 : 0.8
			for (const i of isolst)
				t1.append('div')
					.text(i)
					.style('font-size', s + 'em')
		}
		showEvent(j, eo, tk, t2, block)
	}
}

/* the mxe events of a junction, one row each. An event lists the isoforms of each of its paths, shown in its diagram,
so the events are not grouped by isoform as in listAllEvents(), but merged when their paths are the same. The read
counts of the other junctions of all the events are requested once, as a junction can be in more than one path and
event; and so are the gene models that number the exons */
function listMxeEvents(lst, table, j, tk, block) {
	const key2texts = new Map() // k: junctionKey() of a junction other than j, v: its read count <text> of all diagrams
	const otherJs = new Map() // same keys, v: [start, stop, strand]
	const exonBoxes = [] // of all diagrams
	const genes = new Set()
	for (const e of mergeMxeEvents(lst)) {
		const [t1, t2] = table.addRow()
		t1.append('div').text(e.gene)
		t1.append('div')
			.style('font-size', '.8em')
			.text(`${e.paths?.length || 0} alternative exons`)
		let layout
		try {
			layout = getMxeLayout(e, j)
		} catch (err) {
			t2.text(err.message || err)
			continue
		}
		// the isoform of the junction's own path tells the events of a junction apart
		mayGroupSelect(
			tk,
			block,
			j,
			layout.others.map(o => ({ ...o })),
			[e.gene, layout.rows[0].isoforms[0], e.type].filter(Boolean).join(' '),
			t2
		)
		const diagram = renderMxeDiagram(layout, j, t2)
		exonBoxes.push(...diagram.exonBoxes)
		genes.add(e.gene)
		for (const o of layout.others) otherJs.set(junctionKey(o), [o.start, o.stop, o.strand])
		for (const [key, texts] of diagram.countTexts) {
			if (!key2texts.has(key)) key2texts.set(key, [])
			key2texts.get(key).push(...texts)
		}
	}
	if (exonBoxes.length) showMxeExonNumbers(exonBoxes, genes, block)
	if (!otherJs.size) return
	setTimeout(() => {
		// if the diagrams already disappear, don't make query
		const junction2readcounttext = new Map()
		for (const [key, texts] of key2texts) {
			if (texts[0].getBoundingClientRect().top == 0) return
			// one selection of all the <text> of a junction, so that its read count shows in each
			junction2readcounttext.set(key, d3selectAll(texts))
		}
		fetchReadcount4junctionAbyjunctionBsamples(tk, block, j, junction2readcounttext, [...otherJs.values()])
	}, 1000)
}

/* a mxe event has the position of its exons but not their number in an isoform: that is from the gene models of the
isoforms of its gene. exonBoxes: of the diagrams, see setExonNumbers(). A diagram is left without numbers on error */
async function showMxeExonNumbers(exonBoxes, genes, block) {
	try {
		for (const gene of genes) {
			const data = await dofetch3('genelookup', { body: { genome: block.genome.name, input: gene, deep: 1 } })
			if (data.error) throw new Error(data.error)
			if (Array.isArray(data.gmlst)) setExonNumbers(exonBoxes, data.gmlst)
		}
	} catch (e) {
		console.error(e.message || e)
	}
}

function showEvent(j, e, tk, holder, block) {
	if (e.type == JT_exonskip || e.type == JT_exonaltuse) {
		showEventdiagram_skipalt_fetchreadcount(j, e, tk, holder, block)
	} else if (e.type == JT_a5ss || e.type == JT_a3ss) {
		showEventdiagram_a53ss(j, e, tk, holder, block)
	}
}

/*
query server to get median read count for display for these junctions
over the same group of sample

jB: junction B
jAlst: [ [start,stop] ]
junction2readcounttext: svg text for printing median read count for each A junction
*/
async function fetchReadcount4junctionAbyjunctionBsamples(tk, block, jB, junction2readcounttext, jAlst) {
	const [body, headers] = getParameter(tk, block)
	delete body.rglst
	delete body.hiddenTypes
	body.junctionB = { chr: jB.chr, start: jB.start, stop: jB.stop, strand: jB.strand }
	body.junctionAposlst = jAlst
	try {
		const data = await dofetch3('termdb/junctions/AbyB', { body, headers })
		if (data.error) throw new Error(data.error)
		if (!Array.isArray(data.lst)) throw new Error('.lst[] missing')
		for (const j of data.lst) {
			/*
			.start
			.stop
			.v
			*/
			const key = j.start + '.' + j.stop + '.' + j.strand
			if (junction2readcounttext.has(key)) {
				junction2readcounttext.get(key).text(j.v)
			}
		}
	} catch (e) {
		console.error(e.message || e)
	}
}

/////////////// __eventdiagram ENDS

async function queryOneJunction(j, tk, block, holder) {}

function get_list_cells(table) {
	return [
		table
			.append('div')
			.style('width', '100%')
			.style('padding', '5px 20px 5px 0px')
			.style('border-bottom', 'solid 1px #ededed'),
		table
			.append('div')
			.style('width', '100%')
			.style('border-bottom', 'solid 1px #ededed')
			.style('padding', '5px 20px 5px 0px')
	]
}
