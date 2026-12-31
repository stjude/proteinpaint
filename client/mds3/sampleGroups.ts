import { getT0T2defaultQ } from '../plots/summaryQ.ts'
import { makeTermPill, makeVisibleTermPill, copyTw, type TermPill, type TermPillOptions } from './termPill'
import { testIdPrefix } from './skewer.render.shapes'
import type { LoadedDivideBy } from './sampleGroups.data'

/*
the term that divides the rows of tk.mode='bySample' into groups. sampleGroups.data.ts requests the group of each sample, and
sampleGroups.render.ts draws the labels of the groups. sampleGroups.mutated.ts counts the samples with an alteration

********************** EXPORTED
validateDivideBy()
getDivideBy()
copyDivideBy()
showDivideByMenu()
addDivideByPill()

********************** tk.sampleDivideBy{}
a DivideBy object. undefined until the user, or whoever creates the track, sets it, and that of the dataset is used
********************** tk.divideByPill{}
one TermPill per track, made when needed, for the menu of the label of a group
********************** tk.divideByMenuPill{}
termsetting api of the pill in the menu of the samples label, made each time the menu is shown
*/

/** none: also when the user removes the default term of the dataset */
export type DivideBy = { kind: 'none' } | { kind: 'term'; tw: any }

const kinds: DivideBy['kind'][] = ['none', 'term']

const pillOptions: TermPillOptions = {
	// same need as dividing a scatter plot: a sample is in one group
	usecase: { target: 'sampleScatter', detail: 'term0' },
	numericEditMenuVersion: ['discrete'],
	defaultQ4fillTW: getT0T2defaultQ()
}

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
	if (!isValidTw(loaded.tw)) {
		tk.menutip.clear().showunder(elem)
		addInvalidTermOptions(tk.menutip.d, elem, tk)
		return
	}
	const api = getPill(tk).use(tw => setTerm(tw, tk))
	await api.main({ ...copyTw(loaded.tw), filter: tk.filterObj })
	api.showMenu(event, elem)
}

/* in the menu of the samples label: a pill to choose, edit or remove the term */
export async function addDivideByPill(holder, tk) {
	const loaded: LoadedDivideBy = tk.sampleRows.divideBy
	const div = holder
		.append('div')
		.attr('data-testid', testIdPrefix + 'divideby')
		.style('margin', '10px 0px')
	div.append('span').style('margin-right', '5px').text('Divide samples by')
	if (loaded.kind != 'none' && !isValidTw(loaded.tw)) {
		div.append('span').text(loaded.label)
		addFailure(div, loaded)
		addInvalidTermOptions(holder, tk.leftlabels.doms.samples.node(), tk)
		return
	}
	const pillDiv = div.append('div').style('display', 'inline-block')
	addFailure(div, loaded)
	// that of the last time the menu was shown
	tk.divideByMenuPill?.destroy()
	const pill = makeVisibleTermPill(tk, pillOptions, pillDiv, tw => {
		tk.menutip.hide()
		setTerm(tw, tk)
	})
	tk.divideByMenuPill = pill
	const tw = loaded.kind == 'none' ? { term: null, q: null } : copyTw(loaded.tw)
	try {
		await pill.main({ ...tw, filter: tk.filterObj })
	} catch (e: any) {
		if (e.stack) console.log(e.stack)
		pillDiv.text(`Error: ${e.message || e}`)
	}
}

/* tells why the samples are not divided by the term */
function addFailure(holder, loaded: LoadedDivideBy) {
	if (loaded.kind != 'failed') return
	holder
		.append('div')
		.attr('data-testid', testIdPrefix + 'divideby-failed')
		.style('margin-top', '5px')
		.style('font-size', '.8em')
		.style('color', 'red')
		.text(`Samples are not divided: ${loaded.message}`)
}

/* the menu of terms cannot show a term that is not valid */
function isValidTw(tw): boolean {
	return !!(tw.q && tw.term)
}

function addInvalidTermOptions(holder, elem, tk) {
	addOption(holder, 'Replace', 'replace', event => chooseTerm(event, elem, tk))
	addOption(holder, 'Remove', 'remove', () => {
		tk.menutip.hide()
		setTerm(null, tk)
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
	tk.divideByPill ??= makeTermPill(tk, pillOptions)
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
