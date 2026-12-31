import { getT0T2defaultQ } from '../plots/summaryQ.ts'
import { makeTermPill, copyTw, type TermPill } from './termPill'
import { testIdPrefix } from './skewer.render.shapes'
import type { LoadedDivideBy } from './sampleGroups.data'

/*
the term that divides the rows of tk.mode='bySample' into groups. sampleGroups.data.ts requests the group of each sample, and
sampleGroups.render.ts draws the labels of the groups

********************** EXPORTED
validateDivideBy()
getDivideBy()
copyDivideBy()
showDivideByMenu()
addDivideByOption()

********************** tk.sampleDivideBy{}
a DivideBy object. undefined until the user, or whoever creates the track, sets it, and that of the dataset is used
********************** tk.divideByPill{}
one TermPill per track, made when needed
*/

/** none: also when the user removes the default term of the dataset */
export type DivideBy = { kind: 'none' } | { kind: 'term'; tw: any }

const kinds: DivideBy['kind'][] = ['none', 'term']

/* call when initiating the track */
export function validateDivideBy(tk) {
	const d = tk.sampleDivideBy
	if (d === undefined) return
	if (!kinds.includes(d?.kind)) throw new Error('unknown kind of tk.sampleDivideBy')
	if (d.kind == 'term' && !d.tw) throw new Error('tw missing from tk.sampleDivideBy')
}

export function getDivideBy(tk): DivideBy {
	if (tk.sampleDivideBy) return tk.sampleDivideBy
	const tw = tk.mds.termdbConfig.mds3tkBySample?.divideBy
	return tw ? { kind: 'term', tw } : { kind: 'none' }
}

/* a copy to give to another track, or to keep in state. undefined when that of the dataset is used */
export function copyDivideBy(tk): DivideBy | undefined {
	const d: DivideBy | undefined = tk.sampleDivideBy
	return d?.kind == 'term' ? { kind: 'term', tw: copyTw(d.tw) } : d && { kind: 'none' }
}

/* on clicking the label of a group. elem: to show the menu under */
export async function showDivideByMenu(event, elem, loaded: Exclude<LoadedDivideBy, { kind: 'none' }>, tk) {
	const { tw } = loaded
	if (!tw.q || !tw.term) {
		// not a valid term, which the menu of terms cannot show
		tk.menutip.clear().showunder(elem)
		addOption(tk.menutip.d, 'Replace', 'replace', event => chooseTerm(event, elem, tk))
		addOption(tk.menutip.d, 'Remove', 'remove', () => {
			tk.menutip.hide()
			setTerm(null, tk)
		})
		return
	}
	const api = getPill(tk).use(tw => setTerm(tw, tk))
	await api.main({ ...copyTw(tw), filter: tk.filterObj })
	api.showMenu(event, elem)
}

/* option in the menu of the variants label */
export function addDivideByOption(holder, tk) {
	const label = tk.leftlabels.doms.variants.node()
	const loaded: LoadedDivideBy = tk.sampleRows.divideBy
	if (loaded.kind == 'none') {
		addOption(holder, 'Divide samples by a variable', 'add', event => chooseTerm(event, label, tk))
		return
	}
	const text = loaded.kind == 'groups' ? 'Samples divided by' : 'Samples not divided by'
	addOption(holder, `${text} "${loaded.label}"`, 'edit', event => {
		tk.menutip.hide()
		return showDivideByMenu(event, label, loaded, tk)
	})
}

function chooseTerm(event, elem, tk) {
	tk.menutip.hide()
	getPill(tk)
		.use(tw => tw && setTerm(tw, tk))
		.showTree(elem, event)
}

function setTerm(tw, tk) {
	const divideBy: DivideBy = tw ? { kind: 'term', tw: copyTw(tw) } : { kind: 'none' }
	tk.sampleDivideBy = divideBy
	return tk.load()
}

function getPill(tk): TermPill {
	tk.divideByPill ??= makeTermPill(tk, {
		// same need as dividing a scatter plot: a sample is in one group
		usecase: { target: 'sampleScatter', detail: 'term0' },
		numericEditMenuVersion: ['discrete'],
		defaultQ4fillTW: getT0T2defaultQ()
	})
	return tk.divideByPill
}

function addOption(holder, text: string, testId: string, callback: (event) => void) {
	holder
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.attr('data-testid', testIdPrefix + 'divideby-' + testId)
		.attr('tabindex', 0)
		.text(text)
		.on('click', callback)
}
