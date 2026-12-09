import { dt2lesion, grin2NotSignificantColor } from '#shared/common.js'
import type { GRIN2Response, GRIN2ViewData, DtUsage } from '../GRIN2Types'

/** Transforms a GRIN2 server response into display-ready ViewData.
 *  All conditional shaping (significance circles, header text)
 *  lives here so the View stays a thin renderer. */
export class GRIN2ViewModel {
	viewData: GRIN2ViewData

	/** groups: the two groups of a comparison, the reference then the case */
	constructor(response: GRIN2Response, manhattanSettings: any, dtUsage: DtUsage, groups?: { name: string }[]) {
		const comparison = groups && response.plotData ? comparisonPlot(response.plotData.points, groups) : {}
		this.viewData = {
			manhattan: response.pngImg ? { plotData: response, settings: manhattanSettings, ...comparison } : null,
			topGenes: this.buildTopGenes(response, manhattanSettings, dtUsage),
			statsSections: response.stats?.lst || []
		}
	}

	private buildTopGenes(response: GRIN2Response, manhattanSettings: any, dtUsage: DtUsage): GRIN2ViewData['topGenes'] {
		if (!response.topGeneTable || !response.stats?.lst) return null

		// "showing N of M": N = genes actually in the table, M = total genes GRIN tested. Look up the
		// total-genes cell by label rather than positional index (rows[0]) so reordering the Summary
		// rows can't silently turn this into a wrong/sample count.
		const totalGenes = response.stats.lst[0].rows.find((r: any) => r[0] === 'Total Genes')?.[1] ?? '?'
		const headerText = `Top Genes (showing ${response.topGeneTable.rows.length.toLocaleString()} of ${totalGenes})`

		const qValueEntries = this.buildQValueEntries(response.topGeneTable.columns, dtUsage)
		const lesionTypeCircleCache = this.buildCircleCache(manhattanSettings.lesionTypeColors)
		const qValueThreshold = manhattanSettings.qValueThreshold

		const rows = response.topGeneTable.rows.map((row: any) => {
			const circles = qValueEntries
				.filter(({ colIndex }) => {
					const qValue = row[colIndex]?.value
					return typeof qValue === 'number' && qValue < qValueThreshold
				})
				.map(({ type }) => lesionTypeCircleCache.get(type)!)
			return [{ value: '', html: circles.join('') }, ...row]
		})

		return {
			headerText,
			totalGenes: String(totalGenes),
			// the first column holds the circles of the lesion types whose q-value is below the threshold
			columns: [
				{ label: '', width: '20px', tooltip: 'Lesion types with a q-value below the threshold' },
				...response.topGeneTable.columns
			],
			rows,
			dataItems: response.topGeneTable.rows
		}
	}

	private buildQValueEntries(columns: { label: string }[], dtUsage: DtUsage): { colIndex: number; type: string }[] {
		const dtMapping: Record<string, { col: string; type: string }[]> = {}
		Object.entries(dt2lesion).forEach(([dt, cfg]: [string, any]) => {
			dtMapping[dt] = cfg.lesionTypes.map((lt: any) => ({
				col: `Q-value (${lt.name})`,
				type: lt.lesionType
			}))
		})

		const entries: { colIndex: number; type: string }[] = []
		Object.entries(dtUsage).forEach(([key, info]: [string, any]) => {
			// dtUsage values may be either { checked: bool } objects or bare booleans depending on call site
			const isChecked = typeof info === 'object' ? info?.checked : !!info
			if (isChecked && dtMapping[key]) {
				dtMapping[key].forEach(({ col, type }) => {
					const colIndex = columns.findIndex(c => c.label === col)
					if (colIndex !== -1) entries.push({ colIndex, type })
				})
			}
		})
		return entries
	}

	private buildCircleCache(lesionTypeColors: Record<string, string>): Map<string, string> {
		return new Map(
			Object.entries(lesionTypeColors).map(([type, color]) => [
				type,
				`<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background-color:${color};margin-right:3px;"></span>`
			])
		)
	}
}

/** What the plot of a comparison of two groups has that the plot of a cohort does not. Its y axis is the difference
 * between the groups in the percentage of subjects with a lesion in a gene: above the zero line the lesion is more
 * frequent in the case, below it in the reference, and the title says which group is where.
 *
 * points: the significant dots, from comparisonPoints() of server/src/grin2/groups.ts. Those with `event` lead the
 * significant dots of their chromosome, lesion type and direction. Each lead has a mark, filled when the gene is
 * also significant by GRIN2 within the group that has the lesion more often. The largest difference of a chromosome
 * and direction is named.
 * groups: the reference, then the case. */
export function comparisonPlot(
	points: any[],
	groups: { name: string }[]
): Pick<NonNullable<GRIN2ViewData['manhattan']>, 'custom' | 'hoverRows'> {
	const [reference, cas] = groups.map(g => g.name)
	const names: Record<string, string> = Object.fromEntries(
		Object.values(dt2lesion).flatMap((d: any) => d.lesionTypes.map((lt: any) => [lt.lesionType, lt.name]))
	)
	const typeName = (p: any) => names[p.type] || p.type
	const inGroup = (p: any, g: number) =>
		`${p.groupNsubj[g].toLocaleString()} of ${p.groupSize[g].toLocaleString()} ` +
		`(${((100 * p.groupNsubj[g]) / p.groupSize[g]).toFixed(1)}%)`
	const q = (v: any) => (typeof v == 'number' ? v.toPrecision(3) : '')

	const leads = points.filter(p => p.event).sort((a, b) => Math.abs(b.y) - Math.abs(a.y))
	const named = new Set<string>()
	const labels: { point: any; text: string }[] = []
	for (const p of leads) {
		const key = `${p.chrom} ${p.y > 0}`
		if (named.has(key)) continue
		named.add(key)
		labels.push({ point: p, text: eventName(p) })
	}

	const types = new Map<string, string>(points.map(p => [typeName(p), p.color]))
	const ink = '#545454'
	return {
		custom: {
			title: `Above 0: more frequent in ${cas}. Below: in ${reference}`,
			yAxisLabel: 'Difference in subjects with a lesion (% points)',
			marks: leads.map(p => ({ point: p, color: p.color, hollow: !p.event.within })),
			labels,
			legend: [
				...[...types].sort().map(([label, color]) => ({ label, color })),
				{ label: 'significant between the groups only', color: ink, hollow: true },
				{ label: 'and by GRIN2 within its group', color: ink },
				{ label: 'not significant', color: grin2NotSignificantColor }
			],
			buildMultiHitTableData: dots => ({
				columns: [
					{ label: 'Gene' },
					{ label: 'Type' },
					{ label: cas },
					{ label: reference },
					{ label: 'Q-value', sortable: true }
				],
				rows: dots.map(d => [
					{ value: d.gene },
					{ html: `<span style="color:${d.color}">●</span> ${typeName(d)}` },
					{ value: inGroup(d, 1) },
					{ value: inGroup(d, 0) },
					{ value: q(d.q_value) }
				])
			})
		},
		hoverRows: d => [
			['Gene', d.gene],
			['Position', `${d.chrom}:${d.start}-${d.end}`],
			['Type', typeName(d)],
			[cas, inGroup(d, 1)],
			[reference, inGroup(d, 0)],
			['Q-value of the difference', q(d.q_value)],
			[`GRIN2 Q-value in ${cas}`, q(d.grin2Q[1])],
			[`GRIN2 Q-value in ${reference}`, q(d.grin2Q[0])],
			...(d.event?.genes > 1
				? [['Region', `chr${eventRegion(d)}: ${d.event.genes} genes differ the same way`] as [string, string]]
				: [])
		]
	}
}

/** The name of the event that a dot leads: its gene, with the number of the other genes of a small event; or the
 * region of an event of many genes, such as an arm, where which gene has the largest difference says little */
function eventName(p: any): string {
	const { genes } = p.event
	if (genes == 1) return p.gene
	if (genes <= 5) return `${p.gene} +${genes - 1}`
	return `${eventRegion(p)} (${genes} genes)`
}

/** without "chr", for a name that is short */
function eventRegion(p: any): string {
	// to a tenth of a Mb for a region shorter than 10 Mb
	const mb = (n: number) => (n / 1e6).toFixed(p.event.end - p.event.start < 1e7 ? 1 : 0)
	return `${p.chrom.replace('chr', '')}:${mb(p.event.start)}-${mb(p.event.end)} Mb`
}
