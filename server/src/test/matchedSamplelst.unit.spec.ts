import tape from 'tape'
import { matchedSamplelst, matchConfounders } from '#src/utils/methylationMatrix.ts'

/*
test sections:

matchedSamplelst keeps only the samples with methylation data, as ids, per group
matchedSamplelst with confounding factors also leaves out the samples with no value of one
matchConfounders: none without samplelst.matchConfounders
*/

/** Every expression step after a methylation contrast runs on these groups. Leaking a sample
 * without methylation back in would silently make the expression and methylation readings come
 * from different cohorts, which is the confound this exists to remove. */

tape('\n', t => {
	t.comment('-***- matchedSamplelst specs -***-')
	t.end()
})

tape('matchedSamplelst keeps only samples with methylation data, as ids', async t => {
	const names: Record<number, string> = { 1: 'A', 2: 'B', 3: 'C', 4: 'D' }
	const ids: Record<string, number> = { A: 1, B: 2, C: 3, D: 4 }
	const ds = {
		cohort: {
			termdb: {
				hasSampleAncestry: false,
				q: { id2sampleName: (i: number) => names[i], sampleName2id: (n: string) => ids[n] }
			}
		}
	}
	const eligible = new Set(['A', 'C', 'D'])
	const out = await matchedSamplelst(
		{
			groups: [
				{ name: 'g1', in: true, values: [{ sampleId: 1 }, { sampleId: 2 }] },
				{ name: 'g2', in: true, values: [{ sampleId: 3 }, { sampleId: 4 }, { sampleId: 99 }] }
			]
		},
		eligible,
		ds
	)
	t.deepEqual(
		out,
		{
			groups: [
				{ name: 'g1', in: true, values: [{ sampleId: 1 }] },
				{ name: 'g2', in: true, values: [{ sampleId: 3 }, { sampleId: 4 }] }
			]
		},
		'B (no methylation) and 99 (unknown) are dropped; name, `in` and order are kept; values are ids again'
	)
	t.end()
})

tape('matchedSamplelst with confounding factors also leaves out the samples with no value of one', async t => {
	const names: Record<number, string> = { 1: 'A', 2: 'B', 3: 'C', 4: 'D' }
	const ids: Record<string, number> = { A: 1, B: 2, C: 3, D: 4 }
	const q = { id2sampleName: (i: number) => names[i], sampleName2id: (n: string) => ids[n] }
	const ds = { cohort: { termdb: { hasSampleAncestry: false, q } } }
	const tw = { $id: 'f', q: { mode: 'discrete' } }
	// C has no value of the factor; the others do
	const term_results = { samples: { 1: { f: { key: 'x' } }, 2: { f: { key: 'y' } }, 4: { f: { key: 'y' } } } }
	const samplelst = {
		groups: [
			{ name: 'g1', in: true, values: [{ sampleId: 1 }, { sampleId: 2 }] },
			{ name: 'g2', in: true, values: [{ sampleId: 3 }, { sampleId: 4 }] }
		]
	}
	const out = await matchedSamplelst(samplelst, new Set(['A', 'B', 'C', 'D']), ds, undefined, { tw, term_results })
	t.deepEqual(
		out.groups.map(g => g.values),
		[[{ sampleId: 1 }, { sampleId: 2 }], [{ sampleId: 4 }]],
		'C, with no value of the factor, is left out, as the scan left it out'
	)
	t.notOk('tw' in out || 'matchConfounders' in out, 'the factor is not passed on with the groups')
	t.end()
})

tape('matchConfounders: none without samplelst.matchConfounders', async t => {
	// no genomes are needed when there is nothing to resolve
	t.equal(await matchConfounders({ samplelst: { groups: [] } }, undefined), undefined, 'no factors, nothing resolved')
	t.equal(
		await matchConfounders({ samplelst: { groups: [], matchConfounders: [] }, tw: { $id: 'own' } }, undefined),
		undefined,
		"the request's own tw is not taken for one"
	)
	t.end()
})
