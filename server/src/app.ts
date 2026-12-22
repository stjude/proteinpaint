// from the proteinpaint/server dir, run via
// $ npx tsx watch src/app.ts
//
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import https from 'https'
import * as augen from '@sjcrh/augen'
import serverconfig, { lockServerconfig } from './serverconfig.js'
import { genomes, initGenomesDs } from './initGenomesDs.js'
import { setAppMiddlewares, jsonErrorHandler } from './app.middlewares.js'
import { getAuthApi, extractValidatedCreds, hasServerWideCred } from './auth.ts'
import { getDslabelsWithUnreadableKey, getDslabelsWithoutEmbedder } from './auth/auth.dsCredentials.ts'
import { sendMessageToSlack, getSlackHashFile } from './postOnSlack.ts'
import { routeFiles } from './app.routes.js'
import { setPythonBinPath } from '@sjcrh/proteinpaint-python'
import { CacheManager } from './CacheManager.ts'
import { freezeRoutes } from './freezeRoutes.ts'
import { emitDsFileKeys } from './tpFiles/dsFileKeys.ts'
import { checkWhiteListPaths } from './tpFiles/listEntries.js'
import { warmUpChatEmbeddings } from './chat/semanticSearch.ts'

// a module-local copy, since serverconfig.cachedir is deleted before the server starts listening
const cachedir = serverconfig.cachedir

const basepath = serverconfig.basepath || ''
Object.freeze(process.argv)

if (serverconfig.python) setPythonBinPath(serverconfig.python)

export async function launch() {
	try {
		// before any other step, such as the cache dir setup, a genome or dataset load, or a request
		checkWhiteListPaths(serverconfig)

		new CacheManager(
			Object.assign({ cachedir }, serverconfig.features?.cacheMonitor || {}, {
				mustExitPendingValidation: serverconfig.features?.mustExitPendingValidation,
				disableFileCache: serverconfig.features?.disableFileCache
			})
		)

		// extract creds early so it is not unnecessarily exposed to other code that imports serverconfig.json,
		// and so that the validated creds can be passed into getAuthApi() for maySetAuthRoutes() to use in
		// setting up auth routes before any other routes are set up
		const validatedCreds = await extractValidatedCreds(serverconfig)
		const trackedDatasets = await initGenomesDs(serverconfig, {
			credDslabels: Object.keys(validatedCreds),
			unreadableCredDslabels: getDslabelsWithUnreadableKey(validatedCreds),
			noEmbedderCredDslabels: getDslabelsWithoutEmbedder(validatedCreds)
		})
		// the cache path is not kept in serverconfig, so that code which runs later cannot read it from there, see
		// hideCachedir in serverconfig.js; the route, dataset, and other modules that use it are loaded by now,
		// and have copied it to a module-local variable
		delete serverconfig.cachedir
		// all launch-time writes to serverconfig are done by now, lock it before any route is set
		lockServerconfig(serverconfig)
		const { doneLoading, pendingNotification } = processTrackedDs(trackedDatasets)
		// Runs in the background — must not block startServer() below, since a dataset with a large
		// dictionary can take a long time to warm up (e.g. retrying through an embedding provider's rate
		// limit). Chat requests fall back to the full dictionary if they arrive before this finishes.
		warmUpChatEmbeddings(genomes, serverconfig.AzureGPTOSS120Bllm).catch(e =>
			console.error('Unexpected error warming up chat embeddings:', e)
		)

		// no error from server initiation
		console.log(`\n${new Date()} ${serverconfig.commitHash || ''}`)

		console.log('setting app middlewares ...')
		const app = express()
		app.disable('x-powered-by')

		const routes = await Promise.all(routeFiles)
		// only the presence of a server-wide credential is passed, not the credentials
		setAppMiddlewares(app, genomes, doneLoading, routes, hasServerWideCred(validatedCreds))

		console.log('setting server routes ...')
		const routeCallbacks = await setOptionalRoutes(app, genomes)
		console.log('may set auth routes ...')
		/**
			!!! the order of middlewares is critical, must be set before data routes !!!
			- so that a request will be inspected by auth before allowing 
			to proceed to any *protected* route handler
		*/
		const authApi = await getAuthApi(app, genomes, { validatedCreds }, true)
		await authApi.maySetAuthRoutes(app, genomes, basepath, serverconfig)
		// an optional route setter may add routes after an await, as in test/routes/gdc.js,
		// so wait for it to finish before the data routes are set and the routes are frozen
		if (routeCallbacks?.pending.length) await Promise.all(routeCallbacks.pending)

		const __dirname = import.meta.dirname || new URL('.', import.meta.url).pathname

		augen.setRoutes(app, routes, {
			genomes,
			basepath: serverconfig.basepath || '',
			apiJson: path.join(__dirname, '../../public/docs/server-api.json'),
			// in debugmode, emit the protected route endpoints into a git-tracked file,
			// see src/test/protectedRoutes.unit.spec.ts
			debugmode: serverconfig.debugmode,
			protectedRoutesJson: path.join(__dirname, '../test/protectedRoutes.json')
			/**
As an alternative to manually adding/removing imports in shared/types/src/routes, 
you may temporarily uncomment below to generate runtime route checker code, 
should only uncomment when a file has been added or deleted in 
shared/types/src/routes and not when modified.
*/
			// , types: serverconfig.debugmode && {
			// 	importDir: '../routes',
			// 	outputFile: path.join(__dirname, '../../shared/types/src/checkers/routes.ts')
			// }
		})

		// in debugmode, emit the dataset file key tables into a git-tracked file,
		// see src/tpFiles/test/dsFileKeys.unit.spec.ts
		if (serverconfig.debugmode) emitDsFileKeys(path.join(__dirname, '../test/dsFileKeys.json'))

		// last, so that it handles an error passed to next() by any middleware or route above
		app.use(jsonErrorHandler)

		// !!! DO NOT CHANGE THE FOLLOWING MESSAGE !!!
		// container/verify.sh and the dataset run scripts detect this exact pre-listen() message
		console.log(`\nValidation succeeded.\n`)

		// may exit early depending on command-line options
		const exit = await handle_argv(process.argv)
		if (exit) {
			if (exit.error) console.error(exit.error)
			else if (exit.message) console.log(exit.message)

			// Flush any startup notification posted by processTrackedDs() (e.g. a failed-dataset summary)
			// before exiting: the process.exit() below would otherwise abort the in-flight Slack HTTPS
			// request and drop the notification. Undefined when nothing was posted, so this is a no-op then.
			await pendingNotification

			// May terminate background setInterval, timeout, listen steps to allow immediate exit here.
			// Notes:
			// - exit.code=0 means a non-error, successful init, but the server will not listen to port,
			//   so that the caller code/script can continue executing without being blocked by an active express app.
			// - it's cleaner for async ds init steps to be skipped if serverconfig.features.mustExitPendingValidation == true,
			//   but a forced exit here makes command line handling less sensitive to active async code that should have been
			//   skipped (but was not) in mds*, route, caching code
			if (typeof exit.code == 'number') process.exit(exit.code)
			// or, allow async code/computation to finish naturally in the background
			else return
		}
		await startServer(app, routeCallbacks)
		return app
	} catch (err: any) {
		let exitCode = 1
		if (!fs.existsSync(serverconfig.tpmasterdir)) {
			const m = serverconfig.maintenance || {}
			// may override with a non-empty maintenance message
			if ('start' in m && 'stop' in m && 'tpErrorCode' in m) {
				// use unix timestamps to simplify comparison
				const start = +new Date(m.start)
				const stop = +new Date(m.stop)
				const currTime = +new Date()
				if (start <= currTime && currTime <= stop) {
					exitCode = m.tpErrorCode
				}
			}
		}

		if (err?.stack) console.log(err.stack)
		if (exitCode) console.error('\n!!!\n' + err + '\n\n')
		else console.log('\n!!!\n' + err + '\n\n')
		/**
when the app server is monitored by another process via the command line,
process.exit(1) is required to stop execution flow with `set -e`
and thereby avoid unnecessary endless restarts of an invalid server
init with bad config, data, and/or code
*/

		const msg = err?.stack || err
		if (serverconfig.slackWebhookUrl) {
			const url = serverconfig.URL
			const message = `Startup error on: ${url} \n` + `${msg}`
			await sendMessageToSlack(serverconfig.slackWebhookUrl, message, getSlackHashFile(serverconfig, cachedir))
				.then(() => {
					process.exit(exitCode)
				})
				.catch(() => {
					process.exit(exitCode)
				})
		} else {
			process.exit(exitCode)
		}
	}
}

async function handle_argv(argv: string[]): Promise<{ message?: string; error?: string; code?: number } | undefined> {
	if (!argv?.length) return
	if (argv.includes('validate'))
		// exit early if only doing a validation of configuration + data + startup code
		return { message: `You may now run the server.`, code: 0 }
}

async function startServer(app, routeCallbacks?: OptionalRouteCallbacks) {
	// serverconfig.appEnable is an array of strings that are
	// valid arguments to http://expressjs.com/en/4x/api.html#app.enabled
	// For example, when the server sits behind a trusted reverse proxy,
	// "appEnable": ["trust proxy"]
	if (serverconfig.appEnable) serverconfig.appEnable.forEach(d => app.enable(d))

	const port = serverconfig.port
	// !!! DO NOT CHANGE THE FOLLOWING MESSAGE !!!
	// container/verify.sh, the dataset run scripts, and test/testServer.ts detect this exact post-listen() message
	const message = `STANDBY AT PORT ${port}`
	if (serverconfig.ssl) {
		const options = {
			key: fs.readFileSync(serverconfig.ssl.key),
			cert: fs.readFileSync(serverconfig.ssl.cert)
		}
		const server = await https.createServer(options, app)
		// second optional argument is host, formatted so that req.ip will be ipv4
		server.listen(port, '0.0.0.0', () => {
			console.log(`HTTPS ${message}`)
		})
		// all routes and middlewares are set by now, no route may be added or replaced afterward
		freezeRoutes(app)
		return server
	} else {
		const server = await http.createServer(app)
		// second optional argument is host, formatted so that req.ip will be ipv4
		server.listen(port, '0.0.0.0', () => {
			if (process.send) {
				process.send('ready')
			}
			console.log(message)
		})
		// all routes and middlewares are set by now, no route may be added or replaced afterward
		freezeRoutes(app)

		if (routeCallbacks?.setCloseServer) {
			routeCallbacks.setCloseServer(() => {
				server.close()
				process.exit(0)
			})
		}

		return server
	}
}

type OptionalRouteCallbacks = {
	setCloseServer?: (a: any) => void
	/** the promises from async route setters, which are awaited after the auth routes are set */
	pending: Promise<unknown>[]
}

async function setOptionalRoutes(app, genomes) {
	// routeSetters is an array of "filepath/name.js"
	if (!serverconfig.routeSetters) return
	const routeCallbacks: OptionalRouteCallbacks = { pending: [] }
	for (const fname of serverconfig.routeSetters) {
		if (fname.endsWith('.js') || fname.endsWith('.ts')) {
			const _ = await import(fname)
			const d = _.default(app, basepath, genomes)
			// not awaited here, so that an async setter can call app.use() before the auth middleware is set
			if (d instanceof Promise) routeCallbacks.pending.push(d)
			else if (d?.setCloseServer && fname.includes('coverage')) {
				routeCallbacks.setCloseServer = d.setCloseServer
			}
		}
	}
	return routeCallbacks
}

function processTrackedDs(trackedDatasets) {
	const getLabel = ds => `${ds.genomename}/${ds.label}`
	// the optional failed-dataset Slack post below is async; expose its promise so launch() can await it
	// before any process.exit() (notably the `validate` early exit), otherwise the in-flight HTTPS
	// request is aborted and the notification is lost. Stays undefined when nothing is posted.
	let pendingNotification: Promise<unknown> | undefined
	// console.log(trackedDatasets.map(ds => [ds.label, ds.init.status]))
	const done = trackedDatasets.filter(ds => ds.init.status === 'done')
	const nonblocking = trackedDatasets.filter(
		ds => ds.init.status === 'nonblocking' || ds.init.status == 'recoverableError'
	)

	let msg = '',
		missingDslabelMsg = ''
	const { requiredDslabels } = serverconfig.features
	if (requiredDslabels !== undefined) {
		if (!Array.isArray(requiredDslabels)) throw `serverconfig.features.requiredDslabels must be an array`
		// NOTE: This option is separate from serverconfig.features.dslabelFilter since that is an option
		// to limit the loaded datasets. Here, we detect required dslabels that were not loaded/processed
		// during server startup.
		const requiredDsSet: Set<string> = new Set(requiredDslabels)
		const missingDslabels = requiredDsSet.difference(new Set(trackedDatasets.map(ds => ds.label)))
		if (missingDslabels.size) {
			missingDslabelMsg +=
				`\n--- these required datasets were not processed ---\n` +
				[...missingDslabels].join(',') +
				'\n\n' +
				`Check if the missing dslabel(s) above: ` +
				'\n' +
				`- was not found as a serverconfig genome datasets entry` +
				'\n' +
				`- has 'skip: true'` +
				'\n' +
				`- was filtered out by dslabelFilter option. ---` +
				'\n'
		}
	}

	if (!done.length && !nonblocking.length) {
		// if no dataset loaded successfully, and only if there are genome + dataset entries,
		// then assume that there may be something wrong with serverconfig and/or code,
		// not with dataset js/ts files, and crash the server to trigger rollback
		if (trackedDatasets.length || missingDslabelMsg)
			throw `${serverconfig.URL}: there were no datasets that loaded successfully` + missingDslabelMsg
	} else {
		if (done.length) {
			console.log(`\n--- these datasets finished loading ---`)
			console.log(done.map(getLabel).join(', '))
		}

		if (nonblocking.length) {
			console.log(`\n--- these datasets are running nonblocking initialization steps ---`)
			console.log(nonblocking.map(getLabel).join(', '))
		}

		const activeRetries = trackedDatasets.filter(ds => ds.init.status === 'recoverableError')
		if (activeRetries.length) {
			console.log(`\n--- active retries after initial attempt at loading dataset ---`)
			console.log(activeRetries.map(getLabel).join(', '))
		}

		const failed = trackedDatasets.filter(
			ds => !done.includes(ds) && !nonblocking.includes(ds) && !activeRetries.includes(ds)
		)

		if (failed.length) {
			const list = failed
				.map(
					ds =>
						getLabel(ds) +
						`: ${ds.init.fatalError || ds.init.recoverableError || ds.init.error || '(see startup logs)'}`
				)
				.join('\n')
			msg += `\n--- failed dataset init ---\n${list}\n`
		}

		// add missingDslabelMsg to the bottom for readability, since it has extra lines of instructions
		msg += missingDslabelMsg
	}

	if (msg.length) {
		console.log(msg)
		if (serverconfig.slackWebhookUrl) {
			// not a fatal error for the server and will not trigger a deployment rollback notification,
			// so must trigger a notification here
			const hostname = serverconfig.hostname || os.hostname().split('.')[0] // the short name, like `hostname -s`
			pendingNotification = sendMessageToSlack(
				serverconfig.slackWebhookUrl,
				`\n${serverconfig.URL} ${hostname}: ${msg}`,
				getSlackHashFile(serverconfig, cachedir)
			).catch(console.log)
		}
	}

	return { doneLoading: done.map(getLabel), pendingNotification }
}
