import fs from 'fs'
import path from 'path'

const minute = 1000 * 60
const hour = minute * 60 // 1 hour in milliseconds
const halfDay = hour * 12 // 12 hours in milliseconds
const day = halfDay * 2 // 24 hours in milliseconds

// eviction options of a cache subdir, which a deployer may override with serverconfig.features.cacheMonitor.subdirs[name]
type EvictionOpts = {
	maxAge?: number // file expiration in milliseconds
	maxSize?: number // total cache subdir size of all files, in bytes
	skipMs?: number // milliseconds to wait before rerunning cache subdir checks, cause some check iterations to be skipped
	moveTo?: string // move expired files to this abs path or cache subdir instead of deleting right away
	fileExtensions?: Set<string | RegExp> // only check files with these extensions
}
const evictionKeys = ['maxAge', 'maxSize', 'skipMs', 'moveTo', 'fileExtensions'] as const

/* .type of a cacheRegistry entry
- compute: JSON results written by utils/cacheOrRecompute.ts; must have maxPending, the cap on concurrent
  computes of distinct cacheIds (a cache hit is not counted), which is the only field cacheOrRecompute reads
- file: files written by their own route; must have fileExtensions, so that only the cached files are evicted
- session: saved user data written by the massSession route
- url: index files of remote tracks, cached by cache_index in utils.js under <url protocol>/<url body>/; the entry name
  is the url protocol, and only the protocols of these entries are accepted by cache_index
*/
type CacheRegistryItem =
	| ({ type: 'compute'; maxPending: number } & EvictionOpts)
	| ({ type: 'file'; fileExtensions: Set<string | RegExp> } & EvictionOpts)
	| ({ type: 'session' } & EvictionOpts)
	| ({ type: 'url'; fileExtensions: Set<string | RegExp> } & EvictionOpts)

// eviction defaults of each type, used for the options that a registry entry does not set
const typeDefaults: { [T in CacheRegistryItem['type']]: EvictionOpts } = {
	compute: { maxAge: day * 60, skipMs: halfDay },
	file: {},
	session: { maxAge: day * 30, skipMs: halfDay },
	// cache_index sets the mtime of an index on each use, so maxAge is the time since last use;
	// an evicted index is downloaded again by the next request of its track
	url: { maxAge: day * 30, skipMs: halfDay }
}

/* index files that cache_index downloads;
.tmp is a partial download that was left by an interrupted server, which is not used again */
const urlIndexExtensions = new Set(['.tbi', '.csi', '.bai', '.crai', '.tmp'])

/* the extension of a cached file name; cache_index names an index by the last segment of its url, which
may keep a query string or fragment, such as track.tbi?token=x, so that part is not in the extension */
function cacheFileExtension(name: string): string {
	return path.extname(name.replace(/[?#].*$/, ''))
}

/** All subdirs of serverconfig.cachedir. This is the only place to declare a cache subdir: CacheManager
 * creates every entry at server launch, even when the feature that uses it is disabled, and evicts its files,
 * including those in nested dirs; an entry under cachedir that is not declared here is never evicted.
 * To add a new cacheOrRecompute analysis, append an entry with type 'compute'; no other file needs to be edited. */
export const cacheRegistry = {
	de: { type: 'compute', maxPending: 5 },
	dm: { type: 'compute', maxPending: 5 },
	// differential cell-cell communication; each job is a python run over the rows of one matrix file
	diffLR: { type: 'compute', maxPending: 5 },
	// differential splicing; each job is a leafcutter run over every cluster in the h5
	ds: { type: 'compute', maxPending: 2 },
	/* DMR scans. Lower than the analyses above because each pending job is one rust process over the whole
	genome, a compute thread and a reader thread by default (DMRCATE_THREADS) and ~1-2 GB (DMRCATE_MEMORY), with the Node work around
	it; 2 pending leaves the rest of a 4-core deployment to every other request. Identical requests still share one compute through the
	in-flight dedup in cacheOrRecompute, so several users running the SAME scan cost one. */
	dmr: { type: 'compute', maxPending: 2 },
	/* per-gene gene-body methylation deltas for a contrast: `serverconfig.dmrBatchConcurrency` rust
	invocations (default 2) per job, one matrix file each */
	geneBodyMeth: { type: 'compute', maxPending: 2 },
	gsea: { type: 'compute', maxPending: 5 },
	grin2: { type: 'compute', maxPending: 5 },
	topve: { type: 'compute', maxPending: 5 },
	/* per-case gene counts downloaded from GDC. unlike the analysis subdirs above, these are many
	small fetches rather than a few heavy computes: one entry per STAR-Counts file, written from
	inside a mapConcurrent fan-out. the real throttle is mapConcurrent, not this pool, so size this
	above the download concurrency (gdcDEconcurrency, default 60) times the simultaneous DE runs to
	tolerate: one run holds up to `concurrency` distinct cacheIds at once, so at 200 the third
	overlapping run is the first that can hit the cap. exceeding it throws 429, which the caller
	surfaces rather than treating as a failed download -- and buildGdcCountsFile fails the whole run
	on it, so a cap set below real concurrency would kill a legitimate second user's analysis rather
	than queue it. raise this in step with gdcDEconcurrency. */
	gdcCounts: { type: 'compute', maxPending: 200 },
	/* the sample ids that the filter of a sample group selects, see resolveGroups() in utils/sampleGroups.ts.
	one small entry per group filter, read by every request that carries such a group, so this is many quick
	lookups rather than a few heavy computes. a cache hit takes no slot of maxPending, only a lookup that
	resolves the filter does. a list is cheap to recompute, and a short maxAge bounds how long one outlives a
	change of the data it was resolved from; a cache read does not update the file mtime. */
	samplelst: { type: 'compute', maxPending: 200, maxAge: day },
	// saved sessions; a deployer may set maxAge: 0 to disable the /massSession and /sessionIds routes
	massSession: { type: 'session' },
	massSessionTrash: { type: 'session', maxAge: day * 60 },
	/* sessions saved by a signed-in user under <embedder>/<email>/<route>/<dslabel>/, see getSessionPath() in
	routes/massSession.ts. Saving a session again rewrites its file, but a read does not update the file mtime, so
	maxAge is the time since the last save. The /massSession and /sessionIds routes are only disabled by the
	massSession entry, so a zero maxAge or maxSize here would delete every saved session instead. */
	sessionsByCred: { type: 'session', maxAge: day * 30 },
	// WSI tiles rendered on demand from .svs by wsitiles route, as .jpg tiles, .png overlay tiles
	// and .csv boundary polygons, each regenerated on a cache miss; evicted by mtime like any other subdir.
	wsitiles: { type: 'file', fileExtensions: new Set(['.jpg', '.png', '.csv']), maxAge: day * 30, skipMs: halfDay },
	// Cached bedj track files served by tkbedj when req.query.isCache=true (see bedj.js).
	// Flat plain text, tabix or bigbed files plus index, evicted by mtime like any other subdir.
	bedj: {
		type: 'file',
		fileExtensions: new Set(['.txt', '.gz', '.tbi', '.csi', '.bb']),
		maxAge: day * 30,
		skipMs: halfDay
	},
	// GDC bam slices and their index files, written by get_gdc_bam() in bam.js
	bam: { type: 'file', fileExtensions: new Set(['.bam', '.bai']) },
	/* external API responses written by cachedFetch.js, only when serverconfig.features.extApiCache is set.
	Flat files named by a sha1 hash without an extension, hence the '' extension. The cache is meant to
	persist across server restarts, so the maxAge is long; a cache read does not update the file mtime. */
	extApiResponse: { type: 'file', fileExtensions: new Set(['']), maxAge: day * 365, skipMs: halfDay },
	/* snp-by-sample genotype files written by termdb.snp.js, read back by the tw.q.cacheid of a snplst or snplocus term.
	Flat files without an extension. A restored session revalidates the snps and writes a new file, so only a session
	that stays open past maxAge would reference an evicted file; a cache read does not update the file mtime. */
	snpgt: { type: 'file', fileExtensions: new Set(['']), maxAge: day * 30, skipMs: halfDay },
	/* embeddings of a dataset's chat dictionary, built by warmUpChatEmbeddings()/loadOrBuildEmbeddings()
	in semanticSearch.ts. Persisted across server restarts so a restart doesn't have to re-embed the
	whole dictionary and re-hit the embedding provider's rate limit. One flat binary file per dataset,
	named by a hash of its dictionary content and embedding model, no extension; a cache read does not update the file mtime. */
	chatEmbeddings: { type: 'file', fileExtensions: new Set(['']), maxAge: day * 30, skipMs: halfDay },
	// remote track indexes by url protocol, see cache_index in utils.js
	http: { type: 'url', fileExtensions: urlIndexExtensions },
	https: { type: 'url', fileExtensions: urlIndexExtensions },
	ftp: { type: 'url', fileExtensions: urlIndexExtensions }
} as const satisfies Record<string, CacheRegistryItem>

/** the url protocols that cache_index in utils.js may cache, one cache subdir per protocol */
export const cacheUrlProtocols: ReadonlySet<string> = new Set(
	Object.entries(cacheRegistry)
		.filter(([, item]) => item.type == 'url')
		.map(([name]) => name)
)

type CacheRegistry = typeof cacheRegistry

/** true when nothing may be written to the cache subdir, so that the feature that writes to it is not available:
 * - serverconfig.features.disableFileCache, which disables every subdir, see server/README.md
 * - a zero maxAge or maxSize override in serverconfig.features.cacheMonitor.subdirs, which would evict every file;
 *   only the features that check this function are then disabled, such as the massSession and bam subdirs */
export function isCacheSubdirDisabled(features: any, subdir: keyof CacheRegistry): boolean {
	if (features?.disableFileCache) return true
	const o = features?.cacheMonitor?.subdirs?.[subdir]
	return o?.maxAge === 0 || o?.maxSize === 0
}

/** the subdirs that cacheOrRecompute may write to */
export type CacheSubdir = {
	[K in keyof CacheRegistry]: CacheRegistry[K]['type'] extends 'compute' ? K : never
}[keyof CacheRegistry]

// configuration for each cache subdir
type SubdirOpts = {
	maxAge: number
	maxSize: number
	/**
	 * number of milliseconds to skip checking files in the subdir after the initial check
	 * - if zero, run on every interval of the cache monitor
	 * - if >1, do not check files again in the subdir until the skipped time is reached/exceeded
	 */
	skipMs: number // how many milliseconds to skip after the last check
	fileExtensions?: Set<string | RegExp>
	absPath?: string // absolute path to cache dir
	moveTo?: string // move expired files to this abs path or cache subdir instead of deleting right away
}

// computed configuration for each cache subdir
type ComputedSubdirOpts = {
	absPath: string // joins absolute cachedir path with subdir name
	movePath?: string // joins absolute cachedir path with moveTo name
	skipUntil: number // unix time in milliseconds when cache check should resume, will skip check iterations before then
}

type FullSubdirOpts = SubdirOpts & ComputedSubdirOpts

// argument to CacheManager constructor
type CacheOpts = {
	cachedir?: string // equals defaultOpts.cachedir or serverconfig.cachedir or runtime overrides (such as in spec files)
	interval?: number // wait time between each interval loop to check cache files
	quiet?: boolean
	// overrides of the registry entries; a subdir cannot be disabled, and must be declared in the registry
	subdirs?: { [dirName: string]: EvictionOpts }
	callbacks: Callbacks
	mustExitPendingValidation?: boolean
	// equals serverconfig.features.disableFileCache: no dir is created and no file is checked
	disableFileCache?: boolean
}

// options to trigger a callback after
type Callbacks = {
	preStart?: (c: CacheManager) => void
	//preCheck?: (c: CacheManager) => void
	postCheck?: (c: { [subdir: string]: { deletedCount: number; totalCount: number } }) => void
	postStop?: (c: CacheManager) => void
}

// defaults
const subdirOptsDefaults: SubdirOpts = {
	maxAge: hour * 2, // 2 hours
	maxSize: 5e9, // 5 GB
	skipMs: 0 // run on every interval check
}

// these configurations can be overriden by the argument to CacheManager constructor(),
// which is primarily specified in serverconfig.features.cacheMonitor
const defaultOpts = {
	cachedir: path.join(process.cwd(), '.cache'),
	interval: minute,
	callbacks: {}
} satisfies CacheOpts

function pickEvictionOpts(o: object): EvictionOpts {
	return Object.fromEntries(evictionKeys.filter(k => k in o).map(k => [k, o[k]]))
}

/** This class creates the subdirectories under the cache
 * and manages the cache files in those directories.*/
export class CacheManager {
	// equals serverconfig.cachedir, unless overridden
	cachedir: string
	// the wait time before each iteration of checking the cache for expired files
	interval: number
	subdirs: Map<string, FullSubdirOpts>
	// the reference to setInterval
	intervalId!: any // Timeout
	callbacks: Callbacks
	hasActiveCheck = false
	quiet = false

	/** registry is only an argument for spec files, a deployer can only override the entries with opts.subdirs */
	constructor(opts: CacheOpts = defaultOpts, registry: Record<string, CacheRegistryItem> = cacheRegistry) {
		/* v8 ignore start */
		this.interval = opts.interval || defaultOpts.interval
		this.cachedir = opts.cachedir || defaultOpts.cachedir
		this.callbacks = opts.callbacks || defaultOpts.callbacks
		if (opts.quiet) this.quiet = opts.quiet
		/* v8 ignore stop */
		this.subdirs = new Map()

		// Synchronous setup: cachedir, override validation, and subdir creation.
		// Kept out of init() so a validation throw surfaces as a real constructor
		// error instead of an unhandled promise rejection.
		const overrides = opts.subdirs || {}
		for (const [dirName, override] of Object.entries(overrides)) {
			if (!Object.hasOwn(registry, dirName)) {
				throw new Error(
					`Unknown cache subdir '${dirName}' in cacheMonitor.subdirs. Declare it in cacheRegistry in CacheManager.ts.`
				)
			}
			if (!override || typeof override != 'object') {
				throw new Error(
					`cacheMonitor.subdirs.${dirName} must be an object of overrides, a cache subdir cannot be disabled.`
				)
			}
			for (const key of Object.keys(override)) {
				if (!(evictionKeys as readonly string[]).includes(key)) {
					throw new Error(
						`cacheMonitor.subdirs.${dirName}.${key} cannot be overridden, only ${evictionKeys.join(', ')} can be.`
					)
				}
			}
		}

		if (opts.disableFileCache) {
			if (!this.quiet) console.log('the file cache is disabled, the cache monitor is not started')
			return
		}
		if (!fs.existsSync(this.cachedir)) fs.mkdirSync(this.cachedir, { recursive: true })
		for (const [dirName, item] of Object.entries(registry)) {
			// an override only replaces the given properties, the rest fall back to this entry and then to its type's defaults
			const subdirOpts = Object.assign(
				{},
				subdirOptsDefaults,
				typeDefaults[item.type],
				pickEvictionOpts(item),
				overrides[dirName]
			)
			this.setComputedOpts(dirName, subdirOpts)
		}

		this.init(opts) // do not await, since contructor() can only return an object instance and not a Promise
	}

	async init(opts) {
		if (this.callbacks.preStart) await this.callbacks.preStart(this)
		if (!opts.mustExitPendingValidation) await this.start()
	}

	/** Check if the subdir exists. If not create. */
	setComputedOpts(subdir: string, subdirOpts: SubdirOpts) {
		const dir = path.join(this.cachedir, subdir)
		try {
			fs.statSync(dir)
		} catch (e: any) {
			if (e.code == 'ENOENT') {
				try {
					// If no information is returned, make dir
					fs.mkdirSync(dir)
				} catch (err) {
					throw `cannot make sub cache ${subdir}: ${err}`
				}
			} else {
				throw `error stating sub cache ${subdir}`
			}
		}
		const fullOpts: FullSubdirOpts = { ...subdirOpts, absPath: dir, skipUntil: 0 }
		if (subdirOpts.moveTo)
			fullOpts.movePath = subdirOpts.moveTo.startsWith('/')
				? subdirOpts.moveTo
				: path.join(this.cachedir, subdirOpts.moveTo)
		this.subdirs.set(subdir, fullOpts)
	}

	async start() {
		console.log('starting cache monitor ...')
		await this.mayLogUnregisteredEntries()

		const checkCacheFiles = async () => {
			if (this.hasActiveCheck) return // prevent two active checks from running at the same time
			this.hasActiveCheck = true
			const now = Date.now()
			const results = {}
			for (const [subdir, dirOpts] of this.subdirs.entries()) {
				if (now > dirOpts.skipUntil) {
					results[subdir] = await this.mayDeleteCacheFiles(subdir, dirOpts, this.interval)
					dirOpts.skipUntil = now + dirOpts.skipMs
				}
			}
			if (this.callbacks.postCheck) this.callbacks.postCheck(results)
			this.hasActiveCheck = false
		}

		// clear expired cache files initially when this instance is constructed,
		// before the periodic check runs
		await checkCacheFiles()

		// Clear the subdirectories periodically, defined by the interval
		// and optional SubdirOpts settings in serverconfig
		this.intervalId = setInterval(checkCacheFiles, this.interval)
	}

	// can call this in spec file after running tests
	stop() {
		if (!this.intervalId) return
		console.log('--- stopping cache monitor ---')
		clearInterval(this.intervalId)
		delete this.intervalId
		if (this.callbacks.postStop) this.callbacks.postStop(this)
	}

	async mayDeleteCacheFiles(subdir, dirOpts, interval: number) {
		const { maxSize, maxAge, absPath, fileExtensions, movePath } = dirOpts
		//if (!this.quiet) console.log(`checking for cached ${subdir} files to delete ...`)
		try {
			const minTime = Date.now() - maxAge
			// keep list of undeleted files. may need to rank them and delete old ones ranked by age
			const files: { path: any; time: any; size: any; deleted?: any }[] = []
			let totalSize = 0,
				deletedSize = 0,
				totalCount = 0,
				deletedCount = 0,
				skippedCount = 0, // files without a matching extension, which are never evicted
				removedDirCount = 0,
				errorCount = 0

			/* walk the whole subdir tree, so that a file in a nested dir is evicted like a file at the top level.
			A Dirent and lstat() do not follow a symlink: a symlink is evicted like a file and never descended into,
			so that the sweep cannot reach files outside of the subdir. The entry types are from a readdir snapshot,
			and node cannot list or delete relative to an open dir handle, so the walk uses real paths and checks
			that a path is still real right before it is used: before descending into a dir, and before deleting from
			a dir. A path that has changed to go through a symlink is skipped and logged. An entry that is removed
			during the walk, such as by a concurrent request, is skipped. An error on one entry, such as a nested
			dir that cannot be read, is logged and the walk continues with the next entry. */
			const sweep = async (dir: string, relDir: string) => {
				const entries = await ignoreMissing(fs.promises.readdir(dir, { withFileTypes: true }))
				for (const entry of entries || []) {
					const fp = path.join(dir, entry.name)
					const relPath = path.join(relDir, entry.name)
					try {
						if (entry.isDirectory()) {
							if (!(await isRealPath(fp))) continue
							await sweep(fp, relPath)
							if ((await isRealPath(dir)) && (await mayRemoveEmptyDir(fp, minTime))) removedDirCount++
							continue
						}
						if (fileExtensions?.size && !fileExtensions.has(cacheFileExtension(entry.name))) {
							skippedCount++
							continue
						}
						const s = await ignoreMissing(fs.promises.lstat(fp))
						if (!s) continue
						totalCount++
						const time = s.mtimeMs
						// console.log(188, entry.name, time < minTime, time, minTime)
						if (time < minTime) {
							if (!(await isRealPath(dir))) continue
							if (movePath) {
								// keep the relative path, so that files of the same name in different dirs do not overwrite each other
								const dest = path.join(movePath, relPath)
								await fs.promises.mkdir(path.dirname(dest), { recursive: true })
								await ignoreMissing(fs.promises.rename(fp, dest))
							} else await ignoreMissing(fs.promises.unlink(fp))
							deletedCount++
							deletedSize += s.size
							continue
						}
						files.push({
							path: fp,
							time,
							size: s.size
						})
						totalSize += s.size
					} catch (e) {
						errorCount++
						console.error(`Error in mayDeleteCacheFiles() for ${subdir}/${relPath}: ${e}`)
					}
				}
			}
			// the subdir itself may be a symlink set up by a deployer, so it is resolved once at the start
			const root = await ignoreMissing(fs.promises.realpath(absPath))
			if (!root) return { deletedCount: 0, totalCount: 0 }
			await sweep(root, '')

			files.sort((i, j) => i.time - j.time) // ascending, so that the oldest files are deleted first
			if (totalSize >= maxSize) {
				/*
				storage use is still above limit, deleting files just older than cutoff is not enough
				a lot of recent requests may have deposited lots of cache files
				must delete more old files ranked by age
				*/
				const minMtime = Date.now() - interval
				for (const f of files) {
					// do not delete files too soon that it may affect a current file read
					if (f.time > minMtime) break

					try {
						if (!(await isRealPath(path.dirname(f.path)))) continue
						await ignoreMissing(fs.promises.unlink(f.path))
					} catch (e) {
						errorCount++
						console.error(`Error in mayDeleteCacheFiles() for ${f.path}: ${e}`)
						continue
					}
					f.deleted = true
					deletedCount++
					deletedSize += f.size
					totalSize -= f.size
					if (totalSize < maxSize) break
				}
			}
			if (!this.quiet)
				console.log(
					`deleted ${deletedCount} of ${totalCount} ${subdir} cached files (${deletedSize} bytes deleted, ${totalSize} remaining)` +
						(removedDirCount ? `, removed ${removedDirCount} empty dirs` : '') +
						(skippedCount ? `, skipped ${skippedCount} files without a matching extension` : '') +
						(errorCount ? `, ${errorCount} errors` : '')
				)
			return { deletedCount, totalCount }
		} catch (e) {
			// console.trace(e)
			console.error(`Error in mayDeleteCacheFiles() for ${subdir}: ${e}`)
		}
	}

	/** log the cachedir entries that are not a registered subdir, since no sweep evicts them */
	async mayLogUnregisteredEntries() {
		if (this.quiet) return
		try {
			const names = (await fs.promises.readdir(this.cachedir)).filter(name => !this.subdirs.has(name))
			if (!names.length) return
			const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? ', ...' : '')
			console.log(`${names.length} entries under cachedir are not declared in cacheRegistry and not evicted: ${shown}`)
		} catch (e) {
			console.error(`Error in mayLogUnregisteredEntries(): ${e}`)
		}
	}
}

/** resolves to undefined instead of rejecting when the file or dir no longer exists */
async function ignoreMissing<T>(promise: Promise<T>): Promise<T | undefined> {
	try {
		return await promise
	} catch (e: any) {
		if (e.code == 'ENOENT') return
		throw e
	}
}

/* returns true if p, a real path when the sweep listed it, is still a real path, false if it no longer exists;
throws if a dir level of p has been replaced by a symlink since, so that p now resolves to another location */
async function isRealPath(p: string): Promise<boolean> {
	const real = await ignoreMissing(fs.promises.realpath(p))
	if (real === undefined) return false
	if (real != p) throw 'path has changed to resolve through a symlink'
	return true
}

/* removes a dir that is empty and has not been modified since minTime, the same cutoff as an expired file;
a dir that just had its last file evicted has a new mtime, so it is removed by a later sweep, and a recently
created dir, such as one that cache_index is about to download an index into, is kept */
async function mayRemoveEmptyDir(dir: string, minTime: number): Promise<boolean> {
	const s = await ignoreMissing(fs.promises.lstat(dir))
	// a symlink that has replaced the dir since it was listed is not removed here
	if (!s || !s.isDirectory() || s.mtimeMs >= minTime) return false
	try {
		await fs.promises.rmdir(dir) // only removes an empty dir
		return true
	} catch (e: any) {
		// a file may have been added since the walk
		if (e.code == 'ENOTEMPTY' || e.code == 'EEXIST' || e.code == 'ENOENT') return false
		throw e
	}
}
