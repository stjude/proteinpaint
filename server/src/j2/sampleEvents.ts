import fs from 'fs'
import path from 'path'
import type {
	RouteApi,
	RoutePayload,
	SampleSpliceEvent,
	SampleSpliceEventCriteria,
	TermdbJunctionSampleEventsRequest,
	TermdbJunctionSampleEventsResponse
} from '#types'
import { genomes } from '#src/initGenomesDs.js'
import { protectedRoutes } from '#src/auth/protectedRoutes.ts'
import { validGenomeDs } from '#routes/common.ts'
import { fileurl, illegalPathSegment } from '#src/utils.js'
import { canGetSampleJunctions } from './junctions.ts'

/*
termdb/junctions/sampleEvents — the notable splice events of one sample, for the RNA splicing tile of sample view,
from the sample's file of ds.queries.junction.sampleEvents.folder (see JunctionSampleEventsQuery for the format).

A request is served only when the dataset has that folder, and may read the junctions of the sample, as the junction
routes do for a request with sampleName.
*/

const payload: RoutePayload = {
	// a getter so that the loaded genomes are checked when augen sets up the route, not when this module is
	// evaluated; the route is only set up when at least one mds3 ds has the per-sample event files
	get init() {
		return hasSampleEventsDs(genomes) ? init : null
	},
	request: { typeId: 'TermdbJunctionSampleEventsRequest', checker: validRequest },
	response: { typeId: 'TermdbJunctionSampleEventsResponse' }
}

export const api: RouteApi = {
	endpoint: 'termdb/junctions/sampleEvents',
	// the handler calls canGetSampleJunctions(), which requires a login unless the dataset decides by its own hook
	middlewares: [protectedRoutes.samples],
	methods: { get: payload, post: payload }
}

export function hasSampleEventsDs(genomes) {
	return Object.values(genomes).some((g: any) =>
		Object.values(g.datasets || {}).some((ds: any) => ds.isMds3 && ds.queries?.junction?.sampleEvents)
	)
}

export function validRequest(input): TermdbJunctionSampleEventsRequest {
	// some datasets have integer sample names
	const vt = typeof input.sampleName
	if (vt != 'string' && vt != 'number') throw 'sampleName must be a string or number'
	const sampleName = String(input.sampleName)
	if (!sampleName) throw 'sampleName is blank'
	return { ...validGenomeDs(input), sampleName }
}

/* canAccess: injectable so that unit tests can deny the events of a sample
readFile: injectable so that unit tests give the text of a sample's file; resolves to undefined for no file */
export function init(
	{ genomes },
	canAccess: (req: any, ds: any) => Promise<boolean> = canGetSampleJunctions,
	readFile: (file: string) => Promise<string | undefined> = readSampleFile
) {
	return async (req: any, res: any): Promise<void> => {
		let result: TermdbJunctionSampleEventsResponse
		try {
			const q: TermdbJunctionSampleEventsRequest = req.query
			const ds = genomes[q.genome]?.datasets?.[q.dslabel]
			if (!ds) throw 'invalid genome or dataset'
			const folder = ds.queries?.junction?.sampleEvents?.folder
			if (!folder) throw 'not supported on this dataset'
			if (!(await canAccess(req, ds))) throw { status: 401, message: 'Requires sign in to access the sample data' }
			const text = await readFile(getSampleFile(folder, q.sampleName))
			result = text === undefined ? {} : parseSampleEvents(text)
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			result = { status: e.status || 400, error: e.message || e }
			// as termdb/singleSampleMutation; the other errors are sent with the default HTTP status
			if (result.status == 401) res.status(401)
		}
		res.send(result)
	}
}

/* the path of the file of a sample, in a folder under the tp dir. The sample name is one path segment, so that a name
cannot reach a file outside of the folder; fileurl() checks the whole path, without the path list: the folder of the
dataset is not an entry of the list */
function getSampleFile(folder: string, sampleName: string): string {
	if (illegalPathSegment(sampleName)) throw 'invalid sample name'
	const [e, file] = fileurl({ query: { file: path.join(folder, sampleName) } }, false) as [string?, string?]
	if (e) throw e
	if (!file) throw 'no file returned'
	return file
}

/* the text of a file; undefined for a sample without one, which is not an error: a sample of the dataset may not be
in the junction file, or the files may not be made yet */
async function readSampleFile(file: string): Promise<string | undefined> {
	try {
		return await fs.promises.readFile(file, { encoding: 'utf8' })
	} catch (e: any) {
		if (e.code == 'ENOENT') return undefined
		throw e
	}
}

/** the value of the #format= line of a file, and the columns of its rows; a file may have more columns */
const fileFormat = 'sampleSpliceEvents/1'
const fileColumns = [
	'gene',
	'priority',
	'type',
	'chr',
	'start',
	'stop',
	'strand',
	'isoform',
	'defaultIsoform',
	'skippedExons',
	'siteDistance',
	'siteIn',
	'inFrame',
	'annotated',
	'reads',
	'pct',
	'cohortCount',
	'variant',
	'variantClass',
	'variantPos',
	'variantDistance'
]
/** the integer criteria of the #key=value lines of a file */
const criteriaNumbers = ['minReads', 'minPct', 'maxCohortCount', 'cohortSize', 'variantWindow'] as const
const eventTypes = new Set(['exonskip', 'a5ss', 'a3ss'])

/* the events and criteria of the text of a sample's file. Throws on a file that is not of the format, without a
column, or with a row that is not an event, with the line number: a file is made by a script, so such a file is of
another format or a broken one, which should not be shown in part, or as a sample without events */
export function parseSampleEvents(text: string): { events: SampleSpliceEvent[]; criteria: SampleSpliceEventCriteria } {
	const criteria: SampleSpliceEventCriteria = {}
	const events: SampleSpliceEvent[] = []
	let header: string[] | undefined
	let format: string | undefined
	const lines = text.split('\n')
	for (const [i, line] of lines.entries()) {
		if (!line) continue
		if (line[0] == '#') {
			const eq = line.indexOf('=')
			if (eq == -1) continue
			const key = line.slice(1, eq)
			const value = line.slice(eq + 1)
			if ((criteriaNumbers as readonly string[]).includes(key)) {
				const n = Number(value)
				if (!Number.isFinite(n)) throw `line ${i + 1}: ${key} is not a number`
				criteria[key] = n
			} else if (key == 'priorityGenes') {
				criteria.priorityGenes = value
			} else if (key == 'format') {
				format = value
			}
			continue
		}
		const fields = line.split('\t')
		if (!header) {
			if (format != fileFormat) throw `line ${i + 1}: not a file of format ${fileFormat}`
			const missing = fileColumns.filter(c => !fields.includes(c))
			if (missing.length) throw `line ${i + 1}: header without column ${missing.join(', ')}`
			header = fields
			continue
		}
		if (fields.length != header.length) throw `line ${i + 1}: ${fields.length} fields, header has ${header.length}`
		const row: { [column: string]: string } = {}
		for (const [j, column] of header.entries()) row[column] = fields[j]
		try {
			events.push(toEvent(row))
		} catch (e) {
			throw `line ${i + 1}: ${e}`
		}
	}
	if (!header) throw 'header line missing'
	return { events, criteria }
}

function toEvent(row: { [column: string]: string }): SampleSpliceEvent {
	if (!row.gene) throw 'gene missing'
	if (!eventTypes.has(row.type)) throw `unknown type '${row.type}'`
	if (!row.chr) throw 'chr missing'
	if (!row.isoform) throw 'isoform missing'
	const event: SampleSpliceEvent = {
		gene: row.gene,
		priority: toFlag(row, 'priority'),
		type: row.type as SampleSpliceEvent['type'],
		chr: row.chr,
		start: toInteger(row, 'start'),
		stop: toInteger(row, 'stop'),
		strand: row.strand || '',
		isoform: row.isoform,
		defaultIsoform: toFlag(row, 'defaultIsoform'),
		annotated: toFlag(row, 'annotated'),
		reads: toInteger(row, 'reads'),
		pct: toNumber(row, 'pct'),
		cohortCount: toInteger(row, 'cohortCount')
	}
	if (row.skippedExons) {
		event.skippedExons = row.skippedExons.split(',').map(Number)
		if (!event.skippedExons.every(n => Number.isInteger(n) && n > 0)) throw 'skippedExons is not a list of exon numbers'
	}
	if (row.siteDistance) event.siteDistance = toInteger(row, 'siteDistance')
	if (row.siteIn) {
		if (row.siteIn != 'exon' && row.siteIn != 'intron') throw 'siteIn is not exon or intron'
		event.siteIn = row.siteIn
	}
	if (row.inFrame) event.inFrame = toFlag(row, 'inFrame')
	if (row.variant) {
		event.variant = {
			name: row.variant,
			pos: toInteger(row, 'variantPos'),
			distance: toInteger(row, 'variantDistance')
		}
		if (row.variantClass) event.variant.class = row.variantClass
	}
	return event
}

function toFlag(row: { [column: string]: string }, column: string): boolean {
	if (row[column] != '1' && row[column] != '0') throw `${column} is not 1 or 0`
	return row[column] == '1'
}

function toNumber(row: { [column: string]: string }, column: string): number {
	const n = row[column] ? Number(row[column]) : NaN
	if (!Number.isFinite(n)) throw `${column} is not a number`
	return n
}

function toInteger(row: { [column: string]: string }, column: string): number {
	const n = toNumber(row, column)
	if (!Number.isInteger(n)) throw `${column} is not an integer`
	return n
}
