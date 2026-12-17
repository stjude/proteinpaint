import { getTpFileLogin } from '../auth/tpFile.ts'
import { checkTpPath, resolveTrackFile, toTpFileError, toTpFileErrorBody } from './fileRequest.ts'

/*
A track route: a route that reads a part of a file under serverconfig.tpmasterdir, by a path of the request,
such as the bigwig track. The file of such a request is either a file of a dataset, such as a track file of
a sample, or a file of no dataset, such as a custom track.

A track route
- lists the protectedRoutes.tpFile middleware, which gives the request the login check of a dataset
- makes its handler with checkedTrackRoute(), with a function that returns the values of the request that
  are such paths. This function is in the file of the route, so that the file says which values are checked.

A request that names a dataset, with genome and dslabel, is for files of that dataset: each path is checked
with checkTpPath() as a track file, before the handler of the route is called. A request without a dataset
has only the checks of its handler.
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
	return async function trackRoute(req, res, next) {
		try {
			await checkTrackRequest(req, genomes, tpPathsOf)
		} catch (e: any) {
			const failure = toTpFileError(e)
			if (failure.status == 500 && e?.stack) console.log(e.stack)
			res.status(failure.status).send(toTpFileErrorBody(failure))
			return
		}
		return handler(req, res, next)
	}
}

/**
 The checks of a request of a track route that names a dataset: each path of the request is a track file of
 that dataset, see checkTpPath(). Nothing is checked for a request without a dataset, or without a path.

 req: with query, and with the login check of the tpFile middleware
 Throws a TpFileFailure.
*/
export async function checkTrackRequest(req: any, genomes: any, tpPathsOf: TpPathsOf): Promise<void> {
	const q = req.query
	if (!q || typeof q != 'object' || !q.dslabel) return
	const files = tpPathsOf(q).filter(file => file !== undefined && file !== null && file !== '')
	for (const file of files) {
		const resolved = resolveTrackFile(file, q.genome, q.dslabel, genomes)
		await checkTpPath({ use: 'track', resolved }, genomes, getTpFileLogin(req))
	}
}
