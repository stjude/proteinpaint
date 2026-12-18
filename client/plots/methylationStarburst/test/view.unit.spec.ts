import tape from 'tape'
import { Menu } from '#dom'
import * as d3s from 'd3-selection'
import { drawStarburst, spearman, quadrants, type StarburstData } from '../view'

/*
Tests:
	- spearman: monotone, reversed, ties
	- quadrants: counts past both cutoffs, the same-direction odds ratio, the empty-cell correction
	- draws a promoter and a body panel with stats, corner counts, the dots image and the fold-change axis label
	- highlighted genes are named where they have a value
	- a click passes the nearest gene
	- the axes cover every point, however extreme
	- long group names: axis titles fit their axis on at most two lines, each panel its own svg
	- side by side in a min-content slot, as beside a scan's volcano
*/

tape('\n', test => {
	test.comment('-***- plots/methylationStarburst/view -***-')
	test.end()
})

tape('spearman', test => {
	test.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1, 'should be 1 for a monotone increase')
	test.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1, 'should be -1 for a monotone decrease')
	// ranks x 1,2.5,2.5,4 and y 1,2,3,4: r = 4.5 / sqrt(4.5 * 5)
	test.ok(Math.abs(spearman([1, 2, 2, 3], [1, 2, 3, 4])! - 4.5 / Math.sqrt(22.5)) < 1e-12, 'should average tied ranks')
	test.equal(spearman([1, 2], [1, 2]), null, 'should be null under 3 values')
	test.end()
})

tape('quadrants', test => {
	const c = { minDeltaBeta: 0.1, maxQ: 0.05 }
	// hyper-up x2, hypo-down x2, hyper-down x1, hypo-up x1, then one under each cutoff
	const db = [0.2, 0.3, -0.2, -0.3, 0.2, -0.2, 0.05, 0.2]
	const fc = [1, 2, -1, -2, -1, 1, 1, 1]
	const q = [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.5]
	const r = quadrants(db, fc, q, c)
	test.deepEqual(r.n, { hyperUp: 2, hyperDown: 1, hypoUp: 1, hypoDown: 2 }, 'should count only genes past both cutoffs')
	test.ok(Math.abs(r.or! - 4) < 1e-9, 'should give (hyper-up x hypo-down) / (hyper-down x hypo-up)')
	test.ok(r.lo! < 4 && r.hi! > 4, 'should put the odds ratio inside its interval')
	const z = quadrants([0.2, -0.2], [1, -1], [0.01, 0.01], c)
	test.ok(Math.abs(z.or! - (1.5 * 1.5) / (0.5 * 0.5)) < 1e-9, 'should add 0.5 to every cell when one is empty')
	test.equal(quadrants([0.01], [1], [0.01], c).or, undefined, 'should give no odds ratio with no gene past the cutoffs')
	test.end()
})

function getData(): StarburstData {
	return {
		genes: ['A', 'B', 'C', 'D'],
		isoforms: ['ENST1', 'ENST2', 'ENST3', 'ENST4'],
		log2fc: [0, 2, -2, 1],
		q: [0.5, 0.001, 0.001, 0.001],
		promoter: [0, 0.3, -0.3, null],
		body: [0, -0.2, 0.2, 0.1],
		sampleSize1: 10,
		sampleSize2: 12
	}
}

tape('draws two panels', test => {
	const holder = d3s.select('body').append('div')
	drawStarburst(holder, getData(), { minDeltaBeta: 0.05, maxQ: 0.05 }, ['ref', 'case'], new Menu(), () => []).destroy()
	for (const region of ['promoter', 'body']) {
		const g = holder.select(`[data-testid=sjpp-methylationStarburst-${region}]`)
		test.equal(g.size(), 1, `should draw the ${region} panel`)
		test.ok(
			String(g.select('.sjpp-methylationStarburst-dots').attr('href')).startsWith('data:image/png'),
			`should draw the ${region} dots as an image`
		)
		test.equal(g.selectAll('.sjpp-methylationStarburst-count').size(), 4, `should label the 4 ${region} quadrants`)
		const ylabels = g
			.selectAll('text')
			.nodes()
			.map((n: any) => n.textContent)
			.filter((t: string) => t.startsWith('log2'))
		test.deepEqual(
			ylabels,
			['log2(fold-change, case / ref)'],
			`should label the fold-change axis of the ${region} panel`
		)
	}
	const stats = holder
		.selectAll('[data-testid=sjpp-methylationStarburst-stats]')
		.nodes()
		.map((n: any) => n.textContent)
	test.ok(stats[0].startsWith('3 transcripts'), 'should count the transcripts with a promoter value')
	test.ok(stats[1].startsWith('4 transcripts'), 'should count the transcripts with a body value')
	const counts = (region: string) =>
		holder
			.selectAll(`[data-testid=sjpp-methylationStarburst-${region}] .sjpp-methylationStarburst-count text`)
			.nodes()
			.map((n: any) => n.textContent)
	// promoter: B hyper-up, C hypo-down; body: B hypo-up, C hyper-down, D hyper-up
	test.deepEqual(counts('promoter'), ['hypo, up 0', 'hyper, up 1', 'hypo, down 1', 'hyper, down 0'], 'promoter counts')
	test.deepEqual(counts('body'), ['hypo, up 1', 'hyper, up 1', 'hypo, down 0', 'hyper, down 1'], 'body counts')
	holder.remove()
	test.end()
})

tape('highlighted genes', test => {
	const holder = d3s.select('body').append('div')
	drawStarburst(holder, getData(), { minDeltaBeta: 0.05, maxQ: 0.05 }, ['ref', 'case'], new Menu(), () => [], [
		'D',
		'Z'
	]).destroy()
	const named = (region: string) =>
		holder
			.selectAll(`[data-testid=sjpp-methylationStarburst-${region}] .sjpp-methylationStarburst-highlight text`)
			.nodes()
			.map((n: any) => n.textContent)
	test.deepEqual(named('body'), ['D'], 'should name a highlighted gene where it has a value')
	test.deepEqual(named('promoter'), [], 'should skip a gene with no value in the region, and an unknown gene')
	holder.remove()
	test.end()
})

tape('click opens the actions of the nearest point, in a menu that stays', test => {
	const holder = d3s.select('body').append('div')
	let clicked = ''
	const tip = new Menu()
	const data = getData()
	// the view asks for the actions of the point's index; its gene is data.genes[i]
	const drawn = drawStarburst(holder, data, { minDeltaBeta: 0.05, maxQ: 0.05 }, ['ref', 'case'], tip, i => {
		clicked = data.genes[i]
		return [{ label: `Open ${data.genes[i]}`, onClick: () => {} }]
	})
	// gene A sits at (0, 0), the center of a symmetric panel
	const hit = holder.select(
		'[data-testid=sjpp-methylationStarburst-promoter] [data-testid=sjpp-methylationStarburst-hit]'
	)
	const node = hit.node() as SVGRectElement
	const r = node.getBoundingClientRect()
	node.dispatchEvent(
		new MouseEvent('click', { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true })
	)
	test.equal(clicked, 'A', 'should ask for the actions of the point under the pointer')
	const shown = [...document.querySelectorAll('.sja_menuoption')].filter(e => (e as HTMLElement).offsetParent)
	test.ok(
		shown.some(e => e.textContent == 'Open A'),
		'should show the actions in the click menu'
	)
	// moving over the plot again does not take the menu away
	node.dispatchEvent(new MouseEvent('mousemove', { clientX: r.x + 5, clientY: r.y + 5, bubbles: true }))
	test.ok(
		[...document.querySelectorAll('.sja_menuoption')].some(
			e => (e as HTMLElement).offsetParent && e.textContent == 'Open A'
		),
		'should keep the menu open while the pointer moves'
	)
	drawn.destroy()
	holder.remove()
	tip.destroy()
	test.end()
})

tape('the axes cover every point, however extreme', test => {
	const holder = d3s.select('body').append('div')
	// one transcript far beyond the rest on both axes
	const data: StarburstData = { ...getData(), log2fc: [0, 2, -2, 100], body: [0, -0.2, 0.2, 0.9] }
	const drawn = drawStarburst(holder, data, { minDeltaBeta: 0.05, maxQ: 0.05 }, ['ref', 'case'], new Menu(), () => [])
	const ticks = (axis: number): Element[] =>
		Array.from(
			(
				holder
					.select('[data-testid=sjpp-methylationStarburst-body]')
					.selectAll(':scope > g')
					.filter(function () {
						return !!(this as Element).querySelector('.tick')
					})
					.nodes()[axis] as Element
			).querySelectorAll('.tick text')
		)
	const last = (nodes: Element[]) => Number(nodes[nodes.length - 1].textContent!.replace('−', '-'))
	test.ok(last(ticks(0)) >= 0.9, `should reach the largest Δβ on x (last tick ${last(ticks(0))})`)
	test.ok(last(ticks(1)) >= 100, `should reach the largest fold change on y (last tick ${last(ticks(1))})`)
	drawn.destroy()
	holder.remove()
	test.end()
})

tape('long group names: axis titles fit their axis, each panel its own svg', test => {
	const holder = d3s.select('body').append('div')
	const long = (k: string) => `${k} loss, not CGS High Risk, with a much longer description of the group`
	const drawn = drawStarburst(
		holder,
		getData(),
		{ minDeltaBeta: 0.05, maxQ: 0.05 },
		[long('no 2q'), long('2q')],
		new Menu(),
		() => []
	)
	test.deepEqual(
		drawn.panels.map(p => p.region),
		['promoter', 'body'],
		'should give each region its own panel to download'
	)
	test.equal(holder.selectAll('svg').size(), 2, 'should draw each panel in its own svg')
	for (const { region, svg } of drawn.panels) {
		test.equal(svg.selectAll(`[data-testid=sjpp-methylationStarburst-${region}]`).size(), 1, `${region} svg`)
		// the titles: the texts with a full-wording tooltip; x is the first, y the second
		const titles = svg.selectAll('text').filter(function (this: Element) {
			return !!this.querySelector(':scope > title')
		})
		test.equal(titles.size(), 2, `should shorten both ${region} titles and keep their wording as a tooltip`)
		const [x, y] = titles.nodes() as SVGTextElement[]
		for (const [t, axis, width] of [
			[x, 'x', 300],
			[y, 'y', 300]
		] as const) {
			const lines = [...t.querySelectorAll(':scope > tspan[x]')] as SVGTSpanElement[]
			test.ok(lines.length >= 1 && lines.length <= 2, `${region} ${axis} title on at most two lines`)
			for (const l of lines) {
				// a y title's first line has its subscript in sibling tspans: measure from the line to the next line
				const w = l.getComputedTextLength() + (axis == 'y' && l == lines[0] ? subscriptWidth(l, lines[1]) : 0)
				test.ok(w <= width + 1, `${region} ${axis} title line fits the axis (${Math.round(w)} <= ${width})`)
			}
			test.ok(lines[lines.length - 1].textContent!.endsWith('…'), `${region} ${axis} title ends in an ellipsis`)
		}
		test.ok(
			y.querySelector('title')!.textContent!.startsWith(`log2(fold-change, ${long('2q')}`),
			`${region} y tooltip has the full wording`
		)
		test.ok(
			svg.select('[data-testid=sjpp-methylationStarburst-' + region + ']').size() &&
				Number(svg.attr('height')) > 0 &&
				Number(svg.attr('width')) == 430,
			`${region} svg sized for one panel`
		)
	}
	drawn.destroy()
	if (test['_ok']) holder.remove()
	test.end()
})

tape('side by side in a min-content slot, as beside a volcano', test => {
	// the starburst's slot in the volcano's row: as wide as its content
	const holder = d3s.select('body').append('div').style('inline-size', 'min-content')
	const drawn = drawStarburst(
		holder,
		getData(),
		{ minDeltaBeta: 0.05, maxQ: 0.05 },
		['ref', 'case'],
		new Menu(),
		() => []
	)
	const [a, b] = drawn.panels.map(p => p.svg.node().getBoundingClientRect())
	test.equal(a.top, b.top, 'should put both panels on one row')
	test.ok(b.left >= a.right, 'should put the body panel right of the promoter panel')
	drawn.destroy()
	if ((test as any)._ok) holder.remove()
	test.end()
})

/** the width of the tspans after `line` up to `next`: the subscript and the rest of a y title's first line */
function subscriptWidth(line: SVGTSpanElement, next?: SVGTSpanElement) {
	let w = 0
	for (let n = line.nextElementSibling; n && n != next; n = n.nextElementSibling)
		if (n instanceof SVGTSpanElement) w += n.getComputedTextLength()
	return w
}
