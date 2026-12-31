import type { Mclass } from './Mclass.ts'
import type { DriverKbOverlay } from './driverKb.ts'
import type { BaseTerm } from './terms/term.ts'
import type { CategoryKey } from './terms/termCollection.ts'
import type { LRFeatureType } from './terms/ligandReceptor.ts'
import type { TermdbSingleCellSamplesRequest, CountsFilePreview } from './index.ts'
import type { AggregateMethodOption } from './routes/termdb.aggregateMatrix.ts'
import type { MethylationLink, MethylationLinkValues } from './routes/termdb.methylationLinks.ts'
import type { TermdbMds3EventImageRequest, EventImage } from './routes/termdb.mds3.eventImage.ts'
import type {
	ChemicalSensitivitySample,
	ChemicalSensitivityDrug,
	ChemicalSensitivityResult,
	ChemicalSensitivityDoseResponse
} from './routes/termdb.chemicalSensitivity.ts'
/*** General usage types ***/
type FileObj = {
	file: string
}

type KeyVal = {
	k: string
	v?: string
}

/** a set of categories about a vcf INFO field */
export type InfoFieldCategories = {
	/** category key from an INFO field of a vcf file */
	[index: string]: {
		/** Color used for rendering labels and backgrounds in the legend, tables, etc. */
		color: string
		/** Human readable label */
		label?: string
		/** Shown in the legend on label click */
		desc: string
		/** When .color is used as the background, denoted whether
		 * to use 'white', 'black', or other color for the text */
		textcolor?: string
	}
}

type NumericFilterEntry = {
	/** '<' or '>' for filtering */
	side: string
	/** value for filtering */
	value: number
}

type AFEntry = {
	/** human readable label */
	name: string
	/**  */
	locusinfo: {
		/** usually the data dictionary value  (e.g. AF_EXAC for ExAC frequency) */
		key: string
	}
	/** key/values for filtering */
	numericfilter: NumericFilterEntry[]
}

/** Specific allele freq info for ClinVar */
export type ClinvarAF = {
	[index: string]: AFEntry
}

/*** types supporting Queries type ***/

type InfoFieldEntry = {
	/** Human readable name to display */
	name: string
	/** vcf INFO field */
	key: string
	/** a set of categories about a vcf INFO field */
	categories?: InfoFieldCategories
	/** seperator (e.g. '&', '|' ) between join values */
	separator?: string
}

/*
type GenomicPositionEntry = {
	chr: string
	start: number
	stop: number
}
*/

type bcfMafFile = {
	/** bcf file for only variants, no samples and FORMAT */
	bcffile: string
	/** maf file for sample mutations. bcf header contents with FORMAT and list of samples are
	 * copied into this maf as headers followed by the maf header starting with #chr, pos, ref,
	 * alt and sample. Each column after sample corresponds to the information in FORMAT. file
	 * is bgzipped and tabix indexed (tabix -c"#" -s 1 -b 2 -e 2 <maf.gz>) */
	maffile: string
}

type SnvindelByIsoform = {
	/** getter function to retrieve data. dynamically added or ds-supplied
	first argument is required and allow for 2 additional ones
	For per-term calls, mayGetGeneVariantData() passes skipSampleFiltering=true so sample filters
	are applied after source samples are collected and hierarchy-mapped.
	*/
	get?: (f: any, f2?: any, f3?: any) => void
	/** if true, all tw from one client query must be processed via one call to snvindel.byisoform.get()
	and no longer processes each tw by calling mayGetGeneVariantData()
	The getter owns source-type selection, hierarchy mapping and target filtering, and writes
	target-sample annotations into the supplied samples object without replacing other terms.
	*/
	processTwsInOneQuery?: true
}

type SnvindelByRange = {
	//local ds can have following different setup
	/** one single bcf file */
	bcffile?: string
	/** one bcf file per chr
	after loading, this is transformed into byrange._tk.chr2files{}, and deleted!
	*/
	chr2bcffile?: {
		/** index is the chr (e.g. 'chr1', 'chr2', etc.)
		 * value is the bcf file path */
		[index: string]: string
	}
	/** bcf+maf combined */
	bcfMafFile?: bcfMafFile
	/** allow to apply special configurations to certain INFO fields of the bcf file */
	infoFields?: InfoFieldEntry[]
	/** getter function to retrieve data. dynamically added or ds-supplied.
	When mayGetGeneVariantData() calls the getter, skipSampleFiltering=true defers sample filtering
	until source samples have been collected and hierarchy-mapped.
	*/
	get?: (f: any, f2?: any) => void
}

type URLEntry = {
	/** base URL, including the host and possibly other queries */
	base?: string
	key?: string
	namekey?: string
	label?: string
	url?: string
}

type SkewerRim = {
	/** only enabled for 'format' */
	type: string
	/** 'origin' */
	formatKey: string
	/** 'somatic' or 'germline', generally germline */
	rim1value: string
	/** optional second rim, e.g. 'relapse' */
	rim2value?: string
	/** 'somatic' or 'germline', generally somatic */
	noRimValue: string
}

type AiApi = {
	/** Represents the configuration for accessing the AI API.
	 * For now only AI Histo is supported.
	 */
	aiApi?: boolean
	source?: {
		/** Data source for building the termdb on the fly */
		file: string
		/** Column header for sample ids or names */
		sampleKey: string
	}
}

/** configuration for api-based dictionary
NOTE: used by mmrf and gdc, may also be used
by other api-based datasets */
type DictApi = {
	// builds dictionary and sets standard
	// helpers at ds.cohort.termdb.q{}
	build?: (ds: any) => void
	/** gets dictionary term data; returns [samples{}, byTermId{}]
	see getSampleData_dictionaryTerms() of server/src/termdb.matrix.js

	sample hierarchy is signaled on q (q.sampleMapping, with
	ds.cohort.termdb.sampleTypes and .term2SampleType), not by an arg here.
	do not add an onlyChildren arg: that one belongs to barchart_data() of
	server/src/termdb.barchart.js, and passing it here would land on useCache */
	get?: (q: any, twLst: any[], useCache?: boolean) => Promise<[any, any]>
}

type SnvIndelFormat = {
	[index: string]: {
		/* has value for a non-GT field indicating the variant 
		is annotated to this sample*/
		ID: string
		Description: string
		/** 'R' or 1. do not parse values here based on Number="R"
		as we don't need to compute on the format values on backend
		client will parse the values for display */
		Number: string | number
		Type: string
	}
}

type FilterValues = {
	[index: string | number]: {
		key?: string | number
		label: string
	}
}

type RangesEntry = {
	start: number
	startinclusive: boolean
	stopunbounded: boolean
}

type BaseTvsFilter = {
	isnot?: boolean
	ranges?: RangesEntry[]
}

type TvsFilter = BaseTvsFilter & {
	values?: (string | number | { label: string })[]
}

export type FilterTermEntry = BaseTvsFilter & {
	id: string
	name: string
	type: string
	parent_id: string | null
	isleaf: boolean
	values?: FilterValues
	tvs?: TvsFilter
	min?: number
	max?: number
}

/** a term of queries.snvindel.mafFilter: a FilterTermEntry over per-sample FORMAT values, plus the
properties that say which FORMAT key(s) it reads and which metric it computes from them */
export type MafFilterTermEntry = FilterTermEntry & {
	/** FORMAT keys whose allele counts are summed for a count-based term (maf/totalDepth/altDepth), e.g.
	WGS and WES assays. For one key use mafFormatKey; see getMafFilterTermKeys() in server/src/mds3.init.js */
	child_ids?: string[]
	/** marks the default maf filter term */
	default?: boolean
	/** metric computed for a maf filter term. Required on every declared term (ds init throws without it);
	only a tvs saved before it was required may omit it, and mayFilterByMaf() then reads it as 'maf'
	- 'maf': alt/(ref+alt) from the "<ref>,<alt>" allele counts of term.id, or summed across child_ids[]
	- 'totalDepth' / 'altDepth': ref+alt or alt of the single count field named by mafFormatKey
	- 'value': any numerical FORMAT field read as-is, one number per sample under the FORMAT key term.id:
	  a precomputed allele fraction, the read depth of a matched normal, etc. No range is assumed; the term's
	  own min/max bound the UI. child_ids[] is not allowed and tvs.minAllelicDepth has no effect */
	mafFilterMode: 'maf' | 'totalDepth' | 'altDepth' | 'value'
	/** the single FORMAT key a term reads when its id is not the key itself: set on the auto-generated
	allelic-depth terms, and on a declared term whose id is shared across datasets (MMRF) or kept apart from
	the raw count field (GDC). Absent, and without child_ids[], the term id is the key */
	mafFormatKey?: string
}

type FilterLstTvs = BaseTvsFilter & {
	/** a MafFilterTermEntry in a maf filter */
	term: FilterTermEntry
	values: (string | number | FilterValues)[]
	/** minimum total read depth gate for a maf-mode filter term */
	minAllelicDepth?: number
}

type FilterLstEntry = {
	type: string
	tvs: FilterLstTvs
}

type Filter = {
	type: string
	join: string
	in: boolean
	lst?: FilterLstEntry[]
}

/** variant-level filter over INFO fields (queries.snvindel.variant_filter) */
type VariantFilter = {
	opts: { joinWith: string[] }
	filter?: Filter
	terms: FilterTermEntry[]
}

/** sample-level filter over FORMAT values (queries.snvindel.mafFilter), see mayValidateBcfMafFilter()
and mayFilterByMaf() in server/src/mds3.init.js */
type MafFilter = {
	opts: { joinWith: string[] }
	filter?: Filter
	terms: MafFilterTermEntry[]
	/** set once allelic-depth terms have been auto-populated, to keep init idempotent */
	_depthTermsAdded?: boolean
}

/** one set of AC and AN info fields to retrieve data for this population */
type PopulationINFOset = {
	/** optional term id for retrieving admix coefficient for an ancestry corresponding to this "PopulationINFOset" entry
	for every sample carrying a variant.
	this is required when sets[].length>1
	this should not be set when sets[].length=1 */
	key?: string
	/** required info field */
	infokey_AC: string
	/** required info field */
	infokey_AN: string
}

/* define method to retrieve allele AC/AN in a population, by using bcf INFO fields; population could be ancestry-stratified
two types of population are supported:
- ancestry-stratified
  allowto_adjust_race can be set to true
  sets[] has >1 elements
- not stratified
  allowto_adjust_race cannot be set to true
  sets[] has only 1 element
*/
type Population = {
	/** for identifying this element */
	key: string
	/** display, in fact it can replace key since label should also be unique*/
	label: string
	/** allow to set to true for race-stratified population, will adjust population AC/AN values based on admix coefficient for the dataset's cohort variants
	 * supposed to be "read-only" attribute and not modifiable in runtime */
	allowto_adjust_race?: boolean
	/** when above is true, this flag is flip switch for this adjustion */
	adjust_race?: boolean
	/** if AC/AN of the population is ancestry-stratified, will be multiple elements of this array; otherwise just one */
	sets: PopulationINFOset[]
}

/** primarily for prebuilding germline genetic association for survivorship portal
part of state of genomeBrowser plot
allowing for user modification
*/
type SnvindelComputeDetails = {
	/** in each element, type corresponds to same key in groups[]
	used for rendering choices in group data types; but content is read-only and should not be part of state
	*/
	groupTypes: {
		type: string
		name: string
	}[]
	/** a type of computing decides numeric values for each variant displayed in tk
	computing type is also determined by number of groups
	if only 1 group:
		 type=info: use numeric info field
		 type=filter: use AF
		 type=population: use AF
	if there're two groups:
		 both types are "filter": allow AF diff or fisher
		 "filter" and "population": allow AF diff or fisher
		 else: value difference
	*/
	groups: (SnvindelComputeGroup_filter | SnvindelComputeGroup_population | SnvindelComputeGroup_info)[]
	/** define lists of group-comparison methods to compute one numerical value per variant
	 */
	groupTestMethods: {
		/** method name. used both for display and identifier. cannot supply hardcoded values here as breaks tsc */
		name: string
		/** optional custom text to put on mds3 tk y axis */
		axisLabel?: string
	}[]
	/** array index of groupTestMethods[] */
	groupTestMethodsIdx: number
}
/** supplies a pp filter (or filter by cohort) to restrict to a subset of samples from which to compute AF for each variant.
the filter will be user-modifiable
*/
type SnvindelComputeGroup_filter = {
	// FIXME type value can only be 'filter' but breaks tsc
	type: string //'filter'
	/** a given filter applied to all cohorts */
	//filter?: object
	/** filter per cohort. use either filter or filterByCohort */
	filterByCohort?: { [key: string]: object }
}
/** a choice from snvindel.populations[]
 */
type SnvindelComputeGroup_population = {
	type: string //'population'
	/** used to identify corresponding population element */
	key: string
	/** redundant, should be copied over from snvindel.populations[] */
	label: string
	/** if true, can adjust race. may copy over instead of duplicating? */
	allowto_adjust_race: boolean
	/** if true, race adjustion is being applied */
	adjust_race: boolean
}
type SnvindelComputeGroup_info = {
	type: string //'info'
	/** numerical INFO field name from bcf, allows to retrieve numeric values for each variant in tk */
	infoKey: string
}

type QuerySampleTypes = {
	/** Unique sample types present in the query's data, set at init. */
	sampleTypes?: number[]
}

/** a data type under ds.queries{} */
type SnvIndelQuery = QuerySampleTypes & {
	forTrack?: boolean
	/** allow to query data by either isoform or range; either or both can be used; cannot be both missing */
	byisoform?: SnvindelByIsoform
	/** query data by range */
	byrange?: SnvindelByRange

	infoUrl?: URLEntry[]
	skewerRim?: SkewerRim
	format4filters?: string[]
	format?: SnvIndelFormat
	/** vcf INFO fields from the bcf header, set at server launch */
	info?: { [key: string]: any }
	variant_filter?: VariantFilter
	mafFilter?: MafFilter
	populations?: Population[]
	/** NOTE **
this definition can appear either in queries.snvindel{} or termdb{}
so that it can work for a termdb-less ds, e.g. clinvar, where termdbConfig cannot be made */
	ssmUrl?: UrlTemplateSsm
	m2csq?: {
		by: string
	}
	allowSNPs?: boolean
	vcfid4skewerName?: boolean
	/** config on computing variant data and show as a custom mds3 tk */
	details?: SnvindelComputeDetails
	/** set to true to show mds3 tk by default when the ds have other genome browser track types besides this snvindel tk
	if ds has only snvindel tk, then the tk will always be shown and no need to set this
	*/
	shown?: boolean
}

type SvFusion = QuerySampleTypes & {
	/** Optional PNG reports of events. An event may carry the image file prefix as its optional "eventImage" value,
	 * in the mattr{} of the svfusion file, or on the event in the singleSampleMutation data.
	 * The images of an event are the png files in the folder whose names start with the prefix followed by "_".
	 * The folder is relative to tpmasterdir and is never sent to the client. */
	eventImages?: {
		/** shown as the title of the image buttons */
		label: string
		/** required unless get() is supplied */
		folder?: string
		/** added by validate_query_svfusionEventImages() if not supplied by ds.
		 * q{} is the termdb/mds3/eventImage request, and q.eventImage is the image file prefix of the event */
		get?: (q: TermdbMds3EventImageRequest) => Promise<{ images: EventImage[] }>
	}
	byrange?: {
		/** gz BED file path for sv fusion data: chr \t start \t stop \t {}
		will only contain events with coordinates in both breakpoints
		TODO use string sample name
		*/
		file?: string
	}
	byname?: {
		/** file paths for sv fusion TXT data. will contain events lacking breakpoint coordinates and can only be matched by gene names
		should be tab seperated values with the following fields: (should leave as blank for values unknown)
		gene_a	refseq_a	chr_a	position_a	strand_a	gene_b	refseq_b	chr_b	position_b	strand_b	origin	sample_name	fusion_gene	event_type(fusion or sv)
		TODO use string sample name
		*/
		file?: string
	}
	/** list of dt values to indicate if this ds has sv, fusion, or both */
	dtLst: number[]
}

type SingleSampleMutationQuery = {
	/** ds supplied getter
	returns same json array as native. see example below
	*/
	get?: (f: any) => void
	/** optional ds-supplied batch getter (GDC v1: SNV/indel only). takes {samples[], skipDt, maxLesions, ...}
	so callers (e.g. GRIN2) can fetch many samples in one network round-trip instead of one get() per sample.
	cnv/fusion stay on the per-sample get() path. Returns the per-sample mutation map plus cap info so the
	caller can warn when maxLesions truncated the fetch (capReached / droppedSamples). */
	batchGet?: (q: any) => Promise<{
		bySample: Map<any, { mlst: any[] }>
		capReached: boolean
		droppedSamples: number
		/** samples whose case was queried but returned no open-access mutations (e.g. controlled-access
		GDC projects); distinct from droppedSamples, which the lesion cap skipped before fetching */
		samplesNoOpenSsm: number
	}>
	/** which property of client mutation object to retrieve sample identifier for querying single sample data with */
	sample_id_key: string
	/** disco plot will be launched when singleSampleMutation is enabled. supply customization options here */
	discoPlot?: {
		/** if true, disco plot will hide chrM, due to reason e.g. this dataset doesn't have data on chrM */
		skipChrM?: true
		/** if true, filter mutations by predefined geneset by default */
		prioritizeGeneLabelsByGeneSets?: true
	}
	/** CNV file types this ds can serve for a single sample. Present when a sample may have more than one
	 * CNV file type (e.g. GDC: masked segment-mean vs allele-specific copy-number). GRIN2 renders these as
	 * radio buttons and passes the chosen id to get() so only the matching file is loaded and classified.
	 * Absent for single-type datasets, which classify by ds.queries.cnv.type. */
	cnvTypes?: {
		/** stable id sent in the request (GRIN2Request.cnvOptions.cnvType) */
		id: string
		/** radio button label */
		label: string
		/** how this type quantifies cnv values; drives gain/loss thresholds and classification */
		valueType: 'log2ratio' | 'segmean' | 'copyNumber' | 'category'
		/** source-specific selector the getter matches files against (GDC files-API data_type) */
		dataType: string
	}[]
	/** only required for a ds without a ds-supplied get(); enforced at runtime in
	validate_query_singleSampleMutation()
	folder contains a set of files, one file per sample, file named by sample name
	each file contains a stringified json array of mutation/cnv/sv entries (aka mlst). see example
	https://github.com/stjude/proteinpaint/blob/master/server/test/tp/files/hg38/TermdbTest/mutationpersample/3318
	*/
	folder?: string
	/** (server-side) names of the samples that an analysis of a cohort reads the mutations of (GRIN2), for a
	 * dataset without a sample db. Each is a name that get() takes. Of a cohort, the listed samples that its
	 * filter selects are analyzed, and where the filter selects a patient, the listed samples under that patient.
	 * GRIN2 counts a lesion once per sample, so a dataset with several samples of a patient lists the one that
	 * stands for the patient; get() still reads any sample. Without it, such a dataset gives the samples of a
	 * cohort from cohort.termdb.filterSamples(), by the names that get() takes. */
	allSampleSet?: Set<string>
}

type NIdataQuery = {
	/** (server-side) optional dataset-level access rule for brain imaging. Receives the route
	query (auth info at q.__protected__.clientAuthResult) and returns false to deny; the
	brainImaging and brainImagingSamples routes call it before serving and reject with a
	generic message. When undefined the feature is open to all callers. */
	checkDataAccess?: (q: any) => boolean
	/** Reference objs for NI data query, keyed by reference name.
	Each key is shown to users as a template option in the brain imaging chart menu */
	references: { [refKey: string]: NIdataQueryRef }
}

type NIdataQueryRef = {
	/** file path for the reference file */
	referenceFile: string
	/** file path for the sample file */
	samples: string
	/** voxel counts of the reference volume per plane, read from the NIfTI header at
	server launch; client uses them as slider ranges */
	dimensions?: NIdataQueryRefParams
	/** Parameters for slice indices in the mass brain imaging plot */
	parameters?: NIdataQueryRefParams
	/** optional terms to show as table columns and annotate samples */
	sampleColumns?: { termid: string }[]
	/** optional. enables the "Mirror tumors to the left" option of the brain imaging chart, which shows the tumors
	with their center of mass right of the midline mirrored across the midline onto the left side */
	centerOfMass?: {
		/** tp-relative path to the table made by python/src/brainImagingLaterality.py from the samples folder:
		tab-delimited with the header "sample center", one row per mask file */
		file: string
		/** set at server launch from the file: the center of a sample, keyed by sample name, which is the
		distance of the center of mass of its tumor from the midline in voxels, above 0 on the right side
		and below 0 on the left. not sent to the client */
		bySample?: Map<string, number>
	}
	/** optional. enables the "Project through all slices" option of the brain imaging chart, which draws each tumor
	where it has tumor in any slice of a plane. tp-relative path to the folder made by
	python/src/brainImagingLaterality.py from the samples folder: one <sample>.npz per mask file */
	projections?: string
}

/** drug screen of samples (e.g. cell lines), served by the termdb/chemicalSensitivity route and rendered by the
mass "chemicalSensitivity" chart: a radial bar chart of a sample's results with one bar per drug, and the
dose-response curves of the clicked drugs. The samples are not looked up in the termdb. */
export type ChemicalSensitivityQuery = {
	/** tp-relative path to the data file: tab-delimited with a header row, one row per sample and drug, read by
	column position: sample name, drug, drug class, molecule image file name (in moleculeImageFolder), AOC, log10
	IC50 (nM), then any number of optional sample attributes (e.g. Type, Subtype), each labeled by its header. the
	drug columns repeat in all rows of a drug and the attributes in all rows of a sample. samples and drugs are in
	the order they first appear, which is the order of the chart button menu and of the bars. a blank or NA value is
	unset */
	file: string
	/** optional tp-relative folder of the dose-response json files, in any subfolders. a file has the
	Compound (drug) and Model (sample name) fields, ConcLow and ConcHigh (log10 nM), Metrics.IC50 and Metrics.AOC
	(one value per curve, in the Curves order) and Curves: {<name>: {Raw?: {Conc, Act}, DR: {Conc, Act}}}. files are
	matched by their Compound and Model fields, not by file name */
	doseResponseFolder?: string
	/** optional tp-relative folder of the molecule image svg files named in the data file */
	moleculeImageFolder?: string
	/** set at server launch by validate_query_chemicalSensitivity() */
	data?: {
		samples: ChemicalSensitivitySample[]
		drugs: ChemicalSensitivityDrug[]
		/** results of each sample, in the drugs order */
		sample2results: Map<string, ChemicalSensitivityResult[]>
		aocMax: number
		ic50Range: [number, number]
		/** keyed by sample name, then drug name */
		doseResponse: Map<string, Map<string, ChemicalSensitivityDoseResponse>>
		/** svg text keyed by drug name */
		moleculeImages: Map<string, string>
	}
}

/** swimmer plot data: per-patient time intervals (treatment phases) and point events,
served by the termdb/swimmer route and rendered by the mass "swimmer" chart.
Both files are tab-delimited with a header row and are read by column position:
- rangeFile: patient, category, start, end. a blank or NA end is an ongoing interval, drawn up to the lane end
- pointFile: patient, event, time, and an optional 4th column naming a sample the event refers to
  (e.g. a CSF sample id on a CSF collection event). that sample can be at any level
Each lane is a patient: column 1 must match the sampleidmap.name of a sample of a root sample type
(sample_types.parent_id is null, e.g. "<id>_patient"). The cohort/access
filter resolves to leaf samples (getFilterSampleIdSet), so a patient lane passes when any of its samples
does. Rows whose patient is not in the db or not of a root sample type are dropped at server launch with
a console warning. */
export type SwimmerQuery = {
	/** (server-side) optional access rule, same contract as NIdata.checkDataAccess: receives the
	route query (auth info at q.__protected__.clientAuthResult) and returns false to deny */
	checkDataAccess?: (q: any) => boolean
	/** tp-relative path to the interval file */
	rangeFile?: string
	/** tp-relative path to the event file */
	pointFile?: string
	/** x axis label, e.g. "Days after treatment started". a time reference's own timeLabel takes precedence */
	timeLabel?: string
	/** optional time origins the user can switch between (radio buttons above the plot). each moves time 0 to the time of
	a pointFile event of the patient (e.g. diagnosis or treatment start); a patient without that event is left out
	of that view. without it, the file times are shown as they are */
	timeReferences?: SwimmerTimeReference[]
	/** interval categories keyed by the raw value in rangeFile column 2. categories sharing a label are
	merged in the legend (e.g. RT and CSI both labeled "CSI/RT"). unlisted categories get a default color */
	categories?: { [category: string]: SwimmerLegendItem }
	/** events keyed by the raw value in pointFile column 2. unlisted events get a default color */
	events?: { [event: string]: SwimmerLegendItem }
	/** event key (e.g. "Death") that terminates a lane; a lane with this event ends at its time,
	otherwise at its latest event or interval end */
	terminalEvent?: string
	/** set at server launch by validate_query_swimmer(): sample types (sample_types.id) of the point samples
	(pointFile 4th column, e.g. CSF) of events with markBy:true. the
	client lists only terms of these types to mark the linked points by. unset hides the "mark by" control */
	pointSampleTypes?: number[]
	/** set at server launch: keys of the markBy events that have point samples (e.g. CSF), for the control
	label */
	pointSampleEvents?: string[]
	/** set at server launch by validate_query_swimmer(); parsed rows keyed by patient name. the patient's
	samples come from ds.cohort.termdb.q.id2descendantIds() */
	data?: Map<string, { sampleId: number; ranges: any[]; points: any[] }>
}

export type SwimmerLegendItem = {
	label?: string
	color?: string
	/** events only: marker shape, a key of the client's shared shapes (client/dom/shapes.js, the same set
	as the scatter plot "shape by"), e.g. filledCircle, filledTriangle, largeCross, filledEgg.
	missing or unknown keys draw a filled circle */
	shape?: string
	/** events only: term ids of the point's own sample (the pointFile 4th column, e.g. a CSF sample) to list
	in the hover tooltip, in this order. without it, the tooltip shows no annotations, as for other events.
	ids missing from the termdb are dropped at server launch with a warning */
	sampleTerms?: string[]
	/** events only: set true to offer a "Mark <event label> by" control, coloring this event's markers by a
	variable of their own samples (pointFile 4th column). needs linked samples; off by default */
	markBy?: boolean
	/** events only: marker height relative to the other events, e.g. 0.6 for frequent minor events such as
	follow-up visits. default 1 */
	size?: number
	/** events only: markers before time 0 are not drawn and do not extend the axis left (e.g. birth is hidden in a
	diagnosis- or treatment-referenced view). other events and the intervals extend the axis to show times before 0 */
	clipBeforeOrigin?: boolean
}

export type SwimmerTimeReference = {
	/** id of the reference, saved in the plot settings, e.g. "Diagnosis" */
	key: string
	/** radio button label; default key */
	label?: string
	/** x axis label, e.g. "Days after diagnosis" */
	timeLabel: string
	/** pointFile event key (column 2, e.g. "Dx") whose time becomes time 0 of each patient. omit for the file's own
	time origin (e.g. birth) */
	event?: string
	/** the reference shown by default; else the first one */
	isDefault?: boolean
}

type NIdataQueryRefParams = {
	/** index of slice for default sagittal plane */
	l: number
	/** index of slice for default coronal plane */
	f: number
	/** index of slice for default axial plane */
	t: number
}

/** used for the gene set edit ui */
export type GeneArgumentEntry = {
	/** Dom element id
	 * Use the cooresponding parameter name as the id
	 */
	id: string
	/** label/prompt for the checkbox, input, etc. */
	label: string
	/** Optional: Creates subtext below the main label */
	sublabel?: string
	/** 'boolean' has two options.
	 * 	- If .options[] is provided, it creates a 'submenu', a checkbox
	 * 		that expands to show additional inputs when checked. .options[]
	 * 		in this case is GeneArgumentEntry[]
	 *  - If !.options[] is provided, it creates a checkbox
	 * 'string' creates a checked checkbox if a .value is provided
	 * 'number' creates a text number input
	 * 'radio' creates a radio buttons, see options[] */
	type: 'boolean' | 'string' | 'number' | 'radio'
	/** value of the input or checkbox
	 * required if type is string. Otherwise, optional
	 */
	value?:
		| string
		| boolean
		| number
		| {
				type: string
				value: string[] | null
		  }
	options?: {
		/** Type of dom element to render underneath the radio
		 * 'text': creates a text area input
		 * 'tree': launches termdb app and the tree
		 * 'boolean': No element is created
		 *
		 * boolean is the default type
		 */
		type: 'text' | 'tree' | 'boolean' | string
		/** value used to construct the server argument
		 * also the element id in the gene set edit ui
		 */
		value: number | string
		/** radio label */
		label: string
		/** Optional: smaller text that appears underneath the label */
		sublabel?: string
	}[]
}

type TopVariablyExpressedGenesQuery = {
	/** ds supplied getter. if not, dynamically adds one during launch */
	getGenes?: (f: any) => void
	/** Specifies the dom element rendered in the menu */
	arguments?: GeneArgumentEntry[]
}

type TopMutatedGenes = {
	/** ds supplied getter, required. only for api-based ds (e.g. gdc); native ds should use grin2 instead */
	get: (f: any) => void
	/** Specifies the dom element rendered in the menu */
	arguments?: GeneArgumentEntry[]
}

/** setup for a set of genome browser tracks and/or facet tables, that can be selected for genomebrowser display
 */
type TrackLst = {
	/** path to legacy json file containing a long array of 1 or more facets

	[
	  {
		 "isfacet": true,
		 "name": "PEDDEP Prepilot",
		 "tracks": [
		   {
			 name:str // required. used as *identifer* for a track
			 sample:str // required. should match with a sample in db!
			 assay:str // required. free string not controlled in dictionary yet. if missing the track won't appear in facet table
			 type:str // properties inherent for each custom track
			 file:str
		   },
		   ... more tk
		 ]
	  },
	  { ... 2nd facet table }
	]

	*/
	jsonFile: string
	/** at launch, json file is read and all facet objects are stored in this array */
	facets?: {
		name: string
		tracks: {
			sample: string
			name: string
			assay: string
			type: string
			[key: string]: any
		}[]
	}[]
	/** twlst as facet table column for annotating samples */
	facetTwLst?: object[]

	/*
	alternative format that's easier to maintain than a giant json file
	facetFiles:[
		{
			// name of this facet table
			name: str
			// a tabular file with columns "tkname/assay/sample/path/json"; last column json provides any customization for a track
			// e.g. "Track 1 \t h3k4me3 \t sample1 \t path/to/file.bw \t {"scale":{..}}"
			tabFile: string
		}
	]
	*/

	/** list of track names to show by default, should be found in json file
	in json content above, allow a name to be shared by multiple tracks!
	in such case, all tracks identified by given name will show/hide altogether
	*/
	activeTracks: string[]
}

/** cnv segments are queried by coordinates, and can be filtered by segment length and/or value
configs for types of cnv data

- log(ratio)
	{
		cnvMaxLength:10000000
		cnvGainCutoff:5
		cnvLossCutoff:-5
	}
- copy number
	{
		cnvMaxLength:1000000
		cnvMaxCopynumber:10
		cnvMinCopynumber:1
	}
- qualitative categories
	{
		cnvMaxLength?:? // abscent if ds doesn't allow filtering by max length (e.g. segments are actually gene bodies)
		//cnvCategories:['CNV_amp', 'CNV_loss'] // "CNV_amplification" and "CNV_homozygous_deletion" are optional depending on ds
	}
	may not need to declare cnvCategories[];
	cnv edit ui rendering can be entirely based on actual server-returned gene cnv data
	e.g. if CNV_amplification is present from getCategories() or cnv data, show its checkbox, otherwise do not show checkbox

important: presence of filtering properties indiate the type of cnv quantification
and will trigger rendering of ui controls
*/
type CnvSegmentQuery = QuerySampleTypes & {
	/** ds supplied or dynamically added getter
	todo properly type input/output
	returns:
		{
			cnvs:[]
				{ chr, start, stop, value?, class, samples[], occurrence=1, ssm_id }
			cnvMsg:string
		}
	*/
	get?: (q: any) => any
	/** either file or get is required. file is bgzipped with columns:
	1. chr
	2. start, 0-based
	3. stop
	4. {"dt": 4, "mattr": {"origin": "somatic"}, "sample": "3332", "value": -1.0}
	   "value" can be logratio (minus/positive number), copy number (non-negative integer), or qualitative call (gain/loss)
	*/
	file?: string

	/****** rendering parameters ****
	not used as query parameter to filter segments
	value range for color scaling. default to 5. cnv segment value>this will use solid color
	*/
	absoluteValueRenderMax?: number
	gainColor?: string
	lossColor?: string

	/** filter segments by max length to restrict to focal events;
	samples with all events filtered out should be treated as wildtype
	set to -1 to show all as a convenient solution, thus no need for UI to show a checkbox for filterbylength or not
	allow to be missing, in such case will always show all */
	cnvMaxLength?: number

	/** declares how cnv values are quantified; drives gain/loss classification and the GRIN2 UI threshold controls.
	- 'log2ratio' | 'segmean': numeric value, diploid baseline 0 (gain when value>=gainCutoff, loss when value<=lossCutoff)
	- 'copyNumber': numeric absolute integer copy number, diploid baseline 2 (e.g. gain>=3, loss<=1, neutral=2)
	- 'category': qualitative call carried in m.class (mclasscnvgain/mclasscnvloss), no numeric value
	absent => 'log2ratio' (legacy default). cnvGainCutoff/cnvLossCutoff/cnvMaxLength below are the per-ds default
	thresholds, now interpreted according to this type. */
	type?: 'log2ratio' | 'segmean' | 'category' | 'copyNumber'

	/** presence of these properties indicate cnv is quantified as log(ratio) or similar
	filter segments by following two cutoffs only apply to log ratio, cnv gain value is positive, cnv loss value is negative
	samples with all events filtered out should be treated as wildtype

	- if m.value>0, skip m if m.value<this cutoff
	- set to 0 to not filtering and show all gain events
	- set to a large value e.g. 99 to hide all gain events
	*/
	cnvGainCutoff?: number
	/*
	- if m.value<0, skip m if m.value>this cutoff
	- set to 0 to not filtering and show all loss events
	- set to a large negative value e.g. -99 to hide all loss events
	*/
	cnvLossCutoff?: number

	/** presence of these properties indicate cnv is quantified as integer copy number
	* not in use yet *
	enable when there's such data
	cnvMinCopynumber?: number
	cnvMaxCopynumber?: number
	 */

	/** CNV cutoffs (such as cnvGainCutoff, cnvLossCutoff, cnvMaxLength) that are applied to specific genes */
	cnvCutoffsByGene?: {
		[geneName: string]: {
			[key: string]: any
		}
	}

	/** in mds3 tk view and gdc cnv tool, when number of segments from view region exceeds this cutoff, it's piled up into density view to speed up
	overrides default 1000
	this cutoff does not apply to other uses beyond mds3 tk, including matrix and geneVariant
	*/
	densityViewCutoff?: number

	/** this cutoff is applied in ds.queries.cnv.get(), in that up to this number of segments will be returned
	overrides default 10k
	this applies to matrix, geneVariant, and mds3 tk
	*/
	maxReturnCutoff?: number
}
/** ITDs */
type ITDQuery = QuerySampleTypes & {
	/** file is bgzipped with a header line and columns:
	1. chr
	2. start, 0-based
	3. stop
	4. { "sample": "3332"}
	*/
	file: string
	get?: (param: any) => void
}
/** splice junction */
type JunctionQuery = {
	/** file is bgzipped with a header line and columns
	1. chr
	2. start, 0-based
	3. stop
	4. strand
	5. info {}
	6- samples. when present, the fields are read count, and optional event percentage joined by ;
	*/
	file: string
	/** list all junctions, occurrence and median read count from a region */
	listJunctions?: (param: any, keepLst?: any) => Promise<any>
	/** retrieve sample-level read counts for junction numeric terms */
	get?: (param: any) => Promise<any>
	/** comma-joined junction types to be hidden by default */
	hiddentypes?: string
	/** default min read count to filter samples */
	readcountCutoff?: number
	/** unique list of sample types of the junction file's samples, set at init */
	sampleTypes?: number[]
	/** intron clusters of these junctions, for differential splicing analysis */
	cluster?: JunctionClusterQuery
	/** the notable splice events of each sample, for the RNA splicing tile of sample view */
	sampleEvents?: JunctionSampleEventsQuery
}

type JunctionSampleEventsQuery = {
	/** folder of one text file per sample of the junction file, named by the sample name: a `#format=sampleSpliceEvents/1`
	line and `#key=value` lines of how the events were chosen (SampleSpliceEventCriteria), a header line, then one
	tab-separated row per event, the most notable first, with the columns of SampleSpliceEvent. A sample without notable events has a file without rows; a sample
	without a file has no events to show */
	folder: string
}

type RnaseqGeneCount = {
	/** HDF5 file. absent when the ds builds the matrix on demand */
	file?: string
	/** ds-supplied on-demand builder, for datasets with no static counts file (gdc assembles one
	 * from open-access STAR-Counts files). called by the DE route only after the sample groups are
	 * resolved, since the matrix is built for exactly the samples in the two groups. returns the
	 * h5 path plus the samples that actually landed in it, which may be fewer than requested, and the
	 * number of genes in it, which the DE route needs to check the run fits in memory (unchecked without). */
	buildCountsFile?: (
		samples: string[],
		q: any
	) => Promise<{ file: string; samples: string[]; genes?: number; countsFiles?: CountsFilePreview }>
	/** describe the counts files behind a run without building it, so preAnalysis can tell the user
	 * which files back the cohort and how much of the fetch is already cached. costs one metadata
	 * query and no downloads. only for datasets with buildCountsFile; may throw, and the DE route
	 * treats a throw as "no preview" rather than a failed pre-analysis. */
	previewCountsFiles?: (samples: string[], q: any) => Promise<CountsFilePreview>
	/** max samples one DE run may compare, when lower than maxDESampleCutoff (500, in #shared), the limit of every
	 * dataset. reported during preAnalysis so the client can warn before the user submits, and enforced by the
	 * DE route before a run (and by a buildCountsFile that checks it itself) */
	maxSamples?: number
	/** DE method preselected in the client's method radio. only reorders the options — every method
	 * stays selectable. omit to keep the client's own ordering (edgeR first) */
	defaultMethod?: 'wilcoxon' | 'edgeR' | 'limma'
	/** sample names present in the counts matrix. may be a getter on api-backed datasets whose
	 * sample list is populated asynchronously after launch */
	allSampleSet?: Set<string>
}

type JunctionClusterQuery = {
	/** HDF5 file: X[n_samples, n_introns], one sample per row,
	 * introns pre-sorted by cluster with cluster_starts boundaries alongside. */
	file: string
	/** max samples ONE GROUP may contribute to a run, counted after filtering to samples that
	 * actually have splicing data. Defaults to MAX_SAMPLES_PER_GROUP (250) in the route. */
	maxSamplesPerGroup?: number
	/** filled at init from the h5 */
	allSampleSet?: Set<string>
}

/** the metabolite query */
export type MetaboliteIntensityQuery = {
	/** metabolite-by-sample matrix file */
	file: string
	/** sample integer ids, populated on init from the file header */
	samples?: number[]
	/** _metabolites,used to dynamically built cache of metabolite names to speed up search */
	_metabolites?: string[]
	/** dynamically added on init */
	get?: (param: any) => void
	/** dynamically added on init */
	find?: (param: string[]) => void
	/** dynamically added on init */
	getTopTerms?: (param: any) => any
	/** bins cache, created on init. A Map, not a plain object: keyed by dataset-derived content
	 * with no reserved-name concerns. */
	metaboliteIntensity2bins?: Map<string, any>
}

/** the proteomics query */
type ProteomeFilter = {
	columnIdx: number
	columnValue: string | number
}

type ProteomeCohortConfig = {
	/** case/control sample filters over the abundance db: used for sample lists, sample
	 *  counts and per-sample values (violins, clustering) — never for statistics */
	controlFilter: ProteomeFilter[]
	caseFilter: ProteomeFilter[]
	/** precomputed differential-abundance file (acc, identifier, gene, log2FC, FDR[, pValue]),
	 *  the single source of every fold change and significance */
	DAPfile: string
	/** display attributes for the sample-set catalog and plots; `placeholder: true` marks a
	 *  stand-in sample set (not real data), drawn distinctly until the real data arrives */
	catalog?: { [columnKey: string]: string | number | boolean }
	/** age/progression trajectory membership. Cohorts sharing `series` form one ordered series;
	 *  `value` is the numeric x-axis position (e.g. months) giving true spacing; `label` is the tick text. */
	trajectory?: { series: string; value: number; label: string }
	/** static QC figures shown in the Data quality views, in display order (needs
	 *  queries.proteome.dataQuality) */
	qcFigures?: DataQualityFigure[]
}

export type DataQualityFigure = {
	/** tp-relative image path, fetched through the img route */
	file: string
	/** caption shown above the figure */
	title: string
}

type ProteomeAssayConfig = {
	columnIdx: number
	columnValue: string | number
	proteomeLabel?: string
	cohorts: {
		[cohortName: string]: ProteomeCohortConfig
	}
	/** optional PTM type for PTM assay type */
	PTMType?: string
	/** optional specific mclass override for PTM assay type */
	mclassOverride?: Mclass
}

/** Selects proteome cohorts by organism/assay and their catalog metadata. Every given
 *  condition must hold: `catalog` values equal, `with` keys present (non-empty), `without`
 *  keys absent. */
export type ProteomeCohortMatch = {
	organism?: string
	assay?: string
	catalog?: { [catalogKey: string]: string }
	with?: string[]
	without?: string[]
}

export type ProteinViewTileConfig = {
	/** renderer key: crossDisease | insoluble | brainRegions | mouseModels | cellTypes |
	 *  plaque | multiomicRank | concordance | ptm */
	key: string
	title: string
	subtitle: string
	/** cohorts feeding this tile; a cohort goes to the first tile (in array order) it matches */
	cohortMatch?: ProteomeCohortMatch
	/** key of another tile whose entries are the reference side of a paired tile (e.g. the
	 * whole-proteome tile for the insoluble dumbbell); paired by cohort name */
	referenceTile?: string
	/** axis titles for tiles with a categorical/age x axis (mouseModels, plaque) */
	xLabel?: string
	yLabel?: string
	/** concordance tile: cohort pairs to scatter against each other. A side with ageVaries
	 *  additionally matches catalog.ageGroup against the selected age (defaultAge first). */
	pairs?: {
		key: string
		label: string
		x: ProteomeCohortMatch & { label: string; ageVaries?: boolean }
		y: ProteomeCohortMatch & { label: string; ageVaries?: boolean }
	}[]
	defaultAge?: string
	/** footnote shown in the expanded tile */
	note?: string
}

export type ProteinViewConfig = {
	/** disease code → display; key order is the axis order. specificityControl entries
	 *  (e.g. psychiatric controls) render muted after a separator */
	diseases?: { [code: string]: { name: string; label?: string; specificityControl?: boolean } }
	/** header over the specificityControl group in the cross-disease tile */
	specificityControlLabel?: string
	/** model → color; key order is the legend/column order */
	models?: { [model: string]: { color?: string } }
	/** cell type → optional footnote; key order is the row order */
	cellTypes?: { [cellType: string]: { note?: string } }
	tiles: ProteinViewTileConfig[]
}

/** one candidate value for a sunburst ring: a catalog key or a constant, optionally gated by a
 *  cohortMatch rule. The first candidate that matches and yields a value wins. */
export type ProteomeSunburstLevelValue = { key?: string; const?: string; when?: ProteomeCohortMatch }

/** one sunburst stat box. count: number of sample sets; sum: total of a numeric catalog field
 *  (null when no sample set carries it); distinct: number of distinct values of a catalog
 *  field. `where` limits which sample sets are counted. */
export type ProteomeSunburstStat = {
	label: string
	kind: 'count' | 'sum' | 'distinct'
	key?: string
	where?: ProteomeCohortMatch
}

export type ProteomeCohortSunburstConfig = {
	/** rings, inside out; a ring with no value for a cohort is skipped for that cohort */
	levels: { name: string; values: ProteomeSunburstLevelValue[] }[]
	/** leaf label: the non-empty values of `keys` joined; if none, `fallbackKeys`; if none, the cohort key */
	leafLabel: { keys: string[]; fallbackKeys?: string[] }
	/** base colour per first-ring value; others get a default palette */
	colors?: { [value: string]: string }
	/** stat boxes above the selection panel, computed over the sample sets under the centre */
	stats?: ProteomeSunburstStat[]
	/** catalog keys whose values must agree across a selection (e.g. species + data type):
	 *  once one sample set is selected, only those of the same kind can be added */
	selectionKind?: { keys: string[] }
}

export type ProteomeAbundanceQuery = {
	/** database file path */
	dbfile?: string
	/** assay used as the total-protein baseline for protein-abundance adjustment of the
	 *  PTM assays. Must be a configured assay for the organism (typically the whole-proteome
	 *  assay). Used by both the bubble heatmap and the Protein View PTM lollipop. When
	 *  omitted, no adjustment/normalization is offered. */
	proteinReferenceAssay?: string
	/** Protein View study-tile config: the dataset's vocabulary (diseases, models, cell
	 *  types) and the ordered tiles with the cohort-routing rule feeding each. Without it
	 *  the Protein View shows only the overview volcano and PTM track. */
	proteinView?: ProteinViewConfig
	/** Brain-region visualization config: powers the Brain Regional Proteome chart
	 *  and the Protein View sample-distribution panel */
	brainRegions?: {
		organism: string
		assay: string
		diseases: string[]
		regions: { [code: string]: string }
		/** Column index in proteome_abundance carrying the disease value */
		diseaseColumnIdx: number
		/** Column index in proteome_abundance carrying the brain-region value */
		regionColumnIdx: number
		/** Optional extra filter values the matched cohort's caseFilter must include
		 *  (e.g. to restrict cohort lookup to the Brain9 cohort) */
		cohortFilter?: { columnIdx: number; columnValue: string | number }[]
		/** URL of the grayscale brain template image (PNG) */
		templateUrl: string
		/** URL of the traced SVG defining region paths (one `<path id="{code}">` per region) */
		svgUrl: string
		/** Optional intro paragraph shown above the Brain Regional Proteome plot */
		description?: string
		/** Optional map: raw brain_region value in proteome_abundance → configured region code.
		 *  Lets the Protein View sample-distribution panel consolidate raw values (e.g. FG, BM36)
		 *  onto a single region code (TC). Values whose raw form already matches a configured
		 *  region code don't need to appear here. */
		regionValueRemap?: { [rawValue: string]: string }
	}
	/** Bubble Heatmap chart config: a (assays × cohorts) grid of per-site dots per
	 *  isoform, read from the per-cohort DAPfiles. PTM assays render one dot per
	 *  modification site; protein-level assays render one dot. Cells where the cohort
	 *  doesn't exist under the assay are rendered empty. */
	bubbleHeatmap?: {
		organism: string
		/** Row order, top-to-bottom */
		assays: string[]
		/** Column order, left-to-right */
		cohorts: string[]
	}
	cellTypeBubbleHeatmap?: {
		organism: string
		/** the single assay whose cohorts supply the grid, e.g. 'Bulk Whole Proteome' */
		assay: string
		/** cell-type groups, in column-group order, e.g. ['AS','MG1','MG2','MG3','OPC'] */
		cellTypes: string[]
		/** genotypes within each cell-type group, in sub-column order, e.g. ['APPKI','FAD'] */
		genotypes: string[]
		/** timepoints, in row order, e.g. ['4m','8m','16m'] */
		timepoints: string[]
	}
	studyCatalog?: {
		/** table columns, in display order; `key` is the derived/override field name.
		 *  urlBase renders the cell as a link to urlBase+value (e.g. a PubMed ID column) */
		columns: { key: string; label: string; urlBase?: string }[]
		/** column keys exposed as left-rail filters */
		facets: string[]
		/** facet keys rendered as radio buttons instead of checkboxes: exactly one value is
		 *  active at all times (defaulting to the facet's first value), so the catalog table
		 *  never shows rows of two values at once, e.g. human and mouse cohorts */
		singleSelectFacets?: string[]
		/** facets whose values render grouped under the values of a parent catalog key, e.g.
		 *  sampleSource values under their sampleType. A parent checkbox toggles all of its
		 *  child values; `labels` renames parent values for display (e.g. plural headings) */
		nestedFacets?: { [facet: string]: { parent: string; labels?: { [parentValue: string]: string } } }
		/** value display order per facet (or nested-facet parent) key; unlisted values sort
		 *  after the listed ones, alphabetically */
		facetValueOrder?: { [key: string]: string[] }
	}
	/** zoomable sunburst of the sample sets (cohortSunburst plot) */
	cohortSunburst?: ProteomeCohortSunburstConfig
	/** Data quality: enables the QC views; the figures are listed per cohort (qcFigures) */
	dataQuality?: {
		/** intro text above the figures */
		description?: string
	}
	/** organism-keyed structure (new format) */
	organisms?: {
		[organism: string]: {
			overlayTerm: BaseTerm
			columnIdx: number
			columnValue?: string
			/** genome assembly name for this organism, e.g. 'hg38' or 'mm10' */
			genomeName?: string
			assays: {
				[assayName: string]: ProteomeAssayConfig
			}
		}
	}
	/** flat assays structure (legacy format) */
	assays?: {
		[assayName: string]: ProteomeAssayConfig
	}
	samples?: number[]
	/** _proteins,used to dynamically built cache of protein names to speed up search */
	_proteins?: string[]
	get?: (param: any) => void
	find?: (param: string[]) => void
	bins?: { [index: string]: any }
	/** set of control sample IDs returned from get() query */
	controlSampleIds?: Set<string>
}

/** the geneExpression query
{ file:string }
{ get } // ds supplied get
*/
export type GeneExpressionQuery = {
	/** either ds-supplied or dynamically added getter */
	get?: (param: any, ds: any) => void
	/** bgzip-compressed, tabix-index file.
	first line must be "#chr \t start \t stop \t gene \t sample1 \t ..."
	(required when src=native and no ds-supplied getter)
	*/
	file?: string
	/** dynamically added during server launch, list of sample integer IDs from file */
	samples?: number[]
	/** unique list of sample types present in .samples[] */
	sampleTypes?: any[]
	/** dynamically added flag during launch */
	nochr?: boolean
	/** This dictionary is used to store/cache the default bins calculated for a geneExpression term
	 * when initialized in the fillTermWrapper. A Map, not a plain object: keyed by dataset-derived
	 * content with no reserved-name concerns. */
	geneExpression2bins?: Map<string, any>
	/** gene expression unit (e.g. 'FPKM') */
	unit?: string
}

/** Isoform expression query — either .get() or .file is needed.
 *  availableItems is populated at startup from the HDF5 item dataset
 *  so the client can filter isoform selection lists. */
export type IsoformExpressionQuery = {
	/** ds-supplied or dynamically added getter */
	get?: (param: any, ds: any) => void
	/** HDF5 file with ENST IDs as row keys */
	file?: string
	/** dynamically added during server launch, list of sample integer IDs from file */
	samples?: number[]
	/** cache for default bins per isoform. A Map, not a plain object: keyed by dataset-derived
	 * content with no reserved-name concerns. */
	geneExpression2bins?: Map<string, any>
	/** expression unit (e.g. 'TPM') */
	unit?: string
	/** ENST IDs available in the HDF5 file, populated during server validation */
	availableItems?: string[]
}

export type SingleCellGeneExpression = {
	/** path to HDF5 files. for now only HDF5 is supported.
	each is a gene-by-cell matrix for a sample, with ".h5" suffix. missing files are detected and handled.
	REQUIRED unless the ds supplies get(); enforced at runtime in validateGeneExpressionNative() */
	folder?: string
	/** ds-supplied, or added on init() by validateGeneExpressionNative().
	q is the caller's own request object, forwarded (not reconstructed) so the getter can read auth
	and abort off it -- the gdc getter passes q to ds.getHostHeaders() and would otherwise build
	unauthenticated headers. sample and gene are explicit since callers query by a term's sample/gene,
	which is not the request's. */
	get?: (q: any, sample: any, gene: string) => any
	/** the sample's assay type and, when panel-based, its assayed gene list;
	added on init() by validateGeneExpressionNative(). The store's own 'assay'
	attribute declares the type per sample: panel samples get their gene list
	served for search boxes, whole-transcriptome samples stay on the genome
	gene db */
	listGenes?: (sample: any) => Promise<{ assay: 'panel' | 'wholeTranscriptome'; genes?: string[] }>
	/** cached gene exp bins, seeded on init() in validate_query_singleCell(). A Map (not a plain
	 * object): both levels are keyed by dataset-derived values with no reserved-name concerns,
	 * since a Map key is never coerced through the object property system. */
	sample2gene2expressionBins?: Map<string, Map<string, any>>
	/** gene expression unit (e.g. 'FPKM') */
	unit?: string
	/** Label for plot buttons, title, etc. */
	label?: string
}

export type SingleCellSamples = {
	/** logic to decide sample table columns (the one shown on singlecell app ui, displaying a table of samples with sc data)
	a sample table will always have a sample column, to show sample.sample value
	- use uiLabels.Sample to customize the name of the first column
	- the other two properties allow to declare additional columns to be shown in table, that are for display only
	when sample.experiments[] are used, a last column of experiment id will be auto added
	*/
	/** any columns to be added to sample table. each is a term id, limited to categorical/numeric dictionary terms */
	sampleColumns?: { termid: string }[]
	/** used on client but not on ds */
	experimentColumns?: { label: string }[]
	/** getter function to return list of samples with single-cell data
	is either ds-supplied, to enclose ds-specific query details (gdc)
	or is missing, to be added at launch with built-in logic (samples are found by looking through singleCell.data.plots[].folder)
	*/
	get?: (q: any) => any
	/** extra label to show along with sample, must be a term id as in sampleColumns[] and allow to retrieve value from sample object */
	extraSampleTabLabel?: string
	getFilteredSingleCellSamples?: (q: TermdbSingleCellSamplesRequest, includeMeta: boolean) => any
	/** server-only cache for single-cell sample and meta-result mappings */
	sampleMappingCache?: {
		sampleIntIds: Set<any>
		sampleIntId2Name: Map<any, string>
		sampleName2IntId: Map<string, any>
		metaIdMap: Map<string, Map<string, string>>
		metaResultNames: Set<string>
	}
}

export type SingleCellDEgenes = {
	/** termId = Column name.
this must be the colorColumn from one of the plots. In the client app, as soon as the plot data loads and maps renders, client finds the cell groups based on this columnName value, and shows a drop down of these groups on UI. user selects a group, and passes it as request body to backend to get DE genes for this group
*/
	termId: string
	/** must be ds-supplied; DEgenesRoute.ts throws if missing */
	get?: (q: any) => any
}

type ColorColumn = {
	/** 0-based column number in the tabular file. Absent for a column that is computed, see getValue() */
	index?: number
	/** for a column that is not in the file: the value of a cell, from the fields of its row in the
	file; '' for no value. Added on init(), e.g. the pathway columns from the ligand-receptor results
	(server/src/singleCell/lrPathwayColumns.ts) */
	getValue?: (row: string[]) => string
	/** the name to draw on the plot for a cell, from the fields of its row in the file; undefined for
	none. With it, each name is drawn once, at the median position of the cells that have it, when the
	cells are colored by this column. All columns of a plot that have it must give the same names */
	labelOf?: (row: string[]) => string | undefined
	/** awaited before getValue() is used in a request, to load what it needs */
	prepare?: () => Promise<void>
	/** set on a pathway column from the ligand-receptor results: the pathway, and whether the value is of
	what the cell group sends, receives, or both. Copied to the term of the column */
	lrPathway?: { pathway: string; role: 'both' | 'send' | 'receive' }
	/** name of the column */
	name: string
	/** column values (categories) to color mapping */
	colorMap?: { [index: string]: string }
	aliases?: { [index: string]: string }
	/** type of the column, e.g., 'numeric' */
	type?: string
}

/** defines a tsne type of plot for cells from one sample */
export type SingleCellPlot = {
	/** value is display as plot name on ui and also used as identifier for a plot, must be unique */
	name: string
	/** folder in which per-sample files are stored.
	- each file is a tabular text file with all cells (rows) from that sample. each file is named by the sample and includes optional suffix
	- folder must only contain per-sample files! files with names that cannot be matched to sample will crash dataset. this improves debugging

	all files must have same set of columns:
	- 1st column is cell barcode
	- x/y coordinate column number is defined in coordsColumns{x,y} below
	- additional columns for cell annotations, corresponds to colorColumns

	REQUIRED unless the ds supplies data.get(); enforced at runtime in validateDataNative()
	*/
	folder?: string
	coordsColumns: CoordColumns
	/** optional suffix to locate the file for a sample, via ${folder}/${sampleName}${fileSuffix}
	assumes that file name always start with sample name.
	if not introduce filePrefix
	*/
	fileSuffix?: string
	/** list of columns in tabular text file that define cell categories and can be used to
	 * color the cells in the plot. must have categorical values.
	 *
	 * If .isMetaResult is true, array must include a sample column.
	 */
	colorColumns: ColorColumn[]
	/** Columns in text file containing cell type annotations, of a meta analysis result. The fraction
	 * of each cell type among the cells of a sample becomes a dictionary term, see
	 * SingleCellData.addCellTypeFractionTerms() */
	cellTypeColumns?: CellTypeColumn[]
	/** if true the plot is shown by default. otherwise hidden.
	 * Old implementation. Maybe deleted when singleCellPlot is deprecated.*/
	selected?: boolean
	/** Plot is a meta analysis result and treated differently in the UI */
	isMetaResult?: boolean
	/** optional for meta analysis result plots. May define the "sampleId" for the
	 * server requests. If not provided, the file name or the plot name with the
	 * spaces replaced with '_' is used. */
	sampleId?: string
	/** for a meta analysis result plot: the set of ligand-receptor results that the samples of its cells are of,
	 * when that is not queries.singleCell.LR but the separate set of the spatial samples. Such a plot gets no
	 * pathway color columns, which are of LR. It says which set the plot is of whether or not the set has a
	 * summary for the plot */
	lrSet?: 'spatialLR'
	/** Col index for the cell id. Default 0. */
	cellIdx?: number
}

export type CellTypeColumn = {
	/** 0-based column number in the text file */
	index: number
	/** Map between cell type and cell type label. When given, only these cell types become terms, in
	 * this order and named by the label, and each must be in the column. Otherwise every cell type of
	 * the column becomes a term, sorted and named by the cell type. */
	cellType2label?: Map<string, string>
}

export type CoordColumns = {
	/** 0-based column number for x coordinate */
	x: number
	/** 0-based column number for y coordinate */
	y: number
}

export type SingleCellData = {
	/** when a sample has multiple tsne plots, this flag allows allows all plots to share one cell type legend */
	sameLegend?: boolean
	/** name of ref cells? */
	refName?: string
	/** ds-supplied, or added on init() by validateDataNative() */
	get?: (q: any) => any
	/** width and height of the plots */
	settings?: { [key: string]: any }
	/** In development
	 * Replacing colorColumns in plot objs.*/
	twLst?: object[]
	/** available tsne type of plots for each sample */
	plots: SingleCellPlot[]
	/** function for adding the cell type fraction terms of one cell type column to dictionary. called
	 * once for each of plot.cellTypeColumns[] */
	addCellTypeFractionTerms?: (terms: any[], ds: any, column: CellTypeColumn) => void
	/** created on init for meta analysis plots
	 * <plotName(i.e metaResultID), <cellId, sampleId >> */
	metaIdMap?: Map<string, Map<string, string>>
}

export type SingleCellQuery = {
	/** UI related settings */
	scApp?: {
		/** disable specific plots in the UI.
		 * This is specifically for the GDC. In the future
		 * maybe able to use defined/derived enabled chart types
		 * to turn on/off plot buttons. */
		disabledPlots: string[]
	}
	/** methods to identify samples with singlecell data,
	this data allows client-side to display a table with these samples for user to choose from
	also, sampleView uses this to determine if to invoke the sc plot for a sample
	*/
	samples: SingleCellSamples
	/** defines tsne/umap type of clustering maps for each sample
	 */
	data: SingleCellData
	metaResults?: SingleCellMetaResult[]
	/** defines available gene-level expression values for each cell of each sample */
	geneExpression?: SingleCellGeneExpression
	/** Precomputed top differentialy expressed genes for a cell cluster, against rest of cells */
	DEgenes?: SingleCellDEgenes
	/** supplies per-sample images. will create a new tab on the ui. one image per sample */
	images?: SCImages
	/** Created on mds.init() from colorMap and alias within each plot. */
	terms?: object[]
	pseudobulk?: SingleCellPseudobulk
	/** ligand-receptor cell-cell communication of each sample */
	LR?: SingleCellLR
	/** a second, separate set of ligand-receptor results: of the spatial samples of the dataset (queries.w2), which
	are of another assay than the samples of LR and have their own cell groups. A sample is in one set only.
	The set gives each of its samples its result (the chord plot), and a meta result of data.plots[] its summary;
	it has no matrix, so the ligandReceptor terms of the dataset are of LR alone */
	spatialLR?: SingleCellLR
}

/** Ligand-receptor (L-R) cell-cell communication inferred from the scRNA data of each sample, e.g. by
CellChat. For a directed pair of cell groups (sender -> receiver) in a sample, an L-R interaction has a
communication probability and a p-value.
A group is a set of cells that the method treated as one sender or receiver. Groups have two levels: a
lineage-level group, and for some lineages its subtypes. The method was not run on a pair of a lineage
that has subtypes with a subtype, so there are no values for such a pair.
The files are made by sjpp/utils/cellchat/ */
export type SingleCellLR = {
	/** name of the method that produced the results, for display, e.g. 'CellChat' */
	method: string
	/** label of the value, for axes and tooltips. default 'Communication probability' */
	valueLabel?: string
	/** for display only: the p-value cutoff applied when the files were built */
	pvalueCutoff?: number
	/** for display only: a cell group with fewer cells than this in a sample was not analysed */
	minCellsPerGroup?: number
	/** tsv with header, one row per interaction. columns:
	interaction (id), name (display label), ligandGenes, receptorGenes (comma-joined gene symbols),
	pathway, annotation, evidence. other columns are ignored */
	interactionFile: string
	/** tsv with header: sample, group, parent, cells. one row per cell group that was analysed in a
	sample. parent is the lineage-level group that a subtype belongs to, and is empty for a
	lineage-level group. this file defines which samples have results, and the group hierarchy; a
	group absent for a sample was not analysed there, which is different from no communication */
	groupFile: string
	/** per-sample result at <folder>/<sample><fileSuffix>: tsv with header
	source, target, interaction, prob, pval; significant rows only.
	A meta result of data.plots[] (isMetaResult) may have a file too, named by its sampleId. It is a
	summary over the samples of the cohort and not a result of the method, so it has no p-value: its
	header is source, target, interaction, prob, samples, samplesAnalysed. prob is the mean over the
	samples in which both groups were analysed (samplesAnalysed), and samples is how many of those have
	the interaction as significant. Such a file must not have a pval column */
	folder: string
	fileSuffix: string
	/** display overrides by group name; a group without one is shown by its name and a default color */
	groups?: { [group: string]: { label?: string; color?: string } }
	/** the lineage-level group that a cell of a meta result plot belongs to, from the fields of its row
	in the plot file; undefined for a cell that is in no group. With it, the meta result plots get a
	numeric color column per pathway and role, see server/src/singleCell/lrPathwayColumns.ts */
	getCellGroup?: (row: string[]) => string | undefined
	/** if true, the names of the lineage-level groups are drawn on a meta result plot that is colored by a
	pathway, each at the median position of the cells of the group. A plot colored by a pathway has no
	legend of the cell groups, so the names tell which cells are which. Needs getCellGroup() */
	groupNamesOnPlot?: boolean
	/** the pathway by which a meta result plot is colored when it is opened; without it the plot opens
	colored by its first color column. Needs getCellGroup() */
	defaultPathway?: string
	/** sample-by-feature HDF5 matrices over the cohort, in the item/samples/matrix layout. with them
	the dataset has ligandReceptor terms, see the type LigandReceptorTerm.
	an item is 'source|target|feature', where feature is an interaction id, a pathway name, or for
	aggregate 'count' or 'weight'. a value is NaN when either group was not analysed in the sample,
	and 0 when both were and the feature was not significant */
	matrix?: { [featureType in LRFeatureType]?: string }

	/** added on init() by validateLR(): the result of one sample, by sample name; null when the sample
	has no result */
	getSample?: (sample: string) => Promise<SingleCellLRSampleData | null>
	/** added on init() from groupFile: the cell groups of each sample with a result, by sample name */
	sample2groups?: Map<string, LRSampleGroup[]>
	/** added on init() from groupFile and groups{}: every group, lineage-level groups first, for the client */
	groupLst?: LRGroup[]
	/** added on init() from interactionFile; key is interaction id */
	interactions?: Map<string, LRInteraction>
	/** added on init() from matrix{}: per feature type, the full path of the file, its items (row names) and
	its samples by name */
	matrixInfo?: { [featureType in LRFeatureType]?: { file: string; items: Set<string>; samples: Set<string> } }
	/** added on init() when there is a matrix: the values of ligandReceptor terms by sample, as the getters
	of the other numeric non-dictionary term types; term2sample2value is keyed by tw.$id */
	get?: (param: any) => Promise<any>
	/** added on init() when there is a matrix: the features of a feature type that the matrix has between two
	cell groups, for choosing the feature of a ligandReceptor term */
	listFeatures?: (featureType: LRFeatureType, source: string, target: string) => Promise<LRFeature[]>
	/** added on init() when there is a matrix: sample types of the samples in the matrix files */
	sampleTypes?: number[]
}

/** a cell group of the dataset */
export type LRGroup = {
	name: string
	/** the lineage-level group of a subtype; absent for a lineage-level group */
	parent?: string
	label?: string
	color?: string
}

/** a cell group analysed in a sample */
export type LRSampleGroup = {
	name: string
	/** the lineage-level group of a subtype; absent for a lineage-level group */
	parent?: string
	/** number of cells of the group in the sample */
	cells: number
}

export type LRInteraction = {
	/** display label, e.g. 'TGFB1 - (TGFBR1+TGFBR2)' */
	name: string
	ligandGenes: string[]
	receptorGenes: string[]
	pathway: string
	/** kind of signaling, e.g. 'Secreted Signaling', 'Cell-Cell Contact' */
	annotation?: string
	evidence?: string
}

/** a feature of a feature type between two cell groups: a row of the matrix of the feature type */
export type LRFeature = {
	/** an interaction id, a pathway name, or one of LRAggregateFeatures */
	feature: string
	/** of an interaction: its display label and its pathway */
	name?: string
	pathway?: string
	/** number of samples of the matrix in which both cell groups were analysed */
	samples: number
	/** number of those samples in which the value is above 0, i.e. the feature is significant */
	detected: number
}

export type SingleCellLRSampleData = {
	/** the set that the result is of, when it is not queries.singleCell.LR: the settings of that set (its cell
	groups, method and cutoffs) are the ones to show the result with */
	resultSet?: 'spatialLR'
	groups: LRSampleGroup[]
	/** the significant entries of the sample */
	rows: LRSampleRow[]
	/** true when this is a summary over the samples of the cohort (a meta result) and not the result of one
	sample: rows[] have samples and samplesAnalysed, and no pval */
	isSummary?: true
	/** the interactions of rows[], by interaction id */
	interactions: { [interaction: string]: LRInteraction }
}

export type LRSampleRow = {
	/** sender group */
	source: string
	/** receiver group */
	target: string
	/** interaction id */
	interaction: string
	/** of a summary: the mean over samplesAnalysed, a sample without the interaction counting as 0 */
	prob: number
	/** p-value of the method. Absent in a summary, which has none */
	pval?: number
	/** only in a summary: number of samples in which the interaction is significant */
	samples?: number
	/** only in a summary: number of samples in which both groups were analysed */
	samplesAnalysed?: number
}

export type SingleCellMetaResult = {
	/** identifier */
	name: string
	/** tsv file
	- 1st column is cell barcode
	- x/y coordinate column number is defined in coordsColumns{x,y} below
	- additional columns for cell annotations, corresponds to colorColumns
	- must have a column for sample name, to identify which sample the cell is from
	*/
	file: string
	/** gene exp h5 file */
	geneExpFile?: string
	/** 0-based column number for x/y coordinate for this plot */
	coordsColumns: { x: number; y: number }
	colorColumns: ColorColumn[]
}

export type SCImages = {
	/** folder where the per-sample image files are stored, as "SCImages/<folder>/<sample>/<fileName>" */
	folder: string
	/** see above */
	fileName: string
	/**Used to name the image tab in the single cell plot */
	label: string
}

export type SingleCellPseudobulk = {
	/** type can be 'geneExpression', 'dnaMeth', etc. that aligns to an assay */
	[assayType: string]: {
		/** termId should match a scct termId, if it exists. If not, this is a
		 * placeholder. This term will be in a term collection with memberId == termId */
		[termId: string]: {
			folder: string
			/** '[*]Ext denotes the file extension for the corresponding data file
			 * The actual file path is [folder]/[termId.value[i]]/[*Ext]*/

			/** Values are average of per-cell log1p values, used for term */
			meanExt: string
			/** values are sum of umi count when present */
			totalExt?: string
			/** Percentage of cells with the term (e.g. gene) expressed */
			percentExt?: string
			/** Categories should match the values created for the scct termId above,
			 * if exists. Each one in this instance becomes a numeric term.
			 *
			 * The numeric terms (categories) are member terms of the resulting
			 * term collection created by the user. */
			categories?: {
				/** Index matches the file name(s) */
				[index: string]: {
					/** Label should be the human-readable name for this category */
					label?: string
					/** Color should be the predefined color for rendering */
					color?: string
				}
			}
		}
	}
}

/** genome browser LD track */
type LdQuery = {
	/** (server-side) optional access rule, same contract as NIdata.checkDataAccess: receives the route query
	(auth info at q.__protected__) and returns false to deny. The routes of an LD track and of the LD overlay
	call it before reading a track. When undefined, the route of an LD track reads a track only for a request
	with the login of the dataset, when the dataset has one; a dataset whose LD tracks need no login has a
	function that returns true. */
	checkDataAccess?: (q: any) => boolean
	/** each track obj defines a ld track */
	tracks: {
		/** for displaying and identifying a track. must not duplicate */
		name: string
		/** relative path of ld .gz file. The client is given the name of the track, and not this path */
		file: string
		/** dynamically added */
		nochr?: boolean
		/** if to show by default */
		shown: boolean
		/** max range allowed to show data */
		viewrangelimit: number
	}[]
	/** color scale when LD is used to overlay on variants of a locus  */
	overlay: {
		/** color for r2 value 1 */
		color_1: string
		/** Color for r2 value 0 */
		color_0: string
	}
}

/** one more multiple sets of genome-wide plots per sample, e.g. dna meth probe beta values. the plot has a Y axis and shows all chromosomes. each key is one set of such plot. there could be multiple sets */
type SingleSampleGenomeQuantification = {
	[index: string]: {
		/** description of this data */
		description: string
		/** min value of Y axis */
		min: number
		/** max value of Y axis */
		max: number
		sample_id_key: string
		/** folder path of data files per sample */
		folder: string
		/** plot color for positive values */
		positiveColor: string
		/** plot color for negative values */
		negativeColor: string
		/** optionally, link the plot to singleSampleGbtk, in that clicking on the plot will luanch a detailed block view defined by singleSampleGbtk */
		singleSampleGbtk?: string
	}
}

/** single sample genome browser track. each key corresponds to one track. currently hardcoded to "<sampleId>.gz" bedgraph files in the folder  */
type SingleSampleGbtk = {
	[index: string]: {
		/** description of this data */
		description: string
		/** min value of Y axis */
		min: number
		/** max value of Y axis */
		max: number
		/** */
		sample_id_key: string
		/** folder path of data files per sample */
		folder: string
	}
}

export type SpatialQuery = {
	/** spatial (Xenium) images root: folder/<sample_id>/<imageName>/ holds one
	 * image per subfolder, containing the slide and its annotation files,
	 * located by the *FileSuffix fields (matched with endsWith) */
	folder?: string
	/** plain whole-slide images root: wsiFolder/<sample_id>/<imageName>/
	 * holds one image per subfolder, containing that image's slide file */
	wsiFolder?: string
	/** sequence-based (Visium) spatial root, method=sequence: sequenceFolder/<sample_id>/<imageName>/
	 * holds the tissue image (sequenceImageSuffix) and the consolidated .h5ad (found by spatialDataFileSuffix,
	 * default '.h5ad'): counts, spot positions (obsm/spatial), optional obsm/cell_type_proportions */
	sequenceFolder?: string
	/** suffix of the sequence-based tissue image (png, jpg or jpeg); default 'tissue_hires_image.png' */
	sequenceImageSuffix?: string
	/** suffix of the spatial slide file (e.g. 'morphology.ome.tif'); an image
	 * subfolder without it is skipped. Required with folder */
	tiffFileSuffix?: string
	/** suffix of the consolidated spatial .h5ad (expression X, obs cell_type,
	 * uns cell/nucleus boundary polygons) — the single source of an image's
	 * boundaries, annotations and expression. Required for the spatial
	 * overlays; an image folder without one shows the bare slide */
	spatialDataFileSuffix?: string
	/** optional override for the spatial viewer's default gene overlay
	 * (comma-separated). Gene names are discovered from the h5ad at
	 * runtime; this value is filtered to genes actually present there, and
	 * when absent (or naming only absent genes) the file's first gene is the
	 * default. The burger menu can always override it. */
	geneExpression?: string
	/** default: show boundary strokes only in the n most zoomed-in levels */
	annotationLevel?: number
	/** default: fill cells by their annotated cell_type.
	 * The burger menu can always override it. */
	cellTypes?: boolean
}
/** (gb=genomebrowser) controls gb chart button menu genesearchbox behavior, 
	add some additional options after a gene is found, and mode of gb launched from the menu

	- "protein":
		genesearchbox only allow searching gene and not coord
		launched gb goes into protein-mode
		this is used for ds with only coding mutations over some protein-coding genes, and only want to show protein view for such
	- "genomic":
		searching either gene/coord will result in coord
		gb will always be in genomic mode
		this is used for ds with genome-wide variants only shown in genomic views, but not protein view
	- none:
		meaning gb can be shown in either protein or genomic mode
		when searching coord, gb goes into genomic mode
		when searching gene, show an option in chart btn menu to select protein or genomic view
	*/
export type GBRestrictMode = 'protein' | 'genomic'

type Mds3Queries = {
	gbRestrictMode?: GBRestrictMode
	snvindel?: SnvIndelQuery
	svfusion?: SvFusion
	cnv?: CnvSegmentQuery
	itd?: ITDQuery
	junction?: JunctionQuery
	/** gene-level cnv, only available on gdc; query by gene symbol, ds must define getter
	 */
	geneCnv?: {
		bygene: {
			get: (q: any) => any
		}
	}
	trackLst?: TrackLst
	/** enables the chat feature of the client's Search tab */
	chat?: boolean
	ld?: LdQuery
	defaultCoord?: string
	singleSampleMutation?: SingleSampleMutationQuery
	NIdata?: NIdataQuery
	swimmer?: SwimmerQuery
	chemicalSensitivity?: ChemicalSensitivityQuery
	geneExpression?: GeneExpressionQuery
	isoformExpression?: IsoformExpressionQuery
	/** single-sample gsea precomputed scores for rnaseq samples, for genesets from geneset db
	requires genome to be equipped with geneset db
	*/
	ssGSEA?: {
		/** path to h5 file, matrix of NES scores. rows are msigdb geneset ids, columns are rnaseq samples */
		file: string
		// in case a genome may have more than 1 geneset dbs, here may specify name of db that this result is based on */
	}
	/** dna methylation beta value matrix
	 */
	dnaMethylation?: {
		/** path to CpG/probe-level h5 file. Optional: powers the dnaMethylation term
		 * type (region picker, violin) and the DMR drill-down. WGBS cohorts may omit
		 * it and supply only .promoter, since a CpG-level matrix at whole-genome
		 * scale is very large. At least one of .file / .promoter / .elements must be set. */
		file?: string
		/** Path template for per-chromosome CpG matrices, holding a literal `{chr}`, e.g.
		 * `files/hg38/mmrf/methylation/cpg/{chr}.h5`. Read by the region (DMR) view only, in
		 * preference to .file and to the element matrices, since per-CpG is the resolution
		 * region calling wants: cCREs are median 316bp/4 CpGs against DMRs of median
		 * 737bp/12 CpGs, so element averaging cannot resolve sub-element structure.
		 *
		 * Sharded rather than one genome-wide file because the analysis fits its eBayes prior
		 * over the whole matrix before subsetting the region — one 28GB file costs ~27s a
		 * request against ~2s for a chromosome. The prior is then pooled per chromosome,
		 * which at ~700k CpGs a shard is ample.
		 *
		 * Deliberately separate from .file, which also backs the dnaMethylation term getter:
		 * that getter reads one matrix and knows nothing about shards. Built by
		 * utils/dnaMeth/build_cpg_matrix.py; startup fills in .cpgChroms from what is on disk. */
		cpgByChr?: string
		/** Chromosomes with a built shard, filled at startup from the files matching .cpgByChr. */
		cpgChroms?: Set<string>
		/** unique list of sample types present in the methylation matrices, set at init */
		sampleTypes?: any[]
		/** dna methylation unit (e.g. 'Average Beta Value'); required with .file.
		 * Also set at init from the element matrix that serves terms when there is no .file,
		 * so the client can label a region term with the unit it will actually receive. */
		unit?: string
		/** How the methylation was measured. Defaults to 'array' when absent, so existing
		 * array-based datasets keep their behavior.
		 *
		 * This is a property of the data, not a preference, and it decides how missingness is
		 * treated. On arrays a missing value is structural — 450K/EPIC/EPIC2 cover different
		 * probe sets, so a sample is missing whole probes for reasons unrelated to its biology,
		 * and imputing is the standard remedy. Under WGBS a missing value only means that
		 * sample-region fell below the depth threshold, which is much rarer and closer to
		 * random; imputing there adds no information and is slightly anticonservative.
		 *
		 * 'wgbs' means per-CpG methylated and unmethylated read counts from whole-genome
		 * sequencing, whatever chemistry converted the DNA. Enzymatic conversion (EM-seq)
		 * gives the same readout as bisulfite, an unmethylated C read as T, so an EM-seq
		 * dataset sets 'wgbs' too and nothing downstream tells the two apart. */
		platform?: 'array' | 'wgbs'
		/** promoter-by-sample matrix, values are average M-value.
		 * Required for differential methylation (termdb/diffMeth). */
		promoter?: {
			/** path to h5 file */
			file: string
			/** unit label for promoter values (e.g. 'Average M-value') */
			unit: string
			/** Label for the element-type picker. Defaults to 'Promoters' when absent. Worth
			 * setting when a dataset also offers cCRE promoter-like elements, since "promoter"
			 * then means two different things -- this entry is the TSS window, the other is the
			 * ~349 bp PLS core -- and their hit counts are not comparable. */
			label?: string
			/** Substring of a sample name marking samples to withhold from differential
			 * methylation. Use when the matrix pools specimen types whose methylomes are
			 * not comparable (e.g. a different tissue compartment), since silently pooling
			 * them makes the compartment difference show up as the contrast. The h5 itself
			 * is untouched; only the set DM draws from shrinks. The startup log reports how
			 * many samples matched, and warns if none did.
			 *
			 * A list withholds every sample matching any of its substrings, each reported on
			 * its own. Use it to name individual samples, e.g. libraries that failed QC. */
			excludeSampleNamesMatching?: string | string[]
		}
		/** Element-class map: one matrix per regulatory-element class. Each entry is a
		 * matrix built by build_element_matrix.py and converted by
		 * createHdf5ForDnaMeth.py; diffMeth.R reads the element class out of the h5
		 * itself, so no per-class code exists anywhere.
		 *
		 * The key is what the client sends as `element_type`. `promoter` above is the
		 * legacy single-class form and stays honoured: a dataset that sets only
		 * `promoter` behaves exactly as before, and a dataset setting `elements` should
		 * include a `promoter` entry so it remains the default. Every entry needs its
		 * own excludeSampleNamesMatching -- the exclusion is a property of the cohort,
		 * not of one matrix, and dropping it on a new class would let the withheld
		 * specimen type contaminate that class's contrasts.
		 *
		 * Note that a matrix may hold more than one class (build_element_matrix.py
		 * --element-classes takes a list); diffMeth.R then reports
		 * element_meta.element_class as 'mixed' and each row carries its own class. */
		elements?: {
			[elementClass: string]: {
				/** path to h5 file */
				file: string
				/** unit label (e.g. 'Average M-value') */
				unit?: string
				/** label for the element-type picker (e.g. 'eQTM blocks (55,336)') */
				label?: string
				/** see promoter.excludeSampleNamesMatching */
				excludeSampleNamesMatching?: string | string[]
				/** Restrict a mixed-class matrix to one element class, so several entries can be
				 * served from ONE h5 rather than one file each. That is what makes cCRE
				 * promoter-like (PLS) and the enhancer classes free to offer: their rows already
				 * sit in the all-cCRE matrix under their own element_class. Comes from this
				 * config, never from the client — the client picks an element_type and the server
				 * decides which file and which class that means. diffMeth.R errors rather than
				 * returning an empty result when the value matches no row. Omit for a matrix that
				 * should be tested whole. */
				element_class?: string
			}
		}
		/** Which `elements` entry answers dnaMethylation TERM queries — a single element's value
		 * per sample, for a violin or scatter — as opposed to differential methylation, which
		 * picks its matrix per request from the client's element_type.
		 *
		 * A term carries coordinates but no element class, so one matrix has to be nominated.
		 * Absent, the resolver prefers the first non-promoter entry and falls back to promoter,
		 * which on a dataset declaring several classes is unlikely to be the intended one. Name
		 * the widest matrix here: a coordinate query against it can return whichever class the
		 * user is pointing at. Ignored when a CpG-level .file is present, since that serves
		 * terms itself. */
		elementForTerms?: string
		/** Which `elements` key differential methylation starts on. Defaults to 'promoter', the
		 * legacy single-matrix behaviour, so a dataset that declares nothing here is unchanged.
		 *
		 * Set it when the dataset's best default is not the legacy promoter matrix — e.g. a cohort
		 * offering both TSS-window promoters and the stricter ENCODE cCRE promoter-like elements,
		 * where the cCRE definition is the one to lead with. The client uses this as the initial
		 * element_type; the user can still switch classes in the picker. May also be 'dmr_scan'
		 * (DMR_SCAN_ELEMENT_TYPE) to open on the genome-wide DMR scan, where the region analysis
		 * can run. */
		defaultElementType?: string
		/** Links between the methylation of a region and the expression of a nearby gene, computed outside the
		 * portal: the Methylation-Expression Links chart draws them along the genome, and from a link opens the
		 * region's methylation by the gene's expression. Read at startup, when a bad file stops the dataset from
		 * loading. */
		expressionLinks?: {
			/** tab-separated file with a header line, one row per link; columns as MethylationLink documents. The links
			 * can be of both directions (rho below and above 0): the chart then offers either one. */
			file: string
			/** the file's rows, set at startup */
			links?: MethylationLink[]
			/** How the links of `file` were found, in a few sentences: the samples, what was tested and the rule that
			 * calls a link. The chart shows it where it explains its links. */
			method?: string
			/** json file of the per-sample values behind the links, as MethylationLinkValues documents. With it, the
			 * chart follows the cohort filter: each link is tested again in the cohort's samples */
			valuesFile?: string
			/** the values file's content, set at startup */
			values?: MethylationLinkValues
			/** a second file of links, in the same format with the columns of a subset: those that a few of the samples
			 * carry, which a correlation across all samples is weak for. The chart offers them as a view of their own. */
			subsetFile?: string
			/** the subset file's rows, set at startup */
			subsetLinks?: MethylationLink[]
			/** What it takes to scan the genome for links again, in any set of samples (rust/src/linkScan.rs, which
			 * documents the file). With it, the chart can show the links found in a cohort, and compare two groups. */
			scan?: {
				/** HDF5 file */
				file: string
				/** the file's layers, each a kind of feature that a region's methylation is linked to, by its key in the
				 * file, with the name to show for it. The first one is the default. */
				layers: Record<string, string>
				/** the names of the file's samples, which a scan can be run in, set at startup */
				samples?: Set<string>
			}
		}
		/** Offer only the genome-wide DMR scan in the differential-methylation class picker: the
		 * element matrices stay configured (they serve terms and the region view's fallback) but
		 * are not offered as classes to test, and the analysis opens on the scan. Requires a matrix
		 * the region analysis can run on. */
		scanOnly?: boolean
	}
	rnaseqGeneCount?: RnaseqGeneCount
	/** Read counts of transcripts, for the isoforms of a differential expression analysis: of their own only when the dataset
	 * has no rnaseqGeneCount, else beside the genes, see sumsToGeneCounts. The layout of rnaseqGeneCount's file, with
	 * transcript ids such as ENST00000269305 as the items. Takes a static file only: buildCountsFile and
	 * previewCountsFiles are not supported for it. */
	isoformExpressionCount?: RnaseqGeneCount & {
		/** The counts of rnaseqGeneCount are the sums of these transcript counts, for the same samples, as when one
		 * quantification gave both files. Differential expression is then of genes and isoforms, by the Wilcoxon test by
		 * default, and offers the plot of gene against isoform fold changes (termdb/geneIsoformDE), where
		 * counts of two tools would show their differences as changes of isoform usage. Set it only after comparing the files. */
		sumsToGeneCounts?: true
	}
	/** Used to create the top mutated genes UI in the gene
	 * set edit ui and data requests. */
	topMutatedGenes?: TopMutatedGenes
	/** get top variably expressed genes */
	topVariablyExpressedGenes?: TopVariablyExpressedGenesQuery
	metaboliteIntensity?: MetaboliteIntensityQuery
	proteome?: ProteomeAbundanceQuery
	geneRanking?: {
		/** key: human-readable label shown in chart-button menu (e.g. "AD multiomics");
		 * value: relative path under tpmasterdir to a TSV ranking file */
		rankings: { [key: string]: string }
		/** column names of modalities to include in the heatmap, in display order */
		modalities: string[]
		/** column holding the integrative (combined) rank, shown as "#n of N" in the Protein View */
		integrativeColumn?: string
		/** extra statistic columns to list per ranking in the expanded Protein View tile */
		statColumns?: string[]
		/** short display label per ranking key (e.g. "AD multiomics" → "AD"); defaults to the key */
		labels?: { [key: string]: string }
		/** intro text shown above the table */
		description?: string
		/** optional override for the chart-menu label; defaults to "Gene Ranking" */
		appName?: string
	}
	singleCell?: SingleCellQuery
	singleSampleGenomeQuantification?: SingleSampleGenomeQuantification
	singleSampleGbtk?: SingleSampleGbtk
	/** w2 whole-slide image plot. All paths are relative to tpmasterdir; samples and
	 * images are discovered from disk, never listed in the dataset. At least one
	 * of folder (spatial) / wsiFolder (plain) is required — a dataset may have
	 * either kind of image, or both. */
	w2?: SpatialQuery
	images?: Images
}

/** non-zoom small images
iamge file to sample mapping is stored in images table
*/
type Images = {
	/** folder where the per-sample image files are stored */
	folder: string
}

/*** types supporting Termdb ***/

type TermIds = {
	[index: string]: string
}

type SelectCohortValuesEntry = {
	keys: string[]
	label: string
	shortLabel: string
	isdefault?: boolean
	note?: string
}

export type SelectCohortEntry = {
	/** subcohort term in db. uses hardcoded type=multivalue */
	term: { id: string; type: string }
	/** Title above the cohort introduction/content in the about tab */
	title?: string
	/** Text above radio cohort options in the about tab. */
	prompt: string
	values: SelectCohortValuesEntry[]
	/** cohort-related static html shown in about tab */
	description?: string
	descriptionByCohort?: { [index: string]: string }
	/** If the description is dependent on the user's role, 
	define this callback to return description based on auth
	returns a static description
	*/
	descriptionByUser?: (auth: any) => string
	/** similar to descriptionByUser but returns an object with one description per cohort,
	about tab will switch description based on user-selected cohort
	*/
	descriptionByCohortBasedOnUserRole?: (auth: any) => object
	/** subtext shown at the very bottom of the cohort/about tab subheader */
	asterisk?: string
	//The profile has clearOnChange. The terms used in the plots are not always the same for the profile.
	//Therefore when switching cohorts, it is necessary to delete the plots opened and the global filter
	clearOnChange?: { [index: string]: boolean }
}

type MissingAccess = {
	message: string
	links: { [index: string]: string }
}

type DataDownloadCatch = {
	helpLink: string
	missingAccess: MissingAccess
	jwt: { [index: string]: string }
}

type ScatterPlotsEntry = {
	name: string
	description?: string
	descriptionShort?: string
	dimension: number
	file: string
	coordsColumns?: { x: number; y: number; z?: number }
	settings?: { [index: string]: any }
	/** by default the dots are called "samples" on the plot, use this to call it by diff name e.g. "cells" */
	sampleType?: string
	/** a termsetting to supply dot color */
	colorTW?: { id: string }
	/** a termsetting to supply dot shape */
	shapeTW?: { id: string } // TODO replace with tw type
	colorColumn?: ColorColumn
	/** provide a sampletype term to filter for specific type of samples for subjects with multiple samples and show in the plot.
e.g. to only show D samples from all patients
this is limited to only one term and doesn't allow switching between multiple terms
*/
	sampleCategory?: {
		/** categorical term like "sampleType" which describes types of multiple samples from the same subject */
		tw: { id: string }
		/** default category */
		defaultValue: string
		/** order of categories */
		order: string[]
	}
}

type Scatterplots = {
	/** 
	if defined:
		ds-supplied getter, arg is clientAuthResult, returns list of plot available for this request based on auth
		here plots[] array is still needed! so on loading a plot the server can find the matching plot by requested name
	if not defined:
		entire plots[] is always send to client
	*/
	get?: (clientAuthResult: any) => ScatterPlotsEntry[]
	/** hardcoded plots. optional when bySample is used, in which case plots[] is generated at init from the folder */
	plots?: ScatterPlotsEntry[]
	/** generate one plot per sample from a folder of tsv files (one file per sample).
	each file is named by its sample and laid out like a regular scatter file: sample, X, Y,
	then any extra columns. the file name is the plot name (the sample id). */
	bySample?: {
		/** folder (relative to tpmasterdir) holding one tsv file per sample */
		foldername: string
		/** number of plot dimensions, defaults to 2 */
		dimension?: number
		/** override which columns hold the coordinates. omit for the standard layout, where loadFile
		 * defaults to { x: 1, y: 2 } (0-based: name in col 0, X in col 1, Y in col 2) */
		coordsColumns?: { x: number; y: number; z?: number }
		/** optional: color every dot (including the reference cloud) by a file column, e.g. subtype.
		 * index is resolved from the header by name when omitted; colorMap optionally fixes category colors */
		colorColumn?: { name: string; index?: number; colorMap?: { [index: string]: string } }
		/** override the default per-plot settings, e.g. { size, refSize } (dot and reference-cloud size) */
		settings?: { [index: string]: any }
	}
}

/** this plot compares correlation of one feature against a bunch of variables across samples
 */
type CorrelationVolcano = {
	/** fixed feature, is one numeric term */
	feature: {
		/** array of allowed term types for feature tw */
		termTypes: string[]
	}
	/** list of numeric variables to be compared against fixed feature*/
	variables: {
		/** later can expand */
		type: 'dictionaryTerm'
		/** when type=dictionaryTerm, is array of numeric term ids */
		termIds?: string[]
	}
}

/** Configurations for box plots */
type BoxPlots = {
	/** If true, allows user to 'remove outliers' from burger menu */
	removeOutliers: boolean
}

type UiLabels = {
	[propName: string]: string | { label: string; [otherAttr: string]: string }
}

type TieBreakerFilterValuesEntry = {
	dt: number
}

type TieBreakerFilter = {
	values: TieBreakerFilterValuesEntry[]
}

type TieBreakersEntry = {
	by: string
	order?: (string | number)[]
	filter?: TieBreakerFilter
}

type SortPriorityEntry = {
	types: string[]
	tiebreakers: TieBreakersEntry[]
}

type SurvivalSettings = {
	/** The max time-to-event to be displayed in plot, hide all the samples with Time-to-Event longer than this maxTimeToEvent */
	maxTimeToEvent?: number
	/** The time unit (years, months, weeks, or days) displayed in the x-axis of survival plot */
	timeUnit?: string
	/** The number of raw survival data's time units that make up one year, e.g., 12 for months */
	numUnitInOneYear?: number
	/** the customized x-axis tick values of survival plot */
	xTickValues?: number[]
}

type RegressionSettings = {
	/** Disclaimer message shown under the cofficient table when
	 * regression type is cox. */
	coxDisclaimer?: string
	/** disable interactions */
	disableInteractions?: boolean
	/** do not offer the cubic spline mode for a numeric independent variable, such as when the server has no R */
	disableSpline?: boolean
	/** hide type III statistics table in results */
	hideType3?: boolean
	/** hide statistical tests table in results */
	hideTests?: boolean
}

type MatrixSettings = {
	maxSample?: number
	svgCanvasSwitch?: number
	cellEncoding?: string
	cellbg?: string
	controlLabels?: UiLabels
	sortSamplesBy?: string
	sortPriority?: SortPriorityEntry[]
	/** for a dataset with sample ancestry, whether the samples under a same ancestor (e.g. the samples of a patient)
	 * are grouped together: 'first' sorts the samples by ancestry before the other sorting, 'last' (default) pulls them
	 * together after it, false does not group them */
	sortBySampleAncestry?: 'first' | 'last' | false
	ignoreCnvValues?: boolean
	geneVariantCountSamplesSkipMclass?: string[]
	/** all the truncating mutations exist in the dataset */
	truncatingMutations?: string[]
	/** all the protein-changing mutations mutations exist in the dataset */
	proteinChangingMutations?: string[]
	/** all the mutation classes exist in the dataset */
	mutationClasses?: string[]
	/** all the CNV classes exist in the dataset */
	CNVClasses?: string[]
	/** all the synonymous mutations exist in the dataset */
	synonymousMutations?: string[]
	showHints?: string[]
	displayDictRowWithNoValues?: boolean
	/** allow to add two buttons (CNV and mutation) to control panel for selecting
	 * mclasses displayed on oncoMatrix */
	addMutationCNVButtons?: boolean
	/** this is now computed from sortPriority[x].tiebreakers.find(tb =>
	 * tb.filter?.values[0]?.dt === 1) ... */
	sortByMutation?: string
	/** this is now computed from sortPriority[x].tiebreakers.find(tb =>
	 * tb.filter?.values[0]?.dt === 4).isOrdered */
	sortByCNV?: boolean
	cnvUnit?: 'log2ratio' | 'segmedian'
	/** whether to show white cell border for SNVindel in oncoPrint mode */
	oncoPrintSNVindelCellBorder?: boolean
	/** use a geneset edit UI without or with initial radio inputs */
	genesetEditUiVersion?: '' | 'withTabs'
}

type NumericDictTermClusterSettings = {
	/** default hiercluster group name */
	termGroupName?: string
	zScoreTransformation?: boolean
	colorScale?: string
}

type Matrix = {
	/** alternative name, e.g. the plot is called "oncomatrix" in gdc; by default it's called "matrix" */
	appName?: string
	/** default settings for matrix plot */
	settings?: MatrixSettings
	/** matrix-specific mclass override? */
	mclass?: Mclass
	/** filter to hide entire legend group, e.g. hide all CNV */
	legendGrpFilter?: any
	/** filter to hide categories or mclass, e.g. hide male, hide MISSENSE */
	legendValueFilter?: any
	/** local filter to limit samples in matrix/hiercluster, merged with this.state.termfilter.filter when querying server */
	filter?: any
	/** matrix criteria for a CNV alteration */
	cnvCutoffs?: any
	/** if true, samples left with no cell values at all are dropped after a gene legend filter is
	applied. for a ds whose sample set is defined by the gene query rather than by the cohort */
	removeEmptySamples?: boolean
	/** if true, sortTermsBy='sampleCount' puts dictionary terms above non-dictionary terms.
	must stay opt-in: enabling it for all ds would alter published figures */
	sortDictTermsFirst?: boolean
}

// specific hierCluster type settings, should be named as "dataType + Cluster"
type NumericDictTermCluster = {
	/** alternative name, e.g. the plot is called "drug sensitivity" in ALL-pharmacotyping; by default it's called "Numeric Dictionary Term cluster" */
	appName?: string
	/** default settings for numericDictTermCluster plot */
	settings?: NumericDictTermClusterSettings
	/** list of numeric term ids that will be excluded from the numeric dictionary term cluster, add to usecase.detail to exclude terms*/
	exclude?: string[]
	/** list of pre-built numericDictTermcluster plots */
	plots?: NumericDictTermClusterPlotsEntry[]
}

/** A set of numeric dictionary terms that are tested together */
export type NumericDictTermSet = {
	/** id of a term of the dictionary: the set is the numeric terms below it, at any depth */
	id: string
	/** what the set is called; the name of the term when left out */
	label?: string
}

/** Differential analysis of numeric dictionary terms between two groups of samples (termdb/diffNumericTerms): each
numeric term of a set is tested for a difference of its value between the groups, optionally paired by patient.
Opt-in: a dataset without it does not offer the analysis. Not for a dataset with selectCohort */
type NumericDictTermDA = {
	/** the sets of terms to choose from; the analysis opens on the first */
	termSets: NumericDictTermSet[]
}

type NumericDictTermClusterPlotsEntry = {
	name: string
	file: string
	settings?: {
		[key: string]: any
	}
	/** helper function to get plot config from saved session file */
	getConfig?: (f: any) => void
}

type Survival = {
	/** default settings for survival plot */
	settings?: SurvivalSettings
}

type Regression = {
	/** default settings for regression */
	settings?: RegressionSettings
}

type MassSessionDir = {
	/** the folder, relative to the data directory of the server */
	dir: string
	/** set to true for a dataset that requires a login, when the session files of this folder may be opened
	 * without that login: such as sessions with only the aggregate charts that the portal shows before a
	 * login. Without it, a session file of a dataset that requires a login is sent only after the login. */
	skipLogin?: true
}

type MatrixPlotsEntry = {
	name: string
	file: string
	settings?: {
		[key: string]: any
	}
	getConfig?: (f: any) => void
}

type MatrixPlots = {
	plots: MatrixPlotsEntry[]
}

type AllowCaseDetails = {
	sample_id_key: string
	terms: string[]
}

type MultipleTestingCorrection = {
	method: string
	skipLowSampleSize: boolean
}

type TvsTerm = {
	id: string
	type: string
	name: string
}

type TvsValues = {
	key?: string
	label?: string
}

type Tvs = {
	term: TvsTerm
	values: TvsValues[]
}

type RestrictAncestriesEntry = {
	name: string
	tvs: Tvs
	PCcount: number

	// TODO declare that either PCTermId or PCBySubcohort is required
	PCTermId?: string
	PCBySubcohort?: {
		[subcohortId: string]: any
	}
}

/*
base type for deriving new types with new attributes

*/
type UrlTemplateBase = {
	/** must end with '/' */
	base: string
	namekey: string
	defaultText?: string
}
export type UrlTemplateSsm = UrlTemplateBase & {
	/** to create separate link, but not directly on chr.pos.ref.alt string.
	name of link is determined by either namekey or linkText. former allows to retrieve a name per m that's different from chr.pos.xx */
	shownSeparately?: boolean
	/** optional name of link, if set, same name will be used for all links. e.g. "ClinVar".
if missing, name is value of m[url.namekey], as used in url itself (e.g. snp rsid) */
	linkText?: string
}

/*** type of ds.cohort.termdb{} ***/
export type SunburstConfig = {
	/** default rings, inside out: categorical terms, or numeric terms binned by their default or
	 *  given q. Users can add, replace, edit and remove rings in the chart's Rings box */
	twLst: { id: string; q?: any }[]
	/** rings shown around the centre, default 2; a larger number draws a larger chart. Users pick
	 *  1, 2 or 3 in the chart */
	visibleRings?: 1 | 2 | 3
	/** base colour per first-ring category key, ahead of the term's own colours and the palette */
	colors?: { [key: string]: string }
}

/** what the mds3 track shows by default with one row per sample (tk.mode='bySample'). users can change these in the track.
a tw has the id of a dictionary term, or a term{} */
export type Mds3tkBySample = {
	/** divides the rows into groups. q.mode must be 'discrete', and a sample must be in one group: not for a multivalue term.
	 *  the expression of the gene in view is then shown as the rank of a sample in its group. a new genome browser plot then
	 *  shows the track with one row per sample, instead of lollipops */
	divideBy?: Tw
	/** columns next to the rows, with a value per sample. a barplot for q.mode='continuous', otherwise colored cells. not for
	 *  the expression of the gene in view, which is always the first column of a dataset with gene expression */
	columns?: Tw[]
	/** sample types, by id in the dataset db, to not count in the percent of mutated samples of a group. e.g. germline samples,
	 *  when somatic alterations are only called in tumor samples: these are assayed, but would make the percents too low. the
	 *  samples still have rows */
	percentExcludeSampleTypes?: number[]
}

/** returned by CheckAccessToSampleData.assess() */
export type SampleAccessResult = {
	/** the required minimum size for the current user to access certain data,
	 * may be dependent on login status or other context */
	minSize: number
	/** whether downstream backend code can proceed */
	canAccess: boolean
	/** shown to the user when canAccess is false, defaults to a message about minSize */
	message?: string
}

/**
 * The server calls assess() once for every term in a request, with the samples that have data for that term,
 * and rejects the request when assess() does not allow any one term.
 * `need` decides what assess() gets, and the server only queries the db for what is needed.
 */
export type CheckAccessToSampleData =
	| {
			/** assess() gets the number of samples with data for a term, no db query is made */
			need: 'count'
			assess: (
				/** req.query as processed through app middleware (pre-parsed, may have req.body props, __protected__, etc) */
				q: any,
				data: { count: number }
			) => SampleAccessResult
	  }
	| {
			/** assess() gets the distinct names of the samples with data for a term */
			need: 'names'
			/** when given, the names are the values of this categorical term for these samples, such as the site
			 * of each patient; otherwise the names are the sample names from the sampleidmap table.
			 * A list of terms, such as one site term per subcohort, combines the values of all of them */
			termId?: string | string[]
			assess: (
				/** req.query as processed through app middleware (pre-parsed, may have req.body props, __protected__, etc) */
				q: any,
				data: { names: string[] }
			) => SampleAccessResult
	  }

export type Termdb = {
	/** Terms */
	termIds?: TermIds
	/**
	 * Check for the required minimum number of samples with data as queried with getData() or other code,
	 * in order to minimize the ease of extracting identifiable information from aggregate data
	 * in server response. See CheckAccessToSampleData.
	 */
	checkAccessToSampleData?: CheckAccessToSampleData
	/** if true, backend is allowed to send sample names to client in charts */
	displaySampleIds?: (clientAuthResult: any) => boolean
	/** (server-side) decides if a termdb/listSamples request may list sample names, in place of the default
	 * authApi.canDisplaySampleIds(), which requires a login when the dataset has a termdb credential. Receives
	 * req.query as processed through app middleware: auth info at q.__protected__ (clientAuthResult, isUserLoggedIn),
	 * and q.filter, which already includes this dataset's getAdditionalFilter() for the request, so that only the
	 * samples passing it are listed. May be async. Return or resolve to true to allow; any other value, a thrown error
	 * or a rejection denies, and the route responds with no samples. Also decides for termdb/relatedSamples, which
	 * lists the samples related to a sample for the sample view. Not called when the termdb routes are forbidden for
	 * the request, which is denied. */
	canListSamples?: (q: any) => boolean | Promise<boolean>
	/** (server-side) decides if a termdb/singleSampleData request may read the dictionary term values of a sample, for
	 * the sample view, in place of the default authApi.canDisplaySampleIds(). Receives req.query the same as
	 * canListSamples(), and returns the same way. When it allows, only a sample that termdb/listSamples lists
	 * for the request is given: a sample passing q.filter, which includes getAdditionalFilter(), or an ancestor of one.
	 * termdb/config also calls it with its request, to tell the client whether the sample view may request the data
	 * without a login. Supply canListSamples() as well, so that the sample view can list the samples. */
	canGetSingleSampleData?: (q: any) => boolean | Promise<boolean>
	/** Exempts this dataset from the request-level gene/isoform name check that rejects a name
	 * the genome gene db does not know (see server/src/geneRefValidation.ts). true exempts every
	 * checked term type; an array exempts the named ones. For a dataset whose data declares names
	 * of its own, e.g. a single cell store built from a gene panel, or a matrix whose rows are not
	 * confined to the gene db */
	skipGeneNameValidation?: boolean | string[]
	/** filter samples by supplied filter(s). When no filter is supplied, returns undefined
	 * unless returnAllSamples is true, in which case it returns the full set
	 * of cohort sample ids (for callers like grin2 that must enumerate the cohort explicitly). */
	filterSamples?: (q: any, ds: any, returnAllSamples?: boolean) => Promise<Set<any> | undefined>
	converSampleIds?: boolean
	alwaysShowBranchTerms?: boolean
	minimumSampleAllowed4filter?: number
	minTimeSinceDx?: number
	timeUnit?: string
	ageEndOffset?: number
	cohortStartTimeMsg?: string
	alwaysRefillCategoricalTermValues?: boolean
	restrictAncestries?: RestrictAncestriesEntry[]
	/** Cohort specific */
	selectCohort?: SelectCohortEntry
	/* When a dataset uses login this property allows to configure the login logic */
	invalidTokenErrorHandling?: {
		//Affected charts contains the list of charts that require a login, if * is present, all charts require a login
		affectedCharts: string[]
		//Error message that will be displayed in the UI when the login fails or the token is invalid
		errorMessage: string
	}

	/** quick fix to convert category values from a term to lower cases for comparison (case insensitive comparison)
for gdc, graphql and rest apis return case-mismatching strings for the same category e.g. "Breast/breast"
keep this setting here for reason of:
- in mds3.gdc.js, when received all-lowercase values from graphql, it's hard to convert them to Title case for comparison
- mds3.variant2samples consider this setting, allows to handle other datasets of same issue
  */
	useLower?: boolean
	matrix?: Matrix
	numericDictTermCluster?: NumericDictTermCluster
	numericDictTermDA?: NumericDictTermDA
	survival?: Survival
	regression?: Regression
	logscaleBase2?: boolean
	plotConfigByCohort?: PlotConfigByCohort
	geomap?: GeomapConfig
	sampleView?: SampleViewConfig
	/** Functionality */
	dataDownloadCatch?: DataDownloadCatch
	helpPages?: URLEntry[]
	multipleTestingCorrection?: MultipleTestingCorrection
	urlTemplates?: {
		/** gene link definition */
		gene?: UrlTemplateBase
		/** sample link definition */
		sample?: UrlTemplateBase
		/** ssm link definition */
		ssm?: UrlTemplateSsm | UrlTemplateSsm[]
		/** allow to add link to "Experiment" field of singlecell app sample table */
		scrnaExperimentId?: UrlTemplateBase
	}

	/** number of dictionary terms of each type in each cohort, keyed by cohort string
	('' for a ds without subcohort), e.g. { '': { categorical: 65, float: 1, numeric: 1 } }.
	only describes dictionary terms; non-dict term types are derived from ds.queries in
	getDsAllowedTermTypes() of termdb.config.ts.
	ds-defined (e.g. gdc/mmrf dictionary building) or computed from the db at server launch;
	.numeric (total count of numeric types) is always (re)computed by the server, so a ds need not set it */
	termtypeByCohort?: {
		[cohort: string]: {
			[termType: string]: number
		}
	}

	/** computed at server launch by findLoneTermByType(). for a cohort with exactly one term of a
	given type, maps that type to the term object, so a plot can prefill a term selector with the
	only possible choice (e.g. cox outcome for a ds with a single survival term).
	keyed by cohort string like termtypeByCohort.
	a ds may preset this to bypass the computation */
	loneTermByType?: {
		[cohort: string]: {
			survival?: BaseTerm
			condition?: BaseTerm
		}
	}

	/** ds defined add on to termtypeByCohort; note that this is not cohort-specific!
	this is combined with termtypeByCohort in getAllowedTermTypes()
	for now is used to support following types which lacks good way to auto generate them:

	- geneVariant
		for somatic events. works for snvindel/svfusion/cnv.
		since all these datatypes are optional, cannot define it in snvindel.termTypes which could be missing
		** must be defined via allowedTermTypes[] **

	- snp, snplst, snplocus
		for germline markers
	*/
	allowedTermTypes?: string[]

	/** ds-defined or dynamically created callbacks 
	{
		getSupportedChartTypes: (a: any) => any
	}
	*/
	q?: any
	/** mclass override (color, label etc) */
	mclass?: Mclass
	lollipop?: any
	hasAncestry?: boolean
	/** set to true for genome-level geneset db */
	isGeneSetTermdb?: boolean

	/** method to get total sample size per category for a dict term. to use in mds3 tk sample summary
	 */
	termid2totalsize2?: {
		// ds-supplied getter. if missing, should be using native termdb
		get?: (twLst: any, q: any, combination: any, ds: any) => void
	}
	dictionary?: AiApi & DictApi
	allowCaseDetails?: AllowCaseDetails
	/** Searches the genedb alias list to return the genecode ID */
	getGeneAlias?: (q: any, tw: any) => { gencodeId: any }
	/** ds-supplied getter, maps case uuids to submitter ids */
	convertSampleId?: { get?: (inputs: string[]) => any }
	hierCluster?: any

	/** ds customization of rules in TermTypeSelect on what term type to exclude for a usecase.
	used by gdc in that gene exp cannot be used for filtering
	note this applies to left-side term type tabs, but not terms in dict tree. latter is controlled by excludeTermtypeByTarget
	*/
	useCasesExcluded?: {
		/** key is target name (todo restrict values), value is array of 1 or more term
		 * types (todo restrict values) */
		[useCaseTarget: string]: string[]
	}
	/** ds customization to rules in isUsableTerm(). this applies to what's showing in dict tree
	 */
	excludedTermtypeByTarget?: {
		/** key is usecase target (todo restrict). value is array of term type (todo restrict) */
		[useCaseTarget: string]: string[]
	}
	/** in development!
	 * Supports the About tab in mass UI
	 */
	hasSampleAncestry?: boolean
	sampleTypes?: SampleTypes
	/** ui labels used for plot controls and tooltips */
	uiLabels?: UiLabels

	tracks?: {
		/** allow color or shape changes in the lollipop */
		allowSkewerChanges: boolean
	}
	//* specify color map per module/group of terms. Used in the profile dataset.
	/** For example "National Context" is a profile module, that groups some multivalue terms for wich the category colors are the ones shown below: 
	 colorMap: {
				['*']: {
					['Not applicable for my role']: '#aaa',
					['Not Available/Do Not Know']: '#aaa',
					["I don't know"]: '#aaa',
					['Almost Never']: '#595959',
					['Infrequently']: '#747474',
					['No']: '#aaa'
				},
				['National Context']: {
					['Almost Always']: '#15557C',
					['Frequently']: '#1E77BB',
					['Sometimes']: '#2FA9F4',
					['Yes']: '#1E77BB'
				},
	}
	If the colors are the same for all the categories, use the wildcard '*' to define the color for all the modules.
	**/
	colorMap?: {
		/** colors for a category multivalues */
		[index: string]: { [index: string]: string }
	}
	defaultTw4correlationPlot?: {
		/** key is string as disease/survial etc, value is tw */
		[index: string]: Tw
	}
	/** maximum number of genes to query in geneVariant gene set */
	maxGeneVariantGeneSetSize?: number
	/** (server-side) maximum number of awaited by-term queries for sample data */
	maxConcurrentQueries?: number
	/** (client-side) maximum number of terms that should be submitted in one fetch request in TermdbVocab.getAnnotatedSampleData() */
	maxAnnoTermsPerClientRequest?: number
	/** (client-side) if true, a dictionary-term sample query that accompanies gene terms also sends
	currentGeneNames, to limit results to mutated cases. for a ds whose sample set is defined by the
	gene query rather than by the cohort */
	limitDictTermSamplesToMutated?: boolean
	/** (client-side) if true, plots omit the Documentation button. for a ds with no applicable user guide */
	hidePlotDocumentation?: boolean
	/** (client-side) the summary plot types to not offer in the summary plot tabs and sample view. a summary plot
	that would be a hidden violin is shown as a boxplot. for a ds where these plots do not suit the data */
	hiddenSummaryCharts?: 'violin'[]
	/** (client-side) hide: true omits the per-plot sample filter in every plot header. for a ds whose
	plots are driven by sample sets rather than user-defined sample groups */
	plotFilter?: { hide?: boolean; disabledMessage?: string }
	/** (client-side) enables the sunburst chart: zoomable rings of nested sample counts, one dictionary
	term per ring */
	sunburst?: SunburstConfig
	/** (client-side) default groups and columns of the mds3 track with one row per sample */
	mds3tkBySample?: Mds3tkBySample
	/** option to disable mayAddDataAvailability() based on request path and query parameters */
	disableAssayAvailability?: (path: string, query: { [key: string]: any }) => boolean
	/* terms are shown in the dictionary based on term and user role.
	First arg is the request's __protected__ payload (same shape getAdditionalFilter receives);
	implementations destructure clientAuthResult (and e.g. activeCohort) from it. Accepts the
	term object (not just an id) so the hook can generalize to non-dictionary terms in the
	future, which may key visibility off properties other than id. */
	isTermVisible?: (__protected__: any, term: { id?: string; [key: string]: any }) => boolean
	/** Optional dataset hook to prune the per-request /termdb/config response.
	 * Typical use is hiding plots/sections/etc. based on the requester's role.
	 *
	 * Contract:
	 * - `c` is the response object being built for this request. termdb.config.ts deep-clones
	 *   cached attributes (currently plotConfigByCohort) onto `c` before invoking this hook,
	 *   so the hook MAY mutate those cloned attributes freely without affecting the cached
	 *   dataset. Any attribute not deep-cloned at that call site is shared by reference and
	 *   must NOT be mutated — see the NOTE near the cloning block in termdb.config.ts.
	 * - `q` is the incoming request; auth info is at q.__protected__.clientAuthResult.
	 * - `ds` is the dataset; treat as read-only.
	 * - Per-term visibility decisions SHOULD route through ds.cohort.termdb.isTermVisible
	 *   when applicable, so a single role policy governs both the dictionary tree and pruned
	 *   config.
	 * - Skipped when undefined. */
	pruneTermdbConfig?: (c: any, q: any, ds: any) => void
	/** the terms that a filter is checked for by authApi.mayAdjustFilter(), before getAdditionalFilter() is called */
	hiddenIds?: string[]
	/* (server-side) when this returns a truthy value, a survival request carrying a stratification
	term (term0 divide-by, or an overlay/series term2) is rejected. Return a non-empty string to use
	it as the rejection message (let the dataset reuse the same wording it shows on the disabled UI
	controls, e.g. termdbConfig.survival.stratificationDisabledMessage), or `true` to reject with a
	generic, dataset-agnostic message. Returning falsy allows the request. Keeping the message on the
	return value (rather than hard-coded in the server) lets other datasets reuse the hook without
	inheriting an unrelated contact instruction. First arg is the request's __protected__ payload
	(same shape isTermVisible/getAdditionalFilter receive). Skipped when undefined. */
	restrictSurvivalStratification?: (__protected__: any) => boolean | string
	getAdditionalFilter?: (__protected__: any, term: any) => Filter | undefined
	/** Populated by server_init_db_queries from the term2role sidecar table when it is non-empty.
	 * Map keys are role names; values are the Set of term IDs visible to that role. Undefined when
	 * the table is empty (no role-based term restriction for this dataset). */
	_role2terms?: Map<string, Set<string>>
	/** collections of dictionary terms (numeric or categorical) that are related and can be used together in some plots */
	termCollections?: TermCollection[]
}

type TermCollectionBase = {
	/** human readable name as well as unique identifier for this collection */
	name: string
	/** array of dictionary term ids belonging to this collection.
	 *  Optional for custom (non-dictionary) collections where termlst[] is the primary source. */
	termIds?: string[]
	/** full term objects corresponding to termIds[]; populated by server on dataset init,
	 * sent to client so fill() can resolve member term names without extra requests */
	termlst?: BaseTerm[]
	/** array of branch term ids belonging to this collection,
	 * may be used as state.tree.expandedTermIds[] option to termdb appInit() */
	branchIds?: string[]
	propsByTermId: {
		[termId: string]: any
	}
	/** preconfigured cohort-level plots for this collection */
	plots?: {
		/** name of this plot */
		name: string
		/** json file path of this plot */
		file: string
	}[]
}

type NumericTermCollection = TermCollectionBase & {
	type: 'numeric'
	/** optional transformations to apply to the term values when used in plots, specified by plot type */
	valueTransformByPlots?: {
		[chartType: string]: { offset?: number }
	}
}

type CategoricalTermCollection = TermCollectionBase & {
	type: 'categorical'
	/** category values to filter on; hydrated form uses CategoryKey[] */
	categoryKeys: CategoryKey[]
}

type TermCollection = NumericTermCollection | CategoricalTermCollection

export type SampleTypes = {
	[sampleType: number]: {
		name: string
		plural_name: string
		parent_id: number | null
	}
}

/** sample view settings of the dataset */
type SampleViewConfig = {
	/** tiles of the genes (ds.queries.geneExpression) and gene sets (ds.queries.ssGSEA) whose value in a sample
	is unusually high or low against a reference group of samples, by z-score; when set, even as {}, a tile
	is shown for each of the two queries with an HDF5 file, unless its setting here is false */
	outliers?: SampleViewOutliers
	/** the Dictionary tile */
	dictionary?: {
		/** ids of the key terms shown on the tile's cover, in this order: a sample shows the first 8 of them that
		it has a value of, so that a list may cover every sample type. Default, or when the sample has a value of
		none of them: the first 8 terms with a value */
		coverTermIds?: string[]
	}
	/** a tile per grid of numeric dictionary terms, e.g. the level of each protein in each cell type of a sample:
	the values of a sample as a heatmap, each compared with those of the other samples (termdb/sampleTermGrid) */
	termGrids?: SampleViewTermGrid[]
	/** assays of the samples that are known by dictionary terms, e.g. one without a tile: see SampleViewAssay */
	assays?: SampleViewAssay[]
}

/** An assay of the samples of the dataset that is known by dictionary terms, see SampleViewConfig.assays. The
samples related to the sample of the sample view, e.g. those of its patient, are listed with a column per assay,
which marks the samples that have data of it: an assay is shown when one of them has. A tile of the sample view is
of an assay too, of which a sample has data when it has the tile: the DNA alterations, the gene expression and
the single-cell RNA of the tiles of all datasets, and that of a tile of the dataset (termGrids[].assay, or else an
assay of the name of the tile). */
export type SampleViewAssay = {
	/** the header of the column; with the name of the assay of a tile, the terms are of that assay too */
	name: string
	/** ids of dictionary terms: a sample with a value of any of them has data of the assay */
	termIds: string[]
}

/** see SampleViewConfig.termGrids */
export type SampleViewTermGrid = {
	/** the title of the tile, which also identifies the grid among those of the dataset */
	name: string
	/** the name of the assay that the values are of, e.g. 'CyTOF', see SampleViewAssay; default: the name of the grid */
	assay?: string
	/** what a row and a column are, e.g. 'Cell type' and 'Protein' */
	rowLabel: string
	columnLabel: string
	rows: {
		name: string
		/** id of a numeric dictionary term of a value of the row by itself, shown beside its name, e.g. the
		fraction of the cells of a sample that are of the cell type */
		termId?: string
	}[]
	columns: { name: string }[]
	/** termIds[i][j]: the id of the numeric dictionary term of rows[i] and columns[j], or null when there is none */
	termIds: (string | null)[][]
	/** unit of the values of the cells, e.g. 'mean arcsinh' */
	unit?: string
	/** what the value of a row (rows[].termId) is, e.g. 'Fraction of cells' */
	rowValueLabel?: string
}

/** see SampleViewConfig.outliers; every setting is optional */
export type SampleViewOutliers = {
	/** reference groups offered besides all samples: the other samples sharing the sample's value of a
	categorical term, e.g. [{termId: 'Diagnosis', label: 'Diagnosis'}]; the first one available for a
	sample is the default. Default: none, all samples only */
	referenceGroups?: { termId: string; label: string }[]
	/** least number of other samples in a reference group; a smaller group is not offered. Default 20 */
	minGroupSize?: number
	/** the ssGSEA tile, or false for none. .geneSetCollection: the gene sets of the ssGSEA file to score, the
	children of this term of the genome gene set db. Default 'H: hallmark gene sets' of msigdb. The gene sets beside
	the volcano of differential gene expression are of this collection too */
	ssGSEA?: false | { geneSetCollection?: string }
	/** the gene expression tile, or false for none. .minValue: a gene is ranked when its value in the sample
	or the reference group's mean (of log2(value+1), back in the file's unit, e.g. FPKM) is at least this, so
	that rarely expressed genes do not rank high by small values. Default 5. The file's values must not already
	be logged (e.g. FPKM or TPM, not log2 or VST): the route takes log2(value+1) of them for the z-scores. */
	geneExpression?: false | { minValue?: number }
	/** how close the sample is to each group of a reference group term (e.g. each molecular subgroup), shown in the
	expanded tiles when such a term is chosen, or false for none: the correlation of the sample with each group's
	centroid over the genes that tell the groups apart, as nearest-centroid classifiers such as PAM50 do, and the
	groups of the sample's most similar samples */
	groupFit?: false | SampleViewGroupFit
}

/** see SampleViewOutliers.groupFit; every setting is optional */
export type SampleViewGroupFit = {
	/** number of the genes that best characterize each group by its shrunken centroid score,
	 * whose union the correlations are over; default 50. For ssGSEA, every gene set of the collection is used */
	markersPerGroup?: number
	/** most genes in that union, each group keeping its best ones; default 300 */
	maxMarkers?: number
	/** number of the most similar samples whose groups are counted; default 10 */
	neighbors?: number
}

/** predefined configuration objects per subcohort per plot type */
type PlotConfigByCohort = {
	/** key is subcohort string */
	[index: string]: {
		/** key is plot type as in mass/charts.js */
		[key: string]: object
	}
}

/*
Data-driven Module → Domain → chart-template mapping (e.g. PrOFILE's "Templates 3" view).
Generic config contract: a dataset generates this from a source spreadsheet and the client renders it
verbatim, so module names, domain names, template labels, colors, chart types, form labels and ordering
all live in the data — never in client code.
*/
/** One of the fixed chart-template families a domain can offer. */
export type TemplateChart = 'heatmap' | 'stacked_bar' | 'thermometer'

/** Metadata for a template id, resolved from the top-level `templates` dictionary. */
export type TemplateMeta = {
	label: string
	chart: TemplateChart
	/** true when a single consolidated chart spans all domains/forms referencing this template (e.g. policyEnablers). */
	aggregate?: true
	/** planned but not yet built: the template has no chart, so it is not rendered as a link. */
	status?: 'NEW'
}

/** A form code's display metadata; SC is Objective, all other respondent forms are Subjective. */
export type TemplateFormLegend = {
	label: string
	dataType: 'Objective' | 'Subjective'
}

/** A domain row within a module: the forms feeding it and how many charts of each template it maps to. */
export type TemplateDomain = {
	domain: string
	forms: string[]
	/** key is a template id present in TemplateMapping.templates; value is the chart count. */
	templates: { [templateKey: string]: number }
}

/** A module section, rendered in array order with its own background/text colors. */
export type TemplateModule = {
	name: string
	/** section background, `#RRGGBB`. */
	color: string
	/** header text color, `#RRGGBB`. */
	textColor: string
	domains: TemplateDomain[]
}

export type TemplateMapping = {
	dashboard: string
	legend: {
		forms: { [formCode: string]: TemplateFormLegend }
		notes?: { [key: string]: string }
	}
	templates: { [templateKey: string]: TemplateMeta }
	modules: TemplateModule[]
}

/** A single location pin for the `geomap` chart. */
export type GeomapSite = {
	/** display name shown in the pin tooltip */
	name: string
	/** stable identifier used to match against highlightIds; defaults to name when absent */
	id?: string
	country?: string
	iso?: string
	/** latitude in decimal degrees, -90..90 */
	lat: number
	/** longitude in decimal degrees, -180..180 */
	lon: number
}

/** Config for the reusable `geomap` chart type (dataset-agnostic). */
export type GeomapConfig = {
	/** all locations to pin on the map. May be supplied directly, or built at server init from the
	 * `geoLocation` table (see server_init_db_queries), in which case it is absent in the dataset config. */
	sites?: GeomapSite[]
	/** ids (or names) of the subset of sites to visually emphasize, e.g. the user's own sites */
	highlightIds?: string[]
	/** label the countries that contain at least one pin, at each country's centroid */
	showCountryLabels?: boolean
	/** per-site value to show on the pin (label + tooltip), keyed by site id — e.g. patient count */
	counts?: { [id: string]: number }
}

/** modified version of termwrapper*/
type Tw = {
	/** short hand for using either id (dict term) or term{} */
	id?: string
	term?: object
	q?: unknown
	/** quick fix for generating URL links in mds3 tk sample table! adhoc design. may move to tw.term.baseURL and not specific to mds3 tk
	 */
	baseURL?: string
	/** quick fix. such a "publication" term can have values either pmid or doi, need to generate different links
	cannot use ds-defined callback to compute the link as the links are only generated on client
	thus this work around for client code to apply the url-building logic
	a doi value must be defined as "doi: 10.1038/s41408-025-01309-6", beginning with "doi: ", this allows client code to recognize it is doi;
	a numeric value is treated as a pmid and joined to the pubmed link;
	any other value (e.g. "unpublished") is rendered as plain text with no hyperlink
	*/
	pmidOrDoi?: true
}

type Variant2Samples = {
	variantkey: string
	twLst?: Tw[]
	sunburst_twLst?: Tw[]
	/** the query types, set at server launch */
	type_samples?: string
	type_summary?: string
	type_sunburst?: string
}

type MutationSet = {
	snvindel: string
	cnv: string
	fusion: string
}

/** different methods to return samples with assay availability info */
/** using dictionary term */
export type DtAssayAvailabilityTerm = {
	/** id of this assay term for this dt */
	term_id: string
	/** optional label */
	label?: string
	/** categories meaning the sample has this assay */
	yes: { value: string[] }
	/** categories meaning the sample doesn't have this assay */
	no: { value: string[] }
	/** dynamically generated cached sample lists on server launch, can also be ds-supplied.
	each is a Set of sample integer id (non-gdc ds) or sample name (case uuid for gdc)
	*/
	yesSamples?: Set<string | number>
	noSamples?: Set<string | number>
	/** whether yesSamples is non-empty, consumed by client-side code */
	hasSamples?: boolean
}

type DtAssayAvailabilityByOrigin = {
	byOrigin: {
		/** each key is an origin value or category. an origin may be a single availability term,
		or be further split by sample type (e.g. calls on primary vs PDX samples) while
		another origin stays a single term */
		[index: string]: DtAssayAvailabilityTerm | (DtAssayAvailabilityBySampleType & { label?: string })
	}
}

type DtAssayAvailabilityBySampleType = {
	bySampleType: {
		/** each key is a sample type */
		[index: number]: DtAssayAvailabilityTerm
	}
}

/** assay availability can be set up as below, during server init it will query by assay dictionary terms to populate yes/no samples for each dt
or as in gdc, it is entirely setup ad-hoc
*/
type Mds3AssayAvailability = {
	/** object of key-value pairs. keys are dt values */
	byDt: {
		/** each index is a dt value */
		[index: number]: DtAssayAvailabilityByOrigin | DtAssayAvailabilityBySampleType | DtAssayAvailabilityTerm
	}
}

// assay availability with getter that will generate byDt{}
type Mds3AssayAvailabilityGet = {
	/** getter for filling in assay availability */
	get: (ds: any) => void
	/** object of key-value pairs. keys are dt values */
	byDt?: {
		/** each index is a dt value */
		[index: number]: DtAssayAvailabilityByOrigin | DtAssayAvailabilityBySampleType | DtAssayAvailabilityTerm
	}
}

// mds legacy; delete when all are migrated to mds3
type LegacyAssayAvailability = {
	file?: string
	assays?: {
		id: string
		name: string
		type: string
		values?: {
			[index: string]: { label: string; color: string }
		}
	}[]
}

export type CumBurdenData = {
	/** directory containing cumulative burden data */
	dir: string
	files: {
		fit: string
		surv: string
		sample: string
	}
	/** subdirectory containing bootstrap data */
	bootsubdir: string
	db: {
		/** db file created by separate repo, pcb/utils/create.sql */
		file: string
		/** sqlite connection */
		connection?: any
	}
}

//Shared with genome.ts
export type Cohort = {
	/** if present, means correlation volcano plot analysis is enabled */
	correlationVolcano?: CorrelationVolcano
	cumburden?: CumBurdenData
	db?: FileObj
	/** customize the default chart to open on mass ui when there's no charts. if
	 * missing it opens dictionary ui */
	defaultChartType?: string
	massNav?: MassNav
	/** folders of saved mass app session files of this dataset; a session file in one of them may be
	 * requested by its path, such as from a link */
	massSessionDirs?: MassSessionDir[]
	matrixplots?: MatrixPlots
	mutationset?: MutationSet[]
	renamedChartTypes?: { singleCellPlot?: string; sampleScatter?: string }
	/** if present, supplies premade scatter plots */
	scatterplots?: Scatterplots
	termdb: Termdb
	hiddenTermIds?: string[]
	boxplots?: BoxPlots
}

/** Customizations specific to the mass nav component */
type MassNav = {
	/** Customization for the tabs*/
	tabs?: {
		/** supported keys: about, charts, groups, filter, 
		invalid key is ignored
		when dslabel is too long to show in about tab middle row or to define alternative label,
		do .tabs:{about:{mid:'alt label'}} */
		about?: MassNavAboutTabEntry
		charts?: MassNavTabEntry
		groups?: MassNavTabEntry
		filter?: MassNavTabEntry
		search?: MassNavTabEntry
		/** shown as ACCESS/SESSION when the ds requires authorization, otherwise as SESSION */
		user?: MassNavUserTabEntry
	}
	/** customize background color of active navigation tab */
	activeColor?: string
	/** customize background color of active navigation tab on hover */
	activeColorHover?: string
}

type MassNavTabEntry = {
	/** show in a specific order of tabs */
	order?: number
	/** label appearing in the top row in upper case */
	top?: string
	/** biggest label appearing in the middle row */
	mid?: string
	/** label appearing in the bottom row*/
	btm?: string
	/** if true, does not show the tab. like disabled, a hidden filter or groups tab also hides the plot
	 * menu options that add to the global filter or add a group */
	hide?: boolean
	/** if true, shows the tab but it cannot be activated, such as for a viewer without the access to it.
	 * a disabled filter or groups tab also hides the plot menu options that add to the global filter or
	 * add a group, since the tab cannot be used to see or use what is added */
	disabled?: boolean
	/** the tooltip of a disabled tab */
	disabledMessage?: string
}

/** The rows of the user tab are not set by the ds: the top row names the session controls for any ds, the middle row
 * is the access phrase of the user, and the bottom row is the days left of a session opened from a url */
type MassNavUserTabEntry = Omit<MassNavTabEntry, 'top' | 'mid' | 'btm'> &
	UserTabContent & {
		/** optional. the phrase for the middle row of the tab when the sign-in of the user is rejected for missing
		 * access, in place of tabLabel, by the linkKey of the rejection: the names of the missing datasets joined by a
		 * comma, same as the keys of termdb.dataDownloadCatch.missingAccess.links. a rejected user has no session,
		 * so that getContent() gets the same auth as for a user that has not signed in */
		missingAccessLabels?: { [linkKey: string]: string }
		/** optional. computes what the user tab shows from the auth of the user. termdb/config calls it and sends
		 * the content to the client in this entry, in termdbConfig.massNav.tabs.user, in place of the hook and
		 * leaving out a field with an invalid value. when the ds has termdb.selectCohort, it is called once for
		 * each value, with q.cohortKeys set, since access may differ by cohort, and the content is sent as
		 * byCohort. the hook gets the ds as the 2nd argument, to read data that is built at init, such as
		 * ds.cohort.termdb.geomap.sites */
		getContent?: (q: UserTabHookArg, ds: any) => UserTabContent | undefined
		/** only in what is sent to the client: the content by the index of the selectCohort value */
		byCohort?: { [index: number]: UserTabContent }
	}

/** A message of the user tab, shown as one row of a table2col: the optional label, and the value. The client renders
 * by property and does not parse the text, so a message is a whole phrase, not a part of a sentence around an email or link.
 * A message has one value, which is text, an email address, or a link */
type UserTabMsg = { label?: string } & (
	| { txt: string } // text. with no label, the text spans both columns
	| { email: string } // an email address, shown as a mailto link
	| { link: string }
) // an http(s) url, shown as a link

/** What the mass nav user tab shows, as returned by massNav.tabs.user.getContent(). text, not html */
type UserTabContent = {
	/** the heading, in place of the default sign-in status such as 'Signed in' */
	status?: string
	/** the messages under the heading, one row each */
	msgs?: UserTabMsg[]
	/** a list under the message, such as the sites that the user has access to. the empty items are left out */
	list?: { label: string; items: string[] }
	/** true if the signed-in user has only public access, such as a public role, so that the default heading
	 * reads 'Public access' instead of 'Signed in' */
	isPublic?: boolean
	/** the phrase for the middle row of the tab, such as the role or the level of access of the user, in place of
	 * the default sign-in phrase such as 'Signed in' */
	tabLabel?: string
}

/** The auth of the user, as passed to massNav.tabs.user.getContent() */
type UserTabHookArg = {
	/** the keys of the selectCohort value that the content is for, [] if the ds has no selectCohort */
	cohortKeys: readonly string[]
	/** the clientAuthResult of the user's jwt payload, {} when the user has not signed in */
	clientAuthResult: any
	/** the dataset names in the login jwt of the user's active session, [] if none */
	datasets: readonly string[]
	/** true if the user has an active session for a termdb credential of the dataset */
	isUserLoggedIn: boolean
}

export type MassNavAboutTabEntry = MassNavTabEntry & {
	/** html string, can include links to other
	 * pages (e.g., tutorials, google group) */
	additionalInfo?: string
	/** static html contents to show specifically in "about" tab subheader
	 * maybe used for other tabs as well.
	 * Will not render if cohort.termdb.selectCohort is present */
	html?: string
	/** declare data release. Shown with the server info */
	dataRelease?: {
		/** data release version */
		version: string
		/** link to data release page */
		link: string
	}
	/** "active" items shown in the about tab. clicking an item launches a plot, opens a
	 * chart-specific menu (item.openChartMenu), or opens a menu of launch items (item.menu) */
	activeItems?: {
		/** how to render the items. 'buttons' (default) = compact inline buttons.
		 * 'cards' = large square tiles that lift on hover */
		layout?: 'buttons' | 'cards'
		/** css selector of the element of .html to render the heading and items in, e.g. '.examples';
		 * else they follow the other contents */
		holderSelector?: string
		/** optional heading and text above the items */
		title?: string
		description?: string
		items: ActiveItem[]
		// can add holderStyle to customize
	}
	/** when true, render the world map from termdbConfig.geomap directly on the landing (about) tab */
	showGeomap?: boolean
	/** render the sunburst of cohort.termdb.sunburst.twLst on the landing (about) tab. an object gives it a
	 * heading and text, and a holderSelector: css selector of the element of .html to render it in; else it
	 * follows the other contents, before active items that have no holderSelector */
	showSunburst?: boolean | { holderSelector?: string; title?: string; description?: string }
	/** disclaimer text. can expand with rendering customizations */
	disclaimer?: {
		text?: string
	}
	/** guided tours, shown as cards in a section of the about tab. clicking a card starts the tour. The tours are
	 * in client/tutorials/mass/tours, see client/tutorials/README.md. The dataset only lists the ones that it shows
	 * and may override any part of them */
	tutorials?: {
		/** optional heading and text above the tours */
		title?: string
		description?: string
		/** the tours to show, in order */
		tours: TutorialChoice[]
	}
}

/** a tour that a dataset shows */
export type TutorialChoice = {
	/** the id of a tour of client/tutorials/mass/tours, such as 'summary' */
	id: string
	/** what the dataset changes in the tour */
	overrides?: TutorialOverrides
}

/** The changes to a tour. They are applied in the browser when the about tab loads, and the changed tour is checked
 * there too: a tour that is not valid after the changes is not shown, with a message. The server only checks the
 * shape of this object when the dataset loads. Give either steps, or editSteps and insertSteps */
export type TutorialOverrides = {
	/** replaces the title of the card, string or html */
	title?: string
	/** replaces the text under the title on the card */
	subtitle?: string
	/** replaces all the steps of the tour */
	steps?: TutorialStep[]
	/** changes steps of the tour by the id of the step. An object has the fields to replace in the step, and null
	 * removes the step */
	editSteps?: { [stepId: string]: TutorialStepEdit | null }
	/** adds steps, each list after the step with the id */
	insertSteps?: { after: string; steps: TutorialStep[] }[]
}

/** the fields of a step that an override may replace. The type and the id of a step stay as they are: to change
 * the type, replace the step */
export type TutorialStepEdit = Partial<{
	title: string
	text: string
	target: string | string[]
	advanceOn: TutorialAdvanceOn
	side: TutorialPopoverSide
	action: { type: string; [key: string]: any }
	chartType: string
	timeoutMs: number
}>

/** a tour, as it is in client/tutorials/mass/tours */
export type TutorialEntry = {
	/** the id that a dataset gives to choose this tour */
	id: string
	/** string or html shown as the title of the tour's card */
	title: string
	/** optional secondary text shown under the title on the card */
	subtitle?: string
	/** the steps of the tour, in order */
	steps: TutorialStep[]
}

export type TutorialPopoverSide = 'top' | 'right' | 'bottom' | 'left'

/** how a highlight step moves on: 'next' (default) when the user clicks the popover's next button,
 * 'click' when the user clicks the highlighted element, {chartType} when the user makes a plot of that
 * chartType, or of any of a list of them, during this step, such as by picking a variable, or {visible} when the
 * element with that data-testid shows, such as the next part of a form after the user filled in the first. The
 * popover has no next button for the last three. The plot of {chartType} becomes the tour's plot */
export type TutorialAdvanceOn = 'next' | 'click' | { chartType: string | string[] } | { visible: string }

/** a step is one of the following, told apart by .type. Each has an id that is unique in its tour, which an override
 * uses to find the step */
export type TutorialStep =
	| {
			id: string
			/** shows a popover that is not attached to an element */
			type: 'info'
			title: string
			text: string
	  }
	| {
			id: string
			/** highlights an element and shows a popover next to it */
			type: 'highlight'
			/** the data-testid of the element to highlight, such as sjpp-chart-btn-summary, or a list of them to
			 * highlight a box around all of them, for a control that is made of separate elements. The first visible
			 * element of each testid is used. With advanceOn 'click', a click on any of them counts. An e2e test of
			 * the tour fails if a testid is renamed */
			target: string | string[]
			title: string
			text: string
			advanceOn?: TutorialAdvanceOn
			/** where the popover is, relative to the element. The default is the side with the most room. Set it when the
			 * user opens a menu from the element, so that the popover does not cover the menu */
			side?: TutorialPopoverSide
	  }
	| {
			id: string
			/** runs an app action (e.g. tab_set, plot_create) on behalf of the user. The plot that the tour made
			 * with plot_create, or found with waitFor.chartType, is the tour's plot: a plot_ action that has no
			 * id, such as plot_edit to change a setting, applies to it */
			type: 'dispatch'
			action: { type: string; [key: string]: any }
	  }
	| {
			id: string
			/** pauses the tour until all the given conditions hold. gives up after timeoutMs (default 5000)
			 * and ends the tour with a message. Needs at least one condition */
			type: 'waitFor'
			/** a visible element with this data-testid exists */
			target?: string
			/** a plot of this chartType exists, such as one that the user created. It becomes the tour's plot */
			chartType?: string
			timeoutMs?: number
	  }

type ActiveItem = {
	/** string or html to show inside the button for the item, potentially allow to include <image> as logo */
	title: string
	/** optional secondary text shown under the title (cards layout) */
	subtitle?: string
	/** optional html (e.g. <img>, <svg>, emoji) shown as the tile icon (cards layout) */
	icon?: string
	/** plot object describing the plot to be launched via plot_create.
	 * Required unless openChartMenu is set. */
	plot?: object
	/** instead of directly launching a plot, open a chart-specific menu (e.g. a gene
	 * search) for chart types that require user input before a plot can be created.*/
	openChartMenu?: string
	/** instead of launching one plot, open a menu of launch items under the item, in
	 *  labelled groups; each entry launches like an item (plot or openChartMenu) */
	menu?: { label?: string; items: ActiveItem[] }[]
}

type Title = {
	text: string
	link?: string
}

type ViewMode = {
	byAttribute?: string
	byInfo?: string
	inuse?: boolean
}

/*** types supporting Mds Dataset types ***/

/** The named export "claims" of a dataset file: what the file states for each dataset entry of
serverconfig.genomes[].datasets[] that uses it. A key is the name of the genome and of the entry, such as
'hg38/ABC'.

	export const claims: DsClaims = { 'hg38/ABC': { dataDirs: ['files/hg38/abc'] } }

serverconfig.claimsOverride has the same keys: each property that it has for an entry replaces that property
of the export, see server/src/tpFiles/claims.ts */
export type DsClaims = { [genomeAndLabel: string]: DsClaimsEntry }

export type DsClaimsEntry = {
	/** the folders, relative to tpmasterdir, that hold the files of the dataset, such as ['files/hg38/abc'];
	an empty list for a dataset that has no folder of its own */
	dataDirs: string[]
	/** files or folders under dataDirs, each with the datasets that it names; checked and kept by the
	server, and not read for a request */
	shares?: DsShare[]
	/** as requiresAuthCred of the dataset; false when missing */
	requiresAuthCred?: boolean
}

export type DsShare = {
	/** a file or folder under a folder of dataDirs, relative to tpmasterdir */
	path: string
	/** '*', or a list of dataset names: the name of a dataset of the same genome, or genome/name */
	with: string[] | '*'
	/** an optional flag of the share */
	onlyIfProtected?: boolean
}

/** Files of a dataset that a client requests by their path. Each path is relative to tpmasterdir.
 * A file is listed in one of these lists only: a file that is in two of them is neither sent nor read as a
 * track file. */
export type FilesByPath = {
	/** json files, each sent as a whole file, such as a file of tracks */
	jsonFiles?: string[]
	/** image files, each sent as a whole file, such as the legend image of a track. The content of a file is
	 * png, jpeg, gif or svg: a file of another format is not sent. A dataset that has a login sends such a
	 * file only for a request that names the dataset, as { by: 'dsPath', genome, dslabel, file }, and not for
	 * a request by the path alone, which is what a track makes for its legend image. */
	imageFiles?: string[]
	/** track files, each read by the track route of its type, such as a bigwig or bam file. The index file
	 * next to a track file is not listed. */
	trackFiles?: string[]
	/** folders of track files: every file under such a folder is a track file, except for a file of the
	 * folder that is listed in jsonFiles or imageFiles, which is sent as that file and is not a track file */
	trackDirs?: string[]
}

type BaseMds = {
	genome?: string //Not declared in TermdbTest
	/** not read: the folders that hold the files of a dataset are the dataDirs of its claims, see DsClaims.
	A dataset whose file or serverconfig states claims is not loaded with a dataDirs here or in its entry;
	for a dataset without claims, a dataDirs here or in its entry is reported when the server starts */
	dataDirs?: string[]
	assayAvailability?: Mds3AssayAvailability | Mds3AssayAvailabilityGet | LegacyAssayAvailability
}

export type Mds = BaseMds & {
	// replaced by mds3!!!
	isMds: boolean
	about?: KeyVal[]
	sampleAssayTrack?: FileObj
	singlesamplemutationjson?: FileObj
	cohort?: any
	queries?: any
	mutationAttribute?: any
	version?: { label: string; link: string }
	gene2mutcount?: any
	locusAttribute?: any
	alleleAttribute?: {
		attributes: {
			[attrName: string]: {
				label: string
				isnumeric: number
				filter: number
			}
		}
	}
}

type PreInitStatus = {
	/**
	 * status: 'OK' indicates a valid response
	 *
	 * status: 'recoverableError' may cause the server code to retry until the response is healthy,
	 * depending on the server startup code flow
	 *
	 * other status will be considered fatal error
	 * */
	status: string
	/** response message as related to the status */
	message?: string
	/** arbitrary response payload properties that is specific to a dataset */
	[props: string]: any
}

export type PreInit = {
	/**
	  getStatus() is used to make sure that data sources are ready before starting to query data;
		for example, wait on GDC API server to be healthy before starting to initialize, 
		or wait for intermittent network errors to clear on a network mount; 
		HTTP connection timeout errors or status 5xx are considered recoverable,
		status 4xx are not considered recoverable (client-related request errors)
	*/
	getStatus?: (ds?: any) => Promise<PreInitStatus>
	/**
	 * launch-time case-sample id caching, owned by the dataset (populates ds.__gdc / ds.__mmrf
	 * + ds.sampleId2Type). Runs blocking (mds3.init.js, after dictionary.build) unless the
	 * dataset opts into the nonblocking phase via ds.init.hasNonblockingSteps (gdc).
	 */
	cacheSamples?: (ds: any) => Promise<void>
	/**
	 * dev only, used to test preInit handling by simulating different
	 * responses in a known sequence of steps that may edit the preInit
	 * response
	 */
	test?: {
		/** the current number of calls to preInit.getStatus() */
		numCalls: number
		/**
		 * an arbitrary response payload property that is edited in mayEditResponse()
		 * for example, this is used to simulate a stale or current GDC version
		 * */
		minor: number
		/**
		 * a callback to potentially edit the preInit.getStatus() response
		 */
		mayEditResponse: (response: any) => any
	}
}

/** see details in termdb.server.init.ts
 */
export type isSupportedChartCallbacks = {
	[chartType: string]: boolean | ((f: any) => boolean | undefined)
}

/** the ky retry options of the requests to a url substring, see server/src/xfetch.hostpath.ts;
 * the functions are called by ky, see the ky retry option documentation */
export type FetchRetry = {
	/** the maximum number of retries */
	limit?: number
	/** the request methods to retry; ky retries only the idempotent ones by default */
	methods?: string[]
	/** the response statuses to retry */
	statusCodes?: number[]
	/** the longest wait, in ms, for a Retry-After or similar response header */
	maxRetryAfter?: number
	/** the longest delay, in ms */
	backoffLimit?: number
	/** the delay, in ms, before a retry, given the attempt count from 1 */
	delay?: (attemptCount: number) => number
	/** adjusts a delay, such as randomly, so that parallel requests do not all retry at once */
	jitter?: boolean | ((delay: number) => number)
	/** whether to retry after an error, which may override the other options */
	shouldRetry?: (state: { error: Error; retryCount: number }) => boolean | undefined | Promise<boolean | undefined>
	/** other ky retry options */
	[option: string]: any
}

/** the xfetch() options of the requests to a url substring, see server/src/xfetch.hostpath.ts */
export type FetchHostpathOptions = {
	/** the message of an error when the API is busy or not responding, such as one that names the API,
	 * instead of the default message */
	networkErrorMessage?: string
	/** the ky retry option, instead of the ky defaults */
	retry?: FetchRetry
}

/** url substring, such as a host or a host and path -> xfetch() options */
export type FetchOptionsByHostpath = {
	[hostpath: string]: FetchHostpathOptions
}

export type Mds3 = BaseMds & {
	/** changes to the driver knowledge base of the genome, by which the server ranks the driver events of a
	sample of this dataset; false for no ranking. Absent: the genome kb as is */
	driverKb?: false | DriverKbOverlay
	/** set in initGenomesDs.js during launch, should use .genomename instead of .genome */
	genomename?: string // use this
	genome?: string // avoid using it
	/** server-side genome obj to which this ds belongs to is attached here in initGenomesDs.js during launch, 
	so this obj can be conveniently available to server side functions without having to introduce extra param
	TODO apply Genome type
	*/
	genomeObj?: any
	label?: Title
	isMds3: boolean
	loadWithoutBlocking?: boolean
	preInit?: PreInit
	/** the xfetch() options of the requests that this dataset makes to an external API, which mds3.init
	 * registers before the dataset's first request, see server/src/xfetch.hostpath.ts */
	fetchOptionsByHostpath?: FetchOptionsByHostpath
	init?: {
		/** number of milliseconds to wait before calling th preInit.getStatus() again */
		retryDelay?: number
		/** maximum number of tries to complete initialization, including preInit.getStatus() before validation steps
		 * and the nonblocking steps after validation. Before the retryMax is reached, errors are considered recoverable;
		 * errors when retryMax is reached will be fatal. */
		retryMax?: number
		/** option to trigger mds3InitNonblocking() on this dataset */
		hasNonblockingSteps?: boolean
		/** returns a message while the ds is still caching at launch, or undefined once it is ready.
		lets the server gate requests on readiness without knowing which ds it is */
		notReadyMessage?: () => string | undefined
		/** server-computed cumulative count of the attempted init retries */
		currentRetry?: number
		/**
		 * optional callback to send notifications of pre-init errors
		 * for St. Jude, this may reuse code that post to Slack channel;
		 * in dev and other portals, this may use custom callbacks
		 * */
		errorCallback?: (response: PreInitStatus) => void
	}
	/** optional callback to invoke non-blocking code after dataset query validation in mds3.init.js;
	 * for GDC, this callback is created after buildDictionary in initGdc.js
	 **/
	initNonblocking?: (a: any) => void
	viewModes?: ViewMode[]
	dsinfo?: KeyVal[]
	queries?: Mds3Queries
	cohort?: Cohort
	/** this will be used instead of relying on the pp server's default common charts  */
	commonCharts?: isSupportedChartCallbacks
	/** this is usually provided when commonCharts is not specified and
	 * the pp server provides a set of default charts that is mostly based on
	 * a dataset's available data, assay, and/or auth credentials */
	isSupportedChartOverride?: isSupportedChartCallbacks
	// TODO FIXME nest termdb under cohort
	termdb?: Termdb
	/** if ds uses filter0, ds must supply this method
	input: unverified filter0 obj
	output: validated filter0 obj, or undefined
	*/
	validate_filter0?: (f: any) => void
	getFilter0SampleTypesLst?: (filter: any, ds: any) => { sampleTypes?: number[]; childSampleTypes?: number[] }[]
	/** ds-supplied getter, maps a ssm id to a canonical ENST name */
	ssm2canonicalisoform?: { get?: (q: any) => any }
	/** mds3 tk displays presence and occurrence of genomic alterations, but not including samples harboring each alteration
	when clicking on an alteration (as well as other tasks) it will need to identify actual alteration-harboring samples
	this setting enables this action
	it is dependent on at least one type of genomic alteration supported in ds.queries{}
	*/
	variant2samples?: Variant2Samples
	scatterplots?: Scatterplots
	/** disables switching to genomic mode for the protein view mds3 tk of this ds
	works by preventing block gmmode menu from showing "genomic" option
	is only passed via mds3 adhoc ds copy, but not termdbConfig
	for lack of a better place to put this attribute, as it's not appropriate to put in queries.snvindel{}
	as snvindel is optional so even a cnv-only ds can disable genomic mode
	*/
	noGenomicMode4lollipopTk?: true
	/** if ds.queries{} exists, server launch adds this convenient getter to wrap multiple queries data types
	 */
	/** Returns a Map from term wrapper $id to an object keyed by sample ID. Messages on incomplete data of a
	 * tw.q.forTrack term are added to alerts[]. */
	mayGetGeneVariantData?: (
		tw: { $id: string; term: BaseTerm; q: object },
		q: object,
		alerts?: string[]
	) => Promise<Map<string, Record<string, { key: string; value?: string; label?: string; values: unknown[] }>>>
	/** optional key-value pairs to pass to genomic queries getter when called in mayGetGeneVariantData() 
	- only used in mayGetGeneVariantData! not in mds3.load.js
	- for now only passed to snvindel.*.get and not yet other data types; add when needed
	the param contents will be assessed by ds specific getter
	this is serverside only, not passed to termdbConfig
	*/
	mayGetGeneVariantDataParam?: {
		[key: string]: any
		/** this flag determines whether geneVariant data is filtered during post-processing
		normally, geneVariant data is filtered during data query
		but the filter structure used by gdc is not compatible with
		geneVariant data filtering, so this flag is used to filter
		data during post-processing */
		postProcessDtFilter?: boolean
	}
	/** option to require an auth dsCredentials entry for this dataset in serverconfig, in order to load this dataset during server startup */
	requiresAuthCred?: boolean
	/** files of this dataset that a client requests by their path, such as a json file of tracks that a
	 * link names, and the files of those tracks */
	filesByPath?: FilesByPath
	demoJwtInput?: {
		[role: string]: {
			datasets?: string[]
			/** unstructured json object */
			clientAuthResult?: object
			// below will be assigned by /demoToken route handler if not specified
			iat?: number // jwt issued at time, unix time in seconds
			exp?: number // jwt expiration, unix time in seconds
			email?: string
		}
	}
	/** gdc-specific caches, populated by preInit.cacheSamples() */
	__gdc?: any
	/** mmrf-specific helpers */
	__mmrf?: any
	// !!! TODO: improve these type definitions below !!!
	serverconfigFeatures?: any
	/** a dataset may supply custom URL host and headers to use when making external API requests, such as for GDC */
	getHostHeaders?: (
		q?: any,
		overrides?: { [key: string]: string }
	) => {
		host: {
			[apiStyle: string]: string
		}
		headers?: {
			[field: string]: string
		}
	}
	/** a dataset may track req.headers based on a req.query, abort signal, and/or filter0;
	 * this tracking is necessary since the req.headers is not necessarily passed through all to downstream code
	 * when processing external API-based dataset data, such as for GDC, but req.query.__abortSignal and filter0
	 * both much more likely to be passed as-is and make it to when `getHostHeaders()` is called */
	trackReqHeaders?: (req: any, res: any) => void
	/** a dataset may supply additional information to include in the `/healthcheck` response payload, nested under byDataset[dslabel][genome] = {} property */
	getHealth?: (ds: any) => {
		[key: string]: any
	}
}

export type Mds3WithCohort = Mds3 & {
	cohort: Cohort
	/** Server-only aggregation capability resolver, installed during dataset initialization. */
	getAvailableAggregateMethods?: (terms?: BaseTerm[]) => AggregateMethodOption[]
}
