import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { checkedTrackRoute } from '#src/tpFiles/trackRoute.ts'
import type { RoutePayload } from '#types'
import type { HicGenomeRequest, HicGenomeResponse, XYZCoord, RouteApi } from '#types'
import { fileurl } from '#src/utils.js'
import readline from 'readline'
import { runTool } from '#src/tools/index.ts'
import { mapConcurrent } from '#src/utils/concurrencyLimiter.ts'
import { getStrawArgs, validChrlst, validHicChr, STRAW_CONCURRENCY } from '#src/utils/hicStraw.ts'
import serverconfig from '#src/serverconfig.js'

export const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_hictk
	get init() {
		return serverconfig.features.disableFeature_hictk ? null : init
	},
	request: { typeId: 'HicGenomeRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'HicGenomeResponse' }
}

export const api: RouteApi = {
	endpoint: 'hicgenome',
	middlewares: [protectedRoutes.tpFile],
	methods: {
		get: payload,
		post: payload
	}
}

function init(opts) {
	return checkedTrackRoute(opts.genomes, tpPathsOf, getHandler())
}

// the values of a request that are paths of files under tpmasterdir, see checkedTrackRoute()
function tpPathsOf(q) {
	return [q.file]
}

function getHandler() {
	return async (req, res): Promise<void> => {
		const query: HicGenomeRequest = req.query
		const data: { items: XYZCoord[]; lead: string; follow: string }[] = []
		const erroutput: string[] = []

		const [e, file] = fileurl({ query })
		if (e) {
			res.send({ error: 'illegal file name' })
			return
		}

		let strawArgs: ReturnType<typeof getStrawArgs>, chrlst: string[]
		// k: chromosome name in chrlst, v: the name that is passed to straw, without 'chr' for a nochr file
		const strawChr = new Map<string, string>()
		try {
			strawArgs = getStrawArgs(query)
			chrlst = validChrlst(query.chrlst)
			// validate the name after removing 'chr', since a valid name such as 'chr-o' would become '-o',
			// which straw would parse as an option, and 'chr' would become an empty argument
			for (const chr of chrlst) strawChr.set(chr, validHicChr(query.nochr ? chr.replace('chr', '') : chr))
		} catch (e) {
			res.send({ error: e })
			return
		}
		const { strawMatrixType, nmeth, resolution } = strawArgs

		// one straw process per chromosome pair, in the same lead/follow order as before
		const pairs: { lead: string; follow: string; items: XYZCoord[] }[] = []
		for (const [i, lead] of chrlst.entries()) {
			for (const follow of chrlst.slice(0, i + 1)) pairs.push({ lead, follow, items: [] })
		}
		data.push(...pairs)

		const runStraw = ({ lead, follow, items }: (typeof pairs)[number]) =>
			new Promise<void>((resolve, reject): void => {
				// throws on an invalid input, which rejects this promise
				const ps = runTool('hicstraw.query', {
					matrixType: strawMatrixType,
					normalization: nmeth,
					file,
					pos1: strawChr.get(lead)!,
					pos2: strawChr.get(follow)!,
					unit: 'BP',
					resolution: Number(resolution)
				})
				const rl = readline.createInterface({ input: ps.stdout })

				let linenot3fields = 0
				let fieldnotnumerical = 0

				rl.on('line', line => {
					// straw output: pos1 \t pos2 \t value
					const l = line.split('\t')
					if (l.length != 3) {
						linenot3fields++
						return
					}
					const n1 = Number.parseInt(l[0])
					const n2 = Number.parseInt(l[1])
					const v = query.matrixType == 'log(oe)' ? Math.log(Number.parseFloat(l[2])) : Number.parseFloat(l[2])
					if (Number.isNaN(n1) || Number.isNaN(n2) || Number.isNaN(v)) {
						fieldnotnumerical++
						return
					}
					items.push([n1, n2, v] satisfies XYZCoord)
				})
				// stderr is reported in the response through erroutput[]
				ps.stderr.on('data', i => erroutput.push(`${lead} - ${follow}: `, i))
				// such as when the straw binary cannot be spawned; an unhandled 'error' event would throw
				ps.on('error', e => reject(`${lead} - ${follow}: cannot run straw: ${e.message}`))
				ps.on('close', () => {
					const errs: string[] = []
					if (linenot3fields) errs.push(`${linenot3fields} lines have other than 3 fields`)
					if (fieldnotnumerical)
						errs.push(`${fieldnotnumerical} lines have non-numerical values in any of the 3 fields`)
					if (errs.length) reject(`${lead} - ${follow}: ${errs.join(', ')}`)
					else resolve()
				})
			})

		mapConcurrent(pairs, STRAW_CONCURRENCY, runStraw)
			.then(results => {
				// mapConcurrent() has Promise.allSettled semantics, so a rejected pair is in results[] instead of
				// reaching .catch(); keep the data of the other pairs and report why a pair failed
				const errors = [erroutput.join('')]
				for (const r of results) {
					if (r?.status == 'rejected') errors.push(String(r.reason?.message || r.reason))
				}
				res.send({ data, error: errors.filter(Boolean).join('\n') } satisfies HicGenomeResponse)
			})
			.catch(e => {
				res.send({ error: e?.message || e })
				if (e instanceof Error && e.stack) console.log(e)
			})
	}
}
