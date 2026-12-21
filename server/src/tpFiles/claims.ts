import fs from 'fs'
import path from 'path'
import type { DsShare } from '#types'
import { foldSpelling } from './listEntries.js'
import { toListEntry } from './pathList.ts'

/*
The claims of the datasets of serverconfig.genomes[].datasets[]: what a dataset file states, as its named
export "claims", for each dataset entry that uses the file. See DsClaims in shared/types/src/dataset.ts.

	export const claims = {
		'hg38/ABC': {
			dataDirs: ['files/hg38/abc'],
			shares: [{ path: 'files/hg38/abc/demo', with: '*' }],
			requiresAuthCred: false
		}
	}

- a key is the name of the genome and of the dataset entry, joined by a slash, so that a file that several
  entries use states the claims of each one
- dataDirs[]: the folders, relative to tpmasterdir, that hold the files of the dataset; required, may be empty
- shares[]: optional; path is a file or folder under a folder of dataDirs, as written; with is '*' or a list
  of names; onlyIfProtected is an optional boolean. Read for a request by claimedPath.ts
- requiresAuthCred: optional boolean, false when missing; read with ds.requiresAuthCred when the dataset is
  loaded, see initGenomesDs.js

serverconfig.claimsOverride has the same form. Each property that it has for a key replaces that property of
the export of the dataset file, and the result is checked as claims; it also gives claims to an entry whose
file has no export.

readDsClaims() reads the claims of every entry before any dataset is loaded, also of an entry that is
skipped or filtered out: it imports the dataset file, and does not call a function that the file exports.
The export is the named export of the file; for a .cjs file, it is the property "claims" of module.exports.
The claims are kept per entry object of serverconfig, see getEntryClaims():

- a dataset file without the export, and no key in claimsOverride: the entry has no claims, and no data
  folder, see registry.ts; while its files are not known, a folder that has its name is taken to hold
  them, see unloadedDatasets.ts
- claims that are stated: the data folders of the entry are those of the claims, loaded or not. The dataset
  is not loaded when its object or its serverconfig entry also has dataDirs, see getDataDirsError()
- claims that are not usable, or an export that has no key for the entry: the dataset is not loaded
- a dataset file that cannot be imported: reported; the dataset is not loaded, as before

Two datasets whose claims have data folders that overlap, which is the same folder or one inside the other,
are both not loaded, see getClaimsOverlapError(). Each keeps its claims, so a path in such a folder is in a
data folder of more than one dataset, see claimedPath.ts.

The dataset entries of serverconfig cannot be relied on, see getDsEntryErrors(), when one of them, also one
that is skipped or filtered out
- has claims that are not usable, or a dataset file that cannot be imported: its data folders are not known
- has no name, or a name, of its own or of its genome, that is not one name, such as with a slash: the
  genome and name joined by a slash would not name one dataset. The name of every genome is read, also
  of one without a dataset entry
- has the genome and name of another entry
checkTpPath() in fileRequest.ts then passes no request for a file under tpmasterdir, until serverconfig or
the dataset file is corrected and the server is started again.
*/

/** The claims of a dataset entry: claims says which of these objects it is */
export type EntryClaims =
	/** the dataset file has no export, and claimsOverride has no key for the entry */
	| { claims: 'none' }
	/** folders and share paths are without a trailing slash */
	| { claims: 'stated'; dataDirs: string[]; shares: DsShare[]; requiresAuthCred: boolean }
	/** the export or claimsOverride cannot be used for the entry */
	| { claims: 'invalid'; reason: string }
	/** the dataset file could not be imported */
	| { claims: 'unreadable'; reason: string }

/** the result of a check: of says which of these objects it is */
type Checked<T> = { of: 'value'; value: T } | { of: 'error'; error: string }

/** the export of a dataset file: export says which of these objects it is */
// unreadable: the file was not imported; unusable: it was, and its export cannot be read
type FileExport =
	| { export: 'missing' }
	| { export: 'found'; value: unknown }
	| { export: 'unreadable'; reason: string }
	| { export: 'unusable'; reason: string }

type ImportFile = (file: string) => Promise<any>

/** an entry of serverconfig.whiteListPaths[] with a data folder of the claims of a dataset that it is, or is
 * under or above */
type ClaimedDirOverlap = { entry: string; dir: string; genome: string; dslabel: string }

/** a dataset entry of serverconfig with its genome name */
type GenomeEntry = { genome: string; entry: any }
/** such an entry whose claims are stated, with its data folders */
type StatedEntry = GenomeEntry & { dataDirs: string[] }

// dataset entry of serverconfig => its claims
let claimsByEntry = new WeakMap<object, EntryClaims>()
// the dataset entries of serverconfig that are not loaded for the data folders of their claims
let overlapEntries = new WeakSet<object>()
// why the dataset entries of serverconfig cannot be relied on, see getDsEntryErrors()
let entryErrors: string[] = []

const claimsProperties = ['dataDirs', 'shares', 'requiresAuthCred']
const shareProperties = ['path', 'with', 'onlyIfProtected']

/**
 Reads the claims of every dataset entry of serverconfig. To be called before the datasets are loaded.

 serverconfig: with genomes[].datasets[], binpath and optionally claimsOverride
 importFile: optional, in place of the dynamic import of a dataset file

 Throws for a claimsOverride that is not an object, or that has a key which is not genome/name.
 Returns the messages that it logged. Sets what getDsEntryErrors() returns.
*/
export async function readDsClaims(serverconfig: any, importFile: ImportFile = f => import(f)): Promise<string[]> {
	clearDsClaims()
	// until the entries are read to the end, such as when this throws
	entryErrors = ['the dataset entries of serverconfig were not read']
	const override = getOverride(serverconfig)
	const exports = new Map<string, FileExport>()
	const warnings: string[] = []
	const infos: string[] = []
	const usedKeys = new Set<string>()
	const stated: StatedEntry[] = []
	const entries: GenomeEntry[] = []
	const errors: string[] = []
	for (const { genome, entry } of dsEntries(serverconfig)) {
		entries.push({ genome, entry })
		const key = `${genome}/${entry.name}`
		const overrideValue = Object.hasOwn(override, key) ? override[key] : undefined
		if (overrideValue !== undefined) usedKeys.add(key)
		let claims: EntryClaims
		try {
			const file = getDsFile(entry.jsfile, serverconfig)
			if (!exports.has(file)) exports.set(file, await readExport(file, importFile))
			claims = getClaims(key, exports.get(file) as FileExport, overrideValue)
		} catch (e) {
			claims = { claims: 'unreadable', reason: reasonOf(e) }
		}
		claimsByEntry.set(entry, claims)
		if (claims.claims == 'stated') stated.push({ genome, entry, dataDirs: claims.dataDirs })
		if (claims.claims == 'unreadable') {
			errors.push(`${key}: the claims of ${entry.jsfile} cannot be read: ${claims.reason}`)
			warnings.push(errors[errors.length - 1])
		} else if (claims.claims == 'invalid') {
			errors.push(`${key}: ${claims.reason}`)
			warnings.push(errors[errors.length - 1])
		} else if (claims.claims == 'stated' && isPlainObject(overrideValue)) {
			infos.push(`${key}: ${Object.keys(overrideValue).join(', ') || 'nothing'} from serverconfig.claimsOverride`)
		}
	}
	for (const key of Object.keys(override)) {
		if (!usedKeys.has(key)) warnings.push(`serverconfig.claimsOverride: "${key}" is not a dataset of serverconfig`)
	}
	warnings.push(...setClaimsOverlaps(stated, entries))
	const nameErrors = getNameErrors(serverconfig)
	errors.push(...nameErrors)
	warnings.push(...nameErrors)
	if (errors.length) {
		warnings.push(
			`requests for files under tpmasterdir are answered with status 500: the dataset entries of ` +
				`serverconfig cannot be relied on, see the ${errors.length} message${errors.length > 1 ? 's' : ''} ` +
				`above. Correct them and restart the server`
		)
	}
	entryErrors = errors
	for (const message of warnings) console.warn(`!!! ${message}`)
	for (const message of infos) console.log(message)
	return [...warnings, ...infos]
}

/**
 The claims of a dataset entry, as read by readDsClaims().

 entry: the entry object of serverconfig.genomes[].datasets[], and not a copy of it
*/
export function getEntryClaims(entry: unknown): EntryClaims {
	const claims = entry && typeof entry == 'object' ? claimsByEntry.get(entry) : undefined
	return claims || { claims: 'none' }
}

/**
 Why the dataset entries of serverconfig cannot be relied on, as found by readDsClaims(), which logs each
 reason: an empty list when they can be. While the list is not empty, checkTpPath() in fileRequest.ts passes
 no request for a file under tpmasterdir. The reasons are the same until readDsClaims() is called again.
*/
export function getDsEntryErrors(): string[] {
	return [...entryErrors]
}

/**
 The entries of serverconfig.whiteListPaths[] that are a data folder of the claims of a dataset entry, or
 that are under or above one, for every entry of serverconfig whose claims are stated, also one that is not
 loaded. Compared as written, on whole path segments, in one spelling for the names that a file system may
 take as the same; no file is read.

 entries: the entries of the list that are not negated
 Returns one item per entry and dataset, with the first such data folder of the dataset.
*/
export function getClaimedDirOverlaps(entries: string[], serverconfig: any): ClaimedDirOverlap[] {
	const overlaps: ClaimedDirOverlap[] = []
	const within = (a: string, b: string) => a == b || a.startsWith(b + '/')
	for (const entry of entries) {
		if (typeof entry != 'string' || !entry) continue
		const listed = foldSpelling((toListEntry(entry, false, serverconfig?.tpmasterdir) || entry).replace(/\/+$/, ''))
		for (const { genome, entry: dsEntry } of dsEntries(serverconfig)) {
			const claims = getEntryClaims(dsEntry)
			if (claims.claims != 'stated') continue
			if (overlaps.some(o => o.entry == entry && o.genome == genome && o.dslabel == dsEntry.name)) continue
			const dir = claims.dataDirs.find(dir => within(listed, foldSpelling(dir)) || within(foldSpelling(dir), listed))
			if (dir !== undefined) overlaps.push({ entry, dir, genome, dslabel: dsEntry.name })
		}
	}
	return overlaps
}

/**
 The reason that a dataset entry is not loaded for the data folders of its claims, or an empty string: a
 folder of its claims is the same as, is in, or is above a folder of the claims of another dataset, also of
 one that is skipped or filtered out; or another entry with its genome and name has such a folder. As found
 by readDsClaims(), which logs the folders and the other datasets: the reason does not name them.

 entry: the entry object of serverconfig.genomes[].datasets[], and not a copy of it
*/
export function getClaimsOverlapError(entry: unknown): string {
	if (!entry || typeof entry != 'object' || !overlapEntries.has(entry)) return ''
	return 'the data folders of its claims overlap those of another dataset, see the messages of the server'
}

/**
 The reason that a dataset with claims is not loaded for a dataDirs outside of its claims, or an empty string.

 ds: the dataset object, after the updateAttr of its entry
 entry: the dataset entry of serverconfig
*/
export function getDataDirsError(ds: any, entry: any, claims: EntryClaims): string {
	if (claims.claims != 'stated') return ''
	const places: string[] = []
	if (ds?.dataDirs !== undefined) places.push('its dataset object')
	if (entry?.dataDirs !== undefined) places.push('its entry in serverconfig')
	if (!places.length) return ''
	const dirs = places.join(' and of ')
	return `${ds?.label || entry?.name}: dataDirs of ${dirs} must be removed, since the dataset has claims`
}

/**
 The file of a dataset entry: under the current working directory when it is there, such as a dataset
 directory that is mounted into a container, and otherwise under serverconfig.binpath.

 exists: optional, in place of fs.existsSync()
*/
export function getDsFile(
	jsfile: string,
	serverconfig: any,
	exists: (file: string) => boolean = fs.existsSync
): string {
	const overrideFile = path.join(process.cwd(), jsfile)
	return exists(overrideFile) ? overrideFile : path.join(serverconfig.binpath, jsfile)
}

/** Removes the claims that were read, such as in a test */
export function clearDsClaims() {
	claimsByEntry = new WeakMap()
	overlapEntries = new WeakSet()
	entryErrors = []
}

/**
 Checks a value as the claims of one dataset entry. Each property and each item of a list is read once,
 and what was read is what is checked and returned.

 Returns the claims with folders and share paths without a trailing slash, or what is wrong with the value.
*/
export function checkClaims(
	value: unknown
): Checked<{ dataDirs: string[]; shares: DsShare[]; requiresAuthCred: boolean }> {
	if (!isPlainObject(value)) return error('must be an object')
	const claims = { ...value }
	const unknown = Object.keys(claims).find(k => !claimsProperties.includes(k))
	if (unknown !== undefined) {
		return error(`has the property "${unknown}", which is not one of ${claimsProperties.join(', ')}`)
	}
	const dirs = copyList(claims.dataDirs)
	if (!dirs || !dirs.every(isDataDir)) {
		return error('dataDirs must be an array of folders relative to tpmasterdir, such as ["files/hg38/abc"]')
	}
	if (claims.requiresAuthCred !== undefined && typeof claims.requiresAuthCred != 'boolean') {
		return error('requiresAuthCred must be true or false')
	}
	const dataDirs = [...new Set((dirs as string[]).map(stripSlashes))]
	const shares: DsShare[] = []
	if (claims.shares !== undefined) {
		const list = copyList(claims.shares)
		if (!list || !list.every(isPlainObject)) return error('shares must be an array of objects')
		for (const share of list) {
			const checked = checkShare({ ...(share as object) }, dataDirs)
			if (checked.of == 'error') return checked
			shares.push(checked.value)
		}
	}
	return { of: 'value', value: { dataDirs, shares, requiresAuthCred: claims.requiresAuthCred === true } }
}

// the claimsOverride of serverconfig, with a key per genome and name
function getOverride(serverconfig: any): { [key: string]: unknown } {
	const override = serverconfig?.claimsOverride
	if (override === undefined) return {}
	if (!isPlainObject(override)) throw 'serverconfig.claimsOverride must be an object'
	for (const key of Object.keys(override)) {
		const names = key.split('/')
		if (names.length != 2 || !names[0] || !names[1]) {
			throw `serverconfig.claimsOverride: "${key}" must be the name of a genome and of a dataset, such as "hg38/ABC"`
		}
	}
	return override
}

// Keeps the entries that are not loaded since their data folders overlap those of another dataset, and
// returns one message per such entry. Entries with the same genome and name are not compared with each
// other, and none of them is loaded when one of them has such a folder; see getDsEntryErrors() for such
// entries. Folders are compared on whole path segments, in one spelling for the names that a file system
// may take as the same.
function setClaimsOverlaps(stated: StatedEntry[], entries: GenomeEntry[]): string[] {
	const messages: string[] = []
	const folded = stated.map(s => s.dataDirs.map(dir => foldSpelling(dir)))
	const within = (a: string, b: string) => a == b || a.startsWith(b + '/')
	// the genome and name of an entry as one string, which differs for two datasets with one joined name
	const pairOf = (e: GenomeEntry) => JSON.stringify([e.genome, e.entry.name])
	const pairs = stated.map(pairOf)
	const isSameDataset = (a: GenomeEntry, b: GenomeEntry) => a.genome == b.genome && a.entry.name == b.entry.name
	const found: StatedEntry[] = []
	for (const [i, a] of stated.entries()) {
		// the other datasets, once per genome and name, each with the first two folders that overlap
		const others: { dataset: StatedEntry; folders: string }[] = []
		const seen = new Set([pairs[i]])
		for (const [j, b] of stated.entries()) {
			if (seen.has(pairs[j])) continue
			for (const [k, dir] of folded[i].entries()) {
				const m = folded[j].findIndex(other => within(dir, other) || within(other, dir))
				if (m == -1) continue
				others.push({ dataset: b, folders: `its data folder "${a.dataDirs[k]}/" overlaps "${b.dataDirs[m]}/"` })
				seen.add(pairs[j])
				break
			}
		}
		if (!others.length) continue
		const [first, ...more] = others
		const reason =
			`${first.folders} of ${nameOf(first.dataset)}` +
			(more.length ? `, and data folders of ${more.map(o => nameOf(o.dataset)).join(', ')}` : '')
		overlapEntries.add(a.entry)
		found.push(a)
		messages.push(`${nameOf(a)} is not loaded: ${reason}`)
	}
	for (const e of entries) {
		if (overlapEntries.has(e.entry) || !found.some(f => isSameDataset(e, f))) continue
		overlapEntries.add(e.entry)
		messages.push(`${nameOf(e)} is not loaded: another entry with its name has such a data folder`)
	}
	return messages
}

// One message per dataset entry of serverconfig without a name, or whose name or genome name is not one
// name, per genome without a dataset entry whose name is not one name, and per genome and name that more
// than one entry has. Every item of genomes[].datasets[] is read, also one that is skipped or filtered out,
// or that has no dataset file. A genome without a dataset entry is read too: a genome file that is used
// under two names gives the datasets of one name to the other.
function getNameErrors(serverconfig: any): string[] {
	const messages: string[] = []
	if (!Array.isArray(serverconfig?.genomes)) return messages
	// the genome and name of an entry as one string => the number of entries
	const counts = new Map<string, { genome: string; name: string; count: number }>()
	for (const g of serverconfig.genomes) {
		const genome = shown(g?.name)
		const datasets = Array.isArray(g?.datasets) ? g.datasets : []
		if (!datasets.length && !isName(g?.name)) {
			messages.push(`the genome ${genome}: the name of a genome must be one name, without a slash`)
		}
		for (const entry of datasets) {
			const name = entry && typeof entry == 'object' ? entry.name : undefined
			if (typeof name != 'string' || !name) {
				messages.push(`a dataset entry of the genome ${genome} has no name`)
				continue
			}
			if (!isName(g.name) || !isName(name)) {
				messages.push(
					`the dataset ${shown(name)} of the genome ${genome}: the name of a dataset and of its genome ` +
						`must be one name, without a slash`
				)
			}
			const pair = `${genome} ${shown(name)}`
			const same = counts.get(pair)
			if (same) same.count++
			else counts.set(pair, { genome, name: shown(name), count: 1 })
		}
	}
	for (const { genome, name, count } of counts.values()) {
		if (count > 1) messages.push(`the dataset ${name} of the genome ${genome} has ${count} entries in serverconfig`)
	}
	return messages
}

// a name for a message, also a value that is not a string
function shown(name: unknown): string {
	try {
		return JSON.stringify(name) ?? String(name)
	} catch (_) {
		return 'that cannot be shown'
	}
}

// a genome or dataset name: one segment of a path, also in the spelling of foldSpelling(), so that the two
// joined by a slash name one dataset
function isName(name: unknown): boolean {
	return typeof name == 'string' && isPlainPath(name) && !name.includes('/') && !foldSpelling(name).includes('/')
}

// a dataset in a message: its genome and name joined by a slash; the two are told apart when one of them
// has a slash, since two datasets can then have the same joined name
function nameOf({ genome, entry }: GenomeEntry): string {
	if (!genome.includes('/') && !entry.name.includes('/')) return `${genome}/${entry.name}`
	return `the dataset "${entry.name}" of the genome "${genome}"`
}

// the export "claims" of a dataset file: its named export; for a .cjs file, also the property of what the
// import gives as the default export, which is module.exports. A property "claims" of the default export
// of another file, such as of a dataset object, is not the export
async function readExport(file: string, importFile: ImportFile): Promise<FileExport> {
	let ns: any
	try {
		ns = await importFile(file)
	} catch (e) {
		return { export: 'unreadable', reason: reasonOf(e) }
	}
	try {
		for (const exported of file.endsWith('.cjs') ? [ns, ns?.default] : [ns]) {
			if (!exported || (typeof exported != 'object' && typeof exported != 'function')) continue
			if (!Object.hasOwn(exported, 'claims')) continue
			const value = exported.claims
			if (value !== undefined) return { export: 'found', value }
		}
	} catch (e) {
		return { export: 'unusable', reason: `the claims of its dataset file cannot be read: ${reasonOf(e)}` }
	}
	return { export: 'missing' }
}

// the claims of one entry, from the export of its dataset file and from its value in claimsOverride
function getClaims(key: string, fileExport: FileExport, override: unknown): EntryClaims {
	if (fileExport.export == 'unreadable') return { claims: 'unreadable', reason: fileExport.reason }
	if (fileExport.export == 'unusable') return { claims: 'invalid', reason: fileExport.reason }
	if (fileExport.export == 'missing' && override === undefined) return { claims: 'none' }
	try {
		let stated: unknown
		if (fileExport.export == 'found') {
			if (!isPlainObject(fileExport.value)) {
				return { claims: 'invalid', reason: 'the claims of its dataset file must be an object' }
			}
			if (Object.hasOwn(fileExport.value, key)) stated = fileExport.value[key]
			else if (override === undefined) {
				return { claims: 'invalid', reason: `the claims of its dataset file have no "${key}"` }
			}
		}
		if (override !== undefined) {
			if (!isPlainObject(override)) {
				return { claims: 'invalid', reason: 'its value in claimsOverride must be an object' }
			}
			if (stated !== undefined && !isPlainObject(stated)) {
				return { claims: 'invalid', reason: 'its claims: must be an object' }
			}
			stated = { ...(stated as object | undefined), ...override }
		}
		const checked = checkClaims(stated)
		if (checked.of == 'error') return { claims: 'invalid', reason: `its claims: ${checked.error}` }
		return { claims: 'stated', ...checked.value }
	} catch (e) {
		// such as a property that throws when it is read
		return { claims: 'invalid', reason: `its claims cannot be read: ${reasonOf(e)}` }
	}
}

// share: a copy of the object, so that each property is read once
function checkShare(share: { [key: string]: unknown }, dataDirs: string[]): Checked<DsShare> {
	const unknown = Object.keys(share).find(k => !shareProperties.includes(k))
	if (unknown !== undefined) return error(`a share has the property "${unknown}"`)
	if (typeof share.path != 'string') return error('the path of a share must be a string')
	const sharedPath = stripSlashes(share.path)
	// compared as written, on whole path segments
	if (!isPlainPath(sharedPath) || !dataDirs.some(dir => sharedPath == dir || sharedPath.startsWith(dir + '/'))) {
		return error(`the path "${share.path}" of a share must be a file or folder under a folder of dataDirs`)
	}
	const names = share.with === '*' ? '*' : copyList(share.with)
	if (!names || (names !== '*' && !names.every(name => typeof name == 'string'))) {
		return error(`"with" of the share of "${share.path}" must be "*" or an array of dataset names`)
	}
	if (share.onlyIfProtected !== undefined && typeof share.onlyIfProtected != 'boolean') {
		return error(`onlyIfProtected of the share of "${share.path}" must be true or false`)
	}
	const checked: DsShare = { path: sharedPath, with: names as string[] | '*' }
	if (share.onlyIfProtected !== undefined) checked.onlyIfProtected = share.onlyIfProtected
	return { of: 'value', value: checked }
}

function error(error: string): { of: 'error'; error: string } {
	return { of: 'error', error }
}

// the first line of what was thrown, for a message; also for a value that cannot be made a string
function reasonOf(e: any): string {
	try {
		return String(typeof e?.message == 'string' ? e.message : e).split('\n')[0]
	} catch (_) {
		return 'an error that cannot be shown'
	}
}

// each dataset entry of serverconfig with a name and a file, with its genome name
function* dsEntries(serverconfig: any): Generator<{ genome: string; entry: any }> {
	if (!Array.isArray(serverconfig?.genomes)) return
	for (const g of serverconfig.genomes) {
		if (typeof g?.name != 'string' || !g.name || !Array.isArray(g.datasets)) continue
		for (const entry of g.datasets) {
			if (!entry || typeof entry != 'object' || typeof entry.name != 'string' || !entry.name) continue
			if (typeof entry.jsfile == 'string' && entry.jsfile) yield { genome: g.name, entry }
		}
	}
}

function isDataDir(dir: unknown): boolean {
	return typeof dir == 'string' && isPlainPath(stripSlashes(dir))
}

// a relative path that names one file or folder in one way: no empty, "." or ".." segment
function isPlainPath(p: unknown): p is string {
	if (typeof p != 'string' || !p) return false
	if (p.includes('\\') || p.includes('\0')) return false
	return p.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..')
}

function stripSlashes(p: string): string {
	return p.replace(/\/+$/, '')
}

// an object whose keys are its own: not an array, a Map, or an object that inherits entries
function isPlainObject(o: unknown): o is { [key: string]: unknown } {
	if (!o || typeof o != 'object') return false
	const proto = Object.getPrototypeOf(o)
	return proto === Object.prototype || proto === null
}

// a new array with the items of a list, each read once; undefined for a value that is not a list, or that
// has a hole or another property
function copyList(list: unknown): unknown[] | undefined {
	if (!Array.isArray(list)) return
	const length = list.length
	if (Object.keys(list).length != length) return
	const copy: unknown[] = []
	for (let i = 0; i < length; i++) {
		if (!Object.hasOwn(list, i)) return
		copy.push(list[i])
	}
	return copy
}
