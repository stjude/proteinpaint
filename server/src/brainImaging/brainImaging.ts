import fs from 'fs'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import type { QualTW, BrainImagingRequest, BrainImagingResponse, FilesByCategory } from '#types'
import { filterSampleNamesByAccess, get_active_groupset } from '#src/termdb.sql.js'
import { getImagingSampleData } from './brainImagingSamples.ts'
import { isNumericTerm } from '#shared'
import { getColors } from '#shared'
import { run_python } from '@sjcrh/proteinpaint-python'

/*
given one or more samples, map the sample(s) to brain template and return the image
*/

export function init({ genomes }) {
	return async (req, res): Promise<void> => {
		try {
			const query: BrainImagingRequest = req.query

			const g = genomes[query.genome]
			if (!g) throw 'invalid genome name'
			const ds = g.datasets[query.dslabel]
			if (!ds) throw 'invalid dataset name'
			// must not test truthiness: slice index 0 (first slice) is valid
			let plane, index
			if (query.l != undefined) {
				plane = 'L'
				index = query.l
			} else if (query.f != undefined) {
				plane = 'F'
				index = query.f
			} //(query.t)
			else {
				plane = 'T'
				index = query.t
			}

			const [brainImage, legend] = await getBrainImage(query, genomes, plane, index)
			res.send({ brainImage, plane, legend } satisfies BrainImagingResponse)
		} catch (e: any) {
			console.log(e)
			/* send the error as plain text, NOT a json object: dofetch3 caches json
			response bodies for the page lifetime, so a transient failure would be
			replayed forever for this request body; string responses are not kept
			in that cache, keeping errors retryable. clients treat a string
			response from this route as the error message */
			res.status(404).send(typeof e == 'string' ? e : 'Sample brain image not found')
		}
	}
}

async function getBrainImage(query: BrainImagingRequest, genomes: any, plane: string, index: number): Promise<any> {
	const ds = genomes[query.genome].datasets[query.dslabel]
	const q = ds.queries.NIdata
	if (q.checkDataAccess) {
		// dataset-level access rule (e.g. sign-in required)
		if (!q.checkDataAccess(query)) throw 'no access'
	}
	// else: no ds-supplied checker, allow access
	const ref = q.references[query.refKey]
	if (!ref) throw 'invalid refKey'
	if (ref.referenceFile && ref.samples) {
		const refFile = path.join(serverconfig.tpmasterdir, ref.referenceFile)
		const dirPath = path.join(serverconfig.tpmasterdir, ref.samples)

		const terms: QualTW[] = []
		const divideByTW: QualTW | undefined = query.divideByTW
		const overlayTW: QualTW | undefined = query.overlayTW

		if (divideByTW) terms.push(divideByTW)
		if (overlayTW) terms.push(overlayTW)

		let selectedSampleNames = query.selectedSampleFileNames.map(s => s.split('.nii')[0])

		// sample view and matrix may request any sample, including ones without imaging data;
		// keep only samples that actually have an imaging file
		const existingFiles = new Set(await fs.promises.readdir(dirPath))
		selectedSampleNames = selectedSampleNames.filter(s => existingFiles.has(s + '.nii'))
		if (!selectedSampleNames.length) throw 'no brain imaging data for the requested sample(s)'

		// restrict rendered samples by the combined global+local filter and access control
		selectedSampleNames = await filterSampleNamesByAccess(query, ds, selectedSampleNames)
		// covers both a user filter excluding all selected samples and access control;
		// an explicit message beats rendering a bare template with no explanation
		if (!selectedSampleNames.length) throw 'no selected samples pass the current filter'

		const data = await getImagingSampleData(query, ds, terms, selectedSampleNames)

		/*
		divideByCat's structure, When no divideByTW given, one fake divideByTwCat 'default' will be used.
		when no overlayTW given, one fake overlayTwCat 'default' will be used.
			{
				divideByTwCat_1: {
					overlayTwCat_1: {
						samples: [*.nii, *.nii, ...]
						color: str
					},

					overlayTwCat_2: {
						samples: [*.nii, *.nii, ...]
						color: str
					},
					...
				},

				divideByTwCat_2: {
					overlayTwCat_1: {
						samples: [*.nii, *.nii, ...]
						color: str
					},

					overlayTwCat_2: {
						samples: [*.nii, *.nii, ...]
						color: str
					},
					...
				}
			}
		*/
		const divideByCat: { [key: string]: FilesByCategory } = {}
		const uniqueOverlayTwCats = new Set()
		for (const sampleName of selectedSampleNames) {
			const sampleId = ds.cohort.termdb.q.sampleName2id(sampleName)
			/* a sample without a value for the divide-by or the overlay term is not drawn, e.g. one
			that is not annotated for a dictionary term, or not assayed for a geneVariant term.
			sampleData is undefined for a sample with no value for any of the terms */
			const sampleData = data.samples[sampleId]
			const samplePath = path.join(dirPath, sampleName) + '.nii'
			// divide-by: a multi-member sample is rendered in each of its groups
			let divideCategories = ['default']
			let overlayCategory = 'default'
			// the category of the overlay value, to look up its color; none for a joined category
			let overlayCat: { key: string; label: string } | undefined
			if (divideByTW) {
				const value = sampleData?.[divideByTW.$id!]
				if (!value) continue
				divideCategories = getCategories(divideByTW, value).map(c => c.label)
			}
			if (overlayTW) {
				const value = sampleData?.[overlayTW.$id!]
				if (!value) continue
				const categories = getCategories(overlayTW, value)
				/* multivalue is not offered as overlay (see termdb.usecase.ts); a stale saved
				session may still carry one, then its memberships are joined into one category,
				which is colored from the palette below */
				overlayCategory = categories.map(c => c.label).join(', ')
				if (categories.length == 1) overlayCat = categories[0]
				uniqueOverlayTwCats.add(overlayCategory)
			}
			for (const divideCategory of divideCategories) {
				if (!divideByCat[divideCategory]) divideByCat[divideCategory] = {}

				if (!query.legendFilter?.includes(overlayCategory)) {
					if (!divideByCat[divideCategory][overlayCategory]) {
						divideByCat[divideCategory][overlayCategory] = {
							samples: [],
							color: overlayTW && overlayCat ? getCategoryColor(overlayTW, overlayCat, data) : undefined
						}
					}
					divideByCat[divideCategory][overlayCategory].samples.push(samplePath)
				}
			}
		}

		if (!Object.keys(divideByCat).length) throw 'no selected samples have data for the divide-by or overlay term'

		const k2c = getColors(uniqueOverlayTwCats.size)
		const lengths: number[] = []
		for (const dcategory in divideByCat) {
			for (const category in divideByCat[dcategory]) {
				const overlayCat = divideByCat[dcategory][category]
				const samples = overlayCat.samples
				lengths.push(samples.length)
				if (!overlayCat.color) overlayCat.color = category == 'default' ? 'red' : k2c(category)
			}
		}
		// Find the length of each array and determine the maximum length
		const maxLength = Math.max(...lengths)

		const brainImageDict = {}
		const legend = {}
		for (const dcategory in divideByCat) {
			let catNum = 0
			const filesByCat = divideByCat[dcategory]
			for (const category in filesByCat) {
				if (filesByCat[category].samples.length < 1) continue
				catNum += filesByCat[category].samples.length
				if (!legend[category]) legend[category] = { color: filesByCat[category].color, maxLength }
			}
			const arg = {
				refFile,
				plane,
				index,
				maxLength,
				filesByCat: JSON.stringify(filesByCat)
			}
			let url: string | undefined
			try {
				url = await run_python('plotBrainImaging.py', JSON.stringify(arg))
			} catch (error) {
				const errmsg = 'Error running Python script:' + error
				throw new Error(errmsg)
			}
			brainImageDict[dcategory] = { url, catNum }
		}

		if (query.legendFilter) {
			for (const cat of query.legendFilter) {
				legend[cat] = {
					color: 'white',
					maxLength,
					crossedOut: true
				}
			}
		}
		return [brainImageDict, legend]
	} else {
		throw 'no reference or sample files'
	}
}

/* the category key(s) and label(s) of a sample's value for a divide-by or overlay term.
non-geneVariant terms may give several categories as {values:[{key,value},..]}.
a scalar value has its category in .key: the bin label of a numeric term, or the group of
a geneVariant term, whose .values[] lists the mutations of the sample rather than categories */
export function getCategories(tw: QualTW, value: any): { key: string; label: string }[] {
	// QualTW does not list geneVariant, but the divide-by or overlay term may be one
	const termType: string = tw.term.type
	const keys: string[] = termType != 'geneVariant' && value.values ? value.values.map(v => v.key) : [value.key]
	return keys.map(key => ({ key, label: String(tw.term.values?.[key]?.label || key) }))
}

/* the color of an overlay category, from the term values, the numeric bins, or the active
groupset (e.g. the groups of a geneVariant term). a color picked in the legend is saved in
term.values under the category label, which is the legend key, so the label is also looked up.
undefined lets the caller assign a palette color */
export function getCategoryColor(tw: QualTW, category: { key: string; label: string }, data: any): string | undefined {
	const color = tw.term.values?.[category.label]?.color || tw.term.values?.[category.key]?.color
	if (color) return color
	if (isNumericTerm(tw.term)) {
		return data.refs.byTermId[tw.$id!]?.bins?.find(b => b.label == category.label)?.color
	}
	return get_active_groupset(tw.term, tw.q)?.groups?.find(g => g.name == category.key)?.color
}
