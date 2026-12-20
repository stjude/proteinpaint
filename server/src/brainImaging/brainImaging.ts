import fs from 'fs'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import type { QualTW, BrainImagingRequest, BrainImagingResponse, FilesByCategory, NIdataLateralityCounts } from '#types'
import { filterSampleNamesByAccess, get_active_groupset } from '#src/termdb.sql.js'
import { getImagingSampleData } from './brainImagingSamples.ts'
import { isNumericTerm } from '#shared'
import { getColors } from '#shared'
import { run_python } from '@sjcrh/proteinpaint-python'
import { hsl, rgb } from 'd3-color'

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
	// else: no ds-supplied checker; the route has asked for the login of the dataset, see tpFiles/dsQueryRoute.ts
	const ref = q.references[query.refKey]
	if (!ref) throw 'invalid refKey'
	/* mirror mode, when the cutoff is given: the right-sided lateralized tumors are mirrored onto the left
	side, and the tumors that are not lateralized are left out unless includeNonLateralized is set */
	const mirrorCutoff = query.mirrorCutoff == undefined ? undefined : Number(query.mirrorCutoff)
	if (mirrorCutoff != undefined) {
		if (!ref.laterality?.bySample) throw 'the mirror option is not available for this template'
		if (!(mirrorCutoff > 50 && mirrorCutoff <= 100)) throw 'mirrorCutoff must be above 50, up to 100'
	}
	const tumorOpacity = getTumorOpacity(query.tumorOpacity)
	if (query.projection && !ref.projections) throw 'the projection option is not available for this template'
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
		when no overlayTW given, one fake overlayTwCat 'default' will be used, which has colors: str[] instead of
		color.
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
		/* mirror mode: per divide-by category, the number of samples that are not lateralized. they are
		left out, or with includeNonLateralized rendered as they are */
		const notLateralizedNum: { [key: string]: number } = {}
		/* the number of samples that mirror mode allows to be drawn, before the legend filter is applied: the
		lateralized ones, or all with includeNonLateralized. not counted outside mirror mode */
		let mirrorEligibleNum = 0
		const uniqueOverlayTwCats = new Set()
		for (const sampleName of selectedSampleNames) {
			const sampleId = ds.cohort.termdb.q.sampleName2id(sampleName)
			/* a sample without a value for the divide-by or the overlay term is not drawn, e.g. one
			that is not annotated for a dictionary term, or not assayed for a geneVariant term.
			sampleData is undefined for a sample with no value for any of the terms */
			const sampleData = data.samples[sampleId]
			const samplePath = path.join(dirPath, sampleName) + '.nii'
			// mirror mode: the side of a lateralized tumor
			let side: 'left' | 'right' | undefined
			if (mirrorCutoff != undefined) {
				const counts = ref.laterality.bySample.get(sampleName)
				if (!counts) throw `no laterality data for ${sampleName}`
				side = getLateralSide(counts, mirrorCutoff)
			}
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
			if (side || query.includeNonLateralized) mirrorEligibleNum++
			for (const divideCategory of divideCategories) {
				if (!divideByCat[divideCategory]) divideByCat[divideCategory] = {}

				if (!query.legendFilter?.includes(overlayCategory)) {
					if (mirrorCutoff != undefined && !side) {
						notLateralizedNum[divideCategory] = (notLateralizedNum[divideCategory] || 0) + 1
						if (!query.includeNonLateralized) continue
					}
					if (!divideByCat[divideCategory][overlayCategory]) {
						divideByCat[divideCategory][overlayCategory] = {
							samples: [],
							color: overlayTW && overlayCat ? getCategoryColor(overlayTW, overlayCat, data) : undefined
						}
					}
					const overlay = divideByCat[divideCategory][overlayCategory]
					overlay.samples.push(samplePath)
					if (side == 'right') (overlay.mirrored ||= []).push(samplePath)
				}
			}
		}

		if (!Object.keys(divideByCat).length) throw 'no selected samples have data for the divide-by or overlay term'

		const k2c = getColors(uniqueOverlayTwCats.size)
		for (const dcategory in divideByCat) {
			for (const category in divideByCat[dcategory]) {
				const overlayCat = divideByCat[dcategory][category]
				// not colored by a term: the one layer is drawn in the heat scale
				if (category == 'default') {
					overlayCat.colors = getHeatLayerColors(query.selectedSampleFileNames.length == 1, tumorOpacity)
					continue
				}
				if (!overlayCat.color) overlayCat.color = k2c(category)
				overlayCat.color = getLayerColor(overlayCat.color)
			}
		}
		/* only when no selected tumor is lateralized. when the lateralized tumors are all in categories that are
		hidden in the legend, no image is returned, and the legend is, so that the categories can be shown again */
		if (mirrorCutoff != undefined && !mirrorEligibleNum)
			throw `none of the selected tumors has at least ${mirrorCutoff}% of its voxels on one side`
		const percentScale = !!query.percentScale
		const largestGroupNum = setScaleMax(divideByCat, percentScale)

		const brainImageDict = {}
		const legend = {}
		for (const dcategory in divideByCat) {
			let catNum = 0
			let mirroredNum = 0
			const filesByCat = divideByCat[dcategory]
			for (const category in filesByCat) {
				if (filesByCat[category].samples.length < 1) continue
				catNum += filesByCat[category].samples.length
				mirroredNum += filesByCat[category].mirrored?.length || 0
				if (!legend[category])
					legend[category] =
						category == 'default'
							? { ...getLegendItem(HEAT_COLORS.at(-1)!, largestGroupNum, percentScale), colors: getHeatLegendColors() }
							: {
									...getLegendItem(filesByCat[category].color, largestGroupNum, percentScale),
									// the legend does not change with tumorOpacity
									lowOpacity: getLayerOpacity()[0]
							  }
			}
			// mirror mode: a divide-by category of which no sample is lateralized is not shown
			if (mirrorCutoff != undefined && !catNum && notLateralizedNum[dcategory]) continue
			const arg = {
				refFile,
				plane,
				// projection: the slice of the template, which is the default slice of the plane
				index: query.projection ? getDefaultSlice(ref, plane) : index,
				projectionsDir: query.projection ? path.join(serverconfig.tpmasterdir, ref.projections) : undefined,
				/* mirror mode: the right half of the template is not drawn, to show that the tumors are mirrored
				to the left. tumor voxels on the right are still drawn: the few of a lateralized tumor past the
				midline, and those of the tumors that are not lateralized, when included */
				hideRight: mirrorCutoff != undefined,
				layerOpacity: getLayerOpacity(tumorOpacity),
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
			if (mirrorCutoff != undefined)
				brainImageDict[dcategory].mirror = {
					mirroredNum,
					notLateralizedNum: notLateralizedNum[dcategory] || 0,
					notLateralizedShown: !!query.includeNonLateralized
				}
		}

		if (query.legendFilter) {
			for (const cat of query.legendFilter) {
				legend[cat] = {
					// at least 1, for when no sample is drawn
					...getLegendItem('white', largestGroupNum || 1, percentScale),
					crossedOut: true
				}
			}
		}
		return [brainImageDict, legend]
	} else {
		throw 'no reference or sample files'
	}
}

/* the default slice of a plane (L, F or T) of a template: that of its parameters, else the middle slice.
same as getDefaultSlices() of the client */
export function getDefaultSlice(ref: any, plane: string): number {
	const key = plane.toLowerCase()
	return ref.parameters?.[key] ?? Math.floor(ref.dimensions[key] / 2)
}

/* sets scaleMax of each group of samples that is drawn as a layer, which is an overlay category of a
divide-by category: the number of overlapping samples that gets the full color.
- percentScale: the number of samples of the group, so every group runs from 0 to 100% of its own samples
- otherwise: the number of samples of the largest group, so a color is the same number of samples in
  every divide-by and overlay category
returns the number of samples of the largest group */
export function setScaleMax(divideByCat: { [key: string]: FilesByCategory }, percentScale: boolean): number {
	const groups = Object.values(divideByCat).flatMap(filesByCat => Object.values(filesByCat))
	const largest = Math.max(0, ...groups.map(group => group.samples.length))
	for (const group of groups) group.scaleMax = percentScale ? group.samples.length : largest
	return largest
}

/* opacity (0 to 1) of the tumors at the top of their color scale, when the request has no tumorOpacity. it
is sent to the client with the NIdata references, and the tumorOpacity setting of the chart starts at it */
export const DEFAULT_TUMOR_OPACITY = 0.8

/* the opacity at the bottom of the color scale of an overlay category, as a share of that at the top: the
layer runs from a see-through to a more solid layer of the color, so that it keeps its hue and does not cover
the layers under it. without an overlay term, the one layer is drawn in HEAT_COLORS instead */
const LAYER_LOW_SHARE = 1 / 6

/* the color scale of the one layer that is drawn without an overlay term, as evenly spaced colors from no
sample to the top of the scale: red, then orange, yellow and white, so that the spot with the most samples
is the brightest. the image and the legend both use it */
const HEAT_COLORS = ['#ff0000', '#ff0000', '#ff8000', '#ffff00', '#ffffff']
/* the opacity of the first of these colors, as a share of that of the others: the layer fades in over the
first step, so that a spot with few samples is a light tint over the brain, and not a patch that covers it */
const HEAT_LOW_SHARE = 0.25

/* the opacity (0 to 1) of the tumors at the top of their color scale: tumorOpacity of the request, or the
default when not given. the bottom of a scale is more see-through, by the share of the scale */
export function getTumorOpacity(value: unknown): number {
	if (value == undefined) return DEFAULT_TUMOR_OPACITY
	if (typeof value != 'number' || !(value >= 0 && value <= 1)) throw 'tumorOpacity must be a number from 0 to 1'
	return value
}

/* the colors of the heat layer of the image, each with its opacity, as #rrggbbaa.
singleSample: one sample is selected, so there is no number of samples to show, and the chart has no
legend. its tumor is drawn in one color, instead of the white of the top of the scale, which looks like
a part of the brain.
tumorOpacity: the opacity at the top of the scale, from getTumorOpacity() */
export function getHeatLayerColors(singleSample = false, tumorOpacity = DEFAULT_TUMOR_OPACITY): string[] {
	if (singleSample) {
		const color = rgb(HEAT_COLORS[0]).copy({ opacity: tumorOpacity }).formatHex8()
		return [color, color]
	}
	return HEAT_COLORS.map((color, i) =>
		rgb(color)
			.copy({ opacity: i ? tumorOpacity : tumorOpacity * HEAT_LOW_SHARE })
			.formatHex8()
	)
}

/* the opacity of the image layer of an overlay category, at the bottom and at the top of its color scale */
export function getLayerOpacity(tumorOpacity = DEFAULT_TUMOR_OPACITY): [number, number] {
	return [tumorOpacity * LAYER_LOW_SHARE, tumorOpacity]
}

/* the colors of the heat scale in the legend, which has a white background: the first one is the tint that
the see-through bottom of the layer gives over white at the default opacity, and the others are as they
are. the legend does not change with tumorOpacity */
export function getHeatLegendColors(): string[] {
	const { r, g, b } = rgb(HEAT_COLORS[0])
	const tint = (channel: number) => 255 + (channel - 255) * DEFAULT_TUMOR_OPACITY * HEAT_LOW_SHARE
	return [rgb(tint(r), tint(g), tint(b)).formatHex(), ...HEAT_COLORS.slice(1)]
}

// lightness (0 to 1) above which a category color is darkened; the colors of getColors() are below it
const LIGHT_COLOR_MIN = 0.65

/* the color to draw a category in. a category color may be a light one that suits a bar chart, such as
pink or lightblue, which is hardly visible over the light grey of the brain. such a color is darkened to
medium lightness, keeping its hue and saturation.
the color is returned as hex (#rrggbb), since plotBrainImaging.py does not read every css format, such as
rgb(1,2,3). a value that is not a color is returned as it is */
export function getLayerColor(color: string): string {
	const c = hsl(color)
	if (!c.displayable()) return color
	if (c.l > LIGHT_COLOR_MIN) c.l = 0.5
	return c.formatHex()
}

function getLegendItem(color: string, scaleMax: number, percentScale: boolean) {
	return percentScale ? { color, maxLength: 100, percent: true } : { color, maxLength: scaleMax }
}

/* the side of a lateralized tumor: the side with at least cutoff percent of the tumor voxels.
undefined when neither side has that many. the cutoff is above 50, so that at most one side can have
that many */
export function getLateralSide(counts: NIdataLateralityCounts, cutoff: number): 'left' | 'right' | undefined {
	if (!counts.voxels) return
	if (counts.left * 100 >= cutoff * counts.voxels) return 'left'
	if (counts.right * 100 >= cutoff * counts.voxels) return 'right'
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
