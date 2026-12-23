import tape from 'tape'
import { asDsTracks, fetchTrackFile } from '../block.tk.dsfile.ts'
import { getSingleSampleGbtkTracks } from '../../plots/plot.ssgq.js'
import { fetchFacetData } from '../../plots/gb/trackLst.ts'
import { dofetch2, dofetch3, setAuth, setTokenByDsRoute, getSavedToken, mayLoginToDataset } from '#common/dofetch'

/*
Tests:
	the track of a sample of a dataset
	the tracks of the track table of a dataset
	a file that is not a track file of the dataset of the track
	a file of the genome, on a track that names a dataset
	a track of a dataset with a login

Uses the TermdbTest and ProtectedTest datasets of the test server.
*/

const genome = 'hg38-test'
const dslabel = 'TermdbTest'
const protectedDs = 'ProtectedTest'
const rglst = [{ chr: 'chr17', start: 7670000, stop: 7690000, width: 800, reverse: false }]

// the request of a bigwig track for its image, as block.tkarg_q() makes it
function bigwigInit(file: string) {
	const body = {
		genome,
		name: 'x',
		rglst,
		regionspace: 10,
		width: 800,
		file,
		barheight: 50,
		minv: -1,
		maxv: 1,
		pcolor: '#00f',
		pcolor2: '#00f',
		ncolor: '#f00',
		ncolor2: '#f00',
		devicePixelRatio: 1
	}
	return { method: 'POST', body: JSON.stringify(body) }
}

// the request of a bedj track for its items
function bedjInit(file: string) {
	const body = { genome, name: 'x', rglst, getdata: 1, stackheight: 14, stackspace: 1, regionspace: 10, width: 800 }
	return { method: 'POST', body: JSON.stringify({ ...body, file, devicePixelRatio: 1, color: '#000' }) }
}

const isImage = (data: any) => typeof data?.src == 'string' && data.src.startsWith('data:image/png')

// the path of the file of a sample of TermdbTest, as the dataset gives it
async function getSampleFile(): Promise<string> {
	const body = { genome, dslabel, singleSampleGbtk: { dataType: 'methylationProbeSignal', sample: '3416' } }
	return (await dofetch3('termdb/mds3', { body })).path
}

tape('\n', test => {
	test.comment('-***- src/block.tk.dsfile integration -***-')
	test.end()
})

tape('the track of a sample of a dataset', async test => {
	const path = await getSampleFile()
	test.equal(typeof path, 'string', 'should get the path of the file of the sample from the dataset')
	const genomeObj = (await dofetch3('genomes')).genomes[genome]
	const q = { positiveColor: '#00f', negativeColor: '#f00' }
	const q2 = { sample_id_key: 'sample_id', min: -1.2, max: 1.2 }
	const [tk, genetk] = getSingleSampleGbtkTracks(dslabel, { sample_id: '3416' }, genomeObj, q, q2, path)
	test.equal(tk.fileDslabel, dslabel, 'should name the dataset on the track of the sample')

	const data = await fetchTrackFile(tk, genome, 'tkbigwig', bigwigInit(tk.file))
	test.equal(data.error, undefined, 'should not respond with an error for the file of the sample')
	test.ok(isImage(data), 'should respond with the image of the track')

	test.equal(genetk?.fileDslabel, undefined, 'should not name the dataset on the gene track of the genome')
	const genes = await fetchTrackFile(genetk, genome, 'tkbedj', bedjInit(genetk.file))
	test.ok(genes.items?.length > 0, 'should respond with the genes of the gene track, which is requested without it')
	test.end()
})

tape('the tracks of the track table of a dataset', async test => {
	const vocabApi = { vocab: { genome, dslabel }, opts: {}, mayGetAuthHeaders: async () => ({}), dofetch3 }
	const [facet] = await fetchFacetData(vocabApi, [{ name: 'Test Facet' }])
	const bw = facet.tracks.find(t => t.name == 'bw 1')
	const bed = facet.tracks.find(t => t.name == 'bed 1')
	test.deepEqual(
		[bw?.fileDslabel, bed?.fileDslabel],
		[dslabel, dslabel],
		'should name the dataset on the tracks of the track table'
	)
	test.ok(isImage(await fetchTrackFile(bw, genome, 'tkbigwig', bigwigInit(bw.file))), 'should load a bigwig track')
	const items = await fetchTrackFile(bed, genome, 'tkbedj', bedjInit(bed.file))
	test.ok(items.items?.length > 0, 'should load the items of a bed track')
	const header = await fetchTrackFile(bed, genome, 'tabixheader', { body: { file: bed.file } })
	test.equal(header.error, undefined, 'should load the header of a file, with a request that has no genome of its own')
	test.end()
})

tape('a file that is not a track file of the dataset of the track', async test => {
	const files = {
		'a file of the dataset that is not a track file': 'files/hg38/TermdbTest/TermdbTest.bcf.gz',
		'a track file of another dataset': (await getSampleFile()).replace('/TermdbTest/', '/ProtectedTest/')
	}
	for (const [name, file] of Object.entries(files)) {
		const [tk] = asDsTracks([{ type: 'bigwig', name, file }], dslabel)
		const data = await fetchTrackFile(tk, genome, 'tkbigwig', bigwigInit(file))
		test.equal(typeof data.error, 'string', `should respond with an error to show in the track, for ${name}`)
		test.notOk(isImage(data), `should not respond with an image for ${name}`)
	}
	test.end()
})

tape('a file of the genome, on a track that names a dataset', async test => {
	const genomeObj = (await dofetch3('genomes')).genomes[genome]
	const file = genomeObj.tracks.find(t => t.file).file
	const [tk] = asDsTracks([{ type: 'bedj', name: 'a file of the genome', file }], dslabel)
	test.equal(tk.fileDslabel, dslabel, 'should name the dataset on the track')
	const data = await fetchTrackFile(tk, genome, 'tkbedj', bedjInit(file))
	test.equal(data.error, undefined, 'should not respond with an error')
	test.ok(data.items?.length > 0, 'should respond with the items of the file')
	test.end()
})

tape('a track of a dataset with a login', async test => {
	setTokenByDsRoute(protectedDs, 'termdb', null)
	const { dsAuth } = await dofetch2('genomes')
	setAuth({ dsAuth })
	const file = (await getSampleFile()).replace('/TermdbTest/', '/ProtectedTest/')
	const [tk] = asDsTracks([{ type: 'bigwig', name: 'sample', file }], protectedDs)
	const load = () => fetchTrackFile(tk, genome, 'tkbigwig', bigwigInit(file))

	const without = await load()
	test.equal(without.kind, 'loginRequired', 'should say that a login is required, without a login')
	test.ok(without.error.includes(protectedDs), 'should name the dataset in the error to show in the track')
	test.notOk(isImage(without), 'should not respond with an image without a login')

	// the token that an embedder would give, see /demoToken in the barchart integration spec
	const role = 'user'
	const host = window['testHost'] || 'http://localhost:3000'
	const res = await fetch(`${host}/demoToken`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ genome, dslabel: protectedDs, role })
	}).then(r => r.json())
	const jwt = res.fakeTokensByRole?.[role]
	test.ok(jwt, 'should get a demo token')
	setAuth({ dsAuth, getDatasetAccessToken: () => jwt })
	const saved = await mayLoginToDataset(protectedDs, 'termdb')
	test.ok(saved, 'should have a saved session of the dataset after its login')
	setAuth({ dsAuth })

	const withLogin = await load()
	test.equal(withLogin.error, undefined, 'should not respond with an error after the login, for the same request')
	test.ok(isImage(withLogin), 'should respond with the image of the track after the login')

	const other = (await getSampleFile()).replace('/ProtectedTest/', '/TermdbTest/')
	const [otherTk] = asDsTracks([{ type: 'bigwig', name: 'other', file: other }], protectedDs)
	const otherData = await fetchTrackFile(otherTk, genome, 'tkbigwig', bigwigInit(other))
	test.equal(typeof otherData.error, 'string', 'should respond with an error for a track file of another dataset')

	// end the session of this test, so that a later test of this dataset starts without a login
	await fetch(`${host}/dslogout`, {
		method: 'POST',
		credentials: 'include',
		headers: {
			'Content-Type': 'application/json',
			authorization: `Bearer ${btoa(getSavedToken(protectedDs, 'termdb'))}`
		},
		body: JSON.stringify({ dslabel: protectedDs, route: 'termdb', embedder: location.hostname })
	})
	setTokenByDsRoute(protectedDs, 'termdb', null)
	const after = await load()
	test.equal(after.kind, 'loginRequired', 'should say that a login is required again, after the session ended')
	test.end()
})
