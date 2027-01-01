import type { DETable, GeneDEEntry, VolcanoData, VolcanoRenderRequest } from '#types'
import { drawVolcanoRings, getDotRadiusPx, layoutVolcano, type VolcanoPoint } from '#shared'

/** The volcano of a run whose every row is in the browser. It has what a server-rendered volcano has, for the same code
 * to show either, with these differences: `volcanoPng` has only the points of `others`, as the view draws each of
 * `dots` as a circle, and the points of `others` can be hovered too. */
export type DrawnVolcano = VolcanoData<PlacedRow> & { others: OtherRow[] }

type PlacedRow = GeneDEEntry & { pixel_x: number; pixel_y: number }

/** a row that is not significant, or that is significant beyond maxInteractiveDots */
type OtherRow = PlacedRow & { significant: boolean }

/* The server allows as much: a canvas of 4 bytes per pixel, of a plot of up to 1000 x 1000 px */
const MAX_DEVICE_PIXEL_RATIO = 6

/** Applies the thresholds of the volcano to all rows of a DE run, and draws the image. A change of a threshold needs no
 * other request, as the request of the run does not have them. */
export function drawVolcano(table: DETable | GeneDEEntry[], req: VolcanoRenderRequest): DrawnVolcano {
	const rows = Array.isArray(table) ? table : getRows(table)
	const radiusPx = getDotRadiusPx(req.dotRadius ?? 2)
	const layout = layoutVolcano(rows, { ...req, radiusPx })
	const { points, significant, plotExtent } = layout

	const place = (i: number): PlacedRow => ({ ...rows[i], pixel_x: points[i].pixel_x, pixel_y: points[i].pixel_y })
	const asDots = significant.slice(0, req.maxInteractiveDots ?? undefined)
	const isDot = new Set(asDots)
	const inImage = [...points.keys()].filter(i => !isDot.has(i))

	return {
		dots: asDots.map(place),
		others: inImage.map(i => ({ ...place(i), significant: points[i].significant })),
		volcanoPng: drawImage(
			inImage.map(i => points[i]),
			plotExtent,
			req
		),
		plotExtent,
		totalRows: rows.length,
		totalSignificantRows: significant.length,
		totalSignificantUp: layout.totalSignificantUp,
		totalSignificantDown: layout.totalSignificantDown,
		xOffset: layout.xOffset,
		centered: !!req.centerX,
		// a precomputed analysis, whose rows are a list, has none
		cacheId: Array.isArray(table) ? undefined : table.cacheId
	}
}

function getRows(table: DETable): GeneDEEntry[] {
	const unknownGenes = new Set(table.unknownGenes)
	return table.gene_name.map((gene_name, i) => ({
		gene_name,
		...(table.gene?.[i] ? { gene: table.gene[i]! } : {}),
		fold_change: table.fold_change[i],
		original_p_value: table.original_p_value[i],
		adjusted_p_value: table.adjusted_p_value[i] ?? undefined,
		...(unknownGenes.has(i) ? { unknownGene: true } : {})
	}))
}

/** a base64 png, as the server returns one. The significant points are over the others */
function drawImage(points: VolcanoPoint[], ext: VolcanoData<GeneDEEntry>['plotExtent'], req: VolcanoRenderRequest) {
	const dpr = Math.min(req.devicePixelRatio ?? 1, MAX_DEVICE_PIXEL_RATIO)
	const canvas = document.createElement('canvas')
	canvas.width = ext.pixelWidth * dpr
	canvas.height = ext.pixelHeight * dpr
	const ctx = canvas.getContext('2d')!
	ctx.scale(dpr, dpr)
	const draw = (isDrawn: (p: VolcanoPoint) => boolean, color = '#000000') =>
		drawVolcanoRings(ctx, points.filter(isDrawn), ext.dotRadiusPx, color)
	draw(p => !p.significant, req.colorNonsignificant)
	draw(p => p.significant && p.fc <= 0, req.colorSignificantDown ?? req.colorSignificant)
	draw(p => p.significant && p.fc > 0, req.colorSignificantUp ?? req.colorSignificant)
	return canvas.toDataURL('image/png').split(',')[1]
}
