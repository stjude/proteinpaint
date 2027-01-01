import type { RouteApi, RoutePayload } from '#types'
import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import serverconfig from '#src/serverconfig.js'
import { authApi } from '#src/auth.js'
import { get_ds_tdb } from '#src/termdb.js'
import { filterTerms } from '#src/termdb.server.init.ts'
import { typeGroup } from '#shared/terms.js'
import { getUnavailableAnalysesOnce } from '#src/utils/unavailableAnalyses.ts'
import { getEnrichmentCollection } from '#src/utils/geneSetCollection.ts'
import { getDriverKb } from '#src/driverRank/kb.ts'
import { isAllowedByDsHook } from '#routes/termdb.listSamples.ts'
import { getGvQueryMethods } from '#src/mds3.gvQueryMethods.ts'
import { dmrScanTakesCovariates } from '#src/utils/methylationMatrix.ts'
import {
	SINGLECELL_CELLTYPE,
	GENE_EXPRESSION,
	ISOFORM_EXPRESSION,
	METABOLITE_INTENSITY,
	PROTEOME_ABUNDANCE,
	SINGLECELL_GENE_EXPRESSION,
	DNA_METHYLATION,
	SSGSEA,
	PSEUDOBULK,
	LIGAND_RECEPTOR,
	JUNCTION,
	TERM_COLLECTION,
	SINGLECELL_NUMERIC_VALUE
} from '#types'
import type { Mds3, Mds3WithCohort } from '#types'
import { getMetaResultIds } from '#src/singleCell/validateLR.ts'
import { DEFAULT_TUMOR_OPACITY } from '#src/brainImaging/brainImaging.ts'

const payload: RoutePayload = {
	init,
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'termdb/config',
	methods: {
		get: payload
	}
}

export function init({ genomes }) {
	return async (req, res) => {
		const q = req.query
		try {
			const genome = genomes[q.genome]
			if (!genome) throw 'invalid genome'

			const mds3 = genome.datasets?.[q.dslabel]
			// a mds3 dataset may have only genomic data and no dictionary, e.g. clinvar; its track still reads this config
			if (mds3?.isMds3 && !mds3.cohort?.termdb) return makeWithoutTermdb(q, req, res, mds3, genome)

			const [ds] = get_ds_tdb(genome, q)
			return await make(q, req, res, ds, genome)
		} catch (e: any) {
			res.send({ error: e.message || e })
			if (e.stack) console.log(e.stack)
			else console.log(e)
		}
	}
}

/*
the "termdbConfig" object is returned to client side that uses vocabApi
it is evolving to encompass all aspects of mds3 dataset, not just termdb
it informs client code (mostly mass plots) what this dataset is about
the object should be light-weight with *minimum data* only
it should not include large amount of purpose-specific data (e.g. premade plots)
that data should be progressively loaded by plot code

input:
q{}
	query object
	.dslabel=str
		for identifying official dataset when checking credentials
	.embedder=str
		client portal host

req{}
	q is req.query
res
	express response

ds{}
	server side dataset object

genome{}
	server side genome obj

returns:
	a json object
*/

async function make(q, req, res, ds: Mds3WithCohort, genome) {
	const tdb = ds.cohort.termdb
	// add attributes to this object to reveal to client

	// add required attributes
	const c: any = {
		selectCohort: getSelectCohort(ds, req),
		supportedChartTypes: tdb.q?.getSupportedChartTypes(req),
		renamedChartTypes: ds.cohort.renamedChartTypes,
		allowedTermTypes: getDsAllowedTermTypes(ds),
		massSessionDuration: serverconfig.features.massSessionDuration || 30,
		// the geneset db analyses that this server build cannot run, such as without a child process, which a client hides
		unavailable: getUnavailableAnalysesOnce(),
		dataDownloadCatch: tdb.dataDownloadCatch,
		matrix: tdb.matrix,
		hierCluster: tdb.hierCluster,
		numericDictTermCluster: getNumericDictTermCluster(tdb),
		numericDictTermDA: tdb.numericDictTermDA,
		mclass: tdb.mclass,
		alwaysRefillCategoricalTermValues: tdb.alwaysRefillCategoricalTermValues,
		isGeneSetTermdb: tdb.isGeneSetTermdb,
		lollipop: tdb.lollipop,
		urlTemplates: tdb.urlTemplates,
		title: 'title' in ds.cohort ? ds.cohort.title : { text: ds.label },
		tracks: tdb.tracks,
		sampleTypes: ds.cohort.termdb.sampleTypes,
		hasSampleAncestry: ds.cohort.termdb.hasSampleAncestry,
		defaultChartType: ds.cohort.defaultChartType,
		invalidTokenErrorHandling: tdb.invalidTokenErrorHandling,
		colorMap: tdb.colorMap,
		defaultTw4correlationPlot: tdb.defaultTw4correlationPlot,
		authFilter: req.query.filter
	}
	// optional attributes
	// when missing, the attribute will not be present as "key:undefined"
	/*
	NOTE: any attribute the pruneTermdbConfig hook (invoked near the end of this fn) may
	mutate MUST be deep-copied onto `c` rather than assigned by reference — otherwise the
	hook mutates the cached `tdb` object on the dataset and leaks pruning across requests.
	plotConfigByCohort is cloned defensively below for this reason; duplicate any further
	pruneable attributes the same way. (See pruneTermdbConfig JSDoc in dataset.ts.)
	*/
	if (tdb.plotConfigByCohort) c.plotConfigByCohort = structuredClone(tdb.plotConfigByCohort)
	if (tdb.geomap) c.geomap = structuredClone(tdb.geomap)
	if (tdb.multipleTestingCorrection) c.multipleTestingCorrection = tdb.multipleTestingCorrection
	if (tdb.helpPages) c.helpPages = tdb.helpPages
	if (tdb.minTimeSinceDx) c.minTimeSinceDx = tdb.minTimeSinceDx
	if (tdb.timeUnit) c.timeUnit = tdb.timeUnit
	if (tdb.cohortStartTimeMsg) c.cohortStartTimeMsg = tdb.cohortStartTimeMsg
	if (tdb.hasAncestry) c.hasAncestry = tdb.hasAncestry
	if (tdb.logscaleBase2) c.logscaleBase2 = tdb.logscaleBase2
	if (tdb.useCasesExcluded) c.useCasesExcluded = tdb.useCasesExcluded
	if (tdb.excludedTermtypeByTarget) c.excludedTermtypeByTarget = tdb.excludedTermtypeByTarget
	if (tdb.survival) c.survival = tdb.survival
	// { <cohort>: { survival: <term>, condition: <term> } }, only for a term type with a single
	// term in that cohort; lets a plot prefill a term selector (see findLoneTermByType())
	const loneTermByType = getLoneTermByType(req, ds, tdb.loneTermByType)
	if (loneTermByType) c.loneTermByType = structuredClone(loneTermByType)
	if (tdb.regression) c.regression = tdb.regression
	const sampleView = getSampleView(tdb, ds)
	if (sampleView) c.sampleView = sampleView
	if (tdb.uiLabels) c.uiLabels = tdb.uiLabels
	// termCollections (with type: 'numeric' | 'categorical') replace legacy numericTermCollections
	if (tdb.termCollections) c.termCollections = tdb.termCollections
	if (ds.assayAvailability) c.assayAvailability = ds.assayAvailability
	if (ds.cohort.correlationVolcano) c.correlationVolcano = ds.cohort.correlationVolcano
	if (ds.cohort.boxplots) c.boxplots = ds.cohort.boxplots
	if (tdb.maxGeneVariantGeneSetSize) c.maxGeneVariantGeneSetSize = tdb.maxGeneVariantGeneSetSize
	if (tdb.maxAnnoTermsPerClientRequest) c.maxAnnoTermsPerClientRequest = tdb.maxAnnoTermsPerClientRequest
	if (tdb.limitDictTermSamplesToMutated) c.limitDictTermSamplesToMutated = tdb.limitDictTermSamplesToMutated
	if (tdb.hidePlotDocumentation) c.hidePlotDocumentation = tdb.hidePlotDocumentation
	if (tdb.hiddenSummaryCharts) c.hiddenSummaryCharts = tdb.hiddenSummaryCharts
	if (tdb.plotFilter) c.plotFilter = tdb.plotFilter
	if (tdb.sunburst) c.sunburst = tdb.sunburst
	if (tdb.mds3tkBySample) c.mds3tkBySample = structuredClone(tdb.mds3tkBySample)
	if (tdb.allowCaseDetails) c.allowCaseDetails = { sample_id_key: tdb.allowCaseDetails.sample_id_key }
	addMds3TrackSettings(c, ds)
	addRestrictAncestries(c, tdb)
	addMatrixplots(c, ds)
	addNonDictionaryQueries(c, ds, genome)

	/////////////// CAUTION //////////////
	// ensure only safe auth info is revealed to client
	c.requiredAuth = authApi.getRequiredCredForDsEmbedder(q.dslabel, q.embedder)
	const info: any = authApi.getNonsensitiveInfo(req) // type any to avoid tsc err
	c.clientAuthResult = info?.clientAuthResult || {}
	if (tdb.displaySampleIds) c.displaySampleIds = tdb.displaySampleIds(c.clientAuthResult)
	// the sample view requests sample data without a login when this is true
	if (tdb.canGetSingleSampleData)
		c.canGetSingleSampleData = await isAllowedByDsHook(req, tdb.canGetSingleSampleData, info)
	const userTab = getUserTab(ds, c.clientAuthResult, req.query.__protected__)
	c.massNav = getClientMassNav(ds.cohort.massNav, userTab)
	// app.middleware.js would have used authApi.mayAdjustFilter() to create an auth-related filter,
	// note this may be undefined if there is no ds.cohort.termdb.getAdditionalFilter
	c.authFilter = req.query.filter

	// continue to add contents that may require auth
	addScatterplots(c, ds, info)

	// Optional per-dataset hook to prune the response (e.g. drop role-restricted plots).
	// Operates on `c` only; cached attributes touched here are deep-cloned above so the
	// hook cannot leak mutations into `tdb`. See pruneTermdbConfig JSDoc in dataset.ts.
	tdb.pruneTermdbConfig?.(c, q, ds)

	res.send({ termdbConfig: c })
}

/*
the config of a mds3 dataset that has no termdb, to be read by its mds3 track.
it has no dictionary attributes, and noTermdb tells the client not to query the dictionary
*/
function makeWithoutTermdb(q, req, res, ds: Mds3, genome) {
	const c: any = {
		noTermdb: true,
		title: { text: ds.label }
	}
	addMds3TrackSettings(c, ds)
	addNonDictionaryQueries(c, ds, genome)
	c.requiredAuth = authApi.getRequiredCredForDsEmbedder(q.dslabel, q.embedder)
	const info: any = authApi.getNonsensitiveInfo(req)
	c.clientAuthResult = info?.clientAuthResult || {}
	res.send({ termdbConfig: c })
}

/* dataset-level settings of the mds3 track */
function addMds3TrackSettings(c, ds: Mds3) {
	if (ds.viewModes) c.viewModes = ds.viewModes
	if (ds.noGenomicMode4lollipopTk) c.noGenomicMode4lollipopTk = true
	if (ds.variant2samples) {
		const v = ds.variant2samples
		c.variant2samples = {
			sunburst_twLst: v.sunburst_twLst,
			twLst: v.twLst,
			type_samples: v.type_samples,
			type_summary: v.type_summary,
			type_sunburst: v.type_sunburst,
			variantkey: v.variantkey
		}
	}
}

function addRestrictAncestries(c, tdb) {
	if (!tdb.restrictAncestries) return
	c.restrictAncestries = tdb.restrictAncestries.map(i => {
		return { name: i.name, tvs: i.tvs, PCcount: i.PCcount }
	})
}
function addScatterplots(c, ds, info) {
	if (!ds.cohort.scatterplots) return
	// this dataset has premade scatterplots. reveal to client
	if (ds.cohort.scatterplots.get) {
		c.scatterplots = ds.cohort.scatterplots.get(info?.clientAuthResult)
		return
	}
	c.scatterplots = ds.cohort.scatterplots.plots.map(p => {
		return {
			name: p.name,
			dimensions: p.dimensions,
			colorTW: p.colorTW,
			shapeTW: p.shapeTW,
			colorColumn: p.colorColumn,
			sampleType: p.sampleType,
			coordsColumns: p.coordsColumns,
			settings: { sampleScatter: p.settings }, //the client settings are under sampleScatter so we add it here to avoid adding it in the dataset
			sampleCategory: p.sampleCategory,
			// per-sample plot: one cohort sample + a reference cloud
			bySample: p.bySample
		}
	})
	// when plots are generated per-sample from a folder, the plot names are sample ids.
	// signal the client to render a sample-search UI instead of one button per plot
	if (ds.cohort.scatterplots.bySample) c.scatterplotsBySample = true
}

/*
	returns the numericDictTermCluster config of a dataset for the client, with only the name of each premade
	plot: the client requests the file of a plot by its name, see termdb.file.ts
*/
export function getNumericDictTermCluster(tdb) {
	const c = tdb.numericDictTermCluster
	if (!c || !Array.isArray(c.plots)) return c
	return { ...c, plots: c.plots.map(p => ({ name: p.name })) }
}

/*
	returns the sample view settings of a dataset for the client, undefined when it has none:
	- outliers: the tiles of the genes and gene sets outlying in a sample, whether each has its data file. The
	  reference groups are sent by termdb/sampleOutliers, with the values of a sample
	- dictionary: the settings of the Dictionary tile
	- termGrids: the tiles of the grids of terms, with only the name of each grid and that of its assay:
	  termdb/sampleTermGrid sends the rows and columns of a grid with the values of a sample
	- assays: the assays that are known by terms, with the ids of their terms
*/
export function getSampleView(tdb, ds) {
	const sv = tdb.sampleView
	if (!sv) return
	const c: any = {}
	if (sv.outliers) {
		c.outliers = {
			ssGSEA: sv.outliers.ssGSEA !== false && !!ds.queries?.ssGSEA?.file,
			geneExpression: sv.outliers.geneExpression !== false && !!ds.queries?.geneExpression?.file
		}
	}
	if (sv.dictionary) c.dictionary = sv.dictionary
	if (sv.termGrids?.length)
		c.termGrids = sv.termGrids.map(g => ({ name: g.name, ...(g.assay ? { assay: g.assay } : {}) }))
	if (sv.assays?.length) c.assays = sv.assays.map(a => ({ name: a.name, termIds: a.termIds }))
	if (Object.keys(c).length) return c
}

function addMatrixplots(c, ds) {
	if (!ds.cohort.matrixplots) return
	// this dataset has premade matrixplots. reveal matrix plot names to client
	c.matrixplots = ds.cohort.matrixplots.plots.map(p => {
		return { name: p.name }
	})
}

/**
 * Adds non-dictionary methods, properties, etc. to the termdbConfig.queries{} object.
 * @param c Config object sent to the client with only relevant info for the client.
 * @param ds Entire dataset configuration from ds file. ds.queries{} contains diverse query types covering genomic, molecular, imaging etc
 * @param genome Genome obj.
 */
/** What term pickers and the genome browser read from a query for sample type selection:
 * the sample types of its data, set at init by setQuerySampleTypes() in #shared/terms.js */
function getSampleTypesPayload(q: { sampleTypes?: number[] }) {
	return { sampleTypes: q.sampleTypes }
}

export function addNonDictionaryQueries(c, ds: Mds3, genome): void {
	const q = ds.queries
	if (!q) return
	// this ds supports genomic query methods
	c.queries = {
		defaultCoord: q.defaultCoord || genome.defaultcoord,
		gbRestrictMode: q.gbRestrictMode
	}
	const q2 = c.queries
	// copy from q{} to q2{}
	if (q.snvindel) {
		q2.snvindel = {
			...getSampleTypesPayload(q.snvindel),
			allowSNPs: q.snvindel.allowSNPs,
			// details{} lists default method for computing variants, can be modified and is part of state
			// some of the stuff here are to provide user-selectable choices
			// e.g. computing methods, info fields, populations.
			details: q.snvindel.details,
			populations: q.snvindel.populations,
			mafFilter: q.snvindel.mafFilter,
			// for the mds3 track
			forTrack: q.snvindel.forTrack,
			vcfid4skewerName: q.snvindel.vcfid4skewerName,
			skewerRim: q.snvindel.skewerRim,
			ssmUrl: q.snvindel.ssmUrl,
			// vcf INFO and FORMAT fields, for the track legend and tables
			info: q.snvindel.info,
			format: q.snvindel.format
		}
		if (q.snvindel.m2csq) q2.snvindel.m2csq = { by: q.snvindel.m2csq.by }
		if (q.snvindel.byisoform?.processTwsInOneQuery) q2.snvindel.byisoform = { processTwsInOneQuery: true } // quick fix; may revise later
	}
	if (q.svfusion) {
		q2.svfusion = { dtLst: q.svfusion.dtLst, ...getSampleTypesPayload(q.svfusion) }
		if (q.svfusion.eventImages) {
			q2.svfusion.eventImages = { label: q.svfusion.eventImages.label }
		}
	}
	if (q.cnv) {
		q2.cnv = getSampleTypesPayload(q.cnv)
		for (const k of [
			'type',
			'cnvMaxLength',
			'cnvGainCutoff',
			'cnvLossCutoff',
			'cnvCutoffsByGene',
			'absoluteValueRenderMax',
			'gainColor',
			'lossColor'
		]) {
			if (k in q.cnv) q2.cnv[k] = q.cnv[k]
		}
	}
	if (q.itd) {
		q2.itd = getSampleTypesPayload(q.itd)
	}
	if (q.geneCnv) {
		// gdc cnv is gene-level cnv but still expose as ".cnv{}" to see if client can handle it the same way as segment-based cnv.
		// if it won't work, change to q2.geneCnv{} instead
		//if (!q2.cnv) q2.cnv = {} // do not expose geneCnv to client, this causes blank cnv legend to show for gdc mds3 tk
	}
	/* the kinds of entry, gene or region, that a geneVariant term can query each of these by, which
	decide whether the term's search box takes a region for a mutation type, see allowCoord() in
	client/termdb/handlers/geneVariant.ts. Describes the geneVariant term's query, which is not
	always the one the track uses: for gdc it is geneCnv, while .cnv{} above is segment cnv */
	for (const [query, methods] of Object.entries(getGvQueryMethods(q))) {
		if (q2[query]) q2[query].methods = methods
	}

	if (q.topMutatedGenes) q2.topMutatedGenes = q.topMutatedGenes
	if (q.topVariablyExpressedGenes) q2.topVariablyExpressedGenes = q.topVariablyExpressedGenes
	if (q.singleSampleMutation) {
		q2.singleSampleMutation = {
			sample_id_key: q.singleSampleMutation.sample_id_key,
			discoPlot: q.singleSampleMutation.discoPlot
		}
		// the route ranks the driver events of a sample, see driverRank/; e.g. sample view then shows a driver table
		if (getDriverKb(ds, genome)) q2.singleSampleMutation.driverRank = true
		/* the mutation track of the dataset can be of one sample, named by the value of sample_id_key (tk.sampleName of
		client/mds3, see getSampleNameFilter() of mds3.load.js); e.g. the disco plot then offers it at a breakend of a sv/fusion */
		if (typeof ds.cohort?.termdb?.q?.sampleName2id == 'function') q2.singleSampleMutation.sampleTrack = true
		// supported cnv file types (e.g. GDC masked vs allele-specific). GRIN2 renders these as radios.
		if (Array.isArray(q.singleSampleMutation.cnvTypes) && q.singleSampleMutation.cnvTypes.length) {
			q2.singleSampleMutation.cnvTypes = q.singleSampleMutation.cnvTypes.map(t => ({
				id: t.id,
				label: t.label,
				valueType: t.valueType,
				dataType: t.dataType
			}))
		}
	}
	if (q.singleSampleGenomeQuantification) {
		q2.singleSampleGenomeQuantification = {}
		for (const k in q.singleSampleGenomeQuantification) {
			q2.singleSampleGenomeQuantification[k] = JSON.parse(JSON.stringify(q.singleSampleGenomeQuantification[k]))
			delete q2.singleSampleGenomeQuantification[k].folder
		}
	}
	if (q.geneExpression) {
		q2.geneExpression = { unit: q.geneExpression.unit, ...getSampleTypesPayload(q.geneExpression) }
	}
	if (q.isoformExpression) {
		q2.isoformExpression = { unit: q.isoformExpression.unit }
	}
	if (q.proteome) {
		q2.proteome = {}
		if (q.proteome.proteinView) {
			// self-contained tile config for the client Protein View
			q2.proteome.proteinView = JSON.parse(JSON.stringify(q.proteome.proteinView))
		}
		if (q.proteome.brainRegions) {
			const br = q.proteome.brainRegions
			q2.proteome.brainRegions = {
				regions: br.regions,
				templateUrl: br.templateUrl,
				svgUrl: br.svgUrl,
				description: br.description
			}
		}
		if (q.proteome.studyCatalog) {
			// self-contained table config; pass through as-is for the client studyCatalog plot
			q2.proteome.studyCatalog = JSON.parse(JSON.stringify(q.proteome.studyCatalog))
		}
		if (q.proteome.cohortSunburst) {
			// self-contained ring config for the client cohortSunburst plot
			q2.proteome.cohortSunburst = JSON.parse(JSON.stringify(q.proteome.cohortSunburst))
		}
		if (q.proteome.dataQuality) {
			// intro text for the Data quality views; the figures are per cohort (qcFigures)
			q2.proteome.dataQuality = { description: q.proteome.dataQuality.description }
		}
		if (q.proteome.cellTypeBubbleHeatmap) {
			// presence-only: lets the studyCatalog gate its "Cell-type Bubble Heatmap" button
			q2.proteome.cellTypeBubbleHeatmap = JSON.parse(JSON.stringify(q.proteome.cellTypeBubbleHeatmap))
		}
		if (q.proteome.organisms) {
			q2.proteome.organisms = {}
			for (const organism in q.proteome.organisms) {
				q2.proteome.organisms[organism] = {}
				const orgSrc = q.proteome.organisms[organism]
				if (orgSrc.overlayTerm) {
					q2.proteome.organisms[organism].overlayTerm = JSON.parse(JSON.stringify(orgSrc.overlayTerm))
				}
				if (orgSrc.genomeName) {
					q2.proteome.organisms[organism].genomeName = orgSrc.genomeName
				}
				if (orgSrc.assays) {
					q2.proteome.organisms[organism].assays = {}
					for (const assay in orgSrc.assays) {
						q2.proteome.organisms[organism].assays[assay] = {}
						if (orgSrc.assays[assay].proteomeLabel) {
							// per-assay proteome label; the studyCatalog derives the Proteome column from it
							q2.proteome.organisms[organism].assays[assay].proteomeLabel = orgSrc.assays[assay].proteomeLabel
						}
						if (orgSrc.assays[assay].PTMType) {
							// marks site-level (PTM) assays so the client never has to infer it from labels
							q2.proteome.organisms[organism].assays[assay].PTMType = orgSrc.assays[assay].PTMType
						}
						if (orgSrc.assays[assay].cohorts) {
							q2.proteome.organisms[organism].assays[assay].cohorts = {}
							for (const cohort in orgSrc.assays[assay].cohorts) {
								q2.proteome.organisms[organism].assays[assay].cohorts[cohort] = {}
								const src = orgSrc.assays[assay].cohorts[cohort]
								if ('controlFilter' in src) {
									q2.proteome.organisms[organism].assays[assay].cohorts[cohort].controlFilter = JSON.parse(
										JSON.stringify(src.controlFilter)
									)
								}
								if ('caseFilter' in src) {
									q2.proteome.organisms[organism].assays[assay].cohorts[cohort].caseFilter = JSON.parse(
										JSON.stringify(src.caseFilter)
									)
								}
								if (src.DAPfile) {
									q2.proteome.organisms[organism].assays[assay].cohorts[cohort].DAPfile = true
								}
								if (src.qcFigures) {
									// static QC figures, loaded through the img route
									q2.proteome.organisms[organism].assays[assay].cohorts[cohort].qcFigures = JSON.parse(
										JSON.stringify(src.qcFigures)
									)
								}
								if (src.catalog) {
									// per-cohort display fields for the studyCatalog table row
									q2.proteome.organisms[organism].assays[assay].cohorts[cohort].catalog = JSON.parse(
										JSON.stringify(src.catalog)
									)
								}
							}
						}
					}
				}
			}
		}
	}
	if (q.geneRanking) {
		q2.geneRanking = {
			rankings: Object.fromEntries(Object.keys(q.geneRanking.rankings).map(k => [k, true])),
			modalities: q.geneRanking.modalities,
			description: q.geneRanking.description,
			appName: q.geneRanking.appName,
			integrativeColumn: q.geneRanking.integrativeColumn,
			statColumns: q.geneRanking.statColumns,
			labels: q.geneRanking.labels
		}
	}
	if (q.dnaMethylation) {
		// .file (CpG-level) and .promoter are independent; a WGBS dataset may be
		// promoter-only, in which case there is no CpG-level unit to advertise
		q2.dnaMethylation = getSampleTypesPayload(q.dnaMethylation)
		/* Not gated on .file any more: validate_query_dnaMethylation() also sets .unit from the
		element matrix that serves terms when there is no CpG file, and the client needs it to
		label a region term with the unit it will actually receive. */
		if (q.dnaMethylation.unit) q2.dnaMethylation.unit = q.dnaMethylation.unit
		// what the Methylation-Expression Links chart can scan for in a cohort: layer key -> name
		if (q.dnaMethylation.expressionLinks?.scan) {
			q2.dnaMethylation.linkScanLayers = q.dnaMethylation.expressionLinks.scan.layers
		}
		// the chart can also show the links that a few samples carry
		if (q.dnaMethylation.expressionLinks?.subsetLinks) q2.dnaMethylation.linkSubsets = true
		// what the chart says of its links: how the dataset found them, and what their correlations are adjusted for
		if (q.dnaMethylation.expressionLinks) {
			q2.dnaMethylation.linkAbout = {
				method: q.dnaMethylation.expressionLinks.method,
				// the links are of both directions, and have where their region lies for the gene
				directions: q.dnaMethylation.expressionLinks.links?.some(l => l.rho > 0) || undefined,
				geneParts: q.dnaMethylation.expressionLinks.links?.some(l => l.genePart) || undefined,
				covariates: q.dnaMethylation.expressionLinks.values?.covariates.map(c => c.name)
			}
		}
		/* Which matrix the region (DMR) view will run on, absent when the dataset has neither
		backing. The client sizes its default window from this: element rows sit ~10kb apart where
		CpGs sit ~100bp apart, so the ±2kb window that frames a CpG region holds one element. */
		if (q.dnaMethylation.cpgByChr || q.dnaMethylation.file) q2.dnaMethylation.regionAnalysis = 'cpg'
		else if (q.dnaMethylation.promoter || Object.keys(q.dnaMethylation.elements ?? {}).length)
			q2.dnaMethylation.regionAnalysis = 'element'
		/* Shard-backed with no genome-wide file: the region view falls back to elements on every
		chromosome without a shard, so the client needs the list to size its window per chromosome
		rather than per dataset. */
		if (q.dnaMethylation.cpgByChr && !q.dnaMethylation.file && q.dnaMethylation.cpgChroms)
			q2.dnaMethylation.cpgChroms = [...q.dnaMethylation.cpgChroms]
		if (q.dnaMethylation.promoter) {
			q2.dnaMethylation.promoter = { unit: q.dnaMethylation.promoter.unit }
		}
		/* Regulatory-element classes available for differential methylation, as
		{key, label} for the element-type picker. Only file paths are withheld -- the
		keys must reach the client because they are what it sends back as
		element_type.

		Two things this deliberately does:

		1. It also emits a `promoter` entry when the dataset uses the legacy
		   .promoter key, so the picker always has the default to select and the
		   client never has to special-case the legacy shape.

		2. It sets q2.dnaMethylation.promoter when an .elements map declares a
		   promoter entry but the legacy key is absent. The DA menu option in
		   client/mass/groups.js gates on queries.dnaMethylation.promoter, so an
		   elements-only dataset would otherwise hide differential methylation
		   entirely -- the analysis would be configured and unreachable. */
		/* Which class the client should start on. Only emitted when it names a configured entry,
		so a stale or mistyped key cannot leave the plot defaulting to a class the dataset does not
		serve -- it silently falls back to 'promoter' instead. */
		const dEl = q.dnaMethylation.defaultElementType
		if (
			dEl &&
			(q.dnaMethylation.elements?.[dEl]?.file ||
				(dEl == 'promoter' && q.dnaMethylation.promoter?.file) ||
				// the scan is a valid start wherever the region analysis can run
				(dEl == DMR_SCAN_ELEMENT_TYPE && q2.dnaMethylation.regionAnalysis))
		) {
			q2.dnaMethylation.defaultElementType = dEl
		}
		const elements = q.dnaMethylation.elements
		if (elements && Object.keys(elements).length) {
			q2.dnaMethylation.elementTypes = Object.entries<any>(elements)
				.filter(([, e]) => e?.file)
				.map(([key, e]) => ({ key, label: e.label || key }))
			if (!q2.dnaMethylation.promoter && elements.promoter?.file) {
				q2.dnaMethylation.promoter = { unit: elements.promoter.unit }
			}
		}
		if (q.dnaMethylation.promoter?.file) {
			const promoterEntry = {
				key: 'promoter',
				label: q.dnaMethylation.promoter.label || 'Promoters'
			}
			if (!q2.dnaMethylation.elementTypes) q2.dnaMethylation.elementTypes = [promoterEntry]
			else if (!q2.dnaMethylation.elementTypes.some(e => e.key === 'promoter'))
				q2.dnaMethylation.elementTypes.unshift(promoterEntry)
		}
		/* The de novo scan is offered as one more entry in the class picker, last, wherever the
		region analysis can run. It is not a matrix: the server recognises the key and runs
		termdb/dmrBatch across the genome instead of testing pre-annotated elements. */
		if (q2.dnaMethylation.regionAnalysis) {
			// whether the scan can take the volcano's confounding factors; where it cannot, the client does not send them
			q2.dnaMethylation.scanCovariates = dmrScanTakesCovariates(ds)
			const scanEntry = { key: DMR_SCAN_ELEMENT_TYPE, label: 'DMRs called de novo (genome scan)' }
			/* scanOnly: the matrices stay configured for terms and the region view, but the picker
			offers nothing else, so the client shows no class control at all and opens on the scan. */
			if (q.dnaMethylation.scanOnly) {
				q2.dnaMethylation.elementTypes = [scanEntry]
				q2.dnaMethylation.defaultElementType = DMR_SCAN_ELEMENT_TYPE
			} else if (!q2.dnaMethylation.elementTypes) {
				// a CpG-only dataset has nothing but the scan to start on
				q2.dnaMethylation.elementTypes = [scanEntry]
				q2.dnaMethylation.defaultElementType = DMR_SCAN_ELEMENT_TYPE
			} else q2.dnaMethylation.elementTypes.push(scanEntry)
		}
	}
	if (q.ld) {
		// a track is requested by its name, see routes/tkld.ts: the file of a track is not given to the client
		q2.ld = {
			overlay: structuredClone(q.ld.overlay),
			tracks: q.ld.tracks.map(t => ({ name: t.name, shown: t.shown }))
		}
	}
	if (q.trackLst) {
		q2.trackLst = {
			activeTracks: q.trackLst.activeTracks,
			facetTwLst: q.trackLst.facetTwLst,
			facets:
				q.trackLst.facets?.map(i => {
					return { name: i.name }
				}) || undefined
		}
	}
	// a chat request fails without the llm of the server, so the client is not told about chat then
	if (q.chat && serverconfig.llm) {
		q2.chat = {}
	}
	if (q.NIdata) {
		q2.NIdata = { references: {} }
		for (const [refKey, ref] of Object.entries(q.NIdata.references)) {
			q2.NIdata.references[refKey] = JSON.parse(
				JSON.stringify({
					dimensions: ref.dimensions,
					parameters: ref.parameters,
					sampleColumns: ref.sampleColumns,
					// true when the dataset has the center of mass of the tumors, which tells the client to offer the
					// mirror option
					centerOfMass: !!ref.centerOfMass,
					projections: !!ref.projections,
					tumorOpacity: DEFAULT_TUMOR_OPACITY
				})
			)
		}
	}
	if (q.swimmer) {
		q2.swimmer = JSON.parse(
			JSON.stringify({
				timeLabel: q.swimmer.timeLabel,
				timeReferences: q.swimmer.timeReferences,
				categories: q.swimmer.categories,
				events: q.swimmer.events,
				terminalEvent: q.swimmer.terminalEvent,
				pointSampleTypes: q.swimmer.pointSampleTypes,
				pointSampleEvents: q.swimmer.pointSampleEvents
			})
		)
	}
	if (q.singleSampleGbtk) {
		q2.singleSampleGbtk = {}
		for (const k in q.singleSampleGbtk) {
			q2.singleSampleGbtk[k] = JSON.parse(JSON.stringify(q.singleSampleGbtk[k]))
			delete q2.singleSampleGbtk[k].folder
		}
	}
	if (q.rnaseqGeneCount) {
		/* stays `true` unless the ds prefers a DE method, so datasets that don't set one are unchanged
		on the wire. both client gates are truthy checks and read `?.defaultMethod`, which is undefined
		for the boolean form. */
		q2.rnaseqGeneCount = q.rnaseqGeneCount.defaultMethod ? { defaultMethod: q.rnaseqGeneCount.defaultMethod } : true
	}
	if (q.rnaseqGeneCount || q.singleCell?.pseudobulk || q.singleCell?.DEgenes) {
		// the gene sets that are shown beside the volcano of a differential gene expression analysis
		const collection = getEnrichmentCollection(ds.cohort?.termdb, genome)
		if (collection) q2.geneSetCollection = collection
	}
	if (q.isoformExpressionCount) {
		// differential isoform expression, in the form of rnaseqGeneCount above
		const { defaultMethod, sumsToGeneCounts } = q.isoformExpressionCount
		q2.isoformExpressionCount =
			defaultMethod || sumsToGeneCounts
				? { ...(defaultMethod ? { defaultMethod } : {}), ...(sumsToGeneCounts ? { sumsToGeneCounts } : {}) }
				: true
	}
	if (q.w2) {
		/* presence-only capability marker: the ds has whole-slide/spatial images.
		The sc app gates its per-sample spatial probe (SCModel.hasSpatialImage)
		on this, so a ds without w2 never sends wsiBySample requests. Deliberately
		NOT the supportedChartTypes 'wsi' flag: an allowlist ds (e.g. mmrf's
		commonCharts) hides the standalone chart from the menu while still
		serving spatial images per sample. No config details are exposed. */
		q2.w2 = {}
	}
	if (q.singleCell) {
		// samples and data are required properties
		q2.singleCell = {
			scApp: q.singleCell.scApp,
			samples: {
				sampleColumns: q.singleCell.samples.sampleColumns,
				experimentColumns: q.singleCell.samples.experimentColumns,
				extraSampleTabLabel: q.singleCell.samples.extraSampleTabLabel
			},
			images: q.singleCell.images,
			data: {
				sameLegend: q.singleCell.data.sameLegend,
				refName: q.singleCell.data.refName,
				settings: q.singleCell.data.settings,
				plots: q.singleCell.data.plots.map(p => {
					return { name: p.name, colorColumns: p.colorColumns, selected: p.selected }
				})
			}
		}
		// optional data types
		if (q.singleCell.geneExpression) {
			q2.singleCell.geneExpression = {
				unit: q.singleCell.geneExpression?.unit
			}
		}
		if (q.singleCell.DEgenes) {
			q2.singleCell.DEgenes = { termId: q.singleCell.DEgenes.termId }
		}
		if (q.singleCell.LR) {
			// what the plots need to label the results; no file paths
			const LR = q.singleCell.LR
			const metaIds = getMetaResultIds(ds)
			q2.singleCell.LR = {
				method: LR.method,
				valueLabel: LR.valueLabel || 'Communication probability',
				pvalueCutoff: LR.pvalueCutoff,
				minCellsPerGroup: LR.minCellsPerGroup,
				defaultPathway: LR.defaultPathway,
				// the samples with a result; a meta result (a summary over the samples) is not one of them
				sampleCount: [...(LR.sample2groups?.keys() || [])].filter(s => !metaIds.has(s)).length,
				groups: LR.groupLst || [],
				// the feature types that ligandReceptor terms can be made of; none without a matrix
				featureTypes: Object.keys(LR.matrixInfo || {}),
				...(LR.get && getSampleTypesPayload(LR))
			}
		}
		if (q.singleCell.spatialLR) {
			// the separate set of the spatial samples: what the chord plot of one of its samples needs. It has no
			// matrix, so no feature types and no terms
			const LR = q.singleCell.spatialLR
			const metaIds = getMetaResultIds(ds)
			q2.singleCell.spatialLR = {
				method: LR.method,
				valueLabel: LR.valueLabel || 'Communication probability',
				pvalueCutoff: LR.pvalueCutoff,
				minCellsPerGroup: LR.minCellsPerGroup,
				sampleCount: [...(LR.sample2groups?.keys() || [])].filter(s => !metaIds.has(s)).length,
				groups: LR.groupLst || [],
				featureTypes: []
			}
		}
		if (q.singleCell?.terms?.length) {
			/** This vocab needs to be accessible to other plots, filter, etc.
			 * Add directly to the termdbConfig obj for broader use. */
			if (!c.termType2terms) c.termType2terms = {}
			q.singleCell.terms.forEach((t: any) => {
				if (!t.type) throw `singleCell term missing termType: ${JSON.stringify(t)}`
				/** Use term type group is used, not term type. */
				const ttGroup = typeGroup[t.type]
				if (!ttGroup) throw `single cell term has no specified term type group: ${JSON.stringify(t)}`
				if (!c.termType2terms[ttGroup]) c.termType2terms[ttGroup] = []
				c.termType2terms[ttGroup].push(t)
			})
		}
		if (q.singleCell.pseudobulk) {
			q2.singleCell.pseudobulk = {
				sampleTypes: q.singleCell.pseudobulk.sampleTypes
			}
		}
	}
	if (q.images) {
		q2.images = {} //nothing to pass to the client for now, but the key must be present
	}
	if (q.junction) {
		q2.junction = getSampleTypesPayload(q.junction)
		/* only whether the ds has it: the h5 and maxSamplesPerGroup are not forwarded, and the cap
		is enforced server-side on eligible samples */
		if (q.junction.cluster) q2.junction.cluster = true
		// only whether the ds has the notable splice events of each sample: the folder is not forwarded
		if (q.junction.sampleEvents) q2.junction.sampleEvents = true
	}
}

// allowedTermTypes[] is an unique list of term types from this dataset. allows plot to determine if term type specific feature is applicable for a ds
export function getDsAllowedTermTypes(ds) {
	const typeSet = new Set()
	for (const typeCounts of Object.values<any>(ds.cohort.termdb.termtypeByCohort || {})) {
		for (const [termType, termCount] of Object.entries(typeCounts)) {
			// .numeric is a precomputed total of numeric types, not a term type
			if (termType != 'numeric' && termCount) typeSet.add(termType)
		}
	}
	if (ds.cohort.termdb.allowedTermTypes) {
		// optional predefined term types, append to set
		for (const t of ds.cohort.termdb.allowedTermTypes) typeSet.add(t)
	}
	// assess other data types and add corresponding term types
	if (ds.queries?.geneExpression) typeSet.add(GENE_EXPRESSION)
	if (ds.queries?.isoformExpression) typeSet.add(ISOFORM_EXPRESSION)
	if (ds.queries?.metaboliteIntensity) typeSet.add(METABOLITE_INTENSITY)
	if (ds.queries?.proteome) typeSet.add(PROTEOME_ABUNDANCE)
	if (ds.queries?.ssGSEA) typeSet.add(SSGSEA)
	/* Gate on the getter rather than on .file: validate_query_dnaMethylation() sets .get from
	the CpG matrix when there is one and from an element matrix otherwise, so its presence is
	exactly the condition "something can answer a dnaMethylation term". Checking .file instead
	would keep the term type hidden on a WGBS cohort whose element matrices can serve it.
	Ordering is safe -- queries are validated before setSupportedChartTypes() runs. */
	if (ds.queries?.dnaMethylation?.get) typeSet.add(DNA_METHYLATION)
	if (ds.queries?.junction) typeSet.add(JUNCTION)
	if (ds.queries?.singleCell) {
		typeSet.add(SINGLECELL_CELLTYPE)
		if (ds.queries.singleCell.terms?.some(term => term.type == SINGLECELL_NUMERIC_VALUE))
			typeSet.add(SINGLECELL_NUMERIC_VALUE)
		if (ds.queries.singleCell?.geneExpression) typeSet.add(SINGLECELL_GENE_EXPRESSION)
		if (ds.queries.singleCell?.pseudobulk) typeSet.add(PSEUDOBULK)
		// set with a matrix, which the values of a ligandReceptor term are read from
		if (ds.queries.singleCell?.LR?.get) typeSet.add(LIGAND_RECEPTOR)
	}
	if (ds.cohort.termdb.termCollections?.length) typeSet.add(TERM_COLLECTION)
	return [...typeSet]
}

/*
loneTermByType{} is computed once at server launch, but a ds may hide terms based on the user's
role, so drop any lone term this request cannot see; a plot must never prefill a hidden term.
returns undefined when nothing is left to send.
*/
export function getLoneTermByType(req, ds, loneTermByType) {
	if (!loneTermByType) return
	if (!ds.cohort.termdb.isTermVisible) return loneTermByType // ds hides no term, same for every request
	const visibleByCohort = {}
	for (const [cohort, byType] of Object.entries(loneTermByType) as [string, any][]) {
		const visible = {}
		for (const [termType, term] of Object.entries(byType)) {
			if (filterTerms(req, ds, [term]).length) visible[termType] = term
		}
		if (Object.keys(visible).length) visibleByCohort[cohort] = visible
	}
	return Object.keys(visibleByCohort).length ? visibleByCohort : undefined
}

/*
what the mass nav user tab shows about the auth of the user, as returned by the optional ds hook
massNav.tabs.user.getContent(): status for the heading, msgs for the message, list for a list such as the
sites of the user, and isPublic for whether the user has only public access.
the hook gets q and the ds. q.cohortKeys are the keys of the selectCohort value that the content is for, [] when
the ds has no selectCohort. when the ds has one, the hook is called once for each value, since the access of the
user may differ by cohort, and the content is returned by the index of the value, as byCohort, for the client to
pick by the active cohort.
clientAuthResult is from authApi.getNonsensitiveInfo(), {} when the user has no session.
__protected__ is req.query.__protected__ as set by the auth middleware, which may be missing or partial, such as
when the server has no auth. only the parts that the hook may need are passed, with defaults.
returns undefined when there is no hook or no result. a hook that fails is ignored, and so is a field with an
invalid value, since what the tab shows is optional
*/
type UserTabMsg = { label?: string } & ({ txt: string } | { email: string } | { link: string })
type UserTabContent = {
	status?: string
	msgs?: UserTabMsg[]
	list?: { label: string; items: string[] }
	isPublic?: boolean
	tabLabel?: string
}
type UserTab = UserTabContent & { byCohort?: { [index: number]: UserTabContent } }

export function getUserTab(ds, clientAuthResult, __protected__): UserTab | undefined {
	const getContent = ds.cohort.massNav?.tabs?.user?.getContent
	if (typeof getContent != 'function') return
	const base = {
		clientAuthResult,
		datasets: Array.isArray(__protected__?.datasets) ? __protected__.datasets : [],
		isUserLoggedIn: __protected__?.isUserLoggedIn === true
	}
	const getByKeys = (cohortKeys: string[]) => {
		try {
			return sanitizeUserTabContent(getContent(Object.freeze({ ...base, cohortKeys: Object.freeze(cohortKeys) }), ds))
		} catch (e: any) {
			console.log(e?.stack || e)
		}
	}
	const values = ds.cohort.termdb?.selectCohort?.values
	if (!Array.isArray(values)) return getByKeys([])
	const byCohort: { [index: number]: UserTabContent } = {}
	values.forEach((v, i) => {
		const content = getByKeys(Array.isArray(v?.keys) ? v.keys.filter(isNonEmptyString) : [])
		if (content) byCohort[i] = content
	})
	return Object.keys(byCohort).length ? { byCohort } : undefined
}

/* the known fields of what the hook returned, leaving out what is invalid */
function sanitizeUserTabContent(content): UserTabContent | undefined {
	if (!content || typeof content != 'object') return
	const userTab: UserTabContent = {}
	const { status, msgs, list } = content
	if (isNonEmptyString(status)) userTab.status = status
	if (Array.isArray(msgs)) {
		const valid = msgs.map(sanitizeUserTabMsg).filter(m => m)
		if (valid.length) userTab.msgs = valid as UserTabMsg[]
	}
	if (isNonEmptyString(list?.label) && Array.isArray(list.items)) {
		const items = list.items.filter(isNonEmptyString)
		if (items.length) userTab.list = { label: list.label, items }
	}
	if (content.isPublic === true) userTab.isPublic = true
	if (isNonEmptyString(content.tabLabel)) userTab.tabLabel = content.tabLabel
	return Object.keys(userTab).length ? userTab : undefined
}

/* a message: one value, which is text, an email address to link as mailto:, or a link, and an optional label. the
client does not parse the text, so the target is exactly the value. an email is one address with no whitespace or
delimiters, and a link must be http(s), so not a javascript: url */
function sanitizeUserTabMsg(m): UserTabMsg | undefined {
	if (!m || typeof m != 'object') return
	if (m.label !== undefined && !isNonEmptyString(m.label)) return
	const label = m.label === undefined ? {} : { label: m.label }
	const keys = ['txt', 'email', 'link'].filter(k => m[k] !== undefined)
	if (keys.length != 1 || !isNonEmptyString(m[keys[0]])) return
	if (keys[0] == 'txt') return { ...label, txt: m.txt }
	if (keys[0] == 'email') {
		if (/^[^\s@<>"]+@[^\s@<>"]+$/.test(m.email)) return { ...label, email: m.email }
		return
	}
	try {
		if (/^https?:$/.test(new URL(m.link).protocol)) return { ...label, link: m.link }
	} catch (_) {
		// an invalid url is left out
	}
}

/* the massNav to send to the client. the user tab entry has its content, and not the hook, which is a function
that cannot be sent. does not change the ds */
export function getClientMassNav(massNav, userTab) {
	if (!massNav) return massNav
	const user = massNav.tabs?.user
	if (!user) return massNav
	const { getContent, ...entry } = user // eslint-disable-line @typescript-eslint/no-unused-vars
	return { ...massNav, tabs: { ...massNav.tabs, user: { ...entry, ...userTab } } }
}

function isNonEmptyString(v): v is string {
	return typeof v == 'string' && v.length > 0
}

function getSelectCohort(ds, req) {
	if (!ds.cohort.termdb.selectCohort) return // ds doesn't use cohort
	const copy = Object.assign({}, ds.cohort.termdb.selectCohort) // make copy for return
	if (ds.cohort.termdb.selectCohort.descriptionByUser) {
		copy.description = ds.cohort.termdb.selectCohort.descriptionByUser(authApi.getNonsensitiveInfo(req))
		delete copy.descriptionByUser
	} else if (ds.cohort.termdb.selectCohort.descriptionByCohortBasedOnUserRole) {
		copy.descriptionByCohort = ds.cohort.termdb.selectCohort.descriptionByCohortBasedOnUserRole(
			authApi.getNonsensitiveInfo(req)
		)
		delete copy.descriptionByCohortBasedOnUserRole
	}
	return copy
}
