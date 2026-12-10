import tape from 'tape'
import { SINGLECELL_CELLTYPE, SINGLECELL_GENE_EXPRESSION, SINGLECELL_NUMERIC_VALUE } from '#types'
import { getAuthApi, authApi } from '../../auth.js'
import { refColor } from '../../routes/termdb.sampleScatter.js'
import { init, processSamples, needsCellAnnotations } from '../plotsRoute.ts'

/**
 * Tests
 *  - singleCell color legend/category counting behavior
 *  - unsupported coordTWs + colorTW combination guard
 *  - gene expression values follow the "Scale values" option of the colorTW
 *  - the cells are annotated with the terms of the request only when the annotations are used
 */

function makeRes(test) {
	const response: { payload?: any; statusCode?: number } = {}
	return {
		response,
		res: {
			status(code) {
				response.statusCode = code
				return this
			},
			send(payload) {
				response.payload = payload
				test.ok(true, 'response sent')
			}
		}
	}
}

async function ensureOpenAuth() {
	if (authApi) return
	const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
	await getAuthApi(app, {}, {}, true)
}

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- #singleCell/plotsRoute -***-')
	test.end()
})

tape('termdb/singleCell/plots: categoryCounts from colorData generates color legend entries', async test => {
	await ensureOpenAuth()
	const ds = {
		cohort: { termdb: {} },
		queries: {
			singleCell: {
				data: {
					get: async () => ({
						plots: [
							{
								expCells: [
									{ cellId: 'cell1', category: 'A', x: 1, y: 2, geneExp: 0.2 },
									{ cellId: 'cell2', category: 'B', x: 2, y: 3, geneExp: 0.6 }
								],
								noExpCells: []
							}
						]
					})
				},
				samples: {
					getFilteredSingleCellSamples: async () => new Set<string>()
				},
				terms: [
					{
						name: 'cellType',
						values: {
							A: { color: '#111111' },
							B: { color: '#222222' }
						}
					}
				]
			}
		}
	}

	const genomes = { hg38: { datasets: { testds: ds } } }
	const handler = init({ genomes })
	const { response, res } = makeRes(test)

	const req = {
		query: {
			genome: 'hg38',
			dslabel: 'testds',
			singleCellPlot: { name: 'plotA', sample: { sID: 'S1' } },
			canvasSettings: { cutoff: 1000 },
			colorTW: {
				term: {
					type: SINGLECELL_CELLTYPE,
					name: 'cellType',
					values: {
						A: { color: '#111111' },
						B: { color: '#222222' }
					}
				},
				q: {}
			}
		}
	}

	await handler(req as any, res as any)

	test.ok(response.payload, 'returns payload')
	test.notOk(response.payload?.error, 'does not return error')
	const colorLegend = response.payload?.result?.Default?.colorLegend || []
	test.equal(colorLegend.length, 2, 'returns 2 color legend entries')
	const legendByCategory = new Map<string, any>(colorLegend as [string, any][])
	test.equal(legendByCategory.get('A')?.sampleCount, 1, 'category A count is 1')
	test.equal(legendByCategory.get('B')?.sampleCount, 1, 'category B count is 1')
	test.equal(legendByCategory.get('A')?.color, '#111111', 'category A color is mapped')
	test.equal(legendByCategory.get('B')?.color, '#222222', 'category B color is mapped')
	test.end()
})

tape('termdb/singleCell/plots: annotates the cells only for a request that uses the annotations', async test => {
	await ensureOpenAuth()
	const tw = (type: string) => ({
		term: { type, name: 'term', gene: 'TP53', plot: 'plotA', sample: { sID: 'S1' } },
		q: {}
	})
	const ds = { cohort: { termdb: {} } }
	test.equal(
		needsCellAnnotations({ colorTW: tw(SINGLECELL_CELLTYPE) } as any, ds),
		false,
		'not for a cell type colorTW'
	)
	test.equal(needsCellAnnotations({ colorTW: tw(SINGLECELL_CELLTYPE) } as any, {}), false, 'not without a ds cohort')
	test.equal(needsCellAnnotations({ colorTW: tw(SINGLECELL_NUMERIC_VALUE) } as any, ds), true, 'for a numeric colorTW')
	test.equal(
		needsCellAnnotations({ colorTW: tw(SINGLECELL_GENE_EXPRESSION) } as any, ds),
		true,
		'for a gene expression colorTW'
	)
	test.equal(needsCellAnnotations({ coordTWs: [tw(SINGLECELL_CELLTYPE)] } as any, ds), true, 'for coordTWs')
	test.equal(needsCellAnnotations({} as any, ds), true, 'for a request without a term')
	for (const rule of ['getAdditionalFilter', 'checkAccessToSampleData', 'getRestrictedTermValues']) {
		test.equal(
			needsCellAnnotations({ colorTW: tw(SINGLECELL_CELLTYPE) } as any, { cohort: { termdb: { [rule]: {} } } }),
			true,
			`for a cell type colorTW of a ds with termdb.${rule}`
		)
	}

	// annotating the cells of a term gets the cells of its plot, in addition to the cells that the route gets to plot
	const run = async (type: string) => {
		let getCount = 0
		const cells = [
			{ cellId: 'cell1', category: 'A', x: 1, y: 2 },
			{ cellId: 'cell2', category: 'B', x: 2, y: 3 },
			{ cellId: 'cell3', category: 'B', x: 3, y: 4 }
		]
		const ds = {
			cohort: { termdb: {} },
			queries: {
				singleCell: {
					data: {
						get: async () => {
							getCount++
							return { plots: [{ expCells: [], noExpCells: cells.map(c => ({ ...c })) }] }
						}
					},
					samples: { getFilteredSingleCellSamples: async () => new Set<string>() }
				}
			}
		}
		const handler = init({ genomes: { hg38: { datasets: { testds: ds } } } })
		const { response, res } = makeRes(test)
		const query = {
			genome: 'hg38',
			dslabel: 'testds',
			singleCellPlot: { name: 'plotA', sample: { sID: 'S1' } },
			canvasSettings: { cutoff: 1000 },
			colorTW: { $id: 'tw1', ...tw(type), q: { mode: 'continuous', hiddenValues: { A: 1 } } }
		}
		await handler({ query } as any, res as any)
		return { getCount, payload: response.payload }
	}
	const cellType = await run(SINGLECELL_CELLTYPE)
	test.notOk(cellType.payload?.error, 'cell type colorTW: does not return error')
	test.equal(cellType.getCount, 1, 'cell type colorTW: gets the cells once, to plot them')
	const legend = new Map<string, any>(cellType.payload?.result?.Default?.colorLegend || [])
	test.deepEqual(
		[legend.get('A')?.sampleCount, legend.get('B')?.sampleCount],
		[1, 2],
		'cell type colorTW: counts the cells of each category'
	)
	test.deepEqual(
		cellType.payload?.result?.Default?.samples?.map(s => [s.sampleId, s.category]),
		[['cell2', 'B'], ['cell3', 'B']], // prettier-ignore
		'cell type colorTW: returns the cells with their category, without those of a hidden category'
	)
	const numeric = await run(SINGLECELL_NUMERIC_VALUE)
	test.equal(numeric.getCount, 2, 'numeric colorTW: also gets the cells to annotate them')
	test.end()
})

tape('termdb/singleCell/plots: no colorTW or coordTWs emits Ref samples and legend', async test => {
	await ensureOpenAuth()
	let receivedArg: any
	const ds = {
		cohort: { termdb: {} },
		queries: {
			singleCell: {
				data: {
					get: async arg => {
						receivedArg = arg
						return {
							plots: [
								{
									expCells: [
										{ cellId: 'cell1', category: 'A', x: 1, y: 2, geneExp: 0.2 },
										{ cellId: 'cell2', category: 'B', x: 2, y: 3, geneExp: 0.6 }
									],
									noExpCells: [{ cellId: 'cell3', category: 'C', x: 3, y: 4 }]
								}
							]
						}
					}
				},
				samples: {
					getFilteredSingleCellSamples: async () => new Set<string>()
				}
			}
		}
	}

	const genomes = { hg38: { datasets: { testds: ds } } }
	const handler = init({ genomes })
	const { response, res } = makeRes(test)

	const req = {
		query: {
			genome: 'hg38',
			dslabel: 'testds',
			singleCellPlot: { name: 'plotA', sample: { sID: 'S1' } },
			canvasSettings: { cutoff: 1000 }
		}
	}

	await handler(req as any, res as any)

	test.notOk(response.payload?.error, 'does not return error')
	test.deepEqual(receivedArg?.terms, [], 'requests plot data without terms')
	const result = response.payload?.result?.Default || {}
	const colorLegend = result.colorLegend || []
	test.equal(colorLegend.length, 1, 'returns one reference color legend entry')
	const legendByCategory = new Map<string, any>(colorLegend as [string, any][])
	test.equal(legendByCategory.get('Ref')?.sampleCount, 3, 'Ref legend counts all cells')
	test.equal(legendByCategory.get('Ref')?.color, refColor, 'Ref legend uses reference color')
	test.deepEqual(
		result.samples?.map(sample => sample.sampleId),
		['cell1', 'cell2', 'cell3'],
		'returns all cells'
	)
	test.deepEqual(
		result.samples?.map(sample => sample.category),
		['Ref', 'Ref', 'Ref'],
		'emits all cells as Ref'
	)
	test.ok(
		result.samples?.every(sample => sample.shape == 'Ref'),
		'emits all cells with Ref shape'
	)
	test.end()
})

tape('termdb/singleCell/plots: no-term reference rendering uses canvas cutoff path', async test => {
	await ensureOpenAuth()
	const ds = {
		cohort: { termdb: {} },
		queries: {
			singleCell: {
				data: {
					get: async () => ({
						plots: [
							{
								expCells: [{ cellId: 'cell1', category: 'A', x: 1, y: 2 }],
								noExpCells: [{ cellId: 'cell2', category: 'B', x: 2, y: 3 }]
							}
						]
					})
				},
				samples: {
					getFilteredSingleCellSamples: async () => new Set<string>()
				}
			}
		}
	}

	const genomes = { hg38: { datasets: { testds: ds } } }
	const handler = init({ genomes })
	const { response, res } = makeRes(test)

	const req = {
		query: {
			genome: 'hg38',
			dslabel: 'testds',
			singleCellPlot: { name: 'plotA', sample: { sID: 'S1' } },
			canvasSettings: {
				cutoff: 2,
				width: 20,
				height: 20,
				radius: 1,
				opacity: 1,
				startColor: '#d3d3d3',
				stopColor: '#ff0000'
			}
		}
	}

	await handler(req as any, res as any)

	test.notOk(response.payload?.error, 'does not return error')
	const result = response.payload?.result?.Default || {}
	const legendByCategory = new Map<string, any>((result.colorLegend || []) as [string, any][])
	test.equal(legendByCategory.get('Ref')?.sampleCount, 2, 'Ref legend counts canvas-rendered cells')
	test.equal(legendByCategory.get('Ref')?.color, refColor, 'Ref legend uses reference color')
	test.equal(result.totalSampleCount, 2, 'reports total sample count for canvas path')
	test.match(result.src, /^data:image\/png;base64,/, 'returns a rendered canvas image')
	test.notOk(result.samples, 'does not return samples in canvas path')
	test.end()
})

tape('termdb/singleCell/plots: coordTWs + colorTW returns explicit not-implemented error', async test => {
	const ds = {
		cohort: { termdb: {} },
		queries: {
			singleCell: {
				data: {
					get: async () => {
						throw new Error('singleCell.data.get should not run for unsupported combined mode')
					}
				},
				samples: {
					getFilteredSingleCellSamples: async () => new Set<string>()
				}
			}
		}
	}

	const genomes = { hg38: { datasets: { testds: ds } } }
	const handler = init({ genomes })
	const { response, res } = makeRes(test)

	const req = {
		query: {
			genome: 'hg38',
			dslabel: 'testds',
			singleCellPlot: { name: 'plotA', sample: { sID: 'S1' } },
			canvasSettings: { cutoff: 1000 },
			colorTW: {
				term: { type: SINGLECELL_CELLTYPE, name: 'cellType' },
				q: {}
			},
			coordTWs: [
				{
					term: { type: SINGLECELL_GENE_EXPRESSION, gene: 'TP53', name: 'tp53' },
					q: {}
				}
			]
		}
	}

	await handler(req as any, res as any)

	test.ok(response.payload?.error, 'returns error payload')
	test.match(
		String(response.payload.error),
		/coordTWs with colorTW is not implemented/,
		'returns explicit unsupported combination error'
	)
	test.end()
})

tape('termdb/singleCell/plots: gene-expression colorTW populates gene range', async test => {
	await ensureOpenAuth()
	const ds = {
		cohort: { termdb: {} },
		queries: {
			singleCell: {
				geneExpression: {
					get: async () => ({ cell1: 0.1, cell2: 0.9 })
				},
				data: {
					get: async arg => {
						test.equal(arg.terms[0].term.gene, 'TP53', 'passes colorTW gene to singleCell data query')
						return {
							plots: [
								{
									expCells: [
										{ cellId: 'cell1', category: 'Default', x: 1, y: 2, geneExp: 0.1 },
										{ cellId: 'cell2', category: 'Default', x: 2, y: 3, geneExp: 0.9 }
									],
									noExpCells: []
								}
							]
						}
					}
				},
				samples: {
					getFilteredSingleCellSamples: async () => new Set<string>()
				}
			}
		}
	}

	const genomes = { hg38: { datasets: { testds: ds } } }
	const handler = init({ genomes })
	const { response, res } = makeRes(test)

	const req = {
		query: {
			genome: 'hg38',
			dslabel: 'testds',
			singleCellPlot: { name: 'plotA', sample: { sID: 'S1' } },
			canvasSettings: { cutoff: 1000 },
			colorTW: {
				term: { type: SINGLECELL_GENE_EXPRESSION, gene: 'TP53', name: 'tp53' },
				q: {}
			}
		}
	}

	await handler(req as any, res as any)

	test.notOk(response.payload?.error, 'does not return error')
	test.equal(response.payload?.range?.geMin, 0.1, 'returns finite geMin')
	test.equal(response.payload?.range?.geMax, 0.9, 'returns finite geMax')
	test.end()
})

tape('termdb/singleCell/plots: numeric colors reuse validated matrix values and bins', test => {
	const cells = ['missing', 'zero', 'negative', 'positive'].map((cellId, i) => ({
		cellId,
		x: i,
		y: i,
		category: 'wrong column'
	}))
	const colorData: any = { plots: [{ expCells: [], noExpCells: cells }] }
	const data: any = {
		samples: {
			zero: { score: { value: 0, key: 0 } },
			negative: { score: { value: -2, key: -2 } },
			positive: { score: { value: 3, key: 3 } }
		}
	}
	const tw: any = { $id: 'score', term: { type: SINGLECELL_NUMERIC_VALUE }, q: { mode: 'continuous' } }
	const result = processSamples([], colorData, new Set(), tw, {}, {}, data)
	test.deepEqual(
		result.samples.map(s => s.category),
		['0', '-2', '3'],
		'uses matrix values and omits missing cells'
	)
	test.equal(result.geMin, -2, 'negative minimum')
	test.equal(result.geMax, 3, 'positive maximum')
	test.equal(result.totalCellCount, 3, 'counts valid cells, including zero')
	test.equal(result.categoryCounts.size, 0, 'does not allocate one legend entry per continuous value')

	tw.q = { mode: 'discrete', hiddenValues: { low: true } }
	data.samples.zero.score.key = 'low'
	data.samples.negative.score.key = 'low'
	data.samples.positive.score.key = 'high'
	const binned = processSamples([], colorData, new Set(), tw, {}, {}, data)
	test.deepEqual(
		[...binned.categoryCounts],
		[
			['low', 2],
			['high', 1]
		],
		'counts matrix bins'
	)
	test.deepEqual(
		binned.samples.map(s => s.sampleId),
		['positive'],
		'omits hidden bins from rendering'
	)
	test.end()
})

tape('termdb/singleCell/plots: gene expression values follow the "Scale values" option of the colorTW', test => {
	const expCells = [
		{ cellId: 'c1', x: 0, y: 0, geneExp: 9 },
		{ cellId: 'c2', x: 1, y: 1, geneExp: 999 },
		{ cellId: 'c3', x: 2, y: 2, geneExp: -1 }
	]
	const noExpCells = [{ cellId: 'c4', x: 3, y: 3 }]
	const colorData: any = { plots: [{ expCells, noExpCells }] }
	const getResult = (q: any) => {
		const tw: any = { $id: 'ge', term: { type: SINGLECELL_GENE_EXPRESSION, gene: 'TP53' }, q }
		return processSamples([], colorData, new Set(), tw, {}, {}, { samples: {} } as any)
	}
	const getValues = result => result.samples.map(s => s.geneExp)

	const plain = getResult({ mode: 'continuous' })
	test.deepEqual(getValues(plain), [9, 999, -1, undefined], 'should keep the values without a "Scale values" option')
	test.deepEqual([plain.geMin, plain.geMax], [-1, 999], 'should give the range of the values')

	const logged = getResult({ mode: 'continuous', transform: 'log10p1' })
	test.deepEqual(
		getValues(logged),
		[1, 3, undefined, undefined],
		"should give log10(value+1) for q.transform='log10p1', and no value for a cell whose value has no log"
	)
	test.deepEqual([logged.geMin, logged.geMax], [1, 3], 'should give the range of the log values')
	test.equal(logged.totalCellCount, 4, 'should still count and plot a cell whose value has no log')

	const scaled = getResult({ mode: 'continuous', scale: 10 })
	test.deepEqual(getValues(scaled), [0.9, 99.9, -0.1, undefined], 'should divide the values by q.scale')
	test.deepEqual([scaled.geMin, scaled.geMax], [-0.1, 99.9], 'should give the range of the scaled values')

	test.deepEqual(
		expCells.map(c => c.geneExp),
		[9, 999, -1],
		'should not edit the cells of the plot data, which a dataset may cache'
	)
	test.end()
})

tape(
	'termdb/singleCell/plots: names are at the median of the plotted cells, and returned with the cells',
	async test => {
		await ensureOpenAuth()
		// B cells of two samples, T cells of S2 only, and a cell without a name
		const expCells = [
			{ cellId: 'c1', category: 'A', x: 1, y: 10, label: 'B cells' },
			{ cellId: 'c2', category: 'A', x: 3, y: 30, label: 'B cells' },
			{ cellId: 'c3', category: 'A', x: 100, y: 20, label: 'B cells' },
			{ cellId: 'c4', category: 'A', x: 5, y: 6, label: 'T cells' },
			{ cellId: 'c5', category: 'A', x: 50, y: 50 }
		]
		const cell2sample = new Map([['c1', 'S1'], ['c2', 'S1'], ['c3', 'S2'], ['c4', 'S2'], ['c5', 'S1']]) // prettier-ignore
		const ds = (filtered: string[]) => ({
			cohort: { termdb: {} },
			queries: {
				singleCell: {
					data: {
						get: async () => ({ plots: [{ expCells, noExpCells: [] }] }),
						metaIdMap: new Map([['combined', cell2sample]])
					},
					samples: { getFilteredSingleCellSamples: async () => new Set<string>(filtered) },
					terms: [{ name: 'cellType', values: { A: { color: '#111111' } } }]
				}
			}
		})
		const run = async (filtered: string[]) => {
			const handler = init({ genomes: { hg38: { datasets: { testds: ds(filtered) } } } })
			const { response, res } = makeRes(test)
			const query = {
				genome: 'hg38',
				dslabel: 'testds',
				singleCellPlot: { name: 'plotA', sample: { sID: 'combined', isMetaResult: true } },
				canvasSettings: { cutoff: 1000 },
				...(filtered.length ? { filter: { type: 'tvslst', in: true, join: '', lst: [{}] } } : {}),
				colorTW: { term: { type: SINGLECELL_CELLTYPE, name: 'cellType', values: { A: { color: '#111111' } } }, q: {} }
			}
			await handler({ query } as any, res as any)
			return response.payload?.result?.Default
		}
		const all = await run([])
		test.equal(all?.samples?.length, 5, 'should return the cells below the cutoff')
		test.deepEqual(
			all?.labels,
			[
				{ text: 'B cells', x: 3, y: 20 },
				{ text: 'T cells', x: 5, y: 6 }
			],
			'should return each name at the median of its cells, in the coordinates of the cells'
		)
		test.equal(all?.colorDomain, undefined, 'should return no color scale for a column that is not a pathway')

		const s1 = await run(['S1'])
		test.equal(s1?.samples?.length, 3, 'should plot only the cells of the samples of the cohort filter')
		test.deepEqual(
			s1?.labels,
			[{ text: 'B cells', x: 2, y: 20 }],
			'should place a name at the median of the plotted cells only, and give no name to a group without a plotted cell'
		)
		test.end()
	}
)
