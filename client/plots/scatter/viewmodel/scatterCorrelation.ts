import type { ScatterCorrelation, ScatterCorrelationMethod } from '#types'

/*
The correlation statistics of a chart, from the test that settings.correlation requests with the data: when the
test is offered, the text of its result, and the drawing of that text in the svg of the chart.
*/

/** What is shown of the coefficient for each method: its square for Pearson, and the coefficient for Spearman.
 * The description is for the hover text, and tells which relationship of X and Y the statistic is of, since the
 * regression curve of settings.regression may be of another. */
const statistics: {
	[method in ScatterCorrelationMethod]: {
		label: string
		getValue: (coefficient: number) => number
		description: string
	}
} = {
	pearson: {
		label: 'Pearson R²',
		getValue: r => r * r,
		description: 'R² of the straight-line fit of Y on X.'
	},
	spearman: {
		label: 'Spearman ρ',
		getValue: rho => rho,
		description: 'Rank correlation of X and Y.'
	}
}

/** a p-value below this is shown as below it, such as one that is 0 in a double */
const minPvalue = 1e-300

/** The test is offered for a plot of two numeric terms, the X and Y of each sample. Not for a premade plot, such
 * as a UMAP, nor a single cell plot, which gets its data from another route, nor a 3D plot. */
export function canTestCorrelation(config: any): boolean {
	return !!config.term && !!config.term2 && !config.singleCellPlot && config.term0?.q?.mode != 'continuous'
}

/** The statistics as one line of text. Without the number of values tested, which is in the hover text: the
 * chart already shows its number of samples, in the title of the x axis, of the chart or of the legend. */
export function getCorrelationText(correlation: ScatterCorrelation): string {
	const statistic = statistics[correlation.method]
	if (!statistic) throw new Error(`unsupported correlation method='${correlation.method}'`)
	if (correlation.coefficient === null || correlation.pvalue === null) return `${statistic.label} not available`
	// to 3 significant digits, and 2 for the p-value
	const value = Number(statistic.getValue(correlation.coefficient).toPrecision(3))
	const pvalue =
		correlation.pvalue < minPvalue ? `P < ${minPvalue}` : `P = ${Number(correlation.pvalue.toPrecision(2))}`
	return `${statistic.label} = ${value}, ${pvalue}`
}

/** What the statistics are of, or why there are none, for the hover text. The values shown are those tested: of
 * fewer samples than the chart has when a category is hidden from the legend. */
export function getCorrelationTitle(correlation: ScatterCorrelation): string {
	if (correlation.coefficient === null || correlation.pvalue === null)
		return `Not computed: too few values (${correlation.sampleSize} shown), or all X or all Y values are the same.`
	const statistic = statistics[correlation.method]
	if (!statistic) throw new Error(`unsupported correlation method='${correlation.method}'`)
	return `${statistic.description} Two-sided test on the ${correlation.sampleSize} values shown.`
}

/** Draw the statistics in the svg as a text centered at x, in place of the one drawn before. Without a
 * correlation, as when the test is not requested, only remove that text. */
export function renderCorrelation(svg: any, correlation: ScatterCorrelation | undefined, x: number, y: number) {
	svg.selectAll('.sjpp-scatter-correlation').remove()
	if (!correlation) return
	svg
		.append('text')
		.attr('class', 'sjpp-scatter-correlation')
		.attr('data-testid', 'sjpp-scatter-correlation')
		.attr('transform', `translate(${x}, ${y})`)
		.attr('text-anchor', 'middle')
		.style('font-size', '0.9em')
		.text(getCorrelationText(correlation))
		.append('title')
		.text(getCorrelationTitle(correlation))
}
