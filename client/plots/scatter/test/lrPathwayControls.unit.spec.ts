import tape from 'tape'
import { select } from 'd3-selection'
import { initByInput } from '../../controls.config.js'
import { LR_PATHWAY_COLOR_SCALE } from '../../../termdb/handlers/singleCellLRPathway.ts'
import { getLRPathwayInputs, makeLRPathwayTW } from '../view/lrPathwayControls.ts'

/** Tests: the pathway inputs of a single-cell meta result plot (view/lrPathwayControls.ts)
 * 	- makeLRPathwayTW() gives the tw of a pathway term for a sample
 * 	- getLRPathwayInputs() gives no inputs unless the cells are colored by a pathway
 * 	- the pathway and the role inputs, and the note, while the cells are colored by a pathway
 * 	- the inputs change the pathway and the role of the color term
 */

tape('\n', test => {
	test.comment('-***- plots/scatter/view/lrPathwayControls -***-')
	test.end()
})

/* ---- helpers ---- */

const NUMERIC = 'Single-cell Numeric Value'
const CELLTYPE = 'Single-cell Cell Type'
const sample = { sID: 'combined', isMetaResult: true }
const roleLabel = { both: 'sent or received', send: 'sent', receive: 'received' }

function getTermdbConfig() {
	const pathwayTerms: any[] = []
	for (const pathway of ['MIF', 'APRIL', 'CD99'])
		for (const role of ['both', 'send', 'receive'])
			pathwayTerms.push({
				name: `${pathway}, % of signaling ${roleLabel[role]}`,
				type: 'singleCellNumericValue',
				plot: 'umap',
				lrPathway: { pathway, role }
			})
	return {
		queries: { singleCell: { LR: { method: 'CellChat', minCellsPerGroup: 10, defaultPathway: 'MIF' } } },
		termType2terms: {
			[CELLTYPE]: [
				{ name: 'Lineage', type: 'singleCellCellType', plot: 'umap' },
				{ name: 'Lineage', type: 'singleCellCellType', plot: 'tsne' }
			],
			[NUMERIC]: [...pathwayTerms, { name: 'nCount', type: 'singleCellNumericValue', plot: 'tsne' }]
		}
	}
}

function getTW(group: string, name: string, plot = 'umap') {
	const term = getTermdbConfig().termType2terms[group].find(t => t.name == name && t.plot == plot)
	return { $id: name, term: { ...term, sample }, q: { isAtomic: true }, isAtomic: true }
}

/** Minimal stand-in for the Scatter component: the inputs read config, state.termdbConfig and app off it.
 * dispatch() applies the edit to the config, as the store does, and keeps the actions for the test.
 * The vocab api has the termdbConfig, which filling a term reads, and otherwise FAILS CLOSED: a single-cell
 * term in the modes used here is filled without a request, so a call of any of its methods is an error */
function getScatterStub(overrides: any = {}) {
	const termdbConfig = getTermdbConfig()
	const vocabApi = new Proxy(
		{ termdbConfig },
		{
			get(target, method) {
				if (method in target) return Reflect.get(target, method)
				if (typeof method == 'symbol' || method == 'then') return undefined
				throw new Error(`unexpected use of vocabApi.${String(method)}`)
			}
		}
	)
	const scatter: any = {
		id: 'scatter1',
		config: { chartType: 'sampleScatter', singleCellPlot: { name: 'umap', sample }, ...overrides },
		state: { termdbConfig },
		actions: [] as any[],
		app: {
			vocabApi,
			dispatch: async (action: any) => {
				scatter.actions.push(action)
				Object.assign(scatter.config, action.config)
			}
		}
	}
	return scatter
}

/** makes the inputs in a table as the config menu does, with the real init function of each input type */
function renderInputs(scatter: any) {
	const holder = select(document.body).append('div').style('margin', '10px')
	const table = holder.append('table')
	const inputs = getLRPathwayInputs(scatter)
	const apis = inputs.map(input =>
		initByInput[input.type](Object.assign({}, input, { holder: table.append('tr'), app: scatter.app, id: scatter.id }))
	)
	for (const api of apis) api.main(scatter.config)
	const byTestid = (testid: string) => holder.select(`[data-testid="${testid}"]`)
	return { holder, inputs, byTestid }
}

/** resolves once the scatter stub has n dispatched actions */
async function whenDispatched(scatter: any, n: number) {
	for (let i = 0; i < 100 && scatter.actions.length < n; i++) await new Promise(resolve => setTimeout(resolve, 10))
	if (scatter.actions.length < n) throw new Error(`expected ${n} dispatched actions, got ${scatter.actions.length}`)
	return scatter.actions[n - 1]
}

/* ---- tests ---- */

tape('makeLRPathwayTW() gives the tw of a pathway term for a sample', async test => {
	const dsTerm = getTermdbConfig().termType2terms[NUMERIC][0]
	const tw = await makeLRPathwayTW(dsTerm, sample, 'umap')
	test.equal(tw.q.mode, 'continuous', 'should color by the pathway in continuous mode')
	test.deepEqual(tw.term.sample, sample, 'should set the sample on the term')
	test.deepEqual(tw.term.continuousColorScale, LR_PATHWAY_COLOR_SCALE, 'should set the colors of the gradient')
	test.deepEqual(tw.term.lrPathway, { pathway: 'MIF', role: 'both' }, 'should keep the pathway and the role')
	test.equal(typeof tw.$id, 'string', 'should give the tw an id')
	const other = await makeLRPathwayTW(getTermdbConfig().termType2terms[NUMERIC][1], sample, 'umap')
	test.notEqual(tw.$id, other.$id, 'should give the tw of another term another id')
	test.equal(dsTerm.sample, undefined, 'should not change the term of the dataset')
	test.end()
})

tape('getLRPathwayInputs() gives no inputs unless the cells are colored by a pathway', test => {
	const pathwayTW = getTW(NUMERIC, 'MIF, % of signaling sent')
	test.equal(getLRPathwayInputs(getScatterStub({ colorTW: pathwayTW })).length, 3, 'should give inputs for a pathway')
	test.deepEqual(
		getLRPathwayInputs(getScatterStub({ colorTW: getTW(CELLTYPE, 'Lineage') })),
		[],
		'should give no inputs while the cells are colored by a cell type term'
	)
	test.deepEqual(
		getLRPathwayInputs(
			getScatterStub({ singleCellPlot: { name: 'tsne', sample }, colorTW: getTW(NUMERIC, 'nCount', 'tsne') })
		),
		[],
		'should give no inputs while the cells are colored by another numeric term'
	)
	test.deepEqual(getLRPathwayInputs(getScatterStub()), [], 'should give no inputs while the cells are not colored')
	test.deepEqual(
		getLRPathwayInputs(getScatterStub({ singleCellPlot: undefined, colorTW: pathwayTW })),
		[],
		'should give no inputs for a plot that is not a single-cell plot'
	)
	test.deepEqual(
		getLRPathwayInputs(getScatterStub({ singleCellPlot: { name: 'tsne', sample }, colorTW: pathwayTW })),
		[],
		'should give no inputs for a plot without pathway terms'
	)
	test.deepEqual(
		getLRPathwayInputs(getScatterStub({ colorTW: pathwayTW, term: getTW(CELLTYPE, 'Lineage') })),
		[],
		'should give no inputs for a plot arranged by terms'
	)
	test.end()
})

tape('the pathway and the role inputs, and the note, while the cells are colored by a pathway', test => {
	const scatter = getScatterStub({ colorTW: getTW(NUMERIC, 'CD99, % of signaling sent') })
	const { holder, inputs, byTestid } = renderInputs(scatter)

	test.deepEqual(
		inputs.map(i => i.label),
		['Pathway', 'Signaling', undefined],
		'should give the pathway, the role, and the note without a label'
	)
	test.equal(
		new Set(inputs.map(i => i.settingsKey)).size,
		inputs.length,
		'should give each input its own key in the menu'
	)
	const selectElem = byTestid('sjpp-scatter-lrpathway-select')
	test.deepEqual(
		selectElem
			.selectAll('option')
			.nodes()
			.map((o: any) => o.value),
		['APRIL', 'CD99', 'MIF'],
		'should list the pathways by name'
	)
	test.equal(selectElem.property('value'), 'CD99', 'should select the pathway that the cells are colored by')
	test.equal(
		byTestid('sjpp-scatter-lrpathway-role-send').property('checked'),
		true,
		'should check the role that the cells are colored by'
	)
	test.equal(byTestid('sjpp-scatter-lrpathway-role-both').property('checked'), false, 'should not check another role')
	const note = byTestid('sjpp-scatter-lrpathway-note').text()
	test.ok(
		note.startsWith('CellChat gives values per cell group') && note.includes('the share of CD99'),
		'should explain the value of a cell, with the method and the pathway'
	)
	test.ok(note.includes('the group sends,'), 'should name the role in the note')
	test.ok(note.includes('(fewer than 10 cells)'), 'should tell which cell groups were not analysed')
	test.deepEqual(scatter.actions, [], 'should not edit the plot when the inputs are made')

	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('the inputs change the pathway and the role of the color term', async test => {
	const scatter = getScatterStub({ colorTW: getTW(NUMERIC, 'CD99, % of signaling sent') })
	const { holder, byTestid } = renderInputs(scatter)

	const selectElem = byTestid('sjpp-scatter-lrpathway-select')
	selectElem.property('value', 'APRIL')
	;(selectElem.node() as HTMLSelectElement).dispatchEvent(new Event('change', { bubbles: true }))
	const byPathway = await whenDispatched(scatter, 1)
	test.equal(byPathway.type, 'plot_edit', 'should dispatch an edit of the plot')
	test.equal(byPathway.id, scatter.id, 'should edit the plot of the inputs')
	test.deepEqual(Object.keys(byPathway.config), ['colorTW'], 'should edit the color term only')
	const tw = byPathway.config.colorTW
	test.deepEqual(
		tw.term.lrPathway,
		{ pathway: 'APRIL', role: 'send' },
		'should color by the selected pathway, with the same role'
	)
	test.equal(tw.q.mode, 'continuous', 'should color by the pathway in continuous mode')
	test.deepEqual(tw.term.sample, sample, 'should set the sample of the plot on the term')
	test.deepEqual(tw.term.continuousColorScale, LR_PATHWAY_COLOR_SCALE, 'should set the colors of the gradient')
	;(byTestid('sjpp-scatter-lrpathway-role-receive').node() as HTMLInputElement).click()
	const byRole = await whenDispatched(scatter, 2)
	test.deepEqual(
		byRole.config.colorTW.term.lrPathway,
		{ pathway: 'APRIL', role: 'receive' },
		'should color by the selected role, with the same pathway'
	)

	if ((test as any)._ok) holder.remove()
	test.end()
})
