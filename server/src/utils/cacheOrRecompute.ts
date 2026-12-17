import fs from 'fs'
import path from 'path'
import serverconfig, { generateHash } from '#src/serverconfig.js'
import { mayLog } from '#src/helpers.ts'
import { fileSize, formatElapsedTime } from '#shared'
import type { CacheOrRecomputeOpts, CacheOrRecomputeResult } from '#src/utils/types.ts'
import { cacheRegistry, type CacheSubdir } from '#src/CacheManager.ts'

// in serverconfig.js, which also uses the key; re-exported here for the existing importers
export { generateHash }

// a module-local copy, since serverconfig.cachedir is deleted before the server starts listening
const cachedir: string = serverconfig.cachedir
// every result is computed again, and is not written, see isCacheSubdirDisabled() in CacheManager.ts
const disableFileCache = !!serverconfig.features?.disableFileCache

const HASH_RE = /^[0-9a-f]{32}$/

/** Build the canonical cache file path. Validates the cacheId shape so a
 * corrupted hash cannot inject path separators. */
export function cacheFilePath(subdir: CacheSubdir, cacheId: string): string {
	if (!HASH_RE.test(cacheId)) throw new Error('invalid cacheId')
	return path.join(cachedir, subdir, `${cacheId}.json`)
}

/** Write a result JSON to the given path. Internal — callers never invoke
 * this directly; `cacheOrRecompute` persists the value returned by
 * `computeFresh` automatically. */
async function writeJsonCache(filePath: string, result: unknown): Promise<void> {
	const t0 = Date.now()
	const body = JSON.stringify(result)
	await fs.promises.writeFile(filePath, body)
	// Buffer.byteLength gives the actual UTF-8 byte count that hits disk;
	// `body.length` would report UTF-16 code units, which under-counts
	// any multi-byte character.
	mayLog(
		`cacheOrRecompute write ${shortLabel(filePath)} (${fileSize(
			Buffer.byteLength(body, 'utf8')
		)}) in ${formatElapsedTime(Date.now() - t0)}`
	)
}

/** Last two path segments, e.g. "de/abc123…json". Keeps timing log lines
 * readable without leaking the full absolute cachedir path. */
function shortLabel(filePath: string): string {
	return filePath.split(path.sep).slice(-2).join('/')
}

/** In-flight work keyed by `${subdir}:${cacheId}`. Deduplicates
 * concurrent callers with identical inputs so only one read+parse (or one
 * compute) actually happens per unique key, even if N callers arrive
 * simultaneously. The synchronous get/set pair below relies on JS
 * single-threaded event-loop atomicity — two concurrent callers cannot both
 * miss the map and both start work.
 *
 * Subsequent attached callers resolve to the same result. Entry is cleared
 * once the promise settles so later, genuinely new requests start fresh. */
const pending = new Map<string, Promise<CacheOrRecomputeResult<any>>>()

/** Count of in-flight DISTINCT cacheIds per subdir. A X1st same-key
 * caller attaches to the existing `pending` entry and does NOT increment
 * this count, so the cap protects against thundering herds of distinct
 * computes without penalizing innocent dedup. */
const pendingCount = new Map<CacheSubdir, number>()

function makeBusyError(): Error {
	const err: any = new Error('Cache compute pool is full. Please try again shortly.')
	err.status = 429
	err.statusCode = 429
	err.code = 'CACHE_BUSY'
	return err
}

/** Generic cache-or-recompute: hash the inputs, look for a JSON file under
 * the canonical path, return its parsed contents on hit, otherwise call
 * `computeFresh` to produce the value and persist it to disk transparently
 * before returning. Callers only need to return the result. */
export async function cacheOrRecompute<TArgs, TResult>(
	opts: CacheOrRecomputeOpts<TArgs, TResult>
): Promise<CacheOrRecomputeResult<TResult>> {
	const { computeArgument, cacheSubdir, computeFresh, cacheScope } = opts
	const cacheId = generateHash(computeArgument, cacheScope)
	const file = cacheFilePath(cacheSubdir, cacheId)
	const dedupKey = `${cacheSubdir}:${cacheId}`

	const inFlight = pending.get(dedupKey)
	if (inFlight) return inFlight as Promise<CacheOrRecomputeResult<TResult>>

	/** `maxAge`, `skipMs`, `maxSize` for each subdir are already
	 deployer-overrideable via `serverconfig.features.cacheMonitor.subdirs`
	 — that override flows through CacheManager's constructor merge. But
	 `maxPending` is read straight from the static cacheRegistry import, and
	 CacheManager rejects it as an override. Close this gap when a workload
	 with a different concurrency profile (e.g. GDC BAM slice or MAF) is
	 routed through cacheOrRecompute: allow `maxPending` as an override in
	 CacheManager, merge `serverconfig.features?.cacheMonitor?.subdirs?.[subdir]?.maxPending`
	 into a module-local map at boot, and read from that here instead. */
	const entry = Object.hasOwn(cacheRegistry, cacheSubdir) ? cacheRegistry[cacheSubdir] : undefined
	if (entry?.type != 'compute') {
		throw new Error(
			`Unknown cacheSubdir '${cacheSubdir}'. Add it to cacheRegistry in CacheManager.ts with type 'compute'.`
		)
	}
	const cap = entry.maxPending

	/* Only a compute takes a slot of the pool: a cache hit is a file read, and counting it would refuse a
	request for a result already on disk whenever the pool is busy with other computes. The slot is taken
	after the read, synchronously with the check, so the count cannot overshoot the cap. */
	const work = (async (): Promise<CacheOrRecomputeResult<TResult>> => {
		const cached = disableFileCache ? null : await tryReadJson<TResult>(file)
		if (cached !== null) return { result: cached, cacheId, cacheFilePath: file }
		const inUse = pendingCount.get(cacheSubdir) ?? 0
		if (inUse >= cap) throw makeBusyError()
		pendingCount.set(cacheSubdir, inUse + 1)
		try {
			const fresh = await computeFresh({ cacheId })
			if (!disableFileCache && opts.shouldPersist?.(fresh) !== false) await writeJsonCache(file, fresh)
			return { result: fresh, cacheId, cacheFilePath: file }
		} finally {
			pendingCount.set(cacheSubdir, (pendingCount.get(cacheSubdir) ?? 1) - 1)
		}
	})()
	pending.set(dedupKey, work)
	return work.finally(() => {
		pending.delete(dedupKey)
	}) as Promise<CacheOrRecomputeResult<TResult>>
}

/** The cached result of these inputs, or null when there is none: it never computes. For a look at whether a result
 * is known already, such as for numbers shown before a run, from the same key inputs as cacheOrRecompute() takes. */
export async function readCached<TArgs, TResult>(
	opts: Pick<CacheOrRecomputeOpts<TArgs, TResult>, 'computeArgument' | 'cacheSubdir' | 'cacheScope'>
): Promise<TResult | null> {
	if (disableFileCache) return null
	return await tryReadJson<TResult>(
		cacheFilePath(opts.cacheSubdir, generateHash(opts.computeArgument, opts.cacheScope))
	)
}

/** Returns null on ENOENT (cache miss) or JSON parse failure (corruption or
 * partial write). */
async function tryReadJson<T>(filePath: string): Promise<T | null> {
	const t0 = Date.now()
	let text: string
	try {
		text = await fs.promises.readFile(filePath, 'utf8')
	} catch (e: any) {
		if (e && e.code === 'ENOENT') return null
		throw e
	}
	try {
		const parsed = JSON.parse(text) as T
		// Buffer.byteLength gives the actual UTF-8 byte count read from
		// disk; `text.length` would report UTF-16 code units, which
		// under-counts any multi-byte character.
		mayLog(
			`cacheOrRecompute read ${shortLabel(filePath)} (${fileSize(
				Buffer.byteLength(text, 'utf8')
			)}) in ${formatElapsedTime(Date.now() - t0)}`
		)
		return parsed
	} catch (e: any) {
		if (e instanceof SyntaxError) return null
		throw e
	}
}
