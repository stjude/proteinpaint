import { partText } from './LinksGeneTable.ts'

/* The links by where their region lies for its gene: a row per place, with the number of links of each direction as
a bar and as a number. The name of a place is a button that leaves only its links in the plot and the gene table,
and all of them again when pressed a second time.

A table, so that the directions are told apart by their column and not only by the color of a bar, and the numbers
are read out with their place and direction. The bars have a border: in forced colors a background is not drawn. */

export type LinkPartCounts = {
	/** all the links, of which the plot has those of the place asked for */
	links: number
	colors: { negative: string; positive: string }
	counts: { part: string; negative: number; positive: number }[]
}

const directions = ['negative', 'positive'] as const
// of the longest bar
const barWidth = 160

/** Draws the table in the holder, which it empties. Returns the place whose links alone are shown: none when the
 * one asked for is not among the places. */
export function renderLinkParts(opts: {
	holder: any
	parts: LinkPartCounts
	/** the place asked for, or nothing for all */
	pressed?: string
	/** shown in the plot */
	shown: number
	/** move the focus to the button of this place: the one that was pressed, as the table is drawn again */
	focus?: string
	/** with a place, or nothing for all places */
	onPress: (part: string) => void
}): string {
	const { holder, parts } = opts
	holder.selectAll('*').remove()
	const pressed = parts.counts.find(c => c.part == opts.pressed)?.part || ''
	// a direction that no link has, as when one direction is asked for, has no column
	const columns = directions.filter(d => parts.counts.some(c => c[d]))
	const max = Math.max(1, ...parts.counts.flatMap(c => columns.map(d => c[d])))
	const table = holder
		.append('table')
		.attr('data-testid', 'sjpp-methylationLinks-parts')
		.style('border-collapse', 'collapse')
		.style('margin-block', '5px')
	table
		.append('caption')
		.style('text-align', 'start')
		.style('font-weight', 'bold')
		.style('padding-block-end', '3px')
		.text('Links by where their region lies for the gene')
	const head = table.append('thead').append('tr')
	const columnHead = (text: string) =>
		head.append('th').attr('scope', 'col').style('text-align', 'start').style('padding', '2px 10px').text(text)
	columnHead('Region')
	for (const d of columns) columnHead(partText(d))
	const body = table.append('tbody')
	for (const c of parts.counts) {
		const tr = body.append('tr')
		const isPressed = c.part == pressed
		const button = tr
			.append('th')
			.attr('scope', 'row')
			.style('text-align', 'start')
			.style('font-weight', 'normal')
			.append('button')
			.attr('type', 'button')
			.attr('class', 'sja_menuoption')
			.attr('aria-pressed', String(isPressed))
			.style('margin', '1px 0')
			.style('padding', '3px 8px')
			// the pressed one has a border and bold text, and the others the room for them
			.style('border', `2px solid ${isPressed ? 'currentColor' : 'transparent'}`)
			.style('font-weight', isPressed ? 'bold' : 'normal')
			.text(partText(c.part))
			.on('click', () => opts.onPress(isPressed ? '' : c.part))
		if (opts.focus == c.part) button.node().focus()
		for (const d of columns) {
			const td = tr.append('td').style('padding', '2px 10px').style('white-space', 'nowrap')
			td.append('span')
				.attr('aria-hidden', 'true')
				.style('display', 'inline-block')
				.style('box-sizing', 'border-box')
				.style('inline-size', `${Math.round((c[d] / max) * barWidth)}px`)
				.style('block-size', '10px')
				.style('margin-inline-end', '6px')
				.style('vertical-align', 'middle')
				.style('background', parts.colors[d])
				.style('border', c[d] ? `1px solid ${parts.colors[d]}` : 'none')
				.style('border-radius', '0 3px 3px 0')
			td.append('span').text(c[d].toLocaleString())
		}
	}
	holder
		.append('p')
		.attr('role', 'status')
		.style('margin-block', '3px 10px')
		.text(
			pressed
				? `The plot and the gene table have only the ${opts.shown.toLocaleString()} links whose region is at: ` +
						`${pressed}, of ${parts.links.toLocaleString()}. Press it again for all of them.`
				: 'Press a region for only its links, in the plot and the gene table.'
		)
	return pressed
}
