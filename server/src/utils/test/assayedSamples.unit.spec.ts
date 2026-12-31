import tape from 'tape'
import { getAssayedSamples, getAssayEntries, getUncountedSamples } from '../assayedSamples.ts'

/*
Tests:
	getAssayEntries()
	getAssayedSamples(): data types, origins and sample types
	getAssayedSamples(): filter
	getAssayedSamples(): mapped to other sample types
	getUncountedSamples(), and getAssayedSamples() without these
	getAssayedSamples(): checkAccessToSampleData
*/

const leaf = (...yes: number[]) => ({ yesSamples: new Set(yes), noSamples: new Set([99]) })

/* samples 1-3 are of type 2, and 11-13 of type 3. sample 1 of type 1 is the parent of 11 and 12 in the last test */
const getDs = (termdb: any = {}): any => ({
	cohort: { termdb },
	sampleId2Type: new Map([
		[1, 2],
		[2, 2],
		[3, 2],
		[11, 3],
		[12, 3],
		[13, 3]
	]),
	assayAvailability: {
		byDt: {
			1: {
				byOrigin: {
					germline: { ...leaf(1, 2), label: 'Germline' },
					somatic: { bySampleType: { 2: leaf(1, 3), 3: leaf(11) } }
				}
			},
			2: leaf(1, 2, 3, 11),
			4: { bySampleType: { 2: leaf(2), 3: leaf(12, 13) } }
		}
	}
})
const getTw = (dtLst: number[], sampleTypes?: number[]) => ({
	$id: 'a',
	term: { type: 'geneVariant', sampleTypes },
	q: { dtLst }
})

tape('\n', test => {
	test.comment('-***- #src/utils/assayedSamples -***-')
	test.end()
})

tape('getAssayEntries()', test => {
	const ds = getDs()
	const get = (dt: number, types?: number[]) => getAssayEntries(ds, dt, types).map(e => [e.origin, [...e.yesSamples]])
	test.deepEqual(get(2), [[undefined, [1, 2, 3, 11]]], 'should return the entry of a data type')
	test.deepEqual(
		get(4),
		[
			[undefined, [2]],
			[undefined, [12, 13]]
		],
		'should return those of its sample types'
	)
	test.deepEqual(get(4, [3]), [[undefined, [12, 13]]], 'should limit these to the given ones')
	test.deepEqual(
		get(1),
		[
			['germline', [1, 2]],
			['somatic', [1, 3]],
			['somatic', [11]]
		],
		'should return those of its origins, and of the sample types of an origin'
	)
	test.deepEqual(get(5), [], 'should return none for a data type without assays')
	test.deepEqual(getAssayEntries({}, 1), [], 'or for a dataset without assays')
	test.end()
})

tape('getAssayedSamples(): data types, origins and sample types', async test => {
	test.deepEqual(
		await getAssayedSamples(getTw([1, 4, 5]), {}, getDs()),
		[
			{ kind: 'origin', dt: 1, origin: 'germline', originLabel: 'Germline', samples: [1, 2] },
			{ kind: 'origin', dt: 1, origin: 'somatic', originLabel: 'somatic', samples: [1, 3, 11] },
			{ kind: 'dt', dt: 4, samples: [2, 12, 13] }
		],
		'should return the samples of each data type and origin, with sample types combined'
	)
	test.deepEqual(
		await getAssayedSamples(getTw([2, 4], [3]), {}, getDs()),
		[
			{ kind: 'dt', dt: 2, samples: [11] },
			{ kind: 'dt', dt: 4, samples: [12, 13] }
		],
		'should limit to the sample types of the term'
	)
	test.deepEqual(
		await getAssayedSamples(getTw([1]), { disableAssayAvailability: true }, getDs()),
		[],
		'should return none when disabled by the dataset'
	)
	test.end()
})

tape('getAssayedSamples(): filter', async test => {
	const ds = getDs({ filterSamples: async () => new Set([1, 12]) })
	const filter = { type: 'tvslst', in: true, join: '', lst: [{ type: 'tvs', tvs: {} }] }
	test.deepEqual(
		(await getAssayedSamples(getTw([2, 4]), { filter }, ds)).map(a => a.samples),
		[[1], [12]],
		'should only return samples that pass the filter'
	)
	test.end()
})

tape('getAssayedSamples(): mapped to other sample types', async test => {
	const ds = getDs({
		hasSampleAncestry: true,
		sampleTypes: { 2: { parent_id: null }, 3: { parent_id: 2 } },
		sampleAncestry: [
			{ sample_id: 11, ancestor_id: 1, distance: 1 },
			{ sample_id: 12, ancestor_id: 1, distance: 1 },
			{ sample_id: 13, ancestor_id: 2, distance: 1 }
		]
	})
	const [{ samples }] = await getAssayedSamples(
		getTw([4], [3]),
		{ sampleTypes: [2], sampleMapping: 'childrenToParent' },
		ds
	)
	test.deepEqual(samples, [1, 2], 'should return a target sample once, with the samples that map to it')
	test.end()
})

tape('getUncountedSamples(), and getAssayedSamples() without these', async test => {
	const ds = getDs({ mds3tkBySample: { percentExcludeSampleTypes: [3] } })
	test.deepEqual(getUncountedSamples(['1', '11', '12'], ds), [11, 12], 'should return samples of the excluded types')
	test.deepEqual(getUncountedSamples(['1', '11'], getDs()), [], 'should return none without the setting')
	test.deepEqual(
		(await getAssayedSamples(getTw([1, 2, 4]), {}, ds)).map(a => a.samples),
		[[1, 2], [1, 3], [1, 2, 3], [2]],
		'should not return them as assayed'
	)
	test.end()
})

tape('getAssayedSamples(): checkAccessToSampleData', async test => {
	const counts: number[] = []
	const get = async (minSize: number) => {
		const assess = (_q: any, { count }: { count: number }) => {
			counts.push(count)
			return { minSize, canAccess: count >= minSize }
		}
		const ds = getDs({ checkAccessToSampleData: { need: 'count', assess } })
		return (await getAssayedSamples(getTw([1, 2, 4]), {}, ds)).map(a => [a.dt, a.samples.length])
	}
	const all = [
		[1, 2],
		[1, 3],
		[2, 4],
		[4, 3]
	]
	test.deepEqual(await get(2), all, 'should return all when each is allowed')
	test.deepEqual(counts, [2, 3, 4, 3], 'should assess each data type and origin by itself')
	test.deepEqual(await get(4), [[2, 4]], 'should leave out those that are not allowed')
	test.deepEqual(await get(5), [], 'should not throw when none is allowed')
	test.end()
})
