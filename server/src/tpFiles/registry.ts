import fs from 'fs'
import path from 'path'
import { toListEntry, getGeneratedPaths, getGeneratedPathsVersion, getListSource } from './pathList.ts'
import { foldSpelling } from './listEntries.js'
import { isTpFileKind } from './kinds.ts'
import type { DsFileKeysResult, DsFileEntry } from './dsFileKeys.ts'
import type { TpFileKind } from '#types'

/*
The registry of the file and folder paths under serverconfig.tpmasterdir that each dataset declares, for the
termdb/file route, see tpFiles/fileRequest.ts. It answers two questions:

- getDsDeclaration(): does this dataset declare this path, and as what kind of file that the route sends
- getDeclaringDatasets(): which datasets declare this path

A dataset declares the paths of all of its keys in dsFileKeys.ts, whatever their access, and the paths that
it adds to the generated path list during its init, see addDsTrackFiles() in dsFileKeys.ts. Of these, the route
sends the files of the keys with access "download", whose kind is the kind of the file.

A track file of a dataset is a path that the dataset gives to the client, which then requests it by that path
from a route that reads a part of the file, such as a track route: the path of a key with access "route" and
pathCheck "client", and a path that the dataset adds during its init. It is declared as "track", and is not
sent by the termdb/file route.

A dataset also declares its data folders, as ds.dataDirs[], such as ["files/hg38/abc"]: the folders under
tpmasterdir that hold its files. The dataDirs[] of its entry in serverconfig are added to them. For a dataset
that has claims, see claims.ts, the data folders are the dataDirs[] of the claims instead. Every file
under a data folder is a file of the dataset, also one that no key declares, and is sent only when a key
declares it. A data folder is not an entry of the path list. What a link inside a data folder points to, at
another place under tpmasterdir, is not part of the data folder.

- setDsTpFiles() registers a dataset before its init, from the result of trackDsFileKeys(), see
  setDsListEntries() in initPathList.js
- a registration is kept by dataset object, and is not removed when the init of the dataset fails: its paths
  are then still declared, and not sent, since a request cannot name a dataset that is not loaded
- a path is compared as it is written, on whole path segments. A declared path that is at another place on
  disk, such as under a folder that is a link, is also declared by its path on disk, in the same way: see
  getPathOnDisk(). That is as the disk is when the path is first asked for, which is when the server
  starts or with the first request for a file, and it is kept until the registry is cleared: after a folder
  of a dataset is moved or becomes a link, the server has to be started again.

This module does not read a file and does not know a login: see checkTpFileRequest() in fileRequest.ts for
the checks of a request.
*/

/** a registered dataset */
export type TpFileDataset = {
	genome: string
	dslabel: string
	/** the dataset object */
	ds: object
}

/** How a dataset declares a path, for the termdb/file route. isDir is true when the declared path that
 * decides is a folder, and false when it is the file itself. */
export type DsDeclaration =
	/** by a key with access "download": the route sends the file, or the files of the folder */
	| {
			as: 'download'
			kind: TpFileKind
			/** true when the dataset sends it without its login */
			skipLogin: boolean
			isDir: boolean
	  }
	/** as a track file of the dataset, or a folder of them: the route does not send it */
	| { as: 'track'; isDir: boolean }
	/** by another key, by a data folder, or by keys that do not agree: the route does not send it */
	| { as: 'other' }
	/** the dataset is not registered, or declares neither the path nor a path above it */
	| { as: 'none' }

/** A path that a dataset declares: as says which of these objects it is */
type Declared = DownloadPath | TrackPath | DataDir | OtherPath

/** of a key with access "download" */
type DownloadPath = DeclaredPath & {
	as: 'download'
	isDir: boolean
	/** the kind of the file, or of the files of the folder */
	kind: TpFileKind
	/** true when the dataset declares the path as sent without its login */
	skipLogin: boolean
}

/** of a key with access "route" and pathCheck "client", or added by the dataset during its init */
type TrackPath = DeclaredPath & { as: 'track'; isDir: boolean }

/** a data folder of the dataset, see ds.dataDirs[] */
type DataDir = DeclaredPath & { as: 'dataDir' }

/** of another key */
type OtherPath = DeclaredPath & { as: 'other'; isDir: boolean }

type DeclaredPath = {
	/** relative to tpmasterdir, without a trailing slash */
	path: string
}

// what add() of setDsTpFiles() is told about a path
type DeclaredAs =
	| { as: 'download'; kind: TpFileKind; skipLogin: boolean }
	| { as: 'track' }
	| { as: 'dataDir' }
	| { as: 'other' }

type Registration = TpFileDataset & {
	tpmasterdir?: string
	declared: Declared[]
	/** true when the keys of the dataset were not all read, so that it may have paths that are not declared */
	incomplete?: true
	/** the data folders of the dataset as written, without a trailing slash */
	dataDirs: string[]
	/** declared[] with the paths that the dataset added to the generated path list, for that version of the list */
	all?: { version: number; declared: Declared[] }
}

// dataset object => its registration
const registrations = new Map<object, Registration>()

// dataset object => the entries that it added during its init, see addDsDeclaredPaths()
const addedPaths = new Map<object, Set<string>>()

// tpmasterdir and a path under it => the path on disk, or undefined when it is the same or is not known
const pathsOnDisk = new Map<string, string | undefined>()

/**
 Registers the paths that a dataset declares. To be called before the init of the dataset.

 ds: the dataset object, with its label and genomename
 result: of trackDsFileKeys() for the dataset
 opts{}
	.tpmasterdir  optional, to accept a value that is an absolute path under it
	.chrs[]       optional, the chromosome names by which a {chr} template is expanded
	.dataDirs     optional, the dataDirs of the dataset entry of serverconfig: its folders are added to
	              those of ds.dataDirs[], and it is checked in the same way
	.claimsDataDirs  optional, the dataDirs of the claims of the dataset, see claims.ts: the data folders
	              are then these only, and neither ds.dataDirs[] nor .dataDirs is read

 Throws for a cohort.massSessionDirs that is not an array of { dir } objects, or that has a folder which the
 key table did not give as a session folder, such as for a type of dataset that the key is not read for. It
 throws after the registration, so that the dataset is not loaded with a session folder that is not known as
 one. In the same way, it throws for a dataDirs, of the dataset or of its entry in serverconfig, that is not
 an array of folders under tpmasterdir, after the folders that can be read from it are declared.
*/
export function setDsTpFiles(
	ds: any,
	result: DsFileKeysResult | undefined,
	opts: { tpmasterdir?: string; chrs?: string[]; dataDirs?: unknown; claimsDataDirs?: string[] } = {}
) {
	const declared: Declared[] = []
	let tpOnDisk: string | undefined
	try {
		if (opts.tpmasterdir) tpOnDisk = fs.realpathSync.native(opts.tpmasterdir)
	} catch (_) {
		// as written only
	}
	// returns the declared path, or '' for a value that is not usable
	const add = (value: unknown, isDir: boolean, how: DeclaredAs): string => {
		// an absolute path may be written with tpmasterdir as it is on disk
		const entry = toListEntry(value, isDir, opts.tpmasterdir) || toListEntry(value, isDir, tpOnDisk)
		if (!entry) return ''
		const path = entry.replace(/\/$/, '')
		declared.push(how.as == 'dataDir' ? { ...how, path } : { ...how, path, isDir })
		return path
	}
	const chrs = (opts.chrs || []).filter(chr => typeof chr == 'string' && chr && !chr.includes('/'))
	for (const e of result?.entries || []) {
		const values = e.isTemplate ? chrs.map(chr => e.value.replaceAll('{chr}', chr)) : [e.value]
		for (const v of values) add(v, !!e.isDir, declaredAs(e))
	}
	// read from the dataset and not from the result, so that the data folders are known when the keys are not;
	// what can be read from a value that is not usable is declared as well
	const dataDirs: string[] = []
	// the name of a value that is not an array of folders under tpmasterdir
	let invalidDataDirs = ''
	const addDataDir = (dir: unknown) => {
		const path = add(dir, true, { as: 'dataDir' })
		if (!path) return false
		if (!dataDirs.includes(path)) dataDirs.push(path)
		return true
	}
	const stated: [string, unknown][] = opts.claimsDataDirs
		? [['dataDirs of its claims', opts.claimsDataDirs]]
		: [
				['dataDirs', ds.dataDirs],
				['dataDirs of its entry in serverconfig', opts.dataDirs]
		  ]
	for (const [name, value] of stated) {
		if (value === undefined) continue
		let valid = Array.isArray(value)
		for (const dir of Array.isArray(value) ? value : [value]) {
			if (!addDataDir(dir)) valid = false
		}
		if (!valid && !invalidDataDirs) invalidDataDirs = name
	}
	const r: Registration = { genome: String(ds.genomename), dslabel: String(ds.label), ds, declared, dataDirs }
	r.tpmasterdir = opts.tpmasterdir
	if (!result || result.truncated) r.incomplete = true
	registrations.set(ds, r)

	// the session folders, before anything is thrown: every one is then declared
	const sessionDirsError = declareSessionDirs(ds, declared, dir => add(dir, true, { as: 'other' }), opts.tpmasterdir)
	if (invalidDataDirs) {
		throw `${ds.label}: ${invalidDataDirs} must be an array of folders under tpmasterdir, such as ["files/hg38/abc"]`
	}
	if (sessionDirsError) throw sessionDirsError
}

/**
 Keeps the paths that a dataset adds during its init, such as the files of its tracks, as paths that it
 declares. They are kept when the entries of the dataset are removed from the generated path list, as for a
 dataset whose init fails afterwards: the files are still files of that dataset.

 entries: as returned by toListEntry()
*/
export function addDsDeclaredPaths(ds: object, entries: string[]) {
	if (!entries.length) return
	let added = addedPaths.get(ds)
	if (!added) addedPaths.set(ds, (added = new Set()))
	for (const entry of entries) added.add(entry)
	const r = registrations.get(ds)
	if (r) r.all = undefined
}

/**
 Does a dataset declare a path, and as what kind.

 ds: a dataset object
 file: a path relative to tpmasterdir

 Returns { as: 'none' } when the dataset is not registered or declares neither the path nor a path above it.
 Otherwise the closest declared path decides, which is the longest one that is the path, or is above it.
 { as: 'download' } when the closest one is a file of a "download" key that is the path, or a folder of a
 "download" key that is the path or is above it. { as: 'track' } in the same way for a track file, or a folder
 of track files. { as: 'other' } when the closest declared path is of another key or is a data folder of the
 dataset, or when two keys declare that path and are not the same kind of "download", or not both track
 files: such a path is not sent, and is not read as a track file. skipLogin is true when the dataset declares the path as sent without
 its login; when the dataset declares the closest path more than once, every one of them must say so. The
 same holds for isDir, which is true when the closest path is declared as a folder.
*/
export function getDsDeclaration(ds: object, file: string): DsDeclaration {
	const r = registrations.get(ds)
	if (!r || typeof file != 'string' || !file) return { as: 'none' }
	const covering = allDeclared(r).filter(d => covers(d, file))
	if (!covering.length) return { as: 'none' }
	const length = Math.max(...covering.map(d => d.path.length))
	let closest = covering.filter(d => d.path.length == length)
	// a data folder that is also the path of a key: the key decides
	if (closest.some(d => d.as != 'dataDir')) closest = closest.filter(d => d.as != 'dataDir')
	// a path under a path that is declared as a file is not sent, and is not a track file
	const applies = (d: DownloadPath | TrackPath) => d.isDir || file == d.path
	const tracks = closest.filter((d): d is TrackPath => d.as == 'track' && applies(d))
	if (tracks.length == closest.length) return { as: 'track', isDir: tracks.every(d => d.isDir) }
	const sent = closest.filter((d): d is DownloadPath => d.as == 'download' && applies(d))
	const kinds = new Set(sent.map(d => d.kind))
	if (sent.length != closest.length || kinds.size != 1) return { as: 'other' }
	return {
		as: 'download',
		kind: sent[0].kind,
		skipLogin: sent.every(d => d.skipLogin),
		isDir: sent.every(d => d.isDir)
	}
}

/** The paths that a dataset declares under a key, as written and relative to tpmasterdir; none for one that
is not registered */
export function getDsDeclaredPaths(ds: object): string[] {
	return [...new Set((registrations.get(ds)?.declared || []).filter(d => d.as != 'dataDir').map(d => d.path))]
}

/** The paths that a dataset added during its init, such as the files of its tracks, as written and relative
to tpmasterdir, without those that it also declares under a key or as a data folder */
export function getDsAddedPaths(ds: object): string[] {
	const r = registrations.get(ds)
	if (!r) return []
	const declared = new Set(r.declared.map(d => d.path))
	const added = [...getGeneratedPaths(getListSource(ds)), ...(addedPaths.get(ds) || [])]
	return [...new Set(added.map(entry => entry.replace(/\/$/, '')))].filter(path => !declared.has(path))
}

/**
 The data folders of a dataset, as written and relative to tpmasterdir: undefined for a dataset that is not
 registered or has no data folder. incomplete is true when the keys of the dataset were not all read.
*/
export function getDsDataDirs(ds: object): { dirs?: string[]; incomplete: boolean } {
	const r = registrations.get(ds)
	return { dirs: r?.dataDirs.length ? r.dataDirs : undefined, incomplete: !r || !!r.incomplete }
}

/** Every registered dataset, loaded or not, with its data folders as written: none for one without */
export function getDataDirsOfDatasets(): { dataset: TpFileDataset; dirs: string[] }[] {
	return [...registrations.values()].map(r => ({
		dataset: { genome: r.genome, dslabel: r.dslabel, ds: r.ds },
		dirs: r.dataDirs
	}))
}

/**
 Which registered datasets declare a path: the path itself, or a path above it, under any key or as a data
 folder.

 file: a path relative to tpmasterdir
*/
export function getDeclaringDatasets(file: string): TpFileDataset[] {
	if (typeof file != 'string' || !file) return []
	const datasets: TpFileDataset[] = []
	for (const r of registrations.values()) {
		if (allDeclared(r).some(d => covers(d, file))) datasets.push({ genome: r.genome, dslabel: r.dslabel, ds: r.ds })
	}
	return datasets
}

/**
 The paths that a dataset declares with a kind, so that the route sends them for that dataset, and that
 another dataset declares as well, under any key or as a data folder: the same path, a path under it, or a
 path above it.
 With the paths on disk: a file of a dataset that is a link to a file of another one is a path of both.

 The path of an item is the lower one of the two declared paths, where both declarations apply.

 Returns one item per path and pair of datasets, for the report when the server starts, see auth/tpFile.ts.
*/
export function getSharedTpFiles(): { path: string; dataset: TpFileDataset; other: TpFileDataset }[] {
	const shared: { path: string; dataset: TpFileDataset; other: TpFileDataset }[] = []
	const all = [...registrations.values()].map(r => ({ r, declared: allDeclared(r) }))
	for (const a of all) {
		const sent = [...new Set(a.declared.filter(d => d.as == 'download').map(d => d.path))]
		for (const b of all) {
			if (a === b) continue
			const paths = new Set<string>()
			for (const path of sent) {
				for (const d of b.declared) {
					if (covers(d, path)) paths.add(path)
					// a path of the other dataset under this one, when this dataset sends it
					else if (d.path.startsWith(path + '/') && getDsDeclaration(a.r.ds, d.path).as == 'download') paths.add(d.path)
				}
			}
			for (const path of paths) {
				shared.push({
					path,
					dataset: { genome: a.r.genome, dslabel: a.r.dslabel, ds: a.r.ds },
					other: { genome: b.r.genome, dslabel: b.r.dslabel, ds: b.r.ds }
				})
			}
		}
	}
	return shared
}

/**
 The entries of a list of paths that are a data folder of a registered dataset, or are under or above one.

 entries[]: paths of files or folders, relative to tpmasterdir or absolute under it
 tpmasterdir: optional, to also compare an entry by its path on disk

 Compared on whole path segments, also by the path that a data folder has on disk, and in one spelling for
 those that a file system may take as the same name, see foldSpelling(): that only finds more.
 Returns one item per entry and dataset, with the first such data folder of the dataset, as it is written.
*/
export function getDataDirOverlaps(
	entries: string[],
	tpmasterdir?: string
): { entry: string; dir: string; dataset: TpFileDataset }[] {
	const overlaps: { entry: string; dir: string; dataset: TpFileDataset }[] = []
	const within = (a: string, b: string) => a == b || a.startsWith(b + '/')
	const spellings = (path: string, tp?: string) => {
		const onDisk = getPathOnDisk(tp, path)
		return (onDisk ? [path, onDisk] : [path]).map(foldSpelling)
	}
	for (const entry of entries) {
		if (typeof entry != 'string' || !entry) continue
		const paths = spellings((toListEntry(entry, false, tpmasterdir) || entry).replace(/\/+$/, ''), tpmasterdir)
		for (const r of registrations.values()) {
			const dir = r.dataDirs.find(dir =>
				spellings(dir, r.tpmasterdir).some(d => paths.some(p => within(p, d) || within(d, p)))
			)
			if (dir) overlaps.push({ entry, dir, dataset: { genome: r.genome, dslabel: r.dslabel, ds: r.ds } })
		}
	}
	return overlaps
}

/** Removes all registrations, such as before the genomes and datasets are loaded, or in a test */
export function clearTpFileRegistry() {
	registrations.clear()
	addedPaths.clear()
	pathsOnDisk.clear()
}

// how the entry of a key declares its path; also for an entry that was not type checked: a download entry
// without a kind of file is not sent
function declaredAs(e: DsFileEntry): DeclaredAs {
	if (e.access == 'download') {
		return isTpFileKind(e.kind) ? { as: 'download', kind: e.kind, skipLogin: e.skipLogin === true } : { as: 'other' }
	}
	return e.access == 'route' && e.pathCheck == 'client' ? { as: 'track' } : { as: 'other' }
}

// declares what can be read from a cohort.massSessionDirs that is not usable; returns the message for it
function declareSessionDirs(
	ds: any,
	declared: Declared[],
	addDir: (value: unknown) => unknown,
	tpmasterdir?: string
): string | undefined {
	const dirs = ds.cohort?.massSessionDirs
	if (dirs === undefined) return
	const valid = Array.isArray(dirs) && dirs.every(d => d && typeof d == 'object' && typeof d.dir == 'string' && d.dir)
	// every folder must have been registered as a session folder; a value that is not a path under
	// tpmasterdir is in no list, and no request can name it
	const isSessionDir = (dir: unknown) => {
		const path = toListEntry(dir, true, tpmasterdir)?.replace(/\/$/, '')
		return !path || declared.some(d => d.path == path && d.as == 'download' && d.isDir && d.kind == 'massSession')
	}
	if (valid && dirs.every(d => isSessionDir(d.dir))) return
	// what can be read from the value is declared, without a kind
	for (const d of Array.isArray(dirs) ? dirs : [dirs]) addDir(typeof d == 'string' ? d : d?.dir)
	if (!valid) {
		return `${ds.label}: cohort.massSessionDirs must be an array of objects with a dir, such as [{ dir: "a/sessions" }]`
	}
	return `${ds.label}: cohort.massSessionDirs has a dir that cannot be used as a session folder of this dataset`
}

// the paths of a registration, with those that the dataset added during its init: the ones that it has in
// the generated path list, and the ones that were kept, see addDsDeclaredPaths()
function allDeclared(r: Registration): Declared[] {
	const version = getGeneratedPathsVersion()
	if (r.all?.version !== version) r.all = { version, declared: withAddedPaths(r) }
	return r.all.declared
}

function withAddedPaths(r: Registration): Declared[] {
	const paths = new Set(r.declared.map(d => d.path))
	const added: Declared[] = []
	for (const entry of [...getGeneratedPaths(getListSource(r.ds)), ...(addedPaths.get(r.ds) || [])]) {
		const path = entry.replace(/\/$/, '')
		if (paths.has(path)) continue
		paths.add(path)
		added.push({ as: 'track', path, isDir: entry.endsWith('/') })
	}
	return withPathsOnDisk(r.tpmasterdir, added.length ? [...r.declared, ...added] : r.declared)
}

// true if the file is the declared path, or under it
function covers(d: Declared, file: string): boolean {
	return file == d.path || file.startsWith(d.path + '/')
}

// the declared paths, with the path on disk of each one that is at another place on disk
function withPathsOnDisk(tpmasterdir: string | undefined, declared: Declared[]): Declared[] {
	const onDisk: Declared[] = []
	for (const d of declared) {
		const path = getPathOnDisk(tpmasterdir, d.path)
		if (path) onDisk.push({ ...d, path })
	}
	return onDisk.length ? [...declared, ...onDisk] : declared
}

/*
	The path of a declared path as it is on disk, relative to tpmasterdir, when that differs from the path as
	written: a link, or a folder above it that is a link, or another spelling that the file system takes as
	the same name. For a path that does not exist, the part of it that exists is resolved.
	Returns undefined when the path on disk is the same, is outside of tpmasterdir, or cannot be read.
*/
function getPathOnDisk(tpmasterdir: string | undefined, declared: string): string | undefined {
	if (!tpmasterdir) return
	const key = `${tpmasterdir}\0${declared}`
	if (!pathsOnDisk.has(key)) pathsOnDisk.set(key, resolveOnDisk(tpmasterdir, declared))
	return pathsOnDisk.get(key)
}

// realpathSync.native(), as the check of a request does: it also gives the letter case that a name has on disk
function resolveOnDisk(tpmasterdir: string, declared: string): string | undefined {
	try {
		const tp = fs.realpathSync.native(tpmasterdir)
		const segments = declared.split('/')
		const rest: string[] = []
		while (segments.length) {
			let resolved: string
			try {
				resolved = fs.realpathSync.native(path.join(tp, ...segments))
			} catch (_) {
				// this part does not exist, or cannot be read: resolve what is above it
				rest.unshift(segments.pop() as string)
				continue
			}
			const onDisk = toListEntry(path.join(resolved, ...rest), false, tp)
			return onDisk && onDisk != declared ? onDisk : undefined
		}
	} catch (_) {
		// as written only
	}
	return
}
