/*
	Request-based tests for which files of the TermdbTest dataset and of its genome a request may name by
	their path, see DsFileKey.pathCheck in src/tpFiles/dsFileKeys.ts and the generated path list in src/tpFiles/.

	- a file that only the code of its dataset reads, by the value in the dataset, is not in the path list:
	  a route that takes a file path does not read it, and the dataset still does
	- a path that a route of the dataset makes from a dataset folder and a request value is read by that route,
	  and is not in the path list either
	- a path that the server gives to the client to request from a track route is in the path list
	- a file that the dataset has under filesByPath is in the path list: a json file or an image file is sent as
	  a whole file, and a file of a folder of track files is read by a track route

	Run from the server dir:
	npm run test:request
*/

import tape from 'tape'
import { startTestServer, type TestServer } from '../../test/testServer.ts'
import termdbTest from '../../dataset/termdb.test.ts'

const genome = 'hg38-test'
const dslabel = 'TermdbTest'
const ds: any = termdbTest()
const q = ds.queries
// the files of these keys are read by the code of the dataset only
const dsOnlyFiles = {
	bcf: q.snvindel.byrange.bcffile,
	svfusion: q.svfusion.byrange.file,
	cnv: q.cnv.file,
	itd: q.itd.file
}
// a sample that has a file in each of the per-sample folders of the dataset
const sample = '3416'
const region = { chr: 'chr17', start: 7670000, stop: 7690000 }
const rglst = [{ ...region, width: 800, reverse: false }]
const illegal = 'illegal file path'

let server: TestServer

tape('\n', test => {
	test.comment('-***- dataset file path requests -***-')
	test.end()
})

tape('start server', async test => {
	test.timeoutAfter(90000)
	server = await startTestServer()
	test.pass(`server is listening at ${server.url}`)
	test.end()
})

tape('a file that only its dataset reads is not read by its path', async test => {
	test.timeoutAfter(30000)
	for (const [name, file] of Object.entries(dsOnlyFiles)) {
		test.equal(typeof file, 'string', `should have the ${name} file in the dataset`)
	}

	// a variant query with a file path and no dataset
	for (const [name, payload] of [
		['variants', { skewer: 1, forTrack: 1, rglst: [region] }],
		['samples', { get: 'samples', rglst: [region] }]
	] as [string, any][]) {
		const res = await post('/termdb/mds3', { genome, bcffile: dsOnlyFiles.bcf, ...payload })
		test.equal(res.body.error, illegal, `should not query the ${name} of the dataset bcf file by its path`)
		test.notOk(res.body.skewer || res.body.samples, `should not respond with ${name}`)
	}

	const bcfheader = await get('/bcfheader', { genome, file: dsOnlyFiles.bcf })
	test.equal(bcfheader.body.error, illegal, 'should not read the header of the dataset bcf file by its path')
	test.notOk(bcfheader.body.header, 'should not respond with a header')

	for (const [name, file] of Object.entries(dsOnlyFiles)) {
		const tabixheader = await get('/tabixheader', { genome, file })
		test.equal(tabixheader.body.error, illegal, `should not read the header of the ${name} file by its path`)
		const bedj = await post('/tkbedj', { ...bedjArg, file })
		test.equal(bedj.body.error, illegal, `should not read the ${name} file as a track by its path`)
		test.notOk(bedj.body.items || bedj.body.src, `should not respond with data of the ${name} file`)
	}

	// a per-sample folder that the dataset reads by sample name
	const ssgqFolder = Object.values(q.singleSampleGenomeQuantification as { [k: string]: any })[0].folder
	const bigwig = await post('/tkbigwig', { ...bigwigArg, file: ssgqFolder.replace(/\/$/, '') + '/96.gz' })
	test.equal(bigwig.body.error, illegal, 'should not read a file of a per-sample folder that the dataset reads')
	test.end()
})

tape('the dataset reads its own files', async test => {
	test.timeoutAfter(30000)
	const variants = await post('/termdb/mds3', { genome, dslabel, skewer: 1, forTrack: 1, rglst: [region] })
	test.notOk(variants.body.error, 'should not respond with an error for the variants of the dataset')
	test.ok(
		variants.body.skewer?.some(m => m.dt == 1),
		'should respond with variants of the bcf file of the dataset'
	)

	const dataType = Object.keys(q.singleSampleGenomeQuantification)[0]
	const ssgq = await post('/termdb/mds3', {
		genome,
		dslabel,
		singleSampleGenomeQuantification: { dataType, sample },
		devicePixelRatio: 1
	})
	test.match(String(ssgq.body.src), /^data:image\/png;base64,/, 'should respond with the plot of a per-sample file')
	test.end()
})

tape('a path that a route makes from a dataset folder is read', async test => {
	test.timeoutAfter(30000)
	const res = await get('/termdb/singleSampleMutation', { genome, dslabel, sample })
	test.notOk(res.body.error, 'should not respond with an error for the mutations of a sample')
	test.ok(res.body.mlst?.length > 0, 'should respond with the mutations of the file of the sample')
	// the same file by its path, from a route that takes a file path
	const file = q.singleSampleMutation.folder.replace(/\/$/, '') + '/' + sample
	const tabixheader = await get('/tabixheader', { genome, file })
	test.equal(tabixheader.body.error, illegal, 'should not read the file of the sample by its path')
	const bedj = await post('/tkbedj', { ...bedjArg, file })
	test.equal(bedj.body.error, illegal, 'should not read the file of the sample as a track by its path')
	test.end()
})

tape('a path that the server gives to the client is read by a track route', async test => {
	test.timeoutAfter(30000)
	// a per-sample track file: the dataset responds with its path, which the client requests as a track
	const dataType = Object.keys(q.singleSampleGbtk)[0]
	const gbtk = await post('/termdb/mds3', { genome, dslabel, singleSampleGbtk: { dataType, sample } })
	test.equal(typeof gbtk.body.path, 'string', 'should respond with the path of the track file of a sample')
	const bigwig = await post('/tkbigwig', { ...bigwigArg, dslabel, file: gbtk.body.path })
	test.match(String(bigwig.body.src), /^data:image\/png;base64,/, 'should respond with the track of that path')
	const bigwigByPath = await post('/tkbigwig', { ...bigwigArg, file: gbtk.body.path })
	// the dataset of this test has no login
	test.match(
		String(bigwigByPath.body.src),
		/^data:image\/png;base64,/,
		'should respond with it without the dataset, for a dataset without a login'
	)

	// the native tracks of the genome
	const genomes = await get('/genomes', {})
	const tracks = genomes.body.genomes?.[genome]?.tracks?.filter(t => t.file) || []
	test.ok(tracks.length > 0, 'should respond with the tracks of the genome and their paths')
	for (const tk of tracks) {
		const bedj = await post('/tkbedj', { ...bedjArg, file: tk.file })
		test.ok(bedj.body.items?.length > 0, `should respond with the items of the genome track ${tk.file}`)
	}

	// the tracks that the dataset declares in its track list file
	const facetFile = 'files/hg38/TermdbTest/trackLst/bed1.gz'
	const facet = await post('/tkbedj', { ...bedjArg, dslabel, file: facetFile })
	test.ok(facet.body.items?.length > 0, 'should respond with the items of a track of the track list of the dataset')
	const facetByPath = await post('/tkbedj', { ...bedjArg, file: facetFile })
	test.ok(facetByPath.body.items?.length > 0, 'should respond with them without the dataset')
	test.end()
})

tape('a file that the dataset has under filesByPath is read by its path', async test => {
	test.timeoutAfter(30000)
	const { jsonFiles, imageFiles, trackDirs } = ds.filesByPath
	const jsonFile = jsonFiles[0]
	// the dataset of this test has no login
	const byPath = await post('/termdb/file', { by: 'path', file: jsonFile, format: 'json' })
	test.equal(byPath.status, 200, 'should send the json file without the dataset')
	test.equal(byPath.body.kind, 'json', 'should send it as json')
	const trackFile = byPath.body.json?.[0]?.file
	test.ok(String(trackFile).startsWith(trackDirs[0] + '/'), 'should send the tracks of the file, in the track folder')
	const byDsPath = await post('/termdb/file', { by: 'dsPath', genome, dslabel, file: jsonFile })
	test.deepEqual(byDsPath.body, byPath.body, 'should send the same with the dataset')

	const bedj = await post('/tkbedj', { ...bedjArg, file: trackFile })
	test.ok(
		bedj.body.items?.length > 0,
		'should respond with the items of a track file of the folder, without the dataset'
	)
	const dsBedj = await post('/tkbedj', { ...bedjArg, dslabel, file: trackFile })
	test.ok(dsBedj.body.items?.length > 0, 'should respond with them with the dataset')

	const asTrack = await post('/tkbedj', { ...bedjArg, file: jsonFile })
	test.equal(asTrack.status, 404, 'should not read the json file as a track')
	test.notOk(asTrack.body.items, 'should not respond with items')

	// an image file, which is in the folder of track files
	const imageFile = imageFiles[0]
	test.ok(imageFile.startsWith(trackDirs[0] + '/'), 'should have the image file in the track folder')
	const image = await post('/termdb/file', { by: 'path', file: imageFile, format: 'image' })
	test.equal(image.status, 200, 'should send the image file without the dataset')
	test.equal(image.body.kind, 'image', 'should send it as an image')
	test.match(String(image.body.src), /^data:image\/png;base64,/, 'should send its content')
	test.deepEqual([image.body.width, image.body.height], [1, 1], 'should send its size')
	const dsImage = await post('/termdb/file', { by: 'dsPath', genome, dslabel, file: imageFile })
	test.deepEqual(dsImage.body, image.body, 'should send the same with the dataset')
	const imageAsJson = await post('/termdb/file', { by: 'path', file: imageFile, format: 'json' })
	test.equal(imageAsJson.status, 404, 'should not send the image file as json')
	const imageAsTrack = await post('/tkbedj', { ...bedjArg, file: imageFile })
	test.equal(imageAsTrack.status, 404, 'should not read the image file as a track')

	// a file next to the json file, which the dataset does not list
	const notListed = jsonFile.replace(/[^/]+$/, 'notListed.json')
	const sibling = await post('/termdb/file', { by: 'path', file: notListed, format: 'json' })
	test.equal(sibling.body.error, illegal, 'should not send a file of the same folder that the dataset does not list')
	test.notOk(sibling.body.json, 'should not respond with its content')
	test.end()
})

tape('stop server', async test => {
	await server.stop()
	test.end()
})

const bedjArg = {
	genome,
	rglst,
	getdata: 1,
	name: 'x',
	stackheight: 14,
	stackspace: 1,
	regionspace: 10,
	width: 800,
	devicePixelRatio: 1,
	color: '#000'
}

const bigwigArg = {
	genome,
	rglst,
	name: 'x',
	barheight: 50,
	width: 800,
	devicePixelRatio: 1,
	regionspace: 10,
	scale: { auto: 1 },
	minv: -1,
	maxv: 1,
	pcolor: '#00f',
	ncolor: '#f00',
	pcolor2: '#00f',
	ncolor2: '#f00'
}

async function get(path: string, query: { [k: string]: string }) {
	const res = await fetch(`${server.url}${path}?${new URLSearchParams(query)}`)
	return { status: res.status, body: await parseBody(res) }
}

async function post(path: string, body: any) {
	const res = await fetch(`${server.url}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	})
	return { status: res.status, body: await parseBody(res) }
}

async function parseBody(res: Response) {
	const text = await res.text()
	try {
		return JSON.parse(text)
	} catch {
		return { text }
	}
}
