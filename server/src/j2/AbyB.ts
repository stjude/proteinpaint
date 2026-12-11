import type { RouteApi, RoutePayload, TermdbJunctionsAbyBRequest, TermdbJunctionsAbyBResponse } from '#types'
import computePercentile from '#shared/compute.percentile.js'
import { genomes } from '#src/initGenomesDs.js'
import { hasJunctionDs, canGetSampleJunctions } from './junctions.ts'
import { resolveSampleMapping } from '#src/termdb.matrix.js'

/*
get junction A median read count for the same set of samples with junction B
with q.sampleName, the sample is the only one: the read count of each junction A is its own, see junctions.ts
*/

/* the most A junctions of a request: of an exon skip, one per skipped exon and one more, fewer than the exons of any
gene; as many as the regions of a request, see utils.validateRglst() */
export const maxJunctionAposlst = 1000

const payload: RoutePayload = {
	// only set up when at least one mds3 ds has a junction query, see junctions.ts
	get init() {
		return hasJunctionDs(genomes) ? init : null
	},
	request: { typeId: 'TermdbJunctionsAbyBRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'TermdbJunctionsAbyBResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/junctions/AbyB',
	methods: {
		get: payload,
		post: payload
	}
}

/* canAccess: injectable so that unit tests can deny the junctions of a sample */
export function init({ genomes }, canAccess: (req: any, ds: any) => Promise<boolean> = canGetSampleJunctions) {
	return async (req, res) => {
		try {
			const q: TermdbJunctionsAbyBRequest = req.query
			const gn = genomes[q.genome]
			if (!gn) throw 'invalid genome'
			const ds = gn.datasets?.[q.dslabel]
			if (!ds) throw 'invalid dslabel'
			if (!ds.queries?.junction) throw 'junction query not supported'
			if (q.sampleName !== undefined && !(await canAccess(req, ds)))
				throw { status: 401, message: 'Requires sign in to access the sample data' }

			if (typeof q.junctionB != 'object') throw 'q.junctionB not obj'
			let start = q.junctionB.start
			let stop = q.junctionB.stop
			if (!Number.isInteger(start)) throw 'q.junctionB.start not int'
			if (!Number.isInteger(stop)) throw 'q.junctionB.stop not int'

			if (!Array.isArray(q.junctionAposlst)) throw 'q.junctionAposlst not array'
			if (q.junctionAposlst.length > maxJunctionAposlst)
				throw `q.junctionAposlst has more than ${maxJunctionAposlst} junctions`
			const keepLst: { start: number; stop: number; strand: string }[] = [
				{
					start: q.junctionB.start,
					stop: q.junctionB.stop,
					strand: q.junctionB.strand
				}
			]

			q.junctionAposlst.forEach(i => {
				// [start, stop]
				if (!Number.isInteger(i[0])) throw 'q.junctionAposlst[][0] not integer'
				if (!Number.isInteger(i[1])) throw 'q.junctionAposlst[][1] not integer'
				start = Math.min(start, i[0])
				stop = Math.max(stop, i[1])
				keepLst.push({ start: i[0], stop: i[1], strand: i[2] })
			})
			const rglst = [{ chr: q.junctionB.chr, start, stop }]

			// assuming genomic data in tk is at sample-level, so setting
			// sampleMapping=parentToChildren to allow parent-level term data to be mapped
			// onto tk data (e.g. parent-level terms in variant2sample query or in tk filter)
			resolveSampleMapping(Object.assign(q, { sampleMapping: 'parentToChildren' }), ds)

			const re = await ds.queries.junction.listJunctions(Object.assign({}, q, { rglst }), keepLst)
			if (!Array.isArray(re.junctions)) throw new Error('re.junctions[]')

			const jB = re.junctions.find(
				i => i.start == q.junctionB.start && i.stop == q.junctionB.stop && i.strand == q.junctionB.strand
			)
			if (!jB) throw new Error('jB not found in re.junctions')
			const lst: { start: number; stop: number; strand: string; v: number }[] = []
			for (const j of q.junctionAposlst) {
				const jA = re.junctions.find(i => i.start == j[0] && i.stop == j[1] && i.strand == j[2])
				/* a junction A may not be in the file: an event can name a junction of an annotated isoform that no sample
				has, e.g. of a path of a mutually exclusive exon event. Its read count is 0, as that of a junction of the
				file that no sample of junction B has; the other junctions of the request still get theirs */
				// list of eligible samples are in jB.sn2rc; find jA samples that are eligible, and compute median
				const counts: number[] = []
				for (const [sn, rc] of jA?.sn2rc || []) {
					if (!jB.sn2rc.has(sn)) continue
					counts.push(rc)
				}
				let v = 0
				if (counts.length) {
					v = counts.length == 1 ? counts[0] : computePercentile(counts, 50, false)
				}
				lst.push({
					start: j[0],
					stop: j[1],
					strand: j[2],
					v
				})
			}

			res.send({ lst } satisfies TermdbJunctionsAbyBResponse)
		} catch (e: any) {
			res.send({ status: e.status || 400, error: e.message || String(e) } satisfies TermdbJunctionsAbyBResponse)
			if (e.stack) console.log(e.stack)
		}
	}
}
