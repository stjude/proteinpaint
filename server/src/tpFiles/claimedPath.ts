import type { DsShare } from '#types'
import { foldSpelling } from './listEntries.js'
import { toListEntry } from './pathList.ts'
import { isSameOrUnder } from './pathDataset.ts'
import { dsEntries } from './unloadedDatasets.ts'
import { getEntryClaims } from './claims.ts'

/*
A path under serverconfig.tpmasterdir that is in a data folder of the claims of a dataset, see claims.ts, for
a request that names a dataset, for a request that names none, and for the path on disk of a link, see
checkTpPath() in fileRequest.ts.

The claims of every dataset entry of serverconfig are read, also of one that is not loaded. Only the folders
of claims count here: a data folder that a dataset has without claims is not looked at, and a path that is
in no folder of claims is answered without this file.

For a path in such a folder, the dataset of the request is one of
- the dataset whose claims have the folder: the path is its own
- a dataset that the claims of that dataset share the path with, see DsShare in shared/types/src/dataset.ts:
    - path: the path of the request is this file, or is under this folder, as written
    - with: '*' for every dataset that a request names; the name of a dataset of the same genome as the
      dataset that shares; or genome/name, for a dataset of any genome. checkTpPath() passes no
      request when the name of a genome or of a dataset entry has a slash, see getDsEntryErrors() in claims.ts
    - onlyIfProtected: only with a dataset that has a credential
- any other dataset: the path is not a path of that dataset

A path that is in folders of the claims of more than one dataset is a path of no dataset. So is a path that
is in a folder of claims only without regard to letter case or to the Unicode compatibility form, see
foldSpelling(). Entries of serverconfig with the same genome and name are one dataset.

For a request that names no dataset, see getPathAloneClaim(): the one dataset whose claims have the folder
decides whether the path is sent, and not every dataset that declares the path. A share is not read for
such a request, also not one with '*'.

getPathClaims() is a function of a path alone: it knows no request, and reads no file under tpmasterdir.
*/

/** The datasets whose claims have a path in a data folder: claimedBy says which of these objects it is */
export type PathClaims =
	| { claimedBy: 'none' }
	| { claimedBy: 'one'; dataset: ClaimingDataset }
	| { claimedBy: 'several' }

/** A dataset whose claims have a path in a data folder. spelling is 'folded' when the path is in such a
 * folder only in the spelling of foldSpelling(). shares and requiresAuthCred are those of its claims. */
export type ClaimingDataset = {
	genome: string
	dslabel: string
	spelling: 'asWritten' | 'folded'
	shares: DsShare[]
	requiresAuthCred: boolean
}

/** What the claims say of a path, for the dataset of a request: path says which of these objects it is */
export type RequestClaim =
	/** in no data folder of claims */
	| { path: 'unclaimed' }
	/** in a data folder of the claims of the dataset of the request */
	| { path: 'own' }
	/** in a data folder of the claims of another dataset, which shares it with the dataset of the request */
	| { path: 'shared'; by: { genome: string; dslabel: string } }
	/** not a path of the dataset of the request */
	| { path: 'refused' }

/** What the claims say of a path, for a request that names no dataset: path says which of these objects
 * it is */
export type PathAloneClaim =
	/** in no data folder of claims */
	| { path: 'unclaimed' }
	/** in a data folder of the claims of one dataset, as written: the dataset that decides for the path */
	| { path: 'claimed'; by: { genome: string; dslabel: string; requiresAuthCred: boolean } }
	/** in data folders of the claims of more than one dataset, or in one only in another spelling: a path of
	 * no dataset */
	| { path: 'refused' }

/** What the claims say of the path on disk of a link, for a request without a dataset: onDisk says which
 * of these objects it is */
export type LinkClaim =
	/** in no data folder of claims */
	| { onDisk: 'unclaimed' }
	/** in a data folder of the claims of the one dataset whose claims also have the path of the request */
	| { onDisk: 'same' }
	/** in a data folder of claims, and not a path of the dataset of the path of the request */
	| { onDisk: 'refused' }

/**
 What the claims say of a path for the dataset that a request names, or that a saved session names.

 file: a path relative to tpmasterdir
 serverconfig: with genomes[].datasets[], whose claims were read by readDsClaims()
 dataset: the genome and the name of the dataset of the request
 hasCredential: () => true when the dataset of the request has a credential, for a share with onlyIfProtected
*/
export function getRequestClaim(
	file: unknown,
	dataset: { genome: string; dslabel: string },
	hasCredential: () => boolean,
	serverconfig: any
): RequestClaim {
	return toRequestClaim(getPathClaims(file, serverconfig), file, dataset, hasCredential)
}

/**
 As getRequestClaim(), with the claims of the path as getPathClaims() gives them: for a path that is looked
 up for more than one dataset, so that the claims are read once.
*/
export function toRequestClaim(
	claims: PathClaims,
	file: unknown,
	dataset: { genome: string; dslabel: string },
	hasCredential: () => boolean
): RequestClaim {
	if (claims.claimedBy == 'none') return { path: 'unclaimed' }
	if (claims.claimedBy == 'several' || claims.dataset.spelling == 'folded') return { path: 'refused' }
	const { genome, dslabel, shares } = claims.dataset
	if (genome == dataset.genome && dslabel == dataset.dslabel) return { path: 'own' }
	const path = toListEntry(file) as string
	for (const share of shares) {
		if (!isSameOrUnder(path, share.path) || !isNamedBy(share, genome, dataset)) continue
		if (share.onlyIfProtected && hasCredential() !== true) continue
		return { path: 'shared', by: { genome, dslabel } }
	}
	return { path: 'refused' }
}

/**
 What the claims say of a path for a request that names no dataset. A path in a data folder of the claims
 of one dataset is a path of that dataset, loaded or not, which then decides for it, see checkTpPath().

 The arguments are those of getRequestClaim().
*/
export function getPathAloneClaim(file: unknown, serverconfig: any): PathAloneClaim {
	const claims = getPathClaims(file, serverconfig)
	if (claims.claimedBy == 'none') return { path: 'unclaimed' }
	if (claims.claimedBy == 'several' || claims.dataset.spelling == 'folded') return { path: 'refused' }
	const { genome, dslabel, requiresAuthCred } = claims.dataset
	return { path: 'claimed', by: { genome, dslabel, requiresAuthCred } }
}

/**
 What the claims say of the path on disk of a link, for a request that names no dataset: a path on disk in a
 data folder of claims is the file of a link only from a path that is in a data folder of the same dataset,
 as written.

 file: the path of the request
 onDisk: that path as it is on disk, with links resolved
 serverconfig: as for getRequestClaim()
*/
export function getLinkClaim(file: unknown, onDisk: unknown, serverconfig: any): LinkClaim {
	const target = getPathClaims(onDisk, serverconfig)
	if (target.claimedBy == 'none') return { onDisk: 'unclaimed' }
	if (target.claimedBy == 'several' || target.dataset.spelling == 'folded') return { onDisk: 'refused' }
	const source = getPathClaims(file, serverconfig)
	if (source.claimedBy != 'one' || source.dataset.spelling == 'folded') return { onDisk: 'refused' }
	const same = source.dataset.genome == target.dataset.genome && source.dataset.dslabel == target.dataset.dslabel
	return { onDisk: same ? 'same' : 'refused' }
}

/**
 The datasets whose claims have a path in a data folder.

 file: it is compared as toListEntry() gives it, as a data folder is
 The arguments are those of getRequestClaim().
*/
export function getPathClaims(file: unknown, serverconfig: any): PathClaims {
	const path = toListEntry(file)
	if (!path) return { claimedBy: 'none' }
	const folded = foldSpelling(path)
	const found: ClaimingDataset[] = []
	for (const { genome, entry } of dsEntries(serverconfig)) {
		const claims = getEntryClaims(entry)
		if (claims.claims != 'stated') continue
		if (!claims.dataDirs.some(dir => isSameOrUnder(folded, foldSpelling(dir)))) continue
		const spelling = claims.dataDirs.some(dir => isSameOrUnder(path, dir)) ? 'asWritten' : 'folded'
		const same = found.find(f => f.genome == genome && f.dslabel == entry.name)
		if (!same) {
			found.push({ genome, dslabel: entry.name, spelling, shares: [...claims.shares], requiresAuthCred: false })
			continue
		}
		if (spelling == 'asWritten') same.spelling = spelling
		same.shares.push(...claims.shares)
	}
	if (!found.length) return { claimedBy: 'none' }
	if (found.length > 1) return { claimedBy: 'several' }
	const dataset = found[0]
	dataset.requiresAuthCred = claimsRequireCredential(dataset, serverconfig)
	return { claimedBy: 'one', dataset }
}

/**
 True when the claims of a dataset say that it requires a credential, in any entry of serverconfig with its
 genome and name: also in an entry whose data folders do not have the path of a request.

 dataset: the genome and the name of the dataset
 serverconfig: as for getRequestClaim()
*/
export function claimsRequireCredential(dataset: { genome: string; dslabel: string }, serverconfig: any): boolean {
	for (const { genome, entry } of dsEntries(serverconfig)) {
		if (genome != dataset.genome || entry.name != dataset.dslabel) continue
		const claims = getEntryClaims(entry)
		if (claims.claims == 'stated' && claims.requiresAuthCred) return true
	}
	return false
}

// a name is of a dataset of the genome of the dataset that shares; genome/name is of a dataset of any genome
function isNamedBy(share: DsShare, genome: string, dataset: { genome: string; dslabel: string }): boolean {
	if (share.with === '*') return true
	if (!Array.isArray(share.with)) return false
	if (share.with.includes(`${dataset.genome}/${dataset.dslabel}`)) return true
	return dataset.genome == genome && share.with.includes(dataset.dslabel)
}
