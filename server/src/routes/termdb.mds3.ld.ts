import type { RouteApi, RoutePayload, TermdbMds3LDRequest, TermdbMds3LDResponse } from '#types'
import { string2pos } from '#shared/common.js'
import { genomes } from '#src/initGenomesDs.js'
import { readTabixLines } from '#src/utils.js'
import { validGenomeDs } from '#routes/common.ts'
import { mayCheckLdAccess, maySetNoAccessStatus } from '#src/ld.js'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { dsQueryRoute } from '#src/tpFiles/dsQueryRoute.ts'

export const payload: RoutePayload = {
	get init() {
		return hasMds3LDDataDs(genomes) ? init : null
	},
	request: {
		typeId: 'TermdbMds3LDRequest',
		checker: validTermdbMds3LDRequest
	},
	response: { typeId: 'TermdbMds3LDResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/mds3/getLDdata',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		get: payload,
		post: payload
	}
}

export function hasMds3LDDataDs(genomes) {
	return Object.values(genomes).some((genome: any) =>
		Object.values(genome.datasets || {}).some((ds: any) => ds.queries?.ld?.tracks?.length)
	)
}

export function validTermdbMds3LDRequest(input): TermdbMds3LDRequest {
	const ids = validGenomeDs(input)
	if (typeof input.ldtkname != 'string' || !input.ldtkname) throw '.ldtkname missing'
	const m = input.m
	if (!m || typeof m != 'object' || Array.isArray(m)) throw 'q.m{} not object'
	if (typeof m.chr != 'string' || !m.chr || !Number.isInteger(m.pos)) throw 'invalid q.m.chr/pos'
	if (typeof m.ref != 'string' || !m.ref || typeof m.alt != 'string' || !m.alt) throw 'q.m{} invalid alleles'
	return { ...ids, ldtkname: input.ldtkname, m: { chr: m.chr, pos: m.pos, ref: m.ref, alt: m.alt } }
}

// the LD data of a dataset is read for a request that passes the checks of dsQueryRoute(), and then the
// rule of a dataset that has queries.ld.checkDataAccess()
function init({ genomes }) {
	return dsQueryRoute(genomes, ds => ds.queries?.ld, getLDdata({ genomes }))
}

function getLDdata({ genomes }) {
	return async (req: any, res: any): Promise<void> => {
		const q: TermdbMds3LDRequest = req.query
		let result: TermdbMds3LDResponse
		try {
			const genome = genomes[q.genome]
			if (!genome) throw 'invalid genome name'
			const ds = genome.datasets?.[q.dslabel]
			if (!ds) throw 'invalid dataset name'
			mayCheckLdAccess(ds, q)
			result = await getMds3LDdata(q, ds, genome)
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			maySetNoAccessStatus(res, e)
			result = { status: e.status || 400, error: e.message || e }
		}
		res.send(result satisfies TermdbMds3LDResponse)
	}
}

export async function getMds3LDdata(q: TermdbMds3LDRequest, ds, genome): Promise<TermdbMds3LDResponse> {
	const tracks = ds.queries?.ld?.tracks
	if (!tracks) throw 'no ld tk'
	const tk = tracks.find(i => i.name == q.ldtkname)
	if (!tk) throw 'unknown ld tk'

	const p = string2pos(`${q.m.chr}:${q.m.pos}`, genome, false)
	if (!p?.actualposition) throw 'invalid q.m.chr/pos'
	const chr = p.chr
	const pos = p.actualposition.position
	const thisAlleles = `${q.m.ref}.${q.m.alt}`
	const lst: { pos: number; alleles: string; r2: number }[] = []
	await readTabixLines({
		file: tk.file,
		regions: [{ chr: tk.nochr ? chr.replace('chr', '') : chr, start: pos, stop: pos + 1 }],
		callback: line => {
			const columns = line.split('\t')
			const start = Number.parseInt(columns[1])
			const stop = Number.parseInt(columns[2])
			const alleles1 = columns[3]
			const alleles2 = columns[4]
			const r2 = Number.parseFloat(columns[5])
			if (start == pos && alleles1 == thisAlleles) {
				lst.push({ pos: stop, alleles: alleles2, r2 })
			} else if (stop == pos && alleles2 == thisAlleles) {
				lst.push({ pos: start, alleles: alleles1, r2 })
			}
		}
	})
	return { lst }
}
