import tape from 'tape'
import type { DETable, VolcanoRenderRequest } from '#types'
import { drawVolcano } from '../view/drawVolcano'

/* Tests
	- drawVolcano(): a list of rows
	- drawVolcano(): rows
	- drawVolcano(): maxInteractiveDots
	- drawVolcano(): image
*/

const table: DETable = {
	gene_name: ['UP', 'DOWN', 'FLAT', 'UP2'],
	fold_change: [2, -3, 0.1, 4],
	original_p_value: [1e-5, 1e-6, 0.8, 1e-4],
	adjusted_p_value: [1e-4, 1e-5, 0.9, 1e-3],
	unknownGenes: [3],
	cacheId: 'abc'
}

function getRequest(over: Partial<VolcanoRenderRequest> = {}): VolcanoRenderRequest {
	return {
		significanceThresholds: { pValueCutoff: 1.3, pValueType: 'adjusted', foldChangeCutoff: 0.3 },
		pixelWidth: 100,
		pixelHeight: 100,
		dotRadius: 5,
		colorSignificantUp: '#0000ff',
		colorSignificantDown: '#ff0000',
		colorNonsignificant: '#000000',
		maxInteractiveDots: 100,
		...over
	}
}

/** the colors of the pixels of the image that are not transparent, without those blended at the edge of a ring */
async function getColors(volcanoPng: string) {
	const img = new Image()
	img.src = `data:image/png;base64,${volcanoPng}`
	await img.decode()
	const canvas = document.createElement('canvas')
	canvas.width = img.naturalWidth
	canvas.height = img.naturalHeight
	const ctx = canvas.getContext('2d')!
	ctx.drawImage(img, 0, 0)
	const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
	const colors = new Set<string>()
	for (let i = 0; i < data.length; i += 4) if (data[i + 3] == 255) colors.add([...data.slice(i, i + 3)].join())
	return { colors: [...colors].sort(), width: img.naturalWidth }
}

tape('\n', test => {
	test.comment('-***- plots/volcano/view/drawVolcano -***-')
	test.end()
})

tape('drawVolcano(): a list of rows', test => {
	const rows = table.gene_name.map((gene_name, i) => ({
		gene_name,
		fold_change: table.fold_change[i],
		original_p_value: table.original_p_value[i],
		adjusted_p_value: table.adjusted_p_value[i]!
	}))
	const ofTable = drawVolcano({ ...table, unknownGenes: [] }, getRequest())
	test.deepEqual(
		drawVolcano(rows, getRequest()),
		{ ...ofTable, cacheId: undefined },
		'should be as of a table, without a cache id'
	)
	test.end()
})

tape('drawVolcano(): rows', test => {
	const v = drawVolcano(table, getRequest())
	test.deepEqual(
		v.dots.map(d => d.gene_name),
		['DOWN', 'UP', 'UP2'],
		'should have the significant rows as dots, by ascending p'
	)
	test.deepEqual(
		v.others.map(d => [d.gene_name, d.significant]),
		[['FLAT', false]],
		'should have the row that is not significant in others'
	)
	test.deepEqual(
		[v.totalRows, v.totalSignificantRows, v.totalSignificantUp, v.totalSignificantDown, v.cacheId],
		[4, 3, 2, 1, 'abc'],
		'should count the rows, and keep the cache id'
	)
	test.deepEqual(
		v.dots.map(d => !!d.unknownGene),
		[false, false, true],
		'should flag a gene that the genome does not have'
	)
	test.ok(
		[...v.dots, ...v.others].every(d => Number.isFinite(d.pixel_x) && Number.isFinite(d.pixel_y)),
		'should place every row'
	)
	const strict = getRequest()
	strict.significanceThresholds.foldChangeCutoff = 3.5
	test.deepEqual(
		drawVolcano(table, strict).dots.map(d => d.gene_name),
		['UP2'],
		'should apply another cutoff to the same rows'
	)
	const isoforms = { ...table, gene: ['G1', null, 'G2', 'G3'] }
	test.deepEqual(
		drawVolcano(isoforms, getRequest()).dots.map(d => d.gene),
		[undefined, 'G1', 'G3'],
		'should name the gene of a transcript that has one'
	)
	test.end()
})

tape('drawVolcano(): maxInteractiveDots', test => {
	const v = drawVolcano(table, getRequest({ maxInteractiveDots: 1 }))
	test.deepEqual(
		v.dots.map(d => d.gene_name),
		['DOWN'],
		'should have the most significant rows as dots'
	)
	test.deepEqual(
		v.others.map(d => [d.gene_name, d.significant]),
		[
			['UP', true],
			['FLAT', false],
			['UP2', true]
		],
		'should have the significant rows beyond it in others'
	)
	test.equal(v.totalSignificantRows, 3, 'should count every significant row')
	test.equal(drawVolcano(table, getRequest({ maxInteractiveDots: 0 })).dots.length, 0, 'should have no dot at 0')
	test.equal(drawVolcano(table, getRequest({ maxInteractiveDots: null })).dots.length, 3, 'should have all at null')
	test.end()
})

tape('drawVolcano(): image', async test => {
	const all = await getColors(drawVolcano(table, getRequest({ devicePixelRatio: 4 })).volcanoPng)
	test.deepEqual(all.colors, ['0,0,0'], 'should only have the row that is not significant, when the others are dots')
	test.equal(all.width, 110 * 4, 'should have the pixels of the device')
	const capped = await getColors(
		drawVolcano(table, getRequest({ devicePixelRatio: 4, maxInteractiveDots: 1 })).volcanoPng
	)
	test.deepEqual(
		capped.colors,
		['0,0,0', '0,0,255'],
		'should have the significant rows that are not dots, in their color'
	)
	test.end()
})
