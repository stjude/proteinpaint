import { Menu } from '#dom'
import { termsettingInit } from '#termsetting'

/*
menus to choose a term and to edit the term in use, for tk.mode='bySample'

********************** EXPORTED
makeTermPill()
	without a visible pill
makeVisibleTermPill()
copyTw()
*/

export type TermPill = {
	/** sets what to do with the term that is chosen or edited, null on removing it, and returns the termsetting api */
	use: (callback: (tw: any) => void) => any
	tip: any
	/** to add to the menu of the term. emptied by use() */
	customMenuOptions: { label: string; callback: () => void }[]
}

/** termsetting options that are of the use case */
export type TermPillOptions = { usecase: any; numericEditMenuVersion: string[]; defaultQ4fillTW?: any }

export function makeTermPill(tk, opts: TermPillOptions): TermPill {
	const tip = new Menu({ padding: '0px' })
	const customMenuOptions: TermPill['customMenuOptions'] = []
	let onChange: (tw: any) => void
	const pillOpts: any = {
		...opts,
		tip,
		renderAs: 'none',
		menuOptions: 'all',
		customMenuOptions,
		vocabApi: tk.mds.termdb.vocabApi,
		callback: tw => {
			tip.hide()
			onChange(tw)
		}
	}
	const api = termsettingInit(pillOpts)
	return {
		use: callback => {
			onChange = callback
			customMenuOptions.length = 0
			return api
		},
		tip,
		customMenuOptions
	}
}

/* a pill in a menu, showing the term in use, or a prompt to choose one. holder must be in the menu, for the menu to stay open
while the menus of the pill are used. call main() of the returned termsetting api to show the term, and destroy() once the
holder is gone. callback: gets the term that is chosen or edited, null on removing it */
export function makeVisibleTermPill(tk, opts: TermPillOptions, holder, callback: (tw: any) => void): any {
	const tip = new Menu({ padding: '0px', parent_menu: holder.node().closest('.sja_menu_div') })
	const pillOpts: any = {
		...opts,
		tip,
		holder,
		menuOptions: 'all',
		abbrCutoff: 40,
		vocabApi: tk.mds.termdb.vocabApi,
		callback: tw => {
			tip.hide()
			callback(tw)
		}
	}
	return termsettingInit(pillOpts)
}

/* a plain object without the methods and derived attributes of a filled tw. a tw that is not filled can have the id of a
dictionary term instead of the term */
export function copyTw({ id, term, q, $id }: any) {
	return { ...JSON.parse(JSON.stringify({ id: term ? undefined : id, term, q, $id })), isAtomic: true }
}
