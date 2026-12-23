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
import { readDsClaims, clearDsClaims } from '#src/tpFiles/claims.ts'
import { checkWhiteListPaths } from '#src/tpFiles/listEntries.js'
import { checkedTrackRoute, checkedPathRoute, namedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import { genomes as loadedGenomes } from '#src/initGenomesDs.js'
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
import { api as mdssvcnv } from '#routes/mdssvcnv.ts'
import { api as mdsgeneboxplot } from '#routes/mdsgeneboxplot.ts'
import { api as mdsexpressionrank } from '#routes/mdsexpressionrank.ts'
import { api as samplematrix } from '#routes/samplematrix.ts'
import { api as mdsjunction } from '#routes/mdsjunction.ts'
import { api as cardsjson } from '#routes/cardsjson.ts'
import { api as singlecell } from '#routes/singlecell.ts'
import { api as wsitiles } from '#routes/wsitiles.ts'
import { api as visium } from '#routes/visium.ts'

/*
Tests:
	a request without a dataset is for a custom track
	a request without a dataset is checked without the path list, when the list has every path
	a route of custom tracks checks its paths without the dataset of the request
	a request with a dataset is for a track file of that dataset
	a request for a dataset with a credential requires a session
	a session of a dataset is taken from the cookie or from the authorization header
	a session of a credential for the path of a track route is taken from the authorization header
	each path of a request is checked, and a value that is not set is skipped
	the track routes have the tpFile middleware, and answer a request with a dataset by its checks
	a route of tracks by name: a request with a dataset is for a track of that dataset
	a route of tracks by name: a request with a dataset has the login of that dataset
	a route of tracks by name: a request without a dataset is for a file of no dataset with a login
	a route of tracks by name: the login of a request for a dataset is as on a route under termdb
	the LD track route reads a track of a dataset by its name
	each route answers a request without a dataset by the checks of each of its paths

The datasets are made here, with their files in a temporary data directory, and are registered as
initGenomesDs() does before the init of a dataset.
*/

const genome = 'g'
const ip = '127.0.0.1'
const secret = 'track-route-unit-test-secret' // pragma: allowlist secret

const saved = {
	tpmasterdir: serverconfig.tpmasterdir,
	whiteListPaths: serverconfig.whiteListPaths,
	genomes: serverconfig.genomes,
	features: serverconfig.features
}

type Ctx = { genomes: any; auth?: any; tpFile: any; done: () => void }

// the files of setup(), each with what it is for a request without a dataset
const declaredTrack = 'a/gbtk/1.gz'
// a track file of the dataset that has a login, in a test with credentials for B
const protectedTrack = 'b/gbtk/1.gz'
const inDataDir = 'a/other.bw'
const ofUnloaded = 'skipped/t.bw'
const genomeTrack = 'anno/genes.gz'
const free = 'free/t.bw'
// a link under the hand-written entry to a track file of a dataset
const linked = 'free/link.gz'

/** two datasets, A and B, each with a data folder that has a folder of track files, a file that is not a
 * track file, the file of a track that is requested by its name and a file that the dataset has no key for; a dataset that is not loaded, with a data folder;
 * a track file of the genome; and a file of no dataset under a hand-written entry of the path list. The list
 * also has a hand-written entry for each file in a data folder that a request without a dataset is tested
 * with. creds{}: as the Auth class takes them; without it, the open-access middleware */
async function setup(creds?: any): Promise<Ctx> {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trackRouteSpec-')))
	for (const file of [
		declaredTrack,
		'a/gbtk/2.gz',
		'a/m.json',
		'a/ld.gz',
		inDataDir,
		'b/gbtk/1.gz',
		'b/m.json',
		'b/ld.gz',
		ofUnloaded,
		genomeTrack,
		free,
		'other/t.bw'
	]) {
		fs.mkdirSync(path.dirname(path.join(tp, file)), { recursive: true })
		fs.writeFileSync(path.join(tp, file), 'x')
	}
	fs.symlinkSync(path.join(tp, declaredTrack), path.join(tp, linked))
	serverconfig.tpmasterdir = tp
	serverconfig.whiteListPaths = ['free/', inDataDir, 'a/m.json', 'skipped/']
	serverconfig.genomes = [
		{
			name: genome,
			datasets: [...['A', 'B'].map(name => ({ name, jsfile: `${name}.js` })), { name: 'NotLoaded', jsfile: 'n.js' }]
		}
	]
	const genomes: any = { [genome]: { datasets: {}, tracks: [{ type: 'bedj', name: 'genes', file: genomeTrack }] } }
	checkWhiteListPaths(serverconfig)
	startPathList(genomes, serverconfig)
	// the data folders of the datasets are those of their claims, also of the one that is not loaded; read
	// after the path list is started, which clears them
	const dirs = {
		'A.js': { [`${genome}/A`]: ['a'] },
		'B.js': { [`${genome}/B`]: ['b'] },
		'n.js': { [`${genome}/NotLoaded`]: ['skipped'] }
	}
	const { warn } = console
	console.warn = () => {}
	try {
		await readDsClaims(serverconfig, async file => {
			const [[key, dataDirs]] = Object.entries<string[]>(dirs[path.basename(file)])
			return { claims: { [key]: { dataDirs } } }
		})
	} finally {
		console.warn = warn
	}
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
		setDsListEntries(ds, {}, trackDsFileKeys(ds), [dir])
	}
	const auth = creds ? new Auth(creds, {}, genomes, { port: 3000 }) : undefined
	const tpFile = auth ? getProtectedRouteMiddlewares({}, auth).tpFile : AuthApiOpen.routeMiddlewares.tpFile
	const done = () => {
		clearTpFileRegistry()
		clearGeneratedPaths()
		clearDsClaims()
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
	opts: {
		cookies?: any
		headers?: any
		path?: string
		tpPathsOf?: (q: any) => unknown[]
		checkedRoute?: typeof checkedTrackRoute
	} = {}
) {
	const req = makeReq(query, opts.cookies, opts.headers, opts.path)
	const res = makeRes()
	ctx.tpFile(req, res, () => {})
	let called = false
	const handler = (opts.checkedRoute || checkedTrackRoute)(ctx.genomes, opts.tpPathsOf || (q => [q.file]), () => {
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
const cannotRead = '404 {"kind":"error","error":"cannot read file"}'

tape('\n', function (test) {
	test.comment('-***- tpFiles/trackRoute specs -***-')
	test.end()
})

tape('a request without a dataset is for a custom track', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = await setup({ B: { termdb: { '*': cred } } })
	try {
		for (const [file, why] of [
			[free, 'a file under a hand-written entry of the path list'],
			[genomeTrack, 'a track file of the genome'],
			[declaredTrack, 'a track file of a dataset without a login']
		]) {
			test.equal(await call(ctx, { genome, file }), 'handler', `should call the handler for ${why}`)
			test.equal(await call(ctx, { file }), 'handler', `should call it for ${why}, without a genome`)
			test.equal(await call(ctx, { file, dslabel: '' }), 'handler', `should call it for ${why}, with an empty dslabel`)
		}
		for (const [file, why] of [
			[protectedTrack, 'a track file of a dataset with a login'],
			['a/m.json', 'a file of a dataset that is not a track file, which the path list has'],
			[inDataDir, 'a file in a data folder of a dataset, which the path list has'],
			[ofUnloaded, 'a file in a data folder of a dataset that is not loaded, which the path list has']
		]) {
			test.equal(await call(ctx, { genome, file }), notAvailable, `should not call the handler for ${why}`)
		}
		test.equal(await call(ctx, { genome, file: linked }), cannotRead, 'should not for a link to a file of a dataset')
		test.equal(await call(ctx, { genome, file: 'free/none.bw' }), cannotRead, 'should not for a file that is missing')
		for (const file of ['other/t.bw', '../x', 'free/../a/m.json', 7, ['free/t.bw']]) {
			test.equal(
				await call(ctx, { genome, file }),
				illegal,
				`should not for a path that the path rules or the path list refuse: ${JSON.stringify(file)}`
			)
		}

		// the login of a dataset does not make its file a file of no dataset
		ctx.auth.sessions.set('B', new Map([['session-B', { time: Date.now(), ip, route: 'termdb' }]]))
		const cookies = { 'cookie-termdb': 'session-B' }
		test.equal(
			await call(ctx, { genome, dslabel: 'B', file: protectedTrack }, { cookies }),
			'handler',
			'should call the handler for a track file of a dataset with a login, with the dataset and its session'
		)
		test.equal(
			await call(ctx, { genome, file: protectedTrack }, { cookies }),
			notAvailable,
			'should not call it for that file without the dataset, with the session'
		)

		test.equal(await call(ctx, { url: 'https://x.org/t.bw' }), 'handler', 'should call it for a url')
		test.equal(await call(ctx, { genome }), 'handler', 'should call it for a request without a path')
		test.equal(
			await call(ctx, { genome, file: protectedTrack, skip: 1 }, { tpPathsOf: q => (q.skip ? [] : [q.file]) }),
			'handler',
			'should check no value that the route does not return'
		)
		const tpPathsOf = q => [q.file, q.file2]
		test.equal(await call(ctx, { file: free, file2: genomeTrack }, { tpPathsOf }), 'handler', 'should allow two paths')
		test.equal(
			await call(ctx, { file: free, file2: protectedTrack }, { tpPathsOf }),
			notAvailable,
			'should check the second path'
		)
		test.equal(
			await call(ctx, { file: protectedTrack, file2: free }, { tpPathsOf }),
			notAvailable,
			'should check the first'
		)

		// without the tpFile middleware
		const res = makeRes()
		let called = false
		await checkedTrackRoute(
			ctx.genomes,
			q => [q.file],
			() => (called = true)
		)(makeReq({ genome, file: free }), res)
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

tape('a request without a dataset is checked without the path list, when the list has every path', async test => {
	const ctx = await setup()
	try {
		serverconfig.whiteListPaths = ['ALLOW_ALL_TP_PATHS']
		checkWhiteListPaths(serverconfig)
		for (const file of [free, genomeTrack, 'other/t.bw', declaredTrack]) {
			test.equal(await call(ctx, { genome, file }), 'handler', `should call the handler for ${file}`)
		}
		for (const file of ['a/m.json', inDataDir, ofUnloaded]) {
			test.equal(await call(ctx, { genome, file }), notAvailable, `should not call the handler for ${file}`)
		}
		test.equal(await call(ctx, { genome, file: linked }), cannotRead, 'should not for a link to a file of a dataset')
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: declaredTrack }),
			'handler',
			'should call it for a track file with its dataset'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a route of custom tracks checks its paths without the dataset of the request', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = await setup({ B: { termdb: { '*': cred } } })
	try {
		const checkedRoute = checkedPathRoute
		for (const q of [
			{ genome },
			{ genome, dslabel: 'A' },
			{ genome, dslabel: 'B' },
			{ genome, dslabel: 'NotADataset' }
		]) {
			const of = JSON.stringify(q)
			for (const file of [free, declaredTrack]) {
				test.equal(
					await call(ctx, { ...q, file }, { checkedRoute }),
					'handler',
					`should call the handler for ${file}, ${of}`
				)
			}
			for (const file of [protectedTrack, inDataDir, ofUnloaded]) {
				test.equal(
					await call(ctx, { ...q, file }, { checkedRoute }),
					notAvailable,
					`should not call it for ${file}, ${of}`
				)
			}
			test.equal(await call(ctx, { ...q, file: 'other/t.bw' }, { checkedRoute }), illegal, `should not, ${of}`)
		}
		ctx.auth.sessions.set('B', new Map([['session-B', { time: Date.now(), ip, route: 'termdb' }]]))
		const cookies = { 'cookie-termdb': 'session-B' }
		test.equal(
			await call(ctx, { genome, dslabel: 'B', file: protectedTrack }, { checkedRoute, cookies }),
			notAvailable,
			'should not call it for a track file of a dataset with a login, with the dataset and its session'
		)
		test.equal(
			await call(ctx, { genome, dslabel: 'B', file: protectedTrack }, { cookies }),
			'handler',
			'should call the handler of a track route for that file with its dataset and session'
		)
		test.equal(
			await call(ctx, { genome, dslabel: 'B', file: protectedTrack }, { checkedRoute, tpPathsOf: () => [] }),
			'handler',
			'should check nothing for a request without a path'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a request with a dataset is for a track file of that dataset', async test => {
	const ctx = await setup()
	try {
		test.equal(await call(ctx, { genome, dslabel: 'A', file: 'a/gbtk/1.gz' }), 'handler', 'should call the handler')
		for (const [file, why] of [
			['b/gbtk/1.gz', 'a track file of another dataset'],
			['a/m.json', 'a file of the dataset that is not a track file'],
			['a/gbtk/none.gz', 'a file that does not exist']
		]) {
			const res = await call(ctx, { genome, dslabel: 'A', file })
			test.ok(res.startsWith('404 {"kind":"error"'), `should not call it for ${why}: ${res}`)
		}
		// the dataset of a request adds nothing for a file in no data folder of claims
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: 'free/t.bw' }),
			'handler',
			'should call it for a file of no dataset that the path list has, as without the dataset'
		)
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
	const ctx = await setup({ B: { termdb: { '*': cred } } })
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
		test.equal(
			await call(ctx, { genome, file: 'b/gbtk/1.gz' }, { cookies }),
			notAvailable,
			'should not call it for a request without a dataset'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a session of a dataset is taken from the cookie or from the authorization header', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = await setup({ B: { termdb: { '*': cred } } })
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
	const ctx = await setup({ B: { '/tkbigwig': { '*': cred } } })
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
	const ctx = await setup()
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
	const ctx = await setup()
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
async function callNamed(
	ctx: Ctx,
	query: any,
	opts: { cookies?: any; headers?: any; dsDecides?: any; tpFile?: any } = {}
) {
	const req = makeReq(query, opts.cookies, opts.headers, '/tkld')
	const res = makeRes()
	;(opts.tpFile || ctx.tpFile)(req, res, () => {})
	let called = ''
	const handler = namedTrackRoute(ctx.genomes, q => [q.file], {
		dsTrack: (_req, _res, dataset) => {
			called = `dsTrack ${dataset.genome}/${dataset.dslabel}`
		},
		customTrack: () => {
			called = 'customTrack'
		},
		dsDecides: 'dsDecides' in opts ? opts.dsDecides : () => false
	})
	await handler(req, res)
	return called || `${res.statusCode} ${JSON.stringify(res.body)}`
}

tape('a route of tracks by name: a request with a dataset is for a track of that dataset', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = await setup({ B: { termdb: { '*': cred } } })
	try {
		const headers = bearer('B')
		for (const dslabel of ['A', 'B']) {
			test.equal(
				await callNamed(ctx, { genome, dslabel, name: 'x' }, { headers }),
				`dsTrack ${genome}/${dslabel}`,
				`should call the handler for a track of a dataset, with the dataset ${dslabel}`
			)
		}
		test.equal(
			await callNamed(ctx, { genome, dslabel: 'B', name: 'x', file: 'a/ld.gz' }, { headers }),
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

tape('a route of tracks by name: a request with a dataset has the login of that dataset', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	// B has a login for one embedder, and does not allow another one
	const ctx = await setup({ B: { termdb: { 'embedder.test': cred, '*': { type: 'forbidden' } } } })
	try {
		const q = { genome, dslabel: 'B', name: 'x', embedder: 'embedder.test' }
		const called = `dsTrack ${genome}/B`
		const loginRequired =
			'401 {"kind":"loginRequired","error":"unestablished or expired browser session","dslabel":"B"}'
		const noLoginCheck = '500 {"kind":"error","error":"cannot read file"}'
		const headers = bearer('B')

		test.equal(await callNamed(ctx, q), loginRequired, 'should call no handler without a session of the dataset')
		test.equal(await callNamed(ctx, q, { headers }), called, 'should call the handler with a session')
		test.equal(
			await callNamed(ctx, q, { headers: bearer('A') }),
			loginRequired,
			'should call no handler with a session of another dataset'
		)
		test.equal(
			await callNamed(ctx, q, { dsDecides: () => true }),
			called,
			'should call the handler without a session for a dataset that has its own rule'
		)
		for (const [dsDecides, expected, why] of [
			[() => false, loginRequired, 'has no rule of its own'],
			[() => 1, loginRequired, 'gives another value than true'],
			[async () => true, loginRequired, 'gives a promise'],
			[undefined, noLoginCheck, 'is not asked'],
			[
				() => {
					throw 'error'
				},
				noLoginCheck,
				'cannot be asked'
			]
		] as [any, string, string][]) {
			test.equal(
				await callNamed(ctx, q, { dsDecides }),
				expected,
				`should call no handler without a session for a dataset that ${why}`
			)
		}
		test.equal(
			await callNamed(ctx, { genome, dslabel: 'A', name: 'x' }),
			`dsTrack ${genome}/A`,
			'should call the handler without a session for a dataset without a credential'
		)

		const forbidden = '403 {"kind":"error","error":"no credentials set up for this embedder"}'
		for (const [opts, why] of [
			[{}, 'without a session'],
			[{ headers }, 'with a session'],
			[{ dsDecides: () => true }, 'for a dataset that has its own rule']
		] as [any, string][]) {
			test.equal(
				await callNamed(ctx, { ...q, embedder: 'other.test' }, opts),
				forbidden,
				`should call no handler for an embedder that the dataset does not allow, ${why}`
			)
		}
		test.equal(
			await callNamed(ctx, { genome, dslabel: 'A', name: 'x', embedder: 'other.test' }),
			`dsTrack ${genome}/A`,
			'should call the handler for that embedder and a dataset without a credential'
		)

		for (const dslabel of ['A', 'B']) {
			test.equal(
				await callNamed(ctx, { ...q, dslabel }, { headers, dsDecides: () => true, tpFile: () => {} }),
				noLoginCheck,
				`should call no handler for a request without the login check of the middleware, dataset ${dslabel}`
			)
		}
	} finally {
		ctx.done()
	}
	test.end()
})

tape('a route of tracks by name: a request without a dataset is for a file of no dataset with a login', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = await setup({ B: { termdb: { '*': cred } } })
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
	const ctx = await setup()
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
				customTrack: () => {},
				// as for a dataset with its own rule, which reads these values
				dsDecides: () => true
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
	const ctx = await setup()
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
		const needsLogin = await send(q)
		test.deepEqual(
			[needsLogin.statusCode, needsLogin.body],
			[401, { kind: 'loginRequired', error: 'unestablished or expired browser session', dslabel: 'B' }],
			'should not read the track of a dataset with a login and without an access rule, without a session'
		)
		test.ok(isImage(await send(q, { headers })), 'should respond with the image for that dataset with a session')
		const B = ctx.genomes[genome].datasets.B
		B.queries.ld.checkDataAccess = () => true
		test.ok(
			isImage(await send(q)),
			'should respond with the image without a session when the rule allows every request'
		)
		B.queries.ld.checkDataAccess = true
		test.equal((await send(q)).statusCode, 401, 'should not read the track for a rule that is not a function')
		const unhandled: any[] = []
		const onUnhandled = (reason: any) => unhandled.push(reason)
		process.on('unhandledRejection', onUnhandled)
		try {
			for (const [rule, why] of [
				[async () => false, 'a promise'],
				[
					async () => {
						throw 'error'
					},
					'a promise that rejects'
				],
				[() => 'false', 'a string'],
				[() => 1, 'a number']
			] as [any, string][]) {
				B.queries.ld.checkDataAccess = rule
				const res = await send(q, { headers })
				test.deepEqual(
					[res.statusCode, res.body],
					[403, { error: 'no access' }],
					`should not read the track when the rule answers with ${why}`
				)
			}
			// after the promise of a rule has settled
			await new Promise(resolve => setImmediate(resolve))
			test.deepEqual(unhandled, [], 'should leave no promise of a rule without a handler')
		} finally {
			process.off('unhandledRejection', onUnhandled)
		}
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

/** the requests of each route that have a path, without a dataset: each function gives the query of a
 * request for a file as that path. For a route with several paths, the other paths of the request are
 * files that pass, so that a refusal is for the one path. */
const requestsByRoute: [any, { [path: string]: (file: string) => any }][] = [
	...[tkbigwig, tkbam, tkbampile, tkbedj, tkld, tkaicheck, hicstat, hicdata, hicgenome].map((api): [any, any] => [
		api,
		{ file: file => ({ genome, file }) }
	]),
	...[tabixheader, vcfheader, bcfheader, onesampletk].map((api): [any, any] => [api, { file: file => ({ file }) }]),
	[mds3, { bcffile: bcffile => ({ genome, bcffile }) }],
	[
		mdssvcnv,
		{
			file: file => ({ genome, iscustom: 1, file }),
			'checkexpressionrank.file': file => ({ genome, iscustom: 1, file: free, checkexpressionrank: { file } }),
			// as the handler takes it, a JSON string
			'checkvcf.file': file => ({ genome, iscustom: 1, file: free, checkvcf: JSON.stringify({ file }) })
		}
	],
	[
		mdsgeneboxplot,
		{
			file: file => ({ genome, iscustom: 1, file }),
			'svcnv.file': file => ({ genome, iscustom: 1, file: free, svcnv: { file } })
		}
	],
	[mdsexpressionrank, { file: file => ({ genome, iscustom: 1, file }) }],
	[
		samplematrix,
		{
			'querykey2tracks[].file': file => ({
				genome,
				iscustom: 1,
				querykey2tracks: { k1: { type: 'mdssvcnv', file: free }, k2: { type: 'mdsvcf', file } }
			}),
			'querykey2tracks[].tracks[].file': file => ({
				genome,
				iscustom: 1,
				querykey2tracks: { k1: { type: 'mdssvcnv', tracks: [{ file: free }, { file }] } }
			})
		}
	],
	[
		mdsjunction,
		{
			file: file => ({ genome, iscustom: 1, file }),
			file2: file2 => ({ genome, iscustom: 1, file2 })
		}
	],
	[cardsjson, { datafile: datafile => ({ genome, datafile, tabixCoord: 'chr1:1-2' }) }],
	[singlecell, { textfile: textfile => ({ genome, textfile, getpcd: { coord: [0, 1] } }) }],
	[
		wsitiles,
		{
			slide: slide => ({ slide }),
			file: file => ({ slide: free, file })
		}
	],
	[
		visium,
		{
			image_file: image_file => ({ image_file, spatial_data: free }),
			spatial_data: spatial_data => ({ image_file: free, spatial_data })
		}
	]
]

/** the requests of a route of files of no dataset that have no such path: of its dataset branch */
const requestsWithoutPath: [any, any][] = [
	[mdssvcnv, { genome, dslabel: 'A', file: declaredTrack }],
	[mdsgeneboxplot, { genome, dslabel: 'A', file: declaredTrack, svcnv: { file: declaredTrack } }],
	[mdsexpressionrank, { genome, dslabel: 'A', file: declaredTrack }],
	[samplematrix, { genome, dslabel: 'A', querykey2tracks: { k: { file: declaredTrack } } }],
	[mdsjunction, { genome, dslabel: 'A', file: declaredTrack, file2: declaredTrack }],
	[wsitiles, { genome, dslabel: 'A', file: declaredTrack, cellAnnotations: declaredTrack }],
	[visium, { genome, dslabel: 'A' }]
]

/** the response of a route to a request, through its own init; a request that passes the checks is
 * answered by the handler of the route, in its own way: not with a status and kind of the checks */
async function callRoute(ctx: Ctx, api: any, method: string, query: any) {
	const req = makeReq(query, {}, {}, `/${api.endpoint}`)
	req.method = method.toUpperCase()
	;(req as any).params = { action: 'meta' }
	const res = makeRes()
	ctx.tpFile(req, res, () => {})
	const init = api.methods[method].init
	if (typeof init != 'function') return 'no init'
	try {
		// a handler that is not awaited answers later, or not at all for a request of this test
		await init({ genomes: ctx.genomes })(req, res)
	} catch (_) {
		// a handler may throw for a request of this test
	}
	return res.body?.kind == 'error' ? `${res.statusCode} ${JSON.stringify(res.body)}` : 'handler'
}

tape('each route answers a request without a dataset by the checks of each of its paths', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = await setup({ B: { termdb: { '*': cred } } })
	// the routes of a legacy dataset are set up when a genome has one; the direct paths of a slide, by a feature
	loadedGenomes.trackRouteSpec = { datasets: { legacy: { isMds: true } } }
	serverconfig.features = { ...serverconfig.features, wsi: { allowDirectSlidePath: true } }
	try {
		test.equal(requestsByRoute.length, 23, 'should test each route that takes a path of a file')
		for (const [api, requests] of requestsByRoute) {
			test.deepEqual(
				api.middlewares.map(m => m.protectedRoute),
				['tpFile'],
				`should have the middleware on ${api.endpoint}`
			)
			for (const method of Object.keys(api.methods)) {
				for (const [name, toQuery] of Object.entries(requests)) {
					const of = `${api.endpoint} ${method} ${name}`
					for (const [file, why] of [
						[protectedTrack, 'a track file of a dataset with a login'],
						[inDataDir, 'a file in a data folder of a dataset'],
						[ofUnloaded, 'a file in a data folder of a dataset that is not loaded']
					]) {
						test.equal(await callRoute(ctx, api, method, toQuery(file)), notAvailable, `should not read ${why}, ${of}`)
					}
					test.equal(
						await callRoute(ctx, api, method, toQuery('other/t.bw')),
						illegal,
						`should not read a file that the path list does not have, ${of}`
					)
					for (const [file, why] of [
						[genomeTrack, 'a track file of the genome'],
						[free, 'a file under a hand-written entry'],
						[declaredTrack, 'a track file of a dataset without a login']
					]) {
						test.equal(await callRoute(ctx, api, method, toQuery(file)), 'handler', `should allow ${why}, ${of}`)
					}
				}
			}
		}
		for (const [api, query] of requestsWithoutPath) {
			test.equal(
				await callRoute(ctx, api, Object.keys(api.methods)[0], query),
				'handler',
				`should leave ${api.endpoint} to its handler for a request of its dataset branch`
			)
		}
		for (const [api, query, why] of [
			[mdssvcnv, { genome, iscustom: 1, dslabel: 'B', file: protectedTrack }, 'a custom track'],
			[cardsjson, { genome, dslabel: 'B', datafile: protectedTrack, tabixCoord: 'chr1:1-2' }, 'any request'],
			[singlecell, { genome, dslabel: 'B', textfile: protectedTrack, getpcd: {} }, 'any request'],
			[wsitiles, { genome, dslabel: 'B', slide: protectedTrack }, 'a direct path'],
			[visium, { genome, dslabel: 'B', image_file: protectedTrack, spatial_data: free }, 'direct paths']
		] as [any, any, string][]) {
			test.equal(
				await callRoute(ctx, api, Object.keys(api.methods)[0], query),
				notAvailable,
				`should not read a track file of a dataset with a login on ${api.endpoint} for ${why} that names the dataset`
			)
		}
		// the file of these requests is not under tpmasterdir
		for (const [api, query] of [
			[tkbam, { genome, file: declaredTrack, gdcFileUUID: 'x' }],
			[tkbedj, { genome, file: declaredTrack, isCache: true }]
		] as [any, any][]) {
			test.equal(
				await callRoute(ctx, api, 'post', query),
				'handler',
				`should leave ${api.endpoint} to its handler for a file of the cache directory`
			)
		}
	} finally {
		delete loadedGenomes.trackRouteSpec
		ctx.done()
	}
	test.end()
})
