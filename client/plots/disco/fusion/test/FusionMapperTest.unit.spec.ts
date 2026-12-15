import test from 'tape'
import { select } from 'd3-selection'
import Reference from '#plots/disco/chromosome/Reference.ts'
import FusionMapper from '#plots/disco/fusion/FusionMapper.ts'
import FusionRenderer, { getOverlappingFusions } from '#plots/disco/fusion/FusionRenderer.ts'
import DataMapper from '#plots/disco/data/DataMapper.ts'
import discoDefaults from '#plots/disco/defaults.ts'
import { dtfusionrna, dtsv } from '#shared/common.js'

const overriders = { padAngle: 0.0 }
const settings = discoDefaults(overriders)

const sampleName = 'Sample'
const chromosomesOrder = ['chr1', 'chr2']
const chromosomes = {
	chr1: 100,
	chr2: 100
}

const reference = new Reference(settings, chromosomesOrder, chromosomes)
const fusionMapper = new FusionMapper(10, sampleName, reference)

test('FusionMapper.map() should return an array of Fusion objects', t => {
	const rawData = [
		{
			dt: dtfusionrna,
			chrA: 'chr1',
			posA: 0,
			strandA: '-',
			geneA: 'gene1',
			chrB: 'chr2',
			posB: 50,
			strandB: '+',
			geneB: 'gene2',
			eventImage: 'gene1_gene2'
		},
		{
			dt: dtsv,
			chrA: 'chr2',
			posA: 0,
			geneA: 'gene3',
			chrB: 'chr2',
			posB: 100,
			geneB: 'gene4'
		}
	]

	const dataHolder = new DataMapper(settings, reference, sampleName, []).map(rawData)

	const fusions = fusionMapper.map(dataHolder.fusionData)

	t.equal(fusions.length, 2, 'Number of fusions should be equal to the number of data items')
	t.deepEqual(
		fusions.map(f => f.dt),
		[dtfusionrna, dtsv],
		'preserves each event type'
	)
	t.deepEqual([fusions[0].source.strand, fusions[0].target.strand], ['-', '+'], 'preserves both breakpoint strands')
	t.deepEqual(
		fusions.map(f => f.eventImage),
		['gene1_gene2', undefined],
		'preserves the optional event image value'
	)
	t.equal(fusions[0].source.startAngle, -0.01, 'Start angle for position 0 on chr1 should be 0')
	t.equal(
		fusions[0].target.endAngle,
		(3 / 2) * Math.PI + 0.01,
		'End angle for position 100 on chr2 should be: 2 * Math.PI 3/2 * Math.PI + 0.01'
	)
	t.equal(fusions[1].source.startAngle, Math.PI - 0.01, 'Start angle for position 0 on chr2 should be Math.PI - 0.01')
	t.equal(
		fusions[1].target.endAngle,
		2 * Math.PI + 0.01,
		'End angle for position 100 on chr2 should be 2 * Math.PI + 0.01'
	)

	t.end()
})

test('getOverlappingFusions() should group ribbons drawn on top of each other', t => {
	const rawData = [
		{ dt: dtfusionrna, chrA: 'chr1', posA: 10, geneA: 'gene1', chrB: 'chr2', posB: 50, geneB: 'gene2' },
		{ dt: dtfusionrna, chrA: 'chr1', posA: 10, geneA: 'gene1', chrB: 'chr2', posB: 50.1, geneB: 'gene2' },
		{ dt: dtfusionrna, chrA: 'chr2', posA: 50, geneA: 'gene2', chrB: 'chr1', posB: 10, geneB: 'gene1' },
		{ dt: dtfusionrna, chrA: 'chr1', posA: 90, geneA: 'gene3', chrB: 'chr2', posB: 10, geneB: 'gene4' }
	]
	const dataHolder = new DataMapper(settings, reference, sampleName, []).map(rawData)
	const fusions = fusionMapper.map(dataHolder.fusionData)

	t.deepEqual(
		getOverlappingFusions(fusions, fusions[0]),
		fusions.slice(0, 3),
		'Should include ribbons overlapping in either orientation and exclude distant ones'
	)
	t.deepEqual(getOverlappingFusions(fusions, fusions[3]), [fusions[3]], 'A distant ribbon should only match itself')
	t.end()
})

test('FusionRenderer.showBreakendOptions() should offer each breakend of an event', t => {
	const rawData = [
		{ dt: dtfusionrna, chrA: 'chr1', posA: 10, geneA: 'gene1', chrB: 'chr2', posB: 50, geneB: 'gene2' },
		{ dt: dtsv, chrA: 'chr1', posA: 90, chrB: 'chr2', posB: 20 }
	]
	const dataHolder = new DataMapper(settings, reference, sampleName, []).map(rawData)
	const fusions = fusionMapper.map(dataHolder.fusionData)
	const genome: any = { name: 'test' }
	const holder = select(document.body).append('div')
	const getOptions = (div: any) => div.selectAll('[data-testid="sjpp-disco-breakend-option"]').nodes()

	const clicked: any[] = []
	let closed = 0
	const renderer = new FusionRenderer(genome, {
		breakendClickListener: (chr, position) => clicked.push([chr, position])
	})
	const div1 = holder.append('div')
	renderer.showBreakendOptions(div1, fusions[0], () => closed++)
	t.deepEqual(
		getOptions(div1).map((o: any) => o.textContent),
		['gene1 chr1:10', 'gene2 chr2:50'],
		'Should show one option per breakend, with its gene and position'
	)
	getOptions(div1)[1].click()
	t.deepEqual(clicked, [['chr2', 50]], 'Should call the listener with the clicked breakend')
	t.equal(closed, 1, 'Should close the menu on click')

	const div2 = holder.append('div')
	renderer.showBreakendOptions(div2, fusions[1], () => closed++)
	t.deepEqual(
		getOptions(div2).map((o: any) => o.textContent),
		['chr1:90', 'chr2:20'],
		'Should show only the position of a breakend without a gene'
	)

	const div3 = holder.append('div')
	new FusionRenderer(genome).showBreakendOptions(div3, fusions[0], () => closed++)
	t.equal(div3.selectAll('*').size(), 0, 'Should show nothing without a listener')

	if ((t as any)._ok) holder.remove()
	t.end()
})
