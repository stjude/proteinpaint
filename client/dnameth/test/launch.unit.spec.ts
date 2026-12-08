import tape from 'tape'
import { regionWindow, maxRegionGeneSpan } from '../launch'

/**
 * Tests
 *   - regionWindow: a region with its gene in view, when the gene is near; the region alone otherwise
 */

tape('\n', test => {
	test.comment('-***- dnameth/launch -***-')
	test.end()
})

tape('regionWindow', test => {
	// the GPRC5D link of MMRF: a 210 bp region 24 kb upstream of the gene, on the minus strand
	const region = { chr: 'chr12', start: 12975724, stop: 12975934 }
	const gene = { chr: 'chr12', start: 12940574, stop: 12952169 }
	test.deepEqual(
		regionWindow(region, gene),
		{ chr: 'chr12', start: 12935574, stop: 12980934 },
		"should show the region and its gene together, with the gene's 5 kb flanks around both"
	)
	const alone = { chr: 'chr12', start: 12970724, stop: 12980934 }
	test.deepEqual(regionWindow(region), alone, 'should give the region 5 kb on each side without a gene')
	test.deepEqual(
		regionWindow(region, {
			...gene,
			start: region.stop + maxRegionGeneSpan,
			stop: region.stop + maxRegionGeneSpan + 10
		}),
		alone,
		'and with a gene too far to show the region in the same view'
	)
	test.deepEqual(regionWindow(region, { ...gene, chr: 'chr5' }), alone, 'and with a gene on another chromosome')
	test.deepEqual(
		regionWindow({ chr: 'chr1', start: 100000, stop: 120000 }),
		{ chr: 'chr1', start: 80000, stop: 140000 },
		'should give a wide region room as wide as itself'
	)
	test.end()
})
