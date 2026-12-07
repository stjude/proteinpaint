import type { SingleCellLR, SingleCellPlot } from '#types'

/*
Pathway color columns of a meta result, from the ligand-receptor results (ds.queries.singleCell.LR).

A meta result plot (e.g. the UMAP of the cells of all samples) has one row per cell. The ligand-receptor
method gives no value per cell: it gives values per cell group within a sample. So a cell is given the value
of ITS lineage-level group in ITS sample:

	value = 100 * (signaling of the pathway that the group sends, receives, or both, in the sample)
	            / (all signaling that the group sends, receives, or both, in the sample)

that is the share of the pathway in the signaling of the group, in percent. A share is used and not the summed
probability, because the summed probability of a sample rises with its sequencing depth and a share does not.
Only the pairs of two lineage-level groups are counted, as they are all from one run of the method; "both" is
sent plus received, so an interaction of a group with itself counts in each.

A cell has no value, and is not plotted, when its group was not analysed in its sample (too few cells), or
when it has no group (e.g. a low-quality cell). The value is 0 when the group was analysed and the pathway is
not significant for it.

The columns are added to plot.colorColumns[] as numeric columns that have getValue() in place of an index, so
that they become single-cell numeric terms as the columns of the file do (colorColumn2terms()), and are read
by the data getter (validateDataNative()). They are added only when the ds supplies LR.getCellGroup().
*/

export const LR_ROLES = [
	{ role: 'both', label: 'sent or received' },
	{ role: 'send', label: 'sent' },
	{ role: 'receive', label: 'received' }
] as const
export type LRRole = (typeof LR_ROLES)[number]['role']

/** what a lineage-level group sends and receives in a sample: summed probability by pathway, and in total */
type Unit = { send: Map<string, number>; receive: Map<string, number>; sendTotal: number; receiveTotal: number }

/** name of the color column, and so of the term, of a pathway and role */
export function lrPathwayColumnName(pathway: string, role: LRRole): string {
	return `${pathway}, % of signaling ${LR_ROLES.find(r => r.role == role)!.label}`
}

/** the share of a pathway in what a unit sends, receives or both, in percent; 0 when the unit has no signaling */
export function pathwayShare(u: Unit, pathway: string, role: LRRole): number {
	const send = role == 'receive' ? 0 : u.send.get(pathway) || 0
	const receive = role == 'send' ? 0 : u.receive.get(pathway) || 0
	const total = (role == 'receive' ? 0 : u.sendTotal) + (role == 'send' ? 0 : u.receiveTotal)
	return total > 0 ? (100 * (send + receive)) / total : 0
}

/** the units of every sample, keyed by sample and group. Reads the result file of every sample, once */
export async function loadUnits(LR: SingleCellLR, lineages: Set<string>): Promise<Map<string, Unit>> {
	const units = new Map<string, Unit>()
	for (const sample of LR.sample2groups!.keys()) {
		const data = await LR.getSample!(sample)
		// a summary over the samples (of a meta result) is not the result of a sample
		if (!data || data.isSummary) continue
		for (const g of data.groups) {
			// an analysed group has a unit, with zeros when nothing is significant for it
			if (lineages.has(g.name))
				units.set(unitKey(sample, g.name), { send: new Map(), receive: new Map(), sendTotal: 0, receiveTotal: 0 })
		}
		for (const r of data.rows) {
			if (!lineages.has(r.source) || !lineages.has(r.target)) continue
			const pathway = data.interactions[r.interaction].pathway
			const s = units.get(unitKey(sample, r.source))!
			s.send.set(pathway, (s.send.get(pathway) || 0) + r.prob)
			s.sendTotal += r.prob
			const t = units.get(unitKey(sample, r.target))!
			t.receive.set(pathway, (t.receive.get(pathway) || 0) + r.prob)
			t.receiveTotal += r.prob
		}
	}
	return units
}

/** color scale of a pathway column: from 0 to the 95th percentile of the cells that have the pathway (value > 0).
The highest value is not used as the end of the scale: one cell group with a very high share in a few samples
(e.g. plasma cells receiving APRIL) would leave every other group that has the pathway nearly as pale as the
cells without it. Cells above the end of the scale get the darkest color. */
export function lrPathwayColorDomain(samples: { category?: any }[]): [number, number] {
	const values = Float64Array.from(samples.map(s => Number(s.category)).filter(v => v > 0)).sort()
	// no cell has the pathway: any scale will do, every cell gets the color of 0
	return [0, values.length ? values[Math.floor(values.length * 0.95)] : 1]
}

function unitKey(sample: string, group: string): string {
	return sample + '\t' + group
}

/** the names of a color column with labelOf(), each at the median x and y of the cells that have it.
rows: the rows of the plot file; xIndex, yIndex: the columns of the coordinates */
export function getMedianLabels(
	rows: string[][],
	labelOf: (row: string[]) => string | undefined,
	xIndex: number,
	yIndex: number
): { text: string; x: number; y: number }[] {
	const byText = new Map<string, { xs: number[]; ys: number[] }>()
	for (const row of rows) {
		const text = labelOf(row)
		if (text === undefined) continue
		const x = Number(row[xIndex])
		const y = Number(row[yIndex])
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue
		let c = byText.get(text)
		if (!c) byText.set(text, (c = { xs: [], ys: [] }))
		c.xs.push(x)
		c.ys.push(y)
	}
	const median = (values: number[]) => {
		const v = Float64Array.from(values).sort()
		const mid = v.length >> 1
		return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
	}
	return [...byText].map(([text, c]) => ({ text, x: median(c.xs), y: median(c.ys) }))
}

/** adds the pathway color columns to the meta result plots. Call after validateLR() and before
colorColumn2terms() */
export function addLRPathwayColumns(ds: any): void {
	const LR: SingleCellLR = ds.queries.singleCell.LR
	if (LR.getCellGroup === undefined) return
	if (typeof LR.getCellGroup != 'function') throw new Error('singleCell.LR.getCellGroup is not a function')
	const lineages = new Set(LR.groupLst!.filter(g => !g.parent).map(g => g.name))

	// the pathways with a value between two lineage-level groups in some sample; without a pathway matrix,
	// every pathway that was tested
	const pathways = new Set<string>()
	const items = LR.matrixInfo?.pathway?.items
	if (items) {
		for (const item of items) {
			const [source, target, pathway] = item.split('|')
			if (lineages.has(source) && lineages.has(target)) pathways.add(pathway)
		}
	} else {
		for (const i of LR.interactions!.values()) pathways.add(i.pathway)
	}
	if (LR.defaultPathway !== undefined && !pathways.has(LR.defaultPathway))
		throw new Error(`singleCell.LR.defaultPathway: ${LR.defaultPathway} is not a pathway of the results`)

	// loaded on the first request for a pathway column, and kept
	let loading: Promise<Map<string, Unit>> | undefined
	let units: Map<string, Unit> | undefined
	const prepare = async () => {
		if (units) return
		if (!loading) loading = loadUnits(LR, lineages)
		try {
			units = await loading
		} catch (e) {
			loading = undefined // so that a later request tries again
			throw e
		}
	}

	for (const plot of ds.queries.singleCell.data.plots as SingleCellPlot[]) {
		if (!plot.isMetaResult) continue
		const sampleIndex = plot.colorColumns.find(c => c.name === 'Sample')?.index
		if (sampleIndex === undefined) continue // such a plot is skipped by validateSamples() too
		for (const pathway of [...pathways].sort()) {
			for (const { role } of LR_ROLES) {
				const name = lrPathwayColumnName(pathway, role)
				if (plot.colorColumns.some(c => c.name == name))
					throw new Error(`singleCell.LR: plot ${plot.name} already has a color column named ${name}`)
				plot.colorColumns.push({
					name,
					type: 'numeric',
					lrPathway: { pathway, role },
					// the name of the group of the cell, by its display label in the dataset
					...(LR.groupNamesOnPlot
						? {
								labelOf: (row: string[]) => {
									const group = LR.getCellGroup!(row)
									return group === undefined || !lineages.has(group) ? undefined : LR.groups?.[group]?.label || group
								}
						  }
						: {}),
					prepare,
					getValue: (row: string[]) => {
						const group = LR.getCellGroup!(row)
						const u = group === undefined ? undefined : units!.get(unitKey(row[sampleIndex], group))
						return u ? pathwayShare(u, pathway, role).toFixed(2) : ''
					}
				})
			}
		}
	}
}
