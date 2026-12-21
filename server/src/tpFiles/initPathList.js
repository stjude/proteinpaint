import fs from 'fs'
import path from 'path'
import serverconfig from '../serverconfig.js'
import {
	negatedFolder,
	negatedBlockedFolder,
	negatedEntryMessage,
	hasPatternChars,
	foldSpelling
} from './listEntries.js'
import { trackGenomeFileKeys, getListEntries, isListedKey } from './dsFileKeys.ts'
import { setDsTpFiles, clearTpFileRegistry, getDataDirOverlaps } from './registry.ts'
import { clearDsClaims, getClaimedDirOverlaps } from './claims.ts'
import {
	setGeneratedPaths,
	clearGeneratedPaths,
	getListSource,
	isSameOrUnderEntry,
	getGeneratedPaths
} from './pathList.ts'

/*
How initGenomesDs() in initGenomesDs.js fills the generated path list, see pathList.ts, and compares the negated
entries of serverconfig.whiteListPaths[] to the paths that the genomes and datasets declare.
*/

// negated entry of serverconfig.whiteListPaths[] => { folder, folded, named, matched }, with the folder under
// which it allows no path, that folder as it is compared, whether the entry names that folder, and whether a
// genome or dataset declares a path under it
const negatedEntries = new Map()
// false when the paths of a dataset are not known: it was skipped, or did not load to where they are known
let allDsListed = true

// true for a folder that is on disk under tpmasterdir, as it is written
function folderExists(folder) {
	try {
		return fs.statSync(path.join(serverconfig.tpmasterdir, folder)).isDirectory()
	} catch (_) {
		return false
	}
}

/*
	entry: a value of negatedEntries
	paths[]: list entries, a folder ends with "/"

	returns true when one of the paths is under the folder of the entry; or when the folder is under one of
	these that is a folder, and is on disk. The paths are compared as a request path is, see isListedPath().
*/
function hasPathUnder(entry, paths) {
	entry.folded ??= foldSpelling(entry.folder)
	let exists
	return paths.some(e => {
		const folded = foldSpelling(e)
		if (isSameOrUnderEntry(folded.replace(/\/$/, ''), entry.folded)) return true
		if (!folded.endsWith('/') || !isSameOrUnderEntry(entry.folded, folded)) return false
		exists ??= folderExists(entry.folder)
		return exists
	})
}

/*
	label: of a genome or dataset
	declared[]: every path that it declares as list entries, also one of a key that gives no entry in the list

	marks the negated entries that apply to one of these paths, see hasPathUnder()
	returns the number of such entries that do not name a folder, each of which is reported with the label
*/
function matchNegatedEntries(label, declared) {
	let warnings = 0
	for (const [p, entry] of negatedEntries) {
		if (!hasPathUnder(entry, declared)) continue
		entry.matched = true
		if (entry.named) continue
		warnings++
		console.warn(`!!! ${label}: ${negatedEntryMessage(p)}`)
	}
	return warnings
}

// to be called when the paths of a dataset are not known, see allDsListed
export function dsNotListed() {
	allDsListed = false
}

/*
	The generated path list, see pathList.ts: the paths that the genomes and datasets declare under a key that
	gives an entry, see getListEntries() in dsFileKeys.ts, are the ones that utils.illegalpath() allows when it
	checks the list, besides serverconfig.whiteListPaths.
	- the entries of all genomes are set here, by startPathList(), before a genome is validated or a dataset is loaded
	- the entries of a dataset are set before its init, see setDsListEntries()
	So a path of a genome or dataset is in the list before any code checks it, at init or for a request.

	Each negated entry of serverconfig.whiteListPaths[] is compared to the paths that the genomes and datasets
	declare, see matchNegatedEntries() and checkUnmatchedNegatedEntries().

	genomes{}: the loaded genomes
	serverconfig: the one that initGenomesDs() was given
*/
export function startPathList(genomes, serverconfig) {
	clearGeneratedPaths()
	// what each dataset declares for the termdb/file route, see registry.ts and setDsListEntries()
	clearTpFileRegistry()
	// read again after this, see readDsClaims() in claims.ts
	clearDsClaims()
	negatedEntries.clear()
	allDsListed = true
	for (const p of Array.isArray(serverconfig.whiteListPaths) ? serverconfig.whiteListPaths : []) {
		const folder = negatedBlockedFolder(p)
		if (folder) negatedEntries.set(p, { folder, named: !!negatedFolder(p), matched: false })
	}
	for (const genomename in genomes) {
		const result = trackGenomeFileKeys(genomes[genomename])
		const entries = getListEntries(result, { tpmasterdir: serverconfig.tpmasterdir })
		if (serverconfig.debugmode) warnPathSegments(genomename, result)
		setGeneratedPaths(getListSource(genomes[genomename], genomename), entries)
		if (!result) allDsListed = false
		matchNegatedEntries(genomename, getListEntries(result, { tpmasterdir: serverconfig.tpmasterdir, withInit: true }))
	}
}

/*
	A negated entry for which no genome or dataset has a path under its folder does not keep any of their
	files from being read, and cannot be told from a mistake in the entry.
	- The server does not start for such an entry that does not name a folder, or that names a folder that is
	  written as a pattern and is not on disk: !a/{b,c}/** names the folder a/{b,c}.
	  When the paths of a dataset are not known, such as of one that was skipped or did not load, the entry is
	  reported instead.
	- Another such entry is reported.
	Not when only some of the datasets are loaded.
*/
export function checkUnmatchedNegatedEntries() {
	// also the paths that were added while a dataset was loaded
	const generated = getGeneratedPaths()
	for (const [p, entry] of negatedEntries) {
		if (entry.matched || hasPathUnder(entry, generated)) continue
		const { folder, named } = entry
		const message =
			`serverconfig.whiteListPaths: "${p}" ` +
			(named ? `names the folder "${folder}", and` : `does not name a folder, and`) +
			` no genome or dataset has a file under "${folder}/"`
		if ((!named || (hasPatternChars(folder) && !folderExists(folder))) && allDsListed) throw message
		console.warn(`!!! ${message}`)
	}
}

/*
	sets the entries of a dataset in the generated path list, from the result of trackDsFileKeys();
	a path template is expanded by the chromosome names of the genome

	dataDirs: optional, the dataDirs of the dataset entry of serverconfig, see setDsTpFiles() in registry.ts
	claimsDataDirs: optional, the dataDirs of the claims of the dataset, which are then its only data folders

	returns the number of negated entries that do not name a folder and apply to the dataset
*/
export function setDsListEntries(ds, g, result, dataDirs, claimsDataDirs) {
	const chrs = [...Object.keys(g.majorchr || {}), ...Object.keys(g.minorchr || {})]
	const entries = getListEntries(result, { tpmasterdir: serverconfig.tpmasterdir, chrs })
	// first, since it throws for a dataset that cannot be registered, which then has no entry in the list
	setDsTpFiles(ds, result, { tpmasterdir: serverconfig.tpmasterdir, chrs, dataDirs, claimsDataDirs })
	setGeneratedPaths(getListSource(ds, `${ds.genomename}/${ds.label}`), entries)
	const warnings = negatedEntries.size
		? matchNegatedEntries(
				`${ds.genomename}/${ds.label}`,
				getListEntries(result, { tpmasterdir: serverconfig.tpmasterdir, chrs, withInit: true })
		  )
		: 0
	if (serverconfig.debugmode) {
		warnListEntryTypes(ds, entries)
		warnPathSegments(`${ds.genomename}/${ds.label}`, result)
	}
	return warnings
}

// in debugmode, report a declared path that has an empty or "." segment, such as a//b or ./a: a request for a
// path that is written that way is not allowed, see isListedPath() in listedPath.js
function warnPathSegments(label, result) {
	for (const e of result?.entries || []) {
		// a path that is not an entry of the list is not requested
		if (!isListedKey(e) || typeof e.value != 'string' || path.isAbsolute(e.value)) continue
		const segments = e.value.replace(/\/$/, '').split('/')
		if (segments.some(segment => segment === '' || segment === '.'))
			console.warn(`!!! ${label}: ${e.dsPath}="${e.value}" has an empty or "." path segment`)
	}
}

// in debugmode, report an entry whose type on disk differs from its key in dsFileKeys.ts: a folder that is
// listed as a file allows none of its files, and a file that is listed as a folder allows nothing
function warnListEntryTypes(ds, entries) {
	for (const entry of entries) {
		let stat
		try {
			stat = fs.statSync(path.join(serverconfig.tpmasterdir, entry))
		} catch (e) {
			continue // a missing path is reported by the init of the dataset
		}
		if (stat.isDirectory() != entry.endsWith('/')) {
			const [is, listed] = stat.isDirectory() ? ['folder', 'file'] : ['file', 'folder']
			console.warn(`!!! ${ds.genomename}/${ds.label}: ${entry} is a ${is}, and its key is a ${listed} in dsFileKeys.ts`)
		}
	}
}

/*
	The files of a data folder of a dataset, see dataDirs in registry.ts, are files of that dataset. An entry of
	serverconfig.whiteListPaths[] that is not negated, and that is such a folder or is under or above one, lists
	files of the dataset as files that are not of a dataset. The server does not start for such an entry.
	The same holds for a data folder of the claims of a dataset entry that is not loaded, such as one that is
	skipped or filtered out, see getClaimedDirOverlaps() in claims.ts.
	To be called after the datasets are loaded.

	serverconfig: the one that initGenomesDs() was given
*/
export function checkListEntriesOfDataDirs(serverconfig) {
	const entries = (Array.isArray(serverconfig.whiteListPaths) ? serverconfig.whiteListPaths : []).filter(
		p => typeof p == 'string' && p && p[0] != '!'
	)
	const overlaps = getDataDirOverlaps(entries, serverconfig.tpmasterdir).map(o => ({
		entry: o.entry,
		dir: o.dir,
		genome: o.dataset.genome,
		dslabel: o.dataset.dslabel
	}))
	// once per entry and dataset
	for (const c of getClaimedDirOverlaps(entries, serverconfig)) {
		if (overlaps.some(o => o.entry == c.entry && o.genome == c.genome && o.dslabel == c.dslabel)) continue
		overlaps.push(c)
	}
	if (!overlaps.length) return
	throw (
		`serverconfig.whiteListPaths: ` +
		overlaps.map(o => `"${o.entry}" and the data folder "${o.dir}/" of ${o.genome}/${o.dslabel}`).join(', ') +
		`: an entry must not be a data folder of a dataset, or be under or above one`
	)
}
