/*
For the specs of the code that sends the requests of a track: the requests that the code under test
sends are recorded and answered here, instead of being sent to a server.
*/

export type RecordedRequest = {
	/** the path of the route, such as tkbedj */
	route: string
	/** the values of the request, from its body and from its URL */
	q: { [key: string]: any }
	/** the headers of the request, by their names in lower case */
	headers: { [name: string]: string }
}

/**
 Runs fn() while each request is answered with the JSON of respond(request), and returns the requests.

 respond: returns the body of the response; with .status for a status other than 200
*/
export async function recordRequests(
	respond: (req: RecordedRequest) => any,
	fn: () => unknown
): Promise<RecordedRequest[]> {
	const requests: RecordedRequest[] = []
	const sendRequest = window.fetch
	window.fetch = async (input: any, init: any = {}) => {
		const url = new URL(String(input), window.location.href)
		const q: { [key: string]: any } = Object.fromEntries(url.searchParams)
		if (typeof init.body == 'string') Object.assign(q, JSON.parse(init.body))
		const headers: { [name: string]: string } = {}
		for (const [name, value] of Object.entries(init.headers || {})) headers[name.toLowerCase()] = String(value)
		const req = { route: url.pathname.replace(/^\/+/, ''), q, headers }
		requests.push(req)
		const { status = 200, ...body } = respond(req)
		return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
	}
	try {
		await fn()
	} finally {
		window.fetch = sendRequest
	}
	return requests
}
