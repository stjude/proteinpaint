import type { TermTypes } from '../terms/constants.ts'
import type { Filter } from '../filter.ts'

/** */
// Helps track ambiguous points in the LLM reasoning process for debugging and improvement purposes.
// Create a fresh array per request/pipeline run to avoid sharing mutable state across module consumers.
export const createAmbiguousPoints = (): string[] => []

export type ChatRequest = {
	genome: string
	dslabel: string
	filter?: Filter
	/** user prompt */
	prompt: string
	__protected__?: any
}

export type TextResponse = {
	type: 'text'
	/** Plain text message to display in the chat */
	text: string
}
export type HtmlResponse = {
	type: 'html'
	/** Pre-approved HTML from the dataset JSON resources array */
	html: string
}
export type PlotResponse = {
	type: 'plot'
	plot: object
	msg?: string
	/** Specifies what action to take e.g. Summary plot or no action. Will add more chart types later */
}

export interface GeneDataTypeResult {
	gene: string
	dataType: string
}

/** Gene data types a dataset supports, for the mass omnisearch to decide which gene-search actions
 * (expression / variant sub-types / methylation / genome browser) to offer. */
export interface GeneDataTypeAvailability {
	geneExpression: boolean
	dnaMethylation: boolean
	snvindel: boolean
	cnv: boolean
	svfusion: boolean
	/** True when any genomic-alteration data type (snvindel/cnv/svfusion) is available, meaning a
	 * genome browser can be seeded for the gene. Derived from the three flags above. */
	genomeBrowser: boolean
	/** True when the dataset has splice junction data (ds.queries.junction), meaning the genome browser's splice
	 * junction track can be opened over the gene. Independent of `genomeBrowser`. */
	junction?: boolean
}

/** One matched gene together with the data types available for that specific gene. */
export interface GeneMatch {
	gene: string
	dataTypes: GeneDataTypeAvailability
	/** Default genomic coordinate for the gene, used to seed a genome browser track (e.g. the DNA
	 * methylation region picker) so the client needs no separate genelookup request. Null when the
	 * gene is not resolved to a coordinate (only resolved for genes that need a genome browser). */
	coord: { chr: string; start: number; stop: number } | null
}

/** One matched sample. Only sent when the dataset allows displaying sample ids
 * (authApi.canDisplaySampleIds); a dataset that does not permit it yields no samples at all, so the
 * client needs no permission check of its own. */
export interface SampleMatch {
	id: number | string
	name: string
	/** The other names of the sample, when it has any. A sample is also matched by an alias. */
	aliases?: string[]
	/** Sample selection for the single-cell viewer, when this sample has single-cell data. */
	singleCell?: { sID: string; eID?: string }
	/** Facet-table assays available for this sample, when track-list facet data exists. */
	assays?: { facet: string; names: string[] }[]
	/** true when the sample has plain whole-slide images on disk
	 (ds.queries.w2.wsiFolder); shows the "Whole Slide Images" action */
	wsimages?: boolean
}

/** Mass omnisearch request fields beyond the genome/dslabel/prompt (see runOmnisearch in server/src/chat/search.ts) */
export interface OmnisearchRequest {
	/** The result kinds to search, named by their key in OmnisearchResult. When omitted the server searches only
	 * dictionary terms and genes; samples (an all-samples scan) and a coordinate are searched only when listed. */
	include?: OmnisearchResultKey[]
	/** "chr:start-stop" spellings of a typed genomic region; the server resolves the first valid one when
	 * 'coord' is included */
	coordCandidates?: string[]
}

/** The fields of OmnisearchResult that hold matches (everything but its metadata). These name the result
 * kinds: the `include` list of a request, and the key of a client search result handler. */
export type OmnisearchResultKey = Exclude<keyof OmnisearchResult, 'totals' | 'error'>

/** Result of the mass omnisearch: matched dictionary terms and matched genes, each carrying its own
 * available gene data types so the client can offer the appropriate per-gene action buttons. */
export interface OmnisearchResult {
	dictionaryTerms: any[]
	genes: GeneMatch[]
	/** Matched samples. Always [] for a dataset that does not allow displaying sample ids. */
	samples: SampleMatch[]
	/** Total match count per result type BEFORE the per-type display cap. Lets the client show a
	 * "Displaying N out of M" note when a type's matches were truncated (total > the returned array length). */
	totals?: { dictionaryTerms: number; genes: number; samples: number }
	/** Parsed genomic coordinate when the prompt is a valid "chr:start-stop" range AND the dataset
	 * supports the genome browser genomic view (has snvindel/cnv/svfusion/junction and gbRestrictMode !== 'protein').
	 * Null/absent otherwise. Resolved server-side (via string2pos) so the client needs no genome object. */
	coord?: { chr: string; start: number; stop: number } | null
	error?: any
}

export type LlmConfig = {
	provider: 'SJ' | 'ollama' | 'huggingface' | 'azure'
	EmbeddingProvider: 'SJ' | 'ollama' | 'huggingface' | 'azure'
	EmbeddingProviderApi: string
	api: string
	apiToken?: string
	EmbeddingProviderApiToken?: string
	model: ModelConfig
	embeddingModelName: string
	/** Whether to load the embedding model locally (via transformers.js) or call a remote API. Defaults to 'api'. */
	embeddingModelAccess?: 'local' | 'api'
	/** Smaller model to use for LLM classification fallback. Defaults to `model` if not set. */
	classifierModelConfig?: ModelConfig
	/** Log verbose debug output (e.g. raw embedding arrays) to the terminal. Defaults to false. */
	verbose?: boolean
}

export type ModelConfig = {
	modelName: string
	maxTokens: number
}

export interface GeneSetDataTypeResult {
	geneSet: string
	dataType: typeof TermTypes.SSGSEA | typeof TermTypes.GENE_VARIANT | 'ambiguous' | typeof TermTypes.GENE_EXPRESSION
}

export type ChatResponse = TextResponse | HtmlResponse | PlotResponse

export type SummaryType = {
	/** Name of 1st term */
	term: string
	/** Name of 2nd term */
	term2?: string
	/** Optional simple filter terms */
	simpleFilter: FilterTerm[]
	/** Optional explicit child type requested by the user. If omitted, the logic of the data types picks the child type. */
	childType?: 'violin' | 'boxplot' | 'sampleScatter' | 'barchart'
}

export type FilterTerm =
	| CategoricalFilterTerm
	| NumericFilterTerm /** FilterTerm can either be numeric or categorical  */

export type CategoricalFilterTerm = {
	/** Name of categorical term */
	term: string
	/** The category of the term */
	category: string
	/** join term to be used only when there is more than one filter term and should be placed from the 2nd filter term onwards describing how it connects to the previous term */
	join?: 'and' | 'or'
}

export type NumericFilterTerm = {
	/** Name of numeric term */
	term: string
	/** start position (or lower limit) of numeric term */
	start?: number
	/** stop position (or upper limit) of numeric term */
	stop?: number
	/** join term to be used only when there is more than one filter term and should be placed from the 2nd filter term onwards describing how it connects to the previous term */
	join?: 'and' | 'or'
}

export type DbRows = {
	/** Id of the term */
	id?: string
	/** Name of the term */
	name: string
	/** Description of the term in plain language */
	description: string
	/** The type of variable stored in the DB (e.g. categorical, float) */
	term_type: string
	/** Array of {key,value} terms storing the possible categories for a categorical variable */
	values: DbValue[]
}

export type DbValue = {
	/** Name of the key */
	key: string
	/** Object of values corresponding to the key */
	value: any
}

export type ClassificationType =
	| plot_type
	| resource_type
	| none_type /** Variable containing the type of action the UI needs to take */

export type plot_type = {
	/** When type == plot, show the corresponding plot in the plot field */
	type: 'plot'
	/** The type of plot to be displayed on the UI.
	 *  Standard categories are listed; datasets may define additional custom categories. */
	plot: 'summary' | 'dge' | 'survival' | 'matrix' | 'sampleScatter' | 'hierCluster' | 'genomeBrowser'
}

export type resource_type = {
	/** When type == resource, invoke the resource agent to return a matching resource link */
	type: 'resource'
}

export type none_type = {
	/** When type == none, the query did not match any known category */
	type: 'none'
}

/** Top-level classification returned by classifyQueryAndPlotType: plot (with its plot type already resolved), notplot, or binaryQuery */
export type QueryClassification = { type: 'plot'; plotType: PlotType } | { type: 'notplot' } | { type: 'binaryQuery' }

/** Specific plot type, now resolved together with QueryClassification in classify1.ts */
export type PlotType =
	| 'summary'
	| 'dge'
	| 'survival'
	| 'cox'
	| 'matrix'
	| 'prebuiltscatter'
	| 'hiercluster'
	| 'genomeBrowser'

export type DEType = {
	/** Name of group1 which is an array of filter terms */
	group1: FilterTerm[]
	/** Name of group2 which is an array of filter terms */
	group2: FilterTerm[]
	/** Method used for carrying out differential gene expression analysis */
	method?: 'edgeR' | 'limma' | 'wilcoxon'
}

export type MatrixType = {
	/** Names of dictionary terms to include as rows in the matrix (e.g. "Diagnosis", "Gender", "Race") */
	terms?: string[]
	/** Names of genes to include as gene variant rows in the matrix (e.g. "TP53", "KRAS", "NRAS") */
	geneNames?: string[]
	/** Names of gene sets containing ssGSEA enrichment scores */
	genesetNames?: string[]
	/** Optional simple filter terms to restrict the sample set */
	simpleFilter?: FilterTerm[]
}

export type HierClusterType = {
	/** Names of genes to include in the hierarchical clustering (e.g. "TP53", "KRAS", "BCR") */
	geneNames?: string[]
	/** Names of gene sets containing list of genes to be used for hierarchical clustering */
	genesetNames?: string[]
	/** Optional simple filter terms to restrict the sample set */
	simpleFilter?: FilterTerm[]
}

export type SampleScatterType = {
	/** Name of the pre-built plot (e.g. "Transcriptome t-SNE", "Transcriptome UMAP") */
	plotName: string
	/** Term or gene name to overlay as color, or null to remove color overlay */
	colorTW?: string | null
	/** Term or gene name to overlay as shape, or null to remove shape overlay */
	shapeTW?: string | null
	/** Term or gene name to overlay as Z-divide, or null to remove divide overlay */
	term0?: string | null
	/** Optional simple filter terms */
	simpleFilter?: FilterTerm[]
}
