import tape from 'tape'
import { matchedSamplelstForResponse, dmrScanTakesCovariates } from '#src/utils/methylationMatrix.ts'

/*
test sections:
	- matchedSamplelstForResponse: a group by the shape that the request gave it in
	- matchedSamplelstForResponse: a filter group carries the confounding factors of the request
	- dmrScanTakesCovariates: only a scan on a CpG matrix with read depth
*/

tape('\n', t => {
	t.comment('-***- utils/methylationMatrix matchedSamplelstForResponse -***-')
	t.end()
})

tape('matchedSamplelstForResponse: a group by the shape that the request gave it in', t => {
	const filter = { type: 'tvslst', in: true, join: '', lst: [] }
	const matched = {
		groups: [
			{ name: 'a', in: true, values: [{ sampleId: 1 }, { sampleId: 2 }] },
			{ name: 'b', in: true, values: [{ sampleId: 3 }] }
		]
	}
	const listed = [
		{ name: 'a', in: true, values: [{ sampleId: 1 }, { sampleId: 2 }, { sampleId: 9 }] },
		{ name: 'b', in: true, values: [{ sampleId: 3 }] }
	]
	t.equal(
		matchedSamplelstForResponse(listed, matched),
		matched,
		'groups that the request listed go back as their matched lists'
	)

	const byFilter = [
		{ name: 'a', in: true, filter, filter0: null, sampleMapping: 'parentToChildren', sampleCount: 40 },
		{ name: 'b', in: true, filter }
	]
	const out = matchedSamplelstForResponse(byFilter, matched)
	t.notOk(JSON.stringify(out).includes('sampleId'), 'no sample of a group that came as a filter is listed')
	t.deepEqual(
		out.groups,
		[
			{ name: 'a', in: true, filter, filter0: null, sampleMapping: 'parentToChildren', sampleCount: 2 },
			{ name: 'b', in: true, filter, sampleCount: 1 }
		],
		'such a group goes back as it came, with the number of its matched samples'
	)
	t.equal(out.matchMethylation, true, 'and the contrast that follows is asked to keep to the matched samples')

	const mixed = matchedSamplelstForResponse([byFilter[0], listed[1]], matched)
	t.deepEqual(
		[mixed.groups[0].values, mixed.groups[1].values],
		[undefined, [{ sampleId: 3 }]],
		'in a request of both shapes, only the listed group goes back as a list'
	)
	t.end()
})

tape('matchedSamplelstForResponse: a filter group carries the confounding factors of the request', t => {
	const filter = { type: 'tvslst', in: true, join: '', lst: [] }
	const matched = { groups: [{ name: 'a', in: true, values: [{ sampleId: 1 }] }] }
	const tw = { $id: 'f', term: { id: 'f' }, q: {} }
	const out = matchedSamplelstForResponse([{ name: 'a', in: true, filter }], matched, [tw, undefined])
	t.deepEqual(out.matchConfounders, [tw], 'the factors of the request, for the DE route to leave out the same samples')
	t.notOk(
		'matchConfounders' in
			matchedSamplelstForResponse([{ name: 'a', in: true, filter }], matched, [undefined, undefined]),
		'none without factors, so a request without them is unchanged'
	)
	t.equal(
		matchedSamplelstForResponse([{ name: 'a', in: true, values: [] }], matched, [tw]),
		matched,
		'a listed group goes back as its matched list, already without those samples'
	)
	t.end()
})

tape('dmrScanTakesCovariates: only a scan on a CpG matrix with read depth', t => {
	const regionSampleSet = new Set(['s1'])
	const ds = (dm: any) => ({ queries: { dnaMethylation: { regionSampleSet, ...dm } } })
	// the shape of the TermdbTest dataset: a genome-wide CpG matrix of betas, and a promoter matrix of M-values
	const termdbTest = ds({
		file: 'files/hg38/TermdbTest/dnaMeth.h5',
		unit: 'Average Beta Value',
		promoter: { file: 'files/hg38/TermdbTest/dnaMethPromoterMvalue.h5', unit: 'M-value', allSampleSet: regionSampleSet }
	})
	t.equal(dmrScanTakesCovariates(termdbTest), false, 'a CpG matrix of betas (an array) cannot')
	t.equal(
		dmrScanTakesCovariates(ds({ platform: 'wgbs', cpgByChr: 'cpg/{chr}.h5', cpgChroms: new Set(['chr1']) })),
		true,
		'WGBS CpG shards can'
	)
	t.equal(dmrScanTakesCovariates(ds({ platform: 'wgbs', file: 'cpg.h5' })), true, 'a genome-wide WGBS CpG matrix can')
	t.equal(
		dmrScanTakesCovariates(
			ds({ platform: 'wgbs', promoter: { file: 'p.h5', unit: 'M-value', allSampleSet: regionSampleSet } })
		),
		false,
		'a scan on an element matrix cannot, also on WGBS'
	)
	t.equal(dmrScanTakesCovariates({ queries: {} }), false, 'a dataset without methylation cannot')
	t.end()
})
