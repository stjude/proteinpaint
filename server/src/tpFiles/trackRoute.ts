import { getTpFileLogin } from '../auth/tpFile.ts'
import {
	checkTpPath,
	resolveTrackFile,
	resolveTrackFileByPath,
	toTpFileError,
	toTpFileErrorBody,
	type ResolvedTrackFile
} from './fileRequest.ts'

/*
A track route: a route that reads a part of a file under serverconfig.tpmasterdir, by a path of the request,
such as the bigwig track. The file of such a request is either a file of a dataset, such as a track file of
a sample, or a file of no dataset, such as a custom track or a track of a genome.

A track route
- lists the protectedRoutes.tpFile middleware, which gives the request the login check of a dataset
- makes its handler with checkedTrackRoute(), with a function that returns the values of the request that
  are such paths. This function is in the file of the route, so that the file says which values are checked.

Each path is checked with checkTpPath() as a track file, before the handler of the route is called:
- a request that names a dataset, with genome and dslabel, is for files of that dataset
- a request without a dataset is for files of no dataset

A route that takes such a path only for a file of no dataset, such as a route of a dataset that also has a
branch for a custom file, makes its handler with checkedPathRoute(): the function of the route returns the
paths of that branch, which are checked as files of no dataset, whatever the request names.
*/

/** the values of a request that are paths of files under tpmasterdir; a value that is not set is skipped */
export type TpPathsOf = (q: any) => unknown[]

type Handler = (req: any, res: any, next?: any) => unknown

/**
 Returns the handler of a track route: the checks of checkTrackRequest(), and then the handler that is given.

 genomes: the genomes of the server, with their datasets
 tpPathsOf: see TpPathsOf
 handler: the handler of the route, which reads the files

 A request that does not pass is answered with the status and the body of the termdb/file route for a
 failure: { kind: 'error', error }, or with status 401 { kind: 'loginRequired', error, dslabel }.
*/
export function checkedTrackRoute(genomes: any, tpPathsOf: TpPathsOf, handler: Handler): Handler {
	return checkedRoute(req => checkTrackRequest(req, genomes, tpPathsOf), handler)
}

/**
 Returns the handler of a route whose paths are files of no dataset: the checks of checkPathRequest(), and
 then the handler that is given. The arguments and the answer for a request that does not pass are those of
 checkedTrackRoute().
*/
export function checkedPathRoute(genomes: any, tpPathsOf: TpPathsOf, handler: Handler): Handler {
	return checkedRoute(req => checkPathRequest(req, genomes, tpPathsOf), handler)
}

/**
 The checks of a request of a track route, see checkTpPath(): with a dataset, each path of the request is a
 track file of that dataset; without one, each path is a file that no dataset declares. Nothing is checked
 for a request without a path.

 req: with query, and with the login check of the tpFile middleware
 Throws a TpFileFailure.
*/
export async function checkTrackRequest(req: any, genomes: any, tpPathsOf: TpPathsOf): Promise<void> {
	const q = req.query
	if (!q || typeof q != 'object') return
	if (!q.dslabel) return await checkPathRequest(req, genomes, tpPathsOf)
	await checkPaths(req, genomes, tpPathsOf, file => resolveTrackFile(file, q.genome, q.dslabel, genomes))
}

/**
 The checks of a request for files of no dataset, see checkTpPath(): each path of the request is a file
 that no dataset declares, also for a request that names a dataset. Nothing is checked for a request
 without a path.

 req: with query, and with the login check of the tpFile middleware
 Throws a TpFileFailure.
*/
export async function checkPathRequest(req: any, genomes: any, tpPathsOf: TpPathsOf): Promise<void> {
	await checkPaths(req, genomes, tpPathsOf, resolveTrackFileByPath)
}

/**
 The checks of one path of a request, as a file of no dataset, see checkPathRequest(): for a path that the
 handler of a route reads only when the file is available, so that the path is not one of tpPathsOf().

 req: with the login check of the tpFile middleware
 Throws a TpFileFailure.
*/
export async function checkRequestPath(req: any, genomes: any, file: unknown): Promise<void> {
	await checkTpPath({ use: 'track', resolved: resolveTrackFileByPath(file) }, genomes, getTpFileLogin(req))
}

// the handler that answers a request that does not pass check(), and otherwise calls the handler of the route
function checkedRoute(check: (req: any) => Promise<void>, handler: Handler): Handler {
	return async function trackRoute(req, res, next) {
		try {
			await check(req)
		} catch (e: any) {
			const failure = toTpFileError(e)
			if (failure.status == 500 && e?.stack) console.log(e.stack)
			res.status(failure.status).send(toTpFileErrorBody(failure))
			return
		}
		return handler(req, res, next)
	}
}

// checks each path of a request as a track file; resolve() gives the dataset of a path, if any
async function checkPaths(
	req: any,
	genomes: any,
	tpPathsOf: TpPathsOf,
	resolve: (file: unknown) => ResolvedTrackFile
): Promise<void> {
	const q = req.query
	if (!q || typeof q != 'object') return
	const files = tpPathsOf(q).filter(file => file !== undefined && file !== null && file !== '')
	for (const file of files) {
		await checkTpPath({ use: 'track', resolved: resolve(file) }, genomes, getTpFileLogin(req))
	}
}
