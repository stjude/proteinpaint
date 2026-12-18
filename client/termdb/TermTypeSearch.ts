import { Tabs } from '#dom'
import { type AppApi, getCompInit } from '../rx'
import { TermTypeGroups, typeGroup, numericTypes, isSingleCellTerm, isNonDictionaryType } from '#shared/terms.js'
import { TermTypes, type Term } from '#types'
import type { ClientGenome } from '../types/clientGenome'
import { select } from 'd3-selection'
import {
	LR_PATHWAY_HANDLER,
	LR_PATHWAY_TAB_LABEL,
	getUsecaseNumericTerms,
	isLRPathwayTerm
} from './handlers/singleCellLRPathway.ts'

/*
When searching for terms, depending on the use case, only certain types of terms are allowed.
The tree target is used to determine the allowed term types.
NOTE: dataset-specific overrides may be applied when the TermTypeSearch is initialized
 */

const {
	SNP_LOCUS,
	SNP_LIST,
	SINGLECELL_CELLTYPE,
	SINGLECELL_GENE_EXPRESSION,
	SINGLECELL_NUMERIC_VALUE,
	TERM_COLLECTION,
	MUTATION_CNV_FUSION,
	METABOLITE_INTENSITY,
	DICTIONARY_VARIABLES,
	GENE_EXPRESSION,
	ISOFORM_EXPRESSION,
	DNA_METHYLATION,
	PROTEOME_ABUNDANCE,
	PSEUDOBULK,
	LIGAND_RECEPTOR,
	SSGSEA,
	COHORT
} = TermTypeGroups

export const useCasesExcluded = {
	matrix: [SNP_LOCUS, SNP_LIST, SINGLECELL_CELLTYPE, SINGLECELL_GENE_EXPRESSION, SINGLECELL_NUMERIC_VALUE, COHORT],
	facet: [SNP_LOCUS, SNP_LIST, SINGLECELL_CELLTYPE, SINGLECELL_GENE_EXPRESSION, SINGLECELL_NUMERIC_VALUE, COHORT],
	filter: [SNP_LOCUS, SNP_LIST],
	dictionary: [SNP_LOCUS, SNP_LIST, COHORT],
	summary: [SNP_LOCUS, SNP_LIST, TERM_COLLECTION, COHORT],
	summaryInput: [
		SNP_LOCUS,
		SNP_LIST,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		COHORT
	],
	barchart: [SNP_LOCUS, SNP_LIST, TERM_COLLECTION, COHORT],
	violin: [SNP_LOCUS, SNP_LIST, TERM_COLLECTION, COHORT],
	sampleScatter: [SNP_LOCUS, SNP_LIST, TERM_COLLECTION, COHORT],
	cuminc: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		METABOLITE_INTENSITY,
		ISOFORM_EXPRESSION,
		PROTEOME_ABUNDANCE,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		COHORT
	],
	dataDownload: [
		//SNP_LOCUS, //this tabs require that the handler for this term type to be implemented
		//SNP_LIST, //this tabs require that the handler for this term type to be implemented
		MUTATION_CNV_FUSION,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		COHORT
	], //Later on can support other term types like snplocus, snplst, geneVariant, non dictionary terms
	survival: [
		SNP_LOCUS,
		SNP_LIST,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		COHORT
	],
	//Used from the termsetting when searching for a term, as any term with categories is allowed
	default: [
		SNP_LOCUS,
		SNP_LIST,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		COHORT
	],
	regression: [
		SNP_LIST,
		SNP_LOCUS,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		COHORT
	],
	metaboliteIntensity: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		DICTIONARY_VARIABLES,
		GENE_EXPRESSION,
		ISOFORM_EXPRESSION,
		DNA_METHYLATION,
		PROTEOME_ABUNDANCE,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		PSEUDOBULK,
		LIGAND_RECEPTOR,
		COHORT
	],
	proteomeAbundance: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		DICTIONARY_VARIABLES,
		GENE_EXPRESSION,
		ISOFORM_EXPRESSION,
		DNA_METHYLATION,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		METABOLITE_INTENSITY,
		PSEUDOBULK,
		LIGAND_RECEPTOR,
		COHORT
	],
	proteinView: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		DICTIONARY_VARIABLES,
		GENE_EXPRESSION,
		ISOFORM_EXPRESSION,
		DNA_METHYLATION,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		METABOLITE_INTENSITY,
		PSEUDOBULK,
		LIGAND_RECEPTOR,
		COHORT
	],
	geneExpression: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		DICTIONARY_VARIABLES,
		ISOFORM_EXPRESSION,
		METABOLITE_INTENSITY,
		PROTEOME_ABUNDANCE,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		LIGAND_RECEPTOR,
		COHORT
	],
	isoformExpression: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		DICTIONARY_VARIABLES,
		GENE_EXPRESSION,
		METABOLITE_INTENSITY,
		PROTEOME_ABUNDANCE,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		LIGAND_RECEPTOR,
		COHORT
	],
	correlationVolcano: [SNP_LOCUS, SNP_LIST, MUTATION_CNV_FUSION, TERM_COLLECTION, LIGAND_RECEPTOR, COHORT],

	numericDictTermCluster: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		GENE_EXPRESSION,
		METABOLITE_INTENSITY,
		PROTEOME_ABUNDANCE,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		DNA_METHYLATION,
		LIGAND_RECEPTOR,
		COHORT
	],

	termCollections: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		GENE_EXPRESSION,
		ISOFORM_EXPRESSION,
		DNA_METHYLATION,
		METABOLITE_INTENSITY,
		PROTEOME_ABUNDANCE,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		LIGAND_RECEPTOR,
		COHORT
	],
	runChart2: [
		SNP_LOCUS,
		SNP_LIST,
		MUTATION_CNV_FUSION,
		GENE_EXPRESSION,
		ISOFORM_EXPRESSION,
		DNA_METHYLATION,
		METABOLITE_INTENSITY,
		PROTEOME_ABUNDANCE,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		LIGAND_RECEPTOR,
		COHORT
	],
	aggregateMatrix: [
		SNP_LOCUS,
		SNP_LIST,
		METABOLITE_INTENSITY,
		PROTEOME_ABUNDANCE,
		SSGSEA,
		TERM_COLLECTION,
		SINGLECELL_CELLTYPE,
		SINGLECELL_GENE_EXPRESSION,
		SINGLECELL_NUMERIC_VALUE,
		LIGAND_RECEPTOR,
		COHORT
	]
}

export type Tab = {
	label: string // required by Tabs
	termTypeGroup: string // required for comparing
	termType: string
	/** name of the file in ./handlers/ that has the search handler of the tab, when it is not the one of
	the term type. Such a tab is for some of the terms of a type, which are searched in another way */
	handler?: string
	contentHolder?: any // added by Tabs
	callback: (...args: any[]) => any
}

export class TermTypeSearch {
	static type = 'termTypeSearch'

	dom: any
	app: any
	type: string
	types: Array<string> // array of term types available to ds
	tabs: Tab[]
	state: any
	genomeObj: ClientGenome
	handlerByType: {
		[termType: string]: any
	}
	activeHandler?: { type: string; holder: any; details: any }
	refreshActiveHandler = false
	click_term?: (selected: SelectedTw | SelectedTw[]) => void
	submit_lst?: (terms: Array<Term>) => void
	termCollectionSelectionMode?: 'fraction'
	useCasesExcluded: {
		[useCaseTarget: string]: string[]
	}

	constructor(opts) {
		this.type = TermTypeSearch.type
		this.genomeObj = opts.genome
		this.click_term = opts.click_term
		this.submit_lst = opts.submit_lst
		this.termCollectionSelectionMode = opts.termCollectionSelectionMode
		const selectedTermsDiv = opts.topbar
			.append('div')
			.style('width', '99%')
			.style('display', 'flex')
			.style('flex-wrap', 'wrap')
			.style('gap', '5px')
			.style('min-height', '20px')
			.style('margin', '10px 0px')
			.style('padding', '6px 2px')
		this.types = []
		this.tabs = []
		this.handlerByType = {}
		this.dom = { holder: opts.holder, topbar: opts.topbar, selectedTermsDiv, submitDiv: opts.submitDiv }
		// do not overwrite the original copy; may apply overrides in init()
		this.useCasesExcluded = structuredClone(useCasesExcluded)
	}

	async init(appState) {
		this.types = appState.allowedTermTypes || this.app.vocabApi.termdbConfig?.allowedTermTypes || ['categorical'] //if no types it is a custom vocab for testing
		if (!this.types) return

		if (this.app.vocabApi.termdbConfig?.useCasesExcluded)
			Object.assign(this.useCasesExcluded, this.app.vocabApi.termdbConfig?.useCasesExcluded)

		const tabs: Tab[] = getAllowedTabs(appState, this)
		for (const tab of tabs) {
			// keyed by the handler, as setTermTypeGroup() of the tab is called with it
			const handler = tab.handler || tab.termType
			try {
				if (!this.usesDefaultSearch(tab.termTypeGroup)) {
					const _ = await import(`./handlers/${handler}.ts`)
					this.handlerByType[handler] = await new _.SearchHandler()
					if (!this.handlerByType[handler].init) throw new Error('init not implemented')
				}
				this.addLoadTopTerms(tab.termType)
			} catch (e) {
				throw new Error(`error with handler='./handlers/${handler}.ts': ${e}`)
			}
			this.tabs.push(tab)
		}

		if (this.submit_lst) {
			//multiple terms can be selected
			this.dom.clearbt = this.dom.submitDiv
				.append('button')
				.style('margin-left', '5px')
				.text('Clear')
				.on('click', () => this.selectTerms([]))
		}

		if (this.tabs.length == 0) throw 'No term types allowed for this use case'

		if (this.tabs.length == 1) return // only one tab (group of term type); return and do not show a lone tab

		// TODO: should not trigger Tabs.main() here, may move this code to TermTypeSearch.main() if there is no Tabs component yet
		new Tabs({
			holder: this.dom.holder,
			tabsPosition: 'vertical',
			linePosition: 'right',
			tabs: this.tabs
		}).main()

		for (const t of this.tabs) {
			const holder = t.contentHolder.style('padding-left', '20px')
			holder.append('div')
		}
	}

	reactsTo(action) {
		if (action.type.startsWith('submenu_')) return true //may change tree visibility
		if (action.type == 'set_term_type_group') return true
		if (action.type == 'app_refresh') {
			if (this.activeHandler?.type === TermTypes.JUNCTION) this.refreshActiveHandler = true
			return true
		}
	}

	async main() {
		this.dom.holder.style('display', this.state.isVisible ? 'inline-block' : 'none')
		this.dom.topbar.style('display', this.state.isVisible ? 'inline-block' : 'none')
		if (this.submit_lst) {
			this.dom.selectedTermsDiv.style('display', this.state.selectedTerms.length > 0 ? 'flex' : 'none')
		} else this.dom.selectedTermsDiv.style('display', 'none')
		this.renderTermsSelected()
		if (this.dom.clearbt) this.dom.clearbt.property('disabled', this.state.selectedTerms.length == 0)
		if (this.refreshActiveHandler) {
			this.refreshActiveHandler = false
			await this.initActiveHandler()
		}
	}

	renderTermsSelected() {
		this.dom.selectedTermsDiv.selectAll('*').remove()
		this.dom.selectedTermsDiv
			.selectAll('div')
			.data(this.state.selectedTerms)
			.enter()
			.append('div')
			.attr('aria-label', 'Click to delete')
			.attr('class', 'sja_menuoption')
			.attr('tabindex', 0)
			.style('position', 'relative')
			.style('display', 'inline-block')
			.style('padding', '5px 16px 5px 9px')
			.style('margin-left', '5px')
			.each(renderTerm)
			.on('click', (e, t) => this.deleteTerm(e, t))
			.on('mouseover', function (event) {
				const deleteSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="#000" class="bi bi-x-lg" viewBox="0 0 16 16">
				<path stroke='#f00' d="M2.146 2.854a.5.5 0 1 1 .708-.708L8 7.293l5.146-5.147a.5.5 0 0 1 .708.708L8.707 8l5.147 5.146a.5.5 0 0 1-.708.708L8 8.707l-5.146 5.147a.5.5 0 0 1-.708-.708L7.293 8 2.146 2.854Z"/>
				</svg>`
				const div = select(event.target)
				div
					.append('div')
					.style('margin-left', '4px')
					.classed('sjpp_deletebt', true)
					.style('display', 'inline-block')
					.style('position', 'absolute')
					.style('right', '0px')
					.style('top', '0px')

					.style('transform', 'scale(0.6)')
					.style('pointer-events', 'none')
					.html(deleteSvg)
			})
			.on('mouseout', function (event) {
				select(event.target).select('.sjpp_deletebt').remove()
			})

		function renderTerm(this: any, term) {
			const div = select(this).style('border-radius', '5px')
			div
				.insert('div')
				.style('display', 'inline-block')
				.html(term.gene || term.name)
		}
	}

	deleteTerm(e, t) {
		const i = this.state.selectedTerms.findIndex(term => term.name === t.name)
		if (i != -1) {
			const selectedTerms = [...this.state.selectedTerms]
			selectedTerms.splice(i, 1)
			this.app.dispatch({
				type: 'app_refresh',
				state: { selectedTerms }
			})
		}
	}

	getState(appState) {
		return {
			dslabel: appState.dslabel,
			termTypeGroup: appState.termTypeGroup, //See comment in store for usage
			usecase: appState.tree.usecase,
			isVisible: !appState.submenu.term,
			selectedTerms: appState.selectedTerms,
			termfilter: appState.termfilter,
			customTerms: appState.customTerms
		}
	}

	usesDefaultSearch(termTypeGroup) {
		return termTypeGroup == DICTIONARY_VARIABLES || termTypeGroup == METABOLITE_INTENSITY
	}

	async addLoadTopTerms(type) {
		if (type == TermTypes.METABOLITE_INTENSITY)
			//maybe later other types are supported
			this.dom.submitDiv
				.append('button')
				.style('margin-left', '5px')
				.text('Load top terms')
				.on('click', async () => {
					const args = {
						filter0: this.state.termfilter.filter0,
						filter: this.state.termfilter.filter,
						type
					}
					const result = await this.app.vocabApi.getTopTermsByType(args)
					this.selectTerms(result.terms)
				})
	}

	async selectTerms(terms) {
		await this.app.dispatch({
			type: 'app_refresh',
			state: {
				selectedTerms: terms
			}
		})
	}

	async setTermTypeGroup(type, termTypeGroup, details = {}) {
		await this.app.dispatch({ type: 'set_term_type_group', value: termTypeGroup })
		/* FIXME !!! WRONG TAB WHEN TWO TABS ARE OF THE SAME GROUP !!!
		This finds the first tab of the group, and each tab has its own contentHolder (see Tabs in
		dom/toggleButtons.ts). When a plot has both pathway terms and other single-cell numeric terms,
		getAllowedTabs() gives two tabs of the "Single-cell Numeric Value" group: a click on the second
		one ("Single-cell Numeric Value") renders its terms into the hidden holder of the first
		("Cell Communication"), and the tab that was clicked shows nothing.
		No dataset has such a plot yet: MMRF, the only one with pathway terms, has no other numeric
		term. This must be fixed before one does. To fix, use the tab that was clicked: Tabs calls
		tab.callback(event, tab), so the callbacks made in getAllowedTabs() can pass their tab on to
		here. The tabs of the term collections are of one group in the same way */
		const tab = this.tabs.find(tab => tab.termTypeGroup == termTypeGroup)
		if (!tab) return
		const holder = tab.contentHolder
		holder.selectAll('*').remove()
		if (tab.termTypeGroup != DICTIONARY_VARIABLES && tab.termTypeGroup != METABOLITE_INTENSITY) {
			this.activeHandler = { type, holder, details }
			await this.initActiveHandler()
		}
	}

	async initActiveHandler() {
		if (!this.activeHandler) return
		const { type, holder, details } = this.activeHandler
		holder.selectAll('*').remove()
		// When called in init before main(), this.state is not set.
		// Get the state from the app to pass it to the handlers.
		const { usecase } = this.state?.usecase ? this.state : this.getState(this.app.getState())
		await this.handlerByType[type].init({
			holder,
			app: this.app,
			genomeObj: this.genomeObj,
			callback: selected => this.selectTerm(selected),
			details,
			usecase,
			termCollectionSelectionMode: this.termCollectionSelectionMode,
			/* whether the q of the selected term reaches the consumer, so that a handler does
			not offer a q that would be dropped on the way. Only click_term takes a whole tw,
			see selectTerm() below: submit_lst keeps just the term, and the tvs path requires a
			predefined groupset, see getDtTerm() */
			keepsQ: !!this.click_term
		})
	}
	/** Called by the handlers when a term is selected, and routes the selection to the consumer */
	selectTerm(selected: SelectedTw | SelectedTw[]) {
		if (this.click_term) return this.click_term(selected)
		// several terms at once are only selected for a click_term consumer, see multiSelect in handlers/pseudobulk.ts
		if (Array.isArray(selected)) throw new Error('multiple terms are selected without a click_term callback')
		if (this.submit_lst) return this.addSelectedTerm(selected)
		this.selectTvsTerm(selected)
	}

	/** submit_lst keeps the term of the selection, without its q */
	addSelectedTerm(tw: SelectedTw) {
		// a term collection replaces what is selected
		const selectedTerms = tw.term.type == TermTypes.TERM_COLLECTION ? [tw.term] : [...this.state.selectedTerms, tw.term]
		this.app.dispatch({ type: 'app_refresh', state: { selectedTerms } })
	}

	selectTvsTerm(tw: SelectedTw) {
		const isGeneVariant = tw.term.type == 'geneVariant'
		this.app.dispatch({
			type: 'submenu_set',
			submenu: {
				type: 'tvs',
				term: isGeneVariant ? this.getDtTerm(tw) : tw.term,
				origins: isGeneVariant ? tw.q.origins : undefined
			}
		})
	}

	// get child dt term from geneVariant term to use for tvs
	getDtTerm(tw) {
		if (tw.term.type != 'geneVariant') throw 'term.type is not geneVariant'
		if (tw.q.type != 'predefined-groupset') throw 'q.type must be predefined-groupset'
		const dtTerm = tw.term.childTerms[tw.q.predefined_groupset_idx]
		if (!dtTerm) throw 'dtTerm not found'
		return dtTerm
	}
}

export const TermTypeSearchInit = getCompInit(TermTypeSearch)

/** What a search handler gives its callback: the selected term in a term wrapper. Its q{} has only what the
user chose in the handler, such as the groupset of a geneVariant term or the members of a fraction, and is
empty otherwise: the consumer fills in the rest. */
export type SelectedTw = { term: { [key: string]: any }; q: { [key: string]: any } }

/** The callback of a search handler */
export type SearchHandlerCallback = (selected: SelectedTw) => void | Promise<void>

/** The callback of a search handler that lets the user select several terms at once, which it then gives as
an array, see multiSelect in handlers/pseudobulk.ts */
export type MultiSearchHandlerCallback = (selected: SelectedTw | SelectedTw[]) => void | Promise<void>

export type SearchHandlerOpts = {
	holder: any
	app: AppApi
	genomeObj: any
	/** takes the selection of any handler */
	callback: MultiSearchHandlerCallback
	details: any
	usecase: { target: string; detail: string; [index: string]: any }
	termCollectionSelectionMode?: 'fraction'
	/** true when the consumer keeps the q of the selected term, not just its term{} */
	keepsQ?: boolean
}

/*
Selecting a numeric term collection as a fraction reduces it to one numeric value per sample
(see handlers/termCollectionFractionSelection.ts), which makes such a collection usable as a
variable, unlike a collection that stays multi-valued. Only a caller that can consume the
resulting fraction tw turns this mode on, e.g. termsetting for barchart term2/term0, so the
mode itself is the permission to show these collections for a usecase that excludes collections.

selectionMode = opts.tree.termCollectionSelectionMode of the termdb app
*/
function allowsCollectionFraction(selectionMode, vocabApi): boolean {
	if (selectionMode != 'fraction') return false
	return vocabApi?.termdbConfig?.termCollections?.some(c => c.type == 'numeric') === true
}

/** true when collections are shown for this usecase only as reducible-to-scalar fractions,
 * in which case only numeric collections may be offered */
function isFractionOnlyUseCase(target, self): boolean {
	if (!target || !allowsCollectionFraction(self.termCollectionSelectionMode, self.app?.vocabApi)) return false
	return self.useCasesExcluded[target]?.includes(TERM_COLLECTION) === true
}

export function getAllowedTabs(state, self) {
	const tabs: Tab[] = []
	const allowedTermTypes = state.allowedTermTypes || self.types
	for (const type of allowedTermTypes) {
		const termTypeGroup = typeGroup[type]

		if (tabs.some(tab => tab.termTypeGroup == termTypeGroup)) {
			// tab entry exists for this group (possible because multiple term types can match to same group)
			continue
		}

		if (type == TermTypes.TERM_COLLECTION) {
			const collections = self.app.vocabApi?.termdbConfig?.termCollections
			if (!collections) throw new Error('termdbConfig.termCollections missing')
			/* when the usecase excludes collections, this group is only allowed because a numeric
			collection reduces to a scalar fraction; a categorical collection has no such scalar
			form and must stay hidden there */
			const fractionOnly = isFractionOnlyUseCase(state.tree.usecase?.target, self)
			// special: one tab for each collection, if permitted by usecase
			for (const c of collections) {
				if (c.type != 'categorical' && c.type != 'numeric') throw new Error('tc.type not categorical/numeric')
				if (fractionOnly && c.type != 'numeric') continue
				switch (state.tree.usecase?.target) {
					case 'dictionary':
					case 'filter':
					case 'matrix':
					case 'facet':
						if (c.type == 'categorical') continue // not supported yet
						break
					default:
						break
				}
				tabs.push({
					label: c.name,
					termType: type,
					termTypeGroup,
					callback: () => self.setTermTypeGroup(type, termTypeGroup, c)
				})
			}
		} else {
			let label = termTypeGroup // label displayed on the tab for this group. might be customized as below
			if (type == TermTypes.GENE_VARIANT) {
				const labels: string[] = []
				if (self.app.vocabApi.termdbConfig.queries.snvindel) labels.push('Mutation')
				if (self.app.vocabApi.termdbConfig.queries.cnv) labels.push('CNV')
				if (self.app.vocabApi.termdbConfig.queries.svfusion) labels.push('Fusion')
				if (labels.length == 0) continue
				label = labels.join('/')
			}
			if (type == TermTypes.SINGLECELL_NUMERIC_VALUE) {
				/* the pathway terms from the ligand-receptor results are of this type, and are too many to
				list as the other terms of the type are: they get a tab of their own, where a pathway is
				chosen. The tab of the group is then for the other terms, when there are any */
				const terms = getUsecaseNumericTerms(self.app.vocabApi?.termdbConfig, state.tree?.usecase)
				if (terms.some(isLRPathwayTerm)) {
					// FIXME: with both tabs, the second one shows nothing, see setTermTypeGroup()
					tabs.push({
						label: LR_PATHWAY_TAB_LABEL,
						termType: type,
						termTypeGroup,
						handler: LR_PATHWAY_HANDLER,
						callback: () => self.setTermTypeGroup(LR_PATHWAY_HANDLER, termTypeGroup)
					})
					if (terms.every(isLRPathwayTerm)) continue
				}
			}

			tabs.push({
				label,
				termType: type,
				termTypeGroup,
				callback: () => self.setTermTypeGroup(type, termTypeGroup)
			})
		}
	}
	return tabs
}

// state = app.getState()
// used directly by termdb/store.ts init() to not make the initial state
// dependent on any component init()
export function getAllowedTermTypesForUseCase(state, app) {
	const allowedTermTypes: string[] = []
	const types = app.vocabApi.termdbConfig?.allowedTermTypes || ['categorical']
	const usecase = state.tree.usecase
	const { target, detail } = usecase
	const dsUseCasesExcluded = Object.assign(
		structuredClone(useCasesExcluded),
		app.vocabApi.termdbConfig?.useCasesExcluded || {}
	)

	for (const type of types) {
		if (type == TermTypes.SNP_LIST || type == TermTypes.SNP_LOCUS) {
			// do not create tabs for snplst/snplocus terms as these
			// terms do not have termdb search handlers
			continue
		}

		const termTypeGroup = typeGroup[type]
		if (!termTypeGroup) {
			throw new Error(`should not happen: no group for a term type = ${type}`)
		}
		/* based on usecase, determine if to allow group of this term type
		- false: continue
		- true: create tab entry
		*/

		if (usecase?.specialCase?.type == 'singleCell') {
			//Limit the tree to only single cell types when use case is single cell
			if (!isSingleCellTerm({ type }) && !usecase.specialCase?.isMeta) continue
		} else {
			// not singlecell! in cohort mode, disallow sc terms
			if (isSingleCellTerm({ type })) continue
		}

		if (
			type == TermTypes.TERM_COLLECTION &&
			allowsCollectionFraction(app.opts?.tree?.termCollectionSelectionMode, app.vocabApi)
		) {
			/* a numeric collection is selected as a scalar fraction here, thus it is allowed
			regardless of the usecase filters below, which reject a multi-valued collection;
			getAllowedTabs() then only creates tabs for the numeric collections */
			allowedTermTypes.push(type)
			continue
		}

		if (target && dsUseCasesExcluded[target]?.includes(termTypeGroup)) continue
		if (target == 'regression') {
			//regression snplst/snplocus cases will be handled when the search handler is added
			if (type == TermTypes.SNP) continue // same functionality is covered by snplst/snplocus terms
			/* the outcome variable must be a dictionary term, as enforced by
			TermdbVocab.getRegressionData(); non-dictionary terms are only offered as independent */
			if (detail != 'independent' && isNonDictionaryType(type)) continue
		}

		if (target == 'sampleScatter') {
			if (detail == 'numeric' && !numericTypes.has(type)) continue
			//Limit the tree to only single cell types when use case is single cell
		}

		if ((target == 'survival' || target == 'cuminc') && termTypeGroup != DICTIONARY_VARIABLES) {
			if (detail == 'term') continue
		}

		// a ring is the categories or bins of a dictionary term, which termdb/sunburst gets from the db
		if (target == 'sunburst' && termTypeGroup != DICTIONARY_VARIABLES) continue

		if (target == 'dataDownload') {
			if (type == TermTypes.SNP) continue // same functionality is covered by snplst/snplocus terms
		}

		//////////////////////////////////////
		// reaches here means the group for this term type will be shown!!
		allowedTermTypes.push(type)
	}
	return allowedTermTypes
}
