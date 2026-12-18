import tape from 'tape'
import { select } from 'd3-selection'
import { TermTypeGroups } from '#shared/terms.js'
import {
	SearchHandler,
	LR_PATHWAY_COLOR_SCALE,
	getLRPathwayNote,
	getLRPathwayTerms,
	getUsecaseNumericTerms,
	makeLRPathwayTerm
} from '../singleCellLRPathway.ts'

/** Tests: the search of the pathway terms of a single-cell plot (termdb/handlers/singleCellLRPathway.ts)
 * 	- getUsecaseNumericTerms() gives the terms of the plots of the usecase
 * 	- getLRPathwayTerms() gives the pathway terms of a plot
 * 	- makeLRPathwayTerm() gives the term of a tw, without changing the term of the dataset
 * 	- getLRPathwayNote() tells the method, the role, the pathway and the cell groups that were not analysed
 * 	- init() requires its options
 * 	- init() tells when the plot has no pathway terms
 * 	- init() lists the pathways of the plot once, by name, with the roles to choose from
 * 	- a click on a pathway gives the term of the pathway and the chosen role
 * 	- the search box narrows the pathways
 * 	- a plot is chosen when more than one has pathway terms
 */

tape('\n', test => {
	test.comment('-***- termdb/handlers/singleCellLRPathway -***-')
	test.end()
})

/* ---- helpers ---- */

const sample = { sID: 'combined', isMetaResult: true }
const roleLabel = { both: 'sent or received', send: 'sent', receive: 'received' }

/** the pathway terms of a plot, one per pathway and role, as the server makes them */
function getPathwayTerms(plot: string, pathways: string[]) {
	const terms: any[] = []
	for (const pathway of pathways)
		for (const role of ['both', 'send', 'receive'])
			terms.push({
				name: `${pathway}, % of signaling ${roleLabel[role]}`,
				type: 'singleCellNumericValue',
				plot,
				lrPathway: { pathway, role }
			})
	return terms
}

const nCountTerm = { name: 'nCount', type: 'singleCellNumericValue', plot: 'umap' }

function getApp(terms: any[]) {
	return {
		vocabApi: {
			termdbConfig: {
				termType2terms: { [TermTypeGroups.SINGLECELL_NUMERIC_VALUE]: terms },
				queries: { singleCell: { LR: { method: 'CellChat', minCellsPerGroup: 10 } } }
			}
		}
	}
}

/** inits the handler in a holder of the page; selected: what the callback was called with */
function initHandler(terms: any[], usecase: any = { specialCase: { config: { sample } } }) {
	const holder = select(document.body).append('div').style('margin', '10px')
	const selected: any[] = []
	const handler = new SearchHandler()
	handler.init({ holder, app: getApp(terms), callback: (tw: any) => selected.push(tw), usecase })
	const byTestid = (testid: string) => holder.select(`[data-testid="${testid}"]`)
	const pathwayButtons = () => byTestid('sjpp-lrpathway-pathways').selectAll('button').nodes() as HTMLButtonElement[]
	const shown = () => pathwayButtons().filter(b => b.style.display != 'none')
	return { holder, handler, selected, byTestid, pathwayButtons, shown }
}

/* ---- tests ---- */

tape('getUsecaseNumericTerms() gives the terms of the plots of the usecase', test => {
	const terms = [...getPathwayTerms('umap', ['MIF']), nCountTerm, ...getPathwayTerms('tsne', ['MIF'])]
	const termdbConfig = getApp(terms).vocabApi.termdbConfig
	const count = (usecase: any) => getUsecaseNumericTerms(termdbConfig, usecase).length

	test.equal(count(undefined), 7, 'should give all terms without a usecase')
	test.equal(count({ specialCase: 'default' }), 7, 'should give all terms for a usecase that is not of single cell')
	test.equal(count({ specialCase: { config: { sample } } }), 7, 'should give all terms when no plot is named')
	test.equal(
		count({ specialCase: { config: { sample: { ...sample, plots: ['umap'] } } } }),
		4,
		'should give the terms of the plots of the sample'
	)
	test.equal(
		count({ specialCase: { config: { name: 'tsne' } } }),
		3,
		'should give the terms of the plot of the usecase'
	)
	test.deepEqual(getUsecaseNumericTerms({}, undefined), [], 'should give no terms for a dataset without any')
	test.end()
})

tape('getLRPathwayTerms() gives the pathway terms of a plot', test => {
	const terms = [...getPathwayTerms('umap', ['MIF', 'APRIL']), nCountTerm, ...getPathwayTerms('tsne', ['CD99'])]
	const termdbConfig = getApp(terms).vocabApi.termdbConfig
	test.equal(getLRPathwayTerms(termdbConfig, 'umap').length, 6, 'should give the pathway terms of the plot only')
	test.deepEqual(getLRPathwayTerms(termdbConfig, 'pca'), [], 'should give none for a plot without pathway terms')
	test.deepEqual(getLRPathwayTerms(undefined, 'umap'), [], 'should give none without a termdbConfig')
	test.end()
})

tape('makeLRPathwayTerm() gives the term of a tw, without changing the term of the dataset', test => {
	const dsTerm = getPathwayTerms('umap', ['MIF'])[0]
	const before = structuredClone(dsTerm)
	const term = makeLRPathwayTerm(dsTerm, sample)
	test.deepEqual(term.sample, sample, 'should set the sample')
	test.deepEqual(term.continuousColorScale, LR_PATHWAY_COLOR_SCALE, 'should set the colors of the gradient')
	test.deepEqual(term.lrPathway, dsTerm.lrPathway, 'should keep the pathway and the role')
	test.deepEqual(dsTerm, before, 'should not change the term of the dataset')
	test.deepEqual(
		makeLRPathwayTerm({ ...dsTerm, sample: { sID: 'other' } }, sample).sample,
		{ sID: 'other' },
		'should keep the sample of a term that has one'
	)
	test.end()
})

tape('getLRPathwayNote() tells the method, the role, the pathway and the cell groups that were not analysed', test => {
	const LR = { method: 'CellChat', minCellsPerGroup: 10 }
	const note = getLRPathwayNote(LR, 'send', 'CD99')
	test.ok(note.startsWith('CellChat gives values per cell group'), 'should name the method')
	test.ok(note.includes('the share of CD99 in all signaling that the group sends,'), 'should name pathway and role')
	test.ok(note.includes('(fewer than 10 cells)'), 'should tell which cell groups were not analysed')
	test.ok(
		getLRPathwayNote(LR, 'both').includes(
			'the share of the pathway in all signaling that the group sends or receives,'
		),
		'should not name a pathway when none is given'
	)
	const noLR = getLRPathwayNote(undefined, 'receive')
	test.ok(noLR.startsWith('The ligand-receptor method gives'), 'should not name a method that is not known')
	test.notOk(noLR.includes('fewer than'), 'should not tell a number of cells that is not known')
	test.end()
})

tape('init() requires its options', test => {
	const holder = select(document.body).append('div')
	const opts = { holder, app: getApp([]), callback: () => {} }
	for (const key of ['app', 'holder', 'callback'])
		test.throws(
			() => new SearchHandler().init({ ...opts, [key]: undefined }),
			new RegExp(`opts.${key} is required`),
			`should throw without opts.${key}`
		)
	holder.remove()
	test.end()
})

tape('init() tells when the plot has no pathway terms', test => {
	const { holder, selected, byTestid } = initHandler([nCountTerm])
	test.ok(holder.text().includes('no cell communication pathways'), 'should tell that there is nothing to choose')
	test.equal(byTestid('sjpp-lrpathway-pathways').size(), 0, 'should not list pathways')
	test.deepEqual(selected, [], 'should not select a term')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('init() lists the pathways of the plot once, by name, with the roles to choose from', test => {
	const { holder, byTestid, pathwayButtons } = initHandler([
		...getPathwayTerms('umap', ['MIF', 'APRIL', 'CD99']),
		nCountTerm
	])
	test.deepEqual(
		pathwayButtons().map(b => b.textContent),
		['APRIL', 'CD99', 'MIF'],
		'should list each pathway once, by name, and no term that is not of a pathway'
	)
	test.equal(byTestid('sjpp-lrpathway-role-both').property('checked'), true, 'should check "Sent or received"')
	test.equal(byTestid('sjpp-lrpathway-role-send').size(), 1, 'should offer "Sent"')
	test.equal(byTestid('sjpp-lrpathway-role-receive').size(), 1, 'should offer "Received"')
	test.equal(byTestid('sjpp-lrpathway-search').size(), 0, 'should not show a search box for a few pathways')
	test.equal(byTestid('sjpp-lrpathway-plot').size(), 0, 'should not show a choice of one plot')
	test.ok(
		byTestid('sjpp-lrpathway-note').text().includes('that the group sends or receives,'),
		'should explain the value of a cell for the role'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('a click on a pathway gives the term of the pathway and the chosen role', test => {
	const dsTerms = getPathwayTerms('umap', ['MIF', 'APRIL'])
	const { holder, selected, byTestid, pathwayButtons } = initHandler(dsTerms)
	const click = (pathway: string) =>
		pathwayButtons()
			.find(b => b.textContent == pathway)!
			.click()

	click('MIF')
	test.equal(selected.length, 1, 'should call the callback once')
	test.deepEqual(
		selected[0].term.lrPathway,
		{ pathway: 'MIF', role: 'both' },
		'should give the term of "sent or received"'
	)
	test.equal(selected[0].term.name, 'MIF, % of signaling sent or received', 'should give the term of the dataset')
	test.equal(selected[0].term.type, 'singleCellNumericValue', 'should give a single-cell numeric term')
	test.deepEqual(selected[0].term.sample, sample, 'should set the sample of the usecase on the term')
	test.deepEqual(selected[0].term.continuousColorScale, LR_PATHWAY_COLOR_SCALE, 'should set the colors of the gradient')
	test.equal(dsTerms[0].sample, undefined, 'should not change the term of the dataset')
	;(byTestid('sjpp-lrpathway-role-receive').node() as HTMLInputElement).click()
	test.ok(
		byTestid('sjpp-lrpathway-note').text().includes('that the group receives,'),
		'should explain the value of a cell for the chosen role'
	)
	click('APRIL')
	test.deepEqual(
		selected[1].term.lrPathway,
		{ pathway: 'APRIL', role: 'receive' },
		'should give the term of the chosen role'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('the search box narrows the pathways', test => {
	const pathways = Array.from({ length: 12 }, (_, i) => `PW${i + 1}`).concat('APRIL')
	const { holder, selected, byTestid, pathwayButtons, shown } = initHandler(getPathwayTerms('umap', pathways))
	const search = byTestid('sjpp-lrpathway-search')
	const type = (text: string) => {
		search.property('value', text)
		;(search.node() as HTMLInputElement).dispatchEvent(new Event('input', { bubbles: true }))
	}

	test.equal(search.size(), 1, 'should show a search box for many pathways')
	test.equal(search.attr('placeholder'), 'Search 13 pathways', 'should tell the number of pathways')
	test.equal(shown().length, 13, 'should show all pathways at first')

	type(' apr ')
	test.deepEqual(
		shown().map(b => b.textContent),
		['APRIL'],
		'should show the pathways that have the text, in any case'
	)
	test.equal(pathwayButtons().length, 13, 'should keep the other pathways, hidden')
	shown()[0].click()
	test.deepEqual(
		selected[0].term.lrPathway,
		{ pathway: 'APRIL', role: 'both' },
		'should select a pathway that is found'
	)

	type('zzz')
	test.equal(shown().length, 0, 'should show no pathway when none has the text')
	test.ok(holder.text().includes('No pathway is found.'), 'should tell that none is found')
	const noMatch = holder
		.selectAll('div')
		.filter(function (this: any) {
			return this.textContent == 'No pathway is found.'
		})
		.node() as HTMLElement
	test.equal(noMatch.style.display, 'block', 'should show that message')

	type('')
	test.equal(shown().length, 13, 'should show all pathways again for no text')
	test.equal(noMatch.style.display, 'none', 'should hide the message')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('a plot is chosen when more than one has pathway terms', test => {
	const terms = [...getPathwayTerms('umap', ['MIF', 'APRIL']), ...getPathwayTerms('tsne', ['CD99'])]
	const { holder, selected, byTestid, pathwayButtons } = initHandler(terms)
	const plotSelect = byTestid('sjpp-lrpathway-plot')
	const names = () => pathwayButtons().map(b => b.textContent)

	test.deepEqual(
		plotSelect
			.selectAll('option')
			.nodes()
			.map((o: any) => o.value),
		['umap', 'tsne'],
		'should offer the plots that have pathway terms'
	)
	test.deepEqual(names(), ['APRIL', 'MIF'], 'should list the pathways of the first plot')

	plotSelect.property('value', 'tsne')
	;(plotSelect.node() as HTMLSelectElement).dispatchEvent(new Event('change', { bubbles: true }))
	test.deepEqual(names(), ['CD99'], 'should list the pathways of the chosen plot')
	pathwayButtons()[0].click()
	test.equal(selected[0].term.plot, 'tsne', 'should give the term of the chosen plot')

	const one = initHandler(terms, { specialCase: { config: { sample: { ...sample, plots: ['tsne'] } } } })
	test.equal(one.byTestid('sjpp-lrpathway-plot').size(), 0, 'should not offer a plot that the sample does not have')
	test.deepEqual(
		one.pathwayButtons().map(b => b.textContent),
		['CD99'],
		'should list the pathways of the plot of the sample'
	)
	if ((test as any)._ok) {
		holder.remove()
		one.holder.remove()
	}
	test.end()
})
