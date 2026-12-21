import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import serverconfig from '#src/serverconfig.js'
import { trackDsFileKeys, walkDsFileKeys, addDsTrackFiles } from '#src/tpFiles/dsFileKeys.ts'
import { startPathList, setDsListEntries, checkListEntriesOfDataDirs } from '#src/tpFiles/initPathList.js'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { checkWhiteListPaths } from '#src/tpFiles/listEntries.js'
import { clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import {
	validTpFileRequest,
	resolveTpFileRequest,
	checkTpFileRequest,
	checkTpPath,
	toTpFileError,
	toTpFileErrorBody,
	type ResolvedTrackFile
} from '#src/tpFiles/fileRequest.ts'
import type { TpFileRequest, TpFileKind, TpFileFormat } from '#types'
import { Auth } from '#src/auth/Auth.ts'
import { getProtectedRouteMiddlewares } from '#src/auth/AuthMiddleWare.ts'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'
import { reportSharedTpFiles, getTpFileLogin } from '#src/auth/tpFile.ts'
import { api } from '#routes/termdb.file.ts'
import { copyTestDatasetFiles } from '../../../genome/copyTestDatasetFiles.js'
import termdbTest from '../../../dataset/termdb.test.ts'
import protectedTest from '../../../dataset/protected.test.ts'

/*
Tests:
	validTpFileRequest()
	the route has the tpFile middleware, and its own request validator
	a file of a dataset is sent by name and by path, as the object of its kind
	a dataset that a request names adds nothing for a path that it does not declare
	a path that the path list does not have is not sent, by name or by path
	a file that no dataset declares is sent without a dataset, as the format of the request
	a path that a dataset declares is sent under a hand-written entry only for a dataset without a login
	a path under a key that was not type checked is sent only as a file of no dataset
	a dataDirs of a dataset file is not read
	the server does not start with a path list entry that is in, or above, a data folder of a dataset
	a session file by its path alone is sent as its folder is declared
	a dataset with a credential requires a session, however the file is requested
	every credential of a dataset that applies to the route requires a session
	a folder with skipLogin: true is sent without the session of its dataset
	a path of a dataset with a login and of one without is not sent
	the path on disk is checked when it differs from the requested path
	a file over the size limit, or outside of the data directory, is not sent
	toTpFileError()
	the route reads no file without the login check of the middleware
	the checks of a request do not read the file
	a track file is checked for the dataset that declares it, and is not read
	a track file of a dataset with a credential requires a session
	the path on disk of a track file is checked when it differs from the requested path
	the files of the test datasets are sent
	the two test datasets declare no path in common

Most tests use two datasets that are made here, with their files in a temporary data directory, and are
registered as initGenomesDs() does before the init of a dataset. The last two use TermdbTest and ProtectedTest.
*/

const genome = 'g'
const ip = '127.0.0.1'
const secret = 'termdb-file-unit-test-secret' // pragma: allowlist secret
const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64'
)

const saved = {
	tpmasterdir: serverconfig.tpmasterdir,
	whiteListPaths: serverconfig.whiteListPaths,
	maxTpFileBytes: serverconfig.maxTpFileBytes,
	genomes: serverconfig.genomes
}

const session = (dslabel: string, plots: any[] = []) => JSON.stringify({ vocab: { genome, dslabel }, plots })

/** a dataset with a file by name, two session folders, an image folder and files of other keys, all under dir */
function makeDs(dir: string): any {
	return {
		isMds3: true,
		cohort: {
			db: { file: `${dir}/db` },
			matrixplots: { plots: [{ name: 'm', file: `${dir}/m.json` }] },
			massSessionDirs: [{ dir: `${dir}/sessions` }, { dir: `${dir}/openSessions`, skipLogin: true }]
		},
		queries: {
			singleCell: { images: { folder: `${dir}/img` } },
			snvindel: { byrange: { bcffile: `${dir}/x.bcf.gz` } }
		}
	}
}

/** the files of a dataset of makeDs() */
function dsFiles(dir: string, dslabel: string): { [file: string]: string | Buffer } {
	return {
		[`${dir}/db`]: 'db',
		[`${dir}/m.json`]: '{"m":1}',
		[`${dir}/sessions/s.json`]: session(dslabel),
		[`${dir}/openSessions/s.json`]: session(dslabel),
		[`${dir}/img/s1/a.png`]: png,
		[`${dir}/x.bcf.gz`]: 'bcf'
	}
}

type Ctx = {
	tp: string
	genomes: any
	auth?: any
	tpFile: any
	write: (file: string, content: string | Buffer) => void
	link: (file: string, target: string) => void
	done: () => void
}

/*
	datasets{}: dslabel => dataset object
	files{}: path relative to the data directory => content
	creds{}: dsCredentials as the Auth class takes them; without it, the open-access middleware
	whiteListPaths[]: the hand-written entries of the path list
	claimsDirs{}: dslabel => the data folders of the claims of the dataset, with which it is registered
*/
function setup(
	opts: {
		datasets?: any
		files?: any
		links?: any
		creds?: any
		whiteListPaths?: string[]
		dsEntries?: any[]
		claimsDirs?: { [dslabel: string]: string[] }
	} = {}
): Ctx {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'termdbFileSpec-')))
	const write = (file: string, content: string | Buffer) => {
		fs.mkdirSync(path.dirname(path.join(tp, file)), { recursive: true })
		fs.writeFileSync(path.join(tp, file), content)
	}
	const link = (file: string, target: string) => {
		fs.mkdirSync(path.dirname(path.join(tp, file)), { recursive: true })
		fs.symlinkSync(target, path.join(tp, file))
	}
	for (const [file, content] of Object.entries<any>(opts.files || {})) write(file, content)
	// path => target, made before the datasets are registered
	for (const [file, target] of Object.entries<any>(opts.links || {})) link(file, target)
	serverconfig.tpmasterdir = tp
	serverconfig.whiteListPaths = opts.whiteListPaths || []
	delete serverconfig.maxTpFileBytes
	// the dataset entries of serverconfig: by default, those of the datasets that are loaded
	serverconfig.genomes = [
		{
			name: genome,
			datasets: opts.dsEntries || Object.keys(opts.datasets || {}).map(name => ({ name, jsfile: `${name}.js` }))
		}
	]
	const genomes: any = { [genome]: { datasets: {} } }
	startPathList({}, serverconfig)
	for (const [dslabel, ds] of Object.entries<any>(opts.datasets || {})) {
		ds.label = dslabel
		ds.genomename = genome
		genomes[genome].datasets[dslabel] = ds
		setDsListEntries(ds, {}, trackDsFileKeys(ds), opts.claimsDirs?.[dslabel])
	}
	const auth = opts.creds ? new Auth(opts.creds, {}, genomes, { port: 3000 }) : undefined
	const tpFile = auth ? getProtectedRouteMiddlewares({}, auth).tpFile : AuthApiOpen.routeMiddlewares.tpFile
	const done = () => {
		clearTpFileRegistry()
		clearGeneratedPaths()
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete serverconfig[key]
			else serverconfig[key] = value
		}
		fs.rmSync(tp, { recursive: true, force: true })
	}
	return { tp, genomes, auth, tpFile, write, link, done }
}

/** a jwt credential of a route key, with its own cookie */
function cred(route: string, more: any = {}) {
	return { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: `cookie-${route}`, route, ...more }
}

/** adds a session of a dataset for the credential of a route key; returns the cookies of a request with it */
function login(ctx: Ctx, dslabel: string, ...routes: string[]) {
	const cookies = {}
	if (!ctx.auth.sessions.has(dslabel)) ctx.auth.sessions.set(dslabel, new Map())
	for (const route of routes) {
		const id = `session-${dslabel}-${route}`
		ctx.auth.sessions.get(dslabel).set(id, { time: Date.now(), ip, route })
		cookies[`cookie-${route}`] = id
	}
	return cookies
}

function makeRes() {
	const res: any = {
		statusCode: 200,
		body: undefined,
		status(code: number) {
			res.statusCode = code
			return res
		},
		send(body: any) {
			res.body = body
			return res
		}
	}
	return res
}

/** a request through the validator, the tpFile middleware and the handler of the route; returns the response */
async function call(ctx: Ctx, query: any, opts: any = {}) {
	const method = opts.method || 'post'
	const req: any = {
		query: { ...query },
		path: '/termdb/file',
		method: method.toUpperCase(),
		originalUrl: opts.originalUrl,
		body: opts.body,
		cookies: opts.cookies || {},
		headers: {},
		ip,
		get: (name: string) => (name == 'host' ? 'localhost:3000' : undefined)
	}
	const res = makeRes()
	const payload: any = api.methods[method]
	let passed = false
	payload.middleware(req, res, () => (passed = true))
	if (!passed) return res
	if (!opts.withoutMiddleware) {
		passed = false
		ctx.tpFile(req, res, () => (passed = true))
		if (!passed) return res
	}
	await payload.init({ genomes: ctx.genomes })(req, res)
	return res
}

/** the status of the response to a request, with the kind of its content or, for a body of the kind that
 * its status has, with its error; otherwise with the whole body, which no test expects */
async function answer(ctx: Ctx, query: any, opts: any = {}) {
	const res = await call(ctx, query, opts)
	const { kind, error, dslabel } = res.body || {}
	const isContent = typeof kind == 'string' && kind != 'error' && kind != 'loginRequired'
	if (res.statusCode == 200 && isContent) return `200 ${kind}`
	// a required login names its dataset; the tests of a login compare the name
	const isLogin = res.statusCode == 401 && kind == 'loginRequired' && typeof dslabel == 'string' && dslabel != ''
	const isError = res.statusCode >= 400 && res.statusCode != 401 && kind == 'error'
	if ((isLogin || isError) && typeof error == 'string') return `${res.statusCode} ${error}`
	return `${res.statusCode} with the body ${JSON.stringify(res.body)}`
}

function byName(dslabel: string, name = 'm', kind: TpFileKind = 'matrixPlot'): TpFileRequest {
	return { by: 'name', genome, dslabel, kind, name }
}

function byDsPath(dslabel: string, file: string): TpFileRequest {
	return { by: 'dsPath', genome, dslabel, file }
}

// by path alone; without a format, the one that fits the name of the file
function byPath(file: string, format?: TpFileFormat): TpFileRequest {
	return { by: 'path', file, format: format || formatOfName(file) }
}

function formatOfName(file: string): TpFileFormat {
	const ext = path.extname(file).toLowerCase()
	return ext == '.json' ? 'json' : ['.png', '.jpg', '.jpeg', '.gif', '.svg'].includes(ext) ? 'image' : 'text'
}

/** a dataset of makeDs() that also has track files: a folder of files by sample, under a key whose paths the
 * server gives to the client, which requests them by path from a track route; and the file of a track that is
 * requested by its name, which is not a track file */
function makeTrackDs(dir: string): any {
	const ds = makeDs(dir)
	ds.queries.singleSampleGbtk = { m: { folder: `${dir}/gbtk` } }
	ds.queries.ld = { tracks: [{ name: 'x', file: `${dir}/ld.gz` }] }
	return ds
}

/** the files of a dataset of makeTrackDs() */
function trackDsFiles(dir: string, dslabel: string): { [file: string]: string | Buffer } {
	return { ...dsFiles(dir, dslabel), [`${dir}/gbtk/1.gz`]: 'bedgraph', [`${dir}/ld.gz`]: 'ld' }
}

/** the checks of a track file, for a request with the login check of the tpFile middleware: 'ok', or the
 * status and the error of what is thrown; a required login is followed by its dataset. ds: a dataset object
 * to give with the label, instead of the one that is loaded under it. */
async function track(ctx: Ctx, file: string, dslabel?: string, cookies: any = {}, ds?: any) {
	const req: any = {
		query: {},
		path: '/tkbigwig',
		method: 'POST',
		cookies,
		headers: {},
		ip,
		get: (name: string) => (name == 'host' ? 'localhost:3000' : undefined)
	}
	ctx.tpFile(req, makeRes(), () => {})
	const resolved: ResolvedTrackFile = dslabel
		? { by: 'dsPath', file, dataset: { genome, dslabel, ds: ds || ctx.genomes[genome].datasets[dslabel] } }
		: { by: 'path', file }
	try {
		const checked = await checkTpPath({ use: 'track', resolved }, ctx.genomes, getTpFileLogin(req))
		return checked.from == 'track' && checked.file == file ? 'ok' : `ok with ${JSON.stringify(checked)}`
	} catch (e: any) {
		return e?.kind == 'loginRequired' ? `${e.status} ${e.error} (${e.dslabel})` : `${e?.status} ${e?.error}`
	}
}

const notAvailable = '404 file is not available'
const cannotRead = '404 cannot read file'
const illegal = '400 illegal file path'
const noSession = '401 unestablished or expired browser session'

/** two datasets, A and B, without credentials */
const twoOpen = (more: any = {}) =>
	setup({
		datasets: { A: makeDs('a'), B: makeDs('b') },
		...more,
		files: { ...dsFiles('a', 'A'), ...dsFiles('b', 'B'), ...more.files }
	})

/** a dataset Open without a credential, and a dataset Login with the given credentials */
const openAndLogin = (loginCreds: any = { termdb: { '*': cred('termdb') } }, more: any = {}) =>
	setup({
		datasets: { Open: makeDs('open'), Login: makeDs('login') },
		creds: { Login: loginCreds },
		...more,
		files: { ...dsFiles('open', 'Open'), ...dsFiles('login', 'Login'), ...more.files }
	})

// true when the file system takes another letter case as the same name
function isCaseInsensitive(ctx: Ctx): boolean {
	ctx.write('caseprobe', '')
	return fs.existsSync(path.join(ctx.tp, 'CASEPROBE'))
}

tape('\n', test => {
	test.comment('-***- termdb/file specs -***-')
	test.end()
})

tape('validTpFileRequest()', test => {
	test.deepEqual(
		validTpFileRequest({ ...byName('A'), embedder: 'localhost', other: 1 }),
		byName('A'),
		'should return the keys of a request by name'
	)
	test.deepEqual(
		validTpFileRequest({ ...byDsPath('A', 'a/b.json'), embedder: 'localhost' }),
		byDsPath('A', 'a/b.json'),
		'should return the keys of a request by path with a dataset'
	)
	test.deepEqual(
		validTpFileRequest({ ...byPath('a/b.json'), embedder: 'localhost', other: 'image' }),
		byPath('a/b.json'),
		'should return the keys of a request by path alone'
	)
	for (const [input, message] of [
		[undefined, 'invalid request'],
		['a/b.json', 'invalid request'],
		[{}, 'by must be one of name, dsPath, path'],
		[{ file: 'a/b.json' }, 'by must be one of name, dsPath, path'],
		[{ ...byName('A'), by: 'other' }, 'by must be one of name, dsPath, path'],
		[{ ...byName('A'), by: 'constructor' }, 'by must be one of name, dsPath, path'],
		[{ ...byName('A'), by: ['name'] }, 'by must be a non-empty string'],
		[{ by: 'name' }, 'genome must be a non-empty string'],
		[{ by: 'name', genome, dslabel: 'A' }, 'kind must be a non-empty string'],
		[{ ...byName('A'), name: '' }, 'name must be a non-empty string'],
		[{ ...byName('A'), kind: ['matrixPlot'] }, 'kind must be a non-empty string'],
		[{ ...byName('A'), kind: 'other' }, 'kind is not a kind of file'],
		[{ ...byName('A'), kind: 'constructor' }, 'kind is not a kind of file'],
		[{ ...byName('A'), name: 2024 }, 'name must be a non-empty string'],
		[{ ...byName('A'), file: 'a/b.json' }, 'file is not used with by=name'],
		[byPath(''), 'file must be a non-empty string'],
		[{ ...byPath('a/b.json'), file: ['a/b.json'] }, 'file must be a non-empty string'],
		[{ by: 'path' }, 'file must be a non-empty string'],
		[{ ...byPath('a/b.json'), dslabel: 'A' }, 'dslabel is not used with by=path'],
		[{ ...byPath('a/b.json'), genome }, 'genome is not used with by=path'],
		[{ ...byPath('a/b.json'), kind: 'json' }, 'kind is not used with by=path'],
		[{ by: 'path', file: 'a/b.json' }, 'format must be a non-empty string'],
		[{ ...byPath('a/b.json'), format: 'other' }, 'format must be one of json, text, image'],
		[{ ...byPath('a/b.json'), format: 'matrixPlot' }, 'format must be one of json, text, image'],
		[{ ...byPath('a/b.json'), format: ['json'] }, 'format must be a non-empty string'],
		[{ ...byName('A'), format: 'json' }, 'format is not used with by=name'],
		[{ ...byDsPath('A', 'a/b.json'), format: 'json' }, 'format is not used with by=dsPath'],
		[{ by: 'dsPath', file: 'a/b.json', dslabel: 'A' }, 'genome must be a non-empty string'],
		[{ by: 'dsPath', file: 'a/b.json', genome }, 'dslabel must be a non-empty string'],
		[{ ...byDsPath('A', 'a/b.json'), name: 'x' }, 'name is not used with by=dsPath'],
		[{ ...byDsPath('A', 'a/b.json'), dslabel: ['A'] }, 'dslabel must be a non-empty string']
	] as [any, string][])
		test.throws(() => validTpFileRequest(input), new RegExp(message), `should throw for ${JSON.stringify(input)}`)
	test.end()
})

tape('the route has the tpFile middleware, and its own request validator', async test => {
	test.equal(api.endpoint, 'termdb/file', 'should have the endpoint')
	test.deepEqual(
		(api.middlewares || []).map(m => m.protectedRoute),
		['tpFile'],
		'should list the tpFile middleware for all methods'
	)
	test.deepEqual(Object.keys(api.methods).sort(), ['get', 'post'], 'should have the methods')
	const ctx = twoOpen()
	try {
		for (const method of ['get', 'post']) {
			test.equal(
				await answer(ctx, { ...byPath('a/b.json'), genome }, { method }),
				'400 genome is not used with by=path',
				`should respond with status 400 to an invalid ${method} request`
			)
			test.equal(
				await answer(ctx, byName('A'), { method }),
				'200 matrixPlot',
				`should answer a valid ${method} request`
			)
			for (const [query, error] of [
				[{ genome, dslabel: 'A', kind: 'matrixPlot', name: 'm' }, 'by must be one of name, dsPath, path'],
				[{ ...byName('A'), by: 'other' }, 'by must be one of name, dsPath, path'],
				[{ ...byName('A'), kind: 'other' }, 'kind is not a kind of file']
			] as [any, string][]) {
				const res = await call(ctx, query, { method })
				test.deepEqual(
					[res.statusCode, res.body],
					[400, { kind: 'error', error }],
					`should respond with status 400 and an error body to ${method} ${JSON.stringify(query)}`
				)
			}
		}
		test.equal(
			await answer(ctx, { ...byName('A'), by: true }, { method: 'get', originalUrl: '/termdb/file?by=true' }),
			'400 by must be one of name, dsPath, path',
			'should take by=true of a URL as text, which is not a by'
		)
		// a URL value that the server decoded to a number, a boolean or null is taken as the text of the URL
		ctx.genomes[genome].datasets.A.cohort.matrixplots.plots.push(
			...['2024', 'true', 'null', '1e3', '1.0'].map(name => ({ name, file: `a/n${name}.json` }))
		)
		const a = ctx.genomes[genome].datasets.A
		setDsListEntries(a, {}, trackDsFileKeys(a))
		for (const [name, decoded] of [
			['2024', 2024],
			['true', true],
			['null', null],
			['1e3', 1000],
			['1.0', 1]
		] as [string, any][]) {
			ctx.write(`a/n${name}.json`, '{}')
			const originalUrl = `/termdb/file?genome=${genome}&dslabel=A&kind=matrixPlot&name=${name}`
			test.equal(
				await answer(ctx, { ...byName('A'), name: decoded }, { method: 'get', originalUrl }),
				'200 matrixPlot',
				`should take name=${name} of a GET request as text`
			)
		}
		test.equal(
			await answer(
				ctx,
				{ ...byName('A'), name: 2024 },
				{ originalUrl: `/termdb/file?genome=${genome}&dslabel=A&kind=matrixPlot&name=2024` }
			),
			'200 matrixPlot',
			'should take a value of the URL of a POST request as text'
		)
		for (const [name, value] of [
			['2024', 2024],
			['true', true],
			['null', null]
		] as [string, any][])
			test.equal(
				await answer(
					ctx,
					{ ...byName('A'), name: value },
					{
						originalUrl: `/termdb/file?genome=${genome}&dslabel=A&kind=matrixPlot&name=${name}`,
						body: { name: value }
					}
				),
				'400 name must be a non-empty string',
				`should not take name=${name} of the URL for the same value of the body, which is not text`
			)
		ctx.write('a/n1e3.json', '{}')
		test.equal(
			await answer(
				ctx,
				{ ...byName('A'), name: 1000 },
				{ originalUrl: `/termdb/file?name=1e3`, body: { genome, dslabel: 'A', kind: 'matrixPlot' } }
			),
			'200 matrixPlot',
			'should take a value of the URL of a POST request as text when the body does not have the key'
		)
		test.equal(
			await answer(ctx, { ...byName('A'), name: 1000 }, { originalUrl: `/termdb/file?name=1e3`, body: { name: 1000 } }),
			'400 name must be a non-empty string',
			'should not take it when the body has the key'
		)
		test.equal(
			await answer(ctx, { ...byName('A'), name: 2024 }, { originalUrl: `/termdb/file?name=x&name=y` }),
			'400 name must be a non-empty string',
			'should not take a value that the URL has twice'
		)
		test.equal(
			await answer(ctx, { ...byName('A'), name: 2024 }),
			'400 name must be a non-empty string',
			'should not change a value of a request body'
		)
		const res = await call(ctx, { ...byName('A'), extra: { a: 1 }, encoding: 'text' })
		test.deepEqual(res.body, { kind: 'matrixPlot', json: { m: 1 } }, 'should not use another key')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a file of a dataset is sent by name and by path, as the object of its kind', async test => {
	const ctx = twoOpen()
	try {
		test.deepEqual(
			(await call(ctx, byName('A'))).body,
			{ kind: 'matrixPlot', json: { m: 1 } },
			'should send a file by the name of its entry, as JSON'
		)
		test.deepEqual(
			(await call(ctx, byDsPath('A', 'a/m.json'))).body,
			{ kind: 'matrixPlot', json: { m: 1 } },
			'should send the same file by its path with the dataset'
		)
		const plot = ctx.genomes[genome].datasets.A.cohort.matrixplots.plots[0]
		plot.getConfig = (json: any) => ({ from: json.m })
		test.deepEqual(
			(await call(ctx, byName('A'))).body,
			{ kind: 'matrixPlot', json: { from: 1 } },
			'should send what getConfig() of the entry returns for the file, by name'
		)
		test.deepEqual(
			(await call(ctx, byDsPath('A', 'a/m.json'))).body,
			{ kind: 'matrixPlot', json: { m: 1 } },
			'should send the file as it is, by its path'
		)
		plot.getConfig = () => undefined
		test.deepEqual(
			(await call(ctx, byName('A'))).body,
			{ kind: 'matrixPlot', json: { m: 1 } },
			'should send the file as it is when getConfig() returns nothing'
		)
		delete plot.getConfig
		test.deepEqual(
			(await call(ctx, byDsPath('A', 'a/sessions/s.json'))).body,
			{ kind: 'massSession', json: JSON.parse(session('A')) },
			'should send a file of a session folder by its path with the dataset'
		)
		const image = (await call(ctx, byDsPath('A', 'a/img/s1/a.png'))).body
		test.deepEqual(
			{ ...image, src: image.src?.slice(0, 22) },
			{ kind: 'image', src: 'data:image/png;base64,', width: 1, height: 1 },
			'should send a file of an image folder as an image with its size'
		)

		ctx.write('a/sessions/bom.json', '﻿{"a":1}')
		test.deepEqual(
			(await call(ctx, byDsPath('A', 'a/sessions/bom.json'))).body.json,
			{ a: 1 },
			'should parse JSON that starts with a byte order mark'
		)
		ctx.write('a/sessions/bad.json', '{"a":')
		test.equal(
			await answer(ctx, byDsPath('A', 'a/sessions/bad.json')),
			'500 file is not valid JSON',
			'should respond with status 500 for a file that is not JSON'
		)
		ctx.write('a/img/s1/text.png', 'not an image')
		ctx.write('a/img/s1/wide.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="1e999" height="1"/>`)
		for (const file of ['a/img/s1/text.png', 'a/img/s1/wide.svg'])
			test.equal(
				await answer(ctx, byDsPath('A', file)),
				'500 file is not a supported image',
				`should respond with status 500 for ${file}`
			)

		for (const [query, why] of [
			[byName('A', 'none'), 'an unknown name'],
			[byName('A', 'm', 'massSession'), 'a name with another kind'],
			[byName('A', 'constructor'), 'a name that is a key of every object'],
			[byName('none'), 'an unknown dataset'],
			[{ ...byName('A'), genome: 'none' }, 'an unknown genome'],
			[{ ...byName('A'), genome: '__proto__' }, 'a genome that is a key of every object'],
			[byDsPath('constructor', 'a/m.json'), 'a dataset that is a key of every object'],
			[byDsPath('A', 'a/sessions/none.json'), '']
		] as [any, string][])
			test.equal(
				await answer(ctx, query),
				'file' in query && why != 'a dataset that is a key of every object' ? cannotRead : notAvailable,
				`should respond with status 404 for ${why || 'a file that does not exist'}`
			)

		// two entries with the same kind and name
		const a = ctx.genomes[genome].datasets.A
		a.cohort.matrixplots.plots.push({ name: 'm', file: 'a/m2.json' }, { name: 'same', file: 'a/m.json' })
		a.cohort.matrixplots.plots.push({ name: 'same', file: 'a/./m.json' })
		setDsListEntries(a, {}, trackDsFileKeys(a))
		ctx.write('a/m2.json', '{"m":2}')
		test.equal(
			await answer(ctx, byName('A')),
			notAvailable,
			'should not send a name of two entries with different files'
		)
		test.equal(
			await answer(ctx, byName('A', 'same')),
			'200 matrixPlot',
			'should send a name of two entries of one file'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a dataset that a request names adds nothing for a path that it does not declare', async test => {
	const ctx = twoOpen({ whiteListPaths: ['a/', 'b/', 'free/'], files: { 'free/x.json': '{}', 'a/other.json': '{}' } })
	try {
		// under a hand-written entry: as a request by the path alone answers, see byPath()
		for (const [file, expected] of [
			['b/m.json', '200 matrixPlot'],
			['b/sessions/s.json', '200 massSession'],
			['b/img/s1/a.png', '200 image']
		])
			test.equal(
				await answer(ctx, byDsPath('A', file)),
				expected,
				`should send ${file}, of a dataset without a login, as that dataset declares it`
			)
		for (const file of ['free/x.json', 'a/other.json'])
			test.equal(
				await answer(ctx, byDsPath('A', file)),
				notAvailable,
				`should not send ${file}, which no dataset declares for the route, without the format of a request by path`
			)
		test.equal(await answer(ctx, byPath('a/other.json')), '200 json', 'should send such a file by its path alone')
		for (const file of ['a/db', 'a/db/x'])
			test.equal(
				await answer(ctx, byDsPath('A', file)),
				notAvailable,
				`should not send ${file}, which the dataset declares under a key that is not for the route`
			)
		test.equal(await answer(ctx, byDsPath('A', 'a/x.bcf.gz')), illegal, 'should not send a file of a listed extension')
		test.equal(
			await answer(ctx, byDsPath('B', 'b/sessions/s.json')),
			'200 massSession',
			'should send the path for the dataset that declares it'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a path that the path list does not have is not sent, by name or by path', async test => {
	let ctx = twoOpen()
	try {
		for (const file of [
			'a/db',
			'a/other.json',
			'a/sessions/../db',
			'/a/m.json',
			`${serverconfig.tpmasterdir}/a/m.json`,
			'a//m.json',
			'a/./m.json',
			'a/sessions/s.json ',
			'a/sessions/s​.json',
			'a/sessions/\ts.json'
		]) {
			test.equal(
				await answer(ctx, byDsPath('A', file)),
				illegal,
				`should respond with status 400 for "${file}", with the dataset`
			)
			test.equal(await answer(ctx, byPath(file)), illegal, `and without a dataset`)
		}
	} finally {
		ctx.done()
	}

	// a negated entry of the list also rejects a file that is requested by name
	ctx = twoOpen({ whiteListPaths: ['!a'] })
	try {
		for (const query of [
			byName('A'),
			byDsPath('A', 'a/m.json'),
			byDsPath('A', 'a/sessions/s.json'),
			byPath('a/sessions/s.json')
		])
			test.equal(await answer(ctx, query), illegal, `should not send ${JSON.stringify(query)} under a negated entry`)
		test.equal(await answer(ctx, byName('B')), '200 matrixPlot', 'should send a file of the other dataset')
		// the file that is read is a link to a file under the negated entry
		ctx.link('b/sessions/link.json', '../../a/sessions/s.json')
		test.equal(
			await answer(ctx, byDsPath('B', 'b/sessions/link.json')),
			illegal,
			'should not send a link to a file under a negated entry'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a file that no dataset declares is sent without a dataset, as the format of the request', async test => {
	const ctx = twoOpen({
		whiteListPaths: ['free/', 'one/file.txt'],
		files: {
			'free/x.json': '{"x":1}',
			'free/notes.txt': 'notes',
			'free/noext': 'plain',
			'free/sub/a.png': png,
			'free/bad.json': 'not json',
			'free/track.gz': 'gz',
			'one/file.txt': 'one',
			'one/other.txt': 'other'
		}
	})
	try {
		test.deepEqual(
			(await call(ctx, byPath('free/x.json'))).body,
			{ kind: 'json', json: { x: 1 } },
			'should send a .json file as JSON'
		)
		ctx.write('free/upper.JSON', '{"x":2}')
		test.deepEqual((await call(ctx, byPath('free/upper.JSON'))).body.json, { x: 2 }, 'should not regard the case')
		test.deepEqual(
			(await call(ctx, byPath('free/notes.txt'))).body,
			{ kind: 'text', text: 'notes' },
			'should send a .txt file as text'
		)
		test.equal(await answer(ctx, byPath('free/noext')), '200 text', 'should send a file without an extension as text')
		test.equal(await answer(ctx, byPath('free/sub/a.png')), '200 image', 'should send a .png file as an image')
		test.equal(await answer(ctx, byPath('one/file.txt')), '200 text', 'should send a file that is an entry')
		test.equal(await answer(ctx, byPath('one/other.txt')), illegal, 'should not send another file of its folder')
		test.equal(await answer(ctx, byPath('free/bad.json')), '500 file is not valid JSON', 'should not send bad JSON')
		test.deepEqual(
			(await call(ctx, byPath('free/x.json', 'text'))).body,
			{ kind: 'text', text: '{"x":1}' },
			'should send a .json file as text when the request states text'
		)
		test.equal(
			await answer(ctx, byPath('free/notes.txt', 'json')),
			'500 file is not valid JSON',
			'should not send a text file that is not JSON as JSON'
		)
		ctx.write('free/data.txt', '{"x":3}')
		test.deepEqual(
			(await call(ctx, byPath('free/data.txt', 'json'))).body,
			{ kind: 'json', json: { x: 3 } },
			'should send a .txt file as JSON when the request states json'
		)
		for (const format of ['text', 'json'] as const)
			test.equal(
				await answer(ctx, byPath('free/sub/a.png', format)),
				notAvailable,
				`should not send a .png file as ${format}`
			)
		for (const file of ['free/x.json', 'free/notes.txt', 'free/noext'])
			test.equal(await answer(ctx, byPath(file, 'image')), notAvailable, `should not send ${file} as an image`)
		test.equal(await answer(ctx, byPath('free/track.gz')), illegal, 'should not send a file of a listed extension')
		test.equal(await answer(ctx, byPath('free/none.txt')), cannotRead, 'should respond 404 for a missing file')
		test.equal(await answer(ctx, byPath('free')), illegal, 'should not send a folder')
		test.equal(await answer(ctx, byPath('free/sub')), cannotRead, 'should not send a folder under it')
		test.equal(
			await answer(ctx, byPath('freeX/x.json')),
			illegal,
			'should not send a file of a folder that is not listed'
		)
		test.equal(
			await answer(ctx, byDsPath('A', 'free/x.json')),
			notAvailable,
			'should not send the file for a dataset, which does not declare it'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape(
	'a path that a dataset declares is sent under a hand-written entry only for a dataset without a login',
	async test => {
		// a hand-written entry above the folders of the datasets
		const ctx = openAndLogin(undefined, { whiteListPaths: ['open/', 'login/'] })
		try {
			ctx.write('open/tracks/t.json', '{}')
			ctx.write('open/db-wal', 'wal')
			addDsTrackFiles(ctx.genomes[genome].datasets.Open, [{ file: 'open/tracks/t.json' }])
			for (const file of ['login/m.json', 'login/db', 'login/img/s1/a.png', 'login/db/x'])
				test.equal(
					await answer(ctx, byPath(file)),
					notAvailable,
					`should not send ${file}, which a dataset with a login declares`
				)
			for (const [file, expected] of [
				['open/db', '200 text'],
				['open/tracks/t.json', '200 json'],
				['open/db/x', cannotRead]
			])
				test.equal(
					await answer(ctx, byPath(file)),
					expected,
					`should answer for ${file}, which the dataset without a login declares in another way, as for a file of no dataset`
				)
			for (const [file, kind] of [
				['open/m.json', 'matrixPlot'],
				['open/img/s1/a.png', 'image']
			])
				test.equal(
					await answer(ctx, byPath(file)),
					`200 ${kind}`,
					`should send ${file}, which the dataset without a login declares for the route`
				)
			test.equal(
				await answer(ctx, byPath('open/db-wal')),
				'200 text',
				'should send a file of a listed folder that no key of a dataset names'
			)

			// a dataset whose init failed keeps what it declares
			const open = ctx.genomes[genome].datasets.Open
			open.init = { status: 'fatalError' }
			delete ctx.genomes[genome].datasets[open.label]
			test.equal(
				await answer(ctx, byPath('open/m.json')),
				notAvailable,
				'should not send a file of a dataset that failed'
			)
			test.equal(await answer(ctx, byName('Open')), notAvailable, 'should not send it by name either')
			test.equal(await answer(ctx, byPath('open/sessions/s.json')), notAvailable, 'should not send its session file')
		} finally {
			ctx.done()
		}
		test.end()
	}
)

tape('a path under a key that was not type checked is sent only as a file of no dataset', async test => {
	const names = ['access', 'kind', 'login', 'free']
	const ctx = setup({
		datasets: { Open: { isMds3: true }, Login: { isMds3: true } },
		creds: { Login: { termdb: { '*': cred('termdb') } } },
		whiteListPaths: ['extra/'],
		files: Object.fromEntries(names.map(name => [`extra/${name}.json`, '{}']))
	})
	try {
		// keys with an access, or a kind of file, that the tables of src/tpFiles/dsFileKeys.ts cannot have
		const tables: any = {
			fileKeys: { 'other.file': { access: 'other' }, 'plot.file': { access: 'download', kind: 'plot' } }
		}
		const { Open, Login } = ctx.genomes[genome].datasets
		Open.other = { file: 'extra/access.json' }
		Open.plot = { file: 'extra/kind.json' }
		Login.plot = { file: 'extra/login.json' }
		for (const ds of [Open, Login]) setDsListEntries(ds, {}, walkDsFileKeys(ds, tables))
		for (const query of [
			byDsPath('Open', 'extra/access.json'),
			byDsPath('Open', 'extra/kind.json'),
			byPath('extra/login.json'),
			byDsPath('Login', 'extra/login.json')
		])
			test.equal(await answer(ctx, query), notAvailable, `should not send ${JSON.stringify(query)}`)
		// of the dataset without a login, under the hand-written entry: as a file that no dataset has
		for (const query of [byPath('extra/access.json'), byPath('extra/kind.json')])
			test.equal(
				await answer(ctx, query),
				'200 json',
				`should send ${JSON.stringify(query)} as the format of the request`
			)
		test.equal(
			await answer(ctx, byDsPath('Login', 'extra/login.json'), { cookies: login(ctx, 'Login', 'termdb') }),
			notAvailable,
			'nor with the session of its dataset'
		)
		test.equal(await answer(ctx, byPath('extra/free.json')), '200 json', 'should send a file that no dataset has')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a dataDirs of a dataset file is not read', async test => {
	const open = makeDs('open')
	open.dataDirs = ['open', 'more/open']
	const withLogin = makeDs('login')
	withLogin.dataDirs = ['login']
	const ctx = setup({
		datasets: { Open: open, Login: withLogin, Plain: makeDs('plain') },
		creds: { Login: { termdb: { '*': cred('termdb') } } },
		// hand-written entries above the folders of the datasets
		whiteListPaths: ['open/', 'login/', 'more/', 'plain/', 'free/'],
		files: {
			...dsFiles('open', 'Open'),
			...dsFiles('login', 'Login'),
			...dsFiles('plain', 'Plain'),
			'open/db-wal': 'wal',
			'open/notes/readme.json': '{}',
			'more/open/x.txt': 'x',
			'more/other/x.txt': 'x',
			'login/db-wal': 'wal',
			'plain/db-wal': 'wal',
			'free/x.json': '{}'
		}
	})
	try {
		// a file under such a folder that no key declares answers as one under any other listed folder
		for (const [file, expected] of [
			['open/db-wal', '200 text'],
			['open/notes/readme.json', '200 json'],
			['open/none.txt', cannotRead],
			['more/open/x.txt', '200 text'],
			['login/db-wal', '200 text'],
			['plain/db-wal', '200 text'],
			['more/other/x.txt', '200 text'],
			['free/x.json', '200 json']
		]) {
			test.equal(await answer(ctx, byPath(file)), expected, `should answer for ${file} as without the dataDirs`)
			for (const dslabel of ['Open', 'Login', 'Plain']) {
				test.equal(
					await answer(ctx, byDsPath(dslabel, file), { cookies: login(ctx, 'Login', 'termdb') }),
					notAvailable,
					`should not send it for ${dslabel}, which has no key for it, without the format of a request by path`
				)
			}
		}
		test.equal(
			await answer(ctx, byPath('login/db')),
			notAvailable,
			'should not send a path of a key of a dataset with a login'
		)

		// what a key declares is sent as before
		test.equal(await answer(ctx, byName('Open')), '200 matrixPlot', 'should send a file of a key by name')
		test.equal(await answer(ctx, byDsPath('Open', 'open/m.json')), '200 matrixPlot', 'should send it by path')
		test.equal(
			await answer(ctx, byPath('open/sessions/s.json')),
			'200 massSession',
			'should send a session by its path'
		)
		test.equal(await answer(ctx, byDsPath('Open', 'open/img/s1/a.png')), '200 image', 'should send an image')
		test.equal(await answer(ctx, byName('Login')), noSession, 'should require the session of a dataset with a login')
		test.equal(
			await answer(ctx, byName('Login'), { cookies: login(ctx, 'Login', 'termdb') }),
			'200 matrixPlot',
			'should send it with one'
		)
	} finally {
		ctx.done()
	}

	// such a folder is not an entry of the path list
	const own = makeDs('own')
	own.dataDirs = ['own']
	const ctx2 = setup({ datasets: { Own: own }, files: { ...dsFiles('own', 'Own'), 'own/db-wal': 'wal' } })
	try {
		test.equal(await answer(ctx2, byPath('own/db-wal')), illegal, 'should not take such a folder as listed')
		test.equal(await answer(ctx2, byDsPath('Own', 'own/db-wal')), illegal, 'and not for its dataset')
		test.equal(await answer(ctx2, byName('Own')), '200 matrixPlot', 'should send a file of a key')
	} finally {
		ctx2.done()
	}

	// the keys of a dataset were not read
	const ctx3 = setup({
		datasets: {},
		whiteListPaths: ['files/'],
		dsEntries: [
			{ name: 'Failed', jsfile: 'failed.js' },
			{ name: 'Known', jsfile: 'known.js' }
		],
		files: {
			'files/failed/x.json': '{}',
			'files/known/x.json': '{}',
			'files/known-data/x.json': '{}',
			'files/free/x.json': '{}'
		}
	})
	try {
		const failed: any = { isMds3: true, label: 'Failed', genomename: genome }
		const known: any = { isMds3: true, label: 'Known', genomename: genome, dataDirs: ['files/known-data'] }
		for (const ds of [failed, known]) {
			ctx3.genomes[genome].datasets[ds.label] = ds
			setDsListEntries(ds, {}, undefined)
		}
		test.equal(
			await answer(ctx3, byPath('files/failed/x.json')),
			notAvailable,
			'should not send a file of a folder with the name of a dataset whose keys were not read'
		)
		test.equal(
			await answer(ctx3, byPath('files/known-data/x.json')),
			'200 json',
			'should not take a dataDirs of such a dataset as a data folder'
		)
		test.equal(
			await answer(ctx3, byPath('files/known/x.json')),
			notAvailable,
			'should not send a file of a folder with the name of such a dataset, whatever dataDirs it has'
		)
		test.equal(await answer(ctx3, byPath('files/free/x.json')), '200 json', 'should send a file of another folder')
	} finally {
		ctx3.done()
	}
	test.end()
})

tape('the server does not start with a path list entry that is in, or above, a data folder of a dataset', test => {
	// dirs: the data folders of the claims of Own; null for a dataset without claims, with a dataDirs in its file
	const start = (whiteListPaths: string[], dirs: string[] | null = ['files/hg38/own']) => {
		const own = makeDs('files/hg38/own')
		if (!dirs) own.dataDirs = ['files/hg38/own']
		const ctx = setup({
			datasets: { Own: own, Plain: makeDs('files/hg38/plain') },
			whiteListPaths,
			claimsDirs: dirs ? { Own: dirs } : undefined
		})
		try {
			checkListEntriesOfDataDirs(serverconfig)
		} finally {
			ctx.done()
		}
	}
	const message =
		/serverconfig\.whiteListPaths: .* an entry must not be a data folder of a dataset, or be under or above one/
	for (const entry of [
		'files/hg38/own/',
		'files/hg38/own',
		'files/hg38/own/sessions/',
		'files/hg38/own/readme.txt',
		'files/hg38/OWN/tracks/',
		'files/hg38/',
		'files/'
	]) {
		test.throws(() => start(['free/', entry]), message, `should throw for ${entry}`)
	}
	test.throws(
		() => start(['files/hg38/own/a/', 'more/b/'], ['files/hg38/own', 'more']),
		/"files\/hg38\/own\/a\/" and the data folder "files\/hg38\/own\/" of g\/Own, "more\/b\/" and the data folder "more\/" of g\/Own/,
		'should name each entry with the data folder and the dataset'
	)
	for (const entries of [
		[],
		['free/', 'files/hg38/other/', 'files/hg38/own2/', 'files/hg38/plain/', 'files/hg38/plain/sessions/'],
		['!files/hg38/own/'],
		['!files/hg38/own/sessions'],
		// the entry that stands for every path is not a path
		['ALLOW_ALL_TP_PATHS']
	]) {
		test.doesNotThrow(() => start(entries), `should not throw for ${JSON.stringify(entries)}`)
	}
	test.doesNotThrow(
		() => start(['files/hg38/own/', 'files/'], null),
		'should not throw for an entry over the folder of a dataset without claims, whatever dataDirs its file has'
	)
	test.doesNotThrow(
		() => start(['files/hg38/own/'], []),
		'should not throw for a dataset whose claims have no data folder'
	)
	test.end()
})

tape('a session file by its path alone is sent as its folder is declared', async test => {
	const ctx = openAndLogin()
	try {
		test.deepEqual(
			(await call(ctx, byPath('open/sessions/s.json'))).body,
			{ kind: 'massSession', json: JSON.parse(session('Open')) },
			'should send a session of a dataset without a credential'
		)
		test.equal(await answer(ctx, byPath('open/sessions/s.json'), { method: 'get' }), '200 massSession', 'should by GET')
		for (const format of ['text', 'image'] as const)
			test.equal(
				await answer(ctx, byPath('open/sessions/s.json', format)),
				notAvailable,
				`should not send a session as ${format}`
			)
		ctx.write('open/sessions/bom.json', '﻿' + session('Open'))
		test.equal(await answer(ctx, byPath('open/sessions/bom.json')), '200 massSession', 'should read a byte order mark')

		// a session that names a dataset which does not declare its folder
		ctx.write('open/sessions/other.json', session('Login'))
		ctx.write('login/sessions/other.json', session('Open'))
		test.equal(
			await answer(ctx, byPath('open/sessions/other.json'), { cookies: login(ctx, 'Login', 'termdb') }),
			'200 massSession',
			'should send a file of a folder of a dataset without a login, whatever dataset its content names'
		)
		test.equal(
			await answer(ctx, byPath('login/sessions/other.json')),
			notAvailable,
			'should not send a session of a login dataset that names a dataset without a credential'
		)
		ctx.auth.sessions.clear()

		// in a folder of a dataset without a login, the content is not read to find a dataset
		for (const [name, content, expected] of [
			['terms', JSON.stringify({ vocab: { terms: [] } }), '200 massSession'],
			['noVocab', '{"plots":[]}', '200 massSession'],
			['vocabText', '{"vocab":"Open"}', '200 massSession'],
			['noDslabel', JSON.stringify({ vocab: { genome } }), '200 massSession'],
			['unknownDs', JSON.stringify({ vocab: { genome, dslabel: 'none' } }), '200 massSession'],
			['unknownGenome', JSON.stringify({ vocab: { genome: 'none', dslabel: 'Open' } }), '200 massSession'],
			['protoDs', JSON.stringify({ vocab: { genome, dslabel: 'constructor' } }), '200 massSession'],
			['dsArray', JSON.stringify({ vocab: { genome, dslabel: ['Open'] } }), '200 massSession'],
			['notJson', 'vocab', '500 file is not valid JSON'],
			['empty', '', '500 file is not valid JSON'],
			['null', 'null', '200 massSession']
		]) {
			ctx.write(`open/sessions/${name}.json`, content)
			test.equal(
				await answer(ctx, byPath(`open/sessions/${name}.json`)),
				expected,
				`should answer as for any file of the folder, whatever dataset the content names: ${name}`
			)
		}
		test.equal(await answer(ctx, byPath('open/sessions/none.json')), cannotRead, 'should respond so for no file')

		// before the session of a dataset is known, every file that is not sent has the same response
		ctx.write('login/sessions/notJson.json', 'vocab')
		ctx.write('login/sessions/noVocab.json', '{"plots":[]}')
		ctx.link('login/sessions/linkToNone.json', 'none.json')
		for (const name of ['none', 'notJson', 'noVocab', 'other', 'linkToNone']) {
			const res = await call(ctx, byPath(`login/sessions/${name}.json`))
			test.deepEqual(
				[res.statusCode, res.body],
				[404, { kind: 'error', error: 'file is not available' }],
				`should respond in the same way in a folder of a dataset with a credential: ${name}`
			)
		}

		// path spellings
		for (const file of [
			'open/sessions//s.json',
			'./open/sessions/s.json',
			'open/sessions/s.json/',
			'open/./sessions/s.json'
		]) {
			test.equal(await answer(ctx, byPath(file)), illegal, `should not take another spelling of the path: ${file}`)
			test.equal(await answer(ctx, byDsPath('Open', file)), illegal, 'and not with the dataset')
		}

		// a dataset of the same name in another genome
		const other = makeDs('open')
		other.label = 'Open'
		other.genomename = 'g2'
		ctx.genomes.g2 = { datasets: { Open: other } }
		ctx.write('open/sessions/g2.json', JSON.stringify({ vocab: { genome: 'g2', dslabel: 'Open' } }))
		test.equal(
			await answer(ctx, byPath('open/sessions/g2.json')),
			'200 massSession',
			'should send a file of the folder that names a dataset of another genome, as any file of the folder'
		)
		delete ctx.genomes.g2

		// a session of a dataset with a credential
		const res = await call(ctx, byPath('login/sessions/s.json'))
		test.equal(res.statusCode, 401, 'should respond with status 401 without the session of the dataset that it names')
		test.equal(res.body.kind, 'loginRequired', 'should respond that a login is required')
		test.equal(res.body.dslabel, 'Login', 'should name the dataset to log in to')
		test.equal(res.body.json, undefined, 'should not send the content')
		test.equal(
			await answer(ctx, byPath('login/sessions/s.json'), { cookies: login(ctx, 'Login', 'termdb') }),
			'200 massSession',
			'should send it with the session of the dataset'
		)
		ctx.auth.sessions.clear()
		test.equal(
			await answer(ctx, byPath('login/sessions/s.json'), { cookies: login(ctx, 'Open', 'termdb') }),
			noSession,
			'should not send it with a session of another dataset'
		)
		ctx.auth.sessions.clear()

		// only a file of a session folder is read to find a dataset
		for (const [file, expected] of [
			['login/m.json', notAvailable],
			// as the kind of file that its dataset declares
			['open/m.json', '200 matrixPlot'],
			['open/img/s1/a.png', '500 file is not a supported image']
		]) {
			ctx.write(file, session('Open'))
			test.equal(await answer(ctx, byPath(file)), expected, `should not send ${file} as a session`)
		}
	} finally {
		ctx.done()
	}

	// a session that names a dataset which declares the file as another kind
	const two = twoOpen()
	try {
		const b = two.genomes[genome].datasets.B
		b.cohort.matrixplots.plots.push({ name: 'inA', file: 'a/sessions/forB.json' })
		setDsListEntries(b, {}, trackDsFileKeys(b))
		two.write('a/sessions/forB.json', session('B'))
		test.equal(
			await answer(two, byPath('a/sessions/forB.json')),
			notAvailable,
			'should not send a session for a dataset that declares the file as another kind'
		)
		test.equal(
			await answer(two, byName('B', 'inA')),
			'200 matrixPlot',
			'should send that file by its name for that dataset'
		)
	} finally {
		two.done()
	}
	test.end()
})

tape('a dataset with a credential requires a session, however the file is requested', async test => {
	const ctx = openAndLogin()
	try {
		const requests: [any, string][] = [
			[byName('Login'), 'matrixPlot'],
			[byDsPath('Login', 'login/m.json'), 'matrixPlot'],
			[byDsPath('Login', 'login/sessions/s.json'), 'massSession'],
			[byDsPath('Login', 'login/img/s1/a.png'), 'image'],
			[byPath('login/sessions/s.json'), 'massSession']
		]
		for (const [query, kind] of requests) {
			const label = JSON.stringify(query)
			const res = await call(ctx, query)
			test.deepEqual(
				[res.statusCode, res.body],
				[401, { kind: 'loginRequired', error: 'unestablished or expired browser session', dslabel: 'Login' }],
				`should respond with status 401 and the dataset, without a session: ${label}`
			)
			test.equal(
				await answer(ctx, query, { cookies: login(ctx, 'Login', 'termdb') }),
				`200 ${kind}`,
				'and send it with one'
			)
			ctx.auth.sessions.clear()
			test.equal(
				await answer(ctx, query, { cookies: login(ctx, 'Open', 'termdb') }),
				noSession,
				'not with one of another dataset'
			)
			ctx.auth.sessions.clear()
			test.equal(
				await answer(ctx, query, { cookies: login(ctx, 'Login', 'burden') }),
				noSession,
				'not with one of another route'
			)
			ctx.auth.sessions.clear()
			const cookies = login(ctx, 'Login', 'termdb')
			ctx.auth.sessions.get('Login').get('session-Login-termdb').ip = '10.0.0.1'
			test.equal((await call(ctx, query, { cookies })).statusCode, 401, 'not with a session of another address')
			ctx.auth.sessions.clear()
		}

		// without a session, the response does not tell whether a file of the dataset exists
		test.equal(
			await answer(ctx, byDsPath('Login', 'login/sessions/none.json')),
			noSession,
			'should respond 401 for no file'
		)
		test.equal(
			await answer(ctx, byDsPath('Login', 'login/other.json')),
			illegal,
			'should respond 400 for a path not listed'
		)

		// the dataset without a credential
		for (const query of [byName('Open'), byDsPath('Open', 'open/sessions/s.json'), byPath('open/sessions/s.json')])
			test.equal((await call(ctx, query)).statusCode, 200, `should send without a session: ${JSON.stringify(query)}`)

		// naming the dataset without a credential does not send a file of the other one
		for (const file of ['login/m.json', 'login/sessions/s.json', 'login/openSessions/s.json'])
			test.equal(
				await answer(ctx, byDsPath('Open', file)),
				notAvailable,
				`should not send ${file} for the open dataset`
			)
	} finally {
		ctx.done()
	}

	// an embedder for which the dataset has no credential is not allowed a login
	const forbidden = openAndLogin({ termdb: { 'portal.org': cred('termdb'), '*': { type: 'forbidden' } } })
	try {
		for (const query of [byPath('login/openSessions/s.json'), byDsPath('Login', 'login/openSessions/s.json')]) {
			test.equal(
				await answer(forbidden, query),
				'403 no credentials set up for this embedder',
				`should respond with status 403 in a folder with skipLogin: ${JSON.stringify(query)}`
			)
			test.equal(
				await answer(forbidden, { ...query, embedder: 'portal.org' }),
				'200 massSession',
				'should send it without a session for an embedder that the dataset allows'
			)
		}
		for (const query of [
			byName('Login'),
			byDsPath('Login', 'login/sessions/s.json'),
			byPath('login/sessions/s.json')
		]) {
			const res = await call(forbidden, query, { cookies: login(forbidden, 'Login', 'termdb') })
			test.deepEqual(
				[res.statusCode, res.body],
				[403, { kind: 'error', error: 'no credentials set up for this embedder' }],
				`should respond with status 403, without the dataset: ${JSON.stringify(query)}`
			)
		}
		test.equal(
			await answer(
				forbidden,
				{ ...byName('Login'), embedder: 'portal.org' },
				{ cookies: login(forbidden, 'Login', 'termdb') }
			),
			'200 matrixPlot',
			'should send the file for the embedder of the credential, with a session'
		)
		test.equal(
			(await call(forbidden, { ...byName('Login'), embedder: ['portal.org'] })).statusCode,
			401,
			'should respond with status 401 for an embedder that is not a string'
		)

		// the embedder is compared as a host in one spelling
		for (const embedder of ['PORTAL.org', 'portal.org:443', 'portal.org.', 'Portal.Org.:3000']) {
			test.equal(
				await answer(forbidden, { ...byPath('login/openSessions/s.json'), embedder }),
				'200 massSession',
				`should send a file of a folder with skipLogin for embedder='${embedder}'`
			)
			test.equal(
				await answer(forbidden, { ...byName('Login'), embedder }, { cookies: login(forbidden, 'Login', 'termdb') }),
				'200 matrixPlot',
				`should send the file with a session for embedder='${embedder}'`
			)
		}
		for (const embedder of ['*', '*.org', 'portal.org/x', 'https://portal.org', 'portal..org']) {
			for (const query of [byPath('login/openSessions/s.json'), byName('Login')]) {
				const res = await call(forbidden, { ...query, embedder }, { cookies: login(forbidden, 'Login', 'termdb') })
				test.notEqual(res.statusCode, 200, `should not send for embedder='${embedder}': ${JSON.stringify(query)}`)
			}
		}

		// a file of the folder with skipLogin that is reached by a link in a folder of another dataset
		forbidden.link('open/sessions/toLoginOpen.json', '../../login/openSessions/s.json')
		const linked = byDsPath('Open', 'open/sessions/toLoginOpen.json')
		test.equal(await answer(forbidden, linked), cannotRead, 'should not send it by a link for another dataset')
		test.equal(
			await answer(forbidden, { ...linked, embedder: 'portal.org' }),
			cannotRead,
			'should not send it by the link for an embedder that the dataset allows either'
		)

		// the credentials of the dataset cannot be read
		const getMatched = forbidden.auth.getMatchedDsEntries
		forbidden.auth.getMatchedDsEntries = () => {
			throw 'spec: no credentials'
		}
		try {
			test.equal(
				(await call(forbidden, { ...byPath('login/openSessions/s.json'), embedder: 'portal.org' })).statusCode,
				403,
				'should respond with status 403 in a folder with skipLogin when the embedder cannot be checked'
			)
		} finally {
			forbidden.auth.getMatchedDsEntries = getMatched
		}
	} finally {
		forbidden.done()
	}
	test.end()
})

tape('every credential of a dataset that applies to the route requires a session', async test => {
	const requests = [byName('Login'), byDsPath('Login', 'login/sessions/s.json'), byPath('login/sessions/s.json')]

	// one credential, under each route key that applies
	for (const route of [
		'termdb',
		'/**',
		'*',
		'/termdb/**',
		'/termdb/file',
		'/termdb/*',
		'**',
		'/*/**',
		'/TERMDB/FILE'
	]) {
		const ctx = openAndLogin({ [route]: { '*': cred(route) } })
		try {
			for (const query of requests) {
				const label = `${JSON.stringify(query)} with a credential under "${route}"`
				test.equal(await answer(ctx, query), noSession, `should require a session: ${label}`)
				test.equal(
					(await call(ctx, query, { cookies: login(ctx, 'Login', route) })).statusCode,
					200,
					'and send with it'
				)
				ctx.auth.sessions.clear()
			}
		} finally {
			ctx.done()
		}
	}

	// a credential of another route does not apply: the dataset has a login, and none for this route
	const noCredential = '403 no credentials set up for this embedder'
	for (const route of ['burden', '/burden/**', '/termdb/matrix', '/textfile']) {
		const ctx = openAndLogin({ [route]: { '*': cred(route) } })
		try {
			for (const query of requests) {
				const label = `${JSON.stringify(query)} with only a credential under "${route}"`
				test.equal(await answer(ctx, query), noCredential, `should respond with status 403: ${label}`)
				test.equal(
					await answer(ctx, query, { cookies: login(ctx, 'Login', route) }),
					noCredential,
					'also with the session of that credential'
				)
				ctx.auth.sessions.clear()
			}
			test.equal(
				await answer(ctx, byPath('login/m.json')),
				notAvailable,
				`should not send a file of the dataset without a dataset, with only a credential under "${route}"`
			)
			test.equal(
				await answer(ctx, byDsPath('Open', 'login/m.json')),
				notAvailable,
				'nor for the dataset without a credential'
			)
			for (const query of [byDsPath('Login', 'login/openSessions/s.json'), byPath('login/openSessions/s.json')])
				test.equal(
					await answer(ctx, query),
					'200 massSession',
					`should send a file of a folder with skipLogin: ${JSON.stringify(query)}`
				)
			for (const query of [byName('Open'), byDsPath('Open', 'open/m.json'), byPath('open/m.json')])
				test.equal(
					await answer(ctx, query),
					'200 matrixPlot',
					`should send a file of the dataset without a credential: ${JSON.stringify(query)}`
				)
		} finally {
			ctx.done()
		}
	}

	// a termdb key without entries, and a credential for all routes
	let ctx = openAndLogin({ termdb: {}, '/**': { '*': cred('/**') } })
	try {
		for (const query of requests) {
			test.equal(
				await answer(ctx, query),
				noSession,
				`should require the credential for all routes: ${JSON.stringify(query)}`
			)
			test.equal((await call(ctx, query, { cookies: login(ctx, 'Login', '/**') })).statusCode, 200, 'and send with it')
			ctx.auth.sessions.clear()
		}
	} finally {
		ctx.done()
	}

	// a termdb credential and one for all routes: a session for each
	ctx = openAndLogin({ termdb: { '*': cred('termdb') }, '/**': { '*': cred('/**') } })
	try {
		for (const query of requests) {
			const label = JSON.stringify(query)
			for (const route of ['termdb', '/**']) {
				test.equal(
					await answer(ctx, query, { cookies: login(ctx, 'Login', route) }),
					noSession,
					`should not send with only the session of "${route}": ${label}`
				)
				ctx.auth.sessions.clear()
			}
			test.equal(
				(await call(ctx, query, { cookies: login(ctx, 'Login', 'termdb', '/**') })).statusCode,
				200,
				`should send with a session for each: ${label}`
			)
			ctx.auth.sessions.clear()
		}
	} finally {
		ctx.done()
	}

	// credentials by a pattern of the dataset name, and for every dataset
	for (const dsKey of ['Log*', '*']) {
		ctx = setup({
			datasets: { Login: makeDs('login') },
			files: dsFiles('login', 'Login'),
			creds: { [dsKey]: { termdb: { '*': cred('termdb') } } }
		})
		try {
			for (const query of requests)
				test.equal(
					await answer(ctx, query),
					noSession,
					`should require a credential under "${dsKey}": ${JSON.stringify(query)}`
				)
		} finally {
			ctx.done()
		}
	}
	test.end()
})

tape('a folder with skipLogin: true is sent without the session of its dataset', async test => {
	const ctx = openAndLogin()
	try {
		for (const query of [byDsPath('Login', 'login/openSessions/s.json'), byPath('login/openSessions/s.json')])
			test.equal(await answer(ctx, query), '200 massSession', `should send without a session: ${JSON.stringify(query)}`)
		test.equal(
			await answer(ctx, byPath('login/sessions/s.json')),
			noSession,
			'should keep the login of the other folder'
		)
		test.equal(await answer(ctx, byName('Login')), noSession, 'should keep the login of a file by name')
		ctx.write('login/openSessions/other.json', session('Open'))
		test.equal(
			await answer(ctx, byPath('login/openSessions/other.json')),
			notAvailable,
			'should not send a session of the folder that names another dataset'
		)
		test.equal(
			await answer(ctx, byDsPath('Open', 'login/openSessions/s.json')),
			notAvailable,
			'should not send a file of the folder for another dataset'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a path of a dataset with a login and of one without is not sent', async test => {
	const shared = (dir: string) => {
		const ds = makeDs(dir)
		ds.cohort.matrixplots.plots.push({ name: 'shared', file: 'shared/m.json' })
		ds.cohort.massSessionDirs.push({ dir: 'shared/sessions' })
		return ds
	}
	const files = {
		'shared/m.json': '{}',
		'shared/sessions/open.json': session('Open'),
		'shared/sessions/login.json': session('Login'),
		'shared/sessions/other.json': session('Other')
	}
	// the dataset Other has the same credential as Login
	let ctx = setup({
		datasets: { Open: shared('open'), Login: shared('login'), Other: shared('other') },
		files: { ...files, ...dsFiles('open', 'Open'), ...dsFiles('login', 'Login') },
		creds: { Login: { termdb: { '*': cred('termdb') } }, Other: { termdb: { '*': cred('termdb') } } }
	})
	try {
		const cookies = { ...login(ctx, 'Login', 'termdb'), ...login(ctx, 'Other', 'termdb') }
		for (const query of [
			byName('Open', 'shared'),
			byName('Login', 'shared'),
			byDsPath('Open', 'shared/m.json'),
			byDsPath('Login', 'shared/m.json'),
			byDsPath('Open', 'shared/sessions/open.json'),
			byDsPath('Login', 'shared/sessions/login.json'),
			byPath('shared/sessions/open.json'),
			byPath('shared/sessions/login.json')
		])
			test.equal(await answer(ctx, query, { cookies }), notAvailable, `should not send ${JSON.stringify(query)}`)
		test.equal(await answer(ctx, byName('Open')), '200 matrixPlot', 'should send a file that only one dataset declares')
		const messages = reportSharedTpFiles(ctx.auth)
		test.deepEqual(
			messages.map(m => m.split(' is also')[0] + ' / ' + m.split('declared by ')[1].split(',')[0]).sort(),
			[
				'g/Login: "shared/m.json" / g/Open',
				'g/Login: "shared/sessions" / g/Open',
				'g/Open: "shared/m.json" / g/Login',
				'g/Open: "shared/m.json" / g/Other',
				'g/Open: "shared/sessions" / g/Login',
				'g/Open: "shared/sessions" / g/Other',
				'g/Other: "shared/m.json" / g/Open',
				'g/Other: "shared/sessions" / g/Open'
			],
			'should report each such path for each pair of datasets when the server starts'
		)
	} finally {
		ctx.done()
	}

	// two datasets with a credential: the login of the dataset of the request
	ctx = setup({
		datasets: { Login: shared('login'), Other: shared('other') },
		files,
		creds: { Login: { termdb: { '*': cred('termdb') } }, Other: { termdb: { '*': cred('termdb') } } }
	})
	try {
		const cookies = login(ctx, 'Login', 'termdb')
		test.equal(
			await answer(ctx, byName('Login', 'shared'), { cookies }),
			'200 matrixPlot',
			'should send for the dataset of the session'
		)
		test.equal(await answer(ctx, byName('Other', 'shared'), { cookies }), noSession, 'should not for the other dataset')
		test.equal(
			await answer(ctx, byPath('shared/sessions/login.json'), { cookies }),
			'200 massSession',
			'should send its session'
		)
		test.equal(await answer(ctx, byPath('shared/sessions/other.json'), { cookies }), noSession, 'should not the other')
		test.deepEqual(reportSharedTpFiles(ctx.auth), [], 'should report nothing')
	} finally {
		ctx.done()
	}

	// two datasets without a credential
	ctx = setup({
		datasets: { A: shared('a'), B: shared('b') },
		files: { ...files, 'shared/sessions/a.json': session('A') }
	})
	try {
		test.equal(await answer(ctx, byName('A', 'shared')), '200 matrixPlot', 'should send a path of two open datasets')
		test.equal(await answer(ctx, byPath('shared/sessions/a.json')), '200 massSession', 'should send its session')
	} finally {
		ctx.done()
	}

	// a folder that one dataset sends without its login, and that a dataset without a credential declares
	const open = makeDs('open')
	open.cohort.massSessionDirs.push({ dir: 'login/openSessions' })
	ctx = setup({
		datasets: { Open: open, Login: makeDs('login') },
		files: dsFiles('login', 'Login'),
		creds: { Login: { termdb: { '*': cred('termdb') } } }
	})
	try {
		test.equal(
			await answer(ctx, byPath('login/openSessions/s.json')),
			'200 massSession',
			'should send a path that neither dataset sends only with a login'
		)
		test.deepEqual(reportSharedTpFiles(ctx.auth), [], 'should report nothing')
	} finally {
		ctx.done()
	}

	// the same folder, when the dataset with the credential does not allow the embedder
	const alsoOpen = makeDs('open')
	alsoOpen.cohort.massSessionDirs.push({ dir: 'login/openSessions' })
	ctx = setup({
		datasets: { Open: alsoOpen, Login: makeDs('login') },
		files: dsFiles('login', 'Login'),
		creds: { Login: { termdb: { 'portal.org': cred('termdb'), '*': { type: 'forbidden' } } } }
	})
	try {
		const query = byDsPath('Open', 'login/openSessions/s.json')
		test.equal(await answer(ctx, query), notAvailable, 'should not send it for the dataset without a credential')
		test.equal(
			await answer(ctx, { ...query, embedder: 'portal.org' }),
			'200 massSession',
			'should send it for an embedder that the other dataset allows'
		)
	} finally {
		ctx.done()
	}

	// two datasets with the same paths, and a credential for another embedder each
	const forEmbedder = (embedder: string) => ({ termdb: { [embedder]: cred('termdb'), '*': { type: 'forbidden' } } })
	ctx = setup({
		datasets: { Login: makeDs('login'), Other: makeDs('login') },
		files: dsFiles('login', 'Login'),
		creds: { Login: forEmbedder('a.org'), Other: forEmbedder('b.org') }
	})
	try {
		test.equal(
			await answer(ctx, { ...byName('Login'), embedder: 'a.org' }, { cookies: login(ctx, 'Login', 'termdb') }),
			'200 matrixPlot',
			'should send a path that both send with a login, with the login of the dataset of the request'
		)
		test.equal(
			await answer(ctx, { ...byDsPath('Login', 'login/openSessions/s.json'), embedder: 'a.org' }),
			notAvailable,
			'should not send a path that both send without a login for an embedder that the other does not allow'
		)
	} finally {
		ctx.done()
	}

	// two datasets with the same paths; one has a credential for one embedder only, and none for the others,
	// as in credentials that were not validated: validateDsCredentials() adds a forbidden '*' entry
	const forOneEmbedder = { termdb: { 'a.org': cred('termdb') } }
	ctx = setup({
		datasets: { Login: makeDs('login'), Other: makeDs('login') },
		files: dsFiles('login', 'Login'),
		creds: { Login: forOneEmbedder, Other: { termdb: { '*': cred('termdb') } } }
	})
	try {
		for (const query of [byName('Login'), byDsPath('Login', 'login/sessions/s.json'), byPath('login/sessions/s.json')])
			test.equal(
				await answer(ctx, { ...query, embedder: 'e.org' }),
				notAvailable,
				`should not send a path for an embedder for which only the other dataset has a credential: ${JSON.stringify(
					query
				)}`
			)
		test.equal(
			await answer(ctx, { ...byName('Login'), embedder: 'a.org' }),
			noSession,
			'should ask for the login for the embedder of the credential'
		)
		test.equal(
			await answer(ctx, { ...byName('Login'), embedder: 'a.org' }, { cookies: login(ctx, 'Login', 'termdb') }),
			'200 matrixPlot',
			'should send it with that login'
		)
	} finally {
		ctx.done()
	}
	ctx = setup({
		datasets: { Login: makeDs('login'), Other: makeDs('login') },
		files: dsFiles('login', 'Login'),
		creds: { Login: forOneEmbedder, Other: { termdb: { 'b.org': cred('termdb') } } }
	})
	try {
		test.equal(
			await answer(ctx, { ...byName('Login'), embedder: 'e.org' }),
			'403 no credentials set up for this embedder',
			'should not send a path for an embedder for which neither dataset has a credential'
		)
	} finally {
		ctx.done()
	}

	// two datasets with a credential, and a folder that only one of them sends without the login
	const withFolder = (dir: string, more: any = {}) => {
		const ds = makeDs(dir)
		ds.cohort.massSessionDirs.push({ dir: 'login/openSessions', ...more })
		return ds
	}
	ctx = setup({
		datasets: { Login: makeDs('login'), Other: withFolder('other') },
		files: { ...dsFiles('login', 'Login'), ...dsFiles('other', 'Other') },
		creds: { Login: { termdb: { '*': cred('termdb') } }, Other: { termdb: { '*': cred('termdb') } } }
	})
	try {
		const query = byDsPath('Login', 'login/openSessions/s.json')
		test.equal(await answer(ctx, query), notAvailable, 'should not send a file of that folder')
		test.equal(
			await answer(ctx, query, { cookies: login(ctx, 'Login', 'termdb') }),
			notAvailable,
			'should not send it with the login of the dataset that sends it without one'
		)
	} finally {
		ctx.done()
	}

	// three datasets send a folder without a login, and the last one does not allow the embedder
	ctx = setup({
		datasets: { Login: makeDs('login'), Open: withFolder('open'), Other: withFolder('other', { skipLogin: true }) },
		files: { ...dsFiles('login', 'Login'), ...dsFiles('open', 'Open'), ...dsFiles('other', 'Other') },
		creds: { Login: { termdb: { '*': cred('termdb') } }, Other: forEmbedder('z.org') }
	})
	try {
		const query = byDsPath('Login', 'login/openSessions/s.json')
		test.equal(await answer(ctx, query), notAvailable, 'should not send it for that embedder')
		test.equal(await answer(ctx, { ...query, embedder: 'z.org' }), '200 massSession', 'should send it for another')
	} finally {
		ctx.done()
	}

	// two datasets with the same paths and the same credential: the answer of one dataset alone
	ctx = setup({
		datasets: { Login: makeDs('login'), Other: makeDs('login') },
		files: dsFiles('login', 'Login'),
		creds: { Login: forEmbedder('portal.org'), Other: forEmbedder('portal.org') }
	})
	try {
		for (const query of [byName('Login'), byDsPath('Login', 'login/openSessions/s.json')])
			test.equal(
				await answer(ctx, query),
				'403 no credentials set up for this embedder',
				`should respond with status 403 for an embedder that neither allows: ${JSON.stringify(query)}`
			)
		test.equal(
			await answer(ctx, { ...byDsPath('Login', 'login/openSessions/s.json'), embedder: 'portal.org' }),
			'200 massSession',
			'should send it for the embedder that both allow'
		)
	} finally {
		ctx.done()
	}

	// a folder that a dataset with a credential sends without the login, in a session folder of a dataset without one
	const outer = makeDs('open')
	outer.cohort.massSessionDirs.push({ dir: 'both' })
	const inner = makeDs('login')
	inner.cohort.massSessionDirs.push({ dir: 'both/open', skipLogin: true }, { dir: 'both/login' })
	ctx = setup({
		datasets: { Open: outer, Login: inner },
		files: {
			'both/s.json': session('Open'),
			'both/open/s.json': session('Login'),
			'both/login/s.json': session('Login')
		},
		creds: { Login: { termdb: { '*': cred('termdb') } } }
	})
	try {
		test.equal(await answer(ctx, byPath('both/s.json')), '200 massSession', 'should send a file of the outer folder')
		test.equal(await answer(ctx, byPath('both/open/s.json')), '200 massSession', 'should send a file of the inner one')
		test.equal(
			await answer(ctx, byPath('both/login/s.json'), { cookies: login(ctx, 'Login', 'termdb') }),
			notAvailable,
			'should not send a file of an inner folder that requires the login'
		)
		test.deepEqual(
			reportSharedTpFiles(ctx.auth).map(m => m.split(' is also')[0]),
			['g/Open: "both/login"', 'g/Login: "both/login"'],
			'should report only the folder that is not sent'
		)
	} finally {
		ctx.done()
	}

	// a dataset with a credential of the route, and one, Other, with only a credential of another route
	ctx = setup({
		datasets: { Open: makeDs('open'), Login: shared('login'), Other: shared('other') },
		files: { ...files, ...dsFiles('open', 'Open'), ...dsFiles('login', 'Login'), ...dsFiles('other', 'Other') },
		creds: { Login: { termdb: { '*': cred('termdb') } }, Other: { burden: { '*': cred('burden') } } }
	})
	try {
		const cookies = { ...login(ctx, 'Login', 'termdb'), ...login(ctx, 'Other', 'burden') }
		for (const query of [
			byName('Login', 'shared'),
			byName('Other', 'shared'),
			byDsPath('Login', 'shared/m.json'),
			byPath('shared/m.json'),
			byPath('shared/sessions/login.json'),
			byPath('shared/sessions/other.json')
		])
			test.equal(
				await answer(ctx, query, { cookies }),
				notAvailable,
				`should not send a path of both, with the sessions: ${JSON.stringify(query)}`
			)
		test.equal(
			await answer(ctx, byName('Login'), { cookies }),
			'200 matrixPlot',
			'should send a file of only the first'
		)
		// a file of the dataset Other by a link in a folder of another dataset
		ctx.link('open/sessions/toOther.json', '../../other/sessions/s.json')
		ctx.link('login/sessions/toOther.json', '../../other/sessions/s.json')
		for (const dslabel of ['Open', 'Login'])
			test.equal(
				await answer(ctx, byDsPath(dslabel, `${dslabel.toLowerCase()}/sessions/toOther.json`), { cookies }),
				cannotRead,
				`should not send a file of the second by a link of ${dslabel}`
			)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('the path on disk is checked when it differs from the requested path', async test => {
	const ctx = openAndLogin(undefined, { whiteListPaths: ['free/'] })
	try {
		ctx.write('free/x.json', '{"free":1}')
		ctx.write('undeclared/x.json', '{"undeclared":1}')
		const cookies = login(ctx, 'Login', 'termdb')

		// links in a session folder of the dataset without a credential
		ctx.link('open/sessions/toDb.json', '../db')
		ctx.link('open/sessions/toPlot.json', '../m.json')
		ctx.link('open/sessions/toSession.json', 's.json')
		ctx.link('open/sessions/toOpenFolder.json', '../openSessions/s.json')
		ctx.link('open/sessions/toLogin.json', '../../login/sessions/s.json')
		ctx.link('open/sessions/toLoginOpen.json', '../../login/openSessions/s.json')
		ctx.link('open/sessions/toLoginDb.json', '../../login/db')
		ctx.link('open/sessions/toUndeclared.json', '../../undeclared/x.json')
		ctx.link('open/sessions/toNone.json', '../../undeclared/none.json')
		const inOpen = (name: string) => answer(ctx, byDsPath('Open', `open/sessions/${name}.json`), { cookies })
		// the file on disk is one of a dataset without a login: sent as the path of the request is declared
		test.equal(
			await inOpen('toDb'),
			'500 file is not valid JSON',
			'should read a link to a file of another key of the dataset as a session'
		)
		test.equal(await inOpen('toPlot'), '200 massSession', 'should send a link to a file of another kind of the dataset')
		test.equal(await inOpen('toOpenFolder'), '200 massSession', 'should send a link to another folder of the dataset')
		test.equal(await inOpen('toSession'), '200 massSession', 'should send a link to a file that is declared the same')
		test.equal(await inOpen('toLogin'), cannotRead, 'should not send a link to a file of a dataset with a login')
		test.equal(await inOpen('toLoginDb'), cannotRead, 'should not send a link to a file of any key of that dataset')
		test.equal(
			await inOpen('toLoginOpen'),
			cannotRead,
			'should not send a link to a file that the dataset with a login sends without it'
		)
		test.equal(await inOpen('toUndeclared'), '200 massSession', 'should send a link to a file that no dataset declares')
		test.equal(await inOpen('toNone'), cannotRead, 'should respond as for a missing file for a link to no file')
		test.equal(await inOpen('none'), cannotRead, 'which is the response for a missing file')

		// by name: the file of the entry is a link
		const openDs = ctx.genomes[genome].datasets.Open
		openDs.cohort.matrixplots.plots.push(
			{ name: 'toLogin', file: 'open/toLogin.json' },
			{ name: 'toUndeclared', file: 'open/toUndeclared.json' }
		)
		setDsListEntries(openDs, {}, trackDsFileKeys(openDs))
		ctx.link('open/toLogin.json', '../login/m.json')
		ctx.link('open/toUndeclared.json', '../undeclared/x.json')
		test.equal(
			await answer(ctx, byName('Open', 'toLogin'), { cookies }),
			cannotRead,
			'should not send a named link to a login file'
		)
		test.equal(
			await answer(ctx, byName('Open', 'toUndeclared')),
			'200 matrixPlot',
			'should send a named link to a free file'
		)

		// a file of the dataset with a login that is a link to a file of the dataset without one
		ctx.link('login/sessions/toOpen.json', '../../open/sessions/s.json')
		test.equal(
			await answer(ctx, byDsPath('Login', 'login/sessions/toOpen.json'), { cookies }),
			'200 massSession',
			'should send a link to a file of a dataset without a credential, with the login of the request'
		)
		test.equal(await answer(ctx, byDsPath('Login', 'login/sessions/toOpen.json')), noSession, 'should not without it')

		// a file that no dataset declares
		ctx.link('free/toOpen.json', '../open/sessions/s.json')
		ctx.link('free/toLogin.json', '../login/sessions/s.json')
		ctx.link('free/toDb.txt', '../open/db')
		ctx.link('free/toFree.json', 'x.json')
		ctx.write('undeclared/y.json', '{}')
		ctx.link('free/toUndeclared.json', '../undeclared/y.json')
		ctx.link('free/toNamedTarget.json', '../undeclared/x.json')
		test.equal(
			await answer(ctx, byPath('free/toLogin.json')),
			cannotRead,
			'should not send free/toLogin.json, a link to a file of the dataset with a login'
		)
		for (const [name, expected] of [
			['toOpen.json', '200 json'],
			['toDb.txt', '200 text'],
			['toNamedTarget.json', '200 json']
		])
			test.equal(
				await answer(ctx, byPath(`free/${name}`)),
				expected,
				`should send free/${name}, a link to a file of a dataset without a login`
			)
		test.equal(await answer(ctx, byPath('free/toFree.json')), '200 json', 'should send a link to a file of the folder')
		test.equal(await answer(ctx, byPath('free/toUndeclared.json')), '200 json', 'should send a link to a free file')

		// a session by its path alone that is a link
		ctx.link('open/sessions/linkToLogin.json', '../../login/sessions/s.json')
		test.equal(
			await answer(ctx, byPath('open/sessions/linkToLogin.json'), { cookies }),
			cannotRead,
			'should not send a link in a session folder to a session of another dataset'
		)

		// a declared folder that is itself under a link
		fs.mkdirSync(path.join(ctx.tp, 'storage/sessions'), { recursive: true })
		ctx.write('storage/sessions/s.json', session('Linked'))
		ctx.link('linked', 'storage')
		const linked = {
			isMds3: true,
			label: 'Linked',
			genomename: genome,
			cohort: { massSessionDirs: [{ dir: 'linked/sessions' }] }
		}
		ctx.genomes[genome].datasets.Linked = linked
		setDsListEntries(linked, {}, trackDsFileKeys(linked))
		test.equal(
			await answer(ctx, byDsPath('Linked', 'linked/sessions/s.json')),
			'200 massSession',
			'should send a file of a folder under a link'
		)
		test.equal(await answer(ctx, byPath('linked/sessions/s.json')), '200 massSession', 'also by its path alone')

		if (isCaseInsensitive(ctx)) {
			// another letter case of a name is the same file on this file system
			test.equal(
				await answer(ctx, byDsPath('Open', 'open/SESSIONS/s.json')),
				illegal,
				'should not send a folder in another case'
			)
			ctx.write('open/sessions/private/db', 'db')
			const ds = ctx.genomes[genome].datasets.Open
			ds.cohort.db.file = 'open/sessions/private/db'
			ds.cohort.massSessionDirs.push({ dir: 'open/openSessions/inner' })
			setDsListEntries(ds, {}, trackDsFileKeys(ds))
			ctx.write('open/openSessions/inner/s.json', session('Open'))
			test.equal(
				await answer(ctx, byDsPath('Open', 'open/sessions/PRIVATE/db')),
				'500 file is not valid JSON',
				'should read a file of another key of the dataset without a login, by another case of its folder, as a session'
			)
			test.equal(
				await answer(ctx, byDsPath('Open', 'open/openSessions/INNER/s.json')),
				'200 massSession',
				'should send a file of another folder of the dataset without a login by another case of the folder'
			)
			test.equal(await answer(ctx, byPath('free/X.JSON')), '200 json', 'should send a free file in another case')
		}
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a path that a dataset declares is also declared by its path on disk', async test => {
	// the data folder of the dataset with a credential is a link to a folder under a hand-written entry
	const ctx = setup({
		datasets: { Open: makeDs('open'), Login: makeDs('login') },
		creds: { Login: { termdb: { '*': cred('termdb') } } },
		whiteListPaths: ['storage/'],
		files: {
			...dsFiles('open', 'Open'),
			'storage/login/sessions/s.json': session('Login'),
			'storage/login/m.json': '{"m":1}',
			'storage/login/db': 'db',
			'storage/other/x.json': '{}'
		},
		links: { login: 'storage/login' }
	})
	try {
		const cookies = login(ctx, 'Login', 'termdb')
		test.equal(await answer(ctx, byName('Login'), { cookies }), '200 matrixPlot', 'should send a file by name')
		test.equal(
			await answer(ctx, byPath('login/sessions/s.json'), { cookies }),
			'200 massSession',
			'should send a session by its path as written'
		)
		for (const file of ['storage/login/m.json', 'storage/login/db']) {
			test.equal(
				await answer(ctx, byPath(file)),
				notAvailable,
				`should not send ${file} without a dataset, under a hand-written entry`
			)
		}
		test.equal(
			(await call(ctx, byPath('storage/login/sessions/s.json'))).statusCode,
			401,
			'should require the login for a session by its path on disk'
		)
		test.equal(
			await answer(ctx, byPath('storage/login/sessions/s.json'), { cookies }),
			'200 massSession',
			'should send it with the login'
		)
		test.equal(
			await answer(ctx, byDsPath('Open', 'storage/login/m.json')),
			notAvailable,
			'should not for another dataset'
		)
		test.equal(await answer(ctx, byPath('storage/other/x.json')), '200 json', 'should send a file next to the folder')
		test.deepEqual(reportSharedTpFiles(ctx.auth), [], 'should report nothing')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a file that a dataset with a login and one without reach by different paths is not sent', async test => {
	// a named file of the dataset without a credential is a link to a named file of the other dataset
	const open = makeDs('open')
	open.cohort.matrixplots.plots.push({ name: 'linked', file: 'open/linked.json' })
	const ctx = setup({
		datasets: { Open: open, Login: makeDs('login') },
		creds: { Login: { termdb: { '*': cred('termdb') } } },
		files: { ...dsFiles('open', 'Open'), ...dsFiles('login', 'Login') },
		links: { 'open/linked.json': '../login/m.json' }
	})
	try {
		const cookies = login(ctx, 'Login', 'termdb')
		for (const query of [byName('Open', 'linked'), byName('Login'), byDsPath('Login', 'login/m.json')]) {
			test.notEqual((await call(ctx, query, { cookies })).statusCode, 200, `should not send ${JSON.stringify(query)}`)
		}
		test.equal(await answer(ctx, byName('Open')), '200 matrixPlot', 'should send another file of the first dataset')
		test.equal(
			await answer(ctx, byPath('login/sessions/s.json'), { cookies }),
			'200 massSession',
			'should send another file of the second dataset'
		)
		test.deepEqual(
			reportSharedTpFiles(ctx.auth).map(m => m.split(' is also')[0]),
			['g/Open: "login/m.json"', 'g/Login: "login/m.json"'],
			'should report the file by its path on disk'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a file in a data folder of a dataset that is not loaded is not sent without a dataset', async test => {
	const ctx = setup({
		datasets: { Open: makeDs('open') },
		whiteListPaths: ['files/'],
		dsEntries: [
			{ name: 'Open', jsfile: 'open.js' },
			{ name: 'Skipped', jsfile: 'skipped.js', skip: true },
			{ name: 'Elsewhere', jsfile: 'elsewhere.js', dataDirs: ['files/hg38/other-name'] }
		],
		files: {
			...dsFiles('open', 'Open'),
			'files/hg38/skipped/x.json': '{}',
			'files/hg38/skipped/sessions/s.json': session('Skipped'),
			'files/hg38/other-name/x.json': '{}',
			'files/hg38/elsewhere/x.json': '{}',
			'files/hg38/free/x.json': '{}'
		},
		// a link in another folder to a data folder of a dataset that is not loaded
		links: { 'files/hg38/free/in': '../skipped', 'files/hg38/free/in2': '../other-name' }
	})
	try {
		test.equal(
			await answer(ctx, byPath('files/hg38/free/in/x.json')),
			cannotRead,
			'should not send a file that is in such a folder on disk'
		)
		// a dataDirs of an entry is not read: the dataset is known by its name
		for (const file of ['files/hg38/free/in2/x.json', 'files/hg38/other-name/x.json'])
			test.equal(
				await answer(ctx, byPath(file)),
				'200 json',
				`should send ${file}, in a folder of the dataDirs of an entry`
			)
		for (const file of [
			'files/hg38/skipped/x.json',
			'files/hg38/SKIPPED/x.json',
			'files/hg38/skipped/sessions/s.json',
			'files/hg38/skipped/none.json',
			'files/hg38/elsewhere/x.json'
		]) {
			test.equal(await answer(ctx, byPath(file)), notAvailable, `should not send ${file}`)
			test.equal(await answer(ctx, byDsPath('Open', file)), notAvailable, 'and not for a loaded dataset')
		}
		test.equal(
			await answer(ctx, byDsPath('Skipped', 'files/hg38/skipped/x.json')),
			notAvailable,
			'should not send it for the dataset that is not loaded'
		)
		test.equal(await answer(ctx, byPath('files/hg38/free/x.json')), '200 json', 'should send a file of another folder')
		test.equal(await answer(ctx, byName('Open')), '200 matrixPlot', 'should send a file of a loaded dataset')

		// the dataset is loaded later, such as after a retry of its init
		const later = makeDs('files/hg38/skipped')
		later.label = 'Skipped'
		later.genomename = genome
		ctx.genomes[genome].datasets.Skipped = later
		setDsListEntries(later, {}, trackDsFileKeys(later))
		test.equal(
			await answer(ctx, byPath('files/hg38/skipped/sessions/s.json')),
			'200 massSession',
			'should send a session of the dataset once it is loaded'
		)
		test.equal(
			await answer(ctx, byPath('files/hg38/skipped/x.json')),
			'200 json',
			'should send a file that it does not declare, as for any loaded dataset'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a file over the size limit, or outside of the data directory, is not sent', async test => {
	const ctx = twoOpen({ whiteListPaths: ['free/'] })
	const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'termdbFileSpecOutside-'))
	try {
		serverconfig.maxTpFileBytes = 10
		ctx.write('free/big.txt', 'x'.repeat(11))
		ctx.write('free/small.txt', 'x'.repeat(10))
		test.equal(await answer(ctx, byName('A')), '200 matrixPlot', 'should send a file up to the limit')
		test.equal(await answer(ctx, byPath('free/small.txt')), '200 text', 'should send a free file up to the limit')
		test.equal(
			await answer(ctx, byPath('free/big.txt')),
			'413 file is too large',
			'should respond with status 413 over it'
		)
		test.equal(
			await answer(ctx, byDsPath('A', 'a/sessions/s.json')),
			'413 file is too large',
			'should respond with status 413 for a file of a dataset'
		)
		test.equal(
			await answer(ctx, byPath('a/sessions/s.json')),
			'413 file is too large',
			'should respond in the same way for it by its path alone'
		)
		delete serverconfig.maxTpFileBytes

		fs.writeFileSync(path.join(outside, 'x.json'), '{}')
		ctx.link('free/out.json', path.join(outside, 'x.json'))
		ctx.link('a/sessions/out.json', path.join(outside, 'x.json'))
		test.equal(
			await answer(ctx, byPath('a/sessions/out.json')),
			cannotRead,
			'should respond as for a missing file for a session that is a link out of the data directory'
		)
		ctx.link('free/none.json', path.join(outside, 'none.json'))
		for (const query of [byPath('free/out.json'), byDsPath('A', 'a/sessions/out.json'), byPath('free/none.json')])
			test.equal(
				await answer(ctx, query),
				cannotRead,
				`should respond as for a file that cannot be read, for a link out of the data directory: ${JSON.stringify(
					query
				)}`
			)
	} finally {
		ctx.done()
		fs.rmSync(outside, { recursive: true, force: true })
	}
	test.end()
})

tape('toTpFileError()', test => {
	const cannotRead = { kind: 'error', status: 500, error: 'cannot read file' }
	const login = { kind: 'loginRequired', status: 401, error: 'no', dslabel: 'A' }
	const error = (status: any, error: any, more = {}) => ({ kind: 'error', status, error, ...more })
	const withKeys = Object.assign(new Error('ENOENT a/b'), { kind: 'other', status: 403, error: 'ENOENT a/b' })
	for (const [thrown, expected, message] of [
		[error(404, 'x'), error(404, 'x'), 'an error'],
		[login, login, 'a required login'],
		[error(404, 'x', { file: 'a/b' }), error(404, 'x'), 'an error with another key'],
		[{ ...login, file: 'a/b' }, login, 'a required login with another key'],
		// as other code of the server throws
		[{ status: 401, error: 'missing credentials' }, cannotRead, 'a status and an error without a kind'],
		[{ kind: 'other', status: 403, error: 'x' }, cannotRead, 'another kind'],
		[withKeys, cannotRead, 'an Error with a status and an error'],
		[{ status: 403, body: { kind: 'error', error: 'x' } }, cannotRead, 'an object without an error'],
		[{ ...login, status: 403 }, cannotRead, 'a required login with another status'],
		[{ ...login, dslabel: 1 }, cannotRead, 'a required login without a dataset'],
		[error(200, 'x'), cannotRead, 'a status that is not an error'],
		[error('404', 'x'), cannotRead, 'a status that is not a number'],
		[error(404, { a: 1 }), cannotRead, 'an error that is not a string'],
		[new Error('ENOENT a/b'), cannotRead, 'an Error'],
		['x', cannotRead, 'a string'],
		[undefined, cannotRead, 'nothing']
	] as [any, any, string][])
		test.deepEqual(toTpFileError(thrown), expected, `should answer for ${message}`)
	test.deepEqual(
		toTpFileErrorBody({ kind: 'error', status: 404, error: 'x' }),
		{ kind: 'error', error: 'x' },
		'should give the body of an error'
	)
	test.deepEqual(
		toTpFileErrorBody({ kind: 'loginRequired', status: 401, error: 'no', dslabel: 'A' }),
		{ kind: 'loginRequired', error: 'no', dslabel: 'A' },
		'should give the body of a required login'
	)
	test.end()
})

tape('the route reads no file without the login check of the middleware', async test => {
	const ctx = twoOpen({ whiteListPaths: ['free/'], files: { 'free/x.json': '{}' } })
	try {
		for (const query of [
			byName('A'),
			byDsPath('A', 'a/sessions/s.json'),
			byPath('a/sessions/s.json'),
			byPath('free/x.json')
		])
			test.equal(
				await answer(ctx, query, { withoutMiddleware: true }),
				'500 cannot read file',
				`should respond with status 500 when the middleware did not run: ${JSON.stringify(query)}`
			)
		const resolved = resolveTpFileRequest(byName('A'), ctx.genomes)
		if (resolved.by != 'name') throw 'expected a request by name'
		for (const noLogin of [
			undefined,
			{},
			{ require: () => ({ ok: true }) },
			{ has: () => false },
			{ require: () => ({ ok: true }), has: () => false },
			{ require: () => ({ ok: true }), has: () => false, forbids: () => false }
		] as any[]) {
			let error: any
			await checkTpFileRequest(resolved, ctx.genomes, noLogin).catch(e => (error = e))
			test.deepEqual(
				error,
				{ kind: 'error', status: 500, error: 'cannot read file' },
				'should throw without a complete login check'
			)
		}
		// the login check is asked for the dataset that the registry confirmed
		const asked: string[] = []
		const refuse = {
			require: d => (asked.push(d.dslabel), { ok: false as const, status: 401, error: 'no' }),
			has: () => true,
			asks: () => true,
			forbids: () => false
		}
		let error: any
		await checkTpFileRequest(resolved, ctx.genomes, refuse).catch(e => (error = e))
		test.deepEqual(
			error,
			{ kind: 'loginRequired', status: 401, error: 'no', dslabel: 'A' },
			'should throw what the login check answers'
		)
		await checkTpFileRequest({ by: 'path', file: 'a/sessions/s.json', format: 'json' }, ctx.genomes, refuse).catch(
			e => (error = e)
		)
		test.deepEqual(asked, ['A', 'A'], 'should ask for the dataset of the request, and for the one that a session names')
		asked.length = 0
		await checkTpFileRequest({ by: 'dsPath', file: 'b/m.json', dataset: resolved.dataset }, ctx.genomes, refuse).catch(
			e => (error = e)
		)
		test.deepEqual(
			[asked, error],
			[[], { kind: 'error', status: 404, error: 'file is not available' }],
			'should not ask before the registry'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('the checks of a request do not read the file', async test => {
	const ctx = twoOpen({ whiteListPaths: ['free/'], files: { 'free/x.txt': 'free' } })
	const open = { require: () => ({ ok: true as const }), has: () => false, asks: () => false, forbids: () => false }
	try {
		// no file is read with this limit, so a result is one of the checks alone
		serverconfig.maxTpFileBytes = 0
		const tooLarge = { kind: 'error', status: 413, error: 'file is too large' }
		const same = (file: string) => ({ asWritten: file, onDisk: file })
		const cases: [TpFileRequest, any][] = [
			[byName('A'), { from: 'file', file: 'a/m.json', kind: 'matrixPlot', path: same('a/m.json') }],
			[
				byDsPath('A', 'a/sessions/s.json'),
				{ from: 'file', file: 'a/sessions/s.json', kind: 'massSession', path: same('a/sessions/s.json') }
			],
			[byPath('free/x.txt', 'text'), { from: 'file', file: 'free/x.txt', kind: 'text', path: same('free/x.txt') }]
		]
		for (const [query, expected] of cases) {
			const resolved = resolveTpFileRequest(query, ctx.genomes)
			test.deepEqual(
				await checkTpPath({ use: 'file', resolved }, ctx.genomes, open),
				expected,
				`should return the file and its kind without a read: ${JSON.stringify(query)}`
			)
			let error: any
			await checkTpFileRequest(resolved, ctx.genomes, open).catch(e => (error = e))
			test.deepEqual(error, tooLarge, `should read the file after the checks: ${JSON.stringify(query)}`)
		}
		const bySession = resolveTpFileRequest(byPath('a/sessions/s.json', 'json'), ctx.genomes)
		test.deepEqual(
			await checkTpPath({ use: 'file', resolved: bySession }, ctx.genomes, open),
			{ from: 'file', file: 'a/sessions/s.json', kind: 'massSession', path: same('a/sessions/s.json') },
			'should not read a session that is requested by its path alone'
		)
		delete serverconfig.maxTpFileBytes
		test.deepEqual(
			await checkTpFileRequest(bySession, ctx.genomes, open),
			{ kind: 'massSession', json: JSON.parse(session('A')) },
			'should send its content'
		)
		let noLogin: any
		await checkTpPath(
			{ use: 'file', resolved: resolveTpFileRequest(byName('A'), ctx.genomes) },
			ctx.genomes,
			undefined
		).catch(e => (noLogin = e))
		test.deepEqual(
			noLogin,
			{ kind: 'error', status: 500, error: 'cannot read file' },
			'should throw without the login check of the middleware'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a track file is checked for the dataset that declares it, and is not read', async test => {
	const ctx = setup({
		datasets: { A: makeTrackDs('a'), B: makeTrackDs('b') },
		dsEntries: [
			{ name: 'A', jsfile: 'a.js' },
			{ name: 'B', jsfile: 'b.js' },
			{ name: 'Skipped', jsfile: 'skipped.js' }
		],
		// with entries for a file of a dataset that is not a track file, and for a folder of a dataset that is
		// not loaded
		whiteListPaths: ['free/', 'a/x.bcf.gz', 'skipped/'],
		files: {
			...trackDsFiles('a', 'A'),
			...trackDsFiles('b', 'B'),
			'a/facet/t.txt': 'track',
			'free/t.bw': 'bigwig',
			'free/sub/t.bw': 'bigwig',
			'a/gbtk/sub/2.gz': 'bedgraph',
			'shared/t.gz': 'track',
			'other/t.bw': 'bigwig',
			'skipped/t.bw': 'bigwig'
		}
	})
	try {
		// as the init of a dataset does for the tracks of a file that it names
		const { A, B } = ctx.genomes[genome].datasets
		// with a file that the other dataset declares in another way, and a file that both have as a track file
		addDsTrackFiles(A, [{ file: 'a/facet/t.txt' }, { file: 'b/m.json' }, { file: 'shared/t.gz' }])
		addDsTrackFiles(B, [{ file: 'shared/t.gz' }])
		// no file is read with this limit
		serverconfig.maxTpFileBytes = 0
		for (const file of ['a/gbtk/1.gz', 'a/facet/t.txt']) {
			test.equal(await track(ctx, file, 'A'), 'ok', `should allow ${file} for its dataset, without a read`)
			test.equal(await track(ctx, file), 'ok', `should allow ${file} without a dataset, of a dataset without a login`)
			test.equal(await track(ctx, file, 'B'), 'ok', `should allow ${file} with another dataset, which adds nothing`)
		}
		test.equal(
			await track(ctx, 'a/gbtk/1.gz', 'B', {}, A),
			notAvailable,
			'should not allow a dataset that is not the one loaded under the label of the request'
		)
		test.equal(
			await track(ctx, 'b/m.json', 'A'),
			'ok',
			'should allow a track file that another dataset without a login declares in another way'
		)
		for (const dslabel of ['A', 'B']) {
			test.equal(
				await track(ctx, 'shared/t.gz', dslabel),
				'ok',
				`should allow a track file of both datasets for ${dslabel}`
			)
		}
		test.equal(await track(ctx, 'a/gbtk/sub', 'A'), cannotRead, 'should not allow a folder of track files as a file')
		test.equal(await track(ctx, 'free/sub'), cannotRead, 'should not allow a folder of no dataset as a file')
		test.equal(await track(ctx, 'free/t.bw'), 'ok', 'should allow a listed file of no dataset without a dataset')
		test.equal(await track(ctx, 'free/t.bw', 'A'), 'ok', 'should allow it with a dataset, which adds nothing')
		test.equal(
			await answer(ctx, byPath('free/t.bw', 'text')),
			illegal,
			'should still not send a file with such an extension as a whole file'
		)
		test.equal(
			await track(ctx, 'a/x.bcf.gz', 'A'),
			'ok',
			'should allow a file of another key of a dataset without a login under a hand-written entry'
		)
		for (const [file, why] of [
			['a/m.json', 'that the route sends'],
			['a/ld.gz', 'of a track that is requested by its name'],
			['a/db', 'of a key that is read when the dataset is loaded']
		]) {
			test.equal(
				await track(ctx, file, 'A'),
				// a file that is not in the path list
				file == 'a/db' || file == 'a/ld.gz' ? illegal : notAvailable,
				`should not allow a file ${why}: ${file}`
			)
		}
		test.equal(await track(ctx, 'other/t.bw'), illegal, 'should not allow a path that the path list does not have')
		test.equal(await track(ctx, 'a/gbtk/../m.json', 'A'), illegal, 'should not allow a path that the path rules refuse')
		test.equal(
			await track(ctx, 'skipped/t.bw'),
			notAvailable,
			'should not allow a file in a folder of a dataset that is not loaded'
		)
		delete serverconfig.maxTpFileBytes
		test.equal(
			await answer(ctx, byDsPath('A', 'a/facet/t.txt')),
			notAvailable,
			'should not send a track file as a whole file'
		)

		// without the check of the path list
		serverconfig.whiteListPaths = ['ALLOW_ALL_TP_PATHS']
		checkWhiteListPaths(serverconfig)
		test.equal(
			await track(ctx, 'a/gbtk/1.gz', 'A'),
			'ok',
			'should allow a track file for its dataset, without the list'
		)
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should allow it without a dataset, without the list')
		test.equal(
			await track(ctx, 'a/db', 'A'),
			'ok',
			'should allow another file of a dataset without a login, without the list'
		)
		test.equal(await track(ctx, 'other/t.bw'), 'ok', 'should allow a file of no dataset, without the list')
		test.equal(
			await track(ctx, 'skipped/t.bw'),
			notAvailable,
			'should not allow a folder that is not loaded, without the list'
		)

		let error: any
		const resolved: ResolvedTrackFile = { by: 'path', file: 'free/t.bw' }
		await checkTpPath({ use: 'track', resolved }, ctx.genomes, undefined).catch(e => (error = e))
		test.deepEqual(
			error,
			{ kind: 'error', status: 500, error: 'cannot read file' },
			'should throw without the login check of the middleware'
		)
	} finally {
		serverconfig.whiteListPaths = []
		checkWhiteListPaths(serverconfig)
		ctx.done()
	}
	test.end()
})

tape('a track file of a dataset with a credential requires a session', async test => {
	const ctx = setup({
		datasets: { Open: makeTrackDs('open'), Login: makeTrackDs('login') },
		creds: { Login: { termdb: { '*': cred('termdb') } } },
		files: { ...trackDsFiles('open', 'Open'), ...trackDsFiles('login', 'Login') }
	})
	try {
		const { Open, Login } = ctx.genomes[genome].datasets
		// a track file in a session folder that is sent without the login, and one of both datasets
		addDsTrackFiles(Login, [{ file: 'login/openSessions/t.txt' }, { file: 'shared/t.bw' }])
		addDsTrackFiles(Open, [{ file: 'shared/t.bw' }])
		ctx.write('login/openSessions/t.txt', 'track')
		ctx.write('shared/t.bw', 'bigwig')
		const cookies = login(ctx, 'Login', 'termdb')
		const required = `${noSession} (Login)`
		test.equal(await track(ctx, 'open/gbtk/1.gz', 'Open'), 'ok', 'should allow a track file of a dataset without one')
		test.equal(
			await track(ctx, 'login/gbtk/1.gz', 'Login'),
			required,
			'should require the session, and name the dataset'
		)
		test.equal(await track(ctx, 'login/gbtk/1.gz', 'Login', cookies), 'ok', 'should allow it with the session')
		test.equal(
			await track(ctx, 'login/gbtk/1.gz', undefined, cookies),
			notAvailable,
			'should not allow it without a dataset, with the session'
		)
		test.equal(
			await track(ctx, 'login/gbtk/1.gz', 'Open', cookies),
			notAvailable,
			'should not allow it for a dataset without a credential'
		)
		test.equal(
			await track(ctx, 'login/openSessions/t.txt', 'Login'),
			required,
			'should require the session for a track file in a folder that is sent without it'
		)
		for (const dslabel of ['Open', 'Login']) {
			test.equal(
				await track(ctx, 'shared/t.bw', dslabel, cookies),
				notAvailable,
				`should not allow a track file of both datasets for ${dslabel}`
			)
		}
	} finally {
		ctx.done()
	}

	// a dataset whose only credential is of a route that is not a track route
	const other = setup({
		datasets: { Open: makeTrackDs('open'), Login: makeTrackDs('login') },
		creds: { Login: { burden: { '*': cred('burden') } } },
		files: { ...trackDsFiles('open', 'Open'), ...trackDsFiles('login', 'Login') }
	})
	try {
		for (const cookies of [{}, login(other, 'Login', 'burden')]) {
			test.equal(
				await track(other, 'login/gbtk/1.gz', 'Login', cookies),
				'403 no credentials set up for this embedder',
				'should respond with status 403 for a dataset with only a credential of another route'
			)
			test.equal(
				await track(other, 'login/gbtk/1.gz', undefined, cookies),
				notAvailable,
				'should not allow its track file without a dataset'
			)
		}
		test.equal(await track(other, 'open/gbtk/1.gz', 'Open'), 'ok', 'should allow a track file of the other dataset')
		test.equal(await track(other, 'open/gbtk/1.gz'), 'ok', 'also without a dataset')
	} finally {
		other.done()
	}
	test.end()
})

tape('the path on disk of a track file is checked when it differs from the requested path', async test => {
	const ctx = setup({
		datasets: { A: makeTrackDs('a'), B: makeTrackDs('b') },
		dsEntries: [
			{ name: 'A', jsfile: 'a.js' },
			{ name: 'B', jsfile: 'b.js' },
			{ name: 'Skipped', jsfile: 'skipped.js' },
			// not loaded, with the name of a folder of the loaded datasets
			{ name: 'Sessions', jsfile: 'sessions.js' }
		],
		whiteListPaths: ['free/', '!blocked'],
		files: {
			...trackDsFiles('a', 'A'),
			...trackDsFiles('b', 'B'),
			'free/t.bw': 'bigwig',
			'blocked/t.bw': 'bigwig',
			'blocked/s.json': '{}',
			'skipped/t.bw': 'bigwig',
			'skipped/s.json': '{}'
		},
		links: {
			'a/sessions/same.json': 's.json',
			'a/sessions/toOther.json': '../../b/sessions/s.json',
			// out of the data directory
			'free/out.bw': process.execPath,
			'a/gbtk/out.gz': process.execPath,
			'a/gbtk/toOtherTrack.gz': '../../b/gbtk/1.gz',
			'a/gbtk/toOtherSent.gz': '../../b/m.json',
			'a/gbtk/toSkipped.gz': '../../skipped/t.bw',
			'a/sessions/toSkipped.json': '../../skipped/s.json',
			'a/sessions/toTrack.json': '../gbtk/1.gz',
			'free/toTrack.bw': '../a/gbtk/1.gz',
			'free/toFree.bw': 't.bw',
			'a/gbtk/same.gz': '1.gz',
			'a/gbtk/toSent.gz': '../m.json',
			'a/gbtk/toFree.gz': '../../free/t.bw',
			// to a folder of a negated entry of the path list
			'free/toBlocked.bw': '../blocked/t.bw',
			'a/gbtk/toBlocked.gz': '../../blocked/t.bw',
			'free/toBlocked.json': '../blocked/s.json'
		}
	})
	try {
		test.equal(await track(ctx, 'free/toFree.bw'), 'ok', 'should allow a link to a file of no dataset')
		test.equal(
			await track(ctx, 'free/toTrack.bw'),
			'ok',
			'should allow a link to a track file of a dataset without a login'
		)
		test.equal(await track(ctx, 'a/gbtk/same.gz', 'A'), 'ok', 'should allow a link to a track file of the same dataset')
		test.equal(
			await track(ctx, 'a/gbtk/toFree.gz', 'A'),
			'ok',
			'should allow a link of a dataset to a file of no dataset'
		)
		test.equal(
			await track(ctx, 'a/gbtk/toSent.gz', 'A'),
			'ok',
			'should allow a link to a file that the dataset, without a login, declares in another way'
		)
		test.equal(await track(ctx, 'a/gbtk/none.gz', 'A'), cannotRead, 'should not allow a file that does not exist')
		test.equal(await track(ctx, 'free/out.bw'), cannotRead, 'should not allow a link out of the data directory')
		test.equal(
			await track(ctx, 'a/gbtk/out.gz', 'A'),
			cannotRead,
			'should not allow a link of a dataset out of the data directory'
		)
		test.equal(
			await track(ctx, 'a/gbtk/toOtherTrack.gz', 'A'),
			'ok',
			'should allow a link to a track file of another dataset without a credential'
		)
		test.equal(
			await track(ctx, 'a/gbtk/toOtherSent.gz', 'A'),
			'ok',
			'should allow a link to a file that another dataset without a login declares in another way'
		)
		test.equal(
			await track(ctx, 'a/gbtk/toSkipped.gz', 'A'),
			cannotRead,
			'should not allow a link of a dataset to a folder of a dataset that is not loaded'
		)
		test.equal(
			await track(ctx, 'free/toBlocked.bw'),
			illegal,
			'should not allow a link to a folder of a negated entry of the path list'
		)
		test.equal(
			await track(ctx, 'a/gbtk/toBlocked.gz', 'A'),
			illegal,
			'should not allow a link of a dataset to a folder of a negated entry of the path list'
		)
		test.equal(
			await answer(ctx, byPath('free/toBlocked.json', 'json')),
			illegal,
			'should answer a whole file by such a link in the same way'
		)
		// every file of a folder that has the name of a dataset that is not loaded, also of a loaded dataset
		for (const name of ['toSkipped', 'same', 'toOther', 'toTrack', 's'])
			test.equal(
				await answer(ctx, byDsPath('A', `a/sessions/${name}.json`)),
				notAvailable,
				`should not send a/sessions/${name}.json, in a folder with the name of a dataset that is not loaded`
			)
		test.equal(await answer(ctx, byName('A')), '200 matrixPlot', 'should send a file of the dataset in another folder')
	} finally {
		ctx.done()
	}
	test.end()
})

/** TermdbTest and ProtectedTest with server/test/tp as the data directory; ProtectedTest has a termdb credential */
function setupTestDatasets() {
	const tp = path.join(import.meta.dirname, '../../../test/tp')
	// the copies of the files of TermdbTest in the folder of ProtectedTest, as when the genome is loaded
	copyTestDatasetFiles(tp)
	serverconfig.tpmasterdir = tp
	serverconfig.whiteListPaths = []
	delete serverconfig.maxTpFileBytes
	const g = 'hg38-test'
	const genomes: any = { [g]: { datasets: {} } }
	startPathList({}, serverconfig)
	for (const [dslabel, ds] of Object.entries<any>({ TermdbTest: termdbTest(), ProtectedTest: protectedTest() })) {
		ds.label = dslabel
		ds.genomename = g
		genomes[g].datasets[dslabel] = ds
		setDsListEntries(ds, {}, trackDsFileKeys(ds))
	}
	const auth = new Auth({ ProtectedTest: { termdb: { '*': cred('termdb') } } }, {}, genomes, { port: 3000 })
	const done = () => {
		clearTpFileRegistry()
		clearGeneratedPaths()
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete serverconfig[key]
			else serverconfig[key] = value
		}
	}
	const ctx: any = { tp, genomes, auth, tpFile: getProtectedRouteMiddlewares({}, auth).tpFile, done }
	return { ctx: ctx as Ctx, g }
}

tape('the files of the test datasets are sent', async test => {
	const { ctx, g } = setupTestDatasets()
	try {
		const name = (dslabel: string) => ({ by: 'name', genome: g, dslabel, kind: 'matrixPlot', name: 'Matrix plot' })
		const file = (dslabel: string, rest: string) => `files/hg38/${dslabel}/${rest}`
		test.equal(
			await answer(ctx, name('TermdbTest')),
			'200 matrixPlot',
			'should send the matrix plot of TermdbTest by name'
		)
		for (const rest of ['sessions/barchart.json', 'openSessions/barchart.json']) {
			test.equal(await answer(ctx, byPath(file('TermdbTest', rest))), '200 massSession', `should send its ${rest}`)
			test.equal(
				await answer(ctx, { by: 'dsPath', genome: g, dslabel: 'TermdbTest', file: file('TermdbTest', rest) }),
				'200 massSession',
				'also with the dataset'
			)
		}
		// without the claims of the dataset files: as any file of the folder, whatever dataset its content names
		for (const rest of ['sessions/otherDataset.json', 'sessions/customTerms.json'])
			test.equal(await answer(ctx, byPath(file('TermdbTest', rest))), '200 massSession', `should send its ${rest}`)
		test.equal(
			await answer(ctx, byPath(file('TermdbTest', 'TermdbTest_matrix.json'))),
			'200 matrixPlot',
			'should send its plot by path alone'
		)
		test.equal(
			await answer(ctx, byPath(file('ProtectedTest', 'TermdbTest_matrix.json'))),
			notAvailable,
			'should not send the plot of ProtectedTest by path alone'
		)

		const cookies = login(ctx, 'ProtectedTest', 'termdb')
		// the plot file of ProtectedTest is a copy of the one of TermdbTest
		for (const query of [
			name('ProtectedTest'),
			byPath(file('ProtectedTest', 'sessions/barchart.json')),
			{ by: 'dsPath', genome: g, dslabel: 'ProtectedTest', file: file('ProtectedTest', 'sessions/barchart.json') }
		]) {
			test.equal(
				await answer(ctx, query),
				noSession,
				`should require the session of ProtectedTest: ${JSON.stringify(query)}`
			)
			test.equal((await call(ctx, query, { cookies })).statusCode, 200, 'and send with it')
		}
		test.equal(
			await answer(ctx, byPath(file('ProtectedTest', 'openSessions/barchart.json'))),
			'200 massSession',
			'should send a session of its folder with skipLogin without the session'
		)
		test.equal(
			await answer(ctx, byPath(file('ProtectedTest', 'sessions/otherDataset.json')), { cookies }),
			notAvailable,
			'should not send its session that names TermdbTest'
		)
		test.equal(
			await answer(ctx, {
				by: 'dsPath',
				genome: g,
				dslabel: 'TermdbTest',
				file: file('ProtectedTest', 'sessions/barchart.json')
			}),
			notAvailable,
			'should not send its session for TermdbTest'
		)
		test.deepEqual(reportSharedTpFiles(ctx.auth), [], 'should report no path of both datasets')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('the two test datasets declare no path in common', test => {
	const tp = path.join(import.meta.dirname, '../../../test/tp')
	const paths = (ds: any) => new Set((walkDsFileKeys(ds)?.entries || []).map(e => e.value))
	const open = paths(termdbTest())
	const withLogin = paths(protectedTest())
	test.ok(open.size > 10 && withLogin.size == open.size, 'should declare as many paths in each dataset')
	test.deepEqual(
		[...withLogin].filter(p => open.has(p)),
		[],
		'should declare no path of TermdbTest in ProtectedTest'
	)
	test.ok(
		[...withLogin].every(p => p.startsWith('files/hg38/ProtectedTest/')),
		'should declare every path of ProtectedTest in its own folder'
	)

	// the folder of ProtectedTest: a copy of each entry of the folder of TermdbTest, except for the folders
	// of files that are requested by path, which are files of its own
	copyTestDatasetFiles(tp)
	test.equal(copyTestDatasetFiles(tp), 0, 'should copy no file again')
	// a copied file that names files of the folder names the copies
	const tracks = fs.readFileSync(path.join(tp, 'files/hg38/ProtectedTest/trackLst/facet.json'), 'utf8')
	test.ok(
		tracks.includes('files/hg38/ProtectedTest/') && !tracks.includes('files/hg38/TermdbTest/'),
		'should name its own track files in the copy of the track list'
	)

	// in a data directory of this test: links from an earlier setup are replaced, the source is not changed
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'termdbFileSpecCopy-')))
	try {
		const from = path.join(tmp, 'files/hg38/TermdbTest')
		const to = path.join(tmp, 'files/hg38/ProtectedTest')
		const repoTp = path.join(tmp, 'repo')
		fs.mkdirSync(path.join(from, 'sub'), { recursive: true })
		fs.mkdirSync(path.join(from, 'sessions'))
		fs.writeFileSync(path.join(from, 'db'), 'db')
		fs.writeFileSync(path.join(from, 'sub/x.txt'), 'x')
		fs.writeFileSync(path.join(from, 'sessions/s.json'), '{}')
		fs.mkdirSync(path.join(repoTp, 'files/hg38/ProtectedTest/sessions'), { recursive: true })
		fs.writeFileSync(path.join(repoTp, 'files/hg38/ProtectedTest/sessions/own.json'), '{"own":1}')
		const listing = () =>
			(fs.readdirSync(tmp, { recursive: true, withFileTypes: true }) as any[])
				.filter(e => e.parentPath.startsWith(to))
				.map(e => `${path.relative(to, path.join(e.parentPath, e.name))}${e.isSymbolicLink() ? '@' : ''}`)
				.sort()
		const copies = ['db', 'sessions', 'sessions/own.json', 'sub', 'sub/x.txt']

		// the folder is a link to the source
		fs.symlinkSync('TermdbTest', to)
		test.equal(copyTestDatasetFiles(tmp, repoTp), 3, 'should copy the files when the folder was a link')
		test.deepEqual(listing(), copies, 'should have copies, and its own session folder')
		test.ok(!fs.lstatSync(to).isSymbolicLink(), 'should replace the link of the folder')
		test.deepEqual(fs.readdirSync(path.join(from, 'sessions')), ['s.json'], 'should not change the source')

		// entries are links, and a folder where a file is expected
		fs.rmSync(path.join(to, 'db'))
		fs.symlinkSync('../TermdbTest/db', path.join(to, 'db'))
		fs.rmSync(path.join(to, 'sub'), { recursive: true })
		fs.symlinkSync('../TermdbTest/sub', path.join(to, 'sub'))
		test.equal(copyTestDatasetFiles(tmp, repoTp), 2, 'should copy the files whose entries were links')
		test.deepEqual(listing(), copies, 'should have copies again')
		fs.rmSync(path.join(to, 'db'))
		fs.mkdirSync(path.join(to, 'db'))
		test.equal(copyTestDatasetFiles(tmp, repoTp), 1, 'should replace a folder where a file is expected')
		test.equal(fs.readFileSync(path.join(to, 'db'), 'utf8'), 'db', 'should have the file')
		test.equal(fs.readFileSync(path.join(from, 'db'), 'utf8'), 'db', 'should keep the file of the source')

		// a file that names files of the folder
		const facet = JSON.stringify({ tracks: [{ file: 'files/hg38/TermdbTest/trackLst/a.bw' }] })
		fs.mkdirSync(path.join(from, 'trackLst'))
		fs.writeFileSync(path.join(from, 'trackLst/facet.json'), facet)
		fs.writeFileSync(path.join(from, 'trackLst/a.bw'), 'bw')
		test.equal(copyTestDatasetFiles(tmp, repoTp), 2, 'should copy a file that names files of the folder')
		test.equal(
			fs.readFileSync(path.join(to, 'trackLst/facet.json'), 'utf8'),
			facet.replace('TermdbTest', 'ProtectedTest'),
			'should name the copies in its copy'
		)
		test.equal(fs.readFileSync(path.join(from, 'trackLst/facet.json'), 'utf8'), facet, 'should not change the source')
		test.equal(copyTestDatasetFiles(tmp, repoTp), 0, 'should not copy it again')

		// a file and a folder that the source no longer has
		fs.rmSync(path.join(from, 'trackLst/a.bw'))
		fs.rmSync(path.join(from, 'sub'), { recursive: true })
		test.equal(copyTestDatasetFiles(tmp, repoTp), 0, 'should copy no file when the source has fewer files')
		test.deepEqual(
			listing(),
			['db', 'sessions', 'sessions/own.json', 'trackLst', 'trackLst/facet.json'],
			'should remove the copies of what the source no longer has, and keep its own session folder'
		)
		fs.rmSync(path.join(from, 'trackLst/facet.json'))
		test.equal(copyTestDatasetFiles(tmp, repoTp), 0, 'should copy no file when the source has no track list')
		test.deepEqual(
			listing(),
			['db', 'sessions', 'sessions/own.json', 'trackLst'],
			'should remove the copy of a file that names files of the folder, when the source no longer has it'
		)

		// without the source, nothing is removed
		fs.rmSync(to, { recursive: true })
		fs.renameSync(from, path.join(tmp, 'files/hg38/moved'))
		fs.symlinkSync('moved', to)
		test.throws(
			() => copyTestDatasetFiles(tmp, repoTp),
			/TermdbTest is not a folder/,
			'should throw without the source'
		)
		test.ok(fs.lstatSync(to).isSymbolicLink(), 'should keep the link of the folder then')

		// imported by a process that was not started with a file
		const script = path.join(serverconfig.binpath, 'genome/copyTestDatasetFiles.js')
		const imported = spawnSync(
			process.execPath,
			['--input-type=module', '-e', `await import(${JSON.stringify(script)}); console.log('imported')`, 'notAFile'],
			{ encoding: 'utf8' }
		)
		test.equal(imported.stdout.trim(), 'imported', 'should be imported when node was not started with a file')
		const alone = spawnSync(
			process.execPath,
			['--input-type=module', '-e', `await import(${JSON.stringify(script)}); console.log('imported')`],
			{ encoding: 'utf8' }
		)
		test.equal(alone.stdout.trim(), 'imported', 'should be imported when node was started without an argument')
		// started without the extension, and without a tpmasterdir
		const started = spawnSync(process.execPath, [script.slice(0, -'.js'.length)], { encoding: 'utf8' })
		test.deepEqual(
			[started.status, started.stderr.trim()],
			[1, 'usage: node copyTestDatasetFiles.js <tpmasterdir>'],
			'should run when it is started without its extension'
		)
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true })
	}
	const dir = (name: string) => path.join(tp, 'files/hg38', name)
	const ownFolders = ['openSessions', 'sessions']
	test.deepEqual(
		fs
			.readdirSync(dir('ProtectedTest'))
			.filter(name => !name.startsWith('.'))
			.sort(),
		fs.readdirSync(dir('TermdbTest')).sort(),
		'should have an entry in the folder of ProtectedTest for each entry of the folder of TermdbTest'
	)
	const notCopied = fs
		.readdirSync(dir('ProtectedTest'), { recursive: true, withFileTypes: true })
		.filter(entry => !entry.name.startsWith('.'))
		.filter(entry => {
			const file = path.join(entry.parentPath, entry.name)
			const rest = path.relative(dir('ProtectedTest'), file)
			if (ownFolders.includes(rest.split(path.sep)[0])) return false
			if (entry.isSymbolicLink()) return true
			if (!entry.isFile()) return false
			const source = fs.readFileSync(path.join(dir('TermdbTest'), rest))
			// a file that names track files names the copies, see above
			if (['trackLst/facet.json', 'filesByPath/tracks.json'].includes(rest.split(path.sep).join('/'))) {
				return fs.readFileSync(file, 'utf8') != source.toString().replaceAll('hg38/TermdbTest/', 'hg38/ProtectedTest/')
			}
			return !fs.readFileSync(file).equals(source)
		})
		.map(entry => entry.name)
	test.deepEqual(notCopied, [], 'should have a copy, and no link, for each other file of TermdbTest')
	for (const name of ownFolders) {
		const file = path.join(dir('ProtectedTest'), name, 'barchart.json')
		test.equal(
			fs.realpathSync(file),
			fs.realpathSync(dir('ProtectedTest')) + `/${name}/barchart.json`,
			`should have its own file in ${name}`
		)
	}
	test.end()
})
