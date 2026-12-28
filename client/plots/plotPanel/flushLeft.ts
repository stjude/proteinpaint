/** the height of the text of the title of an axis, in px, which is to the left of its baseline when it is rotated */
export const AXIS_TITLE_HEIGHT = 12

/** Puts x of the svg, where its plot starts, under the left edge of the header of the panel. By a margin of the element, so
 * that the svg keeps its blank side when it is downloaded */
export function flushLeft(svg: any, x: number) {
	svg.style('margin-inline-start', `${-x}px`)
}
