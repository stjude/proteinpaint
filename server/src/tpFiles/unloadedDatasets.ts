import { foldSpelling } from './listEntries.js'
import { getDsDataDirs, getDsDeclaredPaths, getDsAddedPaths } from './registry.ts'
import { getEntryClaims } from './claims.ts'
import { getRequestClaim } from './claimedPath.ts'

/*
The data folders of the datasets of serverconfig.genomes[].datasets[], for the checks of a request for a
file, see checkTpPath() in fileRequest.ts.

The data folders of a dataset are the dataDirs[] of its claims, see claims.ts, loaded or not. A dataDirs[]
of a dataset file or of a dataset entry of serverconfig is not read, and is reported when the server starts.

The paths of a dataset that is not loaded are not all known: it was skipped or filtered out, or its file
did not load, and only one that was registered before it failed has its declarations kept, see registry.ts.
The same holds for a loaded dataset whose keys were not all read. When such a
dataset has no claims, the server does not know which files are its files: every file under a folder that
has the name of the dataset is then taken as one of them, and is not sent, see isInFolderNamedAsDataset().
*/

/**
 True for a path under a folder that has the name of a dataset of serverconfig whose files are not known,
 see isLoaded(), and that has no claims. To be asked for a path in no data folder of claims: the claims
 above such a folder say whose files it holds.

 file: a path relative to tpmasterdir, as written by a request that passed illegalpath(), or as it is on disk
 Names are compared in one spelling for those that a file system may take as the same, see foldSpelling(),
 which only refuses more.
*/
export function isInFolderNamedAsDataset(file: string, serverconfig: any, genomes: any): boolean {
	if (typeof file != 'string' || !file) return false
	// the folders of the path, without the name of the file
	const folders = foldSpelling(file).split('/').slice(0, -1)
	for (const { genome, entry } of dsEntries(serverconfig)) {
		if (getEntryClaims(entry).claims == 'stated' || isLoaded(genomes, genome, entry.name)) continue
		if (folders.includes(foldSpelling(entry.name))) return true
	}
	return false
}

/**
 To be called when the server starts, after the datasets are loaded. Reports, each as a warning
 - a loaded dataset whose keys were not all read, and the folders from which the route sends no file without
   a dataset
 - a dataset without claims that has dataDirs[], in its dataset file or in its entry in serverconfig: it is
   not read
 - a loaded dataset that has credentials and declares a path that is not its own by the claims of the
   datasets, see getPathsOutsideClaims(): with the number of such paths and one of them. With such a path
   under a key the dataset is not loaded, see initGenomesDs.js, so these are paths that it added during
   its init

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
	for (const { genome, entry } of dsEntries(serverconfig)) {
		const id = `${genome}/${entry.name}`
		const unread = getUnreadDataDirsMessage(id, entry, getLoaded(genomes, genome, entry.name))
		if (unread) messages.push(unread)
		if (!getLoaded(genomes, genome, entry.name)) {
			notLoaded.push(id)
			continue
		}
		const ds = getLoaded(genomes, genome, entry.name)
		const credentialsMessage = getCredentialsMessage(ds, genome, entry.name, serverconfig, hasCredentials)
		if (!isLoaded(genomes, genome, entry.name)) {
			const dirs = getEntryDataDirs(entry)
			messages.push(
				`${id} has paths that are not known: the termdb/file route sends no file without a dataset from ` +
					(dirs?.length
						? dirs.map(dir => `"${dir}/"`).join(', ')
						: dirs
						? `no folder, since its claims have no dataDirs`
						: `a folder named "${entry.name}", since it has no claims`)
			)
			if (credentialsMessage) messages.push(credentialsMessage)
			continue
		}
		if (credentialsMessage) messages.push(credentialsMessage)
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

// The message for a dataset without claims that has dataDirs[] in its dataset object or in its entry in
// serverconfig, which is not read; undefined for any other dataset. With claims, such a dataset is not
// loaded, see getDataDirsError() in claims.ts.
function getUnreadDataDirsMessage(id: string, entry: any, ds: any): string | undefined {
	if (getEntryClaims(entry).claims == 'stated') return
	if (entry?.dataDirs === undefined && ds?.dataDirs === undefined) return
	return `${id}: its dataDirs is not read. The data folders of a dataset are the dataDirs of its claims`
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
	return [
		...getKeyPathsOutsideClaims(ds, dataset, serverconfig),
		...filterOutsideClaims(getDsAddedPaths(ds), dataset, serverconfig)
	]
}

/**
 The same, of only the paths that the dataset declares under a key: these are known before its init, see
 getOutsideClaimsError() in initGenomesDs.js.
*/
export function getKeyPathsOutsideClaims(
	ds: object,
	dataset: { genome: string; dslabel: string },
	serverconfig: any
): string[] {
	return filterOutsideClaims(getDsDeclaredPaths(ds), dataset, serverconfig)
}

function filterOutsideClaims(paths: string[], dataset: { genome: string; dslabel: string }, serverconfig: any) {
	const hasCredential = () => true
	return paths.filter(path => {
		const claim = getRequestClaim(path, dataset, hasCredential, serverconfig)
		return claim.path != 'own' && claim.path != 'shared'
	})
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
// data folders, of its claims, which are then taken to hold its files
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

// the data folders of a dataset entry: of its claims, see claims.ts, also when they have no folder;
// undefined for an entry without claims, which is found by its name
function getEntryDataDirs(entry: any): string[] | undefined {
	const claims = getEntryClaims(entry)
	return claims.claims == 'stated' ? claims.dataDirs : undefined
}
