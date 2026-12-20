import { getTpFileLogin, getDsProtected } from '../auth/tpFile.ts'
import {
	checkTpPath,
	checkDsRequestLogin,
	resolveDsRequest,
	resolveTrackFile,
	toTpFileError,
	toTpFileErrorBody
} from './fileRequest.ts'
import type { TpFileDataset } from './registry.ts'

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
- a request without a dataset is for a custom track, see checkCustomTrackRequest()

A route that takes such a path only for a custom track, such as a route of a dataset that also has a branch
for a custom file, makes its handler with checkedPathRoute(): the function of the route returns the paths of
that branch, which are checked as those of a request without a dataset, whatever the request names.

A track route whose tracks of a dataset are requested by a name, and not by a path, such as the LD track,
makes its handler with namedTrackRoute() instead. The dataset does not give the path of such a file to the
client, and the route reads it only for a request that names the dataset, from an embedder that the dataset
allows. Such a request has the login of the dataset, unless the dataset has its own rule for the data, such
as queries.ld.checkDataAccess(), which the handler of the route then asks.
*/

/** the values of a request that are paths of files under tpmasterdir; a value that is not set is skipped */
export type TpPathsOf = (q: any) => unknown[]

type Handler = (req: any, res: any, next?: any) => unknown

/** the handler of a request for a track of a dataset, with the dataset that passed the checks */
type DsTrackHandler = (req: any, res: any, dataset: TpFileDataset) => unknown

/** true when the dataset has its own rule for whether a request may read its tracks of the route, which
 * dsTrack() asks */
type DsDecides = (dataset: TpFileDataset) => boolean

/**
 Returns the handler of a track route: the checks of checkTrackRequest(), and then the handler that is given.

 genomes: the genomes of the server, with their datasets
 tpPathsOf: see TpPathsOf
 handler: the handler of the route, which reads the files

 A request that does not pass is answered with the status and the body of the termdb/file route for a
 failure: { kind: 'error', error }, or with status 401 { kind: 'loginRequired', error, dslabel }.
*/
export function checkedTrackRoute(genomes: any, tpPathsOf: TpPathsOf, handler: Handler): Handler {
	return async function trackRoute(req, res, next) {
		try {
			await checkTrackRequest(req, genomes, tpPathsOf)
		} catch (e: any) {
			return sendFailure(res, e)
		}
		return handler(req, res, next)
	}
}

/**
 Returns the handler of a route whose paths are those of a custom track: the checks of
 checkCustomTrackRequest(), and then the handler that is given. The arguments and the answer for a request
 that does not pass are those of checkedTrackRoute().
*/
export function checkedPathRoute(genomes: any, tpPathsOf: TpPathsOf, handler: Handler): Handler {
	return async function pathRoute(req, res, next) {
		try {
			await checkCustomTrackRequest(req, genomes, tpPathsOf)
		} catch (e: any) {
			return sendFailure(res, e)
		}
		return handler(req, res, next)
	}
}

/**
 Returns the handler of a track route whose tracks of a dataset are requested by a name. A request is one of

 - with a dataset, { genome, dslabel, ... }: for a track of that dataset, which is loaded, see
   checkDsRequestLogin(): the dataset allows the embedder of the request, and the request has the login of
   the dataset unless dsDecides() is true for the dataset. Then dsTrack() is called with the dataset: it
   finds the file in the dataset, by the values of the request, and asks the rule of a dataset that has
   one. A path of the request is not used. The q.__protected__ of the request then has the login of the
   request as on a route under termdb, see getDsProtected().
 - without a dataset: for a custom track. Each path of the request is a file that no dataset declares, or
   a track file that only datasets without a login declare, see checkTpPath(). Then customTrack() is called,
   which has its own checks of the request.

 genomes: the genomes of the server, with their datasets
 tpPathsOf: see TpPathsOf, for a request without a dataset
 handlers{}: dsTrack and customTrack, the handlers of the route, which read the files; and dsDecides, see
   DsDecides

 A request that does not pass is answered as by checkedTrackRoute().
*/
export function namedTrackRoute(
	genomes: any,
	tpPathsOf: TpPathsOf,
	handlers: { dsTrack: DsTrackHandler; customTrack: Handler; dsDecides: DsDecides }
): Handler {
	return function trackRoute(req, res, next) {
		const q = req.query
		const namesDataset = !!q && typeof q == 'object' && q.dslabel !== undefined && q.dslabel !== ''
		return namesDataset ? dsTrack(req, res) : customTrack(req, res, next)
	}

	async function dsTrack(req, res) {
		let dataset: TpFileDataset
		try {
			dataset = resolveDsRequest(req.query.genome, req.query.dslabel, genomes)
			checkDsRequestLogin(dataset, getTpFileLogin(req), handlers.dsDecides(dataset) === true)
			// the login of the request for the dataset, which a rule of the dataset reads
			req.query.__protected__ = getDsProtected(req, dataset)
		} catch (e: any) {
			return sendFailure(res, e)
		}
		return handlers.dsTrack(req, res, dataset)
	}

	async function customTrack(req, res, next) {
		try {
			await checkCustomTrackRequest(req, genomes, tpPathsOf)
		} catch (e: any) {
			return sendFailure(res, e)
		}
		return handlers.customTrack(req, res, next)
	}
}

/**
 The checks of a request for a custom track, which is a request without a dataset, or a request of a route
 of checkedPathRoute(): each path of the request is a file that no dataset declares, or a track file that
 only datasets without a login declare, see checkTpPath(). Nothing is checked for a request without a path.

 req: with query, and with the login check of the tpFile middleware
 Throws a TpFileFailure.
*/
export async function checkCustomTrackRequest(req: any, genomes: any, tpPathsOf: TpPathsOf): Promise<void> {
	const q = req.query
	if (!q || typeof q != 'object') return
	const files = tpPathsOf(q).filter(file => file !== undefined && file !== null && file !== '')
	for (const file of files) await checkRequestPath(req, genomes, file)
}

/**
 The checks of one path of a request, as a path of a custom track, see checkCustomTrackRequest(): for a path
 that the handler of a route reads only when the file is available, so that the path is not one of
 tpPathsOf().

 req: with the login check of the tpFile middleware
 Throws a TpFileFailure.
*/
export async function checkRequestPath(req: any, genomes: any, file: unknown): Promise<void> {
	// a value that is not a string is answered as a path that is not legal
	const resolved = { by: 'path' as const, file: file as string }
	await checkTpPath({ use: 'track', resolved }, genomes, getTpFileLogin(req))
}

/**
 The checks of a request of a track route, see checkTpPath(): with a dataset, each path of the request is a
 track file of that dataset; without one, the checks are those of checkCustomTrackRequest(). Nothing is
 checked for a request without a path.

 req: with query, and with the login check of the tpFile middleware
 Throws a TpFileFailure.
*/
export async function checkTrackRequest(req: any, genomes: any, tpPathsOf: TpPathsOf): Promise<void> {
	const q = req.query
	if (!q || typeof q != 'object') return
	if (!q.dslabel) return await checkCustomTrackRequest(req, genomes, tpPathsOf)
	const files = tpPathsOf(q).filter(file => file !== undefined && file !== null && file !== '')
	for (const file of files) {
		const resolved = resolveTrackFile(file, q.genome, q.dslabel, genomes)
		await checkTpPath({ use: 'track', resolved }, genomes, getTpFileLogin(req))
	}
}

// the response for a request that did not pass a check
function sendFailure(res: any, e: any) {
	const failure = toTpFileError(e)
	if (failure.status == 500 && e?.stack) console.log(e.stack)
	res.status(failure.status).send(toTpFileErrorBody(failure))
}
