import _tape from 'tape'
import { getRunPp, withServerDebugMode } from '../../test/front.helpers.js'
import { getCnv_categorical, getGdcDiseaseGroupsetting, getGenesetMutTw } from '../../test/testdata/data.ts'
import { testViolinByCount, testSurvivalByCount, testScatter } from './helpers.spec'

const tape = withServerDebugMode(_tape)

/**********************
Tests for summary plots (barchart, violin, boxplot) in GDC

*** in following barchart tests, all numerical terms are discrete ***

barchart - categorical
barchart - catGroupsetting
barchart - numerical
barchart - 1geneMutation
barchart - 2geneMutation
barchart - 1geneCnv
barchart - geneExpression

barchart - categorical & categorical
barchart - categorical & numerical
barchart - categorical & 1geneMutation
barchart - categorical & 2geneMutation
barchart - categorical & 1geneCnv
barchart - categorical & geneExpression

barchart - catGroupsetting & categorical
barchart - catGroupsetting & numerical
barchart - catGroupsetting & 1geneMutation
barchart - catGroupsetting & 2geneMutation
barchart - catGroupsetting & 1geneCnv
barchart - catGroupsetting & geneExpression

barchart - numerical & catGroupsetting
barchart - numerical & 1geneMutation
barchart - numerical & 2geneMutation
barchart - numerical & 1geneCnv
barchart - numerical & geneExpression

barchart - 1geneMutation & geneExpression
barchart - 1geneMutation & 1geneCnv

*** in following violin & boxplot tests, all term1 are continuous mode, and all term2 are discrete ***

violin - numeric
violin - numeric & categorical
violin - numeric & catGroupsetting
violin - numeric & 1geneMutation
violin - numeric & 2geneMutation

violin - geneExpression
violin - geneExpression & categorical
violin - geneExpression & 1geneMutation
violin - geneExpression & 1geneCnv

boxplot - numeric FIXME
boxplot - geneExpression

*** survival ***

survival - no term2
survival - categorical
survival - catGroupsetting
survival - numerical
FAILED survival - 1geneMutation
survival - geneExpression

*** scatter ***

scatter - numeric & numeric
scatter - geneExp & geneExp
TODO colorTW

***********************/

tape('\n', function (test) {
	test.comment('-***- summary.gdc -***-')
	test.end()
})

tape('barchart - categorical', test => {
	runpp({
		state: {
			// adding filter to reduce number of samples in order to reduce computation time
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.disease_type' }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5) // expects more than 5 categories
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - catGroupsetting', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: getGdcDiseaseGroupsetting()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 10) // showing additional disease types not included in groupsetting
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - numerical', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis' }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 3) // agedx is hardcoded to have 3 bins in gdc dict
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('barchart - 1geneMutation', test => {
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneVariant', gene: 'KRAS' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})

	function runTests(barchart) {
		testBarchart(test, barchart, 1, 2) // 2 bars, mutated vs wt
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - 2geneMutation', test => {
	runpp({
		state: {
			plots: [{ chartType: 'summary', term: getGenesetMutTw() }]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})

	function runTests(barchart) {
		testBarchart(test, barchart, 1, 2) // 2 bars, mutated vs wt
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - 1geneCnv', test => {
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					term: getCnv_categorical()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})

	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('barchart - geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'discrete' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})

	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('barchart - categorical & categorical', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.disease_type' },
					term2: { id: 'case.demographic.cause_of_death' }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - categorical & numerical', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.disease_type' },
					term2: { id: 'case.diagnoses.age_at_diagnosis' }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})

	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('barchart - categorical & 1geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.disease_type' },
					term2: { term: { type: 'geneVariant', gene: 'KRAS' } }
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
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('barchart - categorical & 2geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.disease_type' },
					term2: getGenesetMutTw()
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
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - categorical & 1geneCnv', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.disease_type' },
					term2: getCnv_categorical()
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
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('barchart - categorical & geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.demographic.ethnicity' },
					term2: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'discrete' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 4)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('barchart - catGroupsetting & categorical', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: getGdcDiseaseGroupsetting(),
					term2: { id: 'case.demographic.cause_of_death' }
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
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - catGroupsetting & numerical', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: getGdcDiseaseGroupsetting(),
					term2: { id: 'case.diagnoses.age_at_diagnosis' }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - catGroupsetting & 1geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: getGdcDiseaseGroupsetting(),
					term2: { term: { type: 'geneVariant', gene: 'KRAS' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - catGroupsetting & 2geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: getGdcDiseaseGroupsetting(),
					term2: getGenesetMutTw()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - catGroupsetting & 1geneCnv', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: getGdcDiseaseGroupsetting(),
					term2: getCnv_categorical()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - catGroupsetting & geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: getGdcDiseaseGroupsetting(),
					term2: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'discrete' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 5)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - numerical & catGroupsetting', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis' },
					term2: getGdcDiseaseGroupsetting()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 3)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - numerical & 1geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis' },
					term2: { term: { type: 'geneVariant', gene: 'KRAS' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 3)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - numerical & 2geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis' },
					term2: getGenesetMutTw()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 3)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - numerical & 1geneCnv', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis' },
					term2: getCnv_categorical()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 3)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - numerical & geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis' },
					term2: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'discrete' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 3)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - 1geneMutation & geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneVariant', gene: 'KRAS' } },
					term2: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'discrete' } }
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 2)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})
tape('barchart - 1geneMutation & 1geneCnv', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneVariant', gene: 'KRAS' } },
					term2: getCnv_categorical()
				}
			]
		},
		barchart: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(barchart) {
		testBarchart(test, barchart, 1, 2)
		if (test['_ok']) barchart.Inner.app.destroy()
		test.end()
	}
})

tape('violin - numeric', test => {
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis', q: { mode: 'continuous' } }
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 1)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})
tape('violin - numeric & categorical', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis', q: { mode: 'continuous' } },
					term2: { id: 'case.demographic.ethnicity' }
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 4)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})

//this test works but the violin count is likely to change due to gdc release and breaking test
tape.skip('violin - numeric & catGroupsetting', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis', q: { mode: 'continuous' } },
					term2: getGdcDiseaseGroupsetting()
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 4)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})
tape('violin - numeric & 1geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis', q: { mode: 'continuous' } },
					term2: { term: { type: 'geneVariant', gene: 'KRAS' } }
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 2)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})
tape('violin - numeric & 2geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('latino'),
			plots: [
				{
					chartType: 'summary',
					term: { id: 'case.diagnoses.age_at_diagnosis', q: { mode: 'continuous' } },
					term2: getGenesetMutTw()
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 2)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})

tape('violin - geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'continuous' } }
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 1)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})

tape('violin - geneExpression & categorical', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'continuous' } },
					term2: { id: 'case.demographic.ethnicity' }
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 4)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})

tape('violin - geneExpression & 1geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneExpression', gene: 'IDH1' }, q: { mode: 'continuous' } },
					term2: { term: { type: 'geneVariant', gene: 'IDH1' } }
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 2)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})
tape('violin - geneExpression & 1geneCnv', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					term: { term: { type: 'geneExpression', gene: 'KRAS' }, q: { mode: 'continuous' } },
					term2: getCnv_categorical()
				}
			]
		},
		violin: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(violin) {
		const violinDiv = violin.Inner.dom.violinDiv
		await testViolinByCount(test, violinDiv, 4)
		if (test['_ok']) violin.Inner.app.destroy()
		test.end()
	}
})

tape.skip('boxplot - numeric', test => {
	runpp({
		state: {
			plots: [
				{
					chartType: 'summary',
					childType: 'boxplot',
					term: { id: 'case.diagnoses.age_at_diagnosis', q: { mode: 'continuous' } }
				}
			]
		},
		boxplot: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(boxplot) {
		// FIXME test section doesn't work
		const dom = boxplot.Inner.dom
		test.true(dom.axis.select('path'), 'Should render y axis')
		test.equal(dom.boxplots.selectAll("g[id^='sjpp-boxplot-']").size(), 1, 'Should render 1 boxplot')
		if (test['_ok']) boxplot.Inner.app.destroy()
		test.end()
	}
})

tape.skip('boxplot - geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'summary',
					childType: 'boxplot',
					term: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'continuous' } }
				}
			]
		},
		boxplot: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(boxplot) {
		// FIXME test
		const dom = boxplot.Inner.dom
		test.true(dom.axis.select('path'), 'Should render y axis')
		test.equal(dom.boxplots.selectAll("g[id^='sjpp-boxplot-']").size(), 1, 'Should render 1 boxplot')
		if (test['_ok']) boxplot.Inner.app.destroy()
		test.end()
	}
})
tape('survival - no term2', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'survival',
					term: { id: 'Overall Survival' }
				}
			]
		},
		survival: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(chart) {
		await testSurvivalByCount(test, chart, 1)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})
tape('survival - categorical', test => {
	runpp({
		state: {
			termfilter: getfilter('bb'),
			plots: [
				{
					chartType: 'survival',
					term: { id: 'Overall Survival' },
					term2: { id: 'case.primary_site' }
				}
			]
		},
		survival: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(chart) {
		await testSurvivalByCount(test, chart, 2)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})
tape('survival - catGroupsetting', test => {
	runpp({
		state: {
			termfilter: getfilter('bb'),
			plots: [
				{
					chartType: 'survival',
					term: { id: 'Overall Survival' },
					term2: getGdcDiseaseGroupsetting()
				}
			]
		},
		survival: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(chart) {
		await testSurvivalByCount(test, chart, 2)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})
tape('survival - numerical', test => {
	runpp({
		state: {
			termfilter: getfilter('bb'),
			plots: [
				{
					chartType: 'survival',
					term: { id: 'Overall Survival' },
					term2: { id: 'case.diagnoses.age_at_diagnosis' }
				}
			]
		},
		survival: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(chart) {
		await testSurvivalByCount(test, chart, 2)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})

// FIXME breaks termdb.survival.js "cannot get series key for term=IDH1"
tape.skip('FAILED survival - 1geneMutation', test => {
	runpp({
		state: {
			termfilter: getfilter('bb'),
			plots: [
				{
					chartType: 'survival',
					term: { id: 'Overall Survival' },
					term2: { term: { type: 'geneVariant', gene: 'IDH1' } }
				}
			]
		},
		survival: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(chart) {
		await testSurvivalByCount(test, chart, 2)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})
tape('survival - geneExpression', test => {
	runpp({
		state: {
			termfilter: getfilter('bb'),
			plots: [
				{
					chartType: 'survival',
					term: { id: 'Overall Survival' },
					term2: { term: { type: 'geneExpression', gene: 'TP53' } }
				}
			]
		},
		survival: { callbacks: { 'postRender.test': runTests } }
	})
	async function runTests(chart) {
		await testSurvivalByCount(test, chart, 3) // default to 3 curves (<cutoff, >cutoff, missing data)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})
tape('scatter - numeric & numeric', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'sampleScatter',
					term: { id: 'case.diagnoses.age_at_diagnosis', q: { mode: 'continuous' } },
					term2: { id: 'case.demographic.age_at_index', q: { mode: 'continuous' } }
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(chart) {
		testScatter(test, chart, 1)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})
tape('scatter - geneExp & geneExp', test => {
	runpp({
		state: {
			termfilter: getfilter('gliomas'),
			plots: [
				{
					chartType: 'sampleScatter',
					term: { term: { type: 'geneExpression', gene: 'TP53' }, q: { mode: 'continuous' } },
					term2: { term: { type: 'geneExpression', gene: 'IDH1' }, q: { mode: 'continuous' } }
				}
			]
		},
		sampleScatter: { callbacks: { 'postRender.test': runTests } }
	})
	function runTests(chart) {
		testScatter(test, chart, 1)
		if (test['_ok']) chart.Inner.app.destroy()
		test.end()
	}
})

/*************************
 reusable helper functions
**************************/

const runpp = getRunPp('mass', {
	state: {
		nav: {
			header_mode: 'hidden'
		},
		vocab: {
			dslabel: 'GDC',
			genome: 'hg38'
		}
	},
	debug: 1
})

/*
test:
barchart:
chartCount: expected number of charts
minBars: minimum number of bars to be found
*/
function testBarchart(test, barchart, chartCount, minBars) {
	const bd = barchart.Inner.dom.barDiv

	test.equal(bd.selectAll('.pp-sbar-div').size(), chartCount, `Should have ${chartCount} charts`)

	const numBars = bd.selectAll('.bars-cell-grp').size()
	test.true(numBars >= minBars, `should have at least ${minBars} bars`)

	// TODO detect if using term2 and verify
	//const numOverlays = bd.selectAll('.bars-cell').size()
	//test.equal(numBars, numOverlays, 'should have equal numbers of bars and overlays')

	// axis dimension
	const xAxis = bd.select('.sjpcb-bar-chart-x-axis').node()
	const seriesG = bd.select('.bars-series').node()
	test.true(xAxis.getBBox().width >= seriesG.getBBox().width, 'x-axis width should be >= series width')
}

function getfilter(k) {
	switch (k) {
		case 'latino':
			return {
				filter0: {
					op: 'in',
					content: { field: 'cases.demographic.ethnicity', value: 'hispanic or latino' }
				}
			}
		case 'gliomas':
			return {
				filter0: {
					op: 'in',
					content: { field: 'cases.disease_type', value: ['Gliomas'] }
				}
			}
		case 'bb':
			return { filter0: { op: 'in', content: { field: 'cases.primary_site', value: ['brain', 'breast'] } } }
	}
}
