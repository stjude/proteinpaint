import { select } from 'd3-selection'
import { make_radios } from '#dom'
import { mclass, mclasscnvgain, mclasscnvloss, mclasssv } from '#shared/common.js'
import type { TrackMode } from '../../../mds3/trackMode.ts'

type TrackModeRadiosOpts = {
	mode: TrackMode
	/** set when the track cannot have one row per sample for now: tells why */
	noSampleRows?: string
	callback: (mode: TrackMode) => void
}

const width = 150,
	height = 60

const missense = mclass.M.color,
	nonsense = mclass.N.color,
	frameshift = mclass.F.color,
	gain = mclass[mclasscnvgain].color,
	loss = mclass[mclasscnvloss].color,
	sv = mclass[mclasssv].color

/** A radio button for each mode of the mutation track, with a cartoon of the track under it */
export function renderTrackModeRadios(holder, { mode, noSampleRows, callback }: TrackModeRadiosOpts) {
	const shownMode: TrackMode = noSampleRows ? 'byDatatype' : mode
	const radios = make_radios({
		holder,
		options: [
			{
				label: 'One row per sample',
				value: 'bySample',
				checked: shownMode == 'bySample',
				disabled: !!noSampleRows,
				title: noSampleRows,
				testid: 'sjpp-gb-mode-bysample'
			},
			{
				label: 'By data type',
				value: 'byDatatype',
				checked: shownMode == 'byDatatype',
				testid: 'sjpp-gb-mode-bydatatype'
			}
		],
		styles: { display: 'inline-block', padding: '0px 25px 3px 0px' },
		callback
	})
	if (noSampleRows) radios.divs.filter(d => d.disabled).attr('title', noSampleRows)
	// two columns, for the cartoon to line up with the text rather than with the button
	radios.labels
		.style('display', 'inline-grid')
		.style('grid-template-columns', 'auto auto')
		.style('column-gap', '4px')
		.style('justify-content', 'start')
	// without the leading space that make_radios() adds, which the gap replaces
	radios.labels.select('span').text(d => d.label)
	// in the label, so that a click on the cartoon chooses its mode too
	radios.labels.each(function (this: HTMLElement, d) {
		const svg = select(this)
			.append('svg')
			.attr('width', width)
			.attr('height', height)
			// the label says it
			.attr('aria-hidden', 'true')
			.style('grid-column', 2)
			.style('margin-top', '5px')
		if (d.value == 'bySample') drawSampleRows(svg)
		else drawDataTypes(svg)
	})
}

/** names at the left. In the row of each sample, a cross is a mutation, a bar is a CNV and a circle is a SV breakpoint */
function drawSampleRows(svg) {
	const pitch = 12,
		nameWidth = 24
	const rows: {
		bar?: [x1: number, x2: number, color: string]
		crosses?: [x: number, color: string][]
		circle?: number
	}[] = [
		{
			crosses: [
				[50, missense],
				[104, nonsense]
			]
		},
		{ bar: [30, 120, gain], crosses: [[62, missense]] },
		{ crosses: [[50, missense]], circle: 128 },
		{ bar: [72, 148, loss], crosses: [[92, frameshift]] },
		{ bar: [40, 84, loss], circle: 112 }
	]
	for (const [i, { bar, crosses = [], circle }] of rows.entries()) {
		const g = svg.append('g').attr('transform', `translate(0,${i * pitch + pitch / 2})`)
		const addRect = (x: number, w: number, h: number, color: string) =>
			g
				.append('rect')
				.attr('x', x)
				.attr('y', -h / 2)
				.attr('width', w)
				.attr('height', h)
				.attr('fill', color)
		addRect(0, nameWidth - 4, 3, '#aaa')
		addRect(nameWidth, width - nameWidth, pitch - 2, '#f3f3f3')
		if (bar) addRect(bar[0], bar[1] - bar[0], pitch - 2, bar[2])
		for (const [x, color] of crosses) {
			// as in the track, a white outline sets a cross apart from a bar
			for (const [stroke, strokeWidth] of [
				['white', 4],
				[color, 2]
			])
				g.append('path')
					.attr('d', `M${x - 3.5},-3.5l7,7m-7,0l7,-7`)
					.attr('stroke', stroke)
					.attr('stroke-width', strokeWidth)
		}
		if (circle) g.append('circle').attr('cx', circle).attr('r', 3.5).attr('fill', 'white').attr('stroke', sv)
	}
}

/** lollipops of mutations and SV, over the bars of CNV */
function drawDataTypes(svg) {
	const baseline = 36
	const lollipops: [x: number, y: number, r: number, color: string][] = [
		[28, 10, 8, missense],
		[56, 20, 4, missense],
		[78, 15, 5, nonsense],
		[102, 20, 4, frameshift],
		[128, 13, 6, sv]
	]
	for (const [x, y, r, color] of lollipops) {
		svg.append('path').attr('d', `M${x},${y}V${baseline}`).attr('stroke', color)
		svg.append('circle').attr('cx', x).attr('cy', y).attr('r', r).attr('fill', color)
	}
	svg.append('path').attr('d', `M0,${baseline}H${width}`).attr('stroke', '#aaa')
	const bars: [x1: number, x2: number, y: number, color: string][] = [
		[8, 98, 42, gain],
		[50, 126, 48, loss],
		[18, 62, 54, loss]
	]
	for (const [x1, x2, y, color] of bars)
		svg
			.append('rect')
			.attr('x', x1)
			.attr('y', y)
			.attr('width', x2 - x1)
			.attr('height', 4)
			.attr('fill', color)
}
