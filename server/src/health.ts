import serverconfig from './serverconfig.js'
import fs from 'fs'
import path from 'path'
//import pkg from '../package.json' with {type: "json"}
import type { VersionInfo, DsInitStatus, DsSummary } from '#types'
import { trackedDatasets } from './initGenomesDs.js'
import { getDsEntryErrors } from './tpFiles/claims.ts'

const SERVER_PKG = '@sjcrh/proteinpaint-server'
const FRONT_PKG = '@sjcrh/proteinpaint-front'
export const CLIENT_PKG = '@sjcrh/proteinpaint-client'
const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), { encoding: 'utf8' }))
const deps = getDeps()
const codedate = computeCodeDate(deps)

// versionInfo is created once at module load, except for pkgver and hostImage: their files in public/ may be
// updated after the server has started, such as by a host rollout that copies the release's public files into
// a mounted public dir only after the new container is healthy, so they are read on each access
export const versionInfo: VersionInfo = {
	get pkgver() {
		return getPkgVer(codedate)
	},
	codedate,
	get hostImage() {
		return getHostImage()
	},
	deps,
	// launchdate captured at module load so it is the actual process start, outside of any function call
	launchdate: new Date().toString().split(' ').slice(0, 5).join(' ')
}

/*
	report the init status of every configured dataset, using the tracked datasets from
	initGenomesDs() as the source of truth: a dataset that failed to load is deleted from
	genomes[].datasets{}, so it would otherwise be missing from this response and be
	indistinguishable from a dataset that was never configured
*/
export function getDsInitStatus(): { dsSummary: DsSummary; dsInitStatus: DsInitStatus[]; dsEntryErrors?: number } {
	const dsSummary: DsSummary = { total: 0, done: 0, nonblocking: 0, retrying: 0, failed: 0 }
	const dsInitStatus: DsInitStatus[] = []
	for (const ds of trackedDatasets) {
		dsSummary.total++
		if (ds.init?.status == 'done') dsSummary.done++
		else if (ds.init?.status == 'nonblocking') dsSummary.nonblocking++
		else if (ds.init?.status == 'recoverableError') dsSummary.retrying++
		else dsSummary.failed++

		dsInitStatus.push({
			genome: ds.genomename,
			label: ds.label,
			url: `/healthcheck?dslabel=${ds.label}`,
			// deep copy to not expose the mutable ds.init object, and to drop any function value
			// such as init.notReadyMessage(); tolerate a non-serializable value to not fail the route
			init: copyInit(ds)
		})
	}
	// only the number: the server log has the reasons, see getDsEntryErrors() in tpFiles/claims.ts
	const dsEntryErrors = getDsEntryErrors().length
	return dsEntryErrors ? { dsSummary, dsInitStatus, dsEntryErrors } : { dsSummary, dsInitStatus }
}

function copyInit(ds) {
	try {
		const init = JSON.parse(JSON.stringify(ds.init || {}))
		init.ignoredErrors = ds._ignoredErrors || []
		return init
	} catch (e: any) {
		return { status: ds.init?.status, error: `cannot serialize ds.init: ${e.message || e}` }
	}
}

export function getPkgVer(codedate, dir = process.cwd()) {
	const revFile = path.join(dir, 'public/rev.txt')
	const hash = fs.existsSync(revFile) && fs.readFileSync(revFile, { encoding: 'utf8' }).split(' ')[1]
	return pkg.version + '-' + (hash || codedate)
}

export function getHostImage(dir = process.cwd()) {
	// host-specific image name, e.g. "pp-irt:v2.204.0-92b3ab96", from public/host-image.txt (written as
	// "<host>:<version> <date>" when a host image is built with a version); only such images carry it.
	const hostImageFile = path.join(dir, 'public/host-image.txt')
	const hostImage =
		(fs.existsSync(hostImageFile) && fs.readFileSync(hostImageFile, { encoding: 'utf8' }).trim().split(/\s+/)[0]) ||
		undefined
	return hostImage
}

// deps: the installed @sjcrh/* versions and build times (from their package.json under binpath) plus the
// version ranges the embedding project declares for them (entry, from the cwd package.json dependencies).
// _buildTime is set by each package's prepack via `npm pkg set` — package CONTENT, so (unlike a file
// mtime, which npm normalizes in the published tarball) it is a valid build date, and it ships in the
// installed package.json read here.
//
// binpath: the installed proteinpaint-server package dir; front is expected to be installed as a sibling package
// projectDir: the embedding project dir, whose package.json may declare the sjcrh packages
export function getDeps(binpath = serverconfig.binpath, projectDir = process.cwd()) {
	const deps: any = {}
	const serverPkgFile = path.join(binpath, 'package.json')
	if (fs.existsSync(serverPkgFile)) {
		const p = JSON.parse(fs.readFileSync(serverPkgFile, 'utf8'))
		deps[SERVER_PKG] = { installed: p.version, buildTime: p._buildTime }
	}
	const frontPkgFile = serverPkgFile.replace('server/package.json', 'front/package.json')
	if (fs.existsSync(frontPkgFile)) {
		const p = JSON.parse(fs.readFileSync(frontPkgFile, 'utf8'))
		deps[FRONT_PKG] = { installed: p.version, buildTime: p._buildTime }
		// the client is not installed at runtime, but bundled by front's prepack with this pinned version
		const bundled = p.devDependencies?.[CLIENT_PKG]
		if (bundled) deps[CLIENT_PKG] = { bundled }
	}

	const targetPkgFile = path.join(projectDir, 'package.json')
	if (fs.existsSync(targetPkgFile)) {
		const projectDeps = JSON.parse(fs.readFileSync(targetPkgFile, { encoding: 'utf8' })).dependencies || {}
		for (const name of [SERVER_PKG, FRONT_PKG] as const) {
			if (!projectDeps[name]) continue
			// a declared package may not be installed, still report its entry to help detect a missing install
			if (!deps[name]) deps[name] = {}
			deps[name].entry = projectDeps[name]
		}
	}
	return deps
}

// Reports the later of the server and front _buildTime values; a data-only server (no front installed)
// reports the server's build time. Falls back to the epoch when no _buildTime is present (e.g. running
// from unbuilt source in dev).
function computeCodeDate(deps) {
	const times = [deps[SERVER_PKG]?.buildTime, deps[FRONT_PKG]?.buildTime]
		.map(t => (t ? new Date(t) : undefined))
		.filter((d): d is Date => !!d && !isNaN(d.getTime()))
	const date = times.length ? new Date(Math.max(...times.map(d => d.getTime()))) : new Date(0)
	const year = date.getUTCFullYear()
	const month = (date.getUTCMonth() + 1).toString().padStart(2, '0') // months from 1-12
	const day = date.getUTCDate().toString().padStart(2, '0')
	const hours = date.getHours().toString().padStart(2, '0')
	const minutes = date.getMinutes().toString().padStart(2, '0')
	return `${year}${month}${day}.${hours}:${minutes}`
}
