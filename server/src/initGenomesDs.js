import fs from 'fs'
import path from 'path'
import * as common from '#shared/common.js'
import * as utils from './utils.js'
import { checkDependenciesAndVersions } from './checkDependenciesAndVersions.js'
import { initLegacyDataset } from './initLegacyDataset.js'
import serverconfig from './serverconfig.js'
import { server_init_db_queries, setSupportedChartTypes, listDbTables } from './termdb.server.init.ts'
import { sql } from './sql.ts'
import { mds_init } from './mds.init.js'
import * as mds3_init from './mds3.init.js'
import { trackDsFileKeys } from './tpFiles/dsFileKeys.ts'
import { removeGeneratedPaths, getListSource } from './tpFiles/pathList.ts'
import { readDsClaims, getEntryClaims, getClaimsOverlapError, getDataDirsError, getDsFile } from './tpFiles/claims.ts'
import {
	startPathList,
	setDsListEntries,
	dsNotListed,
	checkUnmatchedNegatedEntries,
	checkListEntriesOfDataDirs
} from './tpFiles/initPathList.js'
import { getKeyPathsOutsideClaims } from './tpFiles/unloadedDatasets.ts'
import { setHasCredentials } from './tpFiles/loadedDataset.ts'
import { clinsig } from '../dataset/clinvar.ts'
import { isUsableTerm, joinUrl, ezFetch } from '@sjcrh/proteinpaint-shared'
import { mayLog } from './helpers.ts'
import { sendMessageToSlack, getSlackHashFile } from './postOnSlack.ts'
import { mapConcurrent } from './utils/concurrencyLimiter.ts'
import { initGeneDbLookups } from './genedbLookups.ts'
// server-internal utilities that GDC query code depends on; injected so that code can move to
// the ppgdc dataset repo, which cannot import from the server package
import { renderVolcano } from './renderVolcano.ts'
import { combineSamplesById } from './mds3.variant2samples.js'
import { run_python } from '@sjcrh/proteinpaint-python'
import { cacheOrRecompute, cacheFilePath, generateHash } from './utils/cacheOrRecompute.ts'
import { shouldMapParent2Children } from './termdb.matrix.js'
import { loadGenomeDriverKb } from './driverRank/kb.ts'
import { patternMatches } from './auth/Auth.ts'

// a module-local copy, since serverconfig.cachedir is deleted before the server starts listening
const cachedir = serverconfig.cachedir

const dsHelpers = {
	isUsableTerm,
	joinUrl,
	ezFetch,
	xfetch: utils.xfetch,
	cachedFetch: utils.cachedFetch,
	isRecoverableError: utils.isRecoverableError,
	filterByItem: mds3_init.filterByItem,
	mayLog,
	mapConcurrent,
	renderVolcano,
	combineSamplesById,
	run_python,
	cacheOrRecompute,
	cacheFilePath,
	generateHash,
	shouldMapParent2Children
}

export const genomes = {} // { hg19: {...}, ... }

/*
	tracks the init status of every dataset entry from serverconfig genomes[].datasets[],
	including entries that failed to load and are therefore deleted from genomes[].datasets{}.

	This is the single source of truth for dataset init status:
	- app.ts processTrackedDs() summarizes it in the startup log and optional slack notification
	- health.ts reports it in the /healthcheck response, so that a failed dataset is visible
	  as a failure, instead of being indistinguishable from a dataset that was never configured
*/
export const trackedDatasets = []

// a credentials key may be an exact dataset name, a glob pattern, or '*', the same as the matching in
// auth/Auth.ts; a key that starts with '#' (comment) or '__' is not a dataset label
function hasCredFor(dslabel, credKeys = []) {
	return credKeys.some(key => !key.startsWith('#') && !key.startsWith('__') && patternMatches(dslabel, key))
}

export async function initGenomesDs(serverconfig, opts = {}) {
	// verify if tp directory is readable
	// ppr has this situation where its tp/ is from a nfs mount and can go down...
	try {
		await fs.promises.stat(serverconfig.tpmasterdir)
	} catch (e) {
		/* dir is inaccessible for some reason */
		const message = 'Error with ' + serverconfig.tpmasterdir + ': ' + e.code
		if (process.argv[2] == 'validate') {
			throw message
		} else {
			// allow the server process to boot
			// we want the node server to keep running so it can inform user with some meaningful msg rather than http error
			console.log('\n!!! ' + message + '\n')
			// must return the empty tracked list, not undefined, otherwise app.ts processTrackedDs()
			// throws on it and exits the process, which defeats the intent above
			trackedDatasets.length = 0
			return trackedDatasets
		}
	}

	await checkDependenciesAndVersions(serverconfig)

	// date updated
	if (serverconfig.base_zindex != undefined) {
		const v = Number.parseInt(serverconfig.base_zindex)
		if (Number.isNaN(v) || v <= 0) throw 'base_zindex must be positive integer'
		serverconfig.base_zindex = v
	}
	if (!serverconfig.tpmasterdir) throw '.tpmasterdir missing'
	if (!serverconfig.cachedir) throw '.cachedir missing'

	// NOTE: required or imported code files are only loaded once by Nodejs
	// and variables are static so that changes to common key-values will affect all
	// server-side code that import common.js
	if (serverconfig.commonOverrides) {
		common.applyOverrides(serverconfig.commonOverrides)
	}

	if (!serverconfig.genomes) throw '.genomes[] missing'
	if (!Array.isArray(serverconfig.genomes)) throw '.genomes[] not array'

	// option to limit the datasets that are loaded, useful for faster ds-specific test iteration
	const dslabelFilter = serverconfig.features.dslabelFilter
	// count the number of datasets to be loaded, to be used to
	// optionally await mds3InitNonblocking() when totalRawDsLst == 1
	let totalRawDsLst = 0

	/*
	for genomes declared in serverconfig for this pp instance,
	load its built in genome javascript file to an in-mem object
	and apply overrides from serverconfig to modify this object
	keep the object in genomes{}
	*/
	for (const g of serverconfig.genomes) {
		if (!g.name) throw '.name missing from a genome: ' + JSON.stringify(g)
		if (!g.file) throw '.file missing from genome ' + g.name

		let g2 // genome javascript object imported from script
		{
			/*
				When using a Docker container, the mounted app directory
				may have an optional genome directory, which if present
				will be symlinked to the app directory and potentially override any
				similarly named genome js file that are part of the standard
				Proteinpaint packaged files[] 
			*/
			const overrideFile = path.join(process.cwd(), g.file)
			const genomeFile = fs.existsSync(overrideFile) ? overrideFile : path.join(serverconfig.binpath, g.file)

			/* g is the object from serverconfig.json, for instance-specific customizations of this genome
			g2 is the standard-issue obj loaded from the js file
			settings in g will modify g2
			g2 is registered in the global "genomes"
			*/
			const g2module = (await import(genomeFile)).default
			g2 = g2module.default || g2module
		}

		genomes[g.name] = g2
		g2.label = g.name

		// fasta file
		if (!g2.genomefile) throw '.genomefile missing from .js file of genome ' + g.name
		if (g2.genomefile == 'NA') {
			// not available
		} else {
			// should be a valid file path under tp/
			g2.genomefile = path.join(serverconfig.tpmasterdir, g2.genomefile)
			await utils.file_is_readable(g2.genomefile)
		}

		// for testing if gene/isoform/chr/snp names have only allowed characters
		// test to true if name has extra characters which could be attack strings
		// allow for genome-specific pattern setting, otherwise default is used
		if (!g2.genomicNameRegexp) g2.genomicNameRegexp = /[^a-zA-Z0-9.:_-]/

		if (!g2.tracks) {
			g2.tracks = [] // must always have .tracks even if empty
		}
		if (g.tracks) {
			// supplement
			for (const t of g.tracks) {
				g2.tracks.push(t)
			}
		}
		if (g.datasets) {
			g2.rawdslst = g.datasets
			totalRawDsLst += g.datasets.filter(d => !d.skip && (!dslabelFilter || dslabelFilter.includes(d.name))).length
		}
		if (g.snp) {
			// replace snp db
			g2.snp = g.snp
		}
		if (g.blat) {
			if (!g.blat.host) throw '.blat.host missing for ' + g.name
			if (!g.blat.port) throw '.blat.port missing for ' + g.name
			// gfServer must start with full path to 2bit file
			g2.blat = g.blat // enable blat
		}
		if (g.nosnp) {
			// no snp
			delete g2.snp
		}
		if (g.nohicenzyme) {
			delete g2.hicenzymefragment
		}
		if (g.nohicdomain) {
			delete g2.hicdomain
		}
		if (g2.genedb) {
			if (g.no_gene2canonicalisoform) delete g2.genedb.gene2canonicalisoform
		}

		if (g.updateAttr) {
			utils.doUpdateAttr(g2, g.updateAttr)
		}
		if (g?.hideOnClient) {
			g2.hideOnClient = g.hideOnClient
		}
	}

	if (serverconfig.defaultgenome) {
		if (genomes[serverconfig.defaultgenome]) {
			genomes[serverconfig.defaultgenome].isdefault = true
		}
	}

	// reset the tracked status, in case this is called more than once in the same process
	trackedDatasets.length = 0

	// the generated path list, and the negated entries of serverconfig.whiteListPaths[], see tpFiles/initPathList.js
	startPathList(genomes, serverconfig)

	// what the file of each dataset entry states as its claims, also of an entry that is not loaded, before
	// any dataset is loaded; see tpFiles/claims.ts
	await readDsClaims(serverconfig)

	for (const genomename in genomes) {
		/*
		validate each genome
		*/
		const g = genomes[genomename]
		if (!g.majorchr) throw genomename + ': majorchr missing'
		if (!g.defaultcoord) throw genomename + ': defaultcoord missing'

		if (!g.tracks) {
			g.tracks = []
		}
		if (typeof g.majorchr == 'string') {
			const lst = g.majorchr.trim().split(/[\s\t\n]+/)
			const hash = {}
			const chrorder = []
			for (let i = 0; i < lst.length; i += 2) {
				const chr = lst[i]
				const c = Number.parseInt(lst[i + 1])
				if (Number.isNaN(c)) throw genomename + ' majorchr invalid chr size for ' + chr + ' (' + lst[i + 1] + ')'
				hash[chr] = c
				chrorder.push(chr)
			}
			g.majorchr = hash
			g.majorchrorder = chrorder
		}
		g.chrlookup = {}
		// k: uppercase chr, v: {name:str, len:int, major:bool}
		for (const n in g.majorchr) {
			g.chrlookup[n.toUpperCase()] = { name: n, len: g.majorchr[n], major: true }
		}
		if (g.minorchr) {
			if (typeof g.minorchr == 'string') {
				const lst = g.minorchr.trim().split(/[\s\t\n]+/)
				const hash = {}
				for (let i = 0; i < lst.length; i += 2) {
					const c = Number.parseInt(lst[i + 1])
					if (Number.isNaN(c)) throw genomename + ' minorchr invalid chr size for ' + lst[i] + ' (' + lst[i + 1] + ')'
					hash[lst[i]] = c
				}
				g.minorchr = hash
			}
			for (const n in g.minorchr) {
				g.chrlookup[n.toUpperCase()] = { name: n, len: g.minorchr[n] }
			}
		}

		try {
			// test genomefile; runs after chrlookup is built since get_fasta() validates against it
			await utils.get_fasta(g, g.defaultcoord.chr + ':' + g.defaultcoord.start + '-' + (g.defaultcoord.start + 1))
		} catch (e) {
			// the fasta file cannot be read
			throw `${genomename}: cannot get genome sequence: ${e.message || e}`
		}

		// genedb is optional
		if (g.genedb) {
			if (!g.genedb.dbfile) throw genomename + ': .genedb.dbfile missing'
			// keep reference of the connection (.db) so as to add dataset-specific query statements later
			try {
				console.log('Connecting', g.genedb.dbfile)
				g.genedb.db = utils.connect_db(g.genedb.dbfile)
			} catch (e) {
				throw `Cannot connect genedb: ${g.genedb.dbfile}: ${e}`
			}
			/* genemodel json is the bulk of this db and is only ever read by accession, so it stays
			in sqlite. Same for the prefix search, which no per-request check runs */
			g.genedb.getjsonbyname = g.genedb.db.prepare('select isdefault,genemodel from genes where name=?')
			g.genedb.getjsonbyisoform = g.genedb.db.prepare('select isdefault,genemodel from genes where isoform=?')
			g.genedb.getnameslike = g.genedb.db.prepare('select distinct name from genes where name like ? limit 20')

			/*
			optional tables in gene db:

			- genealias
			- gene2coord
			- ideogram
			- gene2canonicalisoform
			- refseq2ensembl
			- buildDate

			if present, create getter to this table and attach to g.genedb{}
			*/
			const tables = listDbTables(g.genedb.db)

			/* reads the name/alias/isoform tables into maps and attaches the getters over them:
			getnamebynameorisoform, getnamebyisoform, and (when the tables exist) getNameByAlias,
			getAliasByName and get_gene2canonicalisoform. Same getter shape as the statements they
			replace, so call sites are unchanged, but a lookup no longer blocks the event loop --
			which is what lets every request be checked for unknown gene names, see
			geneRefValidation.ts */
			initGeneDbLookups(g.genedb, tables)

			if (tables.has('gene2coord')) {
				g.genedb.getCoordByGene = g.genedb.db.prepare('select * from gene2coord where name=?')
			}
			if (tables.has('ideogram')) {
				g.genedb.hasIdeogram = true
				g.genedb.getIdeogramByChr = g.genedb.db.prepare('select * from ideogram where chromosome=?')
			} else {
				g.genedb.hasIdeogram = false
			}
			if (tables.has('buildDate')) {
				g.genedb.get_buildDate = g.genedb.db.prepare('select date from buildDate')
			}

			// this table is only used for gdc dataset
			g.genedb.hasTable_refseq2ensembl = tables.has('refseq2ensembl')

			g.genedb.sqlTables = [...tables]
			g.genedb.tableSize = {}
			for (const table of tables) {
				if (table == 'buildDate') continue
				g.genedb.tableSize[table] = g.genedb.db.prepare(sql`select count(*) as size from ${sql.id(table)}`).get().size
			}
		}

		// driverKb is optional: the driver knowledge base, by which the termdb/singleSampleMutation route ranks the
		// driver events of a sample, see driverRank/kb.ts; loaded after the gene db, whose coordinates it uses.
		// An invalid kb file throws, so that a broken edit fails the launch
		if (g.driverKb) g.__driverKb = loadGenomeDriverKb(g)

		// termdbs{} is optional
		if (g.termdbs) {
			for (const key in g.termdbs) {
				if (g.termdbs[key].cohort?.termdb?.isGeneSetTermdb != true)
					throw 'genome-level geneset db lacks flag of cohort.termdb.isGeneSetTermdb=true' // this flag is part of termdbconfig and used by tree app
				server_init_db_queries(g.termdbs[key])
				setSupportedChartTypes(g.termdbs[key]) // preserve prior behavior (has db.connection, no override → default)
				if (!Array.isArray(g.termdbs[key].analysisGenesetGroups)) throw '.analysisGenesetGroups[] not array'
				if (g.termdbs[key].analysisGenesetGroups.length == 0) throw '.analysisGenesetGroups[] blank'
				for (const a of g.termdbs[key].analysisGenesetGroups) {
					if (!a.label || !a.value) throw 'label/value property missing from one of analysisGenesetGroups[]'
				}
				if (!g.termdbs[key].geneORAparam) throw '.geneORAparam missing'
				console.log(`${key} initiated as ${genomename}-level geneset db`)
			}
		}

		for (const tk of g.tracks) {
			if (!tk.__isgene) continue
			if (!tk.file) throw 'Tabix file missing for gene track: ' + JSON.stringify(tk)
			try {
				await utils.validate_tabixfile(path.join(serverconfig.tpmasterdir, tk.file))
			} catch (e) {
				throw 'Error with ' + tk.file + ': ' + e
			}
		}

		if (g.proteindomain) {
			if (!g.proteindomain.dbfile) throw genomename + '.proteindomain: missing dbfile for sqlite db'
			if (!g.proteindomain.statement) throw genomename + '.proteindomain: missing statement for sqlite db'
			let db
			try {
				console.log('Connecting', g.proteindomain.dbfile)
				db = utils.connect_db(g.proteindomain.dbfile)
			} catch (e) {
				throw 'Error with ' + g.proteindomain.dbfile + ': ' + e
			}
			g.proteindomain.getbyisoform = db.prepare(g.proteindomain.statement)
		}

		if (g.snp) {
			if (!g.snp.bigbedfile) throw genomename + '.snp: missing bigBed file'
			g.snp.bigbedfile = path.join(serverconfig.tpmasterdir, g.snp.bigbedfile)
			await utils.file_is_readable(g.snp.bigbedfile)
		}

		if (g.hicenzymefragment) {
			if (!Array.isArray(g.hicenzymefragment)) throw 'hicenzymefragment should be an array'
			for (const frag of g.hicenzymefragment) {
				if (!frag.enzyme) throw '.enzyme missing for one element of hicenzymefragment[]'
				if (!frag.file) throw '.file missing for one element of hicenzymefragment[]'
				try {
					await utils.validate_tabixfile(path.join(serverconfig.tpmasterdir, frag.file))
				} catch (e) {
					throw 'Error with ' + frag.file + ': ' + e
				}
			}
		}

		if (g.blacklists) {
			// genome-level blacklisted region sources (e.g. consumed by GRIN2). Absolutize file
			// paths in place (kept server-side; clientcopy_genome exposes only name). Lenient:
			// an unreadable file is warned + dropped so a deployment missing a BED still boots.
			if (!Array.isArray(g.blacklists)) throw genomename + '.blacklists should be an array'
			const keptBlacklists = []
			for (const bl of g.blacklists) {
				if (!bl.name) throw genomename + ': .name missing for one element of blacklists[]'
				if (!bl.file) throw genomename + ': .file missing for one element of blacklists[]'
				bl.file = path.join(serverconfig.tpmasterdir, bl.file)
				try {
					await utils.file_is_readable(bl.file)
					keptBlacklists.push(bl)
				} catch (e) {
					console.warn(`[genome ${genomename}] blacklist '${bl.name}' skipped: ${e}`)
				}
			}
			g.blacklists = keptBlacklists
		}

		if (g.hicdomain) {
			if (!g.hicdomain.groups) throw '.groups{} missing from hicdomain'
			for (const groupname in g.hicdomain.groups) {
				const grp = g.hicdomain.groups[groupname]
				if (!grp.name) throw '.name missing from hicdomain ' + groupname
				if (!grp.sets) throw '.set{} missing from hicdomain ' + groupname
				for (const setname in grp.sets) {
					const hs = grp.sets[setname]
					if (!hs.name) throw '.name missing from hicdomain ' + groupname + ' > ' + setname
					if (!hs.file) throw '.file missing from hicdomain ' + groupname + ' > ' + setname
					hs.file = path.join(serverconfig.tpmasterdir, hs.file) // replace with full path, keep on server side
					try {
						await utils.validate_tabixfile(hs.file)
					} catch (e) {
						throw 'Error with ' + hs.file + ': ' + e
					}
				}
			}
		}

		if (!g.rawdslst) {
			// allow to have no ds
			continue
		}
		/*
		done everything except dataset
		*/
		g.datasets = {}
		for (const d of g.rawdslst) {
			let ds
			// wrap ds init execution in a try-catch, to not crash when at least 1 dataset loaded successfully
			try {
				/*
				for each raw dataset
				*/
				if (d.skip) {
					dsNotListed()
					continue
				}
				if (!d.name) throw 'a nameless dataset from ' + genomename
				if (dslabelFilter && !dslabelFilter?.includes(d.name)) continue
				if (g.datasets[d.name]) throw genomename + ' has duplicate dataset name: ' + d.name
				if (!d.jsfile) throw 'jsfile not available for dataset ' + d.name + ' of ' + genomename
				// as read before the datasets are loaded; a dataset whose claims cannot be used is not loaded,
				// and a function that its file exports is not called
				const claims = getEntryClaims(d)
				if (claims.claims == 'invalid') throw claims.reason
				// neither of two datasets whose claims have data folders that overlap is loaded
				const overlap = getClaimsOverlapError(d)
				if (overlap) throw overlap

				/*
					When using a Docker container, the mounted app directory
					may have an optional dataset directory, which if present
					will be symlinked to the app directory and potentially override any
					similarly named dataset js file that are part of the standard
					Proteinpaint packaged files[] 
				*/
				const dsFile = getDsFile(d.jsfile, serverconfig)
				const _ds = (await import(dsFile)).default
				ds =
					typeof _ds == 'function'
						? await _ds(common, { serverconfig, clinsig, dsHelpers })
						: typeof _ds?.default == 'function'
						? await _ds.default(common, { serverconfig, clinsig, dsHelpers })
						: _ds.default || _ds

				if (d.updateAttr) {
					utils.doUpdateAttr(ds, d.updateAttr)
					// do not re-update the attributes in case a dataset is reloaded, by itself without a full server restart
					if (ds.label) delete d.updateAttr
				}
				ds.noHandleOnClient = d.noHandleOnClient
				ds.label = d.name
				ds.genomename = genomename
				ds.genomeObj = g // this makes genome obj readily accessible to functions that already accepts ds obj as argument, avoid retrofit to add in additional genome obj argument
				g.datasets[ds.label] = ds
				// kept for the checks of a request, also when the dataset is then not loaded
				if (hasCredFor(ds.label, opts.credDslabels)) setHasCredentials(ds)
				// before init, to see the paths as the dataset file declares them; only logs, does not throw
				const fileKeys = trackDsFileKeys(ds)
				if (!fileKeys) dsNotListed()
				// the data folders of a dataset are those of its claims
				const pathListWarnings = setDsListEntries(
					ds,
					g,
					fileKeys,
					claims.claims == 'stated' ? claims.dataDirs : undefined
				)

				// populate possibly missing ds.init option values
				// retryMax or retryDelay override may be specified without the other
				ds.init = {
					...{ retryMax: 0, retryDelay: 1000 * 60 * 5 }, // default, 0 retry, every 5 minutes
					...(ds.init || {}), // overrides from dataset js file
					...(d.init || {}) // overrides from raw dataset entry in serverconfig, highest priority
				}
				// the health check reports ds.init{}: only the number, the server log has the entries
				if (pathListWarnings) ds.init.pathListWarnings = pathListWarnings
				else delete ds.init.pathListWarnings

				trackedDatasets.push(ds)
				// do this check after trackedDatasets.push so that datasets with auth requirement
				// but no provided creds can still be tracked with fatalError status, to be emitted
				// in app.ts processTrackedDs() and inform user about missing creds via log and optional slack notification
				const credError =
					getDataDirsError(ds, d, claims) ||
					getCredError(ds, opts, claims) ||
					getOutsideClaimsError(ds, genomename, opts, serverconfig)
				if (credError) {
					ds.init.status = 'fatalError'
					ds.init.fatalError = credError
					delete g.datasets[ds.label] // do not keep reference to this dataset since it will not be loaded
					// its entries leave the path list; the paths of its keys stay registered, see
					// getDatasetsOfPath() in tpFiles/registry.ts: these are only a reason to refuse, never to send
					removeGeneratedPaths(getListSource(ds))
					continue
				}

				ds.init.status = 'started'
				// initial attempt is awaited, so that the server startup logs/CI can summarize status
				if (ds.isMds3) await mds3_init.init(ds, g, totalRawDsLst)
				else if (ds.isMds) await mds_init(ds, g, d)
				else await initLegacyDataset(ds, g, serverconfig)
				// no error bubbled up to be caught, and there are no nonblocking step being performed, init is done
				if (ds.init.status == 'started') ds.init.status = 'done'
			} catch (e) {
				/*
					ds is undefined or only partially constructed when the error is thrown before or while
					the dataset js file is imported and evaluated, such as when its exported function throws.
					An untracked ds must therefore be replaced with a stub, so that
					- mayRetryInit() below does not crash on an undefined ds/ds.init, which would defeat this try-catch
					- the failure is still tracked and reported in the startup log, optional slack notification,
					  and the /healthcheck response, instead of the dataset silently disappearing
				*/
				if (!trackedDatasets.includes(ds)) {
					dsNotListed()
					// the error happened before the ds object was ready to be init'ed, so retrying init() against
					// it would not be meaningful; use a stub that fails without retries, and reuse the same label
					// so that mayRetryInit() also deletes any reference under g.datasets{}
					ds = {
						label: ds?.label || d.name,
						genomename,
						init: {
							retryMax: 0,
							retryDelay: 1000 * 60 * 5,
							fatalError: `did not load ${d.jsfile || d.name}: ${stringifyInitError(e)}`
						}
					}
					trackedDatasets.push(ds)
				}
				mayRetryInit(g, ds, d, e, totalRawDsLst)
				// a dataset that is not kept, or whose init ended in a failure, has no entries in the generated path
				// list; one that is retried keeps them
				if (g.datasets[ds.label] !== ds || endedInFailure.has(ds.init.status)) removeGeneratedPaths(getListSource(ds))
			}
		}
		delete g.rawdslst
	}
	if (!dslabelFilter) checkUnmatchedNegatedEntries()
	checkListEntriesOfDataDirs(serverconfig)
	return trackedDatasets
}

// returns the reason that a dataset is not loaded for its credentials, or an empty string
// claims: of the dataset entry, see tpFiles/claims.ts; its requiresAuthCred is read as the one of the dataset
function getCredError(ds, opts, claims) {
	const requiresAuthCred = ds.requiresAuthCred || (claims?.claims == 'stated' && claims.requiresAuthCred)
	if (requiresAuthCred && !hasCredFor(ds.label, opts.credDslabels)) {
		return ds.requiresAuthCred
			? `${ds.label} ds.requiresAuthCred is true but no credential provided`
			: `${ds.label} requiresAuthCred of its claims is true but no credential provided`
	}
	if (hasCredFor(ds.label, opts.unreadableCredDslabels))
		return `${ds.label}: an embedder key of its credentials is not '*', a host or a pattern of hosts`
	if (hasCredFor(ds.label, opts.noEmbedderCredDslabels))
		return `${ds.label}: its credentials have no embedder entry, add one under a route or remove the entry`
	return ''
}

// Returns the reason that a dataset with credentials is not loaded for the paths of its keys, or an empty
// string: each such path must be its own by the claims of the datasets, which is in a data folder of its
// claims or shared with it by the claims of another dataset, see getKeyPathsOutsideClaims(). This is
// before the init of the dataset, so it is not asked of a path that the dataset adds during its init.
// The reason is given to the health check and names no path; the message of the server has one of them.
function getOutsideClaimsError(ds, genome, opts, serverconfig) {
	if (!hasCredFor(ds.label, opts.credDslabels)) return ''
	const outside = getKeyPathsOutsideClaims(ds, { genome, dslabel: ds.label }, serverconfig)
	if (!outside.length) return ''
	const reason = `it has credentials, and ${outside.length} of the paths of its keys are not its own by the claims of the datasets`
	console.warn(`!!! ${genome}/${ds.label} is not loaded: ${reason}, such as "${outside[0]}"`)
	return `${ds.label}: ${reason}, see the messages of the server`
}

// the init status of a dataset that failed and is not retried, as set by mayRetryInit()
const endedInFailure = new Set(['fatalError', 'zeroRetries'])

/*
	serialize an init error for the startup log, optional slack notification, and /healthcheck response.
	JSON.stringify() alone emits '{}' for an Error instance, which would report a failed dataset
	without its cause; note that ds init code may also throw a string or a {error} object
*/
function stringifyInitError(e) {
	if (typeof e == 'string') return e
	if (typeof e?.error == 'string') return e.error
	if (typeof e?.message == 'string') return e.message
	try {
		// JSON.stringify() returns undefined for an undefined value, fallback to String()
		return JSON.stringify(e) ?? String(e)
	} catch {
		// e may have a circular reference
		return String(e)
	}
}

function mayRetryInit(g, ds, d, e, totalRawDsLst) {
	// if initial attempt fails, can stop or retry
	const gdlabel = `${g.label}/${ds.label}`
	console.log(`Init error with ${gdlabel}`)

	if (serverconfig.features.mustExitPendingValidation) {
		/* 
			start special handling of datasets with recoverable error and active retries
			!!! during server validation only !!!
		*/
		if (ds.init?.recoverableError) {
			console.log(ds.init)
			return // do not throw; must not block validation of other datasets and continuing to server startup
		}
		if (e?.status == 'recoverableError') {
			console.log(e)
			return // do not throw; must not block validation of other datasets and continuing to server startup
		}
		/* end special handling */

		// A dataset-specific fatal error must NOT throw/abort validation or server startup — it applies
		// to this one dataset only. Record it like the normal fatalError path below (drop from genomes,
		// status=fatalError, reported by app.ts processTrackedDs() in the startup log, optional slack
		// notification, and /healthcheck) and return early WITHOUT entering the retry loop: during
		// validation we exit as soon as possible, and retries are pointless since `validate` exits
		// immediately after. processTrackedDs() still exits the process when NO dataset loaded
		// successfully, which is the real server-wide failure that should fail validation/rollout.
		// Only remove the genome's entry when it is THIS dataset, or when the existing entry is an
		// untracked, partially-constructed object. A duplicate d.name can leave g.datasets[ds.label]
		// pointing at a DIFFERENT, already-loaded dataset while this failure is a stub created for the
		// duplicate (see the try/catch above); deleting it would drop a routable, done dataset from the
		// genome even though it stays tracked as done, so the server would report success for a dataset
		// it can no longer serve.
		const existing = g.datasets[ds.label]
		if (existing === ds || !trackedDatasets.includes(existing)) delete g.datasets[ds.label]
		ds.init.status = 'fatalError'
		if (!ds.init.error) ds.init.error = stringifyInitError(e)
		return
	}

	if (e) console.trace(e)

	if (!ds.init.recoverableError && !utils.nonFatalStatus.has(ds.init.status) && !utils.nonFatalStatus.has(e?.status)) {
		// forget datasets that did not load or cannot be loaded with retries — but only remove the
		// genome's entry when it is THIS dataset, or when the existing entry is an untracked, partially-
		// constructed object. A duplicate d.name can leave g.datasets[ds.label] pointing at a different,
		// already-loaded dataset while this failure is a stub created for the duplicate (see the try/catch
		// above); deleting it would drop a routable, done dataset while the server still reports success.
		const existing = g.datasets[ds.label]
		if (existing === ds || !trackedDatasets.includes(existing)) delete g.datasets[ds.label]
	}

	if (ds.init.fatalError) {
		// will not be able to recover even with retries.
		// NOTE: a failed dataset must not crash the server, even when it is the only configured
		// dataset; the failure is reported in the startup log, optional slack notification, and
		// the /healthcheck response. app.ts processTrackedDs() still exits the process when NO
		// dataset loaded successfully, in order to trigger a deployment rollback.
		ds.init.status = `fatalError`
		if (!ds.init.error) ds.init.error = stringifyInitError(e)
		return
	}
	if (!ds.init.retryMax) {
		// default ds.init.retryMax is 0, assumes that
		// most dataset init errors are not recoverable, unless overriden
		ds.init.status = `zeroRetries`
		if (!ds.init.error) ds.init.error = stringifyInitError(e)
		return
	}
	console.log(`${gdlabel} recoverableError:`, ds.init.recoverableError)
	ds.init.status = `recoverableError` // needed by app processTrackedDs() to summarize init status
	delete ds.init.recoverableError // info only, should not be present at the beginning of retries

	// This loop is NOT awaited on, so that it doesn't block subsequent datasets from loading
	let currentRetry = 0
	// true while an attempt runs, which may take longer than the delay: two attempts must not run at the same time
	let retrying = false
	const interval = setInterval(async () => {
		if (retrying) return
		retrying = true
		currentRetry++
		ds.init.currentRetry = currentRetry
		try {
			console.log(`Retrying ${gdlabel} init(), attempt #${currentRetry} ...`)
			if (ds.isMds3) await mds3_init.init(ds, g, totalRawDsLst)
			else if (ds.isMds) await mds_init(ds, g, d)
			else await initLegacyDataset(ds, g, serverconfig)
			// as long as no error bubbles up to here, the retry is considered successful
			clearInterval(interval)
			if (!ds.init.status) ds.init.status = 'done'
		} catch (e) {
			if (ds.init.status != 'recoverableError' && !ds.init.recoverableError && !utils.isRecoverableError(e)) {
				const msg = `${gdlabel} fatal error: stopping retry${ds.init?.fatalError ? ': ' + ds.init?.fatalError : ''} [${
					e?.error || e
				}]`
				console.log(msg)
				clearInterval(interval) // cancel since retrying will not change the outcome
				ds.init.status = 'fatalError'
				removeGeneratedPaths(getListSource(ds))
				if (!ds.init.error) ds.init.error = msg // to be reported by health.ts getStat()
				if (serverconfig.slackWebhookUrl) {
					// must catch, an unhandled rejection from a failed slack post would crash the server
					sendMessageToSlack(
						serverconfig.slackWebhookUrl,
						`\n${serverconfig.URL}: ${msg}`,
						getSlackHashFile(serverconfig, cachedir)
					).catch(console.log)
				}
				// NOTE: the server is not crashed here, even when this is the only configured dataset,
				// the failed status is reported in the /healthcheck response instead
			} else {
				console.warn(
					`${gdlabel} init() failed. Retrying in ${Math.round(ds.init.retryDelay / 1000)} second(s) ... (${
						ds.init.retryMax - currentRetry
					} attempts left)`
				)
				if (currentRetry >= ds.init.retryMax) {
					clearInterval(interval) // cancel retries
					const msg = `Max retry attempts for ${gdlabel} reached. Failing with error:`
					console.error(msg)
					if (ds.init.errorCallback) ds.init.errorCallback(e)
					else {
						// allow to fail silently to not affect other loaded datasets
						console.log(e)
					}
					if (serverconfig.slackWebhookUrl) {
						// must catch, an unhandled rejection from a failed slack post would crash the server
						sendMessageToSlack(
							serverconfig.slackWebhookUrl,
							`\n${serverconfig.URL}: ${msg}`,
							getSlackHashFile(serverconfig, cachedir)
						).catch(console.log)
					}
					// retries are exhausted and cancelled, so this must not be reported as an active
					// retry by app.ts processTrackedDs() and the /healthcheck response
					ds.init.status = `fatalError`
					removeGeneratedPaths(getListSource(ds))
					if (!ds.init.error) ds.init.error = `${msg} ${stringifyInitError(e)}`
					return
				}

				ds.init.status = `recoverableError`
				delete ds.init.recoverableError // should not be present at the beginning of retries
			}
		} finally {
			retrying = false
		}
	}, ds.init.retryDelay)
}
