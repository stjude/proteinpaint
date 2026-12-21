import tape from 'tape'
import { select } from 'd3-selection'
import { copyMerge } from '#rx'
import { getPlotConfig } from '../matrix.config'
import * as matrixLayout from '../matrix.layout'

/*************************
 reusable helper functions
**************************/

async function getObj(opts: any = {}) {
	const app = {
		vocabApi: {
			termdbConfig: {}
		}
	}

	const config = copyMerge(
		{
			devicePixelRatio: 1,
			settings: {
				matrix: {
					availContentHeight: 900
				}
			}
		},
		opts.config || {}
	)

	const obj: any = {
		state: {
			config: await getPlotConfig(config, app)
		},
		sampleOrder: opts.sampleOrder || new Array(5),
		visibleSampleGrps: new Set([1]),
		termOrder: [0, 1, 2, 3, 4, 5],
		termGroups: [{ name: 'test-test' }],
		numClusterTerms: opts.numClusterTerms || 50,
		dom: {
			contentNode: {
				getBoundingClientRect: () => ({ width: opts.boundingWidth || 1000 })
			},
			svg: {
				append: () => ({
					attr() {
						return this
					},
					append() {
						return {
							text() {
								return {
									attr() {
										return this
									},
									node() {
										return {
											getBBox: () => ({ width: 50 })
										}
									}
								}
							}
						}
					},
					remove() {}
				})
			}
		}
	}

	// the functions from matrix.layout are attached directly as
	// methods to an object instance that will become the `this`
	// context within the method
	for (const methodName in matrixLayout) {
		obj[methodName] = matrixLayout[methodName]
	}

	obj.settings = structuredClone(obj.state.config.settings)
	return obj
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/matrix/matrix.layout -***-')
	test.end()
})

tape('100 samples', async test => {
	const obj = await getObj({ sampleOrder: new Array(100) })
	obj.setAutoDimensions(0)
	test.deepEqual(
		obj.computedSettings,
		{
			useCanvas: false,
			colw: 8.3,
			zoomMin: 0.012048192771084336,
			zoomMax: 1.9277108433734937,
			colspace: 1,
			clusterRowh: 18
		},
		`should give the expected computedSettings for 100 samples and ${obj.availContentWidth}px width`
	)
	test.end()
})

tape('100 samples, narrow available width', async test => {
	// narrow width > 600, since matrix.layout hardcodes limit that switches from
	// using div width to document.body.contentWidth
	const obj = await getObj({ sampleOrder: new Array(100), boundingWidth: 634 })
	obj.setAutoDimensions(0)
	test.deepEqual(
		obj.computedSettings,
		{
			useCanvas: false,
			colw: 5.64,
			zoomMin: 0.01773049645390071,
			zoomMax: 2.8368794326241136,
			colspace: 0,
			clusterRowh: 18
		},
		`should give the expected computedSettings for 100 samples and ${obj.availContentWidth}px width`
	)
	test.end()
})

tape('100 samples, content div wider than needed', async test => {
	const obj = await getObj({ sampleOrder: new Array(100), boundingWidth: 2000 })
	obj.setAutoDimensions(0)
	test.deepEqual(
		obj.computedSettings,
		// test that colspace != 0,
		{ useCanvas: false, colw: 16, zoomMin: 0.00625, zoomMax: 1, colspace: 1, clusterRowh: 18 },
		`should give the expected computedSettings for 100 samples and ${obj.availContentWidth}px width, with colspace != 0`
	)
	test.end()
})

tape('1000 cases (simulated GDC gliomas)', async test => {
	// simulate GDC use case that previously led to incorrect imgW,
	// where colWithSpace was incorrectly used with s.colspace = 0
	const obj = await getObj({ sampleOrder: new Array(1000), boundingWidth: 1434 })
	obj.setAutoDimensions(130)
	test.deepEqual(
		obj.computedSettings,
		{
			useCanvas: false,
			colw: 1.234,
			zoomMin: 0.08103727714748785,
			zoomMax: 12.965964343598054,
			colspace: 0,
			clusterRowh: 18
		},
		`should give the expected computedSettings for simulated GDC gliomas hierCluster`
	)
	test.end()
})

tape('4873 cases (simulated ASH)', async test => {
	// simulate GDC use case that previously led to incorrect imgW,
	// where colWithSpace was incorrectly used with s.colspace = 0
	const obj = await getObj({ sampleOrder: new Array(4873), boundingWidth: 1521.96875, numClusterTerms: 36 })
	obj.setAutoDimensions(130)
	test.deepEqual(
		obj.computedSettings,
		{
			useCanvas: true,
			colw: 0.2712843730761338,
			zoomMin: 0.36861688296338324,
			zoomMax: 58.978701274141315,
			colspace: 0,
			clusterRowh: 20
		},
		`should give the expected computedSettings for simulated ASH hierCluster`
	)
	test.end()
})

tape('available width between measured row labels', async test => {
	const obj = await getObj({ sampleOrder: new Array(100) })
	// the content div and svg are measured, and its padding and margins are read from the computed styles
	const holder = select('body').append('div').style('width', '1000px').style('padding', '0 8px 0 2px')
	obj.dom = { contentNode: holder.node(), svg: holder.append('svg').style('margin', '20px') }
	obj.rowLabelWidths = { left: 200, right: 100 }
	obj.setAutoDimensions(130)
	const m = obj.settings.matrix
	test.equal(
		obj.availContentWidth,
		// content width - svg margins - the widths that are added to the cells for the svg width - rounding
		1000 - 40 - (m.margin.left + 200 + m.rowlabelgap) - (m.rowlabelgap + 100 + m.margin.right) - 1,
		'should be the width in the content div that is not used by the svg margins, the row labels and their gaps'
	)
	test.equal(
		obj.computedSettings.colw,
		(obj.availContentWidth - 100 * m.colspace) / 100,
		'should compute the column width from this available width'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('measured row labels that leave no width for the cells', async test => {
	const obj = await getObj({ sampleOrder: new Array(100) })
	const holder = select('body').append('div').style('width', '1000px')
	obj.dom = { contentNode: holder.node(), svg: holder.append('svg').style('margin', '20px') }
	obj.rowLabelWidths = { left: 600, right: 500 }
	obj.setAutoDimensions(130)
	test.equal(obj.availContentWidth, 200, 'should give a minimum width for the cells, instead of a negative width')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('colspace in a second layout of the same update', async test => {
	const obj = await getObj({
		sampleOrder: new Array(100),
		config: { settings: { matrix: { margin: { left: 50 } } } }
	})
	// first layout, with estimated row label widths: the columns are too narrow to show colspace
	obj.setAutoDimensions(130)
	test.equal(obj.settings.matrix.colspace, 0, 'should not show colspace in the first layout')
	// second layout, with the measured widths, as after fitToRowLabels(): colspace fits
	const holder = select('body').append('div').style('width', '1000px')
	obj.dom = { contentNode: holder.node(), svg: holder.append('svg').style('margin', '20px') }
	obj.rowLabelWidths = { left: 85, right: 0 }
	obj.setAutoDimensions(130)
	test.equal(obj.availContentWidth, 809, 'should have more width for the cells in the second layout')
	test.equal(obj.settings.matrix.colspace, 1, 'should show the configured colspace in the second layout')
	test.equal(obj.settings.matrix.colw, 7.09, 'should compute the column width with colspace between the columns')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('fitToRowLabels()', async test => {
	const obj = await getObj({ sampleOrder: new Array(100) })
	let widths: any = { left: 200, right: 100 }
	obj.getRowLabelWidths = () => widths
	obj.setAutoDimensions(130)
	test.equal(
		obj.fitToRowLabels(),
		true,
		'should request a new layout when the row labels are measured for the first time'
	)
	test.deepEqual(obj.rowLabelWidths, { left: 200, right: 100 }, 'should keep the measured widths')
	test.equal(obj.fitToRowLabels(), false, 'should not request a new layout when the widths are the same')
	widths = { left: 250, right: 100 }
	test.equal(obj.fitToRowLabels(), true, 'should request a new layout when a width has changed')
	widths = undefined
	test.equal(obj.fitToRowLabels(), false, 'should not request a new layout when the labels cannot be measured')
	test.deepEqual(obj.rowLabelWidths, { left: 250, right: 100 }, 'should keep the previous widths in that case')
	widths = { left: 300, right: 100 }
	obj.settings.matrix.availContentWidth = 1200
	test.equal(obj.fitToRowLabels(), false, 'should not request a new layout when the available width is a setting')
	test.end()
})
