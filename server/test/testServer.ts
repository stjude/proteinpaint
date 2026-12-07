/*
	Start a real, fully launched server instance for request-based tests.

	Unlike unit tests that call route handlers or auth methods directly, a request against this server
	goes through the same app middlewares, auth middleware, auth routes, augen routes, and legacy app routes
	as a deployed server, so that the tests can verify that these all work together.

	Each server runs in a child process, with its own generated serverconfig.json in a temporary working
	directory, so that:
	- the test-specific config (for example, dsCredentials and basepath) is isolated from the dev/CI serverconfig
	- a dsCredentials option is passed to the child as process.env.PP_CREDS, not in the generated serverconfig.json,
	  the same as a deployed server, since serverconfig.dsCredentials is not supported
	- the shared authApi, that is assigned once per process by app.ts, is not shared with other tests

	Usage:
	const server = await startTestServer({ dsCredentials: {...}, basepath: '/pp' })
	const res = await fetch(`${server.url}/termdb?...`)
	await server.stop()
*/

import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'

const serverDir = path.join(import.meta.dirname, '..')

export type TestServer = {
	/** the origin + basepath, to be used as the prefix of request URLs */
	url: string
	/** the origin only, without the basepath */
	origin: string
	port: number
	/** the combined stdout and stderr of the server process */
	getLogs: () => string
	stop: () => Promise<void>
}

// the same genome and dataset as the CI serverconfig, see container/ci/serverconfig.json
function getBaseConfig() {
	return {
		debugmode: true,
		defaultgenome: 'hg38-test',
		genomes: [
			{
				name: 'hg38-test',
				species: 'human',
				file: './genome/hg38.test.js',
				datasets: [{ name: 'TermdbTest', jsfile: './dataset/termdb.test.js' }]
			}
		],
		features: {
			// the R packages that this startup check requires are not needed by
			// request tests; the TermdbTest dataset still requires h5dump to load
			skip_checkDependenciesAndVersions: true
		},
		// debugmode would otherwise allow PP_URL, PP_BASEPATH, and other env values to override this config
		allow_env_overrides: false,
		binpath: serverDir,
		tpmasterdir: path.join(serverDir, 'test/tp'),
		backend_only: true,
		// same as the CI serverconfig: a plain sql string with quoted values throws instead of only warning, see server/src/sql.ts
		sqlCheck: 'throw'
	}
}

// opts.expectStartupError: the server is expected to exit before listening, so its logs are added to the thrown
// error as error.logs, instead of being printed
export async function startTestServer(
	_overrides: any = {},
	opts: { timeout?: number; expectStartupError?: boolean } = {}
): Promise<TestServer> {
	const { dsCredentials, ...overrides } = _overrides
	const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-test-server-'))
	const port = await getFreePort()
	const cachedir = path.join(workdir, 'cache')
	fs.mkdirSync(cachedir)
	const config = Object.assign(getBaseConfig(), { cachedir, port, URL: `http://localhost:${port}` }, overrides)
	fs.writeFileSync(path.join(workdir, 'serverconfig.json'), JSON.stringify(config, null, '  '))

	// reuse the tsx loader flags of the current process, if any, so that the child can import .ts files
	const child = spawn(process.execPath, [...process.execArgv, path.join(serverDir, 'test/testServer.launch.ts')], {
		cwd: workdir,
		env: getChildEnv(dsCredentials),
		stdio: ['ignore', 'pipe', 'pipe']
	})

	let logs = ''
	const origin = `http://127.0.0.1:${port}`
	const server: TestServer = {
		url: origin + (config.basepath || ''),
		origin,
		port,
		getLogs: () => logs,
		stop: async () => {
			await stopChild(child)
			fs.rmSync(workdir, { recursive: true, force: true })
		}
	}

	try {
		await new Promise<void>((resolve, reject) => {
			const timeout = setTimeout(
				() => reject(new Error(`test server did not start within ${opts.timeout || 60000} ms`)),
				opts.timeout || 60000
			)
			const onData = chunk => {
				logs += chunk
				// this message is emitted by app.ts startServer() once the server is listening
				if (logs.includes(`STANDBY AT PORT ${port}`)) {
					clearTimeout(timeout)
					resolve()
				}
			}
			child.stdout!.on('data', onData)
			child.stderr!.on('data', onData)
			child.on('exit', code => {
				clearTimeout(timeout)
				reject(new Error(`test server exited with code=${code} before listening`))
			})
		})
	} catch (e) {
		await server.stop()
		// a test may expect a startup failure, and check its reason in the logs
		if (opts.expectStartupError) {
			if (e instanceof Error) Object.assign(e, { logs })
		} else console.log(logs)
		throw e
	}
	return server
}

// the caller's PP_* env values must not reach the child: for example, PP_MODE=container* always
// replaces the port and data paths in serverconfig.js, and PP_PORT may replace a missing port,
// so that the child would not listen on the generated port that this helper waits for;
// PP_CREDS is then set only from the dsCredentials option
function getChildEnv(dsCredentials?: any) {
	const env = { ...process.env }
	for (const key of Object.keys(env)) {
		if (key.startsWith('PP_')) delete env[key]
	}
	if (dsCredentials) env.PP_CREDS = JSON.stringify(dsCredentials)
	return env
}

function getFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = net.createServer()
		srv.unref()
		srv.on('error', reject)
		srv.listen(0, '127.0.0.1', () => {
			const { port } = srv.address() as net.AddressInfo
			srv.close(() => resolve(port))
		})
	})
}

function stopChild(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
	return new Promise(resolve => {
		const forceKill = setTimeout(() => child.kill('SIGKILL'), 5000)
		child.once('exit', () => {
			clearTimeout(forceKill)
			resolve()
		})
		child.kill('SIGTERM')
	})
}
