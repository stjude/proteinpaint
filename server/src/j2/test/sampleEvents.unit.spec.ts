import tape from 'tape'
import path from 'path'
import { setRoutes } from '@sjcrh/augen'
import { genomes } from '#src/initGenomesDs.js'
import serverconfig from '#src/serverconfig.js'
import * as sampleEvents from '../sampleEvents.ts'
import { parseSampleEvents, validRequest } from '../sampleEvents.ts'
import { validateSampleEventsQuery } from '../validate.ts'
import { listSpecPaths, unlistSpecPaths } from '#src/test/specPathList.js'

/*
Tests:
	the route is set up only when a mds3 ds has the per-sample event files
	validRequest(): the sample name, as a string
	validateSampleEventsQuery(): the folder must be given
	parseSampleEvents(): criteria and events of a file
	parseSampleEvents(): a file without events, and a file that is not an event file
	the route reads the file of the sample only when the request may read its data
	the route reads a file of the folder only, named by the sample
	the route answers without events for a sample that has no file
*/

const header = [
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
const criteriaLines = [
	'#format=sampleSpliceEvents/1',
	'#minReads=5',
	'#minPct=10',
	'#maxCohortCount=46',
	'#cohortSize=922',
	'#priorityGenes=Cancer Gene Census',
	'#variantWindow=30'
]
const rb1 =
	'RB1\t1\texonskip\tchr13\t48463834\t48465204\t+\tENST00000267163\t1\t22\t\t\t1\t0\t6\t12\t1\tX775_splice\tL\t48465112\t2'
const nsd2 = 'NSD2\t1\ta5ss\tchr4\t1900000\t1950000\t+\tENST00000508803\t0\t\t464\tintron\t0\t0\t244\t75.5\t3\t\t\t\t'
const other = 'GENEX\t0\ta3ss\tchr1\t100\t900\t-\tENSTX\t1\t\t12\texon\t\t1\t40\t33\t2\t\t\t\t'

function fileText(...rows: string[]) {
	return [...criteriaLines, header.join('\t'), ...rows].join('\n') + '\n'
}

// returns the route methods that augen sets up for the given genomes
function getMounted(_genomes) {
	for (const n in genomes) delete genomes[n]
	Object.assign(genomes, _genomes)
	const mounted: string[] = []
	const app = {}
	for (const method of ['get', 'post', 'put', 'delete']) app[method] = endpoint => mounted.push(method + ' ' + endpoint)
	try {
		setRoutes(app, [sampleEvents], { genomes })
	} finally {
		for (const n in genomes) delete genomes[n]
	}
	return mounted
}

/* calls the route for a ds with the files of `folder`; files: the text of each file by its path under the tp dir.
Returns the response, the HTTP status when set, and the paths that the route read */
async function callRoute(
	query: any,
	{ files = {}, canAccess = async () => true, ds }: { files?: any; canAccess?: any; ds?: any } = {}
) {
	const read: string[] = []
	const readFile = async (file: string) => {
		const rel = path.relative(serverconfig.tpmasterdir, file)
		read.push(rel)
		return files[rel]
	}
	ds = ds || { isMds3: true, queries: { junction: { sampleEvents: { folder: 'files/hg38/t/events' } } } }
	const handler = sampleEvents.init({ genomes: { hg38: { datasets: { T: ds } } } }, canAccess, readFile)
	let data, status
	await handler(
		{ query: { genome: 'hg38', dslabel: 'T', ...query } },
		{ send: d => (data = d), status: s => (status = s) }
	)
	return { data, status, read }
}

// the files that this spec requests, which no loaded genome or dataset declares
listSpecPaths('sampleEvents', ['files/hg38/t/events/'])

tape('\n', function (test) {
	test.comment('-***- j2/sampleEvents specs -***-')
	test.end()
})

tape('the route is set up only when a mds3 ds has the per-sample event files', test => {
	test.deepEqual(getMounted({}), [], 'should not set up the route when no genome is loaded')
	test.deepEqual(
		getMounted({ hg38: { datasets: { A: { isMds3: true, queries: { junction: {} } } } } }),
		[],
		'should not set up the route when a ds has junctions without the event files'
	)
	test.deepEqual(
		getMounted({
			hg38: { datasets: { A: { isMds3: true, queries: { junction: { sampleEvents: { folder: 'f' } } } } } }
		}).sort(),
		['get /termdb/junctions/sampleEvents', 'post /termdb/junctions/sampleEvents'],
		'should set up the GET and POST route when a mds3 ds has the event files'
	)
	test.end()
})

tape('validRequest(): the sample name, as a string', test => {
	test.deepEqual(
		validRequest({ genome: 'hg38', dslabel: 'T', sampleName: 'S1', other: 1 }),
		{ genome: 'hg38', dslabel: 'T', sampleName: 'S1' },
		'should keep the genome, dataset and sample name only'
	)
	test.equal(
		validRequest({ genome: 'hg38', dslabel: 'T', sampleName: 12 }).sampleName,
		'12',
		'should take an integer sample name as a string'
	)
	for (const sampleName of [undefined, '', ['S1', 'S2'], { a: 1 }, true])
		test.throws(
			() => validRequest({ genome: 'hg38', dslabel: 'T', sampleName }),
			`should reject sampleName=${JSON.stringify(sampleName)}`
		)
	test.end()
})

tape('validateSampleEventsQuery(): the folder must be given', test => {
	test.doesNotThrow(() => validateSampleEventsQuery({}), 'should accept a junction query without the event files')
	test.doesNotThrow(() => validateSampleEventsQuery({ sampleEvents: { folder: 'files/x' } }), 'should accept a folder')
	for (const sampleEvents of [{}, { folder: '' }, { folder: 1 }])
		test.throws(
			() => validateSampleEventsQuery({ sampleEvents }),
			/folder must be a non-empty string/,
			`should reject sampleEvents=${JSON.stringify(sampleEvents)}`
		)
	test.end()
})

tape('parseSampleEvents(): criteria and events of a file', test => {
	const { events, criteria } = parseSampleEvents(fileText(rb1, nsd2, other))
	test.deepEqual(
		criteria,
		{
			minReads: 5,
			minPct: 10,
			maxCohortCount: 46,
			cohortSize: 922,
			priorityGenes: 'Cancer Gene Census',
			variantWindow: 30
		},
		'should read the criteria of the #key=value lines, without the format'
	)
	test.deepEqual(
		events,
		[
			{
				gene: 'RB1',
				priority: true,
				type: 'exonskip',
				chr: 'chr13',
				start: 48463834,
				stop: 48465204,
				strand: '+',
				isoform: 'ENST00000267163',
				defaultIsoform: true,
				annotated: false,
				reads: 6,
				pct: 12,
				cohortCount: 1,
				skippedExons: [22],
				inFrame: true,
				variant: { name: 'X775_splice', pos: 48465112, distance: 2, class: 'L' }
			},
			{
				gene: 'NSD2',
				priority: true,
				type: 'a5ss',
				chr: 'chr4',
				start: 1900000,
				stop: 1950000,
				strand: '+',
				isoform: 'ENST00000508803',
				defaultIsoform: false,
				annotated: false,
				reads: 244,
				pct: 75.5,
				cohortCount: 3,
				siteDistance: 464,
				siteIn: 'intron',
				inFrame: false
			},
			{
				gene: 'GENEX',
				priority: false,
				type: 'a3ss',
				chr: 'chr1',
				start: 100,
				stop: 900,
				strand: '-',
				isoform: 'ENSTX',
				defaultIsoform: true,
				annotated: true,
				reads: 40,
				pct: 33,
				cohortCount: 2,
				siteDistance: 12,
				siteIn: 'exon'
			}
		],
		'should read the events in the order of the file, with the fields of their type, and no frame when unknown'
	)
	test.end()
})

tape('parseSampleEvents(): a file without events, and a file that is not an event file', test => {
	test.deepEqual(parseSampleEvents(fileText()).events, [], 'should have no events for a file of the header only')
	test.deepEqual(
		parseSampleEvents([criteriaLines[0], header.join('\t'), rb1].join('\n')).criteria,
		{},
		'should have no criteria for a file without the #key=value lines of criteria'
	)
	test.equal(
		parseSampleEvents(
			fileText(rb1)
				.replace('\tvariantDistance\n', '\tvariantDistance\tnote\n')
				.replace(/\t2\n$/, '\t2\tx\n')
		).events[0].variant?.distance,
		2,
		'should read a file that has another column'
	)
	const bad: [string, string, RegExp][] = [
		['an empty file', '', /header line missing/],
		['no format line', [header.join('\t'), rb1].join('\n'), /line 1: not a file of format sampleSpliceEvents\/1/],
		['another format', fileText(rb1).replace('Events/1', 'Events/2'), /line 8: not a file of format/],
		// e.g. a file cut short in its header line, which is not a sample without events
		[
			'a header of some columns',
			[criteriaLines[0], 'gene\tpriority'].join('\n'),
			/line 2: header without column type, chr, /
		],
		[
			'a header without a flag column',
			fileText(rb1).replace('\tannotated\t', '\tother\t'),
			/line 8: header without column annotated/
		],
		['a flag that is not 1 or 0', fileText(rb1.replace('RB1\t1\t', 'RB1\tyes\t')), /line 9: priority is not 1 or 0/],
		[
			'a blank flag',
			fileText(nsd2.replace('\tENST00000508803\t0\t', '\tENST00000508803\t\t')),
			/line 9: defaultIsoform/
		],
		[
			'an unknown site location',
			fileText(nsd2.replace('\tintron\t', '\tutr\t')),
			/line 9: siteIn is not exon or intron/
		],
		[
			'a frame that is not 1 or 0',
			fileText(rb1.replace('\t22\t\t\t1\t', '\t22\t\t\tyes\t')),
			/line 9: inFrame is not 1 or 0/
		],
		['a row of fewer fields', fileText('RB1\t1\texonskip'), /line 9: 3 fields, header has 21/],
		['an unknown type', fileText(rb1.replace('exonskip', 'IR')), /line 9: unknown type 'IR'/],
		['a start that is not an integer', fileText(rb1.replace('48463834', '1.5')), /line 9: start is not an integer/],
		['no read count', fileText(other.replace('\t40\t33\t', '\t\t33\t')), /line 9: reads is not a number/],
		['exons that are not numbers', fileText(rb1.replace('\t22\t', '\t22,x\t')), /line 9: skippedExons/],
		['a criterion that is not a number', fileText(rb1).replace('#minReads=5', '#minReads=five'), /line 2: minReads/]
	]
	for (const [name, text, message] of bad)
		test.throws(() => parseSampleEvents(text), message, `should reject a file with ${name}`)
	test.end()
})

tape('the route reads the file of the sample only when the request may read its data', async test => {
	const files = { 'files/hg38/t/events/S1': fileText(rb1) }
	const asked: any[] = []
	{
		const canAccess = async (req: any) => (asked.push(req.query.sampleName), true)
		const { data, status, read } = await callRoute({ sampleName: 'S1' }, { files, canAccess })
		test.deepEqual(asked, ['S1'], 'should ask whether the request may read the sample')
		test.deepEqual(read, ['files/hg38/t/events/S1'], 'should read the file of the sample in the folder')
		test.equal(data.events?.[0]?.gene, 'RB1', 'should respond with the events of the file')
		test.equal(data.criteria?.cohortSize, 922, 'should respond with the criteria of the file')
		test.equal(status, undefined, 'should not set an HTTP status')
	}
	{
		const { data, status, read } = await callRoute({ sampleName: 'S1' }, { files, canAccess: async () => false })
		test.deepEqual(read, [], 'should not read the file when the request may not read the sample')
		test.equal(data.status, 401, 'should respond with a 401 error')
		test.equal(status, 401, 'should set the HTTP status to 401')
		test.notOk(data.events, 'should respond without events')
	}
	{
		const { data, read } = await callRoute(
			{ sampleName: 'S1' },
			{ files, ds: { isMds3: true, queries: { junction: {} } } }
		)
		test.equal(data.error, 'not supported on this dataset', 'should reject a dataset without the event files')
		test.deepEqual(read, [], 'should not read a file for such a dataset')
	}
	{
		const { data } = await callRoute({ sampleName: 'S1' }, { files: { 'files/hg38/t/events/S1': 'gene\nRB1\tx' } })
		test.equal(
			data.error,
			'line 1: not a file of format sampleSpliceEvents/1',
			'should respond with the error of a file that is not valid'
		)
	}
	test.end()
})

tape('the route reads a file of the folder only, named by the sample', async test => {
	for (const sampleName of ['../S1', '..', 'a/b', 'a\\b', '/etc/passwd', '.', 'S 1']) {
		const { data, read } = await callRoute({ sampleName })
		test.ok(data.error, `should reject sampleName='${sampleName}'`)
		test.deepEqual(read, [], `should not read a file for sampleName='${sampleName}'`)
	}
	test.end()
})

tape('the route answers without events for a sample that has no file', async test => {
	const { data, status, read } = await callRoute({ sampleName: 'S2' })
	test.deepEqual(read, ['files/hg38/t/events/S2'], 'should look for the file of the sample')
	test.deepEqual(data, {}, 'should respond without events, criteria or error')
	test.equal(status, undefined, 'should not set an HTTP status')
	test.end()
})

unlistSpecPaths('sampleEvents')
