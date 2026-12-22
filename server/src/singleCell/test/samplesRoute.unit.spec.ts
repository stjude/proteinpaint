import tape from 'tape'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { validate_query_singleCell } from '../samplesRoute.ts'
import { mayAllowLRPathwayValues } from '../lrPathwayColumns.ts'
import serverconfig from '#src/serverconfig.js'

/**
 * Tests
 *  - a ds supplying its own getters is validated without plot folders (the GDC shape)
 *  - sample2gene2expressionBins is seeded even for a ds-supplied geneExpression getter
 *  - missing plots[] is rejected for every ds, including one supplying every getter
 *  - missing plot.folder is rejected whenever a built-in file-based path will read it
 *  - missing geneExpression.folder is rejected when no geneExpression.get is supplied
 *  - the built-in file-based getters reject a sample id that would traverse out of tpmasterdir
 *  - a meta result gives the cell type fraction terms of each of its cell type columns
 *  - with a filter, the sample list has only the samples that are listed without one
 */

/** plots[] as GDC declares them: color/coords columns, but no folder, since data comes from an API */
const apiPlots = [{ name: 'UMAP', colorColumns: [{ name: 'Cluster' }], coordsColumns: { x: 4, y: 5 } }]

function makeDs(singleCell) {
	return { queries: { singleCell } } as any
}

async function rejects(test, ds, expected, msg) {
	try {
		await validate_query_singleCell(ds, {})
		test.fail(msg + ' (did not throw)')
	} catch (e: any) {
		test.equal(e.message || e, expected, msg)
	}
}

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- #singleCell/samplesRoute -***-')
	test.end()
})

tape('validate_query_singleCell: ds-supplied getters need no folders', async test => {
	const ds = makeDs({
		samples: { get: async () => ({ samples: [] }) },
		data: { get: async () => ({}), plots: apiPlots },
		geneExpression: { get: async () => ({}) },
		DEgenes: { termId: 'Cluster', get: async () => [] }
	})

	await validate_query_singleCell(ds, {})

	test.pass('validated a ds whose plots have no folder')
	test.deepEqual(
		ds.queries.singleCell.geneExpression.sample2gene2expressionBins,
		new Map(),
		'should seed sample2gene2expressionBins as an empty Map for a ds-supplied getter, since getDefaultBins reads it'
	)
	test.ok(Array.isArray(ds.queries.singleCell.terms), 'should build colorColumn terms')
	test.end()
})

tape('validate_query_singleCell: rejects an incomplete ds that supplies no getter', async test => {
	await rejects(
		test,
		makeDs({ samples: { get: async () => ({}) }, data: {} }),
		'singleCell.data.plots[] missing',
		'should reject missing plots[]'
	)

	// plots[] is required even when the ds supplies every getter, because colorColumn2terms() reads it
	await rejects(
		test,
		makeDs({ samples: { get: async () => ({}) }, data: { get: async () => ({}) } }),
		'singleCell.data.plots[] missing',
		'should reject missing plots[] even with a ds-supplied data.get'
	)

	await rejects(
		test,
		makeDs({ samples: { get: async () => ({}) }, data: { plots: apiPlots } }),
		'plot.folder missing',
		'should reject a plot without a folder when data.get is missing'
	)

	// validateSamples() reads plot.folder too, so a ds-supplied data.get does not excuse it when
	// samples.get is absent
	await rejects(
		test,
		makeDs({ samples: {}, data: { get: async () => ({}), plots: apiPlots } }),
		'plot.folder missing',
		'should reject a plot without a folder when samples.get is missing, even with data.get'
	)

	await rejects(
		test,
		makeDs({
			samples: { get: async () => ({}) },
			data: { get: async () => ({}), plots: apiPlots },
			geneExpression: {}
		}),
		'singleCell.geneExpression.folder missing',
		'should reject geneExpression without a folder'
	)

	test.end()
})

tape('built-in getters screen the sample id for path traversal', async test => {
	// no data.get / geneExpression.get, so the built-in file-based getters are installed
	const ds = makeDs({
		samples: { get: async () => ({}) },
		data: { plots: [{ ...apiPlots[0], folder: 'files/sc' }] },
		geneExpression: { folder: 'files/sc/geneExp' }
	})
	await validate_query_singleCell(ds, {})
	const { data, geneExpression } = ds.queries.singleCell

	// checkPlotAvailability is the worst case: it reports back which files are readable, so an
	// unscreened id is a file-existence oracle for any path outside tpmasterdir
	const escaping = { sID: '../../../../etc/passwd' }
	for (const [label, fn] of [
		['data.get', () => data.get({ sample: escaping, plots: ['UMAP'], checkPlotAvailability: true })],
		['geneExpression.get', () => geneExpression.get({}, escaping, 'TP53')]
	] as [string, () => Promise<any>][]) {
		try {
			await fn()
			test.fail(`${label} did not reject a traversing sample id`)
		} catch (e: any) {
			test.equal(e.message || e, 'invalid sample id', `${label} should reject a traversing sample id`)
		}
	}

	// a native sample name (derived from a file name in plot.folder) must still pass the screen;
	// its missing data file is reported as an unavailable plot, not as an invalid id
	const re = await data.get({ sample: { sID: 'SJALL040053_D1' }, plots: ['UMAP'], checkPlotAvailability: true })
	test.deepEqual(re, { plots: [] }, 'should accept a legitimate sample name')

	test.end()
})

tape('validate_query_singleCell: native sample list includes plot and image-only samples once', async test => {
	const oldTpMasterDir = serverconfig.tpmasterdir
	const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'pp-sc-samples-'))
	serverconfig.tpmasterdir = tmpdir

	try {
		await fs.mkdir(path.join(tmpdir, 'sc'))
		await fs.mkdir(path.join(tmpdir, 'spatial'))
		await fs.mkdir(path.join(tmpdir, 'sequence'))
		await fs.writeFile(path.join(tmpdir, 'sc', 'plot-only.tsv'), 'cell\tx\ty\n')
		await fs.writeFile(path.join(tmpdir, 'sc', 'plot-and-spatial.tsv'), 'cell\tx\ty\n')
		await fs.mkdir(path.join(tmpdir, 'spatial', 'plot-and-spatial'))
		await fs.mkdir(path.join(tmpdir, 'spatial', 'image-only'))
		await fs.mkdir(path.join(tmpdir, 'sequence', 'sequence-only'))
		await fs.mkdir(path.join(tmpdir, 'sequence', 'sequence-only', 'image'))

		const sample2id = new Map([
			['plot-only', 1],
			['plot-and-spatial', 2],
			['image-only', 3],
			['sequence-only', 4]
		])
		const ds = {
			queries: {
				w2: {
					folder: 'spatial',
					sequenceFolder: 'sequence'
				},
				singleCell: {
					samples: {},
					data: {
						get: async () => ({}),
						plots: [{ ...apiPlots[0], folder: 'sc', fileSuffix: '.tsv' }]
					}
				}
			},
			cohort: {
				termdb: {
					q: {
						sampleName2id: name => sample2id.get(name)
					}
				}
			}
		} as any

		await validate_query_singleCell(ds, {})
		const re = await ds.queries.singleCell.samples.get({})
		const sampleNames = re.samples.map(s => s.sample).sort()

		test.deepEqual(
			sampleNames,
			['image-only', 'plot-and-spatial', 'plot-only', 'sequence-only'],
			'should include plot-only, plot+spatial, image-only, and sequence-only samples'
		)
		test.equal(
			re.samples.filter(s => s.sample == 'plot-and-spatial').length,
			1,
			'should not duplicate a sample that has both plot data and spatial data'
		)
		test.deepEqual(
			[...ds.queries.singleCell.samples.sampleMappingCache.sampleIntIds].sort(),
			[1, 2, 3, 4],
			'should register plot, spatial, and sequence samples in the sample mapping cache'
		)
	} finally {
		serverconfig.tpmasterdir = oldTpMasterDir
		await fs.rm(tmpdir, { recursive: true, force: true })
	}

	test.end()
})

tape('validate_query_singleCell: a meta result with a ligand-receptor summary is listed once', async test => {
	const oldTpMasterDir = serverconfig.tpmasterdir
	const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'pp-sc-meta-lr-'))
	serverconfig.tpmasterdir = tmpdir

	try {
		await fs.mkdir(path.join(tmpdir, 'meta'))
		await fs.mkdir(path.join(tmpdir, 'lr', 'samples'), { recursive: true })
		await fs.writeFile(path.join(tmpdir, 'meta', 'combined.tsv'), 'cell\tsample\tx\ty\tlineage\nc1\tS1\t1\t2\tB\n')
		await fs.writeFile(
			path.join(tmpdir, 'lr', 'interactions.tsv'),
			'interaction\tname\tligandGenes\treceptorGenes\tpathway\tannotation\tevidence\tcofactors\n' +
				'MIF_CD74_CD44\tMIF - (CD74+CD44)\tMIF\tCD74,CD44\tMIF\tSecreted Signaling\tPMID: 1\t\n'
		)
		await fs.writeFile(
			path.join(tmpdir, 'lr', 'groups.tsv'),
			'sample\tgroup\tparent\tcells\nS1\tB\t\t50\nS1\tT\t\t40\ncombined\tB\t\t50\ncombined\tT\t\t40\n'
		)
		await fs.writeFile(
			path.join(tmpdir, 'lr', 'samples', 'S1.tsv'),
			'source\ttarget\tinteraction\tprob\tpval\nB\tT\tMIF_CD74_CD44\t0.02\t0\n'
		)
		// the summary of the meta result: sample counts in place of a p-value
		await fs.writeFile(
			path.join(tmpdir, 'lr', 'samples', 'combined.tsv'),
			'source\ttarget\tinteraction\tprob\tsamples\tsamplesAnalysed\nB\tT\tMIF_CD74_CD44\t0.02\t1\t1\n'
		)
		const ds = {
			label: 'test',
			queries: {
				singleCell: {
					samples: {},
					data: {
						// required for a plot with a cell type column
						addCellTypeFractionTerms: () => {},
						plots: [
							{
								name: 'combined',
								isMetaResult: true,
								folder: 'meta',
								fileSuffix: '.tsv',
								// the sample column comes first, and is not the cell type column
								colorColumns: [
									{ name: 'Sample', index: 1 },
									{ name: 'Lineage', index: 4 }
								],
								cellTypeColumns: [{ index: 4, cellType2label: new Map([['B', 'B cells']]) }],
								coordsColumns: { x: 2, y: 3 }
							}
						]
					},
					LR: {
						method: 'CellChat',
						interactionFile: 'lr/interactions.tsv',
						groupFile: 'lr/groups.tsv',
						folder: 'lr/samples',
						fileSuffix: '.tsv',
						// the plot gets pathway columns
						getCellGroup: row => row[4]
					}
				}
			},
			cohort: { termdb: { q: { sampleName2id: name => (name == 'S1' ? 1 : undefined) } } }
		} as any

		await validate_query_singleCell(ds, {})
		const re = await ds.queries.singleCell.samples.get({})
		test.deepEqual(re.samples.map(s => s.sample).sort(), ['S1', 'combined'], 'should list the meta result once')
		test.equal(
			re.samples.find(s => s.sample == 'combined').isMetaResult,
			true,
			'should keep the meta result flagged as a meta result'
		)
		test.deepEqual(
			[...ds.queries.singleCell.samples.sampleMappingCache.sampleIntIds],
			[1],
			'should register only the cohort sample, and no undefined id'
		)

		// a pathway column is served only to a request that may read the ligand-receptor results
		const pathwayColumn = { combined: 'MIF, % of signaling sent or received' }
		const getPathway = (query: any) =>
			ds.queries.singleCell.data.get({
				sample: { sID: 'combined' },
				plots: ['combined'],
				colorBy: pathwayColumn,
				...query
			})
		try {
			await getPathway({})
			test.fail('should refuse a pathway column to a request that was not checked')
		} catch (e: any) {
			test.equal(
				e.message,
				'The cell-cell communication values are not available to this request',
				'should refuse a pathway column to a request that was not checked'
			)
		}
		const req = { query: { __protected__: {} } }
		await mayAllowLRPathwayValues(req, ds, async () => true)
		test.equal(
			(await getPathway(req.query)).plots[0].noExpCells[0].category,
			'100.00',
			'should serve it to a request that may read the results'
		)
		test.ok(
			(await ds.queries.singleCell.data.get({ sample: { sID: 'combined' }, plots: ['combined'] })).plots[0].noExpCells
				.length,
			'should serve the other columns of the plot as before'
		)

		// the summary is offered for the meta result, except on a dataset that decides per request which samples
		// may be read: termdb/singleCell/LR refuses it there
		const plotsOf = async (sID: string) =>
			(
				await ds.queries.singleCell.data.get({ sample: { sID }, plots: ['combined'], checkPlotAvailability: true })
			).plots.map(p => p.name)
		test.ok((await plotsOf('combined')).includes('ligandReceptor'), 'should offer the summary of the meta result')
		ds.cohort.termdb.getAdditionalFilter = () => undefined
		test.notOk(
			(await plotsOf('combined')).includes('ligandReceptor'),
			'should not offer the summary on a dataset that limits the samples of a request'
		)
	} finally {
		serverconfig.tpmasterdir = oldTpMasterDir
		await fs.rm(tmpdir, { recursive: true, force: true })
	}

	test.end()
})

tape('validate_query_singleCell: a filtered sample list has only the samples listed without a filter', async test => {
	const oldTpMasterDir = serverconfig.tpmasterdir
	const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'pp-sc-filtered-samples-'))
	serverconfig.tpmasterdir = tmpdir

	try {
		await fs.mkdir(path.join(tmpdir, 'meta'))
		await fs.mkdir(path.join(tmpdir, 'sc'))
		// S1, S2 and S3 have cells in the meta result. S1 and S3 also have a plot file of their own, S2 has none
		await fs.writeFile(
			path.join(tmpdir, 'meta', 'combined.tsv'),
			'cell\tsample\tx\ty\nc1\tS1\t1\t2\nc2\tS2\t3\t4\nc3\tS3\t5\t6\n'
		)
		await fs.writeFile(path.join(tmpdir, 'sc', 'S1.tsv'), 'cell\tx\ty\n')
		await fs.writeFile(path.join(tmpdir, 'sc', 'S3.tsv'), 'cell\tx\ty\n')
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
					data: {
						plots: [
							{
								name: 'combined',
								isMetaResult: true,
								folder: 'meta',
								fileSuffix: '.tsv',
								colorColumns: [{ name: 'Sample', index: 1 }],
								coordsColumns: { x: 2, y: 3 }
							},
							{ ...apiPlots[0], folder: 'sc', fileSuffix: '.tsv' }
						]
					}
				}
			},
			validate_filter0: f => f,
			// the filter keeps S1 and S2, and not S3
			cohort: {
				termdb: { q: { sampleName2id: name => sample2id.get(name) }, filterSamples: async () => new Set([1, 2]) }
			}
		} as any

		await validate_query_singleCell(ds, {})
		const { samples } = ds.queries.singleCell
		const names = async query => (await samples.get(query)).samples.map(s => s.sample).sort()
		const filter0 = { any: 'filter' }

		test.deepEqual(await names({}), ['S1', 'S3', 'combined'], 'without a filter, should list the samples with a file')
		test.deepEqual(
			await names({ filter0 }),
			['S1', 'combined'],
			'with a filter, should not list a sample that only has cells in the meta result'
		)
		test.equal(
			(await samples.get({ filter0 })).samples.find(s => s.sample == 'combined').isMetaResult,
			true,
			'with a filter, should keep the meta result flagged as a meta result'
		)
		test.deepEqual(
			[...(await samples.getFilteredSingleCellSamples({ filter0 }))].sort(),
			['S1', 'S2'],
			'the cells of the meta result should still be limited by all samples that the filter keeps'
		)
	} finally {
		serverconfig.tpmasterdir = oldTpMasterDir
		await fs.rm(tmpdir, { recursive: true, force: true })
	}

	test.end()
})

tape('validate_query_singleCell: a meta result gives cell type fraction terms of each cell type column', async test => {
	const oldTpMasterDir = serverconfig.tpmasterdir
	const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'pp-sc-meta-fractions-'))
	serverconfig.tpmasterdir = tmpdir

	// S1 and S2 are cohort samples with 4 cells each, S3 is not a cohort sample
	const rows = [
		['c1', 'S1', 'T', 'CD8_Tn'],
		['c2', 'S1', 'T', 'CD8_Tem'],
		['c3', 'S1', 'B', 'B_naive'],
		['c4', 'S1', 'B', 'B_naive'],
		['c5', 'S2', 'T', 'CD8_Tn'],
		['c6', 'S2', 'T', 'CD8_Tn'],
		['c7', 'S2', 'T', 'Dbl10'],
		['c8', 'S2', 'T', 'Dbl2'],
		['c9', 'S3', 'B', 'B_other']
	]
	/** a ds with one meta result of the rows, and the calls of its addCellTypeFractionTerms() */
	async function makeMetaDs(cellTypeColumns, metaRows = rows) {
		await fs.mkdir(path.join(tmpdir, 'meta'), { recursive: true })
		await fs.writeFile(
			path.join(tmpdir, 'meta', 'combined.tsv'),
			'cell\tsample\tx\ty\tlineage\tsubtype\n' +
				metaRows
					.map(([cell, sample, lineage, subtype]) => `${cell}\t${sample}\t1\t2\t${lineage}\t${subtype}\n`)
					.join('')
		)
		const calls: any[] = []
		const ds = {
			label: 'test',
			queries: {
				singleCell: {
					samples: {},
					data: {
						addCellTypeFractionTerms: (terms, _ds, column) => calls.push({ terms, column }),
						plots: [
							{
								name: 'combined',
								isMetaResult: true,
								folder: 'meta',
								fileSuffix: '.tsv',
								colorColumns: [
									{ name: 'Sample', index: 1 },
									{ name: 'Lineage', index: 4 },
									{ name: 'Subtype', index: 5 }
								],
								cellTypeColumns,
								coordsColumns: { x: 2, y: 3 }
							}
						]
					}
				}
			},
			cohort: { termdb: { q: { sampleName2id: name => ({ S1: 1, S2: 2 }[name]) } } }
		} as any
		return { ds, calls }
	}
	async function rejectsColumns(cellTypeColumns, metaRows, expected, msg) {
		const { ds } = await makeMetaDs(cellTypeColumns, metaRows)
		try {
			await validate_query_singleCell(ds, {})
			test.fail(msg + ' (did not throw)')
		} catch (e: any) {
			test.ok(String(e.message || e).endsWith(expected), msg)
		}
	}

	try {
		const lineageColumn = {
			index: 4,
			cellType2label: new Map([
				['T', 'T cells'],
				['B', 'B cells']
			])
		}
		const subtypeColumn = { index: 5 }
		const { ds, calls } = await makeMetaDs([lineageColumn, subtypeColumn])
		await validate_query_singleCell(ds, {})

		test.deepEqual(
			calls.map(c => c.column),
			[lineageColumn, subtypeColumn],
			'should give the ds the terms of each column, with the column'
		)
		test.deepEqual(
			calls[0].terms.map(t => [t.id, t.name]),
			[
				['T', 'T cells'],
				['B', 'B cells']
			],
			'should make the terms of the labels of a column, in their order and named by the label'
		)
		test.deepEqual(
			calls[1].terms.map(t => [t.id, t.name]),
			['B_naive', 'CD8_Tem', 'CD8_Tn', 'Dbl2', 'Dbl10'].map(id => [id, id]),
			'should make a term of each cell type of the cohort samples in a column without labels, sorted and named by the cell type'
		)
		const fractions = id => [...ds.termid2sample2value.get(id)]
		test.deepEqual(
			fractions('T'),
			[
				[1, 0.5],
				[2, 1]
			],
			'should cache the fraction of a cell type among the cells of each sample'
		)
		test.deepEqual(
			fractions('B'),
			[
				[1, 0.5],
				[2, 0]
			],
			'should cache a fraction of 0 for a sample without cells of the cell type'
		)
		test.deepEqual(
			fractions('CD8_Tn'),
			[
				[1, 0.25],
				[2, 0.5]
			],
			'should cache the fractions of a cell type of the second column, among all cells of each sample'
		)
		test.deepEqual(
			fractions('Dbl2'),
			[
				[1, 0],
				[2, 0.25]
			],
			'should cache a fraction of 0 in the second column as well'
		)
		const bTerm = calls[0].terms.find(t => t.id == 'B')
		test.deepEqual([bTerm.type, bTerm.bins.min, bTerm.bins.max], ['float', 0, 0.5], 'should bin a term from 0')

		await rejectsColumns(
			[lineageColumn, subtypeColumn],
			[...rows, ['c10', 'S1', 'T', 'B']],
			'cell type is in more than one cell type column: B',
			'should reject a cell type that is in two columns, since it is the term id'
		)
		await rejectsColumns(
			[{ index: 4, cellType2label: new Map([['NK', 'NK cells']]) }],
			rows,
			'cell type not found: NK',
			'should reject a label of a cell type that is not in the column'
		)
		await rejectsColumns(
			[{ index: 6 }],
			rows,
			'cell type column index is invalid in ds file',
			'should reject a column that is not in the file'
		)
	} finally {
		serverconfig.tpmasterdir = oldTpMasterDir
		await fs.rm(tmpdir, { recursive: true, force: true })
	}

	test.end()
})
