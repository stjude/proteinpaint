import type { RouteApi, RoutePayload, TpFileResponse } from '#types'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { getTpFileLogin } from '#src/auth/tpFile.ts'
import serverconfig from '#src/serverconfig.js'
import {
	validTpFileRequest,
	resolveTpFileRequest,
	checkTpFileRequest,
	toTpFileError,
	toTpFileErrorBody,
	requestKeys
} from '#src/tpFiles/fileRequest.ts'

/*
termdb/file: sends a whole file of the data directory of the server, as it is.

- a file that a dataset declares for this route, see the "download" keys of src/tpFiles/dsFileKeys.ts: requested by
  the name of its entry or by its path, with the genome and dslabel of the dataset. The login of the dataset
  applies.
- a file that no dataset declares, requested by its path alone: sent without a login when the path list has
  it, see isListedPath() in src/tpFiles/listedPath.js, as the format that the request states
- a saved session in a session folder of a dataset, requested by its path alone, such as from a link: the
  session names its dataset, whose login applies

See src/tpFiles/fileRequest.ts for the request, and for the checks, which are the same for every request.
The protectedRoutes.tpFile middleware gives the request the login check of a dataset, which the checks use.

The route is not set up when serverconfig.features.disableFeature_textfile is true.

A response with content has status 200 and the kind of the file. Every other response has an HTTP error
status and { kind: 'error', error }, or with status 401 { kind: 'loginRequired', error, dslabel }, with the
dataset to log in to.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_textfile
	get init() {
		return serverconfig.features.disableFeature_textfile ? null : init
	},
	request: { typeId: 'TpFileRequest', checker: validTpFileRequest },
	response: { typeId: 'TpFileResponse' },
	// instead of the default request validator, to respond to an invalid request with an HTTP error status
	middleware(req, res, next) {
		try {
			Object.assign(req.query, validTpFileRequest(withUrlStrings(req)))
		} catch (e: any) {
			const error = typeof e == 'string' ? e : 'invalid request'
			res.status(400).send({ kind: 'error', error } satisfies TpFileResponse)
			return
		}
		next()
	}
}

export const api: RouteApi = {
	endpoint: 'termdb/file',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		get: payload,
		post: payload
	}
}

function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		try {
			const resolved = resolveTpFileRequest(validTpFileRequest(req.query), genomes)
			res.send((await checkTpFileRequest(resolved, genomes, getTpFileLogin(req))) satisfies TpFileResponse)
		} catch (e: any) {
			const failure = toTpFileError(typeof e == 'string' ? { kind: 'error', status: 400, error: e } : e)
			if (failure.status == 500 && e?.stack) console.log(e.stack)
			res.status(failure.status).send(toTpFileErrorBody(failure) satisfies TpFileResponse)
		}
	}
}

/*
	The query of a request, where a value of this route that was given in the URL as text such as 2024 or
	true is that text: the server decodes such a URL value to a number, a boolean or null before this route
	sees it, and a name or a path may be written that way. A value of a request body is not changed: the
	value of a key that the body has is the one of the body.
*/
function withUrlStrings(req: any) {
	const query = req.query
	if (!query || typeof query != 'object' || typeof req.originalUrl != 'string') return query
	const i = req.originalUrl.indexOf('?')
	if (i == -1) return query
	let params: URLSearchParams
	try {
		params = new URLSearchParams(req.originalUrl.slice(i + 1))
	} catch (_) {
		return query
	}
	const restored = { ...query }
	for (const key of requestKeys) {
		const value = query[key]
		if (typeof value != 'number' && typeof value != 'boolean' && value !== null) continue
		const given = params.getAll(key)
		// only when the URL has the key once
		if (given.length != 1) continue
		// the value is the one of the URL only when the body does not have the key
		const inBody = req.method != 'GET' && req.body && typeof req.body == 'object' && Object.hasOwn(req.body, key)
		if (!inBody) restored[key] = given[0]
	}
	return restored
}
