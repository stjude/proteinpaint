import tape from 'tape'
import { termjson } from '../../../test/testdata/termjson'
import {
	/*getSamplelstTw,*/
	getCategoryGroupsetting,
	getGeneVariantTw,
	getGenesetMutTw,
	getCategoricalTermcollectionTw,
	getScctTw,
	getAgeCollectionFractionTw,
	getIsoformExpCollectionFractionTw
} from '../../../test/testdata/data.ts'
import * as helpers from '../../../test/front.helpers.js'
import { /*sleep,*/ detectLst, detectGte, detectOne, Locator } from '../../../test/test.helpers.js'
import { getFilterItemByTag } from '#filter/filter'
// import * as vocabData from '../../../termdb/test/vocabData'
import { hideCategory } from '../barchart.events.js'
import { rebaseGroupFilter } from '../../../mass/groups.js'

/*
test sections

term1=categorical
term1=categorical (no values)
term1=categorical (patient-level)
term1=categorical (relapse-level)
term1=termCollection categorical
term1=categorical, term2=defaultbins
term0=defaultbins, term1=categorical
term1=categorical, term2=categorical (patient-level)
term1=categorical (relapse-level), term2=categorical (patient-level)
term1=geneVariant no group
term1=geneVariant with groups
term1=geneVariant, term2=geneVariant using region but not gene
term1=geneVariant geneset with groups
term1=categorical, term2=geneVariant
term1=categorical, term2=age collection fraction
term1=categorical, term2=isoform collection fraction
term1=categorical (patient-level), term2=geneVariant
term1=geneExp, term2=geneVariant
term1=geneVariant, term2=geneExp
term1=geneExp
term1=numeric term2=geneExp with default bins
term1=geneExp, term2=categorical
term1=geneExp, term2=categorical (patient-level)
term1=condition, term2=gene exp with default bins
term1=TP53 gene exp, term2=BCR gene exp, both terms with default bins
term1=categorical, term0=gene exp with default bins
term1=scct
series visibility - q.hiddenValue
series visibility - numeric
series visibility - condition

single barchart, categorical filter
single barchart, categorical filter (patient-level)
single barchart (relapse-level), categorical filter (patient-level)
single geneExp barchart, categorical filter (patient-level)
single barchart (patient-level), compound filter (patient-level + sample-level)
genevariant barchart, compound filter
single barchart, TP53 mutation dtTerm filter

click non-group bar to add filter
click custom subcondition group bar to add filter SKIPPED NO LONGER SUPPORTED
click custom categorical group bar to add filter
click bar to add as group
click bar to list samples: the name of a sample opens sample view
click overlay bar segment to hide the overlay value
hover and click overlay bar segment to show the term rows
numeric exclude range
numeric filter - only special value
custom vocab: categorical terms with numeric filter
custom vocab: numeric terms with categorical filter
max number of bins: exceeded
no visible series data, no overlay
all hidden + with overlay, legend click
unhidden chart and legend
customized bins
 */

tape('\n', function (test) {
	test.comment('-***- plots/barchart -***-')
	test.end()
})

tape('term1=categorical', function (test) {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'diaggrp'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		barchart.on('postRender.test', null)
		testBarCount(barchart)
		testAxisDimension(/*barchart*/)
		testAxisTitle(/*barchart*/)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	let barDiv
	function testBarCount(barchart) {
		barDiv = barchart.Inner.dom.barDiv
		const minBars = 5
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} Diagnosis Group bars`)
		test.equal(numBars, numOverlays, 'should have equal numbers of bars and overlays')
	}

	function testAxisDimension(/*barchart*/) {
		const xAxis = barDiv.select('.sjpcb-bar-chart-x-axis').node()
		const seriesG = barDiv.select('.bars-series').node()
		test.true(xAxis.getBBox().width >= seriesG.getBBox().width, 'x-axis width should be >= series width')
	}

	function testAxisTitle(/*barchart*/) {
		const chartTitle = barDiv.select('[data-testid="sjpp-massbarchart-horizontal-charttitle"]')
		test.equal(chartTitle.text(), '# of samples (n=60)', 'sample type of barchart should be samples')
	}
})

tape('term1=categorical (no values)', function (test) {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'diaggrp_novalues'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		barchart.on('postRender.test', null)
		testTw(barchart)
		testBarCount(barchart)
		testAxisDimension(/*barchart*/)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testTw(barchart) {
		// testing if term.values{} and term.samplecounts[] get filled
		const tw = barchart.Inner.config.term
		test.ok(tw.term.values && typeof tw.term.values == 'object', 'term.values{} should be an object')
		test.ok(Array.isArray(tw.term.categories.lst), 'term.categories.lst[] should be an array')
		test.equal(tw.term.categories.lst.length, 7, 'term.categories.lst[] should have 7 sample counts')
	}

	let barDiv
	function testBarCount(barchart) {
		barDiv = barchart.Inner.dom.barDiv
		const minBars = 5
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} Diagnosis Group bars`)
		test.equal(numBars, numOverlays, 'should have equal numbers of bars and overlays')
	}

	function testAxisDimension(/*barchart*/) {
		const xAxis = barDiv.select('.sjpcb-bar-chart-x-axis').node()
		const seriesG = barDiv.select('.bars-series').node()
		test.true(xAxis.getBBox().width >= seriesG.getBBox().width, 'x-axis width should be >= series width')
	}
})

tape('term1=categorical (patient-level)', function (test) {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'genetic_race'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		barchart.on('postRender.test', null)
		testBarCount(barchart)
		testAxisDimension(/*barchart*/)
		testAxisTitle(/*barchart*/)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	let barDiv
	function testBarCount(barchart) {
		barDiv = barchart.Inner.dom.barDiv
		const minBars = 2
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} Diagnosis Group bars`)
		test.equal(numBars, numOverlays, 'should have equal numbers of bars and overlays')
	}

	function testAxisDimension(/*barchart*/) {
		const xAxis = barDiv.select('.sjpcb-bar-chart-x-axis').node()
		const seriesG = barDiv.select('.bars-series').node()
		test.true(xAxis.getBBox().width >= seriesG.getBBox().width, 'x-axis width should be >= series width')
	}

	function testAxisTitle(/*barchart*/) {
		const chartTitle = barDiv.select('[data-testid="sjpp-massbarchart-horizontal-charttitle"]')
		test.equal(chartTitle.text(), '# of patients (n=62)', 'sample type of barchart should be patients')
	}
})

tape('term1=categorical (relapse-level)', function (test) {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'relapse_site'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		barchart.on('postRender.test', null)
		testBarCount(barchart)
		testAxisDimension(/*barchart*/)
		testAxisTitle(/*barchart*/)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	let barDiv
	function testBarCount(barchart) {
		barDiv = barchart.Inner.dom.barDiv
		const minBars = 2
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} Diagnosis Group bars`)
		test.equal(numBars, numOverlays, 'should have equal numbers of bars and overlays')
	}

	function testAxisDimension(/*barchart*/) {
		const xAxis = barDiv.select('.sjpcb-bar-chart-x-axis').node()
		const seriesG = barDiv.select('.bars-series').node()
		test.true(xAxis.getBBox().width >= seriesG.getBBox().width, 'x-axis width should be >= series width')
	}

	function testAxisTitle(/*barchart*/) {
		const chartTitle = barDiv.select('[data-testid="sjpp-massbarchart-horizontal-charttitle"]')
		test.equal(chartTitle.text(), '# of relapse samples (n=10)', 'sample type of barchart should be relapse samples')
	}
})

tape('term1=termCollection categorical', function (test) {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [{ chartType: 'summary', childType: 'barchart', term: getCategoricalTermcollectionTw() }]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		barchart.on('postRender.test', null)
		const barDiv = barchart.Inner.dom.barDiv
		testBarCount(barDiv)
		testBarOrder(barDiv)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount(barDiv) {
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		test.equal(numBars, 3, 'should render 3 bars, one per member term')
	}

	function testBarOrder(barDiv) {
		// Bars should appear in termIds order: CNV, Fusion, Germline
		// Each rowlabel g has transform="translate(x,y)" where y increases with row index
		const labelGs = barDiv.selectAll('[data-testid="sjpcb-bars-rowlabels"] g').nodes()
		test.equal(labelGs.length, 3, 'should have 3 row label elements')
		if (labelGs.length < 2) return
		const yValues = labelGs.map(g => {
			const t = g.getAttribute('transform') || ''
			const m = t.match(/translate\([^,]+,([^)]+)\)/)
			return m ? parseFloat(m[1]) : 0
		})
		test.ok(
			yValues[0] < yValues[1] && yValues[1] < yValues[2],
			'row label y positions should increase in termIds order (CNV < Fusion < Germline)'
		)
	}
})

// get rid of it. flaky
tape('term1=categorical, term2=defaultbins', function (test) {
	test.timeoutAfter(5000)
	test.plan(4)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					term2: { id: 'agedx' }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		/*helpers
			.rideInit({ arg: barchart, bus: barchart, eventType: 'postRender.test', preserve: true })
			.run(testBarCount)
			.run(testOverlayOrder)
			.run(triggerUncomputableOverlay, 200)
			.run(clickLegendToHideOverlay, 1000)
			.run(testHiddenOverlayData, 2000)
			.done(test)*/

		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		testOverlayOrder()
		await triggerUncomputableOverlay(barchart)
		clickLegendToHideOverlay(barchart)
		await testHiddenOverlayData(barchart)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 5
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} Diagnosis Group bars`)
		test.true(numOverlays > numBars, 'number of overlays should be greater than bars')
	}

	function testOverlayOrder() {
		// no need to await, the bar order will tested after the initial postRender event
		const bars_grp = barDiv.selectAll('.bars-cell-grp')
		const legend_rows = barDiv.selectAll('.legend-row')
		//flag to indicate unordered bars
		let overlay_ordered = true
		const legend_ids: any[] = []
		legend_rows.each((d: any) => legend_ids.push(d.dataId))
		//check if each stacked bar is in same order as legend
		bars_grp.each(d => {
			if (!overlay_ordered) return
			const bar_ids = d.visibleData.map(d => d.dataId)
			overlay_ordered = legend_ids
				.filter(id => bar_ids.includes(id))
				.reduce((bool: boolean, id: number, i: number) => bool && bar_ids[i] === id, overlay_ordered)
		})
		test.true(overlay_ordered, 'overlay order is same as legend')
	}

	async function triggerUncomputableOverlay(barchart) {
		//Await for legend rows to increase before moving on to the next function
		await detectLst({
			target: barchart.Inner.dom.legendDiv.node(),
			// avoid detecting legend entries for descriptive stats,
			// term legend items have a corresponding icon as the first div,
			// making the second div (even-numbered child) the relevant target/selector
			selector: '.sjpp-htmlLegend:nth-child(even)',
			count: 6,
			matchAs: '>=',
			trigger: () => {
				barchart.Inner.app.dispatch({
					type: 'plot_edit',
					id: 'diaggrp',
					config: {
						term2: {
							$id: 'dollaridmustbeintw!!',
							id: 'aaclassic_5',
							term: termjson['aaclassic_5'],
							q: termjson['aaclassic_5'].bins.default
						}
					}
				})
			}
		})
	}

	const legendDataId = 'Exposed but dose unknown'

	async function clickLegendToHideOverlay(barchart) {
		const legendDiv = barchart.Inner.dom.legendDiv
		const item = legendDiv
			.selectAll('.sjpp-htmlLegend')
			.filter(d => d.dataId == legendDataId)
			.node()
		hideCategory(item.__data__, barchart.Inner, true)
	}

	async function testHiddenOverlayData(barchart) {
		const legendDiv = barchart.Inner.dom.legendDiv
		//Fix for removing sleep()
		const item = await detectLst({ elem: legendDiv.node(), selector: '.sjpp-hidden-legend-item', matchAs: '>=' })
		// const item = legendDiv.selectAll('.legend-row').filter(function(d) {
		// 	return +this.style.opacity < 1 && d.dataId == legendDataId
		// })
		test.equal(item.length, 1, 'should hide a clicked uncomputable overlay legend')
	}
})

tape('term0=defaultbins, term1=categorical', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					term0: { id: 'agedx' }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testNumCharts
			}
		}
	})

	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts > 2, 'should have more than 2 charts by Age at Cancer Diagnosis')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=categorical, term2=categorical (patient-level)', function (test) {
	test.timeoutAfter(5000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					term2: { id: 'sex' }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 5
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} Diagnosis Group bars`)
		test.true(numOverlays > numBars, 'number of overlays should be greater than bars')
	}
})

tape('term1=categorical (relapse-level), term2=categorical (patient-level)', function (test) {
	test.timeoutAfter(5000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'relapse_site' },
					term2: { id: 'sex' }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		testAxisTitle()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 2
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} bars`)
		test.true(numOverlays > numBars, 'number of overlays should be greater than bars')
	}

	function testAxisTitle() {
		const chartTitle = barDiv.select('[data-testid="sjpp-massbarchart-horizontal-charttitle"]')
		test.equal(chartTitle.text(), '# of relapse samples (n=10)', 'sample type of barchart should be relapse samples')
	}
})

tape('term1=geneVariant with groups', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [{ chartType: 'summary', childType: 'barchart', term: getGeneVariantTw() }]
		},
		barchart: {
			callbacks: {
				'postRender.test': testNumCharts
			}
		}
	})

	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from gene variant term')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=geneVariant, term2=geneVariant using region but not gene', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: getGeneVariantTw(),
					term2: getGeneVariantTw(true) // gives region but not gene
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testNumCharts
			}
		}
	})
	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from gene variant term')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=geneVariant geneset with groups', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: getGenesetMutTw()
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testNumCharts
			}
		}
	})

	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from gene variant gene set')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=categorical, term2=geneVariant', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					term2: { term: { type: 'geneVariant', gene: 'TP53' }, q: { type: 'predefined-groupset' } }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testNumCharts
			}
		}
	})

	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from categorical + gene variant term')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=categorical, term2=age collection fraction', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					term2: getAgeCollectionFractionTw()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': testNumCharts } }
	})
	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from categorical + age collection fraction')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('term1=categorical, term2=isoform collection fraction', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					term2: getIsoformExpCollectionFractionTw()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': testNumCharts } }
	})
	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from categorical + isoform collection fraction')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=categorical (patient-level), term2=geneVariant', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'genetic_race' },
					term2: { term: { type: 'geneVariant', gene: 'TP53' }, q: { type: 'predefined-groupset' } }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 2
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} bars`)
		test.true(numOverlays > numBars, 'number of overlays should be greater than bars')
	}
})

tape('term1=geneExp, term2=geneVariant', function (test) {
	test.timeoutAfter(10000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					term2: { term: { type: 'geneVariant', gene: 'TP53' }, q: { type: 'predefined-groupset' } },
					// must set geneExp q.mode=discrete to show barchart, otherwise it will become violin and not trigger provied postRender for barchart
					term: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'discrete' } }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testNumCharts
			}
		}
	})

	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from geneExp + gene variant')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=geneVariant, term2=geneExp', function (test) {
	test.timeoutAfter(10000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: { term: { type: 'geneVariant', gene: 'TP53' }, q: { type: 'predefined-groupset' } },
					term2: { term: { type: 'geneExpression', gene: 'TP53' } }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testNumCharts
			}
		}
	})

	function testNumCharts(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numCharts = barDiv.selectAll('.pp-sbar-div').size()
		test.true(numCharts == 1, 'Should have 1 chart from gene variant term')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=geneExp', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: {
						term: { type: 'geneExpression', gene: 'TP53', name: 'TP53' },
						q: { mode: 'discrete' }
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		const barDiv = barchart.Inner.dom.barDiv

		const numBars = barDiv.selectAll('rect').size()
		test.ok(
			barDiv.selectAll('.pp-sbar-div').size() == 1 && barchart.Inner.config.term.bins.length && numBars,
			'Should correctly render a bar chart for a gene expression term = TP53'
		)

		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=numeric term2=geneExp with default bins', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: { id: 'agedx' },
					term2: {
						term: { type: 'geneExpression', gene: 'TP53' },
						q: { mode: 'discrete' }
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		const barDiv = barchart.Inner.dom.barDiv

		const numBarCalls = barDiv.selectAll('.bars-cell').size()
		const tableRows = barDiv.selectAll('tr').size()
		test.equal(
			numBarCalls,
			tableRows - 1,
			'Should display the correct number of bars and table rows when overlaid by gene expression term.'
		)

		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=geneExp, term2=categorical', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: {
						term: { gene: 'TP53', type: 'geneExpression' },
						q: { mode: 'discrete' }
					},
					term2: {
						id: 'diaggrp'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})
	async function runTests(barchart) {
		const barDiv = barchart.Inner.dom.barDiv

		const numBarCells = await detectGte({ elem: barDiv.node(), selector: '.bars-cell', count: 22 })
		const tableRows = await detectGte({ elem: barDiv.node(), selector: 'tr', count: 22 })
		test.ok(
			// table has one row for header
			numBarCells.length >= tableRows.length - 1,
			'Should display the correct number of cells and table rows when gene expression term is overlaid by a categorical term.'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=geneExp, term2=categorical (patient-level)', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: {
						term: { gene: 'TP53', type: 'geneExpression' },
						q: { mode: 'discrete' }
					},
					term2: {
						id: 'sex'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 5
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} bars`)
		test.true(numOverlays > numBars, 'number of overlays should be greater than bars')
	}
})

tape('term1=condition, term2=gene exp with default bins', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: {
						id: 'Hearing loss'
					},
					term2: {
						term: { gene: 'TP53', type: 'geneExpression' },
						q: { mode: 'discrete' }
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})
	async function runTests(barchart) {
		const barDiv = barchart.Inner.dom.barDiv

		const numBarCells = await detectGte({ elem: barDiv.node(), selector: '.bars-cell', count: 14 })
		const tableRows = await detectGte({ elem: barDiv.node(), selector: 'tr', count: 14 })
		test.ok(
			// table has one row for header
			numBarCells.length >= tableRows.length - 1,
			'Should display the correct number of cells and table rows when gene expression term is overlaid by a conditional term.'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=TP53 gene exp, term2=BCR gene exp, both terms with default bins', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: {
						term: { gene: 'TP53', type: 'geneExpression' },
						q: { mode: 'discrete' }
					},
					term2: {
						term: { gene: 'BCR', type: 'geneExpression' },
						q: { mode: 'discrete' }
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})
	async function runTests(barchart) {
		const barDiv = barchart.Inner.dom.barDiv

		const numBarCells = await detectGte({ elem: barDiv.node(), selector: '.bars-cell', count: 27 })
		const tableRows = await detectGte({ elem: barDiv.node(), selector: 'tr', count: 28 })
		test.ok(
			numBarCells.length == tableRows.length - 1,
			'Should display the correct number of cells and table rows when gene expression term is overlaid by a gene expression term.'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=categorical, term0=gene exp with default bins', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: {
						id: 'diaggrp'
					},
					term0: {
						term: { gene: 'TP53', name: 'TP53', type: 'geneExpression' },
						q: { mode: 'discrete' }
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})
	async function runTests(barchart) {
		const barDiv = barchart.Inner.dom.barDiv

		const numBarchart = await detectGte({ elem: barDiv.node(), selector: '.pp-bars-svg', count: 8 })
		test.equal(
			numBarchart.length,
			8,
			'Should display the correct number of barcharts when a categorical term is overlaid by a gene expression term.'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('term1=scct', function (test) {
	test.timeoutAfter(3000)

	const scctTw = getScctTw()
	scctTw.term.sample['name'] = 'UMAP'

	runpp({
		state: {
			nav: { header_mode: 'hidden' },
			plots: [
				{
					chartType: 'summary',
					term: scctTw
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})
	async function runTests(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const count = 1

		const numBarchart = await detectGte({ elem: barDiv.node(), selector: '.pp-bars-svg', count })
		test.equal(numBarchart.length, count, 'Should display a barchart for a single cell cell type term.')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('series visibility - q.hiddenValues', function (test) {
	test.timeoutAfter(5000)
	test.plan(2)

	const hiddenValues = { 1: true }
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'sex',
						q: {
							hiddenValues
						}
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testHiddenValues
			}
		}
	})

	function testHiddenValues(barchart) {
		const bar = barchart.Inner
		test.deepEqual(
			bar.settings.exclude.cols.sort(),
			Object.keys(hiddenValues).sort(),
			'should have the correct number of hidden bars by q.hiddenValues'
		)
		test.equal(
			bar.dom.holder.selectAll('.bars-cell').size(),
			bar.settings.cols.length - bar.settings.exclude.cols.length,
			'should render the correct number of visible bars'
		)
		if (test['_ok']) bar.app.destroy()
		test.end()
	}
})

tape('series visibility - numeric', function (test) {
	test.timeoutAfter(5000)

	runpp({
		state: {
			nav: { activeTab: 1 },
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'aaclassic_5' }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runNumericExcludedTests
			}
		}
	})

	function runNumericExcludedTests(barchart) {
		helpers
			.rideInit({ arg: barchart, bus: barchart, eventType: 'postRender.test' })
			.run(testHiddenByValuesAndOrder)
			.use(triggerHiddenLegendClick, { wait: 800 })
			.to(testRevealedBar, { wait: 100 })
			.use(triggerMenuClickToHide, { wait: 100 })
			.to(testHiddenLegendDisplay, { wait: 600 })
			.done(test)
	}

	function testHiddenByValuesAndOrder(barchart) {
		const bar = barchart.Inner
		const excluded = bar.settings.exclude.cols
		test.true(
			excluded.length > 1 && excluded.length == Object.keys(bar.config.term.q.hiddenValues).length,
			'should have the correct number of excluded numeric series by q.hiddenValues'
		)
		// console.log(bar.dom.legendDiv.selectAll('.legend-row').nodes())
		const foundHiddenLabels = bar.dom.legendDiv
			.selectAll('.sjpp-htmlLegend')
			.filter(d => d?.isHidden == true)
			.nodes()

		test.equal(
			foundHiddenLabels.length + 1,
			excluded.length,
			'should display the correct number of hidden legend labels'
		)

		const barOrder = [...bar.dom.holder.node().querySelectorAll('.bars-cell-grp')].sort(
			(a, b) => a.__data__.data[0].y - b.__data__.data[0].y
		)
		test.deepEqual(
			barOrder.map(d => d.__data__.seriesId),
			['<5000', '5000 to <10000', '10000 to <15000', '15000 to <20000', '20000 to <25000', '≥25000'],
			'should render the bars in the expected order'
		)
	}

	let numHiddenLegendBeforeClick
	function triggerHiddenLegendClick(barchart) {
		numHiddenLegendBeforeClick = barchart.Inner.settings.exclude.cols.length
		const node = barchart.Inner.dom.legendDiv
			.selectAll('.sjpp-htmlLegend')
			.filter(d => d?.isHidden == true)
			.node()
		hideCategory(node.__data__, barchart.Inner, false)
	}

	function testRevealedBar(barchart) {
		const bar = barchart.Inner
		const excluded = bar.settings.exclude.cols
		test.equal(excluded.length, numHiddenLegendBeforeClick - 1, 'should adjust the number of excluded series data')

		const foundHiddenLabels = bar.dom.legendDiv
			.selectAll('.legend-row')
			.filter(d => d?.isHidden == true)
			.nodes()
		test.equal(
			foundHiddenLabels.length + 1,
			excluded.length,
			'should adjust the number of hidden legend labels after clicking to reveal one'
		)
	}

	function triggerMenuClickToHide(barchart) {
		/*const node =*/ barchart.Inner.dom.holder
			.selectAll('.bars-cell-grp')
			.filter(d => d.seriesId == 'not exposed')
			.node()
			.dispatchEvent(new Event('click', { bubbles: true }))
		barchart.Inner.app.tip.d
			.selectAll('.sja_menuoption')
			.filter(d => d.label.includes('Hide'))
			.node()
			.click()
	}

	function testHiddenLegendDisplay(barchart) {
		test.equal(
			barchart.Inner.dom.legendDiv
				.selectAll('.sjpp-htmlLegend')
				.filter(function (this: any) {
					return this.innerHTML.includes('not exposed')
				})
				.size(),
			1,
			'should hide a special numeric value by menu click'
		)
	}
})

tape('series visibility and order - condition', function (test) {
	test.timeoutAfter(5000)

	const conditionHiddenValues = { '1: Mild': 1 }
	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'Arrhythmias',
						q: {
							hiddenValues: conditionHiddenValues
						}
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': testConditionHiddenValues
			}
		}
	})

	function testConditionHiddenValues(barchart) {
		const bar = barchart.Inner
		const excluded = bar.settings.exclude.cols
		// exclude "Unknown status" and "1: Mild"
		test.equal(excluded.length, 1, 'should have the correct number of hidden condition bars by q.hiddenValues')
		const barOrder = [...bar.dom.holder.node().querySelectorAll('.bars-cell-grp')].sort(
			(a, b) => a.__data__.data[0].y - b.__data__.data[0].y
		)
		test.deepEqual(
			barOrder.map(d => d.__data__.seriesId),
			['0: No condition', '2: Moderate', '3: Severe', '4: Life-threatening'],
			'should render the bars in the expected order'
		)
		if (test['_ok']) bar.app.destroy()
		test.end()
	}
})

tape('single barchart, categorical filter', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			termfilter: {
				filter: {
					type: 'tvslst',
					in: 1,
					join: '',
					lst: [
						{
							type: 'tvs',
							tvs: { term: { id: 'diaggrp' }, values: [{ key: 'Acute lymphoblastic leukemia' }] }
						}
					]
				}
			},
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'agedx'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 3
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} bars`)
		test.true(numOverlays == numBars, 'number of overlays should equal number of bars')
	}
})

tape('single barchart, categorical filter (patient-level)', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			termfilter: {
				filter: {
					type: 'tvslst',
					in: 1,
					join: '',
					lst: [
						{
							type: 'tvs',
							tvs: { term: { id: 'sex' }, values: [{ key: '2' }] }
						}
					]
				}
			},
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'agedx'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 3
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} bars`)
		test.true(numOverlays == numBars, 'number of overlays should equal number of bars')
	}
})

tape('single barchart (relapse-level), categorical filter (patient-level)', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			termfilter: {
				filter: {
					type: 'tvslst',
					in: 1,
					join: '',
					lst: [
						{
							type: 'tvs',
							tvs: { term: { id: 'sex' }, values: [{ key: '2' }] }
						}
					]
				}
			},
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'age_relapse'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 2
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} bars`)
		test.true(numOverlays == numBars, 'number of overlays should equal number of bars')
	}
})

tape('single geneExp barchart, categorical filter (patient-level)', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			termfilter: {
				filter: {
					type: 'tvslst',
					in: 1,
					join: '',
					lst: [
						{
							type: 'tvs',
							tvs: { term: { id: 'sex' }, values: [{ key: '2' }] }
						}
					]
				}
			},
			plots: [
				{
					chartType: 'summary',
					childType: 'barchart',
					term: {
						term: { type: 'geneExpression', gene: 'TP53' },
						q: { mode: 'discrete' }
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		await detectOne({ elem: barDiv.node(), selector: '.pp-bars-svg' })
		testBarCount()
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount() {
		// no need to await, the bar order will tested after the initial postRender event
		const minBars = 3
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		const numOverlays = barDiv.selectAll('.bars-cell').size()
		test.true(numBars > minBars, `should have more than ${minBars} bars`)
		test.true(numOverlays == numBars, 'number of overlays should equal number of bars')
	}
})

tape('single barchart (patient-level), compound filter (patient-level + sample-level)', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			termfilter: {
				filter: {
					type: 'tvslst',
					in: 1,
					join: 'and',
					lst: [
						{
							type: 'tvs',
							tvs: { term: { id: 'diaggrp' }, values: [{ key: 'Wilms tumor' }] }
						},
						{
							type: 'tvs',
							tvs: { term: { id: 'sex' }, values: [{ key: '1' }] }
						}
					]
				}
			},
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'sex'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		barchart.on('postRender.test', null)
		test.equal(
			barchart.Inner.dom.holder.node().querySelectorAll('.bars-cell-grp').length,
			1,
			'should show one bar series'
		)
		test.equal(
			barchart.Inner.dom.holder.node().querySelector('.bars-cell-grp').__data__.seriesId,
			'1',
			'should show one bar series that matches filter value'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('genevariant barchart, compound filter', function (test) {
	test.timeoutAfter(10000)
	runpp({
		state: {
			termfilter: {
				filter: {
					type: 'tvslst',
					join: 'or',
					in: true,
					lst: [
						{ type: 'tvs', tvs: { term: { id: 'sex' }, values: [{ key: '1' }] } },
						{
							type: 'tvs',
							tvs: { term: { gene: 'TP53', name: 'TP53', type: 'geneExpression' }, ranges: [{ start: 1, stop: 10 }] }
						}
					]
				}
			},
			plots: [{ chartType: 'summary', childType: 'barchart', term: getGeneVariantTw() }]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(barchart) {
		barchart.on('postRender.test', null)
		test.equal(
			barchart.Inner.dom.holder.node().querySelectorAll('.bars-cell-grp').length,
			2,
			'should show two bar series'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('single barchart, TP53 mutation dtTerm filter', function (test) {
	test.timeoutAfter(3000)
	runpp({
		state: {
			termfilter: { filter: tp53dtTermFilter },
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'agedx' }
					// since p53 mutation filter is applied at sample level, barchart term must be sample-level (agedx)
					// patient-level term (sex) won't show data
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})
	function runTests(barchart) {
		barchart.on('postRender.test', null)
		test.equal(
			barchart.Inner.dom.holder.node().querySelectorAll('.bars-cell-grp').length,
			2,
			'should show two bar series'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('click non-group bar to add filter', function (test) {
	test.timeoutAfter(8000)
	test.plan(3)

	const termfilter = { filter: [] }
	runpp({
		state: {
			nav: {
				activeCohort: 0
			},
			termfilter,
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'agedx', term: termjson['agedx'], q: termjson['agedx'].bins.less },
					term2: {
						id: 'Arrhythmias',
						term: termjson['Arrhythmias'],
						q: {
							hiddenValues: {
								'Unknown status': 1
							}
						}
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		if (barDiv) return
		barchart.Inner.bus.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		triggerBarClick(barchart)
		await detectLst({ elem: barchart.Inner.app.tip.d.node(), selector: '.sja_menuoption', count: 1, matchAs: '>=' })
		triggerMenuClick(barchart)
		await detectLst({
			elem: barchart.Inner.app.Inner.dom.holder.node(),
			selector: '.sja_filter_item',
			count: 1,
			matchAs: '>='
		})
		testTermValues(barchart)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	let clickedData, currData
	function triggerBarClick(barchart) {
		const elem = barDiv.node().querySelector('.bars-cell').querySelector('rect')
		clickedData = elem.__data__
		currData = barchart.Inner.currServerData
		elem.dispatchEvent(new Event('click', { bubbles: true }))
	}

	function triggerMenuClick(barchart) {
		barchart.Inner.app.tip.d
			.selectAll('.sja_menuoption')
			.filter(d => d.label.includes('filter'))
			.node()
			.dispatchEvent(new Event('click', { bubbles: true }))
	}

	function testTermValues(barchart) {
		const config = barchart.Inner.state.config
		const termfilter = barchart.Inner.app.Inner.state.termfilter
		const filter = getFilterItemByTag(termfilter.filter, 'filterUiRoot')
		test.equal(
			filter && filter.lst.length,
			2,
			'should create two tvslst filters when a numeric term overlay is clicked'
		)
		test.deepEqual(
			filter.lst[0],
			{
				type: 'tvs',
				tvs: {
					term: config.term.term,
					ranges: [currData.refs.bins[1].find(d => d.label == clickedData.seriesId)]
				}
			},
			'should create a numeric term-value filter with a ranges key'
		)
		// config.term2.q is frozen
		const q = JSON.parse(JSON.stringify(config.term2.q))
		const t2ValKey =
			config.term2 &&
			config.term2.term.values &&
			Object.keys(config.term2.term.values).filter(key => config.term2.term.values[key].label == clickedData.dataId)[0]
		test.deepEqual(
			filter.lst[1],
			{
				type: 'tvs',
				tvs: Object.assign(
					{
						term: config.term2.term,
						values: [
							{
								key: t2ValKey !== undefined ? t2ValKey : clickedData.dataId,
								label:
									clickedData.dataId in config.term2.term.values
										? config.term2.term.values[clickedData.dataId].label
										: clickedData.dataId
							}
						]
					},
					q
				)
			},
			'should create a condition term-value filter with bar_by_*, value_by_*, and other expected keys'
		)
	}
})

tape('click custom categorical group bar to add filter', function (test) {
	test.timeoutAfter(3000)

	const termfilter = { filter: [] }
	const tw = getCategoryGroupsetting()
	runpp({
		state: {
			termfilter,
			plots: [{ chartType: 'barchart', term: tw }]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	function runTests(barchart) {
		barchart.on('postRender.test', null)
		if (barDiv) return
		barchart.Inner.bus.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		helpers
			.rideInit({ arg: barchart, bus: barchart, eventType: 'postRender.test' })
			.run(triggerBarClick, 600)
			.use(triggerMenuClick, 500)
			.to(testTermValues, 100) // ends the test
	}

	// let clickedData
	function triggerBarClick(/*barchart*/) {
		const elem = barDiv.node().querySelector('.bars-cell').querySelector('rect')
		// clickedData = elem.__data__
		elem.dispatchEvent(new Event('click', { bubbles: true }))
	}

	function triggerMenuClick(barchart) {
		barchart.Inner.app.tip.d
			.selectAll('.sja_menuoption')
			.filter(d => d.label.includes('filter'))
			.node()
			.click() //dispatchEvent(new Event('click', { bubbles: true }))
	}

	async function testTermValues(barchart) {
		// const config = barchart.Inner.state.config
		// const currData = barchart.Inner.currServerData
		const termfilter = barchart.Inner.app.Inner.state.termfilter
		const filter = getFilterItemByTag(termfilter.filter, 'filterUiRoot')
		test.equal(
			filter && filter.lst.length,
			1,
			'should create one tvslst filters when a numeric term overlay is clicked'
		)
		test.equal(filter.lst[0].tvs?.term.id, 'diaggrp', 'should filter by the term of the bar')
		test.deepEqual(
			filter.lst[0].tvs.values,
			tw.q.customset.groups[0].values,
			'should create a customset filter with the clicked group.values array'
		)
		test.notOk(JSON.stringify(filter).includes('sampleId'), 'should not list the samples of the bar in the filter')
		const samples = await barchart.Inner.app.vocabApi.getFilteredSampleList(termfilter.filter)
		test.deepEqual(
			samples.map(s => s.id).sort((a, b) => a - b),
			// prettier-ignore
			[41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 80, 93],
			'should select the samples of the bar'
		)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('click bar to add as group', async function (test) {
	test.timeoutAfter(30000)
	const cases = [
		{
			name: 'bins with a categorical overlay',
			plot: {
				chartType: 'barchart',
				term: { id: 'agedx', term: termjson['agedx'], q: termjson['agedx'].bins.less },
				term2: { id: 'diaggrp' }
			}
		},
		{ name: 'custom groups of categories', plot: { chartType: 'barchart', term: getCategoryGroupsetting() } },
		{
			name: 'groups of a gene variant term',
			plot: { chartType: 'summary', childType: 'barchart', term: getGeneVariantTw() }
		},
		{
			name: 'a plot with a filter',
			plot: {
				chartType: 'barchart',
				term: { id: 'diaggrp' },
				filter: {
					type: 'tvslst',
					in: true,
					join: '',
					lst: [{ type: 'tvs', tvs: { term: termjson['agedx'], ranges: [{ start: 10, stopunbounded: true }] } }]
				}
			}
		}
	]
	const wait = (fn, ms = 5000) =>
		new Promise<void>((resolve, reject) => {
			const start = Date.now()
			const i = setInterval(() => {
				const done = fn()
				if (!done && Date.now() - start <= ms) return
				clearInterval(i)
				if (done) resolve()
				else reject('timed out waiting')
			}, 50)
		})

	for (const c of cases) {
		await new Promise<void>(resolve => {
			runpp({ state: { plots: [c.plot] }, barchart: { callbacks: { 'postRender.test': runTests } } })

			let started
			let renders = 0
			async function runTests(barchart) {
				renders++
				if (started) return
				started = true
				const app = barchart.Inner.app
				try {
					// every bar of the chart, each as a group. the chart is drawn again after each
					const totals: number[] = []
					const getRects = () => [...barchart.Inner.dom.barDiv.node().querySelectorAll('.bars-cell rect')]
					const numRects = getRects().length
					for (let i = 0; i < numRects; i++) {
						const rect = getRects()[i]
						const n = app.getState().groups.length
						const drawn = renders
						rect.dispatchEvent(new Event('click', { bubbles: true }))
						const option = app.tip.d
							.selectAll('.sja_menuoption')
							.filter(d => d.label == 'Add as group')
							.node()
						if (!option) throw 'no option to add the bar as a group'
						option.dispatchEvent(new Event('click', { bubbles: true }))
						await wait(() => app.getState().groups.length == n + 1 && renders > drawn)
						totals.push(rect.__data__.total)
					}
					barchart.on('postRender.test', null)
					test.ok(totals.length > 1, `${c.name}: should add a group for each of the ${totals.length} bars`)
					const groups = rebaseGroupFilter(app.getState())
					test.ok(
						groups.every(g => getFilterItemByTag(g.filter, 'filterUiRoot') && !JSON.stringify(g).includes('sampleId')),
						`${c.name}: should define each group by conditions, and list no sample`
					)
					const sizes: number[] = []
					for (const g of groups) sizes.push((await app.vocabApi.getFilteredSampleList(g.filter)).length)
					test.deepEqual(sizes, totals, `${c.name}: should select as many samples in each group as its bar has`)
				} catch (e: any) {
					test.fail(`${c.name}: ${e?.message || e}`)
				}
				if (test['_ok']) app.destroy()
				resolve()
			}
		})
	}
	test.end()
})

tape('click overlay bar segment to hide the overlay value', function (test) {
	test.timeoutAfter(8000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					term2: { id: 'sex' }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		const bar = barchart.Inner
		const term2$id = bar.config.term2.$id
		const barDiv = bar.dom.barDiv.node()
		await detectOne({ elem: barDiv, selector: '.pp-bars-svg' })

		const rect = barDiv.querySelector('.bars-cell rect')
		const { dataId } = rect.__data__
		rect.dispatchEvent(new Event('click', { bubbles: true }))
		await detectLst({ elem: bar.app.tip.d.node(), selector: '.sja_menuoption', count: 1, matchAs: '>=' })
		const hideOpt = bar.app.tip.dnode.querySelector(`[data-testid="sjpp-barchart-hide-overlay-${dataId}"]`)
		test.ok(hideOpt, 'should show a menu option to hide the clicked overlay value')
		if (!hideOpt) return test.end()

		const visible = await new Promise<string[]>(resolve => {
			barchart.on('postRender.test', () => {
				barchart.on('postRender.test', null)
				resolve(Array.from(barDiv.querySelectorAll('.bars-cell rect')).map((r: any) => r.__data__.dataId))
			})
			hideOpt.dispatchEvent(new Event('click', { bubbles: true }))
		})

		const term2 = bar.config.term2
		test.equal(term2.$id, term2$id, 'should keep term2.$id after hiding an overlay value')
		test.ok(term2.q.hiddenValues?.[dataId], 'should add the clicked overlay value to term2.q.hiddenValues')
		test.false(visible.includes(dataId), 'should not render bar segments for the hidden overlay value')
		const errorbar = bar.app.Inner.dom.holder.select('.sja_errorbar').node()
		test.notOk(errorbar?.innerText, 'should not show an error after hiding an overlay value')
		if (test['_ok']) bar.app.destroy()
		test.end()
	}
})

tape('click bar to list samples: the alias column', function (test) {
	test.timeoutAfter(10000)

	runpp({
		state: {
			plots: [{ chartType: 'barchart', term: { id: 'diaggrp' } }]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		const bar = barchart.Inner
		const barDiv = bar.dom.barDiv.node()
		await detectOne({ elem: barDiv, selector: '.pp-bars-svg' })

		// sample 2646 of TermdbTest has aliases, and is in this bar
		const seriesId = 'Acute lymphoblastic leukemia'
		const rect = [...barDiv.querySelectorAll('.bars-cell rect')].find(r => r.__data__.seriesId == seriesId)
		test.ok(rect, `should have a bar for ${seriesId}`)
		if (!rect) return test.end()
		rect.dispatchEvent(new Event('click', { bubbles: true }))
		await detectLst({ elem: bar.app.tip.d.node(), selector: '.sja_menuoption', count: 1, matchAs: '>=' })
		const listOpt = bar.app.tip.dnode.querySelector(`[data-testid="sjpp-barchart-list-samples-${seriesId}"]`)
		test.ok(listOpt, 'should show a menu option to list the samples of the clicked bar')
		if (!listOpt) return test.end()

		const table = await detectOne({
			elem: document.body,
			selector: '[data-testid="sjpp-listsampletable"]',
			trigger: () => listOpt.dispatchEvent(new Event('click', { bubbles: true }))
		})
		const headers = [...table.querySelectorAll('thead th')].map(th => (th.textContent || '').trim())
		const aliasIdx = headers.indexOf('Alias')
		test.equal(headers[aliasIdx - 1], 'Sample', 'the alias column follows the sample column')
		// by the name of a sample, the text of the cell that follows the cell of its name
		const aliasBySample = new Map<string, string>()
		for (const tr of table.querySelectorAll('tbody tr')) {
			const nameButton = tr.querySelector('td button')
			const aliasCell = nameButton?.closest('td')?.nextElementSibling
			if (nameButton?.textContent) aliasBySample.set(nameButton.textContent, (aliasCell?.textContent || '').trim())
		}
		test.equal(aliasBySample.get('2646'), 'SJ-2646, TB-2646-D', 'the row of a sample has its aliases')
		const withoutAlias = [...aliasBySample].filter(([name]) => name != '2646' && name != '3416')
		test.ok(
			withoutAlias.length && withoutAlias.every(([, alias]) => alias == ''),
			'the alias cell of a sample without an alias is empty'
		)

		if (test['_ok']) {
			// the menu of the table is not of the app: the next test detects one table of samples
			table.closest('.sja_menu_div')?.remove()
			bar.app.destroy()
		}
		test.end()
	}
})

tape('click bar to list samples: the name of a sample opens sample view', function (test) {
	test.timeoutAfter(10000)

	runpp({
		state: {
			plots: [{ chartType: 'barchart', term: { id: 'diaggrp' } }]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		const bar = barchart.Inner
		const barDiv = bar.dom.barDiv.node()
		await detectOne({ elem: barDiv, selector: '.pp-bars-svg' })

		const rect = barDiv.querySelector('.bars-cell rect')
		const { seriesId } = rect.__data__
		rect.dispatchEvent(new Event('click', { bubbles: true }))
		await detectLst({ elem: bar.app.tip.d.node(), selector: '.sja_menuoption', count: 1, matchAs: '>=' })
		const listOpt = bar.app.tip.dnode.querySelector(`[data-testid="sjpp-barchart-list-samples-${seriesId}"]`)
		test.ok(listOpt, 'should show a menu option to list the samples of the clicked bar')
		if (!listOpt) return test.end()

		// the table is in a menu of its own
		const table = await detectOne({
			elem: document.body,
			selector: '[data-testid="sjpp-listsampletable"]',
			trigger: () => listOpt.dispatchEvent(new Event('click', { bubbles: true }))
		})
		// TermdbTest supports sample view
		const rows: HTMLElement[] = Array.from(table.querySelectorAll('tbody tr'))
		const buttons = rows.map(tr => tr.querySelector('td button') as HTMLButtonElement)
		test.ok(rows.length && buttons.every(b => b?.textContent), 'the name of each listed sample is a button')
		const menuDiv = table.closest('.sja_menu_div') as HTMLElement

		const button = buttons[0]
		await detectGte({
			elem: bar.app.Inner.dom.holder.node(),
			selector: '[data-testid="sjpp-sampleview-switcher"]',
			count: 1,
			trigger: () => button.click()
		})
		const plot = bar.app.getState().plots.find(p => p.chartType == 'sampleView')
		test.equal(plot?.sample?.sampleName, button.textContent, 'a click of the name opens the sample in sample view')
		test.ok(Number.isInteger(Number(plot?.sample?.sampleId ?? NaN)), 'with the id of the sample')
		test.equal(menuDiv?.style.display, 'none', 'and hides the menu of the table')

		if (test['_ok']) bar.app.destroy()
		test.end()
	}
})

tape('hover and click overlay bar segment to show the term rows', function (test) {
	test.timeoutAfter(5000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'diaggrp' },
					// term2 has a name of over 15 characters, to test that the term label is shortened
					term2: { id: 'genetic_race' },
					settings: { barchart: { showAssociationTests: true } }
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		const bar = barchart.Inner
		const barDiv = bar.dom.barDiv.node()
		await detectOne({ elem: barDiv, selector: '.pp-bars-svg' })

		const rect = barDiv.querySelector('.bars-cell rect')
		rect.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
		const tipNode = bar.dom.tip.dnode
		const table = tipNode.querySelector('[data-testid=sja_simpletable]')
		test.ok(table, 'should render the 2-column table in the tooltip')
		const rows = getRows(table)
		test.equal(rows.length, 5, 'should show 5 rows in the 2-column table')
		const termRows = rows.slice(0, 2)
		const term1Name = bar.config.term.term.name
		const term2Name = bar.config.term2.term.name
		test.equal(term1Name.length, 15, 'should use a term1 name of exactly 15 characters')
		test.deepEqual(
			termRows.map(r => r.key),
			[term1Name, term2Name.slice(0, 14) + '…'],
			'should show the term1 and term2 labels in the first 2 rows, shortened to 15 characters'
		)
		test.deepEqual(
			termRows.map(r => r.title),
			['', term2Name],
			'should show the full term label on hover only for a shortened label'
		)
		test.ok(
			termRows.every(r => r.fontSize == '0.8em'),
			'should show the term labels in font-size 0.8em'
		)
		test.ok(
			termRows.every(r => r.value),
			'should show the term values next to the term labels'
		)
		test.ok(rows[2].key.startsWith('#'), 'should show the sample count after the term rows')
		test.deepEqual(
			rows.slice(3).map(r => r.key),
			['percent', 'p-value'],
			'should show percent and p-value as the last rows'
		)
		const contingencyRows = tipNode.querySelectorAll('table:not([data-testid=sja_simpletable]) tr')
		test.equal(contingencyRows.length, 3, 'should render a 3-row contingency table after the 2-column table')
		bar.dom.tip.hide()

		rect.dispatchEvent(new Event('click', { bubbles: true }))
		await detectLst({ elem: bar.app.tip.d.node(), selector: '.sja_menuoption', count: 1, matchAs: '>=' })
		const clickTable = bar.app.tip.dnode.querySelector('[data-testid=sja_simpletable]')
		const clickRows = getRows(clickTable)
		test.deepEqual(clickRows, termRows, 'should show the same term rows in the click menu as in the tooltip')
		test.deepEqual(
			getHideBtns(clickTable).map(btn => btn.closest('tr').firstChild.textContent),
			termRows.map(r => r.key),
			'should show a hide button in each term row of the click menu'
		)
		test.ok(
			getHideBtns(clickTable).every(btn => btn.textContent == 'Hide'),
			'should label the hide buttons as "Hide"'
		)
		const optionsDiv = clickTable.parentNode.nextSibling
		test.notOk(optionsDiv.textContent.includes('Hide'), 'should not list the hide options below the term rows')
		bar.app.tip.hide()
		if (test['_ok']) bar.app.destroy()
		test.end()
	}

	// the term label and value of each row, without any hide button next to the value
	function getRows(table) {
		return Array.from(table?.querySelectorAll('tr') || []).map((tr: any) => ({
			key: tr.children[0].textContent,
			fontSize: tr.children[0].style.fontSize,
			title: tr.children[0].title,
			value: Array.from(tr.children[1].querySelectorAll(':scope > span'))
				.map((span: any) => span.textContent)
				.join('')
		}))
	}

	function getHideBtns(table): any[] {
		return Array.from(table.querySelectorAll('.sja_menuoption'))
	}
})

/* bar_by_children handling has been inactivated
tape('click custom subcondition group bar to add filter', function(test) {
	test.timeoutAfter(3000)

	const termfilter = { filter: [] }
	const customset = {
		name: 'A vs. B vs. C',
		groups: [
			{
				name: 'Test A',
				type: 'values',
				values: [
					{
						key: 'Sinus tachycardia',
						label: 'Sinus tachycardia'
					},
					{
						key: 'Sinus bradycardia',
						label: 'Sinus bradycardia'
					}
				]
			},
			{
				name: 'Test B',
				type: 'values',
				values: [
					{
						key: 'Conduction abnormalities',
						label: 'Conduction abnormalities'
					},
					{
						key: 'Atrioventricular heart block',
						label: 'Atrioventricular heart block'
					}
				]
			},
			{
				name: 'Test C',
				type: 'values',
				values: [
					{
						key: 'Prolonged QT interval',
						label: 'Prolonged QT interval'
					},
					{
						key: 'Cardiac dysrhythmia',
						label: 'Cardiac dysrhythmia'
					}
				]
			}
		]
	}
	runpp({
		state: {
			termfilter,
			plots: [{
				chartType: 'barchart',
				term: {
					id: 'Arrhythmias',
					term: termjson['Arrhythmias'],
					q: {
						bar_by_children: true,
						value_by_max_grade: 1,
						groupsetting: {
							disabled: false,
							inuse: true,
							//predefined_groupset_idx: INT,
							customset
						}
					}
				}
			}]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	function runTests(barchart) {
		barchart.on('postRender.test', null)
		if (barDiv) return
		barchart.Inner.bus.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		helpers
			.rideInit({ arg: barchart, bus: barchart, eventType: 'postRender.test' })
			.run(triggerBarClick, { wait: 600 })
			.use(triggerMenuClick, { wait: 500 })
			.to(testTermValues, { wait: 100 })
			.done(test)
	}

	let clickedData
	function triggerBarClick(barchart) {
		const elem = barDiv
			.selectAll('.bars-cell')
			.selectAll('rect')
			.filter(d => d.colId == 'Test A')
			.node()
		clickedData = elem.__data__
		elem.dispatchEvent(new Event('click', { bubbles: true }))
	}

	function triggerMenuClick(barchart) {
		barchart.Inner.app.tip.d
			.selectAll('.sja_menuoption')
			.filter(d => d.label.includes('filter'))
			.node()
			.click()
	}

	function testTermValues(barchart) {
		const config = barchart.Inner.state.config
		const currData = barchart.Inner.currServerData
		const termfilter = barchart.Inner.app.Inner.state.termfilter
		const filter = getFilterItemByTag(termfilter.filter, 'filterUiRoot')
		test.equal(
			filter && filter.lst.length,
			1,
			'should create one tvslst filters when a numeric term overlay is clicked'
		)
		test.deepEqual(
			filter.lst[0],
			{
				type: 'tvs',
				tvs: {
					term: config.term.term,
					values: customset.groups[0].values,
					groupset_label: customset.groups[0].name,
					bar_by_children: true,
					value_by_max_grade: 1
				}
			},
			'should create a customset filter with the clicked group.values array'
		)
	}
})
*/

tape('numeric exclude range', function (test) {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: { id: 'aaclassic_5', term: termjson['aaclassic_5'] },
					term2: { id: 'sex' }
				}
			],
			termfilter: {
				filter: {
					type: 'tvslst',
					join: 'and',
					in: true,
					lst: [
						{
							type: 'tvs',
							tag: 'cohortFilter',
							tvs: {
								term: { id: 'subcohort', type: 'multivalue' },
								values: [
									{ key: 'ABC', label: 'ABC' }
									//{key:'XYZ',label:'XYZ'},
								]
							}
						},
						{
							type: 'tvslst',
							tag: 'filterUiRoot',
							join: '',
							in: true,
							lst: [
								{
									type: 'tvs',
									tvs: {
										term: termjson['aaclassic_5'],
										ranges: [{ start: 10000, stopunbounded: true, startinclusive: false, stopinclusive: true }],
										isnot: true
									}
								}
							]
						}
					]
				}
			},
			nav: {
				header_mode: 'with_tabs'
			},
			activeCohort: -1
		},
		barchart: {
			callbacks: {
				'postRender.test': testBarCount
			}
		}
	})

	function testBarCount(barchart) {
		const barDiv = barchart.Inner.dom.barDiv
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		test.equal(numBars, 8, 'should have 8 bars')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('max number of bins: exceeded', test => {
	test.timeoutAfter(3000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'barchart',
					term: {
						term: termjson['aaclassic_5'],
						q: {
							type: 'regular-bin',
							bin_size: 1000,
							stopinclusive: true,
							first_bin: { startunbounded: true, stop: 1, stopinclusive: true, bin: 'first' },
							numDecimals: 1,
							last_bin: { start: 30000, bin: 'last', stopunbounded: true },
							startinclusive: false
						}
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	let barDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		barDiv = barchart.Inner.dom.barDiv
		testBarCount(/*barchart*/)
		triggerExceedMaxBin(barchart)
		await testExceedMaxBin(barchart)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}

	function testBarCount(/*barchart*/) {
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		test.equal(numBars, 22, 'should have 22 age bars')
	}

	function triggerExceedMaxBin(barchart) {
		barchart.Inner.app.dispatch({
			type: 'plot_edit',
			id: 'aaclassic_5',
			config: {
				term: {
					id: 'aaclassic_5',
					term: barchart.Inner.config.term.term,
					q: {
						type: 'regular-bin',
						bin_size: 100,
						stopinclusive: true,
						first_bin: { startunbounded: true, stop: 1, stopinclusive: true, bin: 'first' },
						numDecimals: 1,
						last_bin: { start: 30000, bin: 'last', stopunbounded: true },
						startinclusive: false
					}
				}
			}
		})
	}

	async function testExceedMaxBin(barchart) {
		//Fix for removing sleep()
		const barLoc = Locator.init(barchart.Inner.dom.holder.node())
		const numBars = await barLoc.shows('.bars-cell-grp', { visibility: false, count: 22 }).get()
		test.equal(numBars.length, 22, 'should hide the previously rendered 22 age bars on error and not re-render')
		const errorbar = await barLoc.shows('.sja_errorbar').get(0)
		test.true(errorbar?.innerText.includes('max_num_bins_reached'), 'should show a max number of bins error')
	}
})

tape('minimum sample size', test => {
	test.timeoutAfter(3000)
	const runpp = helpers.getRunPp('mass', {
		state: {
			vocab: {
				dslabel: 'ProtectedTest',
				genome: 'hg38-test'
			}
		},
		debug: 1
	})

	runpp({
		state: {
			termfilter: {
				filter: {
					type: 'tvslst',
					join: 'and',
					lst: [
						{
							type: 'tvs',
							tvs: {
								term: termjson.agedx,
								ranges: [{ start: 1, startinclusive: true, stop: 3, stopinclusive: true }]
							}
						},
						{
							type: 'tvs',
							tvs: {
								term: termjson.sex,
								values: [{ key: '1' }]
							}
						}
					]
				}
			},
			nav: {
				activeTab: 1
			},
			plots: [
				{
					chartType: 'barchart',
					term: {
						term: termjson['diaggrp']
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests,
				error: runTests
			}
		},
		debug: 1
	})

	let barDiv, errDiv
	async function runTests(barchart) {
		barchart.on('postRender.test', null).on('error', null)
		barDiv = barchart.Inner.dom.barDiv
		errDiv = barchart.Inner.dom.errdiv
		await testBarCount(0, 'with stricter filter')
		test.true(errDiv.text().includes('has less than 10 samples'), 'should display the expected error message')
		test.notEqual(errDiv.style('display'), 'none', 'should have a visible red error div')
		await triggerClearedError(barchart)
	}

	async function testBarCount(expected, testcase) {
		if (expected > 0) {
			const numBars = await Locator.init(barDiv.node()).shows('.bars-cell-grp', { count: expected }).length()
			test.equal(numBars, expected, `should have ${expected} bars ${testcase}`)
			return
		}

		const numBars = await Locator.init(barDiv.node()).find('.bars-cell-grp').length()
		//const numBars = await Locator.init(barDiv.node())[method]('.bars-cell-grp').length()
		test.equal(numBars, expected, `should have ${expected} bars ${testcase}`)
	}

	async function triggerClearedError(barchart) {
		barchart.on('postRender.test', testClearedError).on('error', testClearedError)
		await barchart.Inner.app.dispatch({
			type: 'filter_replace',
			filter: {
				type: 'tvslst',
				join: '',
				in: true,
				lst: [
					{
						type: 'tvs',
						tvs: {
							term: termjson.agedx,
							ranges: [{ start: 1, startinclusive: true, stop: 3, stopinclusive: true }]
						}
					}
				]
			}
		})
	}

	async function testClearedError(barchart) {
		barchart.on('postRender.test', null).on('error', null)
		await testBarCount(3, 'with looser filter')
		test.equal(errDiv.text(), '', 'should have an empty error message')
		test.equal(errDiv.style('display'), 'none', 'should have a hidden red error div')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('minimum sample size: logged-in user with access to all configured datasets', async test => {
	test.timeoutAfter(5000)
	const dslabel = 'ProtectedTest'

	// same request as getJwt() in public/static/js/login.js, which cannot be imported since it is a
	// classic script that uses relative urls and would require mutating the shared window.fetch;
	// the /demoToken route only issues a token to a request with a matching referer, see
	// serverconfig.dsCredentials.ProtectedTest.termdb['*'].demoToken.referers, which includes
	// the test page origin since a cross-origin request only has the origin in its referer header
	const role = 'user'
	const host = window['testHost'] || 'http://localhost:3000'
	const res = await fetch(`${host}/demoToken`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ genome: 'hg38-test', dslabel, role })
	}).then(r => r.json())
	const jwt = res.fakeTokensByRole?.[role]
	test.ok(jwt, 'should get a demo jwt for the user role')

	// an async tape callback ends the test when its promise resolves, so wait for the barchart callback
	let resolveDone
	const done = new Promise(resolve => (resolveDone = resolve))

	// not using helpers.getRunPp(), since it JSON-copies the argument which would drop the
	// getDatasetAccessToken() function, and launchmass() only uses the root-level argument option
	helpers.runproteinpaint({
		host,
		noheader: 1,
		nobox: true,
		norecover: true,
		debug: 1,
		getDatasetAccessToken: () => jwt,
		mass: {
			debounceInterval: 0,
			// same filter as in the 'minimum sample size' test, which has less than minSize (10) samples
			state: {
				vocab: { dslabel, genome: 'hg38-test' },
				termfilter: {
					filter: {
						type: 'tvslst',
						join: 'and',
						lst: [
							{
								type: 'tvs',
								tvs: {
									term: termjson.agedx,
									ranges: [{ start: 1, startinclusive: true, stop: 3, stopinclusive: true }]
								}
							},
							{
								type: 'tvs',
								tvs: {
									term: termjson.sex,
									values: [{ key: '1' }]
								}
							}
						]
					}
				},
				nav: {
					activeTab: 1
				},
				plots: [
					{
						chartType: 'barchart',
						term: {
							term: termjson['diaggrp']
						}
					}
				]
			},
			barchart: {
				callbacks: {
					'postRender.test': runTests,
					error: runTests
				}
			},
			debug: 1
		}
	})
	await done

	async function runTests(barchart) {
		barchart.on('postRender.test', null).on('error', null)
		const barDiv = barchart.Inner.dom.barDiv
		const errDiv = barchart.Inner.dom.errdiv
		const numBars = barDiv.selectAll('.bars-cell-grp').size()
		test.true(numBars > 0, 'should show bars for a logged-in user, despite having less than minSize samples')
		test.equal(errDiv.text(), '', 'should not display a minimum sample size error message')
		test.equal(errDiv.style('display'), 'none', 'should have a hidden red error div')
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
		resolveDone()
	}
})

tape('no visible series data, no overlay', function (test) {
	test.timeoutAfter(3000)

	runpp({
		state: {
			nav: {
				header_mode: 'search_only'
			},
			plots: [
				{
					chartType: 'barchart',
					term: {
						id: 'cisplateq_5'
					}
				}
			]
		},
		barchart: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(barchart) {
		barchart.on('postRender.test', null)
		const barLoc = Locator.init(barchart.Inner.dom.holder)
		//const bars = await barDiv.shows('.bars-cell-grp').length()
		const banner = await barLoc.shows('[data-testid="sjpp-barchart-banner"]').get()

		test.equal(banner.length, 1, 'should show the banner')

		test.true(
			banner[0]?.innerText.includes('No visible barchart data '),
			'should show a banner for no visible data to render'
		)

		test.equal(await barLoc.shows('.sjpp-hidden-legend-item').length(), 1, 'should show a legend entry')

		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

// to make or update following config, on the browser build/modify the tw or filter, apply to chart, at Session > Share > Open link, open the session file and locate the record and copy it here:
// for geneVariant tw, search for string "geneVariant"
// for filter, search for "termfilter"
const tp53dtTermFilter = {
	type: 'tvslst',
	in: true,
	join: '',
	lst: [
		{
			type: 'tvs',
			tvs: {
				term: {
					id: 'snvindel_somatic',
					query: 'snvindel',
					name: 'SNV/indel (somatic)',
					parent_id: null,
					isleaf: true,
					type: 'dtsnvindel',
					dt: 1,
					values: {
						M: { label: 'MISSENSE' },
						F: { label: 'FRAMESHIFT' },
						WT: { label: 'Wildtype' }
					},
					name_noOrigin: 'SNV/indel',
					origin: 'somatic',
					parentTerm: {
						name: 'TP53',
						genes: [
							{
								kind: 'gene',
								id: 'TP53',
								gene: 'TP53',
								name: 'TP53',
								type: 'geneVariant'
							}
						],
						type: 'geneVariant'
					}
				},
				values: [
					{
						key: 'M',
						label: 'MISSENSE',
						value: 'M',
						bar_width_frac: null
					}
				],
				genotype: 'variant',
				mcount: 'any'
			}
		}
	],
	tag: 'filterUiRoot'
}

/*************************
 reusable helper functions
**************************/

const runpp = helpers.getRunPp('mass', {
	state: {
		nav: {
			activeTab: 1
		},
		vocab: {
			dslabel: 'TermdbTest',
			genome: 'hg38-test'
		}
	},
	debug: 1
})
