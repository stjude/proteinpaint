import type { SampleGroupFit, SampleOutlierRow, SampleOutliersKind, TermdbSampleOutliersResponse } from '#types'
import type { Sample, SampleTool, ToolContext } from './sampleView.tiles.ts'
import { filterInit } from '#filter'
import { addGeneSearchbox, axisstyle, GeneSetEditUI, Menu } from '#dom'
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
 *
 * With a reference group term chosen, the expanded tile also shows how
 * close the sample is to each group of the term (e.g. each molecular
 * subgroup): its correlation with each group's centroid, and the groups
 * of its most similar samples. The user can select the genes or gene sets
 * to compare by instead.
 *
 * Expanded, the rows of an absolute z-score below 1 are not listed, and
 * the top rows are listed until all are asked for. With custom genes or
 * gene sets chosen, those are listed in their place, all of them, and the
 * sample is compared with the groups by them.
 *********************************************************************/

type Outliers = Exclude<TermdbSampleOutliersResponse, { error: any }>
/** the response of each reference group the tile was shown with, by reference id, or by 'custom:' and the filter */
type OutlierData = {
	byReference: Map<string, Promise<Outliers>>
	first: Outliers
	/** the custom genes or gene sets the user selected; kept when .useSelected is turned off */
	selectedItems?: string[]
	/** the tile is of the custom genes or gene sets: they are listed in place of the ranked rows, and the sample is
	compared with the groups by them */
	useSelected?: boolean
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
/** groups shown as bars of their correlation with the sample, the closest first; the assigned group is added
 * when it is not among them */
const FIT_BARS = 10
/** with fewer custom genes or gene sets than this, the most similar samples are not shown: over a few values many
 * samples correlate equally with the sample, and which of them are the nearest is arbitrary */
const FIT_NEIGHBORS_MIN_ITEMS = 10
/** least and most genes or gene sets to select for the comparison with the groups, as the route takes */
const FIT_MIN_ITEMS = 3
const FIT_MAX_ITEMS = 500
/** expanded, a row of a lower absolute z-score is not listed */
const MIN_ABS_Z = 1
/** expanded, the rows listed before all are asked for: of the gene sets, and of the genes each way */
const TOP_ROWS = 10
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
	/** genes: those searched for; groupFit: also the similarity to the groups of the reference term; selectedItems:
	the custom genes or gene sets */
	opts: { genes?: string[]; groupFit?: boolean; selectedItems?: string[] } = {}
) {
	const vocabApi = ctx.app.vocabApi
	const headers = await vocabApi.mayGetAuthHeaders('termdb')
	const body: any = { genome: ctx.vocab.genome, dslabel: ctx.vocab.dslabel, sample: sample.sampleName, kind }
	if (reference) body.reference = reference
	if (referenceFilter) body.referenceFilter = referenceFilter
	if (opts.groupFit) body.groupFit = true
	if (opts.selectedItems) body.selectedItems = opts.selectedItems
	if (opts.genes) {
		body.genes = opts.genes
		body.limit = 1
	} else if (kind == 'geneExpression') body.limit = EXPRESSION_LIMIT
	const r = await vocabApi.dofetch3('termdb/sampleOutliers', { headers, body }, vocabApi.opts.fetchOpts)
	if (r?.status == 404) return null
	if (r?.error) throw r.error
	return r as Outliers
}

/** the reference group as text, e.g. "vs Diagnosis: BCP-ALL (2,929 samples)" */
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
		.style('color', AXIS_COLOR)
		.style('margin-top', '4px')
		.text(referenceText(r))
	// genes have no common axis: the face has no room for the legend of the expanded tile, so say it here
	if (kind == 'geneExpression' && [...high, ...low].some(row => row.box))
		face
			.append('div')
			.style('font-size', '.7em')
			.style('color', AXIS_COLOR)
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
	// under the reference groups: the genes or gene sets the user selects, for the list of them and the similarity
	const picker = controls
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-outliers-picker')
		.style('margin-top', '6px')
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
	// the menu to select the custom genes or gene sets
	const tip = new Menu({ padding: '8px' })
	let geneSetEdit: GeneSetEditUI | undefined
	let destroyed = false
	const destroy = () => {
		if (destroyed) return
		destroyed = true
		filter.destroy()
		geneQuery?.destroy()
		geneSetEdit?.api.destroy()
		tip.destroy()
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
			body.append('div').style('color', AXIS_COLOR).text('Add a filter to define the group of samples to compare with.')
			return
		}
		// a custom group is identified by its filter
		const key = filter ? 'custom:' + JSON.stringify(filter) : id
		const items = data.useSelected ? data.selectedItems : undefined
		if (data.useSelected && !items) {
			body
				.append('div')
				.style('color', AXIS_COLOR)
				.text(`Select at least ${FIT_MIN_ITEMS} ${kind == 'ssGSEA' ? 'gene sets' : 'genes'} to show.`)
			return
		}
		const wait = body.append('div').style('color', AXIS_COLOR).text('Loading…')
		let r: Outliers | null
		try {
			let p = data.byReference.get(key)
			if (!p) p = fetchOutliers(ctx, sample, kind, id, filter, { selectedItems: items }) as Promise<Outliers>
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
		/* the rows, and with a term group the sample's closeness to every group of the term, always on their right:
		in a tile too narrow for both, the column of the rows gives way, its lists going under each other, and a tile
		narrower still scrolls sideways */
		const layout = body.append('div').style('display', 'flex').style('gap', '28px').style('align-items', 'flex-start')
		const left = layout.append('div').style('flex', '0 1 auto')
		if (items) renderSelectedRows(left.append('div'), items, r, kind)
		else renderRows(left.append('div'), r, kind)
		if (id != 'custom' && r.reference.id != 'all') {
			const holder = layout.append('div').attr('data-testid', 'sjpp-sampleview-outliers-groupfit').style('flex', 'none')
			showGroupFit(holder, r.reference.id, () => call == shown)
		}
		// not with custom genes: each has its row, and the ranked lists the rank is of are not shown
		if (!items) geneQuery?.setReference({ id, filter })
	}

	/** requested apart from the rows, as it takes a pass over the file for all groups of the term on first use; by
	 * the genes or gene sets the user selected, when there are some */
	const showGroupFit = async (holder: any, termId: string, isCurrent: () => boolean) => {
		const wait = holder.append('div').style('color', AXIS_COLOR).text('Loading the similarity to the groups…')
		const items = data.useSelected ? data.selectedItems : undefined
		const key = 'fit:' + termId
		let p = data.byReference.get(key)
		if (!p) {
			p = fetchOutliers(ctx, sample, kind, termId, undefined, {
				groupFit: true,
				selectedItems: items
			}) as Promise<Outliers>
			data.byReference.set(key, p)
		}
		try {
			const r = await p
			if (!isCurrent()) return
			wait.remove()
			if (r?.groupFit) renderGroupFit(holder, r.groupFit, kind, !!items)
		} catch (e: any) {
			data.byReference.delete(key)
			if (isCurrent()) wait.text('Error: ' + (e.message || e))
		}
	}

	/** the custom genes or gene sets, or the default ones, apply to every reference group: the responses kept are of
	 * the choice before */
	const redraw = () => {
		tip.hide()
		data.byReference.clear()
		renderPicker()
		show(current)
	}
	const select = (lst: string[]) => {
		data.selectedItems = lst
		redraw()
	}
	const renderPicker = () => {
		geneQuery?.setVisible(!data.useSelected)
		picker.selectAll('*').remove()
		renderItemPicker(
			picker,
			kind,
			`sjpp-sampleview-outliers-items-${kind}-${sample.sampleName}`,
			data,
			showItemMenu,
			redraw
		)
	}

	/** under the button, the menu to select the custom genes or gene sets */
	const showItemMenu = (btn: any) => {
		tip.clear().showunder(btn)
		if (kind == 'ssGSEA') return renderGeneSetPicker(tip.d, ctx, data.selectedItems, select)
		// in a div of its own, as destroying the menu of the previous opening removes its holder
		geneSetEdit?.api.destroy()
		geneSetEdit = new GeneSetEditUI({
			holder: tip.d.append('div') as any,
			genome: ctx.genome,
			geneList: (data.selectedItems || []).map(gene => ({ gene })),
			vocabApi: ctx.app.vocabApi,
			mode: 'geneExpression',
			minNumGenes: FIT_MIN_ITEMS,
			maxNumGenes: FIT_MAX_ITEMS,
			callback: ({ geneList }) => select(geneList.map(g => g.gene))
		})
	}
	renderPicker()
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
			const r = await fetchOutliers(ctx, sample, 'geneExpression', reference.id, reference.filter, { genes })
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
		/** hidden with custom genes; the genes searched for are kept, and shown again with the next reference */
		setVisible: (visible: boolean) => wrap.style('display', visible ? null : 'none'),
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
 * the group's box when it has one, else as a bar of its z-score. The top rows are listed, and all on request */
function renderRows(body: any, r: Outliers, kind: SampleOutliersKind) {
	const high = r.high.filter(row => row.z >= MIN_ABS_Z)
	const low = r.low.filter(row => row.z <= -MIN_ABS_Z)
	const what = kind == 'ssGSEA' ? 'gene sets' : 'genes'
	if (!high.length && !low.length) {
		body
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-outliers-none')
			.style('color', AXIS_COLOR)
			.style('font-size', '.85em')
			.text(
				`None of the ${r.total.toLocaleString()} ${what} has a z-score of ${MIN_ABS_Z} or above, or of -${MIN_ABS_Z} or below.`
			)
		return
	}
	// gene sets: the top ones by absolute z-score, the highest first as in the full list; genes: the top ones each way
	const top = new Set(
		high
			.concat(low)
			.sort((a, b) => Math.abs(b.z) - Math.abs(a.z))
			.slice(0, TOP_ROWS)
	)
	const sections =
		kind == 'ssGSEA'
			? [{ title: '', rows: [...high, ...low.slice().reverse()], top: (row: SampleOutlierRow) => top.has(row) }]
			: [
					{ title: `Highest of ${r.total.toLocaleString()} genes`, rows: high, top: (_, i: number) => i < TOP_ROWS },
					{ title: 'Lowest', rows: low, top: (_, i: number) => i < TOP_ROWS }
			  ]
	const wrap = body.append('div').style('display', 'flex').style('gap', '20px').style('flex-wrap', 'wrap')
	for (const s of sections) {
		const col = wrap.append('div').attr('data-testid', 'sjpp-sampleview-outliers-rows')
		if (s.title) col.append('div').style('font-weight', 600).style('margin-bottom', '4px').text(s.title)
		if (!s.rows.length) {
			col.append('div').style('color', AXIS_COLOR).style('font-size', '.85em').text('None')
			continue
		}
		const holder = col.append('div')
		const topRows = s.rows.filter(s.top)
		// each list is expanded on its own, when it has more than its top rows
		let all = false
		const draw = () => {
			holder.selectAll('*').remove()
			const expand = topRows.length < s.rows.length && {
				all,
				title: all
					? `Show the top ${TOP_ROWS} only`
					: `Show all ${s.rows.length.toLocaleString()} ${what}${s.title ? ' of this list' : ''}`,
				flip: () => {
					all = !all
					draw()
				}
			}
			renderRowTable(holder, all ? s.rows : topRows, r, kind, expand || undefined)
		}
		draw()
	}
	// ssGSEA lists every gene set of the collection but these; of the genes, only the highest and lowest are listed
	const hidden = r.total - high.length - low.length
	if (kind == 'ssGSEA' && hidden > 0)
		body
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-outliers-hidden')
			.style('color', AXIS_COLOR)
			.style('font-size', '.75em')
			.style('margin-bottom', '6px')
			.text(`Not listed: ${hidden} ${what} with a z-score between -${MIN_ABS_Z} and ${MIN_ABS_Z}`)
	if (high.concat(low).some(row => row.box)) renderBoxLegend(body, kind, r.unit)
}

/** the custom genes or gene sets, every one with a row, whatever its z-score, the highest first; those without a
 * row are named */
function renderSelectedRows(div: any, items: string[], r: Outliers, kind: SampleOutliersKind) {
	const what = kind == 'ssGSEA' ? 'gene sets' : 'genes'
	div.attr('data-testid', 'sjpp-sampleview-outliers-selected')
	div.append('div').style('font-weight', 600).style('margin-bottom', '4px').text(`Custom ${what}`)
	const rows = (r.selected || []).slice().sort((a, b) => b.z - a.z)
	if (rows.length) renderRowTable(div, rows, r, kind)
	const listed = new Set(rows.map(row => row.name))
	const missing = items.filter(i => !listed.has(i))
	if (missing.length)
		div
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-outliers-selected-missing')
			.style('font-size', '.75em')
			.style('color', AXIS_COLOR)
			.style('margin-bottom', '6px')
			.style('max-width', '460px')
			.text(`No value or z-score for: ${missing.join(', ')}`)
	if (rows.some(row => row.box)) renderBoxLegend(div, kind, r.unit)
}

/** a table of rows: the name, the sample's value and z-score, and the value on the group's box when the rows have
 * one, else a bar of the z-score */
function renderRowTable(
	col: any,
	rows: SampleOutlierRow[],
	r: Outliers,
	kind: SampleOutliersKind,
	/** for a list of more rows than its top ones: whether all are listed, and to list all or the top ones */
	expand?: { all: boolean; title: string; flip: () => void }
) {
	const max = Math.max(1, ...rows.map(row => Math.abs(row.z)))
	// bar width
	const w = 120
	// box width: wider for gene sets, all on one axis
	const bw = kind == 'ssGSEA' ? 260 : 170
	const hasBox = rows.some(row => row.box)
	const domain = getSharedDomain(rows, kind)
	const table = col.append('table').style('border-collapse', 'collapse').style('font-size', '.85em')
	const head = table.append('tr').style('color', AXIS_COLOR)
	for (const h of [
		kind == 'ssGSEA' ? 'Gene set' : 'Gene',
		kind == 'ssGSEA' ? 'Score' : r.unit || 'Value',
		'z-score',
		hasBox ? `${kind == 'ssGSEA' ? 'Score' : r.unit || 'Value'} vs group` : ''
	])
		head.append('th').style('text-align', 'left').style('padding', '2px 8px 2px 0').text(h)
	if (expand) renderExpandIcon(head.select('th:last-child'), expand)
	for (const row of rows) {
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

/** at the right end of a list's header, the icon of the tile's own expand button, to list all rows or the top ones */
function renderExpandIcon(th: any, expand: { all: boolean; title: string; flip: () => void }) {
	const icon = th
		.append('button')
		.attr('type', 'button')
		.attr('data-testid', 'sjpp-sampleview-outliers-toggle')
		.attr('title', expand.title)
		.attr('aria-label', expand.title)
		.attr('aria-expanded', String(expand.all))
		.style('float', 'right')
		.style('cursor', 'pointer')
		.style('color', '#374151')
		.style('font-size', '1.3em')
		.style('font-weight', 'normal')
		.style('line-height', '1')
		.style('padding', '0 3px')
		.style('border', '1px solid #d1d5db')
		.style('border-radius', '3px')
		.style('background', 'none')
		.text(expand.all ? '⤡' : '⤢')
		.on('mouseover', () => icon.style('background', '#e5e7eb'))
		.on('mouseout', () => icon.style('background', 'none'))
		.on('click', expand.flip)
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
	// no wider than the rows, so that the similarity to the groups fits on their right
	const legend = body
		.append('div')
		.style('font-size', '.75em')
		.style('color', AXIS_COLOR)
		.style('margin-top', '8px')
		.style('max-width', '640px')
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

/** how close the sample is to each group of the reference term: a table of the groups' correlations with the
 * sample and of the groups of its most similar samples, and under it the notes */
function renderGroupFit(
	holder: any,
	fit: SampleGroupFit | { unavailable: string },
	kind: SampleOutliersKind,
	/** the user selected the genes or gene sets */
	selected: boolean
) {
	const title = holder.append('div').style('font-weight', 600).style('margin-bottom', '4px')
	if ('unavailable' in fit) {
		title.text('Similarity to the groups')
		holder
			.append('div')
			.style('color', AXIS_COLOR)
			.style('font-size', '.85em')
			.text(`Not available: ${fit.unavailable}`)
		return
	}
	title.text(`Similarity to ${fit.termName}`)
	const byValue = new Map(fit.groups.map(g => [g.value, g]))
	const label = (v?: string) => (v ? byValue.get(v)?.label || v : '')
	const showNearest = !selected || fit.markers >= FIT_NEIGHBORS_MIN_ITEMS
	renderFitBars(holder, fit, label, showNearest)
	renderFitNotes(holder, fit, kind, selected, label, showNearest)
}

/** the choice of the default gene sets or genes, or custom ones, with the button to select those after its radio */
function renderItemPicker(
	div: any,
	kind: SampleOutliersKind,
	/** name of the radio buttons */
	name: string,
	data: OutlierData,
	showMenu: (btn: HTMLElement) => void,
	redraw: () => void
) {
	const what = kind == 'ssGSEA' ? 'gene sets' : 'genes'
	div
		.append('span')
		.style('margin-right', '8px')
		.text(kind == 'ssGSEA' ? 'Gene sets:' : 'Genes:')
	const options: [boolean, string][] = [
		[false, kind == 'ssGSEA' ? data.first.collection || 'Default gene sets' : 'All genes'],
		[true, `Custom ${what}`]
	]
	for (const [custom, text] of options) {
		const label = div.append('label').style('margin-right', '14px')
		label
			.append('input')
			.attr('type', 'radio')
			.attr('name', name)
			.attr('value', custom ? 'custom' : 'default')
			.property('checked', !!data.useSelected == custom)
			.on('change', () => {
				data.useSelected = custom
				redraw()
			})
		label.append('span').text(' ' + text)
	}
	if (!data.useSelected) return
	const n = data.selectedItems?.length
	if (n) div.append('span').style('margin-right', '6px').text(`${n} selected`)
	div
		.append('button')
		.text(n ? 'Change' : `Select ${what}`)
		.on('click', (event: Event) => showMenu(event.currentTarget as HTMLElement))
}

/** the term dictionary of the genome's gene set db with several terms selected at once, as matrix selects its rows:
 * the gene sets selected on top, each removed by a click, and a submit button. Any gene set can be selected, not only
 * those of the tile's collection */
async function renderGeneSetPicker(
	div: any,
	ctx: ToolContext,
	items: string[] | undefined,
	select: (lst: string[]) => void
) {
	div.style('width', '500px').style('max-height', '70vh').style('overflow-y', 'auto')
	// the first gene set db of the genome, as the ssGSEA term search uses
	const genesetDbName = Object.keys(ctx.genome?.termdbs || {})[0]
	if (!genesetDbName) {
		div.style('color', AXIS_COLOR).text('This genome has no gene set dictionary.')
		return
	}
	const note = div.append('div').style('font-size', '.85em').style('color', '#b45309')
	const termdb = await import('#termdb/app')
	await termdb.appInit({
		holder: div.append('div').attr('data-testid', 'sjpp-sampleview-outliers-picker-tree'),
		state: {
			dslabel: genesetDbName,
			genome: ctx.vocab.genome,
			nav: { header_mode: 'search_only' },
			// with the type of a gene set term of the db, so that a click on one already selected removes it
			selectedTerms: (items || []).map(id => ({ id, name: id, type: 'categorical', isleaf: true }))
		},
		tree: {
			minTermsToSubmit: FIT_MIN_ITEMS,
			submit_lst: (terms: any[]) => {
				const names = [...new Set(terms.map(t => t.id || t.name))]
				if (names.length > FIT_MAX_ITEMS) return note.text(`Select at most ${FIT_MAX_ITEMS} gene sets.`)
				select(names)
			}
		}
	})
}

/** a bar of each group's correlation with the sample, the closest first, the assigned group highlighted */
function renderFitBars(holder: any, fit: SampleGroupFit, label: (v?: string) => string, showNearest: boolean) {
	const nearest = new Map(fit.neighbors.counts.map(c => [c.value, c.n]))
	const { shown } = getFitGroupsShown(fit, showNearest)
	const lo = Math.min(0, ...shown.map(g => g.rho!)),
		hi = Math.max(0, ...shown.map(g => g.rho!))
	const w = 100
	const x = scaleLinear()
		.domain([lo, hi == lo ? lo + 1 : hi])
		.range([0, w])
	const table = holder.append('table').style('border-collapse', 'collapse').style('font-size', '.85em')
	const head = table.append('tr').style('color', AXIS_COLOR)
	const k = fit.neighbors.k
	// the nearest samples' column apart from the bars, so that its squares do not read as part of a bar
	const gap = '24px'
	for (const h of ['Group', 'Samples', 'ρ', '', ...(showNearest ? [`${k} nearest`] : [])])
		head.append('th').style('text-align', 'left').style('padding', '2px 8px 2px 0').text(h)
	if (showNearest)
		head
			.select('th:last-child')
			.style('padding-left', gap)
			.attr('title', `The groups of the ${k} samples whose profiles correlate the most with this sample's`)
	for (const g of shown) {
		const own = g.value == fit.assigned
		const tr = table.append('tr').attr('data-testid', own ? 'sjpp-sampleview-outliers-groupfit-assigned' : null)
		const name = label(g.value)
		// a long name is cut, and shown in full on hover
		tr.append('td')
			.attr('title', own ? `${name}: the group this sample is assigned to` : name)
			.style('padding', '1px 8px 1px 0')
			.style('max-width', '120px')
			.style('white-space', 'nowrap')
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
			.style('font-weight', own ? 600 : null)
			.text(name)
		tr.append('td').style('padding', '1px 8px 1px 0').style('text-align', 'right').text(g.n.toLocaleString())
		tr.append('td').style('padding', '1px 8px 1px 0').style('text-align', 'right').text(g.rho!.toFixed(2))
		const svg = tr.append('td').append('svg').attr('width', w).attr('height', 12).style('display', 'block')
		const x0 = x(0),
			x1 = x(g.rho!)
		svg
			.append('rect')
			.attr('x', Math.min(x0, x1))
			.attr('width', Math.max(1, Math.abs(x1 - x0)))
			.attr('y', 2)
			.attr('height', 8)
			.attr('fill', own ? g.color || HIGH_COLOR : BOX_LINE)
		if (!showNearest) continue
		// a square for each of the most similar samples, filled for those of this group
		const n = nearest.get(g.value) || 0
		const dots = tr
			.append('td')
			.style('padding-left', gap)
			.attr('title', `${n} of the ${k} most similar samples`)
			.append('svg')
			.attr('width', k * 6)
			.attr('height', 12)
			.style('display', 'block')
		for (let i = 0; i < k; i++)
			dots
				.append('rect')
				.attr('x', i * 6)
				.attr('y', 3)
				.attr('width', 5)
				.attr('height', 5)
				.attr('fill', i < n ? (own ? g.color || HIGH_COLOR : MEDIAN_COLOR) : 'none')
				.attr('stroke', i < n ? 'none' : BOX_FILL)
	}
}

/** the groups compared with the sample, and those of them in the table: the closest, and the assigned group and
 * those of the most similar samples when not among them */
function getFitGroupsShown(fit: SampleGroupFit, showNearest: boolean) {
	const compared = fit.groups.filter(g => typeof g.rho == 'number')
	const nearest = new Set(showNearest ? fit.neighbors.counts.map(c => c.value) : [])
	const shown = compared.filter((g, i) => i < FIT_BARS || g.value == fit.assigned || nearest.has(g.value))
	return { compared, shown }
}

/** under the table, a line each: what ρ is, what the row in bold is, and what is left out of the comparison */
function renderFitNotes(
	holder: any,
	fit: SampleGroupFit,
	kind: SampleOutliersKind,
	selected: boolean,
	label: (v?: string) => string,
	showNearest: boolean
) {
	const what = kind == 'ssGSEA' ? 'gene sets' : 'genes'
	const div = holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-outliers-groupfit-notes')
		.style('font-size', '.75em')
		.style('color', AXIS_COLOR)
		.style('margin-top', '6px')
		.style('max-width', '460px')
	const note = (text: string, testid?: string) =>
		div
			.append('div')
			.attr('data-testid', testid || null)
			.style('margin-bottom', '3px')
			.text(text)
	const n = fit.markers
	note(
		`ρ: correlation of this sample's ${kind == 'ssGSEA' ? 'gene set scores' : 'expression'} with each group's ` +
			`average, over ${
				selected
					? `the ${n} custom ${what}`
					: fit.markersPerGroup
					? `the genes that best characterize each group, up to ${fit.markersPerGroup} per group (${n} in all)`
					: `the ${n} gene sets`
			}, each relative to the average of the groups.`
	)
	const { compared, shown } = getFitGroupsShown(fit, showNearest)
	if (shown.some(g => g.value == fit.assigned))
		note(
			`In bold: the ${fit.termName} this sample is assigned to. It is not a result of this comparison.`,
			'sjpp-sampleview-outliers-groupfit-note'
		)
	else
		note(
			`This sample is assigned to ${label(fit.assigned)}, which is not in the table: ${
				fit.groups.find(g => g.value == fit.assigned)?.unavailable || 'it is not compared'
			}.`,
			'sjpp-sampleview-outliers-groupfit-note'
		).style('color', '#b45309')
	if (!showNearest)
		note(
			`With only ${n} custom ${what}, ρ can take few values and groups often tie: treat it as a rough indication. ` +
				`The ${fit.neighbors.k} most similar samples are not shown, as too many samples are equally similar to ` +
				`this one.`,
			'sjpp-sampleview-outliers-groupfit-nonearest'
		)
	const more = compared.length - shown.length
	if (more > 0) note(`Not listed: ${more} more groups, which are less similar to this sample.`)
	// each with its own reason, e.g. too few samples
	const leftOut = fit.groups.filter(g => g.unavailable)
	if (leftOut.length)
		note(`Groups left out of the comparison: ${leftOut.map(g => `${label(g.value)} (${g.unavailable})`).join(', ')}.`)
	if (fit.notUsed?.length)
		note(
			`Custom ${what} left out of the comparison, because they are not in the data or have no values in one of the ` +
				`groups: ${fit.notUsed.join(', ')}.`,
			'sjpp-sampleview-outliers-groupfit-notused'
		)
}
