import path from 'path'

/*
The generated list of the file and folder paths under serverconfig.tpmasterdir that the loaded genomes and
datasets declare, and that go through a path check for a request: see isListedKey() and getListEntries() in
dsFileKeys.ts for which keys of a genome or dataset give an entry. utils.illegalpath() allows a path, when it
checks the list, only if the path is in this generated list or matches an entry of serverconfig.whiteListPaths.

- an entry is relative to tpmasterdir. A file is the whole path, such as "a/b.gz". A folder ends with "/",
  such as "a/b/", and stands for every path under it.
- the entries are kept by source, which is a genome name or "<genome>/<dataset>", so that the entries of a
  source can be replaced or removed.
- initGenomesDs(), with initPathList.js, fills the list: the entries of every genome before any dataset is loaded, and the
  entries of a dataset before its init. So the list is complete before the server starts to listen.
- the list starts empty, and an empty list allows nothing.

This module imports no other server module, so that it can be used by any of them.
*/

// source => entries
const bySource = new Map<string, string[]>()
// derived from bySource{}
let files = new Set<string>()
let dirs: string[] = []
// changes with every change of the list
let version = 0

// a genome or dataset object => its source name
const sourceNames = new WeakMap<object, string>()
let sourceId = 0

/** The source name of the entries of a genome or dataset object. It is per object, and not the label alone,
so that two objects with the same label do not share their entries. */
export function getListSource(owner: object, label = ''): string {
	if (!sourceNames.has(owner)) sourceNames.set(owner, `${label}#${++sourceId}`)
	return sourceNames.get(owner) as string
}

/**
 s: a path relative to tpmasterdir
 p: a list entry, which is a literal path

 Returns true if s is the same path as p, or a path under p as a folder. The match is on whole path
 segments, so that an entry a/b or a/b/ matches a/b/c, but not a/bc.
*/
export function isSameOrUnderEntry(s: string, p: string): boolean {
	return s == p || s.startsWith(p.endsWith('/') ? p : p + '/')
}

/**
 Makes a list entry from a path that a genome or dataset declares.

 value: a path relative to tpmasterdir, or an absolute path under tpmasterdir
 isDir: true for a folder
 tpmasterdir: optional, to accept an absolute path under it

 Returns undefined for a value that cannot be an entry: not a string, empty, outside of tpmasterdir, with a
 ".." segment, or tpmasterdir itself.
*/
export function toListEntry(value: unknown, isDir?: boolean, tpmasterdir?: string): string | undefined {
	if (typeof value != 'string' || !value) return
	let p = value
	if (path.isAbsolute(p)) {
		if (!tpmasterdir) return
		p = path.relative(tpmasterdir, p)
		if (!p || path.isAbsolute(p)) return
	}
	p = p.split(path.sep).join('/')
	// before the path is normalized, which would resolve a ".." segment
	if (p.split('/').includes('..')) return
	p = path.posix.normalize(p)
	while (p.endsWith('/')) p = p.slice(0, -1)
	if (!p || p == '.') return
	return isDir ? p + '/' : p
}

function rebuild() {
	version++
	files = new Set()
	const dirSet = new Set<string>()
	for (const entries of bySource.values()) {
		for (const e of entries) {
			if (e.endsWith('/')) dirSet.add(e)
			else files.add(e)
		}
	}
	dirs = [...dirSet]
}

function usable(entries: unknown[]): string[] {
	// "/" alone would stand for all of tpmasterdir
	return entries.filter((e): e is string => typeof e == 'string' && !!e && e != '/')
}

/** Replaces the entries of a source. entries[]: as returned by toListEntry() */
export function setGeneratedPaths(source: string, entries: unknown[]) {
	bySource.set(source, usable(entries))
	rebuild()
}

/** Adds to the entries of a source, such as the paths in a file that a dataset names, read at its init */
export function addGeneratedPaths(source: string, entries: unknown[]) {
	// without duplicates, since the init of a dataset may run more than once
	bySource.set(source, [...new Set([...(bySource.get(source) || []), ...usable(entries)])])
	rebuild()
}

/** Removes the entries of a source, such as a dataset that did not load */
export function removeGeneratedPaths(source: string) {
	if (bySource.delete(source)) rebuild()
}

/** Removes all entries, such as before the genomes and datasets are loaded again, or in a test */
export function clearGeneratedPaths() {
	bySource.clear()
	rebuild()
}

/** A number that changes when the list changes, for a caller that keeps a result derived from the list */
export function getGeneratedPathsVersion(): number {
	return version
}

/** All entries, sorted and without duplicates; or those of one source */
export function getGeneratedPaths(source?: string): string[] {
	if (source !== undefined) return [...new Set(bySource.get(source) || [])].sort()
	return [...files, ...dirs].sort()
}

/** Returns true if s, a path relative to tpmasterdir, is a file entry or is under a folder entry */
export function isGeneratedPath(s: string): boolean {
	if (typeof s != 'string' || !s) return false
	if (files.has(s)) return true
	for (const d of dirs) {
		if (isSameOrUnderEntry(s, d)) return true
	}
	return false
}
