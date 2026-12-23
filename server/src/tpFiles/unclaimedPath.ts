import path from 'path'
import type { TpFileKind, TpFileFormat } from '#types'
import serverconfig from '../serverconfig.js'
import { listsAllPaths } from './listEntries.js'
import { checkListEntries } from './listedPath.js'
import { getGeneratedPaths, getListSource, isSameOrUnderEntry } from './pathList.ts'
import { formatOfKind } from './kinds.ts'
import {
	getDsDeclaration,
	getDeclaringDatasets,
	getDatasetsOfPath,
	type TpFileDataset,
	type DsDeclaration
} from './registry.ts'
import { isInFolderNamedAsDataset } from './unloadedDatasets.ts'
import { isLoadedDataset, isOpenDataset } from './loadedDataset.ts'
import type { TpFileLogin } from './fileRequest.ts'

/*
A path under serverconfig.tpmasterdir that is in no data folder of the claims of a dataset, see
claimedPath.ts, for checkTpPath() in fileRequest.ts: it is a file of no dataset, whether or not the request
names a dataset. The path passed illegalpath() before, so the path list has it.

Such a path is sent, or read as a track file, without a login, when one of these holds
- the path list of the host is not checked, see allPathsEntry in listEntries.js
- an entry of serverconfig.whiteListPaths[] allows it
- an entry of the generated path list that is of a genome has it, see pathList.ts
- a dataset that is loaded, and whose files are sent without a login, see isOpenDataset(), declares it for
  the use of the request: for the termdb/file route as a file that the route sends, for a track route as a
  track file
A request by the name of a plot is of a dataset: only the last one holds for it, for the dataset of the
request, with the kind of the request.

It is not sent, whatever the request and the path list, see isRefusedUnclaimedPath():
- under a folder that has the name of a dataset whose files are not known and that has no claims
- when a dataset whose files are not sent without a login declares it, or a path above it, in any way

The same two hold for the path on disk of a link that is in no data folder of claims, also of a link from
a path that is in one.

The kind as which the termdb/file route sends such a file: the one kind as which the loaded datasets
without a login declare it, when there is one; otherwise the format that the request states. A request with
a dataset states no format, and is not answered for a file that no such dataset declares.
*/

/** What is asked of a path in no data folder of claims: for says which of these objects it is */
export type UnclaimedRequest =
	/** from the termdb/file route, by the name of a plot of a dataset, as the kind that the request names */
	| { for: 'plot'; dataset: TpFileDataset; kind: TpFileKind }
	/** from the termdb/file route, by a path with a dataset */
	| { for: 'dsFile' }
	/** from the termdb/file route, by a path alone, with the format that the request states */
	| { for: 'file'; format: TpFileFormat }
	/** as a track file, with or without a dataset */
	| { for: 'track' }

/** The answer for a path in no data folder of claims: answer says which of these objects it is */
export type UnclaimedAnswer =
	| { answer: 'refused' }
	/** sent by the termdb/file route, as this kind */
	| { answer: 'file'; kind: TpFileKind }
	/** read as a track file */
	| { answer: 'track' }

// the datasets that are loaded, have no login, and declare a path, each with how it declares the path
type OpenDeclaration = { dataset: TpFileDataset; declaration: DsDeclaration }

// only a file with one of these extensions is sent as an image, and it is sent only as an image
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg'])

const refused: UnclaimedAnswer = Object.freeze({ answer: 'refused' })

/**
 The answer for a path in no data folder of claims, as the request has it. The path on disk of a link is
 checked by the caller, see isRefusedUnclaimedPath().

 file: a path relative to tpmasterdir that passed illegalpath()
 login: of this request, from the tpFile middleware
 genomes: the genomes of the server, with their datasets
*/
export function checkUnclaimedPath(
	file: string,
	request: UnclaimedRequest,
	login: TpFileLogin,
	genomes: any
): UnclaimedAnswer {
	if (isRefusedUnclaimedPath(file, login, genomes)) return refused
	const open = getOpenDeclarations(file, login, genomes)
	switch (request.for) {
		case 'plot':
			return answerPlot(request, open)
		case 'dsFile':
			return answerDsFile(open)
		case 'file':
			return answerFile(file, request.format, open, genomes)
		case 'track':
			return answerTrack(file, open, genomes)
	}
}

/**
 True for a path in no data folder of claims that is not sent for any request: one under a folder that has
 the name of a dataset whose files are not known, see isInFolderNamedAsDataset(), and one that a dataset
 which is not open declares, see isDeclaredByClosedDataset(). For the path of a request, and for the path on
 disk of a link.
*/
export function isRefusedUnclaimedPath(file: string, login: TpFileLogin, genomes: any): boolean {
	return isInFolderNamedAsDataset(file, serverconfig, genomes) || isDeclaredByClosedDataset(file, login)
}

/**
 True when a registered dataset whose files are not sent without a login, see isOpenDataset(), declares the
 path or a path above it, in any way, see getDatasetsOfPath().

 Also for a dataset that did not load: it stays registered with the paths of its keys, see registry.ts.
 These are read only here, as a reason to refuse, and never as a reason to send: the datasets whose
 declarations may send a path are the loaded ones.
*/
export function isDeclaredByClosedDataset(file: string, login: TpFileLogin): boolean {
	return getDatasetsOfPath(file).some(d => !isOpenDataset(d, login))
}

// a plot by its name: of the dataset of the request, which is loaded and has no login, as the kind of the request
function answerPlot(request: Extract<UnclaimedRequest, { for: 'plot' }>, open: OpenDeclaration[]): UnclaimedAnswer {
	const own = open.find(o => o.dataset.ds === request.dataset.ds)
	if (own?.declaration.as != 'download' || own.declaration.kind !== request.kind) return refused
	return { answer: 'file', kind: request.kind }
}

// a path with a dataset: the request states no format, so the file has the kind of a declaration
function answerDsFile(open: OpenDeclaration[]): UnclaimedAnswer {
	const kinds = sentKinds(open)
	return kinds.length == 1 ? { answer: 'file', kind: kinds[0] } : refused
}

// a path alone: as the one kind of the declarations, which has the format of the request; without a
// declaration, as the format of the request
function answerFile(file: string, format: TpFileFormat, open: OpenDeclaration[], genomes: any): UnclaimedAnswer {
	const kinds = sentKinds(open)
	if (kinds.length > 1) return refused
	if (kinds.length == 1) return formatOfKind(kinds[0]) == format ? { answer: 'file', kind: kinds[0] } : refused
	if (!isListedWithoutDataset(file, genomes)) return refused
	// a file with the extension of an image is sent only as an image, and no other file is
	const isImageName = imageExtensions.has(path.posix.extname(file).toLowerCase())
	return isImageName == (format == 'image') ? { answer: 'file', kind: format } : refused
}

function answerTrack(file: string, open: OpenDeclaration[], genomes: any): UnclaimedAnswer {
	if (open.some(o => o.declaration.as == 'track')) return { answer: 'track' }
	return isListedWithoutDataset(file, genomes) ? { answer: 'track' } : refused
}

// the kinds as which the datasets declare the path as a file that the termdb/file route sends
function sentKinds(open: OpenDeclaration[]): TpFileKind[] {
	const kinds = new Set<TpFileKind>()
	for (const { declaration } of open) {
		if (declaration.as == 'download') kinds.add(declaration.kind)
	}
	return [...kinds]
}

// the datasets that declare the path as written, are loaded, and send their files without a login
function getOpenDeclarations(file: string, login: TpFileLogin, genomes: any): OpenDeclaration[] {
	return getDeclaringDatasets(file)
		.filter(d => isLoadedDataset(genomes, d) && isOpenDataset(d, login))
		.map(dataset => ({ dataset, declaration: getDsDeclaration(dataset.ds, file) }))
}

// true for a path that the path list has without a key of a dataset: the list is not checked, an entry of
// serverconfig.whiteListPaths[] allows the path, or an entry of a genome has it
function isListedWithoutDataset(file: string, genomes: any): boolean {
	if (listsAllPaths) return true
	if (checkListEntries(file) === true) return true
	for (const genome of Object.values<any>(genomes || {})) {
		if (!genome || typeof genome != 'object') continue
		if (getGeneratedPaths(getListSource(genome)).some(entry => isSameOrUnderEntry(file, entry))) return true
	}
	return false
}
