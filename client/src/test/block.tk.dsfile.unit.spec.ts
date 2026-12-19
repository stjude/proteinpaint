import tape from 'tape'
import { asDsTracks, fetchTrackFile, fetchDsTrack } from '../block.tk.dsfile.ts'
import { setTokenByDsRoute, setSessionIdByDsRoute, setAuth } from '#common/dofetch'

/*
Tests:
	asDsTracks()
	fetchTrackFile(): a track without a dataset
	fetchTrackFile(): a track of a dataset
	fetchTrackFile(): the session of the dataset
	fetchTrackFile(): the login headers of a dataset that requires a login
	fetchTrackFile(): a response that the login is required
	fetchDsTrack()
*/

// the label of a dataset that only these tests use, so that its saved session is not one of another test
const dslabel = 'DsFileSpec'

// a function to give to fetchTrackFile() in place of dofetch3(): it keeps the requests, and answers each with data
function getFetch(data: any = { src: 'x' }) {
	const sent: { path: string; init: any }[] = []
	const fetch = async (path: string, init: any) => {
		sent.push({ path, init })
		return data
	}
	return { sent, fetch }
}

tape('\n', test => {
	test.comment('-***- src/block.tk.dsfile -***-')
	test.end()
})

tape('asDsTracks()', test => {
	const tracks = [
		{ type: 'bigwig', name: 'a', file: 'ds/a.bw' },
		{ type: 'junction', name: 'b', tracks: [{ file: 'ds/b.gz' }] }
	]
	const dsTracks = asDsTracks(tracks, dslabel)
	test.deepEqual(
		dsTracks.map(t => t.fileDslabel),
		[dslabel, dslabel],
		'should name the dataset on each track'
	)
	test.deepEqual(
		dsTracks.map(t => [t.type, t.name, t.file, t.tracks]),
		tracks.map((t: any) => [t.type, t.name, t.file, t.tracks]),
		'should keep the values of each track'
	)
	test.notOk('fileDslabel' in tracks[0], 'should not change the track objects that are given')
	test.notOk('dslabel' in dsTracks[0], 'should not set dslabel, which the block reads for another kind of track')
	test.end()
})

tape('fetchTrackFile(): a track without a dataset', async test => {
	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	for (const tk of [{ type: 'bigwig', file: 'custom/a.bw' }, { type: 'mds3', dslabel }, undefined]) {
		const { sent, fetch } = getFetch()
		const init = { method: 'POST', body: JSON.stringify({ file: 'custom/a.bw' }) }
		const data = await fetchTrackFile(tk, 'hg38-test', 'tkbigwig', init, fetch)
		test.equal(sent[0].path, 'tkbigwig', 'should send the request to the route')
		test.equal(sent[0].init, init, 'should send the request as it is given')
		test.deepEqual(
			init,
			{ method: 'POST', body: '{"file":"custom/a.bw"}' },
			'should add no dataset and no header to the request'
		)
		test.deepEqual(data, { src: 'x' }, 'should return the response')
	}
	setTokenByDsRoute(dslabel, 'termdb')
	test.end()
})

tape('fetchTrackFile(): a track of a dataset', async test => {
	const tk = { type: 'bigwig', file: 'ds/a.bw', fileDslabel: dslabel }
	{
		const { sent, fetch } = getFetch()
		const init = { method: 'POST', body: JSON.stringify({ file: 'ds/a.bw', width: 800 }) }
		const data = await fetchTrackFile(tk, 'hg38-test', 'tkbigwig', init, fetch)
		test.deepEqual(
			sent[0].init.body,
			{ file: 'ds/a.bw', width: 800, genome: 'hg38-test', dslabel },
			'should add the genome and the dataset to a body that is a JSON string'
		)
		test.equal(sent[0].init.method, 'POST', 'should keep the method')
		test.equal(init.body, '{"file":"ds/a.bw","width":800}', 'should not change the init that is given')
		test.deepEqual(data, { src: 'x' }, 'should return the response')
	}
	{
		const { sent, fetch } = getFetch()
		await fetchTrackFile(tk, 'hg38-test', 'tabixheader', { body: { file: 'ds/a.gz' } }, fetch)
		test.deepEqual(
			sent[0].init.body,
			{ file: 'ds/a.gz', genome: 'hg38-test', dslabel },
			'should add them to a body that is an object, of a request that had no genome'
		)
	}
	{
		const { sent, fetch } = getFetch()
		await fetchTrackFile(tk, 'hg38-test', 'tkld', { body: { file: 'ds/a.gz', genome: 'other' } }, fetch)
		test.equal(sent[0].init.body.genome, 'hg38-test', 'should request the dataset of the genome of the block')
	}
	test.end()
})

tape('fetchTrackFile(): the session of the dataset', async test => {
	const tk = { type: 'bigwig', file: 'ds/a.bw', fileDslabel: dslabel }
	const send = async (init: any = {}) => {
		const { sent, fetch } = getFetch()
		await fetchTrackFile(tk, 'hg38-test', 'tkbigwig', { body: {}, ...init }, fetch)
		return sent[0].init.headers
	}
	test.deepEqual(await send(), {}, 'should add no header without a saved session of the dataset')

	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	setTokenByDsRoute('OtherDsFileSpec', 'termdb', 'other-jwt')
	test.deepEqual(
		await send(),
		{ authorization: `Bearer ${btoa('session-jwt')}` },
		'should send the session that is saved for the termdb data of the dataset'
	)
	test.deepEqual(
		await send({ headers: { 'X-Auth-Token': 'abc' } }),
		{ 'X-Auth-Token': 'abc', authorization: `Bearer ${btoa('session-jwt')}` },
		'should keep the headers of the request'
	)
	test.deepEqual(
		await send({ headers: { Authorization: 'Bearer own' } }),
		{ authorization: 'Bearer own' },
		'should keep an authorization header of the request, under its name in lower case'
	)
	setTokenByDsRoute(dslabel, 'termdb')
	setTokenByDsRoute('OtherDsFileSpec', 'termdb')

	setTokenByDsRoute(dslabel, '/**', 'all-routes-jwt')
	test.deepEqual(
		await send(),
		{ authorization: `Bearer ${btoa('all-routes-jwt')}` },
		'should send the session that is saved for all routes of the dataset'
	)
	setTokenByDsRoute(dslabel, '/**')
	test.deepEqual(await send(), {}, 'should add no header after the session is removed')
	test.end()
})

tape('fetchTrackFile(): the login headers of a dataset that requires a login', async test => {
	const tk = { type: 'bigwig', file: 'ds/a.bw', fileDslabel: dslabel }
	const send = async (tk: any) => {
		const { sent, fetch } = getFetch()
		await fetchTrackFile(tk, 'hg38-test', 'tkbigwig', { body: {} }, fetch)
		return sent[0].init.headers
	}
	// the routes that the embedder is asked for a token of
	const asked: string[] = []
	const getDatasetAccessToken = (route: string) => (asked.push(route), 'embedder-jwt')
	const dsAuth = [{ dslabel, route: 'termdb', type: 'jwt', headerKey: 'x-ds-access-token' }]
	setAuth({ dsAuth, getDatasetAccessToken })
	try {
		test.deepEqual(await send(tk), {}, 'should send no header for a dataset that the user is not logged in to')
		test.deepEqual(asked, [], 'should not ask the embedder for its token, without a saved session of the dataset')
		test.equal(
			await send({ type: 'bigwig', file: 'custom/a.bw' }),
			undefined,
			'should add no header for a track without a dataset'
		)

		setSessionIdByDsRoute(dslabel, 'termdb', 'session-id')
		test.deepEqual(
			await send(tk),
			{ 'x-sjppds-sessionid': 'session-id' },
			'should send the session id of the login of the dataset'
		)
		setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
		test.deepEqual(
			await send(tk),
			{
				authorization: `Bearer ${btoa('session-jwt')}`,
				'x-ds-access-token': 'session-jwt',
				'x-sjppds-sessionid': 'session-id'
			},
			'should send the saved session of the dataset, also as the header of its credential'
		)
		setSessionIdByDsRoute(dslabel, 'termdb', undefined)
		test.notOk('x-sjppds-sessionid' in (await send(tk)), 'should send no session id after it is removed')
		test.deepEqual(asked, [], 'should not ask the embedder for its token with a saved session either')

		setTokenByDsRoute(dslabel, 'termdb')
		setSessionIdByDsRoute(dslabel, '/**', 'all-routes-session-id')
		test.deepEqual(
			await send(tk),
			{ 'x-sjppds-sessionid': 'all-routes-session-id' },
			'should send the session id of a login for all routes of the dataset'
		)
		setSessionIdByDsRoute(dslabel, 'termdb', 'session-id')
		test.deepEqual(
			await send(tk),
			{ 'x-sjppds-sessionid': 'session-id' },
			'should send the session id of the termdb login over the one for all routes'
		)
	} finally {
		setTokenByDsRoute(dslabel, 'termdb')
		setSessionIdByDsRoute(dslabel, 'termdb', undefined)
		setSessionIdByDsRoute(dslabel, '/**', undefined)
		setAuth({ dsAuth: [] })
	}
	test.end()
})

tape('fetchTrackFile(): a response that the login is required', async test => {
	const tk = { type: 'bigwig', file: 'ds/a.bw', fileDslabel: dslabel }
	{
		const { fetch } = getFetch({ kind: 'loginRequired', error: 'expired session', dslabel })
		const data = await fetchTrackFile(tk, 'hg38-test', 'tkbigwig', { body: {} }, fetch)
		test.equal(data.error, `dataset ${dslabel}: expired session`, 'should name the dataset in the error')
		test.equal(data.kind, 'loginRequired', 'should keep the kind of the response')
	}
	for (const response of [{ kind: 'error', error: 'file is not available' }, { error: 'invalid dslabel' }]) {
		const { fetch } = getFetch(response)
		const data = await fetchTrackFile(tk, 'hg38-test', 'tkbigwig', { body: {} }, fetch)
		test.deepEqual(data, response, `should return a response with the error "${response.error}" as it is`)
	}
	{
		// as a track shows it
		const { fetch } = getFetch({ kind: 'loginRequired', error: 'expired session', dslabel })
		const holder = document.body.appendChild(document.createElement('div'))
		const data = await fetchTrackFile(tk, 'hg38-test', 'tkbigwig', { body: {} }, fetch)
		holder.textContent = data.error
		test.ok(holder.textContent?.includes(dslabel), 'should give a track an error text with the dataset')
		if (test['_ok']) holder.remove()
	}
	test.end()
})

tape('fetchDsTrack()', async test => {
	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	// a track that queries the dataset by a name, and has no file
	const tk = { type: 'ld', name: 'a', dslabel }
	{
		const { sent, fetch } = getFetch()
		const init = { method: 'POST', body: { name: 'a', width: 800 } }
		const data = await fetchDsTrack(tk, 'hg38-test', 'tkld', init, fetch)
		test.equal(sent[0].path, 'tkld', 'should send the request to the route')
		test.deepEqual(
			sent[0].init.body,
			{ name: 'a', width: 800, genome: 'hg38-test', dslabel },
			'should add the genome and the dataset of the track to the body'
		)
		test.equal(sent[0].init.headers.authorization, `Bearer ${btoa('session-jwt')}`, 'should send the session')
		test.deepEqual(init.body, { name: 'a', width: 800 }, 'should not change the init that is given')
		test.deepEqual(data, { src: 'x' }, 'should return the response')
	}
	{
		const { fetch } = getFetch({ kind: 'loginRequired', error: 'requires a login', dslabel })
		const data = await fetchDsTrack(tk, 'hg38-test', 'tkld', { body: { name: 'a' } }, fetch)
		test.equal(data.error, `dataset ${dslabel}: requires a login`, 'should name the dataset that requires a login')
	}
	for (const notDs of [{ type: 'ld', file: 'custom/ld.gz' }, { type: 'ld', fileDslabel: dslabel }, undefined]) {
		const { sent, fetch } = getFetch()
		try {
			await fetchDsTrack(notDs, 'hg38-test', 'tkld', { body: {} }, fetch)
			test.fail('should throw for a track that is not of a dataset')
		} catch (e: any) {
			test.equal(e.message, 'the track is not of a dataset', 'should throw for a track that is not of a dataset')
		}
		test.equal(sent.length, 0, 'should send no request for it')
	}
	setTokenByDsRoute(dslabel, 'termdb')
	test.end()
})
