import { make_radios } from '#dom'
import { fillTermWrapper, digestMessage } from '#termsetting'
import { TermTypeGroups } from '#shared/terms.js'
import type { Scatter } from '../scatter.ts'

/*
Pathway controls of a single-cell meta result plot (e.g. the UMAP of the cells of all samples).

Shown above the plot when the dataset has pathway terms for the plot: the single-cell numeric terms with
term.lrPathway { pathway, role }, made on the server from the ligand-receptor results
(server/src/singleCell/lrPathwayColumns.ts). The value of a cell is the share of the pathway, in percent, in
the signaling that the cell group of the cell sends, receives, or both, in the sample of the cell.

The controls set config.colorTW:
- "Color by": a pathway, or the cell types (the first cell type term of the plot)
- the pathway
- the role: what the cell groups send or receive, send, or receive
*/

export type LRRole = 'both' | 'send' | 'receive'

/** as the roles of the server; the labels read after "Signals that the cell groups" */
export const LR_ROLE_OPTIONS: { value: LRRole; label: string }[] = [
	{ value: 'both', label: 'send or receive' },
	{ value: 'send', label: 'send' },
	{ value: 'receive', label: 'receive' }
]

/** colors of the gradient of a pathway term: light gray for 0, as a cell group without the pathway */
export const LR_PATHWAY_COLOR_SCALE = { minColor: '#e3e3e3', maxColor: '#1f5fb4' }

/** the tw that colors the cells of a sample's plot by a pathway term; not yet filled */
export async function makeLRPathwayTW(term: any, sample: any, plotName: string) {
	return {
		$id: await digestMessage(`${plotName}-${sample.sID}-${term.name}`),
		term: Object.assign(structuredClone(term), { sample, continuousColorScale: LR_PATHWAY_COLOR_SCALE }),
		q: { mode: 'continuous' }
	}
}

/** the pathway terms of a plot, and the pathway names in order */
export function getLRPathwayTerms(termdbConfig: any, plotName: string) {
	const terms: any[] = (termdbConfig?.termType2terms?.[TermTypeGroups.SINGLECELL_NUMERIC_VALUE] || []).filter(
		(t: any) => t.lrPathway && t.plot == plotName
	)
	const pathways = [...new Set<string>(terms.map(t => t.lrPathway.pathway))].sort((a, b) => a.localeCompare(b))
	return { terms, pathways }
}

export function renderLRPathwayControls(scatter: Scatter) {
	const holder = scatter.dom.lrPathwayDiv
	holder.selectAll('*').remove()
	const config: any = scatter.config
	const plotName = config.singleCellPlot?.name
	const termdbConfig = scatter.state.termdbConfig
	const { terms, pathways } = plotName ? getLRPathwayTerms(termdbConfig, plotName) : { terms: [], pathways: [] }
	// not on a plot arranged by terms (term, term2: e.g. the expression of two genes as the axes). Such a plot
	// cannot also be colored by a term: the server rejects coordTWs together with colorTW
	if (!terms.length || config.term || config.term2) {
		holder.style('display', 'none')
		return
	}
	const LR = termdbConfig.queries?.singleCell?.LR
	const sample = config.singleCellPlot.sample
	const current: { pathway: string; role: LRRole } | undefined = config.colorTW?.term?.lrPathway
	// what the pathway controls show while the cells are colored by cell type
	const pathway = current?.pathway || (pathways.includes(LR?.defaultPathway) ? LR.defaultPathway : pathways[0])
	const role: LRRole = current?.role || 'both'

	const setColorTW = async (tw: any) => {
		await fillTermWrapper(tw, scatter.app.vocabApi)
		scatter.app.dispatch({ type: 'plot_edit', id: scatter.id, config: { colorTW: tw } })
	}
	const setPathway = async (pathway: string, role: LRRole) => {
		const term = terms.find(t => t.lrPathway.pathway == pathway && t.lrPathway.role == role)
		if (term) await setColorTW(await makeLRPathwayTW(term, sample, plotName))
	}
	// the cell type term of the plot: the column that the dataset names as the one of the cell type annotations
	// (plot.cellTypeColumn). Not the first term of the type, which may be another column, such as the sample.
	// Without it, coloring by cell type is not offered
	const cellTypeTerm = termdbConfig.termType2terms?.[TermTypeGroups.SINGLECELL_CELLTYPE]?.find(
		(t: any) => t.plot == plotName && t.isCellTypeColumn
	)
	const setCellType = async () => {
		if (!cellTypeTerm) return
		await setColorTW({
			$id: await digestMessage(`${plotName}-${sample.sID}-${cellTypeTerm.name}`),
			term: Object.assign(structuredClone(cellTypeTerm), { sample })
		})
	}
	// whether the cells are colored by that term. Neither radio is checked when they are colored by something
	// else (e.g. the expression of a gene) or by nothing, so that a click on either one takes effect
	const colorTerm = config.colorTW?.term
	const byCellType = !!cellTypeTerm && colorTerm?.type == cellTypeTerm.type && colorTerm?.name == cellTypeTerm.name

	holder
		.attr('data-testid', 'sjpp-scatter-lrpathway-controls')
		.style('display', 'block')
		.style('padding', '8px 10px 0 10px')
	const row = holder.append('div').style('display', 'flex').style('flex-wrap', 'wrap').style('align-items', 'center')
	row.style('gap', '4px 24px')
	const addControl = (label: string) => {
		const d = row.append('div')
		d.append('span').style('color', '#666').style('padding-right', '6px').text(label)
		return d.append('span')
	}

	make_radios({
		holder: addControl('Color cells by'),
		styles: { display: 'inline-block' },
		options: [
			{ label: 'Pathway', value: 'pathway', checked: !!current, testid: 'sjpp-scatter-lrpathway-by-pathway' },
			...(cellTypeTerm
				? [
						{
							label: 'Cell type',
							value: 'celltype',
							checked: byCellType,
							testid: 'sjpp-scatter-lrpathway-by-celltype'
						}
				  ]
				: [])
		],
		callback: (v: any) => (v == 'pathway' ? setPathway(pathway, role) : setCellType())
	})

	const select = addControl('Pathway')
		.append('select')
		.attr('data-testid', 'sjpp-scatter-lrpathway-select')
		.attr('aria-label', 'Pathway')
		.on('change', () => setPathway(select.property('value'), role))
	for (const p of pathways) select.append('option').attr('value', p).text(p)
	select.property('value', pathway)

	make_radios({
		holder: addControl('Signals that the cell groups'),
		styles: { display: 'inline-block' },
		options: LR_ROLE_OPTIONS.map(o => ({
			label: o.label,
			value: o.value,
			checked: o.value == role,
			testid: `sjpp-scatter-lrpathway-role-${o.value}`
		})),
		callback: (v: any) => setPathway(pathway, v)
	})

	if (current)
		holder
			.append('div')
			.attr('data-testid', 'sjpp-scatter-lrpathway-note')
			.style('font-size', '.8em')
			.style('color', '#666')
			.style('white-space', 'normal')
			.style('max-width', '900px')
			.style('margin-top', '4px')
			.text(
				`${
					LR?.method || 'The ligand-receptor method'
				} gives values per cell group within a sample, not per cell. Each cell shows the value of its own cell group in its own sample: the share of ${pathway} in all signaling that the group ${
					{ both: 'sends or receives', send: 'sends', receive: 'receives' }[role]
				}, in percent. Cells are not shown when their group was not analysed in their sample${
					LR?.minCellsPerGroup ? ` (fewer than ${LR.minCellsPerGroup} cells)` : ''
				}, or when they belong to no group.`
			)
}
