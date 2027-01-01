import tape from 'tape'
import { select } from 'd3-selection'
import { Menu } from '#dom'
import { SINGLECELL_CELLTYPE } from '#types'
import { PlotPanel } from '../../plotPanel/PlotPanel'
import { componentInit, getTsv, toTested } from '../GeneSetOverlap'
import { hasGeneSetOverlap } from '../settings'
import { drawSets, getScore, getTopSets, selectSet, type Direction, type OverlapSet } from '../view'

/*
Tests:
	- hasGeneSetOverlap: by the collection and the analyses of the server
	- toTested: the genes of a set are in the same order in each run
	- getScore, getTopSets: the direction and the order of the sets
	- getTsv: every set, the lowest adjusted p-value first
	- drawSets: the place, color and size of the dots, a set of both directions, and the axis
	- the panel: a request for each direction that has genes, again when the genes change, and not when a setting does
	- the panel: no significant gene, a failed request that is tried again, and a failed run of the volcano
	- the panel: Enter or a click highlights the genes of a set, a second one does not, and the set keeps the focus
	- the panel: sets beyond those that the server lists
*/

const set = (name: string, direction: Direction, q: number, genes = ['G1'], pval = q / 10): OverlapSet => ({
	...{ name, direction, q, pval, genes },
	size: 50
})

tape('\n', test => {
	test.comment('-***- plots/geneSetOverlap -***-')
	test.end()
})

tape('hasGeneSetOverlap()', test => {
	const queries = { geneSetCollection: 'H' }
	test.ok(hasGeneSetOverlap({ queries }), 'should be there for a collection')
	test.ok(hasGeneSetOverlap({ queries, unavailable: ['blitzgsea'] }), 'should not need GSEA')
	test.notOk(hasGeneSetOverlap({ queries, unavailable: ['ora'] }), 'should not be there when the server cannot run it')
	test.notOk(hasGeneSetOverlap({ queries: {} }), 'should not be there without a collection')
	test.end()
})

tape('toTested()', test => {
	const pathway = { pathway_name: 'A', p_value_original: 0.01, p_value_adjusted: 0.02, gene_set_size: 9 }
	test.deepEqual(
		toTested({ num_pathways: 120, pathways: [{ ...pathway, gene_set_hits: 'G2,G1' }] }, 'down'),
		{ sets: [{ name: 'A', direction: 'down', pval: 0.01, q: 0.02, size: 9, genes: ['G1', 'G2'] }], numTested: 120 },
		'should have the sets with their genes in order'
	)
	test.end()
})

tape('getScore() and getTopSets()', test => {
	test.deepEqual(
		[set('A', 'up', 0.01), set('B', 'down', 0.01), set('C', 'up', 0), set('D', 'down', 1)].map(getScore),
		[2, -2, 300, 0],
		'should be below zero for genes that are down, and finite for a p-value of 0'
	)
	const sets = [
		set('weak', 'up', 0.5),
		set('down1', 'down', 0.001),
		set('up1', 'up', 0.01),
		set('down2', 'down', 0.02),
		set('tie', 'up', 0.01, ['G1'], 0.0001)
	]
	const names = (max: number) => getTopSets(sets, max).map(s => s.name)
	test.deepEqual(names(4), ['tie', 'up1', 'down2', 'down1'], 'should have the lowest ones, at both ends')
	test.deepEqual(names(1), ['down1'], 'should choose from both directions')
	test.equal(sets[0].name, 'weak', 'should not sort the given sets')
	test.end()
})

tape('getTsv()', test => {
	const lines = getTsv([set('B', 'up', 0.5), set('A', 'down', 0.01, ['G1', 'G2'], 0.002)]).split('\n')
	test.deepEqual(
		lines.slice(1).map(l => l.split('\t')),
		[
			['A', 'down', '0.01', '0.002', '2', '50', 'G1,G2'],
			['B', 'up', '0.5', '0.05', '1', '50', 'G1']
		],
		'should have a line for each set, the lowest adjusted p-value first'
	)
	test.end()
})

tape('drawSets()', (test: any) => {
	const holder: any = select(document.body).append('div')
	const tip = new Menu()
	const sets = [
		set('H_A', 'up', 0.01, ['G1', 'G2', 'G3', 'G4']),
		set('H_B', 'up', 0.5),
		set('H_A', 'down', 0.001, ['G5'])
	]
	const svg = drawSets(holder, sets, {
		...{ colors: { up: '#0000ff', down: '#ff0000' }, group: 'Cluster 3', maxQ: 0.05 },
		...{ top: 40, height: 400, tip, onHover: () => undefined, onClick: () => undefined }
	})
	const dots = svg
		.selectAll('circle')
		.nodes()
		.filter((n: any) => !n.closest('[data-testid="sjpp-geneSetOverlap-sizes"]'))
	const get = (name: string) => dots.map((n: any) => n.getAttribute(name))
	test.deepEqual(get('fill'), ['#0000ff', '#b5b5b5', '#ff0000'], 'should have the color of the direction, or gray')
	const [x1, x2, x3] = get('cx').map(Number)
	test.ok(x1 > x2 && x2 > 100 && x3 < 100, 'should be at the p-value, on the side of the direction')
	test.deepEqual(get('r').map(Number), [10, 5, 5], 'should have an area by the number of shared genes')
	const texts = svg
		.selectAll('text')
		.nodes()
		.map((n: any) => n.textContent)
	test.equal(texts.filter((t: string) => t == 'A').length, 2, 'should have a row for each direction of a set')
	test.ok(
		texts.includes('→ genes up in Cluster 3') && texts.includes('← genes down in Cluster 3'),
		'should name both sides'
	)
	test.notOk(
		texts.some((t: string) => /^[-−]\d/.test(t)),
		'should have no negative number on the axis'
	)
	const hits = svg.selectAll('[data-testid="sjpp-geneSetOverlap-hit"]').nodes()
	hits[0].dispatchEvent(new MouseEvent('mouseenter'))
	test.ok(tip.d.text().includes('4 of 50 are significant and up in Cluster 3'), 'should have a tooltip')
	selectSet(holder, sets[2])
	test.deepEqual(
		hits.map((h: Element) => h.getAttribute('aria-pressed')),
		['false', 'false', 'true'],
		'should mark the set of the one direction'
	)
	tip.destroy()
	if (test._ok) holder.remove()
	test.end()
})

/** the plot in a panel, with a server that finds one set for each request, and a run that a test replaces */
async function getPlot() {
	const holder: any = select(document.body).append('div')
	const panel = new PlotPanel(holder, { title: 'Sets', testid: 'sjpp-test-overlap' })
	const config: any = {
		...{ id: 'overlapTest', termType: SINGLECELL_CELLTYPE, termId: 'Cluster', categoryName: '3', highlightedData: [] },
		settings: { volcano: {}, geneSetOverlap: { collection: '', numSets: 20, maxQ: 0.05 } }
	}
	const vocabApi: any = {
		vocab: { genome: `g${Math.random()}`, dslabel: 'd' },
		termdbConfig: { queries: { geneSetCollection: 'H' } },
		create: () => vocabApi
	}
	const groups = ['-', 'H', 'C5'].map(value => ({ label: `Label ${value}`, value }))
	const app: any = {
		vocabApi,
		opts: { genome: { termdbs: { msigdb: { release: '1', analysisGenesetGroups: groups } } } },
		isAbortError: () => false,
		deregister: () => undefined,
		dispatch: (action: any) => void Object.assign(config, action.config)
	}
	const getRun = (up: string[], down: string[]): any => ({
		...{ significantGenes: { up, down }, plotArea: { y: 40, height: 200 } }
	})
	const t = { run: getRun(['G1', 'G2'], ['G3']), requested: [] as string[], error: '', numTested: 1 }
	const originalFetch = window.fetch
	window.fetch = async (input: any, init?: any) => {
		const url = typeof input == 'string' ? input : input.url
		if (!url.includes('genesetOverrepresentation')) return originalFetch(input, init)
		const request = init?.body || (input instanceof Request && (await input.clone().text())) || decodeURIComponent(url)
		t.requested.push(request)
		const hits = ['G1', 'G2', 'G3', 'G4'].filter(g => request.includes(g))
		const pathway = { pathway_name: `H_${hits[0]}`, p_value_original: 0.001, p_value_adjusted: 0.01 }
		const pathways = [{ ...pathway, gene_set_hits: hits.join(','), gene_set_size: 20 }]
		const data = t.error ? { error: t.error } : { num_pathways: t.numTested, pathways }
		return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
	}
	const api = await componentInit({ app, id: config.id, panel, link: {}, getRun: () => t.run })
	let sequenceId = 0
	const find = (name: string) => holder.selectAll(`[data-testid="sjpp-geneSetOverlap-${name}"]`)
	return {
		...{ t, panel, config, getRun, find },
		update: async () => {
			const action = { type: 'filter_replace', sequenceId: ++sequenceId }
			await api.update({ action, appState: { plots: [structuredClone(config)] } })
			await new Promise(resolve => setTimeout(resolve, 50))
		},
		rows: () =>
			find('hit')
				.nodes()
				.map((n: Element) => n.getAttribute('aria-label')),
		end: (test: any) => {
			window.fetch = originalFetch
			if (test._ok) {
				api.destroy?.()
				panel.destroy()
				holder.remove()
			}
			test.end()
		}
	}
}

tape('panel: requests', async test => {
	const p = await getPlot()
	await p.update()
	test.deepEqual(p.rows(), ['H_G1, up', 'H_G3, down'], 'should have the sets of both directions')
	test.equal(p.t.requested.length, 2, 'should ask for each direction')
	test.ok(
		p
			.find('note')
			.text()
			.startsWith('Gene sets with an adjusted p-value of at most 0.05: 1 for the 2 up, and 1 for the 1'),
		'should count the sets under the plot'
	)
	p.config.settings.geneSetOverlap.maxQ = 0.001
	await p.update()
	test.equal(p.t.requested.length, 2, 'should not ask again for another cutoff of the sets')
	test.ok(p.find('note').text().includes('at most 0.001: 0 for the 2 up, and 0'), 'should apply it')
	p.t.run = p.getRun(['G4'], [])
	await p.update()
	test.deepEqual([p.rows(), p.t.requested.length], [['H_G4, up'], 3], 'should ask once more when only one has genes')
	p.config.settings.geneSetOverlap.collection = 'C5'
	await p.update()
	test.ok(p.t.requested[3]?.includes('C5'), 'should ask for another collection')
	p.end(test)
})

tape('panel: no genes, and errors', async test => {
	const p = await getPlot()
	p.t.run = p.getRun([], [])
	await p.update()
	test.equal(p.t.requested.length, 0, 'should not ask without a significant gene')
	test.ok(p.find('none').text().includes('no significant genes'), 'should say that there is none')
	p.t.run = p.getRun(['G1'], [])
	p.t.error = 'server is busy'
	await p.update()
	test.ok(p.find('error').text().includes('server is busy'), 'should show an error')
	p.t.error = ''
	p.find('error').select('button').node().click()
	await new Promise(resolve => setTimeout(resolve, 100))
	test.deepEqual([p.rows(), p.find('error').size()], [['H_G1, up'], 0], 'should try again')
	p.t.run = undefined
	await p.update()
	test.ok(p.panel.root.property('hidden'), 'should hide after a run of the volcano that failed')
	p.end(test)
})

tape('panel: highlighted genes', async test => {
	const p = await getPlot()
	await p.update()
	const row = p.find('hit').node()
	row.focus()
	const press = async () => {
		document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
		await p.update()
	}
	await press()
	test.deepEqual(p.config.highlightedData, ['G1', 'G2'], 'should highlight the genes of the set')
	test.equal(p.find('hit').node().getAttribute('aria-pressed'), 'true', 'should mark the set')
	test.equal(document.activeElement, row, 'should keep the focus on the set')
	await press()
	test.deepEqual(p.config.highlightedData, [], 'should highlight none after another Enter')
	test.equal(p.find('hit').node().getAttribute('aria-pressed'), 'false', 'should not mark the set')
	row.dispatchEvent(new MouseEvent('click'))
	test.deepEqual(p.config.highlightedData, ['G1', 'G2'], 'should highlight them by a click too')
	p.config.settings.geneSetOverlap.numSets = 1
	await p.update()
	test.equal(p.rows().length, 1, 'should draw the sets again for another setting')
	p.end(test)
})

tape('panel: more sets than the server lists', async test => {
	const p = await getPlot()
	p.t.numTested = 500
	await p.update()
	test.ok(
		p.find('note').text().includes('at least 1 for the 2 up, and at least 1'),
		'should say that there may be more'
	)
	p.end(test)
})
