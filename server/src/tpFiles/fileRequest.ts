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
import { getLoadedDataset as getDataset, isLoadedDataset, hasLogin, requiresCredential } from './loadedDataset.ts'
import { checkUnclaimedPath, isRefusedUnclaimedPath, type UnclaimedRequest } from './unclaimedPath.ts'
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
- by path alone { file, format }: a file of no dataset; or a saved session in a session folder of a dataset,
  where the session names its dataset, see isSessionPath(); or a file in a data folder of the claims of a
  dataset without a login, which declares it, see getClaimedOpenDataset()

The claims of the datasets say whose file a path is, see claimedPath.ts, and a request is checked by that,
see routePath():
- a path in no data folder of claims is a file of no dataset, whichever of the three the request is:
  unclaimedPath.ts has its answer, and the dataset of the request adds nothing to it. A path that a dataset
  which requires a login declares is not sent as such a file, for any request.
- a path in a data folder of claims is a file of the dataset of those claims, or of one that the claims
  share it with. The dataset that a request names, or that a session names, is a claim: the claims must
  show that the path is a path of this dataset, and the registry, see registry.ts, that the dataset
  declares it, before the login of the dataset is asked for and the file is sent.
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

// What the claims say of a path for the dataset of a request whose path is in a data folder of claims
type DatasetClaim = Extract<RequestClaim, { path: 'own' | 'shared' }>

// The dataset of the claims of a path, for a request without a dataset
type ClaimedBy = Extract<PathAloneClaim, { path: 'claimed' }>['by']

// Where the path of a request is checked, by what the claims of the datasets say of it, see routePath(): to
// says which of these objects it is
type PathRoute =
	/** a path in no data folder of claims: a file of no dataset, see unclaimedPath.ts */
	| { to: 'unclaimedPath' }
	/** a request with a dataset, for a path in a data folder of its claims, or one that the claims of
	 * another dataset share with it */
	| { to: 'dataset'; dataset: TpFileDataset; claim: DatasetClaim }
	/** a request without a dataset, for a path in a data folder of the claims of one dataset */
	| { to: 'claimedPath'; by: ClaimedBy }

// As PathRoute, for the termdb/file route, each with its request
type FileRoute =
	| { to: 'unclaimedPath' }
	| { to: 'dataset'; request: Exclude<ResolvedTpFile, { by: 'path' }>; claim: DatasetClaim }
	/** a saved session that names its dataset, see isSessionPath() */
	| { to: 'session'; request: Extract<ResolvedTpFile, { by: 'path' }> }
	| { to: 'claimedPath'; request: Extract<ResolvedTpFile, { by: 'path' }>; by: ClaimedBy }

// What checkPathOnDisk() checks a path for: of says which of these objects it is
type PathRequest =
	/** a request with a dataset, how that dataset declares the path, and what the claims of the datasets say
	 * of the path for it, see checkRequestClaim() */
	| { of: 'dataset'; dataset: TpFileDataset; declaration: DsDeclaration; claim: DatasetClaim }
	/** a request without a dataset, for a path in a data folder of the claims of one dataset: that dataset,
	 * see getClaimedOpenDataset() */
	| { of: 'claimedPath'; dataset: TpFileDataset }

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
 2. the claims of the datasets, see routePath(): where the path is checked
    - a path in no data folder of claims: the answer of unclaimedPath.ts, whether or not the request names a
      dataset, and then the path on disk, see checkUnclaimedPathOnDisk(). No login is asked for.
    - a request with a dataset, for a path in a data folder of the claims of that dataset, or one that the
      claims of another dataset share with it, see checkDsFile() and checkDsTrack(): the dataset must
      declare the path for this use. For the termdb/file route, under a key with access "download"; by
      name, as the kind of the request. For a track file, as a track file of the dataset. No other dataset
      that declares the path is asked, and a shared path is sent only with the login of the dataset.
    - a request of the termdb/file route without a dataset, for a path in a session folder of the dataset of
      its claims, with the format json, see checkSessionFile(): the file is read, and the dataset that the
      session names is taken as the dataset of the request, which must declare the path as a file of a
      session folder like any other dataset of a request
    - any other request without a dataset, for a path in a data folder of the claims of one dataset, see
      checkClaimedFile() and checkClaimedTrack(): the dataset of those claims decides, and not every dataset
      that declares the path, see getClaimedOpenDataset()
    A path in a data folder of claims that is not a path of the dataset of the request, or that is in data
    folders of the claims of more than one dataset, or in one only in another spelling, is not answered.
 3. for a path in a data folder of claims, with a dataset: the login of the dataset, see checkLogin(); when
    the dataset declares the path as sent without it, only that the dataset allows the embedder of the
    request. No file is sent for a dataset that requires a credential and has none, see requiresCredential()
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
	if (illegalpath(resolved.file, true, true)) throw fail(400, 'illegal file path')
	const route = routeFilePath(resolved, login, genomes)
	switch (route.to) {
		case 'unclaimedPath':
			return await checkUnclaimedFile(resolved, genomes, login)
		case 'dataset':
			return await checkDsFile(route.request, route.claim, genomes, login)
		case 'session':
			return await checkSessionFile(route.request, genomes, login)
		case 'claimedPath':
			return await checkClaimedFile(route.request, route.by, genomes, login)
	}
}

// the checks of checkTpPath() for a track file, which may have an extension that is not sent as a whole file
async function checkTrackPath(
	resolved: ResolvedTrackFile,
	genomes: any,
	login: TpFileLogin
): Promise<CheckedTrackFile> {
	const { file } = resolved
	if (illegalpath(file, true, false)) throw fail(400, 'illegal file path')
	const route = routePath(file, resolved.by == 'path' ? undefined : resolved.dataset, login)
	switch (route.to) {
		case 'unclaimedPath':
			return await checkUnclaimedTrack(file, genomes, login)
		case 'dataset':
			return await checkDsTrack(file, route.dataset, route.claim, genomes, login)
		case 'claimedPath':
			return await checkClaimedTrack(file, route.by, genomes, login)
	}
}

/*
	Where the path of a request is checked, by what the claims of the datasets say of it, see claimedPath.ts.
	A path in no data folder of claims is a file of no dataset, whether or not the request names a dataset.

	dataset: the one that the request names, if any
	Throws a TpFileFailure for a path that the claims refuse, see checkPathAloneClaim() and checkRequestClaim().
*/
function routePath(file: string, dataset: TpFileDataset | undefined, login: TpFileLogin): PathRoute {
	if (!dataset) {
		const claim = checkPathAloneClaim(file)
		return claim.path == 'unclaimed' ? { to: 'unclaimedPath' } : { to: 'claimedPath', by: claim.by }
	}
	const claim = checkRequestClaim(dataset, file, login)
	return claim.path == 'unclaimed' ? { to: 'unclaimedPath' } : { to: 'dataset', dataset, claim }
}

// As routePath(), for a request of the termdb/file route: a path alone in a session folder of the dataset
// of its claims is read as a saved session, see isSessionPath()
function routeFilePath(resolved: ResolvedTpFile, login: TpFileLogin, genomes: any): FileRoute {
	if (resolved.by != 'path') {
		const route = routePath(resolved.file, resolved.dataset, login)
		return route.to == 'dataset' ? { to: 'dataset', request: resolved, claim: route.claim } : { to: 'unclaimedPath' }
	}
	const route = routePath(resolved.file, undefined, login)
	if (route.to != 'claimedPath') return { to: 'unclaimedPath' }
	if (isSessionPath(resolved.file, route.by, genomes)) return { to: 'session', request: resolved }
	return { to: 'claimedPath', request: resolved, by: route.by }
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

/*
	A request of the termdb/file route with a dataset, by name or by path, for a path in a data folder of
	the claims of that dataset, or one that the claims of another dataset share with it: the dataset declares
	the path as a file that the route sends; by name, as the kind of the request. Then its login, and the
	path on disk.
*/
async function checkDsFile(
	request: Exclude<ResolvedTpFile, { by: 'path' }>,
	claim: DatasetClaim,
	genomes: any,
	login: TpFileLogin
): Promise<CheckedTpFile> {
	const { file, dataset } = request
	const declaration = getDsDeclaration(dataset.ds, file)
	if (declaration.as != 'download') throw notAvailable()
	const { kind } = declaration
	if (request.by == 'name' && kind != request.kind) throw notAvailable()
	checkLogin(dataset, declaration, claim, login)
	if (!isTpFileKind(kind)) throw notAvailable()
	const tpPath = await checkPathOnDisk(file, { of: 'dataset', dataset, declaration, claim }, login, genomes)
	return { from: 'file', file, kind, path: tpPath }
}

/*
	A saved session that is requested by its path alone, see isSessionPath(): the file is read, and the
	dataset that the session names is taken as the dataset of the request. It is the dataset of the claims of
	the path, or one that those claims share the path with, and declares the path as a file of a session
	folder. Then its login, and the path on disk.
*/
async function checkSessionFile(
	request: Extract<ResolvedTpFile, { by: 'path' }>,
	genomes: any,
	login: TpFileLogin
): Promise<CheckedTpFile> {
	const { file } = request
	// a session is JSON
	if (request.format != 'json') throw notAvailable()
	const { json, dataset } = await readSession(file, genomes)
	const claim = checkRequestClaim(dataset, file, login)
	if (claim.path == 'unclaimed') throw notAvailable()
	const declaration = getDsDeclaration(dataset.ds, file)
	if (!isSessionFolderFile(declaration)) throw notAvailable()
	checkLogin(dataset, declaration, claim, login)
	await checkPathOnDisk(file, { of: 'dataset', dataset, declaration, claim }, login, genomes)
	return { from: 'session', json }
}

/*
	A request of the termdb/file route without a dataset, for a path in a data folder of the claims of one
	dataset that is not read as a session: that dataset decides, see getClaimedOpenDataset(), and declares the
	path as a file that the route sends, of a kind that has the format of the request.
*/
async function checkClaimedFile(
	request: Extract<ResolvedTpFile, { by: 'path' }>,
	by: ClaimedBy,
	genomes: any,
	login: TpFileLogin
): Promise<CheckedTpFile> {
	const { file } = request
	const dataset = getClaimedOpenDataset(file, by, login, genomes)
	const declaration = getDsDeclaration(dataset.ds, file)
	if (declaration.as != 'download') throw notAvailable()
	if (!isTpFileKind(declaration.kind) || formatOfKind(declaration.kind) != request.format) throw notAvailable()
	const tpPath = await checkPathOnDisk(file, { of: 'claimedPath', dataset }, login, genomes)
	return { from: 'file', file, kind: declaration.kind, path: tpPath }
}

// a track file that is requested with a dataset, for a path as in checkDsFile(): a track file of the dataset
async function checkDsTrack(
	file: string,
	dataset: TpFileDataset,
	claim: DatasetClaim,
	genomes: any,
	login: TpFileLogin
): Promise<CheckedTrackFile> {
	const declaration = getDsDeclaration(dataset.ds, file)
	if (declaration.as != 'track') throw notAvailable()
	checkLogin(dataset, declaration, claim, login)
	const tpPath = await checkPathOnDisk(file, { of: 'dataset', dataset, declaration, claim }, login, genomes)
	if (!(await isRegularFile(tpPath))) throw cannotRead()
	return { from: 'track', file, path: tpPath }
}

// a track file that is requested without a dataset, for a path as in checkClaimedFile(): a track file of
// the dataset of the claims
async function checkClaimedTrack(
	file: string,
	by: ClaimedBy,
	genomes: any,
	login: TpFileLogin
): Promise<CheckedTrackFile> {
	const dataset = getClaimedOpenDataset(file, by, login, genomes)
	if (getDsDeclaration(dataset.ds, file).as != 'track') throw notAvailable()
	const tpPath = await checkPathOnDisk(file, { of: 'claimedPath', dataset }, login, genomes)
	if (!(await isRegularFile(tpPath))) throw cannotRead()
	return { from: 'track', file, path: tpPath }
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

/*
	True when a path that the dataset of a request declares is sent without the login of the dataset: a file
	of a session folder that the dataset declares in that way, in a data folder of its own claims. Not a path
	that it declares as one file, or as a folder of another kind, and not a path that the claims of another
	dataset share with it: such a path is sent only with the login of the dataset.
*/
function skipsLogin(declaration: DsDeclaration, claim: DatasetClaim): boolean {
	return claim.path == 'own' && isSessionFolderFile(declaration) && declaration.skipLogin
}

/*
	The login of the dataset of a request, for a path that it declares. A dataset that requires a credential
	and has none is answered with status 403.

	declaration, claim: of the dataset for the path, see skipsLogin()
	Throws a TpFileFailure.
*/
function checkLogin(dataset: TpFileDataset, declaration: DsDeclaration, claim: DatasetClaim, login: TpFileLogin) {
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
	For a request without a dataset, for a path in a data folder of the claims of one dataset, see
	getPathAloneClaim(): that dataset decides, and not every dataset that declares the path. The path is
	sent or read without a login only when that dataset
	- is registered under the genome and name of its claims, and is the dataset that is loaded under them: a
	  dataset that is not loaded is not asked what it declares
	- has no credential, for any route or embedder, and is not one that requires a credential, by its
	  claims or by its dataset file
	The caller then asks that dataset how it declares the path.

	by: the dataset of the claims
	Returns that dataset. Throws a TpFileFailure in every other case.
*/
function getClaimedOpenDataset(file: string, by: ClaimedBy, login: TpFileLogin, genomes: any): TpFileDataset {
	const dataset = getClaimingDataset(by, file, genomes)
	if (!dataset) throw notAvailable()
	if (hasLogin(dataset, login)) throw notAvailable()
	if (by.requiresAuthCred || requiresCredential(dataset)) throw notAvailable()
	return dataset
}

// The dataset of the claims of a path, when it is registered under the genome and name of its claims,
// declares the path, and is the dataset that is loaded under them; undefined for one that is not loaded
// by: the dataset of the claims
function getClaimingDataset(
	by: { genome: string; dslabel: string },
	file: string,
	genomes: any
): TpFileDataset | undefined {
	return getDeclaringDatasets(file).find(
		d => d.genome == by.genome && d.dslabel == by.dslabel && isLoadedDataset(genomes, d)
	)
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

/*
	True when a file that the termdb/file route is asked for by its path alone is read as a saved session,
	which names its dataset, see readSession(): a path in a data folder of the claims of one dataset, when
	that dataset is loaded and declares the path as a file of a session folder. What another dataset declares
	is not asked, and a session file of a dataset that is not loaded is not read.

	by: the dataset of the claims of the path
*/
function isSessionPath(file: string, by: ClaimedBy, genomes: any): boolean {
	const dataset = getClaimingDataset(by, file, genomes)
	return !!dataset && isSessionFolderFile(getDsDeclaration(dataset.ds, file))
}

// true for a path that a dataset declares as a file of a session folder; not for a declaration of one file
function isSessionFolderFile(
	declaration: DsDeclaration
): declaration is Extract<DsDeclaration, { as: 'download' }> & { kind: 'massSession' } {
	return declaration.as == 'download' && declaration.kind == 'massSession' && declaration.isDir
}

/*
	The path of the file as it is on disk differs from the requested path for a link, or for another spelling
	of a name that the file system takes as the same. The checks before this one were for the requested path,
	which is in a data folder of claims, so the claims are asked again for the path on disk:
	- in no data folder of claims: the file is sent, or read, unless the path on disk is one that is refused
	  as a file of no dataset, see isRefusedUnclaimedPath()
	- in a data folder of the claims of a dataset, for a request with a dataset: only a path of that dataset,
	  or one that the claims share with it, see checkClaimedPathOnDisk()
	- in a data folder of the claims of a dataset, for a request without a dataset: only when the requested
	  path is in a data folder of the claims of the same dataset, see getLinkClaim(), which declares both in
	  the same way; a declaration of a folder is then not the same as one of a file
	Only the dataset of the request, or of the claims, is asked how it declares the path on disk.
	The response is the one for a file that does not exist.
	Last, the path on disk is compared to the entries of serverconfig.whiteListPaths[], as readTpFile() does
	for a file that it reads: a negated entry also applies to it, with the response of readTpFile().
	Returns the path as written and on disk: the path on disk is resolved here, once for a request.
*/
async function checkPathOnDisk(file: string, request: PathRequest, login: TpFileLogin, genomes: any): Promise<TpPath> {
	const onDisk = await getPathOnDisk(file)
	const tpPath: TpPath = { asWritten: file, onDisk }
	if (onDisk == file) return tpPath
	switch (request.of) {
		case 'dataset':
			checkDsPathOnDisk(onDisk, request, login, genomes)
			break
		case 'claimedPath':
			checkClaimedPathAloneOnDisk(file, onDisk, request, login, genomes)
			break
	}
	if (checkListEntries(onDisk) === false) throw fail(400, 'illegal file path')
	return tpPath
}

// the path on disk of a request with a dataset, see checkPathOnDisk()
function checkDsPathOnDisk(
	onDisk: string,
	request: Extract<PathRequest, { of: 'dataset' }>,
	login: TpFileLogin,
	genomes: any
) {
	const { dataset } = request
	const claim = toRequestClaim(getPathClaims(onDisk, serverconfig), onDisk, dataset, () => login.has(dataset))
	switch (claim.path) {
		case 'own':
		case 'shared':
			// only the dataset of the request is asked, as for the requested path
			return checkClaimedPathOnDisk(onDisk, claim, request)
		case 'refused':
			// a path of another dataset, of more than one dataset, or of one in another spelling
			throw cannotRead()
		case 'unclaimed':
			if (isRefusedUnclaimedPath(onDisk, login, genomes)) throw cannotRead()
	}
}

/*
	A path on disk in a data folder of the claims of the dataset of a request, or one that the claims of
	another dataset share with it: the file of a link only
	- that the dataset declares itself, by a key or as a path that it adds during its init, in the same way
	  as the requested path, also as a folder or as a file
	- for a shared path: not from a path that the dataset declares as sent without its login, see
	  skipsLogin(), whether or not the dataset has a login
	Throws a TpFileFailure.
*/
function checkClaimedPathOnDisk(onDisk: string, claim: DatasetClaim, request: Extract<PathRequest, { of: 'dataset' }>) {
	const { dataset, declaration } = request
	// also for a dataset without a login: a path that it declares as sent without one is not the path of a
	// link to a shared path
	if (claim.path == 'shared' && skipsLogin(declaration, request.claim)) throw cannotRead()
	if (!isSameDeclarationAndFolder(getDsDeclaration(dataset.ds, onDisk), declaration)) throw cannotRead()
}

// the path on disk of a request without a dataset, see checkPathOnDisk()
function checkClaimedPathAloneOnDisk(
	file: string,
	onDisk: string,
	request: Extract<PathRequest, { of: 'claimedPath' }>,
	login: TpFileLogin,
	genomes: any
) {
	const claim = getLinkClaim(file, onDisk, serverconfig)
	switch (claim.onDisk) {
		case 'refused':
			throw cannotRead()
		case 'same': {
			const { ds } = request.dataset
			if (!isSameDeclarationAndFolder(getDsDeclaration(ds, onDisk), getDsDeclaration(ds, file))) throw cannotRead()
			return
		}
		case 'unclaimed':
			if (isRefusedUnclaimedPath(onDisk, login, genomes)) throw cannotRead()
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
