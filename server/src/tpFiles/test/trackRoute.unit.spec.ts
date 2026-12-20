import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import jsonwebtoken from 'jsonwebtoken'
import serverconfig from '#src/serverconfig.js'
import { trackDsFileKeys } from '#src/tpFiles/dsFileKeys.ts'
import { startPathList, setDsListEntries } from '#src/tpFiles/initPathList.js'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import { checkedTrackRoute, namedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import { Auth } from '#src/auth/Auth.ts'
import { jwtSignOpts } from '#src/auth/auth.jwtOptions.ts'
import { getProtectedRouteMiddlewares } from '#src/auth/AuthMiddleWare.ts'
import { AuthApi } from '#src/auth/AuthApi.ts'
import { AuthApiOpen } from '#src/auth/AuthApiOpen.ts'
import { api as tkbigwig } from '#routes/tkbigwig.ts'
import { api as tkbam } from '#routes/tkbam.ts'
import { api as tkbampile } from '#routes/tkbampile.ts'
import { api as tkbedj } from '#routes/tkbedj.ts'
import { api as tkld } from '#routes/tkld.ts'
import { api as tkaicheck } from '#routes/tkaicheck.ts'
import { api as hicstat } from '#routes/hicstat.ts'
import { api as hicdata } from '#routes/hicdata.ts'
import { api as hicgenome } from '#routes/hicgenome.ts'
import { api as tabixheader } from '#routes/tabixheader.ts'
import { api as vcfheader } from '#routes/vcfheader.ts'
import { api as bcfheader } from '#routes/bcfheader.ts'
import { api as mds3 } from '#routes/termdb.mds3.ts'
import { api as onesampletk } from '#src/j2/onesampletk.ts'

/*
Tests:
	a request without a dataset has only the checks of the handler
	a request with a dataset is for a track file of that dataset
	a request for a dataset with a credential requires a session
	a session of a dataset is taken from the cookie or from the authorization header
	a session of a credential for the path of a track route is taken from the authorization header
	each path of a request is checked, and a value that is not set is skipped
	the track routes have the tpFile middleware, and answer a request with a dataset by its checks
	a route of tracks by name: a request with a dataset is for a track of that dataset
	a route of tracks by name: a request without a dataset is for a file of no dataset with a login
	a route of tracks by name: the login of a request for a dataset is as on a route under termdb
	the LD track route reads a track of a dataset by its name

The datasets are made here, with their files in a temporary data directory, and are registered as
initGenomesDs() does before the init of a dataset.
*/

const genome = 'g'
const ip = '127.0.0.1'
const secret = 'track-route-unit-test-secret' // pragma: allowlist secret

const saved = {
	tpmasterdir: serverconfig.tpmasterdir,
	whiteListPaths: serverconfig.whiteListPaths,
	genomes: serverconfig.genomes
}

type Ctx = { genomes: any; auth?: any; tpFile: any; done: () => void }

/** two datasets, A and B, each with a folder of track files, a file that is not a track file and the file of
 * a track that is requested by its name, and a file of no dataset under a hand-written entry of the path
 * list. creds{}: as the Auth class takes them; without it, the open-access middleware */
function setup(creds?: any): Ctx {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trackRouteSpec-')))
	for (const file of [
		'a/gbtk/1.gz',
		'a/gbtk/2.gz',
		'a/m.json',
		'a/ld.gz',
		'b/gbtk/1.gz',
		'b/m.json',
		'b/ld.gz',
		'free/t.bw'
	]) {
		fs.mkdirSync(path.dirname(path.join(tp, file)), { recursive: true })
		fs.writeFileSync(path.join(tp, file), 'x')
	}
	serverconfig.tpmasterdir = tp
	serverconfig.whiteListPaths = ['free/']
	serverconfig.genomes = [{ name: genome, datasets: ['A', 'B'].map(name => ({ name, jsfile: `${name}.js` })) }]
	const genomes: any = { [genome]: { datasets: {} } }
	startPathList({}, serverconfig)
	for (const [dslabel, dir] of [
		['A', 'a'],
		['B', 'b']
	]) {
		const ds: any = {
			isMds3: true,
			label: dslabel,
			genomename: genome,
			cohort: { matrixplots: { plots: [{ name: 'm', file: `${dir}/m.json` }] } },
			queries: {
				singleSampleGbtk: { m: { folder: `${dir}/gbtk` } },
				ld: { tracks: [{ name: 'x', file: `${dir}/ld.gz` }] }
			}
		}
		genomes[genome].datasets[dslabel] = ds
		setDsListEntries(ds, {}, trackDsFileKeys(ds))
	}
	const auth = creds ? new Auth(creds, {}, genomes, { port: 3000 }) : undefined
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

function makeReq(query: any, cookies: any = {}, headers: any = {}, routePath = '/tkbigwig') {
	return {
		query,
		path: routePath,
		method: 'POST',
		cookies,
		headers,
		ip,
		get: (name: string) => (name == 'host' ? 'localhost:3000' : undefined)
	}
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

/** a request through the tpFile middleware and a checked handler: 'handler' when the handler of the route
 * was called, otherwise the status and the body of the response */
async function call(
	ctx: Ctx,
	query: any,
	opts: { cookies?: any; headers?: any; path?: string; tpPathsOf?: (q: any) => unknown[] } = {}
) {
	const req = makeReq(query, opts.cookies, opts.headers, opts.path)
	const res = makeRes()
	ctx.tpFile(req, res, () => {})
	let called = false
	const handler = checkedTrackRoute(ctx.genomes, opts.tpPathsOf || (q => [q.file]), () => {
		called = true
	})
	await handler(req, res)
	return called ? 'handler' : `${res.statusCode} ${JSON.stringify(res.body)}`
}

/** the header of a request with a session jwt, as the login of a dataset responds with it.
 * more{}: values of the payload and the secret, when they differ from those of a valid session */
function bearer(dslabel: string, more: { secret?: string; ip?: string; exp?: number; clientAuthResult?: any } = {}) {
	const iat = Math.floor(Date.now() / 1000)
	const payload = {
		dslabel,
		iat,
		exp: more.exp || iat + 3600,
		time: Date.now(),
		ip: more.ip || ip,
		email: 'user@test.tld',
		...(more.clientAuthResult ? { clientAuthResult: more.clientAuthResult } : {})
	}
	const jwt = jsonwebtoken.sign(payload, more.secret || secret, jwtSignOpts)
	return { authorization: `Bearer ${Buffer.from(jwt).toString('base64')}` }
}

/** the id of the session of a header of bearer(), as the cookie of the session has it */
function sessionIdOf(headers: { authorization: string }) {
	return Buffer.from(headers.authorization.split(' ')[1], 'base64').toString().slice(-20)
}

/** the tpFile middleware of a server with credentials, as the routes have it: with the login values of a
 * request. creds{}: as the AuthApi class takes them */
function tpFileOf(ctx: Ctx, creds: any) {
	const app = { use() {}, get() {}, post() {} }
	return new AuthApi(creds, app, ctx.genomes, { port: 3000, cachedir: os.tmpdir() }).routeMiddlewares.tpFile
}

const notAvailable = '404 {"kind":"error","error":"file is not available"}'
const illegal = '400 {"kind":"error","error":"illegal file path"}'

tape('\n', function (test) {
	test.comment('-***- tpFiles/trackRoute specs -***-')
	test.end()
})

tape('a request without a dataset has only the checks of the handler', async test => {
	const ctx = setup()
	try {
		for (const file of ['free/t.bw', 'a/gbtk/1.gz', 'a/m.json', 'other/t.bw', '../x', 7]) {
			test.equal(await call(ctx, { genome, file }), 'handler', `should call the handler for file=${file}`)
		}
		test.equal(await call(ctx, { file: 'a/m.json', dslabel: '' }), 'handler', 'should call it for an empty dslabel')
		test.equal(await call(ctx, { url: 'https://x.org/t.bw' }), 'handler', 'should call it for a url')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset is for a track file of that dataset', async test => {
	const ctx = setup()
	try {
		test.equal(await call(ctx, { genome, dslabel: 'A', file: 'a/gbtk/1.gz' }), 'handler', 'should call the handler')
		for (const [file, why] of [
			['b/gbtk/1.gz', 'a track file of another dataset'],
			['a/m.json', 'a file of the dataset that is not a track file'],
			['free/t.bw', 'a file of no dataset'],
			['a/gbtk/none.gz', 'a file that does not exist']
		]) {
			const res = await call(ctx, { genome, dslabel: 'A', file })
			test.ok(res.startsWith('404 {"kind":"error"'), `should not call it for ${why}: ${res}`)
		}
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: 'a/gbtk/../m.json' }),
			illegal,
			'should not for an illegal path'
		)
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: ['a/gbtk/1.gz'] }),
			illegal,
			'should not for a path that is not a string'
		)
		for (const q of [
			{ genome, dslabel: 'C', file: 'a/gbtk/1.gz' },
			{ genome: 'other', dslabel: 'A', file: 'a/gbtk/1.gz' },
			{ dslabel: 'A', file: 'a/gbtk/1.gz' },
			{ genome, dslabel: 'constructor', file: 'a/gbtk/1.gz' },
			{ genome, dslabel: ['A'], file: 'a/gbtk/1.gz' }
		]) {
			test.equal(await call(ctx, q), notAvailable, `should not for a dataset that is not loaded: ${JSON.stringify(q)}`)
		}

		// without the tpFile middleware
		const res = makeRes()
		let called = false
		await checkedTrackRoute(
			ctx.genomes,
			q => [q.file],
			() => (called = true)
		)(makeReq({ genome, dslabel: 'A', file: 'a/gbtk/1.gz' }), res)
		test.deepEqual(
			[called, res.statusCode, res.body],
			[false, 500, { kind: 'error', error: 'cannot read file' }],
			'should not call the handler without the login check of the middleware'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a request for a dataset with a credential requires a session', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = setup({ B: { termdb: { '*': cred } } })
	try {
		ctx.auth.sessions.set('B', new Map([['session-B', { time: Date.now(), ip, route: 'termdb' }]]))
		const cookies = { 'cookie-termdb': 'session-B' }
		const q = { genome, dslabel: 'B', file: 'b/gbtk/1.gz' }
		test.equal(
			await call(ctx, q),
			'401 {"kind":"loginRequired","error":"unestablished or expired browser session","dslabel":"B"}',
			'should answer that the login of the dataset is required, without a session'
		)
		test.equal(await call(ctx, q, { cookies }), 'handler', 'should call the handler with a session')
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: 'b/gbtk/1.gz' }, { cookies }),
			notAvailable,
			'should not call it for the file with a dataset without a credential'
		)
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: 'a/gbtk/1.gz' }),
			'handler',
			'should call it for that dataset'
		)
		test.equal(await call(ctx, { genome, file: 'b/gbtk/1.gz' }), 'handler', 'should leave a request without a dataset')
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a session of a dataset is taken from the cookie or from the authorization header', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = setup({ B: { termdb: { '*': cred } } })
	try {
		const q = { genome, dslabel: 'B', file: 'b/gbtk/1.gz' }
		const loginRequired =
			'401 {"kind":"loginRequired","error":"unestablished or expired browser session","dslabel":"B"}'
		test.equal(
			await call(ctx, q, { headers: bearer('B') }),
			'handler',
			'should call the handler with a session jwt of the dataset in the header'
		)
		test.equal(
			await call(ctx, q, { headers: bearer('B', { secret: 'another-secret' }) }),
			loginRequired,
			'should not call it with a jwt that the credential did not sign'
		)
		test.equal(
			await call(ctx, q, { headers: bearer('A') }),
			loginRequired,
			'should not call it with a session jwt of another dataset'
		)
		test.equal(
			await call(ctx, q, { headers: bearer('B', { exp: Math.floor(Date.now() / 1000) - 60 }) }),
			loginRequired,
			'should not call it with a session jwt that expired'
		)
		test.equal(
			await call(ctx, q, { headers: bearer('B', { ip: '10.0.0.1' }) }),
			'401 {"kind":"loginRequired","error":"Your connection has changed, please refresh your page or sign in again.","dslabel":"B"}',
			'should not call it with a session jwt of another address'
		)

		ctx.auth.basepath = '/termdb'
		test.equal(
			await call(ctx, q, { headers: bearer('B'), path: '/termdb/tkbigwig' }),
			'handler',
			'should call the handler with the header for a server with a basepath'
		)
		test.equal(
			await call(ctx, q, { path: '/termdb/tkbigwig' }),
			loginRequired,
			'should not call it without a session for a server with a basepath'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a session of a credential for the path of a track route is taken from the authorization header', async test => {
	const secret2 = 'track-route-unit-test-secret-2' // pragma: allowlist secret
	const cred = {
		type: 'jwt',
		secret: secret2,
		headerKey: 'x-ds-access-token',
		cookieId: 'cookie-tk',
		route: '/tkbigwig'
	}
	const ctx = setup({ B: { '/tkbigwig': { '*': cred } } })
	try {
		const q = { genome, dslabel: 'B', file: 'b/gbtk/1.gz' }
		test.equal(
			await call(ctx, q),
			'401 {"kind":"loginRequired","error":"unestablished or expired browser session","dslabel":"B"}',
			'should answer that the login of the dataset is required, without a session'
		)
		test.equal(
			await call(ctx, q, { headers: bearer('B', { secret: secret2 }) }),
			'handler',
			'should call the handler with a session jwt of that credential in the header'
		)
		test.equal(
			await call(ctx, q, { headers: bearer('B') }),
			'401 {"kind":"loginRequired","error":"unestablished or expired browser session","dslabel":"B"}',
			'should not call it with a jwt that the credential did not sign'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('each path of a request is checked, and a value that is not set is skipped', async test => {
	const ctx = setup()
	try {
		const tpPathsOf = q => [q.file, q.file2]
		const q = { genome, dslabel: 'A', file: 'a/gbtk/1.gz' }
		test.equal(
			await call(ctx, { ...q, file2: 'a/gbtk/2.gz' }, { tpPathsOf }),
			'handler',
			'should allow two track files'
		)
		test.equal(
			await call(ctx, { ...q, file2: 'a/m.json' }, { tpPathsOf }),
			notAvailable,
			'should check the second path'
		)
		test.equal(
			await call(ctx, { ...q, file: 'a/m.json', file2: 'a/gbtk/2.gz' }, { tpPathsOf }),
			notAvailable,
			'should check the first'
		)
		for (const file2 of [undefined, null, '']) {
			test.equal(await call(ctx, { ...q, file2 }, { tpPathsOf }), 'handler', `should skip a path that is ${file2}`)
		}
		test.equal(
			await call(ctx, { genome, dslabel: 'C', url: 'https://x.org/t.bw' }),
			'handler',
			'should check nothing for a request without a path'
		)
		test.equal(
			await call(ctx, { ...q, file: 'a/m.json', skip: 1 }, { tpPathsOf: q => (q.skip ? [] : [q.file]) }),
			'handler',
			'should check no value that the route does not return'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('the track routes have the tpFile middleware, and answer a request with a dataset by its checks', async test => {
	const ctx = setup()
	try {
		const apis: any[] = [
			tkbigwig,
			tkbam,
			tkbampile,
			tkbedj,
			tkaicheck,
			hicstat,
			hicdata,
			hicgenome,
			tabixheader,
			vcfheader,
			bcfheader,
			onesampletk
		]
		for (const api of apis) {
			test.deepEqual(
				api.middlewares.map(m => m.protectedRoute),
				['tpFile'],
				`should have the middleware on ${api.endpoint}`
			)
			for (const [method, payload] of Object.entries<any>(api.methods)) {
				const req = makeReq({ genome, dslabel: 'A', file: 'a/m.json' }, {}, {}, `/${api.endpoint}`)
				const res = makeRes()
				ctx.tpFile(req, res, () => {})
				await payload.init({ genomes: ctx.genomes })(req, res)
				test.equal(
					`${res.statusCode} ${JSON.stringify(res.body)}`,
					notAvailable,
					`should not read a file of the dataset that is not a track file, ${api.endpoint} ${method}`
				)
			}
		}

		// the file of these requests is not under tpmasterdir, or is of a request without a dataset
		for (const [api, query, why] of [
			[tkbam, { genome, dslabel: 'A', file: 'a/m.json', gdcFileUUID: 'x' }, 'a file of the cache directory'],
			[tkbedj, { genome, dslabel: 'A', file: 'a/m.json', isCache: true }, 'a file of the cache directory'],
			[mds3, { genome, dslabel: 'A', bcffile: 'a/m.json' }, 'a request of the dataset, which has no path'],
			[tkld, { genome, dslabel: 'A', file: 'a/m.json' }, 'a request of the dataset, which has no path']
		] as [any, any, string][]) {
			test.deepEqual(
				api.middlewares.map(m => m.protectedRoute),
				['tpFile'],
				`should have the middleware on ${api.endpoint}`
			)
			const req = makeReq(query, {}, {}, `/${api.endpoint}`)
			const res = makeRes()
			ctx.tpFile(req, res, () => {})
			// the handler of the route answers, in its own way, without the status of a check
			try {
				await Object.values<any>(api.methods)[0].init({ genomes: ctx.genomes })(req, res)
			} catch (_) {
				// a handler may throw for a request of this test
			}
			test.notEqual(res.statusCode, 404, `should leave ${api.endpoint} to its handler for ${why}`)
		}
	} finally {
		ctx.done()
	}
	test.end()
})

/** a request through the tpFile middleware and a route of tracks by name: which handler of the route was
 * called, for a track of a dataset with the label of the dataset; otherwise the status and the body of the
 * response */
async function callNamed(ctx: Ctx, query: any, opts: { cookies?: any; headers?: any } = {}) {
	const req = makeReq(query, opts.cookies, opts.headers, '/tkld')
	const res = makeRes()
	ctx.tpFile(req, res, () => {})
	let called = ''
	const handler = namedTrackRoute(ctx.genomes, q => [q.file], {
		dsTrack: (_req, _res, dataset) => {
			called = `dsTrack ${dataset.genome}/${dataset.dslabel}`
		},
		customTrack: () => {
			called = 'customTrack'
		}
	})
	await handler(req, res)
	return called || `${res.statusCode} ${JSON.stringify(res.body)}`
}

tape('a route of tracks by name: a request with a dataset is for a track of that dataset', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = setup({ B: { termdb: { '*': cred } } })
	try {
		for (const dslabel of ['A', 'B']) {
			test.equal(
				await callNamed(ctx, { genome, dslabel, name: 'x' }),
				`dsTrack ${genome}/${dslabel}`,
				`should call the handler for a track of a dataset, with the dataset ${dslabel}`
			)
		}
		test.equal(
			await callNamed(ctx, { genome, dslabel: 'B', name: 'x', file: 'a/ld.gz' }),
			`dsTrack ${genome}/B`,
			'should call that handler, and not the one for a custom track, for a request with a dataset and a path'
		)
		for (const query of [
			{ genome, dslabel: 'C', name: 'x' },
			{ genome: 'other', dslabel: 'B', name: 'x' },
			{ dslabel: 'B', name: 'x' },
			{ genome, dslabel: 'constructor', name: 'x' },
			{ genome, dslabel: ['B'], name: 'x' },
			{ genome, dslabel: null, name: 'x', file: 'free/t.bw' }
		]) {
			test.equal(
				await callNamed(ctx, query),
				notAvailable,
				`should call no handler for a dataset that is not loaded: ${JSON.stringify(query)}`
			)
		}
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a route of tracks by name: a request without a dataset is for a file of no dataset with a login', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = setup({ B: { termdb: { '*': cred } } })
	try {
		ctx.auth.sessions.set('B', new Map([['session-B', { time: Date.now(), ip, route: 'termdb' }]]))
		const cookies = { 'cookie-termdb': 'session-B' }
		test.equal(await callNamed(ctx, { genome, file: 'free/t.bw' }), 'customTrack', 'should call the handler for it')
		test.equal(
			await callNamed(ctx, { genome, dslabel: '', file: 'free/t.bw' }),
			'customTrack',
			'should take an empty dslabel as no dataset'
		)
		test.equal(
			await callNamed(ctx, { genome, url: 'https://x.org/ld.gz' }),
			'customTrack',
			'should check nothing for a request without a path, which the handler checks'
		)
		test.equal(
			await callNamed(ctx, { genome, file: 'free/none.gz' }),
			'404 {"kind":"error","error":"cannot read file"}',
			'should not call it for a file that does not exist'
		)
		test.equal(
			await callNamed(ctx, { genome, file: ['free/t.bw'] }),
			illegal,
			'should not for a path that is not a string'
		)
		// the file of a track by name is not in the path list
		for (const file of ['a/ld.gz', 'b/ld.gz']) {
			test.equal(await callNamed(ctx, { genome, file }, { cookies }), illegal, `should not call it for ${file}`)
		}
		// also not with entries of the path list for the files of the datasets, as a host may have them
		serverconfig.whiteListPaths = ['free/', 'a/', 'b/']
		for (const file of ['a/ld.gz', 'b/ld.gz', 'b/gbtk/1.gz', 'a/m.json']) {
			test.equal(
				await callNamed(ctx, { genome, file }, { cookies }),
				notAvailable,
				`should not call it for ${file}, which a dataset declares, when the path list has it`
			)
			test.equal(
				await callNamed(ctx, { genome, dslabel: '', file }, { cookies }),
				notAvailable,
				`should not for ${file} with an empty dslabel`
			)
		}
		// a track file of the dataset without a login, and not of the one with a login
		for (const q of [
			{ genome, file: 'a/gbtk/1.gz' },
			{ genome, dslabel: '', file: 'a/gbtk/1.gz' }
		]) {
			test.equal(await callNamed(ctx, q), 'customTrack', `should call it for ${JSON.stringify(q)}`)
		}
		test.equal(
			await callNamed(ctx, { genome, file: 'b/gbtk/1.gz' }),
			notAvailable,
			'should not call it for a track file of the dataset with a login, without its session'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a route of tracks by name: the login of a request for a dataset is as on a route under termdb', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = setup()
	try {
		const tpFile = tpFileOf(ctx, { B: { termdb: { '*': cred } } })
		/** q.__protected__ of a request, as the handler for a track of a dataset gets it */
		const protectedOf = async (query: any, opts: { cookies?: any; headers?: any; tpFile?: any } = {}) => {
			const req = makeReq(query, opts.cookies, opts.headers, '/tkld')
			const res = makeRes()
			;(opts.tpFile || tpFile)(req, res, () => {})
			let got: any
			const handler = namedTrackRoute(ctx.genomes, q => [q.file], {
				dsTrack: _req => {
					got = _req.query.__protected__
				},
				customTrack: () => {}
			})
			await handler(req, res)
			return got
		}
		const q = { genome, dslabel: 'B', name: 'x' }
		const loggedOut = { clientAuthResult: {}, isUserLoggedIn: false, datasets: [] }
		// not the one of the credential
		const otherSecret = 'track-route-unit-test-secret-3' // pragma: allowlist secret

		test.deepEqual(await protectedOf(q), loggedOut, 'should not have a login for a request without a session')
		const headers = bearer('B', { clientAuthResult: { role: 'user' } })
		const loggedIn = await protectedOf(q, { headers })
		test.deepEqual(
			loggedIn,
			{ clientAuthResult: { role: 'user' }, isUserLoggedIn: true, datasets: [] },
			'should have the login of a session that the request has in its authorization header'
		)
		test.ok(Object.isFrozen(loggedIn), 'should be frozen')
		test.equal(
			(await protectedOf(q, { cookies: { 'cookie-termdb': sessionIdOf(headers) } })).isUserLoggedIn,
			true,
			'should have the login of a session that the request has in its cookie'
		)
		for (const [other, why] of [
			[bearer('B', { secret: otherSecret }), 'a session of another secret'],
			[bearer('A'), 'a session of another dataset'],
			[bearer('B', { exp: Math.floor(Date.now() / 1000) - 60 }), 'a session that expired']
		] as [any, string][]) {
			test.deepEqual(await protectedOf(q, { headers: other }), loggedOut, `should not have a login for ${why}`)
		}
		test.deepEqual(
			await protectedOf({ ...q, __protected__: { ignoredTermIds: [], sessionid: 's' } }, { headers }),
			{ ignoredTermIds: [], sessionid: 's', clientAuthResult: { role: 'user' }, isUserLoggedIn: true, datasets: [] },
			'should keep the other values that the request has'
		)
		test.deepEqual(
			await protectedOf({ genome, dslabel: 'A', name: 'x' }),
			{ clientAuthResult: {}, isUserLoggedIn: true, datasets: [] },
			'should not require a session for a dataset without a credential'
		)
		const own = { ignoredTermIds: [], clientAuthResult: { role: 'own' } }
		test.deepEqual(
			await protectedOf({ ...q, __protected__: own }, { tpFile: ctx.tpFile }),
			own,
			'should have the values of the request on a server without credentials'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('the LD track route reads a track of a dataset by its name', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = setup()
	try {
		const tpFile = tpFileOf(ctx, { B: { termdb: { '*': cred } } })
		const headers = bearer('B')
		// the file of each track is a tabix file, with its full path as after the init of the dataset
		const tabixFile = path.join(saved.tpmasterdir, 'files/hg38/TermdbTest/TermdbTest_ITD.gz')
		for (const dir of ['a', 'b']) {
			const file = path.join(serverconfig.tpmasterdir, dir, 'ld.gz')
			fs.copyFileSync(tabixFile, file)
			fs.copyFileSync(tabixFile + '.tbi', file + '.tbi')
			const ds = ctx.genomes[genome].datasets[dir.toUpperCase()]
			Object.assign(ds.queries.ld.tracks[0], { file, nochr: false })
		}
		const view = { rglst: [{ chr: 'chr17', start: 7675000, stop: 7676200, width: 800 }], width: 800 }
		const route = Object.values<any>(tkld.methods)[0].init({ genomes: ctx.genomes })
		const send = async (query: any, opts: { headers?: any } = {}) => {
			const req = makeReq({ ...view, ...query }, {}, opts.headers, '/tkld')
			const res = makeRes()
			tpFile(req, res, () => {})
			await route(req, res)
			return res
		}
		const isImage = (res: any) => res.body?.rglst?.[0]?.img?.src?.startsWith('data:image/png;base64,')

		const byName = await send({ genome, dslabel: 'A', name: 'x' })
		test.ok(byName.statusCode == 200 && isImage(byName), 'should respond with the image of a track of the dataset')
		test.notOk(JSON.stringify(byName.body).includes('ld.gz'), 'should not respond with the file of the track')
		for (const [query, error, why] of [
			[{ genome, dslabel: 'A', name: 'none' }, 'unknown ld track', 'a name that the dataset does not have'],
			[{ genome, dslabel: 'A', name: ['x'] }, 'name of the ld track missing', 'a name that is not a string'],
			[{ genome, dslabel: 'A', file: 'a/ld.gz' }, 'name of the ld track missing', 'a path instead of a name']
		] as [any, string, string][]) {
			const res = await send(query)
			test.deepEqual([res.statusCode, res.body], [200, { error }], `should respond with an error for ${why}`)
		}

		// the access rule of a dataset for its LD data, which gets the query of the request
		const q = { genome, dslabel: 'B', name: 'x' }
		test.ok(isImage(await send(q)), 'should respond with the image for a dataset without an access rule')
		const B = ctx.genomes[genome].datasets.B
		const asked: any[] = []
		B.queries.ld.checkDataAccess = (query: any) => {
			asked.push(query)
			return query.__protected__?.isUserLoggedIn === true
		}
		// with status 403, which the client does not keep as the answer of the request
		const noAccess = [403, { error: 'no access' }]
		const denied = await send(q)
		test.deepEqual([denied.statusCode, denied.body], noAccess, 'should not read the track when the rule denies')
		const deniedName = await send({ ...q, name: 'none' })
		test.deepEqual(
			[deniedName.statusCode, deniedName.body],
			noAccess,
			'should respond the same for a name that the dataset does not have'
		)
		test.equal(asked[0]?.dslabel, 'B', 'should give the rule the query of the request')
		const allowed = await send(q, { headers })
		test.ok(allowed.statusCode == 200 && isImage(allowed), 'should respond with the image when the rule allows')
		test.ok(isImage(await send({ genome, dslabel: 'A', name: 'x' })), 'should not ask the rule of another dataset')
		for (const file of ['a/ld.gz', 'b/ld.gz']) {
			const res = await send({ genome, file }, { headers })
			test.deepEqual(
				[res.statusCode, res.body],
				[400, { kind: 'error', error: 'illegal file path' }],
				`should not read ${file} as the file of a custom track`
			)
		}
	} finally {
		ctx.done()
	}
	test.end()
})
