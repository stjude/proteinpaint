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
import { checkWhiteListPaths } from '#src/tpFiles/listEntries.js'
import { checkedTrackRoute, checkedPathRoute } from '#src/tpFiles/trackRoute.ts'
import { genomes as loadedGenomes } from '#src/initGenomesDs.js'
import { Auth } from '#src/auth/Auth.ts'
import { jwtSignOpts } from '#src/auth/auth.jwtOptions.ts'
import { getProtectedRouteMiddlewares } from '#src/auth/AuthMiddleWare.ts'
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
	a request without a dataset is for a file of no dataset
	a request without a dataset is checked without the path list, when the list has every path
	a route of files of no dataset checks its paths without the dataset of the request
	a request with a dataset is for a track file of that dataset
	a request for a dataset with a credential requires a session
	a session of a dataset is taken from the cookie or from the authorization header
	a session of a credential for the path of a track route is taken from the authorization header
	each path of a request is checked, and a value that is not set is skipped
	the track routes have the tpFile middleware, and answer a request with a dataset by its checks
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
const inDataDir = 'a/other.bw'
const ofUnloaded = 'skipped/t.bw'
const genomeTrack = 'anno/genes.gz'
const free = 'free/t.bw'
// a link under the hand-written entry to a track file of a dataset
const linked = 'free/link.gz'

/** two datasets, A and B, each with a data folder that has a folder of track files, a file that is not a
 * track file and a file that the dataset has no key for; a dataset that is not loaded, with a data folder;
 * a track file of the genome; and a file of no dataset under a hand-written entry of the path list. The list
 * also has a hand-written entry for each file in a data folder that a request without a dataset is tested
 * with. creds{}: as the Auth class takes them; without it, the open-access middleware */
function setup(creds?: any): Ctx {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trackRouteSpec-')))
	for (const file of [
		declaredTrack,
		'a/gbtk/2.gz',
		'a/m.json',
		inDataDir,
		'b/gbtk/1.gz',
		'b/m.json',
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
			datasets: [
				...['A', 'B'].map(name => ({ name, jsfile: `${name}.js` })),
				{ name: 'NotLoaded', jsfile: 'n.js', dataDirs: ['skipped'] }
			]
		}
	]
	const genomes: any = { [genome]: { datasets: {}, tracks: [{ type: 'bedj', name: 'genes', file: genomeTrack }] } }
	checkWhiteListPaths(serverconfig)
	startPathList(genomes, serverconfig)
	for (const [dslabel, dir] of [
		['A', 'a'],
		['B', 'b']
	]) {
		const ds: any = {
			isMds3: true,
			label: dslabel,
			genomename: genome,
			dataDirs: [dir],
			cohort: { matrixplots: { plots: [{ name: 'm', file: `${dir}/m.json` }] } },
			queries: { singleSampleGbtk: { m: { folder: `${dir}/gbtk` } } }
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
function bearer(dslabel: string, more: { secret?: string; ip?: string; exp?: number } = {}) {
	const iat = Math.floor(Date.now() / 1000)
	const payload = {
		dslabel,
		iat,
		exp: more.exp || iat + 3600,
		time: Date.now(),
		ip: more.ip || ip,
		email: 'user@test.tld'
	}
	const jwt = jsonwebtoken.sign(payload, more.secret || secret, jwtSignOpts)
	return { authorization: `Bearer ${Buffer.from(jwt).toString('base64')}` }
}

const notAvailable = '404 {"kind":"error","error":"file is not available"}'
const illegal = '400 {"kind":"error","error":"illegal file path"}'
const cannotRead = '404 {"kind":"error","error":"cannot read file"}'

tape('\n', function (test) {
	test.comment('-***- tpFiles/trackRoute specs -***-')
	test.end()
})

tape('a request without a dataset is for a file of no dataset', async test => {
	const cred = { type: 'jwt', secret, headerKey: 'x-ds-access-token', cookieId: 'cookie-termdb', route: 'termdb' }
	const ctx = setup({ B: { termdb: { '*': cred } } })
	try {
		for (const [file, why] of [
			[free, 'a file under a hand-written entry of the path list'],
			[genomeTrack, 'a track file of the genome']
		]) {
			test.equal(await call(ctx, { genome, file }), 'handler', `should call the handler for ${why}`)
			test.equal(await call(ctx, { file }), 'handler', `should call it for ${why}, without a genome`)
			test.equal(await call(ctx, { file, dslabel: '' }), 'handler', `should call it for ${why}, with an empty dslabel`)
		}
		for (const [file, why] of [
			[declaredTrack, 'a track file of a dataset'],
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
			await call(ctx, { genome, dslabel: 'B', file: 'b/gbtk/1.gz' }, { cookies }),
			'handler',
			'should call the handler for a track file of a dataset with a login, with the dataset and its session'
		)
		test.equal(
			await call(ctx, { genome, file: 'b/gbtk/1.gz' }, { cookies }),
			notAvailable,
			'should not call it for that file without the dataset, with the session'
		)

		test.equal(await call(ctx, { url: 'https://x.org/t.bw' }), 'handler', 'should call it for a url')
		test.equal(await call(ctx, { genome }), 'handler', 'should call it for a request without a path')
		test.equal(
			await call(ctx, { genome, file: declaredTrack, skip: 1 }, { tpPathsOf: q => (q.skip ? [] : [q.file]) }),
			'handler',
			'should check no value that the route does not return'
		)
		const tpPathsOf = q => [q.file, q.file2]
		test.equal(await call(ctx, { file: free, file2: genomeTrack }, { tpPathsOf }), 'handler', 'should allow two paths')
		test.equal(
			await call(ctx, { file: free, file2: declaredTrack }, { tpPathsOf }),
			notAvailable,
			'should check the second path'
		)
		test.equal(
			await call(ctx, { file: declaredTrack, file2: free }, { tpPathsOf }),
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
	const ctx = setup()
	try {
		serverconfig.whiteListPaths = ['ALLOW_ALL_TP_PATHS']
		checkWhiteListPaths(serverconfig)
		for (const file of [free, genomeTrack, 'other/t.bw']) {
			test.equal(await call(ctx, { genome, file }), 'handler', `should call the handler for ${file}`)
		}
		for (const file of [declaredTrack, 'a/m.json', inDataDir, ofUnloaded]) {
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

tape('a route of files of no dataset checks its paths without the dataset of the request', async test => {
	const ctx = setup()
	try {
		const checkedRoute = checkedPathRoute
		for (const q of [{ genome }, { genome, dslabel: 'A' }, { genome, dslabel: 'NotADataset' }]) {
			const of = JSON.stringify(q)
			test.equal(await call(ctx, { ...q, file: free }, { checkedRoute }), 'handler', `should call the handler, ${of}`)
			for (const file of [declaredTrack, inDataDir, ofUnloaded]) {
				test.equal(
					await call(ctx, { ...q, file }, { checkedRoute }),
					notAvailable,
					`should not call it for ${file}, ${of}`
				)
			}
			test.equal(await call(ctx, { ...q, file: 'other/t.bw' }, { checkedRoute }), illegal, `should not, ${of}`)
		}
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: declaredTrack }),
			'handler',
			'should call the handler of a track route for that file with its dataset'
		)
		test.equal(
			await call(ctx, { genome, dslabel: 'A', file: declaredTrack }, { checkedRoute, tpPathsOf: () => [] }),
			'handler',
			'should check nothing for a request without a path'
		)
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
			tkld,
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
			[mds3, { genome, dslabel: 'A', bcffile: 'a/m.json' }, 'a request of the dataset, which has no path']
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
			file: file => ({ slide: free, file }),
			cellAnnotations: cellAnnotations => ({ slide: free, cellAnnotations })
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
	const ctx = setup()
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
						[declaredTrack, 'a track file of a dataset'],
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
						[free, 'a file under a hand-written entry']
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
			[mdssvcnv, { genome, iscustom: 1, dslabel: 'A', file: declaredTrack }, 'a custom track'],
			[cardsjson, { genome, dslabel: 'A', datafile: declaredTrack, tabixCoord: 'chr1:1-2' }, 'any request'],
			[singlecell, { genome, dslabel: 'A', textfile: declaredTrack, getpcd: {} }, 'any request'],
			[wsitiles, { genome, dslabel: 'A', slide: declaredTrack }, 'a direct path'],
			[visium, { genome, dslabel: 'A', image_file: declaredTrack, spatial_data: free }, 'direct paths']
		] as [any, any, string][]) {
			test.equal(
				await callRoute(ctx, api, Object.keys(api.methods)[0], query),
				notAvailable,
				`should not read a track file of a dataset on ${api.endpoint} for ${why} that names the dataset`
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
