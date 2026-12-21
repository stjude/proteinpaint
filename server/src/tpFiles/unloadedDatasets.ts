import fs from 'fs'
import { toListEntry } from './pathList.ts'
import { foldSpelling } from './listEntries.js'
import { getDsDataDirs, getDsDeclaredPaths, getDsAddedPaths, getDataDirsOfDatasets } from './registry.ts'
import { getEntryClaims } from './claims.ts'
import { getRequestClaim } from './claimedPath.ts'

/*
The data folders of the datasets of serverconfig.genomes[].datasets[], for the termdb/file route, see
checkTpFileRequest() in fileRequest.ts.

A dataset that is not loaded declares no path, see registry.ts: it was skipped or filtered out, or its file
did not load. The same holds for the paths of a loaded dataset whose keys were not all read, and that has no
data folder, of its dataset file or of its serverconfig entry. The route then does not know which files are
its files, and does not send a file without a dataset from its data folders:

- the folders of the dataDirs[] of its entry in serverconfig, relative to tpmasterdir, such as
  { name: 'ABC', jsfile: './dataset/abc.js', dataDirs: ['files/hg38/abc'] }; for a dataset that is loaded,
  these are added to the dataDirs[] of the dataset file, see setDsTpFiles() in registry.ts
- for an entry without dataDirs[]: every folder that has the name of the dataset
- for an entry that has claims, see claims.ts: the folders of the dataDirs[] of its claims instead, and no
  other folder

Folder names are compared without regard to letter case, which only refuses more.
*/

/** A dataset whose files are not known: by says how its data folders are found */
type UnloadedDataset =
	/** by the usable folders of the dataDirs[] of its serverconfig entry, without a trailing slash; in lower
	 * case, except from getUnloadedDatasetsAsWritten() */
	| { by: 'dataDirs'; genome: string; dslabel: string; dirs: string[] }
	/** without such folders: by every folder that has the name of the dataset */
	| { by: 'name'; genome: string; dslabel: string }

/** A dataset with its data folders, as written and without a trailing slash; loaded is true for the dataset
 * that is loaded now under its genome and label */
export type DsDataDirs = { genome: string; dslabel: string; loaded: boolean; dirs: string[] }

// tpmasterdir as it is on disk when it was first asked for, kept for the last value that could be resolved
const onDisk: { tpmasterdir?: string; path?: string } = {}

/**
 The datasets of serverconfig whose files are not known now, see isLoaded(), with their data folders.

 serverconfig: with genomes[].datasets[] and tpmasterdir
 genomes: the genomes of the server, with their loaded datasets
*/
export function getUnloadedDatasets(serverconfig: any, genomes: any): UnloadedDataset[] {
	return getUnloadedDatasetsAsWritten(serverconfig, genomes).map(d =>
		d.by == 'dataDirs' ? { ...d, dirs: d.dirs.map(dir => dir.toLowerCase()) } : d
	)
}

/** As getUnloadedDatasets(), with the data folders as they are written */
export function getUnloadedDatasetsAsWritten(serverconfig: any, genomes: any): UnloadedDataset[] {
	const unloaded: UnloadedDataset[] = []
	for (const { genome, entry } of dsEntries(serverconfig)) {
		if (isLoaded(genomes, genome, entry.name)) continue
		// of its claims, also when they have no folder: the dataset then has no data folder
		const dirs = getEntryDataDirs(entry, serverconfig.tpmasterdir)
		if (dirs) unloaded.push({ by: 'dataDirs', genome, dslabel: entry.name, dirs })
		else unloaded.push({ by: 'name', genome, dslabel: entry.name })
	}
	return unloaded
}

/**
 Every dataset with its data folders, once per genome and label: the registered ones, loaded or not, see
 registry.ts, and the datasets of serverconfig that have dataDirs[] in their entry, or in their claims. The folders of datasets with the same genome and label are taken together,
 such as of two entries of serverconfig with one name, or of a dataset that is registered twice: it is then
 loaded when one of the two is, also one without a data folder.
*/
export function getAllDataDirs(serverconfig: any, genomes: any): DsDataDirs[] {
	const all: DsDataDirs[] = []
	const add = (d: DsDataDirs) => {
		const same = all.find(a => a.genome == d.genome && a.dslabel == d.dslabel)
		if (!same) return all.push({ ...d, dirs: [...d.dirs] })
		same.loaded ||= d.loaded
		for (const dir of d.dirs) if (!same.dirs.includes(dir)) same.dirs.push(dir)
	}
	for (const { dataset, dirs } of getDataDirsOfDatasets()) {
		const loaded = getLoaded(genomes, dataset.genome, dataset.dslabel) === dataset.ds
		add({ genome: dataset.genome, dslabel: dataset.dslabel, loaded, dirs })
	}
	// of every entry, also one of a loaded dataset: another entry with its name may have other folders;
	// of its claims for an entry that has them, as in getUnloadedDatasetsAsWritten()
	for (const { genome, entry } of dsEntries(serverconfig)) {
		const dirs = getEntryDataDirs(entry, serverconfig.tpmasterdir)
		if (dirs) add({ genome, dslabel: entry.name, loaded: false, dirs })
	}
	return all.filter(d => d.dirs.length)
}

/**
 Returns the dataset that is not loaded and has the file in a data folder, or undefined.

 file: a path relative to tpmasterdir, as written by a request that passed illegalpath()
*/
export function getUnloadedDatasetOfPath(file: string, serverconfig: any, genomes: any): UnloadedDataset | undefined {
	if (typeof file != 'string' || !file) return
	const lower = file.toLowerCase()
	// the folders of the path, without the name of the file
	const folders = lower.split('/').slice(0, -1)
	for (const d of getUnloadedDatasets(serverconfig, genomes)) {
		if (d.by == 'dataDirs') {
			if (d.dirs.some(dir => lower.startsWith(dir + '/'))) return d
		} else if (folders.includes(d.dslabel.toLowerCase())) return d
	}
	return
}

/**
 To be called when the server starts, after the datasets are loaded. Reports, each as a warning
 - a loaded dataset whose keys were not all read, and the folders from which the route sends no file without
   a dataset
 - a dataDirs value of serverconfig that is not usable
 - a loaded dataset that declares a path outside of its dataDirs[], which then do not name all of its data
 - the loaded datasets that declare paths and have no dataDirs[], in one line
 - a loaded dataset that has credentials and declares a path that is not its own by the claims of the
   datasets, see getPathsOutsideClaims(): with the number of such paths and one of them
 - each pair of datasets, loaded or not, whose data folders overlap: the same folder, or one inside the other

 The datasets that are not loaded are reported last, in one line that is not a warning: such a dataset was
 skipped or filtered out, which is as intended, or its file did not load, which has its own messages.

 hasCredentials: optional, (dslabel) => true for a dataset that has an entry in the credentials of the server;
   without it, no dataset is reported for its credentials

 Returns the messages.
*/
export function reportDsDataDirs(
	serverconfig: any,
	genomes: any,
	hasCredentials?: (dslabel: string) => boolean
): string[] {
	const messages: string[] = []
	const notLoaded: string[] = []
	const noDataDirs: string[] = []
	for (const { genome, entry } of dsEntries(serverconfig)) {
		const id = `${genome}/${entry.name}`
		if (hasInvalidDataDirs(entry, serverconfig.tpmasterdir)) {
			messages.push(`${id}: dataDirs in serverconfig must be an array of folders under tpmasterdir`)
		}
		if (!getLoaded(genomes, genome, entry.name)) {
			notLoaded.push(id)
			continue
		}
		const ds = getLoaded(genomes, genome, entry.name)
		const credentialsMessage = getCredentialsMessage(ds, genome, entry.name, serverconfig, hasCredentials)
		if (!isLoaded(genomes, genome, entry.name)) {
			const dirs = getEntryDataDirs(entry, serverconfig.tpmasterdir)
			messages.push(
				`${id} has paths that are not known: the termdb/file route sends no file without a dataset from ` +
					(dirs?.length
						? dirs.map(dir => `"${dir}/"`).join(', ')
						: dirs
						? `no folder, since its claims have no dataDirs`
						: `a folder named "${entry.name}", since its serverconfig entry has no dataDirs`)
			)
			if (credentialsMessage) messages.push(credentialsMessage)
			continue
		}
		if (credentialsMessage) messages.push(credentialsMessage)
		// of the dataset file and of the serverconfig entry
		const { dirs } = getDsDataDirs(ds)
		const paths = getDsDeclaredPaths(ds)
		const lower = (dirs || []).map(dir => dir.toLowerCase())
		const isOutside = (p: string) => !lower.some(dir => p.toLowerCase() == dir || p.toLowerCase().startsWith(dir + '/'))
		const outside = paths.filter(isOutside)
		if (!dirs) {
			if (paths.length) noDataDirs.push(id)
			continue
		}
		if (outside.length) {
			messages.push(`${id}: dataDirs does not have ${outside.length} of its paths, such as "${outside[0]}"`)
		}
	}
	messages.push(...getDataDirOverlapMessages(serverconfig, genomes))
	if (noDataDirs.length) {
		messages.push(
			`datasets without dataDirs (${noDataDirs.length}): ${noDataDirs.join(', ')}. ` +
				`Only the paths of their keys are known as their files`
		)
	}
	for (const message of messages) console.warn(`!!! ${message}`)
	if (notLoaded.length) {
		const message =
			`datasets of serverconfig that are not loaded (${notLoaded.length}): ${notLoaded.join(', ')}. ` +
			`The termdb/file route sends no file without a dataset from their data folders`
		console.log(message)
		messages.push(message)
	}
	return messages
}

// The message for a loaded dataset that has credentials and declares paths that are not its own by the
// claims of the datasets, see getPathsOutsideClaims(); undefined for any other dataset, and without the
// function. The credentials are asked only for a dataset with such a path.
function getCredentialsMessage(
	ds: object,
	genome: string,
	dslabel: string,
	serverconfig: any,
	hasCredentials?: (dslabel: string) => boolean
): string | undefined {
	if (!hasCredentials) return
	const outside = getPathsOutsideClaims(ds, { genome, dslabel }, serverconfig)
	if (!outside.length || !hasCredentialsEntry(hasCredentials, dslabel)) return
	return (
		`${genome}/${dslabel} has credentials, and ${outside.length} of its paths are not its own by the claims of the datasets, ` +
		`such as "${outside[0]}"`
	)
}

/**
 The paths that a loaded dataset declares, under any key or as a path that it added during its init, and
 that are not its own by the claims of the datasets, see claimedPath.ts: a path that is neither in a data
 folder of the claims of the dataset, nor one that the claims of another dataset share with it. Compared as
 written, as for a request that names the dataset: so is a path in data folders of the claims of more than
 one dataset, or in one only in another spelling, and every path of a dataset without claims, whatever
 dataDirs[] its dataset file or its serverconfig entry has.

 A share with onlyIfProtected counts: this is asked for a dataset that has credentials.

 ds: the dataset object
 dataset: its genome and name in serverconfig
*/
export function getPathsOutsideClaims(
	ds: object,
	dataset: { genome: string; dslabel: string },
	serverconfig: any
): string[] {
	const hasCredential = () => true
	return [...getDsDeclaredPaths(ds), ...getDsAddedPaths(ds)].filter(path => {
		const claim = getRequestClaim(path, dataset, hasCredential, serverconfig)
		return claim.path != 'own' && claim.path != 'shared'
	})
}

// one message per pair of datasets whose data folders overlap, with the first two such folders. Folders are
// compared on whole path segments, in one spelling for the names that a file system may take as the same
function getDataDirOverlapMessages(serverconfig: any, genomes: any): string[] {
	const messages: string[] = []
	const within = (a: string, b: string) => a == b || a.startsWith(b + '/')
	const all = getAllDataDirs(serverconfig, genomes).map(d => ({ ...d, folded: d.dirs.map(foldSpelling) }))
	for (const [i, a] of all.entries()) {
		for (const b of all.slice(i + 1)) {
			for (const [j, dir] of a.folded.entries()) {
				const k = b.folded.findIndex(other => within(dir, other) || within(other, dir))
				if (k == -1) continue
				messages.push(
					`${a.genome}/${a.dslabel} and ${b.genome}/${b.dslabel} have data folders that overlap: ` +
						`"${a.dirs[j]}/" and "${b.dirs[k]}/"`
				)
				break
			}
		}
	}
	return messages
}

// true for a dataset that has credentials, or when that cannot be determined; false without the function
function hasCredentialsEntry(hasCredentials: ((dslabel: string) => boolean) | undefined, dslabel: string): boolean {
	if (!hasCredentials) return false
	try {
		return hasCredentials(dslabel) !== false
	} catch (_) {
		return true
	}
}

/** each dataset entry of serverconfig with a name, with its genome name */
export function* dsEntries(serverconfig: any): Generator<{ genome: string; entry: any }> {
	if (!Array.isArray(serverconfig?.genomes)) return
	for (const g of serverconfig.genomes) {
		if (typeof g?.name != 'string' || !Array.isArray(g.datasets)) continue
		for (const entry of g.datasets) {
			if (typeof entry?.name == 'string' && entry.name) yield { genome: g.name, entry }
		}
	}
}

// true when the files of the dataset are known: it is loaded, and either its keys were all read or it has
// data folders, which are then taken to hold its files
function isLoaded(genomes: any, genome: string, dslabel: string): boolean {
	const ds = getLoaded(genomes, genome, dslabel)
	if (!ds) return false
	const { dirs, incomplete } = getDsDataDirs(ds)
	return !incomplete || !!dirs
}

// the loaded dataset object of a dataset entry, or undefined
function getLoaded(genomes: any, genome: string, dslabel: string): any {
	if (!genomes || !Object.hasOwn(genomes, genome)) return
	const datasets = genomes[genome]?.datasets
	return (datasets && Object.hasOwn(datasets, dslabel) && datasets[dslabel]) || undefined
}

// the data folders of a dataset entry that is not registered: of its claims, see claims.ts, also when they
// have no folder; without claims, of its dataDirs[]. undefined for an entry that is found by its name
function getEntryDataDirs(entry: any, tpmasterdir?: string): string[] | undefined {
	const claims = getEntryClaims(entry)
	return claims.claims == 'stated' ? claims.dataDirs : getDataDirs(entry, tpmasterdir)
}

// the usable folders of the dataDirs[] of a dataset entry; undefined for an entry without one that is usable
function getDataDirs(entry: any, tpmasterdir?: string): string[] | undefined {
	if (!Array.isArray(entry?.dataDirs)) return
	const dirs: string[] = []
	for (const dir of entry.dataDirs) {
		const usable = toDataDir(dir, tpmasterdir)
		if (usable) dirs.push(usable.replace(/\/$/, ''))
	}
	return dirs.length ? dirs : undefined
}

// true for a dataset entry whose dataDirs is set and is not an array of folders under tpmasterdir
function hasInvalidDataDirs(entry: any, tpmasterdir?: string): boolean {
	if (entry?.dataDirs === undefined) return false
	if (!Array.isArray(entry.dataDirs)) return true
	return entry.dataDirs.some(dir => !toDataDir(dir, tpmasterdir))
}

// a folder of a dataDirs[] as a path relative to tpmasterdir, as setDsTpFiles() in registry.ts reads it: an
// absolute path may be written with tpmasterdir as it is on disk; undefined for a value that is not usable
function toDataDir(dir: unknown, tpmasterdir?: string): string | undefined {
	const usable = toListEntry(dir, true, tpmasterdir)
	if (usable || !tpmasterdir || typeof dir != 'string' || !dir.startsWith('/')) return usable
	if (onDisk.tpmasterdir !== tpmasterdir) {
		try {
			onDisk.path = fs.realpathSync.native(tpmasterdir)
			onDisk.tpmasterdir = tpmasterdir
		} catch (_) {
			// asked again the next time
			onDisk.tpmasterdir = undefined
			return
		}
	}
	return onDisk.path ? toListEntry(dir, true, onDisk.path) : undefined
}
