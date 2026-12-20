import { dofetch3 } from '#common/dofetch'
import { dt2label, dtcnv } from '#shared/common.js'

/*
make a disco plot for the "singleSampleMutation" directive, as well as the subsequent block-launching from clicking the image
this function is not made as a vocab api method as it has a lot of dom and interactivity things

termdbConfig = {}
	.queries{}
		.singleSampleMutation{ sample_id_key, discoPlot, sampleTrack }

dslabel=str
	as on vocab.dslabel

sample={}
	must have value for key of singleSampleMutation.sample_id_key

holder

genomeObj={}
	client side genome obj

_overrides={}
	optional override parameters to pass to disco
*/
export default async function (termdbConfig, dslabel, sample, holder, genomeObj, _overrides = {}, showError = true) {
	const loadingDiv = holder.append('div').style('margin', '20px').text('Loading...')

	try {
		const data = await getSingleSampleMutation(termdbConfig, dslabel, sample, genomeObj)
		await renderDisco(termdbConfig, dslabel, sample, data, holder, genomeObj, _overrides)
		loadingDiv.remove()
		return true
	} catch (e) {
		if (showError) loadingDiv.text('Error: ' + (e.message || e))
		else loadingDiv.remove()
		return false
	}
}

/** the mutation data of a sample, as drawn by renderDisco(); throws when the sample has none or on error */
export async function getSingleSampleMutation(termdbConfig, dslabel, sample, genomeObj) {
	const data = await fetchSingleSampleMutation(termdbConfig, dslabel, sample, genomeObj)
	if (data.error) throw data.error
	if (!Array.isArray(data.mlst)) throw 'data.mlst is not array'
	return data
}

/** the termdb/singleSampleMutation response of a sample, which is an error ({error, assayDts?}) for a sample
without mutation data: for a caller that tells such a sample from another error by assayDts */
export async function fetchSingleSampleMutation(termdbConfig, dslabel, sample, genomeObj) {
	// must do this check to make sure this ds supports disco
	if (typeof termdbConfig?.queries?.singleSampleMutation != 'object')
		throw 'termdbConfig.queries.singleSampleMutation{} not object'
	// TODO can delete following checks if written as ts
	if (typeof sample != 'object') throw 'sample{} not object'
	if (typeof genomeObj != 'object') throw 'genomeObj{} not object'

	// request data
	const body = {
		genome: genomeObj.name,
		dslabel,
		sample: sample[termdbConfig.queries.singleSampleMutation.sample_id_key]
	}
	return await dofetch3('termdb/singleSampleMutation', { body })
}

/** draws a disco plot into holder from the data of getSingleSampleMutation(), which is not modified, so the
same data can be drawn again; resolves to the disco app */
export async function renderDisco(termdbConfig, dslabel, sample, _data, holder, genomeObj, _overrides = {}) {
	const data = structuredClone(_data)

	if (data.dt2total?.length) {
		// array element: {dt:int, total:int}
		// may pass this to disco argument to display it in legend
		for (const o of data.dt2total) {
			holder
				.append('div')
				.attr('data-testid', 'sjpp-disco-maxReached-' + dt2label[o.dt])
				.style('margin', '20px 20px 0px 40px')
				.text(`(Displaying ${data.mlst.filter(i => i.dt == o.dt).length} out of total ${o.total} ${dt2label[o.dt]})`)
		}
	}

	const mlst = data.mlst

	for (const i of mlst) i.position = i.pos

	const disco_arg = {
		sampleName: sample[termdbConfig.queries.singleSampleMutation.sample_id_key],
		data: mlst,
		genome: genomeObj
	}

	const eventImages = termdbConfig.queries.svfusion?.eventImages
	if (eventImages) disco_arg.eventImages = { label: eventImages.label }

	if (data.alternativeDataByDt) {
		disco_arg.alternativeDataByDt = data.alternativeDataByDt
	}

	// the mutation track of the dataset can be of this sample, e.g. at a breakend of a clicked sv/fusion
	if (termdbConfig.queries.singleSampleMutation.sampleTrack) disco_arg.sampleTrack = true

	if (termdbConfig.queries.singleSampleMutation.discoPlot?.skipChrM) {
		// quick fix: exclude chrM from list of chromosomes
		// assume the name of "chrM" but not chrMT. do case insensitive match
		disco_arg.chromosomes = {}
		for (const k in genomeObj.majorchr) {
			if (k.toLowerCase() == 'chrm') continue
			disco_arg.chromosomes[k] = genomeObj.majorchr[k]
		}
	}

	const opts = {
		holder: holder,

		state: {
			genome: genomeObj.name,
			dslabel: dslabel,
			args: disco_arg,

			plots: [
				{
					chartType: 'Disco',
					subfolder: 'disco',
					extension: 'ts',
					overrides: computeOverrides(_overrides, termdbConfig, genomeObj, sample)
				}
			]
		}
	}
	const plot = await import('#plots/plot.app.js')
	return await plot.appInit(opts)
}

function computeOverrides(o, termdbConfig, genomeObj, sample) {
	// parameter is duplicated into a new object; this script computes new attributes and add to the new obj
	const overrides = structuredClone(o)
	if (!overrides.Disco) overrides.Disco = {}

	if (genomeObj.geneset) {
		// genome is equipped with geneset. hardcode the logic that such genesets can be used to filter mutations on disco
		overrides.Disco.showPrioritizeGeneLabelsByGeneSets = true
		// only apply this property when geneset is present
		overrides.Disco.prioritizeGeneLabelsByGeneSets =
			termdbConfig.queries.singleSampleMutation.discoPlot?.prioritizeGeneLabelsByGeneSets
	}

	if (!overrides.downloadImgName) {
		overrides.downloadImgName = sample[termdbConfig.queries.singleSampleMutation.sample_id_key] + ' Disco'
	}
	return overrides
}
