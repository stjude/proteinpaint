import tape from 'tape'
import { dtcnv, dtsnvindel, mclass, mclassnonstandard, mds3tkMclass, vepinfo } from '../common.js'

/* test sections

mds3tkMclass()
vepinfo()
*/

tape('\n', function (test) {
	test.comment('-***- mclass specs -***-')
	test.end()
})

tape('mds3tkMclassi()', t => {
	t.deepEqual(
		mds3tkMclass(dtcnv),
		{
			color: '#858585',
			label: 'CNV',
			desc: 'Copy number variation'
		},
		'mds3tkMclass(dtcnv) returns custom object as expected'
	)
	t.deepEqual(mds3tkMclass('E'), mclass['E'], 'mds3tkMclass("E") returns built-in object as mclass["E"]')
	t.end()
})

tape('vepinfo()', t => {
	t.deepEqual(vepinfo('stop_gained'), [dtsnvindel, 'N', 4], 'stop_gained is a nonsense snvindel')
	t.deepEqual(
		vepinfo('transcript_ablation'),
		[dtsnvindel, mclassnonstandard, 1],
		'transcript_ablation is a snvindel of the nonstandard class, with the highest severity rank'
	)
	t.deepEqual(
		vepinfo('Transcript_Ablation,intron_variant'),
		[dtsnvindel, mclassnonstandard, 1],
		'transcript_ablation is matched case-insensitively among comma-joined consequences'
	)
	for (const c of ['transcript_ablation', 'transcript_amplification', 'missense_variant', 'no_such_consequence']) {
		t.equal(vepinfo(c)[0], dtsnvindel, `${c} returns dtsnvindel`)
	}
	t.end()
})
