import fs from 'fs'
import path from 'path'

/*
	The ProtectedTest dataset reads the same data as TermdbTest, from its own folder, see dataset/protected.test.ts.
	The files of that folder are copies, not links, so that each dataset has its own files on disk. The copies
	are not in the repo: copyTestDatasetFiles() makes or updates them. It also copies the folder of the
	track files of no dataset, which tests request as custom tracks, to a data directory that is not the
	one of the repo: a copy, since a file is not read through a link that leads out of the data directory

	- when the server loads genome/hg38.test.ts, if the data directory is writable
	- or from the command line, such as before the data directory is mounted as read-only onto a container:
	  node server/genome/copyTestDatasetFiles.js <tpmasterdir>

	This file imports only native modules.
*/

const termdbTest = 'files/hg38/TermdbTest'

const protectedTest = 'files/hg38/ProtectedTest'

// the folder of the track files of no dataset, which are in the repo
const customTracks = 'files/hg38/customTracks'

// the folders of ProtectedTest that have its own files, which are in the repo
const ownDirs = ['sessions', 'openSessions']

// the files of TermdbTest that name files of its folder: the copy names the copies
const filesWithPaths = ['trackLst/facet.json', 'filesByPath/tracks.json']

if (isMain()) {
	const tpmasterdir = process.argv[2]
	if (!tpmasterdir) {
		console.error('usage: node copyTestDatasetFiles.js <tpmasterdir>')
		process.exit(1)
	}
	console.log(`copied ${copyTestDatasetFiles(tpmasterdir)} files under ${path.join(tpmasterdir, 'files/hg38')}`)
}

/*
	tpmasterdir: the data directory, with files/hg38/TermdbTest
	repoTp: server/test/tp of the repo or of the installed package, with the own files of ProtectedTest

	Copies a file only when it is missing or differs in size or modified time, and replaces a link.
	Removes a copy in the folder of ProtectedTest whose file is no longer in the folder of TermdbTest.
	Returns the number of copied files. Throws when a file cannot be read or written.
*/
export function copyTestDatasetFiles(tpmasterdir, repoTp = path.join(import.meta.dirname, '../test/tp')) {
	const from = path.join(tpmasterdir, termdbTest)
	// before anything is removed
	if (!fs.statSync(from, { throwIfNoEntry: false })?.isDirectory()) throw `${from} is not a folder`
	const to = path.join(tpmasterdir, protectedTest)
	// from an earlier setup, where the folder or its entries were links
	if (fs.lstatSync(to, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(to)
	let copied = copyDir(from, to, [...ownDirs, ...filesWithPaths], '', ownDirs)
	for (const file of filesWithPaths) copied += copyWithOwnPaths(path.join(from, file), path.join(to, file))
	const own = path.join(repoTp, protectedTest)
	if (path.resolve(own) != path.resolve(to)) {
		for (const dir of ownDirs) {
			if (fs.existsSync(path.join(own, dir))) copied += copyDir(path.join(own, dir), path.join(to, dir))
		}
	}
	const tracks = path.join(repoTp, customTracks)
	const tracksTo = path.join(tpmasterdir, customTracks)
	if (path.resolve(tracks) != path.resolve(tracksTo) && fs.existsSync(tracks)) {
		if (fs.lstatSync(tracksTo, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(tracksTo)
		copied += copyDir(tracks, tracksTo)
	}
	return copied
}

// skip[]: paths relative to the first folder, which are not copied; dir: the path of this folder relative to it;
// keep[]: when given, an entry of the target folder that the source folder does not have is removed, except
// for these paths relative to the first folder
function copyDir(from, to, skip = [], dir = '', keep = undefined) {
	let copied = 0
	const toStat = fs.lstatSync(to, { throwIfNoEntry: false })
	if (toStat && !toStat.isDirectory()) fs.unlinkSync(to)
	fs.mkdirSync(to, { recursive: true })
	for (const name of fs.readdirSync(from)) {
		const relative = dir ? `${dir}/${name}` : name
		if (skip.includes(relative) || name.startsWith('.')) continue
		const source = path.join(from, name)
		const target = path.join(to, name)
		// follows a link
		const stat = fs.statSync(source)
		if (stat.isDirectory()) {
			copied += copyDir(source, target, skip, relative, keep)
			continue
		}
		if (!stat.isFile()) continue
		const targetStat = fs.lstatSync(target, { throwIfNoEntry: false })
		if (targetStat?.isFile() && targetStat.size == stat.size && sameTime(targetStat, stat)) continue
		if (targetStat) fs.rmSync(target, { recursive: true, force: true })
		fs.copyFileSync(source, target)
		fs.utimesSync(target, stat.atime, stat.mtime)
		copied++
	}
	if (keep) removeEntriesNotIn(from, to, keep, dir)
	return copied
}

function removeEntriesNotIn(from, to, keep, dir) {
	for (const name of fs.readdirSync(to)) {
		const relative = dir ? `${dir}/${name}` : name
		if (keep.includes(relative) || name.startsWith('.')) continue
		if (!fs.existsSync(path.join(from, name))) fs.rmSync(path.join(to, name), { recursive: true, force: true })
	}
}

// Copies a text file, with the folder of TermdbTest replaced by the one of ProtectedTest. Returns 1 when the
// copy was written, 0 when it had that content or the source is not there.
function copyWithOwnPaths(source, target) {
	if (!fs.statSync(source, { throwIfNoEntry: false })?.isFile()) return 0
	const text = fs.readFileSync(source, 'utf8').replaceAll(termdbTest + '/', protectedTest + '/')
	const targetStat = fs.lstatSync(target, { throwIfNoEntry: false })
	if (targetStat?.isFile() && fs.readFileSync(target, 'utf8') == text) return 0
	if (targetStat) fs.rmSync(target, { recursive: true, force: true })
	fs.mkdirSync(path.dirname(target), { recursive: true })
	fs.writeFileSync(target, text)
	return 1
}

// utimesSync() does not keep a time below the millisecond
function sameTime(a, b) {
	return Math.abs(a.mtimeMs - b.mtimeMs) < 2
}

// true when this file is the one that node was started with, also by a path that has a link, or that is
// written without the extension
function isMain() {
	if (!process.argv[1]) return false
	const file = fs.realpathSync(import.meta.filename)
	const started = path.resolve(process.argv[1])
	for (const candidate of [started, started + '.js']) {
		try {
			if (fs.realpathSync(candidate) == file) return true
		} catch (_) {
			// not a file: node was started with something else, and this file is imported
		}
	}
	return false
}
