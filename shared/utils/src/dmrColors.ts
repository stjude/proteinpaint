/* The colours that mean DIRECTION of methylation change, shared so the server-rendered scan
Manhattan and every client view encoding hyper/hypo use the same two. Direction is orange/blue
everywhere; group colours come from the picker and are free to be anything. */
export const HYPER_COLOR = '#e66101'
export const HYPO_COLOR = '#5e81f4'

/** The isoform starburst's palette, which the differential methylation volcano draws in too: on the starburst
 * methylation and expression moved the same way, the opposite way, or not past the cutoffs; on the volcano hyper,
 * hypo, and not significant */
export const STARBURST_COLORS = { same: '#d95f02', opposite: '#7570b3', below: '#bbb' }

/** Choices for the starburst, so its colors can be told apart from a talk's or a paper's other encodings: the default
 * orange and purple, or teal and dark gray, which are neither the group colors nor red, blue, or orange for direction */
export const STARBURST_PALETTES = {
	default: { ...STARBURST_COLORS, label: 'Orange / purple' },
	teal: { same: '#009e73', opposite: '#444444', below: '#bbb', label: 'Teal / gray' }
}
export type StarburstPalette = keyof typeof STARBURST_PALETTES
