import { dofetch3 } from './dofetch'

export type SessionFile = {
	/** the mass app state in the file */
	state?: any
	/** instead of state: the embedder that the session was saved from, and whose login is required to read the file */
	embedder?: { origin: string; href: string }
}

/*
	file: the path of a mass session file on the server, as given by the mass-session-file URL parameter
	ignoreEmbedder: if true, {embedder} is not returned
	fetch: defaults to dofetch3, and is injectable so that unit tests can use the responses of a server with credentials

	returns {state}, the mass app state in the file.

	For a session of a dataset that requires a login for all of its routes, the server first responds with the
	dataset to log in to. The request is then repeated with that dataset, so that dofetch logs in to it and adds
	the login to the request, as for any other request for the dataset.

	If the login is required and the session was saved from an embedder at another origin, {embedder} is
	returned instead: the user is logged in at that embedder, which can read the file, see parentCorsMessage()
*/
export async function getSessionFile(file: string, ignoreEmbedder = false, fetch = dofetch3): Promise<SessionFile> {
	const d = await fetch('/massSessionFile', { body: { file } })
	if (!d?.dslabel || d.state) return { state: getState(d) }
	if (!ignoreEmbedder && d.embedder?.origin && d.embedder.origin != window.location.origin)
		return { embedder: d.embedder }
	return { state: getState(await fetch('/massSessionFile', { body: { file, dslabel: d.dslabel } })) }
}

function getState(d) {
	if (!d || typeof d != 'object') throw 'data not object'
	if (d.error) throw d.error
	if (!d.state) throw 'data.state missing'
	return d.state
}
