import { getTpFileLogin } from '../auth/tpFile.ts'
import { checkDsRequestLogin, resolveDsRequest, toTpFileError, type TpFileFailure } from './fileRequest.ts'
import type { TpFileDataset } from './registry.ts'

/*
A route of a query of a dataset: a route that reads the data of one of ds.queries{} for the dataset that the
request names, without a path of the request, such as the swimmer plot of queries.swimmer. The data is read
only for a request from an embedder that the dataset allows, and that has the login of the dataset, unless
the query has its own rule for the request, checkDataAccess(), which the handler of the route then asks:
see checkDsRequestLogin(), as for a track that is requested by its name, see trackRoute.ts.

Such a route
- lists the protectedRoutes.tpFile middleware, which gives the request the login check of a dataset
- makes its handler with dsQueryRoute(), or asks mayReadDsQuery() for a query that is one part of its answer
*/

/** a query of a dataset, one of ds.queries{}, which may have its own rule for a request */
export type DsQuery = { checkDataAccess?: unknown } | undefined

/** the query of the dataset that a route reads */
type DsQueryOf = (ds: any) => DsQuery

type Handler = (req: any, res: any, next?: any) => unknown

/**
 Returns the handler of a route of a query of a dataset: the checks of checkDsQueryRequest() for the dataset
 that the request names, and then the handler that is given.

 genomes: the genomes of the server, with their datasets
 queryOf: see DsQueryOf
 handler: the handler of the route, which reads the data, and asks the rule of a query that has one

 A request that does not pass is answered with the status of the failure, and its message as text: the
 client does not keep a text as the answer of a request, so that the same request is sent again after a login.
*/
export function dsQueryRoute(genomes: any, queryOf: DsQueryOf, handler: Handler): Handler {
	return function queryRoute(req, res, next) {
		try {
			const dataset = getRequestDataset(req.query, genomes)
			checkDsQueryRequest(req, dataset, queryOf(dataset.ds))
		} catch (e: any) {
			return sendFailure(res, e)
		}
		return handler(req, res, next)
	}
}

/**
 The checks of a request for the data of a query of a dataset, see checkDsRequestLogin(): the dataset allows
 the embedder of the request, and the request has the login of the dataset unless the query has
 checkDataAccess() as a function.

 req: with the login check of the tpFile middleware
 dataset: the loaded dataset of the request
 query: the query of that dataset
 Throws a TpFileFailure.
*/
export function checkDsQueryRequest(req: any, dataset: TpFileDataset, query: DsQuery): void {
	checkDsRequestLogin(dataset, getTpFileLogin(req), typeof query?.checkDataAccess == 'function')
}

/** true for a request that passes checkDsQueryRequest(): for a route that leaves out the data of a query,
 * as one part of its answer, for a request that does not */
export function mayReadDsQuery(req: any, dataset: TpFileDataset, query: DsQuery): boolean {
	try {
		checkDsQueryRequest(req, dataset, query)
		return true
	} catch (e: any) {
		// a failure that is not an answer of the dataset, such as a route without the middleware
		if (toTpFileError(e).status == 500) console.log(e?.stack || e)
		return false
	}
}

// the loaded dataset that a request names; a request that names none is not given to the handler
function getRequestDataset(q: any, genomes: any): TpFileDataset {
	try {
		return resolveDsRequest(q?.genome, q?.dslabel, genomes)
	} catch (_) {
		throw { kind: 'error', status: 404, error: 'invalid genome or dataset name' } satisfies TpFileFailure
	}
}

// the response for a request that did not pass a check
function sendFailure(res: any, e: any) {
	const failure = toTpFileError(e)
	if (failure.status == 500 && e?.stack) console.log(e.stack)
	res.status(failure.status).send(failure.error)
}
