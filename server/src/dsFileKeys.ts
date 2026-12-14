import fs from 'fs'
import path from 'path'
import { toListEntry, addGeneratedPaths, getListSource } from './tpFiles/pathList.ts'

/*
Tracks which dataset keys hold a file or folder path under serverconfig.tpmasterdir.

- dsFileKeys{} is the one table of these keys, for all datasets. A dataset file does not list its paths again.
- dsExcludedKeys{} lists the keys that are named like a path key and are left out of dsFileKeys{}, with the reason.
- walkDsFileKeys() resolves the table on a loaded dataset object, and reports the string values under a key
  named like a path key that are in neither table.
- server/test/dsFileKeys.json is emitted from the tables when the server is launched in debugmode, and is
  git-tracked, so that a change to how a key is classified is visible in code review. See
  server/src/test/dsFileKeys.unit.spec.ts.

Key path syntax
- segments are joined by "."
- "[]" after a segment is any element of an array, such as "cohort.matrixplots.plots[].file"
- "*" is any one key of a map-like object, such as "queries.singleSampleGbtk.*.folder"
- dsRootAliases{} lists the root keys that init moves under another key; the key paths of the target apply to them
- a key path is matched from the dataset root. An exact segment is preferred over "*".

The paths of the keys of dsFileKeys{} with access "download" or "route", of every loaded dataset, are entries of
the generated path list, see tpFiles/pathList.ts and getListEntries(). A key with dir=true is a folder, whose entry stands for every path under it;
any other key is one file. genomeFileKeys{} is the same table for the genome files in server/genome/.

To add a dataset key that holds a tp path: add its key path here with the access that matches how the server
reads it, relaunch the server in debugmode to regenerate dsFileKeys.json, and commit both.
*/

/**
- download: the file may be sent as is, when requested by the name of its entry
- route: read by the route of its data type, such as by sample name or by genomic range; the content is parsed
  or filtered before it is sent
- init: read at dataset init only, into memory or a db connection
*/
export type DsFileKeyAccess = 'download' | 'route' | 'init'

export type DsFileKey = {
	access: DsFileKeyAccess
	/** required for download: what kind of file this is */
	kind?: string
	/** required for download: the sibling key whose value names the entry, such as "name" in plots[] */
	nameKey?: string
	/** true when the value is a folder; without it, the value is one file */
	dir?: true
	/** true when the value is a file path with the {chr} placeholder, for one file per chromosome */
	template?: true
	/** which dataset formats the key applies to; without it, to mds3 datasets */
	dsTypes?: DsType[]
}

/** mds3: ds.isMds3; mds: ds.isMds; legacy: neither */
export type DsType = 'mds3' | 'mds' | 'legacy'

export type DsFileEntry = {
	/** the key path in dsFileKeys{} */
	keyPath: string
	/** where the value is in this dataset, such as "cohort.matrixplots.plots[0].file" */
	dsPath: string
	access: DsFileKeyAccess
	kind?: string
	/** the value of the nameKey sibling */
	name?: string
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
	// json read at init, and sent by plot name: termdb.matrix.ts mayInitiateMatrixplots(), mayInitiateNumericDictTermplots()
	'cohort.matrixplots.plots[].file': { access: 'download', kind: 'matrixPlot', nameKey: 'name' },
	'cohort.termdb.numericDictTermCluster.plots[].file': {
		access: 'download',
		kind: 'numericDictTermClusterPlot',
		nameKey: 'name'
	},
	// parsed on the first request of a plot: routes/termdb.sampleScatter.ts
	'cohort.scatterplots.plots[].file': { access: 'route' },
	'cohort.scatterplots.bySample.foldername': { access: 'route', dir: true },
	// folder given to the R script of each request: routes/burden.ts
	'cohort.cumburden.dir': { access: 'route', dir: true },
	// sqlite db, connected to at init: mds3.init.js
	'cohort.cumburden.db.file': { access: 'init' },
	// parsed on the first request: bulk.mset.js
	'cohort.mutationset[].snvindel': { access: 'route' },
	'cohort.mutationset[].cnv': { access: 'route' },
	'cohort.mutationset[].fusion': { access: 'route' },
	'cohort.mutationset[].sv': { access: 'route' },
	'cohort.mutationset[].svjson': { access: 'route' },
	'cohort.mutationset[].itd': { access: 'route' },
	'cohort.mutationset[].deletion': { access: 'route' },
	'cohort.mutationset[].truncation': { access: 'route' },
	// rules read at init: driverRank/kb.ts
	'driverKb.file': { access: 'init' },

	/*** queries: genomic range queries, mds3.init.js ***/
	'queries.snvindel.byrange.bcffile': { access: 'route' },
	'queries.snvindel.byrange.chr2bcffile.*': { access: 'route' },
	'queries.snvindel.byrange.bcfMafFile.bcffile': { access: 'route' },
	'queries.snvindel.byrange.bcfMafFile.maffile': { access: 'route' },
	'queries.svfusion.byrange.file': { access: 'route' },
	'queries.svfusion.byname.file': { access: 'route' },
	// png files by event prefix: routes/termdb.mds3.eventImage.ts
	'queries.svfusion.eventImages.folder': { access: 'route', dir: true },
	'queries.cnv.file': { access: 'route' },
	'queries.itd.file': { access: 'route' },
	// j2/validate.ts, routes/termdb.diffSplice.ts, j2/sampleEvents.ts
	'queries.junction.file': { access: 'route' },
	'queries.junction.cluster.file': { access: 'route' },
	'queries.junction.sampleEvents.folder': { access: 'route', dir: true },
	// routes/termdb.mds3.ld.ts
	'queries.ld.tracks[].file': { access: 'route' },
	// json read into facets[] at init, and the key is then deleted
	'queries.trackLst.jsonFile': { access: 'init' },

	/*** queries: matrices queried by gene, sample or region ***/
	// routes/termdb.cluster.ts, routes/termdb.topVariablyExpressedGenes.ts
	'queries.geneExpression.file': { access: 'route' },
	'queries.isoformExpression.file': { access: 'route' },
	'queries.ssGSEA.file': { access: 'route' },
	// mds3.init.js, utils/methylationMatrix.ts, diffMeth/dmCache.ts
	'queries.dnaMethylation.file': { access: 'route' },
	// a path template with {chr}
	'queries.dnaMethylation.cpgByChr': { access: 'route', template: true },
	'queries.dnaMethylation.promoter.file': { access: 'route' },
	'queries.dnaMethylation.elements.*.file': { access: 'route' },
	// read at init: routes/termdb.methylationLinks.ts
	'queries.dnaMethylation.expressionLinks.file': { access: 'init' },
	'queries.dnaMethylation.expressionLinks.valuesFile': { access: 'init' },
	'queries.dnaMethylation.expressionLinks.subsetFile': { access: 'init' },
	// given to the link scan of a request
	'queries.dnaMethylation.expressionLinks.scan.file': { access: 'route' },
	// routes/termdb.DE.ts
	'queries.rnaseqGeneCount.file': { access: 'route' },
	'queries.isoformExpressionCount.file': { access: 'route' },
	'queries.metaboliteIntensity.file': { access: 'route' },
	// sqlite db, connected to at init: routes/termdb.proteome.ts
	'queries.proteome.dbfile': { access: 'init' },
	// read and filtered per request: routes/termdb.proteome.ts, termdb.bubbleHeatmap.ts and others
	'queries.proteome.organisms.*.assays.*.cohorts.*.DAPfile': { access: 'route' },
	// the path is in the termdb config of the client, which requests the image by its path: routes/img.ts
	'queries.proteome.organisms.*.assays.*.cohorts.*.qcFigures[].file': { access: 'route' },
	// a tsv by ranking key: routes/termdb.geneRanking.ts
	'queries.geneRanking.rankings.*': { access: 'route' },

	/*** queries: by sample ***/
	// routes/termdb.singleSampleMutation.ts
	'queries.singleSampleMutation.folder': { access: 'route', dir: true },
	// mds3.load.js
	'queries.singleSampleGenomeQuantification.*.folder': { access: 'route', dir: true },
	'queries.singleSampleGbtk.*.folder': { access: 'route', dir: true },
	// brainImaging/brainImaging.ts, brainImaging/brainImagingSamples.ts; samples is a folder
	'queries.NIdata.references.*.referenceFile': { access: 'route' },
	'queries.NIdata.references.*.samples': { access: 'route', dir: true },
	// read at init: mds3.init.js
	'queries.NIdata.references.*.laterality.file': { access: 'init' },
	// read at init: routes/termdb.swimmer.ts
	'queries.swimmer.rangeFile': { access: 'init' },
	'queries.swimmer.pointFile': { access: 'init' },
	// read at init: routes/termdb.chemicalSensitivity.ts
	'queries.chemicalSensitivity.file': { access: 'init' },
	'queries.chemicalSensitivity.doseResponseFolder': { access: 'init', dir: true },
	'queries.chemicalSensitivity.moleculeImageFolder': { access: 'init', dir: true },
	// routes/termdb.sampleImages.ts
	'queries.images.folder': { access: 'route', dir: true },
	// routes/termdb.wsiBySample.ts, routes/wsitiles.ts, routes/visium.ts
	'queries.w2.folder': { access: 'route', dir: true },
	'queries.w2.wsiFolder': { access: 'route', dir: true },
	'queries.w2.sequenceFolder': { access: 'route', dir: true },

	/*** queries.singleCell: singleCell/ ***/
	'queries.singleCell.data.plots[].folder': { access: 'route', dir: true },
	'queries.singleCell.geneExpression.folder': { access: 'route', dir: true },
	// read at init: singleCell/validateLR.ts
	'queries.singleCell.LR.interactionFile': { access: 'init' },
	'queries.singleCell.LR.groupFile': { access: 'init' },
	'queries.singleCell.LR.folder': { access: 'route', dir: true },
	// a matrix file by feature type: singleCell/validateLR.ts, singleCell/diffLRRoute.ts
	'queries.singleCell.LR.matrix.*': { access: 'route' },
	// the route of a sample checks that its image exists, and the client requests it by path: routes/img.ts
	'queries.singleCell.images.folder': { access: 'route', dir: true },
	'queries.singleCell.pseudobulk.*.*.folder': { access: 'route', dir: true },

	/*** the mds format: mds.init.js, mds.svcnv.js and the other mds.*.js ***/
	'cohort.files[].file': { access: 'init', dsTypes: ['mds', 'legacy'] },
	'cohort.mutation_signature.sets.*.samples.file': { access: 'init', dsTypes: mds },
	'assayAvailability.file': { access: 'init', dsTypes: mds },
	'gene2mutcount.dbfile': { access: 'init', dsTypes: mds },
	'sampleAssayTrack.file': { access: 'init', dsTypes: mds },
	// a table of the file of each sample, read at init
	'singlesamplemutationjson.file': { access: 'init', dsTypes: mds },
	// tracks of the types mdssvcnv, mdsjunction, mdscnv, and gene numeric queries
	'queries.*.file': { access: 'route', dsTypes: mds },
	// the type mdsvcf
	'queries.*.tracks[].file': { access: 'route', dsTypes: mds },
	'queries.*.singlesamples.tablefile': { access: 'init', dsTypes: mds },

	/*** the legacy format: initLegacyDataset.js, routes/dsdata.ts ***/
	dbfile: { access: 'init', dsTypes: legacy },
	'queries[].vcffile': { access: 'route', dsTypes: legacy },
	'queries[].dsblocktracklst[].file': { access: 'route', dsTypes: legacy }
}

/** Key paths that are named like a path key and are left out of dsFileKeys{}, each with the reason: the value is
not a path under tpmasterdir, or no server code reads it. They apply to all dataset formats. */
export const dsExcludedKeys: { [keyPath: string]: string } = {
	'cohort.db.file_fullpath': 'an absolute path, used in place of cohort.db.file',
	'cohort.cumburden.bootsubdir': 'a folder name under cohort.cumburden.dir',
	'cohort.cumburden.files.*': 'a file name under cohort.cumburden.dir',
	'queries.singleCell.data.plots[].fileSuffix': 'a suffix of the file name of a sample',
	'queries.singleCell.LR.fileSuffix': 'a suffix of the file name of a sample',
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
const skippedRootKeys = new Set(['genomeObj', '__fileKeys'])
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
				const k = fileKeys[node.keyPath]
				const entry: DsFileEntry = { keyPath: node.keyPath, dsPath, access: k.access, value }
				if (k.kind) entry.kind = k.kind
				if (k.dir) entry.isDir = true
				if (k.template) entry.isTemplate = true
				if (k.nameKey && typeof parent?.[k.nameKey] == 'string') entry.name = parent[k.nameKey]
				entries.push(entry)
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
				`!!! ${ds.genomename}/${ds.label}: dataset keys named like a file path are not in server/src/dsFileKeys.ts:\n` +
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
these paths are entries of the generated path list as well.
*/
export const genomeFileKeys: { [keyPath: string]: DsFileKey } = {
	// the reference sequence, read by region: utils.js get_fasta()
	genomefile: { access: 'route' },
	// sqlite dbs, connected to at init: initGenomesDs.js
	'genedb.dbfile': { access: 'init' },
	'proteindomain.dbfile': { access: 'init' },
	'repeatmasker.dbfile': { access: 'init' },
	'termdbs.*.cohort.db.file': { access: 'init' },
	// bigBed, read by region or by name: routes/snp.ts
	'snp.bigbedfile': { access: 'route' },
	// the native tracks, which the client requests by path from the track routes: bedj.js
	'tracks[].file': { access: 'route' },
	'hicenzymefragment[].file': { access: 'route' },
	// read by region: routes/hicdata.ts and others
	'hicdomain.groups.*.sets.*.file': { access: 'route' },
	// regions read by the analyses that use them
	'blacklists[].file': { access: 'route' }
}

/** Genome keys that are named like a path key and are left out of genomeFileKeys{}, each with the reason */
export const genomeExcludedKeys: { [keyPath: string]: string } = {
	'driverKb.file': 'a path under the server package, not under tpmasterdir',
	'rawdslst[].jsfile': 'a dataset file of the server, not under tpmasterdir'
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
				`!!! ${genome.label}: genome keys named like a file path are not in server/src/dsFileKeys.ts:\n` +
					result.unclassified.map(k => `    ${k}`).join('\n')
			)
		}
		return result
	} catch (e) {
		console.warn(`!!! ${genome?.label}: cannot track the genome file keys:`, e)
	}
}

/**
The entries of the generated path list for the result of a walk, see tpFiles/pathList.ts.

opts{}
	.tpmasterdir  optional, to accept a value that is an absolute path under it
	.chrs[]       optional, the chromosome names by which a {chr} template is expanded; without it, a template
	              gives no entry
	.withInit     optional, true to also return the paths of the keys with access "init", which are not
	              entries of the list: to know every path that a dataset declares

A value that cannot be an entry, such as an absolute path that is not under tpmasterdir, is skipped.
A key with access "init" gives no entry: its file is read when the genome or dataset is loaded, by code that
does not check the list, and no request names it.
*/
export function getListEntries(
	result: DsFileKeysResult | undefined,
	opts: { tpmasterdir?: string; chrs?: string[]; withInit?: boolean } = {}
): string[] {
	const entries = new Set<string>()
	// a chromosome name is one path segment of a template
	const chrs = (opts.chrs || []).filter(chr => typeof chr == 'string' && chr && !chr.includes('/'))
	for (const e of result?.entries || []) {
		if (e.access == 'init' && !opts.withInit) continue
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
tracks: track objects, or any value that holds them; every string under a key named "file" is taken as a path
*/
export function addDsTrackFiles(ds: any, tracks: unknown, tpmasterdir?: string) {
	const entries = new Set<string>()
	const visit = (v: any, depth: number) => {
		if (!v || typeof v != 'object' || depth > 6) return
		for (const [key, value] of Array.isArray(v) ? v.entries() : Object.entries(v)) {
			if (key === 'file' && typeof value == 'string') {
				const entry = toListEntry(value, false, tpmasterdir)
				if (entry) entries.add(entry)
			} else visit(value, depth + 1)
		}
	}
	visit(tracks, 0)
	// not for a dataset whose init ended in a failure, whose entries were removed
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
