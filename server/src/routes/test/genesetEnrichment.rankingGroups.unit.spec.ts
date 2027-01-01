import tape from 'tape'
import { getRankingGroups } from '../genesetEnrichment.ts'

/*
Tests:
	getRankingGroups() gives the groups as requested when the scan has no confounding factor
	getRankingGroups() leaves out the samples that a scan with a confounding factor left out
*/

const names: Record<number, string> = { 1: 'A', 2: 'B', 3: 'C', 4: 'D' }
const ids: Record<string, number> = { A: 1, B: 2, C: 3, D: 4 }
const ds = {
	cohort: {
		termdb: {
			hasSampleAncestry: false,
			q: { id2sampleName: (i: number) => names[i], sampleName2id: (n: string) => ids[n] }
		}
	},
	// B has no methylation data
	queries: { dnaMethylation: { regionSampleSet: new Set(['A', 'C', 'D']) } }
}
const listed = [
	{ name: 'g1', in: true, values: [{ sampleId: 1 }, { sampleId: 2 }] },
	{ name: 'g2', in: true, values: [{ sampleId: 3 }, { sampleId: 4 }] }
]
const getRequest = (groups: any[], tws: { tw?: any; tw2?: any } = {}) =>
	({ kind: 'DM', genome: 'g', dslabel: 'd', samplelst: { groups }, ...tws }) as any

tape('getRankingGroups() gives the groups as requested when the scan has no confounding factor', async t => {
	const getContext = () => {
		throw new Error('nothing to resolve')
	}
	const filterGroup = { name: 'g2', in: true, filter: { type: 'tvslst' } }
	t.deepEqual(
		await getRankingGroups(getRequest([listed[0], filterGroup]), {}, getContext),
		[listed[0].values, filterGroup],
		'the samples of a listed group, and the whole group that is defined by a filter'
	)
	t.end()
})

tape('getRankingGroups() leaves out the samples that a scan with a confounding factor left out', async t => {
	const tw = { $id: 'f', q: { mode: 'discrete' } }
	// C has no value of the factor
	const samples = { 1: { f: { key: 'x' } }, 2: { f: { key: 'y' } }, 4: { f: { key: 'y' } } }
	const expected = [[{ sampleId: 1 }], [{ sampleId: 4 }]]
	const first = await getRankingGroups(getRequest(listed, { tw }), {}, async () => ({
		ds,
		term_results: { samples },
		term_results2: []
	}))
	t.deepEqual(first, expected, 'without B, which has no methylation data, and C, which has no value of the factor')
	const second = await getRankingGroups(getRequest(listed, { tw2: tw }), {}, async () => ({
		ds,
		term_results: [],
		term_results2: { samples }
	}))
	t.deepEqual(second, expected, 'also of the second factor')
	t.end()
})
