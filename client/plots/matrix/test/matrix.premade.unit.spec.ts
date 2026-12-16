import tape from 'tape'
import { getPremadeMatrixConfig, getPremadeMatrixConfigByName } from '../matrix.premade.ts'
import type { PremadeMatrixPlot } from '#types'

/*
Tests:
	getPremadeMatrixConfig(): a plot from a file
	getPremadeMatrixConfig(): a plot of the top mutated genes
	getPremadeMatrixConfig(): throws when the config cannot be made
	getPremadeMatrixConfigByName()
*/

/*************************
 reusable helper functions
**************************/

const filePlot: PremadeMatrixPlot = { kind: 'file', name: 'from file' }
const topPlot: PremadeMatrixPlot = { kind: 'topMutatedGenes', name: 'top', maxGenes: 3, geneFilter: 'CGC' }

/* a vocab api that records its requests. A method that a test does not give a response for throws, so that a
request of the wrong kind fails the test. */
function getVocabApi(responses: { file?: any; genes?: any } = {}) {
	const requests: any[] = []
	const vocabApi = {
		termdbConfig: { matrixplots: [filePlot, topPlot] },
		async getMatrixByName(name: string) {
			requests.push({ method: 'getMatrixByName', name })
			if (!('file' in responses)) throw 'unexpected request of a config file'
			return responses.file
		},
		async getTopMutatedGenes(arg: any) {
			requests.push({ method: 'getTopMutatedGenes', arg: { ...arg } })
			if (!('genes' in responses)) throw 'unexpected request of the top mutated genes'
			// as the vocab api adds the dataset and the filters of the app to the argument
			arg.genome = 'hg38'
			return responses.genes
		}
	}
	return { vocabApi, requests }
}

async function getError(promise: Promise<any>) {
	try {
		await promise
	} catch (e: any) {
		return String(e)
	}
	return ''
}

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- plots/matrix/matrix.premade -***-')
	test.end()
})

tape('getPremadeMatrixConfig(): a plot from a file', async test => {
	const file = { chartType: 'matrix', termgroups: [{ name: 'g', lst: [] }] }
	const { vocabApi, requests } = getVocabApi({ file })
	const config = await getPremadeMatrixConfig(filePlot, vocabApi)
	test.deepEqual(requests, [{ method: 'getMatrixByName', name: filePlot.name }], 'should request the config by name')
	test.deepEqual(
		config,
		{ ...file, settings: { matrix: {} } },
		'should give the config of the file, with settings.matrix{}'
	)

	const settings = { matrix: { rowh: 20 }, legend: {} }
	const withSettings = await getPremadeMatrixConfig(filePlot, getVocabApi({ file: { ...file, settings } }).vocabApi)
	test.deepEqual(withSettings.settings, settings, 'should keep the settings of the file')
	test.end()
})

tape('getPremadeMatrixConfig(): a plot of the top mutated genes', async test => {
	const genes = { genes: [{ gene: 'AAA', mutationStat: [] }, { gene: 'BBB' }] }
	const { vocabApi, requests } = getVocabApi({ genes })
	const config = await getPremadeMatrixConfig(topPlot, vocabApi)
	test.deepEqual(
		requests,
		[{ method: 'getTopMutatedGenes', arg: { maxGenes: 3, geneFilter: 'CGC' } }],
		'should request the genes with the arguments of the plot'
	)
	test.deepEqual(
		config,
		{
			chartType: 'matrix',
			termgroups: [
				{
					name: '',
					lst: [
						{ term: { gene: 'AAA', name: 'AAA', type: 'geneVariant' } },
						{ term: { gene: 'BBB', name: 'BBB', type: 'geneVariant' } }
					],
					topMutatedGenes: { maxGenes: 3, geneFilter: 'CGC' }
				}
			],
			settings: { matrix: {} }
		},
		'should give a matrix config with one group of the genes, in the order of the response, that has the arguments of the request'
	)

	const noFilter = getVocabApi({ genes })
	const noFilterConfig = await getPremadeMatrixConfig(
		{ kind: 'topMutatedGenes', name: 'top', maxGenes: 5 },
		noFilter.vocabApi
	)
	test.deepEqual(
		noFilterConfig.termgroups[0].topMutatedGenes,
		{ maxGenes: 5 },
		'should give the group the arguments of a request without a geneFilter'
	)
	test.deepEqual(
		noFilter.requests,
		[{ method: 'getTopMutatedGenes', arg: { maxGenes: 5 } }],
		'should not send a geneFilter that the plot does not have'
	)
	test.end()
})

tape('getPremadeMatrixConfig(): throws when the config cannot be made', async test => {
	const cases: { plot: PremadeMatrixPlot; responses: any; expected: RegExp; message: string }[] = [
		{ plot: filePlot, responses: { file: undefined }, expected: /getMatrixByName/, message: 'no config' },
		{ plot: filePlot, responses: { file: { error: 'file error' } }, expected: /file error/, message: 'a file error' },
		{ plot: topPlot, responses: { genes: undefined }, expected: /no response/, message: 'no response for the genes' },
		{
			plot: topPlot,
			responses: { genes: { error: 'genes error' } },
			expected: /genes error/,
			message: 'a genes error'
		},
		{ plot: topPlot, responses: { genes: {} }, expected: /genes\[\] missing/, message: 'a response without genes[]' },
		{ plot: topPlot, responses: { genes: { genes: [] } }, expected: /No mutated gene/, message: 'an empty genes[]' }
	]
	for (const c of cases) {
		const error = await getError(getPremadeMatrixConfig(c.plot, getVocabApi(c.responses).vocabApi))
		test.match(error, c.expected, `should throw on ${c.message}`)
	}
	test.end()
})

tape('getPremadeMatrixConfigByName()', async test => {
	const { vocabApi, requests } = getVocabApi({ genes: { genes: [{ gene: 'AAA' }] } })
	const config = await getPremadeMatrixConfigByName(topPlot.name, vocabApi)
	test.equal(requests[0]?.method, 'getTopMutatedGenes', 'should make the request of the kind of the named plot')
	test.equal(config.termgroups[0].lst.length, 1, 'should give the config of the named plot')

	const unknown = getVocabApi()
	test.match(
		await getError(getPremadeMatrixConfigByName('not a plot', unknown.vocabApi)),
		/invalid name/,
		'should throw on a name that is not of a premade plot of the dataset'
	)
	test.deepEqual(unknown.requests, [], 'should make no request for such a name')
	test.match(
		await getError(getPremadeMatrixConfigByName('x', { ...unknown.vocabApi, termdbConfig: {} })),
		/invalid name/,
		'should throw on a dataset without premade plots'
	)
	test.end()
})
