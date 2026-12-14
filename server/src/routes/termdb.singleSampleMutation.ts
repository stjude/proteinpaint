import path from 'path'
import { read_file, file_is_readable, fileurl, illegalpath } from '#src/utils.js'
import { validGenomeDs } from '#routes/common.ts'
import { genomes } from '#src/initGenomesDs.js'
import { authApi } from '#src/auth.js'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { isAllowedByDsHook } from '#routes/termdb.getSamplesByName.ts'
import { isListedSampleName } from '#routes/termdb.singleSampleData.ts'
import { getDriverKb } from '#src/driverRank/kb.ts'
import { rankMutationResult } from '#src/driverRank/rank.ts'
import type {
	TermdbSingleSampleMutationRequest,
	TermdbSingleSampleMutationResponse,
	RouteApi,
	RoutePayload
} from '#types'

/*
 termdb/singleSampleMutation — the mutations of a sample, for the disco plot and the driver events of the sample
 view, and the disco plot that other charts open for a sample.

 A request is served only when the dataset
 - has ds.queries.singleSampleMutation
 - can display sample data to the request, for the sample, see canGetSampleMutations()
*/

export const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module
	// is evaluated (this module is also imported by mds3.init.js, which is imported by initGenomesDs.js);
	// the route is only set up when at least one ds has ds.queries.singleSampleMutation
	get init() {
		return hasSingleSampleMutationDs(genomes) ? init : null
	},
	request: {
		typeId: 'TermdbSingleSampleMutationRequest',
		checker: validTermdbSingleSampleMutationRequest
	},
	response: { typeId: 'TermdbSingleSampleMutationResponse' }
}

export function hasSingleSampleMutationDs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some((ds: any) => ds.queries?.singleSampleMutation)
	)
}

/* q.skipDt and (for gdc) q.cnvType are server-internal, set by callers that invoke the getter
directly (GRIN2), and are deliberately not listed here. That does NOT mean a request cannot carry
them: POST bodies merge into req.query, and the middleware Object.assign()s this return onto
req.query rather than replacing it, so any key not named here survives onto q. Treat both as
untrusted on the http path -- each getter validates them by type/shape before use (the instanceof
Set guard below, and the equivalents in ppgdc's singleSampleMutation.ts) rather than assuming
they are absent. */
function validTermdbSingleSampleMutationRequest(input): TermdbSingleSampleMutationRequest {
	// sample is typed string|number -- termdbtest and possibly other ds use integer sample names.
	// normalize to string, which is what every getter and path.join() actually needs. rejects a
	// missing sample and the array express yields for a repeated ?sample=
	const vt = typeof input.sample
	if (vt != 'string' && vt != 'number') throw 'sample must be a string or number'
	const sample = String(input.sample)
	if (!sample) throw 'sample is blank'
	if (input.drivers !== undefined && input.drivers !== 'only') throw 'drivers must be "only" when given'
	return { ...validGenomeDs(input), sample, ...(input.drivers ? { drivers: input.drivers } : {}) }
}

export const api: RouteApi = {
	endpoint: 'termdb/singleSampleMutation',
	// the handler calls canGetSampleMutations(), which requires a login unless the dataset supplies canGetSingleSampleData()
	middlewares: [protectedRoutes.samples],
	methods: {
		get: payload
	}
}

function init({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		const q: TermdbSingleSampleMutationRequest = req.query
		let result
		try {
			const g = genomes[q.genome]
			if (!g) throw 'invalid genome name'
			const ds = g.datasets[q.dslabel]
			if (!ds) throw 'invalid dataset name'
			if (!ds.queries?.singleSampleMutation) throw 'not supported on this dataset'
			if (!(await canGetSampleMutations(req, ds)))
				throw { status: 401, message: 'Requires sign in to access the sample data' }
			const kb = getDriverKb(ds, g)
			if (q.drivers == 'only' && !kb) throw 'driver ranking is not available for this dataset'
			result = await ds.queries.singleSampleMutation.get(q)
			if (kb && Array.isArray(result?.mlst)) result = mayRankDrivers(result, kb, ds, q.drivers == 'only')
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			result = {
				status: e.status || 400,
				error: e.message || e
			}
			// as termdb/singleSampleData; the other errors are sent with the default HTTP status
			if (result.status == 401) res.status(401)
		}
		res.send(result satisfies TermdbSingleSampleMutationResponse)
	}
}

/** whether the request may read the mutations of q.sample, a sample name. As for the dictionary values of a sample
 * (canGetSampleData() of termdb/singleSampleData):
 * - the dataset decides with ds.cohort.termdb.canGetSingleSampleData(), when supplied
 * - otherwise authApi.canDisplaySampleIds() decides, which requires a login for a dataset with a termdb
 *   credential; a dataset that does not set displaySampleIds only requires the login
 * and when the dataset decides with its hook, or limits the samples of a request with getAdditionalFilter(), only
 * for a sample that termdb/getSamplesByName lists for the request.
 * auth: defaults to the shared authApi, and is injectable so that unit tests can use a protected auth api
 * sample: the sample name, for a route that has it in another parameter than q.sample */
export async function canGetSampleMutations(
	req: any,
	ds: any,
	auth = authApi,
	sample: string = req.query.sample
): Promise<boolean> {
	const tdb = ds.cohort?.termdb
	const canGetSingleSampleData = tdb?.canGetSingleSampleData
	if (canGetSingleSampleData) {
		if (!(await isAllowedByDsHook(req, canGetSingleSampleData))) return false
	} else if (tdb?.displaySampleIds !== undefined) {
		if (!auth.canDisplaySampleIds(req, ds)) return false
	} else if (!auth.isUserLoggedIn(req, ds, true)) {
		return false
	}
	if (!canGetSingleSampleData && !tdb?.getAdditionalFilter) return true
	return await isListedSampleName(req.query, ds, sample)
}

/* tags the driver events of the response and sorts them first, see driverRank/rank.ts. A ranking error leaves
the events as the getter returned them, so that a view of all events, such as the disco plot, still works; only a
request for the driver events alone fails with it */
function mayRankDrivers(result: any, kb: any, ds: any, driversOnly: boolean) {
	try {
		return rankMutationResult(result, kb, { cnvType: ds.queries?.cnv?.type ?? 'log2ratio' }, driversOnly)
	} catch (e: any) {
		console.error(`driver ranking failed for ${ds.label}:`, e?.stack || e)
		if (driversOnly) throw 'driver ranking failed'
		return result
	}
}

/////////////////// ds query validator
export async function validate_query_singleSampleMutation(ds: any, _genome: any) {
	const _q = ds.queries.singleSampleMutation
	if (!_q) return
	// a ds either supplies get(), or gets the built-in folder-based getter added here
	if (typeof _q.get != 'function') {
		// folder is optional on the type, since a ds supplying get() has no use for it. without a
		// getter it is required, so enforce here
		if (!_q.folder) throw 'singleSampleMutation.folder missing'
		/* using a folder to store text files for individual samples
		file names are string sample name
		throws on any error
		*/
		_q.get = async (q: TermdbSingleSampleMutationRequest) => {
			// the route checker already normalizes sample to a non-empty string, but GRIN2 calls this
			// getter directly and bypasses it, so normalize here too
			const sample = typeof q.sample == 'number' ? String(q.sample) : q.sample
			if (typeof sample != 'string' || !sample) throw 'sample must be a non-empty string or number'

			// *pre* screening of file name. in case sample name has "../" to traverse back on dir structure, this will be allowed by path.join() resulting in unauthorized access, thus must be screened outside of fileurl()
			if (illegalpath(sample)) throw 'invalid sample name'
			// simulate a req obj as fileurl() input; MUST run this to guard against sample=../../../xx
			// without the path list: the path is under the folder of this dataset, which is not an entry of the list
			const tmp: any = fileurl(
				{
					query: {
						file: path.join(_q.folder, sample)
					}
				},
				false
			)
			if (tmp[0]) throw tmp[0]
			const file: string = tmp[1]
			if (!file) throw 'no file returned'
			let mlst
			try {
				await file_is_readable(file)
				mlst = JSON.parse(await read_file(file))
			} catch (e: any) {
				// a sample without a file, or with a file that cannot be read or parsed: the details are logged, and
				// the caller gets the same message for all of them
				const detail = e instanceof SyntaxError ? 'the file is not valid JSON' : e?.message || e
				console.log(`singleSampleMutation of ${ds.label}, sample='${sample}':`, detail)
				throw 'no mutation data for this sample'
			}
			// caller (e.g. GRIN2) may only want a subset of dt; drop the rest before returning.
			// skipDt is a server-internal Set; guard with instanceof so a malformed client-sent value
			// (POST bodies merge into req.query) can't reach .has() and turn into a 500
			if (q.skipDt instanceof Set && q.skipDt.size && Array.isArray(mlst)) {
				mlst = mlst.filter((m: any) => !q.skipDt!.has(m.dt))
			}
			// object wraps around mlst[] so it's possible to add other attr e.g. total number of mutations that exceeds viewing limit
			return { mlst }
		}
	}
}
