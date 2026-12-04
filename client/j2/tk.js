import { dofetch3 } from '#common/dofetch'
import { makeTk } from './makeTk'
import { renderTk, renderHeatmap } from './render'
import { rangequery_rglst } from '../mds3/tk'
import { JT_ir } from '#shared/common.js'
//import { make_leftlabels } from './leftlabel'

/*
export type Tk = {
	dslabel:string
	termdbConfig: any
	vocabApi: any
	maxReadCount: number
	/ in flight list of junctions, with rendering x/y coordinates 
	data?: Junction[]
	/ from the server, of the junctions in the file in view including those filtered out; absent for custom junctions
	totalJunctionCount?: number
	/ junctions point down, with the feet at the top and the discs at the bottom, e.g. for the lower of two sample
	/ groups; the heatmap columns are then not linked to the discs. see jugDirection() in render.js
	pointDown?: boolean
	/ PSI of the track's samples, e.g. from a differential splicing volcano, for the junctions it has. Every junction
	/ is still shown; one that matches gets psi, events and splicing_class, see addJunctionPsi()
	psiJunctions?: { start: number; stop: number; strand: string; psi: number | null; events?: string; splicing_class?: string }[]
	/ y of the junctions of a track with psiJunctions[]: 'psi' (default), where a junction without a PSI is at 0, or
	/ 'medianReadCount'
	yAxis?: string
}
export type Junction = {
	chr: string
	start: number
	stop: number
	strand: string
	sampleCount: number
	medianReadCount: number
	sv?: object
	startOut?: boolean // start is out of view range
	stopOut?: boolean // stop is out of view range
	x0?: number
	x1?: number
	x?: number
	_x?: number
	axisy?: number
}
*/

export async function loadTk(tk, block) {
	block.tkcloakon(tk)
	block.block_setheight()

	try {
		if (tk.uninitialized) {
			await makeTk(tk, block)
			delete tk.uninitialized
		}

		const data = await getTkData(tk, block)

		// render each possible track type. if indeed rendered, return sub track height

		// left labels and skewer at same row, whichever taller
		renderTk(data, tk, block)

		// must render tk first, then left labels
		//await make_leftlabels(data, tk, block)

		// done tk rendering, adjust height
		tk._finish(data)
	} catch (e) {
		if (tk.clear) tk.clear() // if the error is thrown upon initiating the track, clear() function may not have been added
		if (tk.rows?.heatmap.data) {
			// a heatmap was drawn: gone with the junctions it was of, and the junctions move back up
			tk.data = []
			delete tk.rows.heatmap.data
			renderHeatmap(tk, block)
		}
		if (tk._finish) tk._finish({ error: e.message || e })
		if (e.stack) console.log(e.stack)
	}
}

export function getParameter(tk, block) {
	// to get data for current view range

	const par = {
		genome: block.genome.name,
		dslabel: tk.dslabel,
		filter0: tk.filter0,
		readcountCutoff: tk.readcountCutoff
	}
	// pp filter of samples, as tk.filterObj of mds3; an empty lst[] is left out, as when user deletes the only tvs from the filter ui
	if (tk.filterObj?.lst?.length) par.filterObj = tk.filterObj
	// chosen in the genome browser's sample type row; absent when every sample type is shown
	if (tk.sampleTypes) par.sampleTypes = tk.sampleTypes

	const headers = { 'Content-Type': 'application/json', Accept: 'application/json' }

	rangequery_rglst(tk, block, par)

	if (tk.legend?.type?.hiddenvalues?.size) par.hiddenTypes = [...tk.legend.type.hiddenvalues].join(',')
	// read counts by sample of the most frequent junctions, see renderHeatmap()
	if (tk.sampleHeatmap) par.matrixTop = tk.heatmapTop || 20

	return [par, headers]
}

/*
abstract various data sources

returned data{}:

.skewer[]
	list of data points to show as skewer plot
.mclass2variantcount[]
	mclass breakdown of skewer[]
*/
async function getTkData(tk, block) {
	let data
	if (tk.custom_data) {
		// has custom data on client side, no need to request from server
		data = await dataFromCustomData(tk, block)
	} else {
		// request data from server, either official or custom sources
		const [body, headers] = getParameter(tk, block)
		data = await dofetch3('termdb/junctions', { body, headers })
	}
	if (data.error) throw new Error(data.error)
	if (tk.psiJunctions) return addJunctionPsi(data, tk)
	return data
}

/* Adds psi, events and splicing_class to each junction found in tk.psiJunctions[] by start-stop-strand, and keeps
the other junctions as they are. On the PSI y axis a junction without a PSI is at 0, see yValue() in render.js */
export function addJunctionPsi(data, tk) {
	const byKey = new Map(tk.psiJunctions.map(p => [`${p.start}-${p.stop}-${p.strand}`, p]))
	const junctions = (data.junctions || []).map(j => {
		const p = byKey.get(`${j.start}-${j.stop}-${j.strand}`)
		return p ? { ...j, psi: p.psi, events: p.events, splicing_class: p.splicing_class } : j
	})
	return { ...data, junctions }
}

/*
tk.custom_data[] are junctions supplied on the client, e.g. those of a differential splicing cluster
each junction requires chr, start and stop, and may have:
	strand
	medianReadCount, sampleCount: y is read count when every junction has medianReadCount, as junctions from the server
	types[], info{}: types hidden in the legend are removed, as computeTypes() does on the server
	IR{}: intron retention summary, removed when the IR type is hidden, as the server does not send it then
see tk.rows.jug.yAxisKey in renderTk()
they are cloned since rendering adds attributes to each junction; tk.custom_data is not modified, so hidden types can be shown again
*/
async function dataFromCustomData(tk, block) {
	const hidden = tk.legend?.type?.hiddenvalues
	const junctions = tk.custom_data.flatMap(j => {
		if (typeof j.chr != 'string' || !Number.isInteger(j.start) || !Number.isInteger(j.stop))
			throw new Error('custom junction requires chr, start and stop')
		const types = (j.types || []).filter(t => !hidden?.has(t))
		if (j.types?.length && !types.length) return []
		const info = { ...j.info }
		if (info.events) {
			info.events = info.events.filter(e => !hidden?.has(e.type))
			if (!info.events.length) delete info.events
		}
		const j2 = { ...j, types, info }
		if (hidden?.has(JT_ir)) delete j2.IR
		// rawdata2track() may swap start and mate.start of a same-chr sv
		if (j.sv) j2.sv = { ...j.sv, mate: { ...j.sv.mate } }
		return [j2]
	})
	const data = { junctions }
	if (junctions.every(j => Number.isFinite(j.medianReadCount)))
		data.maxReadCount = Math.max(...junctions.map(j => j.medianReadCount))
	return data
}
