import tape from 'tape'
import { comparisonPlot } from '../viewModel/GRIN2ViewModel.ts'

/*
Tests:
	comparisonPlot() marks the lead of each event and names the largest of a chromosome and direction
*/

tape('\n', test => {
	test.comment('-***- plots/grin2/viewModel/GRIN2ViewModel -***-')
	test.end()
})

tape('comparisonPlot() marks the lead of each event and names the largest of a chromosome and direction', test => {
	const point = (gene: string, chrom: string, y: number, event?: any) => ({
		gene,
		chrom,
		y,
		type: 'sv',
		color: 'blue',
		start: 1_000_000,
		end: 1_200_000,
		q_value: 0.001,
		groupNsubj: [3, 30],
		groupSize: [300, 60],
		grin2Q: [1, 0.0001],
		event
	})
	const event = (genes: number, within = true) => ({ genes, start: 1_000_000, end: 61_000_000, within })
	const { custom, hoverRows } = comparisonPlot(
		[
			point('SMALL', 'chr1', 10, event(1, false)),
			point('LARGE', 'chr1', 40, event(3)),
			point('MEMBER', 'chr1', 30),
			point('DOWN', 'chr1', -20, event(1)),
			point('ARM', 'chr2', 15, event(60))
		],
		[{ name: 'Reference' }, { name: 'Case' }]
	)
	test.match(custom!.title!, /Above 0: more frequent in Case/, 'should say that the case is above the zero line')
	test.deepEqual(
		custom!.marks!.map((m: any) => [m.point.gene, !!m.hollow]),
		[
			['LARGE', false],
			['DOWN', false],
			['ARM', false],
			['SMALL', true]
		],
		'should mark each lead, with an open mark for one that is not significant within its group'
	)
	test.deepEqual(
		custom!.labels!.map(l => l.text),
		['LARGE +2', 'DOWN', '2:1-61 Mb (60 genes)'],
		'should name the largest difference of a chromosome and direction: by its gene, or by its region when the genes are many'
	)
	test.deepEqual(
		custom!.legend!.map(l => l.label),
		['SV', 'significant between the groups only', 'and by GRIN2 within its group', 'not significant'],
		'should list the lesion types, then what the marks and the gray dots are'
	)
	const rows = Object.fromEntries(hoverRows!(point('LARGE', 'chr1', 40, event(3))))
	test.equal(rows.Case, '30 of 60 (50.0%)', 'should give the subjects of the case with a lesion')
	test.equal(rows.Reference, '3 of 300 (1.0%)', 'and of the reference')
	test.match(rows.Region, /^chr1:1-61 Mb: 3 genes/, 'and the region of an event of several genes')
	test.end()
})
