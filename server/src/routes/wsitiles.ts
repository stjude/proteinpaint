/*
 wsitiles.ts — WSI tiles/metadata without the tile server or redis. Only the
 ProteinPaint node server runs. Per request it calls run_python('wsi_tile.py'),
 which writes ONE JPEG to a temp path and prints that path back on stdout; node
 reads the file, sends it to the client, and deletes it.

 The OpenLayers `Zoomify` client works unchanged — only the tile URL and the
 metadata source live here (the tiatoolbox tileserver/wsimages stack is gone).

 Two ways to point at a slide:
 - Dataset (production): ds.queries.w2 roots (folder/wsiFolder, relative to
   tpmasterdir). Query: genome, dslabel, wsimage, sample_id, imageType.
 - Direct path (e.g. runpp ?image_file=SVS/slide.svs): query `slide`, resolved relative
   to serverconfig.tpmasterdir (traversal outside it is rejected). Gated behind
   serverconfig.features.wsi.allowDirectSlidePath — a dev/testing switch.

 Endpoints:
   GET wsitiles/meta               -> { slide_dimensions, mpp, tileSize }
   GET wsitiles/tile/:z/:x/:y      -> image/jpeg
*/
import type { RouteApi, RoutePayload } from '#types' // route registration types
import { run_python } from '@sjcrh/proteinpaint-python' // spawns wsi_tile.py per job
import { readFile, unlink, copyFile, mkdir, stat } from 'fs/promises' // async fs for cache/tile IO
import { existsSync, statSync } from 'fs' // sync checks inside slidePath()
import { genomes } from '#src/initGenomesDs.js'
import { hasW2Ds } from './termdb.wsiBySample.js'

/** slide formats accepted from the w2 wsiFolder root (matches the
 wsiBySample listing) plus OME-TIFF, the spatial fallback when no
 tiffFileSuffix is configured */
const W2_SLIDE_EXT = /\.(svs|ome\.tiff?)$/i
import { createHash } from 'crypto' // sha1 for cache file names
import path from 'path' // all slide/cache path resolution
import serverconfig from '#src/serverconfig.js' // tpmasterdir, cachedir, feature gates
import { parseJsonParam } from './common.ts'
import { illegalpath } from '#src/utils.js' // path rules and the path list
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedPathRoute, checkRequestPath } from '#src/tpFiles/trackRoute.ts'

// a module-local copy, since serverconfig.cachedir is deleted before the server starts listening
const cachedir = serverconfig.cachedir

// register this module as a route; request/response shapes are loose (any)
export const payload: RoutePayload = {
	get init() {
		return hasW2Ds(genomes) || serverconfig.features?.wsi?.allowDirectSlidePath ? init : null
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

// one endpoint, `action` selects meta/tile/boundaries/annotations/genecounts/
// genenames/nhood/similar/cellcount/overlaytile; z/x/y only for tile/overlaytile
export const api: RouteApi = {
	endpoint: `wsitiles/:action/:z?/:x?/:y?`,
	middlewares: [protectedRoutes.tpFile],
	methods: { get: payload, post: payload }
}

// the values of a request that are paths of files under tpmasterdir, see checkedPathRoute()
// only a request with a direct slide path has them: the slide, and its companion file of an action
// the file of cell annotations of a meta request is optional, see cellAnnotationsFile()
function tpPathsOf(q) {
	return q.slide ? [q.slide, q.file] : []
}

// promise-flavored existence check (stat resolves = exists)
const exists = (p: string) =>
	stat(p).then(
		() => true,
		() => false
	)

// Flat .jpg files under the CacheManager-registered 'wsitiles' subdir of
// serverconfig.cachedir, so the existing TTL sweep evicts them.
// Keyed by slide path + mtime, so regenerating a slide file in place starts a
// fresh tile set instead of serving stale tiles of the old file.
function tileCachePath(slide: string, mtime: number, plane: string, z: string, x: string, y: string): string {
	const key = createHash('sha1').update(`${slide}:${mtime}`).digest('hex') // stable id per slide version
	return path.join(cachedir, 'wsitiles', `${key}_${plane}_${z}_${x}_${y}.jpg`) // one file per tile
}

/** true if a companion file of a request may be read: `full`, the absolute path of the tpmasterdir-relative
 `file`, must be under `companionBase`, and in direct-path mode `file` must also be in the path list */
function isCompanionPath(q: any, file: string, full: string, companionBase: string): boolean {
	if (!full.startsWith(companionBase + path.sep)) return false
	return !q.slide || !illegalpath(file, true, false)
}

/** the absolute path of the file of cell annotations of a meta request, which is optional: throws when the
 file is not one that the request may read, and the request is then answered without the cell types */
export async function cellAnnotationsFile(req: any, genomes: any, companionBase: string): Promise<string> {
	const q = req.query
	const src = String(q.cellAnnotations)
	const full = path.resolve(serverconfig.tpmasterdir, src)
	if (!src.toLowerCase().endsWith('.h5ad')) throw new Error('not a .h5ad')
	if (!isCompanionPath(q, src, full, companionBase)) throw new Error('path escapes the slide folder')
	if (q.slide) await checkRequestPath(req, genomes, src)
	return full
}

// Same path resolution the old wsimages.ts used, kept inside node.
function slidePath(genomes: any, q: any): string {
	// direct path (runpp ?SVS=...), relative to tpmasterdir, gated in serverconfig
	if (q.slide) {
		// dev/testing switch: arbitrary tpmasterdir-relative slide paths
		if (!serverconfig.features?.wsi?.allowDirectSlidePath)
			throw new Error('direct slide path disabled (set features.wsi.allowDirectSlidePath)')
		// a path from a request must also be in the path list
		if (illegalpath(q.slide, true, false)) throw new Error('illegal file path')
		const base = path.resolve(serverconfig.tpmasterdir) // the only allowed root
		const full = path.resolve(base, q.slide) // resolve, collapsing any ../
		// traversal guard: the resolved path must stay inside tpmasterdir
		if (full !== base && !full.startsWith(base + path.sep)) throw new Error('slide path escapes tpmasterdir')
		return full
	}
	const g = genomes[q.genome] // look up the genome object
	if (!g) throw new Error('Invalid genome name')
	const ds = g.datasets[q.dslabel] // then the dataset within it
	if (!ds) throw new Error('Invalid dataset name')
	const wsimage = q.wsimage // slide path relative to the sample folder
	if (!wsimage) throw new Error('No wsimage param provided')

	// w2 plot: wsimage is relative to the sample's subfolder in either root —
	// folder (spatial) or wsiFolder (plain), both laid out as
	// <sample>/<imageName>/<file>. imageType ('spatial'|'wsi', carried from the
	// image's type in the wsiBySample response) pins the lookup to that root, so
	// same-named paths in both roots can't select the wrong slide; without it
	// (older links) the first root holding the file wins
	if (ds.queries?.w2?.folder || ds.queries?.w2?.wsiFolder) {
		const w2 = ds.queries.w2 // the w2 config: roots + file suffixes
		const w2sample = q.sample_id ?? q.sampleId // sample folder name
		if (!w2sample) throw new Error('sample_id required with ds.queries.w2')
		// require the documented <imageName>/<slide file> shape: exactly two plain
		// segments. Otherwise wsimage='.' would resolve to the sample directory
		// itself, pass the existence check, and widen the companion-file scope
		// (dirname of the slide) to a whole image root
		const segs = path.normalize(String(wsimage)).split(path.sep) // e.g. ['image1','x.ome.tif']
		if (segs.length != 2 || segs.some(s => !s || s == '.' || s == '..'))
			throw new Error('wsimage must be <imageName>/<slide file>')
		// the file must be the kind of slide its root serves
		const isSpatialSlide = (f: string) => (w2.tiffFileSuffix ? f.endsWith(w2.tiffFileSuffix) : W2_SLIDE_EXT.test(f))
		const isWsiSlide = (f: string) => W2_SLIDE_EXT.test(f)
		// candidate roots to search, each paired with its slide-kind check;
		// imageType pins to one root, absent imageType searches both in order
		const roots: Array<[string | undefined, (f: string) => boolean]> =
			q.imageType == 'spatial'
				? [[w2.folder, isSpatialSlide]]
				: q.imageType == 'wsi'
				? [[w2.wsiFolder, isWsiSlide]]
				: [
						[w2.folder, isSpatialSlide],
						[w2.wsiFolder, isWsiSlide]
				  ]
		let full: string | undefined // last candidate path, for the error case
		for (const [root, isSlide] of roots) {
			if (!root || !isSlide(segs[1])) continue // root not configured / wrong slide kind
			const base = path.resolve(serverconfig.tpmasterdir, root) // absolute root dir
			// String(): numeric-looking sample names arrive as numbers from query parsing
			const p = path.resolve(base, String(w2sample), segs[0], segs[1]) // root/<sample>/<image>/<file>
			if (!p.startsWith(base + path.sep)) throw new Error('slide path escapes w2 folder') // traversal guard
			full = p // remember the candidate even if it does not exist
			if (existsSync(p) && statSync(p).isFile()) return p // must be a real regular file
		}
		if (!full) throw new Error('wsimage is not a slide file of the requested image type')
		return full // let downstream produce the not-found error for the last candidate
	}

	throw new Error('ds.queries.w2 not configured for this dataset')
}

// distinct cell_type answers cached per h5ad, valid while its mtime is
// unchanged — avoids re-spawning python on every meta request
const cellTypesCache = new Map<string, { mtime: number; types?: string[] }>()

// Generated boundary CSVs cached on disk like tiles: one file per
// (h5ad path+mtime, kind) under the TTL-swept 'wsitiles' cache subdir, so a
// regenerated h5ad starts fresh keys and the existing sweep evicts old ones.
// Cache-Control only helps each browser; this deduplicates the ~700k-row
// python extraction across clients. In-flight misses share one python run
// instead of each spawning their own.
function boundariesCachePath(h5ad: string, mtime: number, kind: string): string {
	const key = createHash('sha1').update(`${h5ad}:${mtime}`).digest('hex') // stable id per h5ad version
	return path.join(cachedir, 'wsitiles', `${key}_bnd_${kind}.csv`) // one file per polygon set
}
const boundariesInflight = new Map<string, Promise<void>>() // cacheFile -> pending generation (resolves once the cache file itself is ready to stream)

// the actions that write a temp file or a cache file, see the disableFileCache check in init()
export const fileWritingActions = new Set(['tile', 'overlaytile', 'boundaries', 'annotations'])

function init(opts) {
	return checkedPathRoute(opts.genomes, tpPathsOf, getHandler(opts))
}

function getHandler({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		try {
			// these actions have python write a temp file, which a tile or polygon set is then cached from; with
			// features.disableFileCache, the server writes no file, so they are rejected before python runs
			if (serverconfig.features?.disableFileCache && fileWritingActions.has(req.params.action)) {
				res.status(400).send({ status: 'error', error: 'This server does not support this request.' })
				return
			}
			const q = req.query // slide-addressing + per-action params
			const slide = slidePath(genomes, q) // resolve + validate the slide first, whatever the action

			// companion files (?file=, relative to tpmasterdir) must stay inside the
			// selected slide's own image folder in dataset mode — companions are
			// co-located with their slide by layout, and this stops a valid slide
			// query from reading arbitrary csv/h5 files of other datasets under
			// tpmasterdir. The gated direct-path mode keeps the tpmasterdir scope,
			// since its URL contract takes arbitrary tpmasterdir-relative paths.
			const companionBase = q.slide ? path.resolve(serverconfig.tpmasterdir) : path.dirname(slide)

			if (req.params.action == 'boundaries' || req.params.action == 'annotations') {
				// both read the image's consolidated spatial .h5ad (?file=, relative
				// to tpmasterdir). boundaries regenerates a polygon CSV (?kind=
				// cell | nucleus; safe as CSV — ids and numbers only); annotations
				// answers {cells:{cell_id:type}} as JSON, since cell types are free
				// text that CSV comma-splitting would corrupt
				const file = String(q.file || '') // tpmasterdir-relative h5ad path
				if (!file.toLowerCase().endsWith('.h5ad')) {
					// only consolidated h5ad stores may be queried by these actions
					res.status(400).send({ status: 'error', error: `${req.params.action} file must be a .h5ad` })
					return
				}
				const full = path.resolve(serverconfig.tpmasterdir, file) // absolute path of the request
				if (!isCompanionPath(q, file, full, companionBase)) {
					// outside the slide's image folder (or tpmasterdir in direct mode)
					res.status(400).send({ status: 'error', error: `${req.params.action} path escapes the slide folder` })
					return
				}
				if (req.params.action == 'annotations' && q.types !== undefined) {
					try {
						const mtime = (await stat(full)).mtimeMs
						let hit = cellTypesCache.get(full)
						if (!hit || hit.mtime !== mtime) {
							const types = JSON.parse(
								await run_python('wsi_tile.py', JSON.stringify({ action: 'h5ad_celltypes', h5ad: full }))
							).cellTypes
							hit = { mtime, types }
							cellTypesCache.set(full, hit)
						}
						res.status(200).json({ cellTypes: hit.types })
					} catch (e: any) {
						res.status(500).send({ status: 'error', error: e.message || String(e) })
					}
					return
				}
				// optional ?bbox=x0,y0,x1,y1 (um): the under-cellCountLimit viewport
				// fetch wsi.direct.ts makes once a zoomed-in view's own cell count is
				// small enough for vector rendering, instead of the whole sample.
				// Varies continuously with the view, so (unlike the whole-sample
				// request) it's never written to the on-disk cache below.
				let bbox: number[] | undefined
				if (q.bbox !== undefined) {
					bbox = String(q.bbox).split(',').map(Number)
					if (bbox.length != 4 || bbox.some(v => !Number.isFinite(v))) {
						res.status(400).send({ status: 'error', error: `${req.params.action} bbox must be x0,y0,x1,y1` })
						return
					}
				}
				try {
					if (req.params.action == 'annotations') {
						// python writes {cells:{id:type}} to a temp file and this streams
						// it, rather than collecting python's stdout as one string and
						// relaying it through res.json() (which JSON.stringifies it again
						// internally): a sample with enough annotated cells can approach
						// V8's ~512MiB max string length the same way /boundaries' CSV did
						// below (no real sample has hit it yet, but the fix is identical
						// and cheap). The temp file is this request's alone — unlike
						// /boundaries' cacheFile, nothing else will ever read it again, so
						// it's deleted once sent rather than kept
						const tmp = (
							await run_python('wsi_tile.py', JSON.stringify({ action: 'h5ad_annotations_file', h5ad: full, bbox }))
						).trim()
						try {
							res.set('Content-Type', 'application/json').set('Cache-Control', 'public, max-age=3600')
							await new Promise<void>((resolve, reject) => {
								res.sendFile(tmp, err => (err ? reject(err) : resolve()))
							})
						} catch (err: any) {
							if (!res.headersSent) {
								res
									.status(err?.code === 'ENOENT' ? 404 : 500)
									.send({ status: 'error', error: err.message || String(err) })
							}
						} finally {
							await unlink(tmp).catch(() => {}) // this response's only reader is done with it
						}
						return
					}
					const kind = q.kind == 'nucleus' ? 'nucleus' : 'cell' // which polygon set
					if (bbox) {
						// viewport-scoped: varies continuously with the view, so this
						// streams python's own temp file directly rather than going
						// through the whole-sample disk cache/in-flight dance below
						const tmp = (
							await run_python('wsi_tile.py', JSON.stringify({ action: 'h5ad_csv', h5ad: full, kind, bbox }))
						).trim()
						try {
							res.set('Content-Type', 'text/csv').set('Cache-Control', 'public, max-age=3600')
							await new Promise<void>((resolve, reject) => {
								res.sendFile(tmp, err => (err ? reject(err) : resolve()))
							})
						} catch (err: any) {
							if (!res.headersSent) {
								res
									.status(err?.code === 'ENOENT' ? 404 : 500)
									.send({ status: 'error', error: err.message || String(err) })
							}
						} finally {
							await unlink(tmp).catch(() => {})
						}
						return
					}
					// the polygon CSV is generated by python once per h5ad version and
					// served from the disk cache after; concurrent first requests
					// share the one python run via the in-flight map
					const cacheFile = boundariesCachePath(full, (await stat(full)).mtimeMs, kind)
					if (!(await exists(cacheFile))) {
						let pending = boundariesInflight.get(cacheFile) // another request already generating?
						if (!pending) {
							pending = (async () => {
								// python regenerates the CSV into a temp file (same
								// print-a-path contract as tile jobs)
								const tmp = (
									await run_python('wsi_tile.py', JSON.stringify({ action: 'h5ad_csv', h5ad: full, kind }))
								).trim()
								try {
									await mkdir(path.dirname(cacheFile), { recursive: true }) // ensure the cache dir exists
									// NOT best-effort: sendFile below streams cacheFile itself, with
									// no in-memory copy to fall back to if this didn't land
									await copyFile(tmp, cacheFile)
								} finally {
									await unlink(tmp).catch(() => {}) // python's temp file is no longer needed
								}
							})()
							boundariesInflight.set(cacheFile, pending) // let concurrent misses share it
							pending.finally(() => boundariesInflight.delete(cacheFile)).catch(() => {}) // settled = no longer in flight
						}
						await pending // propagates a generation failure to the catch below
					}
					// streamed from disk, never read into one JS string first: a large
					// sample's boundary CSV (hundreds of thousands of cells x ~25
					// vertices each) can exceed V8's ~512MB max string length, which
					// fs.readFile(cacheFile, 'utf8') hit as a hard "Invalid string
					// length" failure for every request once a sample got that big
					res.set('Content-Type', 'text/csv').set('Cache-Control', 'public, max-age=3600')
					res.sendFile(cacheFile, err => {
						if (err && !res.headersSent) {
							res.status((err as any)?.code === 'ENOENT' ? 404 : 500).send({
								status: 'error',
								error: err.message || String(err)
							})
						}
					})
				} catch (e: any) {
					// distinguish a missing file (404) from a read failure (500)
					res.status(e?.code === 'ENOENT' ? 404 : 500).send({
						status: 'error',
						error: e?.code === 'ENOENT' ? `${req.params.action} file not found` : e.message || String(e)
					})
				}
				return
			}

			if (req.params.action == 'genecounts' || req.params.action == 'genenames') {
				// both actions read the consolidated spatial .h5ad (?file= relative
				// to tpmasterdir). genecounts (+ ?gene=) answers per-cell counts of
				// one gene: {cells:{cell_id:count},max} or {error} when the gene is
				// absent; genenames answers {genes:[...]} — every gene in the file,
				// letting the client discover/validate genes instead of trusting config
				const file = String(q.file || '') // tpmasterdir-relative h5ad path
				if (!file.toLowerCase().endsWith('.h5ad')) {
					// only consolidated h5ad stores may be queried by these actions
					res.status(400).send({ status: 'error', error: 'gene expression file must be a .h5ad' })
					return
				}
				const full = path.resolve(serverconfig.tpmasterdir, file) // absolute path of the request
				if (!isCompanionPath(q, file, full, companionBase)) {
					// same slide-folder scoping as the boundaries action
					res.status(400).send({ status: 'error', error: 'gene expression path escapes the slide folder' })
					return
				}
				// hand the h5 (+ gene for genecounts) to python; its stdout is the JSON answer
				const job =
					req.params.action == 'genecounts'
						? { action: 'genecounts', h5: full, gene: String(q.gene || '') }
						: { action: 'genenames', h5: full }
				const out = await run_python('wsi_tile.py', JSON.stringify(job))
				res.status(200).json(JSON.parse(out)) // relay python's JSON verbatim
				return
			}

			if (req.params.action == 'nhood') {
				// neighborhood enrichment of a cell selection (the viewer's lasso):
				// POST {file, ids[], k?, perms?, seed?} — file is the consolidated
				// .h5ad (tpmasterdir-relative, slide-folder scoped like the other
				// companion reads), ids the selected cell ids (body-merged into q by
				// the json middleware; the list can run to ~1MB, hence POST). Answers
				// python's {types, count, zscore, cells, skipped, k, perms} or {error}
				const file = String(q.file || '')
				if (!file.toLowerCase().endsWith('.h5ad')) {
					res.status(400).send({ status: 'error', error: 'nhood file must be a .h5ad' })
					return
				}
				const full = path.resolve(serverconfig.tpmasterdir, file)
				if (!isCompanionPath(q, file, full, companionBase)) {
					res.status(400).send({ status: 'error', error: 'nhood path escapes the slide folder' })
					return
				}
				const ids = Array.isArray(q.ids) ? q.ids.map(String) : [] // the selection
				if (!ids.length) {
					res.status(400).send({ status: 'error', error: 'nhood needs a non-empty ids list' })
					return
				}
				// bounded so a request cannot pin python indefinitely
				const int = (v: any, d: number, lo: number, hi: number) =>
					Math.min(hi, Math.max(lo, Number.isInteger(Number(v)) ? Number(v) : d))
				const k = int(q.k, 6, 1, 30)
				const perms = int(q.perms, 1000, 10, 5000)
				// wsi_tile.py's nhood_enrichment does ids.length * k * perms edge tallies
				// per run (kNN graph x permutations); k and perms alone don't bound that
				// when ids is huge (the request body allows up to ~5MB of ids), so bound
				// the product directly instead of guessing a flat ids cap
				const MAX_NHOOD_WORK = 50_000_000
				if (ids.length * k * perms > MAX_NHOOD_WORK) {
					res.status(400).send({
						status: 'error',
						error: `selection too large for k=${k}, perms=${perms}: at most ${Math.floor(
							MAX_NHOOD_WORK / (k * perms)
						)} cells (draw a smaller lasso, or lower k/permutations)`
					})
					return
				}
				const job = {
					action: 'nhood',
					h5ad: full,
					ids,
					k,
					perms,
					seed: int(q.seed, 0, 0, 2 ** 31)
				}
				const out = await run_python('wsi_tile.py', JSON.stringify(job))
				res.status(200).json(JSON.parse(out)) // relay python's JSON verbatim
				return
			}

			if (req.params.action == 'similar') {
				// find windows of THIS slide's h5ad that resemble a region of ANOTHER
				// slide: the request addresses the TARGET slide/sample the normal way
				// (genome/dslabel/sample_id/wsimage or ?slide=) and ?file= is the
				// target's own consolidated .h5ad, scoped exactly like nhood/annotations —
				// only the query's SIGNATURE travels in the body (types/typeCounts/count
				// from an earlier /nhood run on the source slide, +optional zscore), never
				// a path to the source's own h5ad, so this route only ever reads one file
				const file = String(q.file || '')
				if (!file.toLowerCase().endsWith('.h5ad')) {
					res.status(400).send({ status: 'error', error: 'similar file must be a .h5ad' })
					return
				}
				const full = path.resolve(serverconfig.tpmasterdir, file)
				if (!isCompanionPath(q, file, full, companionBase)) {
					res.status(400).send({ status: 'error', error: 'similar path escapes the slide folder' })
					return
				}
				const types = Array.isArray(q.types) ? q.types.map(String) : []
				const typeCounts = Array.isArray(q.typeCounts) ? q.typeCounts.map(Number) : []
				const count = Array.isArray(q.count) ? q.count : []
				const C = types.length
				// must match wsi_tile.py's MAX_CELL_TYPES: _permute_zscore allocates
				// perms*C*C floats (a C x C matrix per permutation), which the
				// ids*k*perms work budgets below don't account for at all -- an
				// unbounded C here (typeCounts/count are just JSON the caller
				// supplies, not cross-checked against a real h5ad) lets a tiny,
				// cheap-looking request allocate gigabytes on the python worker
				const MAX_TYPES = 64
				const typesAreCanonical = types.every((t: string, i: number) => t.length > 0 && (i == 0 || types[i - 1] < t))
				const shapeOk =
					C >= 2 &&
					C <= MAX_TYPES &&
					typesAreCanonical &&
					typeCounts.length == C &&
					typeCounts.every((v: number) => Number.isFinite(v)) &&
					count.length == C &&
					count.every((row: any) => Array.isArray(row) && row.length == C && row.every(Number.isFinite))
				if (!shapeOk) {
					res.status(400).send({
						status: 'error',
						error: `similar needs sorted unique types/typeCounts/count from a prior nhood result (2-${MAX_TYPES} types, matching shapes)`
					})
					return
				}
				let zscore: any = undefined
				if (q.zscore !== undefined) {
					// a C x C matrix (one row/col per query type); each entry is either
					// null (nhood_enrichment's own "zero-variance pair" marker, see
					// wsi_tile.py's _permute_zscore) or a finite number -- NaN/Infinity
					// would otherwise sneak into the distance math downstream
					// (similar_regions' rigorous-confirmation stage) and corrupt its
					// ranking without ever raising
					const zOk =
						Array.isArray(q.zscore) &&
						q.zscore.length == C &&
						q.zscore.every(
							(row: any) =>
								Array.isArray(row) &&
								row.length == C &&
								row.every((v: any) => v === null || (typeof v == 'number' && Number.isFinite(v))) // guards each matrix entry individually
						)
					if (!zOk) {
						res.status(400).send({ status: 'error', error: 'similar zscore must be a C x C matrix matching types' })
						return
					}
					zscore = q.zscore
				}
				let requiredTypes: string[] = []
				if (q.requiredTypes !== undefined) {
					requiredTypes = Array.isArray(q.requiredTypes) ? q.requiredTypes.map(String) : []
					if (requiredTypes.some((t: string) => !types.includes(t))) {
						res.status(400).send({ status: 'error', error: 'similar requiredTypes must be a subset of types' })
						return
					}
				}
				// the reference selection's own cell ids, when searching the SAME
				// sample the selection came from — lets a same-sample search skip
				// windows that are mostly just the reference region again, rather
				// than trivially "matching" itself. Meaningless (and never sent by
				// the client) across samples, since ids are only unique per h5ad
				const excludeIds = Array.isArray(q.excludeIds) ? q.excludeIds.map(String) : []
				// per-type emphasis in the cheap-score comparison (soft: a high weight
				// counts for more when the type IS present, unlike requiredTypes it
				// never guarantees presence). One entry per type, default all 1 (no
				// effect); negative or mismatched-length is rejected rather than
				// silently ignored, since a caller bug here would silently skew every
				// score without any error signal otherwise
				let typeWeights: number[] | undefined
				if (q.typeWeights !== undefined) {
					const w = Array.isArray(q.typeWeights) ? q.typeWeights.map(Number) : null
					if (!w || w.length != C || w.some((v: number) => !Number.isFinite(v) || v < 0) || w.every(v => v === 0)) {
						res.status(400).send({
							status: 'error',
							error: `similar typeWeights must have ${C} non-negative numbers, one per type, with at least one positive weight`
						})
						return
					}
					typeWeights = w
				}
				const int = (v: any, d: number, lo: number, hi: number) =>
					Math.min(hi, Math.max(lo, Number.isInteger(Number(v)) ? Number(v) : d))
				const num = (v: any, d: number, lo: number, hi: number) =>
					Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : d))
				const job = {
					action: 'similar',
					h5ad: full,
					types,
					typeCounts,
					count,
					zscore,
					k: int(q.k, 6, 1, 30),
					perms: int(q.perms, 1000, 10, 5000),
					seed: int(q.seed, 0, 0, 2 ** 31),
					window: num(q.window, 200, 10, 2000),
					stride: num(q.stride, 100, 5, 2000),
					topK: int(q.topK, 10, 1, 50),
					// how far a candidate's cell count may differ from the query's own
					// (fraction, default 0.1 = +-10%) before it's dropped, regardless of
					// how well its composition matches — a bound of 5 (+-500%) still
					// keeps a caller from disabling the check with an absurd value
					sizeTolerance: num(q.sizeTolerance, 0.1, 0, 5),
					// types a candidate must contain at least one cell of, not merely be
					// weighted toward in the composition score; default none required
					requiredTypes,
					excludeIds,
					typeWeights
				}
				const out = await run_python('wsi_tile.py', JSON.stringify(job))
				res.status(200).json(JSON.parse(out)) // relay python's JSON verbatim (windows[], or {error})
				return
			}

			if (req.params.action == 'cellcount') {
				// cheap cell count for wsi.direct.ts's raster-vs-vector decision: how
				// many of the sample's cells fall in the current view. ?file= the
				// consolidated h5ad (scoped like boundaries/annotations), optional
				// ?bbox=x0,y0,x1,y1 (um) to count only the current viewport instead
				// of the whole sample
				const file = String(q.file || '')
				if (!file.toLowerCase().endsWith('.h5ad')) {
					res.status(400).send({ status: 'error', error: 'cellcount file must be a .h5ad' })
					return
				}
				const full = path.resolve(serverconfig.tpmasterdir, file)
				if (!isCompanionPath(q, file, full, companionBase)) {
					res.status(400).send({ status: 'error', error: 'cellcount path escapes the slide folder' })
					return
				}
				let bbox: number[] | undefined
				if (q.bbox !== undefined) {
					bbox = String(q.bbox).split(',').map(Number)
					if (bbox.length != 4 || bbox.some(v => !Number.isFinite(v))) {
						res.status(400).send({ status: 'error', error: 'cellcount bbox must be x0,y0,x1,y1' })
						return
					}
				}
				const out = await run_python('wsi_tile.py', JSON.stringify({ action: 'h5ad_cell_count', h5ad: full, bbox }))
				res.status(200).json(JSON.parse(out))
				return
			}

			if (req.params.action == 'overlaytile') {
				// server-rendered cell fill raster for ONE Zoomify tile: shown instead
				// of fetching per-cell vector data once the CURRENT view's own cell
				// count exceeds wsi.direct.ts's cellCountLimit, since boundaries/
				// annotations/gene counts otherwise cost roughly the sample's TOTAL
				// cell count regardless of how few are visible at that zoom. Path/
				// query: z/x/y (Zoomify tile address, same as /tile), ?file= the
				// consolidated h5ad (scoped like boundaries/annotations), ?slide_w=&
				// slide_h=&mpp_x=&mpp_y= from the client's own already-fetched /meta
				// response (this action never opens the slide file itself). Exactly
				// one fill mode, mirroring wsi.direct.ts's own vector fills:
				// - ?colors= JSON {type:'r, g, b'} — cell-type fills, the SAME
				//   palette the client's vector-mode legend assigned.
				// - ?genes= JSON [gene,...] + ?rgb=&?max_count= — a gene-expression
				//   fill (one gene, or several summed into one 'gene group' overlay);
				//   max_count is the whole-sample max from /genecounts, so shading
				//   stays comparable across tiles.
				const zi = Number.parseInt(req.params.z, 10)
				const xi = Number.parseInt(req.params.x, 10)
				const yi = Number.parseInt(req.params.y, 10)
				if (![zi, xi, yi].every(n => Number.isFinite(n) && n >= 0)) {
					res.status(400).send({ status: 'error', error: 'invalid tile coordinates' })
					return
				}
				const file = String(q.file || '')
				if (!file.toLowerCase().endsWith('.h5ad')) {
					res.status(400).send({ status: 'error', error: 'overlaytile file must be a .h5ad' })
					return
				}
				const full = path.resolve(serverconfig.tpmasterdir, file)
				if (!isCompanionPath(q, file, full, companionBase)) {
					res.status(400).send({ status: 'error', error: 'overlaytile path escapes the slide folder' })
					return
				}
				const slide_w = Number(q.slide_w)
				const slide_h = Number(q.slide_h)
				const mpp_x = Number(q.mpp_x)
				const mpp_y = Number(q.mpp_y)
				if (![slide_w, slide_h, mpp_x, mpp_y].every(Number.isFinite)) {
					res.status(400).send({ status: 'error', error: 'overlaytile needs slide_w/slide_h/mpp_x/mpp_y' })
					return
				}
				// a {"type":"r, g, b"} or ["gene",...] query value is already parsed
				// into an object/array by app.middlewares.js's urlJsonDecode (it
				// auto-JSON-decodes any query value wrapped in {}/[]/"") by the time
				// it reaches req.query here — only a plain string (not auto-decoded,
				// e.g. a default) still needs JSON.parse
				let type_colors: Record<string, string> | undefined
				let genes: string[] | undefined
				try {
					if (q.genes !== undefined) {
						genes = typeof q.genes == 'string' ? parseJsonParam(q.genes, 'genes') : q.genes
						if (!Array.isArray(genes) || !genes.length || !genes.every(g => typeof g == 'string' && g)) {
							throw new Error('genes must be a non-empty array of gene names')
						}
					} else if (q.colors !== undefined) {
						type_colors = typeof q.colors == 'string' ? parseJsonParam(q.colors, 'colors') : q.colors
					} else {
						type_colors = {} // neither given: an empty-fill tile, same as today's default
					}
				} catch (e: any) {
					res.status(400).send({ status: 'error', error: `overlaytile colors/genes: ${e.message || e}` })
					return
				}
				let rgb: string | undefined
				let max_count: number | undefined
				if (genes) {
					rgb = String(q.rgb || '')
					max_count = Number(q.max_count)
					if (!rgb || !Number.isFinite(max_count)) {
						res.status(400).send({ status: 'error', error: 'overlaytile genes needs rgb and max_count' })
						return
					}
				}
				// cached like /tile: one PNG per (h5ad version, tile address, fill
				// mode) under the TTL-swept cache dir. The fill mode's own inputs are
				// part of the key too — the same tile must re-render if the legend
				// palette or the chosen gene(s)/color/max ever change
				const key = createHash('sha1')
					.update(
						`${full}:${
							(await stat(full)).mtimeMs
						}:${slide_w}:${slide_h}:${mpp_x}:${mpp_y}:${zi}:${xi}:${yi}:${JSON.stringify(type_colors)}:${JSON.stringify(
							genes
						)}:${rgb}:${max_count}`
					)
					.digest('hex')
				const cacheFile = path.join(cachedir, 'wsitiles', `${key}_overlay.png`)
				let png: Buffer
				if (await exists(cacheFile)) {
					png = await readFile(cacheFile)
				} else {
					const tmp = (
						await run_python(
							'wsi_tile.py',
							JSON.stringify({
								action: 'overlay_tile',
								h5ad: full,
								slide_w,
								slide_h,
								z: zi,
								x: xi,
								y: yi,
								mpp_x,
								mpp_y,
								type_colors,
								genes,
								rgb,
								max_count
							})
						)
					).trim()
					await mkdir(path.dirname(cacheFile), { recursive: true })
					await copyFile(tmp, cacheFile).catch(() => {}) // best-effort; races are harmless
					png = await readFile(tmp)
					await unlink(tmp).catch(() => {})
				}
				res.status(200).set('Content-Type', 'image/png').set('Cache-Control', 'public, max-age=3600').send(png)
				return
			}

			if (req.params.action == 'meta') {
				// slide geometry (dimensions/mpp/levels/planes) straight from python
				const out = JSON.parse(await run_python('wsi_tile.py', JSON.stringify({ action: 'meta', slide })))
				// version: the client puts it in tile URLs, so a regenerated slide
				// also busts the browser's immutable tile cache
				out.version = (await stat(slide)).mtimeMs
				// ?cellAnnotations=<h5ad>: also report the distinct cell_type values
				// of that consolidated store (same scoping as the boundaries action),
				// so the client can build a type picker up front. Unreadable file /
				// no types = no cellTypes field, meta still works.
				if (q.cellAnnotations) {
					try {
						const full = await cellAnnotationsFile(req, genomes, companionBase) // the consolidated h5ad
						// scan the file only when its mtime changed; else answer from cache
						const mtime = (await stat(full)).mtimeMs
						// the client puts this in boundaries/annotations URLs (they're
						// cached by the browser for an hour, unlike tiles which key their
						// own cache on the SLIDE's mtime) so a regenerated h5ad — the
						// slide file itself untouched — also busts that cache
						out.spatialVersion = mtime
						let hit = cellTypesCache.get(full)
						if (!hit || hit.mtime !== mtime) {
							// python reads the distinct types out of the h5ad
							const types = JSON.parse(
								await run_python('wsi_tile.py', JSON.stringify({ action: 'h5ad_celltypes', h5ad: full }))
							).cellTypes
							hit = { mtime, types }
							cellTypesCache.set(full, hit) // one entry per annotations source
						}
						if (hit.types) out.cellTypes = hit.types
					} catch (e: any) {
						console.warn(`meta cellTypes: ${e.message || e}`) // non-fatal, geometry is the answer
					}
				}
				res.status(200).json(out)
				return
			}

			if (req.params.action == 'tile') {
				// Zoomify tile address from the URL path segments
				const zi = Number.parseInt(req.params.z, 10)
				const xi = Number.parseInt(req.params.x, 10)
				const yi = Number.parseInt(req.params.y, 10)
				if (![zi, xi, yi].every(n => Number.isFinite(n) && n >= 0)) {
					// non-numeric or negative coordinates never map to a tile
					res.status(400).send({ status: 'error', error: 'invalid tile coordinates' })
					return
				}

				// z-plane of a 3D OME-TIFF stack; omitted = python's default (middle plane)
				const plane = Number.isInteger(Number(q.plane)) && Number(q.plane) >= 0 ? Number(q.plane) : undefined

				// Each (slide,plane,z,x,y) tile is generated by python once, then cached on
				// disk and served from there — panning/zoom-back never re-spawns python,
				// and the browser caches it too (immutable). This is what keeps a
				// zoom-in from flooding the server with slow per-tile spawns.
				const cacheFile = tileCachePath(
					slide,
					(await stat(slide)).mtimeMs, // current slide version keys the cache
					plane === undefined ? '' : String(plane),
					String(zi),
					String(xi),
					String(yi)
				)
				let jpg: Buffer // the tile bytes to send
				if (await exists(cacheFile)) {
					jpg = await readFile(cacheFile) // cache hit: no python involved
				} else {
					// cache miss: python renders the tile and prints its temp jpg path
					const tmp = (
						await run_python('wsi_tile.py', JSON.stringify({ action: 'tile', slide, z: zi, x: xi, y: yi, plane }))
					).trim()
					await mkdir(path.dirname(cacheFile), { recursive: true }) // ensure the cache dir exists
					await copyFile(tmp, cacheFile).catch(() => {}) // best-effort; races are harmless
					jpg = await readFile(tmp) // serve from the temp file this time
					await unlink(tmp).catch(() => {}) // python's temp file is no longer needed
				}
				res
					.status(200)
					.set('Content-Type', 'image/jpeg')
					// immutable: the URL carries v=<mtime>, so the bytes never change for a URL
					.set('Cache-Control', 'public, max-age=31536000, immutable')
					.send(jpg)
				return
			}

			res.status(404).send('unknown action') // no matching :action
		} catch (e: any) {
			console.warn(e) // keep the server log informative
			res.status(500).send({ status: 'error', error: e.message || e }) // one error shape for the client
		}
	}
}
