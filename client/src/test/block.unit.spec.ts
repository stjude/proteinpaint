import tape from 'tape'
import { copyArgRglst, Block } from '../block.js'
import { Menu } from '#dom'
import { select } from 'd3-selection'
import { recordRequests } from './trackRequests.helpers.ts'

/* list of tests

copyArgRglst()
Block.showtkconfigtip()
Block.mds_load_query_bykey(): the tracks of a sample

*/

tape('\n', function (test) {
	test.comment('-***- block -***-')
	test.end()
})

tape('copyArgRglst()', test => {
	{
		const rglst = copyArgRglst([{ chr: 'chr10', start: 100, stop: 200, bstart: 0, bstop: 1000, reverse: true }])
		test.deepEqual(
			rglst,
			[{ chr: 'chr10', bstart: 0, bstop: 1000, start: 100, stop: 200, reverse: true }],
			'should keep given region boundaries that enclose the view range'
		)
	}
	{
		const rglst = copyArgRglst([{ chr: 'chr10', start: 100, stop: 200 }])
		test.equal(rglst[0].bstart, 100, 'should default bstart to start when region boundaries are not given')
		test.equal(rglst[0].bstop, 200, 'should default bstop to stop when region boundaries are not given')
	}
	{
		const rglst = copyArgRglst([{ chr: 'chr10', start: 100, stop: 200, bstart: 0 }])
		test.deepEqual(
			[rglst[0].bstart, rglst[0].bstop],
			[100, 200],
			'should use the view range when only one region boundary is given'
		)
	}
	{
		const rglst = copyArgRglst([{ chr: 'chr10', start: 100, stop: 200, bstart: 150, bstop: 1000 }])
		test.deepEqual(
			[rglst[0].bstart, rglst[0].bstop],
			[100, 200],
			'should use the view range when bstart is after start'
		)
	}
	{
		const rglst = copyArgRglst([{ chr: 'chr10', start: 100, stop: 200, bstart: 0, bstop: 150 }])
		test.deepEqual([rglst[0].bstart, rglst[0].bstop], [100, 200], 'should use the view range when bstop is before stop')
	}
	{
		const input = [
			{ chr: 'chr1', start: 10, stop: 20, bstart: 0, bstop: 50 },
			{ chr: 'chr2', start: 30, stop: 40 }
		]
		const rglst = copyArgRglst(input)
		test.equal(rglst.length, 2, 'should copy every region')
		test.deepEqual(
			rglst.map(r => [r.chr, r.bstart, r.bstop]),
			[
				['chr1', 0, 50],
				['chr2', 30, 40]
			],
			'should check region boundaries of each region separately'
		)
		rglst[0].start = 5
		test.equal(input[0].start, 10, 'should not share region objects with the input')
	}
	test.end()
})

tape('Block.showtkconfigtip()', test => {
	const show = (handleLeft: number, width?: number) => {
		const config_handle = select('body')
			.append('div')
			.style('position', 'fixed')
			.style('top', '10px')
			.style('left', handleLeft + 'px')
			.text('CONFIG')
		const tk = { config_handle, tkconfigtip: new Menu({ padding: '15px' }) }
		Block.prototype.showtkconfigtip.call({}, tk, width)
		const left = tk.tkconfigtip.dnode!.getBoundingClientRect().left - window.scrollX
		tk.tkconfigtip.destroy()
		config_handle.remove()
		return left
	}
	const nearRightEdge = window.innerWidth - 60
	test.equal(show(nearRightEdge), window.innerWidth - 320, 'should shift the panel left to fit 300px in the window')
	test.equal(show(10), 10, 'should line the panel up with a handle that leaves room for it')
	test.equal(show(nearRightEdge, 500), window.innerWidth - 520, 'should fit a panel of a given width')
	test.equal(show(100, window.innerWidth), 0, 'should not shift the panel past the left edge of the window')
	test.end()
})

tape('Block.mds_load_query_bykey(): the tracks of a sample', async test => {
	const added: any[] = []
	// the parts of a block that the method uses
	const block = {
		genome: { name: 'hg38-test' },
		tklst: [],
		block_addtk_template: (t: any) => (added.push(t), t),
		tk_load: () => {}
	}
	const dslabel = 'BlockSpec'
	const ds = { label: dslabel, queries: { svcnv: { type: 'mdssvcnv' } } }
	const q = { querykey: 'svcnv', singlesample: { name: 's1' }, getsampletrackquickfix: true }
	const requests = await recordRequests(
		() => ({ tracks: [{ type: 'bigwig', name: 's1 rna', file: 'ds/s1.bw' }] }),
		() => Block.prototype.mds_load_query_bykey.call(block, ds, q)
	)
	test.deepEqual(
		requests.map(r => [r.route, r.q.dslabel, r.q.gettrack4singlesample]),
		[['mdssvcnv', dslabel, 's1']],
		'should request the tracks of the sample from the dataset'
	)
	test.deepEqual(
		added.map(t => [t.type, t.file, t.fileDslabel]),
		[
			['bigwig', 'ds/s1.bw', dslabel],
			['mdssvcnv', undefined, undefined]
		],
		'should name the dataset on the tracks of the sample, and not on the track of the dataset query'
	)
	test.end()
})
