import tape from 'tape'
import { mayGetTkobj } from '../app.parseurl'

/* list of tests

mayGetTkobj: non-track parameters
mayGetTkobj: mds3
mayGetTkobj: j2
mayGetTkobj: sampleName on mds3 and j2

*/

tape('\n', function (test) {
	test.comment('-***- app.parseurl.js mayGetTkobj() -***-')
	test.end()
})

/*
const client:any = {
  tkt: {
    mds3: 'mds3',
    mdssvcnv: 'mdssvcnv',
    hicstraw: 'hicstraw',
    bam: 'bam',
    bedj: 'bedj',
    ld: 'ld',
    bigwig: 'bigwig',
    junction: 'junction'
  },
  dofetch: async (type: string, { file }: { file: string }) => {
    if (file === 'badfile') return { error: 'File not found' }
    return { text: '[{"name":"foo","type":"bam"}]' }
  }
}
  */

tape('mayGetTkobj: non-track parameters', async test => {
	test.equal(await mayGetTkobj('xxx', 'yyy'), undefined, 'returns undefined')
	test.end()
})

tape('mayGetTkobj: mds3', async test => {
	{
		const result = await mayGetTkobj('mds3', 'xxx,yyy', new Map(), null)
		test.deepEqual(
			result,
			[
				{ type: 'mds3', dslabel: 'xxx' },
				{ type: 'mds3', dslabel: 'yyy' }
			],
			'parsed two tracks'
		)
	}
	{
		const urlp = new Map([
			['filterobj', 'yy'],
			['cnvonly', '1'] // must use '1' but not 1: all array elements must have consistent type to avoid tsc error
		])
		const result = await mayGetTkobj('mds3', 'xxx', urlp, null)
		test.deepEqual(
			result,
			[{ type: 'mds3', dslabel: 'xxx', filterObj: 'yy', hardcodeCnvOnly: true }],
			'parsed 1 tk with filterObj & cnvonly'
		)
	}
	test.end()
})

tape('mayGetTkobj: j2', async test => {
	{
		const result = await mayGetTkobj('j2', 'xxx,yyy', new Map(), null)
		test.deepEqual(
			result,
			[
				{ type: 'j2', dslabel: 'xxx' },
				{ type: 'j2', dslabel: 'yyy' }
			],
			'parsed two tracks'
		)
	}
	{
		const result = await mayGetTkobj('j2', 'xxx', new Map([['filterobj', 'yy']]), null)
		test.deepEqual(result, [{ type: 'j2', dslabel: 'xxx', filterObj: 'yy' }], 'parsed 1 tk with filterObj')
	}
	test.end()
})

tape('mayGetTkobj: sampleName on mds3 and j2', async test => {
	// the map is as urlmap() makes it from &sampleName=xx: the key in lowercase
	const urlp = new Map([['samplename', 'sample 1']])
	test.deepEqual(
		await mayGetTkobj('mds3', 'xxx,yyy', urlp, null),
		[
			{ type: 'mds3', dslabel: 'xxx', sampleName: 'sample 1' },
			{ type: 'mds3', dslabel: 'yyy', sampleName: 'sample 1' }
		],
		'each mds3 tk gets sampleName'
	)
	test.deepEqual(
		await mayGetTkobj('j2', 'xxx', urlp, null),
		[{ type: 'j2', dslabel: 'xxx', sampleName: 'sample 1' }],
		'j2 tk gets sampleName'
	)
	for (const type of ['mds3', 'j2']) {
		const tks = (await mayGetTkobj(type, 'xxx', new Map(), null)) as any[]
		test.notOk('sampleName' in tks[0], `${type} tk has no sampleName key without the param`)
	}
	for (const type of ['mds3', 'j2']) {
		// urlmap() turns a numeric name into a number
		const tks = (await mayGetTkobj(type, 'xxx', new Map([['samplename', 3416]]), null)) as any[]
		test.equal(tks[0].sampleName, '3416', `${type} tk gets a numeric name as a string`)
	}
	test.end()
})
