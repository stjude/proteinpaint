import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { trackDsFileKeys, addDsTrackFiles } from '#src/tpFiles/dsFileKeys.ts'
import { startPathList, setDsListEntries } from '#src/tpFiles/initPathList.js'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import { readDsClaims, getClaimsOverlapError, clearDsClaims } from '#src/tpFiles/claims.ts'
import { checkTpPath, checkTpFileRequest } from '#src/tpFiles/fileRequest.ts'
import type { TpFileFormat } from '#types'
import { Auth } from '#src/auth/Auth.ts'
import { getProtectedRouteMiddlewares } from '#src/auth/AuthMiddleWare.ts'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'
import { getTpFileLogin } from '#src/auth/tpFile.ts'

/*
Tests of checkTpPath() for a request without a dataset, for a path that datasets declare, and for a request
with a dataset, for a path in a data folder of the claims of a dataset:
	a path of one dataset without a login
	a path of two datasets without a login
	a path of a dataset with a login
	a path of a dataset that is not loaded
	a path in the data folders of two datasets, which are then not loaded
	a request with a dataset: a path in a data folder of its claims
	a request with a dataset: a path in a data folder of the claims of another dataset
	a request with a dataset: a path that the claims of another dataset share with it
	a request with a dataset: a shared path, and the login of the two datasets
	a request with a dataset: a path that the claims of a dataset that is not loaded share
	a request with a dataset: a path in data folders of the claims of two datasets
	a session that names a dataset, in a data folder of the claims of another dataset
	a request with a dataset: a shared session folder that the dataset declares as sent without its login
	a request with a dataset: a shared session folder that only one of two datasets declares as sent without its login
	a request with a dataset: a path in a data folder of claims that other datasets declare as well
	a request with a dataset: a path in a data folder of claims only in another spelling
	a request with a dataset: a dataset of another genome with the name of the one that shares
	a path that a dataset declares as sent without its login, in a data folder of its claims
	a path that a dataset declares as sent without its login, and that another dataset declares
	a link to a path in a data folder of the claims of the same dataset
	a request with a dataset: a link to a path in a data folder of the claims of another dataset
	a request with a dataset: a link from a path that the claims of another dataset share with it
	a request without a dataset: a link to a path in a data folder of claims
	a request without a dataset: a path in a data folder of the claims of one dataset
	a request without a dataset: a path of the claims of a dataset that another dataset declares
	a request without a dataset: the files that a dataset has under filesByPath
	a request without a dataset: a dataset that requires a credential and has none
	a request with a dataset: a dataset that requires a credential and has none
	a request without a dataset: a path in a data folder of claims only in another spelling
	a request without a dataset: a session file in a data folder of claims
	a request without a dataset: the session folder is one of the dataset of the claims
	a request without a dataset: a link from a path of the claims of a dataset
	a request without a dataset: every state of the dataset of the claims and of another dataset
	no request is answered while the dataset entries of serverconfig cannot be relied on
	a path that is not declared for the use of the request
	the path on disk, when it differs from the requested path
	the path of a checked file, as written and on disk

The other tests of fileRequest.ts are in routes/test/termdb.file.unit.spec.ts.

The datasets are made here, with their files in a temporary data directory, and are registered as
initGenomesDs() does before the init of a dataset.
*/

const genome = 'g'
const secret = 'file-request-unit-test-secret' // pragma: allowlist secret

const saved = {
	tpmasterdir: serverconfig.tpmasterdir,
	whiteListPaths: serverconfig.whiteListPaths,
	maxTpFileBytes: serverconfig.maxTpFileBytes,
	genomes: serverconfig.genomes
}

type Ctx = { genomes: any; auth?: any; tpFile: any; done: () => void }

/** a dataset with a folder of track files, a plot file that the termdb/file route sends, a file of a key that
 * is neither, and a session folder, all under dir */
function makeDs(dir: string): any {
	return {
		isMds3: true,
		cohort: {
			db: { file: `${dir}/db` },
			matrixplots: { plots: [{ name: 'm', file: `${dir}/m.json` }] },
			massSessionDirs: [{ dir: `${dir}/sessions` }]
		},
		queries: { singleSampleGbtk: { m: { folder: `${dir}/gbtk` } } }
	}
}

/** the files of a dataset of makeDs() */
function dsFiles(dir: string): string[] {
	return [`${dir}/db`, `${dir}/m.json`, `${dir}/gbtk/1.gz`, `${dir}/sessions/s.json`]
}

/*
	datasets{}: dslabel => dataset object
	files[]: paths relative to the data directory
	links{}: path => target, made before the datasets are registered
	creds{}: dsCredentials as the Auth class takes them; without it, the open-access middleware
	dsEntries[]: the dataset entries of serverconfig, when they are not those of datasets{}
	tracks{}: dslabel => track files that the dataset adds, as during its init
	claimsDirs{}: dslabel => the data folders of the claims of the dataset, with which it is registered, as
	  for a dataset that is loaded with claims; the claims are read with readClaims()
	entries{}: dslabel => entries that are added to those of the keys of the dataset, for a declaration that
	  no key of the key table gives
*/
function setup(opts: {
	datasets: any
	files: string[]
	links?: { [file: string]: string }
	creds?: any
	dsEntries?: any[]
	tracks?: { [dslabel: string]: string[] }
	claimsDirs?: { [dslabel: string]: string[] }
	entries?: { [dslabel: string]: any[] }
}): Ctx {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fileRequestSpec-')))
	for (const file of opts.files) {
		fs.mkdirSync(path.dirname(path.join(tp, file)), { recursive: true })
		fs.writeFileSync(path.join(tp, file), '{}')
	}
	for (const [file, target] of Object.entries(opts.links || {})) {
		fs.mkdirSync(path.dirname(path.join(tp, file)), { recursive: true })
		fs.symlinkSync(target, path.join(tp, file))
	}
	serverconfig.tpmasterdir = tp
	serverconfig.whiteListPaths = ['free/']
	delete serverconfig.maxTpFileBytes
	serverconfig.genomes = [
		{
			name: genome,
			datasets: opts.dsEntries || Object.keys(opts.datasets).map(name => ({ name, jsfile: `${name}.js` }))
		}
	]
	const genomes: any = { [genome]: { datasets: {} } }
	startPathList({}, serverconfig)
	for (const [dslabel, ds] of Object.entries<any>(opts.datasets)) {
		ds.label = dslabel
		ds.genomename = genome
		genomes[genome].datasets[dslabel] = ds
		const result = trackDsFileKeys(ds)
		for (const entry of opts.entries?.[dslabel] || []) result?.entries.push({ keyPath: 'x', dsPath: 'x', ...entry })
		setDsListEntries(ds, {}, result, opts.claimsDirs?.[dslabel])
		addDsTrackFiles(
			ds,
			(opts.tracks?.[dslabel] || []).map(file => ({ file }))
		)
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
	return { genomes, auth, tpFile, done }
}

/** a request with the login check of the tpFile middleware */
function makeReq(ctx: Ctx, routePath: string, embedder?: string, cookies: any = {}) {
	const req: any = {
		query: embedder ? { embedder } : {},
		path: routePath,
		method: 'POST',
		cookies,
		headers: {},
		ip: '127.0.0.1',
		get: (name: string) => (name == 'host' ? 'localhost:3000' : undefined)
	}
	ctx.tpFile(req, {}, () => {})
	return req
}

/** the checks of a track file that is requested without a dataset: 'ok', or the status and the error */
async function track(ctx: Ctx, file: string, embedder?: string, cookies?: any) {
	const login = getTpFileLogin(makeReq(ctx, '/tkld', embedder, cookies))
	try {
		const checked = await checkTpPath({ use: 'track', resolved: { by: 'path', file } }, ctx.genomes, login)
		return checked.from == 'track' && checked.file == file ? 'ok' : `ok with ${JSON.stringify(checked)}`
	} catch (e: any) {
		return `${e?.status} ${e?.error}`
	}
}

/** the checks of a file that is requested from the termdb/file route by its path alone: the kind as which it
 * is sent, or the status and the error */
async function sent(ctx: Ctx, file: string, format: TpFileFormat = 'json', embedder?: string, cookies?: any) {
	const login = getTpFileLogin(makeReq(ctx, '/termdb/file', embedder, cookies))
	try {
		const checked = await checkTpPath({ use: 'file', resolved: { by: 'path', file, format } }, ctx.genomes, login)
		return checked.from == 'file' && checked.file == file ? checked.kind : `ok with ${JSON.stringify(checked)}`
	} catch (e: any) {
		return `${e?.status} ${e?.error}`
	}
}

/** the answer for a request that did not pass; for a login that is asked, with the dataset of that login */
function failureOf(e: any): string {
	return e?.kind == 'loginRequired' ? `${e.status} login of ${e.dslabel}` : `${e?.status} ${e?.error}`
}

/** the checks of a track file that is requested with a dataset: 'ok', or the status and the error */
async function dsTrack(ctx: Ctx, dslabel: string, file: string, embedder?: string, cookies?: any) {
	const login = getTpFileLogin(makeReq(ctx, '/tkbigwig', embedder, cookies))
	const dataset = { genome, dslabel, ds: ctx.genomes[genome].datasets[dslabel] }
	try {
		const checked = await checkTpPath({ use: 'track', resolved: { by: 'dsPath', file, dataset } }, ctx.genomes, login)
		return checked.from == 'track' && checked.file == file ? 'ok' : `ok with ${JSON.stringify(checked)}`
	} catch (e: any) {
		return failureOf(e)
	}
}

/** the checks of a file that is requested from the termdb/file route with a dataset, by its path or by the
 * name of a plot: the kind as which it is sent, or the status and the error */
async function dsSent(
	ctx: Ctx,
	dslabel: string,
	file: string,
	opts: { embedder?: string; cookies?: any; name?: string; kind?: any } = {}
) {
	const login = getTpFileLogin(makeReq(ctx, '/termdb/file', opts.embedder, opts.cookies))
	const dataset = { genome, dslabel, ds: ctx.genomes[genome].datasets[dslabel] }
	const resolved = opts.name
		? { by: 'name' as const, file, dataset, kind: opts.kind || 'matrixPlot', name: opts.name }
		: { by: 'dsPath' as const, file, dataset }
	try {
		const checked = await checkTpPath({ use: 'file', resolved }, ctx.genomes, login)
		return checked.from == 'file' && checked.file == file ? checked.kind : `ok with ${JSON.stringify(checked)}`
	} catch (e: any) {
		return failureOf(e)
	}
}

/** reads the claims of the dataset entries, as initGenomesDs() does before a dataset is loaded.
 * claims{}: dataset name => its claims; a dataset that is not in it has a dataset file without the export */
async function readClaims(claims: { [dslabel: string]: any }) {
	const { warn } = console
	console.warn = () => {}
	try {
		await readDsClaims(serverconfig, async file => {
			const name = serverconfig.genomes[0].datasets.find(d => d.jsfile == path.basename(file))?.name
			return Object.hasOwn(claims, name) ? { claims: { [`${genome}/${name}`]: claims[name] } } : {}
		})
	} finally {
		console.warn = warn
	}
}

/** a valid session of a dataset with the jwt credential, as the cookies of a request */
function sessionOf(ctx: Ctx, dslabel: string) {
	ctx.auth.sessions.set(
		dslabel,
		new Map([[`session-${dslabel}`, { time: Date.now(), ip: '127.0.0.1', route: 'termdb' }]])
	)
	return { 'cookie-termdb': `session-${dslabel}` }
}

const jwt = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
const notAvailable = '404 file is not available'
const cannotRead = '404 cannot read file'
const loginAsked = '401 unestablished or expired browser session'
const forbiddenEmbedder = '403 no credentials set up for this embedder'

tape('\n', test => {
	test.comment('-***- tpFiles/fileRequest specs -***-')
	test.end()
})

tape('a path of one dataset without a login', async test => {
	const ctx = setup({ datasets: { A: makeDs('a') }, files: [...dsFiles('a'), 'free/t.bw'] })
	try {
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should allow its track file without a dataset')
		test.equal(await sent(ctx, 'a/m.json'), 'matrixPlot', 'should send its file without a dataset, as its kind')
		test.equal(await track(ctx, 'free/t.bw'), 'ok', 'should allow a file that no dataset declares, as before')
		test.equal(await track(ctx, 'a/gbtk/none.gz'), cannotRead, 'should not allow a file that does not exist')
		const login = getTpFileLogin(makeReq(ctx, '/tkld'))
		for (const key of ['has', 'asks', 'forbids'] as const) {
			const partial: any = { ...login, [key]: undefined }
			let status: number | undefined
			try {
				await checkTpPath({ use: 'track', resolved: { by: 'path', file: 'a/gbtk/1.gz' } }, ctx.genomes, partial)
			} catch (e: any) {
				status = e?.status
			}
			test.equal(status, 500, `should not allow it with a login check that has no ${key}()`)
		}
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a path of two datasets without a login', async test => {
	const a = makeDs('a')
	const b = makeDs('b')
	// one plot file of both
	b.cohort.matrixplots.plots.push({ name: 'shared', file: 'a/m.json' })
	const ctx = setup({
		datasets: { A: a, B: b },
		files: [...dsFiles('a'), ...dsFiles('b'), 'shared/t.gz'],
		tracks: { A: ['shared/t.gz'], B: ['shared/t.gz'] }
	})
	try {
		test.equal(await track(ctx, 'shared/t.gz'), 'ok', 'should allow a track file of both without a dataset')
		test.equal(await sent(ctx, 'a/m.json'), 'matrixPlot', 'should send a file of both, of one kind')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a path of a dataset with a login', async test => {
	const p = makeDs('p')
	// with a plot file and a track file of the dataset without a login
	p.cohort.matrixplots.plots.push({ name: 'shared', file: 'a/m.json' })
	const ctx = setup({
		datasets: { A: makeDs('a'), P: p, E: makeDs('e'), R: makeDs('r'), N: makeDs('n') },
		files: [
			...dsFiles('a'),
			...dsFiles('p'),
			...dsFiles('e'),
			...dsFiles('r'),
			...dsFiles('n'),
			'shared/t.gz',
			'a/own.gz'
		],
		tracks: { A: ['shared/t.gz', 'a/own.gz'], P: ['shared/t.gz'] },
		creds: {
			P: { termdb: { '*': jwt } },
			// a login for one embedder only, as in credentials that were not validated
			E: { termdb: { 'portal.org': jwt } },
			// a credential of another route that applies to every route
			R: { '/**': { '*': jwt } },
			// only a credential of a route that is not one of these routes
			N: { burden: { '*': jwt } }
		}
	})
	try {
		for (const dir of ['p', 'e', 'r', 'n']) {
			test.equal(await track(ctx, `${dir}/gbtk/1.gz`), notAvailable, `should not allow the track file of ${dir}`)
			test.equal(await sent(ctx, `${dir}/m.json`), notAvailable, `should not send the file of ${dir}`)
		}
		test.equal(
			await track(ctx, 'e/gbtk/1.gz', 'other.org'),
			notAvailable,
			'should not for an embedder that the dataset asks no login of'
		)
		test.equal(await track(ctx, 'shared/t.gz'), notAvailable, 'should not allow a track file of both kinds of dataset')
		test.equal(await sent(ctx, 'a/m.json'), notAvailable, 'should not send a file of both kinds of dataset')
		// with the session of the dataset with a login
		ctx.auth.sessions.set('P', new Map([['session-P', { time: Date.now(), ip: '127.0.0.1', route: 'termdb' }]]))
		const cookies = { 'cookie-termdb': 'session-P' }
		test.equal(await track(ctx, 'p/gbtk/1.gz', undefined, cookies), notAvailable, 'should not with its session')
		test.equal(await sent(ctx, 'p/m.json', 'json', undefined, cookies), notAvailable, 'nor send its file with it')
		// each answer of the login check of a request by itself
		const none = { require: () => ({ ok: true as const }), has: () => false, asks: () => false, forbids: () => false }
		const check = { use: 'track' as const, resolved: { by: 'path' as const, file: 'a/own.gz' } }
		for (const key of ['has', 'asks', 'forbids'] as const) {
			let error: string | undefined
			try {
				await checkTpPath(check, ctx.genomes, { ...none, [key]: () => true })
			} catch (e: any) {
				error = `${e?.status} ${e?.error}`
			}
			test.equal(error, notAvailable, `should not allow a track file of a dataset for which ${key}() is true`)
		}
		test.equal((await checkTpPath(check, ctx.genomes, none)).file, 'a/own.gz', 'should when none of them is')
		test.equal(await track(ctx, 'a/own.gz'), 'ok', 'should allow a track file of only the dataset without a login')
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'and the one of its folder')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a path of a dataset that is not loaded', async test => {
	const ctx = setup({
		datasets: { A: makeDs('a'), B: makeDs('b') },
		dsEntries: [
			{ name: 'A', jsfile: 'a.js' },
			{ name: 'B', jsfile: 'b.js' },
			{ name: 'Skipped', jsfile: 'skipped.js' }
		],
		files: [...dsFiles('a'), ...dsFiles('b'), 'shared/t.gz', 'skipped/t.gz'],
		tracks: { A: ['shared/t.gz', 'skipped/t.gz'], B: ['shared/t.gz'] }
	})
	try {
		test.equal(await track(ctx, 'shared/t.gz'), 'ok', 'should allow a track file of two loaded datasets')
		test.equal(
			await track(ctx, 'skipped/t.gz'),
			notAvailable,
			'should not allow a track file of a loaded dataset in a folder of a dataset that is not loaded'
		)
		// a dataset whose init failed keeps what it declares
		const b = ctx.genomes[genome].datasets.B
		delete ctx.genomes[genome].datasets.B
		test.equal(await track(ctx, 'b/gbtk/1.gz'), notAvailable, 'should not allow its track file')
		test.equal(await sent(ctx, 'b/m.json'), notAvailable, 'should not send its file')
		// what a dataset that is not loaded and has no login declares is not asked
		test.equal(await track(ctx, 'shared/t.gz'), 'ok', 'should allow a track file that the loaded dataset declares')
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should still allow a track file of the loaded dataset')
		// another dataset object under the label
		ctx.genomes[genome].datasets.B = { ...b }
		test.equal(
			await track(ctx, 'b/gbtk/1.gz'),
			notAvailable,
			'should not allow it when another dataset is loaded under its label'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a path in the data folders of two datasets, which are then not loaded', async test => {
	const ctx = setup({
		datasets: { A: makeDs('free/a') },
		dsEntries: [
			{ name: 'A', jsfile: 'a.js' },
			{ name: 'X', jsfile: 'x.js' },
			{ name: 'Y', jsfile: 'y.js' }
		],
		files: [...dsFiles('free/a'), 'free/t.gz', 'free/two/t.gz', 'free/two/t.json', 'free/two/in/t.gz', 'free/x/t.gz'],
		links: { 'free/l.gz': 'two/t.gz', 'free/l.json': 'two/in/../t.json' }
	})
	// as initGenomesDs() reads the claims, before a dataset is loaded; neither X nor Y is then loaded
	const claims = {
		'x.js': { claims: { [`${genome}/X`]: { dataDirs: ['free/two', 'free/x'] } } },
		'y.js': { claims: { [`${genome}/Y`]: { dataDirs: ['free/two/in'] } } },
		'a.js': {}
	}
	const { warn } = console
	console.warn = () => {}
	try {
		await readDsClaims(serverconfig, async file => claims[path.basename(file)])
		const [, x, y] = serverconfig.genomes[0].datasets
		test.ok(getClaimsOverlapError(x) && getClaimsOverlapError(y), 'should give a reason not to load each of the two')
		test.equal(await track(ctx, 'free/t.gz'), 'ok', 'should allow a track file of no dataset')
		test.equal(await track(ctx, 'free/a/gbtk/1.gz'), 'ok', 'should allow a track file of the loaded dataset')
		test.equal(await track(ctx, 'free/two/in/t.gz'), notAvailable, 'should not allow a file in the folder of both')
		test.equal(await track(ctx, 'free/two/t.gz'), notAvailable, 'should not allow a file in the outer folder')
		test.equal(await track(ctx, 'free/x/t.gz'), notAvailable, 'should not allow a file in another folder of one')
		test.equal(await sent(ctx, 'free/two/t.json'), notAvailable, 'should not send a file in the outer folder')
		test.equal(await track(ctx, 'free/l.gz'), cannotRead, 'should not allow a link to a file in such a folder')
		test.equal(await sent(ctx, 'free/l.json'), cannotRead, 'should not send a link to a file in such a folder')
	} finally {
		console.warn = warn
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a path that is not declared for the use of the request', async test => {
	const a = makeDs('a')
	const b = makeDs('b')
	// one file as a plot of two kinds, and a plot file of one dataset that is a track file of the other
	a.cohort.matrixplots.plots.push({ name: 'x', file: 'mixed/x.json' })
	b.cohort.termdb = { numericDictTermCluster: { plots: [{ name: 'x', file: 'mixed/x.json' }] } }
	const ctx = setup({
		datasets: { A: a, B: b },
		files: [...dsFiles('a'), ...dsFiles('b'), 'mixed/x.json', 'a/t.json'],
		tracks: { A: ['a/t.json'], B: ['a/m.json'] }
	})
	try {
		test.equal(await sent(ctx, 'a/t.json'), notAvailable, 'should not send a track file as a whole file')
		test.equal(await track(ctx, 'a/t.json'), 'ok', 'should allow it as a track')
		test.equal(await track(ctx, 'b/m.json'), notAvailable, 'should not allow a file that the route sends as a track')
		for (const file of ['a/db', 'b/db']) {
			// a file that is not in the path list
			test.equal(await track(ctx, file), '400 illegal file path', `should not allow ${file} as a track`)
			test.equal(await sent(ctx, file, 'text'), '400 illegal file path', `should not send ${file}`)
		}
		// with an entry of the path list for it, as a host may have one
		serverconfig.whiteListPaths = ['free/', 'a/', 'b/']
		for (const file of ['a/db', 'b/db']) {
			// a file of no dataset: a key of a dataset without a login keeps no file from an entry of the list
			test.equal(await track(ctx, file), 'ok', `should allow ${file} as a track, when the list has it`)
			test.equal(await sent(ctx, file, 'text'), 'text', `should send ${file} as the format, when the list has it`)
		}
		for (const format of ['text', 'image'] as const)
			test.equal(await sent(ctx, 'b/m.json', format), notAvailable, `should not send a plot file as ${format}`)
		test.equal(await sent(ctx, 'b/m.json'), 'matrixPlot', 'should send it as json')
		test.equal(await sent(ctx, 'mixed/x.json'), notAvailable, 'should not send a file of two kinds')
		// each of the two datasets without a login declares it for one use
		test.equal(await sent(ctx, 'a/m.json'), 'matrixPlot', 'should send a file that another dataset has as a track')
		test.equal(await track(ctx, 'a/m.json'), 'ok', 'should allow it as a track of that dataset')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('the path on disk, when it differs from the requested path', async test => {
	const ctx = setup({
		datasets: { A: makeDs('a'), B: makeDs('b'), P: makeDs('p') },
		files: [...dsFiles('a'), ...dsFiles('b'), ...dsFiles('p'), 'free/t.bw', 'other/t.bw'],
		links: {
			'a/gbtk/same.gz': '1.gz',
			'a/gbtk/free.gz': '../../free/t.bw',
			'a/gbtk/login.gz': '../../p/gbtk/1.gz',
			'a/gbtk/loginPlot.gz': '../../p/m.json',
			'a/gbtk/other.gz': '../../b/gbtk/1.gz',
			'a/gbtk/plot.gz': '../m.json',
			'a/gbtk/db.gz': '../db',
			'a/gbtk/session.gz': '../../p/sessions/s.json',
			'a/gbtk/dir': '../../p/gbtk',
			'free/login.gz': '../p/gbtk/1.gz',
			'free/open.gz': '../a/gbtk/1.gz'
		},
		creds: { P: { termdb: { '*': jwt } } }
	})
	try {
		test.equal(await track(ctx, 'a/gbtk/same.gz'), 'ok', 'should allow a link to a track file of the same dataset')
		test.equal(await track(ctx, 'a/gbtk/free.gz'), 'ok', 'should allow a link to a file that no dataset declares')
		// the file of a link in no data folder of claims: only what a dataset with a login declares is kept
		for (const [file, why] of [
			['a/gbtk/other.gz', 'a track file of another dataset without a login'],
			['a/gbtk/plot.gz', 'a file of the same dataset that is not a track file'],
			['a/gbtk/db.gz', 'a file of the same dataset that no route sends'],
			['free/open.gz', 'a track file of a dataset without a login, from a path that no dataset declares']
		]) {
			test.equal(await track(ctx, file), 'ok', `should allow a link to ${why}: ${file}`)
		}
		for (const [file, why] of [
			['a/gbtk/login.gz', 'a track file of a dataset with a login'],
			['a/gbtk/loginPlot.gz', 'another file of a dataset with a login'],
			['a/gbtk/session.gz', 'a session file of a dataset with a login'],
			['a/gbtk/dir/1.gz', 'a track file of a dataset with a login, under a folder that is a link'],
			['free/login.gz', 'a track file of a dataset with a login, from a path that no dataset declares']
		]) {
			test.equal(await track(ctx, file), cannotRead, `should not allow a link to ${why}: ${file}`)
		}
	} finally {
		ctx.done()
	}

	// plot files that are links
	const a = makeDs('a')
	a.cohort.matrixplots.plots.push({ name: 'login', file: 'a/toLogin.json' })
	a.cohort.matrixplots.plots.push({ name: 'same', file: 'a/toSame.json' })
	const ctx2 = setup({
		datasets: { A: a, P: makeDs('p') },
		files: [...dsFiles('a'), ...dsFiles('p')],
		links: { 'a/toLogin.json': '../p/m.json', 'a/toSame.json': 'm.json' },
		creds: { P: { termdb: { '*': jwt } } }
	})
	try {
		test.equal(await sent(ctx2, 'a/toSame.json'), 'matrixPlot', 'should send a link to a plot file of the same dataset')
		test.equal(
			await sent(ctx2, 'a/toLogin.json'),
			cannotRead,
			'should not send a link to a file of a dataset with a login'
		)
		test.equal(await sent(ctx2, 'p/m.json'), notAvailable, 'should not send the file of the dataset with a login')
	} finally {
		ctx2.done()
	}
	test.end()
})

tape('the path of a checked file, as written and on disk', async test => {
	const ctx = setup({
		datasets: { A: makeDs('a') },
		files: [...dsFiles('a'), 'free/t.bw', 'free/x.json', 'free/real/1.gz'],
		links: { 'free/link.bw': 't.bw', 'free/dir': 'real', 'a/gbtk/2.gz': '1.gz' }
	})
	const open = getTpFileLogin(makeReq(ctx, '/tkld'))
	const dataset = { genome, dslabel: 'A', ds: ctx.genomes[genome].datasets.A }
	const trackPath = async (file: string, withDataset = false) =>
		(
			await checkTpPath(
				{ use: 'track', resolved: withDataset ? { by: 'dsPath', file, dataset } : { by: 'path', file } },
				ctx.genomes,
				open
			)
		).path
	try {
		test.deepEqual(
			await trackPath('free/t.bw'),
			{ asWritten: 'free/t.bw', onDisk: 'free/t.bw' },
			'should have the same path twice for a file that is not a link'
		)
		test.deepEqual(
			await trackPath('free/link.bw'),
			{ asWritten: 'free/link.bw', onDisk: 'free/t.bw' },
			'should have the target of a link as the path on disk'
		)
		test.deepEqual(
			await trackPath('free/dir/1.gz'),
			{ asWritten: 'free/dir/1.gz', onDisk: 'free/real/1.gz' },
			'should have the path on disk of a file under a folder that is a link'
		)
		test.deepEqual(
			await trackPath('a/gbtk/2.gz', true),
			{ asWritten: 'a/gbtk/2.gz', onDisk: 'a/gbtk/1.gz' },
			'should have it for a request with a dataset'
		)
		const checked = await checkTpPath(
			{ use: 'file', resolved: { by: 'path', file: 'free/x.json', format: 'json' } },
			ctx.genomes,
			open
		)
		test.deepEqual(
			checked,
			{ from: 'file', file: 'free/x.json', kind: 'json', path: { asWritten: 'free/x.json', onDisk: 'free/x.json' } },
			'should have it for a file of the termdb/file route, next to the file and its kind'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a path in a data folder of its claims', async test => {
	const ctx = setup({
		datasets: { O: makeDs('o'), P: makeDs('p') },
		files: [...dsFiles('o'), ...dsFiles('p')],
		creds: { P: { termdb: { '*': jwt } } },
		claimsDirs: { O: ['o'], P: ['p'] }
	})
	try {
		await readClaims({ O: { dataDirs: ['o'] }, P: { dataDirs: ['p/'] } })
		test.equal(await dsTrack(ctx, 'O', 'o/gbtk/1.gz'), 'ok', 'should allow a track file of a dataset without a login')
		test.equal(await dsSent(ctx, 'O', 'o/m.json'), 'matrixPlot', 'should send its plot file')
		test.equal(await dsSent(ctx, 'O', 'o/m.json', { name: 'm' }), 'matrixPlot', 'should send it by its name')
		test.equal(
			await dsSent(ctx, 'O', 'o/m.json', { name: 'm', kind: 'numericDictTermClusterPlot' }),
			notAvailable,
			'should not send it as another kind'
		)
		test.equal(
			await dsSent(ctx, 'O', 'o/sessions/s.json', { name: 'm' }),
			notAvailable,
			'should not send a session as a plot'
		)
		test.equal(await dsTrack(ctx, 'O', 'o/m.json'), notAvailable, 'should not allow its plot file as a track')
		test.equal(await dsTrack(ctx, 'O', 'o/gbtk/none.gz'), cannotRead, 'should not allow a file that does not exist')
		test.equal(
			await dsTrack(ctx, 'P', 'p/gbtk/1.gz'),
			'401 login of P',
			'should ask the login of a dataset that has one'
		)
		test.equal(await dsSent(ctx, 'P', 'p/m.json'), '401 login of P', 'also for its plot file')
		const cookies = sessionOf(ctx, 'P')
		test.equal(await dsTrack(ctx, 'P', 'p/gbtk/1.gz', undefined, cookies), 'ok', 'should allow its track file with it')
		test.equal(await dsSent(ctx, 'P', 'p/m.json', { cookies }), 'matrixPlot', 'should send its plot file with it')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a path in a data folder of the claims of another dataset', async test => {
	const b = makeDs('b')
	// a plot file and a track file in the folder of another dataset, by keys of its own
	b.cohort.matrixplots.plots.push({ name: 'other', file: 'a/m.json' })
	const make = (claimsDirs?: { [dslabel: string]: string[] }) =>
		setup({
			datasets: { A: makeDs('a'), B: b },
			files: [...dsFiles('a'), ...dsFiles('b'), 'A/t.gz'],
			tracks: { B: ['a/gbtk/1.gz', 'A/t.gz'] },
			claimsDirs
		})
	let ctx = make()
	try {
		test.equal(await dsTrack(ctx, 'B', 'a/gbtk/1.gz'), 'ok', 'should allow the track file without claims, as before')
		test.equal(await dsSent(ctx, 'B', 'a/m.json'), 'matrixPlot', 'should send the plot file without claims, as before')
		ctx.done()
		ctx = make({ A: ['a'] })
		await readClaims({ A: { dataDirs: ['a'] } })
		test.equal(await dsTrack(ctx, 'B', 'a/gbtk/1.gz'), notAvailable, 'should not allow the track file with claims')
		test.equal(await dsSent(ctx, 'B', 'a/m.json'), notAvailable, 'should not send the plot file')
		test.equal(await dsSent(ctx, 'B', 'a/m.json', { name: 'other' }), notAvailable, 'nor by its name')
		test.equal(
			await dsTrack(ctx, 'B', 'A/t.gz'),
			notAvailable,
			'should not allow a file in that folder in other letter case'
		)
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/1.gz'), 'ok', 'should still allow it for the dataset of the claims')
		test.equal(
			await dsTrack(ctx, 'B', 'b/gbtk/1.gz'),
			'ok',
			'should allow a file of the other one that is in no claims'
		)
		// a share of another path, with another dataset, or only with a dataset that has a credential
		for (const share of [
			{ path: 'a/sessions', with: '*' },
			{ path: 'a/gbtk/1', with: '*' },
			{ path: 'a', with: ['C', 'b'] },
			{ path: 'a', with: ['h/B'] },
			{ path: 'a', with: '*', onlyIfProtected: true }
		]) {
			await readClaims({ A: { dataDirs: ['a'], shares: [share] } })
			test.equal(
				await dsTrack(ctx, 'B', 'a/gbtk/1.gz'),
				notAvailable,
				`should not allow it with the share ${JSON.stringify(share)}`
			)
		}
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a path that the claims of another dataset share with it', async test => {
	const b = makeDs('b')
	b.cohort.matrixplots.plots.push({ name: 'other', file: 'a/m.json' })
	const ctx = setup({
		datasets: { A: makeDs('a'), B: b, C: makeDs('c') },
		files: [...dsFiles('a'), ...dsFiles('b'), ...dsFiles('c'), 'a/own.gz', 'a/extra.gz'],
		tracks: { A: ['a/own.gz'], B: ['a/gbtk/1.gz', 'a/own.gz', 'a/extra.gz'] },
		claimsDirs: { A: ['a'], B: ['b'] }
	})
	try {
		for (const share of [
			{ path: 'a', with: ['B'] },
			{ path: 'a/', with: [`${genome}/B`] },
			{ path: 'a', with: '*' }
		]) {
			await readClaims({ A: { dataDirs: ['a'], shares: [share] }, B: { dataDirs: ['b'] } })
			const by = `with the share ${JSON.stringify(share)}`
			test.equal(await dsTrack(ctx, 'B', 'a/gbtk/1.gz'), 'ok', `should allow the track file ${by}`)
			// the dataset of the claims has it in its data folder, and not as a track file
			test.equal(await dsTrack(ctx, 'B', 'a/extra.gz'), 'ok', `should allow a track file of its own key ${by}`)
			test.equal(await dsSent(ctx, 'B', 'a/m.json'), 'matrixPlot', `should send the plot file ${by}`)
			test.equal(await dsSent(ctx, 'B', 'a/m.json', { name: 'other' }), 'matrixPlot', `also by its name ${by}`)
		}
		// each of its two shares
		await readClaims({
			A: {
				dataDirs: ['a'],
				shares: [
					{ path: 'a/gbtk', with: ['B'] },
					{ path: 'a/m.json', with: ['B'] }
				]
			}
		})
		test.equal(await dsTrack(ctx, 'B', 'a/gbtk/1.gz'), 'ok', 'should allow a file of a folder that is shared')
		test.equal(await dsSent(ctx, 'B', 'a/m.json'), 'matrixPlot', 'should send a file that is shared')
		test.equal(await dsTrack(ctx, 'B', 'a/own.gz'), notAvailable, 'should not allow a file that no share has')
		// what the dataset of the request declares still decides
		await readClaims({ A: { dataDirs: ['a'], shares: [{ path: 'a', with: '*' }] } })
		test.equal(await dsTrack(ctx, 'C', 'a/gbtk/1.gz'), notAvailable, 'should not allow a file that it does not declare')
		test.equal(await dsSent(ctx, 'C', 'a/m.json'), notAvailable, 'should not send a file that it does not declare')

		test.equal(await dsTrack(ctx, 'B', 'a/m.json'), notAvailable, 'should not allow a plot file as a track')
		test.equal(
			await dsSent(ctx, 'B', 'a/m.json', { name: 'other', kind: 'numericDictTermClusterPlot' }),
			notAvailable,
			'should not send a plot file as another kind'
		)
		// a request without a dataset is not one that "*" names; the file is of datasets without a login
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should answer a request without a dataset as before')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a shared path, and the login of the two datasets', async test => {
	const forbidden = { type: 'forbidden' }
	const withFile = (dir: string) => {
		const ds = makeDs(dir)
		ds.cohort.matrixplots.plots.push({ name: 'other', file: `p/${dir}.json` })
		return ds
	}
	const ctx = setup({
		datasets: { P: makeDs('p'), O: withFile('o'), L: withFile('l'), G: makeDs('gg'), N: withFile('n') },
		files: [
			...['p', 'o', 'l', 'gg', 'n'].flatMap(dsFiles),
			...['o', 'l', 'n'].flatMap(dir => [`p/${dir}.gz`, `p/${dir}.json`]),
			'p/third.gz'
		],
		tracks: { O: ['p/o.gz', 'p/third.gz'], L: ['p/l.gz'], G: ['p/third.gz'], N: ['p/n.gz'] },
		claimsDirs: { P: ['p'] },
		creds: {
			// each of O, L and N has a track file and a plot file of its own in the folder of P
			// the dataset of the claims does not allow one embedder
			P: { termdb: { 'bad.org': forbidden, '*': jwt } },
			L: { termdb: { 'no.org': forbidden, '*': jwt } },
			G: { termdb: { '*': jwt } },
			// only a credential of a route that is not one of these routes
			N: { burden: { '*': jwt } }
		}
	})
	const share = (more: any = {}) => ({ P: { dataDirs: ['p'], shares: [{ path: 'p', with: '*', ...more }] } })
	try {
		// a data folder without claims: the two datasets are compared
		test.equal(await dsTrack(ctx, 'O', 'p/o.gz'), notAvailable, 'should not allow it before the claims are read')
		await readClaims(share())
		test.equal(await dsTrack(ctx, 'O', 'p/o.gz'), 'ok', 'should allow it for a dataset without a login')
		test.equal(await dsSent(ctx, 'O', 'p/o.json'), 'matrixPlot', 'should send the plot file for it')
		test.equal(
			await dsTrack(ctx, 'O', 'p/o.gz', 'bad.org'),
			'ok',
			'should allow it for an embedder that only the dataset of the claims does not allow'
		)
		test.equal(
			await dsTrack(ctx, 'P', 'p/gbtk/1.gz'),
			'401 login of P',
			'should ask the login of the dataset of the claims'
		)
		test.equal(
			await dsTrack(ctx, 'L', 'p/l.gz'),
			'401 login of L',
			'should ask the login of the dataset of the request'
		)
		test.equal(await dsSent(ctx, 'L', 'p/l.json'), '401 login of L', 'also for the plot file')
		test.equal(
			await dsTrack(ctx, 'L', 'p/l.gz', undefined, sessionOf(ctx, 'P')),
			'401 login of L',
			'should not take the session of the dataset of the claims'
		)
		const cookies = sessionOf(ctx, 'L')
		test.equal(await dsTrack(ctx, 'L', 'p/l.gz', undefined, cookies), 'ok', 'should allow it with its session')
		test.equal(await dsSent(ctx, 'L', 'p/l.json', { cookies }), 'matrixPlot', 'should send the plot file with it')
		test.equal(
			await dsTrack(ctx, 'L', 'p/l.gz', 'bad.org', cookies),
			'ok',
			'should allow it with its session for an embedder that only the dataset of the claims does not allow'
		)
		test.equal(
			await dsTrack(ctx, 'L', 'p/l.gz', 'no.org', cookies),
			'403 no credentials set up for this embedder',
			'should not for an embedder that the dataset of the request does not allow'
		)
		test.equal(
			await dsTrack(ctx, 'N', 'p/n.gz'),
			'403 no credentials set up for this embedder',
			'should not for a dataset of the request whose credentials do not apply'
		)
		// a third dataset that declares the path is not compared with the dataset of the request
		test.equal(
			await dsTrack(ctx, 'O', 'p/third.gz'),
			'ok',
			'should allow a file that a third dataset with a login declares as well, for a dataset without one'
		)
		// only with a dataset that has a credential
		await readClaims(share({ onlyIfProtected: true }))
		test.equal(
			await dsTrack(ctx, 'O', 'p/o.gz'),
			notAvailable,
			'should not share it with a dataset without a credential'
		)
		test.equal(await dsTrack(ctx, 'L', 'p/l.gz'), '401 login of L', 'should share it with one that has, with its login')
		test.equal(await dsTrack(ctx, 'L', 'p/l.gz', undefined, cookies), 'ok', 'and allow it with its session')
		test.equal(
			await dsTrack(ctx, 'N', 'p/n.gz'),
			'403 no credentials set up for this embedder',
			'should share it with one whose credential is of another route, which then has no login that applies'
		)
		// a request without a dataset is not one that "*" names
		await readClaims(share())
		test.equal(await track(ctx, 'p/o.gz'), notAvailable, 'should not allow it without a dataset')
		test.equal(await sent(ctx, 'p/o.json'), notAvailable, 'should not send the plot file without a dataset')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a path that the claims of a dataset that is not loaded share', async test => {
	const b = makeDs('b')
	b.cohort.matrixplots.plots.push({ name: 'other', file: 'skipped/m.json' })
	const ctx = setup({
		datasets: { B: b },
		dsEntries: [
			{ name: 'B', jsfile: 'b.js' },
			{ name: 'Skipped', jsfile: 'skipped.js', skip: true }
		],
		files: [...dsFiles('b'), 'skipped/t.gz', 'skipped/m.json', 'skipped/in/t.gz'],
		tracks: { B: ['skipped/t.gz', 'skipped/in/t.gz'] }
	})
	try {
		await readClaims({ Skipped: { dataDirs: ['skipped'], shares: [{ path: 'skipped/in', with: ['B'] }] } })
		test.equal(await dsTrack(ctx, 'B', 'skipped/in/t.gz'), 'ok', 'should allow a track file that is shared')
		test.equal(await dsTrack(ctx, 'B', 'skipped/t.gz'), notAvailable, 'should not allow one that is not shared')
		test.equal(await dsSent(ctx, 'B', 'skipped/m.json'), notAvailable, 'should not send a plot file that is not shared')
		test.equal(await track(ctx, 'skipped/in/t.gz'), notAvailable, 'should not allow the shared file without a dataset')
		await readClaims({ Skipped: { dataDirs: ['skipped'], shares: [{ path: 'skipped', with: '*' }] } })
		test.equal(await dsTrack(ctx, 'B', 'skipped/t.gz'), 'ok', 'should allow it when it is shared')
		test.equal(await dsSent(ctx, 'B', 'skipped/m.json'), 'matrixPlot', 'should send the plot file when it is shared')
		test.equal(await dsSent(ctx, 'B', 'skipped/m.json', { name: 'other' }), 'matrixPlot', 'also by its name')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a path in data folders of the claims of two datasets', async test => {
	const a = makeDs('a')
	a.cohort.matrixplots.plots.push({ name: 'two', file: 'two/in/m.json' })
	const ctx = setup({
		datasets: { A: a },
		dsEntries: [
			{ name: 'A', jsfile: 'a.js' },
			{ name: 'X', jsfile: 'x.js' },
			{ name: 'Y', jsfile: 'y.js' }
		],
		files: [...dsFiles('a'), 'two/t.gz', 'two/in/t.gz', 'two/in/m.json'],
		links: { 'a/gbtk/l.gz': '../../two/in/t.gz', 'a/gbtk/one.gz': '../../two/t.gz' },
		tracks: { A: ['two/t.gz', 'two/in/t.gz'] }
	})
	try {
		test.equal(
			await dsTrack(ctx, 'A', 'two/in/t.gz'),
			'ok',
			'should allow a track file of the dataset without claims, as before'
		)
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/l.gz'), 'ok', 'and a link to it, as before')
		// X shares the folder of both: neither is loaded, and the folder is of no dataset
		await readClaims({
			X: { dataDirs: ['two'], shares: [{ path: 'two', with: '*' }] },
			Y: { dataDirs: ['two/in'], shares: [{ path: 'two/in', with: '*' }] }
		})
		const [, x, y] = serverconfig.genomes[0].datasets
		test.ok(getClaimsOverlapError(x) && getClaimsOverlapError(y), 'should give a reason not to load each of the two')
		test.equal(
			await dsTrack(ctx, 'A', 'two/in/t.gz'),
			notAvailable,
			'should not allow a track file in the folder of both'
		)
		test.equal(await dsSent(ctx, 'A', 'two/in/m.json'), notAvailable, 'should not send a plot file in it')
		test.equal(await dsSent(ctx, 'A', 'two/in/m.json', { name: 'two' }), notAvailable, 'nor by its name')
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/l.gz'), cannotRead, 'should not allow a link to a file in it')
		test.equal(await dsTrack(ctx, 'A', 'two/t.gz'), 'ok', 'should allow a shared file in the folder of one of them')
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/1.gz'), 'ok', 'should still allow a file of the loaded dataset')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a session that names a dataset, in a data folder of the claims of another dataset', async test => {
	const o = makeDs('o')
	// the session folder of another dataset, by a key of its own
	o.cohort.massSessionDirs.push({ dir: 'p/sessions' })
	const ctx = setup({
		datasets: { P: makeDs('p'), O: o },
		files: [...dsFiles('p'), ...dsFiles('o')],
		creds: { P: { termdb: { '*': jwt } } },
		claimsDirs: { P: ['p'], O: ['o'] }
	})
	const write = (file: string, dslabel: string) =>
		fs.writeFileSync(path.join(serverconfig.tpmasterdir, file), JSON.stringify({ vocab: { genome, dslabel } }))
	try {
		write('p/sessions/s.json', 'O')
		write('o/sessions/s.json', 'O')
		await readClaims({ P: { dataDirs: ['p'] }, O: { dataDirs: ['o'] } })
		test.match(
			await sent(ctx, 'o/sessions/s.json'),
			/^ok with {"from":"session"/,
			'should send a session of its own folder'
		)
		test.equal(await sent(ctx, 'p/sessions/s.json'), notAvailable, 'should not send one of a folder that is not shared')
		await readClaims({ P: { dataDirs: ['p'], shares: [{ path: 'p/sessions', with: ['O'] }] }, O: { dataDirs: ['o'] } })
		test.match(
			await sent(ctx, 'p/sessions/s.json'),
			/^ok with {"from":"session"/,
			'should send one of a folder that is shared'
		)
		write('p/sessions/s.json', 'P')
		// the other dataset declares the folder as well, without a login: the two are not compared
		test.equal(
			await sent(ctx, 'p/sessions/s.json'),
			loginAsked,
			'should ask the login of the dataset of the claims for one that names it'
		)
		test.match(
			await sent(ctx, 'p/sessions/s.json', 'json', undefined, sessionOf(ctx, 'P')),
			/^ok with {"from":"session"/,
			'should send it with that login'
		)
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape(
	'a request with a dataset: a shared session folder that the dataset declares as sent without its login',
	async test => {
		// each of L and O declares a folder of P as its own session folder that is sent without a login
		const withSessions = (dir: string, shared: string) => {
			const ds = makeDs(dir)
			ds.cohort.massSessionDirs.push({ dir: shared, skipLogin: true }, { dir: `${dir}/open`, skipLogin: true })
			return ds
		}
		const ctx = setup({
			datasets: { P: makeDs('p'), L: withSessions('l', 'p/sessions'), O: withSessions('o', 'p/more') },
			files: [...['p', 'l', 'o'].flatMap(dsFiles), 'l/open/s.json', 'p/more/s.json'],
			creds: { P: { termdb: { '*': jwt } }, L: { termdb: { '*': jwt } } },
			claimsDirs: { P: ['p'], L: ['l'] }
		})
		const write = (dslabel: string, file = 'p/sessions/s.json') =>
			fs.writeFileSync(path.join(serverconfig.tpmasterdir, file), JSON.stringify({ vocab: { genome, dslabel } }))
		const session = /^ok with {"from":"session"/
		try {
			for (const share of [
				{ path: 'p/sessions', with: '*' },
				{ path: 'p/sessions', with: ['L'], onlyIfProtected: true }
			]) {
				await readClaims({ P: { dataDirs: ['p'], shares: [share] }, L: { dataDirs: ['l'] } })
				const by = `with the share ${JSON.stringify(share)}`
				test.equal(
					await dsSent(ctx, 'L', 'l/open/s.json'),
					'massSession',
					`should send its own such file without its login ${by}`
				)
				test.equal(
					await dsSent(ctx, 'L', 'p/sessions/s.json'),
					'401 login of L',
					`should ask its login for the shared file ${by}`
				)
				write('L')
				test.equal(await sent(ctx, 'p/sessions/s.json'), loginAsked, `also when the session names it ${by}`)
				const cookies = sessionOf(ctx, 'L')
				test.equal(
					await dsSent(ctx, 'L', 'p/sessions/s.json', { cookies }),
					'massSession',
					`should send it with its login ${by}`
				)
				test.match(
					await sent(ctx, 'p/sessions/s.json', 'json', undefined, cookies),
					session,
					`also the session that names it ${by}`
				)
				ctx.auth.sessions.clear()
			}
			// a dataset without a login has nothing to skip
			await readClaims({ P: { dataDirs: ['p'], shares: [{ path: 'p/more', with: '*' }] }, L: { dataDirs: ['l'] } })
			test.equal(
				await dsSent(ctx, 'O', 'p/more/s.json'),
				'massSession',
				'should send the shared file for a dataset without a login'
			)
			await readClaims({
				P: { dataDirs: ['p'], shares: [{ path: 'p/more', with: '*', onlyIfProtected: true }] },
				L: { dataDirs: ['l'] }
			})
			test.equal(
				await dsSent(ctx, 'O', 'p/more/s.json'),
				notAvailable,
				'should not when it is shared only with one that has'
			)
			write('O', 'p/more/s.json')
			test.equal(await sent(ctx, 'p/more/s.json'), notAvailable, 'nor the session that names it')
		} finally {
			clearDsClaims()
			ctx.done()
		}
		test.end()
	}
)

tape(
	'a request with a dataset: a shared session folder that only one of two datasets declares as sent without its login',
	async test => {
		// K and L declare a folder of P as their own session folder, L as one that is sent without a login
		const k = makeDs('k')
		k.cohort.massSessionDirs.push({ dir: 'p/sessions' })
		const l = makeDs('l')
		l.cohort.massSessionDirs.push({ dir: 'p/sessions', skipLogin: true })
		const ctx = setup({
			datasets: { P: makeDs('p'), K: k, L: l },
			files: ['p', 'k', 'l'].flatMap(dsFiles),
			creds: { P: { termdb: { '*': jwt } }, K: { termdb: { '*': jwt } }, L: { termdb: { '*': jwt } } },
			claimsDirs: { P: ['p'], K: ['k'], L: ['l'] }
		})
		try {
			await readClaims({
				P: { dataDirs: ['p'], shares: [{ path: 'p/sessions', with: ['K', 'L'] }] },
				K: { dataDirs: ['k'] },
				L: { dataDirs: ['l'] }
			})
			for (const dslabel of ['K', 'L']) {
				test.equal(
					await dsSent(ctx, dslabel, 'p/sessions/s.json'),
					`401 login of ${dslabel}`,
					`should ask the login of ${dslabel} for the shared file`
				)
				const cookies = sessionOf(ctx, dslabel)
				test.equal(
					await dsSent(ctx, dslabel, 'p/sessions/s.json', { cookies }),
					'massSession',
					`should send it with the login of ${dslabel}`
				)
				ctx.auth.sessions.clear()
			}
		} finally {
			clearDsClaims()
			ctx.done()
		}
		test.end()
	}
)

tape('a request with a dataset: a path in a data folder of claims that other datasets declare as well', async test => {
	const forbidden = { type: 'forbidden' }
	// O, without a login, and P, with one, each have a folder of track files with a link to a file of a
	// second such folder, and a second session folder, with a link to it from the first one
	const make = (dir: string) => {
		const ds = makeDs(dir)
		ds.queries.singleSampleGbtk.more = { folder: `${dir}/more` }
		ds.cohort.massSessionDirs.push({ dir: `${dir}/s2` })
		return ds
	}
	// T, with a login, declares the plot file of each of them as a track file, a track file of each as a
	// plot file, and their second folders; S, without one, declares their second session folders as sent
	// without a login; F, whose init failed, and N, whose credential is of another route, declare the same
	const other = (dir: string, skipLogin = false) => {
		const ds = makeDs(dir)
		for (const of of ['o', 'p']) {
			ds.cohort.matrixplots.plots.push({ name: of, file: `${of}/gbtk/1.gz` })
			ds.queries.singleSampleGbtk[of] = { folder: `${of}/more` }
			ds.cohort.massSessionDirs.push({ dir: `${of}/s2`, skipLogin })
		}
		return ds
	}
	const setupAll = (claimsDirs?: { [dslabel: string]: string[] }) => {
		const ctx = setup({
			datasets: { O: make('o'), P: make('p'), T: other('t'), S: other('s', true), F: other('f'), N: other('n') },
			files: [
				...['o', 'p', 't', 's', 'f', 'n'].flatMap(dsFiles),
				...['o', 'p'].flatMap(d => [`${d}/more/1.gz`, `${d}/s2/s.json`])
			],
			links: {
				'o/gbtk/l.gz': '../more/1.gz',
				'p/gbtk/l.gz': '../more/1.gz',
				'o/sessions/l.json': '../s2/s.json',
				'p/sessions/l.json': '../s2/s.json'
			},
			tracks: { T: ['o/m.json', 'p/m.json'], F: ['o/m.json', 'p/m.json'], N: ['o/m.json', 'p/m.json'] },
			creds: {
				P: { termdb: { '*': jwt } },
				T: { termdb: { 'bad.org': forbidden, '*': jwt } },
				N: { burden: { '*': jwt } }
			},
			claimsDirs
		})
		delete ctx.genomes[genome].datasets.F
		return ctx
	}
	const files: [string, 'track' | 'file', string][] = [
		['m.json', 'file', 'its plot file'],
		['gbtk/1.gz', 'track', 'its track file'],
		['more/1.gz', 'track', 'a track file of its second folder'],
		['gbtk/l.gz', 'track', 'a link to that file'],
		['s2/s.json', 'file', 'a file of its second session folder'],
		['sessions/l.json', 'file', 'a link to that file']
	]
	const answer = (ctx: Ctx, dslabel: string, file: string, use: 'track' | 'file', embedder?: string, cookies?: any) =>
		use == 'track' ? dsTrack(ctx, dslabel, file, embedder, cookies) : dsSent(ctx, dslabel, file, { embedder, cookies })
	let ctx = setupAll()
	try {
		// without claims, the datasets that declare a path are compared
		for (const [file, use, name] of files) {
			test.match(await answer(ctx, 'O', `o/${file}`, use), /^404 /, `should not allow ${name} without claims`)
		}
		ctx.done()
		ctx = setupAll({ O: ['o'], P: ['p'] })
		await readClaims({ O: { dataDirs: ['o'] }, P: { dataDirs: ['p'] } })
		const cookies = sessionOf(ctx, 'P')
		for (const [file, use, name] of files) {
			const sentAs = use == 'track' ? 'ok' : file.endsWith('m.json') ? 'matrixPlot' : 'massSession'
			test.equal(await answer(ctx, 'O', `o/${file}`, use), sentAs, `should allow ${name} for a dataset without a login`)
			test.equal(
				await answer(ctx, 'O', `o/${file}`, use, 'bad.org'),
				sentAs,
				`also ${name} for an embedder that only another dataset does not allow`
			)
			test.equal(await answer(ctx, 'P', `p/${file}`, use), '401 login of P', `should ask its login for ${name}`)
			test.equal(await answer(ctx, 'P', `p/${file}`, use, undefined, cookies), sentAs, `should allow ${name} with it`)
			test.equal(
				await answer(ctx, 'P', `p/${file}`, use, undefined, sessionOf(ctx, 'T')),
				'401 login of P',
				`should not take the session of another dataset for ${name}`
			)
		}
		// what the other datasets declare is still theirs to ask for, and is not theirs here
		test.equal(
			await dsTrack(ctx, 'T', 'o/m.json'),
			notAvailable,
			'should not allow the file for a dataset that only declares it'
		)
		test.equal(await dsTrack(ctx, 'S', 'o/more/1.gz'), notAvailable, 'nor for one without a login')
		test.equal(
			await dsSent(ctx, 'S', 'p/s2/s.json'),
			notAvailable,
			'nor a file that it declares as sent without a login'
		)
		test.equal(
			await dsTrack(ctx, 'O', 'o/m.json'),
			notAvailable,
			'should not allow a plot file as a track for its dataset'
		)
		test.equal(await dsSent(ctx, 'O', 'o/gbtk/x.json'), notAvailable, 'nor send a file of its folder of track files')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a path in a data folder of claims only in another spelling', async test => {
	const a = makeDs('a')
	a.cohort.matrixplots.plots.push({ name: 'x', file: 'X/m.json' }, { name: 'two', file: 'a/two.json' })
	const ctx = setup({
		datasets: { A: a },
		dsEntries: [
			{ name: 'A', jsfile: 'a.js' },
			{ name: 'Skipped', jsfile: 'skipped.js', skip: true },
			{ name: 'Y', jsfile: 'y.js' },
			{ name: 'Z', jsfile: 'z.js' }
		],
		files: [...dsFiles('a'), 'X/t.gz', 'X/m.json', 'A/t.gz', 'two/m.json'],
		links: { 'a/gbtk/x.gz': '../../X/t.gz', 'a/two.json': '../two/m.json' },
		tracks: { A: ['X/t.gz', 'A/t.gz'] },
		claimsDirs: { A: ['a'] }
	})
	try {
		test.equal(await dsTrack(ctx, 'A', 'X/t.gz'), 'ok', 'should allow a track file in a folder of no claims, as before')
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/x.gz'), 'ok', 'and a link to it, as before')
		test.equal(await dsSent(ctx, 'A', 'a/two.json'), 'matrixPlot', 'should send a link to a plot file, as before')
		// the folder X of the disk is the folder x of the claims of a dataset only in another spelling
		await readClaims({
			A: { dataDirs: ['a'] },
			Skipped: { dataDirs: ['x'], shares: [{ path: 'x', with: '*' }] },
			Y: { dataDirs: ['two'], shares: [{ path: 'two', with: '*' }] },
			Z: { dataDirs: ['two'] }
		})
		test.equal(await dsTrack(ctx, 'A', 'X/t.gz'), notAvailable, 'should not allow a track file in such a folder')
		test.equal(await dsSent(ctx, 'A', 'X/m.json'), notAvailable, 'should not send a plot file in it')
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/x.gz'), cannotRead, 'should not allow a link to a file in it')
		test.equal(
			await dsTrack(ctx, 'A', 'A/t.gz'),
			notAvailable,
			'should not allow a file of its own folder in other letter case'
		)
		test.equal(
			await dsSent(ctx, 'A', 'a/two.json'),
			cannotRead,
			'should not send a link to a file in a folder of two claims'
		)
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/1.gz'), 'ok', 'should still allow a file of its own folder as written')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a dataset of another genome with the name of the one that shares', async test => {
	const ctx = setup({
		datasets: { A: makeDs('a'), B: makeDs('b') },
		files: [...dsFiles('a'), ...dsFiles('b'), 'a/t.json'],
		tracks: { B: ['a/t.json'] },
		claimsDirs: { A: ['a'] }
	})
	try {
		await readClaims({ A: { dataDirs: ['a'], shares: [{ path: 'a', with: '*' }] } })
		test.equal(await dsTrack(ctx, 'B', 'a/t.json'), 'ok', 'should allow a shared track file')
		// registered as the server does, and not loaded: it declares the path as a plot file
		const other: any = makeDs('h')
		other.cohort.matrixplots.plots.push({ name: 't', file: 'a/t.json' })
		other.label = 'A'
		other.genomename = 'h'
		setDsListEntries(other, {}, trackDsFileKeys(other))
		test.equal(await dsTrack(ctx, 'B', 'a/t.json'), 'ok', 'should not compare the dataset of the other genome')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a path that a dataset declares as sent without its login, in a data folder of its claims', async test => {
	const make = (claimsDirs?: { [dslabel: string]: string[] }) => {
		const p = makeDs('p')
		p.cohort.massSessionDirs.push({ dir: 'p/open', skipLogin: true })
		// a plot file in the session folder that is sent without the login
		p.cohort.matrixplots.plots.push({ name: 'in', file: 'p/open/m.json' })
		return setup({
			datasets: { P: p },
			files: [...dsFiles('p'), 'p/open/s.json', 'p/open/m.json', 'p/one.json', 'p/sessions/one.json', 'p/n.json'],
			creds: { P: { termdb: { 'bad.org': { type: 'forbidden' }, '*': jwt } } },
			claimsDirs,
			// declarations with the flag that no key of the key table gives: of one file, in and outside of a
			// session folder; of a file and of a folder of another kind; of a track file
			entries: {
				P: [
					{ value: 'p/one.json', access: 'download', kind: 'massSession', skipLogin: true },
					{ value: 'p/sessions/one.json', access: 'download', kind: 'massSession', skipLogin: true },
					{ value: 'p/n.json', access: 'download', kind: 'matrixPlot', skipLogin: true },
					{ value: 'p/img', isDir: true, access: 'download', kind: 'image', skipLogin: true },
					{ value: 'p/t.gz', access: 'route', pathCheck: 'client', skipLogin: true }
				]
			}
		} as any)
	}
	const notFolders: [string, string, string][] = [
		['p/one.json', 'massSession', 'one file that it declares so'],
		['p/sessions/one.json', 'massSession', 'one file of a session folder that it declares so'],
		['p/n.json', 'matrixPlot', 'a file of another kind that it declares so'],
		['p/img/a.png', 'image', 'a file of a folder of another kind that it declares so']
	]
	let ctx = make({ P: ['p'] })
	try {
		for (const file of ['p/img/a.png', 'p/t.gz']) {
			fs.mkdirSync(path.dirname(path.join(serverconfig.tpmasterdir, file)), { recursive: true })
			fs.writeFileSync(path.join(serverconfig.tpmasterdir, file), '')
		}
		await readClaims({ P: { dataDirs: ['p'] } })
		test.equal(
			await dsSent(ctx, 'P', 'p/open/s.json'),
			'massSession',
			'should send a file of such a session folder without the login'
		)
		test.equal(
			await dsSent(ctx, 'P', 'p/open/s.json', { embedder: 'bad.org' }),
			forbiddenEmbedder,
			'should not send it for an embedder that the dataset does not allow'
		)
		test.equal(
			await dsSent(ctx, 'P', 'p/sessions/s.json'),
			'401 login of P',
			'should ask it for another session folder'
		)
		test.equal(
			await dsSent(ctx, 'P', 'p/open/m.json'),
			'401 login of P',
			'should ask it for a file that is declared in such a folder as another kind'
		)
		test.equal(await dsTrack(ctx, 'P', 'p/t.gz'), '401 login of P', 'should ask it for a track file')
		for (const [file, , what] of notFolders) {
			test.equal(await dsSent(ctx, 'P', file), '401 login of P', `should ask it for ${what}: ${file}`)
		}
		const cookies = sessionOf(ctx, 'P')
		for (const [file, kind] of notFolders) {
			test.equal(await dsSent(ctx, 'P', file, { cookies }), kind, `should send ${file} with the login`)
		}
		// a dataset with a credential and without claims: its paths are files of no dataset, and are not sent
		clearDsClaims()
		ctx.done()
		ctx = make()
		for (const file of ['p/img/a.png']) {
			fs.mkdirSync(path.dirname(path.join(serverconfig.tpmasterdir, file)), { recursive: true })
			fs.writeFileSync(path.join(serverconfig.tpmasterdir, file), '')
		}
		test.equal(await dsSent(ctx, 'P', 'p/open/s.json'), notAvailable, 'should not send the session without claims')
		for (const [file] of notFolders) {
			test.equal(await dsSent(ctx, 'P', file), notAvailable, `should not send ${file}, without claims`)
			test.equal(await dsSent(ctx, 'P', file, { cookies: sessionOf(ctx, 'P') }), notAvailable, 'nor with the login')
		}
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a path that a dataset declares as sent without its login, and that another dataset declares', async test => {
	// P declares one file in its data folder as sent without its login; Q declares the same file, without that
	const make = (qCreds: boolean) => {
		const q = makeDs('q')
		q.cohort.matrixplots.plots.push({ name: 'n', file: 'p/n.json' })
		return setup({
			datasets: { P: makeDs('p'), Q: q },
			files: [...dsFiles('p'), ...dsFiles('q'), 'p/n.json'],
			creds: { P: { termdb: { '*': jwt } }, ...(qCreds ? { Q: { termdb: { '*': jwt } } } : {}) },
			claimsDirs: { P: ['p'], Q: ['q'] },
			entries: { P: [{ value: 'p/n.json', access: 'download', kind: 'matrixPlot', skipLogin: true }] }
		} as any)
	}
	const claims = () =>
		readClaims({ P: { dataDirs: ['p'], shares: [{ path: 'p', with: '*' }] }, Q: { dataDirs: ['q'] } })
	// the other dataset is not compared: the answer is the one of the dataset of the claims
	for (const qCreds of [true, false]) {
		const ctx = make(qCreds)
		const when = `when the other one has ${qCreds ? 'a login' : 'none'}`
		try {
			await claims()
			test.equal(await dsSent(ctx, 'P', 'p/n.json'), '401 login of P', `should ask the login of the dataset ${when}`)
			test.equal(
				await dsSent(ctx, 'P', 'p/n.json', { cookies: sessionOf(ctx, 'P') }),
				'matrixPlot',
				`should send the file with that login ${when}`
			)
		} finally {
			clearDsClaims()
			ctx.done()
		}
	}
	test.end()
})

/*
	In the tests of links below: a path that a dataset declares as one file, and that is a link, is also declared
	by its path on disk, in the same way, see registry.ts. So the file of such a link is a file that the dataset
	declares. A link in a folder that a dataset declares is not declared by itself: its path on disk is
	declared only when the dataset has a key for it.
*/

tape('a link to a path in a data folder of the claims of the same dataset', async test => {
	const make = (claimsDirs?: { [dslabel: string]: string[] }) => {
		const a = makeDs('a')
		a.cohort.matrixplots.plots.push({ name: 'toN', file: 'a/toN.json' })
		a.cohort.termdb = { numericDictTermCluster: { plots: [{ name: 'n', file: 'a/n.json' }] } }
		// a folder of plot files is not a key of the key table
		const s = makeDs('s')
		s.cohort.massSessionDirs.push({ dir: 's/open', skipLogin: true })
		return setup({
			datasets: { A: a, S: s },
			files: [
				...dsFiles('a'),
				...dsFiles('s'),
				...['a/gbtk/2.gz', 'a/u.gz', 'a/v.gz', 'a/n.json', 'a/x.dat', 'a/y.dat', 'a/img/1.png', 'a/img/m.json'],
				'a/img2/x.json',
				...['s/open/s.json', 's/one.json']
			],
			links: {
				// files of a folder of track files
				'a/gbtk/in.gz': '2.gz',
				'a/gbtk/toFile.gz': '../u.gz',
				'a/gbtk/toPlot.gz': '../m.json',
				'a/gbtk/none.gz': '../x.dat',
				// paths that the dataset declares as one track file
				'a/l.gz': 'v.gz',
				'a/own.gz': 'y.dat',
				'out/l.gz': '../a/u.gz',
				// plot files
				'a/toN.json': 'n.json',
				'a/img/toPlot.json': '../m.json',
				'a/img/in.json': 'm.json',
				// to a file of a folder that is sent as another kind
				'a/img/toKind.json': '../img2/x.json',
				// session files
				's/open/same.json': 's.json',
				's/open/login.json': '../sessions/s.json',
				's/open/one.json': '../one.json'
			},
			tracks: { A: ['a/l.gz', 'a/u.gz', 'a/own.gz', 'out/l.gz'] },
			creds: { S: { termdb: { '*': jwt } } },
			claimsDirs,
			entries: {
				A: [
					{ value: 'a/img', isDir: true, access: 'download', kind: 'matrixPlot' },
					{ value: 'a/img2', isDir: true, access: 'download', kind: 'image' }
				],
				S: [{ value: 's/one.json', access: 'download', kind: 'massSession', skipLogin: true }]
			}
		})
	}
	// links whose two paths the dataset declares alike, except that one is of a folder and the other is one
	// file, or that only one of the two is in a data folder of claims
	const byFolderOrClaims: [string, string][] = [
		['a/gbtk/toFile.gz', 'from a file of a folder of track files to one track file'],
		['out/l.gz', 'from a path in no data folder of claims']
	]
	let ctx = make({ A: ['a'], S: ['s'] })
	try {
		await readClaims({ A: { dataDirs: ['a'] }, S: { dataDirs: ['s'] } })
		test.equal(await dsSent(ctx, 'A', 'a/img2/x.json'), 'image', 'should send a file of a folder of another kind')
		test.equal(
			await dsSent(ctx, 'A', 'a/img/toKind.json'),
			cannotRead,
			'should not send a link between files of two folders that are sent as different kinds'
		)
		for (const [withDs, by] of [
			[true, 'with the dataset'],
			[false, 'without a dataset']
		] as const) {
			const of = (file: string) => (withDs ? dsTrack(ctx, 'A', file) : track(ctx, file))
			test.equal(await of('a/gbtk/in.gz'), 'ok', `should allow a link between files of a folder of track files, ${by}`)
			test.equal(await of('a/l.gz'), 'ok', `also a path that is declared as one track file, ${by}`)
			test.equal(await of('a/own.gz'), 'ok', `also when no other key declares its file, ${by}`)
			for (const [file, what] of byFolderOrClaims) {
				test.equal(await of(file), cannotRead, `should not allow a link ${what}, ${by}: ${file}`)
			}
			test.equal(
				await of('a/gbtk/toPlot.gz'),
				cannotRead,
				`should not allow a link from a track file to a plot file, ${by}`
			)
			test.equal(await of('a/gbtk/none.gz'), cannotRead, `nor to a file that no key declares, ${by}`)
		}
		test.equal(
			await dsSent(ctx, 'A', 'a/img/in.json'),
			'matrixPlot',
			'should send a link between plot files of a folder'
		)
		test.equal(await sent(ctx, 'a/img/in.json'), 'matrixPlot', 'also without a dataset')
		test.equal(
			await dsSent(ctx, 'A', 'a/img/toPlot.json'),
			cannotRead,
			'should not send a link from a file of a folder of plot files to one plot file'
		)
		test.equal(await sent(ctx, 'a/img/toPlot.json'), cannotRead, 'nor without a dataset')
		test.equal(
			await dsSent(ctx, 'A', 'a/toN.json'),
			cannotRead,
			'should not send a link to a plot file of another kind'
		)
		test.equal(await sent(ctx, 'a/toN.json'), cannotRead, 'nor without a dataset')
		test.equal(
			await dsSent(ctx, 'S', 's/open/same.json'),
			'massSession',
			'should send a link between files of a session folder that is sent without the login'
		)
		test.equal(
			await dsSent(ctx, 'S', 's/open/login.json'),
			cannotRead,
			'should not send a link from that folder to a session that is sent with the login'
		)
		test.equal(
			await dsSent(ctx, 'S', 's/open/one.json'),
			cannotRead,
			'nor to one file that is declared as sent without the login'
		)
		// without claims, a folder and a file are not told apart, as before
		clearDsClaims()
		ctx.done()
		ctx = make()
		for (const [file] of byFolderOrClaims) {
			test.equal(await dsTrack(ctx, 'A', file), 'ok', `should allow ${file} with the dataset, without claims`)
			test.equal(await track(ctx, file), 'ok', `should allow ${file} without a dataset, without claims`)
		}
		test.equal(await dsSent(ctx, 'A', 'a/img/toPlot.json'), 'matrixPlot', 'should send the plot link without claims')
		test.equal(
			await dsSent(ctx, 'S', 's/open/one.json'),
			notAvailable,
			'should not send the session link of a dataset with a credential, without claims'
		)
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/toPlot.gz'), 'ok', 'should allow a link to a plot file without claims')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a link to a path in a data folder of the claims of another dataset', async test => {
	// R, without a login, has links to files of X, with a login, and of Y, without one
	// U, without claims, declares the folder of track files of Y, and has a link to a file of it
	const u = makeDs('u')
	u.queries.singleSampleGbtk.y = { folder: 'y/gbtk' }
	// R declares two session folders of Y; T declares one of them, as sent without its login
	const r = makeDs('r')
	r.cohort.massSessionDirs.push({ dir: 'y/sessions' }, { dir: 'y/s2' })
	// and a session folder of its own and one of Y, both as sent without a login, which R does not have
	r.cohort.massSessionDirs.push({ dir: 'r/open', skipLogin: true }, { dir: 'y/s3', skipLogin: true })
	const t = makeDs('t')
	t.cohort.massSessionDirs.push({ dir: 'y/s2', skipLogin: true })
	const ctx = setup({
		datasets: { R: r, X: makeDs('x'), Y: makeDs('y'), T: t, U: u },
		files: [
			...['r', 'x', 'y', 't', 'u'].flatMap(dsFiles),
			'x/t.gz',
			'x/u.gz',
			'y/t.gz',
			'y/third.gz',
			'y/s2/s.json',
			'y/s3/s.json'
		],
		links: {
			'u/gbtk/ly.gz': '../../y/gbtk/1.gz',
			'r/sessions/a.json': '../../y/sessions/s.json',
			'r/sessions/b.json': '../../y/s2/s.json',
			'r/open/c.json': '../../y/s3/s.json',
			// paths that R declares as one track file
			'r/lx.gz': '../x/t.gz',
			'r/ly.gz': '../y/t.gz',
			'r/third.gz': '../y/third.gz',
			// files of its folder of track files
			'r/gbtk/lu.gz': '../../x/u.gz',
			'r/gbtk/lt.gz': '../../x/t.gz'
		},
		// T, with a login, declares a file of Y by a key of its own
		tracks: { R: ['r/lx.gz', 'r/ly.gz', 'r/third.gz'], T: ['y/third.gz'] },
		creds: { X: { termdb: { '*': jwt } }, T: { termdb: { '*': jwt } } },
		claimsDirs: { R: ['r'], X: ['x'], Y: ['y'] }
	})
	const claims = (x: any[] = [], y: any[] = []) =>
		readClaims({ R: { dataDirs: ['r'] }, X: { dataDirs: ['x'], shares: x }, Y: { dataDirs: ['y'], shares: y } })
	try {
		await claims()
		test.equal(
			await dsTrack(ctx, 'R', 'r/ly.gz'),
			cannotRead,
			'should not allow a link to a file of a dataset without a login that does not share it'
		)
		test.equal(await dsTrack(ctx, 'R', 'r/lx.gz'), cannotRead, 'nor of a dataset with a login')
		await claims([{ path: 'x', with: '*' }], [{ path: 'y', with: ['R', 'T', 'U'] }])
		test.equal(await dsTrack(ctx, 'R', 'r/ly.gz'), 'ok', 'should allow a link to a file that is shared with it')
		test.equal(
			await dsTrack(ctx, 'R', 'r/third.gz'),
			'ok',
			'should allow a link to a shared file that a third dataset with a login declares as well'
		)
		test.equal(await dsTrack(ctx, 'R', 'r/lx.gz'), 'ok', 'also of a dataset with a login, which is not asked')
		test.equal(
			await dsTrack(ctx, 'R', 'r/gbtk/lu.gz'),
			cannotRead,
			'should not allow a link to a shared file that it does not declare'
		)
		test.equal(
			await dsTrack(ctx, 'R', 'r/gbtk/lt.gz'),
			cannotRead,
			'nor from a file of a folder to a shared file that it declares as one file'
		)
		test.equal(await dsTrack(ctx, 'U', 'y/gbtk/1.gz'), 'ok', 'should allow a shared file by its own path')
		test.equal(
			await dsTrack(ctx, 'U', 'u/gbtk/ly.gz'),
			cannotRead,
			'should not allow a link from a path that is not in a data folder of claims to a shared file'
		)
		test.equal(
			await dsSent(ctx, 'R', 'r/sessions/a.json'),
			'massSession',
			'should send a link from a session folder to a file of a shared one that it declares'
		)
		test.equal(
			await dsSent(ctx, 'R', 'r/sessions/b.json'),
			'massSession',
			'also when a third dataset with a login, which the folder is shared with as well, declares it'
		)
		// the same links, for a request without a dataset: the dataset is the one that the saved session names
		for (const file of ['y/sessions/s.json', 'y/s2/s.json']) {
			fs.writeFileSync(path.join(serverconfig.tpmasterdir, file), JSON.stringify({ vocab: { genome, dslabel: 'R' } }))
		}
		test.match(
			await sent(ctx, 'r/sessions/a.json'),
			/^ok with {"from":"session"/,
			'should send the session of an allowed link, for the dataset that the session names'
		)
		test.match(await sent(ctx, 'r/sessions/b.json'), /^ok with {"from":"session"/, 'also the session of the other link')
		test.equal(await dsSent(ctx, 'R', 'y/s3/s.json'), 'massSession', 'should send a shared session by its own path')
		test.equal(
			await dsSent(ctx, 'R', 'r/open/c.json'),
			cannotRead,
			'should not send it as a link from a folder that is sent without a login, also for a dataset without one'
		)
		for (const share of [
			{ path: 'x', with: '*', onlyIfProtected: true },
			{ path: 'x/gbtk', with: '*' },
			{ path: 'x', with: ['Y'] }
		]) {
			await claims([share])
			test.equal(
				await dsTrack(ctx, 'R', 'r/lx.gz'),
				cannotRead,
				`should not allow the link with the share ${JSON.stringify(share)}`
			)
		}
		// a dataset of another genome with the name of the one that shares, registered as the server does and
		// not loaded: it declares the file as a plot file
		await claims([], [{ path: 'y', with: ['R'] }])
		const other: any = makeDs('h')
		other.cohort.matrixplots.plots.push({ name: 't', file: 'y/t.gz' })
		other.label = 'Y'
		other.genomename = 'h'
		setDsListEntries(other, {}, trackDsFileKeys(other))
		test.equal(await dsTrack(ctx, 'R', 'r/ly.gz'), 'ok', 'should not compare a dataset of another genome')
	} finally {
		clearDsClaims()
		ctx.done()
	}

	// L, with a login, has a link to a track file of X, and a link from its session folder that is sent
	// without the login to a session of X, whose folder it declares in the same way
	const l = makeDs('l')
	l.cohort.massSessionDirs.push({ dir: 'l/open', skipLogin: true }, { dir: 'x/sessions', skipLogin: true })
	const ctx2 = setup({
		datasets: { L: l, X: makeDs('x') },
		files: [...dsFiles('l'), ...dsFiles('x'), 'x/t.gz', 'l/open/s.json'],
		links: { 'l/lx.gz': '../x/t.gz', 'l/open/x.json': '../../x/sessions/s.json' },
		tracks: { L: ['l/lx.gz'] },
		creds: { L: { termdb: { '*': jwt } }, X: { termdb: { '*': jwt } } },
		claimsDirs: { L: ['l'], X: ['x'] }
	})
	try {
		await readClaims({
			L: { dataDirs: ['l'] },
			X: { dataDirs: ['x'], shares: [{ path: 'x', with: ['L'], onlyIfProtected: true }] }
		})
		test.equal(
			await dsTrack(ctx2, 'L', 'l/lx.gz'),
			'401 login of L',
			'should ask the login of the dataset of the request'
		)
		test.equal(
			await dsTrack(ctx2, 'L', 'l/lx.gz', undefined, sessionOf(ctx2, 'L')),
			'ok',
			'should allow the link with that login, without the login of the dataset that shares'
		)
		ctx2.auth.sessions.clear()
		test.equal(await dsSent(ctx2, 'L', 'l/open/s.json'), 'massSession', 'should send its own session without the login')
		test.equal(
			await dsSent(ctx2, 'L', 'l/open/x.json'),
			cannotRead,
			'should not send, without the login, a link from that folder to a shared session'
		)
		test.equal(
			await dsSent(ctx2, 'L', 'l/open/x.json', { cookies: sessionOf(ctx2, 'L') }),
			cannotRead,
			'nor with the login'
		)
	} finally {
		clearDsClaims()
		ctx2.done()
	}
	test.end()
})

tape('a request with a dataset: a link from a path that the claims of another dataset share with it', async test => {
	// O, without a login, declares a folder of track files in the folder of P, with a login; its files are
	// links. It also declares the folder of track files of G, by a key of its own.
	const o = makeDs('o')
	o.queries.singleSampleGbtk.n = { folder: 'p/lent' }
	o.queries.singleSampleGbtk.g = { folder: 'gg/gbtk' }
	const ctx = setup({
		datasets: { P: makeDs('p'), O: o, G: makeDs('gg') },
		files: [...['p', 'o', 'gg'].flatMap(dsFiles), 'o/u.gz', 'gg/t.gz', 'p/lent/real.gz', 'p/not.gz'],
		links: {
			'p/lent/own.gz': '../../o/gbtk/1.gz',
			'p/lent/none.gz': '../../o/u.gz',
			'p/lent/same.gz': 'real.gz',
			'p/lent/undeclared.gz': '../not.gz',
			'p/lent/third.gz': '../../gg/gbtk/1.gz'
		},
		creds: { P: { termdb: { '*': jwt } } },
		claimsDirs: { P: ['p'], O: ['o'], G: ['gg'] }
	})
	const claims = (g: any[] = []) =>
		readClaims({
			P: { dataDirs: ['p'], shares: [{ path: 'p', with: ['O'] }] },
			O: { dataDirs: ['o'] },
			G: { dataDirs: ['gg'], shares: g }
		})
	try {
		await claims()
		test.equal(await dsTrack(ctx, 'O', 'p/lent/real.gz'), 'ok', 'should allow a file of the shared folder')
		test.equal(await dsTrack(ctx, 'O', 'p/lent/own.gz'), 'ok', 'should allow a link to a file in its own folder')
		test.equal(await dsTrack(ctx, 'O', 'p/lent/none.gz'), cannotRead, 'should not when it does not declare that file')
		test.equal(await dsTrack(ctx, 'O', 'p/lent/same.gz'), 'ok', 'should allow a link to another file of the same share')
		test.equal(
			await dsTrack(ctx, 'O', 'p/lent/undeclared.gz'),
			cannotRead,
			'should not when it does not declare that file'
		)
		test.equal(
			await dsTrack(ctx, 'O', 'p/lent/third.gz'),
			cannotRead,
			'should not allow a link to a file of a third dataset that does not share it'
		)
		await claims([{ path: 'gg', with: '*', onlyIfProtected: true }])
		test.equal(
			await dsTrack(ctx, 'O', 'p/lent/third.gz'),
			cannotRead,
			'nor one that it shares only with a dataset that has a credential'
		)
		await claims([{ path: 'gg', with: '*' }])
		test.equal(
			await dsTrack(ctx, 'O', 'p/lent/third.gz'),
			'ok',
			'should allow it when the third dataset shares the file'
		)
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: a link to a path in a data folder of claims', async test => {
	const ctx = setup({
		datasets: { A: makeDs('a'), P: makeDs('p') },
		files: [...dsFiles('a'), ...dsFiles('p'), 'free/t.bw', 'free/one.bw'],
		links: {
			'free/open.gz': '../a/gbtk/1.gz',
			'free/login.gz': '../p/gbtk/1.gz',
			'free/again.gz': 'login.gz',
			'a/gbtk/free.gz': '../../free/t.bw',
			'a/gbtk/one.gz': '../../free/one.bw'
		},
		// A declares a file in no data folder of claims as one track file
		tracks: { A: ['free/one.bw'] },
		creds: { P: { termdb: { '*': jwt } } },
		claimsDirs: { A: ['a'], P: ['p'] }
	})
	try {
		await readClaims({ A: { dataDirs: ['a'], shares: [{ path: 'a', with: '*' }] }, P: { dataDirs: ['p'] } })
		test.equal(
			await track(ctx, 'free/open.gz'),
			cannotRead,
			'should not allow a link from a path of no dataset to a file of a dataset, also one that is shared'
		)
		test.equal(await track(ctx, 'free/login.gz'), cannotRead, 'nor to a file of a dataset with a login')
		test.equal(await track(ctx, 'free/again.gz'), cannotRead, 'nor a link to such a link')
		test.equal(await track(ctx, 'a/gbtk/free.gz'), 'ok', 'should allow a link to a file in no data folder of claims')
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/free.gz'), 'ok', 'also with the dataset')
		// folder or file is compared only for a path on disk in a data folder of claims
		test.equal(
			await track(ctx, 'a/gbtk/one.gz'),
			'ok',
			'should allow a link from a folder of track files to such a file that is declared as one track file'
		)
		test.equal(await dsTrack(ctx, 'A', 'a/gbtk/one.gz'), 'ok', 'also with the dataset')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: a path in a data folder of the claims of one dataset', async test => {
	const ctx = setup({
		datasets: { A: makeDs('a'), P: makeDs('p'), N: makeDs('n'), B: makeDs('b') },
		dsEntries: [
			...['A', 'P', 'N', 'B'].map(name => ({ name, jsfile: `${name}.js` })),
			{ name: 'Skipped', jsfile: 'Skipped.js', skip: true }
		],
		files: [
			...dsFiles('a'),
			...dsFiles('p'),
			...dsFiles('n'),
			...dsFiles('b'),
			'a/x.gz',
			'a/x.json',
			'a/t.json',
			'a/gbtk/2.gz',
			's/t.gz'
		],
		// a file in the folder of the dataset that is not loaded, which a loaded dataset declares; and a track
		// file of the first dataset
		tracks: { A: ['a/t.json'], B: ['s/t.gz', 'a/gbtk/2.gz'] },
		creds: { P: { termdb: { '*': jwt } }, N: { burden: { '*': jwt } } },
		claimsDirs: { A: ['a'], P: ['p'], N: ['n'], B: ['b'] }
	})
	try {
		await readClaims({
			A: { dataDirs: ['a/'] },
			P: { dataDirs: ['p'], shares: [{ path: 'p', with: '*' }] },
			N: { dataDirs: ['n'] },
			B: { dataDirs: ['b'] },
			Skipped: { dataDirs: ['s'] }
		})
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should allow a track file of a dataset without a login')
		test.equal(await track(ctx, 'a/gbtk/2.gz'), 'ok', 'also one that another dataset without a login declares')
		test.equal(await sent(ctx, 'a/m.json'), 'matrixPlot', 'should send its file, as its kind')
		test.equal(await sent(ctx, 'a/m.json', 'text'), notAvailable, 'should not send it as another format')
		test.equal(await track(ctx, 'a/m.json'), notAvailable, 'should not allow a file that it sends as a track')
		test.equal(await sent(ctx, 'a/t.json'), notAvailable, 'should not send its track file as a whole file')
		test.equal(await track(ctx, 'a/sessions/s.json'), notAvailable, 'should not allow a session file as a track')
		for (const dir of ['p', 'n']) {
			test.equal(await track(ctx, `${dir}/gbtk/1.gz`), notAvailable, `should not allow the track file of ${dir}`)
			test.equal(await sent(ctx, `${dir}/m.json`), notAvailable, `should not send the file of ${dir}`)
		}
		const cookies = sessionOf(ctx, 'P')
		test.equal(
			await track(ctx, 'p/gbtk/1.gz', undefined, cookies),
			notAvailable,
			'should not allow one that is shared with every dataset, also with the session of its dataset'
		)
		test.equal(await track(ctx, 's/t.gz'), notAvailable, 'should not allow a file of a dataset that is not loaded')
		// each answer of the login check of a request by itself, for the dataset of the claims
		const none = { require: () => ({ ok: true as const }), has: () => false, asks: () => false, forbids: () => false }
		const check = { use: 'track' as const, resolved: { by: 'path' as const, file: 'a/gbtk/1.gz' } }
		for (const key of ['has', 'asks', 'forbids'] as const) {
			let error: string | undefined
			try {
				await checkTpPath(check, ctx.genomes, { ...none, [key]: (d: any) => d.dslabel == 'A' })
			} catch (e: any) {
				error = `${e?.status} ${e?.error}`
			}
			test.equal(error, notAvailable, `should not allow its track file when ${key}() is true for it`)
		}
		test.equal((await checkTpPath(check, ctx.genomes, none)).file, 'a/gbtk/1.gz', 'should when none of them is')
		// with an entry of the path list for the folder, as a host may have one
		serverconfig.whiteListPaths = ['free/', 'a/']
		test.equal(await track(ctx, 'a/x.gz'), notAvailable, 'should not allow a file that the dataset does not declare')
		test.equal(await sent(ctx, 'a/x.json'), notAvailable, 'should not send such a file')
		test.equal(await sent(ctx, 'a/db', 'text'), notAvailable, 'should not send a file of a key that is not sent')
		// a dataset whose init failed keeps its claims and what it declares
		const a = ctx.genomes[genome].datasets.A
		delete ctx.genomes[genome].datasets.A
		test.equal(
			await track(ctx, 'a/gbtk/1.gz'),
			notAvailable,
			'should not allow the track file of one that is not loaded'
		)
		test.equal(await sent(ctx, 'a/m.json'), notAvailable, 'should not send its file')
		ctx.genomes[genome].datasets.A = { ...a }
		test.equal(
			await track(ctx, 'a/gbtk/1.gz'),
			notAvailable,
			'should not allow it when another dataset is loaded under its name'
		)
		ctx.genomes.other = { datasets: { A: a } }
		test.equal(
			await track(ctx, 'a/gbtk/1.gz'),
			notAvailable,
			'should not allow it when the dataset is loaded under another genome'
		)
		// registers a dataset as when it is loaded, without a data folder
		const load = (ds: any, genomename: string) => {
			ds.label = 'A'
			ds.genomename = genomename
			ctx.genomes[genomename] = { datasets: { ...ctx.genomes[genomename]?.datasets, A: ds } }
			setDsListEntries(ds, {}, trackDsFileKeys(ds))
		}
		// another dataset is loaded under its name, with files in another folder; and a dataset with its name
		// and its files is loaded under another genome
		load(makeDs('a2'), genome)
		load(makeDs('a'), 'other')
		test.equal(
			await track(ctx, 'a/gbtk/1.gz'),
			notAvailable,
			'should not allow it by what the dataset declared before another one was loaded under its name'
		)
		test.equal(
			await track(ctx, 'a/gbtk/2.gz'),
			notAvailable,
			'should not allow a track file that another loaded dataset of the genome declares'
		)
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: a path of the claims of a dataset that another dataset declares', async test => {
	const p = makeDs('p')
	const b = makeDs('b')
	const f = makeDs('f')
	// a dataset with a login: the plot file, and the folder of track files, of the dataset of the claims
	p.cohort.matrixplots.plots.push({ name: 'shared', file: 'a/m.json' })
	p.queries.singleSampleGbtk.other = { folder: 'a/gbtk' }
	// a dataset without a login: each of the two in another way
	b.cohort.matrixplots.plots.push({ name: 'track', file: 'a/gbtk/2.json' })
	// a dataset whose init fails
	f.cohort.matrixplots.plots.push({ name: 'shared', file: 'a/n.json' })
	// the dataset of the claims, with two more plot files
	const a = makeDs('a')
	a.cohort.matrixplots.plots.push({ name: 'n', file: 'a/n.json' }, { name: 'k', file: 'a/k.json' })
	const again = setup({
		datasets: { A: a, P: p, B: b, F: f },
		dsEntries: [
			...['A', 'P', 'B', 'F'].map(name => ({ name, jsfile: `${name}.js` })),
			{ name: 'Named', jsfile: 'Named.js', skip: true },
			{ name: 'Dirs', jsfile: 'Dirs.js', skip: true, dataDirs: ['a/dirs'] }
		],
		files: [
			...dsFiles('a'),
			...dsFiles('p'),
			...dsFiles('b'),
			...dsFiles('f'),
			'a/gbtk/2.json',
			'a/gbtk/3.gz',
			'a/n.json',
			'a/k.json',
			'a/gbtk/named/1.gz',
			'a/dirs/1.gz'
		],
		tracks: { A: ['a/dirs/1.gz'], B: ['a/k.json'], F: ['a/gbtk/3.gz'] },
		creds: { P: { termdb: { '*': jwt } } },
		claimsDirs: { A: ['a'], P: ['p'], B: ['b'], F: ['f'] }
	})
	delete again.genomes[genome].datasets.F
	// what is asked without a dataset: the checks of the path => the answer when the dataset of the claims
	// decides, and the answer without claims, where only what the dataset with a login declares is kept
	const requests: [string, () => Promise<string>, string, string][] = [
		['a track file that a dataset with a login also declares', () => track(again, 'a/gbtk/1.gz'), 'ok', notAvailable],
		['a file that a dataset with a login also declares', () => sent(again, 'a/m.json'), 'matrixPlot', notAvailable],
		// in the folder of track files that the dataset with a login declares
		['a track file that another dataset sends as a file', () => track(again, 'a/gbtk/2.json'), 'ok', notAvailable],
		['a file that another dataset has as a track file', () => sent(again, 'a/k.json'), 'matrixPlot', 'matrixPlot'],
		[
			'a track file that a dataset that is not loaded also declares',
			() => track(again, 'a/gbtk/3.gz'),
			'ok',
			notAvailable
		],
		[
			'a file that a dataset that is not loaded also declares',
			() => sent(again, 'a/n.json'),
			'matrixPlot',
			'matrixPlot'
		]
	]
	try {
		for (const [name, request, , answer] of requests) {
			test.equal(await request(), answer, `should answer for ${name} as a file of no dataset, without claims`)
		}
		await readClaims({ A: { dataDirs: ['a'] }, P: { dataDirs: ['p'] }, B: { dataDirs: ['b'] }, F: { dataDirs: ['f'] } })
		for (const [name, request, answer] of requests) {
			test.equal(await request(), answer, `should answer for ${name}, by the dataset of the claims`)
		}
		test.equal(await sent(again, 'a/gbtk/2.json'), notAvailable, 'should not send what only another dataset sends')
		test.equal(
			await track(again, 'a/k.json'),
			notAvailable,
			'should not allow what only another dataset has as a track'
		)
		// in a data folder of claims, a dataset that is not loaded is not looked for by its name as a folder,
		// and the dataDirs of a dataset entry is not read
		test.equal(
			await track(again, 'a/gbtk/named/1.gz'),
			'ok',
			'should allow a file in a folder with the name of a dataset that is not loaded, by the dataset of the claims'
		)
		test.equal(
			await track(again, 'a/dirs/1.gz'),
			'ok',
			'should allow a file in a folder that is the dataDirs of the entry of a dataset that is not loaded'
		)
		// the answer for a request that names the other dataset is the one of that dataset
		test.equal(await dsTrack(again, 'P', 'a/gbtk/1.gz'), notAvailable, 'should not allow it for the other dataset')
	} finally {
		clearDsClaims()
		again.done()
	}
	test.end()
})

tape('a request without a dataset: the files that a dataset has under filesByPath', async test => {
	// a dataset with a json file, an image file, a track file, and a folder of track files that has a json file
	// and an image file of its own
	const byPath = (dir: string) => {
		const ds = makeDs(dir)
		ds.filesByPath = {
			jsonFiles: [`${dir}/tk.json`, `${dir}/tracks/in.json`, `${dir}/both.json`, `${dir}/both.png`],
			imageFiles: [`${dir}/legend.png`, `${dir}/tracks/in.png`, `${dir}/both.png`],
			trackFiles: [`${dir}/one.bam`, `${dir}/both.json`],
			trackDirs: [`${dir}/tracks`]
		}
		return ds
	}
	const byPathFiles = (dir: string) => [
		...dsFiles(dir),
		`${dir}/tk.json`,
		`${dir}/tracks/in.json`,
		`${dir}/tracks/in.png`,
		`${dir}/tracks/other.png`,
		`${dir}/legend.png`,
		`${dir}/both.png`,
		`${dir}/other.png`,
		`${dir}/tracks/1.bw`,
		`${dir}/tracks/other.json`,
		`${dir}/one.bam`,
		`${dir}/two.bam`,
		`${dir}/both.json`,
		`${dir}/other.json`
	]
	// R requires a credential and has none; F is not loaded
	const r = byPath('r')
	r.requiresAuthCred = true
	const ctx = setup({
		datasets: { A: byPath('a'), P: byPath('p'), R: r, F: byPath('f'), B: makeDs('b') },
		files: [...['a', 'p', 'r', 'f'].flatMap(byPathFiles), ...dsFiles('b')],
		creds: { P: { termdb: { '*': jwt } } },
		claimsDirs: { A: ['a'], P: ['p'], R: ['r'], F: ['f'], B: ['b'] }
	})
	try {
		await readClaims({
			A: { dataDirs: ['a'] },
			P: { dataDirs: ['p'] },
			R: { dataDirs: ['r'] },
			F: { dataDirs: ['f'] },
			B: { dataDirs: ['b'] }
		})
		test.equal(await sent(ctx, 'f/tk.json'), 'json', 'should send the json file of a dataset while it is loaded')
		test.equal(await track(ctx, 'f/one.bam'), 'ok', 'should allow its track file while it is loaded')
		test.equal(await sent(ctx, 'f/legend.png', 'image'), 'image', 'should send its image file while it is loaded')
		delete ctx.genomes[genome].datasets.F
		test.equal(await sent(ctx, 'a/tk.json'), 'json', 'should send a json file of a dataset without a login')
		test.equal(await sent(ctx, 'a/tk.json', 'text'), notAvailable, 'should not send it as another format')
		test.equal(await track(ctx, 'a/tk.json'), notAvailable, 'should not allow it as a track file')
		test.equal(await track(ctx, 'a/one.bam'), 'ok', 'should allow its track file')
		test.equal(await track(ctx, 'a/tracks/1.bw'), 'ok', 'should allow a file of its folder of track files')
		test.equal(await sent(ctx, 'a/tracks/in.json'), 'json', 'should send a json file in that folder as json')
		test.equal(await track(ctx, 'a/tracks/in.json'), notAvailable, 'should not allow that file as a track file')
		test.equal(
			await sent(ctx, 'a/tracks/other.json'),
			notAvailable,
			'should not send another file of that folder as a whole file'
		)
		test.equal(await track(ctx, 'a/tracks/none.bw'), cannotRead, 'should not allow a file that does not exist')
		test.equal(await sent(ctx, 'a/legend.png', 'image'), 'image', 'should send an image file of the dataset')
		test.equal(await sent(ctx, 'a/legend.png'), notAvailable, 'should not send it as json')
		test.equal(await sent(ctx, 'a/legend.png', 'text'), notAvailable, 'nor as text')
		test.equal(await track(ctx, 'a/legend.png'), notAvailable, 'should not allow it as a track file')
		test.equal(await sent(ctx, 'a/tracks/in.png', 'image'), 'image', 'should send an image file in the track folder')
		test.equal(await track(ctx, 'a/tracks/in.png'), notAvailable, 'should not allow that file as a track file')
		test.equal(
			await sent(ctx, 'a/tracks/other.png', 'image'),
			notAvailable,
			'should not send another image of that folder as a whole file'
		)
		test.equal(await track(ctx, 'a/tracks/other.png'), 'ok', 'should allow that other file as a track file')
		test.equal(
			await sent(ctx, 'a/both.png', 'image'),
			notAvailable,
			'should not send a file that is listed as image and json'
		)
		test.equal(await sent(ctx, 'a/both.png'), notAvailable, 'neither as an image nor as json')
		// the content of a listed image file, as the route sends it
		const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
		fs.writeFileSync(path.join(serverconfig.tpmasterdir, 'a/legend.png'), Buffer.from(png, 'base64'))
		const content: any = await checkTpFileRequest(
			{ by: 'path', file: 'a/legend.png', format: 'image' },
			ctx.genomes,
			getTpFileLogin(makeReq(ctx, '/termdb/file'))
		)
		test.deepEqual(
			[content.kind, content.width, content.height, content.src],
			['image', 1, 1, `data:image/png;base64,${png}`],
			'should send the content of the image file with its size'
		)
		test.equal(await sent(ctx, 'a/both.json'), notAvailable, 'should not send a file that is listed as both')
		test.equal(await track(ctx, 'a/both.json'), notAvailable, 'nor allow it as a track file')
		for (const [dir, state] of [
			['p', 'has a login'],
			['r', 'requires a credential and has none'],
			['f', 'is not loaded']
		]) {
			test.equal(await sent(ctx, `${dir}/tk.json`), notAvailable, `should not send the json file of one that ${state}`)
			test.equal(await sent(ctx, `${dir}/legend.png`, 'image'), notAvailable, `nor the image file of one that ${state}`)
			test.equal(
				await sent(ctx, `${dir}/tracks/in.png`, 'image'),
				notAvailable,
				`nor an image file in the track folder of one that ${state}`
			)
			test.equal(
				await track(ctx, `${dir}/one.bam`),
				notAvailable,
				`should not allow the track file of one that ${state}`
			)
			test.equal(
				await track(ctx, `${dir}/tracks/1.bw`),
				notAvailable,
				`nor a file of the track folder of one that ${state}`
			)
			test.equal(
				await sent(ctx, `${dir}/tracks/in.json`),
				notAvailable,
				`nor send a json file in the folder of one that ${state}`
			)
		}
		const cookies = sessionOf(ctx, 'P')
		test.equal(
			await sent(ctx, 'p/tk.json', 'json', undefined, cookies),
			notAvailable,
			'should not send the json file of a dataset with a login, also with its session'
		)
		test.equal(await track(ctx, 'p/one.bam', undefined, cookies), notAvailable, 'nor allow its track file')

		// with the dataset: the answer of that dataset
		test.equal(await dsSent(ctx, 'A', 'a/tk.json'), 'json', 'should send the json file for its dataset')
		test.equal(await dsTrack(ctx, 'A', 'a/one.bam'), 'ok', 'should allow the track file for its dataset')
		test.equal(await dsTrack(ctx, 'A', 'a/tracks/1.bw'), 'ok', 'and a file of its folder of track files')
		test.equal(await dsSent(ctx, 'A', 'a/tracks/in.json'), 'json', 'should send a json file in that folder as json')
		test.equal(await dsTrack(ctx, 'A', 'a/tracks/in.json'), notAvailable, 'should not allow that file as a track file')
		test.equal(await dsTrack(ctx, 'A', 'a/tk.json'), notAvailable, 'nor the json file of the dataset')
		test.equal(
			await dsSent(ctx, 'A', 'a/tracks/other.json'),
			notAvailable,
			'should not send another file of the folder'
		)
		test.equal(await dsSent(ctx, 'P', 'p/tk.json'), '401 login of P', 'should ask the login of a dataset that has one')
		test.equal(await dsTrack(ctx, 'P', 'p/one.bam'), '401 login of P', 'also for its track file')
		test.equal(await dsSent(ctx, 'P', 'p/tk.json', { cookies }), 'json', 'should send its json file with it')
		test.equal(await dsSent(ctx, 'A', 'a/legend.png'), 'image', 'should send the image file for its dataset')
		test.equal(await dsSent(ctx, 'A', 'a/tracks/in.png'), 'image', 'and an image file in the track folder')
		test.equal(await dsTrack(ctx, 'A', 'a/tracks/in.png'), notAvailable, 'should not allow that file as a track file')
		test.equal(
			await dsSent(ctx, 'A', 'a/tracks/other.png'),
			notAvailable,
			'should not send another image of the folder'
		)
		test.equal(await dsSent(ctx, 'P', 'p/legend.png'), '401 login of P', 'should ask the login for the image file')
		test.equal(await dsSent(ctx, 'P', 'p/legend.png', { cookies }), 'image', 'should send the image file with it')
		test.equal(
			await dsSent(ctx, 'R', 'r/legend.png'),
			'403 no credentials set up for this dataset',
			'should not send the image file of a dataset that requires a credential and has none'
		)
		test.equal(await dsSent(ctx, 'B', 'a/legend.png'), notAvailable, 'should not send the image for another dataset')
		test.equal(await dsTrack(ctx, 'P', 'p/one.bam', undefined, cookies), 'ok', 'should allow its track file with it')
		test.equal(await dsTrack(ctx, 'P', 'p/tracks/1.bw', undefined, cookies), 'ok', 'and a file of its folder')
		test.equal(
			await dsSent(ctx, 'R', 'r/tk.json'),
			'403 no credentials set up for this dataset',
			'should not send the json file of a dataset that requires a credential and has none'
		)
		test.equal(await dsTrack(ctx, 'R', 'r/one.bam'), '403 no credentials set up for this dataset', 'nor its track file')
		test.equal(await dsSent(ctx, 'B', 'a/tk.json'), notAvailable, 'should not send it for another dataset')
		test.equal(await dsTrack(ctx, 'B', 'a/one.bam'), notAvailable, 'nor allow the track file for another dataset')

		// with an entry of the path list for the folder, as a host may have one
		serverconfig.whiteListPaths = ['free/', 'a/']
		test.equal(await sent(ctx, 'a/other.json'), notAvailable, 'should not send a file that the dataset does not list')
		test.equal(await track(ctx, 'a/two.bam'), notAvailable, 'nor allow a track file that it does not list')
		test.equal(await sent(ctx, 'a/other.png', 'image'), notAvailable, 'nor send an image that it does not list')
	} finally {
		clearDsClaims()
		ctx.done()
	}

	// datasets without claims: every dataset that lists the path decides
	const again = setup({
		datasets: { A: byPath('a'), P: byPath('p') },
		files: ['a', 'p'].flatMap(byPathFiles),
		creds: { P: { termdb: { '*': jwt } } }
	})
	try {
		test.equal(await sent(again, 'a/tk.json'), 'json', 'should send the json file of a dataset without claims')
		test.equal(await sent(again, 'a/legend.png', 'image'), 'image', 'and its image file')
		test.equal(await sent(again, 'p/legend.png', 'image'), notAvailable, 'not the image of one that has a login')
		test.equal(await track(again, 'a/tracks/1.bw'), 'ok', 'should allow a file of its folder of track files')
		test.equal(await sent(again, 'p/tk.json'), notAvailable, 'should not send the json file of one that has a login')
		test.equal(await track(again, 'p/tracks/1.bw'), notAvailable, 'nor allow a file of its folder of track files')
	} finally {
		again.done()
	}
	test.end()
})

tape('a request without a dataset: a dataset that requires a credential and has none', async test => {
	const flagged = makeDs('d')
	flagged.requiresAuthCred = true
	const ctx = setup({
		datasets: { A: makeDs('a'), D: flagged },
		files: [...dsFiles('a'), ...dsFiles('d')],
		claimsDirs: { A: ['a'], D: ['d'] }
	})
	try {
		await readClaims({ A: { dataDirs: ['a'], requiresAuthCred: false }, D: { dataDirs: ['d'] } })
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should allow the track file of a dataset that requires none')
		test.equal(await track(ctx, 'd/gbtk/1.gz'), notAvailable, 'should not for a dataset whose file requires one')
		test.equal(await sent(ctx, 'd/m.json'), notAvailable, 'nor send its file')
		await readClaims({ A: { dataDirs: ['a'], requiresAuthCred: true }, D: { dataDirs: ['d'] } })
		test.equal(await track(ctx, 'a/gbtk/1.gz'), notAvailable, 'should not for a dataset whose claims require one')
		test.equal(await sent(ctx, 'a/m.json'), notAvailable, 'nor send its file')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset: a dataset that requires a credential and has none', async test => {
	const noCredential = '403 no credentials set up for this dataset'
	const write = (file: string, dslabel: string) =>
		fs.writeFileSync(path.join(serverconfig.tpmasterdir, file), JSON.stringify({ vocab: { genome, dslabel } }))
	// D by its dataset file, C by its claims; each also has a plot file and a track file in the folder of A,
	// and a session folder that it declares as sent without a login
	const make = (dir: string) => {
		const ds = makeDs(dir)
		ds.cohort.matrixplots.plots.push({ name: 'other', file: `a/${dir}.json` })
		ds.cohort.massSessionDirs.push({ dir: `${dir}/open`, skipLogin: true })
		return ds
	}
	const d = make('d')
	d.requiresAuthCred = true
	// W requires one and has one; U has no claims, and requires one by its dataset file
	const w = makeDs('w')
	w.requiresAuthCred = true
	const u = makeDs('u')
	u.requiresAuthCred = true
	const ctx = setup({
		datasets: { A: makeDs('a'), D: d, C: make('c'), W: w, U: u },
		files: [
			...['a', 'd', 'c', 'w', 'u'].flatMap(dsFiles),
			...['d', 'c'].flatMap(dir => [`a/${dir}.json`, `a/${dir}.gz`, `${dir}/open/s.json`])
		],
		tracks: { D: ['a/d.gz'], C: ['a/c.gz'] },
		creds: { W: { termdb: { '*': jwt } } },
		claimsDirs: { A: ['a'], D: ['d'], C: ['c'], W: ['w'] }
	})
	const claims = (c: boolean) => ({
		A: { dataDirs: ['a'], shares: [{ path: 'a', with: '*' }] },
		D: { dataDirs: ['d'] },
		C: { dataDirs: ['c'], requiresAuthCred: c },
		W: { dataDirs: ['w'], requiresAuthCred: true }
	})
	try {
		await readClaims(claims(false))
		test.equal(
			await dsTrack(ctx, 'C', 'c/gbtk/1.gz'),
			'ok',
			'should allow a track file of a dataset that requires none'
		)
		test.equal(await dsSent(ctx, 'C', 'a/c.json'), 'matrixPlot', 'should send a shared file for it')
		await readClaims(claims(true))
		for (const [dslabel, dir, by] of [
			['D', 'd', 'by its dataset file'],
			['C', 'c', 'by its claims']
		]) {
			const of = `for a dataset that requires a credential ${by}`
			test.equal(await dsTrack(ctx, dslabel, `${dir}/gbtk/1.gz`), noCredential, `should not allow its track file ${of}`)
			test.equal(await dsSent(ctx, dslabel, `${dir}/m.json`), noCredential, `should not send its plot file ${of}`)
			test.equal(await dsSent(ctx, dslabel, `${dir}/m.json`, { name: 'm' }), noCredential, `nor by its name ${of}`)
			test.equal(await dsTrack(ctx, dslabel, `a/${dir}.gz`), noCredential, `should not allow a shared track file ${of}`)
			test.equal(await dsSent(ctx, dslabel, `a/${dir}.json`), noCredential, `should not send a shared plot file ${of}`)
			test.equal(
				await dsSent(ctx, dslabel, `${dir}/open/s.json`),
				noCredential,
				`should not send a file that it declares as sent without a login ${of}`
			)
			write(`${dir}/sessions/s.json`, dslabel)
			test.equal(
				await sent(ctx, `${dir}/sessions/s.json`),
				noCredential,
				`should not send a session that names it ${of}`
			)
			test.equal(
				await dsTrack(ctx, dslabel, `${dir}/m.json`),
				notAvailable,
				`should not say so for a file that it does not declare for the use ${of}`
			)
			test.equal(await dsSent(ctx, dslabel, 'a/m.json'), notAvailable, `nor for a file that it does not declare ${of}`)
			test.equal(await dsSent(ctx, dslabel, 'w/m.json'), notAvailable, `nor for a file of another dataset ${of}`)
		}
		test.equal(
			await dsSent(ctx, 'U', 'u/m.json'),
			notAvailable,
			'should not send a file of such a dataset without claims, as a file of no dataset'
		)
		test.equal(await dsTrack(ctx, 'U', 'u/gbtk/1.gz'), notAvailable, 'nor allow its track file')
		test.equal(
			await dsTrack(ctx, 'A', 'a/gbtk/1.gz'),
			'ok',
			'should still allow a file of a dataset that requires none'
		)
		test.equal(
			await dsSent(ctx, 'W', 'w/m.json'),
			'401 login of W',
			'should ask the login of a dataset that has a credential'
		)
		test.equal(
			await dsSent(ctx, 'W', 'w/m.json', { cookies: sessionOf(ctx, 'W') }),
			'matrixPlot',
			'should send its file with its login'
		)
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: a path in a data folder of claims only in another spelling', async test => {
	// a folder whose name is the one of the claims in another form of its letter, with its own files
	const wide = 'ａ'
	const ctx = setup({
		datasets: { A: makeDs('a') },
		dsEntries: [
			{ name: 'A', jsfile: 'A.js' },
			{ name: 'Skipped', jsfile: 'Skipped.js', skip: true }
		],
		files: [...dsFiles('a'), `${wide}/t.gz`, `${wide}/t.json`, 'ｓ/t.gz'],
		links: { [`${wide}/l.gz`]: '../a/gbtk/1.gz', 'a/gbtk/l.gz': `../../${wide}/t.gz` },
		// the dataset declares a file of that folder
		tracks: { A: [`${wide}/t.gz`] },
		claimsDirs: { A: ['a'] }
	})
	try {
		serverconfig.whiteListPaths = ['free/', `${wide}/`, 'A/', 'ｓ/']
		test.equal(await track(ctx, `${wide}/t.gz`), 'ok', 'should allow a file of that folder, without claims')
		await readClaims({ A: { dataDirs: ['a'] }, Skipped: { dataDirs: ['s'] } })
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should allow the track file of the dataset, as written')
		test.equal(await track(ctx, `${wide}/t.gz`), notAvailable, 'should not allow a file of that folder')
		test.equal(await sent(ctx, `${wide}/t.json`), notAvailable, 'should not send a file of that folder')
		test.equal(await track(ctx, 'A/gbtk/1.gz'), notAvailable, 'should not allow the track file in other letter case')
		test.equal(await sent(ctx, 'A/m.json'), notAvailable, 'should not send its file in other letter case')
		test.equal(await sent(ctx, 'A/sessions/s.json'), notAvailable, 'nor a session file')
		test.equal(await track(ctx, 'ｓ/t.gz'), notAvailable, 'also of a dataset that is not loaded')
		test.equal(await track(ctx, `${wide}/l.gz`), notAvailable, 'should not allow a link from that folder to its file')
		test.equal(await track(ctx, 'a/gbtk/l.gz'), cannotRead, 'should not allow a link to a file of that folder')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: a session file in a data folder of claims', async test => {
	const b = makeDs('b')
	// another dataset has the folder of the dataset of the claims as a session folder
	b.cohort.massSessionDirs.push({ dir: 'a' })
	const ctx = setup({
		datasets: { A: makeDs('a'), B: b, C: makeDs('c') },
		files: [...dsFiles('a'), ...dsFiles('b'), ...dsFiles('c'), 'c/sessions/named.json'],
		claimsDirs: { A: ['a'], B: ['b'], C: ['c'] }
	})
	try {
		fs.writeFileSync(
			path.join(serverconfig.tpmasterdir, 'c/sessions/named.json'),
			JSON.stringify({ vocab: { genome, dslabel: 'C' } })
		)
		await readClaims({ A: { dataDirs: ['a'] }, B: { dataDirs: ['b'] }, C: { dataDirs: ['c'] } })
		test.match(
			await sent(ctx, 'c/sessions/named.json'),
			/^ok with {"from":"session"/,
			'should send a session that names its dataset'
		)
		test.equal(
			await sent(ctx, 'c/sessions/s.json'),
			notAvailable,
			'should not send a session that names no dataset, also of a dataset without a login'
		)
		test.equal(await sent(ctx, 'c/sessions/named.json', 'text'), notAvailable, 'should not send a session as text')
		test.equal(await sent(ctx, 'c/m.json'), 'matrixPlot', 'should send another file of that dataset')
		test.equal(
			await sent(ctx, 'a/m.json'),
			'matrixPlot',
			'should send a file of a dataset that another dataset has in a session folder: it is not read as a session'
		)
		test.equal(
			await sent(ctx, 'a/sessions/s.json'),
			notAvailable,
			'should not send a session of the dataset that names no dataset, in such a folder'
		)
		test.equal(await track(ctx, 'a/gbtk/1.gz'), 'ok', 'should allow a track file of the dataset in such a folder')
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: the session folder is one of the dataset of the claims', async test => {
	const session = /^ok with {"from":"session"/
	const one = (file: string) => ({ value: file, access: 'download', kind: 'massSession' })
	const write = (file: string, dslabel?: string) =>
		fs.writeFileSync(
			path.join(serverconfig.tpmasterdir, file),
			JSON.stringify(dslabel ? { vocab: { genome, dslabel } } : {})
		)
	// O, without a login, declares as its own: the session folder of P, with a login, and of X, without
	// one; a file of the session folder of P as a plot file; and another one as one session file
	const o = makeDs('o')
	o.cohort.massSessionDirs.push({ dir: 'p/sessions' }, { dir: 'x/sessions' }, { dir: 'f/sessions' }, { dir: 'x' })
	o.cohort.matrixplots.plots.push({ name: 'plot', file: 'p/sessions/plot.json' })
	const p = makeDs('p')
	p.cohort.massSessionDirs.push({ dir: 'p/open', skipLogin: true })
	const make = (claimsDirs?: { [dslabel: string]: string[] }) => {
		const ctx = setup({
			datasets: { P: p, X: makeDs('x'), O: o, F: makeDs('f'), U: makeDs('u') },
			files: [
				...['p', 'x', 'o', 'f', 'u'].flatMap(dsFiles),
				...['p/sessions/plot.json', 'p/sessions/file.json', 'p/sessions/none.json', 'p/open/s.json'],
				...['p/one.json', 'x/one.json', 'u/one.json']
			],
			creds: { P: { termdb: { '*': jwt } } },
			claimsDirs,
			// each of P, X and U declares one file as a session, and not a folder; O declares each of them too
			entries: {
				P: [one('p/one.json')],
				X: [one('x/one.json')],
				U: [one('u/one.json')],
				O: [one('p/one.json'), one('x/one.json'), one('p/sessions/file.json')]
			}
		} as any)
		// a dataset whose init failed keeps what it declares
		delete ctx.genomes[genome].datasets.F
		for (const dir of ['p', 'x', 'f']) write(`${dir}/sessions/s.json`, 'O')
		for (const file of ['p/sessions/plot.json', 'p/sessions/file.json', 'p/one.json', 'x/one.json', 'x/m.json']) {
			write(file, 'O')
		}
		write('p/sessions/none.json')
		write('p/open/s.json', 'P')
		write('u/one.json', 'U')
		return ctx
	}
	const claims = (shares: any[] = []) => {
		const of = (dir: string) => ({ dataDirs: [dir], shares: shares.map(s => ({ ...s, path: dir })) })
		return readClaims({ P: of('p'), X: of('x'), O: { dataDirs: ['o'] }, F: of('f') })
	}
	const ctx = make({ P: ['p'], X: ['x'], O: ['o'], F: ['f'] })
	try {
		await claims()
		write('p/sessions/s.json', 'P')
		test.equal(
			await sent(ctx, 'p/sessions/s.json'),
			loginAsked,
			'should ask the login of the dataset that its session names'
		)
		test.match(
			await sent(ctx, 'p/sessions/s.json', 'json', undefined, sessionOf(ctx, 'P')),
			session,
			'should send the session with that login'
		)
		test.match(await sent(ctx, 'p/open/s.json'), session, 'should send one of its folder that is sent without a login')
		test.equal(await sent(ctx, 'p/sessions/none.json'), notAvailable, 'should not send a session that names no dataset')
		test.equal(await track(ctx, 'p/sessions/s.json'), notAvailable, 'should not read a session for a track route')
		test.equal(await track(ctx, 'x/sessions/s.json'), notAvailable, 'also of a dataset without a login')
		write('p/sessions/s.json', 'O')
		test.equal(
			await sent(ctx, 'p/sessions/s.json'),
			notAvailable,
			'should not send a session that names a dataset which the folder is not shared with'
		)
		await claims([{ with: ['O'] }])
		test.match(
			await sent(ctx, 'p/sessions/s.json'),
			session,
			'should send a session that names a dataset without a login which the folder is shared with'
		)
		test.equal(
			await sent(ctx, 'p/sessions/plot.json'),
			notAvailable,
			'should not when the dataset that the session names declares the file as a plot'
		)
		test.equal(
			await sent(ctx, 'p/sessions/file.json'),
			notAvailable,
			'nor when it declares the file as one session file, and not as a file of a session folder'
		)
		// a file that the dataset of the claims declares as one session file is not read as a session
		test.equal(
			await sent(ctx, 'p/one.json'),
			notAvailable,
			'should not send one session file of a dataset with a login, whatever dataset its content names'
		)
		test.equal(
			await sent(ctx, 'x/one.json'),
			'massSession',
			'should send one session file of a dataset without a login as a file of that dataset'
		)
		// a session folder that only another dataset declares in the folder of the dataset of the claims
		test.equal(
			await sent(ctx, 'x/m.json'),
			'matrixPlot',
			'should send a plot file of the dataset as its file, also in a session folder of another dataset'
		)
		// a dataset that is not loaded is not asked what it declares
		test.equal(
			await sent(ctx, 'f/sessions/s.json'),
			notAvailable,
			'should not read a session in a session folder of a dataset that is not loaded'
		)
		test.equal(
			await dsSent(ctx, 'O', 'f/sessions/s.json'),
			'massSession',
			'should send that file for a request that names the dataset which it is shared with'
		)
		// in no data folder of claims: a file of no dataset, which is not read as a session
		test.equal(
			await sent(ctx, 'u/one.json'),
			'massSession',
			'should send one session file of a dataset without claims and without a login, as that dataset declares it'
		)
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: a link from a path of the claims of a dataset', async test => {
	const a = makeDs('a')
	a.queries.singleSampleGbtk.more = { folder: 'a/more' }
	const p = makeDs('p')
	// a dataset with a login has one folder of track files of the dataset of the claims
	p.queries.singleSampleGbtk.other = { folder: 'a/gbtk' }
	// a dataset without a login sends a link of that folder, and its file, as a plot file
	const b = makeDs('b')
	b.cohort.matrixplots.plots.push({ name: 'link', file: 'a/gbtk/plotlink.gz' }, { name: 'g', file: 'free/g.json' })
	const ctx = setup({
		datasets: { A: a, P: p, B: b, F: makeDs('f') },
		dsEntries: [
			...['A', 'P', 'B', 'F'].map(name => ({ name, jsfile: `${name}.js` })),
			{ name: 'Named', jsfile: 'Named.js', skip: true }
		],
		files: [
			...dsFiles('a'),
			...dsFiles('p'),
			...dsFiles('b'),
			...dsFiles('f'),
			'a/more/1.gz',
			'free/t.bw',
			'free/b.bw',
			'free/p.bw',
			'free/f.bw',
			'free/g.json',
			'free/named/1.bw'
		],
		links: {
			'a/gbtk/free.gz': '../../free/t.bw',
			'a/gbtk/more.gz': '../more/1.gz',
			'a/gbtk/same.gz': '1.gz',
			'a/gbtk/plot.gz': '../m.json',
			'a/gbtk/b.gz': '../../free/b.bw',
			'a/gbtk/p.gz': '../../free/p.bw',
			'a/gbtk/f.gz': '../../free/f.bw',
			'a/gbtk/plotlink.gz': '../../free/g.json',
			'a/gbtk/named.gz': '../../free/named/1.bw',
			'a/gbtk/chain.gz': '../../free/chain.bw',
			'free/chain.bw': '../b/gbtk/1.gz',
			'a/gbtk/openother.gz': '../../b/gbtk/1.gz',
			'a/gbtk/other.gz': '../../p/gbtk/1.gz'
		},
		tracks: { B: ['a/gbtk/b.gz'], P: ['free/p.bw'], F: ['a/gbtk/f.gz'] },
		creds: { P: { termdb: { '*': jwt } } },
		claimsDirs: { A: ['a'], P: ['p'], B: ['b'], F: ['f'] }
	})
	// a dataset whose init failed keeps what it declares
	delete ctx.genomes[genome].datasets.F
	const links: [string, string, string][] = [
		['a/gbtk/free.gz', 'ok', 'a file of no dataset'],
		['a/gbtk/more.gz', 'ok', 'a file that the dataset declares in the same way'],
		['a/gbtk/b.gz', 'ok', 'a file of no dataset that a dataset without a login declares, as the link'],
		['a/gbtk/same.gz', 'ok', 'a file of the dataset that the dataset with a login declares as well'],
		['a/gbtk/plot.gz', cannotRead, 'a file that the dataset declares in another way'],
		['a/gbtk/p.gz', cannotRead, 'a file of no dataset that the dataset with a login declares'],
		['a/gbtk/f.gz', 'ok', 'a file of no dataset that a dataset that is not loaded declares, as the link'],
		['a/gbtk/plotlink.gz', 'ok', 'a file of no dataset that a dataset without a login sends, as the link'],
		['a/gbtk/named.gz', cannotRead, 'a file in a folder with the name of a dataset that is not loaded'],
		['a/gbtk/openother.gz', cannotRead, 'a file of another dataset without a login'],
		['a/gbtk/chain.gz', cannotRead, 'a link to such a file'],
		['a/gbtk/other.gz', cannotRead, 'a file of the dataset with a login']
	]
	try {
		for (const [link, , name] of links) {
			test.equal(await track(ctx, link), notAvailable, `should not allow a link to ${name}, without claims`)
		}
		await readClaims({ A: { dataDirs: ['a'] }, P: { dataDirs: ['p'] }, B: { dataDirs: ['b'] }, F: { dataDirs: ['f'] } })
		for (const [link, answer, name] of links) {
			test.equal(await track(ctx, link), answer, `should ${answer == 'ok' ? '' : 'not '}allow a link to ${name}`)
		}
		// each answer of the login check by itself, for the other dataset that declares the link and its file
		const none = { require: () => ({ ok: true as const }), has: () => false, asks: () => false, forbids: () => false }
		const check = { use: 'track' as const, resolved: { by: 'path' as const, file: 'a/gbtk/b.gz' } }
		for (const key of ['has', 'asks', 'forbids'] as const) {
			let error: string | undefined
			try {
				await checkTpPath(check, ctx.genomes, { ...none, [key]: (d: any) => d.dslabel == 'B' })
			} catch (e: any) {
				error = `${e?.status} ${e?.error}`
			}
			test.equal(error, cannotRead, `should not allow that link when ${key}() is true for the other dataset`)
		}
	} finally {
		clearDsClaims()
		ctx.done()
	}
	test.end()
})

tape('a request without a dataset: every state of the dataset of the claims and of another dataset', async test => {
	// the dataset of the claims: whether it is loaded, has a login, and requires a credential
	const loads = ['loaded', 'failed', 'skipped'] as const
	const requires = ['no', 'claims', 'file'] as const
	// another dataset that declares the track file and the plot file of that dataset
	const others = ['none', 'same', 'otherWay', 'login', 'failed', 'named'] as const
	let count = 0
	const wrong: string[] = []
	for (const load of loads) {
		for (const hasLogin of [false, true]) {
			for (const require of requires) {
				for (const other of others) {
					const a = makeDs('a')
					if (require == 'file') a.requiresAuthCred = true
					const t = makeDs('t')
					if (other == 'otherWay') t.cohort.matrixplots.plots.push({ name: 'x', file: 'a/gbtk/1.gz' })
					else if (other != 'none' && other != 'named') {
						t.cohort.matrixplots.plots.push({ name: 'x', file: 'a/m.json' })
						t.queries.singleSampleGbtk.x = { folder: 'a/gbtk' }
					}
					const creds: any = {}
					if (hasLogin) creds.A = { termdb: { '*': jwt } }
					if (other == 'login') creds.T = { termdb: { '*': jwt } }
					const ctx = setup({
						datasets: load == 'skipped' ? { T: t } : { A: a, T: t },
						dsEntries: [
							{ name: 'A', jsfile: 'A.js' },
							{ name: 'T', jsfile: 'T.js' },
							// a dataset that is not loaded, with the name of the folder
							...(other == 'named' ? [{ name: 'a', jsfile: 'named.js', skip: true }] : [])
						],
						files: [...dsFiles('a'), ...dsFiles('t')],
						tracks: other == 'otherWay' ? { T: ['a/m.json'] } : {},
						creds: Object.keys(creds).length ? creds : undefined,
						claimsDirs: { A: ['a'], T: ['t'] }
					})
					// with an entry of the path list for the folder, so that the list refuses in no state
					serverconfig.whiteListPaths = ['free/', 'a/']
					try {
						await readClaims({ A: { dataDirs: ['a'], requiresAuthCred: require == 'claims' }, T: { dataDirs: ['t'] } })
						if (load == 'failed') delete ctx.genomes[genome].datasets.A
						if (other == 'failed') delete ctx.genomes[genome].datasets.T
						const isSent = load == 'loaded' && !hasLogin && require == 'no'
						const state = `${load}, ${hasLogin ? 'a login' : 'no login'}, requires: ${require}, other: ${other}`
						const answers = [await track(ctx, 'a/gbtk/1.gz'), await sent(ctx, 'a/m.json')]
						const expected = isSent ? ['ok', 'matrixPlot'] : [notAvailable, notAvailable]
						count++
						if (answers.join() != expected.join()) wrong.push(`${state}: ${answers.join(', ')}`)
					} finally {
						clearDsClaims()
						ctx.done()
					}
				}
			}
		}
	}
	test.equal(count, 108, 'should check every state')
	test.deepEqual(
		wrong,
		[],
		'should answer only for a loaded dataset without a login that requires no credential, whatever another ' +
			'dataset declares, also a dataset that is not loaded and has the name of the folder'
	)
	test.end()
})

tape('no request is answered while the dataset entries of serverconfig cannot be relied on', async test => {
	const entries = (...more: any[]) => [{ name: 'O', jsfile: 'O.js' }, { name: 'P', jsfile: 'P.js' }, ...more]
	const stated = { O: { dataDirs: ['o'] }, P: { dataDirs: ['p'] } }
	const notAnswered = '500 cannot read file'
	// what makes the entries not reliable => the other entries of serverconfig, and their claims
	const cases: [string, any[], any][] = [
		[
			'claims that are not usable, of an entry that is skipped',
			[{ name: 'Bad', jsfile: 'Bad.js', skip: true }],
			{ Bad: {} }
		],
		['claims without a key for the entry', [{ name: 'Bad', jsfile: 'O.js', skip: true }], {}],
		[
			'a dataset file that cannot be imported, of an entry that is skipped',
			[{ name: 'Gone', jsfile: 'Gone.js', skip: true }],
			{}
		],
		['an entry without a name', [{ jsfile: 'O.js', skip: true }], {}],
		['a name with a slash', [{ name: 'a/b', jsfile: 'Plain.js', skip: true }], {}],
		['a name with a slash in another spelling', [{ name: 'a\u2100b', jsfile: 'Plain.js', skip: true }], {}],
		['two entries with one name', [{ name: 'O', jsfile: 'Plain.js', skip: true }], {}]
	]
	for (const [what, more, claims] of cases) {
		const ctx = setup({
			datasets: { O: makeDs('o'), P: makeDs('p') },
			files: [...dsFiles('o'), ...dsFiles('p'), 'free/x.json', 'free/t.gz'],
			creds: { P: { termdb: { '*': jwt } } },
			dsEntries: entries(...more),
			claimsDirs: { O: ['o'], P: ['p'] }
		})
		const { warn } = console
		console.warn = () => {}
		const read = (all: any) =>
			readDsClaims(serverconfig, async file => {
				const name = path.basename(file, '.js')
				if (name == 'Gone') throw new Error('spec: not found')
				return Object.hasOwn(all, name) ? { claims: { [`${genome}/${name}`]: all[name] } } : {}
			})
		try {
			await read({ ...stated, ...claims })
			const cookies = sessionOf(ctx, 'P')
			test.deepEqual(
				[
					await sent(ctx, 'free/x.json'),
					await track(ctx, 'free/t.gz'),
					await sent(ctx, 'o/m.json'),
					await track(ctx, 'o/gbtk/1.gz'),
					await dsSent(ctx, 'O', 'o/m.json'),
					await dsSent(ctx, 'O', 'o/m.json', { name: 'm' }),
					await dsTrack(ctx, 'O', 'o/gbtk/1.gz'),
					await dsSent(ctx, 'P', 'p/m.json'),
					await dsTrack(ctx, 'P', 'p/gbtk/1.gz', undefined, cookies),
					await sent(ctx, 'none/x.json'),
					await dsTrack(ctx, 'None', 'o/gbtk/1.gz')
				],
				Array(11).fill(notAnswered),
				`${what}: should answer no request for a file, of a dataset or of none, with or without a dataset`
			)

			// the same entries without the one that is not reliable
			serverconfig.genomes[0].datasets = entries()
			await read(stated)
			test.deepEqual(
				[
					await sent(ctx, 'free/x.json'),
					await track(ctx, 'free/t.gz'),
					await dsSent(ctx, 'O', 'o/m.json'),
					await dsTrack(ctx, 'O', 'o/gbtk/1.gz'),
					await dsSent(ctx, 'P', 'p/m.json'),
					await dsTrack(ctx, 'P', 'p/gbtk/1.gz', undefined, cookies),
					await sent(ctx, 'none/x.json')
				],
				['json', 'ok', 'matrixPlot', 'ok', '401 login of P', 'ok', '400 illegal file path'],
				`${what}: should answer once the claims are read again without it`
			)
		} finally {
			console.warn = warn
			clearDsClaims()
			ctx.done()
		}
	}

	// without a login check, as before
	const ctx = setup({ datasets: { O: makeDs('o') }, files: dsFiles('o') })
	try {
		const answer = await checkTpPath(
			{ use: 'track', resolved: { by: 'path', file: 'o/gbtk/1.gz' } },
			ctx.genomes,
			undefined
		).catch(e => `${e?.status} ${e?.error}`)
		test.equal(answer, notAnswered, 'should not answer a request without the login check either')
	} finally {
		ctx.done()
	}
	test.end()
})
