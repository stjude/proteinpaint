import { dofetch3 } from '#common/dofetch'
import { getTermSampleTypes, make_radios, mayRenderSampleTypeRow, sayerror, table2col } from '#dom'
import { getTermLabelSuffix } from '#shared/terms.js'
import type { SearchHandlerCallback } from '../TermTypeSearch.ts'
import {
	LIGAND_RECEPTOR,
	type LRFeature,
	type LRFeatureType,
	type RawLigandReceptorTerm,
	type TermdbSingleCellLRFeaturesRequest,
	type TermdbSingleCellLRFeaturesResponse
} from '#types'
import {
	LR_FEATURE_TYPES,
	LigandReceptorBase,
	getDefaultLRFeatureType,
	getLRConfig,
	getLRFeatureLabel,
	getLRGroupLabel,
	getLigandReceptorTermName,
	type LRConfig
} from '#tw/ligandReceptor'

/*
The search of ligandReceptor terms: a term is a cell-cell communication value of each sample for a sender, a
receiver and a feature (see the type LigandReceptorTerm). The user chooses the sender, the receiver and the
feature type, and then a feature from those that the dataset has between the two cell groups, which the
termdb/singleCell/LRfeatures route lists with the number of samples in which each is significant.
*/

type Group = NonNullable<LRConfig['groups']>[number]

/** a list longer than this gets a search box */
const SEARCH_MIN_FEATURES = 10

export class SearchHandler {
	callback!: SearchHandlerCallback
	app: any
	dom!: { [name: string]: any }
	sampleTypeSelect?: any
	featureType?: LRFeatureType
	/** the latest request of the feature list, so that the response of an earlier one is not shown */
	requestId = 0

	init(opts) {
		if (!opts?.app) throw new Error('opts.app is required')
		if (!opts.holder) throw new Error('opts.holder is required')
		if (!opts.callback) throw new Error('opts.callback is required')
		this.callback = opts.callback
		this.app = opts.app
		const holder = opts.holder.append('div').style('padding', '10px 0px')
		this.featureType = getDefaultLRFeatureType(this.termdbConfig)
		if (!this.featureType) {
			sayerror(holder, 'This dataset has no cell-cell communication data to make a variable of.')
			return
		}

		this.sampleTypeSelect = mayRenderSampleTypeRow(holder.append('div'), this.LR, this.termdbConfig)
		const table = table2col({ holder, margin: '0px' })
		this.dom = {
			sender: this.renderGroupSelect(table, 'Sender', 'sjpp-lr-sender'),
			receiver: this.renderGroupSelect(table, 'Receiver', 'sjpp-lr-receiver')
		}
		this.renderFeatureTypes(table)
		// what a disabled cell group of the dropdowns means
		if (this.groups.some(g => g.parent))
			holder
				.append('div')
				.style('margin', '5px 2px')
				.style('font-size', '.8em')
				.style('opacity', 0.65)
				.text('A lineage that has subtypes is paired with other lineages, not with a subtype.')
		this.dom.features = holder.append('div').style('margin-top', '10px').attr('data-testid', 'sjpp-lr-features')
		return this.loadFeatures()
	}

	get termdbConfig() {
		return this.app.vocabApi.termdbConfig
	}
	get LR(): LRConfig {
		return getLRConfig(this.termdbConfig)
	}
	get groups(): Group[] {
		return this.LR.groups || []
	}

	/** a dropdown of the cell groups: each lineage, followed by its subtypes */
	renderGroupSelect(table, label: string, testid: string) {
		const [td1, td2] = table.addRow()
		td1.text(label)
		const select = td2
			.style('padding-left', '10px')
			.append('select')
			.attr('aria-label', label)
			.attr('data-testid', testid)
			.on('change', () => {
				this.disableUnpairedGroups()
				this.loadFeatures()
			})
		select.append('option').attr('value', '').text('Select a cell group')
		for (const lineage of this.groups.filter(g => !g.parent)) {
			select.append('option').attr('value', lineage.name).text(this.groupLabel(lineage.name))
			for (const subtype of this.groups.filter(g => g.parent == lineage.name)) {
				// indented under its lineage
				select
					.append('option')
					.attr('value', subtype.name)
					.text('\u00a0\u00a0\u00a0' + this.groupLabel(subtype.name))
			}
		}
		return select
	}

	groupLabel(group: string): string {
		return getLRGroupLabel(this.LR)(group)
	}

	/** the feature types of the dataset; no choice is shown for one */
	renderFeatureTypes(table) {
		const featureTypes = LR_FEATURE_TYPES.filter(f => this.LR.featureTypes?.includes(f.value))
		if (featureTypes.length < 2) return
		const [td1, td2] = table.addRow()
		td1.text('Feature type')
		make_radios({
			holder: td2.style('padding-left', '7px'),
			options: featureTypes.map(f => ({
				label: f.label,
				value: f.value,
				checked: f.value == this.featureType,
				testid: `sjpp-lr-featuretype-${f.value}`
			})),
			styles: { display: 'inline-block' },
			callback: async value => {
				this.featureType = value
				await this.loadFeatures()
			}
		})
	}

	/** in each dropdown, the cell groups that have no value with the one chosen in the other */
	disableUnpairedGroups() {
		const { sender, receiver } = this.dom
		const groups = this.groups
		for (const [select, other] of [
			[sender, receiver],
			[receiver, sender]
		]) {
			const chosen = other.property('value')
			select.selectAll('option').property('disabled', function (this: HTMLOptionElement) {
				return !!chosen && !!this.value && !canPair(this.value, chosen, groups)
			})
		}
	}

	/** lists the features between the chosen sender and receiver, when both are chosen */
	async loadFeatures() {
		const holder = this.dom.features
		const source: string = this.dom.sender.property('value')
		const target: string = this.dom.receiver.property('value')
		const requestId = ++this.requestId
		holder.selectAll('*').remove()
		if (!source || !target) {
			holder.append('div').style('opacity', 0.65).text('Select a sender and a receiver to list what can be chosen.')
			return
		}
		holder.append('div').style('opacity', 0.65).text('Loading...')
		try {
			const body: TermdbSingleCellLRFeaturesRequest = {
				genome: this.app.vocabApi.vocab.genome,
				dslabel: this.app.vocabApi.vocab.dslabel,
				featureType: this.featureType!,
				source,
				target
			}
			const data = await this.fetchFeatures(body)
			// the selection has changed since the request
			if (requestId != this.requestId) return
			if ('error' in data) throw new Error(data.error)
			holder.selectAll('*').remove()
			this.renderFeatures(holder, data.features, { source, target, featureType: body.featureType })
		} catch (e: any) {
			if (requestId != this.requestId) return
			holder.selectAll('*').remove()
			sayerror(holder, 'Error: ' + (e.message || e))
			console.error(e)
		}
	}

	/** a test replaces it */
	fetchFeatures(body: TermdbSingleCellLRFeaturesRequest): Promise<TermdbSingleCellLRFeaturesResponse> {
		return dofetch3('termdb/singleCell/LRfeatures', { body })
	}

	/** the features as a table: each is a button that makes the term, with the number of samples it is
	 * significant in. pair: what the features are of */
	renderFeatures(holder, features: LRFeature[], pair: { source: string; target: string; featureType: LRFeatureType }) {
		const type = LR_FEATURE_TYPES.find(f => f.value == pair.featureType)!
		const between = `from ${this.groupLabel(pair.source)} to ${this.groupLabel(pair.target)}`
		if (!features.length) {
			holder.append('div').text(`No ${type.label.toLowerCase()} ${between} in this dataset.`)
			return
		}
		const withPathway = pair.featureType == 'interaction'
		let search
		if (features.length > SEARCH_MIN_FEATURES)
			search = holder
				.append('input')
				.attr('type', 'search')
				.attr('placeholder', `Search ${features.length} ${type.label.toLowerCase()}`)
				.attr('aria-label', `Search ${type.label.toLowerCase()}`)
				.attr('data-testid', 'sjpp-lr-feature-search')
				.style('width', '250px')
				.style('margin-bottom', '5px')

		const table = holder
			.append('div')
			.style('max-height', '40vh')
			.style('overflow-y', 'auto')
			.append('table')
			.style('border-spacing', '0px')
		const header = table.append('thead').append('tr').style('font-size', '.8em').style('opacity', 0.65)
		for (const label of [type.column, ...(withPathway ? ['Pathway'] : []), 'Samples detected'])
			header.append('th').style('text-align', 'left').style('padding', '2px 15px 2px 5px').text(label)

		const rows = table
			.append('tbody')
			.selectAll('tr')
			.data(features)
			.enter()
			.append('tr')
			.attr('class', 'sjpp-lr-feature')
		rows
			.append('td')
			.style('padding', '1px 15px 1px 0px')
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
			.style('margin', '1px 0px')
			.style('border-radius', '6px')
			.text((f: LRFeature) => getLRFeatureLabel(f, this.LR))
			.on('click', (_, f: LRFeature) => this.selectFeature(f, pair))
		if (withPathway)
			rows
				.append('td')
				.style('padding', '1px 15px 1px 5px')
				.text((f: LRFeature) => f.pathway || '')
		rows
			.append('td')
			.style('padding', '1px 5px')
			.attr('title', 'The samples in which it is significant, of those in which both cell groups were analysed')
			.text((f: LRFeature) => `${f.detected} of ${f.samples}`)

		if (search)
			search.on('input', () => {
				const text = search.property('value').trim().toLowerCase()
				rows.style('display', (f: LRFeature) => (featureMatches(f, text, this.LR) ? '' : 'none'))
			})
	}

	selectFeature(f: LRFeature, pair: { source: string; target: string; featureType: LRFeatureType }) {
		const termSampleTypes = getTermSampleTypes(this.sampleTypeSelect, this.LR, this.termdbConfig)
		// a choice of sample types that selects none, which the select has alerted
		if (!termSampleTypes) return
		const term = makeLigandReceptorTerm({ ...pair, feature: f.feature }, this.LR, f.name, termSampleTypes)
		this.callback({ term, q: {} })
	}
}

/** Whether the dataset can have a value between two cell groups: the method was not run on a lineage that has
 * subtypes together with a subtype, as its subtypes stand for it there */
export function canPair(a: string, b: string, groups: Group[]): boolean {
	const isSubtype = (name: string) => !!groups.find(g => g.name == name)?.parent
	const hasSubtypes = (name: string) => groups.some(g => g.parent == name)
	return !(hasSubtypes(a) && isSubtype(b)) && !(hasSubtypes(b) && isSubtype(a))
}

/** whether a feature is found by the text of the search box, in lower case: in its label, its id or its pathway */
export function featureMatches(f: LRFeature, text: string, LR?: LRConfig): boolean {
	return [getLRFeatureLabel(f, LR), f.feature, f.pathway || ''].some(s => s.toLowerCase().includes(text))
}

/** The term of a feature between two cell groups, with its id and name.
 * interactionName: the display label of the interaction of the term, for the name
 * termSampleTypes: the sample types chosen for the term, from getTermSampleTypes(); they are named in the term
 * name when they are not all those of the data, which tells apart the same feature read for two choices */
export function makeLigandReceptorTerm(
	feature: { source: string; target: string; featureType: LRFeatureType; feature: string },
	LR?: LRConfig,
	interactionName?: string,
	termSampleTypes: { sampleTypes?: number[]; sampleTypeLabel?: string } = {}
) {
	const term: RawLigandReceptorTerm = {
		type: LIGAND_RECEPTOR,
		...feature,
		...termSampleTypes
	}
	term.name = getLigandReceptorTermName(term, LR, interactionName) + getTermLabelSuffix(term)
	// validates the term and adds its id
	LigandReceptorBase.fill(term)
	return term
}
