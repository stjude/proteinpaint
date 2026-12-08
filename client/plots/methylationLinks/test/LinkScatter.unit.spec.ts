import tape from 'tape'
import { select } from 'd3-selection'
import { mToBeta, spearman, renderLinkScatter } from '../LinkScatter.ts'

/*
Tests:
	mToBeta() gives the methylation fraction of an M-value
	spearman() gives the rank correlation of two lists
	renderLinkScatter() plots the samples of each side on a fraction and a log scale
	renderLinkScatter() keeps a point at 0 off the axes
	renderLinkScatter() draws a subset apart, by the ids of its samples
	renderLinkScatter() draws a dashed line at an expression
	renderLinkScatter() says why there is nothing to plot
	renderLinkScatter() offers the sample scatter only when it can be opened
	renderLinkScatter() does not log an expression whose unit is a log already
*/

tape('\n', test => {
	test.comment('-***- plots/methylationLinks/LinkScatter -***-')
	test.end()
})

tape('mToBeta() gives the methylation fraction of an M-value', test => {
	test.equal(mToBeta(0), 0.5, 'should give a half for 0')
	test.ok(Math.abs(mToBeta(2) - 0.8) < 1e-12, 'should give 0.8 for 2, the log2 of 0.8 / 0.2')
	test.ok(Math.abs(mToBeta(-2) - 0.2) < 1e-12, 'should give 0.2 for -2')
	test.end()
})

tape('spearman() gives the rank correlation of two lists', test => {
	test.equal(spearman([1, 2, 3, 4], [10, 100, 1000, 10000]), 1, 'should give 1 for values in the same order')
	test.equal(spearman([1, 2, 3, 4], [8, 6, 4, 2]), -1, 'should give -1 for values in the opposite order')
	test.ok(Math.abs(spearman([1, 2, 3, 4], [1, 3, 2, 4]) - 0.8) < 1e-12, 'should give 0.8 with one pair swapped')
	// ranks 1.5 1.5 3 4 against 1 2 3 4
	test.ok(
		Math.abs(spearman([5, 5, 6, 7], [1, 2, 3, 4]) - 4.5 / Math.sqrt(4.5 * 5)) < 1e-12,
		'should give equal values their mean rank'
	)
	test.ok(Number.isNaN(spearman([1, 1, 1], [1, 2, 3])), 'should not give a number for values that are all equal')
	test.end()
})

const link = { chr: 'chr7', start: 100, stop: 200, gene: 'GENE1' }
/** an app whose dataset stores M-values, with the samples that each filter passes */
function getApp(samplesOf: (filter: any) => { x: number; y: number; sample?: string; sampleId?: string }[]) {
	const termdbConfig = { queries: { dnaMethylation: { unit: 'Average M-value' }, geneExpression: { unit: 'TPM' } } }
	return {
		vocabApi: {
			termdbConfig,
			getScatterData: async (opts: any) => ({ result: { Default: { samples: samplesOf(opts.filter) } } })
		}
	}
}
const noop = () => {}

tape('renderLinkScatter() plots the samples of each side on a fraction and a log scale', async test => {
	const holder = select(document.body).append('div')
	// each side is told by the term of its filter
	const app = getApp(filter =>
		filter.lst[0].tvs.term.id == 'a'
			? [
					{ x: 0, y: 3, sample: 'S1' },
					{ x: 2, y: 1, sample: 'S2' }
			  ]
			: [{ x: -2, y: 7, sample: 'S3' }]
	)
	const side = (tag: string, color: string) => ({
		name: tag.toUpperCase(),
		color,
		filter: { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: { term: { id: tag }, values: [] } }] }
	})
	const svg = await renderLinkScatter({
		holder,
		app,
		link,
		sides: [side('a', '#111111'), side('b', '#222222')],
		focus: true,
		onOpenChart: noop,
		onClose: noop
	})
	test.equal(
		holder.select('h3').text(),
		'GENE1 expression against the methylation of chr7:101-200',
		'should name the link'
	)
	test.equal(document.activeElement, holder.select('h3').node(), 'should move the focus to the heading when asked to')
	test.equal(
		holder.select('[role=status]').text(),
		'3 samples with both values. Rank correlation −1.00, without the adjustments of a scan.',
		'should give the number of samples and their rank correlation'
	)
	const circles = svg.selectAll('circle').nodes() as SVGCircleElement[]
	test.deepEqual(
		circles.map(c => c.getAttribute('fill')),
		['#111111', '#111111', '#222222'],
		'should draw each sample in the color of its side'
	)
	test.deepEqual(
		circles.map(c => c.querySelector('title')!.textContent),
		[
			'S1: methylation 0.50, expression 2.00, A',
			'S2: methylation 0.80, expression 1.00, A',
			'S3: methylation 0.20, expression 3.00, B'
		],
		'should plot the fraction of an M-value and the log2 of the expression plus 1'
	)
	test.ok(
		svg
			.selectAll('text')
			.nodes()
			.some((t: any) => t.textContent == 'GENE1 expression, log2(TPM + 1)'),
		'should say so on the axis'
	)
	test.deepEqual(
		holder
			.selectAll('button')
			.nodes()
			.map((b: any) => b.textContent),
		['Open as a sample scatter', 'Close'],
		'should offer the sample scatter and to close'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderLinkScatter() keeps a point at 0 off the axes', async test => {
	const holder = select(document.body).append('div')
	// an M-value of -30 is a fraction of about 0, and an expression of 0 is a log of 0
	const app = getApp(() => [
		{ x: -30, y: 0, sample: 'S1' },
		{ x: 2, y: 3, sample: 'S2' }
	])
	const svg = await renderLinkScatter({ holder, app, link, sides: [{ color: '#111111' }], onClose: noop })
	const dot = svg.select('circle').node() as SVGCircleElement
	const r = Number(dot.getAttribute('r'))
	// in the plot's group, the y axis is drawn at x = 0, and the x axis, its first group, at the bottom
	const xAxisTop = Number(/translate\(0,([\d.]+)\)/.exec(svg.select('g g').attr('transform'))![1])
	test.ok(Number(dot.getAttribute('cx')) - r > 0, 'should draw the point clear of the y axis')
	test.ok(Number(dot.getAttribute('cy')) + r < xAxisTop, 'and clear of the x axis')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderLinkScatter() draws a subset apart, by the ids of its samples', async test => {
	const holder = select(document.body).append('div')
	// S3 has no id, as for a request that may not see sample ids: it stays with the other samples
	const app = getApp(() => [
		// the scatter gives an id as a string
		{ x: 1, y: 3, sample: 'S1', sampleId: '11' },
		{ x: 2, y: 1, sample: 'S2', sampleId: '12' },
		{ x: 0, y: 2, sample: 'S3' }
	])
	const svg = await renderLinkScatter({
		holder,
		app,
		link,
		sides: [{ name: 'Other samples', color: '#888888' }],
		subset: { name: 'The subset', color: '#2166ac', sampleIds: [11, 99] },
		onClose: noop
	})
	const circles = svg.selectAll('circle').nodes() as SVGCircleElement[]
	test.deepEqual(
		circles.map(c => [c.querySelector('title')!.textContent!.split(':')[0], c.getAttribute('fill')]),
		[
			['S2', '#888888'],
			['S3', '#888888'],
			['S1', '#2166ac']
		],
		"should draw the subset's samples in its color, last, and the others as before"
	)
	test.equal(
		holder.text().includes('Other samples (2)') && holder.text().includes('The subset (1)'),
		true,
		'should count each in the legend'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderLinkScatter() draws a dashed line at an expression', async test => {
	const holder = select(document.body).append('div')
	// every sample is under the line, of 10 TPM: the axis reaches it
	const app = getApp(() => [
		{ x: 1, y: 1, sample: 'S1' },
		{ x: 2, y: 3, sample: 'S2' }
	])
	const draw = (expressionLine?: number) =>
		renderLinkScatter({ holder, app, link, sides: [{ color: '#111111' }], expressionLine, onClose: noop })
	const svg = await draw(10)
	const line = svg.select('[data-testid="sjpp-methylationLinks-expressionLine"]')
	test.equal(line.select('text').text(), '10 TPM', 'should label the line with its expression and unit')
	const y = Number(line.select('line').attr('y1'))
	const top = Math.min(
		...(svg.selectAll('circle').nodes() as SVGCircleElement[]).map(c => Number(c.getAttribute('cy')))
	)
	test.ok(y >= 0 && y < top, 'should draw it above the samples, within the plot, on the log2(TPM + 1) scale')
	test.equal(
		(await draw(0)).select('[data-testid="sjpp-methylationLinks-expressionLine"]').size(),
		0,
		'should draw none for 0'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderLinkScatter() says why there is nothing to plot', async test => {
	const holder = select(document.body).append('div')
	const sides = [{ color: '#111111' }]
	const none = await renderLinkScatter({ holder, app: getApp(() => []), link, sides, onOpenChart: noop, onClose: noop })
	test.equal(none, undefined, 'should return no plot when no sample has both values')
	test.equal(
		holder.select('[role=status]').text(),
		'No sample has both the methylation of the region and the expression of the gene.',
		'should say that no sample has both values'
	)
	const app: any = getApp(() => [])
	app.vocabApi.getScatterData = async () => ({ error: 'not allowed' })
	await renderLinkScatter({ holder, app, link, sides, onOpenChart: noop, onClose: noop })
	test.equal(
		holder.select('[role=status]').text(),
		'The values of this link could not be read: not allowed',
		'should show the error of a request that fails'
	)
	test.equal(holder.selectAll('h3').size(), 1, 'should replace what the holder had')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderLinkScatter() offers the sample scatter only when it can be opened', async test => {
	const holder = select(document.body).append('div')
	const sides = [{ color: '#111111' }]
	const buttons = () =>
		holder
			.selectAll('button')
			.nodes()
			.map((b: any) => b.textContent)
	await renderLinkScatter({ holder, app: getApp(() => []), link, sides, onOpenChart: noop, onClose: noop })
	test.deepEqual(buttons(), ['Open as a sample scatter', 'Close'], 'should offer it when given a way to open it')
	await renderLinkScatter({ holder, app: getApp(() => []), link, sides, onClose: noop })
	test.deepEqual(buttons(), ['Close'], 'should not offer it without one')
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderLinkScatter() does not log an expression whose unit is a log already', async test => {
	const holder = select(document.body).append('div')
	const app: any = getApp(() => [
		{ x: 0, y: 3, sample: 'S1' },
		{ x: 2, y: 1, sample: 'S2' }
	])
	app.vocabApi.termdbConfig.queries.geneExpression.unit = 'log2(TPM+1)'
	const svg = await renderLinkScatter({ holder, app, link, sides: [{ color: '#111111' }], onClose: noop })
	test.deepEqual(
		(svg.selectAll('circle').nodes() as SVGCircleElement[]).map(c => c.querySelector('title')!.textContent),
		['S1: methylation 0.50, expression 3.00', 'S2: methylation 0.80, expression 1.00'],
		'should plot the expression as it is'
	)
	test.ok(
		svg
			.selectAll('text')
			.nodes()
			.some((t: any) => t.textContent == 'GENE1 expression'),
		'and should not say log2 on the axis'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})
