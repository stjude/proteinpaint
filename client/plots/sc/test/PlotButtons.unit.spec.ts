import tape from 'tape'
import { PlotButtons } from '../view/PlotButtons.ts'
import { getMockSCState } from './getMockSCApp.ts'

/**
 * Tests
 *   - constructor should set interactions, scTermdbConfig, and plotBtnsDom
 *   - update() should hide holder when no item is selected
 *   - update() should set data, settings, and item when item is selected
 *   - update() should retain previous data when new data is null
 *   - getChartBtnOpts() should return configured plot buttons
 *   - getChartBtnOpts() Summary button should be visible if dictionary is an available plot.
 *   - getChartBtnOpts() Gene expression button should be visible when geneExpression is configured and an available plot
 *   - getChartBtnOpts() Gene expression button should not be visible when geneExpression is not configured
 *   - getChartBtnOpts() Differential expression button should be visible when DEgenes is configured
 *   - getChartBtnOpts() Differential expression button should launch the plot of its cell category
 *   - getChartBtnOpts() should include only plots found in availablePlots
 *   - getChartBtnOpts() Spatial button visibility should follow data.hasSpatial
 *   - getChartBtnOpts() Spatial button should spawn the wsi plot in fixed-sample mode
 *   - getChartBtnOpts() Cell-cell communication button should be visible when LR is configured and the sample has a result
 *   - renderChartBtns() should omit disabled plot types
 *   - getSingleCellConfig() should return sampleScatter config
 *   - getSingleCellConfig() should throw when no item is selected
 *   - getSingleCellConfig() should throw when plot name is not found
 *   - getSingleCellConfig() should include colorTW when colorColumns are configured
 *   - makeScTW() should return term wrapper with sample and $id
 *   - makeScTW() should throw when no matching term is found
 */

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/sc/view/PlotButtons -***-')
	test.end()
})

/* ---- helpers ---- */

/** Chainable d3-like mock for Div/Elem */
function getMockDiv() {
	const self: any = {}
	for (const m of ['style', 'text', 'attr', 'on', 'classed']) {
		self[m] = (..._args: any[]) => self
	}
	self.append = (_tag: string) => getMockDiv()
	self.selectAll = (_sel: string) => getMockSelection()
	self.node = () => ({ value: '' })
	return self
}

function getMockSelection() {
	const self: any = {}
	self.data = (_d: any) => self
	self.enter = () => self
	self.remove = () => self
	self.filter = (_fn: any) => self
	for (const m of ['style', 'text', 'attr', 'on', 'append', 'classed']) {
		self[m] = (..._args: any[]) => self
	}
	return self
}

function getMockInteractions(overrides: any = {}) {
	const state = getMockSCState({
		termdbConfig: {
			queries: {
				singleCell: {
					data: {
						plots: [{ name: 'umap' }, { name: 'tsne' }]
					},
					geneExpression: overrides.geneExpression,
					DEgenes: overrides.DEgenes
				}
			},
			...(overrides.termdbConfig || {})
		}
	})
	return {
		id: 'sc1',
		getState: state,
		createSubplot: overrides.createSubplot || (async () => {}),
		...overrides
	} as any
}

function getPlotButtons(overrides: any = {}) {
	const interactions = getMockInteractions(overrides)
	const holder = getMockDiv()
	const pb = new PlotButtons(interactions, holder, interactions.getState.termdbConfig)
	return pb
}

/* ---- constructor ---- */

tape('constructor should set interactions, scTermdbConfig, and plotBtnsDom', test => {
	const pb = getPlotButtons()

	test.ok(pb.interactions, 'Should set interactions')
	test.equal(pb.interactions.id, 'sc1', 'Should have interactions.id')
	test.ok(pb.scTermdbConfig, 'Should set scTermdbConfig')
	test.deepEqual(
		pb.scTermdbConfig.data.plots.map((p: any) => p.name),
		['umap', 'tsne'],
		'Should have plots from termdbConfig'
	)
	test.ok(pb.plotBtnsDom, 'Should set plotBtnsDom')
	test.ok(pb.plotBtnsDom.promptDiv, 'Should have promptDiv')
	test.ok(pb.plotBtnsDom.selectPrompt, 'Should have selectPrompt')
	test.ok(pb.plotBtnsDom.btnsDiv, 'Should have btnsDiv')
	test.ok(pb.plotBtnsDom.tip, 'Should have tip (Menu)')
	test.end()
})

/* ---- update() ---- */

tape('update() should hide holder when no item is selected', test => {
	const pb = getPlotButtons()
	let displayValue
	;(pb.plotBtnsDom.holder as any).style = (prop: string, val?: string) => {
		if (prop === 'display' && typeof val === 'string' && val !== undefined) {
			displayValue = val
		}
		return pb.plotBtnsDom.holder
	}
	const settings = { sc: { item: undefined } } as any
	pb.update(settings, null)

	test.equal(displayValue, 'none', 'Should hide holder when no item')
	test.end()
})

tape('update() should set data, settings, and item when item is selected', test => {
	const pb = getPlotButtons()
	// Override renderChartBtns to avoid d3 data join in test
	pb.renderChartBtns = () => {}
	const item = { sID: 'S1', eID: 'EXP1' }
	const settings = { sc: { item } } as any
	const data = { plots: [{ name: 'umap' }] }
	pb.update(settings, data)

	test.deepEqual(pb.data, data, 'Should set data')
	test.deepEqual(pb.settings, settings, 'Should set settings')
	test.deepEqual(pb.item, item, 'Should set item')
	test.end()
})

tape('update() should retain previous data when new data is null', test => {
	const pb = getPlotButtons()
	pb.renderChartBtns = () => {}
	const item = { sID: 'S1', eID: 'EXP1' }
	const settings = { sc: { item } } as any
	const data = { plots: [{ name: 'umap' }] }

	pb.update(settings, data)
	pb.update(settings, null)

	test.deepEqual(pb.data, data, 'Should retain previous data when new data is null')
	test.end()
})

/* ---- getChartBtnOpts() ---- */

tape('getChartBtnOpts() should return configured plot buttons', test => {
	const pb = getPlotButtons()
	pb.data = { plots: [{ name: 'umap' }, { name: 'tsne' }] }
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set(['umap', 'tsne'])

	const btns = pb.getChartBtnOpts()
	const labels = btns.map(b => b.label)

	test.ok(labels.includes('umap'), 'Should include umap button')
	test.ok(labels.includes('tsne'), 'Should include tsne button')
	test.ok(labels.includes('Summary'), 'Should include Summary button')
	test.ok(labels.includes('Gene expression'), 'Should include Gene expression button')
	test.ok(labels.includes('Differential expression'), 'Should include Differential expression button')
	test.end()
})

tape('getChartBtnOpts() Summary button should be visible if dictionary is an available plot.', test => {
	const pb = getPlotButtons()
	pb.data = { plots: [] }
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set(['dictionary'])

	const btns = pb.getChartBtnOpts()
	const summary = btns.find(b => b.label === 'Summary')

	test.ok(summary, 'Should have Summary button')
	test.ok(summary!.isVisible(), 'Summary should be visible if dictionary is an available plot.')
	test.end()
})

tape(
	'getChartBtnOpts() Gene expression button should be visible when geneExpression is configured and an available plot',
	test => {
		const pb = getPlotButtons({ geneExpression: true })
		pb.data = { plots: [] }
		pb.item = { sID: 'S1', eID: 'EXP1' }
		pb.availablePlots = new Set(['Gene expression'])

		const btns = pb.getChartBtnOpts()
		const geneExp = btns.find(b => b.label === 'Gene expression')

		test.ok(
			geneExp!.isVisible(),
			'Gene expression should be visible when geneExpression is configured and its file is available'
		)
		pb.availablePlots = new Set()
		test.notOk(geneExp!.isVisible(), 'Gene expression should be hidden when its file is unavailable.')
		test.end()
	}
)

tape('getChartBtnOpts() Gene expression button should not be visible when geneExpression is not configured', test => {
	const pb = getPlotButtons()
	pb.data = { plots: [] }
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set()

	const btns = pb.getChartBtnOpts()
	const geneExp = btns.find(b => b.label === 'Gene expression')

	test.notOk(geneExp!.isVisible(), 'Gene expression should not be visible when geneExpression is not configured')
	test.end()
})

tape('getChartBtnOpts() Differential expression button should be visible when DEgenes is configured', test => {
	const pb = getPlotButtons({ DEgenes: { termId: 'cluster' } })
	pb.data = { plots: [] }
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set()

	const btns = pb.getChartBtnOpts()
	const de = btns.find(b => b.label === 'Differential expression')

	test.ok(de!.isVisible(), 'Differential expression should be visible when DEgenes is configured')
	test.end()
})

tape('getChartBtnOpts() Differential expression button should launch the plot of its cell category', test => {
	const pb = getPlotButtons({ DEgenes: { termId: 'Cluster' } })
	pb.item = { sID: 'S1', eID: 'EXP1' } as any
	pb.availablePlots = new Set()
	const btn = pb.getChartBtnOpts().find(b => b.label === 'Differential expression')
	const config = btn!.getPlotConfig!('3')
	test.deepEqual(
		[config.chartType, config.sample, config.termId, config.categoryName, config.headerText],
		['singleCellDiffExpression', { sID: 'S1', eID: 'EXP1' }, 'Cluster', '3', 'Sample: S1, Cluster 3'],
		'should be of the sample and the category'
	)
	test.end()
})

tape('getChartBtnOpts() should include only plots found in availablePlots', test => {
	const pb = getPlotButtons()
	pb.data = { plots: [{ name: 'umap' }] }
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set(['umap']) // Simulate that only umap plot is available

	const btns = pb.getChartBtnOpts()
	const umap = btns.find(b => b.label === 'umap')
	const tsne = btns.find(b => b.label === 'tsne')

	test.ok(umap, 'umap button should be present when in availablePlots')
	test.notOk(tsne, 'tsne button should not be present when not in availablePlots')
	test.end()
})

tape('getChartBtnOpts() Spatial button visibility should follow data.hasSpatial', test => {
	const pb = getPlotButtons()
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set()

	// the model's wsiBySample probe sets data.hasSpatial; absent/false = no button
	pb.data = { plots: [] }
	let spatial = pb.getChartBtnOpts().find(b => b.label === 'Spatial')
	test.ok(spatial, 'Should have a Spatial button entry')
	test.notOk(spatial!.isVisible(), 'Spatial should be hidden when data.hasSpatial is not set')

	pb.data = { plots: [], hasSpatial: true }
	spatial = pb.getChartBtnOpts().find(b => b.label === 'Spatial')
	test.ok(spatial!.isVisible(), 'Spatial should be visible when data.hasSpatial is true')
	test.end()
})

tape('getChartBtnOpts() Spatial button should spawn the wsi plot in fixed-sample mode', test => {
	const pb = getPlotButtons()
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set()
	pb.data = { plots: [], hasSpatial: true }

	const spatial = pb.getChartBtnOpts().find(b => b.label === 'Spatial')
	const config = spatial!.getPlotConfig!() as any

	test.equal(config.chartType, 'wsi', 'Should set chartType to wsi')
	test.deepEqual(config.sample, { sID: 'S1', eID: 'EXP1' }, 'Should pin the selected sample (fixed-sample mode)')
	test.equal(config.name, 'Sample: S1 Spatial', 'Should name the subplot after the sample')
	test.equal(
		config.plotName,
		'Spatial',
		'Should label the plot Spatial (section title / table button), not the raw chartType'
	)
	test.end()
})

tape(
	'getChartBtnOpts() Cell-cell communication button should be visible when LR is configured and the sample has a result',
	test => {
		const withLR = {
			termdbConfig: {
				queries: { singleCell: { data: { plots: [] }, LR: { method: 'CellChat', groups: [] } } }
			}
		}
		const pb = getPlotButtons(withLR)
		pb.data = { plots: [] }
		pb.item = { sID: 'S1', eID: 'EXP1' }
		pb.availablePlots = new Set(['ligandReceptor'])

		const lr = pb.getChartBtnOpts().find(b => b.label === 'Cell-cell communication')
		test.ok(lr, 'Should have a Cell-cell communication button entry')
		test.ok(lr!.isVisible(), 'Should be visible when LR is configured and the server lists the plot for the sample')
		pb.availablePlots = new Set()
		test.notOk(lr!.isVisible(), 'Should be hidden for a sample without a result')

		const config = lr!.getPlotConfig!() as any
		test.equal(config.chartType, 'lrChord', 'Should set chartType to lrChord')
		test.deepEqual(config.sample, { sID: 'S1', eID: 'EXP1' }, 'Should give the selected sample to the plot')
		test.equal(config.plotName, 'Cell-cell communication', 'Should label the plot, not by the raw chartType')
		test.ok(config.headerText.includes('S1'), 'Should name the sample in the header')

		const noLR = getPlotButtons()
		noLR.item = { sID: 'S1', eID: 'EXP1' }
		noLR.availablePlots = new Set(['ligandReceptor'])
		test.notOk(
			noLR
				.getChartBtnOpts()
				.find(b => b.label === 'Cell-cell communication')!
				.isVisible(),
			'Should be hidden when the dataset has no LR'
		)
		test.end()
	}
)

tape('renderChartBtns() should omit disabled plot types', test => {
	const pb = getPlotButtons({
		termdbConfig: {
			queries: {
				singleCell: {
					data: {
						plots: [{ name: 'umap' }, { name: 'tsne' }]
					},
					scApp: { disabledPlots: ['sampleScatter'] }
				}
			}
		}
	})
	pb.item = { sID: 'S1', eID: 'EXP1' }
	pb.availablePlots = new Set(['umap', 'tsne'])

	let renderedBtns: any[] = []
	const selection: any = {
		data(btns: any[]) {
			renderedBtns = btns
			return selection
		}
	}
	for (const method of ['enter', 'append', 'attr', 'style', 'text', 'on', 'remove']) selection[method] = () => selection
	;(pb.plotBtnsDom.btnsDiv as any).selectAll = () => selection

	pb.renderChartBtns()
	const labels = renderedBtns.map(b => b.label)

	test.notOk(labels.includes('umap'), 'Should omit disabled sampleScatter plots')
	test.notOk(labels.includes('tsne'), 'Should omit disabled sampleScatter plots')
	test.end()
})

/* ---- getSingleCellConfig() ---- */

tape('getSingleCellConfig() should return sampleScatter config', async test => {
	const pb = getPlotButtons()
	pb.item = { sID: 'S1', eID: 'EXP1' }

	const config = (await pb.getSingleCellConfig('umap')) as any

	test.equal(config.chartType, 'sampleScatter', 'Should set chartType to sampleScatter')
	test.equal(config.name, 'Sample: S1 (umap)', 'Should set name with sample sID')
	test.deepEqual(config.sample, { sID: 'S1', eID: 'EXP1' }, 'Should include sample')
	test.equal(config.singleCellPlot.name, 'umap', 'Should set singleCellPlot.name')
	test.deepEqual(config.singleCellPlot.sample, { sID: 'S1', eID: 'EXP1' }, 'Should set singleCellPlot.sample')
	test.end()
})

tape('getSingleCellConfig() should throw when no item is selected', async test => {
	const pb = getPlotButtons()
	pb.item = undefined

	try {
		await pb.getSingleCellConfig('umap')
		test.fail('Should have thrown')
	} catch (e: any) {
		test.ok(e.message.includes('No item selected'), 'Should throw "No item selected"')
	}
	test.end()
})

tape('getSingleCellConfig() should throw when plot name is not found', async test => {
	const pb = getPlotButtons()
	pb.item = { sID: 'S1', eID: 'EXP1' }

	try {
		await pb.getSingleCellConfig('nonexistent')
		test.fail('Should have thrown')
	} catch (e: any) {
		test.ok(e.message.includes('No plot by name nonexistent'), 'Should throw when plot name not found')
	}
	test.end()
})

tape('getSingleCellConfig() should include colorTW when colorColumns are configured', async test => {
	const pb = getPlotButtons({
		termdbConfig: {
			queries: {
				singleCell: {
					data: {
						plots: [{ name: 'umap', colorColumns: [{ name: 'cellType' }] }]
					}
				}
			},
			termType2terms: {
				'Single-cell Cell Type': [{ name: 'cellType', plot: 'umap', id: 'ct1' }]
			}
		}
	})
	pb.item = { sID: 'S1', eID: 'EXP1' }

	const config = (await pb.getSingleCellConfig('umap')) as any

	test.ok(config.colorTW, 'Should include colorTW')
	test.ok(config.colorTW.$id, 'Should have $id on colorTW')
	test.deepEqual(config.colorTW.term.sample, { sID: 'S1', eID: 'EXP1' }, 'Should set sample on colorTW term')
	test.end()
})

/* ---- makeScTW() ---- */

tape('makeScTW() should return term wrapper with sample and $id', async test => {
	const pb = getPlotButtons({
		termdbConfig: {
			queries: {
				singleCell: {
					data: {
						plots: [{ name: 'umap', colorColumns: [{ name: 'cellType' }] }]
					}
				}
			},
			termType2terms: {
				'Single-cell Cell Type': [{ name: 'cellType', plot: 'umap', id: 'ct1' }]
			}
		}
	})
	const item = { sID: 'S1', eID: 'EXP1' }
	const plot = { name: 'umap', colorColumns: [{ name: 'cellType' }] }

	const tw = await pb.makeScTW('scct', item, plot)

	test.ok(tw.$id, 'Should have $id')
	test.equal(typeof tw.$id, 'string', '$id should be a string')
	test.deepEqual(tw.term.sample, item, 'Should set sample on term')
	test.equal(tw.term.name, 'cellType', 'Should preserve term name')
	test.equal(tw.term.plot, 'umap', 'Should preserve term plot')
	test.end()
})

tape('makeScTW() should throw when no matching term is found', async test => {
	const pb = getPlotButtons()
	const item = { sID: 'S1', eID: 'EXP1' }
	const plot = { name: 'umap', colorColumns: [{ name: 'nonexistent' }] }

	try {
		await pb.makeScTW('scct', item, plot)
		test.fail('Should have thrown')
	} catch (e: any) {
		test.ok(e.message.includes('No term found for colorColumn=nonexistent'), 'Should throw when term not found')
	}
	test.end()
})
