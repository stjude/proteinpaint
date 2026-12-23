import { getCompInit, copyMerge, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase.ts'
import { Menu, DownloadMenu, make_radios, renderTable } from '#dom'
import { dofetch3 } from '#common/dofetch'
import type { LRGroup, SingleCellLRSampleData } from '#types'
import {
	getChordGroups,
	getChordPairs,
	getFilterOptions,
	getGroupTotals,
	drawChord,
	formatValue,
	type ChordGroup,
	type ChordLevel,
	type ChordMeasure,
	type ChordPair
} from './chord.ts'

/*********************************************************************
 * lrChord: the ligand-receptor cell-cell communication of one sample
 * (termdbConfig.queries.singleCell.LR) as a directed chord.
 *
 * An arc is a cell group and a ribbon the significant interactions from a
 * sender to a receiver. Beside the chord, a table lists the pairs; clicking
 * a ribbon or a row lists the interactions of the pair.
 *
 * A meta result of the single-cell app (e.g. the UMAP of all samples) has a
 * summary over the samples in place of a result (data.isSummary): its values
 * are means over the samples and it has no p-value, so no p-value or
 * significance is stated for it, and the samples behind each value are shown.
 *
 * config.sample: { sID } the sample name, as the other plots of the
 * single-cell app. Opened from the single-cell app (a plot button) and from
 * sample view (a tile).
 *********************************************************************/

export type LRChordSettings = {
	/** lineage-level groups, or the subtypes in place of the lineages that have them */
	level: ChordLevel
	/** what the width of a ribbon stands for */
	measure: ChordMeasure
	/** only the interactions of this pathway; '' for all */
	pathway: string
	/** only the interactions of this kind of signaling; '' for all */
	annotation: string
	/** outer radius of the arcs, in px */
	radius: number
	/** name of the group whose ribbons stand out; '' for none */
	focus: string
	/** sender and receiver of the pair whose interactions are listed; '' for none */
	pairSource: string
	pairTarget: string
}

export function getDefaultLRChordSettings(): LRChordSettings {
	return {
		level: 'lineage',
		measure: 'count',
		pathway: '',
		annotation: '',
		radius: 200,
		focus: '',
		pairSource: '',
		pairTarget: ''
	}
}

/** the display settings of the dataset, from termdbConfig.queries.singleCell.LR */
type LRConfig = {
	method: string
	valueLabel: string
	pvalueCutoff?: number
	minCellsPerGroup?: number
	groups: LRGroup[]
}

const PLOT_LABEL = 'Cell-cell communication'
const FADED_OPACITY = 0.08
const RIBBON_OPACITY = 0.65

class LRChord extends PlotBase implements RxComponent {
	static type = 'lrChord'
	type: string
	/** the result of dataSample, kept while the settings change */
	data?: SingleCellLRSampleData | null
	dataSample?: string

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.type = LRChord.type
	}

	async init() {
		const holder = this.opts.holder.append('div').attr('data-testid', 'sjpp-lrchord').style('padding', '10px')
		const errdiv = holder.append('div').attr('class', 'sja_errorbar').style('display', 'none')
		const controls = holder
			.append('div')
			.attr('data-testid', 'sjpp-lrchord-controls')
			.style('display', 'flex')
			.style('flex-wrap', 'wrap')
			.style('align-items', 'center')
			.style('gap', '6px 24px')
			.style('margin-bottom', '8px')
		const renderedData = holder
			.append('div')
			.style('display', 'flex')
			.style('flex-wrap', 'wrap')
			.style('align-items', 'flex-start')
			.style('gap', '10px 30px')
		const chartDiv = renderedData.append('div')
		this.dom = {
			holder,
			errdiv,
			controls,
			renderedData,
			svg: chartDiv.append('svg').attr('data-testid', 'sjpp-lrchord-svg').style('display', 'block'),
			notes: chartDiv
				.append('div')
				.attr('data-testid', 'sjpp-lrchord-notes')
				.style('font-size', '.8em')
				.style('color', '#666')
				// a plot sandbox may set nowrap
				.style('white-space', 'normal')
				.style('max-width', '460px'),
			panel: renderedData
				.append('div')
				.attr('data-testid', 'sjpp-lrchord-panel')
				.style('white-space', 'normal')
				.style('min-width', '320px'),
			tip: new Menu({ padding: '6px 8px' }),
			header: this.opts.header
		}
	}

	getState(appState: any) {
		const config = appState.plots.find((p: any) => p.id === this.id)
		if (!config) throw `No plot with id='${this.id}' found`
		return {
			config,
			vocab: appState.vocab,
			LR: appState.termdbConfig?.queries?.singleCell?.LR as LRConfig | undefined,
			// the separate set of the spatial samples, with its own cell groups
			spatialLR: appState.termdbConfig?.queries?.singleCell?.spatialLR as LRConfig | undefined
		}
	}

	async main() {
		const { config, vocab } = this.state
		if (!this.state.LR && !this.state.spatialLR) throw 'this dataset has no ligand-receptor data'
		const sample = getSampleName(config.sample)
		if (!sample) throw 'lrChord: config.sample is missing'
		if (this.dom.header) {
			this.dom.header.selectAll('*').remove()
			this.dom.header
				.append('span')
				.style('padding-right', '5px')
				.text(config.headerText || `Sample: ${sample}`)
			this.dom.header.append('span').style('font-size', '0.7em').style('opacity', 0.6).text(PLOT_LABEL.toUpperCase())
		}
		this.dom.errdiv.style('display', 'none')

		if (this.dataSample !== sample) {
			const data = await dofetch3('termdb/singleCell/LR', {
				body: { genome: vocab.genome, dslabel: vocab.dslabel, sample },
				signal: this.api?.getAbortSignal()
			})
			if (data.error) throw data.error
			this.data = data.nodata ? null : data
			this.dataSample = sample
		}
		this.dom.renderedData.style('display', 'flex')
		this.dom.tip.hide()
		if (!this.data) {
			this.dom.controls.selectAll('*').remove()
			this.dom.svg.selectAll('*').remove()
			this.dom.svg.attr('width', 0).attr('height', 0)
			this.dom.panel.selectAll('*').remove()
			this.dom.notes.text(`No cell-cell communication result for sample ${sample}.`)
			return
		}
		// the settings of the set that the result is of
		const LR = (this.data.resultSet ? this.state[this.data.resultSet] : this.state.LR) as LRConfig | undefined
		if (!LR) throw 'no settings for the ligand-receptor result of this sample'
		this.render(this.data, LR, config.settings.lrChord, sample)
	}

	render(data: SingleCellLRSampleData, LR: LRConfig, s: LRChordSettings, sample: string) {
		const hasSubtypes = data.groups.some(g => g.parent)
		const level: ChordLevel = s.level == 'subtype' && hasSubtypes ? 'subtype' : 'lineage'
		const { groups, leftOut } = getChordGroups(data.groups, LR.groups, level)
		const options = getFilterOptions(data, groups)
		// a filter value of another level or sample that is not an option here does not apply
		const pathway = options.pathways.includes(s.pathway) ? s.pathway : ''
		const annotation = options.annotations.includes(s.annotation) ? s.annotation : ''
		const pairs = getChordPairs(data, groups, { pathway, annotation })
		const focus = groups.some(g => g.name == s.focus) ? s.focus : ''
		const selected = pairs.find(p => p.source == s.pairSource && p.target == s.pairTarget)

		this.renderControls(
			{ level, measure: s.measure, pathway, annotation },
			hasSubtypes,
			options,
			LR,
			sample,
			!!data.isSummary
		)

		// displayed before drawing, so that the drawing can be measured
		this.dom.svg.style('display', pairs.length ? 'block' : 'none')
		const chord = drawChord(this.dom.svg, { groups, pairs, measure: s.measure, radius: s.radius, labels: true })
		const byName = new Map(groups.map(g => [g.name, g]))
		const isSummary = !!data.isSummary
		// a summary has no p-value, so no cutoff is stated for it
		const cutoff = isSummary || LR.pvalueCutoff === undefined ? '' : ` (p < ${LR.pvalueCutoff})`

		// what stands out: the selected pair, else the ribbons of the focused group, else all
		const stands = (p: ChordPair) => (selected ? p == selected : !focus || p.source == focus || p.target == focus)
		const resetRibbons = () =>
			chord.ribbons
				.attr('fill-opacity', (d: any) => (stands(d.pair) ? RIBBON_OPACITY : FADED_OPACITY))
				.attr('stroke', (d: any) => (selected && d.pair == selected ? '#191919' : '#fff'))
		resetRibbons()

		chord.ribbons
			.style('cursor', 'pointer')
			.attr('tabindex', 0)
			.attr('role', 'button')
			.attr('aria-label', (d: any) => `${byName.get(d.pair.source)!.label} to ${byName.get(d.pair.target)!.label}`)
			.on('mouseover', (event: any, d: any) => {
				chord.ribbons.attr('fill-opacity', (r: any) => (r == d ? 0.9 : FADED_OPACITY))
				this.showPairTip(
					event,
					d.pair,
					byName,
					LR,
					isSummary ? 'Interactions listed' : `Significant interactions${cutoff}`,
					isSummary
				)
			})
			.on('mouseout', () => {
				resetRibbons()
				this.dom.tip.hide()
			})
			.on('click', (_event: any, d: any) => this.selectPair(d.pair == selected ? undefined : d.pair))
			.on('keydown', (event: any, d: any) => {
				if (event.key == 'Enter' || event.key == ' ') {
					event.preventDefault()
					this.selectPair(d.pair == selected ? undefined : d.pair)
				}
			})

		chord.arcs
			.style('cursor', 'pointer')
			.on('mouseover', (event: any, d: any) => {
				chord.ribbons.attr('fill-opacity', (r: any) =>
					r.pair.source == d.group.name || r.pair.target == d.group.name ? RIBBON_OPACITY : FADED_OPACITY
				)
				this.showGroupTip(event, d.group, pairs, LR, cutoff, focus == d.group.name, isSummary)
			})
			.on('mouseout', () => {
				resetRibbons()
				this.dom.tip.hide()
			})
			.on('click', (_event: any, d: any) =>
				this.edit({ focus: focus == d.group.name ? '' : d.group.name, pairSource: '', pairTarget: '' })
			)

		this.renderNotes({ level, measure: s.measure, pairs, leftOut, withoutArc: chord.withoutArc, LR, cutoff, data })
		this.renderPanel({ pairs, selected, focus, byName, data, LR, measure: s.measure, sample })
	}

	renderControls(
		s: { level: ChordLevel; measure: ChordMeasure; pathway: string; annotation: string },
		hasSubtypes: boolean,
		options: { pathways: string[]; annotations: string[] },
		LR: LRConfig,
		sample: string,
		isSummary = false
	) {
		const div = this.dom.controls
		div.selectAll('*').remove()
		const addControl = (label: string) => {
			const d = div.append('div')
			d.append('span').style('color', '#666').style('padding-right', '6px').text(label)
			return d.append('span')
		}

		make_radios({
			holder: addControl('Cell groups'),
			styles: { display: 'inline-block' },
			options: [
				{ label: 'Lineages', value: 'lineage', checked: s.level == 'lineage', testid: 'sjpp-lrchord-level-lineage' },
				{
					label: 'Subtypes',
					value: 'subtype',
					checked: s.level == 'subtype',
					disabled: !hasSubtypes,
					title: hasSubtypes
						? 'Show the subtypes in place of the lineages that have subtypes'
						: `No subtype was analysed in ${isSummary ? 'any sample' : 'this sample'}`,
					testid: 'sjpp-lrchord-level-subtype'
				}
			],
			// the group names of the other level do not apply
			callback: (level: any) => this.edit({ level, focus: '', pairSource: '', pairTarget: '' })
		})

		make_radios({
			holder: addControl('Ribbon width'),
			styles: { display: 'inline-block' },
			options: [
				{
					label: 'Number of interactions',
					value: 'count',
					checked: s.measure == 'count',
					testid: 'sjpp-lrchord-measure-count'
				},
				{
					label: getSummedLabel(LR, isSummary),
					value: 'weight',
					checked: s.measure == 'weight',
					testid: 'sjpp-lrchord-measure-weight'
				}
			],
			callback: (measure: any) => this.edit({ measure })
		})

		const addSelect = (label: string, key: 'pathway' | 'annotation', values: string[], all: string) => {
			if (!values.length) return
			const select = addControl(label)
				.append('select')
				.attr('data-testid', `sjpp-lrchord-${key}`)
				.attr('aria-label', label)
				.on('change', () => this.edit({ [key]: select.property('value'), pairSource: '', pairTarget: '' }))
			select.append('option').attr('value', '').text(all)
			for (const v of values) select.append('option').attr('value', v).text(v)
			select.property('value', s[key])
		}
		addSelect('Pathway', 'pathway', options.pathways, `All (${options.pathways.length})`)
		addSelect('Signaling', 'annotation', options.annotations, 'All')

		div
			.append('button')
			.attr('type', 'button')
			.attr('data-testid', 'sjpp-lrchord-download')
			.text('Download')
			.on('click', (event: any) => {
				new DownloadMenu(
					[{ name: `${PLOT_LABEL} ${sample}`, svg: this.dom.svg }],
					`cell_cell_communication_${sample}`
				).show(event.clientX, event.clientY, event.target)
			})
	}

	renderNotes(arg: {
		level: ChordLevel
		measure: ChordMeasure
		pairs: ChordPair[]
		leftOut: string[]
		withoutArc: string[]
		LR: LRConfig
		cutoff: string
		data: SingleCellLRSampleData
	}) {
		const { LR, cutoff } = arg
		const isSummary = !!arg.data.isSummary
		const div = this.dom.notes
		div.selectAll('*').remove()
		const note = (text: string) => div.append('div').style('margin-top', '4px').text(text)
		if (isSummary)
			note(
				`Summary of the ${LR.method} results of the samples. It is not a ${
					LR.method
				} run on the cells of all samples, and has no p-value. The value of an interaction is its mean ${LR.valueLabel.toLowerCase()} over the samples in which both cell groups were analysed; a sample in which it is not significant counts as 0. The interactions that are significant in only a few samples are not listed.`
			)
		if (!arg.pairs.length) {
			note(
				isSummary
					? 'No interaction listed between these cell groups' +
							(arg.data.rows.length ? ' with the chosen pathway and signaling.' : '.')
					: arg.data.rows.length
					? 'No significant interaction between these cell groups with the chosen pathway and signaling.'
					: `No significant interaction${cutoff} between the cell groups of this sample.`
			)
		} else {
			const width = isSummary
				? arg.measure == 'count'
					? 'the number of interactions listed'
					: `the sum of the mean ${LR.valueLabel.toLowerCase()} of the interactions listed`
				: arg.measure == 'count'
				? `the number of significant interactions${cutoff}`
				: `the summed ${LR.valueLabel.toLowerCase()} of the significant interactions${cutoff}`
			note(
				`${LR.method}. A ribbon runs from the sender to the receiver, in the color of the sender; its width is ${width}. Click a ribbon to list its interactions, or a cell group to keep its ribbons in view.`
			)
		}
		if (arg.withoutArc.length && arg.pairs.length)
			note(
				`Without ${isSummary ? 'an interaction listed' : 'a significant interaction'} here: ${arg.withoutArc.join(
					', '
				)}.`
			)
		if (arg.level == 'lineage' && arg.data.groups.some(g => g.parent))
			note(
				'A lineage is analysed on all of its cells pooled. Its values are not the sum of the values of its subtypes.'
			)
		if (arg.leftOut.length)
			note(
				`Not shown, as no subtype was analysed in ${isSummary ? 'any sample' : 'this sample'}: ${arg.leftOut.join(
					', '
				)}. The lineage is shown with "Lineages".`
			)
		if (LR.minCellsPerGroup)
			note(
				`A cell group with fewer than ${LR.minCellsPerGroup} cells in ${
					isSummary ? 'a sample is not analysed in that sample' : 'the sample is not analysed'
				}.`
			)
	}

	/** the table of the pairs, or of the interactions of the selected pair */
	renderPanel(arg: {
		pairs: ChordPair[]
		selected?: ChordPair
		focus: string
		byName: Map<string, ChordGroup>
		data: SingleCellLRSampleData
		LR: LRConfig
		measure: ChordMeasure
		sample: string
	}) {
		const { pairs, selected, focus, byName, data, LR } = arg
		const div = this.dom.panel
		div.selectAll('*').remove()
		if (!pairs.length) return
		const title = div.append('div').style('margin-bottom', '6px')
		const label = (name: string) => byName.get(name)!.label
		const swatch = (holder: any, name: string) =>
			holder
				.append('span')
				.style('display', 'inline-block')
				.style('width', '10px')
				.style('height', '10px')
				.style('margin-right', '5px')
				.style('border-radius', '2px')
				.style('background', byName.get(name)!.color)
		const tableDiv = div.append('div')

		if (selected) {
			title
				.append('a')
				.attr('href', '#')
				.attr('data-testid', 'sjpp-lrchord-allpairs')
				.style('margin-right', '12px')
				.text('‹ All pairs')
				.on('click', (event: any) => {
					event.preventDefault()
					this.selectPair(undefined)
				})
			const name = title.append('span').attr('data-testid', 'sjpp-lrchord-pairtitle').style('font-weight', 'bold')
			swatch(name, selected.source)
			name.append('span').text(`${label(selected.source)} → ${label(selected.target)}`)
			title
				.append('span')
				.style('color', '#666')
				.style('padding-left', '8px')
				.text(`${selected.count} interaction${selected.count == 1 ? '' : 's'}`)
			const rows = [...selected.rows].sort((a, b) => b.prob - a.prob)
			renderTable({
				div: tableDiv,
				// a summary has no p-value: the samples behind each mean are listed in its place
				columns: [
					{ label: 'Interaction', sortable: true, nowrap: true },
					{ label: 'Pathway', sortable: true },
					{ label: 'Signaling', sortable: true },
					{
						label: data.isSummary ? `Mean ${LR.valueLabel.toLowerCase()}` : LR.valueLabel,
						sortable: true,
						align: 'right'
					},
					...(data.isSummary
						? [
								{ label: 'Samples with the interaction', sortable: true, align: 'right' },
								{ label: 'Samples analysed', sortable: true, align: 'right' }
						  ]
						: [{ label: 'P-value', sortable: true, align: 'right' }])
				],
				rows: rows.map(r => {
					const i = data.interactions[r.interaction]
					return [
						{ value: i?.name || r.interaction },
						{ value: i?.pathway || '' },
						{ value: i?.annotation || '' },
						{ value: formatValue(r.prob) },
						...(data.isSummary ? [{ value: r.samples }, { value: r.samplesAnalysed }] : [{ value: r.pval }])
					]
				}),
				showLines: false,
				maxHeight: '60vh',
				maxWidth: data.isSummary ? '780px' : '640px',
				header: { allowSort: true },
				dataTestId: 'sjpp-lrchord-interactions',
				afterRender: () => padLastColumn(tableDiv),
				download: { fileName: `${arg.sample}_${selected.source}_to_${selected.target}_interactions` }
			})
			return
		}

		const shown = pairs
			.filter(p => !focus || p.source == focus || p.target == focus)
			.sort((a, b) => b[arg.measure] - a[arg.measure] || b.weight - a.weight)
		title
			.append('span')
			.attr('data-testid', 'sjpp-lrchord-pairstitle')
			.style('font-weight', 'bold')
			.text(focus ? `Pairs with ${label(focus)}` : 'Sender → receiver pairs')
		if (focus)
			title
				.append('a')
				.attr('href', '#')
				.style('margin-left', '12px')
				.text('Show all')
				.on('click', (event: any) => {
					event.preventDefault()
					this.edit({ focus: '' })
				})
		renderTable({
			div: tableDiv,
			columns: [
				{ label: 'Sender', sortable: true, nowrap: true },
				{ label: 'Receiver', sortable: true, nowrap: true },
				{ label: 'Interactions', sortable: true, align: 'right' },
				{ label: getSummedLabel(LR, !!data.isSummary), sortable: true, align: 'right' }
			],
			rows: shown.map(p => [
				{ value: label(p.source) },
				{ value: label(p.target) },
				{ value: p.count },
				{ value: formatValue(p.weight) }
			]),
			showLines: false,
			maxHeight: '60vh',
			maxWidth: '640px',
			header: { allowSort: true },
			singleMode: true,
			noRadioBtn: true,
			// the value of the row's input is its index in `shown`; the first argument is its position in the
			// table, which differs once the table is sorted
			noButtonCallback: (_i: number, node: any) => this.selectPair(shown[Number(node.value)]),
			dataTestId: 'sjpp-lrchord-pairs',
			afterRender: () => padLastColumn(tableDiv)
		})
	}

	showPairTip(
		event: any,
		pair: ChordPair,
		byName: Map<string, ChordGroup>,
		LR: LRConfig,
		countLabel: string,
		isSummary = false
	) {
		const tip = this.dom.tip.clear()
		tip.d
			.append('div')
			.style('font-weight', 'bold')
			.text(`${byName.get(pair.source)!.label} → ${byName.get(pair.target)!.label}`)
		addTipRows(tip.d, [
			[countLabel, String(pair.count)],
			[getSummedLabel(LR, isSummary), formatValue(pair.weight)]
		])
		tip.d.append('div').style('font-size', '.8em').style('color', '#666').text('Click to list the interactions')
		tip.show(event.clientX, event.clientY)
	}

	showGroupTip(
		event: any,
		group: ChordGroup,
		pairs: ChordPair[],
		LR: LRConfig,
		cutoff: string,
		focused: boolean,
		isSummary = false
	) {
		const t = getGroupTotals(group.name, pairs)
		const tip = this.dom.tip.clear()
		tip.d.append('div').style('font-weight', 'bold').text(group.label)
		const weight = getSummedLabel(LR, isSummary).toLowerCase()
		addTipRows(tip.d, [
			[isSummary ? 'Cells in all samples' : 'Cells in the sample', String(group.cells)],
			[`Interactions sent${cutoff}`, `${t.sentCount}, ${weight} ${formatValue(t.sentWeight)}`],
			[`Interactions received${cutoff}`, `${t.receivedCount}, ${weight} ${formatValue(t.receivedWeight)}`]
		])
		tip.d
			.append('div')
			.style('font-size', '.8em')
			.style('color', '#666')
			.text(focused ? 'Click to show all ribbons' : 'Click to keep its ribbons in view')
		tip.show(event.clientX, event.clientY)
	}

	selectPair(pair?: ChordPair) {
		this.edit({ pairSource: pair?.source || '', pairTarget: pair?.target || '' })
	}

	edit(settings: Partial<LRChordSettings>) {
		this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { lrChord: settings } } })
	}

	destroy() {
		this.dom.tip?.destroy?.()
		this.dom.holder?.remove()
	}
}

/** keeps the right-aligned values of the last column of a table clear of the scrollbar of the table */
/** the name of the summed value of the interactions of a pair of cell groups. For the result of a sample the
values (e.g. communication probability) are summed; for a summary over the samples each value is a mean over
the samples, so the sum is one of means */
export function getSummedLabel(LR: { valueLabel: string }, isSummary: boolean): string {
	const value = LR.valueLabel.toLowerCase()
	return isSummary ? `Sum of mean ${value}` : `Summed ${value}`
}

function padLastColumn(tableDiv: any) {
	tableDiv.selectAll('th:last-child, td:last-child').style('padding-right', '20px')
}

/** rows of a tooltip: the label, then the value in strong ink */
function addTipRows(holder: any, rows: [string, string][]) {
	const table = holder.append('table').style('border-spacing', '0')
	for (const [label, value] of rows) {
		const tr = table.append('tr')
		tr.append('td').style('color', '#666').style('padding', '1px 10px 1px 0').text(label)
		tr.append('td').style('font-weight', 'bold').text(value)
	}
}

/** config.sample is { sID } as in the single-cell app; a plain sample name is accepted too */
export function getSampleName(sample: any): string {
	if (typeof sample == 'string' || typeof sample == 'number') return String(sample)
	return sample?.sID == null ? '' : String(sample.sID)
}

export function getPlotConfig(opts: any) {
	const config = {
		chartType: 'lrChord',
		// the plot is of one sample: a filter of the cohort does not apply to it
		hidePlotFilter: true,
		settings: { lrChord: getDefaultLRChordSettings() }
	}
	return copyMerge(config, opts)
}

export const lrChordInit = getCompInit(LRChord)
// this alias will allow abstracted dynamic imports
export const componentInit = lrChordInit
