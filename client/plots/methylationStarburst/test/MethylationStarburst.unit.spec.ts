import tape from 'tape'
import { select } from 'd3-selection'
import { PlotPanel } from '../../plotPanel/PlotPanel'
import { componentInit } from '../MethylationStarburst'
import { VolcanoInteractions } from '../../volcano/interactions/VolcanoInteractions'

/*
Tests:
	- panel: the comparison starts on a click, and a change of a cutoff does not request it again
	- panel: a failed comparison can be tried again
	- the confounding factors of the volcano, in a panel and in a plot of its own
The drawing is tested in ./view.unit.spec.ts
*/

const response = {
	genes: ['A', 'B', 'C'],
	isoforms: ['ENST1', 'ENST2', 'ENST3'],
	log2fc: [0, 2, -2],
	q: [0.5, 0.001, 0.001],
	promoter: [0, 0.3, -0.3],
	body: [0, -0.2, 0.2],
	sampleSize1: 10,
	sampleSize2: 12,
	deMethod: 'wilcoxon'
}

/** the plot in a panel beside a volcano without a run, such as of a scan that failed, with a server whose responses a test
 * sets */
async function getPlot({ isPanel = true } = {}) {
	const holder: any = select(document.body).append('div')
	const panel = new PlotPanel(holder, { title: 'Starburst', testid: 'sjpp-test-starburst' })
	const groups = [
		{ name: 'Control', in: true, values: [{ sampleId: 1 }] },
		{ name: 'Case', in: true, values: [{ sampleId: 2 }] }
	]
	const config: any = {
		id: 'starburstTest',
		tw: { q: { groups }, term: { name: 'Control vs Case', values: {} } },
		settings: {
			volcano: { elementType: 'promoter', height: 300, excludeSexChr: true },
			methylationStarburst: { minDeltaBeta: 0.05, maxQ: 0.05 } as any
		}
	}
	const vocabApi: any = {
		vocab: { genome: 'g', dslabel: `d${Math.random()}` },
		termdbConfig: { queries: { isoformExpressionCount: {}, dnaMethylation: { regionAnalysis: 'cpg' } } },
		create: () => vocabApi
	}
	let appState: any
	const dispatched: any[] = []
	const app: any = {
		vocabApi,
		opts: { genome: {} },
		getState: () => appState,
		isAbortError: () => false,
		deregister: () => undefined,
		dispatch: (action: any) => void dispatched.push(action.config)
	}
	const server = { response: response as any, requested: 0, bodies: [] as string[] }
	const originalFetch = window.fetch
	window.fetch = async (input: any, init?: any) => {
		const url = typeof input == 'string' ? input : input.url
		if (!url.includes('methylationStarburst')) return originalFetch(input, init)
		server.requested++
		server.bodies.push(
			init?.body || (input instanceof Request && (await input.clone().text())) || decodeURIComponent(url)
		)
		return new Response(JSON.stringify(server.response), { headers: { 'Content-Type': 'application/json' } })
	}
	const api = await componentInit({
		app,
		id: config.id,
		...(isPanel ? { panel, link: {}, getRun: () => undefined } : { holder })
	})
	let sequenceId = 0
	return {
		server,
		config,
		panel,
		dispatched,
		get: (name: string) => holder.select(`[data-testid="sjpp-methylationStarburst-${name}"]`),
		/** as rx does by an action */
		update: (settings: any = {}) => {
			Object.assign(config.settings.methylationStarburst, settings)
			appState = { plots: [structuredClone(config)], termfilter: {} }
			return api.update({ action: { type: 'plot_edit', id: config.id, sequenceId: ++sequenceId }, appState })
		},
		end: (t: any) => {
			window.fetch = originalFetch
			if (!t._ok) return
			api.destroy?.()
			panel.destroy()
			holder.remove()
		}
	}
}

tape('\n', test => {
	test.comment('-***- plots/methylationStarburst/MethylationStarburst -***-')
	test.end()
})

tape('panel: start and cutoffs', async t => {
	const p = await getPlot()
	await p.update()
	t.notOk(p.panel.root.property('hidden'), 'should show the panel without a run of the volcano')
	t.deepEqual([p.get('start').size(), p.server.requested], [1, 0], 'should have a button, and request nothing')
	p.get('start').select('button').node().click()
	t.deepEqual(p.dispatched, [{ settings: { methylationStarburst: { open: true } } }], 'should start by a click')

	await p.update({ open: true })
	t.deepEqual([p.get('start').size(), p.get('figure').size()], [0, 1], 'should draw the comparison once started')
	t.ok(p.panel.root.text().includes('3 transcripts'), 'should count the transcripts in the caption')
	await p.update({ minDeltaBeta: 0.25 })
	t.equal(p.server.requested, 1, 'should not request it again for another cutoff')
	p.end(t)
	t.end()
})

tape('panel: a failed comparison', async t => {
	const p = await getPlot()
	p.server.response = { error: 'no memory now' }
	await p.update({ open: true })
	t.ok(p.get('error').text().includes('no memory now'), 'should show the error in the panel')
	p.server.response = response
	p.get('error').select('button').node().click()
	await new Promise(resolve => setTimeout(resolve, 200))
	t.deepEqual([p.get('error').size(), p.get('figure').size()], [0, 1], 'should draw the comparison after another try')
	p.end(t)
	t.end()
})

tape('confounding factors of the volcano', async t => {
	const factors = [{ term: { id: 'age' } }]
	const queries = { isoformExpressionCount: {}, dnaMethylation: { scanCovariates: true } }
	const getFactors = async (config: any, scanCovariates = true) => {
		const holder: any = select(document.body).append('div')
		const dnaMethylation = { ...queries.dnaMethylation, scanCovariates }
		const plot = {
			id: 'factors',
			tw: { q: { groups: [] }, term: {} },
			settings: { volcano: { elementType: 'dmr_scan' } },
			...config
		}
		const interactions: any = new VolcanoInteractions(
			{
				vocabApi: { termdbConfig: { queries: { ...queries, dnaMethylation } } },
				getState: () => ({ plots: [plot] }),
				dispatch: (action: any) => (launched = action.config)
			} as any,
			'factors',
			{ holder } as any
		)
		let launched: any
		interactions.launchStarburst()
		holder.remove()
		return launched.matchConfounders
	}
	t.deepEqual(await getFactors({ confounderTws: factors }), factors, 'should be given to the plot of its own')
	t.equal(await getFactors({ confounderTws: factors }, false), undefined, 'not those that the scan does not take')
	t.equal(await getFactors({ confounderTws: [] }), undefined, 'none without one')

	const p = await getPlot()
	p.config.confounderTws = factors
	await p.update({ open: true })
	t.ok(p.server.bodies[0].includes('"matchConfounders":[{"term":{"id":"age"}}]'), 'should be sent by the panel')
	p.end(t)
	const own = await getPlot({ isPanel: false })
	own.config.matchConfounders = factors
	await own.update()
	t.ok(own.server.bodies[0].includes('"matchConfounders":[{"term":{"id":"age"}}]'), 'and by the plot of its own')
	own.end(t)
	t.end()
})
