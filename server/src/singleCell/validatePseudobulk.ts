import type { SampleMapping } from '#types'
import { termType2label, setQuerySampleTypes } from '#shared/terms.js'
import { PSEUDOBULK } from '#types'
import { plotColor } from '#shared/common.js'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { file_is_readable } from '#src/utils.js'
import { run_python } from '@sjcrh/proteinpaint-python'
import { getH5samples } from '../utils/h5samples.ts'
import { mayLimitSamples, normalizeSampleId } from '#src/mds3.filter.js'
import { mayMapNonDictionaryData, id2sampleRef } from '#src/termdb.matrix.ts'
import { validString } from '#src/routes/common.js'

/**
 * 1. Validate the structure of the pseudobulk object in the dataset.
 *
 * 2. Convert the pseudobulk terms into term objects and add them to
 * ds.queries.singleCell.terms for use in termdbConfig.termType2terms.pseudobulk.
 *
 * 3. Adds ds.queries.singleCell.pseudobulk.get()
 *
 */

export async function validatePseudobulk(ds: any) {
	const pseudobulk = ds.queries.singleCell.pseudobulk
	//Ensure that the pseudobulk object exists and is properly structured.
	if (typeof pseudobulk != 'object') throw new Error('singleCell.pseudobulk is not object')
	const allSamples = new Set<number>()
	for (const assayKey of Object.keys(pseudobulk)) {
		try {
			termType2label(assayKey)
		} catch (_) {
			throw new Error('unknown pseudobulk[assay]: ' + assayKey)
		}

		if (typeof pseudobulk[assayKey] != 'object') throw new Error(`singleCell.pseudobulk.${assayKey} is not object`)

		/**
		 * each member makes a term
		 * In termdb.config, these terms are added to termdbConfig.termType2terms.Pseudobulk
		 * for access on the client. */
		if (!ds.queries.singleCell.terms) ds.queries.singleCell.terms = []

		for (const memberId of Object.keys(pseudobulk[assayKey])) {
			// a member corresponds to a cell type (or lineage) with categories
			const member = pseudobulk[assayKey][memberId]
			/** The methods available for this member; used as quick check in getter */
			member.enabledMethods = new Set()
			validString(member.folder, 'member.folder must be a non-empty string')
			validString(member.meanExt, 'member.meanExt must be a non-empty string')
			if (member.totalExt !== undefined) validString(member.totalExt, 'member.totalExt must be a non-empty string')
			if (member.percentExt !== undefined)
				validString(member.percentExt, 'member.percentExt must be a non-empty string')
			if (typeof member.categories != 'object') throw 'member.categories{} not object'
			if (!Object.keys(member.categories).length) throw 'no keys in member.categories{}'

			for (const category in member.categories) {
				const co = member.categories[category] // category object
				const categorySamples = new Set<number>() // of the files of all methods
				// push a term
				ds.queries.singleCell.terms.push({
					name: co.label || category,
					id: category,
					type: PSEUDOBULK,
					assay: assayKey,
					memberId: memberId,
					color: co.color || plotColor,
					isleaf: true,
					bins: {
						default: {
							type: 'custom-bin',
							lst: [],
							isDummyPreset: true
						},
						less: {
							type: 'custom-bin',
							lst: [],
							isDummyPreset: true
						}
					}
				})

				const validateMethodFile = async method => {
					co[`${method}Samples`] = [] as any[]
					const methodFile = path.join(serverconfig.tpmasterdir, member.folder, category + member[`${method}Ext`])
					co[`${method}File`] = methodFile
					await file_is_readable(co[`${method}File`])
					const samples = await getH5samples(methodFile)
					if (!Array.isArray(samples)) throw new Error(`${method}File samples not array`)
					if (!samples.length) throw new Error(`${method}File HDF5 file has no samples, please check file.`)
					for (const sn of samples) {
						const si = ds.cohort.termdb.q.sampleName2id(sn)
						if (si === undefined) {
							// samples in hdf5 file must be in sync with db
							throw `unknown sample ${sn} from HDF5 ${methodFile}`
						}
						co[`${method}Samples`].push(si)
						categorySamples.add(si)
						allSamples.add(si)
					}
					// sample names (not ids); used by the termdb/DE route as its allSampleSet
					co[`${method}Sampleset`] = new Set(samples)
					member.enabledMethods.add(method)
					console.log(
						`${ds.label} pseudobulk ${assayKey} ${memberId} ${category} ${method.toUpperCase()} HDF5 samples:`,
						co[`${method}Samples`].length
					)
				}
				/** Always validate "mean value" h5 file
				 * If validated, category object will have .meanSamples[], .meanSampleset, and .meanFile:str properties populated */
				await validateMethodFile('mean')
				/** NOTE: Validing total and percent file as optional for now.
				 * Will decided later if either is required. */
				if (member.totalExt !== undefined) {
					/** If validated, category object will have .totalSamples[], .totalSampleset, and totalFile:str properties populated */
					await validateMethodFile('total')
				}
				if (member.percentExt !== undefined) {
					/** If validated, category object will have .percentSamples[], .percentSampleset, and percentFile:str properties populated */
					await validateMethodFile('percent')
				}
				// the sample types of a term of this category, which may be fewer than those of all categories
				setQuerySampleTypes(co, categorySamples, ds)
			}
		}
	}
	// the sample types of all categories, for the client's sample type selector
	setQuerySampleTypes(pseudobulk, allSamples, ds)

	/** Get pseudobulk data for the specified terms and genes, using the specified aggregation method.
	 * @param param
	 *  - terms: Pseudobulk terms. May or maynot include the gene names.
	 * 	- dataTypeDetails: {
	 * 		- genes Optional. An array of gene names to include in the pseudobulk aggregation.
	 * 		- method: Optional. The aggregation method to use (e.g., 'mean', 'total', 'percent').
	 * }
	 *  - filter: Optional.
	 * 	- filter0: Optional. An additional filter parameter.
	 *  - sampleMapping: Optional. See mayLimitSamples
	 *  - sampleTypes: Optional. See mayLimitSamples
	 * @returns An object containing term-to-sample values, and mappings by term ID and by sample ID.
	 * When dataTypeDetails.genes is supplied, each gene is used as the term ID in term2sample2value.
	 */
	pseudobulk.get = async (param: {
		terms: any[]
		dataTypeDetails?: { genes?: string[]; method?: string }
		filter?: any
		filter0?: any
		sampleMapping?: SampleMapping
		sampleTypes?: any
	}) => {
		//Set default to mean for most requests
		const method = param?.dataTypeDetails?.method || 'mean'

		if (!Array.isArray(param.terms)) throw new Error('.terms[] not array')
		// all terms needs to be by the same HDF5 file! TODO validate and reject otherwise
		const _t = param.terms[0]?.term
		if (!_t) throw new Error('param.terms[0].term missing')
		const member = pseudobulk[_t.assay]?.[_t.memberId]
		// a member has enabledMethods: pseudobulk.sampleTypes[] and pseudobulk.get() are not assays
		if (!member?.enabledMethods) throw new Error('Invalid member.')
		if (!member.enabledMethods.has(method)) throw new Error(`Invalid method for ${_t.assay}.${_t.memberId}.`)
		const thisCategory = member?.categories?.[_t.category]
		if (!thisCategory)
			throw new Error(`pseudobulk[${_t.assay}]?.[${_t.memberId}]?.categories?.[${_t.category}] missing`)

		const bySampleId = Object.create(null)

		// Initialize data structure
		const term2sample2value = new Map()
		const byTermId = {}

		// First, collect all gene names
		const geneNames: string[] = []
		if (param.dataTypeDetails?.genes) {
			/** This allows for non-terms or entities to be used in this getter */
			geneNames.push(...param.dataTypeDetails.genes)
		} else {
			for (const tw of param.terms) {
				if (tw.term.gene) {
					geneNames.push(tw.term.gene)
				}
			}
		}

		if (geneNames.length === 0) {
			console.log('No genes to query')
			return { term2sample2value, byTermId }
		}

		const result = JSON.parse(
			await run_python('readHDF5.py', JSON.stringify({ hdf5_file: thisCategory[`${method}File`], query: geneNames }))
		)

		const genesData = result.query_output || {}
		if (!genesData) throw 'No expression data returned from HDF5 query'
		const hasGenesArg = Array.isArray(param.dataTypeDetails?.genes)
		const requestedGenes = hasGenesArg
			? geneNames.map(gene => ({ gene, id: gene, tw: param.terms[0] }))
			: param.terms.filter(tw => tw.term.gene).map(tw => ({ gene: tw.term.gene, id: tw.$id, tw }))
		const limitSamples = await mayLimitSamples(param, null, ds)
		for (const { gene, id, tw } of requestedGenes) {
			// Get this gene's data from the batch response
			const geneResult = genesData[gene]
			if (!geneResult) {
				console.warn(`No data found for gene ${gene} in the response`)
				continue
			}

			// Extract just the samples data
			const samplesData = geneResult.samples || {}
			// Convert the gene data to the expected format
			// null-prototype: sampleId is dataset content and the values are numbers, so a
			// sampleId of '__proto__' would otherwise be a silent no-op (assigning a primitive to
			// '__proto__' via bracket notation creates no own property), dropping that sample's data
			const s2v = Object.create(null)

			for (const sampleName in samplesData) {
				const sampleId = ds.cohort.termdb.q.sampleName2id(sampleName)
				if (!sampleId) continue
				if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sampleId))) continue
				if (!Number.isFinite(samplesData[sampleName])) continue // skip non-numeric values
				s2v[sampleId] = samplesData[sampleName]
			}

			const mappedValues = await mayMapNonDictionaryData(tw, { ...param, ds }, s2v)
			const filteredValues = Object.create(null)
			for (const [sid, value] of Object.entries(mappedValues)) {
				const sampleId = normalizeSampleId(sid)
				if (limitSamples && !limitSamples.has(sampleId)) continue
				filteredValues[sid] = value
				const ref = id2sampleRef(sid, ds)
				if (ref) bySampleId[sid] = ref
			}
			if (Object.keys(filteredValues).length) term2sample2value.set(id, filteredValues)
		}
		return { term2sample2value, byTermId, bySampleId }
	}
}
