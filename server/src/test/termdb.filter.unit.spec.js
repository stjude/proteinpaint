/*
test sections:

simple filter
nested filter
dt term filter requests read depth only when its tvs carries a maf filter
invalid filter term
*/
import tape from 'tape'
import Database from 'better-sqlite3'
import { sql, guardDb } from '../sql.ts'
import { getFilterCTEs } from '../termdb.filter.js'
import { get_samples } from '../termdb.sql.js'
import { init } from './load.testds.js'
import { server_init_db_queries } from '../termdb.server.init.ts'

tape('\n', function (test) {
	test.comment('-***- src/termdb.filter specs -***-')
	test.end()
})

let tdb

tape('non-dictionary numeric filters consume getter-mapped target values', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		INSERT INTO sampleidmap VALUES (10, 1), (20, 2), (30, 3);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (30, 10, 1);
	`)
	const ds = {
		queries: {},
		cohort: {
			db: { connection },
			termdb: { sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 1 } } }
		}
	}
	try {
		for (const type of [
			'geneExpression',
			'isoformExpression',
			'metaboliteIntensity',
			'proteomeAbundance',
			'ssGSEA',
			'dnaMethylation',
			'junction',
			'pseudobulk',
			'ligandReceptor'
		]) {
			let args
			const getter = {
				get: async param => {
					args = param
					return { term2sample2value: new Map([['xx', { 10: 6 }]]) }
				}
			}
			if (type === 'proteomeAbundance') ds.queries.proteome = getter
			else if (type === 'pseudobulk') ds.queries.singleCell = { pseudobulk: getter }
			else if (type === 'ligandReceptor') ds.queries.singleCell = { LR: getter }
			else ds.queries[type] = getter
			const filter = {
				type: 'tvslst',
				in: true,
				lst: [
					{
						type: 'tvs',
						tvs: {
							term: { type, sampleTypes: [2] },
							ranges: [{ start: 5, startinclusive: true, stopunbounded: true }]
						}
					}
				]
			}
			const cte = await getFilterCTEs(filter, ds, 'childrenToParent', [1])
			t.deepEqual(args.sampleTypes, [1], `${type}: getter receives target types`)
			const rows = connection.prepare(sql`WITH ${cte.filters} SELECT sample FROM ${sql.id(cte.CTEname)}`).all()
			t.deepEqual(
				rows.map(row => row.sample),
				[10],
				`${type}: filter uses parent target types`
			)
		}
	} finally {
		connection.close()
	}
	t.end()
})

tape('filter sample mapping: maps both directions and preserves unmapped samples', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		INSERT INTO sampleidmap VALUES (10, 1), (20, 2), (30, 3), (40, 2);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (30, 10, 1), (40, 10, 1);
		INSERT INTO anno_categorical VALUES (10, 'parent', 'P'), (20, 'child', 'C'), (40, 'child', 'C');
	`)
	const ds = {
		cohort: {
			db: { connection },
			termdb: { sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 1 } } }
		}
	}
	try {
		for (const [id, type, value, mapping, targetTypes, expected] of [
			['parent', 1, 'P', 'parentToChildren', [2], [20, 40]],
			['child', 2, 'C', 'childrenToParent', [1], [10]],
			['child', 2, 'C', undefined, [1], [20, 40]],
			['child', 2, 'C', 'parentToChildren', [2], [20, 40]],
			['parent', 1, 'P', 'parentToChildren', [], [10]],
			['child', 2, 'C', 'childrenToParent', [3], [20, 40]]
		]) {
			const filter = {
				type: 'tvslst',
				in: true,
				lst: [
					{
						type: 'tvs',
						tvs: {
							term: { id, name: id, type: 'categorical', sampleTypes: [type] },
							values: [{ key: value }]
						}
					}
				]
			}
			const cte = await getFilterCTEs(filter, ds, mapping, targetTypes)
			const rows = connection
				.prepare(sql`WITH ${cte.filters} SELECT sample FROM ${sql.id(cte.CTEname)} ORDER BY sample`)
				.all()
			t.deepEqual(
				rows.map(row => row.sample),
				expected,
				`${id}: ${mapping} targeting ${targetTypes}`
			)
		}
	} finally {
		connection.close()
	}
	t.end()
})

tape('filter sample mapping: a term of the target type and of a type above it keeps its own samples', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	// parent 10 > children 20 and 40; parent 11 > child 50
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		INSERT INTO sampleidmap VALUES (10, 1), (11, 1), (20, 2), (40, 2), (50, 2);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (40, 10, 1), (50, 11, 1);
		INSERT INTO anno_categorical VALUES (10, 'mixed', 'M'), (50, 'mixed', 'M');
	`)
	const ds = {
		cohort: { db: { connection }, termdb: { sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } } } }
	}
	try {
		for (const [sampleTypes, mapping, targetTypes, expected, label] of [
			[[1, 2], 'parentToChildren', [2], [20, 40, 50], 'the children of a parent, and a child with its own value'],
			[[1, 2], 'childrenToParent', [1], [10, 11], 'a parent with its own value, and the parent of a child'],
			[[1], 'parentToChildren', [2], [20, 40], 'a term of the parent type only is mapped as before'],
			[[1, 2], undefined, [2], [10, 50], 'no sample is mapped without a mapping']
		]) {
			const filter = {
				type: 'tvslst',
				in: true,
				lst: [
					{
						type: 'tvs',
						tvs: { term: { id: 'mixed', name: 'mixed', type: 'categorical', sampleTypes }, values: [{ key: 'M' }] }
					}
				]
			}
			const cte = await getFilterCTEs(filter, ds, mapping, targetTypes)
			const rows = connection
				.prepare(sql`WITH ${cte.filters} SELECT sample FROM ${sql.id(cte.CTEname)} ORDER BY sample`)
				.all()
			t.deepEqual(
				rows.map(row => row.sample),
				expected,
				label
			)
		}
	} finally {
		connection.close()
	}
	t.end()
})

tape('filter sample mapping: a sample with its own value is kept by that value only', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	// parent 10 > children 20 and 40; parent 11 > child 50. Sample 20 and its parent have different values, as
	// sample 50 and its parent; sample 40 has no value of its own
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		CREATE TABLE anno_float (sample INTEGER, term_id TEXT, value REAL);
		INSERT INTO sampleidmap VALUES (10, 1), (11, 1), (20, 2), (40, 2), (50, 2);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (40, 10, 1), (50, 11, 1);
		INSERT INTO anno_categorical VALUES (10, 'mixed', 'A'), (20, 'mixed', 'B'), (11, 'mixed', 'B'), (50, 'mixed', 'A');
		INSERT INTO anno_float VALUES (10, 'num', 5), (20, 'num', 50), (11, 'num', 50), (50, 'num', 5);
	`)
	const ds = {
		cohort: {
			db: { connection },
			termdb: {
				sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } },
				q: { termjsonByOneid: id => ({ id, type: 'float' }) }
			}
		}
	}
	const categoricalTvs = (sampleTypes, isnot) => ({
		term: { id: 'mixed', name: 'mixed', type: 'categorical', sampleTypes },
		values: [{ key: 'A' }],
		isnot
	})
	const numericTvs = sampleTypes => ({
		term: { id: 'num', name: 'num', type: 'float', sampleTypes },
		ranges: [{ startunbounded: true, stop: 10 }]
	})
	try {
		for (const [tvs, mapping, targetTypes, expected, label] of [
			[
				categoricalTvs([1, 2]),
				'parentToChildren',
				[2],
				[40, 50],
				'a child with another value is not kept for its parent'
			],
			[categoricalTvs([1, 2]), 'childrenToParent', [1], [10], 'a parent with another value is not kept for its child'],
			[categoricalTvs([1, 2], true), 'parentToChildren', [2], [20], 'a negated filter keeps a child by its own value'],
			[categoricalTvs([1]), 'parentToChildren', [2], [20, 40], 'a term of the parent type only is mapped as before'],
			[numericTvs([1, 2]), 'parentToChildren', [2], [40, 50], 'a child with a value out of range is not kept'],
			[numericTvs([1, 2]), 'childrenToParent', [1], [10], 'a parent with a value out of range is not kept']
		]) {
			const filter = { type: 'tvslst', in: true, lst: [{ type: 'tvs', tvs }] }
			const cte = await getFilterCTEs(filter, ds, mapping, targetTypes)
			const rows = connection
				.prepare(sql`WITH ${cte.filters} SELECT sample FROM ${sql.id(cte.CTEname)} ORDER BY sample`)
				.all()
			t.deepEqual(
				rows.map(row => row.sample),
				expected,
				label
			)
		}
	} finally {
		connection.close()
	}
	t.end()
})

tape('get_samples resolves sample mapping for filter-only SQL callers', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, name TEXT, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		CREATE TABLE anno_categorical (sample INTEGER, term_id TEXT, value TEXT);
		INSERT INTO sampleidmap VALUES (10, 'P1', 1), (20, 'S1', 2), (30, 'S2', 2);
		INSERT INTO sample_ancestry VALUES (20, 10, 1), (30, 10, 1);
		INSERT INTO anno_categorical VALUES (10, 'parent', 'P'), (20, 'child', 'C');
	`)
	const ds = {
		cohort: {
			db: { connection },
			termdb: {
				hasSampleAncestry: true,
				sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } }
			}
		}
	}
	const filter = {
		type: 'tvslst',
		in: true,
		join: 'and',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: { id: 'parent', name: 'Parent', type: 'categorical', sampleTypes: [1] },
					values: [{ key: 'P' }]
				}
			},
			{
				type: 'tvs',
				tvs: {
					term: { id: 'child', name: 'Child', type: 'categorical', sampleTypes: [2] },
					values: [{ key: 'C' }]
				}
			}
		]
	}
	const q = { filter }
	try {
		const samples = await get_samples(q, ds)
		t.deepEqual(
			samples.map(sample => sample.id),
			[20],
			'intersects parent and child filters at child level'
		)
		t.equal(q.sampleMapping, 'parentToChildren', 'infers parent-to-child mapping')
		t.deepEqual(q.sampleTypes, [2], 'targets the child sample type')
	} finally {
		connection.close()
	}
	t.end()
})

tape('non-dictionary collection filters map source IDs after computing fractions', async t => {
	const connection = guardDb(new Database(':memory:'), 'off')
	connection.exec(`
		CREATE TABLE sampleidmap (id INTEGER, sample_type INTEGER);
		CREATE TABLE sample_ancestry (sample_id INTEGER, ancestor_id INTEGER, distance INTEGER);
		INSERT INTO sampleidmap VALUES (10, 1), (20, 2);
		INSERT INTO sample_ancestry VALUES (20, 10, 1);
	`)
	try {
		for (const [sampleMapping, sourceType, targetType, sourceId, expectedId] of [
			['childrenToParent', 2, 1, 20, 10],
			['parentToChildren', 1, 2, 10, 20]
		]) {
			const ds = {
				cohort: {
					db: { connection },
					termdb: { sampleTypes: { 1: { parent_id: null }, 2: { parent_id: 1 } } }
				},
				queries: {
					isoformExpression: {
						get: async param => {
							t.equal(param.sampleMapping, undefined, 'member getter receives no mapping direction')
							t.equal(param.sampleTypes, undefined, 'member getter receives no target types')
							t.ok(
								param.terms.every(tw => tw.term.sampleTypes[0] === sourceType),
								'members retain source types'
							)
							return {
								term2sample2value: new Map(param.terms.map(tw => [tw.$id, { [sourceId]: 5 }]))
							}
						}
					}
				}
			}
			const term = {
				type: 'termCollection',
				memberType: 'numeric',
				sampleTypes: [sourceType],
				termlst: ['a', 'b'].map(id => ({
					id,
					name: id,
					type: 'isoformExpression',
					isoform: id,
					sampleTypes: [sourceType]
				})),
				numerators: ['a'],
				denominators: ['a', 'b']
			}
			const cte = await getFilterCTEs(
				{
					type: 'tvslst',
					in: true,
					lst: [{ type: 'tvs', tvs: { term, ranges: [{ start: 0.4, stop: 0.6 }] } }]
				},
				ds,
				sampleMapping,
				[targetType]
			)
			const rows = connection.prepare(sql`WITH ${cte.filters} SELECT sample FROM ${sql.id(cte.CTEname)}`).all()
			t.deepEqual(
				rows.map(row => row.sample),
				[expectedId],
				'collection filters map selected source IDs to target samples'
			)
		}
	} finally {
		connection.close()
	}
	t.end()
})

tape('simple filter', async function (test) {
	tdb = await init('termdb.test.ts')
	server_init_db_queries(tdb.ds)

	// Mock isoformExpression handler for custom termCollection tests.
	// The real handler requires Rust binaries not available in CI.
	if (!tdb.ds.queries) tdb.ds.queries = {}
	tdb.ds.queries.isoformExpression = {
		get: async param => {
			const term2sample2value = new Map()
			for (const tw of param.terms) {
				// Return mock TPM values for two samples per isoform.
				// Sample IDs must exist in the test db's sampleidmap.
				const s2v = { 1: 10, 2: 5 }
				term2sample2value.set(tw.$id, s2v)
			}
			return { term2sample2value, byTermId: {}, bySampleId: {} }
		}
	}

	const filter = await getFilterCTEs(
		{
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: { id: 'wgs_curated', type: 'categorical' },
						values: [{ key: '1', label: 'Yes' }] // always assumed OR
					}
				}
			]
		},
		tdb.ds
	)

	//console.log(filter.filters.text)
	//console.log(filter.filters.values)
	test.deepEqual(
		Object.keys(filter).sort((a, b) => (a < b ? -1 : 1)),
		['CTEname', 'CTEs', 'filters'],
		'should return an object with the three expected keys, the values are bound in the filters fragment'
	)
	test.equal(filter.CTEname, 'f', 'should return the default CTE name')
	test.equal(
		filter.filters.text.split('?').length - 1,
		filter.filters.values.length,
		'CTE string should have the same number of ? as values[]'
	)
	test.equal(filter.CTEs.length, 2, 'should return two CTE clauses for this simple filter')
	test.end()
})

tape('nested filter', async function (test) {
	const filter = await getFilterCTEs(
		{
			type: 'tvslst',
			in: true,
			join: 'and',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: { id: 'wgs_curated', type: 'categorical' },
						values: [{ key: '1', label: 'Yes' }] // always assumed OR
					}
				},
				{
					type: 'tvslst',
					in: true,
					join: 'or',
					lst: [
						{
							type: 'tvs',
							tvs: {
								term: { id: 'sex', type: 'categorical' },
								values: [{ key: 'male', label: 'male' }]
							}
						},
						{
							type: 'tvs',
							tvs: {
								term: { id: 'diaggrp', type: 'categorical' },
								values: [{ key: 'ALL', label: 'ALL' }]
							}
						},
						{
							type: 'tvslst',
							in: true,
							join: 'and',
							lst: [
								{
									type: 'tvs',
									tvs: {
										term: { id: 'agedx', type: 'float' },
										ranges: [{ start: 1, stop: 5 }]
									}
								},
								{
									type: 'tvs',
									tvs: {
										term: { id: 'aaclassic_5', type: 'float' },
										ranges: [{ start: 1000, stop: 4000 }]
									}
								}
							]
						}
					]
				}
			]
		},
		tdb.ds
	)

	//console.log(filter.filters.text)
	//console.log(filter.filters.values)
	test.deepEqual(
		Object.keys(filter).sort((a, b) => (a < b ? -1 : 1)),
		['CTEname', 'CTEs', 'filters'],
		'should return an object with the three expected keys, the values are bound in the filters fragment'
	)
	test.equal(filter.CTEname, 'f', 'should return the default CTE name')
	test.equal(
		filter.filters.text.split('?').length - 1,
		filter.filters.values.length,
		'CTE string should have the same number of ? as values[]'
	)
	test.equal(filter.CTEs.length, 8, 'should return 8 CTE clauses for this complex filter')
	test.end()
})

tape('junction numeric filter', async function (test) {
	let requestedTerm
	tdb.ds.queries.junction = {
		get: async param => {
			requestedTerm = param.terms[0]
			return { term2sample2value: new Map([['xx', { 1: 5, 2: 15, 3: 25 }]]) }
		}
	}
	const term = { type: 'junction', chr: 'chr1', start: 100, stop: 200, strand: '+' }
	const filter = await getFilterCTEs(
		{
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term,
						q: { readcountCutoff: 3 },
						ranges: [{ start: 10, startinclusive: true, stop: 20, stopinclusive: false }]
					}
				}
			]
		},
		tdb.ds
	)

	test.deepEqual(filter.filters.values, ['2'], 'selects samples whose junction read count is in range')
	test.deepEqual(requestedTerm, { $id: 'xx', term, q: { readcountCutoff: 3 } }, 'passes the junction term and query')
	test.equal(filter.filters.text.split('?').length - 1, filter.filters.values.length, 'CTE placeholders match values')
	test.end()
})

tape('dnaMethylation numeric filter passes target sample types and preserves term source types', async function (test) {
	const params = []
	const dnaMethylation = tdb.ds.queries.dnaMethylation
	tdb.ds.queries.dnaMethylation = {
		get: async param => {
			params.push(param)
			return { term2sample2value: new Map([['xx', { 1: 0.2, 2: 0.6 }]]) }
		}
	}
	const filterWith = async (term, sampleTypes) =>
		await getFilterCTEs(
			{
				type: 'tvslst',
				in: true,
				join: '',
				lst: [{ type: 'tvs', tvs: { term, ranges: [{ start: 0.5, startinclusive: true, stopunbounded: true }] } }]
			},
			tdb.ds,
			'parentToChildren',
			sampleTypes
		)
	const region = { type: 'dnaMethylation', chr: 'chr17', start: 100, stop: 200, genomicFeatureType: 'region' }

	// The getter selects source samples using the term's own sample types.
	const term = { ...region, sampleTypes: [3] }
	const filter = await filterWith(term, [2, 3])
	test.deepEqual(filter.filters.values, ['2'], 'selects samples whose methylation is in range')
	test.deepEqual(params[0].terms[0].term, term, 'passes the term with its own sample types')
	test.deepEqual(params[0].sampleTypes, [2, 3], 'passes the target sample types')
	test.equal(params[0].sampleMapping, 'parentToChildren', 'passes sampleMapping')
	tdb.ds.queries.dnaMethylation = dnaMethylation
	test.end()
})

tape('pseudobulk numeric filter', async function (test) {
	let requestedTerms
	let requestedDs
	tdb.ds.queries.singleCell = {
		pseudobulk: {
			get: async (param, ds) => {
				requestedTerms = param.terms
				requestedDs = ds
				return { term2sample2value: new Map([['xx', { 1: 0.5, 2: 1.5, 3: 2.5 }]]) }
			}
		}
	}
	const term = {
		type: 'pseudobulk',
		assay: 'geneExpression',
		memberId: 'immune',
		category: 'T cells',
		gene: 'TP53'
	}
	const filter = await getFilterCTEs(
		{
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: { term, ranges: [{ start: 1, startinclusive: true, stop: 2, stopinclusive: false }] }
				}
			]
		},
		tdb.ds
	)

	test.deepEqual(filter.filters.values, ['2'], 'selects samples whose pseudobulk value is in range')
	test.deepEqual(requestedTerms, [{ $id: 'xx', term, q: undefined }], 'passes the pseudobulk term')
	test.equal(requestedDs, tdb.ds, 'passes the dataset to the pseudobulk getter')
	test.equal(filter.filters.text.split('?').length - 1, filter.filters.values.length, 'CTE placeholders match values')
	test.end()
})

/* tvs.isnot inverts the membership test in numericSampleData2tvs(), which every non-dictionary
numeric term type shares (geneExpression, isoformExpression, metaboliteIntensity,
proteomeAbundance, ssGSEA, dnaMethylation, junction, pseudobulk).

Regression guard: isnot used to be ignored outright, so a negated filter matched the SAME samples
as the un-negated one. The two-group analyses build a complement group by flipping that flag, so
"Not in X" came back identical to X and every sample was reported as being in both groups. */
tape('numeric filter honors tvs.isnot (junction)', async function (test) {
	// 1 is below the range, 2 is inside it, 3 is above it. Sample 4 exists in the test db's
	// sampleidmap but is deliberately absent here -- it has no value for this term.
	tdb.ds.queries.junction = {
		get: async () => ({ term2sample2value: new Map([['xx', { 1: 5, 2: 15, 3: 25 }]]) })
	}
	const term = { type: 'junction', chr: 'chr1', start: 100, stop: 200, strand: '+' }
	const ranges = [{ start: 10, startinclusive: true, stop: 20, stopinclusive: false }]
	const build = isnot =>
		getFilterCTEs(
			{ type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term, q: {}, ranges, isnot } }] },
			tdb.ds
		)

	const group = await build(false)
	const complement = await build(true)

	test.deepEqual(group.filters.values, ['2'], 'without isnot, selects the in-range sample')
	test.deepEqual(complement.filters.values.slice().sort(), ['1', '3'], 'with isnot, selects the out-of-range samples')
	test.deepEqual(
		group.filters.values.filter(v => complement.filters.values.includes(v)),
		[],
		'a group and its isnot complement share no sample'
	)
	/* Also pins the missing-data rule: sample 4 has no value for the term and must appear in
	NEITHER side. Enumerating the cohort and subtracting the group -- a plausible way to "fix"
	isnot -- would put 4 in the complement and fail this. */
	test.deepEqual(
		[...group.filters.values, ...complement.filters.values].sort(),
		['1', '2', '3'],
		'group plus complement covers the annotated samples only, never one without a value'
	)
	test.equal(
		complement.filters.text.split('?').length - 1,
		complement.filters.values.length,
		'CTE placeholders match values when negated'
	)
	test.end()
})

tape('numeric filter honors tvs.isnot (pseudobulk)', async function (test) {
	// same inversion, reached through a different term type's getter
	tdb.ds.queries.singleCell = {
		pseudobulk: { get: async () => ({ term2sample2value: new Map([['xx', { 1: 0.5, 2: 1.5, 3: 2.5 }]]) }) }
	}
	const term = { type: 'pseudobulk', assay: 'geneExpression', memberId: 'immune', category: 'T cells', gene: 'TP53' }
	const ranges = [{ start: 1, startinclusive: true, stop: 2, stopinclusive: false }]
	const filter = await getFilterCTEs(
		{ type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term, ranges, isnot: true } }] },
		tdb.ds
	)

	test.deepEqual(filter.filters.values.slice().sort(), ['1', '3'], 'isnot selects the out-of-range pseudobulk samples')
	test.end()
})

tape('custom termCollection fraction filter', async function (test) {
	const filter = await getFilterCTEs(
		{
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: {
							type: 'termCollection',
							isCustom: true,
							memberType: 'numeric',
							name: 'Test Isoforms (TPM)',
							termlst: [
								{
									id: 'ENST00000256078',
									name: 'ENST00000256078',
									type: 'isoformExpression',
									isoform: 'ENST00000256078'
								},
								{
									id: 'ENST00000311936',
									name: 'ENST00000311936',
									type: 'isoformExpression',
									isoform: 'ENST00000311936'
								}
							],
							numerators: ['ENST00000256078'],
							propsByTermId: {}
						},
						ranges: [{ start: 0, startinclusive: false, stopunbounded: true }]
					}
				}
			]
		},
		tdb.ds
	)

	test.deepEqual(
		Object.keys(filter).sort((a, b) => (a < b ? -1 : 1)),
		['CTEname', 'CTEs', 'filters'],
		'should return an object with the three expected keys, the values are bound in the filters fragment'
	)
	test.equal(filter.CTEname, 'f', 'should return the default CTE name')
	test.ok(filter.filters.values.length > 0, 'should return matching samples (fraction > 0)')
	test.equal(filter.CTEs.length, 2, 'should return two CTE clauses')
	test.end()
})

tape('termCollection fraction filter routes by member term type, not term.isCustom', async function (test) {
	// same collection as above without the isCustom flag: the member term type decides that
	// the values come from a ds.queries[] handler, since such terms are not in the sqlite db
	let requestedTerms
	const isoformExpression = tdb.ds.queries.isoformExpression
	tdb.ds.queries.isoformExpression = {
		get: async (param, ds) => {
			requestedTerms = param.terms
			return await isoformExpression.get(param, ds)
		}
	}

	const filter = await getFilterCTEs(
		{
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: {
							type: 'termCollection',
							memberType: 'numeric',
							name: 'Test Isoforms (TPM)',
							termlst: [
								{
									id: 'ENST00000256078',
									name: 'ENST00000256078',
									type: 'isoformExpression',
									isoform: 'ENST00000256078'
								},
								{
									id: 'ENST00000311936',
									name: 'ENST00000311936',
									type: 'isoformExpression',
									isoform: 'ENST00000311936'
								}
							],
							numerators: ['ENST00000256078'],
							propsByTermId: {}
						},
						ranges: [{ start: 0, startinclusive: false, stopunbounded: true }]
					}
				}
			]
		},
		tdb.ds
	)

	tdb.ds.queries.isoformExpression = isoformExpression
	test.deepEqual(
		requestedTerms?.map(tw => tw.term.isoform),
		['ENST00000256078', 'ENST00000311936'],
		'queries both member terms with the isoformExpression handler'
	)
	test.ok(filter.filters.values.length > 0, 'should return matching samples (fraction > 0)')
	test.end()
})

tape('custom termCollection fraction filter passes junction members intact', async function (test) {
	// a splice junction event collection: the members are junction terms, whose handler
	// requires chr/start/stop/strand on the term
	const junctions = [
		{ id: 'junction-1', name: 'junction-1', type: 'junction', chr: 'chr1', start: 100, stop: 200, strand: '+' },
		{ id: 'junction-2', name: 'junction-2', type: 'junction', chr: 'chr1', start: 100, stop: 500, strand: '+' }
	]
	let requestedTerms
	tdb.ds.queries.junction = {
		get: async param => {
			requestedTerms = param.terms
			// validate the same way the real junction handler does
			for (const tw of param.terms) {
				const t = tw.term
				if (!t.chr || !Number.isInteger(t.start) || !Number.isInteger(t.stop) || !t.strand) {
					throw new Error('junction.get(): junction term must include chr, integer start/stop, and strand')
				}
			}
			// junction-1 reads are 1/4 of the event total for sample 1, 1/2 for sample 2
			const values = tw => (tw.term.stop == 200 ? { 1: 5, 2: 10 } : { 1: 15, 2: 10 })
			return { term2sample2value: new Map(param.terms.map(tw => [tw.$id, values(tw)])) }
		}
	}

	const filter = await getFilterCTEs(
		{
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: {
							type: 'termCollection',
							isCustom: true,
							memberType: 'numeric',
							name: 'Splice junction event',
							termlst: junctions,
							denominators: ['junction-1', 'junction-2'],
							numerators: ['junction-1'],
							propsByTermId: {}
						},
						// sample 1 is at 0.25, sample 2 at 0.5
						ranges: [{ start: 0.4, stop: 0.6, startinclusive: true, stopinclusive: true }]
					}
				}
			]
		},
		tdb.ds
	)

	test.deepEqual(
		requestedTerms?.map(tw => tw.term),
		junctions,
		'passes each junction member term to the handler unchanged'
	)
	test.deepEqual(filter.filters.values, ['2'], 'selects only the sample whose junction fraction is in range')
	test.end()
})

tape('custom termCollection fraction filter uses term.denominators[]', async function (test) {
	// every member gets the same mocked value, so the fraction is
	// numerators.length / denominators.length, regardless of term.termlst[]
	const isoforms = ['ENST00000256078', 'ENST00000311936', 'ENST00000397440']
	const term = {
		type: 'termCollection',
		isCustom: true,
		memberType: 'numeric',
		name: 'Test Isoforms (TPM)',
		termlst: isoforms.map(isoform => ({ id: isoform, name: isoform, type: 'isoformExpression', isoform })),
		numerators: [isoforms[0]],
		propsByTermId: {}
	}
	const getFilter = async denominators =>
		await getFilterCTEs(
			{
				type: 'tvslst',
				in: true,
				join: '',
				lst: [
					{
						type: 'tvs',
						tvs: {
							term: denominators ? { ...term, denominators } : term,
							// matches a 0.5 fraction, but not 0.33
							ranges: [{ start: 0.4, stop: 0.6, startinclusive: true, stopinclusive: true }]
						}
					}
				]
			},
			tdb.ds
		)

	const twoDenominators = await getFilter(isoforms.slice(0, 2))
	test.ok(twoDenominators.filters.values.length > 0, 'a 1 of 2 denominator selection is a 0.5 fraction, in range')

	const allDenominators = await getFilter(isoforms)
	test.equal(
		allDenominators.filters.values.length,
		0,
		'a 1 of 3 denominator selection is a 0.33 fraction, out of range'
	)

	const impliedDenominators = await getFilter(undefined)
	test.equal(
		impliedDenominators.filters.values.length,
		0,
		'without term.denominators[], every member of term.termlst[] is a denominator'
	)
	test.end()
})

tape('custom termCollection filter validates numerators', async function (test) {
	const message = 'Should throw when numerator is not in denominator'
	try {
		await getFilterCTEs(
			{
				type: 'tvslst',
				in: true,
				join: '',
				lst: [
					{
						type: 'tvs',
						tvs: {
							term: {
								type: 'termCollection',
								isCustom: true,
								memberType: 'numeric',
								name: 'Test Isoforms (TPM)',
								termlst: [
									{
										id: 'ENST00000256078',
										name: 'ENST00000256078',
										type: 'isoformExpression',
										isoform: 'ENST00000256078'
									}
								],
								denominators: ['ENST00000256078'],
								// numerator not in denominators
								numerators: ['ENST00000311936'],
								propsByTermId: {}
							},
							ranges: [{ start: 0, startinclusive: false, stopunbounded: true }]
						}
					}
				]
			},
			tdb.ds
		)
		test.fail(message)
	} catch (e) {
		test.pass(`${message}: ${e}`)
	}
	test.end()
})

/* a dt-term item of the cohort filter is applied by get_dtTerm() itself, via filterByItem() on the values
mayGetGeneVariantData() returns, so a maf filter on that tvs is not in any tw groupset and the getter cannot
see it. get_dtTerm() must therefore ask for the allele counts (q.addReadDepth); a ds whose getter fetches
them only on request (gdc) would otherwise see every mutation as unannotated and drop every mutant sample */
tape('dt term filter requests read depth only when its tvs carries a maf filter', async function (test) {
	const original = tdb.ds.mayGetGeneVariantData
	const requests = [] // q.addReadDepth of each mayGetGeneVariantData() call
	// one sample with one missense mutation at maf 0.3 (30 alt of 100 reads)
	tdb.ds.mayGetGeneVariantData = async (tw, q) => {
		requests.push(q.addReadDepth)
		return new Map([[tw.$id, { 1: { key: 'TP53', values: [{ dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }] } }]])
	}
	try {
		const dtTerm = {
			id: 'snvindel',
			name: 'SNV/indel',
			type: 'dtsnvindel',
			dt: 1,
			parentTerm: { name: 'TP53', type: 'geneVariant', genes: [{ kind: 'gene', gene: 'TP53', name: 'TP53' }] }
		}
		const mafTerm = {
			id: 'tumor_DNA',
			name: 'Tumor DNA',
			type: 'float',
			mafFilterMode: 'maf',
			mafFormatKey: 'tumor_DNA_WGS'
		}
		const getFilter = tvsExtra => ({
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{ type: 'tvs', tvs: { term: dtTerm, values: [{ key: 'M' }], genotype: 'variant', mcount: 'any', ...tvsExtra } }
			]
		})
		const mafAtLeast = start => ({
			type: 'tvslst',
			in: true,
			join: '',
			lst: [{ type: 'tvs', tvs: { term: mafTerm, ranges: [{ start, startinclusive: true, stopunbounded: true }] } }]
		})

		let result = await getFilterCTEs(getFilter({}), tdb.ds)
		test.deepEqual(result.filters.values, ['1'], 'mutant sample passes a plain dt-term filter')

		result = await getFilterCTEs(getFilter({ mafFilter: mafAtLeast(0.1) }), tdb.ds)
		test.deepEqual(result.filters.values, ['1'], 'mutant sample at maf 0.3 passes a maf >= 0.1 filter')

		result = await getFilterCTEs(getFilter({ mafFilter: mafAtLeast(0.5) }), tdb.ds)
		test.deepEqual(result.filters.values, [], 'mutant sample at maf 0.3 fails a maf >= 0.5 filter')

		test.deepEqual(
			requests,
			[false, true, true],
			'read depth is requested from the getter exactly when the tvs carries a maf filter'
		)
	} finally {
		tdb.ds.mayGetGeneVariantData = original
	}
	test.end()
})

tape('invalid filter term', async function (test) {
	const message = 'Should throw for invalid term id'
	try {
		const filter = await getFilterCTEs(
			{
				type: 'tvslst',
				in: true,
				join: '',
				lst: [
					{
						type: 'tvs',
						tvs: {
							term: {
								id: 'invalidTerm',
								//name: 'InvalidTerm', // termdb.filter will query the db if either the term.name or term.type or both is missing
								type: 'categorical'
							},
							values: [
								{
									key: 'RMS',
									label: 'RMS'
								}
							]
						}
					}
				]
			},
			tdb.ds
		)
		test.fail(message)
	} catch (e) {
		test.pass(`${message}: ${e}`)
	}

	test.end()
})
