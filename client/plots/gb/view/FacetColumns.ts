import { create } from 'd3-selection'
import { termsettingInit } from '#termsetting'

/** the plot config keys of the terms, each with a column in the facet tables. One is used only when those before it are */
const KEYS = ['facetTw1', 'facetTw2', 'facetTw3']

/* The pills to choose the terms with a column in the facet tables. They are made once and not on each redraw, since each
has menus that live on <body>: a redraw of the control panel moves them to the new one, see SectionsRenderer.ts */
export class FacetColumns {
	private holder: any = create('div').attr('data-testid', 'sjpp-gb-facetcolumns').style('margin-bottom', '5px')
	private pills: { key: string; div: any; api: any }[] = []

	/** edit: changes the plot config */
	constructor(private vocabApi: any, private edit: (config: any) => void) {}

	/** out of a holder that is about to be emptied */
	detach() {
		this.holder.remove()
	}

	async render(holder: any, state: any) {
		holder.node().appendChild(this.holder.node())
		if (!this.pills.length) this.pills = KEYS.map(key => this.makePill(key))
		const { config } = state
		const terms = KEYS.map(key => config[key]?.term).filter(Boolean)
		for (const [i, { key, div, api }] of this.pills.entries()) {
			const isUsable = KEYS.slice(0, i).every(k => config[k])
			div.style('display', isUsable ? 'inline-block' : 'none')
			const tw = config[key]
			// a copy, as what is of the state is frozen
			await api.main({
				...(tw ? structuredClone({ term: tw.term, q: tw.q, $id: tw.$id }) : { term: null, q: null }),
				filter: state.filter,
				activeCohort: state.activeCohort,
				disable_terms: terms
			})
		}
	}

	destroy() {
		for (const { api } of this.pills) api.destroy()
		this.holder.remove()
	}

	private makePill(key: string) {
		const div = this.holder.append('div').style('margin-right', '10px')
		const api = termsettingInit({
			holder: div.append('div'),
			vocabApi: this.vocabApi,
			placeholder: 'Add column',
			menuOptions: '*',
			numericEditMenuVersion: ['continuous', 'discrete'],
			usecase: { target: 'genomeBrowser', detail: key },
			callback: tw => this.edit(getColumnEdit(key, tw))
		} as any)
		return { key, div, api }
	}
}

/** the plot config with the term of a column set, or removed together with those after it, which cannot be used without it */
export function getColumnEdit(key: string, tw: any) {
	if (tw?.term) return { [key]: tw }
	return Object.fromEntries(KEYS.slice(KEYS.indexOf(key)).map(k => [k, null]))
}
