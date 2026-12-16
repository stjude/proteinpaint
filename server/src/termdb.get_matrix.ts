import { getData } from './termdb.matrix.js'
import serverconfig from './serverconfig.js'
import { authApi } from './auth.js'
import { Readable, pipeline } from 'stream'
import zlib from 'zlib'
import { mclass } from '#shared/common.js'
import { getGvQueryKey, internGvQueryEntry } from '#shared/terms.js'
import type { TermdbMatrixRequest, GetDataResponse } from '#types'

// based on a 64-bit hard constraint in V8 for string processing
// const maxStrLength = 5.12e8 - 1e5 // subtract 100KB for error message, etc

const { Blank, WT } = mclass

// if '$' exists as a data object property, it indicates stripped properties
// that should be rehydrated on the client side
const $codes = Object.freeze({
	// Below are data object properties that have the same strict value as another object property.
	// The server will strip these object properties, and the client will rehydrate by copying from
	// another property based such as `dataObj.key`.
	copyAs: Object.freeze({
		1: 'value',
		2: 'label'
	}),
	// Below are object properties that need to be merged/applied back to a dehydrated data object.
	// All the keys from a corresponding code object below will be deleted by the server.
	// TODO: should let the client rehydrate label, color, etc from commom/mclass,
	// only need class and origin key-values here
	objAssign: Object.freeze({
		// will freeze these when generating $objAssign helper object below
		1: { class: Blank.key, label: Blank.label },
		2: { class: Blank.key, label: Blank.label, origin: 'germline' },
		3: { class: Blank.key, label: Blank.label, origin: 'somatic' },
		4: { class: WT.key, label: WT.label },
		5: { class: WT.key, label: WT.label, origin: 'germline' },
		6: { class: WT.key, label: WT.label, origin: 'somatic' }
	})
})

// below creates an easy way to easily detect copyable data properties
// should look like [[1, 'value'], [2, 'label']]
const $copyAs = Object.freeze(Object.entries($codes.copyAs).map(c => Object.freeze([parseInt(c[0]), c[1]])))

// below is a helper object to quickly find a matching $code for geneVariant data values
// should look like {
//   Blank: {
//     '': 1,
//     germline: 2,
//     somatic: 3
//   },
//   WT: {
//     '': 4,
//     germline: 5,
//     somatic: 6
//   }
// }
// not hardcoding, but basing off refs.$codes.objAssign entry to guarantee correct mapping
const $objAssign: { [cls: string]: { [origin: string]: number } } = {}
for (const [code, m] of Object.entries($codes.objAssign)) {
	Object.freeze(m)
	if (!$objAssign[m.class]) $objAssign[m.class] = {}
	$objAssign[m.class][(m as any).origin || ''] = parseInt(code)
}
Object.freeze($objAssign)

/*
Intern the geneVariant query entry of a value into refs.byTermId[$id].queries[].

The format itself lives in shared/utils/src/terms.ts, paired with the restore that
TermdbVocab.js applies, so that the two stay inverse and can be round-tripped in a test.
This only owns the per-term bookkeeping: queries[] is created on the first value that has
an entry, so a term whose values have none never grows an empty array.

refs is pushed to the stream only after every sample has been walked, so filling queries[]
as values are visited is safe.
*/
function internQueryEntry(ref: any, queryIdxByTerm: Map<string, any>, termId: string, v: any) {
	if (!getGvQueryKey(v)) return
	let ctx = queryIdxByTerm.get(termId)
	if (!ctx) {
		ctx = { queries: [], idxByKey: new Map() }
		queryIdxByTerm.set(termId, ctx)
		ref.queries = ctx.queries
	}
	internGvQueryEntry(v, ctx.queries, ctx.idxByKey)
}

export async function get_matrix(q: TermdbMatrixRequest, req: any, res: any, ds: any, _genome: any) {
	if (q.getPlotDataByName) {
		// send back the config for premade matrix plot
		if (!ds.cohort?.matrixplots?.plots) throw 'ds.cohort.matrixplots.plots missing for the dataset'
		const plot = ds.cohort.matrixplots.plots.find((p: any) => p.name === q.getPlotDataByName)
		if (!plot) throw 'invalid name of premade matrix plot' // invalid name could be attack string, avoid returning it so it won't be printed in html
		// a plot of another kind than file is built by the client, see getPremadeMatrixConfig() in client/plots/matrix/matrix.premade.ts
		if (!plot.matrixConfig) throw 'this premade matrix plot has no config file'
		res.send(plot.matrixConfig)
		return
	}

	q.disableAssayAvailability =
		typeof ds.cohort.termdb.disableAssayAvailability === 'function'
			? ds.cohort.termdb.disableAssayAvailability(req.path, q)
			: false

	const rawData = (await getData(q, ds)) as GetDataResponse
	if ('error' in rawData) {
		if (String(rawData.error).includes('operation was aborted')) console.log(`(!) abort error`)
		else console.trace(rawData)
		res.send({ error: rawData.error })
		return
	}
	// The response payload is dynamically shaped by term type (categorical/numeric/geneVariant),
	// which ValidGetDataResponse only partially models -- see TermdbMatrixDataResponse in #types,
	// whose samples/refs are declared as Record<string, any> for the same reason.
	const data = rawData as any
	data.refs.$codes = $codes
	if (!data.refs.byTermId) data.refs.byTermId = {}

	const payload: { samples: any; refs: any; error?: { code: string; message: string; jsonStrlen: number } } = {
		samples: [],
		refs: {
			byTermId: [],
			bySampleId: []
		}
	}

	const sampleEntries = Object.entries(data.samples || {})
	const unsentSampleIds = new Set<string>()
	const lastSampleId = (sampleEntries.slice(-1)?.[0]?.[0] as string) || -1
	//debugLog('lastSampleId=', lastSampleId)
	const canSendSampleIds = authApi.canDisplaySampleIds(req, ds)
	/* getSampleData() fills refs.bySampleId with every sample's display ref (id2sampleRef() in
	termdb.matrix.ts), independent of this policy. The refs line is streamed even when no sample rows
	are, so the map must be dropped here -- otherwise a request that is denied sample ids still
	receives every sample's label. */
	if (!canSendSampleIds) data.refs.bySampleId = {}

	let hasStarted = false
	const jsonStream = new Readable({
		read() {
			debugLog('unsentSampleIds.size=', unsentSampleIds.size)
			if (!hasStarted) {
				hasStarted = true
				this.push(JSON.stringify([[], { samples: {} }]) + '\n')
			}
			for (const id of unsentSampleIds) {
				this.push(JSON.stringify([['samples', id], data.samples[id]]) + '\n')
				delete data.samples[id]
			}
			if (!canSendSampleIds || unsentSampleIds.has(lastSampleId as string) || sampleIndex >= sampleEntries.length) {
				this.push(JSON.stringify([['refs'], data.refs]) + '\n')
				// uncomment below to test warning message if rendered by client-side plot code
				// this.push(JSON.stringify([['warning'], {message: '!!! TEST !!!'}]) + '\n')
				this.push(null)
			}
			unsentSampleIds.clear()
		}
	})
	// x-ndjson-nestedkey: newline-delimited json data stream for nested object placement
	res.setHeader('Content-Type', 'application/x-ndjson-nestedkey')
	res.setHeader('Content-Encoding', 'gzip')
	res.status(200)

	// termId -> { queries[], idxByKey } shared with refs.byTermId[termId].queries
	const queryIdxByTerm = new Map<string, any>()

	const jsonStrlen = 0
	let currShortId = 1
	let sampleIndex = 1

	if (canSendSampleIds && sampleEntries.length) {
		const { byTermId, bySampleId } = data.refs

		for (const [sampleId, sample] of sampleEntries as [string, any][]) {
			if (!bySampleId[sampleId]) bySampleId[sampleId] = {}
			const s = bySampleId[sampleId]
			if (!s.sample) s.sample = sample.sample
			if (!s.sampleName) s.sampleName = sample.sampleName
			delete sample.sample
			delete sample.sampleName

			for (const [termId, d] of Object.entries(sample) as [string, any][]) {
				if (!byTermId[termId]?.shortId) {
					if (!byTermId[termId]) byTermId[termId] = {}
					byTermId[termId].shortId = currShortId++
					/* the term's first gene, read by the optional urlTemplates.gene link (see
					matrix.interactivity.js). Only meaningful for a single-gene term, and NOT
					what the values are rehydrated from -- that is byTermId[].queries below */
					const gene = d.values?.[0]?.gene
					if (gene) byTermId[termId].gene = gene
				}

				delete d._SAMPLEID_ // not needed in client code
				if (d.key) {
					for (const c of $copyAs) {
						if (d.key !== d[c[1] as string]) continue
						delete d[c[1] as string] // can be copied as data[refs.$codes.copyAs[d.$]] = d.key
						d.$ = c[0]
						break // can only encode one property at a time, for example:
						// if d.key == d.value and d.key == d.label,
						// d.$ right now is able to point to only one encoded property,
						// and therefore cannot delete both d.value and d.label
					}
				}

				const { shortId } = byTermId[termId]
				// termId can be very long and repeated across all samples,
				// use the shortId to lessen memory use
				sample[shortId] = sample[termId]
				delete sample[termId]

				if (d.values) {
					for (const v of d.values) {
						delete v._SAMPLEID_ // not needed in client code
						// intern the query entry, see internQueryEntry()
						internQueryEntry(byTermId[termId], queryIdxByTerm, termId, v)
						const code = v.dt && $objAssign[v.class]?.[v.origin || '']
						if (!code) continue
						// these props can be rehydrated from refs.$codes.objAssign[code]
						v.$ = code
						delete v.class
						delete v.label
						delete v.origin
					}
				}
			}

			//if (exceedsMaxLen(sampleId, sample, payload.samples)) break
			sampleIndex++
			if (Object.keys(sample).length) unsentSampleIds.add(sampleId)
			//if (sampleIndex > 50) break
		}
	}

	try {
		debugLog('get_matrix() jsonStrlen=', jsonStrlen)
		pipeline(jsonStream, zlib.createGzip(), res, (err: NodeJS.ErrnoException | null) => {
			if (err) {
				console.error('Pipeline failed.', err)
				// If headers haven't been sent, we can send a 500 error
				if (!res.headersSent) res.status(500).send(err)
			} else {
				if (!res.headersSent) res.end()
			}
		})
	} catch (e: any) {
		console.log(e)
		if (e instanceof RangeError && e.message.includes('Invalid string length')) {
			// create a more informative error message for end user
			payload.error = {
				code: 'RangeError: Invalid string length',
				message: getRangeErrorMessage(sampleEntries.length, sampleIndex),
				jsonStrlen
			}
			payload.samples = {}
			res.send(payload)
		} else {
			res.send({ error: e })
		}
	}
}

function getRangeErrorMessage(totalSamples: number, sampleIndex: number) {
	let message = `Response data too large - please narrow the cohort or limit the number of variables and/or genes.`
	message += `(Unable to encode data for ${totalSamples - sampleIndex} of ${totalSamples} cases/samples.)`
	return message
}

function debugLog(...args: any[]) {
	if (serverconfig.debugmode) console.log(...args)
}
