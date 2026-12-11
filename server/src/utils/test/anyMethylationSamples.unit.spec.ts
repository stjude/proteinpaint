import tape from 'tape'
import {
	anyMethylationSamples,
	eligibleMethylationSamples,
	methylationTermSamples
} from '#src/utils/methylationMatrix.ts'

/*
test sections:

anyMethylationSamples: the samples of every element class, not only of the default one
anyMethylationSamples: a CpG-backed dataset counts each class with the samples its CpG matrix holds
anyMethylationSamples: a class that does not resolve is skipped; none resolving throws
methylationTermSamples: the samples of every element matrix, withheld from differential methylation or not
methylationTermSamples: the samples of the CpG file where it serves terms
methylationTermSamples: empty when no term can be read; throws without methylation data
*/

/** a dataset whose methylation query has `dm` */
const dataset = (dm: any) => ({ label: 'test', queries: { dnaMethylation: dm } })
const sorted = (s: Set<string>) => [...s].sort()

tape('\n', t => {
	t.comment('-***- anyMethylationSamples specs -***-')
	t.end()
})

tape('anyMethylationSamples: the samples of every element class, not only of the default one', t => {
	const ds = dataset({
		defaultElementType: 'promoter',
		elements: {
			promoter: { file: 'promoter.h5', allSampleSet: new Set(['a', 'b']) },
			enhancer: { file: 'enhancer.h5', allSampleSet: new Set(['b', 'c']) }
		}
	})
	t.deepEqual(sorted(eligibleMethylationSamples(ds, undefined)), ['a', 'b'], 'the default class alone lacks c')
	t.deepEqual(sorted(anyMethylationSamples(ds)), ['a', 'b', 'c'], 'should count a sample of any class once')
	t.end()
})

tape('anyMethylationSamples: a CpG-backed dataset counts each class with the samples its CpG matrix holds', t => {
	const ds = dataset({
		defaultElementType: 'promoter',
		cpgChroms: new Set(['chr1']),
		regionSampleSet: new Set(['a', 'b', 'c']),
		elements: {
			promoter: { file: 'promoter.h5', allSampleSet: new Set(['a']) },
			enhancer: { file: 'enhancer.h5', allSampleSet: new Set(['c', 'z']) }
		}
	})
	t.deepEqual(
		sorted(anyMethylationSamples(ds)),
		['a', 'c'],
		'should leave out a class sample that the CpG matrix does not hold, as eligibleMethylationSamples does'
	)
	t.end()
})

tape('anyMethylationSamples: a class that does not resolve is skipped; none resolving throws', t => {
	// a legacy promoter entry without a file does not resolve; the region samples still do
	const ds = dataset({ promoter: {}, regionSampleSet: new Set(['a']) })
	t.deepEqual(sorted(anyMethylationSamples(ds)), ['a'], 'should count the classes that resolve')
	t.throws(() => anyMethylationSamples(dataset({})), /does not support DNA methylation/, 'should throw when none does')
	t.throws(() => anyMethylationSamples({ queries: {} }), /does not support DNA methylation/, 'should throw without it')
	t.end()
})

tape(
	'methylationTermSamples: the samples of every element matrix, withheld from differential methylation or not',
	t => {
		// as mds3.init.js leaves the entries: allSampleNames is from before the exclusion, allSampleSet after it
		const ds = dataset({
			promoter: { file: 'promoter.h5', allSampleNames: ['a', 'a_PB_'], allSampleSet: new Set(['a']) },
			elements: {
				enhancer: { file: 'enhancer.h5', allSampleNames: ['b', 'b_PB_'], allSampleSet: new Set(['b']) }
			}
		})
		t.deepEqual(sorted(anyMethylationSamples(ds)), ['a', 'b'], 'differential methylation lacks the withheld samples')
		t.deepEqual(
			sorted(methylationTermSamples(ds)),
			['a', 'a_PB_', 'b', 'b_PB_'],
			'should list the samples of every matrix, the withheld ones too'
		)
		t.end()
	}
)

tape('methylationTermSamples: the samples of the CpG file where it serves terms', t => {
	const names = new Map([
		[1, 'a'],
		[2, 'b']
	])
	const ds = {
		...dataset({
			file: 'cpg.h5',
			// 3 has no name in the dataset
			samples: [1, 2, 3],
			promoter: { file: 'promoter.h5', allSampleNames: ['z'] }
		}),
		cohort: { termdb: { q: { id2sampleName: (id: number) => names.get(id) } } }
	}
	t.deepEqual(sorted(methylationTermSamples(ds)), ['a', 'b'], 'should list the named samples of the file alone')
	t.end()
})

tape('methylationTermSamples: empty when no term can be read; throws without methylation data', t => {
	const ds = dataset({ regionSampleSet: new Set(['a']) })
	t.equal(methylationTermSamples(ds).size, 0, 'should list no sample with neither a file nor an element matrix')
	t.throws(() => methylationTermSamples({ queries: {} }), /does not support DNA methylation/, 'should throw without it')
	t.end()
})
