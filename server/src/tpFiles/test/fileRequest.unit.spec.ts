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
import { checkTpPath } from '#src/tpFiles/fileRequest.ts'
import type { TpFileFormat } from '#types'
import { Auth } from '#src/auth/Auth.ts'
import { getProtectedRouteMiddlewares } from '#src/auth/AuthMiddleWare.ts'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'
import { getTpFileLogin } from '#src/auth/tpFile.ts'

/*
Tests of checkTpPath() for a request without a dataset, for a path that datasets declare:
	a path of one dataset without a login
	a path of two datasets without a login
	a path of a dataset with a login
	a path of a dataset that is not loaded
	a path in the data folders of two datasets, which are then not loaded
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
*/
function setup(opts: {
	datasets: any
	files: string[]
	links?: { [file: string]: string }
	creds?: any
	dsEntries?: any[]
	tracks?: { [dslabel: string]: string[] }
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
		setDsListEntries(ds, {}, trackDsFileKeys(ds))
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

const jwt = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
const notAvailable = '404 file is not available'
const cannotRead = '404 cannot read file'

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
		test.equal(await track(ctx, 'shared/t.gz'), notAvailable, 'should not allow a track file that it also declares')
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
			test.equal(await track(ctx, file), notAvailable, `should not allow ${file} as a track, when the list has it`)
			test.equal(await sent(ctx, file, 'text'), notAvailable, `should not send ${file}, when the list has it`)
		}
		for (const format of ['text', 'image'] as const)
			test.equal(await sent(ctx, 'b/m.json', format), notAvailable, `should not send a plot file as ${format}`)
		test.equal(await sent(ctx, 'b/m.json'), 'matrixPlot', 'should send it as json')
		test.equal(await sent(ctx, 'mixed/x.json'), notAvailable, 'should not send a file of two kinds')
		test.equal(await sent(ctx, 'a/m.json'), notAvailable, 'should not send a file that another dataset has as a track')
		test.equal(await track(ctx, 'a/m.json'), notAvailable, 'should not allow it as a track either')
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
		for (const [file, why] of [
			['a/gbtk/login.gz', 'a track file of a dataset with a login'],
			['a/gbtk/loginPlot.gz', 'another file of a dataset with a login'],
			['a/gbtk/other.gz', 'a track file of another dataset without a login'],
			['a/gbtk/plot.gz', 'a file of the same dataset that is not a track file'],
			['a/gbtk/db.gz', 'a file of the same dataset that no route sends'],
			['a/gbtk/session.gz', 'a session file of a dataset with a login'],
			['a/gbtk/dir/1.gz', 'a track file of a dataset with a login, under a folder that is a link'],
			['free/login.gz', 'a track file of a dataset with a login, from a path that no dataset declares'],
			['free/open.gz', 'a track file of a dataset without a login, from a path that no dataset declares']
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
