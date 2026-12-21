import fs from 'fs'
import path from 'path'
import type { TpFileRequest, TpFileContent, TpFileKind, TpFileFormat, TpFileError, TpFileLoginRequired } from '#types'
import serverconfig from '../serverconfig.js'
import { readTpFile, illegalpath } from '../utils.js'
import { imageSize, type ImageSize } from '../utils/imageSize.ts'
import { toListEntry } from './pathList.ts'
import { checkListEntries } from './listedPath.js'
import { encodings, isTpFileKind, formatOfKind } from './kinds.ts'
import { getDsDeclaration, getDeclaringDatasets, type TpFileDataset, type DsDeclaration } from './registry.ts'
import { isInFolderNamedAsDataset } from './unloadedDatasets.ts'
import { getLoadedDataset as getDataset, isLoadedDataset, hasLogin, requiresCredential } from './loadedDataset.ts'
import {
	checkUnclaimedPath,
	isRefusedUnclaimedPath,
	isDeclaredByClosedDataset,
	type UnclaimedRequest
} from './unclaimedPath.ts'
import {
	toRequestClaim,
	getPathClaims,
	getPathAloneClaim,
	getLinkClaim,
	type RequestClaim,
	type PathAloneClaim
} from './claimedPath.ts'
import { getDsEntryErrors } from './claims.ts'

/*
A request of the termdb/file route, see routes/termdb.file.ts: from the request to the content of one file
under serverconfig.tpmasterdir.

- validTpFileRequest() returns the request with only its own keys
- resolveTpFileRequest() gives the path of the file, and the dataset of the request when it names one
- checkTpFileRequest() checks a resolved request with checkTpPath(), and reads the file. No other function
  of the route reads a file.
- checkTpPath() is the one set of checks for every resolved request. It is also the set of checks for a
  track file, see TpPathCheck: a file that a route reads a part of, by a path of the request, such as a track
  route. Such a route reads the file itself, after these checks.

A request is one of
- by name { genome, dslabel, kind, name }: a file that the dataset declares in an entry with that name
- by path with a dataset { genome, dslabel, file }: a file that the dataset declares, or that is in a folder
  that it declares, for this route
- by path alone { file, format }: a file of no dataset, see unclaimedPath.ts; or a saved session in a session
  folder of a dataset, where the session names its dataset, see isSessionPath(); or a file in a data folder
  of the claims of a dataset without a login, which declares it, see getClaimedOpenDataset()

A path in no data folder of the claims of a dataset, that no dataset which requires a login declares, is a
file of no dataset, whichever of the three the request is: unclaimedPath.ts has its answer, and the dataset
of the request adds nothing to it.

The dataset that a request names, or that a session names, is a claim: the registry, see registry.ts, must
show that this dataset declares the path, before the login of the dataset is asked for and the file is sent.
*/

/** The login of a dataset for one request, as given by the tpFile middleware, see auth/tpFile.ts */
export type TpFileLogin = {
	/** whether the request has a valid session for each credential that the dataset requires for this route;
	 * not ok for a dataset that has a login, when none of its credentials applies to the request */
	require(dataset: TpFileDataset): TpFileLoginResult
	/** true when the dataset has a credential, for any route and for at least one embedder; the same for
	 * every request */
	has(dataset: TpFileDataset): boolean
	/** true when the dataset has a credential for this route and the embedder of the request, which require()
	 * then checks */
	asks(dataset: TpFileDataset): boolean
	/** true when a credential of the dataset for this route does not allow the embedder of the request */
	forbids(dataset: TpFileDataset): boolean
}

/** The answer of TpFileLogin.require(): without the login, the HTTP status and the message of the response */
export type TpFileLoginResult = { ok: true } | { ok: false; status: number; error: string }

/** What is thrown for a request that is not answered with content: the kind says which of these objects it
 * is, as for the response; with the HTTP status of the response */
export type TpFileFailure =
	| { kind: 'error'; status: number; error: string }
	| { kind: 'loginRequired'; status: 401; error: string; dslabel: string }

/** A request with the path of its file, relative to tpmasterdir: by says which of these objects it is, as
 * for the request. dataset is the one that the request names; kind is the one that a request by name names. */
export type ResolvedTpFile =
	| { by: 'name'; file: string; dataset: TpFileDataset; kind: TpFileKind; name: string }
	| { by: 'dsPath'; file: string; dataset: TpFileDataset }
	| { by: 'path'; file: string; format: TpFileFormat }

/** A track file that a request names by its path, relative to tpmasterdir: by says which of these objects it
 * is. dataset is the one that the request names. */
export type ResolvedTrackFile = { by: 'dsPath'; file: string; dataset: TpFileDataset } | { by: 'path'; file: string }

/** What checkTpPath() checks: use says which of these objects it is */
export type TpPathCheck =
	/** a file that the termdb/file route sends as it is */
	| { use: 'file'; resolved: ResolvedTpFile }
	/** a file that a route reads a part of, such as a track route */
	| { use: 'track'; resolved: ResolvedTrackFile }

/** The path of a file that passed checkTpPath(), relative to tpmasterdir: as the request has it, and as it
 * is on disk, with links resolved. The two are the same for a path that is not a link. */
export type TpPath = { asWritten: string; onDisk: string }

/** A track file that passed checkTpPath(): from is as in CheckedTpFile, for a result of either use */
export type CheckedTrackFile = { from: 'track'; file: string; path: TpPath }

/** A request of the termdb/file route that passed checkTpPath(): from says which of these objects it is */
export type CheckedTpFile =
	/** the file, which is still to be read, and the kind as which it is sent */
	| { from: 'file'; file: string; kind: TpFileKind; path: TpPath }
	/** a saved session that was read to know its dataset: its content */
	| { from: 'session'; json: any }

// What checkPathOnDisk() checks a path for: of says which of these objects it is
type PathRequest =
	/** a request with a dataset, how that dataset declares the path, and what the claims of the datasets say
	 * of the path for it, see checkRequestClaim() */
	| { of: 'dataset'; dataset: TpFileDataset; declaration: DsDeclaration; claim: RequestClaim }
	/** a request without a dataset, for a path in a data folder of the claims of one dataset: that dataset
	 * and the datasets of open, see getClaimedOpenDataset() */
	| { of: 'claimedPath'; dataset: TpFileDataset; open: TpFileDataset[] }
	/** any other request without a dataset: the datasets of getOpenDatasets() for the path, or none for a
	 * path that no dataset declares */
	| { of: 'path'; open: TpFileDataset[] }

// whether a request must have a key that it may have
type KeyUse = 'required' | 'optional'

// the keys besides by of one object of TpFileRequest, each with its use as the type of the key says
type KeysOf<Request> = {
	[key in Exclude<keyof Request, 'by'>]-?: undefined extends Request[key] ? 'optional' : 'required'
}

// the keys that a request has besides by, by its by: each has every key of that object of TpFileRequest
const keysBy: { [By in TpFileRequest['by']]: KeysOf<Extract<TpFileRequest, { by: By }>> } = {
	name: { genome: 'required', dslabel: 'required', kind: 'required', name: 'required' },
	dsPath: { genome: 'required', dslabel: 'required', file: 'required' },
	path: { file: 'required', format: 'required' }
}

// the keys of a request besides by
const otherKeys: readonly string[] = [...new Set(Object.values(keysBy).flatMap(keys => Object.keys(keys)))]

/** every key of a request */
export const requestKeys: readonly string[] = ['by', ...otherKeys]

// the formats that a request by path alone may state
const formats: readonly TpFileFormat[] = ['json', 'text', 'image']

// only a file with one of these extensions is sent as an image, and it is sent only as an image
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg'])

// the media type of an image, from the format that its content has
const imageTypes = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml' }

// the status of an error that readTpFile() throws as a string
const readErrorStatus: { [error: string]: number } = {
	'illegal file path': 400,
	'file is too large': 413,
	'file access denied': 403,
	// a missing file, or one that is not a regular file
	'cannot read file': 404
}

/** returns the request with only its own keys, as strings; throws a string for an invalid request */
export function validTpFileRequest(input: any): TpFileRequest {
	if (!input || typeof input != 'object') throw 'invalid request'
	const given = (key: string) => input[key] !== undefined
	for (const key of requestKeys) {
		if (given(key) && (typeof input[key] != 'string' || !input[key])) throw `${key} must be a non-empty string`
	}
	if (!given('by') || !Object.hasOwn(keysBy, input.by)) throw `by must be one of ${Object.keys(keysBy).join(', ')}`
	const by: TpFileRequest['by'] = input.by
	const uses: { [key: string]: KeyUse } = keysBy[by]
	for (const key of otherKeys) {
		if (!Object.hasOwn(uses, key)) {
			if (given(key)) throw `${key} is not used with by=${by}`
		} else if (uses[key] == 'required' && !given(key)) throw `${key} must be a non-empty string`
	}
	switch (by) {
		case 'name':
			if (!isTpFileKind(input.kind)) throw 'kind is not a kind of file'
			return { by, genome: input.genome, dslabel: input.dslabel, kind: input.kind, name: input.name }
		case 'dsPath':
			return { by, genome: input.genome, dslabel: input.dslabel, file: input.file }
		case 'path':
			if (!formats.includes(input.format)) throw `format must be one of ${formats.join(', ')}`
			return { by, file: input.file, format: input.format }
	}
}

/**
 From a request to the path of its file, and its dataset when the request names one.

 q: as returned by validTpFileRequest()
 genomes: the genomes of the server, with their datasets

 By name, the path is the value of the entry of the dataset with that kind and name, as found when the dataset
 was loaded, see trackDsFileKeys() in dsFileKeys.ts. The request value is not part of the path.
 Throws a TpFileFailure for a dataset that is not loaded, or a name that is not one entry.
*/
export function resolveTpFileRequest(q: TpFileRequest, genomes: any): ResolvedTpFile {
	if (q.by == 'path') return { by: q.by, file: q.file, format: q.format }
	const dataset = getDataset(genomes, q.genome, q.dslabel)
	if (!dataset) throw notAvailable()
	if (q.by == 'dsPath') return { by: q.by, file: q.file, dataset }
	const files = new Set<string>()
	for (const e of (dataset.ds as any).__fileKeys?.entries || []) {
		if (e.access != 'download' || e.isDir || e.kind !== q.kind || e.name !== q.name) continue
		const file = toListEntry(e.value, false, serverconfig.tpmasterdir)
		if (file) files.add(file)
	}
	// no entry, or two entries with the same name and different files
	if (files.size != 1) throw notAvailable()
	return { by: q.by, file: [...files][0], dataset, kind: q.kind, name: q.name }
}

/**
 A path of a request of a track route, see trackRoute.ts, with the dataset that the request names.

 Throws a TpFileFailure for a value that is not a path, or a dataset that is not loaded.
*/
export function resolveTrackFile(file: unknown, genome: unknown, dslabel: unknown, genomes: any): ResolvedTrackFile {
	if (typeof file != 'string' || !file) throw fail(400, 'illegal file path')
	const dataset = getDataset(genomes, genome, dslabel)
	if (!dataset) throw notAvailable()
	return { by: 'dsPath', file, dataset }
}

/**
 The dataset that a request names, for a route that finds its data in that dataset by another value of the
 request, such as the name of a track, and not by a path.

 Throws a TpFileFailure for a dataset that is not loaded.
*/
export function resolveDsRequest(genome: unknown, dslabel: unknown, genomes: any): TpFileDataset {
	const dataset = getDataset(genomes, genome, dslabel)
	if (!dataset) throw notAvailable()
	return dataset
}

/**
 The login of a request for data that a route finds in a dataset by another value of the request than a
 path, see resolveDsRequest().

 dataset: as returned by resolveDsRequest()
 login: of this request, from the tpFile middleware; without it nothing is read
 dsDecides: true when the dataset has its own rule for this data, which the route asks after this check

 In this order:
 1. the dataset allows the embedder of the request
 2. the login of the dataset, unless the dataset has its own rule

 Throws a TpFileFailure.
*/
export function checkDsRequestLogin(dataset: TpFileDataset, login: TpFileLogin | undefined, dsDecides: boolean) {
	if (!isTpFileLogin(login)) throw fail(500, 'cannot read file')
	if (login.forbids(dataset)) throw fail(403, 'no credentials set up for this embedder')
	if (dsDecides === true) return
	requireLogin(dataset, login)
}

/**
 The checks of a request of the route, see checkTpPath(), and then the read of its file with readTpFile(),
 which has its own checks of the path, of the path on disk and of the size.

 resolved: as returned by resolveTpFileRequest()
 genomes: the genomes of the server, with their datasets
 login: of this request, from the tpFile middleware; without it no file is read

 Returns the content as the object of its kind. Throws a TpFileFailure.
*/
export async function checkTpFileRequest(
	resolved: ResolvedTpFile,
	genomes: any,
	login: TpFileLogin | undefined
): Promise<TpFileContent> {
	const checked = await checkTpPath({ use: 'file', resolved }, genomes, login)
	if (checked.from == 'session') return { kind: 'massSession', json: checked.json }
	const content = toContent(checked.kind, await read(checked.file, encodings[checked.kind]))
	return resolved.by == 'name' ? withPlotConfig(content, resolved.dataset, resolved.name) : content
}

/**
 The checks of every request for a file, by the use of the file. The file is not read here, except a saved
 session that is requested from the termdb/file route by its path alone, which names its dataset in its content.

 check: the use, and the request as returned by resolveTpFileRequest(), or the path of a track file with the
   dataset that the request names
 genomes: the genomes of the server, with their datasets
 login: of this request, from the tpFile middleware; without it nothing is checked or read

 In this order:
 1. the path rules and the path list of illegalpath(), for every request, also for one by name; a track file
    may have an extension that is not sent as a whole file
 2. a path that is a file of no dataset, see isFileOfNoDataset(): the answer of unclaimedPath.ts, and then
    the path on disk, see checkUnclaimedPathOnDisk(). The steps below are for every other path.
    The registry, see registry.ts:
    - a request with a dataset: the dataset must declare the path for this use. For the termdb/file route,
      under a key with access "download"; by name, as the kind of the request. For a track file, as a track
      file of the dataset.
    - a request without a dataset, for a path that no dataset declares as it is written: the file is sent,
      or read, without a login, unless it is in a folder that has the name of a dataset whose files are not
      known, see unloadedDatasets.ts. The termdb/file route sends it as the format of the request, see
      formatOfRequest()
    - a request of the termdb/file route without a dataset, for a path in a session folder of a dataset, with
      the format json: the file is read, and the dataset that the session names is taken as the dataset of
      the request, which must declare the path as a session folder like any other dataset of a request.
      For a path in a data folder of the claims of a dataset, the session folder is one of that dataset,
      which is loaded, see isSessionPath()
    - a request without a dataset for any other path that a dataset declares: every dataset that declares
      the path is loaded and has no login, see getOpenDatasets(), and each of them declares the path for
      this use. For the termdb/file route, all as the same kind, which is the format of the request, see
      kindOfOpenDatasets(). Any other such request is not answered.
    - a request without a dataset for a path in a data folder of the claims of a dataset, see
      claimedPath.ts, that is not in a session folder of that dataset: the dataset of those claims decides,
      and not every dataset that declares the path, see getClaimedOpenDataset(). A path in data folders of the
      claims of more than one dataset, or in one only in another spelling, is not answered.
    - a request with a dataset, or a session that names one, for a path in a data folder of the claims of a
      dataset, see claimedPath.ts: the dataset is the one of those claims, or one that those claims share the
      path with. No other dataset that declares the path is then compared with the dataset of the request,
      below, and a shared path is sent only with the login of the dataset of the request
    For a request with a dataset, for a path in no data folder of claims, the other datasets that declare the
    path are compared with the dataset of the request, see getOtherDeclaringDatasets():
    A track file that another dataset declares, but not as a track file, is not read.
    A path that the dataset of the request sends only with its login, and that another dataset declares
    without such a login, or the reverse, is not sent. A path that both send without a login is not sent for
    an embedder that the other dataset does not allow. A path that both send only with a login is not sent
    when only one of the two has a credential for the route and the embedder of the request.
 3. the login of the dataset; when the dataset declares the path as sent without it, only that the dataset
    allows the embedder of the request. No file is sent for a dataset that requires a credential and has
    none, see requiresCredential()
 4. the path as it is on disk, see checkPathOnDisk(); a track file is a regular file

 Returns the file, for the termdb/file route with its kind, or the content of the session. Throws a
 TpFileFailure.
*/
export async function checkTpPath(
	check: Extract<TpPathCheck, { use: 'file' }>,
	genomes: any,
	login: TpFileLogin | undefined
): Promise<CheckedTpFile>
export async function checkTpPath(
	check: Extract<TpPathCheck, { use: 'track' }>,
	genomes: any,
	login: TpFileLogin | undefined
): Promise<CheckedTrackFile>
export async function checkTpPath(
	check: TpPathCheck,
	genomes: any,
	login: TpFileLogin | undefined
): Promise<CheckedTpFile | CheckedTrackFile>
export async function checkTpPath(
	check: TpPathCheck,
	genomes: any,
	login: TpFileLogin | undefined
): Promise<CheckedTpFile | CheckedTrackFile> {
	if (!isTpFileLogin(login)) throw fail(500, 'cannot read file')
	// no request passes while the dataset entries of serverconfig cannot be relied on, see claims.ts
	if (getDsEntryErrors().length) throw fail(500, 'cannot read file')
	// the dataset of a request is the one that is loaded under its genome and label, which the login is for
	if (check.resolved.by != 'path' && !isLoadedDataset(genomes, check.resolved.dataset)) throw notAvailable()
	switch (check.use) {
		case 'file':
			return await checkFilePath(check.resolved, genomes, login)
		case 'track':
			return await checkTrackPath(check.resolved, genomes, login)
	}
}

// the checks of checkTpPath() for a file that the termdb/file route sends
async function checkFilePath(resolved: ResolvedTpFile, genomes: any, login: TpFileLogin): Promise<CheckedTpFile> {
	const { file } = resolved
	if (illegalpath(file, true, true)) throw fail(400, 'illegal file path')
	if (isFileOfNoDataset(resolved, login)) return await checkUnclaimedFile(resolved, genomes, login)

	let dataset = resolved.by == 'path' ? undefined : resolved.dataset
	let kind: TpFileKind | undefined
	let declaration: DsDeclaration = { as: 'none' }
	let claim: RequestClaim = { path: 'unclaimed' }
	// a session file that was read to know its dataset
	let session: { json: any; dataset: TpFileDataset } | undefined
	// a path that is sent without a dataset, with its datasets, see getOpenDatasets()
	let pathRequest: Exclude<PathRequest, { of: 'dataset' }> = { of: 'path', open: [] }
	if (!dataset) {
		const declaring = getDeclaringDatasets(file)
		const pathClaim = checkPathAloneClaim(file)
		if (isSessionPath(file, pathClaim, declaring, genomes)) {
			// a session is JSON
			if (resolved.by == 'path' && resolved.format != 'json') throw notAvailable()
			session = await readSession(file, genomes)
			dataset = session.dataset
		} else if (pathClaim.path == 'claimed') {
			pathRequest = getClaimedOpenDataset(file, pathClaim.by, declaring, login, genomes)
			// the dataset of the claims declares the path as a file that the route sends
			kind = kindOfOpenDatasets(file, [pathRequest.dataset], resolved)
		} else if (!declaring.length) {
			// a dataset that is not loaded declares nothing: its data folders are not sent from
			if (isInFolderNamedAsDataset(file, serverconfig, genomes)) throw notAvailable()
			kind = formatOfRequest(resolved)
		} else {
			pathRequest = { of: 'path', open: getOpenDatasets(file, declaring, login, genomes) }
			kind = kindOfOpenDatasets(file, pathRequest.open, resolved)
		}
	}

	if (dataset) {
		claim = checkRequestClaim(dataset, file, login)
		declaration = getDsDeclaration(dataset.ds, file)
		if (declaration.as != 'download') throw notAvailable()
		kind = declaration.kind
		if (resolved.by == 'name' && kind != resolved.kind) throw notAvailable()
		// what a session names is a dataset that declares the path as a session file; for a path in a data
		// folder of claims, as a file of a session folder
		if (session && !(claim.path == 'unclaimed' ? isSessionFile(declaration) : isSessionFolderFile(declaration))) {
			throw notAvailable()
		}
		checkLogin(dataset, declaration, claim, login, getOtherDeclaringDatasets(dataset, file, claim), file)
	}
	if (!isTpFileKind(kind)) throw notAvailable()

	const tpPath = await checkPathOnDisk(
		file,
		dataset ? { of: 'dataset', dataset, declaration, claim } : pathRequest,
		login,
		genomes
	)

	return session ? { from: 'session', json: session.json } : { from: 'file', file, kind, path: tpPath }
}

// the checks of checkTpPath() for a track file, which may have an extension that is not sent as a whole file
async function checkTrackPath(
	resolved: ResolvedTrackFile,
	genomes: any,
	login: TpFileLogin
): Promise<CheckedTrackFile> {
	const { file } = resolved
	if (illegalpath(file, true, false)) throw fail(400, 'illegal file path')
	if (isFileOfNoDataset(resolved, login)) return await checkUnclaimedTrack(file, genomes, login)

	let dataset: TpFileDataset | undefined
	let declaration: DsDeclaration = { as: 'none' }
	let claim: RequestClaim = { path: 'unclaimed' }
	// a path that is read without a dataset, with its datasets, see getOpenDatasets()
	let pathRequest: Exclude<PathRequest, { of: 'dataset' }> = { of: 'path', open: [] }
	if (resolved.by == 'path') {
		const declaring = getDeclaringDatasets(file)
		const pathClaim = checkPathAloneClaim(file)
		if (pathClaim.path == 'claimed') {
			pathRequest = getClaimedOpenDataset(file, pathClaim.by, declaring, login, genomes)
			// a track file of the dataset of the claims
			if (getDsDeclaration(pathRequest.dataset.ds, file).as != 'track') throw notAvailable()
		} else if (!declaring.length) {
			if (isInFolderNamedAsDataset(file, serverconfig, genomes)) throw notAvailable()
		} else {
			const open = getOpenDatasets(file, declaring, login, genomes)
			pathRequest = { of: 'path', open }
			// a track file of every dataset that declares it
			if (open.some(d => getDsDeclaration(d.ds, file).as != 'track')) throw notAvailable()
		}
	} else {
		dataset = resolved.dataset
		claim = checkRequestClaim(dataset, file, login)
		declaration = getDsDeclaration(dataset.ds, file)
		if (declaration.as != 'track') throw notAvailable()
		// a path in no data folder of claims that another dataset declares is a track file of that dataset
		// as well
		const others = getOtherDeclaringDatasets(dataset, file, claim)
		if (others.some(other => getDsDeclaration(other.ds, file).as != 'track')) throw notAvailable()
		checkLogin(dataset, declaration, claim, login, others, file)
	}

	const tpPath = await checkPathOnDisk(
		file,
		dataset ? { of: 'dataset', dataset, declaration, claim } : pathRequest,
		login,
		genomes
	)
	if (!(await isRegularFile(tpPath))) throw cannotRead()

	return { from: 'track', file, path: tpPath }
}

/*
	True for a request whose path is a file of no dataset, see unclaimedPath.ts: the path is in no data folder
	of the claims of a dataset, and no dataset that is not open declares it. The dataset of a request adds
	nothing for such a path. A path in no data folder of claims that a dataset which is not open declares
	is answered by the checks below, as before.
	Throws a TpFileFailure for a path that the claims refuse, see checkPathAloneClaim() and checkRequestClaim().
*/
function isFileOfNoDataset(resolved: ResolvedTpFile | ResolvedTrackFile, login: TpFileLogin): boolean {
	const claim =
		resolved.by == 'path'
			? checkPathAloneClaim(resolved.file)
			: checkRequestClaim(resolved.dataset, resolved.file, login)
	return claim.path == 'unclaimed' && !isDeclaredByClosedDataset(resolved.file, login)
}

// a file of no dataset that the termdb/file route is asked for, see unclaimedPath.ts
async function checkUnclaimedFile(resolved: ResolvedTpFile, genomes: any, login: TpFileLogin): Promise<CheckedTpFile> {
	const { file } = resolved
	const answer = checkUnclaimedPath(file, toUnclaimedRequest(resolved), login, genomes)
	if (answer.answer != 'file') throw notAvailable()
	const tpPath = await checkUnclaimedPathOnDisk(file, login, genomes)
	return { from: 'file', file, kind: answer.kind, path: tpPath }
}

// a file of no dataset that is read as a track file, see unclaimedPath.ts
async function checkUnclaimedTrack(file: string, genomes: any, login: TpFileLogin): Promise<CheckedTrackFile> {
	if (checkUnclaimedPath(file, { for: 'track' }, login, genomes).answer != 'track') throw notAvailable()
	const tpPath = await checkUnclaimedPathOnDisk(file, login, genomes)
	if (!(await isRegularFile(tpPath))) throw cannotRead()
	return { from: 'track', file, path: tpPath }
}

function toUnclaimedRequest(resolved: ResolvedTpFile): UnclaimedRequest {
	switch (resolved.by) {
		case 'name':
			return { for: 'plot', dataset: resolved.dataset, kind: resolved.kind }
		case 'dsPath':
			return { for: 'dsFile' }
		case 'path':
			return { for: 'file', format: resolved.format }
	}
}

/*
	The path on disk of a file of no dataset, when it differs from the requested path: it is in no data
	folder of claims either, and is not a path that is refused there, see isRefusedUnclaimedPath(). A negated
	entry of serverconfig.whiteListPaths[] also applies to it.
	Returns the path as written and on disk. Throws a TpFileFailure.
*/
async function checkUnclaimedPathOnDisk(file: string, login: TpFileLogin, genomes: any): Promise<TpPath> {
	const onDisk = await getPathOnDisk(file)
	if (onDisk != file) {
		if (getPathClaims(onDisk, serverconfig).claimedBy != 'none') throw cannotRead()
		if (isRefusedUnclaimedPath(onDisk, login, genomes)) throw cannotRead()
		if (checkListEntries(onDisk) === false) throw fail(400, 'illegal file path')
	}
	return { asWritten: file, onDisk }
}

// What the claims of the datasets say of a path for a request without a dataset, see claimedPath.ts. Throws
// a TpFileFailure for a path in data folders of the claims of more than one dataset, or in one only in
// another spelling: a path of no dataset.
function checkPathAloneClaim(file: string): Exclude<PathAloneClaim, { path: 'refused' }> {
	const claim = getPathAloneClaim(file, serverconfig)
	if (claim.path == 'refused') throw notAvailable()
	return claim
}

// What the claims of the datasets say of a path for the dataset of a request, see claimedPath.ts. Throws a
// TpFileFailure for a path in a data folder of claims that is not a path of that dataset.
function checkRequestClaim(
	dataset: TpFileDataset,
	file: string,
	login: TpFileLogin
): Exclude<RequestClaim, { path: 'refused' }> {
	const claim = toRequestClaim(getPathClaims(file, serverconfig), file, dataset, () => login.has(dataset))
	if (claim.path == 'refused') throw notAvailable()
	return claim
}

// The datasets besides the one of the request that declare the path, and that are compared with it. None
// for a path in a data folder of claims: the claims say whose path it is, and only the dataset of the
// request is then asked.
function getOtherDeclaringDatasets(dataset: TpFileDataset, file: string, claim: RequestClaim): TpFileDataset[] {
	if (claim.path != 'unclaimed') return []
	return getDeclaringDatasets(file).filter(other => other.ds !== dataset.ds)
}

/*
	True when a path that the dataset of a request declares is sent without the login of the dataset: a path
	that it declares in that way, see isDeclaredWithoutLogin(), and for a path in a data folder of its own
	claims, only a file of a session folder, which the dataset declares as a folder; not a path that it
	declares as one file, or as a folder of another kind
*/
function skipsLogin(declaration: DsDeclaration, claim: RequestClaim): boolean {
	if (!isDeclaredWithoutLogin(declaration, claim)) return false
	if (claim.path != 'own') return true
	return isSessionFolderFile(declaration)
}

// True when a dataset declares a path as sent without its login; not for a path that the claims of another
// dataset share with it, such a path is sent only with the login of the dataset. This is what is compared
// between the datasets that declare a path, see checkLogin()
function isDeclaredWithoutLogin(declaration: DsDeclaration, claim: RequestClaim): boolean {
	return claim.path != 'shared' && declaration.as == 'download' && declaration.skipLogin
}

/*
	For a path that the dataset of a request declares: the other datasets that declare the path, and then
	the login of the dataset. A dataset that requires a credential and has none is answered with status 403.

	declaration, claim: of the dataset for the path, see skipsLogin()
	others: see getOtherDeclaringDatasets(); none for a path in a data folder of claims
	Throws a TpFileFailure.
*/
function checkLogin(
	dataset: TpFileDataset,
	declaration: DsDeclaration,
	claim: RequestClaim,
	login: TpFileLogin,
	others: TpFileDataset[],
	file: string
) {
	// the datasets are compared by what each declares, also for a path that the dataset of the request
	// declares as sent without its login and that is sent only with it, see skipsLogin()
	const withLogin = login.has(dataset) && !isDeclaredWithoutLogin(declaration, claim)
	for (const other of others) {
		if (otherNeedsLogin(other, file, login) != withLogin) throw notAvailable()
		// a path that both send with a login: not when only one of the two has a credential for the route and
		// the embedder of the request, since the login of the other one is then not one that a session passes
		if (withLogin && login.asks(dataset) != login.asks(other)) throw notAvailable()
		// a path that both send without a login: not for an embedder that the other dataset does not allow;
		// an embedder that the dataset of the request does not allow gets the answer of that dataset, below
		if (!withLogin && !login.forbids(dataset) && login.forbids(other)) throw notAvailable()
	}
	// a dataset that requires a credential and has none is not one whose files are sent without a login; as
	// the 401 below, this answer says that the file is a file of the dataset
	if (requiresCredential(dataset) && !login.has(dataset)) throw fail(403, 'no credentials set up for this dataset')
	if (skipsLogin(declaration, claim)) {
		// without the login of the dataset, but not for an embedder that the dataset does not allow; as
		// the 401 below, this answer says that the file is a file of the dataset
		if (login.forbids(dataset)) throw fail(403, 'no credentials set up for this embedder')
		return
	}
	requireLogin(dataset, login)
}

// True when a dataset that is compared with the one of a request has a login and does not send the path
// without it, see isDeclaredWithoutLogin(). Datasets are compared only for a path in no data folder of claims.
function otherNeedsLogin(other: TpFileDataset, file: string, login: TpFileLogin): boolean {
	if (!login.has(other)) return false
	return !isDeclaredWithoutLogin(getDsDeclaration(other.ds, file), { path: 'unclaimed' })
}

// Throws a TpFileFailure for a request that does not have the login of the dataset.
function requireLogin(dataset: TpFileDataset, login: TpFileLogin) {
	const result = login.require(dataset)
	if (!result.ok) {
		throw result.status == 401 ? loginRequired(result.error, dataset.dslabel) : fail(result.status, result.error)
	}
}

// true for the login check of a request, as the tpFile middleware gives it
function isTpFileLogin(login: TpFileLogin | undefined): login is TpFileLogin {
	return !!login && ['require', 'has', 'asks', 'forbids'].every(key => typeof login[key] == 'function')
}

/*
	For a request without a dataset, for a path that datasets declare: the path is sent or read without a
	login only when no dataset that declares it has one. So every dataset that declares it
	- is loaded: a dataset that is not loaded is not asked for its login
	- has no credential, for any route or embedder
	and the path is in no data folder of a dataset that is not loaded.

	declaring: the datasets that declare the path, see getDeclaringDatasets(); at least one
	Returns them. Throws a TpFileFailure in every other case.
*/
function getOpenDatasets(file: string, declaring: TpFileDataset[], login: TpFileLogin, genomes: any): TpFileDataset[] {
	if (!declaring.length) throw notAvailable()
	for (const d of declaring) {
		if (!isLoadedDataset(genomes, d)) throw notAvailable()
		if (hasLogin(d, login)) throw notAvailable()
	}
	if (isInFolderNamedAsDataset(file, serverconfig, genomes)) throw notAvailable()
	return declaring
}

/*
	For a request without a dataset, for a path in a data folder of the claims of one dataset, see
	getPathAloneClaim(): that dataset decides, and not every dataset that declares the path. The path is
	sent or read without a login only when that dataset
	- is registered under the genome and name of its claims, and is the dataset that is loaded under them: a
	  dataset that is not loaded is not asked what it declares
	- has no credential, for any route or embedder, and is not one that requires a credential, by its
	  claims or by its dataset file
	The caller then asks that dataset how it declares the path.

	by: the dataset of the claims
	declaring: the datasets that declare the path, see getDeclaringDatasets()
	Returns that dataset. open: it, and every other dataset that is loaded, has no login, and declares the
	path in the same way as that dataset does, see isSameDeclaration(); only these may declare the path on
	disk of a link to a path in no data folder of claims, see checkOpenPathOnDisk(). Throws a TpFileFailure
	in every other case.
*/
function getClaimedOpenDataset(
	file: string,
	by: Extract<PathAloneClaim, { path: 'claimed' }>['by'],
	declaring: TpFileDataset[],
	login: TpFileLogin,
	genomes: any
): Extract<PathRequest, { of: 'claimedPath' }> {
	const dataset = getClaimingDataset(by, declaring, genomes)
	if (!dataset) throw notAvailable()
	if (hasLogin(dataset, login)) throw notAvailable()
	if (by.requiresAuthCred || requiresCredential(dataset)) throw notAvailable()
	const declaration = getDsDeclaration(dataset.ds, file)
	const others = declaring.filter(
		d =>
			d.ds !== dataset.ds &&
			isLoadedDataset(genomes, d) &&
			!hasLogin(d, login) &&
			isSameDeclaration(getDsDeclaration(d.ds, file), declaration)
	)
	return { of: 'claimedPath', dataset, open: [dataset, ...others] }
}

// The dataset of the claims of a path, when it is registered under the genome and name of its claims and
// is the dataset that is loaded under them; undefined for one that is not loaded
// by: the dataset of the claims; declaring: the datasets that declare the path, see getDeclaringDatasets()
function getClaimingDataset(
	by: { genome: string; dslabel: string },
	declaring: TpFileDataset[],
	genomes: any
): TpFileDataset | undefined {
	return declaring.find(d => d.genome == by.genome && d.dslabel == by.dslabel && isLoadedDataset(genomes, d))
}

/*
	The kind as which the termdb/file route sends a path without a dataset, for the datasets of
	getOpenDatasets(): each of them declares the path as a file that the route sends, all as the same kind,
	as for a request that names one of them. The format of the request is the one of that kind.
	Throws a TpFileFailure in every other case.
*/
function kindOfOpenDatasets(file: string, datasets: TpFileDataset[], resolved: ResolvedTpFile): TpFileKind {
	if (resolved.by != 'path') throw notAvailable()
	const kinds = new Set<TpFileKind>()
	for (const d of datasets) {
		const declaration = getDsDeclaration(d.ds, file)
		if (declaration.as != 'download') throw notAvailable()
		kinds.add(declaration.kind)
	}
	if (kinds.size != 1) throw notAvailable()
	const kind = [...kinds][0]
	if (formatOfKind(kind) != resolved.format) throw notAvailable()
	return kind
}

/** Returns what was thrown as a TpFileFailure with only its own keys, when it is one; otherwise the failure
 * with status 500. So a response has only a message that this file made: another error may have a path. */
export function toTpFileError(e: any): TpFileFailure {
	if (typeof e?.error == 'string') {
		if (e.kind == 'loginRequired' && e.status === 401 && typeof e.dslabel == 'string') {
			return loginRequired(e.error, e.dslabel)
		}
		if (e.kind == 'error' && Number.isInteger(e.status) && e.status >= 400) return fail(e.status, e.error)
	}
	return fail(500, 'cannot read file')
}

/** the body of the response for a failure */
export function toTpFileErrorBody(failure: TpFileFailure): TpFileError | TpFileLoginRequired {
	switch (failure.kind) {
		case 'error':
			return { kind: failure.kind, error: failure.error }
		case 'loginRequired':
			return { kind: failure.kind, error: failure.error, dslabel: failure.dslabel }
	}
}

// the kind of a file that no dataset declares: the format that the request states. A file with the
// extension of an image is sent only as an image, and no other file is.
function formatOfRequest(resolved: ResolvedTpFile): TpFileFormat {
	if (resolved.by != 'path') throw notAvailable()
	const isImageName = imageExtensions.has(path.posix.extname(resolved.file).toLowerCase())
	if (isImageName != (resolved.format == 'image')) throw notAvailable()
	return resolved.format
}

/*
	True when a file that the termdb/file route is asked for by its path alone is read as a saved session,
	which names its dataset, see readSession():
	- a path in a data folder of the claims of one dataset: when that dataset is loaded and declares the path
	  as a file of a session folder. What another dataset declares is not asked, and a session file of a
	  dataset that is not loaded is not read.
	- a path in no data folder of claims: when any dataset that declares the path declares it as a session file

	pathClaim: what the claims say of the path, see checkPathAloneClaim()
	declaring: the datasets that declare the path, see getDeclaringDatasets()
*/
function isSessionPath(
	file: string,
	pathClaim: Exclude<PathAloneClaim, { path: 'refused' }>,
	declaring: TpFileDataset[],
	genomes: any
): boolean {
	if (pathClaim.path == 'claimed') {
		const dataset = getClaimingDataset(pathClaim.by, declaring, genomes)
		return !!dataset && isSessionFolderFile(getDsDeclaration(dataset.ds, file))
	}
	return declaring.some(d => isSessionFile(getDsDeclaration(d.ds, file)))
}

// true for a path that a dataset declares as a session file, by a folder or as the file itself
function isSessionFile(declaration: DsDeclaration): boolean {
	return declaration.as == 'download' && declaration.kind == 'massSession'
}

// true for a path that a dataset declares as a file of a session folder; not for a declaration of one file
function isSessionFolderFile(declaration: DsDeclaration): boolean {
	return isSessionFile(declaration) && declaration.as == 'download' && declaration.isDir
}

/*
	The path of the file as it is on disk differs from the requested path for a link, or for another spelling
	of a name that the file system takes as the same. The checks before this one were for the requested path,
	so the registry is asked again for the path on disk:
	For a path on disk in no data folder of claims:
	- when the dataset of the request declares it, it must declare it in the same way as the requested path,
	  as a file that the route sends or as a track file
	- when another dataset declares it, the file is not sent when that dataset sends it only with its login,
	  or does not allow the embedder of the request
	- for a request without a dataset: only the datasets of the requested path may declare it, see
	  getOpenDatasets() and getClaimedOpenDataset(), each in the same way as the requested path
	- when another dataset declares it, for a track file: it must be a track file of that dataset as well
	A path on disk that no dataset declares is sent, unless it is outside of the data directory, or in a data
	folder of a dataset that is not loaded.
	A path on disk in a data folder of the claims of a dataset, see claimedPath.ts, is not sent
	- for a request with a dataset: unless it is a path of that dataset or one that the claims share with it,
	  see checkClaimedPathOnDisk()
	- for a request without a dataset: unless the requested path is in a data folder of the claims of the same
	  dataset, see getLinkClaim(); a declaration of a folder is then not the same as one of a file
	and only that dataset is asked how it declares the path on disk: no other dataset that declares it is
	compared.
	The response is the one for a file that does not exist.
	Last, the path on disk is compared to the entries of serverconfig.whiteListPaths[], as readTpFile() does
	for a file that it reads: a negated entry also applies to it, with the response of readTpFile().
	Returns the path as written and on disk: the path on disk is resolved here, once for a request.
*/
async function checkPathOnDisk(file: string, request: PathRequest, login: TpFileLogin, genomes: any): Promise<TpPath> {
	const onDisk = await getPathOnDisk(file)
	const tpPath: TpPath = { asWritten: file, onDisk }
	if (onDisk == file) return tpPath
	const declaring = getDeclaringDatasets(onDisk)
	switch (request.of) {
		case 'dataset':
			checkDsPathOnDisk(onDisk, declaring, request, login, genomes)
			break
		case 'claimedPath':
		case 'path':
			checkOpenPathOnDisk(file, onDisk, declaring, request, login, genomes)
			break
	}
	if (checkListEntries(onDisk) === false) throw fail(400, 'illegal file path')
	return tpPath
}

// the path on disk of a request with a dataset, see checkPathOnDisk()
function checkDsPathOnDisk(
	onDisk: string,
	declaring: TpFileDataset[],
	request: Extract<PathRequest, { of: 'dataset' }>,
	login: TpFileLogin,
	genomes: any
) {
	const { dataset, declaration } = request
	const claim = toRequestClaim(getPathClaims(onDisk, serverconfig), onDisk, dataset, () => login.has(dataset))
	// in a data folder of claims: only the dataset of the request is asked, as for the requested path
	if (claim.path == 'own' || claim.path == 'shared') return checkClaimedPathOnDisk(onDisk, claim, request)
	// not a path of another dataset, of more than one dataset, or of one in another spelling
	if (claim.path == 'refused') throw cannotRead()
	// not from a data folder of a dataset that is not loaded, which may be known only by the name of the
	// dataset as a folder: a path that the dataset of the request declares is its own
	if (request.claim.path != 'unclaimed' && !isDeclaredByClosedDataset(onDisk, login)) {
		// a link from a path in a data folder of claims to a file of no dataset
		if (isRefusedUnclaimedPath(onDisk, login, genomes)) throw cannotRead()
		return
	}
	const isOwn = declaring.some(d => d.ds === dataset.ds)
	if (!isOwn && isInFolderNamedAsDataset(onDisk, serverconfig, genomes)) throw cannotRead()
	for (const d of declaring) {
		if (d.ds === dataset.ds) {
			if (!isSameDeclaration(getDsDeclaration(d.ds, onDisk), declaration)) throw cannotRead()
		} else if (otherNeedsLogin(d, onDisk, login) || login.forbids(d)) throw cannotRead()
		// as for the path of the request: a track file is a track file of every dataset that declares it
		else if (declaration.as == 'track' && getDsDeclaration(d.ds, onDisk).as != 'track') throw cannotRead()
	}
}

/*
	A path on disk in a data folder of the claims of the dataset of a request, or one that the claims of
	another dataset share with it: the file of a link only
	- from a path that is in a data folder of claims as well
	- that the dataset declares itself, by a key or as a path that it adds during its init, in the same way
	  as the requested path, also as a folder or as a file
	- for a shared path: not from a path that the dataset declares as sent without its login, see
	  skipsLogin(), whether or not the dataset has a login
	Throws a TpFileFailure.
*/
function checkClaimedPathOnDisk(
	onDisk: string,
	claim: Extract<RequestClaim, { path: 'own' | 'shared' }>,
	request: Extract<PathRequest, { of: 'dataset' }>
) {
	const { dataset, declaration } = request
	if (request.claim.path == 'unclaimed') throw cannotRead()
	// also for a dataset without a login: a path that it declares as sent without one is not the path of a
	// link to a shared path
	if (claim.path == 'shared' && skipsLogin(declaration, request.claim)) throw cannotRead()
	if (!isSameDeclarationAndFolder(getDsDeclaration(dataset.ds, onDisk), declaration)) throw cannotRead()
}

/*
	The path on disk of a request without a dataset, see checkPathOnDisk():
	- in a data folder of the claims of the dataset of the requested path: that dataset declares it in the
	  same way as the requested path, also as a folder or as a file. No other dataset is asked.
	- in no data folder of claims: only the datasets of getOpenDatasets(), or of open of
	  getClaimedOpenDataset(), for the requested path may declare it, each in the same way as the requested path
*/
function checkOpenPathOnDisk(
	file: string,
	onDisk: string,
	declaring: TpFileDataset[],
	request: Exclude<PathRequest, { of: 'dataset' }>,
	login: TpFileLogin,
	genomes: any
) {
	const claim = getLinkClaim(file, onDisk, serverconfig)
	if (claim.onDisk == 'refused') throw cannotRead()
	if (claim.onDisk == 'same') {
		// the requested path is then in a data folder of the claims of that dataset
		if (request.of != 'claimedPath') throw cannotRead()
		const { ds } = request.dataset
		if (!isSameDeclarationAndFolder(getDsDeclaration(ds, onDisk), getDsDeclaration(ds, file))) throw cannotRead()
		return
	}
	if (isInFolderNamedAsDataset(onDisk, serverconfig, genomes)) throw cannotRead()
	// a link from a path in a data folder of claims to a file of no dataset
	if (request.of == 'claimedPath' && !isDeclaredByClosedDataset(onDisk, login)) return
	for (const d of declaring) {
		if (!request.open.some(o => o.ds === d.ds)) throw cannotRead()
		if (!isSameDeclaration(getDsDeclaration(d.ds, onDisk), getDsDeclaration(d.ds, file))) throw cannotRead()
	}
}

// true for a path that is a regular file, with links resolved
async function isRegularFile(tpPath: TpPath): Promise<boolean> {
	try {
		return (await fs.promises.stat(path.resolve(serverconfig.tpmasterdir, tpPath.asWritten))).isFile()
	} catch (_) {
		return false
	}
}

// true when a dataset declares two paths in the same way, as a file that the route sends or as a track file
function isSameDeclaration(a: DsDeclaration, b: DsDeclaration): boolean {
	if (a.as == 'track') return b.as == 'track'
	if (a.as != 'download' || b.as != 'download') return false
	return a.kind === b.kind && a.skipLogin === b.skipLogin
}

// as isSameDeclaration(), and both as a folder, or both as the file itself
function isSameDeclarationAndFolder(a: DsDeclaration, b: DsDeclaration): boolean {
	if (!isSameDeclaration(a, b)) return false
	return (a.as == 'download' || a.as == 'track') && (b.as == 'download' || b.as == 'track') && a.isDir === b.isDir
}

/** the path of a file as it is on disk, relative to the data directory, with links resolved */
async function getPathOnDisk(file: string): Promise<string> {
	try {
		const tp = await fs.promises.realpath(serverconfig.tpmasterdir)
		const resolved = await fs.promises.realpath(path.resolve(tp, file))
		// a link that leads out of the data directory is not followed
		if (!resolved.startsWith(tp + path.sep)) throw cannotRead()
		return path.relative(tp, resolved).split(path.sep).join('/')
	} catch (_) {
		throw cannotRead()
	}
}

/*
	The dataset that a saved session names, for a session file that is requested by its path alone: the
	genome and dataset of its vocab{}. A session without them, such as one with its own terms, is in no
	dataset, and is not sent from the session folder of a dataset.
*/
async function readSession(file: string, genomes: any): Promise<{ json: any; dataset: TpFileDataset }> {
	let json: any
	try {
		json = JSON.parse(withoutByteOrderMark((await read(file, 'utf8')) as string))
	} catch (_) {
		// one response for a file that is missing, that cannot be read, or that is not a session of a dataset:
		// this read is before the login of a dataset
		throw notAvailable()
	}
	const vocab = json?.vocab
	const dataset = vocab && typeof vocab == 'object' ? getDataset(genomes, vocab.genome, vocab.dslabel) : undefined
	if (!dataset) throw notAvailable()
	return { json, dataset }
}

/*
	A premade plot that is requested by its name: when the entry of the plot in the dataset has getConfig(),
	the content is what that function returns for the JSON of the file, as when the dataset is loaded, see
	mayInitiateMatrixplots() in termdb.matrix.ts. A file that is requested by its path is sent as it is.
*/
function withPlotConfig(content: TpFileContent, dataset: TpFileDataset, name: string): TpFileContent {
	if (content.kind != 'matrixPlot' && content.kind != 'numericDictTermClusterPlot') return content
	const cohort = (dataset.ds as any).cohort
	const plots =
		content.kind == 'matrixPlot' ? cohort?.matrixplots?.plots : cohort?.termdb?.numericDictTermCluster?.plots
	const plot = Array.isArray(plots) ? plots.find(p => p?.name === name) : undefined
	if (typeof plot?.getConfig != 'function') return content
	return { kind: content.kind, json: plot.getConfig(content.json) || content.json }
}

// reads through readTpFile(), with all of its checks
async function read(file: string, encoding: 'utf8' | null): Promise<string | Buffer> {
	try {
		return await readTpFile(file, { encoding, checkWhiteList: true, checkBlackList: true })
	} catch (e: any) {
		// a link to a place outside of tpmasterdir is answered as a file that cannot be read
		const error = typeof e == 'string' && e != 'file is not under tpmasterdir' ? e : 'cannot read file'
		throw fail(readErrorStatus[error] || 500, error)
	}
}

// a text file may start with a byte order mark, which is not part of its JSON
function withoutByteOrderMark(text: string): string {
	return text.charCodeAt(0) == 0xfeff ? text.slice(1) : text
}

// the response for the content of a file, as the object of its kind
function toContent(kind: TpFileKind, data: string | Buffer): TpFileContent {
	switch (kind) {
		case 'image':
			return { kind, ...toImage(data as Buffer) }
		case 'text':
			return { kind, text: data as string }
		default:
			// every other kind is JSON
			return { kind, json: toJson(data as string) }
	}
}

function toJson(text: string): unknown {
	try {
		return JSON.parse(withoutByteOrderMark(text))
	} catch (_) {
		throw fail(500, 'file is not valid JSON')
	}
}

// an image as a data URL, with its size
function toImage(data: Buffer): { src: string; width: number; height: number } {
	let size: ImageSize
	try {
		size = imageSize(data)
	} catch (_) {
		throw fail(500, 'file is not a supported image')
	}
	// a size that is not a positive number, such as from a width that is too long to be a number
	if (!(Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0)) {
		throw fail(500, 'file is not a supported image')
	}
	return {
		src: `data:${imageTypes[size.type]};base64,${data.toString('base64')}`,
		width: size.width,
		height: size.height
	}
}

function fail(status: number, error: string): TpFileFailure {
	return { kind: 'error', status, error }
}

// the answer for a dataset whose login the request does not have
function loginRequired(error: string, dslabel: string): TpFileFailure {
	return { kind: 'loginRequired', status: 401, error, dslabel }
}

// one message for every file that the route does not send, so that it does not tell why
function notAvailable(): TpFileFailure {
	return fail(404, 'file is not available')
}

// the same as for a file that does not exist
function cannotRead(): TpFileFailure {
	return fail(404, 'cannot read file')
}
