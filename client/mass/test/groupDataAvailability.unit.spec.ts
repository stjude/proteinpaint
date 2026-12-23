import tape from 'tape'
import { availabilityRows } from '../groupDataAvailability'

/*
Tests:
	- availabilityRows()
*/

tape('\n', test => {
	test.comment('-***- mass/groupDataAvailability -***-')
	test.end()
})

tape('availabilityRows()', test => {
	const rows = availabilityRows(
		{
			dataTypes: [
				{ type: 'geneExpression', label: 'Gene Expression' },
				{ type: 'dnaMethylation', label: 'DNA Methylation' },
				{ type: 'rnaseqGeneCount', label: 'Differential Gene Expression' }
			],
			groups: [
				{
					name: 'g',
					data: { geneExpression: 3, dnaMethylation: 0, rnaseqGeneCount: 3 },
					termSets: [
						{ id: 'setA', label: 'Set A', count: 4 },
						{ id: 'setB', label: 'Set B', count: 0 }
					],
					assays: [
						{ key: '1', label: 'SNV/indel', count: 2 },
						{ key: '4', label: 'CNV', count: 0 }
					],
					survival: [{ termid: 't', name: 'T', count: 5 }]
				}
			]
		} as any,
		['rnaseqGeneCount']
	)
	test.deepEqual(
		rows.map(r => `${r.kind}:${r.key}`),
		['data:geneExpression', 'termSet:setA', 'assay:1'],
		'should list the kinds of data, the term sets, then the assays that a group has, without those excluded and the survival terms'
	)
	test.end()
})
