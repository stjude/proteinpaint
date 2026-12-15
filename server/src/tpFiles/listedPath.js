import serverconfig from '../serverconfig.js'
import { negatedBlockedFolder, foldSpelling, ignorableChars, listsAllPaths } from './listEntries.js'
import { isGeneratedPath, isSameOrUnderEntry } from './pathList.ts'

/*
The check of a path against the path list, for illegalpath() in utils.js: the hand-written entries of
serverconfig.whiteListPaths[], and then the generated list of pathList.ts.

This module does not import utils.js, which imports it.
*/

// the upper limit of the length of one path segment, as of a file name
const maxSegmentLength = 255

// the paths that were logged as not in the path list, to log each one time, up to a limit per time window
const loggedUnlistedPaths = new Set()
const maxLoggedUnlistedPaths = 500
const unlistedPathLogWindow = 60 * 60 * 1000 // ms
const maxLoggedPathLength = 300
let unlistedPathLogStart = 0

/*
	s: a path that passed the other rules of illegalpath(), so it has no whitespace or control character

	Logs a path that is rejected for not being in the path list, so that an entry that a host is missing in
	serverconfig.whiteListPaths[] can be found in the server log.
	- only the start of a long path is kept and logged
	- a character that is not printable ASCII is logged as its code
	- the limit applies per time window, so that the log is not filled and does not stop for good
*/
// for a spec, to start the time window of the log again
export function resetUnlistedPathLog() {
	loggedUnlistedPaths.clear()
	unlistedPathLogStart = 0
}

export function logUnlistedPath(s) {
	const now = Date.now()
	if (now - unlistedPathLogStart >= unlistedPathLogWindow) {
		loggedUnlistedPaths.clear()
		unlistedPathLogStart = now
	}
	// copied through a Buffer, since the result of slice() may keep a reference to the whole of a long string
	const shown = Buffer.from(
		s.slice(0, maxLoggedPathLength).replace(/[^\x21-\x7e]/g, c => '\\u{' + c.codePointAt(0).toString(16) + '}')
	).toString()
	if (loggedUnlistedPaths.has(shown) || loggedUnlistedPaths.size >= maxLoggedUnlistedPaths) return
	loggedUnlistedPaths.add(shown)
	console.log(`file path is not in the path list: ${shown}`)
	if (loggedUnlistedPaths.size == maxLoggedUnlistedPaths)
		console.log(
			`file path is not in the path list: reached ${maxLoggedUnlistedPaths} paths, no more are logged for up to an hour`
		)
}

/*
	s: a path relative to tpmasterdir, that passed the other rules of illegalpath()

	The path list is the entries of serverconfig.whiteListPaths[], which are written by hand per host, and then
	the generated list of the paths that the loaded genomes and datasets declare for a path check, see
	pathList.ts.
	Returns true if the path is in the list. Without any entry, no path is.

	serverconfig.whiteListPaths[] is read in the order as entered:
	- an entry is a literal path, of a file or of a folder. It allows the same path, and a path under it as a
	  folder, on whole path segments: a/b allows a/b and a/b/c, but not a/bc. It is not a pattern: no character
	  of an entry has a special meaning, and the server does not start with an entry that has a pattern
	  character, see checkWhiteListPaths() in listEntries.js.
	- a negated entry never allows a path. It names one folder, as !a/b, !a/b/ or !a/b/**, and rejects that
	  folder and every path under it, also a path of the generated list, unless an entry before it allows the
	  path. The folder is taken as it is written and is not a pattern, see negatedFolder() in listEntries.js.
	  An entry that does not name a folder rejects every path under the folders that it starts with, see
	  negatedBlockedFolder() there; without such a folder, no path is in the list. The comparison to the folder
	  of a negated entry does not regard letter case.
	- an entry that is not a string, or is empty, is skipped
	A path that no entry allows or rejects is allowed if it is in the generated list.
	When the only entry is allPathsEntry of listEntries.js, as checked when the server starts, every path is in
	the list, as it is written.

	A path with an empty or "." segment is not in the list, such as a//b, a/./b, ./a or a/: the path is compared
	to the entries as it is written, and it must be written in the one way that names the file. A path with a
	segment that is longer than a file name may be is not in the list either.
*/
export function isListedPath(s) {
	if (typeof s != 'string' || !s) return false
	// the list is not checked, see allPathsEntry in listEntries.js
	if (listsAllPaths) return true
	if (s.split('/').some(segment => segment === '' || segment === '.' || segment.length > maxSegmentLength)) return false
	// a code point that is not visible, and that a file system may ignore in a name
	if (s.search(ignorableChars) != -1) return false
	return checkListEntries(s) ?? isGeneratedPath(s)
}

/*
	compares a path to the entries of serverconfig.whiteListPaths[], in their order
	returns true for a path that an entry allows, false for one that a negated entry rejects, else undefined

	A path is compared to the folder of a negated entry without regard to letter case, to the unicode form
	and to ignorable code points, since a file system may take two such spellings as the same name.
*/
export function checkListEntries(s) {
	if (!Array.isArray(serverconfig.whiteListPaths)) return
	let folded
	for (const p of serverconfig.whiteListPaths) {
		if (typeof p != 'string' || !p) continue // not a usable entry, allows nothing
		if (p[0] != '!') {
			if (isSameOrUnderEntry(s, p)) return true
			continue
		}
		// NOTE for safety:
		// a negated entry is only used to detect an illegal path,
		// a path that is not under its folder is not legal for that reason
		const folder = negatedBlockedFolder(p)
		if (!folder) return false
		folded ??= foldSpelling(s)
		if (isSameOrUnderEntry(folded, foldSpelling(folder))) return false
	}
}
