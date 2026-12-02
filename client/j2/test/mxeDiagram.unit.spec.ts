import tape from 'tape'
import { select } from 'd3-selection'
import { getMxeLayout, mergeMxeEvents, renderMxeDiagram, setExonNumbers, gapWidth, junctionKey } from '../mxeDiagram'
import type { MxeEvent, ClickedJunction, GeneModel } from '../mxeDiagram'

/**
 * Tests
 *   - getMxeLayout: a junction on the reverse strand is drawn 5' to 3', with a flank that differs between paths
 *   - getMxeLayout: three paths with overlapping exons and a junction of two paths
 *   - getMxeLayout: the clicked junction with coordinates in another path
 *   - getMxeLayout: an event that is not of the expected shape
 *   - mergeMxeEvents: events of the same paths are merged, with the isoforms of all
 *   - getMxeLayout: two paths are in one row unless their boxes would be over each other
 *   - renderMxeDiagram: two paths in one row, the junctions of the other path below the exons
 *   - renderMxeDiagram: a row per path of three
 *   - setExonNumbers: an exon is numbered as in the first isoform of its path
 */

/* INTS11, of the AML dataset: the two paths end at the same 5' flank, and 4 bp apart at the 3' flank */
const ints11: MxeEvent = {
	type: 'mxe',
	gene: 'INTS11',
	paths: [
		{
			isoforms: ['NM_001256462'],
			elements: [
				{ type: 'junction' },
				{ type: 'exon', start: 1323176, stop: 1323287 },
				{ type: 'junction', start: 1323286, stop: 1324580, strand: '-' }
			],
			current: true
		},
		{
			isoforms: ['NM_001256463'],
			elements: [
				{ type: 'junction', start: 1315617, stop: 1320995, strand: '-' },
				{ type: 'exon', start: 1320995, stop: 1321093 },
				{ type: 'junction', start: 1321092, stop: 1324580, strand: '-' }
			]
		}
	]
}
const ints11Junction: ClickedJunction = { chr: 'chr1', start: 1315613, stop: 1323176, strand: '-', medianReadCount: 3 }

/* three paths between the same flanks: the exons of the first two overlap and share the junction to the right
flank, and a junction of the third is of unknown strand */
const threePaths: MxeEvent = {
	type: 'mxe',
	gene: 'G',
	paths: [
		{
			isoforms: ['A1'],
			elements: [
				{ type: 'junction' },
				{ type: 'exon', start: 1000, stop: 1100 },
				{ type: 'junction', start: 1099, stop: 5000, strand: '+' }
			],
			current: true
		},
		{
			isoforms: ['B1', 'B2', 'B3'],
			elements: [
				{ type: 'junction', start: 100, stop: 1003, strand: '+' },
				{ type: 'exon', start: 1003, stop: 1100 },
				{ type: 'junction', start: 1099, stop: 5000, strand: '+' }
			]
		},
		{
			isoforms: ['C1'],
			elements: [
				{ type: 'junction', start: 100, stop: 2000, strand: '?' },
				{ type: 'exon', start: 2000, stop: 2150 },
				{ type: 'junction', start: 2149, stop: 5000, strand: '+' }
			]
		}
	]
}
const threePathsJunction: ClickedJunction = { chr: 'chr3', start: 100, stop: 1000, strand: '+', medianReadCount: 12 }

tape('\n', test => {
	test.comment('-***- j2/mxeDiagram -***-')
	test.end()
})

tape('getMxeLayout: a junction on the reverse strand, and a flank that differs between paths', test => {
	const layout = getMxeLayout(ints11, ints11Junction)
	test.equal(layout.reversed, true, 'is drawn right to left of the genome')
	test.equal(layout.singleRow, true, 'two paths of exons apart, between the flanks, are in one row')
	test.deepEqual(
		layout.rows.map(r => [r.isCurrent, r.isoforms[0]]),
		[
			[true, 'NM_001256462'],
			[false, 'NM_001256463']
		],
		'a row per path, the current path first'
	)
	test.deepEqual(
		layout.others.map(junctionKey),
		['1323286.1324580.-', '1315617.1320995.-', '1321092.1324580.-'],
		'the other junctions are those of the paths less the clicked one'
	)
	const [current, other] = layout.rows
	test.deepEqual(
		current.junctions.map(j => [j.start, j.isClicked]),
		[
			[1323286, false],
			[1315613, true]
		],
		"the clicked junction, 3' of the exon, is on the right"
	)
	test.ok(current.exon.x2 <= other.exon.x1, "the exon nearer 5' is on the left")
	test.deepEqual(current.flanks[0], other.flanks[0], "the 5' flank is at the same x in both rows")
	test.equal(
		current.flanks[1].x1 - other.flanks[1].x1,
		gapWidth(4),
		"the 3' flank of the two rows is apart by the 4 bp between their ends"
	)
	for (const row of layout.rows) {
		test.deepEqual(
			[row.flanks[0].x2, row.junctions[0].x2, row.junctions[1].x1, row.junctions[1].x2],
			[row.junctions[0].x1, row.exon.x1, row.exon.x2, row.flanks[1].x1],
			`${row.isoforms[0]}: each junction is from a flank to the exon`
		)
	}
	test.equal(layout.width, current.flanks[1].x2, 'the width is to the end of the last flank')
	test.end()
})

tape('getMxeLayout: three paths with overlapping exons and a junction of two paths', test => {
	const layout = getMxeLayout(threePaths, threePathsJunction)
	test.equal(layout.reversed, false, 'a junction on the forward strand is drawn left to right')
	test.equal(layout.rows.length, 3, 'a row per path')
	test.equal(layout.singleRow, false, 'three paths are not in one row')
	test.deepEqual(
		layout.others.map(junctionKey),
		['1099.5000.+', '100.1003.+', '100.2000.?', '2149.5000.+'],
		'a junction of two paths is listed once, and one of unknown strand is listed as such'
	)
	const [a, b, c] = layout.rows
	test.deepEqual([a.flanks, a.flanks], [b.flanks, c.flanks], 'the flanks are at the same x in all rows')
	test.deepEqual(
		[b.exon.x1 - a.exon.x1, b.exon.x2],
		[gapWidth(3), a.exon.x2],
		'overlapping exons overlap in x, apart by the 3 bp between their starts'
	)
	test.ok(c.exon.x1 > a.exon.x2, 'an exon further along the gene is further right')
	test.end()
})

tape('getMxeLayout: the clicked junction with coordinates in another path', test => {
	// the junction out of the exon of the second path is the one into the exon of the current path
	const event: MxeEvent = {
		type: 'mxe',
		gene: 'G',
		paths: [
			{
				isoforms: ['A1'],
				elements: [
					{ type: 'junction' },
					{ type: 'exon', start: 2000, stop: 2100 },
					{ type: 'junction', start: 2099, stop: 3000, strand: '+' }
				]
			},
			{
				isoforms: ['B1'],
				elements: [
					{ type: 'junction', start: 100, stop: 1000, strand: '+' },
					{ type: 'exon', start: 1000, stop: 1100 },
					{ type: 'junction', start: 1099, stop: 2000, strand: '?' }
				]
			}
		]
	}
	const clicked = { chr: 'chr3', start: 1099, stop: 2000, strand: '+' }
	const layout = getMxeLayout(event, clicked)
	test.deepEqual(
		layout.rows.map(r => r.isCurrent),
		[true, false],
		'without a path flagged current, it is the one of the junction without coordinates'
	)
	test.equal(layout.singleRow, false, 'two paths are not in one row when the flank of one is the exon of the other')
	test.deepEqual(
		layout.rows[1].junctions.map(j => [j.start, j.strand, j.isClicked]),
		[
			[100, '+', false],
			[1099, '+', true]
		],
		'is the clicked junction there too'
	)
	test.deepEqual(layout.others.map(junctionKey), ['2099.3000.+', '100.1000.+'], 'and is not among the other junctions')

	// the same event, with that junction on the reverse strand: another junction, at the position of the clicked one
	const opposite = structuredClone(event)
	opposite.paths[1].elements[2].strand = '-'
	const oppositeLayout = getMxeLayout(opposite, clicked)
	test.deepEqual(
		oppositeLayout.rows[1].junctions.map(j => [j.start, j.strand, j.isClicked]),
		[
			[100, '+', false],
			[1099, '-', false]
		],
		'a junction at its position on the other strand is not the clicked junction, and keeps its strand'
	)
	test.deepEqual(
		oppositeLayout.others.map(junctionKey),
		['2099.3000.+', '100.1000.+', '1099.2000.-'],
		'and is among the other junctions, for its own read count'
	)
	test.end()
})

tape('getMxeLayout: an event that is not of the expected shape', test => {
	const j = threePathsJunction
	const [p0, p1] = threePaths.paths
	const invalid: [string, any, RegExp][] = [
		['without paths', { type: 'mxe', gene: 'G' }, /paths\[\]/],
		['of one path', { ...threePaths, paths: [p0] }, /paths\[\]/],
		[
			'of a path of 2 elements',
			{ ...threePaths, paths: [p0, { ...p1, elements: p1.elements.slice(1) }] },
			/3 elements/
		],
		[
			'of a path that begins with an exon',
			{ ...threePaths, paths: [p0, { ...p1, elements: [p1.elements[1], p1.elements[0], p1.elements[2]] }] },
			/junction, exon, junction/
		],
		[
			'of an exon that is not between its junctions',
			{
				...threePaths,
				paths: [p0, { ...p1, elements: [p1.elements[0], { type: 'exon', start: 50, stop: 90 }, p1.elements[2]] }]
			},
			/not between its junctions/
		]
	]
	for (const [name, event, message] of invalid)
		test.throws(() => getMxeLayout(event, j), message, `refuses an event ${name}`)
	test.end()
})

tape('mergeMxeEvents', test => {
	// the same paths as ints11, of other isoforms and with the other path listed first
	const sameJunctions: MxeEvent = {
		...ints11,
		paths: [
			{ ...ints11.paths[1], isoforms: ['NM_2', 'NM_001256463'] },
			{ ...ints11.paths[0], isoforms: ['NM_1'] }
		]
	}
	// the exon of its other path ends 2 bp further
	const otherExon: MxeEvent = structuredClone(ints11)
	otherExon.paths[1].elements[1].stop += 2
	// a junction of its other path is at the same position on the other strand
	const otherStrand: MxeEvent = structuredClone(ints11)
	otherStrand.paths[1].elements[0].strand = '+'
	const invalid: any = { type: 'mxe', gene: 'INTS11' }
	const merged = mergeMxeEvents([ints11, otherExon, sameJunctions, otherStrand, invalid])
	test.equal(
		merged.length,
		4,
		'merges the events of the same paths, and keeps apart one of another exon and one of a junction on another strand'
	)
	test.deepEqual(
		merged[0].paths.map(p => p.isoforms),
		[
			['NM_001256462', 'NM_1'],
			['NM_001256463', 'NM_2']
		],
		'a path of a merged event has the isoforms of all, each once'
	)
	test.deepEqual(ints11.paths[0].isoforms, ['NM_001256462'], 'does not change the events given')
	test.deepEqual(
		merged.slice(1),
		[otherExon, otherStrand, invalid],
		'keeps the other events as they are, one without paths too'
	)
	test.end()
})

tape('getMxeLayout: two paths are in one row unless their boxes would be over each other', test => {
	// the first two paths of threePaths: their exons overlap
	const overlap = { ...threePaths, paths: threePaths.paths.slice(0, 2) }
	test.equal(getMxeLayout(overlap, threePathsJunction).singleRow, false, 'not when the exons overlap')
	// the first and last: their exons are apart
	const apart = { ...threePaths, paths: [threePaths.paths[0], threePaths.paths[2]] }
	test.equal(getMxeLayout(apart, threePathsJunction).singleRow, true, 'when the exons are apart')
	test.end()
})

/* the exons of the isoforms of the events above, in the order of the transcript as from the genelookup route */
const geneModels: GeneModel[] = [
	{
		isoform: 'NM_001256462',
		strand: '-',
		exon: [
			[1324580, 1324660],
			[1323176, 1323287],
			[1315519, 1315614]
		]
	},
	{
		isoform: 'NM_001256463',
		strand: '-',
		exon: [
			[1324580, 1324660],
			[1320995, 1321093],
			[1315519, 1315618]
		]
	},
	// the exon of the path of A1 is its last: it has no exon after
	{
		isoform: 'A1',
		strand: '+',
		exon: [
			[0, 101],
			[1000, 1100]
		]
	},
	// has no exon of the path of B1
	{
		isoform: 'B1',
		strand: '+',
		exon: [
			[0, 101],
			[5000, 5100]
		]
	}
]

tape('renderMxeDiagram: two paths in one row', test => {
	const holder = select(document.body).append('div').style('margin', '20px')
	const layout = getMxeLayout(ints11, ints11Junction)
	const { svg, countTexts, exonBoxes } = renderMxeDiagram(layout, ints11Junction, holder)
	const counts = svg.selectAll('[data-testid="sjpp-junction-mxe-count"]').nodes() as SVGTextElement[]
	const exons = svg.selectAll('[data-testid="sjpp-junction-mxe-exon"]').nodes() as SVGRectElement[]
	test.equal(exons.length, 2, 'an exon per path')
	test.equal(exons[0].getAttribute('y'), exons[1].getAttribute('y'), 'the two exons are in one row')
	test.deepEqual(
		counts.map(t => t.textContent).sort(),
		['...', '...', '...', '3'],
		'the read count of the clicked junction, and a placeholder of each other junction'
	)
	test.deepEqual(
		[...countTexts.keys()].sort(),
		layout.others.map(junctionKey).sort(),
		'returns the placeholders by the key of their junction'
	)
	const exonY = Number(exons[0].getAttribute('y'))
	const y = (key: string) => Number(countTexts.get(key)![0].getAttribute('y'))
	test.ok(y('1323286.1324580.-') < exonY, 'the read count of a junction of the current path is above the exons')
	test.ok(
		y('1315617.1320995.-') > exonY && y('1321092.1324580.-') > exonY,
		'the read counts of the junctions of the other path are below'
	)
	test.deepEqual(
		svg
			.selectAll('[data-testid="sjpp-junction-mxe-label"]')
			.nodes()
			.map((t: any) => t.textContent),
		['NM_001256462', 'NM_001256463'],
		'labels each path by its isoform'
	)
	test.ok(Number(svg.attr('width')) > layout.width, 'the svg is wide enough for the labels')

	test.deepEqual(
		exonBoxes.map(b => [b.isoform, b.flank]),
		[
			['NM_001256463', 0],
			['NM_001256462', 1],
			['NM_001256462', -1],
			['NM_001256462', 0]
		],
		'the exon of each path is to be numbered, and the flanks once, as of the current path'
	)
	setExonNumbers(exonBoxes, geneModels)
	test.deepEqual(
		exonBoxes.map(b => b.text.textContent),
		['e2', 'e1', 'e3', 'e2'],
		"numbers the exons as in the isoform of their path: on the reverse strand, the flank on the right of the genome is 5'"
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('renderMxeDiagram: a row per path of three', test => {
	const holder = select(document.body).append('div').style('margin', '20px')
	const layout = getMxeLayout(threePaths, threePathsJunction)
	const { svg, countTexts, exonBoxes } = renderMxeDiagram(layout, threePathsJunction, holder)
	const exons = svg.selectAll('[data-testid="sjpp-junction-mxe-exon"]').nodes() as SVGRectElement[]
	test.equal(exons.length, 3, 'an exon per path')
	test.equal(new Set(exons.map(e => e.getBoundingClientRect().top)).size, 3, 'each exon is in a row of its own')
	test.deepEqual(
		[...countTexts.values()].map(texts => texts.length),
		[2, 1, 1, 1],
		'a junction of two paths has a placeholder in each of their rows'
	)
	const label = svg.selectAll('[data-testid="sjpp-junction-mxe-label"]').nodes()[1] as SVGTextElement
	test.deepEqual(
		[label.firstChild?.textContent, label.querySelector('title')?.textContent],
		['B1 +2 more', 'B1, B2, B3'],
		'a row of several isoforms names the first, and lists all in its title'
	)

	test.equal(exonBoxes.length, 9, 'the exon and the two flanks of each row are to be numbered')
	setExonNumbers(exonBoxes, geneModels)
	const numbers = (isoform: string) =>
		exonBoxes.filter(b => b.isoform == isoform).map(b => [b.flank, b.text.textContent])
	test.deepEqual(
		numbers('A1'),
		[
			[-1, 'e1'],
			[1, ''],
			[0, 'e2']
		],
		'on the forward strand the flank on the left is the exon before; a flank past the last exon has no number'
	)
	test.deepEqual(
		[...numbers('B1'), ...numbers('C1')].map(n => n[1]),
		['', '', '', '', '', ''],
		'no number when the exon is not of the isoform, or the isoform is not among the gene models'
	)
	if ((test as any)._ok) holder.remove()
	test.end()
})
