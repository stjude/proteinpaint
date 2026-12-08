import { make_radios } from '#dom'
import { fillTermWrapper, digestMessage } from '#termsetting'
import {
	LR_ROLE_OPTIONS,
	findLRPathwayTerm,
	getLRPathwayNote,
	getLRPathwayTerms,
	getLRPathways,
	makeLRPathwayTerm,
	type LRRole
} from '../../../termdb/handlers/singleCellLRPathway.ts'
import type { Scatter } from '../scatter.ts'

/*
Pathway inputs of a single-cell meta result plot (e.g. the UMAP of the cells of all samples), in the config
menu of the plot.

The cells of such a plot can be colored by a pathway term: a single-cell numeric term with
term.lrPathway { pathway, role }, made on the server from the ligand-receptor results
(server/src/singleCell/lrPathwayColumns.ts). The term is chosen as any color term is, from the Color input of
the menu, in the "Cell Communication" tab (client/termdb/handlers/singleCellLRPathway.ts).

While the cells are colored by a pathway term, the menu has these inputs under the Color input, to change to
another pathway term without choosing the term again:
- the pathway
- the role: what the cell groups send or receive, send, or receive
- a note of what the value of a cell is
The inputs set config.colorTW, and have no state of their own.
*/

/** the tw that colors the cells of a sample's plot by a pathway term; not yet filled */
export async function makeLRPathwayTW(term: any, sample: any, plotName: string) {
	return {
		$id: await digestMessage(`${plotName}-${sample.sID}-${term.name}`),
		term: makeLRPathwayTerm(term, sample),
		q: { mode: 'continuous' }
	}
}

/** the pathway inputs, for the config menu of the plot; none unless the cells are colored by a pathway term */
export function getLRPathwayInputs(scatter: Scatter): any[] {
	const config: any = scatter.config
	const plotName = config?.singleCellPlot?.name
	const termdbConfig = scatter.state?.termdbConfig
	// read when an input is used, and not when it is made
	const current = (): { pathway: string; role: LRRole } | undefined => scatter.config.colorTW?.term?.lrPathway
	if (!plotName || !current()) return []
	const terms = getLRPathwayTerms(termdbConfig, plotName)
	// not on a plot arranged by terms (term, term2: e.g. the expression of two genes as the axes). Such a plot
	// cannot also be colored by a term: the server rejects coordTWs together with colorTW
	if (!terms.length || config.term || config.term2) return []
	const LR = termdbConfig.queries?.singleCell?.LR
	const sample = config.singleCellPlot.sample

	const setPathway = async (pathway: string, role: LRRole) => {
		const term = findLRPathwayTerm(terms, pathway, role)
		if (!term) return
		const tw: any = await makeLRPathwayTW(term, sample, plotName)
		await fillTermWrapper(tw, scatter.app.vocabApi)
		await scatter.app.dispatch({ type: 'plot_edit', id: scatter.id, config: { colorTW: tw } })
	}

	return [
		{
			type: 'custom',
			label: 'Pathway',
			title: 'The pathway to color the cells by',
			// registry key only, as of the inputs below; the state is in config.colorTW, not in settings
			settingsKey: 'lrPathway',
			init: (input: any) => {
				const select = input.dom.inputTd
					.append('select')
					.attr('aria-label', 'Pathway')
					.attr('data-testid', 'sjpp-scatter-lrpathway-select')
					.on('change', () => setPathway(select.property('value'), current()?.role || 'both'))
				for (const p of getLRPathways(terms)) select.append('option').attr('value', p).text(p)
				return {
					main: (plot: any) => {
						const pathway = plot.colorTW?.term?.lrPathway?.pathway
						if (pathway) select.property('value', pathway)
					}
				}
			}
		},
		{
			type: 'custom',
			label: 'Signaling',
			title: 'Whether the value of a cell group is of the signaling that it sends, receives, or both',
			settingsKey: 'lrPathwayRole',
			init: (input: any) => {
				const radios = make_radios({
					holder: input.dom.inputTd,
					styles: { display: 'inline-block' },
					options: LR_ROLE_OPTIONS.map(o => ({
						label: o.label,
						value: o.value,
						checked: o.value == current()?.role,
						testid: `sjpp-scatter-lrpathway-role-${o.value}`
					})),
					callback: (role: any) => {
						const pathway = current()?.pathway
						if (pathway) setPathway(pathway, role)
					}
				})
				return { main: (plot: any) => radios.main(plot.colorTW?.term?.lrPathway?.role) }
			}
		},
		{
			type: 'custom',
			settingsKey: 'lrPathwayNote',
			init: (input: any) => {
				// a row without a label: the note is as wide as the menu
				input.dom.labelTd.remove()
				const note = input.dom.inputTd
					.attr('colspan', 2)
					.append('div')
					.attr('data-testid', 'sjpp-scatter-lrpathway-note')
					.style('font-size', '.8em')
					.style('color', '#666')
					.style('white-space', 'normal')
					.style('max-width', '340px')
				return {
					main: (plot: any) => {
						const c = plot.colorTW?.term?.lrPathway
						if (c) note.text(getLRPathwayNote(LR, c.role, c.pathway))
					}
				}
			}
		}
	]
}
