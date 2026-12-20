import fs from 'fs'
import path from 'path'
import * as utils from './utils.js'
import serverconfig from './serverconfig.js'
import { makeCanvas, canvasToURL } from './canvas.ts'
import { bplen } from '#shared/common.js'

/*
The ld track, see routes/tkld.ts for the two kinds of request.

req.query{}
	genome
	dslabel, name    a track of a dataset: the name of one of ds.queries.ld.tracks[]
	file             a custom track; or url, with indexURL
	rglst
	width
	devicePixelRatio
	connheight
*/

/** Throws when the dataset does not let the request read its LD data: queries.ld.checkDataAccess() of the
dataset, with the same contract as that of queries.NIdata. Without it, nothing is checked here: each route that
reads the LD data then asks for the login of the dataset, see routes/tkld.ts and routes/termdb.mds3.ld.ts.
q: the query of the request, with q.__protected__
What is thrown has the status of the response, see maySetNoAccessStatus() */
export function mayCheckLdAccess(ds, q) {
	const check = ds?.queries?.ld?.checkDataAccess
	if (!check) return
	const answer = check(q)
	// only for the answer true: not for another value, such as a promise
	if (answer === true) return
	// a promise is not awaited; one that rejects is not left without a handler
	if (typeof answer?.then == 'function') Promise.resolve(answer).catch(() => {})
	throw { status: noAccessStatus, message: 'no access' }
}

/** Sets the status of the response for what mayCheckLdAccess() threw; the caller sends the body. The answer
of the dataset may differ for the same request after a login, and the client does not keep a response of this
status as the answer of a request, see namedFetch() in client/common/dofetch.js. The response for another error
keeps its status. */
export function maySetNoAccessStatus(res, e) {
	if (e?.status === noAccessStatus) res.status(noAccessStatus)
}

/** the handler for a custom track: the file is the one of the request */
export function handle_tkld(genomes) {
	return async (req, res) => {
		try {
			const g = genomes[req.query.genome]
			if (!g) throw 'unknown genome'
			res.send(await loadTk(req, await getCustomTkFile(req, g)))
		} catch (e) {
			res.send({ error: e.message || e })
		}
	}
}

/** the handler for a track of a dataset: the file is the one that the dataset has under the name of the
request. dataset: { ds }, the dataset of the request, after the checks of the route */
export function handle_dstkld() {
	return async (req, res, dataset) => {
		try {
			mayCheckLdAccess(dataset.ds, req.query)
			res.send(await loadTk(req, getDsTkFile(dataset.ds, req.query.name)))
		} catch (e) {
			maySetNoAccessStatus(res, e)
			res.send({ error: e.message || e })
		}
	}
}

// the status of the response to a request that the dataset does not let read its LD data
const noAccessStatus = 403

// the tabix file of a custom track: { file, dir, nochr }
async function getCustomTkFile(req, genome) {
	const [e, file, isurl] = utils.fileurl(req)
	if (e) throw e
	const dir = isurl ? await utils.cache_index(file, req.query.indexURL) : undefined
	return { file, dir, nochr: await utils.tabix_is_nochr(file, dir, genome) }
}

// the tabix file of a track of a dataset, as validated when the dataset was loaded: { file, nochr }
function getDsTkFile(ds, name) {
	if (typeof name != 'string' || !name) throw 'name of the ld track missing'
	const tk = ds.queries?.ld?.tracks?.find(i => i.name === name)
	if (!tk) throw 'unknown ld track'
	return { file: tk.file, nochr: tk.nochr }
}

async function loadTk(req, { file: tkfile, dir, nochr }) {
	const connheight = req.query.connheight || 50

	const result = {
		rglst: []
	}

	for (const r of req.query.rglst) {
		const r2 = {
			chr: r.chr,
			start: r.start,
			stop: r.stop,
			width: r.width,
			reverse: r.reverse,
			xoff: r.xoff
		}
		result.rglst.push(r2)

		/*
		if (r.stop - r.start >= tk.viewrangelimit) {
			r2.rangetoobig = 'Zoom in under ' + bplen(tk.viewrangelimit) + ' to view LD data'
			continue
		}
		*/

		const pairs = []
		const coordset = new Set()

		// query for this variant
		const region = { chr: nochr ? r.chr.replace('chr', '') : r.chr, start: r.start, stop: r.stop }
		await utils.readTabixLines({
			file: tkfile,
			regions: [region],
			dir,
			callback: line => {
				const l = line.split('\t')
				const start = Number.parseInt(l[1])
				if (start < r.start) return
				const stop = Number.parseInt(l[2])
				if (stop > r.stop) return
				/*
				if (result.__mposset) {
					if (!result.__mposset.has(start)) return
					if (!result.__mposset.has(stop)) return
				}
				*/
				const r2 = Number.parseFloat(l[5])
				pairs.push({ start, stop, r2 })
				coordset.add(start)
				coordset.add(stop)
			}
		})

		r2.img = await plot_img(r, pairs, coordset, connheight, req.query.devicePixelRatio || 1)
	}
	return result
}

async function plot_img(r, pairs, coordset, connheight, devicePixelRatio) {
	/*
x1 ------------
	mapping of actual coord positions
x2 ------------
	shifted position for regularized bins
*/

	const [binsize, coord2x2] = get_coord2x2(r, coordset)

	const coord2x1 = new Map()
	{
		const sf = (r.stop - r.start) / r.width
		for (const c of coordset) {
			if (r.reverse) {
				coord2x1.set(c, (r.stop - c) / sf)
			} else {
				coord2x1.set(c, (c - r.start) / sf)
			}
		}
	}

	let maxpairheight = 0
	for (const pair of pairs) {
		maxpairheight = Math.max(maxpairheight, (coord2x2.get(pair.stop) - coord2x2.get(pair.start)) / 2)
	}
	const canvasheight = connheight + maxpairheight + binsize / 2

	const { canvas, ctx } = makeCanvas(r.width, canvasheight, devicePixelRatio)
	ctx.strokeStyle = 'black'
	for (const c of coordset) {
		ctx.beginPath()
		ctx.moveTo(coord2x1.get(c), 0)
		ctx.lineTo(coord2x2.get(c), connheight)
		ctx.closePath()
		ctx.stroke()
	}

	for (const pair of pairs) {
		const xstart = coord2x2.get(pair.start)
		const xstop = coord2x2.get(pair.stop)
		const xmid = (xstart + xstop) / 2
		const y = connheight + Math.abs(xstop - xstart) / 2

		const v = Math.floor(255 * (1 - pair.r2))
		ctx.fillStyle = 'rgb(255,' + v + ',' + v + ')'
		ctx.beginPath()
		ctx.moveTo(xmid, y - binsize / 2)
		ctx.lineTo(xmid - binsize / 2, y)
		ctx.lineTo(xmid, y + binsize / 2)
		ctx.lineTo(xmid + binsize / 2, y)
		ctx.lineTo(xmid, y - binsize / 2)
		ctx.closePath()
		ctx.fill()
	}

	return {
		height: canvasheight,
		src: await canvasToURL(canvas)
	}
}

function get_coord2x2(r, coordset) {
	/*
x2 is shifted x position of regular bins
limit bin size so as not to show a huge blood diamond filling screen when there's just one pair of snps
*/
	let binsize = r.width / coordset.size
	let x_offset = 0
	if (binsize > 40) {
		binsize = 40
		x_offset = (r.width - binsize * coordset.size) / 2
	}
	const coord2x2 = new Map()
	const lst = r.reverse ? [...coordset].sort((a, b) => b - a) : [...coordset].sort((a, b) => a - b)
	let x = x_offset
	for (const a of lst) {
		coord2x2.set(a, x + binsize / 2)
		x += binsize
	}
	return [binsize, coord2x2]
}

export async function overlay(q, ds, res) {
	if (!q.ldtkname) throw '.ldtkname missing'
	const tk = ds.track.ld.tracks.find(i => i.name == q.ldtkname)
	if (!tk) throw 'ld tk not found by name: ' + q.ldtkname

	const thisalleles = q.m.ref + '.' + q.m.alt
	const region = { chr: tk.nochr ? q.m.chr.replace('chr', '') : q.m.chr, start: q.m.pos, stop: q.m.pos + 1 }
	const lst = []
	await utils.readTabixLines({
		file: tk.file,
		regions: [region],
		dir: tk.dir,
		callback: line => {
			const l = line.split('\t')
			const start = Number.parseInt(l[1])
			const stop = Number.parseInt(l[2])
			const alleles1 = l[3]
			const alleles2 = l[4]
			const r2 = Number.parseFloat(l[5])
			if (start == q.m.pos && alleles1 == thisalleles) {
				lst.push({
					pos: stop,
					alleles: alleles2,
					r2
				})
			} else if (stop == q.m.pos && alleles2 == thisalleles) {
				lst.push({
					pos: start,
					alleles: alleles1,
					r2
				})
			}
		}
	})

	res.send({ lst })
}
