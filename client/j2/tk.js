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
	/ the name of a sample: only its junctions are shown, each at the sample's read count, instead of those of the
	/ samples of the dataset. The server sends them to a user who may see the data of the sample, and none when
	/ filter0 or filterObj leaves the sample out. Not for custom junctions or a track with diffSplice; without the
	/ group test and the sample heatmap, which are of several samples. The disc of a junction is sized by its read
	/ count, instead of by its number of samples, see discCount() in render.js
	sampleName?: string
	/ in flight list of junctions, with rendering x/y coordinates 
	data?: Junction[]
	/ from the server, of the junctions in the file in view including those filtered out; absent for custom junctions
	totalJunctionCount?: number
	/ junctions point down, with the feet at the top and the discs at the bottom, e.g. for the lower of two sample
	/ groups; the heatmap columns are then not linked to the discs. see jugDirection() in render.js
	pointDown?: boolean
	/ a track of a group of a differential splicing volcano: the analysis request, as the volcano sent it, and the
	/ group. On each load the introns in view are read from the analysis, and the junctions that are introns get the
	/ group's PSI, events and splicing_class; every junction is still shown. See getDiffSplicePsi()
	diffSplice?: { request: object; group: 'control' | 'case' }
	/ of a track with diffSplice: junctions with a lower PSI are not shown; 0 (default) shows all, see filterByPsi()
	psiCutoff?: number
	/ y of the junctions of a track with diffSplice: 'psi' (default), where a junction without a PSI is at 0, or
	/ 'medianReadCount'
	yAxis?: string
	/ of a track with diffSplice: why the PSI of the last load could not be read, when it could not. The junctions are
	/ then shown without a PSI, at their read count, and a left label says so, see getTkData() and makePsiErrorLabel()
	psiError?: string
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
		if (!tk.data) tk.data = [] // the first load failed: the legend, updated in tk._finish(), has no junction to count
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
	// the junctions of one sample
	if (tk.sampleName) par.sampleName = tk.sampleName
	// two groups to test each junction between, see mayTestGroups() in makeTk.js
	if (tk.groupTw && !tk.custom_data && !tk.sampleName) {
		par.groupTw = tk.groupTw
		// a sample's total junction reads are of this region, e.g. the gene the browser was opened on, not of the view
		if (tk.groupRegion) par.groupRegion = tk.groupRegion
	}

	const headers = { 'Content-Type': 'application/json', Accept: 'application/json' }

	rangequery_rglst(tk, block, par)

	if (tk.legend?.type?.hiddenvalues?.size) par.hiddenTypes = [...tk.legend.type.hiddenvalues].join(',')
	// read counts by sample of the most frequent junctions, see renderHeatmap()
	if (tk.sampleHeatmap && !tk.sampleName) par.matrixTop = tk.heatmapTop || 20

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
		/* the PSI of the introns in view, requested along with the junctions. The junctions do not depend on it: when
		it cannot be read, e.g. the analysis is no longer cached and the server is too busy to run it again, they are
		shown without a PSI and unfiltered by it, and the track says why */
		const [junctionData, psi] = await Promise.all([
			dofetch3('termdb/junctions', { body, headers }),
			tk.diffSplice ? getDiffSplicePsi(tk.diffSplice, body.rglst).catch(e => ({ error: e.message || e })) : null
		])
		if (junctionData.error) throw new Error(junctionData.error)
		tk.psiError = psi?.error
		data = psi && !psi.error ? filterByPsi(addJunctionPsi(junctionData, psi), tk.psiCutoff) : junctionData
	}
	if (data.error) throw new Error(data.error)
	if (data.groups) {
		setGroupTest(data)
		// what was not tested, for the legend to state
		tk.groupTest = data.groupTest
	}
	return data
}

/* The PSI of the group of the track in the introns of the regions in view, from the differential splicing analysis.
The server reads the analysis from its cache, or runs it again when it is not cached, as for the volcano. */
async function getDiffSplicePsi(diffSplice, rglst) {
	const intronRegions = rglst.map(r => ({ chr: r.chr, start: r.start, stop: r.stop }))
	const out = await dofetch3('termdb/diffSplice', { body: { ...diffSplice.request, intronRegions } })
	if (out.error) throw new Error(out.error)
	return psiJunctionsFromClusters(out.clusters, diffSplice.group)
}

/* The introns of the clusters as junctions with the PSI of a group. A cluster id is chr:clu_<n>_<strand>; an intron
is [start, stop, splicing_class, gene, events, psi_control, psi_case, ...], with the 1-based exon boundaries of its id,
while the junction file is 0-based */
export function psiJunctionsFromClusters(clusters, group) {
	const psiIndex = group == 'case' ? 6 : 5
	return clusters.flatMap(c => {
		const chr = c.cluster_id.split(':')[0]
		const strand = c.cluster_id.split('_').pop()
		return c.introns.map(intron => ({
			chr,
			start: intron[0] - 1,
			stop: intron[1] - 1,
			strand,
			psi: intron[psiIndex],
			events: intron[4],
			splicing_class: intron[2]
		}))
	})
}

/* Adds psi, events and splicing_class to each junction found in psiJunctions[] by chr-start-stop-strand, and keeps
the other junctions as they are. On the PSI y axis a junction without a PSI is at 0, see yValue() in render.js */
export function addJunctionPsi(data, psiJunctions) {
	const byKey = new Map(psiJunctions.map(p => [junctionKey(p), p]))
	const junctions = (data.junctions || []).map(j => {
		const p = byKey.get(junctionKey(j))
		return p ? { ...j, psi: p.psi, events: p.events, splicing_class: p.splicing_class } : j
	})
	return { ...data, junctions }
}

/* What tells a junction from the others in view, which may be of several chromosomes, as with a subpanel. The chr is
without its "chr", as the junction file and the analysis may differ in that */
function junctionKey(j) {
	return `${String(j.chr).replace(/^chr/i, '')}-${j.start}-${j.stop}-${j.strand}`
}

/* Removes the junctions with a PSI lower than the cutoff; a junction without a PSI, as one that is not an intron of
the analysis or one with a PSI of NA, counts as 0, as it is at 0 on the PSI y axis. A cutoff of 0 keeps every junction.
The heatmap shows only the junctions that are kept, see renderHeatmap() in render.js */
export function filterByPsi(data, cutoff) {
	if (!cutoff) return data
	return { ...data, junctions: (data.junctions || []).filter(j => (Number.isFinite(j.psi) ? j.psi : 0) >= cutoff) }
}

/*
tk.custom_data[] are junctions supplied on the client, e.g. those of a differential splicing cluster in a session
saved when the volcano opened the genome browser with them
each junction requires chr, start and stop, and may have:
	strand
	p: y is -log10 p when every junction has it
	medianReadCount, sampleCount: y is read count when every junction has medianReadCount, as junctions from the server
	psi_control, psi_case: shown in tooltip; with tk.deltaPsiGroups, colored by the group with higher PSI,
		and y is |ΔPSI| when not every junction has p, as a leafcutter cluster, which is tested as a whole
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
		// a p of 0 has underflowed, keep it finite on the axis
		if (Number.isFinite(j.p)) j2.negLog10p = -Math.log10(Math.max(j.p, Number.MIN_VALUE))
		if (tk.deltaPsiGroups && Number.isFinite(j.psi_control) && Number.isFinite(j.psi_case))
			j2.absDeltaPsi = Math.abs(j.psi_case - j.psi_control)
		return [j2]
	})
	const data = { junctions }
	if (junctions.every(j => Number.isFinite(j.medianReadCount)))
		data.maxReadCount = Math.max(...junctions.map(j => j.medianReadCount))
	return data
}

/* the test of each junction between the groups of tk.groupTw, as the fields of a custom junction with groups (see
dataFromCustomData()): for y, the difference of the groups' mean shares of the junction's gene in percentage points,
as |ΔPSI|, 0 for a junction without shares (of no gene, or of two); and the shares as its PSI, which colors it by the
group with the larger share, only when the difference is significant (q < groupTestQ); otherwise it is pale, see
mayTestGroups() in makeTk.js. Its height shows how large the difference is. */
export const groupTestQ = 0.05
export function setGroupTest(data) {
	for (const j of data.junctions) {
		j.absDeltaPsi = j.groupShares ? Math.abs(j.groupShares[1] - j.groupShares[0]) * 100 : 0
		if (j.groupShares && j.q < groupTestQ) [j.psi_control, j.psi_case] = j.groupShares
	}
}
