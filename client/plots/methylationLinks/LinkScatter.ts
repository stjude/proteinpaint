import { scaleLinear } from 'd3-scale'
import { axisBottom, axisLeft } from 'd3-axis'
import { fillTermWrapper } from '#termsetting'
import { getNormalRoot } from '#filter'
import { makeDNAMethRegionTerm } from '#tw/dnaMethylation'
import { regionText, signed } from './LinksGeneTable.ts'

/* One link, sample by sample: the methylation of its region against the expression of its gene, on the scales that a
link is found on, a methylation fraction and a log of the expression. The portal's sample scatter plots the two
values as the dataset stores them, an M-value against a linear expression, where a strong link looks like an L.

The values are those of the sample scatter (termdb/sampleScatter), so that who may see the values of a sample, and
its name, is decided where it is for that plot. They are of every sample that passes the filter and has both values:
more samples than a scan has, which also needs its covariates. The correlation shown is of these values as they are,
not the link's own, which has the scan's adjustments.

With two sides, as the two groups of a plot, each has its samples in a color. */

/** what a link's scatter is of. isAtomic: in the plot's state, another link replaces this one whole */
export type LinkAt = { chr: string; start: number; stop: number; gene: string; isAtomic?: true }
/** the samples to plot, by their filter, and for one of several sides its name and color */
export type LinkSide = { name?: string; color: string; filter?: any; filter0?: any }
/** samples drawn apart, by their ids: of all the sides, in a side of their own, drawn over the others */
export type LinkSubset = { name: string; color: string; sampleIds: number[] }
type Dot = { x: number; y: number; sample?: string; sampleId?: number; side: number }

const size = { width: 420, height: 300, left: 60, right: 15, top: 10, bottom: 45 }
const dotRadius = 3

/** an M-value as the methylation fraction that it is the logit of */
export const mToBeta = (m: number) => 1 / (1 + 2 ** -m)

/** rank correlation of two lists of the same length; not a number for fewer than two values, or values all equal */
export function spearman(x: number[], y: number[]): number {
	const [a, b] = [ranks(x), ranks(y)]
	const mean = (a.length + 1) / 2
	let ab = 0,
		aa = 0,
		bb = 0
	for (let i = 0; i < a.length; i++) {
		ab += (a[i] - mean) * (b[i] - mean)
		aa += (a[i] - mean) ** 2
		bb += (b[i] - mean) ** 2
	}
	return ab / Math.sqrt(aa * bb)
}

/** ranks from 1, the mean rank for equal values */
function ranks(v: number[]): number[] {
	const order = v.map((_, i) => i).sort((a, b) => v[a] - v[b])
	const r = new Array<number>(v.length)
	for (let i = 0; i < order.length; ) {
		let j = i
		while (j + 1 < order.length && v[order[j + 1]] == v[order[i]]) j++
		for (let t = i; t <= j; t++) r[order[t]] = (i + j) / 2 + 1
		i = j + 1
	}
	return r
}

/** Draws the scatter of a link in the holder, which it empties. Returns the svg, or nothing when there is nothing
 * to plot, with the reason shown. */
export async function renderLinkScatter(opts: {
	holder: any
	app: any
	link: LinkAt
	sides: LinkSide[]
	/** A subset of the samples, apart from the rest. Matched by the samples' ids, which the scatter's data gives only
	 * to a request that may see them: otherwise the subset is not drawn apart. */
	subset?: LinkSubset
	/** a dashed line across at this expression, in the dataset's unit, such as 10 TPM: none for 0 or none given */
	expressionLine?: number
	signal?: AbortSignal
	/** move the focus to the scatter's heading: when a person opened it, not when a session is restored */
	focus?: boolean
	/** opens the portal's own scatter of the two values; without it, no button for it */
	onOpenChart?: () => void
	onClose: () => void
}): Promise<any> {
	const { holder, app, link } = opts
	const sides = opts.subset ? [...opts.sides, opts.subset] : opts.sides
	holder.selectAll('*').remove()
	const header = holder.append('div').style('display', 'flex').style('align-items', 'center').style('gap', '10px')
	// focusable from a script: the chart moves the focus here when a link is opened
	const heading = header
		.append('h3')
		.attr('tabindex', -1)
		.style('margin', '0')
		.style('font-size', '1em')
		.text(`${link.gene} expression against the methylation of ${regionText(link as any)}`)
	const button = (text: string, onClick: () => void) =>
		header
			.append('button')
			.attr('type', 'button')
			.attr('class', 'sja_menuoption')
			.style('margin', '0')
			.style('padding', '3px')
			.text(text)
			.on('click', onClick)
	if (opts.onOpenChart) button('Open as a sample scatter', opts.onOpenChart)
	button('Close', opts.onClose)
	const status = holder.append('p').attr('role', 'status').style('margin-block', '5px').text('Loading...')

	let dots: Dot[], methylationIsBeta: boolean
	try {
		const vocabApi = app.vocabApi
		const x: any = await fillTermWrapper(
			{ term: makeDNAMethRegionTerm(link, vocabApi, {}), q: { mode: 'continuous' } } as any,
			vocabApi
		)
		const y: any = await fillTermWrapper(
			{ term: { type: 'geneExpression', gene: link.gene, name: link.gene }, q: { mode: 'continuous' } } as any,
			vocabApi
		)
		methylationIsBeta = /beta/i.test(x.term.unit || '')
		const perSide = await Promise.all(
			opts.sides.map(async (side, i) => {
				const data = await vocabApi.getScatterData(
					{ coordTWs: [x, y], filter: getNormalRoot(side.filter), filter0: side.filter0 },
					opts.signal
				)
				if (!data || data.error || !data.result) throw new Error(data?.error || 'No data received')
				return Object.values(data.result).flatMap((r: any) =>
					(r.samples || []).map(
						(s: any): Dot => ({
							x: s.x,
							y: s.y,
							sample: s.sample, // the scatter gives an id as a string
							sampleId: s.sampleId === undefined ? undefined : Number(s.sampleId),
							side: i
						})
					)
				)
			})
		)
		dots = perSide.flat().filter(d => Number.isFinite(d.x) && Number.isFinite(d.y))
		if (opts.subset) {
			const ids = new Set(opts.subset.sampleIds)
			for (const d of dots) if (d.sampleId !== undefined && ids.has(d.sampleId)) d.side = sides.length - 1
			// the subset last, so that its points are drawn over the others
			dots.sort((a, b) => a.side - b.side)
		}
	} catch (e: any) {
		if (opts.signal?.aborted) return
		status.text(`The values of this link could not be read: ${e?.message || e}`)
		return
	}
	if (!dots.length) {
		status.text('No sample has both the methylation of the region and the expression of the gene.')
		return
	}
	// an expression below zero is a log already, as is one whose unit says so, e.g. log2(TPM+1)
	const unit = app.vocabApi.termdbConfig?.queries?.geneExpression?.unit || 'value'
	const logged = !/log/i.test(unit) && dots.every(d => d.y >= 0)
	for (const d of dots) {
		if (!methylationIsBeta) d.x = mToBeta(d.x)
		if (logged) d.y = Math.log2(d.y + 1)
	}
	const rho = spearman(
		dots.map(d => d.x),
		dots.map(d => d.y)
	)
	status.text(
		`${dots.length.toLocaleString()} samples with both values` +
			(Number.isFinite(rho) ? `. Rank correlation ${signed(rho)}, without the adjustments of a scan.` : '.')
	)

	if (sides.length > 1) {
		const legend = holder.append('div').style('display', 'flex').style('gap', '15px').style('margin-block', '5px')
		for (const [i, side] of sides.entries()) {
			const item = legend.append('span')
			item
				.append('span')
				.attr('aria-hidden', 'true')
				.style('display', 'inline-block')
				.style('inline-size', '10px')
				.style('block-size', '10px')
				.style('border-radius', '50%')
				.style('margin-inline-end', '5px')
				.style('background', side.color)
			item.append('span').text(`${side.name} (${dots.filter(d => d.side == i).length})`)
		}
	}

	const plotWidth = size.width - size.left - size.right
	const plotHeight = size.height - size.top - size.bottom
	const yLabel = logged ? `${link.gene} expression, log2(${unit} + 1)` : `${link.gene} expression`
	const svg = holder
		.append('svg')
		.attr('data-testid', 'sjpp-methylationLinks-scatter')
		.attr('width', size.width)
		.attr('height', size.height)
		.attr(
			'aria-label',
			`${yLabel} against the methylation of the region, one point per sample, ${dots.length} samples` +
				(Number.isFinite(rho) ? `, rank correlation ${signed(rho)}` : '')
		)
	const g = svg.append('g').attr('transform', `translate(${size.left},${size.top})`)
	// a methylation fraction has the whole of its range, so that two links are read on the same axis
	// both scales start a dot's width in from their axis, so that a point at 0 is not drawn over the axis line
	const inset = dotRadius + 3
	const xScale = scaleLinear().domain([0, 1]).range([inset, plotWidth])
	// the line on the axis's scale; the axis reaches it when every sample is under it
	const lineY = opts.expressionLine ? (logged ? Math.log2(opts.expressionLine + 1) : opts.expressionLine) : undefined
	const yExtent = [Math.min(0, ...dots.map(d => d.y)), Math.max(lineY ?? -Infinity, ...dots.map(d => d.y))]
	const yScale = scaleLinear()
		.domain(yExtent)
		.nice()
		.range([plotHeight - inset, 0])
	g.append('g').attr('transform', `translate(0,${plotHeight})`).call(axisBottom(xScale).ticks(5))
	g.append('g').call(axisLeft(yScale).ticks(5))
	const label = (text: string) => svg.append('text').attr('text-anchor', 'middle').attr('font-size', '12px').text(text)
	label('Methylation of the region (fraction)')
		.attr('x', size.left + plotWidth / 2)
		.attr('y', size.height - 8)
	label(yLabel)
		.attr('transform', 'rotate(-90)')
		.attr('x', -(size.top + plotHeight / 2))
		.attr('y', 14)
	if (lineY !== undefined) {
		const line = g.append('g').attr('data-testid', 'sjpp-methylationLinks-expressionLine')
		line
			.append('line')
			.attr('x1', 0)
			.attr('x2', plotWidth)
			.attr('y1', yScale(lineY))
			.attr('y2', yScale(lineY))
			.attr('stroke', '#555')
			.attr('stroke-dasharray', '4 3')
		line
			.append('text')
			.attr('x', plotWidth)
			.attr('y', yScale(lineY) - 4)
			.attr('text-anchor', 'end')
			.attr('font-size', '11px')
			.attr('fill', '#555')
			.text(`${opts.expressionLine} ${unit}`)
	}
	g.append('g')
		.selectAll('circle')
		.data(dots)
		.enter()
		.append('circle')
		.attr('cx', (d: Dot) => xScale(d.x))
		.attr('cy', (d: Dot) => yScale(d.y))
		.attr('r', dotRadius)
		.attr('fill', (d: Dot) => sides[d.side].color)
		.attr('fill-opacity', 0.6)
		.append('title')
		.text(
			(d: Dot) =>
				(d.sample ? `${d.sample}: ` : '') +
				`methylation ${d.x.toFixed(2)}, expression ${d.y.toFixed(2)}` +
				(sides.length > 1 ? `, ${sides[d.side].name}` : '')
		)
	if (opts.focus) heading.node().focus()
	return svg
}
