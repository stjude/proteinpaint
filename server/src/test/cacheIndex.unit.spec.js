import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import serverconfig from '../serverconfig.js'
import * as utils from '../utils.js'
import { getTestRoutes } from './testRoutes.js'
import { listSpecPaths, unlistSpecPaths } from './specPathList.js'

/*
Regression specs for path traversal in cache_index() (ANT-2026-UGQ1CB65).

cache_index() turns a request url into a cache dir, cachedir/<protocol>/<url body>, and saves the
index file downloaded from indexURL into it under the basename of indexURL. A ".." in the url body
walked the dir out of cachedir, so an unauthenticated request could write attacker-chosen bytes to
any path the server can write; a protocol like "massSession" landed in another feature's cache dir.

A local http server stands in for the attacker's host. Escape targets are under os.tmpdir(), never
system paths.

test sections:
- remote file is off by default
- cache_index() rejects traversal
- cache_index() rejects non-remote protocols
- cache_index() rejects a primary url host that is not allowed
- cache_index() still caches valid urls
- cache_index() sets the mtime of a cached index on each use
- fileurl() url branch
- /tkbedj, /tabixheader via the real route table
- cache_index() index download is atomic
- cache_index() checks the host of each index url redirect
- cache_index() limits the size of a downloaded index
*/

const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-cacheidx-'))
const up = '/..'.repeat(40) // more than enough to reach "/" from any cachedir

let server, H, allowRemoteFile
function startServer() {
	return new Promise(resolve => {
		server = http
			.createServer((req, res) => {
				// /slow/ pauses mid-body; /broken/ drops the connection mid-body
				// /redirect-internal/ redirects to a blocked host, /redirect-ok/ to this host, /redirect-loop/ to itself
				if (req.url.startsWith('/redirect-internal/')) {
					res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end()
				} else if (req.url.startsWith('/redirect-ok/')) {
					res.writeHead(301, { location: '/moved' + req.url }).end()
				} else if (req.url.startsWith('/redirect-loop/')) {
					res.writeHead(302, { location: req.url }).end()
				} else if (req.url.startsWith('/slow/')) {
					res.write('PART1-')
					setTimeout(() => res.end('PART2'), 400)
				} else if (req.url.startsWith('/broken/')) {
					res.write('PART1-')
					setTimeout(() => res.socket.destroy(), 100)
				} else if (req.url.startsWith('/large-length/')) {
					// a content-length over the limit, of which only the first bytes are sent
					res.writeHead(200, { 'content-length': String(65 * 2 ** 20) })
					res.write('PART1-')
					setTimeout(() => res.socket?.destroy(), 2000)
				} else if (req.url.startsWith('/large-stream/')) {
					// over the limit, without a content-length
					const chunk = Buffer.alloc(2 ** 20)
					let sent = 0
					const write = () => {
						while (sent < 65 && !res.destroyed) {
							sent++
							if (!res.write(chunk)) return res.once('drain', write)
						}
						res.end()
					}
					write()
				} else res.end('ATTACKER_BYTES ' + req.url)
			})
			.listen(0, '127.0.0.1', () => {
				H = '127.0.0.1:' + server.address().port
				resolve()
			})
	})
}

async function rejects(test, fn, pattern, msg) {
	try {
		await fn()
		test.fail(msg)
	} catch (e) {
		test.match(String(e), pattern, msg)
	}
}

async function send(handler, query) {
	const sent = []
	const req = { query, get: () => undefined }
	const res = { send: x => sent.push(x), status: () => res, header: () => {}, set: () => {} }
	await handler(req, res)
	return sent[0]
}

// the files that this spec requests, which no loaded genome or dataset declares
listSpecPaths('cacheIndex', ['files/hg38/TermdbTest/TermdbTest_ITD.gz'])

tape('\n', async function (test) {
	test.comment('-***- cache_index specs -***-')
	await startServer()
	// the local stand-in host is a loopback address, which fileurl() and cache_index() reject unless listed
	serverconfig.urlHosts = ['127.0.0.1']
	allowRemoteFile = serverconfig.features.ALLOW_remotefilefromurl
	test.end()
})

tape('remote file is off by default', async test => {
	delete serverconfig.features.ALLOW_remotefilefromurl
	await rejects(
		test,
		() => utils.cache_index(`http://${H}/off/t.gz`, `http://${H}/off/t.gz.tbi`),
		/Remote file not supported on this server/,
		'cache_index() should reject when ALLOW_remotefilefromurl is not set'
	)
	test.notOk(fs.existsSync(path.join(serverconfig.cachedir, 'http', H, 'off')), 'should not create a cache dir')
	test.deepEqual(
		utils.fileurl({ query: { url: `http://${H}/off/t.gz` } }),
		['Remote file not supported on this server.'],
		'fileurl() should reject a url when ALLOW_remotefilefromurl is not set'
	)
	test.equal(
		utils.fileurl({ query: { file: 'files/hg38/TermdbTest/TermdbTest_ITD.gz' } })[0],
		null,
		'fileurl() should still accept a server-side file'
	)
	// the remaining specs exercise url handling
	serverconfig.features.ALLOW_remotefilefromurl = true
	test.end()
})

tape('cache_index() rejects traversal', async test => {
	const escape = path.join(tmpdir, 'escaped')

	// the disclosed payload: ".." in url picks the dir, indexURL picks the file name and bytes
	await rejects(
		test,
		() => utils.cache_index(`http://${H}${up}${escape}/a`, `http://${H}/payload.so`),
		/must not contain "\.\." path segment/,
		'should reject ".." in url'
	)
	test.notOk(fs.existsSync(escape), 'should not create the escaped dir')

	await rejects(
		test,
		() => utils.cache_index(`http://${H}/a\\..\\..\\x/t.gz`),
		/must not contain "\.\." path segment/,
		'should reject a backslash ".." segment'
	)
	await rejects(
		test,
		() => utils.cache_index(`http://${H}/ok/t.gz`, `http://${H}/x/..`),
		/must not contain "\.\." path segment/,
		'should reject ".." as the index file name'
	)
	await rejects(
		test,
		() => utils.cache_index(`http://${H}/ok/t.gz`, `http://${H}/x/.`),
		/index URL file name escapes cache dir/,
		'should reject "." as the index file name'
	)
	test.end()
})

tape('cache_index() rejects non-remote protocols', async test => {
	// protocol becomes a dir name under cachedir, so a feature dir name must not be accepted
	for (const p of ['massSession', 'bam', 'ssid', 'sessionsByCred', 'file', 'javascript']) {
		await rejects(
			test,
			() => utils.cache_index(`${p}://${H}/x/t.gz`),
			/protocol must be http, https or ftp/,
			`should reject ${p}://`
		)
		test.notOk(fs.existsSync(path.join(serverconfig.cachedir, p, H)), `should not create cachedir/${p}/${H}`)
	}
	test.end()
})

tape('cache_index() rejects a primary url host that is not allowed', async test => {
	// some routes, such as a custom /junction track, call cache_index() with a request url
	// without fileurl(), so cache_index() must also check the host of the primary url, not only the index url
	for (const host of ['10.1.2.3', 'localhost', 'localhost.', '169.254.169.254']) {
		await rejects(
			test,
			() => utils.cache_index(`http://${host}/x/t.gz`),
			/url host is not allowed/,
			`should reject a primary url on host=${host}`
		)
		test.notOk(fs.existsSync(path.join(serverconfig.cachedir, 'http', host)), `should not create cachedir/http/${host}`)
	}
	test.end()
})

tape('cache_index() still caches valid urls', async test => {
	const dir = await utils.cache_index(`http://${H}/tracks/t.gz`, `http://${H}/tracks/t.gz.tbi`)
	test.equal(dir, path.join(serverconfig.cachedir, 'http', H, 'tracks/t.gz'), 'should build dir under cachedir/http')
	test.equal(
		fs.readFileSync(path.join(dir, 't.gz.tbi'), 'utf8'),
		'ATTACKER_BYTES /tracks/t.gz.tbi',
		'should download the index into the cache dir'
	)
	test.equal(
		await utils.cache_index(`HTTPS://${H}/tracks/t.gz`),
		path.join(serverconfig.cachedir, 'https', H, 'tracks/t.gz'),
		'should accept an uppercase protocol'
	)
	test.equal(
		await utils.cache_index(`ftp://${H}/tracks/t.gz`),
		path.join(serverconfig.cachedir, 'ftp', H, 'tracks/t.gz'),
		'should accept ftp'
	)
	test.equal(
		await utils.cache_index(`http://${H}/a..b/t..gz`),
		path.join(serverconfig.cachedir, 'http', H, 'a..b/t..gz'),
		'should allow ".." inside a name'
	)
	for (const p of ['http', 'https', 'ftp'])
		fs.rmSync(path.join(serverconfig.cachedir, p, H), { recursive: true, force: true })
	test.end()
})

tape('cache_index() sets the mtime of a cached index on each use', async test => {
	const url = `http://${H}/touch/t.gz`
	const dir = await utils.cache_index(url, `${url}.tbi`)
	const index = path.join(dir, 't.gz.tbi')
	// replace the downloaded content, so a second download would be detected
	fs.writeFileSync(index, 'cached')
	// an index that tabix downloaded into dir, when no index url is given
	const tabixIndex = path.join(dir, 't.gz.csi')
	const partial = path.join(dir, 't.gz.csi.1.2.tmp')
	const old = new Date(Date.now() - 10 * 24 * 3600 * 1000)
	for (const f of [tabixIndex, partial]) fs.writeFileSync(f, 'x')
	for (const f of [index, tabixIndex, partial]) fs.utimesSync(f, old, old)

	await utils.cache_index(url, `${url}.tbi`)
	test.ok(fs.statSync(index).mtimeMs > old.getTime(), 'should set the mtime of the index of the index url')
	test.equal(fs.readFileSync(index, 'utf8'), 'cached', 'should not download the index again')

	fs.utimesSync(index, old, old)
	await utils.cache_index(url)
	test.ok(fs.statSync(index).mtimeMs > old.getTime(), 'should set the mtime of each index in dir without an index url')
	test.ok(fs.statSync(tabixIndex).mtimeMs > old.getTime(), 'should set the mtime of an index downloaded by tabix')
	test.ok(
		Math.abs(fs.statSync(partial).mtimeMs - old.getTime()) < 1000,
		'should not set the mtime of a partial download'
	)

	fs.rmSync(path.join(serverconfig.cachedir, 'http', H), { recursive: true, force: true })
	test.end()
})

tape('fileurl() url branch', test => {
	test.deepEqual(
		utils.fileurl({ query: { url: `http://${H}${up}/etc/x.gz` } }),
		['url must not contain ".." path segment'],
		'should reject ".." in url'
	)
	test.deepEqual(
		utils.fileurl({ query: { url: [`http://${H}/x.gz`, 'y'] } }),
		['url must be a string'],
		'should reject url from a repeated query parameter'
	)
	test.equal(utils.fileurl({ query: { url: `http://${H}/x.gz` } })[1], `http://${H}/x.gz`, 'should accept a normal url')
	test.end()
})

tape('/tkbedj, /tabixheader via the real route table', async test => {
	const genome = { name: 'hg38', chrlookup: { CHR1: { name: 'chr1', len: 248956422 } }, datasets: {} }
	const routes = getTestRoutes({ hg38: genome })
	const escape = path.join(tmpdir, 'route-escape')
	const url = `http://${H}${up}${escape}/a`
	const indexURL = `http://${H}/payload.so`

	for (const route of ['/tkbedj', '/tabixheader']) {
		const r = await send(routes[route], { genome: 'hg38', url, indexURL, rglst: [{ chr: 'chr1', start: 1, stop: 2 }] })
		test.ok(r?.error, `${route} should return an error for a traversal url`)
		test.notOk(fs.existsSync(escape), `${route} should not write outside cachedir`)
	}

	test.end()
})

tape('cache_index() index download is atomic', async test => {
	const tmpFiles = dir => fs.readdirSync(dir).filter(f => f.endsWith('.tmp'))

	// while the download is in progress, the final index path must not exist yet
	const url = `http://${H}/atomic/t.gz`
	const dir = path.join(serverconfig.cachedir, 'http', H, 'atomic/t.gz')
	const pending = utils.cache_index(url, `http://${H}/slow/t.gz.tbi`)
	await new Promise(r => setTimeout(r, 200))
	test.notOk(fs.existsSync(path.join(dir, 't.gz.tbi')), 'should not expose a partial index during the download')
	await pending
	test.equal(fs.readFileSync(path.join(dir, 't.gz.tbi'), 'utf8'), 'PART1-PART2', 'should hold the complete index after')
	test.deepEqual(tmpFiles(dir), [], 'should leave no temp file after success')

	// a failed download leaves neither the index nor a temp file, so a later call retries it
	const url2 = `http://${H}/atomic2/t.gz`
	const dir2 = path.join(serverconfig.cachedir, 'http', H, 'atomic2/t.gz')
	await rejects(
		test,
		() => utils.cache_index(url2, `http://${H}/broken/t.gz.tbi`),
		/cannot download from url/,
		'should reject a dropped download'
	)
	test.notOk(fs.existsSync(path.join(dir2, 't.gz.tbi')), 'should not leave a partial index after a failure')
	test.deepEqual(tmpFiles(dir2), [], 'should leave no temp file after a failure')

	fs.rmSync(path.join(serverconfig.cachedir, 'http', H), { recursive: true, force: true })
	test.end()
})

tape('cache_index() checks the host of each index url redirect', async test => {
	// fetch would follow a redirect from an allowed index url to an internal host (SSRF), unless each redirect is checked
	const dir = path.join(serverconfig.cachedir, 'http', H, 'redirect/t.gz')
	await rejects(
		test,
		() => utils.cache_index(`http://${H}/redirect/t.gz`, `http://${H}/redirect-internal/t.gz.tbi`),
		/index url redirect error: url host is not allowed/,
		'should reject a redirect to a host that is not allowed'
	)
	test.notOk(fs.existsSync(path.join(dir, 't.gz.tbi')), 'should not save an index after a rejected redirect')

	await utils.cache_index(`http://${H}/redirect/t.gz`, `http://${H}/redirect-ok/t.gz.tbi`)
	test.equal(
		fs.readFileSync(path.join(dir, 't.gz.tbi'), 'utf8'),
		'ATTACKER_BYTES /moved/redirect-ok/t.gz.tbi',
		'should follow a redirect to an allowed host'
	)

	await rejects(
		test,
		() => utils.cache_index(`http://${H}/redirect2/t.gz`, `http://${H}/redirect-loop/t.gz.tbi`),
		/too many redirects/,
		'should stop following a redirect loop'
	)

	fs.rmSync(path.join(serverconfig.cachedir, 'http', H), { recursive: true, force: true })
	test.end()
})

tape('cache_index() limits the size of a downloaded index', async test => {
	const tmpFiles = dir => fs.readdirSync(dir).filter(f => f.endsWith('.tmp'))
	for (const [name, label] of [
		['large-length', 'by its content-length'],
		['large-stream', 'by the bytes that are read, without a content-length']
	]) {
		const url = `http://${H}/${name}/t.gz`
		const dir = path.join(serverconfig.cachedir, 'http', H, name, 't.gz')
		await rejects(
			test,
			() => utils.cache_index(url, `http://${H}/${name}/t.gz.tbi`),
			/index file is too large/,
			`should reject an index that is too large, ${label}`
		)
		test.notOk(fs.existsSync(path.join(dir, 't.gz.tbi')), `should not save an index that is too large, ${label}`)
		test.deepEqual(tmpFiles(dir), [], `should leave no temp file, ${label}`)
	}
	fs.rmSync(path.join(serverconfig.cachedir, 'http', H), { recursive: true, force: true })
	test.end()
})

tape('cleanup', test => {
	delete serverconfig.urlHosts
	if (allowRemoteFile === undefined) delete serverconfig.features.ALLOW_remotefilefromurl
	else serverconfig.features.ALLOW_remotefilefromurl = allowRemoteFile
	server.close()
	fs.rmSync(tmpdir, { recursive: true, force: true })
	test.end()
})

unlistSpecPaths('cacheIndex')
