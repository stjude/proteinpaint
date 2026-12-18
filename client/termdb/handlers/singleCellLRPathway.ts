import { make_radios, sayerror, table2col } from '#dom'
import { TermTypeGroups } from '#shared/terms.js'
import type { SearchHandlerCallback } from '../TermTypeSearch.ts'

/*
The search of the pathway terms of a single-cell plot: the "Cell Communication" tab.

A pathway term is a single-cell numeric term with term.lrPathway { pathway, role }, made on the server from the
ligand-receptor results for a meta result plot (server/src/singleCell/lrPathwayColumns.ts). The value of a cell
is the share of the pathway, in percent, in the signaling that the cell group of the cell sends, receives, or
both, in the sample of the cell.

A dataset has one such term per pathway and role, which are too many to list as the other terms of the type
are. Here the user chooses the role, and then a pathway from those of the plot.

The terms are of the type of the numeric columns of a plot, and so of the "Single-cell Numeric Value" group:
getAllowedTabs() of TermTypeSearch gives them this tab, and the handler of the group leaves them out.
*/

export type LRRole = 'both' | 'send' | 'receive'

/** label of the tab */
export const LR_PATHWAY_TAB_LABEL = 'Cell Communication'
/** name of this file, by which TermTypeSearch loads the handler of the tab */
export const LR_PATHWAY_HANDLER = 'singleCellLRPathway'

/** as the roles of the server; the labels read after "Signaling" */
export const LR_ROLE_OPTIONS: { value: LRRole; label: string }[] = [
	{ value: 'both', label: 'Sent or received' },
	{ value: 'send', label: 'Sent' },
	{ value: 'receive', label: 'Received' }
]

/** colors of the gradient of a pathway term: light gray for 0, as a cell group without the pathway */
export const LR_PATHWAY_COLOR_SCALE = { minColor: '#e3e3e3', maxColor: '#1f5fb4' }

/** a list of pathways longer than this gets a search box */
const SEARCH_MIN_PATHWAYS = 10

export class SearchHandler {
	callback!: SearchHandlerCallback
	app: any
	dom!: { [name: string]: any }
	/** the pathway terms of the plots of the usecase */
	terms: any[] = []
	/** the sample of the usecase, which a term is made for */
	sample: any
	/** the plot to choose a pathway of */
	plot = ''
	role: LRRole = 'both'

	init(opts) {
		if (!opts?.app) throw new Error('opts.app is required')
		if (!opts.holder) throw new Error('opts.holder is required')
		if (!opts.callback) throw new Error('opts.callback is required')
		this.callback = opts.callback
		this.app = opts.app
		this.role = 'both'
		const holder = opts.holder.append('div').style('padding', '10px 0px')
		this.terms = getUsecaseNumericTerms(this.termdbConfig, opts.usecase).filter(isLRPathwayTerm)
		this.sample = opts.usecase?.specialCase?.config?.sample
		if (!this.terms.length) {
			sayerror(holder, 'This plot has no cell communication pathways to choose from.')
			return
		}
		const plots = [...new Set<string>(this.terms.map(t => t.plot))]
		this.plot = plots[0]

		const table = table2col({ holder, margin: '0px' })
		this.dom = {}
		this.renderPlots(table, plots)
		this.renderRoles(table)
		this.dom.pathways = holder.append('div').style('margin-top', '10px')
		this.dom.note = holder
			.append('div')
			.attr('data-testid', 'sjpp-lrpathway-note')
			.style('margin-top', '10px')
			.style('max-width', '500px')
			.style('font-size', '.8em')
			.style('opacity', 0.65)
		this.renderPathways()
		this.renderNote()
	}

	get termdbConfig() {
		return this.app.vocabApi.termdbConfig
	}

	/** the plots that have pathway terms; no choice is shown for one */
	renderPlots(table, plots: string[]) {
		if (plots.length < 2) return
		const [td1, td2] = table.addRow()
		td1.text('Plot')
		const select = td2
			.style('padding-left', '10px')
			.append('select')
			.attr('aria-label', 'Plot')
			.attr('data-testid', 'sjpp-lrpathway-plot')
			.on('change', () => {
				this.plot = select.property('value')
				this.renderPathways()
			})
		for (const plot of plots) select.append('option').attr('value', plot).text(plot)
	}

	/** whether the value of a cell is of what its cell group sends, receives, or both */
	renderRoles(table) {
		const [td1, td2] = table.addRow()
		td1.text('Signaling')
		make_radios({
			holder: td2.style('padding-left', '7px'),
			options: LR_ROLE_OPTIONS.map(o => ({
				label: o.label,
				value: o.value,
				checked: o.value == this.role,
				testid: `sjpp-lrpathway-role-${o.value}`
			})),
			styles: { display: 'inline-block' },
			callback: value => {
				this.role = value
				this.renderNote()
			}
		})
	}

	/** the pathways of the plot: each is a button that makes the term of the pathway and the chosen role */
	renderPathways() {
		const holder = this.dom.pathways
		holder.selectAll('*').remove()
		const pathways = getLRPathways(this.terms.filter(t => t.plot == this.plot))
		let search
		if (pathways.length > SEARCH_MIN_PATHWAYS)
			search = holder
				.append('input')
				.attr('type', 'search')
				.attr('placeholder', `Search ${pathways.length} pathways`)
				.attr('aria-label', 'Search pathways')
				.attr('data-testid', 'sjpp-lrpathway-search')
				.style('width', '250px')
				.style('margin-bottom', '5px')

		// the names are short: side by side, so that many are seen at once
		const buttons = holder
			.append('div')
			.attr('data-testid', 'sjpp-lrpathway-pathways')
			.style('display', 'flex')
			.style('flex-wrap', 'wrap')
			.style('gap', '2px 4px')
			.style('max-width', '500px')
			.style('max-height', '40vh')
			.style('overflow-y', 'auto')
			.selectAll('button')
			.data(pathways)
			.enter()
			.append('button')
			.attr('type', 'button')
			/* looks as a term of the dictionary tree. The pill styles are set here too, as the styles of
			a button come before those of the class */
			.attr('class', 'termlabel sja_filter_tag_btn sja_tree_click_term ts_pill')
			.style('border', 'none')
			.style('box-shadow', 'none')
			.style('font', 'inherit')
			.style('color', 'black')
			.style('background-color', '#cfe2f3')
			.style('padding', '5px 8px')
			.style('border-radius', '6px')
			.text((pathway: string) => pathway)
			.on('click', (_, pathway: string) => this.selectPathway(pathway))
		const noMatch = holder.append('div').style('display', 'none').style('opacity', 0.65).text('No pathway is found.')

		if (search)
			search.on('input', () => {
				const text = search.property('value').trim().toLowerCase()
				const matches = (pathway: string) => pathway.toLowerCase().includes(text)
				buttons.style('display', (pathway: string) => (matches(pathway) ? '' : 'none'))
				noMatch.style('display', pathways.some(matches) ? 'none' : 'block')
			})
	}

	/** what the value of a cell is, for the chosen role */
	renderNote() {
		this.dom.note.text(getLRPathwayNote(this.termdbConfig?.queries?.singleCell?.LR, this.role))
	}

	selectPathway(pathway: string) {
		const term = findLRPathwayTerm(
			this.terms.filter(t => t.plot == this.plot),
			pathway,
			this.role
		)
		if (term) this.callback({ term: makeLRPathwayTerm(term, this.sample), q: {} })
	}
}

/** whether a term is a pathway term */
export function isLRPathwayTerm(term: any): boolean {
	return !!term?.lrPathway
}

/** The single-cell numeric terms of a dataset that a usecase can choose from: those of the plots of its
 * sample, or of its plot; all of them when the usecase names no plot */
export function getUsecaseNumericTerms(termdbConfig: any, usecase: any): any[] {
	const terms: any[] = termdbConfig?.termType2terms?.[TermTypeGroups.SINGLECELL_NUMERIC_VALUE] || []
	const config = usecase?.specialCase?.config
	const plots = config?.sample?.plots
	if (plots) return terms.filter(t => plots.includes(t.plot))
	if (config?.name) return terms.filter(t => t.plot == config.name)
	return terms
}

/** the pathway terms of a plot */
export function getLRPathwayTerms(termdbConfig: any, plotName: string): any[] {
	return (termdbConfig?.termType2terms?.[TermTypeGroups.SINGLECELL_NUMERIC_VALUE] || []).filter(
		(t: any) => isLRPathwayTerm(t) && t.plot == plotName
	)
}

/** the pathways of some pathway terms, by name */
export function getLRPathways(terms: any[]): string[] {
	return [...new Set<string>(terms.map(t => t.lrPathway.pathway))].sort((a, b) => a.localeCompare(b))
}

/** the term of a pathway and a role, among the pathway terms of a plot */
export function findLRPathwayTerm(terms: any[], pathway: string, role: LRRole): any {
	return terms.find(t => t.lrPathway.pathway == pathway && t.lrPathway.role == role)
}

/** A pathway term of the dataset as the term of a tw: for a sample, and with the colors of its gradient.
 * sample: of the plot that the term is used in; a term that has a sample keeps it */
export function makeLRPathwayTerm(term: any, sample?: any): any {
	const copy = structuredClone(term)
	if (!copy.sample && sample) copy.sample = sample
	copy.continuousColorScale = LR_PATHWAY_COLOR_SCALE
	return copy
}

/** What the value of a cell of a pathway term is, and which cells have none.
 * LR: termdbConfig.queries.singleCell.LR
 * pathway: named in the note when given */
export function getLRPathwayNote(LR: any, role: LRRole, pathway?: string): string {
	return `${
		LR?.method || 'The ligand-receptor method'
	} gives values per cell group within a sample, not per cell. Each cell shows the value of its own cell group in its own sample: the share of ${
		pathway || 'the pathway'
	} in all signaling that the group ${
		{ both: 'sends or receives', send: 'sends', receive: 'receives' }[role]
	}, in percent. Cells are not shown when their group was not analysed in their sample${
		LR?.minCellsPerGroup ? ` (fewer than ${LR.minCellsPerGroup} cells)` : ''
	}, or when they belong to no group.`
}
