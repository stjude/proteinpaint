import fs from 'fs'
import path from 'path'
import type { MassSessionFileRequest, MassSessionFileResponse, RouteApi, RoutePayload } from '#types'
import * as utils from '#src/utils.js'
import serverconfig from '#src/serverconfig.js'
import { authApi } from '#src/auth.js'

/*
The route of a mass session file: a mass app state that is kept as a JSON file anywhere under tpmasterdir,
such as for a figure of a paper. It is opened with the mass-session-file URL parameter, or the massSessionFile
argument of runproteinpaint().

The response is the parsed state, and only of a file that holds a mass app state for this server, see getSession().
Any other file gets the same error as a file that does not exist.

A session of a dataset that has a credential for all routes, for the embedder of the request, is only sent to a
request that is logged in to that dataset, same as the data of the dataset. The request cannot name the dataset
before it has the session, so that the dataset is from the file, and a request that is not logged in gets the
dataset to log in to, see getLoginResponse().
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_massSessionFile
	get init() {
		return serverconfig.features.disableFeature_massSessionFile ? null : init
	},
	request: { typeId: 'MassSessionFileRequest' },
	response: { typeId: 'MassSessionFileResponse' }
}

export const api: RouteApi = {
	endpoint: 'massSessionFile',
	methods: {
		get: payload
	}
}

const invalidFile = 'invalid session file'

type Session = {
	/** the mass app state */
	state: any
	/** the dataset of state.vocab.dslabel, not set for a state with its own vocab.terms[] */
	ds?: any
}

function init({ genomes }) {
	return getHandler(genomes)
}

/*
	genomes: the genomes of this server, with their datasets
	auth: defaults to the shared authApi, and is injectable so that unit tests can use a protected auth api
*/
export function getHandler(genomes, auth?) {
	return async function (req, res) {
		try {
			const q: MassSessionFileRequest = req.query
			const file = getFilePath(q.file)
			let session
			try {
				session = getSession(await readFile(file), genomes)
			} catch (e: any) {
				// the reason is only logged, q.file has no whitespace or control character after getFilePath()
				console.log(`massSessionFile: ${q.file}: ${e.message || e}`)
				throw invalidFile
			}
			if (!isLoggedIn(req, session, auth || authApi)) {
				res.status(401)
				res.send(getLoginResponse(session.state))
				return
			}
			res.send({ state: session.state } satisfies MassSessionFileResponse)
		} catch (e: any) {
			res.send({ error: e.message || e } satisfies MassSessionFileResponse)
		}
	}
}

// file: the requested path, relative to tpmasterdir; it must match serverconfig.whiteListPaths, when that is set
function getFilePath(file) {
	if (utils.illegalpath(file, true)) throw 'illegal file path'
	return path.join(serverconfig.tpmasterdir, file)
}

async function readFile(file: string) {
	const stat = await fs.promises.stat(file)
	if (!stat.isFile()) throw 'not a file'
	// the maximum size of a session file, in bytes
	const maxBytes = serverconfig.features.massSessionFileMaxBytes ?? 1e7
	if (stat.size > maxBytes) throw `file size ${stat.size} is over ${maxBytes} bytes`
	return await fs.promises.readFile(file, 'utf8')
}

/*
	text: the content of a file
	genomes: the genomes of this server, with their datasets

	returns the mass app state in text, with its dataset if it has one, and throws if text is not such a state:
	a JSON object with a vocab{} that either names a genome and dataset of this server, or has its own terms[],
	same as what the mass store requires
*/
export function getSession(text: string, genomes): Session {
	let state
	try {
		state = JSON.parse(text)
	} catch {
		throw 'not JSON'
	}
	const vocab = state?.vocab
	if (!vocab || typeof vocab != 'object') throw 'no vocab{}'
	if (!vocab.dslabel) {
		if (!Array.isArray(vocab.terms)) throw 'vocab{} has no dslabel or terms[]'
		return { state }
	}
	if (typeof vocab.genome != 'string' || !Object.hasOwn(genomes, vocab.genome)) throw 'vocab.genome is not a genome'
	const datasets = genomes[vocab.genome].datasets || {}
	if (typeof vocab.dslabel != 'string' || !Object.hasOwn(datasets, vocab.dslabel))
		throw 'vocab.dslabel is not a dataset'
	return { state, ds: datasets[vocab.dslabel] }
}

/*
	returns true if the request may get the session: its dataset has no credential that applies to this route and
	the embedder of the request, or the request has a session for that credential. The dataset is the one of the
	session file, and not a dslabel of the request, which is only for the client to add its login to the request
*/
function isLoggedIn(req, session: Session, auth): boolean {
	if (!session.ds) return true
	const q = req.query
	const embedder = typeof q.embedder == 'string' && q.embedder ? q.embedder : req.get?.('host')?.split(':')[0]
	const dsReq = Object.create(req, { query: { value: { ...q, dslabel: session.state.vocab.dslabel, embedder } } })
	try {
		return auth.isUserLoggedIn(dsReq, session.ds) === true
	} catch (e: any) {
		// such as a token that cannot be verified
		console.log(`massSessionFile: ${e.message || e}`)
		return false
	}
}

/*
	the response to a request that is not logged in to the dataset of a session: the dataset to log in to, and the
	embedder that the session was saved from, where a user of that embedder is logged in
*/
function getLoginResponse(state): MassSessionFileResponse {
	const { origin, href } = state.embedder || {}
	const embedder = typeof origin == 'string' && typeof href == 'string' ? { origin, href } : undefined
	return { error: 'requires login', dslabel: state.vocab.dslabel, embedder }
}
