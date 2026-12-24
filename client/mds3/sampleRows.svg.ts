import { mclass, dtsnvindel, dtsv, dtfusionrna } from '#shared/common.js'
import { table2col } from '#dom'
import { itemtable_oneItem, print_mname, printSvPair, table_cnv } from './itemtable'
import { getSamples, displaySampleTable } from './sampletable'
import { getItemColor, getBarY } from './sampleRows.shapes'
import { testIdPrefix } from './skewer.render.shapes'
import type { RowItem, SampleRow } from './sampleRows.data'
import type { RowLayout } from './sampleRows'

/*
draw one <g> per sample, whose items can be hovered over and clicked

********************** EXPORTED
drawSvgRows()
showItemMenu()
*/

const rowHoverColor = '#ddd'
// circles and crosses are at least this size, and extend out of a smaller row
const minMarkRadius = 2.5

export function drawSvgRows(rows: SampleRow[], layout: RowLayout, g, tk, block) {
	/* bars of all rows are below the circles and crosses of all rows, as these may extend into the rows next to it. outlines of
	crosses are in between, to not cover the crosses of other rows */
	const barsg = g.append('g')
	const outlinesg = g.append('g').attr('pointer-events', 'none')
	const marksg = g.append('g')
	const h = layout.pitch - layout.gap
	for (const [i, row] of rows.entries()) {
		const transform = `translate(0,${i * layout.pitch})`
		const rowg = barsg
			.append('g')
			.datum(row)
			.attr('transform', transform)
			.attr('data-testid', testIdPrefix + 'samplerow')
		const bg = rowg.append('rect').attr('width', block.width).attr('height', h).attr('fill', 'transparent')
		if (!layout.hasNames) {
			bg.on('mouseover', event => {
				tk.hovertip.clear().show(event.clientX, event.clientY)
				tk.hovertip.d.append('div').text(row.sampleName)
			}).on('mouseout', () => tk.hovertip.hide())
		}
		const rowMarksg = marksg.append('g').datum(row).attr('transform', transform)
		for (const holder of [rowg, rowMarksg]) {
			// these events also bubble up from the items
			holder.on('mouseover', () => bg.attr('fill', rowHoverColor)).on('mouseout', () => bg.attr('fill', 'transparent'))
		}
		const rowOutlinesg = outlinesg.append('g').attr('transform', transform)
		for (const item of row.items) {
			if (item.shape == 'cross') drawCrossOutline(item.x, h, rowOutlinesg)
			const { elem, highlight } = drawItem(item, row, h, item.shape == 'bar' ? rowg : rowMarksg, tk, block)
			elem
				.datum(item)
				.attr('data-testid', testIdPrefix + 'samplerow-' + item.shape)
				.on('mouseover', event => {
					highlight(true)
					showItemTip(event, item, row, tk)
				})
				.on('mouseout', () => {
					highlight(false)
					tk.hovertip.hide()
				})
				.on('click', event => showItemMenu(event, item, row, tk, block))
		}
	}
}

/* show details of one alteration, and the one sample of the row */
export async function showItemMenu(event, item: RowItem, row: SampleRow, tk, block) {
	if (tk.click_snvindel && item.m.dt == dtsnvindel) {
		tk.click_snvindel(item.m)
		return
	}
	tk.hovertip.hide()
	tk.itemtip.clear().show(event.clientX, event.clientY)
	const arg: any = { mlst: [item.m], tk, block, div: tk.itemtip.d }
	const wait = tk.itemtip.d.append('div').style('padding', '10px').text('Loading...')
	try {
		// item.m has no .occurrence, by which this does not list all samples that have the variant
		await itemtable_oneItem(arg)
		const samples = (await getSamples(arg)).filter(s => s.sample_id == row.sampleName)
		if (!samples.length) throw `Details of sample ${row.sampleName} not found`
		await displaySampleTable(samples, arg)
		wait.remove()
	} catch (e: any) {
		wait.text('Error: ' + (e.message || e))
		if (e.stack) console.log(e.stack)
	}
}

/* append one element to the row, and return it with a function to highlight it */
function drawItem(
	item: RowItem,
	row: SampleRow,
	h: number,
	holder,
	tk,
	block
): { elem: any; highlight: (on: boolean) => void } {
	const color = getItemColor(item.m, tk)
	if (item.shape == 'bar') {
		// clip so the bar doesn't go beyond block
		const x1 = Math.max(0, item.x1),
			x2 = Math.min(item.x2, block.width)
		const { y, height } = getBarY(item.lane, row.laneCount, h)
		const rect = holder
			.append('rect')
			.attr('x', x1)
			.attr('y', y)
			.attr('width', Math.max(1, x2 - x1))
			.attr('height', height)
			.attr('fill', color)
		return { elem: rect, highlight: on => rect.attr('stroke', on ? 'black' : null) }
	}
	const itemg = holder.append('g').attr('transform', `translate(${item.x},${h / 2})`)
	if (item.shape == 'circle') {
		const circle = itemg
			.append('circle')
			.attr('r', Math.max(minMarkRadius, h / 2))
			.attr('fill', color)
			.attr('fill-opacity', 0)
			.attr('stroke', color)
		return { elem: itemg, highlight: on => circle.attr('fill-opacity', on ? 1 : 0) }
	}
	const r = getCrossRadius(h)
	const cross = itemg.append('path').attr('d', getCrossPath(r)).attr('stroke', color).attr('stroke-width', 1.5)
	// cover to hover over
	itemg
		.append('rect')
		.attr('x', -r)
		.attr('y', -r)
		.attr('width', r * 2)
		.attr('height', r * 2)
		.attr('fill-opacity', 0)
	return { elem: itemg, highlight: on => cross.attr('stroke-width', on ? 3 : 1.5) }
}

/* white lines set a cross apart from a bar behind it */
function drawCrossOutline(x: number, h: number, holder) {
	holder
		.append('path')
		.attr('transform', `translate(${x},${h / 2})`)
		.attr('d', getCrossPath(getCrossRadius(h)))
		.attr('stroke', 'white')
		.attr('stroke-width', 3.5)
}

function getCrossRadius(h: number) {
	return Math.max(minMarkRadius, h / 2 - 0.5)
}

function getCrossPath(r: number) {
	return `M${-r},${-r}L${r},${r}M${-r},${r}L${r},${-r}`
}

function showItemTip(event, item: RowItem, row: SampleRow, tk) {
	const { m } = item
	tk.hovertip.clear().show(event.clientX, event.clientY)
	const table = table2col({ holder: tk.hovertip.d })
	{
		const [c1, c2] = table.addRow()
		c1.text(tk.mds.termdbConfig.lollipop?.sample || 'Sample')
		c2.text(row.sampleName)
	}
	if (m.dt == dtsnvindel) {
		const [c1, c2] = table.addRow()
		c1.text('Mutation')
		print_mname(c2, m)
	} else if (m.dt == dtsv || m.dt == dtfusionrna) {
		const [c1, c2] = table.addRow()
		c1.text(mclass[m.class].label)
		printSvPair(m.pairlst[0], c2)
	} else {
		table_cnv({ mlst: [m], tk }, table)
	}
}
