import tape from 'tape'
import {
	computeTypes,
	getColumn,
	getJunctionData,
	removeIRtype,
	validate_query_junction,
	maxJunctionRegion
} from '../validate.js'

tape('\n', test => {
	test.comment('-***- junction/validate specs -***-')
	test.end()
})

tape('computeTypes: canonical and event types', test => {
	const junction = {
		canonical: true,
		events: [{ type: 'exon_skip' }, { type: 'alt_donor' }, { type: 'exon_skip' }]
	}

	const types = computeTypes(junction, new Set())

	test.deepEqual(types, ['canonical', 'exon_skip', 'alt_donor'], 'returns canonical and unique event types')
	test.equal(junction.canonical, undefined, 'removes canonical from the junction info object')
	test.end()
})

tape('computeTypes: hidden types are excluded', test => {
	const junction = {
		canonical: true,
		events: [{ type: 'exon_skip' }, { type: 'alt_acceptor' }]
	}

	const types = computeTypes(junction, new Set(['canonical', 'alt_acceptor']))

	test.deepEqual(types, ['exon_skip'], 'omits hidden canonical and event types')
	test.equal(junction.canonical, undefined, 'removes canonical even when hidden')
	test.end()
})

tape('computeTypes: no events and non-canonical junction', test => {
	{
		const junction = {}
		const types = computeTypes(junction, new Set())
		test.deepEqual(types, ['na'], 'returns na when the junction is not canonical and has no events')
	}
	{
		const junction = {}
		const types = computeTypes(junction, new Set(['na']))
		test.deepEqual(types, [], 'returns no visible types when na is hidden')
	}
	test.end()
})

tape('computeTypes: event type must be a string', test => {
	const junction = {
		events: [{ type: 'exon_skip' }, {}]
	}

	test.throws(() => computeTypes(junction, new Set()), /event\.type missing/, 'throws when an event type is missing')
	test.end()
})

tape('computeTypes: intron retention', test => {
	{
		const junction = { canonical: true, events: [{ type: 'IR', intron: { start: 11, stop: 20 } }] }
		test.deepEqual(computeTypes(junction, new Set()), ['canonical', 'IR'], 'lists IR after canonical')
	}
	{
		const junction = { events: [{ type: 'IR' }] }
		test.deepEqual(computeTypes(junction, new Set()), ['na', 'IR'], 'a non-canonical junction with only IR is also na')
	}
	{
		const junction = { events: [{ type: 'IR' }] }
		test.deepEqual(computeTypes(junction, new Set(['IR'])), ['na'], 'remains na when IR is hidden')
		test.equal((junction as any).events, undefined, 'removes the hidden IR event')
	}
	{
		const junction = { events: [{ type: 'IR' }] }
		test.deepEqual(computeTypes(junction, new Set(['na'])), ['IR'], 'is only IR when na is hidden')
	}
	{
		const junction = { events: [{ type: 'a5ss' }, { type: 'IR' }] }
		test.deepEqual(computeTypes(junction, new Set()), ['a5ss', 'IR'], 'is not na with another event')
	}
	{
		const junction = { events: [{ type: 'a5ss' }, { type: 'IR' }] }
		test.deepEqual(computeTypes(junction, new Set(['a5ss'])), ['IR'], 'is not na when the other event is hidden')
	}
	test.end()
})

tape('removeIRtype', test => {
	{
		const j: any = { types: ['canonical', 'a5ss', 'IR'], info: { events: [{ type: 'a5ss' }, { type: 'IR' }] } }
		removeIRtype(j)
		test.deepEqual(j.types, ['canonical', 'a5ss'], 'removes IR from types')
		test.deepEqual(j.info.events, [{ type: 'a5ss' }], 'removes the IR event')
	}
	{
		const j: any = { types: ['na', 'IR'], info: { events: [{ type: 'IR' }] } }
		removeIRtype(j)
		test.deepEqual(j.types, ['na'], 'leaves na')
		test.equal(j.info.events, undefined, 'removes events when none is left')
	}
	test.end()
})

tape('getJunctionData: reformats sn2rc for termdb.matrix', async test => {
	const tw = {
		$id: 'junction-1',
		term: { type: 'junction', chr: 'chr1', start: 100, stop: 200, strand: '+' },
		q: { readcountCutoff: 3 }
	}
	const result = await getJunctionData(
		{ terms: [tw], filter: { type: 'tvslst', lst: [] }, sampleTypes: [1], sampleName: 'S1' },
		async (query, keepList) => {
			test.deepEqual(query.sampleTypes, [1], 'passes request sample types to listJunctions')
			test.deepEqual(query.rglst, [{ chr: 'chr1', start: 100, stop: 200 }], 'queries the junction region')
			test.equal(query.readcountCutoff, 3, 'passes the term read-count cutoff')
			test.equal(query.sampleName, undefined, 'does not read the junction of one sample of the request')
			test.deepEqual(keepList, [{ start: 100, stop: 200, strand: '+' }], 'limits results to the selected junction')
			return {
				junctions: [{ start: 100, stop: 200, strand: '+', sn2rc: new Map([[1, 12]]) }]
			}
		},
		{ sampleId2Type: new Map([[1, 1]]) }
	)
	test.deepEqual({ ...result.term2sample2value.get('junction-1') }, { 1: 12 }, 'returns sample-to-count values')
	test.end()
})

tape('getJunctionData: keeps the samples of the sample types chosen for each term', async test => {
	const makeDs = (sampleId2Type: Map<any, number>) => ({
		sampleId2Type,
		cohort: {
			termdb: {
				sampleTypes: {
					1: { name: 'patient', parent_id: null },
					2: { name: 'diagnosis sample', parent_id: 1 },
					3: { name: 'relapse sample', parent_id: 1 }
				}
			}
		}
	})
	const junction = { type: 'junction', chr: 'chr1', start: 100, stop: 200, strand: '+' }
	const listJunctionsOf = (sn2rc: Map<any, number>) => async () => ({
		junctions: [{ start: 100, stop: 200, strand: '+', sn2rc }]
	})
	const ds = makeDs(
		new Map([
			[1, 2],
			[2, 3],
			[3, 2]
		])
	)
	const listJunctions = listJunctionsOf(
		new Map([
			[1, 5],
			[2, 7],
			[3, 9],
			// a sample without a sample type, which only a term without sample types reads
			[4, 1]
		])
	)
	const result = await getJunctionData(
		{
			terms: [
				{ $id: 'all', term: junction },
				{ $id: 'diagnosis', term: { ...junction, sampleTypes: [2] } },
				{ $id: 'relapse', term: { ...junction, sampleTypes: [3] } },
				{ $id: 'emptyTypes', term: { ...junction, sampleTypes: [] } }
			]
		},
		listJunctions,
		ds
	)
	test.deepEqual(
		{ ...result.term2sample2value.get('all') },
		{ 1: 5, 2: 7, 3: 9, 4: 1 },
		'a term without sample types reads every sample'
	)
	test.deepEqual({ ...result.term2sample2value.get('diagnosis') }, { 1: 5, 3: 9 }, 'a term reads only its sample types')
	test.deepEqual({ ...result.term2sample2value.get('relapse') }, { 2: 7 }, 'a second term selects its own sample types')
	test.deepEqual(
		{ ...result.term2sample2value.get('emptyTypes') },
		{ ...result.term2sample2value.get('all') },
		'empty sample types keep all source values'
	)

	// sample ids that are strings, as on a dataset keyed by case uuid
	const uuids = await getJunctionData(
		{ terms: [{ $id: 'd', term: { ...junction, sampleTypes: [2] } }] },
		listJunctionsOf(
			new Map([
				['uuid-a', 5],
				['uuid-b', 7]
			])
		),
		makeDs(
			new Map([
				['uuid-a', 2],
				['uuid-b', 3]
			])
		)
	)
	test.deepEqual({ ...uuids.term2sample2value.get('d') }, { 'uuid-a': 5 }, 'matches string sample ids as they are')
	const filteredSamples = await getJunctionData(
		{
			terms: [{ $id: 'd', term: junction }],
			filter: { type: 'tvslst', lst: [{ type: 'tvs', tvs: { term: { id: 'status' } } }] }
		},
		listJunctionsOf(
			new Map([
				[1, 5],
				[2, 7]
			])
		),
		{ cohort: { termdb: { filterSamples: async () => new Set([1]) } } }
	)
	test.deepEqual(
		{ ...filteredSamples.term2sample2value.get('d') },
		{ 1: 5 },
		'request filtering compares object keys with numeric sample IDs'
	)

	test.end()
})

/* test/tp/files/hg38/junction/test.junction.gz, of samples S1-S4, holds a junction:
- 1000-2000, canonical with IR: IR ratio in every sample, one of which has a read count of 5
- 3000-4000, canonical with a5ss and IR: IR ratio in 2 samples, after the value of a5ss
- 5000-6000, with only IR and no IR ratio in any sample, of the highest read count, 40
- 7000-8000, canonical with IR: IR ratio in 1 sample
*/
async function getJunctionQuery(dsExtra = {}) {
	const ds: any = { label: 'test', queries: { junction: { file: 'files/hg38/junction/test.junction.gz' } }, ...dsExtra }
	const genome = { chrlookup: { CHR17: { name: 'chr17', len: 83257441 } } }
	await validate_query_junction(ds, genome)
	return ds.queries.junction
}
async function listJunctions(q, param = {}) {
	const result = await q.listJunctions({ rglst: [{ chr: 'chr17', start: 0, stop: 10000 }], ...param })
	return {
		maxReadCount: result.maxReadCount,
		totalCount: result.totalCount,
		byStart: new Map(result.junctions.map(j => [j.start, j]))
	}
}

tape('listJunctions: intron retention', async test => {
	const q = await getJunctionQuery()
	{
		const { byStart, maxReadCount, totalCount } = await listJunctions(q)
		test.equal(totalCount, 4, 'counts every junction in the file')
		const a: any = byStart.get(1000)
		test.deepEqual(a.types, ['canonical', 'IR'], 'lists IR in types')
		test.equal(a.IR.sampleCount, 4, 'counts the samples with an IR ratio')
		test.ok(Math.abs(a.IR.medianRatio - 0.3) < 1e-9, 'median of an even number of IR ratios')
		test.equal(a.sampleCount, 4, 'counts the samples of the junction')
		const b: any = byStart.get(3000)
		test.deepEqual(b.IR, { sampleCount: 2, medianRatio: 0.4 }, 'reads the IR ratio after the value of another event')
		const c: any = byStart.get(5000)
		test.deepEqual(c.types, ['na'], 'removes IR from types when no sample has an IR ratio')
		test.equal(c.IR, undefined, 'has no IR summary then')
		test.equal(c.info.events, undefined, 'removes the IR event then')
		const d: any = byStart.get(7000)
		test.deepEqual(d.IR, { sampleCount: 1, medianRatio: 0.25 }, 'the median of one IR ratio is that ratio')
		test.equal(maxReadCount, 40, 'max read count of all junctions')
	}
	{
		const { byStart, totalCount } = await listJunctions(q, { readcountCutoff: 10 })
		test.equal(totalCount, 4, 'the total count includes a junction skipped by the read count cutoff')
		const a: any = byStart.get(1000)
		test.deepEqual(
			a.IR,
			{ sampleCount: 3, medianRatio: 0.2 },
			'counts the IR ratio of a sample only when its read count passes the cutoff'
		)
		test.equal(byStart.get(3000), undefined, 'skips a junction with no sample passing the cutoff')
	}
	{
		const { byStart } = await listJunctions(q, { hiddenTypes: 'a5ss' })
		const b: any = byStart.get(3000)
		test.deepEqual(b.types, ['canonical', 'IR'], 'a5ss is hidden')
		test.deepEqual(b.IR, { sampleCount: 2, medianRatio: 0.4 }, 'still reads the IR ratio of each sample at its place')
	}
	{
		const { byStart } = await listJunctions(q, { hiddenTypes: 'IR' })
		for (const j of byStart.values() as any) {
			if (j.types.includes('IR') || j.IR) test.fail(`a junction at ${j.start} has IR while IR is hidden`)
		}
		test.deepEqual((byStart.get(5000) as any).types, ['na'], 'a junction with only IR is na')
	}
	{
		const { byStart, maxReadCount } = await listJunctions(q, { hiddenTypes: 'na' })
		test.equal(byStart.get(5000), undefined, 'skips a junction left with no type after removing IR')
		test.equal(maxReadCount, 30, 'the max read count is of the junctions returned')
	}
	test.end()
})

tape('listJunctions: passes sampleMapping with filter and filterObj', async test => {
	const seen: any[] = []
	// samples S1-S4 of the file are diagnosis samples (2) of patients (1), and 'sex' annotates patients
	const q = await getJunctionQuery({
		sampleId2Type: new Map(['S1', 'S2', 'S3', 'S4'].map(s => [s, 2])),
		cohort: {
			termdb: {
				hasSampleAncestry: true,
				term2SampleType: new Map([['sex', 1]]),
				sampleTypes: {
					1: { name: 'Patient', parent_id: null },
					2: { name: 'Diagnosis', parent_id: 1 }
				},
				filterSamples: async (fq: any) => {
					seen.push(fq)
					return new Set(['S1', 'S2'])
				}
			}
		}
	})
	const sex = { type: 'tvslst', join: '', in: true, lst: [{ type: 'tvs', tvs: { term: { id: 'sex' } } }] }
	const sampleMapping = 'parentToChildren'
	const byFilter = await listJunctions(q, { filter: sex, sampleMapping })
	const byFilterObj = await listJunctions(q, { filterObj: sex, sampleMapping })
	test.equal(seen[1].sampleMapping, seen[0].sampleMapping, 'passes the same mapping with filter and filterObj')
	test.equal(seen[1].sampleMapping, sampleMapping, 'passes the parent-to-child mapping direction')
	test.deepEqual(seen[1].filter, sex, 'filters samples by filterObj')
	test.equal((byFilterObj.byStart.get(1000) as any).sampleCount, 2, 'keeps the samples that filterObj passes')
	test.deepEqual(byFilterObj, byFilter, 'lists the same junctions as by filter')
	test.end()
})

tape('listJunctions: reads regions of at most maxJunctionRegion in total', async test => {
	const q = await getJunctionQuery()
	const { totalCount } = await listJunctions(q, { rglst: [{ chr: 'chr17', start: 0, stop: maxJunctionRegion }] })
	test.equal(totalCount, 4, 'reads a region of maxJunctionRegion')
	const half = maxJunctionRegion / 2
	for (const [rglst, what] of [
		[[{ chr: 'chr17', start: 0, stop: maxJunctionRegion + 1 }], 'a region over maxJunctionRegion'],
		[
			[
				{ chr: 'chr17', start: 0, stop: half },
				{ chr: 'chr17', start: maxJunctionRegion, stop: maxJunctionRegion + half + 1 }
			],
			'regions over maxJunctionRegion in total'
		]
	] as [any[], string][]) {
		try {
			await q.listJunctions({ rglst })
			test.fail(`should throw for ${what}`)
		} catch (e: any) {
			test.equal(e.message, `Zoom in to under ${maxJunctionRegion / 1e6} Mb to show junctions`, `throws for ${what}`)
		}
	}
	test.end()
})

tape('listJunctions: the junctions of one sample', async test => {
	const q = await getJunctionQuery()
	{
		// S3 has the junction at 1000 only
		const { byStart, maxReadCount, totalCount } = await listJunctions(q, { sampleName: 'S3' })
		test.deepEqual([...byStart.keys()], [1000], 'lists the junctions that the sample has')
		test.equal(totalCount, 1, 'the total count is of the junctions of the sample')
		const a: any = byStart.get(1000)
		test.deepEqual(
			[a.sampleCount, a.medianReadCount, a.sampleName, a.readcountBoxplot],
			[1, 5, 'S3', undefined],
			'a junction is of one sample, at its read count and with its name'
		)
		test.deepEqual(a.IR, { sampleCount: 1, medianRatio: 0.9 }, 'the IR ratio is that of the sample')
		test.equal(maxReadCount, 5, 'the max read count is of the sample')
	}
	{
		const { byStart, maxReadCount } = await listJunctions(q, { sampleName: 'S2' })
		test.deepEqual(
			[...byStart.values()].map((j: any) => [j.start, j.medianReadCount]),
			[
				[1000, 20],
				[3000, 6],
				[5000, 7],
				[7000, 3]
			],
			'the read counts of another sample'
		)
		test.equal(maxReadCount, 20, 'the max read count is not of the other samples')
		test.deepEqual(
			(byStart.get(3000) as any).types,
			['canonical', 'a5ss'],
			'a junction whose intron the sample does not retain has no IR type'
		)
	}
	{
		// S4 is the last column of the file, blank in the lines of two junctions
		const { byStart, totalCount } = await listJunctions(q, { sampleName: 'S4' })
		test.deepEqual(
			[...byStart.values()].map((j: any) => [j.start, j.medianReadCount]),
			[
				[1000, 30],
				[3000, 9]
			],
			'the read counts of the sample of the last column'
		)
		test.equal(totalCount, 2, 'not counting the junctions that it does not have')
	}
	{
		const { byStart, totalCount } = await listJunctions(q, { sampleName: 'S2', readcountCutoff: 5 })
		test.deepEqual([...byStart.keys()], [1000, 3000, 5000], 'skips a junction of the sample below the cutoff')
		test.equal(totalCount, 4, 'the total count includes it')
	}
	{
		const result = await q.listJunctions({ rglst: [{ chr: 'chr17', start: 0, stop: 10000 }], sampleName: 'S3' }, [
			{ start: 1000, stop: 2000, strand: '+' },
			{ start: 3000, stop: 4000, strand: '+' }
		])
		test.deepEqual(
			result.junctions.map((j: any) => [j.start, [...j.sn2rc]]),
			[
				[1000, [['S3', 5]]],
				[3000, []]
			],
			'with keepLst, each junction listed has the read count of the sample, or none'
		)
	}
	for (const [param, message, what] of [
		[{ sampleName: 'S9' }, 'no junction data for this sample', 'a sample that is not in the file'],
		[{ sampleName: '' }, 'sampleName must be a non-empty string', 'a blank sample name'],
		[{ sampleName: ['S1'] }, 'sampleName must be a non-empty string', 'a sample name that is not a string']
	] as [any, string, string][]) {
		try {
			await listJunctions(q, param)
			test.fail(`should throw for ${what}`)
		} catch (e: any) {
			test.equal(e.message, message, `throws for ${what}`)
		}
	}
	try {
		await q.listJunctions({ rglst: [{ chr: 'chr17', start: 0, stop: 10000 }], sampleName: 'S1' }, undefined, {
			groupOf: new Map(),
			names: ['a', 'b']
		})
		test.fail('should throw for a group test')
	} catch (e: any) {
		test.equal(e.message, 'sampleName cannot be used with groupTw', 'throws for a group test')
	}
	test.end()
})

tape('getColumn: the value of a column of a line', test => {
	const line = 'chr17\t1000\t2000\t+\t{"canonical":1}\t10;0.2\t\t5;0.9'
	const columns = line.split('\t')
	test.deepEqual(
		columns.map((_, i) => getColumn(line, i)),
		columns,
		'reads each column as splitting the line does, from the first to the last'
	)
	test.equal(getColumn(line, 6), '', 'a blank column is blank')
	test.equal(getColumn(line + '\t', 8), '', 'as is a blank last column')
	test.equal(getColumn(line, 8), '', 'and a column that the line does not have')
	test.equal(getColumn('', 0), '', 'a blank line has a blank first column')
	test.end()
})

tape('listJunctions: one sample, with a filter and with sample ids', async test => {
	{
		// the filter of the request passes S1 and S2
		const q = await getJunctionQuery({ cohort: { termdb: { filterSamples: async () => new Set(['S1', 'S2']) } } })
		const filter = { type: 'tvslst', join: '', in: true, lst: [{ type: 'tvs', tvs: { term: { id: 'sex' } } }] }
		const passed = await listJunctions(q, { sampleName: 'S2', filter })
		test.equal(passed.byStart.size, 4, 'lists the junctions of a sample that the filter passes')
		const result = await q.listJunctions({ rglst: [{ chr: 'chr17', start: 0, stop: 10000 }], sampleName: 'S3', filter })
		test.deepEqual(result, { junctions: [], maxReadCount: 0 }, 'and none of a sample that it leaves out')
	}
	{
		// the samples of the file are known to the dataset by integer id
		const ids = new Map([
			['S1', 1],
			['S2', 2],
			['S3', 3],
			['S4', 4]
		])
		const names = new Map([...ids].map(([name, id]) => [id, name]))
		const q = await getJunctionQuery({
			cohort: {
				termdb: { q: { sampleName2id: (n: string) => ids.get(n), id2sampleName: (i: number) => names.get(i) } }
			}
		})
		const { byStart } = await listJunctions(q, { sampleName: 'S3' })
		test.deepEqual(
			[...byStart.values()].map((j: any) => [j.start, j.medianReadCount, j.sampleName]),
			[[1000, 5, 'S3']],
			'finds the sample by name, and names it'
		)
		try {
			await listJunctions(q, { sampleName: 'S9' })
			test.fail('should throw for a sample that the dataset does not know')
		} catch (e: any) {
			test.equal(e.message, 'no junction data for this sample', 'throws for a sample that the dataset does not know')
		}
		// a name of digits is a number in a GET request: it is a name, not the id of a sample
		try {
			await listJunctions(q, { sampleName: 3 })
			test.fail('should throw for the id of a sample as its name')
		} catch (e: any) {
			test.equal(e.message, 'no junction data for this sample', 'does not take the id of a sample for its name')
		}
	}
	test.end()
})

tape('getJunctionData: IR ratio of a junction term of measure IR', async test => {
	const q = await getJunctionQuery()
	const term = { type: 'junction', chr: 'chr17', start: 3000, stop: 4000, strand: '+' }
	const get = async (terms: any[], param = {}) => (await q.get({ terms, ...param })).term2sample2value
	{
		const data = await get([
			{ $id: 'rc', term },
			{ $id: 'ir', term: { ...term, measure: 'IR' } }
		])
		test.deepEqual({ ...data.get('rc') }, { S1: 8, S2: 6, S4: 9 }, 'a term without measure reads the read counts')
		test.deepEqual(
			{ ...data.get('ir') },
			{ S1: 0.3, S2: 0, S4: 0.5 },
			'reads the IR ratio after the value of another event, 0 for a sample of the junction with none'
		)
	}
	{
		const data = await get([{ $id: 'ir', term: { ...term, start: 1000, stop: 2000, measure: 'IR' } }], {
			readcountCutoff: 10
		})
		test.deepEqual(
			{ ...data.get('ir') },
			{ S1: 0.2, S2: 0.4, S4: 0.1 },
			'reads the IR ratio of a sample only when its read count passes the cutoff'
		)
	}
	{
		const data = await get([{ $id: 'ir', term: { ...term, start: 5000, stop: 6000, measure: 'IR' } }])
		test.deepEqual(
			{ ...data.get('ir') },
			{ S1: 0, S2: 0 },
			'every sample of the junction has 0 when none retains the intron'
		)
	}
	{
		// a junction that is found, with read counts but no IR event, so listJunctions() gives no sn2ir
		const listJunctions = async () => ({
			junctions: [{ start: 100, stop: 200, strand: '+', sn2rc: new Map([['sample-1', 12]]) }]
		})
		const result = await getJunctionData(
			{
				terms: [
					{ $id: 'ir', term: { type: 'junction', chr: 'chr1', start: 100, stop: 200, strand: '+', measure: 'IR' } }
				]
			},
			listJunctions,
			{}
		)
		test.notOk(result.term2sample2value.has('ir'), 'omits a term with no IR ratio')
	}
	try {
		await get([{ $id: 'x', term: { ...term, measure: 'exonskip' } }])
		test.fail('should throw on an unsupported measure')
	} catch (e: any) {
		test.ok(
			String(e.message || e).includes("invalid junction term measure='exonskip'"),
			'throws on an unsupported measure'
		)
	}
	test.end()
})
