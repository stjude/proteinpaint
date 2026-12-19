import { dofetch3, getDsLoginHeaders } from '#common/dofetch'

/*
The requests of a block track for its files, to a track route such as tkbigwig.

A track that is made from the data of a dataset, such as the track of a sample, names that dataset as
tk.fileDslabel: asDsTracks() sets it where such tracks are made. fetchTrackFile() then requests a file of
the track as a file of that dataset, with the session of the dataset. A track without it, such as a custom
track or a track of the genome, is requested as it is given.

tk.dslabel is not used for this. It is set on a track that queries a dataset by name and has no file of
its own, such as the mds3 track, and the block identifies and compares such tracks by it. Such a track that
is loaded from a track route, as the LD track of a dataset is by its name, sends its request with
fetchDsTrack().

A track may request a file that is not its own, such as the gene models that the bam track draws with a
read, which is a file of the genome: such a request is sent without fetchTrackFile().
*/

type Fetch = (path: string, init?: any) => Promise<any>

// the key of the dataset credential whose session applies to the files of a dataset
const loginRoute = 'termdb'

/**
 Returns a copy of each track object, with the dataset that its files are from.

 tracks: track objects as they are given to a block, made from the data of the dataset
 dslabel: the label of the dataset
*/
export function asDsTracks(tracks: any[], dslabel: string): any[] {
	return tracks.map(tk => ({ ...tk, fileDslabel: dslabel }))
}

/**
 Sends the request of a track for one of its files, and returns the response.

 tk: the track object; for a member of a track, the track that it is a member of
 genome: the name of the genome of the block
 path, init: as for dofetch2(); the body is an object, or a JSON string
 fetch: the function that sends the request, dofetch2() or dofetch3()

 For a track of a dataset, the body gets genome and dslabel, and the request gets the headers of the login of
 the dataset, see getDsLoginHeaders(), which are those of a saved session: the embedder is not asked for a
 token. A header that the request already has is kept. A response that the
 login of the dataset is required has the label of the dataset in its .error, which a track shows as for any
 other response with .error.
*/
export async function fetchTrackFile(tk: any, genome: string, path: string, init: any = {}, fetch: Fetch = dofetch3) {
	const dslabel = tk?.fileDslabel
	if (!dslabel || typeof dslabel != 'string') return fetch(path, init)
	return toTrackResponse(await fetch(path, toDsRequest(init, genome, dslabel)))
}

/**
 Sends the request of a track of a dataset that has no file of its own, and returns the response: the route
 finds the data in the dataset tk.dslabel, by a value of the request such as the name of the track.

 Arguments, and what is added to the request, are as for fetchTrackFile() with a track of a dataset.
*/
export async function fetchDsTrack(tk: any, genome: string, path: string, init: any = {}, fetch: Fetch = dofetch3) {
	if (!tk?.dslabel || typeof tk.dslabel != 'string') throw new Error('the track is not of a dataset')
	return toTrackResponse(await fetch(path, toDsRequest(init, genome, tk.dslabel)))
}

// the init of the request, for a file of the dataset
function toDsRequest(init: any, genome: string, dslabel: string) {
	const body = typeof init.body == 'string' ? JSON.parse(init.body) : init.body
	// an authorization header of the request is given under the name that dofetch2() looks for, so that it
	// adds no second one
	const headers: Record<string, any> = {}
	for (const [name, value] of Object.entries(init.headers || {})) {
		headers[name.toLowerCase() == 'authorization' ? 'authorization' : name] = value
	}
	// header names are case-insensitive
	const names = new Set(Object.keys(headers).map(name => name.toLowerCase()))
	for (const [name, value] of Object.entries(getDsLoginHeaders(dslabel, loginRoute))) {
		if (!names.has(name.toLowerCase())) headers[name] = value
	}
	return { ...init, body: { ...body, genome, dslabel }, headers }
}

// the response as the senders read it: .error is the text to show
function toTrackResponse(data: any) {
	if (data?.kind != 'loginRequired' || typeof data.dslabel != 'string') return data
	const error = typeof data.error == 'string' && data.error ? data.error : 'requires a login'
	return { ...data, error: `dataset ${data.dslabel}: ${error}` }
}
