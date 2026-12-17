import type { LlmConfig, QueryClassification, PlotType } from '#types'
import { mayLog } from '#src/helpers.ts'
import type { MsgToUser } from './scaffoldTypes.ts'
import { isMsgToUser } from './scaffoldTypes.ts'
import { route_to_appropriate_llm_provider } from './routeAPIcall.ts'

/**
 * Classify a user query as plot, notplot, or binaryQuery, and (if plot) its specific plot type, using a single LLM call.
 *
 * @param user_prompt  The raw user query string.
 * @param llm          LLM configuration (provider, model names, API endpoint).
 * @returns            QueryClassification, with `plotType` included when type is 'plot'
 */
export async function classifyQueryAndPlotType(
	user_prompt: string,
	llm: LlmConfig
): Promise<QueryClassification | MsgToUser> {
	const prompt = `You are a classifier for a genomics/clinical dataset analysis tool. 

	## STEP 1: Classify the user query into exactly one category
- "plot": the query asks to visualize, explore, retrieve, or ask questions about data values in the dataset, OR to modify an existing plot. This includes ANY question that can be answered by looking at the actual patient/sample data — such as gene expression, survival, mutations, clinical variables (age, sex, diagnosis, ancestry, etc.), subtypes, karyotypes, distributions, comparisons, ranges, counts, or plot modifications (change color, remove overlay, update filters, switch chart type). Examples: "What are the karyotypes of chr8?", "Show TP53 expression", "How many patients have subtype X?", "What's the age range of female patients?", "Remove the color from the t-SNE", "Color the UMAP by sex".
- "binaryQuery": the query is asking if the dataset has specific data variables, data types or asks if it supports certain plots and analyses. This includes queries like "does this dataset support xyz?", "does it have xyz?", etc.
- "notplot": the query is NOT about the dataset's patient/sample data at all. This includes general knowledge questions, casual conversation, requests for meta-information about the dataset (links, papers, documentation), or anything not about analyzing or visualizing the data.

## STEP 2: ONLY IF category is "plot", also classify which plot type the query is, from this list: summary, dge, survival, cox, matrix, prebuiltscatter, hiercluster, genomeBrowser. If category is NOT "plot", set "plotType" to null.

Definitions:
- summary: distribution, comparison, or relationship of one or two variables. This includes scatter plots comparing two variables (e.g. "variable A vs variable B"), violin plots, bar charts, and any query about expression distribution or group comparison. Use this when comparing a single variable across groups or subtypes (e.g. "Compare Asparaginase LC50 between CRLF2, DUX4, and MEF2D subtypes" — this is ONE variable filtered by subtypes, not multiple genes).
- dge: differential gene expression analysis (e.g. fold change, differentially expressed genes between groups)
- matrix: expression overview of two or more GENE NAMES displayed together (e.g. heatmap, expression landscape, expression matrix, side-by-side gene expression). The multiple items must be gene names (e.g. TP53, KRAS, CDKN2A) or can be displayed with clinical variables such as molecular subtype, diagnosis group, ancestry/race, gender/sex etc.
- prebuiltscatter: ONLY for pre-built dimensionality reduction embeddings (UMAP, t-SNE, PCA). Maybe used for overlaying clinical variables or gene expression or geneset enrichment scores. Do NOT use this for scatter plots comparing two variables — those are summary.
- hiercluster: hierarchical clustering of genes, metabolites, or other numeric features across samples (e.g. "cluster these genes", "hierarchical clustering of TP53 KRAS BCR", "gene expression clustering", "cluster metabolites"). Use this when the user explicitly asks for clustering, dendrogram, or heatmap with clustering. The prompt should include the word "cluster" or "dendrogram" and/or explicitly describe clustering of multiple genes or features across samples.
- genomeBrowser: genomeBrowser plot showing mutation distribution along a gene or protein locus (e.g. "genomeBrowser plot of ABC5 mutations", "mutation distribution along YCAS, lollipop plot of chr4:2434-3434, lollipop plot for YVF4 gene"). Use this when the user explicitly asks for a genomeBrowser plot or describes a plot with mutation positions along a gene or protein.
- survival: survival analysis or time-to-event analysis (e.g. Kaplan-Meier, overall survival, event-free survival).
- cox: Cox proportional-hazards regression, hazard ratios, proportional-hazards modeling, or multivariable time-to-event analysis. Do not use this for ordinary Kaplan-Meier/survival curve requests.

IMPORTANT: "plotType" must be exactly one word from that list, with the exact case shown, or null. Do not return chart type names like "violin", "box plot", or "bar chart".

Return ONLY a JSON object conforming to this schema, with no explanation, no markdown, no extra keys:
{ "category": "plot" | "notplot" | "binaryQuery", "plotType": "summary" | "dge" | "survival" | "cox" | "matrix" | "prebuiltscatter" | "hiercluster" | "genomeBrowser" | null }

Query: "${user_prompt}"
JSON response:`

	const response = await route_to_appropriate_llm_provider(prompt, llm, llm.classifierModelConfig)
	if (isMsgToUser(response)) return response
	let parsed: { category: string; plotType: string | null }
	try {
		parsed = JSON.parse(response) as { category: string; plotType: string | null }
	} catch (e) {
		mayLog(`classifyQueryAndPlotType: failed to parse response: ${response}`, e)
		return {
			type: 'text',
			text: `classifyQueryAndPlotType: failed to parse response: ${response}` + e
		} as MsgToUser
	}
	const category = parsed.category?.trim().toLowerCase()
	mayLog(`--> classifyQuery: "${category}"`)

	if (category === 'plot') {
		const plotType = parsed.plotType?.trim() as PlotType
		if (!plotType) throw new Error(`classifyQueryAndPlotType: category is "plot" but plotType is missing: ${response}`)
		mayLog(`--> classifyPlotType: ${plotType}`)
		return { type: 'plot', plotType }
	}
	if (category === 'notplot') return { type: 'notplot' }
	if (category === 'binaryquery') return { type: 'binaryQuery' }

	mayLog('classify1.ts: unexpected LLM response:', response)
	throw new Error(`classify1.ts: LLM returned "${category}" (expected "plot" or "notplot" or "binaryQuery")`)
}
