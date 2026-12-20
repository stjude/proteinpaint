import { foldSpelling } from './listEntries.js'
import { toListEntry } from './pathList.ts'
import { getAllDataDirs, getUnloadedDatasetsAsWritten, type DsDataDirs } from './unloadedDatasets.ts'

/*
The dataset whose data folder holds a path under serverconfig.tpmasterdir.

A data folder is a folder of the dataDirs[] of a dataset, of its dataset file or of its entry in serverconfig,
see registry.ts. A dataset of serverconfig whose files are not known and that has no data folder is found by
a folder that has its name, see unloadedDatasets.ts, when no data folder holds the path.

A path is compared on whole path segments, in one spelling for the names that a file system may take as the
same, see foldSpelling(): the result says when a path is in a data folder only in that spelling.

A dataset that is found by its name is not looked for when a data folder holds the path: the result then
has only the datasets of the data folders.

This is a function of a path and of what the server has loaded: it knows no request, and reads no file
under tpmasterdir.
*/

/** The datasets that have a path in a data folder: datasets says which of these objects it is */
export type PathDataset =
	| { datasets: 'none' }
	| { datasets: 'one'; dataset: FolderDataset }
	| { datasets: 'several'; all: FolderDataset[] }

/** A dataset that has a path in a folder: by says how the folder is known */
export type FolderDataset =
	/** by a data folder; loaded is true for the dataset that is loaded now under its genome and label.
	 * spelling is 'folded' when the path is in a data folder only without regard to letter case or to the
	 * Unicode compatibility form, see foldSpelling() */
	| { by: 'dataDirs'; genome: string; dslabel: string; loaded: boolean; spelling: FolderSpelling }
	/** a dataset of serverconfig whose files are not known, see unloadedDatasets.ts, and that has no data
	 * folder: by a folder of the path that has its name. It is not loaded, or is loaded with keys that
	 * were not all read. */
	| { by: 'name'; genome: string; dslabel: string }

type FolderSpelling = 'asWritten' | 'folded'

/**
 file: a path relative to tpmasterdir; it is compared as toListEntry() gives it, as a data folder is, so
   without a "." segment or an empty one. No dataset is found for a path with a ".." segment or an
   absolute one.
 serverconfig: with genomes[].datasets[] and tpmasterdir
 genomes: the genomes of the server, with their loaded datasets
*/
export function getPathDataset(file: unknown, serverconfig: any, genomes: any): PathDataset {
	const path = toListEntry(file)
	if (!path) return { datasets: 'none' }
	const withDataDirs = getAllDataDirs(serverconfig, genomes)
	let found = getByDataDirs(path, withDataDirs)
	if (!found.length) found = getByName(path, withDataDirs, serverconfig, genomes)
	if (!found.length) return { datasets: 'none' }
	if (found.length == 1) return { datasets: 'one', dataset: found[0] }
	return { datasets: 'several', all: found }
}

/** true for a path that is the folder or is under it, on whole path segments */
export function isSameOrUnder(file: string, dir: string): boolean {
	return file == dir || file.startsWith(dir + '/')
}

function getByDataDirs(file: string, withDataDirs: DsDataDirs[]): FolderDataset[] {
	const folded = foldSpelling(file)
	const found: FolderDataset[] = []
	for (const { genome, dslabel, loaded, dirs } of withDataDirs) {
		if (!dirs.some(dir => isSameOrUnder(folded, foldSpelling(dir)))) continue
		const spelling = dirs.some(dir => isSameOrUnder(file, dir)) ? 'asWritten' : 'folded'
		found.push({ by: 'dataDirs', genome, dslabel, loaded, spelling })
	}
	return found
}

// not a dataset that has a data folder, such as by another entry of serverconfig with its name
function getByName(file: string, withDataDirs: DsDataDirs[], serverconfig: any, genomes: any): FolderDataset[] {
	// the folders of the path, without the name of the file
	const folders = foldSpelling(file).split('/').slice(0, -1)
	const found: FolderDataset[] = []
	for (const d of getUnloadedDatasetsAsWritten(serverconfig, genomes)) {
		if (d.by != 'name' || !folders.includes(foldSpelling(d.dslabel))) continue
		// once for two entries of serverconfig with one name
		if ([...found, ...withDataDirs].some(f => f.genome == d.genome && f.dslabel == d.dslabel)) continue
		found.push({ by: 'name', genome: d.genome, dslabel: d.dslabel })
	}
	return found
}
