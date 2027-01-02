import { mclass, dtsnvindel, dtsv, dtfusionrna } from '#shared/common.js'
import { table2col } from '#dom'
import { print_mname, printSvPair, table_cnv } from './itemtable'

/* hovering over one alteration, shared by tk.mode='byDatatype' (cnv subtrack) and 'bySample'

elem: d3 selection of the alteration
m: the alteration
sampleName: the sample that has it, undefined when not known, e.g. custom cnv without samples
highlight(): called to highlight elem, and to undo it
*/
export function setItemHover(elem, m, sampleName: string | undefined, tk, highlight: (on: boolean) => void) {
	elem
		.on('mouseover', event => {
			highlight(true)
			showItemTip(event, m, sampleName, tk)
		})
		.on('mouseout', () => {
			highlight(false)
			tk.hovertip.hide()
		})
}

function showItemTip(event, m, sampleName: string | undefined, tk) {
	tk.hovertip.clear().show(event.clientX, event.clientY)
	const table = table2col({ holder: tk.hovertip.d })
	if (sampleName != undefined) {
		const [c1, c2] = table.addRow()
		// a custom track has no termdbConfig
		c1.text(tk.mds.termdbConfig?.lollipop?.sample || 'Sample')
		c2.text(sampleName)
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
