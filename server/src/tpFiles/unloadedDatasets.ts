import { toListEntry } from './pathList.ts'
import { getDsDeclaredPaths } from './registry.ts'

/*
The data folders of the datasets of serverconfig.genomes[].datasets[], for the termdb/file route, see
checkTpFileRequest() in fileRequest.ts.

A dataset that is not loaded declares no path, see registry.ts: it was skipped or filtered out, or its file
did not load. The route then does not know which files are its files, and does not send a file without a
dataset from its data folders:

- the folders of the dataDirs[] of its entry in serverconfig, relative to tpmasterdir, such as
  { name: 'ABC', jsfile: './dataset/abc.js', dataDirs: ['files/hg38/abc'] }
- for an entry without dataDirs[]: every folder that has the name of the dataset

Folder names are compared without regard to letter case, which only refuses more.
*/

type UnloadedDataset = {
	genome: string
	dslabel: string
	/** the usable folders of dataDirs[], in lower case and without a trailing slash; undefined without dataDirs[] */
	dirs?: string[]
}

// the usable folders of the dataDirs[] of a dataset entry; undefined for an entry without one that is usable
function getDataDirs(entry: any, tpmasterdir?: string): string[] | undefined {
	if (!Array.isArray(entry?.dataDirs)) return
	const dirs: string[] = []
	for (const dir of entry.dataDirs) {
		const usable = toListEntry(dir, true, tpmasterdir)
		if (usable) dirs.push(usable.replace(/\/$/, ''))
	}
	return dirs.length ? dirs : undefined
}

// true for a dataset entry whose dataDirs is set and is not an array of folders under tpmasterdir
function hasInvalidDataDirs(entry: any, tpmasterdir?: string): boolean {
	if (entry?.dataDirs === undefined) return false
	if (!Array.isArray(entry.dataDirs) || !entry.dataDirs.length) return true
	return entry.dataDirs.some(dir => !toListEntry(dir, true, tpmasterdir))
}

function isLoaded(genomes: any, genome: string, dslabel: string): boolean {
	if (!genomes || !Object.hasOwn(genomes, genome)) return false
	const datasets = genomes[genome]?.datasets
	return !!datasets && Object.hasOwn(datasets, dslabel) && !!datasets[dslabel]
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

/**
 The datasets of serverconfig that are not loaded now, with their data folders.

 serverconfig: with genomes[].datasets[] and tpmasterdir
 genomes: the genomes of the server, with their loaded datasets
*/
export function getUnloadedDatasets(serverconfig: any, genomes: any): UnloadedDataset[] {
	const unloaded: UnloadedDataset[] = []
	for (const { genome, entry } of dsEntries(serverconfig)) {
		if (isLoaded(genomes, genome, entry.name)) continue
		const dirs = getDataDirs(entry, serverconfig.tpmasterdir)?.map(dir => dir.toLowerCase())
		unloaded.push({ genome, dslabel: entry.name, dirs })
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
		if (d.dirs) {
			if (d.dirs.some(dir => lower.startsWith(dir + '/'))) return d
		} else if (folders.includes(d.dslabel.toLowerCase())) return d
	}
	return
}

/**
 To be called when the server starts, after the datasets are loaded. Reports
 - each dataset that is not loaded, and the folders from which the route sends no file without a dataset
 - a dataDirs value that is not usable
 - a loaded dataset that declares a path outside of its dataDirs[], which then do not name all of its data

 Returns the messages.
*/
export function reportDsDataDirs(serverconfig: any, genomes: any): string[] {
	const messages: string[] = []
	for (const { genome, entry } of dsEntries(serverconfig)) {
		const id = `${genome}/${entry.name}`
		if (hasInvalidDataDirs(entry, serverconfig.tpmasterdir)) {
			messages.push(`${id}: dataDirs in serverconfig must be an array of folders under tpmasterdir`)
		}
		const dirs = getDataDirs(entry, serverconfig.tpmasterdir)
		if (!isLoaded(genomes, genome, entry.name)) {
			messages.push(
				`${id} is not loaded: the termdb/file route sends no file without a dataset from ` +
					(dirs
						? dirs.map(dir => `"${dir}/"`).join(', ')
						: `a folder named "${entry.name}", since its serverconfig entry has no dataDirs`)
			)
			continue
		}
		if (!dirs) continue
		const lower = dirs.map(dir => dir.toLowerCase())
		const outside = getDsDeclaredPaths(genomes[genome].datasets[entry.name]).filter(
			p => !lower.some(dir => p.toLowerCase() == dir || p.toLowerCase().startsWith(dir + '/'))
		)
		if (outside.length) {
			messages.push(
				`${id}: dataDirs in serverconfig does not have ${outside.length} of its paths, such as "${outside[0]}"`
			)
		}
	}
	for (const message of messages) console.warn(`!!! ${message}`)
	return messages
}
