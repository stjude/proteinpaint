import fs from 'fs'
import path from 'path'
import { toListEntry, addGeneratedPaths, getListSource } from './pathList.ts'
import { addDsDeclaredPaths } from './registry.ts'
import type { TpFileKind } from '#types'

/*
Tracks which dataset keys hold a file or folder path under serverconfig.tpmasterdir.

- dsFileKeys{} is the one table of these keys, for all datasets. A dataset file does not list its paths again.
- dsExcludedKeys{} lists the keys that are named like a path key and are left out of dsFileKeys{}, with the reason.
- walkDsFileKeys() resolves the table on a loaded dataset object, and reports the string values under a key
  named like a path key that are in neither table.
- server/test/dsFileKeys.json is emitted from the tables when the server is launched in debugmode, and is
  git-tracked, so that a change to how a key is classified is visible in code review. See
  server/src/tpFiles/test/dsFileKeys.unit.spec.ts.

Key path syntax
- segments are joined by "."
- "[]" after a segment is any element of an array, such as "cohort.matrixplots.plots[].file"
- "*" is any one key of a map-like object, such as "queries.singleSampleGbtk.*.folder"
- dsRootAliases{} lists the root keys that init moves under another key; the key paths of the target apply to them
- a key path is matched from the dataset root. An exact segment is preferred over "*".

The generated path list, see tpFiles/pathList.ts and getListEntries(), has the paths of every loaded dataset
under the keys of dsFileKeys{} with access "download", and under those with access "route" whose path the
client requests from a route that takes a file path, see DsFileKey.pathCheck. A key with access "init", or with
access "route" and another pathCheck, gives no entry. A key with dir=true is a folder, whose entry stands for every path under
it; any other key is one file. genomeFileKeys{} is the same table for the genome files in server/genome/.

To add a dataset key that holds a tp path: add its key path here with the access, and for "route" the pathCheck,
that match how the server reads it, relaunch the server in debugmode to regenerate dsFileKeys.json, and commit
both.
*/

/**
- download: the file may be sent as is by the termdb/file route, see tpFiles/registry.ts: with a nameKey, when
  requested by the name of its entry or by its path; without one, when requested by its path, or by a path
  under it as a folder
- route: read by the route of its data type, such as by sample name or by genomic range; the content is parsed
  or filtered before it is sent
- init: read at dataset init only, into memory or a db connection
*/
export type DsFileKeyAccess = DsFileKey['access']

/**
For a key with access "route": how the path of the key, or a path under it, is checked for a request. Only a
path that the client requests from a route that takes a file path needs an entry in the generated path list.
- server: a route of the dataset makes a path from the value, such as by joining a sample name to the folder,
  and checks it by the path rules without the path list. The key gives no entry in the list, so that only
  that route reads under the folder.
- client: the server gives the path to the client, such as in a dataset config or in the response of a route,
  and the client requests the file by that path from a route that checks it with the path list, such as a
  track route
- none: the file is read only by the code of its own dataset, by the value in the dataset, without a path check
  for a request. The key gives no entry in the list, as a key with access "init".
*/
export type DsFilePathCheck = 'server' | 'client' | 'none'

/** A key that holds the path of a file or folder: its access says which of these objects it is */
export type DsFileKey = DsDownloadKey | DsRouteKey | DsInitKey

/** A file that the termdb/file route sends, see tpFiles/fileRequest.ts */
export type DsDownloadKey = DsFileKeyCommon & {
	access: 'download'
	/** what kind of file this is */
	kind: TpFileKind
	/** the sibling key whose value names the entry, such as "name" in plots[]; the file may then be
	requested by that name */
	nameKey?: string
	/** the sibling key that, with the value true, lets the file be sent without the login of the dataset, see
	tpFiles/fileRequest.ts. Any other value of the sibling, or none, keeps the login. */
	skipLoginKey?: string
}

/** A file that is read for a request */
export type DsRouteKey = DsFileKeyCommon & {
	access: 'route'
	pathCheck: DsFilePathCheck
}

/** A file that is read when the genome or dataset is loaded */
export type DsInitKey = DsFileKeyCommon & {
	access: 'init'
}

type DsFileKeyCommon = {
	/** true when the value is a folder; without it, the value is one file */
	dir?: true
	/** true when the value is a file path with the {chr} placeholder, for one file per chromosome */
	template?: true
	/** which dataset formats the key applies to; without it, to mds3 datasets */
	dsTypes?: DsType[]
}

export type DsType = 'mds3' | 'mds' | 'legacy'

/** A path that a dataset has under a key: its access says which of these objects it is, as for the key */
export type DsFileEntry = DsDownloadEntry | DsRouteEntry | DsInitEntry

export type DsDownloadEntry = DsFileEntryCommon & {
	access: 'download'
	kind: TpFileKind
	/** the value of the nameKey sibling */
	name?: string
	/** true when the skipLoginKey sibling is true */
	skipLogin?: true
}

export type DsRouteEntry = DsFileEntryCommon & {
	access: 'route'
	pathCheck: DsFilePathCheck
}

export type DsInitEntry = DsFileEntryCommon & {
	access: 'init'
}

type DsFileEntryCommon = {
	/** the key path in dsFileKeys{} */
	keyPath: string
	/** where the value is in this dataset, such as "cohort.matrixplots.plots[0].file" */
	dsPath: string
	/** the value in the dataset */
	value: string
	/** true when the value is a folder */
	isDir?: true
	/** true when the value has the {chr} placeholder */
	isTemplate?: true
}

export type DsFileKeysResult = {
	entries: DsFileEntry[]
	/** key paths with a string value under a key named like a path key, that are in neither table;
	array indices are replaced by "[]" */
	unclassified: string[]
	/** true when the dataset object was too large to visit in full */
	truncated?: boolean
}

const mds: DsType[] = ['mds']
const legacy: DsType[] = ['legacy']

/** Each key is classified from the code that reads it, which the comment of its group names. */
export const dsFileKeys: { [keyPath: string]: DsFileKey } = {
	/*** cohort ***/
	// sqlite db, connected to at init: termdb.server.init.ts
	'cohort.db.file': { access: 'init' },
	// json checked at init: termdb.matrix.ts mayInitiateMatrixplots(), mayInitiateNumericDictionaryTermplots();
	// and sent by plot name: routes/termdb.file.ts
	'cohort.matrixplots.plots[].file': { access: 'download', kind: 'matrixPlot', nameKey: 'name' },
	'cohort.termdb.numericDictTermCluster.plots[].file': {
		access: 'download',
		kind: 'numericDictTermClusterPlot',
		nameKey: 'name'
	},
	// folders of saved mass app sessions, which a link names by path: routes/termdb.file.ts
	'cohort.massSessionDirs[].dir': { access: 'download', kind: 'massSession', dir: true, skipLoginKey: 'skipLogin' },
	// parsed on the first request of a plot: routes/termdb.sampleScatter.ts
	'cohort.scatterplots.plots[].file': { access: 'route', pathCheck: 'none' },
	'cohort.scatterplots.bySample.foldername': { access: 'route', pathCheck: 'none', dir: true },
	// folder given to the R script of each request: routes/burden.ts
	'cohort.cumburden.dir': { access: 'route', pathCheck: 'none', dir: true },
	// sqlite db, connected to at init: mds3.init.js
	'cohort.cumburden.db.file': { access: 'init' },
	// parsed on the first request: bulk.mset.js
	'cohort.mutationset[].snvindel': { access: 'route', pathCheck: 'none' },
	'cohort.mutationset[].cnv': { access: 'route', pathCheck: 'none' },
	'cohort.mutationset[].fusion': { access: 'route', pathCheck: 'none' },
	'cohort.mutationset[].sv': { access: 'route', pathCheck: 'none' },
	'cohort.mutationset[].svjson': { access: 'route', pathCheck: 'none' },
	'cohort.mutationset[].itd': { access: 'route', pathCheck: 'none' },
	'cohort.mutationset[].deletion': { access: 'route', pathCheck: 'none' },
	'cohort.mutationset[].truncation': { access: 'route', pathCheck: 'none' },
	// rules read at init: driverRank/kb.ts
	'driverKb.file': { access: 'init' },

	/*** filesByPath: files that the client requests by their path ***/
	// json sent as a whole file: routes/termdb.file.ts
	'filesByPath.jsonFiles[]': { access: 'download', kind: 'json' },
	// an image sent as a whole file: routes/termdb.file.ts
	'filesByPath.imageFiles[]': { access: 'download', kind: 'image' },
	// read by the track route of the type of the track, see tpFiles/trackRoute.ts
	'filesByPath.trackFiles[]': { access: 'route', pathCheck: 'client' },
	'filesByPath.trackDirs[]': { access: 'route', pathCheck: 'client', dir: true },

	/*** queries: genomic range queries, mds3.init.js ***/
	'queries.snvindel.byrange.bcffile': { access: 'route', pathCheck: 'none' },
	'queries.snvindel.byrange.chr2bcffile.*': { access: 'route', pathCheck: 'none' },
	'queries.snvindel.byrange.bcfMafFile.bcffile': { access: 'route', pathCheck: 'none' },
	'queries.snvindel.byrange.bcfMafFile.maffile': { access: 'route', pathCheck: 'none' },
	'queries.svfusion.byrange.file': { access: 'route', pathCheck: 'none' },
	'queries.svfusion.byname.file': { access: 'route', pathCheck: 'none' },
	// png files by event prefix: routes/termdb.mds3.eventImage.ts
	'queries.svfusion.eventImages.folder': { access: 'route', pathCheck: 'none', dir: true },
	'queries.cnv.file': { access: 'route', pathCheck: 'none' },
	'queries.itd.file': { access: 'route', pathCheck: 'none' },
	// j2/validate.ts, routes/termdb.diffSplice.ts, j2/sampleEvents.ts
	'queries.junction.file': { access: 'route', pathCheck: 'none' },
	'queries.junction.cluster.file': { access: 'route', pathCheck: 'none' },
	'queries.junction.sampleEvents.folder': { access: 'route', pathCheck: 'server', dir: true },
	// by the name of the track: routes/tkld.ts, routes/termdb.mds3.ld.ts
	'queries.ld.tracks[].file': { access: 'route', pathCheck: 'none' },
	// json read into facets[] at init, and the key is then deleted
	'queries.trackLst.jsonFile': { access: 'init' },

	/*** queries: matrices queried by gene, sample or region ***/
	// routes/termdb.cluster.ts, routes/termdb.topVariablyExpressedGenes.ts
	'queries.geneExpression.file': { access: 'route', pathCheck: 'none' },
	'queries.isoformExpression.file': { access: 'route', pathCheck: 'none' },
	'queries.ssGSEA.file': { access: 'route', pathCheck: 'none' },
	// mds3.init.js, utils/methylationMatrix.ts, diffMeth/dmCache.ts
	'queries.dnaMethylation.file': { access: 'route', pathCheck: 'none' },
	// a path template with {chr}
	'queries.dnaMethylation.cpgByChr': { access: 'route', pathCheck: 'none', template: true },
	'queries.dnaMethylation.promoter.file': { access: 'route', pathCheck: 'none' },
	'queries.dnaMethylation.elements.*.file': { access: 'route', pathCheck: 'none' },
	// read at init: routes/termdb.methylationLinks.ts
	'queries.dnaMethylation.expressionLinks.file': { access: 'init' },
	'queries.dnaMethylation.expressionLinks.valuesFile': { access: 'init' },
	'queries.dnaMethylation.expressionLinks.subsetFile': { access: 'init' },
	// given to the link scan of a request
	'queries.dnaMethylation.expressionLinks.scan.file': { access: 'route', pathCheck: 'none' },
	// routes/termdb.DE.ts
	'queries.rnaseqGeneCount.file': { access: 'route', pathCheck: 'none' },
	'queries.isoformExpressionCount.file': { access: 'route', pathCheck: 'none' },
	// mds3.init.js
	'queries.metaboliteIntensity.file': { access: 'route', pathCheck: 'none' },
	// sqlite db, connected to at init: routes/termdb.proteome.ts
	'queries.proteome.dbfile': { access: 'init' },
	// read and filtered per request: routes/termdb.proteome.ts, termdb.bubbleHeatmap.ts and others
	'queries.proteome.organisms.*.assays.*.cohorts.*.DAPfile': { access: 'route', pathCheck: 'none' },
	// the path is in the termdb config of the client, which requests the image by its path: routes/termdb.file.ts
	'queries.proteome.organisms.*.assays.*.cohorts.*.qcFigures[].file': { access: 'download', kind: 'image' },
	// a tsv by ranking key: routes/termdb.geneRanking.ts
	'queries.geneRanking.rankings.*': { access: 'route', pathCheck: 'none' },

	/*** queries: by sample ***/
	// routes/termdb.singleSampleMutation.ts
	'queries.singleSampleMutation.folder': { access: 'route', pathCheck: 'server', dir: true },
	// mds3.load.js
	'queries.singleSampleGenomeQuantification.*.folder': { access: 'route', pathCheck: 'none', dir: true },
	'queries.singleSampleGbtk.*.folder': { access: 'route', pathCheck: 'client', dir: true },
	// brainImaging/brainImaging.ts, brainImaging/brainImagingSamples.ts; samples is a folder
	'queries.NIdata.references.*.referenceFile': { access: 'route', pathCheck: 'none' },
	'queries.NIdata.references.*.samples': { access: 'route', pathCheck: 'none', dir: true },
	// brainImaging/brainImaging.ts, and checked at init in mds3.init.js; a folder
	'queries.NIdata.references.*.projections': { access: 'route', pathCheck: 'none', dir: true },
	// read at init: mds3.init.js
	'queries.NIdata.references.*.centerOfMass.file': { access: 'init' },
	// read at init: routes/termdb.swimmer.ts
	'queries.swimmer.rangeFile': { access: 'init' },
	'queries.swimmer.pointFile': { access: 'init' },
	// read at init: routes/termdb.chemicalSensitivity.ts
	'queries.chemicalSensitivity.file': { access: 'init' },
	'queries.chemicalSensitivity.doseResponseFolder': { access: 'init', dir: true },
	'queries.chemicalSensitivity.moleculeImageFolder': { access: 'init', dir: true },
	// routes/termdb.sampleImages.ts
	'queries.images.folder': { access: 'route', pathCheck: 'none', dir: true },
	// routes/termdb.wsiBySample.ts, routes/wsitiles.ts, routes/visium.ts
	'queries.w2.folder': { access: 'route', pathCheck: 'none', dir: true },
	'queries.w2.wsiFolder': { access: 'route', pathCheck: 'none', dir: true },
	'queries.w2.sequenceFolder': { access: 'route', pathCheck: 'none', dir: true },

	/*** queries.singleCell: singleCell/ ***/
	'queries.singleCell.data.plots[].folder': { access: 'route', pathCheck: 'none', dir: true },
	'queries.singleCell.geneExpression.folder': { access: 'route', pathCheck: 'none', dir: true },
	// read at init: singleCell/validateLR.ts
	'queries.singleCell.LR.interactionFile': { access: 'init' },
	'queries.singleCell.LR.groupFile': { access: 'init' },
	'queries.singleCell.LR.folder': { access: 'route', pathCheck: 'none', dir: true },
	// a matrix file by feature type: singleCell/validateLR.ts, singleCell/diffLRRoute.ts
	'queries.singleCell.LR.matrix.*': { access: 'route', pathCheck: 'none' },
	// the separate set of the spatial samples, read as LR; it has no matrix
	'queries.singleCell.spatialLR.interactionFile': { access: 'init' },
	'queries.singleCell.spatialLR.groupFile': { access: 'init' },
	'queries.singleCell.spatialLR.folder': { access: 'route', pathCheck: 'none', dir: true },
	// the route of a sample checks that its image exists, and the client requests it by path:
	// routes/termdb.file.ts
	'queries.singleCell.images.folder': { access: 'download', kind: 'image', dir: true },
	'queries.singleCell.pseudobulk.*.*.folder': { access: 'route', pathCheck: 'none', dir: true },

	/*** the mds format: mds.init.js, mds.svcnv.js and the other mds.*.js ***/
	'cohort.files[].file': { access: 'init', dsTypes: ['mds', 'legacy'] },
	'cohort.mutation_signature.sets.*.samples.file': { access: 'init', dsTypes: mds },
	'assayAvailability.file': { access: 'init', dsTypes: mds },
	'gene2mutcount.dbfile': { access: 'init', dsTypes: mds },
	'sampleAssayTrack.file': { access: 'init', dsTypes: mds },
	// a table of the file of each sample, read at init
	'singlesamplemutationjson.file': { access: 'init', dsTypes: mds },
	// tracks of the types mdssvcnv, mdsjunction, mdscnv, and gene numeric queries
	'queries.*.file': { access: 'route', pathCheck: 'none', dsTypes: mds },
	// the type mdsvcf
	'queries.*.tracks[].file': { access: 'route', pathCheck: 'none', dsTypes: mds },
	'queries.*.singlesamples.tablefile': { access: 'init', dsTypes: mds },

	/*** the legacy format: initLegacyDataset.js, routes/dsdata.ts ***/
	dbfile: { access: 'init', dsTypes: legacy },
	'queries[].vcffile': { access: 'route', pathCheck: 'none', dsTypes: legacy },
	'queries[].dsblocktracklst[].file': { access: 'route', pathCheck: 'none', dsTypes: legacy }
}

/** Key paths that are named like a path key and are left out of dsFileKeys{}, each with the reason: the value is
not a path under tpmasterdir, or no server code reads it. They apply to all dataset formats. */
export const dsExcludedKeys: { [keyPath: string]: string } = {
	'dataDirs[]': 'not read as a path: the data folders of a dataset are those of its claims, see tpFiles/claims.ts',
	'cohort.db.file_fullpath': 'an absolute path, used in place of cohort.db.file',
	'cohort.cumburden.bootsubdir': 'a folder name under cohort.cumburden.dir',
	'cohort.cumburden.files.*': 'a file name under cohort.cumburden.dir',
	'queries.singleCell.data.plots[].fileSuffix': 'a suffix of the file name of a sample',
	'queries.singleCell.LR.fileSuffix': 'a suffix of the file name of a sample',
	'queries.singleCell.spatialLR.fileSuffix': 'a suffix of the file name of a sample',
	'queries.singleCell.images.fileName': 'a file name under the folder of a sample',
	'queries.w2.tiffFileSuffix': 'a suffix of a file name',
	'queries.w2.spatialDataFileSuffix': 'a suffix of a file name',
	'queries.singleCell.metaResults[].file': 'not read by the server',
	'queries.singleCell.metaResults[].geneExpFile': 'not read by the server',
	'cohort.termdb.dictionary.source.file': 'not read by the server',
	'cohort.termdb.termCollections[].plots[].file': 'not read by the server',
	'cohort.termdb.plotConfigByCohort.*.report.sections[].plots[].file': 'not read by the server',
	'__mmrf.tpmasterdir': 'a copy of serverconfig.tpmasterdir'
}

/** Keys of the root of an mds3 dataset that init moves under another key, with the key path that they are moved
to: validate_termdb() in mds3.init.js, mayInitiateScatterplots() in routes/termdb.sampleScatter.ts. The walker
runs before init, and applies the key paths of the target to what is under the root key, so that
"termdb.numericDictTermCluster.plots[].file" is resolved by "cohort.termdb.numericDictTermCluster.plots[].file". */
export const dsRootAliases: { [rootKey: string]: string } = {
	termdb: 'cohort.termdb',
	scatterplots: 'cohort.scatterplots'
}

/** a key that may hold a path: its name has file, folder or dir, in any case, such as bcffile or wsiFolder;
"profile" in a name does not count, such as profileForms */
function isPathKey(key: string): boolean {
	return /file|folder|dir/i.test(key.replace(/profile/gi, ''))
}
// keys of the dataset root that are set by the server and refer to objects outside the dataset
// claims: of a dataset object that is the module.exports of its file, read by tpFiles/claims.ts
const skippedRootKeys = new Set(['genomeObj', '__fileKeys', 'claims'])
const maxDepth = 20
const maxVisited = 200000

type Trie = { children: Map<string, Trie>; keyPath?: string; excluded?: boolean }

function parseKeyPath(keyPath: string): string[] {
	const segments: string[] = []
	for (const s of keyPath.split('.')) {
		if (s.endsWith('[]')) segments.push(s.slice(0, -2), '[]')
		else segments.push(s)
	}
	return segments
}

function getDsType(ds: any): DsType {
	return ds.isMds3 ? 'mds3' : ds.isMds ? 'mds' : 'legacy'
}

type Tables = {
	fileKeys: { [keyPath: string]: DsFileKey }
	excludedKeys: { [keyPath: string]: string }
	rootAliases?: { [rootKey: string]: string }
	/** true to apply every key of fileKeys{}, whatever its dsTypes and the format of the object */
	allTypes?: boolean
	/** keys of the root that are not visited */
	skippedRootKeys?: string[]
}

// the tables as a tree of key path segments, made once per dataset format
const tries = new Map<DsType, Trie>()
function getTrie(dsType: DsType, tables?: Tables): Trie {
	if (!tables) {
		if (!tries.has(dsType)) tries.set(dsType, makeTrie(dsType, { fileKeys: dsFileKeys, excludedKeys: dsExcludedKeys }))
		return tries.get(dsType) as Trie
	}
	return makeTrie(dsType, tables)
}

function makeTrie(dsType: DsType, tables: Tables): Trie {
	const root: Trie = { children: new Map() }
	const add = (keyPath: string, excluded: boolean) => {
		let node = root
		for (const s of parseKeyPath(keyPath)) {
			if (!node.children.has(s)) node.children.set(s, { children: new Map() })
			node = node.children.get(s) as Trie
		}
		node.keyPath = keyPath
		node.excluded = excluded
	}
	for (const [keyPath, k] of Object.entries(tables.fileKeys)) {
		if (tables.allTypes || (k.dsTypes || ['mds3']).includes(dsType)) add(keyPath, false)
	}
	// an excluded key applies to all dataset formats
	for (const keyPath in tables.excludedKeys) add(keyPath, true)
	return root
}

function isPlainObject(v: any): boolean {
	if (!v || typeof v != 'object') return false
	const proto = Object.getPrototypeOf(v)
	return proto === Object.prototype || proto === null
}

/**
Resolves dsFileKeys{} on a dataset object, and finds the path-like keys that are not classified.
Only plain objects and arrays are visited: not functions, Map, Set, buffers or class instances such as a
db connection. It reads the dataset and does not change it.
tables: optional, to use in place of dsFileKeys{} and dsExcludedKeys{}, such as in a test
*/
export function walkDsFileKeys(ds: any, tables?: Tables): DsFileKeysResult {
	const entries: DsFileEntry[] = []
	const unclassified = new Set<string>()
	const result: DsFileKeysResult = { entries, unclassified: [] }
	if (!isPlainObject(ds)) return result
	const fileKeys = tables?.fileKeys || dsFileKeys
	const dsType = getDsType(ds)
	const root = getTrie(dsType, tables)
	// the table positions of the key path that a root key is moved to at init
	const aliasNodes = new Map<string, Trie[]>()
	if (dsType == 'mds3') {
		for (const [rootKey, keyPath] of Object.entries(tables ? tables.rootAliases || {} : dsRootAliases)) {
			let nodes = [root]
			for (const segment of parseKeyPath(keyPath)) nodes = matchSegment(nodes, segment)
			aliasNodes.set(rootKey, nodes)
		}
	}
	// the objects that contain the current value, to not follow a cyclic reference. An object that is
	// referenced under two keys is visited under each, since it holds a path for each
	const ancestors = new Set<object>()
	let visited = 0

	/*
		value: the current value
		dsPath: its path in the dataset, with array indices
		normPath: the same, with [] for an array index
		nodes: the table positions that match the path so far
		underPathKey: true when the key of this value is path-like, or when the value is directly in an object
			or array with such a key, such as the values of chr2bcffile{}
		parent: the closest object that contains the value, to read a nameKey sibling from
	*/
	function visit(
		value: any,
		dsPath: string,
		normPath: string,
		nodes: Trie[],
		underPathKey: boolean,
		parent: any,
		depth: number
	) {
		if (typeof value == 'string') {
			// an exact key path is preferred over one with a wildcard: nodes[] is ordered that way
			const node = nodes.find(n => n.keyPath)
			if (node?.keyPath) {
				if (node.excluded || !value) return
				entries.push(toEntry(fileKeys[node.keyPath], { keyPath: node.keyPath, dsPath, value }, parent))
			} else if (underPathKey && value) {
				unclassified.add(normPath)
			}
			return
		}
		if (!value || typeof value != 'object') return
		if (ancestors.has(value)) return
		if (depth >= maxDepth || ++visited > maxVisited) {
			result.truncated = true
			return
		}
		if (!Array.isArray(value) && !isPlainObject(value)) return
		ancestors.add(value)
		visitChildren(value, dsPath, normPath, nodes, underPathKey, parent, depth)
		ancestors.delete(value)
	}

	function visitChildren(
		value: any,
		dsPath: string,
		normPath: string,
		nodes: Trie[],
		underPathKey: boolean,
		parent: any,
		depth: number
	) {
		if (Array.isArray(value)) {
			const next = matchSegment(nodes, '[]')
			for (let i = 0; i < value.length; i++) {
				const v = value[i]
				// a string element is a path only when the array is under a path-like key or in the table
				if (typeof v == 'string' ? !underPathKey && !next.length : !v || typeof v != 'object') continue
				visit(v, `${dsPath}[${i}]`, `${normPath}[]`, next, underPathKey && typeof v == 'string', parent, depth + 1)
			}
			return
		}
		for (const key of Object.keys(value)) {
			if (!dsPath && (skippedRootKeys.has(key) || tables?.skippedRootKeys?.includes(key))) continue
			const v = value[key]
			if (typeof v != 'string' && (!v || typeof v != 'object')) continue
			const next = matchSegment(nodes, key)
			if (!dsPath && aliasNodes.has(key)) next.push(...(aliasNodes.get(key) as Trie[]))
			const pathLike = isPathKey(key) || (underPathKey && typeof v == 'string')
			if (typeof v == 'string' && !pathLike && !next.some(n => n.keyPath)) continue
			const p = dsPath ? `${dsPath}.${key}` : key
			const np = normPath ? `${normPath}.${key}` : key
			visit(v, p, np, next, pathLike, value, depth + 1)
		}
	}

	visit(ds, '', '', [root], false, null, 0)
	result.unclassified = [...unclassified].sort()
	return result
}

// the table positions after one more segment: those of the exact segment first, then those of a wildcard
function matchSegment(nodes: Trie[], segment: string): Trie[] {
	const next: Trie[] = []
	for (const n of nodes) {
		const c = n.children.get(segment)
		if (c) next.push(c)
	}
	if (segment != '[]') {
		for (const n of nodes) {
			const c = n.children.get('*')
			if (c) next.push(c)
		}
	}
	return next
}

/** Calls walkDsFileKeys() once for a dataset at init, keeps the result at ds.__fileKeys, and logs a warning for
unclassified keys. It never throws, so that it cannot stop a dataset from loading. */
export function trackDsFileKeys(ds: any): DsFileKeysResult | undefined {
	try {
		const result = walkDsFileKeys(ds)
		// not enumerable, so that code that iterates or copies the dataset does not see it
		Object.defineProperty(ds, '__fileKeys', { value: result, enumerable: false, configurable: true, writable: true })
		if (result.unclassified.length) {
			console.warn(
				`!!! ${ds.genomename}/${ds.label}: dataset keys named like a file path are not in server/src/tpFiles/dsFileKeys.ts:\n` +
					result.unclassified.map(k => `    ${k}`).join('\n')
			)
		}
		return result
	} catch (e) {
		console.warn(`!!! ${ds?.label}: cannot track the dataset file keys:`, e)
	}
}

/**
The genome keys that hold a file path under tpmasterdir, for the genome objects of server/genome/ after the
overrides of serverconfig.genomes[] are applied. Same syntax and meaning as dsFileKeys{}; dsTypes does not apply.
The track routes read the gene and annotation tracks of a genome by the path that the client sends back, so
the paths of the keys with pathCheck "client" are entries of the generated path list as well.
*/
export const genomeFileKeys: { [keyPath: string]: DsFileKey } = {
	// the reference sequence, read by region: utils.js get_fasta()
	genomefile: { access: 'route', pathCheck: 'none' },
	// sqlite dbs, connected to at init: initGenomesDs.js
	'genedb.dbfile': { access: 'init' },
	'proteindomain.dbfile': { access: 'init' },
	'repeatmasker.dbfile': { access: 'init' },
	'termdbs.*.cohort.db.file': { access: 'init' },
	// bigBed, read by region or by name: routes/snp.ts
	'snp.bigbedfile': { access: 'route', pathCheck: 'none' },
	// the native tracks, which the client requests by path from the track routes: bedj.js
	'tracks[].file': { access: 'route', pathCheck: 'client' },
	// the other keys of a track that hold a file path, as trackFileKeys: the overlay file of a hic track, the
	// second file of a junction track of the mds format, and the files of the members of a junction track
	'tracks[].bedfile': { access: 'route', pathCheck: 'client' },
	'tracks[].file2': { access: 'route', pathCheck: 'client' },
	'tracks[].tracks[].file': { access: 'route', pathCheck: 'client' },
	'tracks[].tracks[].rnapegfile': { access: 'route', pathCheck: 'client' },
	'hicenzymefragment[].file': { access: 'route', pathCheck: 'client' },
	// made a full path and checked at init: initGenomesDs.js
	'hicdomain.groups.*.sets.*.file': { access: 'route', pathCheck: 'none' },
	// regions read by the analyses that use them
	'blacklists[].file': { access: 'route', pathCheck: 'none' }
}

/** Genome keys that are named like a path key and are left out of genomeFileKeys{}, each with the reason */
export const genomeExcludedKeys: { [keyPath: string]: string } = {
	'driverKb.file': 'a path under the server package, not under tpmasterdir',
	'rawdslst[].jsfile': 'a dataset file of the server, not under tpmasterdir',
	'rawdslst[].dataDirs[]':
		'not read as a path: the data folders of a dataset are those of its claims, see tpFiles/claims.ts'
}

const genomeTables: Tables = {
	fileKeys: genomeFileKeys,
	excludedKeys: genomeExcludedKeys,
	allTypes: true,
	// the datasets are walked on their own; the others are filled at init and hold no declared path
	skippedRootKeys: ['datasets', 'chrlookup', '__driverKb']
}

/** walkDsFileKeys() for a genome object, with genomeFileKeys{} and genomeExcludedKeys{} */
export function walkGenomeFileKeys(genome: any): DsFileKeysResult {
	const result = walkDsFileKeys(genome, genomeTables)
	// a genome without a reference sequence has genomefile="NA", which is not a path
	result.entries = result.entries.filter(e => !(e.keyPath == 'genomefile' && e.value == 'NA'))
	return result
}

/** Calls walkGenomeFileKeys() for a genome at init, and logs a warning for unclassified keys. It never throws. */
export function trackGenomeFileKeys(genome: any): DsFileKeysResult | undefined {
	try {
		const result = walkGenomeFileKeys(genome)
		if (result.unclassified.length) {
			console.warn(
				`!!! ${genome.label}: genome keys named like a file path are not in server/src/tpFiles/dsFileKeys.ts:\n` +
					result.unclassified.map(k => `    ${k}`).join('\n')
			)
		}
		return result
	} catch (e) {
		console.warn(`!!! ${genome?.label}: cannot track the genome file keys:`, e)
	}
}

/** Returns true for a key, or the entry of a walk, whose path is an entry of the generated path list */
export function isListedKey(k: DsFileKey | DsFileEntry): boolean {
	if (k.access == 'download') return true
	// a key without a pathCheck is not valid, see the unit test of the tables; its path is not listed
	return k.access == 'route' && k.pathCheck == 'client'
}

/**
The entries of the generated path list for the result of a walk, see tpFiles/pathList.ts.

opts{}
	.tpmasterdir  optional, to accept a value that is an absolute path under it
	.chrs[]       optional, the chromosome names by which a {chr} template is expanded; without it, a template
	              gives no entry
	.withInit     optional, true to also return the paths of the keys that give no entry, see below: to know
	              every path that a dataset declares

A value that cannot be an entry, such as an absolute path that is not under tpmasterdir, is skipped.
These keys give no entry, since their file is read by code that does not check the list, and no request names
its path:
- a key with access "init", whose file is read when the genome or dataset is loaded
- a key with access "route" and pathCheck "none", whose file is read for a request by the code of its own
  dataset, by the value in the dataset
- a key with access "route" and pathCheck "server", whose folder is read by a route of its own dataset, which
  makes the path and checks it without the list
*/
export function getListEntries(
	result: DsFileKeysResult | undefined,
	opts: { tpmasterdir?: string; chrs?: string[]; withInit?: boolean } = {}
): string[] {
	const entries = new Set<string>()
	// a chromosome name is one path segment of a template
	const chrs = (opts.chrs || []).filter(chr => typeof chr == 'string' && chr && !chr.includes('/'))
	for (const e of result?.entries || []) {
		if (!isListedKey(e) && !opts.withInit) continue
		const values = e.isTemplate ? chrs.map(chr => e.value.replaceAll('{chr}', chr)) : [e.value]
		for (const v of values) {
			const entry = toListEntry(v, e.isDir, opts.tpmasterdir)
			if (entry) entries.add(entry)
		}
	}
	return [...entries]
}

/**
Adds to the generated path list the files of the tracks that a dataset declares in a file that one of its keys
names, such as queries.trackLst.jsonFile, which is read at init. The client requests these tracks by path.

ds: the dataset object, as given to trackDsFileKeys()
tracks: track objects, or any value that holds them; every string under a key of trackFileKeys is taken as a path
*/
// the keys of a track object that hold a file path, which the client sends to a track route: file of most track
// types, file2 of a junction track of the mds format, rnapegfile of a member of a junction track, and bedfile
// of a hic track
const trackFileKeys = new Set<unknown>(['file', 'file2', 'rnapegfile', 'bedfile'])

export function addDsTrackFiles(ds: any, tracks: unknown, tpmasterdir?: string) {
	const entries = new Set<string>()
	const visit = (v: any, depth: number) => {
		if (!v || typeof v != 'object' || depth > 6) return
		for (const [key, value] of Array.isArray(v) ? v.entries() : Object.entries(v)) {
			if (trackFileKeys.has(key) && typeof value == 'string') {
				const entry = toListEntry(value, false, tpmasterdir)
				if (entry) entries.add(entry)
			} else visit(value, depth + 1)
		}
	}
	visit(tracks, 0)
	// the dataset declares them, also when its init fails afterwards
	if (ds && typeof ds == 'object') addDsDeclaredPaths(ds, [...entries])
	// not listed for a dataset whose init ended in a failure, whose entries were removed
	const failed = ds?.init?.status == 'fatalError' || ds?.init?.status == 'zeroRetries'
	if (entries.size && !failed) addGeneratedPaths(getListSource(ds), [...entries])
	return [...entries]
}

function sortKeys<T>(o: { [keyPath: string]: T }): { [keyPath: string]: T } {
	const sorted: { [keyPath: string]: T } = {}
	for (const keyPath of Object.keys(o).sort()) sorted[keyPath] = o[keyPath]
	return sorted
}

/** the content of server/test/dsFileKeys.json: the tables, sorted by key path so that the order is stable */
export function getDsFileKeysJson() {
	return {
		fileKeys: sortKeys(dsFileKeys),
		excludedKeys: sortKeys(dsExcludedKeys),
		rootAliases: dsRootAliases,
		genomeFileKeys: sortKeys(genomeFileKeys),
		genomeExcludedKeys: sortKeys(genomeExcludedKeys)
	}
}

/** Emits the tables into a git-tracked json file. Only emitted when the file's directory exists, and only
written when the content has changed, to avoid triggering a file watcher that restarts the server. */
export function emitDsFileKeys(file: string) {
	if (!fs.existsSync(path.dirname(file))) return
	const content = JSON.stringify(getDsFileKeysJson(), null, '\t') + '\n'
	if (fs.existsSync(file) && fs.readFileSync(file, { encoding: 'utf8' }) === content) return
	fs.writeFileSync(file, content)
}

// The entry of a value under a key. parent: the object that has the value, to read the sibling keys from.
// A key that is not one of the kinds of key, such as from a table that was not type checked, gives the entry of
// an init key: a path of the dataset that is not in the path list, and is not sent.
function toEntry(k: DsFileKey, at: { keyPath: string; dsPath: string; value: string }, parent: any): DsFileEntry {
	const common: DsFileEntryCommon = { ...at }
	if (k.dir) common.isDir = true
	if (k.template) common.isTemplate = true
	switch (k.access) {
		case 'download': {
			const entry: DsDownloadEntry = { ...common, access: k.access, kind: k.kind }
			if (k.nameKey && typeof parent?.[k.nameKey] == 'string') entry.name = parent[k.nameKey]
			if (k.skipLoginKey && parent?.[k.skipLoginKey] === true) entry.skipLogin = true
			return entry
		}
		case 'route':
			return { ...common, access: k.access, pathCheck: k.pathCheck }
		default:
			return { ...common, access: 'init' }
	}
}
