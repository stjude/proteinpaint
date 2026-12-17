import fs from 'fs'
import { toListEntry } from './pathList.ts'
import { getDsDataDirs, getDsDeclaredPaths } from './registry.ts'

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

Folder names are compared without regard to letter case, which only refuses more.
*/

/** A dataset whose files are not known: by says how its data folders are found */
type UnloadedDataset =
	/** by the usable folders of the dataDirs[] of its serverconfig entry, in lower case and without a
	 * trailing slash */
	| { by: 'dataDirs'; genome: string; dslabel: string; dirs: string[] }
	/** without such folders: by every folder that has the name of the dataset */
	| { by: 'name'; genome: string; dslabel: string }

// tpmasterdir as it is on disk when it was first asked for, kept for the last value that could be resolved
const onDisk: { tpmasterdir?: string; path?: string } = {}

/**
 The datasets of serverconfig whose files are not known now, see isLoaded(), with their data folders.

 serverconfig: with genomes[].datasets[] and tpmasterdir
 genomes: the genomes of the server, with their loaded datasets
*/
export function getUnloadedDatasets(serverconfig: any, genomes: any): UnloadedDataset[] {
	const unloaded: UnloadedDataset[] = []
	for (const { genome, entry } of dsEntries(serverconfig)) {
		if (isLoaded(genomes, genome, entry.name)) continue
		const dirs = getDataDirs(entry, serverconfig.tpmasterdir)?.map(dir => dir.toLowerCase())
		if (dirs) unloaded.push({ by: 'dataDirs', genome, dslabel: entry.name, dirs })
		else unloaded.push({ by: 'name', genome, dslabel: entry.name })
	}
	return unloaded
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

 The datasets that are not loaded are reported last, in one line that is not a warning: such a dataset was
 skipped or filtered out, which is as intended, or its file did not load, which has its own messages.

 Returns the messages.
*/
export function reportDsDataDirs(serverconfig: any, genomes: any): string[] {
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
		if (!isLoaded(genomes, genome, entry.name)) {
			const dirs = getDataDirs(entry, serverconfig.tpmasterdir)
			messages.push(
				`${id} has paths that are not known: the termdb/file route sends no file without a dataset from ` +
					(dirs
						? dirs.map(dir => `"${dir}/"`).join(', ')
						: `a folder named "${entry.name}", since its serverconfig entry has no dataDirs`)
			)
			continue
		}
		// of the dataset file and of the serverconfig entry
		const ds = getLoaded(genomes, genome, entry.name)
		const { dirs } = getDsDataDirs(ds)
		const paths = getDsDeclaredPaths(ds)
		if (!dirs) {
			if (paths.length) noDataDirs.push(id)
			continue
		}
		const lower = dirs.map(dir => dir.toLowerCase())
		const outside = paths.filter(
			p => !lower.some(dir => p.toLowerCase() == dir || p.toLowerCase().startsWith(dir + '/'))
		)
		if (outside.length) {
			messages.push(`${id}: dataDirs does not have ${outside.length} of its paths, such as "${outside[0]}"`)
		}
	}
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

// each dataset entry of serverconfig with a name, with its genome name
function* dsEntries(serverconfig: any): Generator<{ genome: string; entry: any }> {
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
