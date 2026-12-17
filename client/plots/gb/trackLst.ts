import { asDsTracks } from '../../src/block.tk.dsfile.ts'

export function sanitizeTrackLstConfig(config) {
	if (!config.trackLst?.facets) return
	for (const facet of config.trackLst.facets) delete facet.tracks
}

/** the tracks of each facet of the track table (termdb/facet), as the server chooses them: of the samples that pass
 * `filter` (a patient's are of its samples) and are of `sampleTypes`. With `twLst`, also the annotations of those
 * samples. Shared by the genome browser and the sample view face of its tracks, so that both list the same tracks */
export async function fetchFacetData(
	vocabApi: any,
	facets: { name: string }[],
	opts: { filter?: any; sampleTypes?: number[]; twLst?: any[] } = {}
): Promise<any[]> {
	const headers = await vocabApi.mayGetAuthHeaders('termdb')
	return await Promise.all(
		facets.map(async facet => {
			const body: any = {
				genome: vocabApi.vocab.genome,
				dslabel: vocabApi.vocab.dslabel,
				facetname: facet.name,
				twLst: opts.twLst
			}
			if (opts.filter?.lst?.length) body.filter = opts.filter
			if (opts.sampleTypes) body.sampleTypes = opts.sampleTypes
			const data = await vocabApi.dofetch3('termdb/facet', { headers, body }, vocabApi.opts.fetchOpts)
			if (data.error) throw data.error
			return {
				...facet,
				// a track of the table is made from the files of the dataset
				tracks: asDsTracks(data.tracks || [], vocabApi.vocab.dslabel),
				samples: data.samples
			}
		})
	)
}
