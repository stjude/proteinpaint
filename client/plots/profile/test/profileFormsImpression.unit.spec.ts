import tape from 'tape'
import { select } from 'd3-selection'
import { profileForms } from '../profileForms.js'

/*
Tests for how profileForms.renderImpression() colors the SC series of a module from the
impression config, through the renderers it calls.

  • a module in impression.scLineColors has its distribution SC line, points and legend swatch in that color
  • a module without an entry keeps the module color for them
  • the thermometer SC column and its legend swatch keep the module color either way
*/

const MODULE_COLOR = '#fcce09'
const LINE_COLOR = '#555'

const IMPRESSION = {
	titleTemplate: '{module} Module',
	comparisonTitle: 'Comparison of Site Coordinator and {group} Impression Ratings',
	chartTitles: { thermometer: 'Median', distribution: 'Distribution' },
	ratingAxisLabel: 'Impression Rating',
	zones: [
		{ label: 'Weak', min: 1, max: 5 },
		{ label: 'Intermediate', min: 6, max: 7 },
		{ label: 'Strong', min: 8, max: 10 }
	],
	scLineColors: { Chemotherapy: LINE_COLOR },
	distribution: {
		leftAxisLabel: 'Number of SC Responses',
		rightAxisLabel: 'Number of POC Staff Responses',
		xAxisLabel: 'Impression Rating'
	},
	legend: { sc: 'Site Coordinator', poc: 'POC Staff' }
}

// counts[] is per rating 1..10; build the {rating,count,pct} bins the server returns.
function dist(counts: number[]) {
	const total = counts.reduce((s, c) => s + c, 0)
	return counts.map((count, i) => ({ rating: i + 1, count, pct: total ? Math.round((count / total) * 1000) / 10 : 0 }))
}

/*
Runs renderImpression() of a profileForms built from its prototype, with only the state that the
method reads: one POC responder group, so both the thermometer and the distribution chart render.
*/
function renderModule(module: string) {
	const holder = select(document.body).append('div')
	const ctx = Object.assign(Object.create(profileForms.prototype), {
		type: 'profileForms',
		id: `test-${module}`,
		module,
		impressionScColor: MODULE_COLOR,
		dom: { impressionDiv: holder },
		config: { impression: IMPRESSION, filterTWs: [] },
		settings: {},
		state: { termdbConfig: { colorMap: {} } },
		data: {
			n: 4,
			scMedian: 8,
			scTotal: 4,
			scDistribution: dist([0, 0, 0, 0, 1, 0, 1, 2, 0, 0]),
			responders: [{ label: 'PHO', median: 7, total: 12, distribution: dist([0, 0, 1, 1, 2, 2, 3, 2, 1, 0]) }]
		}
	})
	ctx.renderImpression()
	return holder
}

// the colors of the SC marks of the two chart panels, read from the rendered svgs
function scColors(holder: any) {
	const dist = holder.select('[data-testid=sjpp-profileForms-distribution-panel]')
	const thermo = holder.select('[data-testid=sjpp-profileForms-thermometer-panel]')
	// the SC series is the first item of each legend
	const distSwatch = dist.select('[data-testid=sjpp-profileForms-impression-legend] .impression-legend-item')
	const thermoSwatch = thermo.select('[data-testid=sjpp-profileForms-impression-legend] .impression-legend-item')
	return {
		line: dist.select('path.sc-line').attr('stroke'),
		points: [
			...new Set(
				dist
					.selectAll('.sc-point')
					.nodes()
					.map((n: any) => n.getAttribute('fill'))
			)
		],
		distLegendLine: distSwatch.select('line').attr('stroke'),
		distLegendDot: distSwatch.select('circle').attr('fill'),
		thermoFill: thermo.select('[data-testid=sjpp-profileForms-sc-fill]').attr('fill'),
		thermoLegend: thermoSwatch.select('circle').attr('fill')
	}
}

tape('\n', function (test) {
	test.comment('-***- profile/profileFormsImpression -***-')
	test.end()
})

tape('scLineColors colors the distribution SC series and its legend, not the thermometer', function (test) {
	const holder = renderModule('Chemotherapy')
	const c = scColors(holder)
	test.equal(c.line, LINE_COLOR, 'should draw the SC line in the override color')
	test.deepEqual(c.points, [LINE_COLOR], 'should draw every SC point in the override color')
	test.equal(c.distLegendLine, LINE_COLOR, 'should draw the SC legend line in the override color')
	test.equal(c.distLegendDot, LINE_COLOR, 'should draw the SC legend dot in the override color')
	test.equal(c.thermoFill, MODULE_COLOR, 'should keep the module color for the thermometer SC column')
	test.equal(c.thermoLegend, MODULE_COLOR, 'should keep the module color for the thermometer SC legend')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('a module without an scLineColors entry keeps its module color', function (test) {
	const holder = renderModule('Diagnostics')
	const c = scColors(holder)
	test.equal(c.line, MODULE_COLOR, 'should draw the SC line in the module color')
	test.deepEqual(c.points, [MODULE_COLOR], 'should draw every SC point in the module color')
	test.equal(c.distLegendLine, MODULE_COLOR, 'should draw the SC legend line in the module color')
	test.equal(c.distLegendDot, MODULE_COLOR, 'should draw the SC legend dot in the module color')
	test.equal(c.thermoFill, MODULE_COLOR, 'should draw the thermometer SC column in the module color')
	test.equal(c.thermoLegend, MODULE_COLOR, 'should draw the thermometer SC legend in the module color')
	if ((test as any)._ok) holder.remove()
	test.end()
})
