import type {
	TpFileRequest,
	TpFileByName,
	TpFileByDsPath,
	TpFileFormat,
	TpFileResponse,
	TpFileContent,
	TpFileJson,
	TpFileText,
	TpFileImage
} from '#types'
import { dofetch2, getSavedToken, mayLoginToDataset } from './dofetch.js'

/*
Requests of the termdb/file route: one whole file from the data directory of the server.

- getTpFileJson(), getTpFileText() and getTpFileImage() return the content of a file as JSON, as text or as
  an image: the object of the response with that content, or the object of a response without content
- getTpFile() returns the response of a request as it is

The file of the first three is one of
- { by: 'name', genome, dslabel, kind, name }: a file of a dataset, by the name of its entry in the dataset
- { by: 'dsPath', genome, dslabel, file }: a file of a dataset, by its path
- the path as a string: a file that is in no dataset, or a saved session, whose dataset the server finds.
  The function that is called says how the server sends such a file.

A response for a file that needs the login of a dataset names that dataset. The request is then sent
again with the session of that dataset, after asking for its login when there is no session yet.

None of these functions throws for a response of the server: a response without content has .error, which
the caller checks as for other requests, and kind 'error' or 'loginRequired'.
*/

/** a file of a dataset; or the path alone of a file that is in no dataset, or of a saved session */
export type TpFileQuery = TpFileByName | TpFileByDsPath | string

/** a response without content: kind is 'error', or 'loginRequired' with the dataset to log in to */
export type TpFileFailed = Exclude<TpFileResponse, TpFileContent>

export type TpFileOpts = {
	/** to cancel the request */
	signal?: AbortSignal
}

const route = 'termdb/file'
// the key of the dataset credential that applies to this route
const loginRoute = 'termdb'

/** the JSON of a file: { kind, json }, or a response without content */
export async function getTpFileJson(q: TpFileQuery, opts: TpFileOpts = {}): Promise<TpFileJson | TpFileFailed> {
	const data = await getTpFile(toRequest(q, 'json'), opts)
	return isFailed(data) || 'json' in data ? data : failed('file is not JSON')
}

/** the text of a file: { kind, text }, or a response without content */
export async function getTpFileText(q: TpFileQuery, opts: TpFileOpts = {}): Promise<TpFileText | TpFileFailed> {
	const data = await getTpFile(toRequest(q, 'text'), opts)
	return isFailed(data) || data.kind == 'text' ? data : failed('file is not text')
}

/** an image file as a data URL with its size in pixels: { kind, src, width, height }, or a response without
 * content */
export async function getTpFileImage(q: TpFileQuery, opts: TpFileOpts = {}): Promise<TpFileImage | TpFileFailed> {
	const data = await getTpFile(toRequest(q, 'image'), opts)
	return isFailed(data) || data.kind == 'image' ? data : failed('file is not an image')
}

/** the response of the route for one request: the content, or a response without content */
export async function getTpFile(q: TpFileRequest, opts: TpFileOpts = {}): Promise<TpFileResponse> {
	const tried = new Set<string>()
	const request = (token?: string) => {
		const init: any = { method: 'POST', body: { ...q }, headers: {} }
		if (token) {
			tried.add(token)
			init.headers.authorization = `Bearer ${btoa(token)}`
		}
		if (opts.signal) init.signal = opts.signal
		return dofetch2(route, init)
	}
	try {
		let data = await request()
		if (isLoginRequired(data)) {
			// a request without a dataset is not sent with the session of one
			const saved = getSavedToken(data.dslabel, loginRoute)
			if (saved && q.by == 'path') data = await request(saved)
		}
		if (isLoginRequired(data)) {
			const token = await mayLoginToDataset(data.dslabel, loginRoute)
			if (token && !tried.has(token)) data = await request(token)
		}
		return toResponse(data)
	} catch (e: any) {
		if (e?.name == 'AbortError') throw e
		return failed(String(e?.message || e))
	}
}

// the request of a file: a path alone is requested as the given format
function toRequest(q: TpFileQuery, format: TpFileFormat): TpFileRequest {
	return typeof q == 'string' ? { by: 'path', file: q, format } : q
}

function isFailed(data: TpFileResponse): data is TpFileFailed {
	return data.kind == 'error' || data.kind == 'loginRequired'
}

function isLoginRequired(data: any): data is Extract<TpFileResponse, { kind: 'loginRequired' }> {
	return data?.kind == 'loginRequired' && typeof data.dslabel == 'string' && !!data.dslabel
}

// what the server sent as a response of the route, or an error for anything else
function toResponse(data: any): TpFileResponse {
	if (!data || typeof data != 'object') return failed('invalid response')
	if (isLoginRequired(data) && typeof data.error == 'string') return data
	if (data.error || data.kind == 'error' || data.kind == 'loginRequired') {
		return failed(typeof data.error == 'string' && data.error ? data.error : 'cannot read file')
	}
	const hasContent = 'json' in data || typeof data.text == 'string' || typeof data.src == 'string'
	return typeof data.kind == 'string' && hasContent ? data : failed('invalid response')
}

function failed(error: string): TpFileFailed {
	return { kind: 'error', error }
}
