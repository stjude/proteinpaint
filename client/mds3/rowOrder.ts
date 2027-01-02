/* what a row is sorted by: its leftmost item, and the name of its sample. x: on-screen start of the item, is negative when
it starts before the view range */
export type RowStart = { x: number; class: string; value?: number; sampleName: string }

/* sorts rows with one sample each, for tk.mode='byDatatype' (cnv subtrack) and 'bySample' to have the same order.
by the leftmost item in view. those at the same position, e.g. of a mutation hotspot, or of cnv that cover the entire
view range, are sorted by class and then from high to low cnv value */
export function sortRowsByStart<Row>(rows: Row[], getStart: (row: Row) => RowStart) {
	const row2start = new Map(rows.map(row => [row, getStart(row)]))
	rows.sort((a, b) => compareStarts(row2start.get(a)!, row2start.get(b)!))
}

function compareStarts(a: RowStart, b: RowStart): number {
	return (
		Math.max(0, a.x) - Math.max(0, b.x) ||
		a.class.localeCompare(b.class) ||
		(b.value || 0) - (a.value || 0) ||
		a.sampleName.localeCompare(b.sampleName)
	)
}
