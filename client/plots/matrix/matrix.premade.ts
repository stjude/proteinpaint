import { TermTypes, type PremadeMatrixPlot } from '#types'

/** The part of the vocab api that is used here */
type VocabApi = {
	termdbConfig: { matrixplots?: PremadeMatrixPlot[] }
	getMatrixByName: (name: string) => Promise<any>
	getTopMutatedGenes: (arg: { maxGenes: number; geneFilter?: string }) => Promise<any>
}

/** Gets the config to create a premade matrix plot of the dataset with, for an entry of termdbConfig.matrixplots[].
 * The config has settings.matrix{}, for a caller to set values in. Throws when the config cannot be made. */
export async function getPremadeMatrixConfig(plot: PremadeMatrixPlot, vocabApi: VocabApi) {
	if (plot.kind == 'topMutatedGenes') return await getTopMutatedGenesConfig(plot, vocabApi)
	return await getFileConfig(plot, vocabApi)
}

/** The same, for the name of a premade matrix plot of the dataset */
export async function getPremadeMatrixConfigByName(name: string, vocabApi: VocabApi) {
	const plot = vocabApi.termdbConfig.matrixplots?.find(p => p.name === name)
	if (!plot) throw 'invalid name of premade matrix plot'
	return await getPremadeMatrixConfig(plot, vocabApi)
}

// the config was read from a file by the server
async function getFileConfig(plot: Extract<PremadeMatrixPlot, { kind: 'file' }>, vocabApi: VocabApi) {
	const config = await vocabApi.getMatrixByName(plot.name)
	if (!config) throw 'error from getMatrixByName()'
	if (config.error) throw config.error
	if (!config.settings) config.settings = {}
	if (!config.settings.matrix) config.settings.matrix = {}
	return config
}

// one group of the top mutated genes of the current cohort: the vocab api adds the filters of the app to the request.
// the group keeps the arguments of the request, for the gene set menu of the group to open with them
async function getTopMutatedGenesConfig(
	plot: Extract<PremadeMatrixPlot, { kind: 'topMutatedGenes' }>,
	vocabApi: VocabApi
) {
	const arg: Parameters<VocabApi['getTopMutatedGenes']>[0] = { maxGenes: plot.maxGenes }
	if (plot.geneFilter) arg.geneFilter = plot.geneFilter
	// a copy, as the vocab api adds the dataset and the filters of the app to the argument
	const data = await vocabApi.getTopMutatedGenes({ ...arg })
	if (!data) throw 'no response to the request of the top mutated genes'
	if (data.error) throw data.error
	if (!Array.isArray(data.genes)) throw 'genes[] missing from the response of the top mutated genes'
	if (!data.genes.length) throw 'No mutated gene was found in the current cohort.'
	return {
		chartType: 'matrix',
		termgroups: [
			{
				name: '',
				lst: data.genes.map(g => ({ term: { gene: g.gene, name: g.gene, type: TermTypes.GENE_VARIANT } })),
				topMutatedGenes: arg
			}
		],
		settings: { matrix: {} }
	}
}
