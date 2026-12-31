import { axisTop } from 'd3-axis'
import { violinRenderer } from '#dom'

/*
faces of the summary tiles in the menu of the samples label. a face is a cover without interactions: those are in the expanded tile

********************** EXPORTED
renderCategoryFace()
renderDensityFace()
getCategoryBars()
*/

/** name of a category, number of samples in view, and total number of samples of the category if the dataset has it */
type CategoryCount = [string, number, number?]

/** fraction: length of the bar, 0-1 */
type CategoryBar = { label: string; count: number; total?: number; fraction: number }

// content of a tile, before the zoom of the face
const faceWidth = 230
// more categories than this do not fit
const maxCategories = 8

const barColor = '#69A1D1'
const barBackground = '#CBE2F5'
const noteColor = '#6b7280'

/* the categories with most samples */
export function renderCategoryFace(face, term, counts: CategoryCount[]) {
	addNote(face, `${counts.length} categor${counts.length == 1 ? 'y' : 'ies'}`)
	const table = face
		.append('div')
		.style('display', 'grid')
		.style('grid-template-columns', 'minmax(0, 1fr) 50px auto')
		.style('gap', '5px 8px')
		.style('align-items', 'center')
		.style('margin-top', '8px')
		.style('font-size', '.8em')
	for (const { label, count, total, fraction } of getCategoryBars(term, counts).slice(0, maxCategories)) {
		table
			.append('div')
			.attr('title', label)
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
			.style('white-space', 'nowrap')
			.text(label)
		table
			.append('div')
			.style('height', '10px')
			.style('background', barBackground)
			.append('div')
			.style('height', '100%')
			.style('width', `${fraction * 100}%`)
			.style('background', barColor)
		const n = table.append('div').style('text-align', 'right').text(count)
		if (total !== undefined) n.append('span').style('color', noteColor).style('font-size', '.85em').text(` / ${total}`)
	}
	if (counts.length > maxCategories) {
		addNote(face, `${counts.length - maxCategories} more`).style('margin-top', '6px')
	}
}

/* a bar is the fraction of the samples of the category when all have the total, otherwise it is relative to the category
with most samples, so that the bars of a term are comparable */
export function getCategoryBars(term, counts: CategoryCount[]): CategoryBar[] {
	const hasTotals = counts.every(([, , total]) => total)
	const max = Math.max(...counts.map(([, count]) => count))
	return counts.map(([key, count, total]) => ({
		label: term.values?.[key]?.label || key,
		count,
		total,
		fraction: Math.min(1, count / (hasTotals ? total! : max))
	}))
}

/* the violin of the expanded tile, with fewer ticks */
export function renderDensityFace(face, term, densityData) {
	addNote(face, 'Distribution')
	const violin = new violinRenderer({
		holder: face.append('div').style('pointer-events', 'none'),
		rd: densityData,
		// the svg is wider than the plot by 50
		width: faceWidth - 50,
		height: 130,
		radius: 4,
		scaleFactor: term.valueConversion?.scaleFactor || 1
	})
	violin.render()
	violin.scaleG.call(axisTop(violin.axisScaleUI).ticks(4))
}

function addNote(face, text: string) {
	return face.append('div').style('font-size', '.75em').style('color', noteColor).text(text)
}
