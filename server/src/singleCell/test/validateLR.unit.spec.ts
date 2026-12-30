import tape from 'tape'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import {
	validateLR,
	checkMatrixSamples,
	isLRSummaryWithheld,
	parseTsv,
	parseInteractions,
	parseGroups,
	makeGroupLst,
	parseSampleResult,
	checkMatrixItems,
	termMatrixItem,
	makeLRGetter,
	makeLRFeatureLister,
	getLRSetOfSample
} from '../validateLR.ts'
import { SINGLECELL_LR_PLOT_NAME as LR_PLOT_NAME } from '#types'
import { validate_query_singleCell } from '../samplesRoute.ts'
import { init, validTermdbSingleCellLRRequest } from '../lrRoute.ts'
import { init as initFeatures, validTermdbSingleCellLRFeaturesRequest } from '../lrFeaturesRoute.ts'

/**
 * Tests
 *  - parseTsv()
 *  - parseInteractions()
 *  - parseGroups(): the groups of each sample and the two-level hierarchy
 *  - parseGroups(): rejects a group file that breaks the hierarchy
 *  - makeGroupLst(): order and display settings
 *  - parseSampleResult()
 *  - checkMatrixItems(): the row names of a matrix file
 *  - termMatrixItem(): the row that a term names
 *  - makeLRGetter(): the values of terms by sample
 *  - makeLRFeatureLister(): the features between two cell groups
 *  - validateLR(): adds the getter and the lookups
 *  - validateLR(): rejects bad settings and files
 *  - validateLR(): the separate set of the spatial samples
 *  - validate_query_singleCell(): a sample with only a ligand-receptor result is a single-cell sample
 *  - termdb/singleCell/LR request checker and handler
 *  - termdb/singleCell/LRfeatures request checker and handler
 */

const interactionsTsv = [
	'interaction\tname\tligandGenes\treceptorGenes\tpathway\tannotation\tevidence\tcofactors',
	'MIF_CD74_CD44\tMIF - (CD74+CD44)\tMIF\tCD74,CD44\tMIF\tSecreted Signaling\tPMID: 1\t',
	'CD99_CD99\tCD99 - CD99\tCD99\tCD99\tCD99\tCell-Cell Contact\t\t'
].join('\n')

const groupsTsv = [
	'sample\tgroup\tparent\tcells',
	'S1\tB\t\t50',
	'S1\tT\t\t40',
	'S1\tCD4\tT\t25',
	'S1\tCD8\tT\t15',
	'S2\tB\t\t30',
	'S2\tM\t\t12'
].join('\n')

const s1Tsv = [
	'source\ttarget\tinteraction\tprob\tpval',
	'B\tT\tMIF_CD74_CD44\t0.02\t0',
	'CD4\tB\tCD99_CD99\t0.005\t0.01'
].join('\n')

function throwsWith(test, fn: () => any, expected: string, msg: string) {
	try {
		fn()
		test.fail(msg + ' (did not throw)')
	} catch (e: any) {
		test.ok(String(e.message || e).includes(expected), `${msg}: ${e.message || e}`)
	}
}

/** a tp directory with the files of a ligand-receptor query, and a ds that uses them */
async function withFiles(run: (ds: any, tmpdir: string) => Promise<void>) {
	const oldTpMasterDir = serverconfig.tpmasterdir
	const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'pp-sc-lr-'))
	serverconfig.tpmasterdir = tmpdir
	try {
		await fs.mkdir(path.join(tmpdir, 'lr', 'samples'), { recursive: true })
		await fs.writeFile(path.join(tmpdir, 'lr', 'interactions.tsv'), interactionsTsv + '\n')
		await fs.writeFile(path.join(tmpdir, 'lr', 'groups.tsv'), groupsTsv + '\n')
		await fs.writeFile(path.join(tmpdir, 'lr', 'samples', 'S1.tsv'), s1Tsv + '\n')
		await fs.writeFile(path.join(tmpdir, 'lr', 'samples', 'S2.tsv'), 'source\ttarget\tinteraction\tprob\tpval\n')
		const sample2id = new Map([
			['S1', 1],
			['S2', 2],
			['S3', 3]
		])
		const ds = {
			label: 'test',
			queries: {
				singleCell: {
					samples: {},
					data: { get: async () => ({}), plots: [] },
					LR: {
						method: 'CellChat',
						interactionFile: 'lr/interactions.tsv',
						groupFile: 'lr/groups.tsv',
						folder: 'lr/samples',
						fileSuffix: '.tsv',
						groups: { T: { label: 'T cells', color: '#123456' } }
					}
				}
			},
			cohort: { termdb: { q: { sampleName2id: name => sample2id.get(name) } } }
		} as any
		await run(ds, tmpdir)
	} finally {
		serverconfig.tpmasterdir = oldTpMasterDir
		await fs.rm(tmpdir, { recursive: true, force: true })
	}
}

async function rejects(test, promise: Promise<any>, expected: string, msg: string) {
	try {
		await promise
		test.fail(msg + ' (did not throw)')
	} catch (e: any) {
		test.ok(String(e.message || e).includes(expected), `${msg}: ${e.message || e}`)
	}
}

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- #singleCell/validateLR -***-')
	test.end()
})

tape('parseTsv()', test => {
	const tsv = parseTsv('a\tb\r\n1\t2\r\n\n3\t\n', 'x')
	test.deepEqual(tsv.header, ['a', 'b'], 'should read the header, without the carriage return of a Windows file')
	test.deepEqual(
		tsv.rows.map(r => ({ ...r })),
		[
			{ a: '1', b: '2' },
			{ a: '3', b: '' }
		],
		'should read the rows by column name, skip blank lines and keep an empty last field'
	)
	throwsWith(test, () => parseTsv('a\tb\n1\n', 'x'), 'line 2 has 1 fields', 'should reject a row with a missing field')
	test.end()
})

tape('parseInteractions()', test => {
	const interactions = parseInteractions(parseTsv(interactionsTsv, 'x'))
	test.deepEqual([...interactions.keys()], ['MIF_CD74_CD44', 'CD99_CD99'], 'should key the interactions by id')
	test.deepEqual(
		interactions.get('MIF_CD74_CD44'),
		{
			name: 'MIF - (CD74+CD44)',
			ligandGenes: ['MIF'],
			receptorGenes: ['CD74', 'CD44'],
			pathway: 'MIF',
			annotation: 'Secreted Signaling',
			evidence: 'PMID: 1'
		},
		'should split the genes of a complex and leave out the columns that the server does not use'
	)
	test.notOk('evidence' in interactions.get('CD99_CD99')!, 'should leave out a blank optional value')
	throwsWith(
		test,
		() => parseInteractions(parseTsv('interaction\tname\tligandGenes\treceptorGenes\na\tA\tL\tR', 'x')),
		'no column "pathway"',
		'should reject a file without a required column'
	)
	throwsWith(
		test,
		() => parseInteractions(parseTsv(interactionsTsv + '\nCD99_CD99\tx\tCD99\tCD99\tCD99\t\t\t', 'x')),
		'duplicate interaction CD99_CD99',
		'should reject a duplicate interaction'
	)
	throwsWith(
		test,
		() => parseInteractions(parseTsv(interactionsTsv + '\nA|B\tx\tA\tB\tP\t\t\t', 'x')),
		'"|" in the interaction id',
		'should reject the separator of matrix items in an interaction id'
	)
	test.end()
})

tape('parseGroups(): the groups of each sample and the two-level hierarchy', test => {
	const { sample2groups, group2parent } = parseGroups(parseTsv(groupsTsv, 'x'))
	test.deepEqual([...sample2groups.keys()], ['S1', 'S2'], 'should list the samples of the file')
	test.deepEqual(
		sample2groups.get('S1'),
		[
			{ name: 'B', cells: 50 },
			{ name: 'T', cells: 40 },
			{ name: 'CD4', parent: 'T', cells: 25 },
			{ name: 'CD8', parent: 'T', cells: 15 }
		],
		'should give the groups of a sample with their cells, and the parent of a subtype only'
	)
	test.deepEqual(
		[...group2parent],
		[
			['B', undefined],
			['T', undefined],
			['CD4', 'T'],
			['CD8', 'T'],
			['M', undefined]
		],
		'should give the parent of every group over all samples'
	)
	test.end()
})

tape('parseGroups(): rejects a group file that breaks the hierarchy', test => {
	const header = 'sample\tgroup\tparent\tcells\n'
	const bad: [string, string, string][] = [
		['S1\tB\t\t0', 'not a positive integer', 'a group without cells'],
		['S1\tB\t\t1.5', 'not a positive integer', 'a fractional number of cells'],
		['S1\tA|B\t\t5', '"|" in group name', 'the separator of matrix items in a group name'],
		['S1\tB\t\t5\nS1\tB\t\t6', 'listed twice', 'a group listed twice for a sample'],
		[
			'S1\tT\t\t9\nS1\tCD4\tT\t5\nS2\tT\t\t9\nS2\tCD4\t\t5',
			'different parents',
			'a group that is a subtype in one sample only'
		],
		['S1\tCD4\tT\t5', 'parent T of CD4 is not a group', 'a parent that is not a group'],
		['S1\tA\t\t9\nS1\tB\tA\t5\nS1\tC\tB\t5', 'has a parent itself', 'a third level'],
		[
			'S1\tT\t\t9\nS1\tCD4\tT\t5\nS2\tCD4\tT\t5',
			'S2 has CD4 but not its parent T',
			'a subtype without its lineage in the sample'
		],
		['S1\tB\tB\t5', 'its own parent', 'a group that is its own parent']
	]
	for (const [rows, expected, what] of bad) {
		throwsWith(test, () => parseGroups(parseTsv(header + rows, 'x')), expected, `should reject ${what}`)
	}
	test.end()
})

tape('makeGroupLst(): order and display settings', test => {
	const { group2parent } = parseGroups(parseTsv(groupsTsv, 'x'))
	test.deepEqual(
		makeGroupLst(group2parent, { T: { label: 'T cells', color: '#123456' }, CD8: {}, NotAGroup: { label: 'x' } }),
		[
			{ name: 'T', label: 'T cells', color: '#123456' },
			{ name: 'B' },
			{ name: 'M' },
			{ name: 'CD8', parent: 'T' },
			{ name: 'CD4', parent: 'T' }
		],
		'should list the lineage-level groups then the subtypes, those of the settings first and in that order'
	)
	test.end()
})

tape('parseSampleResult()', test => {
	const { sample2groups } = parseGroups(parseTsv(groupsTsv, 'x'))
	const interactions = parseInteractions(parseTsv(interactionsTsv, 'x'))
	const groups = sample2groups.get('S1')!
	const re = parseSampleResult(s1Tsv, groups, interactions, 'S1')
	test.equal(re.groups, groups, 'should give the groups of the sample')
	test.deepEqual(
		re.rows,
		[
			{ source: 'B', target: 'T', interaction: 'MIF_CD74_CD44', prob: 0.02, pval: 0 },
			{ source: 'CD4', target: 'B', interaction: 'CD99_CD99', prob: 0.005, pval: 0.01 }
		],
		'should give the entries with numeric values'
	)
	test.deepEqual(
		Object.keys(re.interactions),
		['MIF_CD74_CD44', 'CD99_CD99'],
		'should give the interactions of the entries'
	)
	const one = parseSampleResult(s1Tsv.split('\n').slice(0, 2).join('\n'), groups, interactions, 'S1')
	test.deepEqual(Object.keys(one.interactions), ['MIF_CD74_CD44'], 'should leave out the interactions without an entry')

	// a summary over the samples: sample counts in place of a p-value
	const sumHeader = 'source\ttarget\tinteraction\tprob\tsamples\tsamplesAnalysed\n'
	const sum = parseSampleResult(sumHeader + 'B\tT\tCD99_CD99\t0.1\t3\t10', groups, interactions, 'S1')
	test.equal(sum.isSummary, true, 'should flag a file with sample counts as a summary')
	test.deepEqual(
		sum.rows,
		[{ source: 'B', target: 'T', interaction: 'CD99_CD99', prob: 0.1, samples: 3, samplesAnalysed: 10 }],
		'should give the sample counts and no p-value for a summary'
	)
	test.equal(re.isSummary, undefined, 'should not flag the result of a sample as a summary')
	test.throws(
		() => parseSampleResult(sumHeader + 'B\tT\tCD99_CD99\t0.1\t11\t10', groups, interactions, 'S1'),
		/samples <= samplesAnalysed/,
		'should throw on more samples than were analysed'
	)
	test.throws(
		() =>
			parseSampleResult(
				'source\ttarget\tinteraction\tprob\tpval\tsamples\tsamplesAnalysed\nB\tT\tCD99_CD99\t0.1\t0\t3\t10',
				groups,
				interactions,
				'S1'
			),
		/must not have a pval column/,
		'should throw on a summary with a p-value column'
	)

	const header = 'source\ttarget\tinteraction\tprob\tpval\n'
	const bad: [string, string, string][] = [
		['B\tM\tCD99_CD99\t0.1\t0', 'not a group of the sample', 'a group that the sample does not have'],
		['B\tT\tNOPE\t0.1\t0', 'unknown interaction NOPE', 'an unknown interaction'],
		['B\tT\tCD99_CD99\t0\t0', 'prob is not a positive number', 'a probability of 0'],
		['B\tT\tCD99_CD99\tx\t0', 'prob is not a positive number', 'a probability that is not a number'],
		['B\tT\tCD99_CD99\t0.1\t', 'pval is not between 0 and 1', 'a blank p-value'],
		['B\tT\tCD99_CD99\t0.1\t2', 'pval is not between 0 and 1', 'a p-value above 1']
	]
	for (const [row, expected, what] of bad) {
		throwsWith(
			test,
			() => parseSampleResult(header + row, groups, interactions, 'S1'),
			expected,
			`should reject ${what}`
		)
	}
	test.end()
})

tape('checkMatrixItems(): the row names of a matrix file', test => {
	const interactions = parseInteractions(parseTsv(interactionsTsv, 'x'))
	const { group2parent } = parseGroups(parseTsv(groupsTsv, 'x'))
	const check = (featureType, items: string[]) => () => checkMatrixItems(featureType, items, group2parent, interactions)
	test.doesNotThrow(
		check('interaction', ['B|M|MIF_CD74_CD44', 'CD4|B|CD99_CD99', 'T|B|CD99_CD99']),
		'should accept interactions between two lineages, and between a subtype and a lineage without subtypes'
	)
	test.doesNotThrow(check('pathway', ['B|M|MIF', 'CD4|CD8|CD99']), 'should accept the pathways of the interactions')
	test.doesNotThrow(check('aggregate', ['B|M|count', 'B|M|weight']), 'should accept the count and the weight of a pair')
	const bad: [any, string, string, string][] = [
		['pathway', 'B|MIF', 'is not source|target|feature', 'an item of two parts'],
		['pathway', 'B|M|MIF|x', 'is not source|target|feature', 'an item of four parts'],
		['pathway', 'B|M|', 'is not source|target|feature', 'an item with a blank part'],
		['pathway', 'B|Nk|MIF', 'Nk of item B|Nk|MIF is not a group', 'a group that is not in the group file'],
		['pathway', 'T|CD4|MIF', 'pairs lineage T with subtype CD4', 'a lineage that has subtypes with a subtype'],
		['pathway', 'CD8|T|MIF', 'pairs lineage T with subtype CD8', 'a subtype with a lineage that has subtypes'],
		['interaction', 'B|M|MIF', 'unknown interaction', 'an interaction that is not in the interaction file'],
		['pathway', 'B|M|CD99_CD99', 'unknown pathway', 'a pathway that no interaction has'],
		['aggregate', 'B|M|MIF', 'is not count or weight', 'an aggregate feature other than count and weight']
	]
	for (const [featureType, item, expected, what] of bad)
		throwsWith(test, check(featureType, [item]), expected, `should reject ${what}`)
	throwsWith(test, check('pathway', ['B|M|MIF', 'B|M|MIF']), 'duplicate item B|M|MIF', 'should reject a duplicate item')
	test.end()
})

/** a ds whose ligand-receptor query has a pathway and an aggregate matrix, as validateLR() leaves it */
function dsWithMatrix() {
	const sample2id = new Map([
		['S1', 1],
		['S2', 2],
		['S3', 3]
	])
	return {
		label: 'test',
		// samples 1 and 2 are of one type, sample 3 of another
		sampleId2Type: new Map([
			[1, 2],
			[2, 2],
			[3, 3]
		]),
		queries: {
			singleCell: {
				LR: {
					matrixInfo: {
						pathway: { file: '/tp/pathway.h5', items: new Set(['B|M|MIF', 'M|B|MIF']) },
						aggregate: { file: '/tp/aggregate.h5', items: new Set(['B|M|count']) }
					}
				}
			}
		},
		cohort: { termdb: { q: { sampleName2id: name => sample2id.get(name), id2sampleName: id => `S${id}` } } }
	} as any
}
const lrTerm = (source, target, featureType, feature, more = {}) => ({
	type: 'ligandReceptor',
	source,
	target,
	featureType,
	feature,
	...more
})

tape('checkMatrixSamples(): the sample columns of a matrix file', test => {
	const sample2groups = new Map([['S1', []], ['S2', []], ['combined', []]]) // prettier-ignore
	const metaIds = new Set(['combined'])
	test.doesNotThrow(
		() => checkMatrixSamples('pathway', ['S1', 'S2'], sample2groups, metaIds),
		'should accept the samples of the group file'
	)
	throwsWith(
		test,
		() => checkMatrixSamples('pathway', ['S1', 'S3'], sample2groups, metaIds),
		'singleCell.LR.matrix.pathway: sample S3 is not in the group file',
		'should reject a sample that is not in the group file'
	)
	throwsWith(
		test,
		() => checkMatrixSamples('pathway', ['S1', 'combined'], sample2groups, metaIds),
		'singleCell.LR.matrix.pathway: sample combined is a meta result',
		'should reject a meta result, which has no sample id'
	)
	test.end()
})

tape('termMatrixItem(): the row that a term names', test => {
	const LR = dsWithMatrix().queries.singleCell.LR
	test.deepEqual(
		termMatrixItem(lrTerm('B', 'M', 'pathway', 'MIF'), LR),
		{ file: '/tp/pathway.h5', item: 'B|M|MIF' },
		'should give the file of the feature type and the item of the pair and feature'
	)
	const bad: [any, string, string][] = [
		[null, 'term is not an object', 'a term that is not an object'],
		[lrTerm('B', '', 'pathway', 'MIF'), 'term.target must be', 'a blank group'],
		[lrTerm('B', 'M', 'pathway', ['MIF']), 'term.feature must be', 'a feature that is not a string'],
		[
			lrTerm('B', 'M', 'interaction', 'MIF'),
			'no ligand-receptor data of feature type interaction',
			'a type without a matrix'
		],
		[lrTerm('B', 'M', 'toString', 'MIF'), 'no ligand-receptor data of feature type toString', 'an inherited key'],
		[
			lrTerm('B', 'M', 'pathway', 'CD99'),
			'no ligand-receptor data for B|M|CD99',
			'a row that the matrix does not have'
		],
		[lrTerm('B|M', 'MIF', 'pathway', 'x'), 'no ligand-receptor data for B|M|MIF|x', 'a separator in a group name']
	]
	for (const [term, expected, what] of bad)
		throwsWith(test, () => termMatrixItem(term, LR), expected, `should reject ${what}`)
	test.end()
})

tape('makeLRGetter(): the values of terms by sample', async test => {
	const ds = dsWithMatrix()
	const reads: { file: string; items: string[] }[] = []
	const rows = {
		'B|M|MIF': { S1: 0.25, S2: 0, S3: null },
		'M|B|MIF': { S1: null, S2: 0.1, S3: 0.2 },
		'B|M|count': { S1: 3, S2: 0, S3: null }
	}
	const get = makeLRGetter(ds, async (file, items) => {
		reads.push({ file, items })
		return Object.fromEntries(items.map(item => [item, rows[item]]))
	})
	const tw = (id, term) => ({ $id: id, term, q: { mode: 'continuous' } })
	const data = await get({
		terms: [
			tw('a', lrTerm('B', 'M', 'pathway', 'MIF')),
			tw('b', lrTerm('M', 'B', 'pathway', 'MIF')),
			tw('c', lrTerm('B', 'M', 'aggregate', 'count')),
			tw('d', lrTerm('M', 'B', 'pathway', 'MIF', { sampleTypes: [3] }))
		]
	})
	test.deepEqual(
		{ ...data.term2sample2value.get('a') },
		{ 1: 0.25, 2: 0 },
		'should key values by tw.$id and sample id, keep a value of 0, and leave out a sample without a number'
	)
	test.deepEqual({ ...data.term2sample2value.get('b') }, { 2: 0.1, 3: 0.2 }, 'should give the row of each term')
	test.deepEqual({ ...data.term2sample2value.get('c') }, { 1: 3, 2: 0 }, 'should read a term of another feature type')
	test.deepEqual({ ...data.term2sample2value.get('d') }, { 3: 0.2 }, 'should limit a term to its sample types')
	test.deepEqual(
		reads,
		[
			{ file: '/tp/pathway.h5', items: ['B|M|MIF', 'M|B|MIF'] },
			{ file: '/tp/aggregate.h5', items: ['B|M|count'] }
		],
		'should read each file once, with the distinct items of its terms'
	)
	test.deepEqual(
		Object.keys(data.bySampleId).sort(),
		['1', '2', '3'],
		'should give the refs of the samples with a value'
	)

	const limited = await get({ terms: [tw('a', lrTerm('B', 'M', 'pathway', 'MIF'))], sampleTypes: [3] })
	test.equal(
		limited.term2sample2value.has('a'),
		false,
		'should leave out a term without a value in the requested sample types'
	)

	await rejects(
		test,
		get({ terms: [tw('a', lrTerm('B', 'M', 'pathway', 'CD99'))] }),
		'no ligand-receptor data for B|M|CD99',
		'should reject a term that names no row, without reading a file'
	)
	test.equal(reads.length, 3, 'should not have read a file for the rejected term')
	await rejects(test, get({ terms: 'x' } as any), '.terms[] not array', 'should reject terms that are not an array')
	test.end()
})

tape('makeLRFeatureLister(): the features between two cell groups', async test => {
	const LR: any = {
		interactions: new Map([
			['MIF_CD74_CD44', { name: 'MIF - (CD74+CD44)', pathway: 'MIF' }],
			['CD99_CD99', { name: 'CD99 - CD99', pathway: 'CD99' }]
		]),
		matrixInfo: {
			// BM and MB are groups whose names start with, or end with, the name of another
			pathway: {
				file: '/tp/pathway.h5',
				items: new Set(['B|M|MIF', 'B|M|CD99', 'B|M|BAFF', 'M|B|MIF', 'BM|M|APP', 'B|MB|APP'])
			},
			interaction: { file: '/tp/interaction.h5', items: new Set(['B|M|MIF_CD74_CD44', 'B|M|CD99_CD99']) }
		}
	}
	const rows = {
		'B|M|MIF': { S1: 0.25, S2: 0, S3: null },
		'B|M|CD99': { S1: 0.1, S2: 0.2, S3: 0.3 },
		'B|M|BAFF': { S1: 0, S2: 0.4 },
		'B|M|MIF_CD74_CD44': { S1: 0.25, S2: 0, S3: null },
		'B|M|CD99_CD99': { S1: 0, S2: 0, S3: null }
	}
	const reads: { file: string; items: string[] }[] = []
	const list = makeLRFeatureLister(LR, async (file, items) => {
		reads.push({ file, items })
		return Object.fromEntries(items.map(item => [item, rows[item] || { S1: 1 }]))
	})

	test.deepEqual(
		await list('pathway', 'B', 'M'),
		[
			{ feature: 'CD99', samples: 3, detected: 3 },
			{ feature: 'BAFF', samples: 2, detected: 1 },
			{ feature: 'MIF', samples: 2, detected: 1 }
		],
		'should count the samples with a value and those above 0, the most detected first and then by name'
	)
	test.deepEqual(
		reads,
		[{ file: '/tp/pathway.h5', items: ['B|M|MIF', 'B|M|CD99', 'B|M|BAFF'] }],
		'should read only the rows of the two groups, not those of a group whose name includes one of them'
	)
	test.deepEqual(
		await list('interaction', 'B', 'M'),
		[
			{ feature: 'MIF_CD74_CD44', name: 'MIF - (CD74+CD44)', pathway: 'MIF', samples: 2, detected: 1 },
			{ feature: 'CD99_CD99', name: 'CD99 - CD99', pathway: 'CD99', samples: 2, detected: 0 }
		],
		'should add the name and pathway of an interaction, and keep one that is detected in no sample'
	)
	test.deepEqual(
		(await list('pathway', 'M', 'B')).map(f => f.feature),
		['MIF'],
		'should list the features of the direction asked for'
	)

	reads.length = 0
	test.deepEqual(await list('pathway', 'M', 'M'), [], 'should list nothing for a pair without a row')
	test.equal(reads.length, 0, 'should not read the file then')
	for (const featureType of ['aggregate', 'toString', '__proto__'])
		await rejects(
			test,
			list(featureType as any, 'B', 'M'),
			`no ligand-receptor data of feature type ${featureType}`,
			`should reject the feature type ${featureType}, which has no matrix`
		)

	// more rows than the reader takes in a call
	LR.matrixInfo.aggregate = {
		file: '/tp/many.h5',
		items: new Set(Array.from({ length: 1001 }, (_, i) => `B|M|f${i}`))
	}
	const many = await list('aggregate', 'B', 'M')
	test.equal(many.length, 1001, 'should list every feature of a pair with many')
	test.deepEqual(
		reads.map(r => r.items.length),
		[1000, 1],
		'should read them in calls of up to 1000 rows'
	)
	test.end()
})

tape('validateLR(): adds the getter and the lookups', async test => {
	await withFiles(async ds => {
		await validateLR(ds)
		const LR = ds.queries.singleCell.LR
		test.deepEqual([...LR.sample2groups.keys()], ['S1', 'S2'], 'should add the samples with a result')
		test.equal(LR.interactions.size, 2, 'should add the interactions')
		test.deepEqual(
			LR.groupLst.map(g => g.name),
			['T', 'B', 'M', 'CD4', 'CD8'],
			'should add the groups for the client'
		)
		test.deepEqual(LR.matrixInfo, {}, 'should have no matrix when the dataset sets none')
		test.equal(LR.get, undefined, 'should not add the getter of term values without a matrix')
		test.equal(LR.listFeatures, undefined, 'should not add the lister of features without a matrix')
		const re = await LR.getSample('S1')
		test.equal(re.rows.length, 2, 'should read the result of a sample')
		test.equal(re.groups.length, 4, 'should give the groups of the sample')
		test.deepEqual((await LR.getSample('S2')).rows, [], 'should give no entries for a sample without a significant one')
		test.equal(await LR.getSample('S3'), null, 'should give null for a sample of the dataset without a result')
		test.equal(
			await LR.getSample('../interactions'),
			null,
			'should give null for a name that is not a sample, without reading a file'
		)
		test.equal(await LR.getSample(['S1'] as any), null, 'should give null for a sample that is not a string')
	})
	test.end()
})

tape('validateLR(): rejects bad settings and files', async test => {
	await withFiles(async ds => {
		const LR = ds.queries.singleCell.LR
		const withLR = (change: any) => ({ ...ds, queries: { singleCell: { LR: { ...LR, ...change } } } })
		await rejects(test, validateLR(withLR({ method: '' })), 'LR.method must be', 'should reject a missing method')
		await rejects(
			test,
			validateLR(withLR({ fileSuffix: undefined })),
			'LR.fileSuffix must be',
			'should reject a missing file suffix'
		)
		await rejects(
			test,
			validateLR(withLR({ groupFile: 'lr/nope.tsv' })),
			'groupFile: file is not readable',
			'should reject a group file that is not readable'
		)
		await rejects(
			test,
			validateLR(withLR({ matrix: { pathway: 'lr/nope.h5' } })),
			'matrix.pathway: file is not readable',
			'should reject a matrix file that is not readable'
		)
		await rejects(
			test,
			validateLR(withLR({ matrix: { gene: 'lr/groups.tsv' } })),
			'unknown feature type gene',
			'should reject an unknown feature type'
		)
		await rejects(
			test,
			validateLR(withLR({ fileSuffix: '.txt' })),
			'no result file for sample S1',
			'should reject a sample of the group file without a result file'
		)
		const unknownSample = withLR({})
		unknownSample.cohort = { termdb: { q: { sampleName2id: name => (name == 'S1' ? 1 : undefined) } } }
		await rejects(
			test,
			validateLR(unknownSample),
			'unknown sample S2',
			'should reject a sample that is not a sample of the dataset'
		)
	})
	test.end()
})

tape('validateLR(): the separate set of the spatial samples', async test => {
	await withFiles(async (ds, tmpdir) => {
		// a second set of files, of another sample and with other cell groups
		await fs.mkdir(path.join(tmpdir, 'spatial', 'samples'), { recursive: true })
		await fs.writeFile(path.join(tmpdir, 'spatial', 'interactions.tsv'), interactionsTsv + '\n')
		const writeGroups = (sample: string) =>
			fs.writeFile(
				path.join(tmpdir, 'spatial', 'groups.tsv'),
				['sample\tgroup\tparent\tcells', `${sample}\tStroma\t\t20`, `${sample}\tB/Plasma Cell\t\t30`].join('\n') + '\n'
			)
		await writeGroups('S3')
		const sampleTsv = ['source\ttarget\tinteraction\tprob\tpval', 'Stroma\tB/Plasma Cell\tCD99_CD99\t0.01\t0'].join(
			'\n'
		)
		await fs.writeFile(path.join(tmpdir, 'spatial', 'samples', 'S3.tsv'), sampleTsv + '\n')
		await fs.writeFile(path.join(tmpdir, 'spatial', 'samples', 'S1.tsv'), sampleTsv + '\n')
		const sc = ds.queries.singleCell
		sc.spatialLR = {
			method: 'CellChat (spatial)',
			interactionFile: 'spatial/interactions.tsv',
			groupFile: 'spatial/groups.tsv',
			folder: 'spatial/samples',
			fileSuffix: '.tsv'
		}
		await validateLR(ds)
		await validateLR(ds, 'spatialLR')
		test.deepEqual([...sc.spatialLR.sample2groups.keys()], ['S3'], 'should add the samples of the separate set')
		test.deepEqual(
			sc.spatialLR.groupLst.map(g => g.name),
			['B/Plasma Cell', 'Stroma'],
			'should give the separate set its own cell groups'
		)
		test.deepEqual(
			sc.LR.groupLst.map(g => g.name),
			['T', 'B', 'M', 'CD4', 'CD8'],
			'should leave the cell groups of LR as they are'
		)
		test.deepEqual([...sc.LR.sample2groups.keys()], ['S1', 'S2'], 'should leave the samples of LR as they are')
		test.equal(getLRSetOfSample(ds, 'S3'), sc.spatialLR, 'should find a sample of the separate set in it')
		test.equal(getLRSetOfSample(ds, 'S1'), sc.LR, 'should find a sample of LR in LR')
		test.equal(getLRSetOfSample(ds, 'S9'), undefined, 'should find a sample without a result in no set')
		test.equal(
			(await sc.spatialLR.getSample('S3')).resultSet,
			'spatialLR',
			'should name the set in the result of its sample'
		)
		test.equal((await sc.LR.getSample('S1')).resultSet, undefined, 'should not name a set in a result of LR')

		sc.spatialLR.matrix = { pathway: 'spatial/pathway.h5' }
		await rejects(test, validateLR(ds, 'spatialLR'), 'matrix is not supported', 'should refuse a matrix')
		delete sc.spatialLR.matrix
		await writeGroups('S1')
		await rejects(test, validateLR(ds, 'spatialLR'), 'is also in singleCell.LR', 'should refuse a sample of LR')

		// the messages name the set that has the problem
		await writeGroups('S3')
		await validateLR(ds, 'spatialLR')
		await fs.writeFile(path.join(tmpdir, 'spatial', 'samples', 'S3.tsv'), sampleTsv.replace('0.01', '-1') + '\n')
		await rejects(
			test,
			sc.spatialLR.getSample('S3'),
			'singleCell.spatialLR result of S3: prob',
			'should name the separate set in an error of a result file'
		)
		await writeGroups('')
		await rejects(
			test,
			validateLR(ds, 'spatialLR'),
			'singleCell.spatialLR.groupFile: blank sample',
			'should name the separate set in an error of its group file'
		)
		await fs.writeFile(path.join(tmpdir, 'spatial', 'interactions.tsv'), interactionsTsv.split('\n')[0] + '\n')
		await rejects(
			test,
			validateLR(ds, 'spatialLR'),
			'singleCell.spatialLR.interactionFile: no interactions',
			'should name the separate set in an error of its interaction file'
		)
		sc.spatialLR.interactionFile = 'spatial/missing.tsv'
		await rejects(
			test,
			validateLR(ds, 'spatialLR'),
			'singleCell.spatialLR.interactionFile: file is not readable',
			'should name the separate set when its file is not readable'
		)
	})
	test.end()
})

tape('validate_query_singleCell(): a sample with only a ligand-receptor result is a single-cell sample', async test => {
	await withFiles(async (ds, tmpdir) => {
		// S1 has a plot file and a ligand-receptor result, S2 a result only, P1 a plot file only
		await fs.mkdir(path.join(tmpdir, 'sc'))
		await fs.writeFile(path.join(tmpdir, 'sc', 'S1.tsv'), 'cell\tx\ty\n')
		await fs.writeFile(path.join(tmpdir, 'sc', 'P1.tsv'), 'cell\tx\ty\n')
		const sample2id = new Map([
			['S1', 1],
			['S2', 2],
			['P1', 4]
		])
		ds.cohort.termdb.q.sampleName2id = name => sample2id.get(name)
		ds.queries.singleCell.data = {
			plots: [{ name: 'UMAP', folder: 'sc', fileSuffix: '.tsv', colorColumns: [], coordsColumns: { x: 1, y: 2 } }]
		}
		await validate_query_singleCell(ds, {})
		const { samples, data } = ds.queries.singleCell
		const re = await samples.get({})
		test.deepEqual(
			re.samples.map(s => s.sample).sort(),
			['P1', 'S1', 'S2'],
			'should list each sample once, including the one with only a ligand-receptor result'
		)
		test.deepEqual(
			[...samples.sampleMappingCache.sampleIntIds].sort(),
			[1, 2, 4],
			'should register the samples in the sample mapping cache, for filtering'
		)
		const plotsOf = async (sID: string) =>
			(await data.get({ sample: { sID }, plots: ['UMAP'], checkPlotAvailability: true })).plots.map(p => p.name)
		test.deepEqual(
			await plotsOf('S2'),
			[LR_PLOT_NAME],
			'should report only the ligand-receptor plot for a sample without a plot file'
		)
		test.ok((await plotsOf('S1')).includes(LR_PLOT_NAME), 'should report it for a sample that also has a plot file')
		test.deepEqual(await plotsOf('P1'), ['UMAP', 'dictionary'], 'should not report it for a sample without a result')
	})
	test.end()
})

tape('termdb/singleCell/LR request checker and handler', async test => {
	test.deepEqual(
		validTermdbSingleCellLRRequest({ genome: 'hg38', dslabel: 'A', sample: 'S1', other: 1 }),
		{ genome: 'hg38', dslabel: 'A', sample: 'S1' },
		'should keep the genome, dataset and sample'
	)
	test.equal(
		validTermdbSingleCellLRRequest({ genome: 'hg38', dslabel: 'A', sample: 2646 }).sample,
		'2646',
		'should turn a sample name of digits, which a GET request delivers as a number, into a string'
	)
	for (const sample of [undefined, '', ['S1', 'S2'], { sID: 'S1' }]) {
		throwsWith(
			test,
			() => validTermdbSingleCellLRRequest({ genome: 'hg38', dslabel: 'A', sample }),
			'sample must be a non-empty string or a number',
			`should reject sample=${JSON.stringify(sample)}`
		)
	}

	await withFiles(async ds => {
		await validateLR(ds)
		const genomes = { hg38: { datasets: { A: ds, B: { queries: { singleCell: {} } } } } }
		const request = async (query: any, canAccess = async () => true) => {
			let sent: any, status: number | undefined
			const res = { send: r => (sent = r), status: s => (status = s) }
			await init({ genomes }, canAccess)({ query }, res)
			return { sent, status }
		}
		const q = { genome: 'hg38', dslabel: 'A', sample: 'S1' }
		const ok = await request(q)
		test.equal(ok.sent.rows?.length, 2, 'should send the result of a sample')
		test.deepEqual(
			Object.keys(ok.sent).sort(),
			['groups', 'interactions', 'rows'],
			'should send the groups, entries and interactions'
		)
		test.deepEqual(
			(await request({ ...q, sample: 'S3' })).sent,
			{ nodata: true },
			'should send nodata for a sample without a result'
		)
		const denied = await request(q, async () => false)
		test.equal(denied.status, 401, 'should respond with 401 when the request may not read sample data')
		test.notOk(denied.sent.rows, 'should not send the result then')
		// a meta result: its summary is served as the result of a sample, except on a dataset that decides per
		// request which samples may be read
		ds.queries.singleCell.data.plots = [{ name: 'combined', isMetaResult: true }]
		test.equal(
			isLRSummaryWithheld(ds, 'combined'),
			false,
			'should not withhold the summary on a dataset without a sample limit'
		)
		test.notOk((await request({ ...q, sample: 'combined' })).sent.error, 'should serve a meta result there')
		for (const hook of ['canGetSingleSampleData', 'getAdditionalFilter']) {
			ds.cohort.termdb[hook] = () => true
			test.equal(isLRSummaryWithheld(ds, 'combined'), true, `should withhold the summary on a dataset with ${hook}()`)
			test.equal(isLRSummaryWithheld(ds, 'S1'), false, 'should not withhold the result of a sample there')
			const refused = await request({ ...q, sample: 'combined' })
			test.equal(refused.sent.status, 403, 'should refuse a request for the summary there, and not ask to sign in')
			test.notOk(refused.sent.rows, 'should not send the summary then')
			test.equal((await request(q)).sent.rows?.length, 2, 'should still send the result of a sample there')
			delete ds.cohort.termdb[hook]
		}
		ds.queries.singleCell.data.plots = []
		test.equal(
			(await request({ ...q, dslabel: 'B' })).sent.error,
			'no ligand-receptor data on this dataset',
			'should send an error for a dataset without ligand-receptor data'
		)
		test.equal(
			(await request({ ...q, dslabel: 'C' })).sent.error,
			'invalid dataset name',
			'should send an error for an unknown dataset'
		)
	})
	test.end()
})

tape('termdb/singleCell/LRfeatures request checker and handler', async test => {
	const q = { genome: 'hg38', dslabel: 'A', featureType: 'pathway', source: 'B', target: 'M' }
	test.deepEqual(
		validTermdbSingleCellLRFeaturesRequest({ ...q, other: 1 }),
		q,
		'should keep the genome, dataset, feature type and the two groups'
	)
	for (const featureType of [undefined, '', 'gene', ['pathway']])
		throwsWith(
			test,
			() => validTermdbSingleCellLRFeaturesRequest({ ...q, featureType }),
			'featureType must be one of interaction, pathway, aggregate',
			`should reject featureType=${JSON.stringify(featureType)}`
		)
	for (const k of ['source', 'target'])
		for (const group of [undefined, '', 5, ['B']])
			throwsWith(
				test,
				() => validTermdbSingleCellLRFeaturesRequest({ ...q, [k]: group }),
				`${k} must be a non-empty string`,
				`should reject ${k}=${JSON.stringify(group)}`
			)

	const features = [{ feature: 'MIF', samples: 2, detected: 1 }]
	const calls: any[][] = []
	const genomes = {
		hg38: {
			datasets: {
				A: {
					queries: {
						singleCell: {
							LR: {
								groupLst: [{ name: 'B' }, { name: 'M' }],
								listFeatures: async (...args) => {
									calls.push(args)
									if (args[0] == 'interaction') throw new Error('cannot read the matrix')
									return features
								}
							}
						}
					}
				},
				// ligand-receptor data without a matrix
				B: { queries: { singleCell: { LR: { groupLst: [{ name: 'B' }, { name: 'M' }] } } } }
			}
		}
	}
	const request = async (query: any) => {
		let sent: any
		const consoleLog = console.log
		// the handler logs the error that it sends
		console.log = () => {}
		try {
			await initFeatures({ genomes })({ query }, { send: r => (sent = r) })
		} finally {
			console.log = consoleLog
		}
		return sent
	}
	test.deepEqual(await request(q), { features }, 'should send the features of the pair')
	test.deepEqual(calls, [['pathway', 'B', 'M']], 'should list the features of the feature type and the two groups')
	for (const k of ['source', 'target']) {
		test.equal(
			(await request({ ...q, [k]: 'T' })).error,
			'unknown cell group T',
			`should send an error for a ${k} that is not a cell group of the dataset`
		)
	}
	test.equal(calls.length, 1, 'should not list features for an unknown cell group')
	test.equal(
		(await request({ ...q, featureType: 'interaction' })).error,
		'cannot read the matrix',
		'should send the error of a list that fails'
	)
	test.equal(
		(await request({ ...q, dslabel: 'B' })).error,
		'no ligand-receptor matrix on this dataset',
		'should send an error for a dataset without a ligand-receptor matrix'
	)
	test.equal(
		(await request({ ...q, dslabel: 'C' })).error,
		'invalid genome or dataset name',
		'should send an error for an unknown dataset'
	)
	test.end()
})
