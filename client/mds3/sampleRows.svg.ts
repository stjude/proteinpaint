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

export function drawSvgRows(rows: SampleRow[], layout: RowLayout, g, tk, block) {
	const h = layout.pitch - layout.gap
	for (const [i, row] of rows.entries()) {
		const rowg = g
			.append('g')
			.datum(row)
			.attr('transform', `translate(0,${i * layout.pitch})`)
			.attr('data-testid', testIdPrefix + 'samplerow')
		const bg = rowg.append('rect').attr('width', block.width).attr('height', h).attr('fill', 'transparent')
		// these events also bubble up from the items
		rowg.on('mouseover', () => bg.attr('fill', rowHoverColor)).on('mouseout', () => bg.attr('fill', 'transparent'))
		if (!layout.hasNames) {
			bg.on('mouseover', event => {
				tk.hovertip.clear().show(event.clientX, event.clientY)
				tk.hovertip.d.append('div').text(row.sampleName)
			}).on('mouseout', () => tk.hovertip.hide())
		}
		for (const item of row.items) {
			const { elem, highlight } = drawItem(item, row, h, rowg, tk, block)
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
	rowg,
	tk,
	block
): { elem: any; highlight: (on: boolean) => void } {
	const color = getItemColor(item.m, tk)
	if (item.shape == 'bar') {
		// clip so the bar doesn't go beyond block
		const x1 = Math.max(0, item.x1),
			x2 = Math.min(item.x2, block.width)
		const { y, height } = getBarY(item.lane, row.laneCount, h)
		const rect = rowg
			.append('rect')
			.attr('x', x1)
			.attr('y', y)
			.attr('width', Math.max(1, x2 - x1))
			.attr('height', height)
			.attr('fill', color)
		return { elem: rect, highlight: on => rect.attr('stroke', on ? 'black' : null) }
	}
	const itemg = rowg.append('g').attr('transform', `translate(${item.x},${h / 2})`)
	if (item.shape == 'circle') {
		const circle = itemg
			.append('circle')
			.attr('r', h / 2)
			.attr('fill', color)
			.attr('fill-opacity', 0)
			.attr('stroke', color)
		return { elem: itemg, highlight: on => circle.attr('fill-opacity', on ? 1 : 0) }
	}
	const r = Math.max(2, h / 2 - 0.5)
	const d = `M${-r},${-r}L${r},${r}M${-r},${r}L${r},${-r}`
	// white lines set the cross apart from a bar behind it
	itemg.append('path').attr('d', d).attr('stroke', 'white').attr('stroke-width', 3.5)
	const cross = itemg.append('path').attr('d', d).attr('stroke', color).attr('stroke-width', 1.5)
	// cover to hover over
	itemg
		.append('rect')
		.attr('x', -r)
		.attr('y', -h / 2)
		.attr('width', r * 2)
		.attr('height', h)
		.attr('fill-opacity', 0)
	return { elem: itemg, highlight: on => cross.attr('stroke-width', on ? 3 : 1.5) }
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
