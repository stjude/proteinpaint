import { Menu } from '#dom'
import { termsettingInit } from '#termsetting'

/*
menus to choose a term and to edit the term in use, for tk.mode='bySample'. without a visible pill

********************** EXPORTED
makeTermPill()
copyTw()
*/

export type TermPill = {
	/** sets what to do with the term that is chosen or edited, null on removing it, and returns the termsetting api */
	use: (callback: (tw: any) => void) => any
	tip: any
	/** to add to the menu of the term. emptied by use() */
	customMenuOptions: { label: string; callback: () => void }[]
}

/* opts{}: termsetting options that are of the use case */
export function makeTermPill(
	tk,
	opts: { usecase: any; numericEditMenuVersion: string[]; defaultQ4fillTW?: any }
): TermPill {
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

/* a plain object without the methods and derived attributes of a filled tw. a tw that is not filled can have the id of a
dictionary term instead of the term */
export function copyTw({ id, term, q, $id }: any) {
	return { ...JSON.parse(JSON.stringify({ id: term ? undefined : id, term, q, $id })), isAtomic: true }
}
