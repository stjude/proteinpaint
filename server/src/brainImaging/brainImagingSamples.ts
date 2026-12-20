import fs from 'fs'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import type { BrainSample, BrainImagingSamplesRequest, BrainImagingSamplesResponse } from '#types'
import { getData } from '#src/termdb.matrix.js'
import { filterSampleNamesByAccess } from '#src/termdb.sql.js'

export function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		try {
			const query: BrainImagingSamplesRequest = req.query

			const g = genomes[query.genome]
			if (!g) throw 'invalid genome name'
			const ds = g.datasets[query.dslabel]
			if (!ds) throw 'invalid dataset name'

			const samples = await getBrainImageSamples(query, genomes)
			res.send({ samples } satisfies BrainImagingSamplesResponse)
		} catch (e: any) {
			console.log(e)
			/* send the error as plain text, NOT a json object: dofetch3 caches json
			response bodies for the page lifetime, so a transient failure would be
			replayed forever; string responses are not kept in that cache. clients
			treat a string response from this route as the error message */
			res.status(404).send(typeof e == 'string' ? e : 'Cannot get brain imaging samples')
		}
	}
}

/** the names of the samples with an image on a reference, one .nii file each, before any access check */
export async function getImagingSampleNames(ref: { samples: string }): Promise<string[]> {
	const dirPath = path.join(serverconfig.tpmasterdir, ref.samples)
	// one async readdir instead of a sync stat per file: this is on a hot path (matrix click menus, sample
	// view renders)
	const files = (await fs.promises.readdir(dirPath, { withFileTypes: true }))
		.filter(f => f.isFile() && f.name.endsWith('.nii'))
		.map(f => f.name)
	return files.map(name => name.split('.nii')[0])
}

/** term values of imaging samples from getData(), keyed by sample id.
an image belongs to a sample that may be the child of the sample a term annotates, e.g. a
patient-level term on primary-sample images. the parent values are mapped onto the sample types
of the images: without that, getData() infers the mapping from the terms alone, and a request with
only patient-level terms returns rows keyed by patient id, which match none of the images */
export async function getImagingSampleData(
	query: { __protected__?: any },
	ds: any,
	terms: any[],
	sampleNames: string[]
): Promise<any> {
	const q: any = { terms, __protected__: query.__protected__ }
	if (ds.cohort?.termdb?.hasSampleAncestry) {
		const sampleTypes = new Set<number>()
		for (const name of sampleNames) {
			const type = ds.sampleId2Type?.get(ds.cohort.termdb.q.sampleName2id(name))
			if (Number.isInteger(type)) sampleTypes.add(type)
		}
		if (sampleTypes.size) {
			q.sampleMapping = 'parentToChildren'
			q.sampleTypes = [...sampleTypes]
		}
	}
	const data = await getData(q, ds)
	if (data.error) throw data.error
	return data
}

async function getBrainImageSamples(query: BrainImagingSamplesRequest, genomes: any): Promise<BrainSample[]> {
	const ds = genomes[query.genome].datasets[query.dslabel]
	const q = ds.queries.NIdata
	if (q.checkDataAccess) {
		// dataset-level access rule (e.g. sign-in required)
		if (!q.checkDataAccess(query)) throw 'no access'
	}
	// else: no ds-supplied checker; the route has asked for the login of the dataset, see tpFiles/dsQueryRoute.ts
	const ref = q.references[query.refKey]
	if (!ref) throw 'invalid refKey'
	if (ref.referenceFile && ref.samples) {
		let sampleNames = await getImagingSampleNames(ref)

		// restrict to imaging samples passing the termdb filter and access control
		sampleNames = await filterSampleNamesByAccess(query, ds, sampleNames)

		// callers that only need availability (e.g. sample view, matrix click menu)
		// can skip the annotation query below
		if (query.samplesOnly) return sampleNames.map(name => ({ sample: name }))

		if (ref.sampleColumns) {
			// Build term wrappers for getData
			const terms = ref.sampleColumns.map(term => {
				const termjson = ds.cohort.termdb.q.termjsonByOneid(term.termid)
				return {
					$id: term.termid,
					term: termjson,
					q: termjson?.type == 'float' || termjson?.type == 'integer' ? { mode: 'continuous' } : {}
				}
			})

			// Get data for all terms at once
			const data = await getImagingSampleData(query, ds, terms, sampleNames)

			const samples = {}
			for (const s of sampleNames) {
				const annoForOneS = { sample: s }
				const sid = ds.cohort.termdb.q.sampleName2id(s)

				// Extract values from getData result
				const sampleData = data.samples?.[sid]
				if (sampleData) {
					for (const term of ref.sampleColumns) {
						const v = sampleData[term.termid]
						if (!v) continue
						/* a sample with several values for one term (e.g. a membership
						multivalue term, one row per trial) comes back as {values:[{key,value},..]}
						instead of {key,value}; show all of them in the cell */
						if (v.values) annoForOneS[term.termid] = v.values.map(x => x.key).join(', ')
						else if (v.value !== undefined) annoForOneS[term.termid] = v.value
					}
				}
				samples[s] = annoForOneS
			}
			return Object.values(samples)
		}
		return sampleNames.map(name => ({ sample: name }))
	} else {
		throw 'no reference or sample files'
	}
}
