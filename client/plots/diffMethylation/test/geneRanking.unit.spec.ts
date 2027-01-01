import tape from 'tape'
import { DMR_SCAN_ELEMENT_TYPE } from '#types'
import { getGeneRanking } from '../geneRanking'

/*
Tests:
	- getGeneRanking(): of an element class
	- getGeneRanking(): of a DMR scan
*/

const getRanking = (daRequest: any) => getGeneRanking({ daRequest } as any)

tape('\n', test => {
	test.comment('-***- plots/diffMethylation/geneRanking -***-')
	test.end()
})

tape('getGeneRanking(): an element class', test => {
	const daRequest = { element_type: 'promoter', samplelst: {}, volcanoRender: { maxLog2Fc: 1 } }
	const ranking = getRanking(daRequest)
	test.notOk(ranking.isSlow, 'should not wait for a click')
	test.equal(ranking.rowNoun, 'promoters', 'should name the rows')
	test.ok(ranking.note.includes('M-values of their promoters'), 'should say that genes are ranked by M-values')
	test.deepEqual(
		ranking.daRequest,
		{ element_type: 'promoter', samplelst: {} },
		'should leave out how the volcano is drawn'
	)
	test.ok(daRequest.volcanoRender, 'should not change the request of the volcano')
	test.end()
})

tape('getGeneRanking(): a DMR scan', test => {
	const scan = { lambda: 1000, C: 2, yAxis: 'fdr', minCpgs: 5, minDeltaBeta: 0.1 }
	const daRequest = { element_type: DMR_SCAN_ELEMENT_TYPE, scan, volcanoRender: {} }
	const ranking = getRanking(daRequest)
	test.ok(ranking.isSlow, 'should wait for a click')
	test.equal(ranking.rowNoun, 'DMRs', 'should name the rows')
	test.deepEqual(
		ranking.daRequest,
		{ element_type: DMR_SCAN_ELEMENT_TYPE, scan: { lambda: 1000, C: 2 } },
		'should leave out what only changes the volcano'
	)
	test.equal(Object.keys(scan).length, 5, 'should not change the request of the volcano')
	test.ok(ranking.note.endsWith('not by their DMRs.'), 'should say that genes are ranked by their bodies')
	test.ok(
		getRanking({ ...daRequest, tw: {} }).note.includes('not adjusted for the confounding factors'),
		'should say that the change is not adjusted for the confounding factors'
	)
	test.end()
})
