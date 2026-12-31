import { table2col } from '#dom'
import { fitLabel } from '../src/block.locusHeatmap'
import { testIdPrefix } from './skewer.render.shapes'
import { showDivideByMenu } from './sampleGroups'
import type { LoadedDivideBy, SampleGroup } from './sampleGroups.data'
import { countMutated, getCountText, type RowAssays } from './sampleGroups.mutated'

/*
draw labels on the left of the groups of rows, each with a line that spans the rows of the group

********************** EXPORTED
drawSampleGroups()
*/

/** the rows of a group */
export type GroupSpan = { y: number; height: number }

const maxLabelWidth = 200
const tickSize = 5
const lineWidth = 2
const lineColor = '#858585'

/* spans[]: same order as groups[]. g: its x=0 is at the left of the rows. returns the width of the labels */
export function drawSampleGroups(
	groups: SampleGroup[],
	spans: GroupSpan[],
	divideBy: Extract<LoadedDivideBy, { kind: 'groups' }>,
	rowAssays: RowAssays,
	g,
	tk,
	block
): number {
	for (const [i, group] of groups.entries()) {
		const { y, height } = spans[i]
		const middle = y + height / 2
		const groupg = g.append('g').attr('data-testid', testIdPrefix + 'samplegroup')
		for (const [x2, y1, y2, width] of [
			[-lineWidth / 2, y, y + height, lineWidth],
			[-lineWidth / 2 - tickSize, middle, middle, 1]
		]) {
			groupg
				.append('line')
				.attr('x1', -lineWidth / 2)
				.attr('x2', x2)
				.attr('y1', y1)
				.attr('y2', y2)
				.attr('stroke', lineColor)
				.attr('stroke-width', width)
				.attr('shape-rendering', 'crispEdges')
		}
		const label = groupg
			.append('text')
			.attr('data-testid', testIdPrefix + 'samplegroup-label')
			.attr('class', 'sja_clbtext2')
			.attr('x', block.tkleftlabel_xshift)
			.attr('y', middle)
			.attr('font-size', block.labelfontsize)
			.attr('text-anchor', 'end')
			.attr('dominant-baseline', 'central')
			.on('mouseover', event => showGroupTip(event, group, divideBy, rowAssays, tk))
			.on('mouseout', () => tk.hovertip.hide())
			.on('click', event => {
				tk.hovertip.hide()
				return showDivideByMenu(event, event.target, divideBy, tk)
			})
		fitLabel(label.node(), group.label, maxLabelWidth)
		label.text(`${label.text()} (${group.rows.length})`)
	}
	return -g.node().getBBox().x
}

function showGroupTip(
	event,
	group: SampleGroup,
	divideBy: Extract<LoadedDivideBy, { kind: 'groups' }>,
	rowAssays: RowAssays,
	tk
) {
	tk.hovertip.clear().show(event.clientX, event.clientY)
	const table = table2col({ holder: tk.hovertip.d })
	table.addRow(divideBy.label, group.label)
	const count = group.rows.length
	table.addRow('Samples in view', group.kind == 'annotated' ? `${count} of ${group.total} in the group` : count)
	for (const c of countMutated(group, divideBy, rowAssays)) table.addRow(c.label, getCountText(c))
	const notes: string[] = []
	const excluded = getExcludedSampleTypes(tk)
	if (excluded.length) notes.push(`Percents do not include ${excluded.join(', ')}`)
	if (rowAssays.isIncomplete) {
		notes.push('Some alterations are missing, and the number of mutated samples may be higher')
	}
	for (const note of notes) tk.hovertip.d.append('div').style('font-size', '.8em').text(note)
}

/* names of the sample types that are not counted in the percents, by the setting of the dataset */
function getExcludedSampleTypes(tk): string[] {
	const { mds3tkBySample, sampleTypes } = tk.mds.termdbConfig
	return (mds3tkBySample?.percentExcludeSampleTypes || []).map(t => sampleTypes?.[t]?.plural_name || `sample type ${t}`)
}
