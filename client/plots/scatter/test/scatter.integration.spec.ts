import tape from 'tape'
import * as helpers from '../../../test/front.helpers.js'
import * as d3s from 'd3-selection'
import { detectLst, detectGte, sleep, Locator } from '../../../test/test.helpers'
import { openSummaryPlot, openPlot, getSamplelstTW } from '../../../mass/groups.js'
import { mclass } from '#shared/common.js'
import {
	getGenesetMutTw,
	getGeneVariantTw,
	getSsgseaTw,
	getScgeneexpTw,
	getScctTw
} from '../../../test/testdata/data.ts'
import { state, stateDynamicScatter, state2geneexp, state2ssgsea, state2dnameth } from './mockScatterData.ts'
import { scTestSample } from '#shared/testData'

/* Include tests for different term types in this file. 
Please add tests for UI interactions in scatter.ui.integration.spec.ts 

Tests:
    - Invalid colorTW.id
    - Invalid colorTW.term
    - Invalid plot name
    - Render TermdbTest scatter plot and open survival and summary
    - dynamic scatter of agedx & hrtavg
    - correlation statistics of agedx & hrtavg
    - linear regression of agedx & hrtavg has the Pearson R² and leaves out a hidden category
    - 2D large (webgl) scatter renders a canvas with x/y axes
    - dynamic scatter of 2-gene expression
    - dynamic scatter of 2-ssgsea
    - dynamic scatter of 2-dnameth
	- Sample view from the click menu, disco plot and lollipop
    - colorTW=geneVariant with no groupsetting
    - colorTW=geneVariant gene list
    - colorTW=ssgsea
    - Single cell scatter properly renders when colorTW = scct term
    - Single cell scatter properly renders when colorTW = scge term
	- Single cell scatter properly renders when coordTWs [scge TP53, scge KRAS] are provided
*/

const runpp = helpers.getRunPp('mass', {
	state: {
		nav: { activeTab: 1 },
		vocab: {
			dslabel: 'TermdbTest',
			genome: 'hg38-test'
		}
	},
	debug: 1
})

function getHolder() {
	return d3s.select('body').append('div')
}

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- plots/sampleScatter rendering -***-')
	test.end()
})

tape('Invalid colorTW.id', async function (test) {
	test.timeoutAfter(3000)
	const message = `Should display error for colorTW.id not found within dataset`
	const holder = getHolder()
	const id = 'Not real data'

	try {
		runpp({
			holder,
			state: {
				plots: [
					{
						chartType: 'sampleScatter',
						colorTW: { id },
						name: 'TermdbTest TSNE'
					}
				]
			}
		})

		const errorbar = await detectGte({ elem: holder.node(), selector: '.sja_errorbar' })
		test.equal(errorbar.length, 1, 'Should display only one error message.')
		test.ok(
			errorbar[0].innerText.includes(`missing dictionary term for id=${id}`),
			`Should display, "Error: no term found for ${id} [sampleScatter getPlotConfig()]".`
		)
	} catch (e: any) {
		test.fail(message + ': ' + e)
	}

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Invalid colorTW.term', async function (test) {
	test.timeoutAfter(3000)
	const holder = getHolder()
	const id = 'Not real data'
	try {
		runpp({
			holder,
			state: {
				plots: [
					{
						chartType: 'sampleScatter',
						colorTW: { term: { id } },
						name: 'TermdbTest TSNE'
					}
				]
			}
		})
		const errorbar = await detectGte({ elem: holder.node(), selector: '.sja_errorbar > div:nth-child(2)' })
		const error = 'Error: Error: Type is not defined [sampleScatter getPlotConfig()]'
		test.true(errorbar[0].innerText.startsWith(error), `Should display, "${error}...".`)
	} catch (e: any) {
		test.fail(e)
	}

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Invalid plot name', async function (test) {
	test.timeoutAfter(3000)
	const message = `Should display error for invalid plot name`
	const holder = getHolder()

	try {
		runpp({
			holder,
			state: {
				plots: [
					{
						chartType: 'sampleScatter',
						colorTW: {
							id: 'diaggrp'
						},
						name: 'Not real data'
					}
				]
			}
		})
		const errorbar = await Locator.init(holder.node()).shows('.sja_errorbar').get()
		test.equal(errorbar.length, 1, 'Should display only one error message.')
		test.ok(
			errorbar[0].innerText.includes(`plot not found with plotName`),
			'Should display, "Error: plot not found with plotName: Not real data".'
		)
	} catch (e: any) {
		test.fail(message + ': ' + e)
	}

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Render TermdbTest scatter plot and open survival and summary', function (test) {
	test.timeoutAfter(8000)
	test.plan(7)
	const holder = getHolder()
	runpp({
		holder, //Fix for test failing because survival & summary sandboxs are not destroyed.
		state,
		sampleScatter: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(scatter) {
		const scatterDiv = scatter.Inner.model.charts[0].chartDiv

		testPlot()
		testLegendTitle()
		const group = await testCreateGroup()
		const tw = getSamplelstTW([group])

		await testOpenSurvivalPlot()
		await testOpenSummaryPlot()

		if (test['_ok']) holder.remove()
		test.end()

		function testPlot() {
			const serieG = scatterDiv.select('.sjpcb-scatter-series')
			const numSymbols = serieG.selectAll('path').size()
			test.equal(
				numSymbols,
				scatter.Inner.model.charts[0].data.samples.length,
				`Should be ${scatter.Inner.model.charts[0].data.samples.length}. Rendered ${numSymbols} symbols.`
			)
		}

		function testLegendTitle() {
			const g = scatterDiv.select('.sjpcb-scatter-legend')
			test.true(g != null, 'Should have a legend')
			const texts = g.selectAll('text[data-testid="legendTitle"]')
			test.true(
				texts._groups[0][0].innerHTML.startsWith(scatter.Inner.config.colorTW.term.name),
				'colorTW legend title made'
			)
			test.true(
				texts._groups[0][1].innerHTML.startsWith(scatter.Inner.config.shapeTW.term.name),
				'shapeTW legend title made'
			)
		}

		async function testCreateGroup() {
			const samples = scatterDiv
				.select('.sjpcb-scatter-series')
				.selectAll('path')
				.nodes()
				.filter(p => p.__data__?.category === 'Acute lymphoblastic leukemia')
				.map(path => path.__data__)
			test.equal(samples.length, 36, `Group should have 36 symbols.`)

			const self = scatter.Inner
			const group = {
				name: `Group 1`,
				items: samples,
				index: 0
			}
			self.config.groups.push(group)
			return group
		}

		async function testOpenSurvivalPlot() {
			const plots = scatter.Inner.app.getState().plots
			const elem = scatter.Inner.app.Inner.dom.plotDiv.node()
			const preSandboxes = [...elem.querySelectorAll('.sjpp-sandbox')]
			const sandboxes = await detectLst({
				elem,
				selector: '.sjpp-sandbox',
				count: plots.length + 1,
				async trigger() {
					const survivalTerm = await scatter.Inner.app.vocabApi.getterm('efs')
					await openPlot('survival', survivalTerm, tw, scatter.Inner.app)
				}
			})
			const newSandbox = sandboxes.find(s => !preSandboxes.includes(s))
			test.equal(
				[...newSandbox.querySelectorAll('.sja_errorbar')].filter(b => b.style.display != 'none').length,
				0,
				'Should render survival plot without errors".'
			)
		}

		async function testOpenSummaryPlot() {
			const plots = scatter.Inner.app.getState().plots
			const elem = scatter.Inner.app.Inner.dom.plotDiv.node()
			const preSandboxes = [...elem.querySelectorAll('.sjpp-sandbox')]
			// const survivalTerm = await scatter.Inner.app.vocabApi.getterm('efs')
			const sandboxes = await detectLst({
				elem,
				selector: '.sjpp-sandbox',
				count: plots.length + 1,
				async trigger() {
					const genderTerm = await scatter.Inner.app.vocabApi.getterm('sex')
					await openSummaryPlot(genderTerm, tw, scatter.Inner.app)
				}
			})
			const newSandbox = sandboxes.find(s => !preSandboxes.includes(s))
			test.equal(
				[...newSandbox.querySelectorAll('.sja_errorbar')].filter(b => b.style.display != 'none').length,
				0,
				'Should render summary plot without errors".'
			)
		}
	}
})

tape('dynamic scatter of agedx & hrtavg', function (test) {
	test.timeoutAfter(8000)
	test.plan(2)
	const holder = getHolder()
	runpp({
		holder,
		state: stateDynamicScatter,
		sampleScatter: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		// const chart = scatter.Inner.model.charts[0]
		test.true(scatter.Inner.settings.showAxes, 'Dynamic scatter should have axes')
		scatter.Inner.settings.showContour = true
		await scatter.Inner.app.dispatch({
			type: 'plot_edit',
			id: scatter.Inner.id,
			config: { settings: { sampleScatter: scatter.Inner.settings } }
		})
		const contourG = scatter.Inner.model.charts[0].chartDiv.select('g[stroke-linejoin="round"]').node()
		test.true(
			contourG != null,
			'Scatter should have contour showing the density of points after selecting show contour'
		)
		if (test['_ok']) holder.remove()
		test.end()
	}
})

tape('correlation statistics of agedx & hrtavg', function (test) {
	test.timeoutAfter(8000)
	const holder = getHolder()
	runpp({
		holder,
		state: {
			plots: [{ ...stateDynamicScatter.plots[0], settings: { sampleScatter: { correlation: 'pearson' } } }]
		},
		sampleScatter: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		const chart = scatter.Inner.model.charts[0]
		// of the chart at the time of the call, since a new one is made with each data request
		const getText = () => scatter.Inner.model.charts[0].svg.select('text[data-testid="sjpp-scatter-correlation"]')
		// the text of the element itself, without that of its title
		const getOwnText = () => getText().node().firstChild.nodeValue

		// R² of the samples that are drawn, from the sums of squares
		const samples = chart.cohortSamples.filter(s => !s.hidden?.category && !s.hidden?.shape)
		const n = samples.length
		const xMean = samples.reduce((sum, s) => sum + s.x, 0) / n
		const yMean = samples.reduce((sum, s) => sum + s.y, 0) / n
		let sxy = 0,
			sxx = 0,
			syy = 0
		for (const s of samples) {
			sxy += (s.x - xMean) * (s.y - yMean)
			sxx += (s.x - xMean) ** 2
			syy += (s.y - yMean) ** 2
		}
		const r2 = (sxy * sxy) / (sxx * syy)

		test.equal(getText().size(), 1, 'Should show the correlation statistics below the chart')
		const match = getOwnText().match(/^Pearson R² = (\S+), P [=<] (\S+)$/)
		test.ok(match, `Should show R² and the p-value: ${getOwnText()}`)
		test.equal(chart.data.correlation.sampleSize, n, 'Should test the samples that are drawn')
		test.ok(
			Math.abs(Number(match?.[1]) - r2) <= 0.0005 + r2 * 0.05,
			`Should show the R² of the samples that are drawn: ${match?.[1]} for ${r2}`
		)
		const pvalue = Number(match?.[2])
		test.ok(pvalue >= 0 && pvalue <= 1, 'Should show a p-value between 0 and 1')
		test.equal(chart.data.correlation.method, 'pearson', 'Should get the result of the Pearson test')

		await scatter.Inner.app.dispatch({
			type: 'plot_edit',
			id: scatter.Inner.id,
			config: { settings: { sampleScatter: { correlation: 'spearman' } } }
		})
		test.ok(/^Spearman ρ = /.test(getOwnText()), `Should show the Spearman statistics: ${getOwnText()}`)

		await scatter.Inner.app.dispatch({
			type: 'plot_edit',
			id: scatter.Inner.id,
			config: { settings: { sampleScatter: { correlation: 'none' } } }
		})
		test.equal(getText().size(), 0, 'Should remove the statistics when no test is selected')
		if (test['_ok']) holder.remove()
		test.end()
	}
})

tape('linear regression of agedx & hrtavg has the Pearson R² and leaves out a hidden category', function (test) {
	test.timeoutAfter(8000)
	const holder = getHolder()
	runpp({
		holder,
		state: {
			plots: [
				{
					...stateDynamicScatter.plots[0],
					settings: { sampleScatter: { correlation: 'pearson', regression: 'Linear' } }
				}
			]
		},
		sampleScatter: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	// of the chart at the time of the call, since a new one is made with each data request
	const getChart = scatter => scatter.Inner.model.charts[0]
	const getShownR2 = scatter =>
		Number(
			getChart(scatter)
				.svg.select('text[data-testid="sjpp-scatter-correlation"]')
				.node()
				.firstChild.nodeValue.match(/^Pearson R² = (\S+), /)?.[1]
		)

	/** R² of the line that is drawn, over the samples that are drawn: 1 - the residual / the total sum of squares */
	function getLineR2(scatter) {
		const chart = getChart(scatter)
		const samples = chart.cohortSamples.filter(s => !s.hidden?.category && !s.hidden?.shape)
		// the two ends of the line, from pixels to the values of the axes
		const [[x1, y1], [x2, y2]] = chart.regressionCurve.map(p => [
			chart.xAxisScale.invert(p[0]),
			chart.yAxisScale.invert(p[1])
		])
		const slope = (y2 - y1) / (x2 - x1)
		const yMean = samples.reduce((sum, s) => sum + s.y, 0) / samples.length
		let residual = 0,
			total = 0
		for (const s of samples) {
			residual += (s.y - (y1 + slope * (s.x - x1))) ** 2
			total += (s.y - yMean) ** 2
		}
		return { r2: 1 - residual / total, n: samples.length }
	}

	function testLine(scatter, label) {
		const chart = getChart(scatter)
		test.equal(chart.regressionG.selectAll('path').size(), 1, `Should draw the regression line ${label}`)
		test.equal(chart.regressionCurve.length, 2, `Should draw a straight line ${label}`)
		const { r2, n } = getLineR2(scatter)
		const shown = getShownR2(scatter)
		test.ok(Math.abs(shown - r2) <= 0.0005 + r2 * 0.005, `Should show the R² of the line ${label}: ${shown} for ${r2}`)
		test.equal(chart.data.correlation.sampleSize, n, `Should test the samples that the line is fitted on ${label}`)
		return n
	}

	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		const n = testLine(scatter, 'of all samples')

		// hide the color category with the most samples
		const chart = getChart(scatter)
		const [label, category]: any = [...chart.colorLegend.entries()]
			.filter(([key]) => key != 'Ref')
			.sort((a: any, b: any) => b[1].sampleCount - a[1].sampleCount)[0]
		const colorTW = structuredClone(scatter.Inner.config.colorTW)
		colorTW.q.hiddenValues = { ...colorTW.q.hiddenValues, [category.key]: 1 }
		await scatter.Inner.app.dispatch({ type: 'plot_edit', id: scatter.Inner.id, config: { colorTW } })
		const n2 = testLine(scatter, `without ${label}`)
		test.equal(n2, n - category.sampleCount, `Should leave out the ${category.sampleCount} samples of ${label}`)

		if (test['_ok']) holder.remove()
		test.end()
	}
})

tape('2D large (webgl) scatter renders a canvas with x/y axes', function (test) {
	test.timeoutAfter(10000)
	const holder = getHolder()
	runpp({
		holder,
		state: {
			plots: [
				{
					chartType: 'sampleScatter',
					term: { id: 'agedx', q: { mode: 'continuous' } },
					term2: { id: 'hrtavg', q: { mode: 'continuous' } },
					// lower the cutoff so the small TermdbTest cohort renders via the webgl/canvas path
					settings: { sampleScatter: { maxSvgSamplesCutoff: 1 } }
				}
			]
		},
		sampleScatter: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		test.true(
			scatter.Inner.model.is2DLarge,
			'Should switch to 2D large (webgl) rendering when the cohort exceeds the lowered maxSvgSamplesCutoff'
		)
		// the webgl canvas is overlaid on the plot area within the same div as the axis svg
		const canvas = await detectGte({ elem: holder.node(), selector: 'canvas' })
		test.equal(canvas.length, 1, 'Should render a single webgl canvas for the 2D large scatter')
		const yTicks = await detectGte({ elem: holder.node(), selector: '.sjpcb-scatter-y-axis .tick' })
		test.true(yTicks.length > 0, 'Should render y-axis ticks around the 2D large canvas')
		const xTicks = await detectGte({ elem: holder.node(), selector: '.sjpcb-scatter-x-axis .tick' })
		test.true(xTicks.length > 0, 'Should render x-axis ticks around the 2D large canvas')
		if (test['_ok']) holder.remove()
		test.end()
	}
})

tape('dynamic scatter of 2-gene expression', function (test) {
	const holder = getHolder()
	runpp({
		holder,
		state: state2geneexp,
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		// const chart = scatter.Inner.model.charts[0]
		test.true(scatter.Inner.settings.showAxes, 'Dynamic scatter should have axes')
		if (test['_ok']) holder.remove()
		test.end()
	}
})

tape('dynamic scatter of 2-ssgsea', function (test) {
	const holder = getHolder()
	runpp({
		holder,
		state: state2ssgsea,
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		// const chart = scatter.Inner.model.charts[0]
		test.true(scatter.Inner.settings.showAxes, 'Dynamic scatter should have axes')
		if (test['_ok']) holder.remove()
		test.end()
	}
})

tape('dynamic scatter of 2-dnameth', function (test) {
	const holder = getHolder()
	runpp({
		holder,
		state: state2dnameth,
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		// const chart = scatter.Inner.model.charts[0]
		test.true(scatter.Inner.settings.showAxes, 'Dynamic scatter should have axes')
		if (test['_ok']) holder.remove()
		test.end()
	}
})

tape('Sample view from the click menu, disco plot and lollipop', test => {
	test.timeoutAfter(10000)
	const holder = getHolder()

	runpp({
		holder,
		state: {
			plots: [
				{
					chartType: 'sampleScatter',
					colorTW: { id: 'diaggrp' },
					term: { id: 'agedx', q: { mode: 'continuous' } },
					term2: { id: 'agelastvisit', q: { mode: 'continuous' } }
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})

	async function runTests(scatter) {
		scatter.on('postRender.test', null)
		const chart = scatter.Inner.model.charts[0]
		const scatterTooltip = scatter.Inner.vm.scatterTooltip
		const sample = chart.data.samples.find(s => s.sample === '3416')

		// clicks land on chart.cover, which DataPointInteractions maps back into chart.serie's
		// local space; dispatch at the dot's screen position so the same dot is picked
		const { x, y } = scatter.Inner.model.getCoordinates(chart, sample)
		const ctm = chart.serie.node().getScreenCTM()
		const clientX = ctm.a * x + ctm.c * y + ctm.e
		const clientY = ctm.b * x + ctm.d * y + ctm.f
		chart.cover.node().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }))

		// the action buttons live in DataPointInteractions' own click menu, not dom.tooltip
		const clickMenu = scatterTooltip.byChart.get(chart.id).clickMenu
		const findBtn = (text: string) =>
			clickMenu.d
				.selectAll('button')
				.filter(function (this: any) {
					return this.innerHTML == text
				})
				.node()
		// the dataset supports sample view: the name of the sample is a button that opens it there
		const findSampleBtn = () => clickMenu.d.select('[data-testid="sjpp-samplename-sampleview-btn"]').node()
		// if the click hit several overlapping dots the menu opens on the multi-hit table first;
		// pick the 3416 row to reach that sample's action menu
		if (!findSampleBtn()) {
			const row = clickMenu.d
				.selectAll('tr')
				.filter(function (this: any) {
					return this.textContent.includes('3416')
				})
				.node()
			row?.querySelector('input')?.click()
		}
		test.equal(findSampleBtn()?.textContent, '3416', 'the name of the sample is a button in the click menu')
		test.notOk(findBtn('Disco'), 'the click menu has no Disco button, as disco is a tile of sample view')
		test.notOk(findBtn('Sample view'), 'the click menu has no separate Sample view button')

		await detectGte({
			elem: holder.node(),
			selector: '[data-testid="sjpp-sampleview-switcher"]',
			count: 1,
			trigger: () => findSampleBtn().click()
		})
		test.equal(
			scatter.Inner.app.getState().plots.find(p => p.chartType == 'sampleView')?.sample?.sampleName,
			'3416',
			'a click of the name opens the sample in sample view'
		)

		// the disco plot of a dataset without sample view
		const chordTexts = await detectGte({
			elem: holder.node(),
			selector: '.chord-text',
			count: 1,
			trigger: () => {
				scatter.Inner.interactivity.openDiscoPlot(sample)
			}
		})
		const label = [...chordTexts].find(c => c.__data__?.text === 'TP53')

		if (!label) {
			test.fail('must have a TP53 gene label')
		} else {
			const trackLabelsG = await detectGte({
				elem: holder.node(),
				selector: '[data-testid="sja_sample_menu_opener"]',
				count: 2,
				trigger: () => {
					label.dispatchEvent(new MouseEvent('click'))
				}
			})

			await sleep(500)
			const trackLabels = [...trackLabelsG[0].querySelectorAll('text')]
			test.equal(
				trackLabels.filter(t => t.innerHTML.includes('unknown data source')).length,
				0,
				'must not have an error after clicking a Disco plot gene label to launch a genome browser track'
			)
			if (test['_ok']) holder.remove()
			test.end()
		}
	}
})

tape('colorTW=geneVariant with no groupsetting', function (test) {
	test.timeoutAfter(6000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleScatter',
					name: 'TermdbTest TSNE',
					colorTW: { term: { gene: 'TP53', name: 'TP53', type: 'geneVariant' } }
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		const dots = scatter.Inner.view.dom.mainDiv.selectAll('.sjpcb-scatter-series > path').nodes()
		test.true(
			dots.find(dot => dot.getAttribute('fill') == mclass['M'].color),
			'At least a sample with MISSENSE color was expected'
		)
		// the chart button menu launches the prebuilt plot from this config
		const prebuilt = scatter.Inner.app.vocabApi.termdbConfig.scatterplots.find(p => p.name == 'TermdbTest TSNE')
		test.deepEqual(prebuilt.colorTW, { id: 'diaggrp' }, 'The colorTW of the prebuilt plot in termdbConfig is unchanged')
		if (test['_ok']) scatter.Inner.app.destroy()
		test.end()
	}
})

tape('colorTW=geneVariant with groupsetting', function (test) {
	test.timeoutAfter(6000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleScatter',
					name: 'TermdbTest TSNE',
					colorTW: getGeneVariantTw()
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		const dots = scatter.Inner.view.dom.mainDiv.selectAll('.sjpcb-scatter-series > path').nodes()
		const lab = 'TP53 SNV/indel Mutated'
		test.true(
			dots.find(d => d.__data__.category == lab),
			`A dot with category=${lab}`
		)
		// dots must use the colors the groupset carries, not an arbitrary ordinal scale.
		// predefined_groupset_idx 0 is the SNV/indel groupset from getNonCnvGroupset() in
		// client/tw/geneVariant.ts, which sets mutated='#e75480' and wildtype=mclass.WT.color
		const wtLab = 'TP53 SNV/indel Wildtype'
		test.true(
			dots.find(d => d.__data__.category == lab && d.getAttribute('fill') == '#e75480'),
			`${lab} dots must use the groupset color #e75480`
		)
		test.true(
			dots.find(d => d.__data__.category == wtLab && d.getAttribute('fill') == mclass['WT'].color),
			`${wtLab} dots must use the groupset color ${mclass['WT'].color}`
		)
		if (test['_ok']) scatter.Inner.app.destroy()
		test.end()
	}
})

tape('colorTW=geneVariant with gene list', function (test) {
	test.timeoutAfter(6000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleScatter',
					name: 'TermdbTest TSNE',
					colorTW: getGenesetMutTw()
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		const dots = scatter.Inner.view.dom.mainDiv.selectAll('.sjpcb-scatter-series > path').nodes()
		const lab = 'TP53, KRAS, AKT1, BCR SNV/indel Mutated'
		test.true(
			dots.find(d => d.__data__.category == lab),
			`A dot with category=${lab}`
		)
		if (test['_ok']) scatter.Inner.app.destroy()
		test.end()
	}
})

tape('colorTW=ssgsea', function (test) {
	test.timeoutAfter(6000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleScatter',
					name: 'TermdbTest TSNE',
					colorTW: getSsgseaTw()
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		const dots = scatter.Inner.view.dom.mainDiv.selectAll('.sjpcb-scatter-series > path').nodes()
		test.true(
			dots.find(d => Number.isFinite(d.__data__.category)),
			`A dot with category=number`
		)
		if (test['_ok']) scatter.Inner.app.destroy()
		test.end()
	}
})

tape('Single cell scatter properly renders when colorTW = scct term', function (test) {
	test.timeoutAfter(6000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'sampleScatter',
					colorTW: getScctTw(),
					singleCellPlot: { name: 'UMAP', sample: { sID: scTestSample } }
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		const dots = scatter.Inner.view.dom.mainDiv.selectAll('.sjpcb-scatter-series > path').nodes()
		test.true(dots.length, 'some dots are loaded from singlecell map')
		if (test['_ok']) scatter.Inner.app.destroy()
		test.end()
	}
})

tape('Single cell scatter properly renders when colorTW = scge term', function (test) {
	runpp({
		state: {
			nav: { header_mode: 'hidden' },
			plots: [
				{
					chartType: 'sampleScatter',
					colorTW: getScgeneexpTw(),
					singleCellPlot: { name: 'UMAP', sample: { sID: scTestSample } }
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		const dots = scatter.Inner.view.dom.mainDiv.selectAll('.sjpcb-scatter-series > path').nodes()
		test.true(dots.length, 'some dots are loaded from singlecell map')
		if (test['_ok']) scatter.Inner.app.destroy()
		test.end()
	}
})

tape('Single cell scatter properly renders when coordTWs [scge TP53, scge KRAS] are provided', function (test) {
	runpp({
		state: {
			nav: { header_mode: 'hidden' },
			plots: [
				{
					chartType: 'sampleScatter',
					term: getScgeneexpTw('TP53'),
					term2: getScgeneexpTw(),
					singleCellPlot: { name: 'UMAP', sample: { sID: scTestSample } }
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(scatter) {
		const dots = scatter.Inner.view.dom.mainDiv.selectAll('.sjpcb-scatter-series > path').nodes()
		test.true(dots.length, 'some dots are loaded from singlecell map')

		if (test['_ok']) scatter.Inner.app.destroy()
		test.end()
	}
})
