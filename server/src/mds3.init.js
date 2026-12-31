import fs from 'fs'
import readline from 'readline'
import path from 'path'
import { run_rust } from '@sjcrh/proteinpaint-rust'
import { run_python } from '@sjcrh/proteinpaint-python'
import { scaleLinear } from 'd3-scale'
import { makeCanvas, canvasToURL } from './canvas.ts'
import { maxPixelRatio } from './bw.js'
import { validate_variant2samples } from './mds3.variant2samples.js'
import { toBreakpointPos, isSelfBreakpointInRange, isPartnerBreakpointInRange } from './svfusion.breakpoint.ts'
import { getGvQueryMethods } from './mds3.gvQueryMethods.ts'
import { validate_query_svfusionEventImages } from '#routes/termdb.mds3.eventImage.ts'
import { ssmIdFieldsSeparator } from '#shared/mds3tk.js'
import * as utils from './utils.js'
import { mayLog } from './helpers.ts'
import { getH5samples } from './utils/h5samples.ts'
import { withholdSampleNames } from './utils/sampleGroups.ts'
import { mayValidateTutorials } from './validateTutorials.ts'
import { compute_mclass } from './vcf.mclass.js'
import serverconfig, { mergeDsFeatures } from './serverconfig.js'
import {
	dtsnvindel,
	dtfusionrna,
	dtsv,
	dtcnv,
	dtitd,
	dt2label,
	mclass,
	mclassfusionrna,
	mclasssv,
	mclasscnvgain,
	mclasscnvloss,
	mclassitd,
	dtTerms,
	getColors
} from '#shared/common.js'
import { get_samples, get_active_groupset } from './termdb.sql.js'
import { server_init_db_queries, afterDictionaryBuild, rerunAfterDictionaryBuild } from './termdb.server.init.ts'
import { barchart_data } from './termdb.barchart.js'
import { mayInitiateScatterplots } from '#routes/termdb.sampleScatter.ts'
import { mayInitiateMatrixplots, mayInitiateNumericDictionaryTermplots } from './termdb.matrix.js'
import { getBcfInfoFilter } from './termdb.snp.js'
import { readBcfRecords } from './bcf.ts'
import { validate_correlationVolcano } from './routes/correlationVolcano.ts'
import { validateNumericDictTermDA } from './routes/termdb.diffNumericTerms.ts'
import { loadExpressionLinks, loadExpressionLinkValues, loadScanSamples } from './routes/termdb.methylationLinks.ts'
import { validate_query_singleCell } from './singleCell/samplesRoute.ts'
import { initAggregateMethods } from './aggregateMatrix/aggregateMethods.ts'
import { validate_query_proteome } from './routes/termdb.proteome.ts'
import { validate_query_TopVariablyExpressedGenes } from '#routes/termdb.topVariablyExpressedGenes.ts'
import { validate_query_singleSampleMutation } from '#routes/termdb.singleSampleMutation.ts'
import { validateTermGrids } from '#routes/termdb.sampleTermGrid.ts'
import { validateSampleViewAssays } from '#src/utils/sampleViewAssays.ts'
import { validateMds3tkBySample } from '#src/utils/mds3tkBySample.ts'
import { initDsDriverKb } from './driverRank/kb.ts'
import { validate_query_geneExpression, validateQueryIsoformExpression } from './routes/termdb.cluster.ts'
import { validateSkipGeneNameValidation } from './geneRefValidation.ts'
import { validateCheckAccessToSampleData } from './termdb.sampleAccess.ts'
import { mayLimitSamples, combinePPfilterAndTid2value, normalizeSampleId } from './mds3.filter.js'
import { getAnnotationSampleMapping, mayMapNonDictionaryData, id2sampleRef } from './termdb.matrix.ts'
import { getResult } from '#src/gene.js'
import { validate_query_getTopTermsByType } from '#routes/termdb.topTermsByType.ts'
import { validate_query_getTopMutatedGenes } from '#routes/termdb.topMutatedGenes.ts'
import { validate_query_getSampleImages } from '#routes/termdb.sampleImages.ts'
import { validate_query_swimmer } from '#routes/termdb.swimmer.ts'
import { validate_query_chemicalSensitivity } from '#routes/termdb.chemicalSensitivity.ts'
import { mds3InitNonblocking } from './mds3.init.nonblocking.js'
import {
	dtTermTypes,
	getGvQueryRegion,
	getGvQueryKey,
	getDtQueryKey,
	matchesGvQueryEntry,
	setQuerySampleTypes
} from '#shared/terms.js'
import { TermTypes } from '#types'
import { isNumeric } from '#shared/helpers.js'
import { validate_query_junction } from './j2/validate.ts'
import { runToolOutput } from './tools/index.ts'
import { setHostpathOptions } from './xfetch.hostpath.ts'
import { addDsTrackFiles } from './tpFiles/dsFileKeys.ts'

/*
init
validate_termdb
	mayInitiateScatterplots
	mayValidateSelectCohort
	mayValidateRestrictAcestries
	call_barchart_data
		barchart_data
	validate_cumburden
validate_query_snvindel
	snvindelByRangeGetter_bcf
		mayLimitSamples
			param2filter
		mayDropMbyInfoFilter
		addSamplesFromBcfLine
			vcfFormat2sample
	snvindelByRangeGetter_bcfMaf
		mayLimitSamples
		mayDropMbyInfoFilter
validate_query_svfusion
	svfusionByRangeGetter_file
	svfusionByNameGetter_file
validate_query_geneCnv
validate_query_cnv
	addCnvGetter
validate_query_itd
validate_query_ld
validate_query_geneExpression
validate_query_metaboliteIntensity
	validateMetaboliteIntensityNative
validate_query_proteome
validate_query_rnaseqGeneCount
validate_query_singleSampleGenomeQuantification
validate_query_singleSampleGbtk
validate_query_trackLst
validate_variant2samples
validate_ssm2canonicalisoform
mayAdd_refseq2ensembl
mayAdd_mayGetGeneVariantData
	getSnvindelByTerm
	getSvfusionByTerm
	getCnvByTw
		mayMapGeneName2isoform
		mayMapGeneName2coord
	mayAddDataAvailability
		addDataAvailability


arguments:
	_servconfig // should rename this and not imply serverconfig, also not used in the function
		bootstrap object for this ds
*/

/* used in mds3 tk ui, when a info or format key is not found in a variant, to be able to count the variant by this key in the info/format legend
 this duplicates the same string in mds3/legend.js
*/
const unannotatedKey = 'Unannotated'

/*
	ds: bootstrapped dataset object
	genome: bootstrapped genome object
	totalDsLst: number of datasets to be loaded from all genomes
*/
export async function init(ds, genome, totalDsLst = 0) {
	// optional features/settings supplied by ds, when missing from serverconfig.features{}, are centralized here.
	mergeDsFeatures(serverconfig, ds)
	// before the dataset's first request, so that every xfetch() call to a hostpath uses its options; a dataset
	// label is unique only within a genome, so the owner of the options has both
	if (ds.fetchOptionsByHostpath) setHostpathOptions(ds.fetchOptionsByHostpath, `${ds.genomename}/${ds.label}`)

	if (ds.preInit?.getStatus) {
		const response = await ds.preInit.getStatus(ds).catch(e => {
			if (e.status == 'recoverableError' && serverconfig.features.mustExitPendingValidation) {
				if (!ds.init) ds.init = {}
				ds.init.recoverableError = e.error
				ds.init.status = 'recoverableError'
			}
			throw e
		})
		if (response?.status != 'OK') throw response
	}

	try {
		// must validate termdb first
		await validate_termdb(ds)
		validateDemoJwtInputs(ds)

		if (ds.queries) {
			// must validate snvindel query before variant2sample
			// as vcf header must be parsed to supply samples for variant2samples
			await validate_query_snvindel(ds, genome)
			await validate_query_svfusion(ds, genome)
			await validate_query_geneCnv(ds, genome)
			await validate_query_cnv(ds, genome)
			await validate_query_itd(ds, genome)
			await validate_query_junction(ds, genome)
			await validate_query_ld(ds, genome)
			await validate_query_geneExpression(ds, genome)
			await validateQueryIsoformExpression(ds, genome)
			await validate_query_ssGSEA(ds, genome)
			await validate_query_dnaMethylation(ds, genome)
			await validate_query_metaboliteIntensity(ds, genome)
			await validate_query_proteome(ds, genome)
			await validate_query_getTopTermsByType(ds, genome)
			await validate_query_getTopMutatedGenes(ds, genome)
			await validate_query_getSampleImages(ds, genome)
			await validate_query_rnaseqGeneCount(ds, genome)
			await validate_query_isoformExpressionCount(ds)
			await validate_query_singleSampleMutation(ds, genome)
			// the driver kb of the ds, by which the singleSampleMutation route ranks the driver events of a sample
			if (ds.queries.singleSampleMutation) initDsDriverKb(ds, genome)
			await validate_query_singleSampleGenomeQuantification(ds, genome)
			await validate_query_singleSampleGbtk(ds, genome)
			await validate_query_singleCell(ds, genome)
			await validate_query_TopVariablyExpressedGenes(ds)
			await validate_query_trackLst(ds, genome)
			await validate_query_NIdata(ds)
			await validate_query_swimmer(ds)
			await validate_query_chemicalSensitivity(ds)

			await validate_variant2samples(ds)
			await validate_ssm2canonicalisoform(ds)

			await mayAdd_refseq2ensembl(ds, genome)

			await mayAdd_mayGetGeneVariantData(ds, genome)
		}

		await mayValidateAssayAvailability(ds)
		await mayValidateViewModes(ds)
		initAggregateMethods(ds)

		// uncomment below to manually trigger server crash if there is only 1 dataset;
		// make sure that serverconfig only has one genome and datasets[] entry,
		// and that the ds.label below matches that entry
		// if (ds.label == 'GDC') {ds.init = {status: 'fatalError', fatalError: 'test server crash'}; throw ds.init.fatalError}

		if (ds.cohort?.db?.refresh) throw `!!! ds.cohort.db.refresh has been deprecated !!!`
	} catch (e) {
		if (!ds.init) ds.init = {}
		// An init step sets ds.init.recoverableError when it hits a genuinely recoverable
		// (network) error and wants initGenomesDs to retry; keep it in that case. Any other
		// failure is fatal. This is dataset-agnostic: any dataset whose termdb.dictionary.build()
		// hook (or other API-backed step) flags a recoverable error opts into retry the same way.
		if (!ds.init.recoverableError) {
			ds.init.fatalError = e.error || e
			ds.init.status = 'fatalError'
		}
		throw e
	}

	// invoke non-blocking initialization steps at the end, after validation is complete,
	// otherwise it will be difficult to coordinate the handling of errors from either
	// validation or remaining steps that may include setInterval that runs at the
	// same time as mayRetryInit() in initGenomesDs.js (avoids race condition)
	if (ds.init?.hasNonblockingSteps) {
		// such a ds is servable before its caching finishes, so it must be able to tell the server
		// it is not ready yet (app.middlewares.js and termdb.cluster.ts gate on this). fail loudly
		// at launch rather than silently serving incomplete data for the duration of the caching
		if (typeof ds.init.notReadyMessage != 'function')
			throw 'ds.init.hasNonblockingSteps is true but ds.init.notReadyMessage() is not defined'
		// if only one dataset is being loaded by the server,
		// then await to allow server to crash on fatal error
		if (totalDsLst == 1) await mds3InitNonblocking(ds)
		else mds3InitNonblocking(ds)
	} else {
		if (!ds.init) ds.init = {}
		ds.init.status = 'done'
	}
}

export async function validate_termdb(ds) {
	if (ds.termdb) {
		// legacy support, reshape deprecated nesting order
		if (!ds.cohort) ds.cohort = {}
		ds.cohort.termdb = ds.termdb
		delete ds.termdb
	}
	if (!ds.cohort) return // this dataset is not equipped with termdb

	const tdb = ds.cohort.termdb
	if (!tdb) throw 'ds.cohort is set but cohort.termdb{} missing'

	// a gene name opt-out that the request validation cannot read must fail at launch, not
	// silently leave that dataset unchecked, see geneRefValidation.ts
	validateSkipGeneNameValidation(ds)

	/***********************************************************
	 ** new properties created on tdb{} must be duplicated at  **
	 ** server/src/test/load.testds.js load_termjson()         **
	 ************************************************************/

	/* the "sampleTypes{}" empty holder is needed for all ds, even if the ds doesn't have different sample types
	k: sample type key
	v: {name, plural_name, parent_id}
	*/
	tdb.sampleTypes = {}

	if (tdb.q) {
		// equipped with ds-supplied methods
		if (typeof tdb.q != 'object') throw 'ds-supplied tdb.q{} not object'
	} else if (tdb.dictionary?.build) {
		// ds-supplied builder method
		if (typeof tdb.dictionary.build != 'function') throw 'termdb.dictionary.build() is not a function'
		await tdb.dictionary.build(ds)
		// the ds may call build() again later, to refresh its dictionary
		rerunAfterDictionaryBuild(ds)
	} else if (ds.cohort.db) {
		if (!ds.cohort.db.file && !ds.cohort.db.file_fullpath) throw 'ds.cohort.db.file missing'
		server_init_db_queries(ds)
	} else {
		throw 'unknown method to initiate dictionary'
	}
	// ds.cohort.termdb.q={} ready
	afterDictionaryBuild(ds) // centralized: runs for every dataset regardless of the init path above

	// blocking launch-time case-sample caching, for datasets whose preInit.cacheSamples must
	// run before queries (e.g. mmrf: it sets q.id2sampleName/convertSampleId, needed by the
	// convertSampleId validation below and by runtime queries). Datasets that opt into the
	// nonblocking phase (hasNonblockingSteps, e.g. gdc) run cacheSamples there instead.
	if (ds.preInit?.cacheSamples && !ds.init?.hasNonblockingSteps) {
		// ensure ds.init exists so a cacheSamples impl can report errors via ds.init.* (as the
		// nonblocking path guarantees, mds3.init.nonblocking.js)
		if (!ds.init) ds.init = {}
		await ds.preInit.cacheSamples(ds)
	}

	mayInitTermid2totalsize2(tdb, ds)

	if (tdb.isTermVisible) {
		if (typeof tdb.isTermVisible != 'function') throw 'tdb.isTermVisible not function'
	}
	if (tdb.canListSamples && typeof tdb.canListSamples != 'function') throw 'tdb.canListSamples not function'
	if (tdb.canGetSingleSampleData && typeof tdb.canGetSingleSampleData != 'function')
		throw 'tdb.canGetSingleSampleData not function'

	// after the init above, since it may need the db connection and tables
	validateCheckAccessToSampleData(ds)

	mayValidateSelectCohort(tdb)

	// must validate selectCohort first, then restrictAncestries, as latter may depend on former
	await mayValidateRestrictAcestries(tdb)
	await mayInitiateScatterplots(ds)
	await mayInitiateMatrixplots(ds)
	await mayInitiateNumericDictionaryTermplots(ds)
	await validate_correlationVolcano(ds)
	validateNumericDictTermDA(ds)
	mayValidateTutorials(ds)

	// validate sample types
	mayValidateSampleTypes(tdb)

	if ('minTimeSinceDx' in tdb) {
		if (!Number.isFinite(tdb.minTimeSinceDx)) throw 'termdb.minTimeSinceDx not number'
		if (tdb.minTimeSinceDx <= 0) throw 'termdb.minTimeSinceDx<=0'
	}
	if ('ageEndOffset' in tdb) {
		if (!Number.isFinite(tdb.ageEndOffset)) throw 'termdb.ageEndOffset not number'
		if (tdb.ageEndOffset <= 0) throw 'termdb.ageEndOffset<=0'
	}

	if (tdb.convertSampleId) {
		if (typeof tdb.convertSampleId.get !== 'function') throw 'unknown implementation of tdb.convertSampleId'
	}
	if (tdb.termCollections) {
		if (!Array.isArray(tdb.termCollections)) throw 'termdb.termCollections not array'
		for (const c of tdb.termCollections) {
			if (!c.name) throw 'unnamed tdb.termCollections'
			if (c.type !== 'numeric' && c.type !== 'categorical')
				throw `termdb.termCollections[].type must be 'numeric' or 'categorical' (${c.name})`
			if (!c.propsByTermId) c.propsByTermId = {}
			// Dictionary collection: look up member terms by ID from the database
			if (!Array.isArray(c.termIds)) throw 'termdb.termCollections[].termIds[] not array'
			if (c.termIds.length == 0) throw 'termdb.termCollections[].termIds[] blank array'
			c.termlst = []
			const colorScale = getColors(c.termIds.length)
			for (const i of c.termIds) {
				const t = tdb.q.termjsonByOneid(i)
				if (!t) throw `invalid term id "${i}" from termdb.termCollections[].${c.name}`
				c.termlst.push(t)
				if (c.type === 'numeric') {
					if (t.type !== 'integer' && t.type != 'float') throw 'member term type not integer/float ' + i
				} else {
					if (t.type !== 'categorical') throw 'member term type not categorical ' + i
					// later ensure all categories are same
				}
				// assign default color when missing, simplify client rendering as there's always color
				if (!c.propsByTermId[i]) c.propsByTermId[i] = {}
				if (!c.propsByTermId[i].color) c.propsByTermId[i].color = colorScale(i)
			}
			if (c.type === 'categorical') {
				if (!c.categoryKeys)
					throw `termdb.termCollections[].categoryKeys is required for categorical collection '${c.name}'`
				if (!Array.isArray(c.categoryKeys))
					throw `termdb.termCollections[].categoryKeys must be an array for '${c.name}'`
				if (c.categoryKeys.length == 0) throw `termdb.termCollections[].categoryKeys[] is empty for '${c.name}'`
			}
			if (c.plots) {
				if (!Array.isArray(c.plots)) throw 'c.plots[] not array'
				for (const p of c.plots) {
					if (!p.name) throw 'plot.name missing'
					if (!p.file) throw 'plot.file missing'
				}
			}
		}
	}

	validateTermGrids(tdb)
	validateSampleViewAssays(tdb)
	validateMds3tkBySample(tdb)

	// since burden data is nested under ds.cohort, only validate it when ds.cohort is set
	await validate_cumburden(ds)

	// minimum empty holder required for all datasets (later gdc should populate it)
	// k: sampleid, v: type of that sample
	if (!ds.sampleId2Type) ds.sampleId2Type = new Map()

	if (ds.cohort?.db?.connection) {
		// gdc does not use db connection
		ds.sampleName2Id = new Map()
		ds.sampleId2Name = new Map()

		const sql = 'SELECT * FROM sampleidmap'
		const rows = ds.cohort.db.connection.prepare(sql).all()
		for (const r of rows) {
			ds.sampleId2Name.set(r.id, r.name)
			ds.sampleName2Id.set(r.name, r.id)
			ds.sampleId2Type.set(r.id, r.sample_type)
		}
		// XXX delete, not a good idea to dump all samples to client
		ds.getSampleIdMap = samples => {
			const d = {}
			for (const i in samples) {
				d[sampleId] = ds.sampleId2Name.get(+sampleId)
			}
			return d
		}
	}

	if (ds.cohort.mutationset) {
		// !!! TODO !!!
		// handle different sources/formats for gene variant data
		// instead of assumed mutation text files
		const { mayGetGeneVariantData, getTermTypes, mayGetMatchingGeneNames } = await import('./bulk.mset')
		ds.mayGetGeneVariantData = mayGetGeneVariantData
		ds.getTermTypes = getTermTypes
		ds.mayGetMatchingGeneNames = mayGetMatchingGeneNames
	}
}

function mayValidateSelectCohort(tdb) {
	const sc = tdb.selectCohort
	if (!sc) return
	if (typeof sc != 'object') throw 'selectCohort{} not object'
	// cohort selection supported
	if (!sc.term) throw 'term{} missing from termdb.selectCohort'
	if (!sc.term.id) throw 'id missing from termdb.selectCohort.term'
	if (typeof sc.term.id != 'string') throw 'termdb.selectCohort.term.id is not string'
	if (sc.term.type != 'multivalue') throw 'type is not hardcoded "multivalue" from termdb.selectCohort.term'
	{
		const t = tdb.q.termjsonByOneid(sc.term.id)
		if (!t) throw 'termdb.selectCohort.term.id is invalid'
		if (t.type != 'multivalue') throw 'termdb.selectCohort.term type is not multivalue'
	}
	if (!sc.values) throw 'values[] missing from termdb.selectCohort'
	if (!Array.isArray(sc.values)) throw 'termdb.selectCohort.values is not array'
	if (sc.values.length == 0) throw 'termdb.selectCohort.values[] cannot be empty'
	for (const v of sc.values) {
		if (!v.keys) throw 'keys[] missing from one of selectCohort.values[]'
		if (!Array.isArray(v.keys)) throw 'keys[] is not array from one of selectCohort.values[]'
		if (v.keys.length == 0) throw 'keys[] is empty from one of selectCohort.values[]'
	}
}

async function mayValidateRestrictAcestries(tdb) {
	if (!tdb.restrictAncestries) return
	if (!Array.isArray(tdb.restrictAncestries) || tdb.restrictAncestries.length == 0)
		throw 'termdb.restrictAncestries[] is not non-empty array'

	//console.log('tdb.restrictAncestries{} PC term and sample counts:')
	for (const a of tdb.restrictAncestries) {
		if (!a.name) throw 'name missing from one of restrictAncestries'

		if (typeof a.tvs != 'object') throw '.tvs{} missing from one of restrictAncestries'
		// validate tvs
		if (!a.tvs.term) throw 'tvs.term{} missing from an ancestry'
		if (!a.tvs.term.id) throw 'tvs.term.id missing from an ancestry'
		{
			const t = tdb.q.termjsonByOneid(a.tvs.term.id)
			if (!t) throw 'tvs.term.id is invalid from an ancestry'
			if (t.type != 'categorical') throw 'tvs.term.type is not categorical from an ancestry'
		}

		// file path is from tp/; parse file, store pc values to pcs
		if (!Number.isInteger(a.PCcount)) throw 'PCcount is not integer'
		if (a.PCcount <= 1) throw 'PCcount must be greater than 1'

		if (a.PCTermId) {
			a.pcs = new Map() // k: pc ID, v: Map(sampleId:value)
			for (let i = 1; i <= a.PCcount; i++) {
				const pctid = a.PCTermId + i // pc term id
				const pct = tdb.q.termjsonByOneid(pctid)
				if (!pct) throw 'a PC term is not found in termdb'
				const s2v = tdb.q.getAllValues4term(pctid)
				if (!s2v || !s2v.size) throw 'no sample PC values are retrieved by restrictAncestries term: ' + pctid
				a.pcs.set(pct.name, s2v)
				//console.log(pct.name, s2v.size)
			}
		} else if (a.PCBySubcohort) {
			for (const subcohort in a.PCBySubcohort) {
				// subcohort is the identifier of a sub-cohort; verify it matches one in selectCohort
				let missing = true
				for (const v of tdb.selectCohort.values) {
					if (subcohort == v.keys.sort().join(',')) {
						missing = false
						break
					}
				}
				if (missing) throw 'unknown subcohort from PCBySubcohort'
				const b = a.PCBySubcohort[subcohort]
				if (!b.termId) throw 'termId missing from a subcohort of PCBySubcohort'
				b.pcs = new Map()
				for (let i = 1; i <= a.PCcount; i++) {
					const pctid = b.termId + i // pc term id
					const pct = tdb.q.termjsonByOneid(pctid)
					if (!pct) throw 'a PC term is not found in termdb'
					const s2v = tdb.q.getAllValues4term(pctid)
					if (!s2v || !s2v.size) throw 'no sample PC values are retrieved by restrictAncestries.PCBySubcohort.<>.termId'
					b.pcs.set(pct.name, s2v)
					//console.log(pct.name, s2v.size)
				}
			}
		} else {
			throw 'unknown PC source and configuration for restrictAncestries'
		}
	}
}

function mayValidateSampleTypes(tdb) {
	if (!tdb.hasSampleAncestry) {
		// for now, only validating sample types if ds has sample ancestry
		// TODO: validate sample types for all datasets
		return
	}
	// dataset has sample ancestry, therefore should have multiple sample types
	const config = tdb.sampleTypes
	if (!config) throw 'sample type config missing'
	if (Object.keys(config).length < 2) throw 'multiple sample types must be defined'
	let rootSampleType
	const childSampleTypes = []
	for (const [k, v] of Object.entries(config)) {
		if (!isNumeric(k)) throw 'sample type is non-numeric'
		if (!v.name || !v.plural_name) throw 'sample type name(s) missing'
		const sampleType = Number(k)
		if (v.parent_id === null) {
			// root sample type
			if (rootSampleType) throw 'multiple root sample types not allowed'
			rootSampleType = sampleType
		} else if (Number.isInteger(v.parent_id)) {
			// child sample type
			if (!config[v.parent_id]) throw 'parent id is not a sample type'
			childSampleTypes.push(sampleType)
		} else {
			throw 'invalid parent id'
		}
	}
	if (!rootSampleType) throw 'root sample type is missing'
	if (!childSampleTypes.length) throw 'child sample types are missing'
}

async function call_barchart_data(twLst, q, combination, ds) {
	// makes sense to call barchart function as it adds counting logic over getData output

	const filter = combinePPfilterAndTid2value(q, ds) // optional filter, based on optional parameters

	const termid2values = new Map()
	// k: term id
	// v: [], element is [category, totalCount]
	for (const tw of twLst) {
		if (!tw.term) continue
		if (tw.term.type == 'categorical' || tw.term.type == 'multivalue') {
			// barchart_data() keys the sample data by tw.$id, so the caller must supply one;
			// only the category names of the result are read below, so term.id serves as the key
			// a membership multivalue term behaves like categorical here: one total per category.
			// __protected__ is required by authApi.mayAdjustFilter() inside getData()
			const _q = {
				term1: { $id: tw.$id || tw.term.id, term: tw.term, q: { type: 'values' } },
				filter,
				sampleTypes: q.sampleTypes,
				sampleMapping: q.sampleMapping ?? 'parentToChildren',
				__protected__: q.__protected__
			}

			const out = await barchart_data(_q, ds, ds.cohort.termdb)

			if (!out?.data?.charts?.[0]) {
				// no data
				continue
			}

			const lst = []
			for (const s of out.data.charts[0].serieses) {
				lst.push([s.seriesId, s.total])
			}
			termid2values.set(tw.term.id, lst)
		}
	}
	if (combination) return [termid2values, combination]
	return termid2values
}

export async function validate_cumburden(ds) {
	if (!ds.cohort?.cumburden) return
	if (!ds.cohort.cumburden.dir) `missing ds.cohort.cumburden.dir`
	const dir = ds.cohort.cumburden.dir
	// in dev, pp-irt, and other environments with debugmode=true, support updateAttr[] ds overrides
	// to be able to access tp_native_dir or very specific writable container mount,
	// but do not allow when debugmode is false
	if (dir.includes('..') && !serverconfig.debugmode) throw `'..' path segment is not allowed in ds.cohort.cumburden.dir`
	if (!fs.existsSync(path.join(serverconfig.tpmasterdir, dir))) `ds.cohort.cumburden.dir='${dir}' not found`

	if (!ds.cohort.cumburden.files) throw `missing ds.cohort.cumburden.files`
	const inputFiles = ds.cohort.cumburden.files
	for (const name of ['fit', 'surv', 'sample']) {
		const fname = inputFiles[name]
		if (!fname) throw `missing ds.cohort.burden.files.${name}`
		if (fname.includes('..') && !serverconfig.debugmode)
			throw `'..' path segment is not allowed in ds.cohort.cumburden.files.${name}`
		const f = path.join(serverconfig.tpmasterdir, dir, fname)
		if (!fs.existsSync(f)) throw `ds.cohort.burden.files.${name}='${fname}' not found`
		const out = await runToolOutput('Rscript.loadRData', { file: f })
		if (out.code || out.stderr) {
			console.log(out)
			throw `validation error, R loading of ds.cohort.cumburden.files.${name}`
		}
	}
	const db = ds.cohort.cumburden.db
	if (db) {
		if (!db.file) throw `missing ds.cohort.cumburden.file`
		try {
			console.log('Connecting to cumulative burden db', db.file)
			// must allow write access to cache previously computed estimates
			db.connection = utils.connect_db(db.file, { readonly: false })
			const rows = db.connection.prepare('SELECT count(*) as numrows FROM estimates').all()
			console.log(`Cumulative DB connected for ${ds.label}: ${db.file}, num rows=${rows[0]?.numrows}`)
		} catch (e) {
			throw `Cannot connect or invalid db ${db.file}: ${e.message || e}`
		}
	}
}

function sort_mclass(set) {
	const lst = []
	for (const [c, s] of set) {
		lst.push([c, s.size])
	}
	lst.sort((i, j) => j[1] - i[1])
	return lst
}

async function validate_query_NIdata(ds) {
	const q = ds.queries.NIdata
	if (!q) return
	if (q.checkDataAccess && typeof q.checkDataAccess != 'function') throw `NIdata.checkDataAccess is not a function`
	if (!q.references) throw `NIdata.references{} missing`
	const refKeys = Object.keys(q.references)
	if (!refKeys.length) throw `NIdata.references has no entries`
	for (const refKey of refKeys) {
		const ref = q.references[refKey]
		if (!ref.referenceFile) throw `NIdata.references['${refKey}'].referenceFile missing`
		if (!ref.samples) throw `NIdata.references['${refKey}'].samples missing`
		const file = path.join(serverconfig.tpmasterdir, ref.referenceFile)
		/* read the template's voxel grid from its NIfTI-1 header: sizeof_hdr (int32 at
		byte 0, always 348, also reveals endianness) and dim[8] (int16[8] at byte 40,
		dim[1..3] = x/y/z voxel counts). the client uses the counts as slice slider
		ranges, so any template grid works without hardcoding dimensions anywhere */
		const buf = Buffer.alloc(348)
		const fh = await fs.promises.open(file, 'r')
		let bytesRead
		try {
			bytesRead = (await fh.read(buf, 0, 348, 0)).bytesRead
		} finally {
			await fh.close()
		}
		if (buf[0] == 0x1f && buf[1] == 0x8b) throw `referenceFile is gzipped, please decompress it: ${ref.referenceFile}`
		// dim[3] ends at byte 48; a shorter file cannot be a NIfTI-1 volume
		if (bytesRead < 48) throw `not a NIfTI-1 file: ${ref.referenceFile}`
		const littleEndian = buf.readInt32LE(0) == 348
		if (!littleEndian && buf.readInt32BE(0) != 348) throw `not a NIfTI-1 file: ${ref.referenceFile}`
		const readInt16 = offset => (littleEndian ? buf.readInt16LE(offset) : buf.readInt16BE(offset))
		ref.dimensions = { l: readInt16(42), f: readInt16(44), t: readInt16(46) }
		for (const [plane, count] of Object.entries(ref.dimensions)) {
			if (!Number.isInteger(count) || count <= 0) throw `invalid ${plane} dimension in ${ref.referenceFile}`
			// dataset-authored default slice index must be within the volume
			if (ref.parameters && ref.parameters[plane] >= count)
				throw `NIdata.references['${refKey}'].parameters.${plane}=${ref.parameters[plane]} out of range (volume has ${count} slices)`
		}
		// catch sampleColumns termid typos at launch instead of failing every table request
		for (const c of ref.sampleColumns || []) {
			if (!ds.cohort?.termdb?.q?.termjsonByOneid(c.termid))
				throw `invalid termid '${c.termid}' in NIdata.references['${refKey}'].sampleColumns`
		}
		if (ref.centerOfMass) await loadNIdataCenterOfMass(ref, refKey)
		if (ref.projections) await validateNIdataProjections(ref, refKey)
	}
}

/* loads ref.centerOfMass.file into ref.centerOfMass.bySample, see parseNIdataCenterOfMass().
every mask in the samples folder must have a row, so that a table older than the masks fails at launch */
async function loadNIdataCenterOfMass(ref, refKey) {
	const name = `NIdata.references['${refKey}'].centerOfMass`
	const { file } = ref.centerOfMass
	if (!file) throw `${name}.file missing`
	const bySample = parseNIdataCenterOfMass(await utils.read_file(path.join(serverconfig.tpmasterdir, file)), name)
	for (const f of await fs.promises.readdir(path.join(serverconfig.tpmasterdir, ref.samples))) {
		if (f.endsWith('.nii') && !bySample.has(f.slice(0, -4)))
			throw `${name}.file has no row for ${f}; rebuild it with python/src/brainImagingLaterality.py`
	}
	ref.centerOfMass.bySample = bySample
}

/* reads the text of a center of mass table, made by python/src/brainImagingLaterality.py: tab-delimited with
the header "sample center". returns a map of sample name to center, the distance of the center of mass of
the tumor from the midline in voxels, above 0 on the right side.
name: the dataset setting of the table, for the error messages */
export function parseNIdataCenterOfMass(text, name) {
	const lines = text.trim().split('\n')
	if (lines[0] != 'sample\tcenter') throw `${name}.file: header is not "sample center"`
	const bySample = new Map()
	for (const line of lines.slice(1)) {
		const [sample, center, ...rest] = line.split('\t')
		if (!sample || !center || rest.length || !Number.isFinite(Number(center)))
			throw `${name}.file: invalid line "${line}"`
		bySample.set(sample, Number(center))
	}
	return bySample
}

/* every mask in the samples folder must have a file in the ref.projections folder, so that a folder older
than the masks fails at launch */
async function validateNIdataProjections(ref, refKey) {
	const projections = new Set(await fs.promises.readdir(path.join(serverconfig.tpmasterdir, ref.projections)))
	for (const f of await fs.promises.readdir(path.join(serverconfig.tpmasterdir, ref.samples))) {
		if (f.endsWith('.nii') && !projections.has(f.slice(0, -4) + '.npz'))
			throw `NIdata.references['${refKey}'].projections has no file for ${f}; rebuild it with python/src/brainImagingLaterality.py`
	}
}

async function validate_query_geneCnv(ds, genome) {
	// gene-level cnv, compared to .cnv{}
	const q = ds.queries.geneCnv
	if (!q) return
	if (q.bygene) {
		if (typeof q.bygene.get == 'function') {
			// ds supplied getter
		} else {
			throw 'geneCnv.bygene{} unknown method'
		}
	} else {
		throw 'geneCnv.bygene missing'
	}
}

export async function validate_query_snvindel(ds, genome) {
	const q = ds.queries.snvindel
	if (!q) return
	if (q.url) {
		if (!q.url.base) throw '.snvindel.url.base missing'
		if (!q.url.key) throw '.snvindel.url.key missing'
	}

	if (!q.byisoform && !q.byrange) throw 'byisoform and byrange are both missing on queries.snvindel'
	if (q.byrange) {
		if (typeof q.byrange.get == 'function') {
			// ds supplied getter
		} else if (q.byrange.bcffile) {
			await setFile(q.byrange, 'snvindel.byrange', 'bcffile')
			q.byrange._tk = { file: q.byrange.bcffile }
			q.byrange.get = await snvindelByRangeGetter_bcf(ds, genome)
			if (!q.byrange._tk?.samples.length) {
				// vcf header parsing returns blank array when file has no sample
				delete q.byrange._tk.samples
			}
		} else if (q.byrange.bcfMafFile) {
			await setFile(q.byrange.bcfMafFile, 'snvindel.byrange.bcfMafFile', 'bcffile')
			q.byrange.bcffile = q.byrange.bcfMafFile.bcffile
			await setFile(q.byrange.bcfMafFile, 'snvindel.byrange.bcfMafFile', 'maffile')
			q.byrange.maffile = q.byrange.bcfMafFile.maffile
			q.byrange._tk = { file: q.byrange.bcffile, maffile: q.byrange.maffile }
			q.byrange.get = await snvindelByRangeGetter_bcfMaf(ds, genome)
		} else if (q.byrange.chr2bcffile) {
			q.byrange._tk = { chr2files: {} } // to hold small tk obj from each chr
			for (const chr in q.byrange.chr2bcffile) {
				q.byrange._tk.chr2files[chr] = { file: path.join(serverconfig.tpmasterdir, q.byrange.chr2bcffile[chr]) }
			}
			delete q.byrange.chr2bcffile

			// repeat as above
			q.byrange.get = await snvindelByRangeGetter_bcf(ds, genome)
			if (!q.byrange._tk.samples?.length) {
				// vcf header parsing returns blank array when file has no sample
				delete q.byrange._tk.samples
			}
		} else {
			throw 'unknown query method for queries.snvindel.byrange'
		}
		mayValidateBcfMafFilter(q)
		if (q.byrange._tk?.samples)
			setQuerySampleTypes(
				q,
				q.byrange._tk.samples.map(s => s.name),
				ds
			)
	}

	if (q.byisoform) {
		if (typeof q.byisoform.get != 'function') throw 'unknown query method for queries.snvindel.byisoform'
	}

	if (q.m2csq) {
		if (!q.m2csq.by) throw '.by missing from queries.snvindel.m2csq'
		if (q.m2csq.by != 'ssm_id') throw 'unknown value of queries.snvindel.m2csq.by'
		if (typeof q.m2csq.get != 'function') throw 'unknown query method for queries.snvindel.m2csq'
	}

	if (q.populations) {
		if (!Array.isArray(q.populations)) throw '.populations[] is not array'
		if (q.populations.length == 0) throw 'q.populations[] blank'
		for (const p of q.populations) {
			if (!p.key) throw 'population.key missing'
			if (!p.label) throw 'population.label missing'
			if (!Array.isArray(p.sets)) throw 'population.sets[] is not array'
			if (p.sets.length == 0) throw 'population.sets[] blank'
			if (p.allowto_adjust_race && p.sets.length == 1) throw 'allowto_adjust_race cannot be true: sets[] is length of 1'
			for (const s of p.sets) {
				if (!s.infokey_AC) throw 'set.infokey_AC missing'
				if (!s.infokey_AN) throw 'set.infokey_AN missing'
				//verify info field
				if (q.byrange?._tk?.info) {
					if (!q.byrange._tk.info[s.infokey_AC]) throw 'unknown set.infokey_AC'
					if (!q.byrange._tk.info[s.infokey_AN]) throw 'unknown set.infokey_AN'
				} else {
					throw 'unknown way to access snvindel info fields'
				}
				if (p.sets.length == 1) {
					if (s.key) throw 'population.sets[] has single element, in such case set.key is not allowed'
				} else {
					if (!s.key) throw 'population.sets[] has multiple elements and set.key=termid is required'
					if (!ds.cohort.termdb.q.termjsonByOneid(s.key)) throw 'term not found for populations.sets[].key=' + s.key
				}
			}
		}
	}
}

/*
validates queries.snvindel.mafFilter against the bcf FORMAT fields, and auto-populates
allelic-depth filter terms.

q = ds.queries.snvindel

- verifies every FORMAT key referenced by mafFilter.terms[] (via term.id, term.child_ids[] or
  term.mafFormatKey) exists in the FORMAT{} and holds a value shape its mafFilterMode can read:
  "<ref>,<alt>" allele counts for maf/depth terms, one number for a 'value' term
- for every FORMAT key with Number=="R" (one value per allele incl. reference, i.e. AD-style
  "<ref>,<alt>"), appends two depth terms to mafFilter.terms[]: one for total depth (ref+alt)
  and one for alternate-allele depth (alt). these surface as additional terms in the maf filter UI.
*/
export function mayValidateBcfMafFilter(q) {
	if (!q.mafFilter) return // no maf filter on this ds
	// bcf datasets carry FORMAT under byrange._tk.format; API-backed datasets (e.g. GDC) declare it at the
	// query level as q.format. Either supplies the same FORMAT shape, so depth-term auto-population works for both.
	const format = q.byrange?._tk?.format || q.format
	if (!format) throw 'snvindel.mafFilter is set but no FORMAT (byrange._tk.format or q.format) is available'
	if (q.mafFilter._depthTermsAdded) return // already processed (init may run more than once)

	// validate that every term references real FORMAT keys, branching by mode.
	// (depth terms are appended below, after this loop, so only user-defined terms are seen here.)
	for (const term of q.mafFilter.terms) {
		const mode = term.mafFilterMode
		if (!mode) throw `snvindel.mafFilter term "${term.id}" is missing mafFilterMode`
		if (mode == 'maf' || mode == 'totalDepth' || mode == 'altDepth') {
			// count-based term: reads "<ref>,<alt>" from each of its FORMAT key(s), summing across them
			for (const key of getMafFilterTermKeys(term)) {
				const f = format[key]
				if (!f) throw `snvindel.mafFilter term "${term.id}" references unknown FORMAT key "${key}"`
				/* a numeric field with one value per sample (e.g. a precomputed AF, or DP) cannot hold a
				"<ref>,<alt>" pair; mayFilterByMaf() would then drop every variant as "not annotated". a
				Number=1 String field is let through as it may carry the pair verbatim */
				if (isSingleNumericFormatField(f))
					throw `snvindel.mafFilter term "${term.id}" reads FORMAT key "${key}" which holds a single numeric value, not "<ref>,<alt>" allele counts; to filter on the value itself set mafFilterMode "value"`
			}
		} else if (mode == 'value') {
			// value-mode term reads one number per sample from a single FORMAT key
			if (term.child_ids?.length)
				throw `snvindel.mafFilter term "${term.id}" (value) cannot use child_ids[]: values are not summed`
			const [key] = getMafFilterTermKeys(term)
			const f = format[key]
			if (!f) throw `snvindel.mafFilter term "${term.id}" references unknown FORMAT key "${key}"`
			if (f.Number == 'R')
				throw `snvindel.mafFilter term "${term.id}" (value) reads FORMAT key "${key}" with Number=R, which holds allele counts; use mafFilterMode "maf", "totalDepth" or "altDepth"`
			if (f.Number && f.Number != '1' && f.Number != 'A')
				throw `snvindel.mafFilter term "${term.id}" (value) reads FORMAT key "${key}" with Number=${f.Number}, expected one numeric value`
			// Integer or Float; an untyped header is let through
			if (f.Type && f.Type != 'Integer' && f.Type != 'Float')
				throw `snvindel.mafFilter term "${term.id}" (value) reads FORMAT key "${key}" with Type=${f.Type}, expected Integer or Float`
		} else {
			throw `snvindel.mafFilter term "${term.id}" has unknown mafFilterMode "${term.mafFilterMode}"`
		}
	}

	// auto-populate allelic-depth terms, one pair per Number=="R" FORMAT key
	for (const id in format) {
		const f = format[id]
		if (f.isGT) continue // genotype field, not a depth field
		// mirror vcf parsing: AD is coerced to Number==R even if header omits it
		if (f.Number != 'R' && id != 'AD') continue
		q.mafFilter.terms.push({
			id: id + '__totalDepth',
			name: (f.Description || id) + ' total depth',
			parent_id: null,
			isleaf: true,
			type: 'integer',
			mafFilterMode: 'totalDepth',
			mafFormatKey: id,
			min: 0,
			tvs: { ranges: [] }
		})
		q.mafFilter.terms.push({
			id: id + '__altDepth',
			name: (f.Description || id) + ' alt depth',
			parent_id: null,
			isleaf: true,
			type: 'integer',
			mafFilterMode: 'altDepth',
			mafFormatKey: id,
			min: 0,
			tvs: { ranges: [] }
		})
	}
	q.mafFilter._depthTermsAdded = true
}

/* whether a FORMAT field holds one numeric value per sample, per its header: Number=1, or Number=A
(one per alt allele, so one at the biallelic sites the maf filter handles). Such a field cannot be
"<ref>,<alt>" allele counts. A Number=R field, or an untyped/unnumbered one, may be */
function isSingleNumericFormatField(f) {
	return (f.Number == '1' || f.Number == 'A') && (f.Type == 'Integer' || f.Type == 'Float')
}

/* the FORMAT key(s) a maf filter term reads, by precedence:
- term.child_ids[]: several fields whose allele counts are summed (e.g. WGS and WES assays)
- term.mafFormatKey: one field, for a term whose id is not the key (auto-generated depth terms; a
  declared term keeping an id shared across datasets, or kept apart from the raw count field)
- term.id: the term is named after its field */
function getMafFilterTermKeys(term) {
	if (term.child_ids?.length) return term.child_ids
	return [term.mafFormatKey || term.id]
}

// for data files using string sample name in header line, call this function to map each sample name to integer id and return the id array
// samples[] elements: {name:str}
// returns new array with same length as samples[], {name:int}
export function validateSampleHeader(ds, samples, where) {
	const sampleIds = []
	if (ds.cohort?.termdb?.q?.sampleName2id) {
		// has id mapper and is official ds
		const unknown = []
		for (const s of samples) {
			const id = ds.cohort.termdb.q.sampleName2id(s.name)
			if (id === undefined) {
				unknown.push(s.name)
			} else {
				s.name = id
				sampleIds.push(s)
			}
		}
		if (unknown.length) throw `${unknown.length} unknown samples from ${where} file: ${unknown.join(',')}`
		console.log(samples.length, 'samples from ' + where + ' of ' + ds.label)
	} else {
		// no mapper, should be custom ds from custom bcf file
		for (const s of samples) sampleIds.push(s)
	}
	return sampleIds
}

function validate_ssm2canonicalisoform(ds) {
	if (!ds.ssm2canonicalisoform) return
	if (typeof ds.ssm2canonicalisoform.get != 'function') throw 'ssm2canonicalisoform.get() is not supplied by the ds'
}

/* if genome allows converting refseq/ensembl
add a convertor in ds to map refseq to ensembl
this is required for gdc dataset
so that gencode-annotated stuff can show under a refseq name
*/
function mayAdd_refseq2ensembl(ds, genome) {
	if (!genome.genedb.hasTable_refseq2ensembl) return
	ds.refseq2ensembl_query = genome.genedb.db.prepare('select ensembl from refseq2ensembl where refseq=?')
}

/* generate getter as ds.queries.snvindel.byrange.get() when both bcffile(no samples) and maffile are provided

Called to initiate official dataset, in this script 

getter input:
.rglst=[ {chr, start, stop} ] (required)
.tid2value = { termid1:v1, termid2:v2, ...} (optional, to restrict samples)

getter returns:
array of variants with array of sample ids attached to each variant
as .samples=[ {sample_id} ]
*/
export async function snvindelByRangeGetter_bcfMaf(ds, genome) {
	const q = ds.queries.snvindel.byrange
	/* q{}
	._tk={}
			.file= absolute path to bcf file
		.maffile= absolute path to maf file
		.dir=str
		.nochr=true
		.sampleIdx=int // index of sample column in maf file
		.formatIdx=Map()
		.info={}
			<ID>: {}
				ID: 'CSQ',
				Number: '.',
				Type: 'String',
				Description: 'Cons
		.format={} // null if no format
			<ID>: {}
				ID: 'dna_assay',
				Number: '1',
				Type: 'String',
				Description: '...'
		.samples=[ {name:str}, ... ]
	.
	*/
	await utils.init_one_vcfMaf(q._tk, genome, true) // "true" to indicate file is bcf but not vcf
	q._tk.samples = validateSampleHeader(ds, q._tk.samples, 'snvindel.byrange.bcfMafFile')
	// q._tk{} is initiated
	if (q._tk.format) {
		for (const id in q._tk.format) {
			if (id == 'GT') {
				q._tk.format[id].isGT = true
			}
		}
	}
	if (ds.queries.snvindel.format4filters) {
		// array of format keys; allow to be used as filters on client
		if (!Array.isArray(ds.queries.snvindel.format4filters)) throw 'snvindel.format4filters[] is not array'
		for (const k of ds.queries.snvindel.format4filters) {
			if (q._tk.format[k]) q._tk.format[k].isFilter = true // allow it to work as filter on client
		}
		delete ds.queries.snvindel.format4filters
	}
	if (q._tk.info) {
		if (q.infoFields) {
			/* q._tk.info{} is the raw INFO fields parsed from vcf file
			q.infoFields[] is the list of fields with special configuration
			pass these configurations to q._tk.info{}
			*/
			for (const field of q.infoFields) {
				// field = {name,key,categories}
				if (!field.key) throw '.key missing from one of snvindel.byrange.infoFields[]'
				if (!field.name) field.name = field.key
				const _field = q._tk.info[field.key]
				if (!_field) throw 'invalid key from one of snvindel.byrange.infoFields[]'

				// transfer configurations from field{} to _field{}
				_field.categories = field.categories
				_field.name = field.name
				_field.separator = field.separator
			}
			delete q.infoFields
		}
	}
	// NOTE ds.queries.snvindel{} as a common place to attach info/format
	// as a dataset not using bcf file may also require info/format
	ds.queries.snvindel.info = q._tk.info
	ds.queries.snvindel.format = q._tk.format

	/*
	param{}
		.rglst[]
		.filterObj{}
		.addFormatValues: boolean
			if true, formatK2v{} will be added to sample objects
		.infoFilter{}
		.variantFilter{}
		.hiddenmclass = set
		.skewerRim{}
			{formatKey, hiddenvalues: set}
		.formatFilter{}
			{ <formatKey> : set of hidden values }
	*/
	return async param => {
		if (param.hiddenmclass?.has(dtsnvindel)) {
			// snvindel is skipped
			return []
		}
		utils.validateRglst(param, genome)
		const formatFilter = getFormatFilter(param)

		const limitSamples = await mayLimitSamples(param, q._tk.samples, ds)
		if (limitSamples && limitSamples.size == 0) {
			// got 0 sample after filtering, return blank array for no data
			return []
		}

		const variantsNoSample = []

		await readBcfRecords({
			file: q._tk.file,
			dir: q._tk.dir,
			regions: bcfRegions(param.rglst, q._tk),
			infoFilter: param.variantFilter ? getBcfInfoFilter(param.variantFilter) : undefined,
			callback: record => {
				const id = record.id,
					chr = record.chr,
					pos = record.pos,
					refallele = record.ref,
					altalleles = record.alts,
					infoStr = record.info()
				const m0 = { pos: pos - 1 } // temp obj, modified by compute_mclass()
				compute_mclass(q._tk, refallele, altalleles, m0, infoStr, id, param.isoform)
				// m0.mlst[] is set; each ele is an m{} per ALT

				// make a m{} for every alt allele
				for (const m of m0.mlst) {
					if (param.hiddenmclass?.has(m.class)) continue

					// m should have .info{}
					if (mayDropMbyInfoFilter(m, param)) continue // m is dropped due to info filter

					/* m0.mlst.length>1 has multiple alt alleles
					even if just one allele passes info filter, the bcf read still returns the whole record
					thus must do this manual filter
					*/
					if (m0.mlst.length > 1 && mayDropMbyInfoFilter_2(m, param)) continue // remove param.variantFilter?.lst
					m.chr = (q._tk.nochr ? 'chr' : '') + chr
					//m.pos = pos - 1 // bcf pos is 1-based, return 0-based
					m.ssm_id = [m.chr, m.pos, m.ref, m.alt].join(ssmIdFieldsSeparator)

					// acceptable variant
					variantsNoSample.push(m)
				}
			}
		})

		// obtain samples for each of variant from maf file
		let mafpath = q._tk.maffile
		let sampleIdx = q._tk.sampleIdx
		let formatIdx = q._tk.formatIdx
		// each region is a separate argument of tabix, not joined by commas into one
		const mafRegions = param.rglst.map(r => ({
			chr: r.chr.startsWith('chr') ? r.chr : 'chr' + r.chr,
			start: r.start,
			stop: r.stop + 1
		}))

		const variantSamples = {} // { ssm_id: [ {sample_id} ]} for adding samples to the variants

		await utils.readTabixLines({
			file: mafpath,
			regions: mafRegions,
			dir: q._tk.dir,
			callback: line => {
				const l = line.split('\t')
				const chr = l[0],
					pos = Number(l[1]) - 1,
					refallele = l[2],
					altallele = l[3]
				const sample = l[sampleIdx]
				const sampleInt = ds.sampleName2Id.get(sample)
				if (limitSamples && !limitSamples.has(sampleInt)) return // this sample is filtered out

				// this same passes filter, associate with a ssm_id
				const ssm_id = [chr, pos, refallele, altallele].join(ssmIdFieldsSeparator)
				if (!variantSamples.hasOwnProperty(ssm_id)) variantSamples[ssm_id] = []

				const sampleObj = { sample_id: sampleInt }
				if (param.addFormatValues) {
					const formatK2v = {} // key: FORMAT ID, value: value in this sample
					for (const format of formatIdx.keys()) {
						const fv = l[formatIdx.get(format)]
						if (!fv) continue
						if (q._tk.format[format].isGT) {
							formatK2v.GT = fv
						} else {
							formatK2v[format] = fv
						}
					}
					sampleObj.formatK2v = formatK2v
				}
				variantSamples[ssm_id].push(sampleObj)
			}
		})

		// add samples to variants
		const variants = []
		for (const variant of variantsNoSample) {
			if (variantSamples.hasOwnProperty(variant.ssm_id)) {
				variant.samples = variantSamples[variant.ssm_id]
				variants.push(variant)
			}
		}
		return variants
	}
}

/* generate getter as ds.queries.snvindel.byrange.get()

called at two places:
1. to initiate official dataset, in this script
2. to make temp ds{} on the fly when querying a custom track, in mds3.load.js

getter input:
.rglst=[ {chr, start, stop} ] (required)
.tid2value = { termid1:v1, termid2:v2, ...} (optional, to restrict samples)

getter returns:
array of variants
if samples are available, attaches array of sample ids to each variant
as .samples=[ {sample_id} ]
TODO change to bcf
*/
export async function snvindelByRangeGetter_bcf(ds, genome) {
	const q = ds.queries.snvindel.byrange
	/* q{}
	._tk={}
		.file= absolute path to bcf file
		.chr2files={}
			key: chr
			value: { file, }
		.url, .indexURL
		.dir=str
		.nochr=true
		.indexURL
		.info={}
			<ID>: {}
				ID: 'CSQ',
				Number: '.',
				Type: 'String',
				Description: 'Cons
		.format={} // null if no format
			<ID>: {}
				ID: 'dna_assay',
				Number: '1',
				Type: 'String',
				Description: '...'
		.samples=[ {name:str}, ... ] // blank array if vcf has no samples
	.
	*/

	if (q._tk.file || q._tk.url) {
		await utils.init_one_vcf(q._tk, genome, true) // "true" to indicate file is bcf but not vcf
	} else if (q._tk.chr2files) {
		// record stringified sample json array from first chr
		// same string from other chrs are compared against it to ensure identical list of samples are used in all chr
		let firstChrSampleJson

		for (const chr in q._tk.chr2files) {
			// quick fix to only parse chr17 file, delete when all files are ready
			if (chr != 'chr17') continue

			const tk2 = q._tk.chr2files[chr]
			// practical issue: we only have a subset of files on local computer so will tolerate missing files for now
			try {
				await utils.init_one_vcf(tk2, genome, true) // "true" to indicate file is bcf but not vcf
				const sampleJson = JSON.stringify(tk2.samples)

				if (firstChrSampleJson) {
					// this is not the first chr; compare its sample string against the first one
					if (sampleJson != firstChrSampleJson) throw 'Different samples found in bcf file of ' + chr
				} else {
					// this is the first chr
					firstChrSampleJson = sampleJson
					q._tk.samples = tk2.samples
					q._tk.format = tk2.format
					q._tk.info = tk2.info
					q._tk.nochr = tk2.nochr
				}
			} catch (e) {
				// ignore
				console.log('missing file ignored:', tk2.file)
			}
		}
	}
	// q._tk{} is initiated

	if (q._tk?.samples.length) {
		// has samples
		if (!q._tk.format) throw 'bcf file has samples but no FORMAT'
		q._tk.samples = validateSampleHeader(ds, q._tk.samples, 'snvindel.byrange')
	} else {
		if (q._tk.format) throw 'bcf file has FORMAT but no samples'
	}
	if (q._tk.format) {
		for (const id in q._tk.format) {
			if (id == 'GT') {
				q._tk.format[id].isGT = true
			}
		}
		if (ds.queries.snvindel.format4filters) {
			// array of format keys; allow to be used as filters on client
			// TODO filtering based on numeric format?
			if (!Array.isArray(ds.queries.snvindel.format4filters)) throw 'snvindel.format4filters[] is not array'
			for (const k of ds.queries.snvindel.format4filters) {
				if (q._tk.format[k]) q._tk.format[k].isFilter = true // allow it to work as filter on client
			}
			delete ds.queries.snvindel.format4filters
		}
	}

	if (q._tk.info) {
		if (q.infoFields) {
			/* q._tk.info{} is the raw INFO fields parsed from vcf file
			q.infoFields[] is the list of fields with special configuration
			pass these configurations to q._tk.info{}
			*/
			for (const field of q.infoFields) {
				// field = {name,key,categories}
				if (!field.key) throw '.key missing from one of snvindel.byrange.infoFields[]'
				if (!field.name) field.name = field.key
				const _field = q._tk.info[field.key]
				if (!_field) throw 'invalid key from one of snvindel.byrange.infoFields[]'

				// transfer configurations from field{} to _field{}
				_field.categories = field.categories
				_field.name = field.name
				_field.separator = field.separator
			}
			delete q.infoFields
		}
		if (ds.queries.snvindel.infoUrl) {
			for (const i of ds.queries.snvindel.infoUrl) {
				const _field = q._tk.info[i.key]
				if (!_field) throw 'invalid key from one of snvindel.infoUrl[]'
				_field.urlBase = i.base
			}
			delete ds.queries.snvindel.infoUrl
		}
	}

	// NOTE ds.queries.snvindel{} as a common place to attach info/format
	// as a dataset not using bcf file may also require info/format
	ds.queries.snvindel.info = q._tk.info
	ds.queries.snvindel.format = q._tk.format

	/*
	param{}
		.rglst[]
		.filterObj{}
		.addFormatValues: boolean
			if true, formatK2v{} will be added to sample objects
		.infoFilter{}
		.variantFilter{}
		.hiddenmclass = set
		.skewerRim{}
			{formatKey, hiddenvalues: set}
		.formatFilter{}
			{ <formatKey> : set of hidden values }
	*/
	return async param => {
		if (param.hiddenmclass?.has(dtsnvindel)) {
			// snvindel is skipped. allows to avoid file read
			return []
		}

		utils.validateRglst(param, genome)

		const formatFilter = getFormatFilter(param)

		let bcfpath
		if (q._tk.chr2files) {
			/////////////////////////////
			// FIXME when param.rglst[] has multiple chromosomes, the data are spread in multiple bcf files and must do a loop
			/////////////////////////////
			const tk2 = q._tk.chr2files[param.rglst[0].chr]
			if (!tk2) throw 'unknown chr for chr2files'
			bcfpath = tk2.file
		} else {
			bcfpath = q._tk.file || q._tk.url
		}

		let samples
		const limitSamples = await mayLimitSamples(param, q._tk.samples, ds)
		if (limitSamples) {
			// is a valid set, parameter asks to filter samples

			if (limitSamples.size == 0) {
				// got 0 sample after filtering, return blank array for no data
				return []
			}

			samples = []
			for (const s of limitSamples) {
				samples.push(ds.cohort.termdb.q.id2sampleName(s))
			}
		}

		const variants = []

		await readBcfRecords({
			file: bcfpath,
			dir: q._tk.dir,
			regions: bcfRegions(param.rglst, q._tk),
			samples,
			infoFilter: param.variantFilter ? getBcfInfoFilter(param.variantFilter) : undefined,
			callback: record => {
				const id = record.id,
					chr = record.chr,
					pos = record.pos,
					refallele = record.ref,
					altalleles = record.alts,
					infoStr = record.info()
				// the fields of the record, as bcftools query printed them with %FORMAT: [6] is format fields, [7 and on] for samples
				let l

				const m0 = { pos: pos - 1 } // temp obj, modified by compute_mclass()
				compute_mclass(q._tk, refallele, altalleles, m0, infoStr, id, param.isoform)
				// m0.mlst[] is set; each ele is an m{} per ALT

				// make a m{} for every alt allele
				for (const m of m0.mlst) {
					if (param.hiddenmclass?.has(m.class)) continue

					// m should have .info{}
					if (mayDropMbyInfoFilter(m, param)) continue // m is dropped due to info filter

					/* m0.mlst.length>1 has multiple alt alleles
					even if just one allele passes info filter, the bcf read still returns the whole record
					thus must do this manual filter
					*/
					if (m0.mlst.length > 1 && param.variantFilter?.lst && mayDropMbyInfoFilter_2(m, param)) continue

					m.chr = (q._tk.nochr ? 'chr' : '') + chr
					//m.pos = pos - 1 // bcf pos is 1-based, return 0-based
					m.ssm_id = [m.chr, m.pos, m.ref, m.alt].join(ssmIdFieldsSeparator)

					if (q._tk?.samples?.length) {
						// vcf file has sample, must find out samples harboring this variant
						// exclude samples using optional format filters
						l ??= [id, chr, String(pos), refallele, altalleles.join(','), infoStr, ...record.format()]
						addSamplesFromBcfLine(q, m, l, param.addFormatValues, ds, limitSamples, formatFilter)
						if (!m.samples) {
							// no sample found for this variant, when vcf has samples
							// can be due to sample filtering, thus must skip this variant
							continue
						}
					}

					// acceptable variant
					variants.push(m)
				}
			}
		})
		return variants
	}
}

// the regions of a bcf read, where the 0-based rglst start is plus 1, as a bcf region is 1-based
function bcfRegions(rglst, tk) {
	return rglst.map(r => ({ chr: tk.nochr ? r.chr.replace('chr', '') : r.chr, start: r.start + 1, stop: r.stop }))
}

/* validate the formatFilter{} of a request, and return a copy with the list of hidden values of each format key as a set */
export function parseFormatFilter(formatFilter, ds) {
	if (typeof formatFilter != 'object') throw 'formatFilter{} not object'
	if (!ds.queries?.snvindel?.format) throw 'snvindel.format{} not found when formatFilter is used'
	const f2 = {}
	for (const k in formatFilter) {
		if (!ds.queries.snvindel.format[k]) throw 'invalid format key from formatFilter'
		if (!Array.isArray(formatFilter[k])) throw 'formatFilter[k] value is not array'
		f2[k] = new Set(formatFilter[k])
	}
	return f2
}

/*
combine these two optional format-based filter (into the same structure as q.formatFilter), and return
the two filters work the same way, to declare format values to exclude samples

.skewerRim{}
	{type,formatKey, hiddenvalues}
.formatFilter{}
	{ <formatKey> : set of hidden values }
*/
function getFormatFilter(q) {
	const f = q.formatFilter || {}
	if (q.skewerRim?.type == 'format' && q.skewerRim.hiddenvalues?.size) {
		f[q.skewerRim.formatKey] = q.skewerRim.hiddenvalues
	}
	return Object.keys(f).length ? f : undefined
}

/*
input:
m{}
	.info{}
param{}
	.infoFilter{}
		e.g. {"CLNSIG":["Benign",...], ... }

output:
true if m has a matching info field and will be dropped

FIXME replace this with variantFilter
*/
function mayDropMbyInfoFilter(m0, param) {
	if (!param.infoFilter) return false
	for (const infoKey in param.infoFilter) {
		// each key corresponds to a value to skip

		const variantValue = m0.info[infoKey]
		if (!variantValue) {
			// no value. client displays such values with the hardcoded value. compare if it is to be skipped
			if (param.infoFilter[infoKey].includes(unannotatedKey)) return true // skip unannotated value
			continue
		}
		if (Array.isArray(variantValue)) {
			for (const v of param.infoFilter[infoKey]) {
				if (variantValue.includes(v)) return true // skip
			}
		} else {
			// variantValue is single value, not array
			if (param.infoFilter[infoKey].includes(variantValue)) return true // skip
		}
	}
	return false
}

function mayDropMbyInfoFilter_2(m0, param) {
	for (const e of param.variantFilter.lst) {
		const value = m0.info[e.tvs.term.id]
		if (value == undefined) return true
		if (e.tvs.term.type == 'integer' || e.tvs.term.type == 'float') {
			const numValue = Number(value)
			if (Number.isNaN(numValue)) return true
			const range = e.tvs.ranges?.[0]
			if (range) {
				if ('start' in range) {
					// skip numValue < start
					if (range.startinclusive) {
						if (numValue < range.start) return true
					} else {
						if (numValue <= range.start) return true
					}
				}
				if ('stop' in range) {
					// skip numValue > stop
					if (range.stopinclusive) {
						if (numValue > range.stop) return true
					} else {
						if (numValue >= range.stop) return true
					}
				}
			}
		}
	}
	return false
}

/* 
usage:
call at snvindel.byrange.get() to assign .samples[] to each m for counting total number of unique samples
call at variant2samples.get() to get list of samples

parameters:
q={}
	._tk{}
		.samples=[ {name=str}, ... ] // list of samples corresponding to vcf header
		.format={}
m={}
	m.samples=[] will be created if any are found
l=[]
	list of fields from a vcf line, corresponding to m{}
addFormatValues=true
	if true, k:v for format fields are added to each sample of m.samples[]
	set to false for counting samples, or doing sample summary
ds={}
	the server-side dataset obj
limitSamples=set of sample integer id
	if bcf query is limiting on this sample set. if so l[] only contain these samples
	otherwise l[] has all samples from q._tk.samples[]
formatFilter{}
	optional filter to drop samples by format key-value pair
	key: format keys, value: set of values to exclude
*/
function addSamplesFromBcfLine(q, m, l, addFormatValues, ds, limitSamples, formatFilter) {
	// l[6] is FORMAT, l[7] is first sample
	const format_idx = 6
	const firstSample_idx = 7

	if (!l[format_idx] || l[format_idx] == '.') {
		// this variant has 0 format fields??
		return
	}
	const formatlst = [] // list of format object from q._tk.format{}, by the order of l[7]
	for (const s of l[format_idx].split(':')) {
		const f = q._tk.format[s]
		if (f) {
			// a valid format field
			formatlst.push(f)
		} else {
			throw 'invalid format field: ' + f
		}
	}
	const samples = []
	let headerSamples = q._tk.samples // order of samples in l[] to be consistent with headerSamples
	if (limitSamples) {
		// header samples to point to this
		// Not a bug! when sample filter is not applied, l[] contains whole vcf line going by the order of _tk.samples[]
		// if filtering, the bcf read returns only those samples in given order in l[]
		headerSamples = [...limitSamples].map(i => {
			return { name: i }
		})
	}
	for (const [i, sampleHeaderObj] of headerSamples.entries()) {
		const v = l[i + firstSample_idx]
		if (!v || v == '.') {
			// no value for this sample
			continue
		}
		const vlst = v.split(':')
		const sampleObj = vcfFormat2sample(vlst, formatlst, sampleHeaderObj, addFormatValues)
		if (!sampleObj) continue // no valid sample obj returned, this sample does not carry this variant
		if (formatFilter) {
			let drop = false
			for (const formatKey in formatFilter) {
				const formatValue = formatKey in sampleObj.formatK2v ? sampleObj.formatK2v[formatKey] : unannotatedKey
				if (formatFilter[formatKey].has(formatValue)) {
					// sample is dropped by format filter
					drop = true
					break
				}
			}
			if (drop) continue // drop this sample
		}
		samples.push(sampleObj)
	}
	if (samples.length) m.samples = samples
}

/*
parse format value for a sample and decide if the sample harbor the variant
if so, return sample obj
otherwise, return null
*/
function vcfFormat2sample(vlst, formatlst, sampleHeaderObj, addFormatValues) {
	const formatK2v = {} // key: FORMAT ID, value: value in this sample
	for (const [j, format] of formatlst.entries()) {
		const fv = vlst[j] // value for this format field
		if (!fv || fv == '.') {
			// no value for this format field
			continue
		}
		if (format.isGT) {
			if (fv == './.' || fv == '.|.') {
				// no gt
				continue
			}
			// has gt value
			formatK2v.GT = fv
		} else {
			/* has value for a non-GT field
			indicating the variant is annotated to this sample
			do not parse values here based on Number="R"
			as we don't need to compute on the format values on backend
			client will parse the values for display
			*/
			formatK2v[format.ID] = fv
		}
	}
	if (Object.keys(formatK2v).length == 0) {
		// this sample has no format values for this variant
		// meaning this sample does not harbor this variant. return null as sample object
		return null
	}
	// the sample harbor this variant; return valid sample obj
	const sampleObj = {
		sample_id: sampleHeaderObj.name
	}
	if (addFormatValues) {
		// query asks to return format values (e.g. for sample table display)
		sampleObj.formatK2v = formatK2v
	}
	return sampleObj
}

export async function validate_query_svfusion(ds, genome) {
	const q = ds.queries.svfusion
	if (!q) return
	if (!q.byrange && !q.byname) throw 'both byrange and byname missing from queries.svfusion'
	if (q.byrange) {
		await setFile(q.byrange, 'svfusion.byrange')
		q.byrange.get = await svfusionByRangeGetter_file(ds, genome)
		setQuerySampleTypes(
			q,
			q.byrange.samples.map(s => s.name),
			ds
		)
	}
	if (q.byname) {
		await setFile(q.byname, 'svfusion.byname')
		q.byname.get = await svfusionByNameGetter_file(ds, genome)
	}
	validate_query_svfusionEventImages(ds)
}

export async function validate_query_cnv(ds, genome) {
	// cnv segments, compared to geneCnv
	const q = ds.queries.cnv
	if (!q) return
	if (q.type !== undefined) {
		const allowed = ['log2ratio', 'segmean', 'category', 'copyNumber'] // FIXME export it from #shared
		if (!allowed.includes(q.type)) throw `cnv.type must be one of ${allowed.join('/')}`
	}
	if (!q.densityViewCutoff) q.densityViewCutoff = 1000
	if (!Number.isInteger(q.densityViewCutoff)) throw 'cnv.densityViewCutoff not integer'
	if (!q.maxReturnCutoff) q.maxReturnCutoff = 10000
	if (!Number.isInteger(q.maxReturnCutoff)) throw 'cnv.maxReturnCutoff not integer'
	if (q.densityViewCutoff >= q.maxReturnCutoff) throw 'cnv.densityViewCutoff > cnv.maxReturnCutoff' // not allowed by rendering code; must be in density mode when reaching max cutoff

	if (typeof q.get == 'function') return // ds-supplied
	// add getter
	await setFile(q, 'cnv')
	await utils.validate_tabixfile(q.file)
	q.nochr = await utils.tabix_is_nochr(q.file, null, genome)
	{
		const lines = await utils.get_header_tabix(q.file)
		if (!lines[0]) throw 'header line missing from ' + q.file
		const l = lines[0].split(' ')
		if (l[0] != '#sample') throw 'header line not starting with #sample: ' + q.file
		q.samples = l.slice(1).map(i => {
			return { name: i }
		})
		q.samples = validateSampleHeader(ds, q.samples, 'cnv')
	}
	setQuerySampleTypes(
		q,
		q.samples.map(s => s.name),
		ds
	)

	/*
	getter param:
	.rglst=[ { chr, start, stop} ]
	.tid2value, same as in bcf
	cnvMaxLength: int
	cnvGainCutoff: float
	cnvLossCutoff: float

	getter returns:
	list of cnv events,
	events are partially grouped
	represented as { dt, chr, start,stop,value,samples:[],mattr:{} }
	*/
	q.get = async param => {
		if (param.hiddenmclass?.has(dtcnv)) {
			// cnv is skipped
			return { cnvs: [] }
		}
		utils.validateRglst(param, genome)
		if (param.cnvMaxLength && !Number.isInteger(param.cnvMaxLength)) throw 'cnvMaxLength is not integer' // cutoff<=0 is ignored
		if (param.cnvGainCutoff && !Number.isFinite(param.cnvGainCutoff)) throw 'cnvGainCutoff is not finite'
		if (param.cnvLossCutoff && !Number.isFinite(param.cnvLossCutoff)) throw 'cnvLossCutoff is not finite'

		const formatFilter = getFormatFilter(param)

		const limitSamples = await mayLimitSamples(param, q.samples, ds)
		if (limitSamples?.size == 0) {
			// got 0 sample after filtering, return blank array for no data
			return { cnvs: [] }
		}

		const cnvs = [] // list of cnv events to be returned
		let cnvMsg // optional server generated message (e.g. exceeding limit) to be shown on client alongside cnvs
		for (const r of param.rglst) {
			await utils.readTabixLines({
				file: q.file || q.url,
				regions: [{ chr: q.nochr ? r.chr.replace('chr', '') : r.chr, start: r.start, stop: r.stop }],
				dir: q.dir,
				callback: (line, stopRead) => {
					if (cnvs.length > ds.queries.cnv.maxReturnCutoff) {
						/* exceeds max allowed limit. do not accept new data anymore
						do this before parsing new cnv and inserting to array
						*/
						stopRead()
						cnvMsg = 'Maximum CNV segment limit reached. Some CNV data may be omitted.'
						return
						// lacks a way to message downstream
					}

					const l = line.split('\t')
					const start = Number(l[1]) // must always be numbers
					const stop = Number(l[2])
					if (param.cnvMaxLength && stop - start >= param.cnvMaxLength) return // segment size too big

					let j
					try {
						j = JSON.parse(l[3])
					} catch (e) {
						//console.log('cnv json err')
						return
					}
					if (j.dt != dtcnv) {
						//console.log('cnv invalid dt')
						return
					}

					j.chr = r.chr
					j.start = start
					j.stop = stop

					/*

					TODO need queries.cnv.type=cat/lr/cn

						if value=number is present, it's a quantitative call, j.class will be computed dynamically
							TODO distinguish segmean vs integer copy number; what class to assign when value is copy number?
						if value is missing, it should be a qualitative call, with j.class=mclasscnvgain/mclasscnvloss
						*/
					if (Number.isFinite(j.value)) {
						// quantitative
						if (j.value > 0 && param.cnvGainCutoff && j.value < param.cnvGainCutoff) return
						if (j.value < 0 && param.cnvLossCutoff && j.value > param.cnvLossCutoff) return
						j.class = j.value > 0 ? mclasscnvgain : mclasscnvloss
					} else {
						// should be qualitative, valid class is required
						if (j.class != mclasscnvgain && j.class != mclasscnvloss) return // no valid class
					}

					if (param.hiddenmclass?.has(j.class)) return

					if (j.sample) {
						j.sample = ds.cohort.termdb.q.sampleName2id(j.sample)
						if (j.sample === undefined) {
							// skip unmapped samples here as they are already
							// handled during validation (see validateSampleHeader)
							return
						}
						if (limitSamples) {
							// to filter sample
							if (!limitSamples.has(j.sample)) return
						}
					}

					if (j.sample) {
						// has sample, prepare the sample obj
						// if the sample is skipped by format, then the event will be skipped

						// for ds with sampleidmap, j.sample value should be integer
						// XXX not guarding against file uses non-integer sample values in such case

						const sampleObj = { sample_id: j.sample }
						if (j.mattr) {
							// mattr{} has sample-level attributes on this sv event, equivalent to FORMAT
							if (formatFilter) {
								// will do the same filtering as snvindel
								for (const formatKey in formatFilter) {
									const formatValue = formatKey in j.mattr ? j.mattr[formatKey] : unannotatedKey
									if (formatFilter[formatKey].has(formatValue)) {
										// sample is dropped by format filter
										return
									}
								}
							}
							if (param.addFormatValues) {
								// only attach format values when required
								sampleObj.formatK2v = j.mattr
							}
						}

						j.ssm_id = [r.chr, j.start, j.stop, j.class, j.value, j.sample].join(ssmIdFieldsSeparator)

						delete j.sample
						j.samples = [sampleObj]
						j.occurrence = 1 // each cnv seg is hardcoded to only have 1 sample
					} else {
						// cnv without sample
						j.ssm_id = [r.chr, j.start, j.stop, j.class, j.value].join(ssmIdFieldsSeparator)
					}
					cnvs.push(j)
				}
			})
		}
		return { cnvs, cnvMsg }
	}
}

/*
q: requires file key of this obj is valid string
dtn: data type name
fk: file key
*/
export async function setFile(q, dtn, fk = 'file') {
	const f = q[fk]
	if (typeof f != 'string') throw `${dtn}.${fk} not string`
	if (!f) throw `${dtn}.${fk} empty string`
	if (f.startsWith(serverconfig.tpmasterdir)) {
		// when the same ds js file is included twice on this pp, the file will already become absolute path
		// path.relative() is robust to a trailing slash in tpmasterdir, and will begin with '..' to be rejected
		// when f is not actually under tpmasterdir, such as '/tp2/file' with tpmasterdir='/tp'
		if (utils.illegalpath(path.relative(serverconfig.tpmasterdir, f), false, false))
			throw `${dtn}.${fk} illegal file path`
		q[fk] = f
	} else {
		if (utils.illegalpath(f, false, false)) throw `${dtn}.${fk} illegal file path`
		q[fk] = path.join(serverconfig.tpmasterdir, f)
	}
	await utils.file_is_readable(q[fk])
	console.log('setFile:', dtn, q[fk])
}

export async function validate_query_itd(ds, genome) {
	const q = ds.queries.itd
	if (!q) return
	await setFile(q, 'itd')
	await utils.validate_tabixfile(q.file)
	q.nochr = await utils.tabix_is_nochr(q.file, null, genome)
	{
		const lines = await utils.get_header_tabix(q.file)
		if (!lines[0]) throw 'header line missing from ' + q.file
		const l = lines[0].split(' ')
		if (l[0] != '#sample') throw 'header line not starting with #sample: ' + q.file
		q.samples = l.slice(1).map(i => {
			return { name: i }
		})
		q.samples = validateSampleHeader(ds, q.samples, 'itd')
	}
	setQuerySampleTypes(
		q,
		q.samples.map(s => s.name),
		ds
	)
	q.get = async param => {
		if (param.hiddenmclass?.has(dtitd) || param.hiddenmclass?.has(mclassitd)) {
			return { itds: [] }
		}
		utils.validateRglst(param, genome)
		const limitSamples = await mayLimitSamples(param, q.samples, ds)
		if (limitSamples?.size == 0) {
			// got 0 sample after filtering, return blank array for no data
			return { itds: [] }
		}
		const itds = [] // list of itd events to be returned
		for (const r of param.rglst) {
			await utils.readTabixLines({
				file: q.file,
				regions: [{ chr: q.nochr ? r.chr.replace('chr', '') : r.chr, start: r.start, stop: r.stop }],
				callback: line => {
					const l = line.split('\t')
					const start = Number(l[1]) // must always be numbers
					const stop = Number(l[2])
					let j
					try {
						j = JSON.parse(l[3])
					} catch (e) {
						//console.log('cnv json err')
						return
					}
					j.dt = dtitd
					j.class = mclassitd
					j.chr = r.chr
					j.start = start
					j.stop = stop
					if (j.sample) {
						j.sample = ds.cohort.termdb.q.sampleName2id(j.sample)
						if (j.sample === undefined) {
							// skip unmapped samples here as they are already
							// handled during validation (see validateSampleHeader)
							return
						}
						if (limitSamples) {
							// to filter sample
							if (!limitSamples.has(j.sample)) return
						}
						// has sample, prepare the sample obj

						const sampleObj = { sample_id: j.sample }
						j.ssm_id = [r.chr, j.start, j.stop, j.class, '', j.sample].join(ssmIdFieldsSeparator)

						delete j.sample
						j.samples = [sampleObj]
						j.occurrence = 1 // each itd is hardcoded to only have 1 sample
					} else {
						// itd without sample
						j.ssm_id = [r.chr, j.start, j.stop, j.class, ''].join(ssmIdFieldsSeparator)
					}
					itds.push(j)
				}
			})
		}
		return { itds }
	}
}
async function validate_query_ld(ds, genome) {
	const q = ds.queries.ld
	if (!q) return
	if (!Array.isArray(q.tracks) || !q.tracks.length) throw 'ld.tracks[] not nonempty array'
	if (q.checkDataAccess !== undefined && typeof q.checkDataAccess != 'function')
		throw 'ld.checkDataAccess is not a function'
	// the client is given the name of a track and requests the track by it; the file is only read by the server
	const names = new Set()
	for (const k of q.tracks) {
		if (!k.name || typeof k.name != 'string') throw 'name missing from one of ld.tracks[]'
		if (names.has(k.name)) throw `duplicate name in ld.tracks[]: ${k.name}`
		names.add(k.name)
		await setFile(k, 'ld.tracks[]')
		await utils.validate_tabixfile(k.file)
		k.nochr = await utils.tabix_is_nochr(k.file, null, genome)
	}
	if (!q.overlay) throw 'ld.overlay{} missing'
	if (!q.overlay.color_0) throw 'ld.overlay.color_0 missing'
	if (!q.overlay.color_1) throw 'ld.overlay.color_1 missing'
}
export async function validate_query_ssGSEA(ds, genome) {
	const q = ds.queries.ssGSEA
	if (!q) return
	try {
		if (!genome.termdbs) throw 'missing genome-level geneset db'
		await setFile(q, 'ssGSEA')
		q.samples = [] // array of sample ids

		const samples = await getH5samples(q.file)
		if (!Array.isArray(samples)) throw 'HDF5 file has no samples, please check file.'
		for (const sn of samples) {
			const si = ds.cohort.termdb.q.sampleName2id(sn)
			if (si == undefined) throw `unknown sample ${sn} from HDF5 ${q.file}`
			q.samples.push(si)
		}
		setQuerySampleTypes(q, q.samples, ds)
		console.log(`${ds.label}: ssGSEA HDF5 file validated. Samples:`, samples.length)
	} catch (error) {
		throw `${ds.label}: Failed to validate ssGSEA HDF5 file: ${error}`
	}

	// HDF5 validation successful, set up the getter function
	q.get = async param => {
		const bySampleId = Object.create(null)
		const term2sample2value = new Map()
		const byTermId = {}

		const genesetNames = param.terms.map(tw => tw.term.id)

		if (genesetNames.length === 0) {
			console.log('No genesets to query')
			return { term2sample2value, byTermId }
		}

		const time1 = Date.now()
		const tmp = await run_python('readHDF5.py', JSON.stringify({ hdf5_file: q.file, query: genesetNames }))
		const results = JSON.parse(tmp)
		mayLog('ssGSEA h5 file', Date.now() - time1)

		const limitSamples = await mayLimitSamples(param, null, ds)
		for (const tw of param.terms) {
			const result = results.query_output[tw.term.id]?.samples
			if (!result) {
				console.warn(`No data found for geneset ${tw.term.id} in the response`)
				continue
			}

			const s2v = Object.create(null)
			for (const sampleName in result) {
				const sampleId = ds.cohort.termdb.q.sampleName2id(sampleName)
				if (!sampleId) continue
				if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sampleId))) continue
				if (!Number.isFinite(result[sampleName])) continue
				s2v[sampleId] = result[sampleName]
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
			if (Object.keys(filteredValues).length) term2sample2value.set(tw.$id, filteredValues)
		}
		return { term2sample2value, byTermId, bySampleId }
	}
}
export async function validate_query_dnaMethylation(ds, genome) {
	const q = ds.queries.dnaMethylation
	if (!q) return
	try {
		/* Two independent HDF5s, and a dataset may supply either or both:
		   .file          CpG/probe-level, powers the dnaMethylation term type
		                  (region picker, violin) and the DMR drill-down
		   .promoter.file promoter-level, powers differential methylation (diffMeth.R)
		   WGBS cohorts can be promoter-only: the CpG-level matrix for 16.4M sites x
		   415 samples is ~27GB, which is not worth materializing just to light up the
		   term type. Callers that need the CpG matrix must check q.file themselves. */
		if (!q.file && !q.promoter && !q.elements) throw 'one of .file, .promoter, or .elements must be set'
		if (q.expressionLinks) {
			q.expressionLinks.links = await loadExpressionLinks(q.expressionLinks.file)
			if (q.expressionLinks.valuesFile) {
				q.expressionLinks.values = await loadExpressionLinkValues(q.expressionLinks.valuesFile, q.expressionLinks.links)
			}
			if (q.expressionLinks.subsetFile) {
				q.expressionLinks.subsetLinks = await loadExpressionLinks(q.expressionLinks.subsetFile)
				if (q.expressionLinks.subsetLinks.some(l => !l.subsetSamples)) {
					throw 'expressionLinks.subsetFile needs the columns subset_samples, meth_diff and feature_diff'
				}
			}
			if (q.expressionLinks.scan) {
				if (!Object.keys(q.expressionLinks.scan.layers || {}).length) throw 'expressionLinks.scan.layers is required'
				await utils.file_is_readable(path.join(serverconfig.tpmasterdir, q.expressionLinks.scan.file))
				q.expressionLinks.scan.samples = await loadScanSamples(q.expressionLinks.scan.file)
			}
			console.log(`${ds.label}: dnaMethylation expressionLinks file validated. Links:`, q.expressionLinks.links.length)
		}
		if (q.file) {
			q.file = path.join(serverconfig.tpmasterdir, q.file)
			q.samples = [] // array of sample ids
			await utils.file_is_readable(q.file)
			const samples = await getH5samples(q.file, '/meta/samples/names')
			if (!Array.isArray(samples)) throw new Error('samples not array')
			if (!samples.length) throw 'No samples from hdf5 file: ' + q.file
			for (const sn of samples) {
				const si = ds.cohort.termdb.q.sampleName2id(sn)
				if (si == undefined) throw `unknown sample ${sn} from HDF5 ${q.file}`
				q.samples.push(si)
			}
			console.log(`${ds.label}: dnaMethylation HDF5 file validated. Samples:`, samples.length)
			q.regionSampleSet = new Set(samples)
		}
		/* Per-chromosome CpG matrices for the region (DMR) view, as a path template holding
		{chr}. Sharded rather than one file because the region analysis fits its eBayes prior
		over the WHOLE matrix before subsetting: one 28GB genome-wide file is ~27s per request
		against ~2s for a chromosome. The trade is that the prior is pooled per chromosome,
		which at ~700k CpGs a shard is plenty. Built by utils/dnaMeth/build_cpg_matrix.py.

		Kept off .file deliberately: .file also backs the dnaMethylation TERM getter, which
		reads one matrix and knows nothing about shards. */
		if (q.cpgByChr) {
			if (!q.cpgByChr.includes('{chr}')) throw 'dnaMethylation.cpgByChr must contain the {chr} placeholder'
			q.cpgByChr = path.join(serverconfig.tpmasterdir, q.cpgByChr)
			const [prefix, suffix] = path.basename(q.cpgByChr).split('{chr}')
			const dir = path.dirname(q.cpgByChr)
			const files = fs.existsSync(dir) ? fs.readdirSync(dir) : []
			q.cpgChroms = new Set(
				files
					.filter(f => f.startsWith(prefix) && f.endsWith(suffix) && f.length > prefix.length + suffix.length)
					.map(f => f.slice(prefix.length, f.length - suffix.length))
			)
			/* No shard built yet is the far end of a partial build, not a broken config: drop the
			setting so every path (term getter, region view, genome-wide scans) takes the element
			fallback it already takes for a chromosome without a shard. */
			if (!q.cpgChroms.size) {
				console.warn(
					`${ds.label}: WARNING dnaMethylation.cpgByChr matched no file under ${dir}; using element matrices`
				)
				delete q.cpgByChr
				delete q.cpgChroms
			}
		}
		if (q.cpgByChr) {
			/* Sample gate on one shard, since all shards come out of the same build. A CpG matrix
			written from the raw count files carries the sequencing sample names, which are not the
			portal's until the build appends its suffix -- catching that here rather than at request
			time, where it would surface as an unexplained empty region. */
			const probe = q.cpgByChr.replace('{chr}', [...q.cpgChroms][0])
			const cpgSamples = await getH5samples(probe, '/meta/samples/names')
			for (const sn of cpgSamples) {
				if (ds.cohort.termdb.q.sampleName2id(sn) == undefined) throw `unknown sample ${sn} from HDF5 ${probe}`
			}
			/* The region view is handed group membership as termdb sample ids and has to resolve
			them to the names the matrix is keyed by, so it needs the name set. Only used when the
			dataset has no element entry to take an eligible-sample set from. */
			q.regionSampleSet = new Set(cpgSamples)
			console.log(
				`${ds.label}: dnaMethylation CpG matrices validated. Chromosomes: ${q.cpgChroms.size}, samples: ${cpgSamples.length}`
			)
		}
		/* Validate every element matrix, not just the promoter one. The legacy .promoter
		key and the .elements map go through the SAME loop so a non-promoter class cannot
		skip the sample gate below: each entry gets its own allSampleSet with its own
		exclusion applied, because the matrices need not hold identical sample sets and the
		exclusion is a property of the cohort rather than of one matrix. A dataset setting
		only .promoter is unaffected. */
		const dmEntries = []
		if (q.promoter) dmEntries.push(['promoter', q.promoter])
		for (const [cls, e] of Object.entries(q.elements || {})) {
			if (cls === 'promoter' && q.promoter)
				throw 'dnaMethylation: promoter is declared both as .promoter and in .elements'
			dmEntries.push([cls, e])
		}
		for (const [elementClass, qe] of dmEntries) {
			if (!qe.file) throw `dnaMethylation ${elementClass}: .file missing`
			qe.file = path.join(serverconfig.tpmasterdir, qe.file)
			await utils.file_is_readable(qe.file)
			const samples = await getH5samples(qe.file, '/meta/samples/names')
			if (!Array.isArray(samples)) throw new Error('samples not array')
			if (!samples?.length) throw `No samples from ${elementClass} hdf5 file: ` + qe.file
			qe.allSampleSet = new Set(samples)
			/* Kept before the exclusion below mutates allSampleSet. The exclusion is scoped to
			differential methylation -- excludeSampleNamesMatching withholds specimen types that
			must not be POOLED into a two-group contrast, which says nothing about reading one
			element's value for one sample. The term getter therefore reads this full list, so a
			withheld specimen is still plottable and inspectable on its own. */
			qe.allSampleNames = samples.slice()
			/* Withhold non-comparable specimen types from differential methylation. This is the
			single gate every DM path already filters through (buildGroupValues, the preAnalysis
			counts, and the sample list handed to diffMeth.R), so shrinking it here covers them
			all without a per-route check. Loud on purpose: a pattern that matches nothing would
			otherwise be a silent no-op, which is the failure this exists to prevent. One pattern
			or a list of them, each reported on its own. */
			for (const excludePattern of [qe.excludeSampleNamesMatching || []].flat()) {
				const excluded = withholdSampleNames(qe.allSampleSet, excludePattern)
				if (excluded) {
					console.log(
						`${ds.label}: dnaMethylation ${elementClass} — ${excluded} sample(s) matching "${excludePattern}" withheld from differential methylation, ${qe.allSampleSet.size} remain`
					)
				} else {
					console.warn(
						`${ds.label}: WARNING dnaMethylation ${elementClass} excludeSampleNamesMatching="${excludePattern}" matched no sample; nothing was withheld`
					)
				}
			}
			console.log(`${ds.label}: dnaMethylation ${elementClass} HDF5 file validated. Samples:`, samples.length)
		}
		/* sample types a term can be read for, offered by the client's sample type selector as
		geneExpression does: .file's samples when .file serves terms, otherwise every element
		matrix's, since a term opened from a differential methylation hit reads its own element
		class, and a region term read from a CpG shard is still limited to its element matrix's
		samples. Sample names unknown to the dataset are skipped, as the element term getter
		skips them. */
		const termSampleIds = q.file
			? q.samples
			: dmEntries.flatMap(([, qe]) => qe.allSampleNames.map(sn => ds.cohort.termdb.q.sampleName2id(sn)))
		setQuerySampleTypes(q, termSampleIds, ds)
	} catch (error) {
		throw `${ds.label}: Failed to validate dnaMethylation HDF5 file: ${error}`
	}

	/* The getter serves the dnaMethylation term type. Two backings, and .file wins when both
	are present because it is the finer one:

	  .file      CpG/probe-level. A term's coordinates select CpGs, whose betas are averaged.
	  elements   pre-aggregated element matrix (promoters, cCREs, eQTM blocks). A term's
	             coordinates select OVERLAPPING ELEMENTS, whose stored values are averaged.

	Before this branch existed, a promoter-only cohort left q.get unset and the term type was
	simply unavailable -- which for a WGBS dataset meant no way to read one element's value for
	one sample, and so no violin by subgroup and no correlation against expression, even though
	the numbers were already sitting in the element H5 that differential methylation reads.
	Materializing the CpG matrix just to light up the term type is not an option at ~27GB. */
	if (!q.file) {
		const entry = resolveElementEntryForTerms(q)
		if (!entry) return // no CpG file and no element matrix: term type stays unavailable
		/* Advertise the unit the TERM getter actually returns. Without this the client falls
		back to 'Average Beta Value' for a region term, and an element matrix holding M-values
		would be plotted on an axis labelled beta -- values near -6 on a 0-1 scale. The numbers
		would still be right (the getter reads this same entry.unit to decide whether to
		logit-transform); only the label would lie, which is worse than an error. */
		q.unit = q.unit || entry.unit
		q.get = makeElementMethylationGetter(q, entry, ds)
		return
	}

	// HDF5 validation successful, set up the getter function
	q.get = async param => {
		const term2sample2value = new Map()
		const byTermId = {}
		const bySampleId = Object.create(null)

		// Get methylation term
		const dnaMethylTws = param.terms.filter(tw => tw.term.type == TermTypes.DNA_METHYLATION)
		if (!dnaMethylTws.length) {
			console.log('No coordinates to query')
			return { term2sample2value, byTermId }
		}

		const sampleNames = q.samples.map(sid => ds.cohort.termdb.q.id2sampleName(sid))
		const limitSamples = await mayLimitSamples(param, null, ds)
		for (const tw of dnaMethylTws) {
			if (!sampleNames.length) continue

			// Query methylation values
			// TODO: python script should query all samples by default
			const input = { h: q.file, s: sampleNames.join(','), q: tw.term.id }
			const dnaMethylData = JSON.parse(await run_python('query_beta_values.py', JSON.stringify(input)))
			if (!Array.isArray(dnaMethylData)) throw new Error('methylation data has unexpected format')
			if (!dnaMethylData.length) throw new Error('no methylation data returned from HDF5 query')

			/* output format:
			array of arrays with dimension n_query_sites X n_query_samples
			input query sample order is preserved
			[
				[0.4, 0.6, 0.2],
				[0.7, 0.1, 0.6],
				[0.3, 0.7, 0.5],
			]
			*/

			// map sample idx to beta values
			const sampleidx2values = new Map()
			for (const site of dnaMethylData) {
				for (const [sampleidx, v] of site.entries()) {
					if (!Number.isFinite(v)) continue // skip missing values
					if (!sampleidx2values.has(sampleidx)) sampleidx2values.set(sampleidx, [])
					const values = sampleidx2values.get(sampleidx)
					values.push(v)
				}
			}

			// map sampleid to average value (M-value or beta depending on term unit)
			const useM = q.unit === 'avg. M-value'
			const s2v = Object.create(null)
			for (const [i, sampleName] of sampleNames.entries()) {
				const sampleId = ds.cohort.termdb.q.sampleName2id(sampleName)
				if (!sampleId) continue
				if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sampleId))) continue
				const values = sampleidx2values.get(i)
				if (!values?.length) continue // skip samples with no beta values
				if (useM) {
					// Average betas first, then convert to M-value: logit(mean(beta))
					const avg = values.reduce((sum, v) => sum + v, 0) / values.length
					const clamped = Math.min(Math.max(avg, 1e-6), 1 - 1e-6)
					s2v[sampleId] = Math.log2(clamped / (1 - clamped))
				} else {
					s2v[sampleId] = values.reduce((sum, v) => sum + v, 0) / values.length
				}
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
			if (Object.keys(filteredValues).length) term2sample2value.set(tw.$id, filteredValues)
		}

		return { term2sample2value, byTermId, bySampleId }
	}
}

/* Pick which element matrix answers dnaMethylation term queries on a dataset that has no
CpG-level .file.

A term carries coordinates, and an element type only when it was opened from a differential
methylation hit (resolveElementEntryForTerm), so one matrix has to be nominated for the rest. Order: an explicit .elementForTerms wins;
otherwise the first configured non-promoter entry is used (declaration order), falling
back to elements.promoter and finally the legacy .promoter entry so promoter-only
datasets keep working. */
export function resolveElementEntryForTerms(q) {
	const elements = q.elements || {}
	if (q.elementForTerms) {
		const e = elements[q.elementForTerms] || (q.elementForTerms == 'promoter' ? q.promoter : undefined)
		if (!e?.file) throw `dnaMethylation.elementForTerms='${q.elementForTerms}' names no configured element matrix`
		return e
	}
	// A mixed-class matrix is identifiable only by config here, so fall back to "most rows
	// wins" indirectly: prefer any non-promoter element entry, then promoter.
	const nonPromoter = Object.entries(elements).find(([k, e]) => k != 'promoter' && e?.file)
	if (nonPromoter) return nonPromoter[1]
	if (elements.promoter?.file) return elements.promoter
	if (q.promoter?.file) return q.promoter
	return undefined
}

/* The matrix ONE term reads. A term opened from a differential methylation hit names the element
type it was tested in (term.elementType, a key the DM route also takes), and is answered from that
matrix: the nominated one holds different elements, so a promoter the volcano tested was plotted as
the average of whichever cCREs overlap it, over fewer samples, or as nothing where none does. A term
naming no type keeps the nominated matrix. An unknown type throws rather than falling back, for the
reason elementForTerms does: the wrong matrix still returns numbers. */
export function resolveElementEntryForTerm(q, term, nominated) {
	const key = term?.elementType
	if (key == undefined) return nominated
	// own keys only: the key arrives in a request
	const e = Object.hasOwn(q.elements || {}, key) ? q.elements[key] : key === 'promoter' ? q.promoter : undefined
	if (!e?.file) throw 'dnaMethylation term names an element type this dataset does not have'
	return e
}

/* Serve dnaMethylation terms out of a pre-aggregated element matrix.

Contract matches the CpG-level getter above (term2sample2value / byTermId / bySampleId) so
getData() and every caller downstream are unchanged. Two deliberate differences:

  - No beta->M conversion. The CpG getter logit-transforms because it reads betas; an
    element matrix built from promoter_avg_mval.tsv already holds M-values. Converting
    again would silently logit a logit. Driven off the configured unit rather than assumed.
  - Averaging happens across ELEMENTS overlapping the term, not across CpGs. For a term
    that names one element this is a no-op; for a pasted gene span it is a mean over the
    elements in that span, which is the same semantics the CpG path gives for a span. */
/* Only 'region' terms (a scan DMR or typed coordinates) read a CpG shard. A promoter/gene/enhancer
term IS an element and must read an element matrix (the one its elementType names, else the one
elementForTerms nominates); letting the shard take it too made that setting dead on every sharded
chromosome. */
export function readsCpgShard(q, term) {
	return term.genomicFeatureType == 'region' && !!q.cpgChroms?.has(term.chr)
}

/* The rows of an element query that one term reads. A term naming its element type IS one element,
whose coordinates are the term's, so only that row counts: TSS windows of neighbouring promoters
overlap, and averaging them in plotted a blend of the tested promoter and the one beside it. When
no row has those coordinates the term reads no row, and so has no data, rather than its neighbours.
Any other term is a span and keeps every overlapping row. */
export function testedElementValues(term, out) {
	if (term.elementType == undefined) return out.values
	return out.values.filter((_, i) => out.rows[i].start === term.start && out.rows[i].stop === term.stop)
}

/* A methylation value on the unit the getter returns, from the unit it is stored in: beta to
M-value (logit, clamped away from 0 and 1), or M-value to beta. */
export function toReturnedUnit(v, storedBeta, returnsBeta) {
	if (storedBeta == returnsBeta) return v
	if (!storedBeta) return 1 / (1 + 2 ** -v)
	const clamped = Math.min(Math.max(v, 1e-6), 1 - 1e-6)
	return Math.log2(clamped / (1 - clamped))
}

function makeElementMethylationGetter(q, nominated, ds) {
	/* The unit the getter returns is the one q.unit advertises: the nominated entry's, unless the
	dataset sets its own. M-values unless it says beta. */
	const returnsBeta = /beta/i.test(q.unit || '')

	return async param => {
		const term2sample2value = new Map()
		const byTermId = {}
		const bySampleId = Object.create(null)
		const tws = param.terms.filter(tw => tw.term.type == TermTypes.DNA_METHYLATION)
		if (!tws.length) return { term2sample2value, byTermId, bySampleId }

		const limitSamples = await mayLimitSamples(param, null, ds)
		if (limitSamples?.size == 0) return { term2sample2value, byTermId, bySampleId }
		for (const tw of tws) {
			const entry = resolveElementEntryForTerm(q, tw.term, nominated)
			const queryNames = entry.allSampleNames || []
			if (!queryNames.length) continue

			/* A region on a chromosome that has a CpG shard is read from the CpGs themselves. The
			element average is what a promoter or cCRE term wants, but a region a scan called is not
			an element: a DMR overlapping no cCRE would have no value at all, and one overlapping half
			of a cCRE would get that element's whole-span average. The shard gives the region's own
			CpGs, averaged per sample, on the unit the entry advertises. */
			if (readsCpgShard(q, tw.term)) {
				const shardNames = queryNames.filter(n => !q.regionSampleSet || q.regionSampleSet.has(n))
				if (!shardNames.length) continue
				const input = {
					h: q.cpgByChr.replace('{chr}', tw.term.chr),
					s: shardNames.join(','),
					q: `${tw.term.chr}:${tw.term.start}-${tw.term.stop}`
				}
				let sites
				try {
					sites = JSON.parse(await run_python('query_beta_values.py', JSON.stringify(input)))
				} catch (e) {
					// the script throws for a span holding no CpG; that is "no data", not a failure
					if (/No DNA methylation data|not within the genomic bounds/.test(String(e))) continue
					throw e
				}
				if (!Array.isArray(sites)) throw new Error('CpG methylation query returned unexpected format')
				const s2v = Object.create(null)
				for (const [i, sname] of shardNames.entries()) {
					const sid = ds.cohort.termdb.q.sampleName2id(sname)
					if (sid === undefined || sid === null) continue
					if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sid))) continue
					let sum = 0,
						n = 0
					for (const site of sites) {
						const v = site[i]
						if (!Number.isFinite(v)) continue
						sum += v
						n++
					}
					if (!n) continue
					// a CpG shard always stores betas
					s2v[sid] = toReturnedUnit(sum / n, true, returnsBeta)
				}
				await addMappedValues(tw, s2v)
				continue
			}
			/* Located by coordinates, which every dnaMethylation term carries. The query script
			also accepts element IDs, but no term type holds one today, so there is nothing to
			pass -- wire that up if a term ever gains an element identifier. */
			const input = { h: entry.file, s: queryNames.join(','), q: `${tw.term.chr}:${tw.term.start}-${tw.term.stop}` }
			if (entry.element_class) input.c = entry.element_class
			const out = JSON.parse(await run_python('query_element_values.py', JSON.stringify(input)))
			if (!Array.isArray(out?.values)) throw new Error('element methylation query returned unexpected format')
			if (!out.values.length) continue // term matched no element in this matrix; other terms may still resolve
			const values = testedElementValues(tw.term, out)

			const s2v = Object.create(null)
			for (const [i, sname] of queryNames.entries()) {
				const sid = ds.cohort.termdb.q.sampleName2id(sname)
				if (sid === undefined || sid === null) continue
				if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sid))) continue
				// Average over the matched elements, skipping nulls so one uncovered element
				// does not void a sample that the others do cover.
				let sum = 0,
					n = 0
				for (const row of values) {
					const v = row[i]
					if (!Number.isFinite(v)) continue
					sum += v
					n++
				}
				if (!n) continue
				/* An element matrix stores what its entry's unit says. That is usually the returned
				unit, so there is nothing to convert. A term naming its own element type may read an
				entry with another unit, and a dataset may set a q.unit other than the nominated
				entry's; such a value is converted like a CpG shard value is, so that every value of
				the getter is on the unit that q.unit advertises. */
				s2v[sid] = toReturnedUnit(sum / n, /beta/i.test(entry.unit || ''), returnsBeta)
			}
			await addMappedValues(tw, s2v)
		}

		async function addMappedValues(tw, s2v) {
			const mappedValues = await mayMapNonDictionaryData(tw, { ...param, ds }, s2v)
			const filteredValues = Object.create(null)
			for (const [sid, value] of Object.entries(mappedValues)) {
				const sampleId = normalizeSampleId(sid)
				if (limitSamples && !limitSamples.has(sampleId)) continue
				filteredValues[sid] = value
				const ref = id2sampleRef(sid, ds)
				if (ref) bySampleId[sid] = ref
			}
			if (Object.keys(filteredValues).length) term2sample2value.set(tw.$id, filteredValues)
		}
		// no methylation term, or no sample left by the filter: the expected structure with no data
		if (!Object.keys(bySampleId).length) return { term2sample2value, byTermId, bySampleId }
		if (term2sample2value.size == 0) throw 'No data available for the input'
		return { term2sample2value, byTermId, bySampleId }
	}
}

export async function validate_query_metaboliteIntensity(ds, genome) {
	const q = ds.queries.metaboliteIntensity
	if (!q) return
	// Map, not a plain object: keyed by metabolite name from client/dataset content, with no
	// reserved-name concerns -- a Map key is never coerced through the object property system,
	// unlike a plain object where a name of '__proto__' could resolve to Object.prototype.
	q.metaboliteIntensity2bins = new Map()
	await validateMetaboliteIntensityNative(q, ds, genome)
}

async function validateMetaboliteIntensityNative(q, ds, genome) {
	await setFile(q, 'metaboliteIntensity')
	if (!q.samples) q.samples = []
	await utils.validate_txtfile(q.file)
	q.samples = []

	{
		// is a metabolite-by-sample matrix file
		const line = await utils.get_header_txt(q.file)
		const l = line.split('\t')
		for (let i = 1; i < l.length; i++) {
			const id = ds.cohort.termdb.q.sampleName2id(l[i])
			if (id == undefined) throw 'queries.metaboliteIntensity: unknown sample from header: ' + l[i]
			q.samples.push(id)
		}
	}

	q.find = async metabolites => {
		// if !q.metabolites, read all metabolites from file
		if (!q._metabolites) {
			const metabolites = []
			await utils.get_lines_txtfile({
				args: [q.file],
				callback: line => {
					const l = line.split('\t')
					if (l[0].startsWith('#Metabolites')) return
					metabolites.push(l[0])
				}
			})
			q._metabolites = metabolites
		}

		const matches = []
		for (const m of metabolites) {
			if (!m) continue
			for (const metabolite of q._metabolites) {
				if (metabolite.toLowerCase().includes(m.toLowerCase())) {
					matches.push(metabolite)
				}
			}
		}
		return matches
	}

	q.get = async param => {
		const bySampleId = Object.create(null)
		const samples = q.samples || []

		const term2sample2value = new Map() // k: metabolite name, v: { sampleId : value }
		const byTermId = {}
		const limitSamples = await mayLimitSamples(param, null, ds)
		for (const tw of param.terms) {
			if (!tw) continue

			const s2v = Object.create(null)
			const metabolite = tw.term.name
			await utils.get_lines_txtfile({
				args: [q.file],
				callback: line => {
					const l = line.split('\t')
					if (l[0].toLowerCase() != metabolite.toLowerCase()) return
					for (let i = 1; i < l.length; i++) {
						const sampleId = samples[i - 1]
						if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sampleId))) continue
						if (!l[i]) continue // blank string
						const v = Number(l[i])
						if (Number.isNaN(v)) throw 'exp value not number'
						s2v[sampleId] = v
					}
				}
			})
			const mappedValues = await mayMapNonDictionaryData(tw, { ...param, ds }, s2v)
			const filteredValues = Object.create(null)
			for (const [sid, value] of Object.entries(mappedValues)) {
				const sampleId = normalizeSampleId(sid)
				if (limitSamples && !limitSamples.has(sampleId)) continue
				filteredValues[sid] = value
				const ref = id2sampleRef(sid, ds)
				if (ref) bySampleId[sid] = ref
			}
			if (Object.keys(filteredValues).length) term2sample2value.set(tw.$id, filteredValues)
		}
		return { term2sample2value, byTermId, bySampleId }
	}
}

async function validate_query_singleSampleGenomeQuantification(ds, genome) {
	const q = ds.queries.singleSampleGenomeQuantification
	if (!q) return
	for (const key in q) {
		// each key is one data type
		if (!Number.isFinite(q[key].min)) throw 'min not a number'
		if (!Number.isFinite(q[key].max)) throw 'max not a number'
		if (q[key].min >= q[key].max) throw 'min>=max'
		if (q[key].folder) {
			// using a folder to store text files for individual samples
			// file names are integer sample id
			q[key].get = async (sampleName, devicePixelRatio) => {
				/* as mds3 client may not be using integer sample id for now,
				the argument is string id and has to be mapped to integer id
				*/
				let fileName = sampleName
				if (ds.cohort?.termdb?.q?.sampleName2id) {
					// has name-to-id converter
					fileName = ds.cohort.termdb.q.sampleName2id(sampleName)
					if (fileName == undefined) {
						// unable to convert string id to integer
						return []
					}
				}

				// TODO use string sample name but not id
				const file = path.join(serverconfig.tpmasterdir, q[key].folder, fileName.toString())

				try {
					await fs.promises.stat(file)
				} catch (e) {
					if (e.code == 'EACCES') throw 'cannot read file, permission denied'
					if (e.code == 'ENOENT') throw 'no data for this sample'
					throw 'failed to load data'
				}

				const result = await plotSampleGenomeQuantification(file, genome, q[key], devicePixelRatio)
				return result
			}
		} else {
			throw 'unknown query method for singleSampleGenomeQuantification'
		}
	}
}

export function plotSampleGenomeQuantification(file, genome, control, devicePixelRatio = 1) {
	devicePixelRatio = Number(devicePixelRatio)
	if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0 || devicePixelRatio > maxPixelRatio)
		throw 'devicePixelRatio out of bound'
	const axisHeight = 200,
		ypad = 20,
		xpad = 20,
		plotWidth = 800,
		axisWidth = 10

	let bpTotal = 0
	for (const chr in genome.majorchr) {
		bpTotal += genome.majorchr[chr]
	}
	const wgScale = plotWidth / bpTotal // whole-genome scale
	const chrScale = {} // k: chr, v: scale getter
	let bpCum = 0
	const chrLst = [] // to return to client, for converting image xoffset to {chr,pos}

	for (const chr in genome.majorchr) {
		const chrLen = genome.majorchr[chr]
		chrScale[chr] = scaleLinear()
			.domain([0, chrLen])
			.range([wgScale * bpCum, wgScale * (bpCum + chrLen)])
		bpCum += chrLen
		chrLst.push({
			chr,
			chrLen,
			xStart: wgScale * (bpCum - chrLen),
			xStop: wgScale * bpCum
		})
	}

	const yScale = scaleLinear().domain([control.min, control.max]).range([axisHeight, 0])

	const canvasWidth = xpad * 2 + axisWidth + plotWidth
	const canvasHeight = ypad * 2 + axisHeight
	const { canvas, ctx } = makeCanvas(canvasWidth, canvasHeight, devicePixelRatio)

	plotTick(control.max)
	plotTick(0)
	plotTick(control.min)

	const rl = readline.createInterface({ input: fs.createReadStream(file) })

	return new Promise((resolve, reject) => {
		rl.on('line', line => {
			const tmp = line.split('\t')
			const chr = tmp[0]
			if (!chr) return
			if (!chrScale[chr]) return // first line may be header
			const pos = Number(tmp[1])
			if (!Number.isInteger(pos)) return
			const value = Number(tmp[2])
			if (!Number.isFinite(value)) return
			if (value < control.min || value > control.max) return

			ctx.fillStyle = value > 0 ? control.positiveColor : control.negativeColor

			const x = chrScale[chr](pos)
			const y = ypad + yScale(value)
			ctx.fillRect(xpad + axisWidth + x, y, 1, 1)
		})
		rl.on('close', () => {
			addLines()
			canvasToURL(canvas)
				.then(src =>
					resolve({
						src,
						canvasWidth,
						canvasHeight,
						xoff: xpad + axisWidth,
						// top and height of the plot area, excluding the chromosome labels below it
						yoff: ypad,
						plotHeight: axisHeight,
						chrLst
					})
				)
				.catch(reject)
		})
	})

	function plotTick(v) {
		ctx.fillStyle = 'black'
		ctx.font = '12px Arial'
		ctx.textAlign = 'right'
		const y = ypad + yScale(v)
		ctx.fillText(v, xpad + axisWidth - 6, y + 5)
		ctx.strokeStyle = 'black'
		ctx.beginPath()
		ctx.moveTo(xpad + axisWidth - 4, y)
		ctx.lineTo(xpad + axisWidth, y)
		ctx.stroke()
		ctx.closePath()
	}
	function addLines() {
		ctx.strokeStyle = 'black'
		ctx.beginPath()
		{
			// horizontal line at y=0
			const y = ypad + axisHeight - yScale(0)
			ctx.moveTo(xpad + axisWidth, y)
			ctx.lineTo(xpad + axisWidth + plotWidth, y)
			ctx.stroke()
		}

		// vertical lines delineating chrs
		let first = true
		ctx.fillStyle = 'black'
		ctx.font = '12px Arial'
		ctx.textAlign = 'center'
		for (const chr in chrScale) {
			// plot name
			ctx.fillText(
				chr.replace('chr', ''),
				xpad + axisWidth + chrScale[chr](genome.majorchr[chr] / 2),
				ypad + axisHeight + 14
			)

			if (first) {
				first = false
				continue // do not plot separator line for chr1
			}

			const x = Math.floor(xpad + axisWidth + chrScale[chr](0)) + 0.5 // crisp line
			ctx.moveTo(x, ypad)
			ctx.lineTo(x, ypad + axisHeight)
			ctx.stroke()
		}
		ctx.closePath()
	}
}

async function validate_query_trackLst(ds, genome) {
	const q = ds.queries.trackLst
	if (!q) return
	q.facets = [] // one or more facet tables
	try {
		await setFile(q, 'trackLst', 'jsonFile')
		const json = JSON.parse(fs.readFileSync(q.jsonFile, { encoding: 'utf8' }))
		if (Array.isArray(json)) {
			for (const i of json) {
				if (i.isfacet) {
					q.facets.push(i)
				} else {
					throw 'unknown element of trackLst json[]'
				}
			}
		} else {
			throw 'unknown structure of json trackLst file'
		}
		// the client requests the track files by path
		addDsTrackFiles(ds, q.facets, serverconfig.tpmasterdir)
	} catch (e) {
		throw 'trackLst error: ' + e
	}
	delete q.jsonFile
}

async function validate_query_singleSampleGbtk(ds, genome) {
	const q = ds.queries.singleSampleGbtk
	if (!q) return
	for (const key in q) {
		// each key is one data type
		if (!Number.isFinite(q[key].min)) throw 'min not a number'
		if (!Number.isFinite(q[key].max)) throw 'max not a number'
		if (q[key].min >= q[key].max) throw 'min>=max'
		if (q[key].folder) {
			// using a folder to store text files for individual samples
			// file names are integer sample id
			q[key].get = async sampleName => {
				// (quick fix) callback returns bedgraph file path for this sample

				/* as mds3 client may not be using integer sample id for now,
				the argument is string id and has to be mapped to integer id
				*/
				let fileName = sampleName
				if (ds.cohort?.termdb?.q?.sampleName2id) {
					// has name-to-id converter
					fileName = ds.cohort.termdb.q.sampleName2id(sampleName)
					if (fileName == undefined) {
						// unable to convert string id to integer
						return {}
					}
				}
				const bedgraphfile = path.join(q[key].folder, fileName + '.gz')
				try {
					await fs.promises.stat(path.join(serverconfig.tpmasterdir, bedgraphfile))
					return { path: bedgraphfile }
				} catch (e) {
					return {}
				}
			}
		} else {
			throw 'unknown query method for singleSampleGbtk'
		}
	}
}

/*
getter input:
.rglst=[ { chr, start, stop} ]
.tid2value, same as in bcf

getter returns:
list of svfusion events,
events are partially grouped
represented as { dt, chr, pos, strand, pairlstIdx, mname, samples:[] }
object attributes (except samples) are differentiators, enough to identify events on a gene
*/
async function svfusionByRangeGetter_file(ds, genome) {
	const q = ds.queries.svfusion.byrange
	if (q.file) {
		await utils.validate_tabixfile(q.file)
	} else if (q.url) {
		q.dir = await utils.cache_index(q.url, q.indexURL)
	} else {
		throw 'file and url both missing on svfusion.byrange{}'
	}
	q.nochr = await utils.tabix_is_nochr(q.file || q.url, null, genome)

	{
		const lines = await utils.get_header_tabix(q.file)
		if (!lines[0]) throw 'header line missing from ' + q.file
		const l = lines[0].split(' ')
		if (l[0] != '#sample') throw 'header line not starting with #sample: ' + q.file
		q.samples = l.slice(1).map(i => {
			return { name: i }
		})
		q.samples = validateSampleHeader(ds, q.samples, 'svfusion.byrange')
	}

	// same parameter as snvindel.byrange.get()
	return async param => {
		if (param.hiddenmclass?.has(dtsv) && param.hiddenmclass.has(dtfusionrna)) {
			// both sv & fusion are skipped (even if ds has only 1 type)
			return []
		}
		utils.validateRglst(param, genome)

		const formatFilter = getFormatFilter(param)

		const limitSamples = await mayLimitSamples(param, q.samples, ds)
		if (limitSamples?.size == 0) {
			// got 0 sample after filtering, return blank array for no data
			return []
		}

		const key2variants = new Map()
		/*
		key: key fields joined into a string
		value: list of events described by the key
		key fields include:
		- dt sv/fusion
		- chr of current breakpoint
		- pos of current breakpoint
		- strand of current breakpoint
		- array index in pairlst[]
		- partner gene name(s)
		*/

		for (const r of param.rglst) {
			await utils.readTabixLines({
				file: q.file || q.url,
				regions: [{ chr: q.nochr ? r.chr.replace('chr', '') : r.chr, start: r.start, stop: r.stop }],
				dir: q.dir,
				callback: line => {
					const l = line.split('\t')
					const pos = Number(l[1])
					let j
					try {
						j = JSON.parse(l[3])
					} catch (e) {
						//console.log('svfusion json err')
						return
					}
					if (j.dt != dtfusionrna && j.dt != dtsv) {
						// not fusion or sv
						//console.log('svfusion invalid dt')
						return
					}

					j.class = j.dt == dtsv ? mclasssv : mclassfusionrna

					if (param.hiddenmclass?.has(j.class)) return

					if (j.sample) {
						j.sample = ds.cohort.termdb.q.sampleName2id(j.sample)
						if (limitSamples) {
							// to filter sample
							if (!limitSamples.has(j.sample)) return
						}
					}

					// collect key fields
					let pairlstIdx, mname, strand
					// later may add pairlstLength to support fusion events with more than 2 genes

					// collect initial pairlst to add to key2variants{}, for showing svgraph
					let pairlst

					/* two types of possible file formats
					1. {chrA, posA, chrB, posB, strandA, strandB}
						legacy format used for mds, hardcoded for 2-gene events
					2. {pairlst:[ {a,b}, {a,b}, ... ]}
						new format that can support events with more than 2 genes
						pairlst.length=1 for 2-gene event
						pairlst.length=2 for 3-gene event, where lst[0].b and lst[1].a are on the same gene
					*/
					if (j.chrA) {
						// chrA given, current chr:pos is on 3'
						pairlstIdx = 1 // as using C-term of this gene
						mname = j.geneA || j.chrA
						strand = j.strandA
						//
						pairlst = [
							{
								a: { chr: j.chrA, pos: j.posA, strand: j.strandA, name: j.geneA },
								b: { chr: r.chr, pos, strand: j.strandB, name: j.geneB }
							}
						]
					} else if (j.chrB) {
						// chrB given, current chr:pos is on 5'
						pairlstIdx = 0 // as using N-term of this gene
						mname = j.geneB || j.chrB
						strand = j.strandB
						//
						pairlst = [
							{
								a: { chr: r.chr, pos, strand: j.strandA, name: j.geneA },
								b: { chr: j.chrB, pos: j.posB, strand: j.strandB, name: j.geneB }
							}
						]
					} else if (j.pairlst) {
						// todo: support pairlst=[{chr,pos}, {chr,pos}, ...]
						pairlst = j.pairlst
						const idx = j.pairlst.findIndex(i => i.chr == chr && i.pos == pos)
						if (idx == -1) throw 'current point missing from pairlst'
						pairlstIdx = idx
						// todo mname as joining names of rest of pairlst points
					} else {
						throw 'missing chrA and chrB'
					}

					// encode mname in case it has comma and will break v2s code when splitting by comma
					const ssm_id = [j.dt, r.chr, pos, strand, pairlstIdx, encodeURIComponent(mname)].join(ssmIdFieldsSeparator)

					/* optional image file prefix of this event, see svfusion.eventImages{}. as ssm_id omits the partner
					breakpoint, rows of one ssm_id can break at different partner positions and carry different prefixes;
					the sample keeps its own, so that mayUpdatePairlst() in mds3.load.js can assign them per partner breakpoint */
					const eventImage = ds.queries.svfusion.eventImages ? j.mattr?.eventImage : undefined

					let sampleObj // optional sample of this event; if valid, will be inserted into m.samples[]
					if (j.sample) {
						// has sample, prepare the sample obj
						// if the sample is skipped by format, then the event will be skipped

						// for ds with sampleidmap, j.sample value should be integer
						// XXX not guarding against file uses non-integer sample values in such case

						sampleObj = {
							sample_id: j.sample,
							/* ssm_id of a fusion can only identify one breakend. 
							position of the other breakend is missing from ssm_id
							must attach pairlst at a sample so it's available to downstream
							_pairlst is not required for skewer summary view, but required for sample table view
							where sample._pairlst must be used instead of m.pairlst for displaying actual breakpoints in each sample

							known issue!
							on clicking a fusion disk that covers multiple fusion m objects,
							it still displays a single breakpoint for each m object, dispite samples from a m can have different breakpoints
							this is due to practical design issue that sample-level breakpoint info is not known at the aggregated skewer view
							*/
							_pairlst: pairlst
						}
						if (eventImage) sampleObj.eventImage = eventImage

						if (j.mattr) {
							// mattr{} has sample-level attributes on this sv event, equivalent to FORMAT
							if (formatFilter) {
								// will do the same filtering as snvindel
								for (const formatKey in formatFilter) {
									const formatValue = formatKey in j.mattr ? j.mattr[formatKey] : unannotatedKey
									if (formatFilter[formatKey].has(formatValue)) {
										// sample is dropped by format filter
										return
									}
								}
							}
							if (param.addFormatValues) {
								// only attach format values when required
								sampleObj.formatK2v = j.mattr
							}
						}
					}
					if (!key2variants.has(ssm_id)) {
						const j0 = {
							ssm_id,
							dt: j.dt,
							class: j.class,
							chr: r.chr,
							pos,
							strand,
							pairlstIdx,
							mname,
							pairlst, // if this key corresponds multiple events, add initial pairlst to allow showing svgraph without additional query to get other breakpoints
							samples: []
						}
						key2variants.set(ssm_id, j0)
					}
					const m = key2variants.get(ssm_id)
					// from the first row that has it, as the first row of the event may lack it
					if (eventImage && !m.eventImage) m.eventImage = eventImage
					if (sampleObj) m.samples.push(sampleObj)
				}
			})
		}
		return [...key2variants.values()]
	}
}

// this getter processes svfusion file with data that are lacking breakpoint positions, and will return events without coordinates
// exported for testing
export async function svfusionByNameGetter_file(ds, genome) {
	const q = ds.queries.svfusion.byname
	return async param => {
		if (param.hiddenmclass?.has(dtsv) && param.hiddenmclass.has(dtfusionrna)) {
			// both sv & fusion are skipped (even if ds has only 1 type)
			return []
		}
		utils.validateRglst(param, genome)

		const formatFilter = getFormatFilter(param)

		const limitSamples = await mayLimitSamples(param, q.samples, ds)
		if (limitSamples?.size == 0) {
			// got 0 sample after filtering, return blank array for no data
			return []
		}

		const key2variants = new Map()
		/*
		key: key fields joined into a string
		value: list of events described by the key
		key fields include:
		- dt sv/fusion
		- chr of current breakpoint
		- pos of current breakpoint
		- strand of current breakpoint
		- array index in pairlst[]
		- partner gene name(s)
		*/

		const headerLine = await utils.get_header_txt(q.file)
		const header = headerLine.toLowerCase().split('\t')
		if (header.length <= 1) return 'invalid file header for fusions'

		await utils.get_lines_txtfile({
			args: [q.file],
			callback: line => {
				const l = line.split('\t')
				const m = {}
				for (let i = 0; i < header.length; i++) {
					m[header[i]] = l[i]
				}

				for (const r of param.rglst) {
					if (!r) continue
					let rName = r.name
					if (m['gene_a'].toLowerCase() != rName.toLowerCase() && m['gene_b'].toLowerCase() != rName.toLowerCase())
						continue

					/* breakpoint on the queried gene, same conversion as the pairlst points below
					so that a blank or missing position is undefined here too, rather than the 0
					or NaN of Number(). such an event has no coordinate and must not be charted
					or matched by a breakpoint range (see svfusion.breakpoint.ts) */
					const pos =
						m['gene_a'].toLowerCase() == rName.toLowerCase()
							? toBreakpointPos(m['position_a'])
							: m['gene_b'].toLowerCase() == rName.toLowerCase()
							? toBreakpointPos(m['position_b'])
							: undefined

					const eventType = m['event_type']
					const dt = eventType == 'fusion' ? dtfusionrna : eventType == 'sv' ? dtsv : undefined
					if (!dt) throw `unsupported event type: ${eventType}`
					const j = { dt, class: dt == dtsv ? mclasssv : mclassfusionrna, mattr: { origin: m['origin'] } }

					// FIXME file should use sample name but not integer id
					j.sample = ds.cohort.termdb.q.sampleName2id(m['sample_name'])

					if (param.hiddenmclass?.has(j.class)) return

					if (j.sample && limitSamples) {
						// to filter sample
						if (!limitSamples.has(j.sample)) return
					}

					// collect key fields
					let pairlstIdx, mname, strand
					// later may add pairlstLength to support fusion events with more than 2 genes

					// collect initial pairlst to add to key2variants{}, for showing svgraph
					let pairlst

					/* two types of possible file formats
					1. {chrA, posA, chrB, posB, strandA, strandB}
						legacy format used for mds, hardcoded for 2-gene events
					2. {pairlst:[ {a,b}, {a,b}, ... ]}
						new format that can support events with more than 2 genes
						pairlst.length=1 for 2-gene event
						pairlst.length=2 for 3-gene event, where lst[0].b and lst[1].a are on the same gene
					*/
					if (m['gene_a'].toLowerCase() == rName.toLowerCase()) {
						pairlstIdx = 0
						mname = m['gene_b'] || m['chr_b']
						strand = m['strand_b']
						//
						pairlst = [
							{
								a: {
									chr: m['chr_a'],
									pos: toBreakpointPos(m['position_a']),
									strand: m['strand_a'],
									name: m['gene_a']
								},
								b: { chr: m['chr_b'], pos: toBreakpointPos(m['position_b']), strand, name: m['gene_b'] }
							}
						]
					} else if (m['gene_b'].toLowerCase() == rName.toLowerCase()) {
						pairlstIdx = 1
						mname = m['gene_a'] || m['chr_a']
						strand = m['strand_a']
						pairlst = [
							{
								a: { chr: m['chr_a'], pos: toBreakpointPos(m['position_a']), strand, name: m['gene_a'] },
								b: {
									chr: m['chr_b'],
									pos: toBreakpointPos(m['position_b']),
									strand: m['strand_b'],
									name: m['gene_b']
								}
							}
						]
					} else if (j.pairlst) {
						// todo: support pairlst=[{chr,pos}, {chr,pos}, ...]
						pairlst = j.pairlst
						const idx = j.pairlst.findIndex(i => i.chr == chr && i.pos == pos)
						if (idx == -1) throw 'current point missing from pairlst'
						pairlstIdx = idx
						// todo mname as joining names of rest of pairlst points
					} else {
						throw 'missing geneA and geneB'
					}

					// encode mname in case it has comma and will break v2s code when splitting by comma
					const ssm_id = [j.dt, r.chr, pos, strand, pairlstIdx, encodeURIComponent(mname)].join(ssmIdFieldsSeparator)

					let sampleObj // optional sample of this event; if valid, will be inserted into m.samples[]
					if (j.sample) {
						// has sample, prepare the sample obj
						// if the sample is skipped by format, then the event will be skipped

						// for ds with sampleidmap, j.sample value should be integer
						// XXX not guarding against file uses non-integer sample values in such case

						sampleObj = {
							sample_id: j.sample,
							/* breakpoints of this sample; must be kept per sample as the
							event-level pairlst only holds those of the first sample of the
							aggregation key (see the byrange getter) */
							_pairlst: pairlst
						}
						if (j.mattr) {
							// mattr{} has sample-level attributes on this sv event, equivalent to FORMAT
							if (formatFilter) {
								// will do the same filtering as snvindel
								for (const formatKey in formatFilter) {
									const formatValue = formatKey in j.mattr ? j.mattr[formatKey] : unannotatedKey
									if (formatFilter[formatKey].has(formatValue)) {
										// sample is dropped by format filter
										return
									}
								}
							}
							if (param.addFormatValues) {
								// only attach format values when required
								sampleObj.formatK2v = j.mattr
							}
						}
					}
					if (!key2variants.has(ssm_id)) {
						key2variants.set(ssm_id, {
							ssm_id,
							dt: j.dt,
							class: j.class,
							chr: r.chr,
							pos,
							strand,
							pairlstIdx,
							mname,
							pairlst, // if this key corresponds multiple events, add initial pairlst to allow showing svgraph without additional query to get other breakpoints
							samples: []
						})
					}
					if (sampleObj) key2variants.get(ssm_id).samples.push(sampleObj)
				}
			}
		})
		return [...key2variants.values()]
	}
}

// exported for the unit test that drives ds.mayGetGeneVariantData() against a stub getter
export function mayAdd_mayGetGeneVariantData(ds, genome) {
	if (!ds.queries.snvindel && !ds.queries.svfusion && !ds.queries.geneCnv && !ds.queries.cnv && !ds.queries.itd) {
		// no eligible data types
		return
	}
	if (ds.mayGetGeneVariantDataParam && typeof ds.mayGetGeneVariantDataParam != 'object')
		throw 'mayGetGeneVariantDataParam{} is not object'

	/*
	input:
	tw{}
		a termwrapper on a geneVariant term
		isoform and coord are optional; if missing is derived from gene symbol on the fly
	q{}
		.sampleMapping / .sampleTypes
			target types/direction; tw.term.sampleTypes selects source types.
			Getters defer sample filtering so source annotations can be grouped, mapped,
			and filtered here.
		.filter
			pp filter obj
		.filter0
			json obj, the read-only gdc cohort filter supplied to gdc api
		.addReadDepth
			optional. set by a caller that will apply its own dt-term filter carrying a maf filter to the
			returned values (get_dtTerm() in termdb.filter.js), so that the allele counts mayFilterByMaf()
			reads are fetched. a maf filter inside tw's own groupset is detected here and needs no flag
	alerts[]
		optional. a message is added for data of a tw.q.forTrack term that is incomplete, e.g. on
		reaching the max number of cnv

	output: Map keyed by tw.$id, containing an object keyed by sample ID with
		{ key, values } or { key, value, values } for a groupset.
		Each entry in values describes a variant or assay status.

	this function is diverging from mds3.load, each becoming specialized
	1. it returns sample level data points {class/mname/sample/origin}
	   but the other returns aggregation, with format fields nested inside sample obj
	   {class/mname/samples[ {sample/formatK2v{origin}} ]}
	2. this query hardcodes to load geneCnv for showing in gdc matrix, the other does not need it (gdc tk)
	*/
	ds.mayGetGeneVariantData = async (tw, q, alerts = []) => {
		// validate tw
		if (typeof tw.term != 'object') throw 'tw.term{} is not object'
		if (tw.term.type != 'geneVariant') throw 'tw.term.type is not geneVariant'
		if (tw.q.type == 'predefined-groupset' || tw.q.type == 'custom-groupset') {
			if (tw.q.type == 'predefined-groupset' && !Number.isInteger(tw.q.predefined_groupset_idx))
				throw 'predefined_groupset_idx is not an integer value'
			if (tw.q.type == 'custom-groupset' && !tw.q.customset) throw 'invalid customset'
		}

		// NOTE: the following has some code duplication with
		// mds3.load.js query_snvindel() etc
		// primary concern is tw.term may be missing coord/isoform
		// to perform essential query

		const sample2mlst = new Map() // collect genomic query results indexed by sample; key: sample id, value: array

		// the values are for a track to draw, see TrackQ in shared/types/src/terms/geneVariant.ts
		const forTrack = tw.q.type == 'values' && !!tw.q.forTrack
		const formatFilter = forTrack && tw.q.formatFilter ? parseFormatFilter(tw.q.formatFilter, ds) : undefined
		// a filter is of the target samples, so it can only limit the cnv being read when these are the source samples
		const cnvOpts = forTrack
			? { alerts, formatFilter, skipSampleFiltering: !!getAnnotationSampleMapping({ ...q, ds }, tw) }
			: { skipSampleFiltering: true }

		// collect dts to query
		const dts = getDtsToQuery(tw, ds)
		// kinds of term.genes[] entry, gene or region, that each query of those dts takes
		const gvQueryMethods = getGvQueryMethods(ds.queries, forTrack)

		// retrieve mutation data for each gene
		// query genes concurrently to speed up geneset query
		// limit to 50 genes at a time (otherwise gdc query can fail)
		if (!tw.term.genes?.length) {
			const { gene, type } = tw.term
			if (gene && type == 'geneVariant') tw.term.genes = [{ id: gene, gene, type, kind: 'gene', name: gene }]
			else throw 'tw.term.genes[] is empty'
		}
		const maxNumGenes = ds.cohort.termdb.maxGeneVariantGeneSetSize || 200
		if (tw.term.genes.length > maxNumGenes) throw `gene set size exceeds ${maxNumGenes} genes`
		const termdbmclass = q.ds?.cohort?.termdb?.mclass // custom mclass labels from dataset
		// a maf filter reads per-sample allele counts off each mutation (mayFilterByMaf). a getter that
		// must fetch them separately (gdc) only does so on this flag, as they inflate its payload. the
		// filter is either in tw's groupset, or applied afterwards by a caller that says so via q
		const addReadDepth = !!q.addReadDepth || groupsetUsesMafFilter(tw)
		const chunkSize = 50
		for (let i = 0; i < tw.term.genes.length; i += chunkSize) {
			const genes = tw.term.genes.slice(i, i + chunkSize)
			await Promise.all(genes.map(gene => getGeneMlst(gene)))
		}
		async function getGeneMlst(gene) {
			if (!gene.gene && !(gene.chr && Number.isInteger(gene.start) && Number.isInteger(gene.stop)))
				throw 'no gene or position specified'
			/* a region has no gene symbol, so a dt whose query takes no region is skipped for it.
			Queried, it would find no data, and mayAddDataAvailability() would then mark every
			sample assayed for the dt as wildtype. See getGvQueryMethods(). A region that none of
			the dts can be queried by says so, rather than returning nothing */
			const geneDts = gene.gene ? dts : dts.filter(dt => gvQueryMethods[getDtQueryKey(dt)]?.includes('coord'))
			if (dts.length && !geneDts.length) throw `${dts.map(dt => dt2label[dt]).join(', ')} cannot be queried by a region`
			const mlst = []
			if (ds.queries.snvindel && geneDts.includes(dtsnvindel)) {
				const snvIndelMlst = await getSnvindelByTerm(ds, gene, genome, q, { addReadDepth, formatFilter })
				mlst.push(...snvIndelMlst)
			}
			if (ds.queries.svfusion && (geneDts.includes(dtfusionrna) || geneDts.includes(dtsv))) {
				// important to query getSvfusionByTerm() once and not multiple times
				// for each svfusion dt, otherwise mutations will get duplicated for samples
				const svFusionMlst = await getSvfusionByTerm(ds, gene, genome, q, { formatFilter })
				mlst.push(...svFusionMlst)
			}
			if ((ds.queries.geneCnv || ds.queries.cnv) && geneDts.includes(dtcnv)) {
				/******************
					 tricky!!
				*******************
				gdc has both geneCnv and cnv
				hardcodes that mayGetGeneVariantData() only calls geneCnv but not cnv
				for gdc, mayGetGeneVariantData() is used for oncomatrix/summary, which should only use gene-level cnv,
				thus this hardcoded logic suits the need
				for now only gdc has both geneCnv and cnv, thus this is not an issue for non-gdc ds

				even later we may have another ds with both, may not make sense to load both here
				*/
				const cnvMlst = ds.queries.geneCnv
					? await getGenecnvByTerm(ds, gene, genome, q)
					: await getCnvByTw(ds, { term: gene, q: tw.q }, genome, q, cnvOpts)
				mlst.push(...cnvMlst)
			}
			if (ds.queries.itd && geneDts.includes(dtitd)) {
				const itdMlst = await getItdByTerm(ds, gene, genome, q)
				mlst.push(...itdMlst)
			}
			//////////////////////////////////////
			// MUST NOT QUIT when mlst.length==0!
			//////////////////////////////////////
			// if ds has assayAvailability, on empty mlst, it should proceed to add wt status to all assayed samples

			for (const m of mlst) {
				/*
				m={
					dt
					class
					mname
					samples:[
						{
						sample_id: int or string
						...
						},
					]
				}

				for official datasets using a sqlite db that contains integer2string sample mapping, "sample_id" is integer id 
				for gdc dataset not using a sqlite db, no sample integer id is kept on server. "sample_id" is string id
				*/

				if (!Array.isArray(m.samples)) continue

				for (const s of m.samples) {
					if (s.sample_id === null || s.sample_id === undefined) continue
					// create new m2{} for each mutation in each sample
					const m2 = {
						isoform: m.isoform,
						dt: m.dt,
						chr: gene.chr,
						class: m.class,
						mname: m.mname,
						label: termdbmclass?.[m.class]?.label || mclass[m.class].label
					}
					/* which entry of term.genes[] this value came from. .gene is a symbol and
					is absent for a queried region, which has none; .region carries the query
					either way. See getGvQueryRegion() in shared/utils/src/terms.ts */
					if (gene.gene) m2.gene = gene.gene
					else if (m.gene) {
						/* a region names no gene, so the gene that the variant is annotated to, e.g.
						by the csq that vcfcopymclass() picks, is the one to show for it. Kept apart
						from .gene, which names the query entry. Not added for a gene entry, where it
						would mostly repeat .gene in every value of a request */
						m2.annotatedGene = m.gene
					}
					const queryRegion = getGvQueryRegion(gene)
					if (queryRegion) m2.region = queryRegion
					if (m.start) m2.start = m.start
					if (m.stop) m2.stop = m.stop
					if (m.pos) m2.pos = m.pos
					if (forTrack) m2.ssm_id = m.ssm_id

					if ('value' in m) {
						// for what?
						m2.value = m.value
					}

					if (s.formatK2v) {
						// flatten the format values
						for (const k in s.formatK2v) {
							if (k == 'origin' && !ds.assayAvailability?.byDt?.[m.dt]?.byOrigin) {
								// possible that a dt can have origin
								// annotations in data file, but not
								// in ds.assayAvailability{}, because
								// some data files use fake origin
								// annotations for compatibility
								// purposes (see mbmeta CNV data file)
								continue
							}
							m2[k] = s.formatK2v[k]
						}
					}

					// can supply dt specific attributes
					if (m.dt == dtsnvindel) {
						if (s.GT) {
							// is sample genotype from snp query
							m2.value = s.GT
							m2.key = s.GT
						}
					} else if (m.dt == dtfusionrna || m.dt == dtsv) {
						/* events are aggregated by [dt,chr,pos,strand,pairlstIdx,mname], which pins
						down the breakpoint on the queried gene but not that on the partner gene.
						thus m.pairlst is that of whichever sample was read first and must not be
						used for a sample: use the sample's own _pairlst when available (a byname
						query without sample-level breakpoints falls back to the event one) */
						m2.pairlst = s._pairlst || m.pairlst
						// index of the pairlst point that is on the queried gene, so that
						// the partner point(s) of this event can be told apart from it
						m2.pairlstIdx = m.pairlstIdx
					}

					if (!sample2mlst.has(s.sample_id)) sample2mlst.set(s.sample_id, [])
					const lst = sample2mlst.get(s.sample_id)
					lst.push(m2)
					sample2mlst.set(s.sample_id, lst)
				}
			}

			if (!q.disableAssayAvailability && !forTrack) {
				// add data availability for each dt
				for (const dt of geneDts) {
					mayAddDataAvailability(sample2mlst, dt, ds, gene, tw)
				}
			}
		}

		// TODO: need to support geneVariant term in local filter for gdc
		/*let geneVariantFilter
		if (q.filter) {
			geneVariantFilter = structuredClone(q.filter)
			geneVariantFilter.lst = q.filter.lst.filter(item => dtTermTypes.has(item.tvs.term.type))
		}*/
		const groupset = get_active_groupset(tw.term, tw.q)
		const sample2value = Object.create(null)
		for (const [sample, mlst] of sample2mlst) {
			if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sample))) continue
			// may filter samples here by geneVariant data
			// necessary for gdc, which uses a different filter
			// structure during data query that is not compatible with
			// geneVariant data filtering (see filter2GDCfilter() in ppgdc gdc/filter.js)
			//const pass = mayFilterByGeneVariant(geneVariantFilter, mlst, ds)
			//if (!pass) continue
			if (groupset) {
				// groupsetting is active
				// get first group of groupset that sample can be assigned to
				// for example: if groups[0] is SNV=M and groups[1] is
				// CNV=Loss and a sample has both SNV=M and CNV=Loss, then
				// the sample will be assigned to groups[0]
				let values = [] // subset of mlst, consists of mutations that match the genotype of the group filter
				const group = groupset.groups.find(group => {
					if (group.type != 'filter') throw 'unexpected group.type'
					values = []
					const filter = group.filter
					const [pass, tested] = filterByTvsLst(filter, mlst, values)
					return pass
				})

				if (!group || group.uncomputable) continue

				// store sample data
				// key will be the name of the assigned group
				sample2value[sample] = { key: group.name, value: group.name, values }
			} else {
				// groupsetting is not active
				sample2value[sample] = { key: tw.term.name, values: mlst }
			}
		}

		const mappedValues = await mayMapNonDictionaryData(tw, { ...q, ds }, sample2value)
		const limitSamples = await mayLimitSamples(q, null, ds)
		const filteredValues = Object.create(null)
		for (const [sid, value] of Object.entries(mappedValues)) {
			const sampleId = normalizeSampleId(sid)
			if (limitSamples && !limitSamples.has(sampleId)) continue
			filteredValues[sid] = value
		}

		const term2sample2value = new Map([[tw.$id, filteredValues]])
		return term2sample2value
	}
}

// get dts to query
function getDtsToQuery(tw, ds) {
	const dts = new Set()
	if (tw.q.dtLst?.length) {
		// dts specified in tw, use these
		for (const dt of tw.q.dtLst) {
			if (!Number.isInteger(dt)) throw 'unexpected dt value'
			dts.add(dt)
		}
	} else {
		// dts not specified in tw, use those specified in dataset
		if (ds.queries.snvindel) {
			dts.add(dtsnvindel)
		}
		if (ds.queries.svfusion) {
			const dtLst = ds.queries.svfusion.dtLst // will contain dts for sv and/or fusion
			if (!dtLst) throw 'svfusion dtLst is missing'
			for (const dt of dtLst) dts.add(dt)
		}
		if (ds.queries.geneCnv || ds.queries.cnv) {
			dts.add(dtcnv)
		}
		if (ds.queries.itd) {
			dts.add(dtitd)
		}
	}
	return [...dts]
}

function mayAddDataAvailability(sample2mlst, dtKey, ds, gene, tw) {
	if (!ds.assayAvailability?.byDt) return // this ds is not equipped with assay availability by dt
	const _dt = ds.assayAvailability.byDt[dtKey]
	if (!_dt) return // this ds has assay availability but lacks setting for this dt. this is allowed e.g. we only specify availability for cnv but not snvindel.

	const dts = []
	if (_dt.byOrigin) {
		/* every origin of the dt is annotated, rather than only a selected subset: the
		selection is per tvs now, and each status entry records the origin it is for, so
		filterByItem() narrows to the origins of the tvs it is evaluating. Annotating only
		some would hide the "not tested" status a tvs of another origin needs to see */
		for (const o in _dt.byOrigin) {
			const dt = _dt.byOrigin[o]
			if (dt.bySampleType) {
				// this origin is further split by sample type; each leaf carries its own yes/no sample sets
				for (const st in dt.bySampleType) {
					if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(Number(st))) continue
					dts.push({ ...dt.bySampleType[st], origin: o })
				}
			} else {
				dts.push({ ...dt, origin: o })
			}
		}
	} else if (_dt.bySampleType) {
		for (const st in _dt.bySampleType) {
			if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(Number(st))) continue
			dts.push({ ..._dt.bySampleType[st] })
		}
	} else {
		dts.push({ ..._dt })
	}

	for (const dt of dts) {
		for (const sid of dt.yesSamples) {
			addDataAvailability(sid, sample2mlst, dtKey, 'WT', dt.origin, gene)
		}
		for (const sid of dt.noSamples) {
			addDataAvailability(sid, sample2mlst, dtKey, 'Blank', dt.origin, gene)
		}
	}
}

function addDataAvailability(sid, sample2mlst, dtKey, c, origin, gene) {
	if (!sample2mlst.has(sid)) sample2mlst.set(sid, [])
	const mlst = sample2mlst.get(sid)
	// a status value records its query entry the same way a mutation does, see the m2{}
	// built in mayGetGeneVariantData()
	const status = { dt: Number(dtKey), class: c, label: mclass[c].label, _SAMPLEID_: sid }
	if (gene.gene) status.gene = gene.gene
	const queryRegion = getGvQueryRegion(gene)
	if (queryRegion) status.region = queryRegion
	// matched on the query entry rather than on a name, so that a term over several genes
	// or regions gets one status per entry
	const key = getGvQueryKey(status)
	if (origin) {
		if (!mlst.some(m => getGvQueryKey(m) == key && m.dt == dtKey && m.origin == origin)) {
			// sample does not have a mutation with this origin for this dt
			// sample will be annotated with the given class for the given origin
			mlst.push({ ...status, origin })
		}
	} else {
		if (!mlst.some(m => getGvQueryKey(m) == key && m.dt == dtKey)) {
			// sample does not have a mutation for this dt
			// sample will be annotated with the given class
			mlst.push(status)
		}
	}
	sample2mlst.set(sid, mlst)
}

// function to filter a sample based on its mlst and a tvslst
export function filterByTvsLst(filter, mlst, values) {
	if (filter.type != 'tvslst') throw 'unexpected filter.type'
	const passLst = []
	const testedLst = []
	/* matching mutations are collected here rather than pushed into values[] directly,
	so that they only reach the caller when this list is what assigned the sample to the
	group. a list that fails, and one that is negated with .in=false, contributed no
	positive evidence, and its matches must not be drawn as the variants of the group */
	const matched = values ? [] : undefined
	for (const item of filter.lst) {
		const [pass, tested] = filterByItem(item, mlst, matched)
		passLst.push(pass)
		testedLst.push(tested)
	}
	const passFilterLst = filter.join == 'and' ? passLst.every(pass => pass) : passLst.some(pass => pass)
	const allTested = testedLst.every(tested => tested)
	if (!passFilterLst && !allTested) {
		// sample does not pass the filter list and is not tested for all of
		// the dts so return here to prevent the sample from passing when
		// filter.in=false
		// e.g. if filter has .in=false and .lst[] includes a CNV tvs, then a
		// sample not tested for CNV should not pass the filter because its CNV
		// mutation status is not known
		return [false, false]
	}
	const passFilter = filter.in ? passFilterLst : !passFilterLst
	if (values && passFilterLst && filter.in) values.push(...matched)
	return [passFilter, allTested]
}

// function to filter a sample based on its mlst and a filter item
export function filterByItem(filter, mlst, values) {
	if (filter.type == 'tvslst') return filterByTvsLst(filter, mlst, values)
	if (filter.type != 'tvs') throw 'unexpected filter.type'
	const tvs = filter.tvs
	if (!dtTermTypes.has(tvs.term.type)) throw 'tvs term is not dt term'
	// a breakpoint range is only meaningful for a sv/fusion. guard against it being
	// set on another dt, where it would silently filter e.g. snvindels by position
	if (tvs.selfBreakpointRange || tvs.values?.some(v => v.partnerBreakpointRange)) {
		if (tvs.term.dt != dtsv && tvs.term.dt != dtfusionrna) throw 'breakpoint range requires a sv/fusion tvs'
	}
	// get all tested mutations for the dt (and origin) of the filter
	const mlst_tested = mlst.filter(m => {
		if (tvs.term.dt != m.dt) return false
		if (tvs.origins?.length) {
			if (!m.origin) throw `dt ${tvs.term.dt} values carry no origin to filter by`
			if (!tvs.origins.includes(m.origin)) return false
		}
		if (m.class == mclass['Blank'].key && !tvs.includeNotTested) return false
		return true
	})
	let pass, tested
	if (mlst_tested.length) {
		// sample is tested for the dt of the filter
		tested = true
		if (tvs.continuousCnv) {
			// continuous cnv data
			if (tvs.term.dt != dtcnv) throw 'unexpected dt value'
			// sample has a cnv if it has either a gain event that meets the
			// gain cutoff or a loss event that meets the loss cutoff
			// NOTE: when attempting to only get samples with gain events
			// (e.g., setting gainCutoff=0.1; lossCutoff=-99), only samples
			// with gain events will be extracted, but some of these samples
			// may also have loss events because the gain events still satisfied
			// the gain cutoff criterion
			const mlst_genotype = mlst_tested.filter(m => {
				if (m.class == 'WT') return false
				const cnvLength = m.stop - m.start
				if (!cnvLength) return false
				if (tvs.cnvMaxLength && cnvLength > tvs.cnvMaxLength) return false
				if (tvs.fractionOverlap && !mayFilterCnvByOverlap(m, tvs)) return false
				let intvs
				if (m.value > 0) {
					// cnv gain
					intvs = tvs.cnvGainCutoff ? m.value >= tvs.cnvGainCutoff : true
				} else if (m.value < 0) {
					// cnv loss
					intvs = tvs.cnvLossCutoff ? m.value <= tvs.cnvLossCutoff : true
				}
				return tvs.isnot ? !intvs : intvs
			})
			const sampleHasCnv = mlst_genotype.length > 0
			pass = tvs.cnvWT ? !sampleHasCnv : sampleHasCnv
			// only a tvs that the sample matched contributes its mutations. for a
			// wildtype cnv tvs the matching segments are the reason the sample failed,
			// so reporting them would draw the sample as altered in the very group that
			// requires it to be neutral
			if (values && pass) values.push(...mlst_genotype)
		} else {
			// categorical mutation data
			let mlst_intvs, intvs
			if (tvs.genotype == 'variant') {
				// mutant tvs
				// get mutations in sample that match tvs
				mlst_intvs = mlst_tested.filter(m => {
					// a value entry without .mname matches any mutation of its class;
					// with .mname (e.g. "G12D") it matches only that amino acid change,
					// further restricted to the gene or region it names, see
					// matchesGvQueryEntry() in shared/utils/src/terms.ts.
					// for a sv/fusion, an entry with .partnerBreakpointRange only matches
					// an event whose breakpoint on the partner gene is in that range
					if (
						tvs.values.some(
							v =>
								v.key == m.class &&
								(!v.mname || (v.mname == m.mname && matchesGvQueryEntry(v, m))) &&
								(!v.partnerBreakpointRange || isPartnerBreakpointInRange(m, v.partnerBreakpointRange))
						)
					) {
						// mutation is in tvs
						// a sv/fusion may also be restricted by its breakpoint on the queried
						// gene. tested on the same event as the partner range above, so that
						// the two ranges cannot be satisfied by two different events of a sample
						if (tvs.selfBreakpointRange && !isSelfBreakpointInRange(m, tvs.selfBreakpointRange)) return false
						if (mayFilterByMaf(tvs.mafFilter, m)) {
							// mutation passes maf cutoff of tvs
							return true
						}
					}
				})
				// test if number of matching mutations passes mutation count cutoff
				switch (tvs.mcount) {
					case 'any':
						// whether sample has any matching mutation
						intvs = mlst_intvs.length > 0
						break
					case 'single':
						// whether sample has a single matching mutation
						intvs = mlst_intvs.length == 1
						break
					case 'multiple':
						// whether sample has multiple matching mutations
						intvs = mlst_intvs.length > 1
						break
					case 'all':
						// whether all mutations in sample are matching
						intvs = mlst_intvs.length == mlst_tested.length
						break
					default:
						throw new Error('unexpected tvs.mcount')
				}
			} else if (tvs.genotype == 'wt') {
				// wildtype tvs
				// sample matches tvs if it is wildtype (across all queried genes)
				mlst_intvs = mlst_tested.filter(m => m.class == mclass['WT'].key)
				intvs = mlst_intvs.length == mlst_tested.length
			} else if (tvs.genotype == 'nt') {
				// not tested tvs
				// sample is tested, so it does not match tvs
				mlst_intvs = []
				intvs = false
			} else {
				throw 'unexpected tvs.genotype'
			}
			pass = tvs.isnot ? !intvs : intvs
			// see the same guard in the continuous cnv branch above. for a negated tvs
			// the matching mutations are what excluded the sample, not what included it
			if (values && pass) values.push(...mlst_intvs)
		}
	} else {
		// sample is not tested for the dt of the filter
		tested = false
		pass = tvs.genotype ? tvs.genotype == 'nt' : false
	}
	return [pass, tested]
}

const mafFilterModes = new Set(['maf', 'totalDepth', 'altDepth', 'value'])

// filter mutation by maf
export function mayFilterByMaf(mafFilter, m) {
	if (!mafFilter?.lst.length || m.dt != dtsnvindel) return true
	const filter = mafFilter
	if (filter.type != 'tvslst') throw 'unexpected filter.type'
	if (!filter.in) throw 'filter.in must be set to true'
	const passLst = []
	for (const item of filter.lst) {
		let pass = false
		if (item.type != 'tvs') throw 'unexpected item.type' // not supporting nested tvslst
		const tvs = item.tvs
		// each maf filter term has a mode that determines which metric is computed and tested:
		// - 'maf': minor allele frequency, alt/(ref+alt), gated by minimum total depth (default)
		// - 'totalDepth': total read depth, ref+alt
		// - 'altDepth': alternate-allele read depth, alt
		// - 'value': any numerical FORMAT field read as-is, e.g. a precomputed allele fraction or normal depth
		// a declared term always carries its mode (mayValidateBcfMafFilter throws otherwise); the fallback is
		// only for a tvs saved before the mode was required, whose term object predates it
		const mode = tvs.term.mafFilterMode || 'maf'
		if (!mafFilterModes.has(mode)) throw 'unexpected mafFilterMode'
		// the value tested against tvs.ranges. undefined when the sample is not annotated for the
		// term's field, or (maf mode) its depth is below the cutoff; either way it does not pass
		const metric =
			mode == 'value' ? getFormatValue(m, getMafFilterTermKeys(tvs.term)[0]) : getMetricFromAlleleCnts(mode, tvs, m)
		if (metric === undefined) {
			passLst.push(pass)
			continue
		}
		// test if metric is in range of tvs
		const intvs = tvs.ranges.every(r => {
			let startPass = true
			let stopPass = true
			if (Number.isFinite(r.start)) {
				startPass = r.startinclusive ? metric >= r.start : metric > r.start
			}
			if (Number.isFinite(r.stop)) {
				stopPass = r.stopinclusive ? metric <= r.stop : metric < r.stop
			}
			return startPass && stopPass
		})
		pass = tvs.isnot ? !intvs : intvs
		passLst.push(pass)
	}
	const passFilter = filter.join == 'or' ? passLst.some(pass => pass) : passLst.every(pass => pass)
	return passFilter
}

/* metric of a count-based maf filter mode for mutation m: alt/(ref+alt) for 'maf', ref+alt for
'totalDepth', alt for 'altDepth'. undefined when m is not annotated for the term's FORMAT field(s),
or when a maf-mode total depth is below tvs.minAllelicDepth */
function getMetricFromAlleleCnts(mode, tvs, m) {
	const alleleCnts = { ref: 0, alt: 0 } // allele counts summed across the term's FORMAT key(s)
	let annotated = false
	for (const key of getMafFilterTermKeys(tvs.term)) {
		if (addAlleleCnts(m, key, alleleCnts)) annotated = true
	}
	if (!annotated) return undefined // sample is not annotated for any of its fields
	const { ref, alt } = alleleCnts
	const total = ref + alt
	if (mode == 'totalDepth') return total
	if (mode == 'altDepth') return alt
	const minAllelicDepth = Number.isFinite(tvs.minAllelicDepth) && tvs.minAllelicDepth != 0 ? tvs.minAllelicDepth : 1
	if (total < minAllelicDepth) return undefined // allelic depth does not meet cutoff
	return alt / total
}

/* the number a 'value' mode term reads from m[fieldId]: the raw FORMAT string of a bcf sample column
("0.35", "42"), or a number when a getter stamps it directly. undefined when missing, non-numeric, or a
multi-allelic list (mirroring the multi-allelic skip of addAlleleCnts) */
function getFormatValue(m, fieldId) {
	const v = m[fieldId]
	if (v === undefined || v === null || v === '') return undefined
	if (typeof v == 'string' && v.includes(',')) return undefined
	const f = Number(v)
	return Number.isFinite(f) ? f : undefined
}

/* whether any tvs of the active groupset of a geneVariant tw carries a maf filter, so that the snvindel
getter knows to supply the allele counts mayFilterByMaf() reads. tvs.mafFilter is a filter of its own
nested in a tvs (see walkTvs() in shared/utils/src/terms.ts), so a tvs is a leaf here and only a sibling
tvslst in filter.lst[] is descended into. a q without an active groupset (values mode) never filters
by maf */
export function groupsetUsesMafFilter(tw) {
	const groupset = get_active_groupset(tw.term, tw.q)
	if (!groupset?.groups) return false
	const hasMaf = filter => {
		if (!filter?.lst) return false
		return filter.lst.some(item => {
			if (item.type == 'tvslst') return hasMaf(item)
			return tvsUsesMafFilter(item.tvs)
		})
	}
	return groupset.groups.some(group => hasMaf(group.filter))
}

/* whether a dt-term tvs carries a maf filter with at least one cutoff. the ds default attached by the
client is an empty tvslst and filters nothing (mayFilterByMaf() passes on an empty lst) */
export function tvsUsesMafFilter(tvs) {
	return tvs?.mafFilter?.lst?.length > 0
}

// add allele counts of maf field to total allele counts
// returns true if the sample was annotated for this field, false otherwise
function addAlleleCnts(m, mafFieldId, alleleCnts) {
	const mafField = m[mafFieldId] // <ref read count>,<alt read count>
	if (!mafField) return false // sample not annotated for maf field
	const alleles = mafField.split(',').map(Number)
	if (alleles.length != 2) return false // skip multi-allelic variants
	const [ref, alt] = alleles
	if (!Number.isFinite(ref) || !Number.isFinite(alt)) return false
	alleleCnts.ref += ref
	alleleCnts.alt += alt
	return true
}

/* may filter cnv segment by a minimum overlap with the region that was queried.

The region comes off the segment itself, which records it as .region (see the m2{} built in
mayGetGeneVariantData). Nothing has to be looked up: this used to search the tw's genes[]
for the entry whose name matched cnv.gene, which coupled the filter to a term it is not
otherwise given, and silently failed for a kind='coord' entry -- those have no .gene, so a
region term never matched and every cnv tvs carrying a fractionOverlap threw. */
function mayFilterCnvByOverlap(cnv, tvs) {
	if (!tvs.fractionOverlap) return true
	if (!Number.isFinite(tvs.fractionOverlap)) throw new Error('tvs.fractionOverlap is non-numeric')
	if (tvs.fractionOverlap < 0 || tvs.fractionOverlap > 1) throw new Error('tvs.fractionOverlap is out of range')
	/* Gene-level cnv never reaches here. A ds reporting it (ds.queries.geneCnv, as gdc does)
	returns calls with no coordinates, which the caller drops on `if (!cnvLength) return false`
	two lines above -- so this is only ever handed a segment. That also means mapping the query
	to coordinates for such a ds would not help: there would still be no segment to measure. */
	const query = cnv.region
	if (!Number.isInteger(query?.start) || !Number.isInteger(query?.stop))
		throw new Error('tvs.fractionOverlap needs the queried region, which this cnv value does not carry')
	const queryLength = query.stop - query.start
	const overlapLength = Math.max(0, Math.min(query.stop, cnv.stop) - Math.max(query.start, cnv.start))
	const fractionOverlap = overlapLength / queryLength
	return fractionOverlap >= tvs.fractionOverlap
}

/*function mayFilterByGeneVariant(filter, mlst, ds) {
	if (!filter?.lst.length || !ds.mayGetGeneVariantDataParam?.postProcessDtFilter) return true
	const [pass, tested] = filterByTvsLst(filter, mlst)
	return pass
}*/

/*
also returns isoform accession of the model that's used
if the model is canonical, the isoform will be usable for screening csq annotation for mutations
*/
async function mayMapGeneName2coord(term, genome) {
	if (term.chr && Number.isInteger(term.start) && Number.isInteger(term.stop)) return
	// coord missing, fill in chr/start/stop by querying with gene
	if (!term.gene) throw 'both term.gene and term.chr/start/stop missing'
	const result = getResult(genome, { input: term.gene, deep: 1 })
	if (!result.gmlst || result.gmlst.length == 0) throw 'unknown gene name'
	const gm = result.gmlst.find(i => i.isdefault) || result.gmlst[0]
	term.chr = gm.chr
	term.start = gm.start
	term.stop = gm.stop
	return gm.isoform
}
async function mayMapGeneName2isoform(term, genome) {
	if (term.isoform && typeof term.isoform == 'string') return
	// isoform missing, query canonical isoform by name
	if (!term.gene) throw 'term.gene missing'
	const result = getResult(genome, { input: term.gene, deep: 1 })
	if (!result.gmlst || result.gmlst.length == 0) throw 'unknown gene name'
	const gm = result.gmlst.find(i => i.isdefault) || result.gmlst[0]
	term.isoform = gm.isoform
}

/* opts.addReadDepth: the caller will apply a maf filter and needs allelic depth format values on
every sample. bcf getters ignore it (addFormatValues already returns every FORMAT value); the gdc
getter fetches read depth only when it is set, see validate_query_snvindel_byisoform() in ppgdc */
async function getSnvindelByTerm(ds, term, genome, q, opts = {}) {
	const arg = Object.assign(
		{
			addFormatValues: true,
			addReadDepth: opts.addReadDepth || false,
			formatFilter: opts.formatFilter,
			filter0: q.filter0, // hidden filter
			filterObj: q.filter, // pp filter, must change key name to "filterObj" to be consistent with mds3 client
			sessionid: q.sessionid,
			__abortSignal: q.__abortSignal,
			__protected__: q.__protected__,
			token: q.token,
			tid2value: q.tid2value,
			sampleMapping: q.sampleMapping,
			sampleTypes: q.sampleTypes
		},
		ds.mayGetGeneVariantDataParam || {},
		// Defer sample filtering until source samples are mapped and filtered by the outer getter.
		{ skipSampleFiltering: true }
	)

	/* byisoform needs an isoform, given or mapped from the gene, so an entry over a region, which
	has neither, is queried by range instead. Same as the mds3 track, which only uses byisoform
	when the request has an isoform, see query_snvindel() in mds3.load.js */
	const isRegion = !term.gene && !term.isoform
	if (ds.queries.snvindel.byisoform && !isRegion) {
		await mayMapGeneName2isoform(term, genome)
		if (!term.isoform) {
			// isoform missing, could be unknown gene name
			return []
		}
		// term.isoform is set
		arg.isoform = term.isoform
		return await ds.queries.snvindel.byisoform.get(arg, ds)
	}
	if (ds.queries.snvindel.byrange) {
		// returns canonical isoform (if any). assign to arg{} so byrange.get() will be able to return csq by canonical isoform
		arg.isoform = await mayMapGeneName2coord(term, genome)
		// tw.term.chr/start/stop are set
		arg.rglst = [term]
		return await ds.queries.snvindel.byrange.get(arg)
	}
	if (isRegion) throw 'queries.snvindel.byrange is missing, which a region is queried by'
	throw 'unknown queries.snvindel method'
}
async function getSvfusionByTerm(ds, term, genome, q, opts = {}) {
	const arg = {
		formatFilter: opts.formatFilter,
		// Defer sample filtering until source samples are mapped and filtered by the outer getter.
		skipSampleFiltering: true,
		__protected__: q.__protected__,
		token: q.token,
		tid2value: q.tid2value,
		__abortSignal: q.__abortSignal,
		addFormatValues: true,
		filter0: q.filter0, // hidden filter
		filterObj: q.filter, // pp filter, must change key name to "filterObj" to be consistent with mds3 client
		sampleMapping: q.sampleMapping,
		sampleTypes: q.sampleTypes,
		sessionid: q.sessionid
	}
	/* byname matches events by the gene name of the entry, which an entry over a region has none
	of, so a region is queried by range alone. Its events have no breakpoint positions to place in
	the region either, see svfusionByNameGetter_file(), so getGeneMlst() does not query a region
	here at all when byname is present, except for a track, see getGvQueryMethods() */
	const isRegion = !term.gene
	if (ds.queries.svfusion.byrange && ds.queries.svfusion.byname && !isRegion) {
		await mayMapGeneName2coord(term, genome)
		// tw.term.chr/start/stop are set
		arg.rglst = [term]
		const byrangeResult = await ds.queries.svfusion.byrange.get(arg)
		const bynameResult = await ds.queries.svfusion.byname.get(arg)

		return [...byrangeResult, ...bynameResult]
	}
	if (ds.queries.svfusion.byrange) {
		await mayMapGeneName2coord(term, genome)
		// tw.term.chr/start/stop are set
		arg.rglst = [term]
		return await ds.queries.svfusion.byrange.get(arg)
	}
	if (isRegion) throw 'queries.svfusion.byrange is missing, which a region is queried by'
	if (ds.queries.svfusion.byname) {
		// tw.term.chr/start/stop are set
		arg.rglst = [term]
		return await ds.queries.svfusion.byname.get(arg)
	}
	throw 'unknown queries.svfusion method'
}
/* opts.skipSampleFiltering: defer sample filtering until source samples are mapped and filtered by the outer
getter. The getter reads up to a max number of cnv, which then also counts those of the samples to be dropped
opts.alerts[]: optional, collects the message of the getter on reaching that number */
async function getCnvByTw(ds, tw, genome, q, opts) {
	// tw.term.type is "geneVariant"
	// note: when there is groupsetting, do not set cnvGainCutoff, cnvLossCutoff, or cnvMaxLength cutoffs here
	// as these will be applied when filtering by groupsetting (see filterByItem())
	const arg = {
		skipSampleFiltering: opts.skipSampleFiltering,
		formatFilter: opts.formatFilter,
		__protected__: q.__protected__,
		token: q.token,
		tid2value: q.tid2value,
		__abortSignal: q.__abortSignal,
		addFormatValues: true,
		filter0: q.filter0, // hidden filter
		filterObj: q.filter, // pp filter, must change key name to "filterObj" to be consistent with mds3 client
		sampleMapping: q.sampleMapping,
		sampleTypes: q.sampleTypes,
		sessionid: q.sessionid,
		...(tw?.q?.type === 'values' && {
			cnvMaxLength: tw?.q?.cnvMaxLength,
			cnvGainCutoff: tw?.q?.cnvGainCutoff,
			cnvLossCutoff: tw?.q?.cnvLossCutoff
		})
	}
	await mayMapGeneName2coord(tw.term, genome)
	// tw.term.chr/start/stop are set
	arg.rglst = [tw.term]
	const re = await ds.queries.cnv.get(arg)
	if (!Array.isArray(re?.cnvs)) throw 're.cnvs not array'
	// a term of several regions may give the same message for each
	if (re.cnvMsg && opts.alerts && !opts.alerts.includes(re.cnvMsg)) opts.alerts.push(re.cnvMsg)
	return re.cnvs
}
async function getGenecnvByTerm(ds, term, genome, q) {
	const arg = {
		// Defer sample filtering until source samples are mapped and filtered by the outer getter.
		skipSampleFiltering: true,
		__protected__: q.__protected__,
		token: q.token,
		tid2value: q.tid2value,
		filter0: q.filter0,
		filterObj: q.filter,
		sampleMapping: q.sampleMapping,
		sampleTypes: q.sampleTypes,
		sessionid: q.sessionid,
		__abortSignal: q.__abortSignal
	}

	if (ds.queries.geneCnv.bygene) {
		if (!term.gene) return []
		arg.gene = term.gene
		return await ds.queries.geneCnv.bygene.get(arg)
	}
	throw 'unknown queries.geneCnv method'
}
async function getItdByTerm(ds, term, genome, q) {
	if (!ds.queries.itd) throw 'queries.itd not defined'
	const arg = {
		// Defer sample filtering until source samples are mapped and filtered by the outer getter.
		skipSampleFiltering: true,
		__protected__: q.__protected__,
		token: q.token,
		tid2value: q.tid2value,
		__abortSignal: q.__abortSignal,
		addFormatValues: true,
		filter0: q.filter0, // hidden filter
		filterObj: q.filter, // pp filter, must change key name to "filterObj" to be consistent with mds3 client
		sampleMapping: q.sampleMapping,
		sampleTypes: q.sampleTypes,
		sessionid: q.sessionid
	}
	await mayMapGeneName2coord(term, genome)
	// tw.term.chr/start/stop are set
	arg.rglst = [term]
	const result = await ds.queries.itd.get(arg)
	return result.itds
}

function mayValidateViewModes(ds) {
	if (!ds.viewModes) return
	if (!Array.isArray(ds.viewModes)) throw 'ds.viewModes[] not array'
	for (const v of ds.viewModes) {
		if (v.byInfo) {
			if (!ds?.queries?.snvindel?.info) throw 'view mode byInfo but queries.snvindel.info missing'
			const i = ds.queries.snvindel.info[v.byInfo]
			if (!i) throw 'unknown INFO field for viewmode byInfo'
			// set view mode type based on info Type
			if (i.Type == 'Float' || i.Type == 'Integer') {
				v.type = 'numeric'
			} else {
				throw 'viewmode byInfo Type is not numeric'
			}

			v.label = v.byInfo
		} else if (v.byAttribute) {
			// TODO
		} else {
			throw 'view mode not byInfo or byAttribute'
		}
	}
}

async function mayValidateAssayAvailability(ds) {
	if (!ds.assayAvailability) return

	// has this setting. at server launch it should query assay availability status for all samples and cache it

	if (ds.assayAvailability.get) {
		// ds-supplied getter
		await ds.assayAvailability.get(ds)
		return
	}

	if (ds.assayAvailability.byDt) {
		for (const key in ds.assayAvailability.byDt) {
			if (!dt2label[key]) throw 'unknown dt in assayAvailability.byDt: ' + key
			const dt = ds.assayAvailability.byDt[key]

			if (dt.byOrigin || dt.bySampleType) {
				const by = dt.byOrigin || dt.bySampleType
				const byWhat = dt.byOrigin ? 'byOrigin' : 'bySampleType'
				for (const name in by) {
					const sub_dt = by[name]
					/* an origin may itself be split by sample type, e.g. calls assayed on primary
					samples and on PDX samples via different availability terms, while another
					origin stays a single term. only one nesting level is supported */
					const isOriginBySampleType = Boolean(dt.byOrigin && sub_dt.bySampleType)
					const leaves = isOriginBySampleType ? sub_dt.bySampleType : { [name]: sub_dt }
					for (const leafName in leaves) {
						const leaf = leaves[leafName]
						if (!leaf.yes || !leaf.no || !leaf.term_id)
							throw `ds.assayAvailability.byDt.*.${byWhat} requires {term_id, yes{}, no{}}`
						await getAssayAvailablility(ds, leaf)
						const label = isOriginBySampleType
							? `${name} ${ds.cohort.termdb.sampleTypes[leafName].plural_name}`
							: dt.byOrigin
							? name
							: ds.cohort.termdb.sampleTypes[name].plural_name
						console.log(
							ds.label + ': assayAvailability',
							dt2label[key],
							label,
							'yes',
							leaf.yesSamples.size,
							'no',
							leaf.noSamples.size
						)
					}
				}
			} else {
				// not by origin or by sample type
				if (!dt.yes || !dt.no || !dt.term_id) throw 'ds.assayAvailability.byDt requires {term_id, yes{}, no{}} or get()'
				await getAssayAvailablility(ds, dt)
				console.log(ds.label + ': assayAvailability', dt2label[key], 'yes', dt.yesSamples.size, 'no', dt.noSamples.size)
			}
		}
	} else {
		throw 'unknown setting in ds.assayAvailability{}'
	}
}

async function getAssayAvailablility(ds, dt) {
	// cache sample id list for each category, set .yesSamples(), .noSamples()
	// for assay availability from a db term
	dt.yesSamples = new Set()
	dt.noSamples = new Set()
	for (const [sample, value] of ds.cohort.termdb.q.getAllValues4term(dt.term_id)) {
		if (dt.yes.value.includes(value)) dt.yesSamples.add(sample)
		else if (dt.no.value.includes(value)) dt.noSamples.add(sample)
		//else throw `value of term ${dt.term_id} is invalid`
	}
	dt.hasSamples = dt.yesSamples.size > 0
}

/*
	Validate the demoJwtInputs object + entries during server startup,
	to catch potential demo token payload errors sooner, instead of discovering 
	payload errors later only after a user requests a signed demo token. 
	The jwt signing and verification library itself is reliable, 
	but the payload may have special requirements/key-values that are not related to jwt signing.

	demoJwtInputsFile: a js/ts file that exports a const object for each dslabel with demo tokens
	example:
		export const ASH = {
			public: {
				"datasets": [
			    "ASH"
			  ],
			  "clientAuthResult": {}
			}
		} 
*/
function validateDemoJwtInputs(ds) {
	if (!ds.demoJwtInput) return // okay to not have ds.demoJwtInput
	const demoJwtInput = ds.demoJwtInput
	if (typeof demoJwtInput != 'object') throw `ds.demoJwtInput is not an object`
	for (const [role, payload] of Object.entries(demoJwtInput)) {
		if (typeof payload != 'object') throw `${ds.label} ds.demoJwtInputs[${role}] payload is not an object`
		if (!Object.keys(payload).length) throw `${ds.label} demoJwtInputs[${role}] payload is empty`
		if (payload.iat && isNaN(payload.iat)) throw `${ds.label} demoJwtInputs[${role}].iat isNaN`
		if (payload.exp && isNaN(payload.exp)) throw `${ds.label} demoJwtInputs[${role}].exp isNaN`
		if (payload.email && (typeof payload.email != 'string' || !payload.email.includes('@')))
			throw `${ds.label} demoJwtInputs[${role}].email`
		// may add other validation logic for expected jwt payload key/values
	}
}

function mayInitTermid2totalsize2(tdb, ds) {
	if (!tdb.termid2totalsize2) return
	if (typeof tdb.termid2totalsize2.get == 'function') return // ds supplied getter

	/* add getter
		input:
			twLst=[ tw, ...]
			q={}
				.tid2value={id1:v1, ...}
				.ssm_id_lst=str
			combination={}
				optional, not used for computing
		output:
			a map, key is termid, value is array, each element: [category, total]
		*/
	tdb.termid2totalsize2.get = async (twLst, q = {}, combination = null) => {
		return await call_barchart_data(twLst, q, combination, ds)
	}
}

async function validate_query_rnaseqGeneCount(ds) {
	const q = ds.queries.rnaseqGeneCount
	if (!q) return
	// ds builds the counts matrix on demand (gdc, from open-access STAR-Counts files): there is no
	// static h5 to stat, and its sample names are case uuids rather than termdb row ids
	if (typeof q.buildCountsFile == 'function') return
	await setFile(q, 'rnaseqGeneCount')
	const samples = await getH5samples(q.file)

	q.allSampleSet = new Set(samples)
	const unknownSamples = []
	for (const n of q.allSampleSet) {
		if (!ds.cohort.termdb.q.sampleName2id(n)) unknownSamples.push(n)
	}
	console.log(q.allSampleSet.size, `rnaseqGeneCount samples from ${ds.label}`)
}

/* read counts of transcripts, for differential isoform expression: an h5 file of rnaseqGeneCount's layout, with
transcript ids as the items. A static file only, as the DE route builds no isoform counts on demand */
async function validate_query_isoformExpressionCount(ds) {
	const q = ds.queries.isoformExpressionCount
	if (!q) return
	if (q.buildCountsFile || q.previewCountsFiles) throw 'isoformExpressionCount takes a file, not buildCountsFile'
	await setFile(q, 'isoformExpressionCount')
	q.allSampleSet = new Set(await getH5samples(q.file))
	if (q.sumsToGeneCounts) {
		// set by the time this runs, after validate_query_rnaseqGeneCount()
		const geneSamples = ds.queries.rnaseqGeneCount?.file && ds.queries.rnaseqGeneCount.allSampleSet
		if (!geneSamples) throw 'isoformExpressionCount.sumsToGeneCounts requires rnaseqGeneCount.file'
		if (geneSamples.size != q.allSampleSet.size || [...geneSamples].some(s => !q.allSampleSet.has(s)))
			throw 'isoformExpressionCount.sumsToGeneCounts requires the samples of rnaseqGeneCount'
	}
	console.log(q.allSampleSet.size, `isoformExpressionCount samples from ${ds.label}`)
}
