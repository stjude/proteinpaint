/*
The hand-written entries of the path list, serverconfig.whiteListPaths[], see isListedPath() in listedPath.js:
the check of the entries when the server starts, and the functions for a negated entry.

This module imports no other server module.
*/

/*
	serverconfig: as loaded by serverconfig.js

	To be called when the server starts, before a genome or dataset is loaded and before a request is handled,
	see launch() in app.ts. Sets a missing serverconfig.whiteListPaths[] to an empty array and reports it, throws for a value or
	an entry that is not usable, and reports a negated entry that does not name a folder. In debugmode with the
	test genome, it also adds the folder of the test track files to serverconfig.whiteListPaths[].

	An entry that is not negated is a literal path, of a file or of a folder: one with a pattern character is
	not usable, since it would be compared as it is written and not as the pattern that was meant.

	No entry, negated or not, is usable with white space at its start or end, or with a character that is not
	visible, see unseenChars: the message has the number of the entry in the list, where the first is 1, and
	the code of the character. A space inside of a name is as any other character.

	A list with allPathsEntry as its only entry is reported and is left as it is, and sets listsAllPaths.
*/
export function checkWhiteListPaths(serverconfig) {
	if (!('whiteListPaths' in serverconfig)) {
		serverconfig.whiteListPaths = []
		console.warn(
			[
				`!!! serverconfig.whiteListPaths is not set: a request can name a file path under tpmasterdir only when a genome or dataset declares that path.`,
				`Other requests get "illegal file path", such as for:`,
				`- a prebuilt session file, or an mdsjson or track JSON file, that is loaded by its path`,
				`- a custom track of a file, such as a bigwig, bam or bedj file`,
				`- the files of a legacy study view`,
				`To allow such files, set serverconfig.whiteListPaths to one of:`,
				`(A) an array of file or folder paths that are relative to tpmasterdir, such as ["myLab/sessions/", "myLab/tracks/a.bw"]`,
				`(B) ["${allPathsEntry}"], to not check a file path with the path list`,
				`(C) [], to keep this as it is, without this message`
			].join('\n    ')
		)
	} else if (!Array.isArray(serverconfig.whiteListPaths)) throw 'serverconfig.whiteListPaths must be an array'
	listsAllPaths = false
	if (serverconfig.whiteListPaths.includes(allPathsEntry)) {
		if (serverconfig.whiteListPaths.length != 1)
			throw `serverconfig.whiteListPaths: "${allPathsEntry}" must be the only entry`
		console.warn(
			`!!! serverconfig.whiteListPaths is ["${allPathsEntry}"]: a file path under tpmasterdir is not checked with the path list`
		)
		listsAllPaths = true
		return
	}
	for (const [i, p] of serverconfig.whiteListPaths.entries()) {
		if (typeof p != 'string' || !p) throw 'serverconfig.whiteListPaths: every entry must be a non-empty string'
		const unseen = getUnseenChar(p)
		if (unseen)
			throw (
				`serverconfig.whiteListPaths: entry ${i + 1} has the character ${unseen.code} ` +
				`as its character ${unseen.position}: an entry must not start or end with white space, ` +
				`or have a character that is not visible`
			)
		if (p[0] != '!') {
			if (patternChars.test(p))
				throw (
					`serverconfig.whiteListPaths: "${p}" has a pattern character (* ? [ ] { }), ` +
					`an entry must be the literal path of a file or of a folder, relative to tpmasterdir`
				)
			continue
		}
		if (negatedFolder(p)) continue
		// a negated entry that does not name a folder, see negatedBlockedFolder()
		const folder = negatedBlockedFolder(p)
		if (!folder)
			throw (
				`serverconfig.whiteListPaths: "${p}" must be "!" and then a folder path relative to tpmasterdir, ` +
				`as it is on disk, optionally ending with "/" or "/**"`
			)
		console.warn(negatedEntryMessage(p))
	}
	if (serverconfig.debugmode) {
		const hg38test = serverconfig.genomes.find(g => g.name == 'hg38-test')
		if (hg38test) {
			// the folder of the track files that the client integration tests request as custom tracks, such as
			// client/src/test/block.integration.spec.ts: a path from a request must be in the path list, see
			// isListedPath() in listedPath.js, and the files of a custom track are files of no dataset, in a
			// folder of their own
			const testTrackDir = 'files/hg38/customTracks/'
			if (!serverconfig.whiteListPaths.includes(testTrackDir)) serverconfig.whiteListPaths.push(testTrackDir)
		}
	}
}

// as the only entry of serverconfig.whiteListPaths[], every path is in the path list, see isListedPath() in
// listedPath.js; it is not a path, and the server does not start when the list has it with another entry
export const allPathsEntry = 'ALLOW_ALL_TP_PATHS'
// true when the list that checkWhiteListPaths() checked last has allPathsEntry as its only entry; set there,
// when the server starts, and not from the list at the time of a request
export let listsAllPaths = false

// the characters that an entry that is not negated may not have
const patternChars = /[*?[\]{}]/

// what no entry may have: white space at its start or end; white space other than a space; a control, format,
// unassigned or private-use character, one that a display ignores, or one that is shown as blank; a combining
// mark that does not follow a letter, a digit or another mark
const unseenChars = /^\s|\s$|[^\S ]|[\p{C}\p{Default_Ignorable_Code_Point}\u2800\ufffc]|(?<![\p{L}\p{N}\p{M}])\p{M}/u

/*
	p: an entry of serverconfig.whiteListPaths[]

	returns undefined, or for the first character of unseenChars in the entry:
	- code: as U+200B
	- position: of the character in the entry, where the first character is 1
*/
function getUnseenChar(p) {
	const m = unseenChars.exec(p)
	if (!m) return
	return {
		code: 'U+' + m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0'),
		position: [...p.slice(0, m.index)].length + 1
	}
}

// true for a path segment that a negated entry may have: a folder name as it is on disk
function isPlainSegment(segment) {
	return !!segment && segment != '.' && segment != '..' && !/[*?\\\s]/.test(segment)
}

/*
	p: a negated entry of serverconfig.whiteListPaths[], which starts with "!", see isListedPath() in listedPath.js

	A negated entry names one folder, as !a/b, !a/b/ or !a/b/**. The folder is taken as it is written, and is
	not a glob pattern, so a name with parentheses or brackets needs no escape.

	returns the folder, such as a/b; or undefined for an entry that does not name a folder: one that is empty,
	starts with "/", has "*", "?", a backslash or whitespace, or has an empty, "." or ".." path segment
*/
export function negatedFolder(p) {
	if (typeof p != 'string' || p[0] != '!') return
	const folder = p.slice(1).replace(/\/(\*\*)?$/, '')
	if (!folder || !folder.split('/').every(isPlainSegment)) return
	return folder
}

// code points that a file system may ignore in a name, and that are not visible
export const ignorableChars = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g

/*
	returns s in one spelling for the spellings that a file system may take as the same name: without regard
	to letter case, to the unicode form, and to ignorable code points. Used to compare a path to the folder of
	a negated entry, where taking two names as the same only rejects more.
*/
export function foldSpelling(s) {
	let t = s.replace(ignorableChars, '')
	// twice, since the case mapping of some letters gives letters that are mapped again
	for (let i = 0; i < 2; i++) t = t.normalize('NFKD').toUpperCase().toLowerCase()
	return t.normalize('NFKC')
}

// true for a folder of a negated entry that is written as a glob pattern or as another negation, or that has
// a character that is not visible: the folder is taken as it is written, which is then likely not what was
// meant, such as for !a/{b,c}/** or !!a
export function hasPatternChars(folder) {
	return (
		/\{[^{}]*,[^{}]*\}|\[[^\]]+\]|[!+@]\(|\||^!/.test(folder) ||
		/[\x00-\x20\x7f]/.test(folder) ||
		folder.search(ignorableChars) != -1
	)
}

/*
	p: a negated entry of serverconfig.whiteListPaths[]

	returns the folder under which the entry allows no file path:
	- the folder that the entry names, see negatedFolder()
	- for an entry that does not name a folder, such as !a/b/*.txt, the folders that it starts with, here a/b.
	  That is more than what was written, so that a mistake in an entry does not allow a path. The server
	  reports such an entry when it starts, and does not start when no dataset has a file under that folder,
	  see initPathList.js.
	- undefined for an entry that does not start with a folder, such as !*.txt; the server does not start with it
*/
export function negatedBlockedFolder(p) {
	const folder = negatedFolder(p)
	if (folder) return folder
	if (typeof p != 'string' || p[0] != '!') return
	const segments = []
	for (const segment of p.slice(1).split('/')) {
		if (!isPlainSegment(segment)) break
		segments.push(segment)
	}
	return segments.length ? segments.join('/') : undefined
}

// the message for a negated entry that does not name a folder, and has a folder that it starts with
export function negatedEntryMessage(p) {
	return (
		`serverconfig.whiteListPaths: "${p}" does not name a folder, ` +
		`so no file path under "${negatedBlockedFolder(p)}/" is allowed`
	)
}
