import tape from 'tape'
import { asDsTracks, fetchTrackFile } from '../block.tk.dsfile.ts'
import { setTokenByDsRoute } from '#common/dofetch'
import { Block } from '../block.js'
import { recordRequests } from './trackRequests.helpers.ts'

/*
Tests:
	asDsTracks()
	fetchTrackFile(): a track without a dataset
	fetchTrackFile(): a track of a dataset
	fetchTrackFile(): the session of the dataset
	fetchTrackFile(): a response that the login is required
	Block.mds_load_query_bykey(): the tracks of a sample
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
		{ Authorization: 'Bearer own' },
		'should keep an authorization header of the request'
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

tape('Block.mds_load_query_bykey(): the tracks of a sample', async test => {
	const added: any[] = []
	// the parts of a block that the method uses
	const block = {
		genome: { name: 'hg38-test' },
		tklst: [],
		block_addtk_template: (t: any) => (added.push(t), t),
		tk_load: () => {}
	}
	const ds = { label: dslabel, queries: { svcnv: { type: 'mdssvcnv' } } }
	const q = { querykey: 'svcnv', singlesample: { name: 's1' }, getsampletrackquickfix: true }
	const requests = await recordRequests(
		() => ({ tracks: [{ type: 'bigwig', name: 's1 rna', file: 'ds/s1.bw' }] }),
		() => Block.prototype.mds_load_query_bykey.call(block, ds, q)
	)
	test.deepEqual(
		requests.map(r => [r.route, r.q.dslabel, r.q.gettrack4singlesample]),
		[['mdssvcnv', dslabel, 's1']],
		'should request the tracks of the sample from the dataset'
	)
	test.deepEqual(
		added.map(t => [t.type, t.file, t.fileDslabel]),
		[
			['bigwig', 'ds/s1.bw', dslabel],
			['mdssvcnv', undefined, undefined]
		],
		'should name the dataset on the tracks of the sample, and not on the track of the dataset query'
	)
	test.end()
})
