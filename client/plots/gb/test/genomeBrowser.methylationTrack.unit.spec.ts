import tape from 'tape'
import { Interactions } from '../interactions/Interactions.ts'

/**
 * Tests
 *  - onGeneSearch(): the methylation track is not turned on, and a track that is on takes the searched gene
 */

/**************
 helper functions
***************/

/** an app of one genome browser plot, on a dataset with CpG-level methylation; records the dispatched actions */
function getApp(plotConfig: any) {
	const actions: any[] = []
	const app: any = {
		vocabApi: { termdbConfig: { queries: { dnaMethylation: { regionAnalysis: 'cpg' }, geneExpression: {} } } },
		getState: () => ({ plots: [{ id: 'gb1', ...plotConfig }] }),
		dispatch: (action: any) => actions.push(action)
	}
	return { app, actions }
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/genomeBrowser methylation track -***-')
	test.end()
})

tape('onGeneSearch(): methylation track', function (test) {
	const result = { geneSymbol: 'TP53' }
	const a = getApp({})
	new Interactions(a.app, {}, 'gb1').onGeneSearch(result, false)
	test.equal(a.actions[0].config.tracks, undefined, 'Should not turn on the methylation track that is off.')

	const groupTw = { q: { groups: [] } }
	const other = { type: 'bigwig', name: 'x' }
	const b = getApp({ tracks: [other, { type: 'dnameth', name: 'Methylation', gene: 'KRAS', groupTw }] })
	new Interactions(b.app, {}, 'gb1').onGeneSearch(result, false)
	test.deepEqual(
		b.actions[0].config.tracks,
		[other, { type: 'dnameth', name: 'Methylation', gene: 'TP53', groupTw }],
		'Should give the searched gene to the methylation track that is on, and keep its settings and the other tracks.'
	)
	test.end()
})
