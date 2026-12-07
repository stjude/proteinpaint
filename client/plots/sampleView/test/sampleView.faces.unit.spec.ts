import tape from 'tape'
import { select } from 'd3-selection'
import {
	renderSwimmerFace,
	renderSsgqFace,
	renderScatterFace,
	zoomRange,
	renderTrackFace,
	renderLRFace
} from '../sampleView.faces.ts'

/**
 Tests:
	- swimmer face is the full swimmer cropped to its lanes
	- ssgq face is only the server image
	- scatter face draws the dots in the plot colors
	- scatter face zooms into the highlighted samples and rings them
	- zoomRange spans the highlighted dots, at least a part of the plot, inside the plot
	- track face lists as many track names as fit the face, and a more line
	- track face lists all the names of a few tracks, without a more line
	- cell-cell communication face is the chord of the lineage-level groups and their counts
	- cell-cell communication face of a sample without a significant interaction
 */

const swimmer = {
	timeReferences: [{ key: 'Birth', timeLabel: 'Days after birth', isDefault: true }],
	categories: { Induction: { label: 'Induction', color: '#a1d99b' } },
	events: {
		Dx: { label: 'Diagnosis', color: '#6baed6', shape: 'filledDiamond' },
		CSF: { label: 'CSF sample', color: '#dd8452', shape: 'filledCircle' }
	}
}

const data = {
	timeReference: 'Birth',
	lanes: [
		{
			sample: 'P1_patient',
			sampleId: 1,
			ranges: [{ category: 'Induction', start: 100, end: 300 }],
			points: [
				{ event: 'Dx', time: 50 },
				{ event: 'CSF', time: 120, sample: 'P1_N1', sampleId: 2 },
				{ event: 'CSF', time: 250, sample: 'P1_N2', sampleId: 3 }
			]
		}
	]
}

function getFace() {
	return select(document.body).append('div')
}

/** the height of a face, as in sampleView.faces.ts */
const FACE_H = 172

function getTracks(n: number) {
	return Array.from({ length: n }, (_, i) => ({ name: `track ${i + 1} with a long name that is cut on the face` }))
}

tape('\n', function (test) {
	test.comment('-***- plots/sampleView.faces -***-')
	test.end()
})

tape('swimmer face is the full swimmer cropped to its lanes', async function (test) {
	const face = getFace()
	const destroy: (() => void)[] = []
	const ctx: any = { termdbConfig: { queries: { swimmer } }, app: {}, onDestroy: fn => destroy.push(fn) }
	await renderSwimmerFace(face, data as any, ctx, 'P1_N2')
	const svg = face.select('svg')
	const legend = svg.select('[data-testid="sjpp-swimmer-legend-item"]').node() as Element
	const [x, , w] = svg.attr('viewBox').split(' ').map(Number)
	test.ok(
		legend.getBoundingClientRect().left >= (svg.node() as Element).getBoundingClientRect().right,
		'Should crop the legend out of the face.'
	)
	test.ok(w > 0 && x >= 0, 'Should crop the svg to the lanes.')
	test.equal(svg.style('pointer-events'), 'none', 'Should not handle the mouse on the face.')
	test.equal(face.selectAll('[data-testid="sjpp-swimmer-highlight"]').size(), 1, 'Should outline the chosen event.')
	for (const fn of destroy) fn()
	face.remove()
	test.end()
})

tape('ssgq face is only the server image', function (test) {
	const face = getFace()
	renderSsgqFace(face, {
		src: 'data:,',
		canvasWidth: 1000,
		canvasHeight: 300,
		xoff: 50,
		chrLst: [{ chr: 'chr1', xStart: 0, xStop: 900 }]
	})
	test.equal(face.selectAll('img').size(), 1, 'Should show the image.')
	test.equal(face.text(), '', 'Should show no labels or key.')
	face.remove()
	test.end()
})

tape('scatter face draws the dots in the plot colors', function (test) {
	const face = getFace()
	renderScatterFace(face, {
		Default: {
			colorLegend: [['A', { color: 'red' }]],
			samples: [
				{ sample: 's1', x: 0, y: 0, category: 'A' },
				{ sample: 's2', x: 1, y: 1, category: 'B' }
			]
		}
	})
	const dots = face.selectAll('circle').nodes() as Element[]
	test.equal(dots.length, 2, 'Should draw every dot.')
	test.equal(dots[0].getAttribute('fill'), 'red', 'Should color a dot by its category.')
	face.remove()
	test.end()
})

tape('scatter face zooms into the highlighted samples and rings them', function (test) {
	const face = getFace()
	const samples = [{ sample: 'far', x: 100, y: 100, category: 'A' }]
	for (let i = 0; i <= 10; i++) samples.push({ sample: 'n' + i, x: i, y: i, category: 'A' })
	renderScatterFace(face, { Default: { colorLegend: [['A', { color: 'red' }]], samples } }, ['n4', 'n5'], 'n5')
	const rings = face.selectAll('[data-testid="sjpp-sampleview-scatter-highlight"]').nodes() as Element[]
	test.equal(rings.length, 2, 'Should ring each highlighted sample.')
	test.equal(rings[1].getAttribute('stroke-width'), '2', 'Should draw the emphasized ring last and thicker.')
	const dots = face.select('g').selectAll('circle').nodes() as Element[]
	test.ok(dots.length < samples.length, 'Should leave out the dots far from the highlighted samples.')
	const cx = rings.map(r => Number(r.getAttribute('cx')))
	// one unit is about 2px over the full range of 100, and about 20px over the zoomed range of 10
	test.ok(cx[1] - cx[0] > 10, 'Should spread the highlighted samples apart by zooming in.')
	face.remove()
	test.end()
})

tape('zoomRange spans the highlighted dots, at least a part of the plot, inside the plot', function (test) {
	test.deepEqual(zoomRange([0, 100], undefined), [0, 100], 'Should show the full range without highlighted dots.')
	test.deepEqual(zoomRange([0, 100], [50, 50]), [45, 55], 'Should show a lone dot with its neighborhood.')
	test.deepEqual(zoomRange([0, 100], [0, 0]), [0, 10], 'Should keep a region at the edge inside the plot.')
	const [a, b] = zoomRange([0, 100], [40, 80])
	test.ok(a < 40 && b > 80 && b - a < 100, 'Should pad the range of several dots.')
	test.deepEqual(zoomRange([0, 100], [0, 100]), [0, 100], 'Should not go past the full range.')
	test.deepEqual(zoomRange([5, 5], [5, 5]), [4.5, 5.5], 'Should give a single-valued axis some width.')
	test.end()
})

tape('track face lists as many track names as fit the face, and a more line', function (test) {
	const face = getFace().style('width', '230px')
	renderTrackFace(face, getTracks(25))
	const list = face.select('[data-testid="sjpp-sampleview-tracks-face"]')
	const lines = list.selectAll(':scope > div').nodes() as HTMLElement[]
	test.equal(face.selectAll('svg').size(), 0, 'Should not draw a sketch on the face.')
	test.equal(lines.length, 12, 'Should fill the face with 11 names and the more line.')
	test.equal(lines[0].title, getTracks(1)[0].name, 'Should show the full name of a track on hover.')
	test.equal(lines[11].textContent, '+14 more tracks', 'Should count the tracks that are not listed.')
	test.ok(
		(list.node() as HTMLElement).getBoundingClientRect().height <= FACE_H,
		'Should keep the list within the height of the face.'
	)
	if (test['_ok']) face.remove()
	test.end()
})

tape('track face lists all the names of a few tracks, without a more line', function (test) {
	const face = getFace().style('width', '230px')
	renderTrackFace(face, getTracks(12))
	const lines = face.selectAll('[data-testid="sjpp-sampleview-tracks-face"] > div').nodes() as HTMLElement[]
	test.equal(lines.length, 12, 'Should list all 12 names, as they fit.')
	test.notOk(face.text().includes('more tracks'), 'Should not show a more line.')
	if (test['_ok']) face.remove()
	test.end()
})

/** T has the subtype CD4; the sample has an interaction from B to T, two from T to B, and one with the subtype */
const lrGroups = [{ name: 'B', color: '#111111' }, { name: 'T' }, { name: 'CD4', parent: 'T' }]
const lrData = {
	groups: [
		{ name: 'B', cells: 30 },
		{ name: 'T', cells: 20 },
		{ name: 'CD4', parent: 'T', cells: 12 }
	],
	rows: [
		{ source: 'B', target: 'T', interaction: 'MIF_CD74', prob: 0.02, pval: 0 },
		{ source: 'T', target: 'B', interaction: 'MIF_CD74', prob: 0.01, pval: 0 },
		{ source: 'T', target: 'B', interaction: 'CD99_CD99', prob: 0.01, pval: 0.01 },
		{ source: 'CD4', target: 'B', interaction: 'CD99_CD99', prob: 0.03, pval: 0 }
	],
	interactions: {
		MIF_CD74: { name: 'MIF - CD74', ligandGenes: ['MIF'], receptorGenes: ['CD74'], pathway: 'MIF' },
		CD99_CD99: { name: 'CD99 - CD99', ligandGenes: ['CD99'], receptorGenes: ['CD99'], pathway: 'CD99' }
	}
}

tape('cell-cell communication face is the chord of the lineage-level groups and their counts', function (test) {
	const face = getFace().style('width', '230px')
	renderLRFace(face, lrData, lrGroups)
	const div = face.select('[data-testid="sjpp-sampleview-lr-face"]')
	test.equal(
		div.selectAll('[data-testid="sjpp-lrchord-arcs"] > g').size(),
		2,
		'Should draw an arc for each lineage-level group.'
	)
	test.equal(
		div.selectAll('[data-testid="sjpp-lrchord-ribbons"] path').size(),
		2,
		'Should draw the pairs among the lineage-level groups, not those of a subtype.'
	)
	test.equal(div.selectAll('svg text').size(), 0, 'Should not label the arcs on the face.')
	test.ok(
		div
			.selectAll('[data-testid="sjpp-lrchord-ribbons"] path')
			.nodes()
			.some((p: any) => p.getAttribute('fill') == '#111111'),
		'Should use the colors of the plot.'
	)
	test.equal(
		div.select(':scope > div').text(),
		'2 cell groups · 3 interactions',
		'Should count the groups and their interactions.'
	)
	test.ok(
		(div.node() as HTMLElement).getBoundingClientRect().height <= FACE_H,
		'Should keep the chord and the line within the height of the face.'
	)
	if (test['_ok']) face.remove()
	test.end()
})

tape('cell-cell communication face of a sample without a significant interaction', function (test) {
	const face = getFace().style('width', '230px')
	renderLRFace(face, { ...lrData, rows: [] }, lrGroups)
	const div = face.select('[data-testid="sjpp-sampleview-lr-face"]')
	test.equal(div.selectAll('svg').size(), 0, 'Should not draw a chord.')
	test.equal(div.text(), 'No significant interaction between cell groups', 'Should say so.')

	const one = getFace().style('width', '230px')
	renderLRFace(
		one,
		{ ...lrData, rows: [{ source: 'B', target: 'B', interaction: 'MIF_CD74', prob: 0.02, pval: 0 }] },
		lrGroups
	)
	test.ok(one.text().endsWith('1 interaction'), 'Should write a single interaction in the singular.')
	if (test['_ok']) {
		face.remove()
		one.remove()
	}
	test.end()
})
