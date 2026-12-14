import tape from 'tape'
import { select } from 'd3-selection'
import {
	canTestCorrelation,
	getCorrelationText,
	getCorrelationTitle,
	renderCorrelation
} from '../viewmodel/scatterCorrelation.ts'

/** Tests:
 *  - canTestCorrelation is for a plot of two numeric terms
 *  - getCorrelationText shows R² and the p-value for Pearson
 *  - getCorrelationText shows the coefficient and the p-value for Spearman
 *  - getCorrelationText tells when the test has no result
 *  - getCorrelationText rejects an unsupported method
 *  - renderCorrelation draws, replaces and removes the text
 */

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- plots/scatter/viewmodel/scatterCorrelation -***-')
	test.end()
})

tape('canTestCorrelation is for a plot of two numeric terms', function (test) {
	const term = { term: { id: 'agedx', type: 'float' }, q: { mode: 'continuous' } }
	const term2 = { term: { id: 'hrtavg', type: 'float' }, q: { mode: 'continuous' } }
	test.equal(canTestCorrelation({ term, term2 }), true, 'Should be offered with X and Y terms.')
	test.equal(
		canTestCorrelation({ term, term2, term0: { term: { id: 'sex' }, q: { mode: 'discrete' } } }),
		true,
		'Should be offered with a divide-by term.'
	)
	test.equal(canTestCorrelation({ name: 'TermdbTest TSNE' }), false, 'Should not be offered for a premade plot.')
	test.equal(canTestCorrelation({ term }), false, 'Should not be offered without a Y term.')
	test.equal(
		canTestCorrelation({ term, term2, term0: { term: { id: 'agelastvisit' }, q: { mode: 'continuous' } } }),
		false,
		'Should not be offered for a 3D plot.'
	)
	test.equal(
		canTestCorrelation({ term, term2, singleCellPlot: { name: 'umap' } }),
		false,
		'Should not be offered for a single cell plot.'
	)
	test.end()
})

tape('getCorrelationText shows R² and the p-value for Pearson', function (test) {
	const text = getCorrelationText({ method: 'pearson', coefficient: -0.83, pvalue: 1.234e-10, sampleSize: 120 })
	test.equal(text, 'Pearson R² = 0.689, P = 1.2e-10', 'Should show the square of a negative coefficient.')
	test.notOk(/0\.83/.test(text), 'Should not show the coefficient.')
	test.notOk(/120/.test(text), 'Should not show the sample size.')
	test.equal(
		getCorrelationText({ method: 'pearson', coefficient: 0.2, pvalue: 0.0312, sampleSize: 30 }),
		'Pearson R² = 0.04, P = 0.031',
		'Should round a small R² and a p-value that needs no exponent.'
	)
	test.equal(
		getCorrelationText({ method: 'pearson', coefficient: 1, pvalue: 0, sampleSize: 5000 }),
		'Pearson R² = 1, P < 1e-300',
		'Should show a p-value of 0 as below the smallest that is shown.'
	)
	test.end()
})

tape('getCorrelationText shows the coefficient and the p-value for Spearman', function (test) {
	test.equal(
		getCorrelationText({ method: 'spearman', coefficient: -0.8031, pvalue: 0.5, sampleSize: 12 }),
		'Spearman ρ = -0.803, P = 0.5',
		'Should show the signed coefficient.'
	)
	test.end()
})

tape('getCorrelationText tells when the test has no result', function (test) {
	const correlation = { method: 'pearson' as const, coefficient: null, pvalue: null, sampleSize: 2 }
	test.equal(getCorrelationText(correlation), 'Pearson R² not available', 'Should show no number.')
	test.equal(
		getCorrelationTitle(correlation),
		'Not computed: too few values (2 shown), or all X or all Y values are the same.',
		'Should give the reason and the number of values in the title.'
	)
	test.equal(
		getCorrelationText({ method: 'spearman', coefficient: null, pvalue: null, sampleSize: 0 }),
		'Spearman ρ not available',
		'Should show the same for Spearman.'
	)
	test.end()
})

tape('getCorrelationText rejects an unsupported method', function (test) {
	test.throws(
		() => getCorrelationText({ method: 'kendall' as any, coefficient: 0.5, pvalue: 0.5, sampleSize: 10 }),
		/unsupported correlation method/,
		'Should throw instead of showing a statistic of another method.'
	)
	test.end()
})

tape('renderCorrelation draws, replaces and removes the text', function (test: any) {
	const holder = select('body').append('div')
	const svg = holder.append('svg').attr('width', 700).attr('height', 120)
	const getTexts = () => svg.selectAll('text[data-testid="sjpp-scatter-correlation"]')

	renderCorrelation(svg, { method: 'pearson', coefficient: 0.5, pvalue: 0.01, sampleSize: 40 }, 350, 60)
	test.equal(getTexts().size(), 1, 'Should draw one text.')
	// the text of the element itself, without that of its title
	const getOwnText = () => (getTexts().node() as SVGTextElement).firstChild?.nodeValue
	test.equal(getOwnText(), 'Pearson R² = 0.25, P = 0.01', 'Should draw the statistics.')
	test.equal(getTexts().attr('transform'), 'translate(350, 60)', 'Should place the text at x and y.')
	test.equal(getTexts().attr('text-anchor'), 'middle', 'Should center the text at x.')
	test.equal(
		getTexts().select('title').text(),
		'R² of the straight-line fit of Y on X. Two-sided test on the 40 values shown.',
		'Should have a title that tells what the statistic is of, and on how many values.'
	)

	renderCorrelation(svg, { method: 'spearman', coefficient: 0.5, pvalue: 0.01, sampleSize: 40 }, 350, 60)
	test.equal(getTexts().size(), 1, 'Should replace the text drawn before.')
	test.equal(getOwnText(), 'Spearman ρ = 0.5, P = 0.01', 'Should draw the new statistics.')
	test.equal(
		getTexts().select('title').text(),
		'Rank correlation of X and Y. Two-sided test on the 40 values shown.',
		'Should have the title of the new statistics.'
	)

	renderCorrelation(svg, undefined, 350, 60)
	test.equal(getTexts().size(), 0, 'Should remove the text when there is no correlation.')

	if (test._ok) holder.remove()
	test.end()
})
