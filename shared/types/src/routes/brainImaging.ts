import type { QualTW } from '../terms/qualitative.ts'
import type { Filter } from '../filter.ts'

export type BrainImagingRequest = {
	/** a user-defined genome label in the serverconfig.json, hg38, hg19, mm10, etc */
	genome: string
	/** a user-defined dataset label in the serverconfig.json, such as ClinVar, SJLife, GDC, etc */
	dslabel: string
	/** a user-defined brain template label in dataset file, such as Ref1, Ref2 */
	refKey: string
	/** the slice index of sagittal, coronal and axial planes. one of them is given, and tells the plane of the image.
	with projection, its value is not used */
	l?: string
	f?: string
	t?: string
	/** the sample names selected by the users to plot on brain template */
	selectedSampleFileNames: string[]
	/* the term to divide the samples into groups */
	divideByTW?: QualTW
	/* the term to color the samples based on their category */
	overlayTW?: QualTW
	/* the term categories that were filtered out */
	legendFilter?: string[]
	/** the tumors with their center of mass right of the midline are rendered mirrored across the midline onto
	the left side, so that all the tumors are on one side. a tumor with its center of mass on the midline is
	rendered as it is. requires NIdata.references[refKey].centerOfMass */
	mirror?: boolean
	/** the color scale of each divide-by and overlay category runs from 0 to 100% of the samples of that
	category, instead of from 0 to a number of samples that is shared by all the categories */
	percentScale?: boolean
	/** the range of the color scale, in number of samples, or with percentScale in percent of the samples of
	a category: a spot with less than min is not drawn, and a spot with max or more has the full color. when
	not given, every spot with a sample is drawn, and max is the top of the scale */
	scaleRange?: { min: number; max: number }
	/** the opacity (0 to 1) of the tumors at the top of their color scale, where 1 hides the template. the
	bottom of a color scale is more see-through. the server default when not given */
	tumorOpacity?: number
	/** each sample is drawn where it has tumor in any slice of the plane, instead of in one slice, over the template
	slice of NIdata.references[refKey].parameters. requires NIdata.references[refKey].projections */
	projection?: boolean
	/** optional termdb filter (global mass filter combined with the plot's local filter);
	when provided, only selected samples passing the filter are rendered */
	filter?: Filter
	/** injected by server middleware for access control */
	__protected__?: any
}

export type BrainImagingResponse = {
	/** the brain imaging plot */
	brainImage: string
	plane?: any
	legend?: {
		[key: string]: {
			color: string
			/** set when the samples are not colored by a term: the evenly spaced colors of the scale, from no
			sample to maxLength */
			colors?: string[]
			/** the top of the color scale: a number of samples, or a percent when percent is set */
			maxLength: number
			/** the bottom of the color scale, when it is above 0: a spot with less is not drawn */
			minLength?: number
			/** the scale is in percent of the samples of each image, see percentScale */
			percent?: boolean
			/** set for an overlay category: its image layer is see-through, with this opacity (0 to 1) at the
			bottom of the color scale */
			lowOpacity?: number
			crossedOut?: boolean
		}
	}
}

/** samples: the mask files of a category. mirrored: those of them to render mirrored across the midline.
scaleMax: the number of overlapping samples that gets the full color.
scaleMin: the smallest number of overlapping samples that is drawn.
colors: instead of color when the samples are not colored by a term, the evenly spaced colors of the scale */
export type FilesByCategory = {
	[category: string]: {
		samples: string[]
		mirrored?: string[]
		color?: any
		colors?: string[]
		scaleMax?: number
		scaleMin?: number
	}
}

// TODO: write payload examples to help with automated testing and documentation, for non-prod use only
