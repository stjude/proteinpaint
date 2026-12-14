import { toListEntry, getGeneratedPaths, getGeneratedPathsVersion, getListSource } from './pathList.ts'
import type { DsFileKeysResult } from '../dsFileKeys.ts'

/*
The registry of the file and folder paths under serverconfig.tpmasterdir that each dataset declares, for the
termdb/file route, see tpFiles/fileRequest.ts. It answers two questions:

- getDsDeclaration(): does this dataset declare this path, and as what kind of file that the route sends
- getDeclaringDatasets(): which datasets declare this path

A dataset declares the paths of all of its keys in dsFileKeys.ts, whatever their access, and the paths that
it adds to the generated path list during its init, see addDsTrackFiles() in dsFileKeys.ts. Of these, the route
sends the files of the keys with access "download", whose kind is the kind of the file.

- setDsTpFiles() registers a dataset before its init, from the result of trackDsFileKeys(), see
  setDsListEntries() in initPathList.js
- a registration is kept by dataset object, and is not removed when the init of the dataset fails: its paths
  are then still declared, and not sent, since a request cannot name a dataset that is not loaded
- a path is compared as it is written, on whole path segments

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

type Declared = {
	/** relative to tpmasterdir, without a trailing slash */
	path: string
	isDir: boolean
	/** of a key with access "download": the kind of the file, or of the files of the folder */
	kind?: string
	/** of a key with access "download": true when the dataset declares the path as sent without its login */
	skipLogin?: true
}

type Registration = TpFileDataset & {
	declared: Declared[]
	/** declared[] with the paths that the dataset added to the generated path list, for that version of the list */
	all?: { version: number; declared: Declared[] }
}

// dataset object => its registration
const registrations = new Map<object, Registration>()

/** Removes all registrations, such as before the genomes and datasets are loaded, or in a test */
export function clearTpFileRegistry() {
	registrations.clear()
}

/**
 Registers the paths that a dataset declares. To be called before the init of the dataset.

 ds: the dataset object, with its label and genomename
 result: of trackDsFileKeys() for the dataset
 opts{}
	.tpmasterdir  optional, to accept a value that is an absolute path under it
	.chrs[]       optional, the chromosome names by which a {chr} template is expanded

 Throws for a cohort.massSessionDirs that is not an array of { dir } objects, or that has a folder which the
 key table did not give as a session folder, such as for a type of dataset that the key is not read for. It
 throws after the registration, so that the dataset is not loaded with a session folder that is not known as
 one.
*/
export function setDsTpFiles(
	ds: any,
	result: DsFileKeysResult | undefined,
	opts: { tpmasterdir?: string; chrs?: string[] } = {}
) {
	const declared: Declared[] = []
	const add = (value: unknown, isDir: boolean, kind?: string, skipLogin?: boolean) => {
		const entry = toListEntry(value, isDir, opts.tpmasterdir)
		if (!entry) return
		const d: Declared = { path: entry.replace(/\/$/, ''), isDir, kind }
		if (kind && skipLogin === true) d.skipLogin = true
		declared.push(d)
	}
	const chrs = (opts.chrs || []).filter(chr => typeof chr == 'string' && chr && !chr.includes('/'))
	for (const e of result?.entries || []) {
		const values = e.isTemplate ? chrs.map(chr => e.value.replaceAll('{chr}', chr)) : [e.value]
		const kind = e.access == 'download' && typeof e.kind == 'string' && e.kind ? e.kind : undefined
		for (const v of values) add(v, !!e.isDir, kind, e.skipLogin)
	}
	registrations.set(ds, { genome: String(ds.genomename), dslabel: String(ds.label), ds, declared })

	const dirs = ds.cohort?.massSessionDirs
	if (dirs === undefined) return
	const valid = Array.isArray(dirs) && dirs.every(d => d && typeof d == 'object' && typeof d.dir == 'string' && d.dir)
	// every folder must have been registered above as a session folder; a value that is not a path under
	// tpmasterdir is in no list, and no request can name it
	const isSessionDir = (dir: unknown) => {
		const path = toListEntry(dir, true, opts.tpmasterdir)?.replace(/\/$/, '')
		return !path || declared.some(d => d.path == path && d.isDir && d.kind == 'massSession')
	}
	if (valid && dirs.every(d => isSessionDir(d.dir))) return
	// what can be read from the value is declared, without a kind
	for (const d of Array.isArray(dirs) ? dirs : [dirs]) add(typeof d == 'string' ? d : d?.dir, true)
	if (!valid) {
		throw `${ds.label}: cohort.massSessionDirs must be an array of objects with a dir, such as [{ dir: "a/sessions" }]`
	}
	throw `${ds.label}: cohort.massSessionDirs has a dir that cannot be used as a session folder of this dataset`
}

// true if the file is the declared path, or under it
function covers(d: Declared, file: string): boolean {
	return file == d.path || file.startsWith(d.path + '/')
}

// the paths of a registration, with those that the dataset added to the generated path list during its init
function allDeclared(r: Registration): Declared[] {
	const version = getGeneratedPathsVersion()
	if (r.all?.version !== version) r.all = { version, declared: withAddedPaths(r) }
	return r.all.declared
}

function withAddedPaths(r: Registration): Declared[] {
	const paths = new Set(r.declared.map(d => d.path))
	const added: Declared[] = []
	for (const entry of getGeneratedPaths(getListSource(r.ds))) {
		const path = entry.replace(/\/$/, '')
		if (!paths.has(path)) added.push({ path, isDir: entry.endsWith('/') })
	}
	return added.length ? [...r.declared, ...added] : r.declared
}

/**
 Does a dataset declare a path, and as what kind.

 ds: a dataset object
 file: a path relative to tpmasterdir

 Returns undefined when the dataset is not registered or declares neither the path nor a path above it.
 Otherwise { kind, skipLogin }: the closest declared path decides, which is the longest one that is the path,
 or is above it. kind is set when that is a file of a "download" key that is the path, or a folder of a
 "download" key that is the path or is above it; it is undefined when the closest declared path is of another key, or when two
 keys declare that path and are not the same kind of "download". A path that is declared without a kind is
 not sent. skipLogin is true when the path has a kind and the dataset declares it as sent without its login;
 when the dataset declares the closest path more than once, every one of them must say so.
*/
export function getDsDeclaration(ds: object, file: string): { kind?: string; skipLogin?: true } | undefined {
	const r = registrations.get(ds)
	if (!r || typeof file != 'string' || !file) return
	const covering = allDeclared(r).filter(d => covers(d, file))
	if (!covering.length) return
	const length = Math.max(...covering.map(d => d.path.length))
	const closest = covering.filter(d => d.path.length == length)
	// a path under a path that is declared as a file has no kind
	const kinds = new Set(closest.map(d => (d.kind && (d.isDir || file == d.path) ? d.kind : '')))
	const [kind] = kinds
	if (kinds.size != 1 || !kind) return { kind: undefined }
	return closest.every(d => d.skipLogin === true) ? { kind, skipLogin: true } : { kind }
}

/**
 Which registered datasets declare a path: the path itself, or a path above it, under any key.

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
 another dataset declares as well, under any key: the same path, a path under it, or a path above it.

 The path of an item is the lower one of the two declared paths, where both declarations apply.

 Returns one item per path and pair of datasets, for the report when the server starts, see auth/tpFile.ts.
*/
export function getSharedTpFiles(): { path: string; dataset: TpFileDataset; other: TpFileDataset }[] {
	const shared: { path: string; dataset: TpFileDataset; other: TpFileDataset }[] = []
	const all = [...registrations.values()].map(r => ({ r, declared: allDeclared(r) }))
	for (const a of all) {
		const sent = [...new Set(a.declared.filter(d => d.kind).map(d => d.path))]
		for (const b of all) {
			if (a === b) continue
			const paths = new Set<string>()
			for (const path of sent) {
				for (const d of b.declared) {
					if (covers(d, path)) paths.add(path)
					// a path of the other dataset under this one, when this dataset sends it
					else if (d.path.startsWith(path + '/') && getDsDeclaration(a.r.ds, d.path)?.kind) paths.add(d.path)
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
