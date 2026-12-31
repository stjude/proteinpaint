import { dtsnvindel, dtsv, dtfusionrna, dtcnv, dtitd, mclass, mclasssv, mclassfusionrna } from '#shared/common.js'
import { skewerLstMaxSize } from '#shared/mds3tk.js'
import { rangequery_rglst, getFormatFilterArg, getSkewerRimArg } from './tk'
import { getSegmentX, stackRows } from './cnv'
import { isOutOfCds } from './datagroup'
import { getDivideBy } from './sampleGroups'
import type { AssayedSamples } from '#types'

/*
data of the rows of tk.mode='bySample', see sampleRows.ts

********************** EXPORTED
getSampleValues()
	request the alterations of each sample in view range
buildSampleRows()
	filter and position the alterations, and make one row per sample
getRowAlerts()
	messages on alterations that are missing in the rows
*/

/** one sample from the server, with all its alterations in the queried regions */
export type SampleValues = { sampleId: string; sampleName: string; values: any[] }

/** what is drawn for an alteration. m is the alteration, in the shape used by itemtable.js.
 * x, x1 and x2 are on-screen positions in the view range, where x1<=x2 also when the block is reversed */
export type RowItem =
	/** cnv and itd. lane: overlapping bars of a sample are in different lanes of its row */
	| { shape: 'bar'; x1: number; x2: number; lane: number; m: any }
	/** a breakpoint of sv/fusion */
	| { shape: 'circle'; x: number; m: any }
	/** snvindel */
	| { shape: 'cross'; x: number; m: any }

/** items are in the order to draw: bars, circles, crosses */
export type SampleRow = { sampleId: string; sampleName: string; items: RowItem[]; laneCount: number }

export type SampleRowsData = {
	rows: SampleRow[]
	/** ssm_id of the alterations that pass the filters of the track, also when not positioned in the view range */
	ssmIds: Set<string>
	/** data types of these alterations */
	dts: Set<number>
	/** number of samples with these alterations */
	sampleCount: number
}

const term$id = 'sampleRows'
const drawOrder: RowItem['shape'][] = ['bar', 'circle', 'cross']

/* assays[], uncountedSamples[]: when the rows are divided into groups, see TrackQ.addAssayedSamples */
export async function getSampleValues(
	tk,
	block
): Promise<{
	samples: SampleValues[]
	alerts: string[]
	assays: AssayedSamples[]
	uncountedSamples: (string | number)[]
}> {
	const dtLst = getVisibleDts(tk)
	if (!dtLst.length) return { samples: [], alerts: [], assays: [], uncountedSamples: [] }

	const data = await tk.mds.termdb.vocabApi.getAnnotatedSampleData({
		terms: [getTw(tk, block, dtLst)],
		filter: tk.filterObj,
		filter0: tk.filter0
	})
	if (!data) throw 'Sign in to show one row per sample'

	const samples: SampleValues[] = []
	for (const s of Object.values(data.samples) as any[]) {
		const values = s[term$id]?.values
		if (values?.length) samples.push({ sampleId: String(s.sample), sampleName: s._ref_.label, values })
	}
	const { alerts = [], assays = [], uncountedSamples = [] } = data.refs.byTermId[term$id] || {}
	return { samples, alerts, assays, uncountedSamples }
}

/*
samples[]: from getSampleValues()
skewer[]: snvindel and sv/fusion of the same view range from termdb/mds3, one object per variant.
	has been filtered by legend, and has what is not in the values of a sample: ref/alt, info fields, and the annotation
	(class, mname) on the isoform in view
*/
export function buildSampleRows(samples: SampleValues[], skewer: any[], tk, block): SampleRowsData {
	const id2variant = new Map(skewer.map(m => [m.ssm_id, m]))
	const isHidden = getHiddenTest(tk, skewer, id2variant)
	const ssmIds = new Set<string>()
	const dts = new Set<number>()
	const rows: SampleRow[] = []
	let sampleCount = 0

	for (const { sampleId, sampleName, values } of samples) {
		const items: RowItem[] = []
		// the same alteration is returned by each region it is in, when the view range has multiple regions
		const seen = new Set<string>()
		for (const v of values) {
			if (seen.has(v.ssm_id) || isHidden(v)) continue
			seen.add(v.ssm_id)
			ssmIds.add(v.ssm_id)
			dts.add(v.dt)
			const item = getRowItem(getVariant(v, id2variant), block)
			if (item) items.push(item)
		}
		if (seen.size) sampleCount++
		if (items.length) rows.push(makeRow(sampleId, sampleName, items))
	}
	sortRows(rows)
	return { rows, ssmIds, dts, sampleCount }
}

/* alerts[]: from getSampleValues(). variantAlerts[]: of termdb/mds3, which limits the number of variants in skewer[]. the rows
are not limited, except on filtering by info field, which uses skewer[] */
export function getRowAlerts(alerts: string[], variantAlerts: string[], tk): string[] {
	return hasInfoFilter(tk) ? [...variantAlerts, ...alerts] : alerts
}

function hasInfoFilter(tk): boolean {
	return Object.values(tk.legend.bcfInfo || {}).some((i: any) => i.hiddenvalues.size)
}

function getTw(tk, block, dtLst: number[]) {
	const par: any = {}
	rangequery_rglst(tk, block, par)
	const genes = par.rglst.map(({ chr, start, stop }) => {
		const name = `${chr}:${start + 1}-${stop}`
		return { kind: 'coord', type: 'geneVariant', id: name, name, chr, start, stop }
	})
	const q: any = { type: 'values', forTrack: true, dtLst }
	if (getDivideBy(tk).kind == 'term') q.addAssayedSamples = true
	const formatFilter = getFormatFilter(tk)
	if (Object.keys(formatFilter).length) q.formatFilter = formatFilter
	for (const k of ['cnvMaxLength', 'cnvGainCutoff', 'cnvLossCutoff']) {
		if (tk.cnv?.[k]) q[k] = tk.cnv[k] // same as the termdb/mds3 request: do not filter by a missing or 0 value
	}
	const name = genes.map(g => g.name).join(',')
	return { $id: term$id, term: { type: 'geneVariant', id: name, name, genes }, q }
}

/* data types to request: those of the dataset that are not hidden as a whole */
function getVisibleDts(tk): number[] {
	const queries = tk.mds.termdbConfig.queries
	const hidden = getHiddenKeys(tk)
	const dts: number[] = []
	if (queries.snvindel) dts.push(dtsnvindel)
	if (queries.svfusion) {
		if (!hidden.has(mclasssv)) dts.push(dtsv)
		if (!hidden.has(mclassfusionrna)) dts.push(dtfusionrna)
	}
	if (queries.cnv) dts.push(dtcnv)
	if (queries.itd) dts.push(dtitd)
	return dts.filter(dt => !hidden.has(dt))
}

/* mixture of mclass and dt, same as hiddenmclasslst of the termdb/mds3 request */
function getHiddenKeys(tk): Set<string | number> {
	return new Set([...(tk.legend.mclass?.hiddenvalues || []), ...tk.hiddenMclassDt])
}

/* hidden values of format fields and of the skewer rim, which is also by a format field. termdb/mds3 combines the two the
same way */
function getFormatFilter(tk): { [formatKey: string]: string[] } {
	const filter = getFormatFilterArg(tk)
	const rim = getSkewerRimArg(tk)
	if (rim?.type == 'format' && rim.hiddenvaluelst.length) filter[rim.formatKey] = rim.hiddenvaluelst
	return filter
}

/* returns a function to tell if an alteration of a sample is hidden by mclass or info field in the legend, by which
termdb/mds3 has filtered skewer[], while termdb/matrix does not take these filters */
function getHiddenTest(tk, skewer: any[], id2variant: Map<string, any>) {
	const hidden = getHiddenKeys(tk)
	// skewer[] is not complete when it reaches the limit
	const isComplete = skewer.length < skewerLstMaxSize
	const byInfo = hasInfoFilter(tk)

	return v => {
		if (hidden.has(v.dt)) return true
		if (v.dt == dtcnv || v.dt == dtitd) return hidden.has(v.class)
		if (id2variant.has(v.ssm_id)) return false
		if (isComplete) return true
		// not known if the variant is hidden or over the limit
		return hidden.has(v.class) || (byInfo && v.dt == dtsnvindel)
	}
}

function getVariant(v, id2variant: Map<string, any>) {
	const variant = id2variant.get(v.ssm_id)
	const m = { ...variant, ...v }
	if (variant) {
		// v is annotated on the default isoform of the region
		for (const k of ['class', 'mname', 'isoform']) m[k] = variant[k]
	}
	// is the number of samples with the variant, and this is about one sample
	delete m.occurrence
	// guard against invalid class as in tk.js
	if (!mclass[m.class]) m.class = 'X'
	return m
}

/* returns undefined when the alteration is not in the view range */
function getRowItem(m, block): RowItem | undefined {
	if (m.dt == dtcnv || m.dt == dtitd) {
		const seg = getSegmentX(m, block)
		if (!seg || seg.x2 < 0 || seg.x1 > block.width) return
		return { shape: 'bar', ...seg, lane: 0, m }
	}
	if (isOutOfCds(m.pos, block)) return
	const x = block.seekcoord(m.chr, m.pos)[0]?.x
	if (x == undefined || x < -1 || x > block.width + 1) return
	return { shape: m.dt == dtsnvindel ? 'cross' : 'circle', x, m }
}

function makeRow(sampleId: string, sampleName: string, items: RowItem[]): SampleRow {
	items.sort((a, b) => drawOrder.indexOf(a.shape) - drawOrder.indexOf(b.shape) || getStart(a) - getStart(b))
	const bars = items.filter(i => i.shape == 'bar')
	const stacked: any[] = bars.map(({ x1, x2 }) => ({ x1, x2 }))
	stackRows(stacked, 0)
	for (const [i, { y }] of stacked.entries()) bars[i].lane = y
	return { sampleId, sampleName, items, laneCount: Math.max(1, ...stacked.map(i => i.y + 1)) }
}

function getStart(item: RowItem) {
	return item.shape == 'bar' ? item.x1 : item.x
}

/* by the leftmost item in view. those at the same position, e.g. of a mutation hotspot, or of cnv that cover the entire
view range, are sorted by class and then from high to low cnv value */
function sortRows(rows: SampleRow[]) {
	const row2first = new Map(
		rows.map(row => {
			const item = row.items.reduce((a, b) => (getStart(b) < getStart(a) ? b : a))
			return [row, { x: Math.max(0, getStart(item)), class: item.m.class, value: item.m.value || 0 }]
		})
	)
	rows.sort((rowA, rowB) => {
		const a = row2first.get(rowA)!,
			b = row2first.get(rowB)!
		return (
			a.x - b.x || a.class.localeCompare(b.class) || b.value - a.value || rowA.sampleName.localeCompare(rowB.sampleName)
		)
	})
}
