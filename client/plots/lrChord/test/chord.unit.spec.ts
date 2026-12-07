import tape from 'tape'
import * as d3s from 'd3-selection'
import type { LRGroup, SingleCellLRSampleData } from '#types'
import {
	getGroupColors,
	getChordGroups,
	getChordPairs,
	getFilterOptions,
	getChordMatrix,
	getGroupTotals,
	formatValue,
	drawChord,
	LINEAGE_COLORS
} from '../chord.ts'

/**
 Tests:
	- getGroupColors(): a color follows its group
	- getChordGroups(): lineage level
	- getChordGroups(): subtype level
	- getChordPairs(): pairs among the groups, and the filters
	- getFilterOptions()
	- getChordMatrix() and getGroupTotals()
	- formatValue()
	- drawChord(): arcs, ribbons and labels
	- drawChord(): a cover without labels, and a group without an interaction
 */

/** the groups of a dataset: T has the subtypes CD4 and CD8, NK has the subtype NK_dim, B and M have none */
const dsGroups: LRGroup[] = [
	{ name: 'T', label: 'T cells' },
	{ name: 'B', label: 'B cells', color: '#111111' },
	{ name: 'NK' },
	{ name: 'M' },
	{ name: 'CD4', parent: 'T' },
	{ name: 'CD8', parent: 'T' },
	{ name: 'NK_dim', parent: 'NK' }
]

/** a sample without M, and with NK but none of its subtypes */
const data: SingleCellLRSampleData = {
	groups: [
		{ name: 'B', cells: 50 },
		{ name: 'T', cells: 40 },
		{ name: 'CD4', parent: 'T', cells: 25 },
		{ name: 'CD8', parent: 'T', cells: 15 },
		{ name: 'NK', cells: 12 }
	],
	rows: [
		{ source: 'B', target: 'T', interaction: 'MIF_CD74', prob: 0.02, pval: 0 },
		{ source: 'B', target: 'T', interaction: 'CD99_CD99', prob: 0.01, pval: 0.01 },
		{ source: 'T', target: 'B', interaction: 'CD99_CD99', prob: 0.004, pval: 0 },
		{ source: 'B', target: 'B', interaction: 'MIF_CD74', prob: 0.05, pval: 0 },
		{ source: 'NK', target: 'B', interaction: 'TGFB1_R', prob: 0.001, pval: 0.02 },
		{ source: 'CD4', target: 'B', interaction: 'CD99_CD99', prob: 0.003, pval: 0 },
		{ source: 'B', target: 'CD8', interaction: 'MIF_CD74', prob: 0.03, pval: 0 },
		{ source: 'CD4', target: 'CD8', interaction: 'TGFB1_R', prob: 0.002, pval: 0.03 }
	],
	interactions: {
		MIF_CD74: {
			name: 'MIF - CD74',
			ligandGenes: ['MIF'],
			receptorGenes: ['CD74'],
			pathway: 'MIF',
			annotation: 'Secreted Signaling'
		},
		CD99_CD99: {
			name: 'CD99 - CD99',
			ligandGenes: ['CD99'],
			receptorGenes: ['CD99'],
			pathway: 'CD99',
			annotation: 'Cell-Cell Contact'
		},
		TGFB1_R: {
			name: 'TGFB1 - R',
			ligandGenes: ['TGFB1'],
			receptorGenes: ['TGFBR1'],
			pathway: 'TGFb',
			annotation: 'Secreted Signaling'
		}
	}
}

const pairKeys = (pairs: any[]) => pairs.map(p => `${p.source}>${p.target}:${p.count}`).sort()

/** an svg in the page, so that its drawing is displayed and can be measured */
function getHolder() {
	const holder = d3s.select('body').append('div').style('margin', '10px')
	return { holder, svg: holder.append('svg') }
}

tape('\n', function (test) {
	test.comment('-***- plots/lrChord/chord -***-')
	test.end()
})

tape('getGroupColors(): a color follows its group', function (test) {
	const colors = getGroupColors(dsGroups)
	test.equal(colors.get('B'), '#111111', 'Should use the color of the dataset.')
	test.deepEqual(
		['T', 'NK', 'M'].map(g => colors.get(g)),
		[LINEAGE_COLORS[0], LINEAGE_COLORS[2], LINEAGE_COLORS[3]],
		'Should color a lineage-level group by its position among the lineage-level groups of the dataset.'
	)
	test.equal(
		colors.get('NK_dim'),
		LINEAGE_COLORS[2],
		'Should give the only subtype of a lineage the color of the lineage.'
	)
	test.notEqual(colors.get('CD4'), colors.get('CD8'), 'Should give the subtypes of a lineage different colors.')
	test.notEqual(
		colors.get('CD4'),
		colors.get('T'),
		'Should not give a subtype the color of its lineage when it has several.'
	)
	test.deepEqual(
		[...getGroupColors(dsGroups.filter(g => g.name != 'M'))],
		[...colors].filter(([g]) => g != 'M'),
		'Should not change the colors of the groups that come before a group that is taken out.'
	)
	const many = getGroupColors(Array.from({ length: 10 }, (_, i) => ({ name: 'G' + i })))
	test.equal(
		new Set([...many.values()].slice(0, 8)).size,
		8,
		'Should give the first eight lineage-level groups distinct colors.'
	)
	test.equal(
		many.get('G8'),
		many.get('G9'),
		'Should give the groups past the eighth one neutral color, not a made-up hue.'
	)
	test.end()
})

tape('getChordGroups(): lineage level', function (test) {
	const { groups, leftOut } = getChordGroups(data.groups, dsGroups, 'lineage')
	test.deepEqual(
		groups.map(g => g.name),
		['T', 'B', 'NK'],
		'Should give the lineage-level groups of the sample, in the order of the dataset.'
	)
	test.deepEqual(leftOut, [], 'Should leave out no lineage.')
	test.deepEqual(
		groups[0],
		{ name: 'T', label: 'T cells', color: LINEAGE_COLORS[0], cells: 40 },
		'Should give the label, the color and the cells of a group.'
	)
	test.equal(groups[2].label, 'NK', 'Should label a group without a label by its name.')
	test.end()
})

tape('getChordGroups(): subtype level', function (test) {
	const { groups, leftOut } = getChordGroups(data.groups, dsGroups, 'subtype')
	test.deepEqual(
		groups.map(g => g.name),
		['CD4', 'CD8', 'B'],
		'Should give the subtypes in place of their lineage, and the lineages without subtypes.'
	)
	test.equal(groups[0].parent, 'T', 'Should give the lineage of a subtype.')
	test.deepEqual(leftOut, ['NK'], 'Should leave out a lineage that has subtypes in the dataset but none in the sample.')

	const extra = getChordGroups([...data.groups, { name: 'New', cells: 11 }], dsGroups, 'subtype')
	test.equal(
		extra.groups[extra.groups.length - 1].name,
		'New',
		'Should draw a group that the dataset does not list, last.'
	)
	test.end()
})

tape('getChordPairs(): pairs among the groups, and the filters', function (test) {
	const lineage = getChordGroups(data.groups, dsGroups, 'lineage').groups
	const pairs = getChordPairs(data, lineage)
	test.deepEqual(
		pairKeys(pairs),
		['B>B:1', 'B>T:2', 'NK>B:1', 'T>B:1'],
		'Should count the interactions of each pair of lineage-level groups, in each direction, without the subtypes.'
	)
	const bt = pairs.find(p => p.source == 'B' && p.target == 'T')!
	test.ok(Math.abs(bt.weight - 0.03) < 1e-12, 'Should sum the probabilities of a pair.')
	test.equal(bt.rows.length, 2, 'Should keep the entries of a pair.')

	const subtype = getChordGroups(data.groups, dsGroups, 'subtype').groups
	test.deepEqual(
		pairKeys(getChordPairs(data, subtype)),
		['B>B:1', 'B>CD8:1', 'CD4>B:1', 'CD4>CD8:1'],
		'Should give the pairs among the subtypes and the lineages without subtypes; not those of a lineage that has subtypes.'
	)
	test.deepEqual(
		pairKeys(getChordPairs(data, lineage, { pathway: 'CD99' })),
		['B>T:1', 'T>B:1'],
		'Should keep the interactions of a pathway only.'
	)
	test.deepEqual(
		pairKeys(getChordPairs(data, lineage, { annotation: 'Secreted Signaling' })),
		['B>B:1', 'B>T:1', 'NK>B:1'],
		'Should keep the interactions of a kind of signaling only.'
	)
	test.deepEqual(
		getChordPairs(data, lineage, { pathway: 'CD99', annotation: 'Secreted Signaling' }),
		[],
		'Should give no pair when no interaction passes both filters.'
	)
	test.end()
})

tape('getFilterOptions()', function (test) {
	const lineage = getChordGroups(data.groups, dsGroups, 'lineage').groups
	test.deepEqual(
		getFilterOptions(data, lineage),
		{ pathways: ['CD99', 'MIF', 'TGFb'], annotations: ['Cell-Cell Contact', 'Secreted Signaling'] },
		'Should give the sorted pathways and kinds of signaling of the entries among the groups.'
	)
	test.deepEqual(
		getFilterOptions(
			data,
			lineage.filter(g => g.name != 'NK')
		).pathways,
		['CD99', 'MIF'],
		'Should not give a pathway that only has entries with a group that is not drawn.'
	)
	test.end()
})

tape('getChordMatrix() and getGroupTotals()', function (test) {
	const groups = getChordGroups(data.groups, dsGroups, 'lineage').groups // T, B, NK
	const pairs = getChordPairs(data, groups)
	test.deepEqual(
		getChordMatrix(groups, pairs, 'count'),
		[
			[0, 1, 0],
			[2, 1, 0],
			[0, 1, 0]
		],
		'Should give the number of interactions from the row group to the column group.'
	)
	const weight = getChordMatrix(groups, pairs, 'weight')
	test.ok(Math.abs(weight[1][0] - 0.03) < 1e-12 && weight[0][0] == 0, 'Should give the summed probability instead.')
	const b = getGroupTotals('B', pairs)
	test.deepEqual(
		[b.sentCount, b.receivedCount],
		[3, 3],
		'Should count what a group sends and receives, a self-pair in both.'
	)
	test.ok(Math.abs(b.sentWeight - 0.08) < 1e-12, 'Should sum the probabilities of what a group sends.')
	test.end()
})

tape('formatValue()', function (test) {
	test.deepEqual(
		[0, 0.5, 0.1, 0.0234567, 1.19, 12.3456, 0.001, 0.000123456, 10, 100, 1234.5].map(formatValue),
		['0', '0.5', '0.1', '0.0235', '1.19', '12.3', '0.001', '1.2e-4', '10', '100', '1230'],
		'Should give three significant digits without trailing zeros, and a small value in scientific notation.'
	)
	test.ok(Number.isFinite(Number(formatValue(0.000123456))), 'Should give a string that sorts as a number in a table.')
	test.end()
})

tape('drawChord(): arcs, ribbons and labels', function (test) {
	const { holder, svg } = getHolder()
	const groups = getChordGroups(data.groups, dsGroups, 'lineage').groups
	const pairs = getChordPairs(data, groups)
	const chord = drawChord(svg, { groups, pairs, measure: 'count', radius: 100, labels: true })

	test.equal(chord.arcs.size(), 3, 'Should draw an arc for each group with an interaction.')
	test.equal(chord.ribbons.size(), 4, 'Should draw a ribbon for each pair, including a pair of a group with itself.')
	test.deepEqual(
		svg
			.selectAll('[data-testid="sjpp-lrchord-arcs"] text')
			.nodes()
			.map((n: any) => n.textContent),
		['T cells', 'B cells', 'NK'],
		'Should label the arcs by the group labels.'
	)
	const ribbonOf = (source: string, target: string) =>
		chord.ribbons.filter((d: any) => d.pair.source == source && d.pair.target == target)
	test.equal(ribbonOf('B', 'T').attr('fill'), '#111111', 'Should color a ribbon by its sender.')
	test.equal(
		ribbonOf('T', 'B').attr('fill'),
		LINEAGE_COLORS[0],
		'Should color the ribbon of the other direction by its own sender.'
	)
	test.ok(ribbonOf('B', 'T').attr('d'), 'Should give a ribbon a shape.')

	// B sends and receives 6 of the 10 interaction ends, T 3 and NK 1
	const angle = (name: string) => {
		const d: any = chord.arcs.filter((a: any) => a.group.name == name).datum()
		return d.arc.endAngle - d.arc.startAngle
	}
	test.ok(
		angle('B') > angle('T') && angle('T') > angle('NK'),
		'Should size an arc by what the group sends and receives.'
	)
	test.ok(Math.abs(angle('B') / angle('NK') - 6) < 0.01, 'Should size the arcs in proportion to the measure.')

	const box = svg.node()!.getBoundingClientRect()
	test.ok(box.width > 200 && box.height > 200, 'Should size the svg to hold the arcs and their labels.')
	test.ok(box.width < 2 * (100 + 220), 'Should crop the svg to what is drawn, not to the widest possible label.')
	test.equal(chord.width, Number(svg.attr('width')), 'Should report the width of the drawing.')
	test.deepEqual(chord.withoutArc, [], 'Should report no group without an arc.')

	drawChord(svg, { groups, pairs, measure: 'weight', radius: 100, labels: true })
	test.equal(
		svg.selectAll('[data-testid="sjpp-lrchord-ribbons"] path').size(),
		4,
		'Should replace the drawing when drawn again.'
	)

	if ((test as any)._ok) holder.remove()
	test.end()
})

tape('drawChord(): a cover without labels, and a group without an interaction', function (test) {
	const { holder, svg } = getHolder()
	const groups = getChordGroups(data.groups, dsGroups, 'lineage').groups
	const pairs = getChordPairs(data, groups, { pathway: 'CD99' }) // NK has no CD99 interaction
	const chord = drawChord(svg, { groups, pairs, measure: 'count', radius: 60 })

	test.equal(svg.selectAll('text').size(), 0, 'Should not label the arcs.')
	test.equal(Number(svg.attr('width')), 124, 'Should size the svg to the arcs with a small margin.')
	test.equal(chord.arcs.size(), 2, 'Should not draw an arc for a group without an interaction.')
	test.deepEqual(chord.withoutArc, ['NK'], 'Should report the group without an arc.')

	const empty = drawChord(svg, { groups, pairs: [], measure: 'count', radius: 60 })
	test.equal(empty.arcs.size() + empty.ribbons.size(), 0, 'Should draw nothing without pairs.')
	test.deepEqual(empty.withoutArc, ['T cells', 'B cells', 'NK'], 'Should report every group then.')

	if ((test as any)._ok) holder.remove()
	test.end()
})
