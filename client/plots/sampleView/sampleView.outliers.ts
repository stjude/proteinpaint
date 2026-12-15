import type { SampleOutlierRow, SampleOutliersKind, TermdbSampleOutliersResponse } from '#types'
import type { Sample, SampleTool, ToolContext } from './sampleView.tiles.ts'
import { filterInit } from '#filter'
import { addGeneSearchbox, axisstyle, Menu } from '#dom'
import { ticks as linearTicks } from 'd3-array'
import { axisBottom, axisTop } from 'd3-axis'
import { format } from 'd3-format'
import { scaleLinear } from 'd3-scale'

/*********************************************************************
 * sampleView outlier tiles
 *
 * The gene sets (ssGSEA) or genes (gene expression) whose value in the
 * sample is unusually high or low against a reference group of samples:
 * all samples, the samples sharing the sample's value of a term set in
 * ds.cohort.termdb.sampleView.outliers (e.g. same diagnosis), or a custom
 * group built with a filter, by z-score (termdb/sampleOutliers). The face
 * shows the top rows each way; expanded shows the ranked rows and a choice
 * of reference group. Each row shows the sample's value on the group's
 * box, or a bar of the z-score without a box: gene set scores all on one
 * axis, as they are in a narrow range, and genes each on its own log axis,
 * as their values range widely. The expanded gene expression tile also has
 * a search for a gene by name, to show its row and its rank among all the
 * genes, as only the highest and lowest are listed; the box of such a gene
 * has its axis of values over it.
 *********************************************************************/

type Outliers = Exclude<TermdbSampleOutliersResponse, { error: any }>
/** the response of each reference group the tile was shown with, by reference id, or by 'custom:' and the filter */
type OutlierData = {
	byReference: Map<string, Promise<Outliers>>
	first: Outliers
}

/** rows per direction requested for gene expression; all gene sets of a collection are requested */
const EXPRESSION_LIMIT = 100
/** most custom group responses kept per tile, the least recently used dropped, as on the server: unlike the
 * configured groups, users can make any number of them */
const MAX_CUSTOM_GROUPS = 20
/** most genes searched for that are kept, the earliest dropped; the server takes up to 50 in a request */
const MAX_QUERIED_GENES = 20
/** rows per direction on the face */
const FACE_ROWS = 5
const HIGH_COLOR = '#c2410c'
const LOW_COLOR = '#1d4ed8'
const BOX_FILL = '#e5e7eb'
const BOX_LINE = '#9ca3af'
const MEDIAN_COLOR = '#374151'
const ZERO_COLOR = '#e5e7eb'
const AXIS_COLOR = '#6b7280'
/** room for the sample's tick at either end of a box's axis */
const BOX_PAD = 2
/** least distance between the ticks of the axis of a gene's own box, for their labels not to overlap */
const OWN_AXIS_TICK_GAP = 26

export function getOutlierTool(kind: SampleOutliersKind, title: string): SampleTool<OutlierData> {
	return {
		key: 'outliers:' + kind,
		title,
		scope: 'sample',
		load: async ([sample], ctx) => {
			const first = await fetchOutliers(ctx, sample, kind)
			// the sample has no data in the file
			if (!first) return null
			return { first, byReference: new Map([[first.reference.id, Promise.resolve(first)]]) }
		},
		renderFace: (face, data) => renderFace(face, data.first, kind),
		renderExpanded: (holder, data, [sample], ctx) => renderExpanded(holder, data, sample, ctx, kind)
	}
}

/** the filter of the custom reference group, by app: one group for both tiles and all samples, used by a tile
 * only when its "Custom group" is chosen */
const customFilters = new WeakMap<object, any>()
/** destroys the filter UI and the gene search of a drawing's expanded tile, with their body-mounted menus */
const filterDestroyers = new WeakMap<object, () => void>()
/** the genes searched for in the gene expression tile, by app, the latest first: kept for all samples, so that
 * a gene looked up in one sample is shown in the next */
const queriedGenes = new WeakMap<object, string[]>()
/** a reference group of a request: its id, and the filter of a custom group */
type ReferenceChoice = { id: string; filter?: any }

/** null when the sample has no data; with genes, they are in .queried of the response, the only part then used */
async function fetchOutliers(
	ctx: ToolContext,
	sample: Sample,
	kind: SampleOutliersKind,
	reference?: string,
	referenceFilter?: any,
	genes?: string[]
) {
	const vocabApi = ctx.app.vocabApi
	const headers = await vocabApi.mayGetAuthHeaders('termdb')
	const body: any = { genome: ctx.vocab.genome, dslabel: ctx.vocab.dslabel, sample: sample.sampleName, kind }
	if (reference) body.reference = reference
	if (referenceFilter) body.referenceFilter = referenceFilter
	if (genes) {
		body.genes = genes
		body.limit = 1
	} else if (kind == 'geneExpression') body.limit = EXPRESSION_LIMIT
	const r = await vocabApi.dofetch3('termdb/sampleOutliers', { headers, body }, vocabApi.opts.fetchOpts)
	if (r?.status == 404) return null
	if (r?.error) throw r.error
	return r as Outliers
}

/** the reference group as text, e.g. "vs Same diagnosis: BCP-ALL (2,929 samples)" */
function referenceText(r: Outliers) {
	const ref = r.reference
	return `vs ${ref.label}${ref.value ? ': ' + ref.value : ''} (${ref.n.toLocaleString()} samples)`
}

/** the top rows each way, on the group's box or as bars from zero by z-score */
function renderFace(face: any, r: Outliers, kind: SampleOutliersKind) {
	const high = r.high.filter(row => row.z > 0).slice(0, FACE_ROWS)
	const low = r.low.slice(0, FACE_ROWS)
	const max = Math.max(1, ...[...high, ...low].map(row => Math.abs(row.z)))
	const domain = getSharedDomain([...high, ...low], kind)
	const table = face.append('div').style('margin-top', '6px').style('font-size', '.72em')
	for (const row of [...high, ...low]) {
		const line = table
			.append('div')
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('gap', '4px')
			.style('height', '15px')
			.attr('title', `${row.name}: z = ${row.z}, value ${row.value.toFixed(2)}${r.unit ? ' ' + r.unit : ''}`)
		line
			.append('div')
			.style('flex', '1')
			.style('white-space', 'nowrap')
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
			.text(row.name)
		const cell = line.append('div').style('width', '70px').style('flex', 'none')
		if (row.box) {
			// the box's own tooltip has the group's values
			line.attr('title', null)
			renderBox(cell, row, r, kind, 70, 13, domain)
		} else {
			const bar = cell.style('position', 'relative').style('height', '9px')
			bar
				.append('div')
				.style('position', 'absolute')
				.style('top', '0')
				.style('height', '9px')
				.style('left', row.z > 0 ? '35px' : `${35 - (35 * Math.abs(row.z)) / max}px`)
				.style('width', `${(35 * Math.abs(row.z)) / max}px`)
				.style('background', row.z > 0 ? HIGH_COLOR : LOW_COLOR)
		}
		line.append('div').style('width', '30px').style('flex', 'none').style('text-align', 'right').text(row.z.toFixed(1))
	}
	if (domain) {
		// under the boxes, the name and z-score columns left blank
		const line = table.append('div').style('display', 'flex').style('gap', '4px').style('margin-bottom', '10px')
		line.append('div').style('flex', '1')
		renderAxis(line.append('div').style('width', '70px').style('flex', 'none'), domain, 70, 3, 8)
		line.append('div').style('width', '30px').style('flex', 'none')
	}
	face
		.append('div')
		.style('font-size', '.7em')
		.style('color', '#6b7280')
		.style('margin-top', '4px')
		.text(referenceText(r))
	// genes have no common axis: the face has no room for the legend of the expanded tile, so say it here
	if (kind == 'geneExpression' && [...high, ...low].some(row => row.box))
		face
			.append('div')
			.style('font-size', '.7em')
			.style('color', '#6b7280')
			.text('Each gene on its own scale: compare a tick with its own box only')
}

/** the choice of reference group, and the ranked rows against the chosen one */
function renderExpanded(holder: any, data: OutlierData, sample: Sample, ctx: ToolContext, kind: SampleOutliersKind) {
	const controls = holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-outliers-references')
		.style('margin', '6px 0 10px')
		.style('font-size', '.9em')
	// genes only: every gene set of a collection is among the rows
	const geneQuery = kind == 'geneExpression' ? renderGeneQuery(holder, sample, ctx) : undefined
	const body = holder.append('div')
	let current = data.first.reference.id
	// the latest show() call: an earlier one still loading does not draw
	let shown = 0

	controls.append('span').style('margin-right', '8px').text('Compare with:')
	for (const ref of data.first.references) {
		const label = controls
			.append('label')
			.style('margin-right', '14px')
			.style('opacity', ref.unavailable ? 0.5 : 1)
			.attr('title', ref.unavailable || '')
		label
			.append('input')
			.attr('type', 'radio')
			.attr('name', `sjpp-sampleview-outliers-${kind}-${sample.sampleName}`)
			.attr('value', ref.id)
			.property('checked', ref.id == current)
			.property('disabled', !!ref.unavailable)
			.on('change', () => {
				current = ref.id
				builder.style('display', 'none')
				show(ref.id)
			})
		label.append('span').text(` ${ref.label}${ref.value ? ` (${ref.value})` : ''}`)
	}

	// a custom group: the samples passing a filter the user builds here, shown after its radio when chosen; the
	// radio and the filter are in one span so that they wrap to a new line together
	const customOption = controls.append('span').style('display', 'inline-flex').style('align-items', 'center')
	const customLabel = customOption.append('label')
	customLabel
		.append('input')
		.attr('type', 'radio')
		.attr('name', `sjpp-sampleview-outliers-${kind}-${sample.sampleName}`)
		.attr('value', 'custom')
		.on('change', () => {
			current = 'custom'
			builder.style('display', 'inline-block')
			show('custom')
		})
	customLabel.append('span').text(' Custom group')
	const builder = customOption
		.append('span')
		.attr('data-testid', 'sjpp-sampleview-outliers-custom')
		.style('display', 'none')
		.style('margin-left', '8px')
	const filter = filterInit({
		holder: builder,
		vocabApi: ctx.app.vocabApi,
		callback: f => {
			if (f?.lst?.length) customFilters.set(ctx.app, f)
			else customFilters.delete(ctx.app)
			if (current == 'custom') show('custom')
		}
	})
	filter.main(customFilters.get(ctx.app) || { type: 'tvslst', in: true, join: '', lst: [] })
	// one filter UI and gene search per drawing: reopening the tile replaces those of the previous opening, and
	// discarding the drawing (e.g. closing sample view) destroys them
	filterDestroyers.get(data)?.()
	let destroyed = false
	const destroy = () => {
		if (destroyed) return
		destroyed = true
		filter.destroy()
		geneQuery?.destroy()
	}
	filterDestroyers.set(data, destroy)
	ctx.onDestroy(destroy)

	const show = async (id: string) => {
		const call = ++shown
		body.selectAll('*').remove()
		// the genes searched for are shown after the rows: by then the server has kept the group's statistics, so
		// their request does not compute them a second time
		geneQuery?.setReference()
		const filter = id == 'custom' ? customFilters.get(ctx.app) : undefined
		if (id == 'custom' && !filter) {
			body.append('div').style('color', '#6b7280').text('Add a filter to define the group of samples to compare with.')
			return
		}
		// a custom group is identified by its filter
		const key = filter ? 'custom:' + JSON.stringify(filter) : id
		const wait = body.append('div').style('color', '#6b7280').text('Loading…')
		let r: Outliers | null
		try {
			let p = data.byReference.get(key)
			if (!p) p = fetchOutliers(ctx, sample, kind, id, filter) as Promise<Outliers>
			if (filter) {
				// most recently used last, so that the first custom group is the one dropped
				data.byReference.delete(key)
				const custom = [...data.byReference.keys()].filter(k => k.startsWith('custom:'))
				if (custom.length >= MAX_CUSTOM_GROUPS) data.byReference.delete(custom[0])
			}
			data.byReference.set(key, p)
			r = await p
		} catch (e: any) {
			// a failed request is made again when the group is chosen again
			data.byReference.delete(key)
			if (call == shown) wait.text('Error: ' + (e.message || e))
			return
		}
		// another group, or another custom filter, was chosen while this one loaded
		if (call != shown || !r) return
		wait.remove()
		renderRows(body, r, kind)
		geneQuery?.setReference({ id, filter })
	}
	return show(current)
}

/** the search for a gene by name and, under it, the genes searched for, each with its rank against the reference
 * group of the tile, which the tile sets with setReference(): without one, e.g. while the rows of a group load,
 * no gene is shown */
function renderGeneQuery(holder: any, sample: Sample, ctx: ToolContext) {
	const wrap = holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-outliers-query')
		.style('margin', '0 0 12px')
		.style('font-size', '.9em')
	const row = wrap.append('div')
	row.append('span').style('margin-right', '8px').text('Rank of a gene:')
	const tip = new Menu({ padding: '0px' })
	const search = addGeneSearchbox({
		row,
		tip,
		genome: ctx.genome,
		searchOnly: 'gene',
		// the tile opens without taking the focus
		focusOff: true,
		callback: () => {
			const gene = search.geneSymbol
			if (!gene) return
			const others = (queriedGenes.get(ctx.app) || []).filter(g => g != gene)
			queriedGenes.set(ctx.app, [gene, ...others].slice(0, MAX_QUERIED_GENES))
			load()
		}
	})
	const rows = wrap.append('div')
	let reference: ReferenceChoice | undefined
	// the latest load() call: an earlier one still loading does not draw
	let loaded = 0

	const load = async () => {
		const call = ++loaded
		rows.selectAll('*').remove()
		const genes = queriedGenes.get(ctx.app)
		if (!reference || !genes?.length) return
		const wait = rows.append('div').style('margin-top', '6px').style('color', '#6b7280').text('Loading…')
		try {
			const r = await fetchOutliers(ctx, sample, 'geneExpression', reference.id, reference.filter, genes)
			if (call != loaded) return
			wait.remove()
			if (r) renderQueriedRows(rows, r, remove)
		} catch (e: any) {
			if (call == loaded) wait.text('Error: ' + (e.message || e))
		}
	}
	const remove = (gene: string) => {
		queriedGenes.set(
			ctx.app,
			(queriedGenes.get(ctx.app) || []).filter(g => g != gene)
		)
		load()
	}
	return {
		setReference: (r?: ReferenceChoice) => {
			reference = r
			return load()
		},
		destroy: () => tip.destroy()
	}
}

/** the genes searched for, as r.queried has them: each on its row of value, z-score and box, with its rank among
 * the genes with a z-score or why it has none, and a button that calls onRemove() with the name searched for */
export function renderQueriedRows(holder: any, r: Outliers, onRemove: (gene: string) => void) {
	const unit = r.unit || 'Value'
	const table = holder
		.append('table')
		.attr('data-testid', 'sjpp-sampleview-outliers-queried')
		.style('border-collapse', 'collapse')
		.style('margin-top', '6px')
		.style('font-size', '.95em')
	const head = table.append('tr').style('color', '#6b7280')
	for (const h of ['Gene', unit, 'z-score', 'Rank by z-score, highest first', `${unit} vs group`, ''])
		head.append('th').style('text-align', 'left').style('padding', '2px 8px 2px 0').text(h)
	for (const q of r.queried || []) {
		const tr = table.append('tr')
		// at the bottom of the row, with the box: the axis over it makes the row higher
		const cell = () => tr.append('td').style('padding', '1px 8px 1px 0').style('vertical-align', 'bottom')
		cell().text(q.row?.name || q.query)
		const unranked = `Not ranked: ${q.unranked}`
		if (q.row) {
			cell().style('text-align', 'right').text(q.row.value.toFixed(2))
			cell().style('text-align', 'right').text(q.row.z.toFixed(2))
			if (q.rank) cell().text(`${q.rank.toLocaleString()} of ${r.total.toLocaleString()}`)
			else cell().style('color', AXIS_COLOR).text(unranked)
			const box = cell().style('padding-top', '5px')
			if (q.row.box) {
				renderOwnAxis(box, q.row, 180, 10)
				renderBox(box, q.row, r, 'geneExpression', 180, 14)
			} else box.style('color', AXIS_COLOR).text('Distribution unavailable')
		} else {
			cell().attr('colspan', 4).style('color', AXIS_COLOR).text(unranked)
		}
		cell()
			.style('padding-right', '0')
			.append('button')
			.attr('aria-label', `Remove ${q.query}`)
			.attr('title', 'Remove')
			.style('border', 'none')
			.style('background', 'none')
			.style('padding', '0 4px')
			.style('cursor', 'pointer')
			.style('color', AXIS_COLOR)
			.text('×')
			.on('click', () => onRemove(q.query))
	}
}

/** the rows ranked by z-score: a gene set collection as one list, genes as their highest and lowest; each row on
 * the group's box when it has one, else as a bar of its z-score */
function renderRows(body: any, r: Outliers, kind: SampleOutliersKind) {
	const sections =
		kind == 'ssGSEA'
			? [{ title: '', rows: [...r.high, ...r.low.slice().reverse()] }]
			: [
					{ title: `Highest of ${r.total.toLocaleString()} genes`, rows: r.high.filter(row => row.z > 0) },
					{ title: 'Lowest', rows: r.low }
			  ]
	const max = Math.max(1, ...r.high.concat(r.low).map(row => Math.abs(row.z)))
	// bar width
	const w = 120
	// box width: wider for gene sets, all on one axis
	const bw = kind == 'ssGSEA' ? 260 : 180
	const hasBox = r.high.concat(r.low).some(row => row.box)
	const domain = getSharedDomain(r.high.concat(r.low), kind)
	const wrap = body.append('div').style('display', 'flex').style('gap', '30px').style('flex-wrap', 'wrap')
	for (const s of sections) {
		const col = wrap.append('div').attr('data-testid', 'sjpp-sampleview-outliers-rows')
		if (s.title) col.append('div').style('font-weight', 600).style('margin-bottom', '4px').text(s.title)
		const table = col.append('table').style('border-collapse', 'collapse').style('font-size', '.85em')
		const head = table.append('tr').style('color', '#6b7280')
		for (const h of [
			kind == 'ssGSEA' ? 'Gene set' : 'Gene',
			kind == 'ssGSEA' ? 'Score' : r.unit || 'Value',
			'z-score',
			hasBox ? `${kind == 'ssGSEA' ? 'Score' : r.unit || 'Value'} vs group` : ''
		])
			head.append('th').style('text-align', 'left').style('padding', '2px 8px 2px 0').text(h)
		for (const row of s.rows) {
			const tr = table.append('tr')
			tr.append('td').style('padding', '1px 8px 1px 0').text(row.name)
			tr.append('td').style('padding', '1px 8px 1px 0').style('text-align', 'right').text(row.value.toFixed(2))
			tr.append('td').style('padding', '1px 8px 1px 0').style('text-align', 'right').text(row.z.toFixed(2))
			if (hasBox) {
				const cell = tr.append('td')
				if (row.box) renderBox(cell, row, r, kind, bw, 14, domain)
				else cell.style('color', AXIS_COLOR).text('Distribution unavailable')
				continue
			}
			const bar = tr
				.append('td')
				.append('div')
				.style('position', 'relative')
				.style('width', `${w}px`)
				.style('height', '10px')
			bar
				.append('div')
				.style('position', 'absolute')
				.style('left', `${w / 2}px`)
				.style('top', '0')
				.style('width', '1px')
				.style('height', '10px')
				.style('background', '#d1d5db')
			bar
				.append('div')
				.style('position', 'absolute')
				.style('top', '1px')
				.style('height', '8px')
				.style('left', row.z > 0 ? `${w / 2}px` : `${w / 2 - ((w / 2) * Math.abs(row.z)) / max}px`)
				.style('width', `${((w / 2) * Math.abs(row.z)) / max}px`)
				.style('background', row.z > 0 ? HIGH_COLOR : LOW_COLOR)
		}
		if (domain) {
			const tr = table.append('tr')
			tr.append('td').attr('colspan', 3)
			renderAxis(tr.append('td').style('padding-bottom', '12px'), domain, bw, 5, 10)
		}
	}
	if (hasBox) renderBoxLegend(body, kind, r.unit)
}

/** ssGSEA: one axis for all the rows shown, as gene set scores are in a narrow range, from the least to the
 * greatest of the groups' values and the sample's; undefined for genes, each on its own axis. Not rounded out to
 * round ticks, which can leave a third of the width empty */
function getSharedDomain(rows: SampleOutlierRow[], kind: SampleOutliersKind): [number, number] | undefined {
	if (kind != 'ssGSEA') return
	const values = rows.flatMap(row => (row.box ? [row.box.min, row.box.max, row.value] : []))
	if (!values.length) return
	return [Math.min(...values), Math.max(...values)]
}

/** the shared axis under the boxes, aligned with their scale */
function renderAxis(holder: any, domain: [number, number], width: number, ticks: number, fontSize: number) {
	const svg = holder
		.append('svg')
		.attr('width', width)
		.attr('height', fontSize + 6)
		.style('display', 'block')
		// the end labels may reach past the axis
		.style('overflow', 'visible')
	const axis = svg.append('g').call(
		axisBottom(
			scaleLinear()
				.domain(domain)
				.range([BOX_PAD, width - BOX_PAD])
		)
			.ticks(ticks)
			.tickSize(3)
	)
	axisstyle({ axis, color: AXIS_COLOR, fontsize: fontSize, showline: true })
}

/** the sample's value as a tick on the reference group's box, on the shared axis of the rows when given, else on
 * the row's own: from the least to the greatest of the group's values and the sample's, expression on the
 * log2(value+1) scale of its z-score, as the values of a gene are mostly low with a long tail of high ones */
function renderBox(
	holder: any,
	row: SampleOutlierRow,
	r: Outliers,
	kind: SampleOutliersKind,
	width: number,
	height: number,
	domain?: [number, number]
) {
	const b = row.box!
	const x = getBoxScale(row, kind, width, domain)
	const mid = height / 2
	const svg = holder.append('svg').attr('width', width).attr('height', height).style('display', 'block')
	// on a shared axis, zero lines up down the rows, when it is within the axis
	if (domain && x(0) > BOX_PAD && x(0) < width - BOX_PAD)
		svg.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y1', 0).attr('y2', height).attr('stroke', ZERO_COLOR)
	const f = (v: number) => v.toFixed(2)
	const unit = r.unit ? ' ' + r.unit : ''
	svg
		.append('title')
		.text(
			`${row.name}\nthis sample: ${f(row.value)}${unit} (z = ${row.z})\n${referenceText(r)}:\n` +
				`median ${f(b.p50)}, quartiles ${f(b.p25)} to ${f(b.p75)}\n` +
				`whiskers ${f(b.w1)} to ${f(b.w2)}, range ${f(b.min)} to ${f(b.max)}`
		)
	// the group's values beyond the whiskers, as a dotted line to its least and greatest
	for (const [a, c] of [
		[b.min, b.w1],
		[b.w2, b.max]
	]) {
		if (a == c) continue
		svg
			.append('line')
			.attr('x1', x(a))
			.attr('x2', x(c))
			.attr('y1', mid)
			.attr('y2', mid)
			.attr('stroke', BOX_LINE)
			.attr('stroke-dasharray', '1,2')
	}
	svg.append('line').attr('x1', x(b.w1)).attr('x2', x(b.w2)).attr('y1', mid).attr('y2', mid).attr('stroke', BOX_LINE)
	for (const w of [b.w1, b.w2])
		svg
			.append('line')
			.attr('x1', x(w))
			.attr('x2', x(w))
			.attr('y1', mid - height / 5)
			.attr('y2', mid + height / 5)
			.attr('stroke', BOX_LINE)
	svg
		.append('rect')
		.attr('x', x(b.p25))
		.attr('width', Math.max(1, x(b.p75) - x(b.p25)))
		.attr('y', height * 0.2)
		.attr('height', height * 0.6)
		.attr('fill', BOX_FILL)
		.attr('stroke', BOX_LINE)
	svg
		.append('line')
		.attr('x1', x(b.p50))
		.attr('x2', x(b.p50))
		.attr('y1', height * 0.2)
		.attr('y2', height * 0.8)
		.attr('stroke', MEDIAN_COLOR)
		.attr('stroke-width', 1.5)
	svg
		.append('line')
		.attr('data-testid', 'sjpp-sampleview-outliers-sample')
		.attr('x1', x(row.value))
		.attr('x2', x(row.value))
		.attr('y1', 0)
		.attr('y2', height)
		.attr('stroke', row.z >= 0 ? HIGH_COLOR : LOW_COLOR)
		.attr('stroke-width', 2.5)
}

/** the x position of a value on the box of a row, of a width: see renderBox() for the axis */
function getBoxScale(row: SampleOutlierRow, kind: SampleOutliersKind, width: number, domain?: [number, number]) {
	const b = row.box!
	const scale = kind == 'geneExpression' ? (v: number) => Math.log2(v + 1) : (v: number) => v
	let [lo, hi] = domain || [scale(Math.min(b.min, row.value)), scale(Math.max(b.max, row.value))]
	if (hi == lo) {
		lo -= 0.5
		hi += 0.5
	}
	return (v: number) => BOX_PAD + ((scale(v) - lo) / (hi - lo)) * (width - 2 * BOX_PAD)
}

/** over the box of a gene on its own axis, as renderBox() draws it under this: that axis, in the file's unit, so
 * that the values of the box and of the sample can be read */
function renderOwnAxis(holder: any, row: SampleOutlierRow, width: number, fontSize: number) {
	const b = row.box!
	const lo = Math.min(b.min, row.value)
	const hi = Math.max(b.max, row.value)
	const x = getBoxScale(row, 'geneExpression', width)
	const svg = holder
		.append('svg')
		.attr('data-testid', 'sjpp-sampleview-outliers-ownaxis')
		.attr('width', width)
		.attr('height', fontSize + 6)
		.style('display', 'block')
		// the end labels may reach past the axis
		.style('overflow', 'visible')
	const ticks = getOwnAxisTicks(lo, hi, x, OWN_AXIS_TICK_GAP)
	// the axis is in the positions of the box, so that a tick is where the box has its value, also for a value
	// below 0; both ends are at the middle for a gene of one value
	const scale = scaleLinear()
		.domain([x(lo), x(hi)])
		.range([x(lo), x(hi)])
	const axis = svg
		.append('g')
		.attr('transform', `translate(0,${fontSize + 5})`)
		.call(
			axisTop(scale)
				.tickValues(ticks.map(x))
				.tickFormat((_, i) => getOwnAxisLabel(ticks[i]))
				.tickSize(3)
		)
	axisstyle({ axis, color: AXIS_COLOR, fontsize: fontSize, showline: true })
}

/** the label of a tick of the axis of a gene's own box: a round value of 10000 or more is shortened, e.g. 20k, as
 * a long number would run into the next; any other value is in full, as shortened it could read as another's */
export function getOwnAxisLabel(v: number): string {
	return v >= 10000 && v % 1000 == 0 ? format('~s')(v) : String(v)
}

/** the tick values of the axis of a gene's own box, from lo to hi at the positions of x(): 0 and the round values
 * that are at least minGap apart on the log scale, 1 and 10 etc before 5 and 50, then 2 and 20, so that the low
 * values, which the log scale spreads out, have ticks as the high ones do */
export function getOwnAxisTicks(lo: number, hi: number, x: (v: number) => number, minGap: number): number[] {
	// a gene of one value in the group and the sample
	if (hi <= lo) return [lo]
	const ticks: number[] = []
	const add = (v: number) => {
		if (v >= lo && v <= hi && ticks.every(t => Math.abs(x(t) - x(v)) >= minGap)) ticks.push(v)
	}
	add(0)
	// a range up to 0 or below, of a file with values below 0, has no round value above 0, nor a power of 10
	if (hi > 0) {
		const maxPower = Math.floor(Math.log10(hi))
		for (const multiple of [1, 5, 2]) {
			// down to 0.01, or to two powers under a greatest value below 1
			for (let power = maxPower; power >= Math.min(maxPower, 0) - 2; power--)
				add(Number((multiple * 10 ** power).toPrecision(12)))
		}
	}
	// a range without two round values, e.g. 11 to 14, or -0.5 to 0
	if (ticks.length < 2) for (const v of linearTicks(lo, hi, 3)) add(v)
	return ticks.sort((a, b) => a - b)
}

/** what the box and the tick of a row are, and for genes, that their positions are not comparable between rows */
function renderBoxLegend(body: any, kind: SampleOutliersKind, unit?: string) {
	const legend = body.append('div').style('font-size', '.75em').style('color', '#6b7280').style('margin-top', '8px')
	legend
		.append('div')
		.text(
			`Box: the reference group${kind == 'ssGSEA' ? ', all rows on one scale' : ''}: median, quartiles, whiskers ` +
				'to the farthest values within 1.5 IQR, dotted to the least and greatest. Colored tick: this sample.'
		)
	if (kind == 'geneExpression')
		legend
			.append('div')
			.style('margin-top', '3px')
			.text(
				"No common axis: each gene is on its own log scale, from the group's least to greatest value and " +
					"the sample's. Compare a tick only with its own gene's box; where a box sits and how wide it is " +
					`are not comparable between genes. For the level, see the ${unit || 'value'} column; for how ` +
					'unusual the sample is, the z-score.'
			)
}
