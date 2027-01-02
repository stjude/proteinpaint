import { mclass, dtcnv } from '#shared/common.js'

/* shared by the svg and canvas rows, and by the cnv subtrack */

// more items than this are drawn in canvas
export const maxSvgItems = 2000

export function getItemColor(m, tk): string {
	if (m.dt == dtcnv && Number.isFinite(m.value)) return tk.cnv.colorScale(m.value)
	if (m.dt == dtcnv) return mclass[m.class].color
	return tk.color4disc(m)
}

/* position of a bar in a row of height h, by dividing the row into lanes. lanes are at least 1px, and bars overlap when
there are more lanes than that */
export function getBarY(lane: number, laneCount: number, h: number): { y: number; height: number } {
	const count = Math.max(1, Math.min(laneCount, Math.floor(h)))
	return { y: ((lane % count) * h) / count, height: h / count }
}
