import tape from 'tape'
import { loadSampleColumns, rankGenes, sortRowsByColumn } from '../sampleColumns.data'
import { copySampleColumns } from '../sampleColumns'

/*
test sections:

rankGenes()
loadSampleColumns() - gene in view
loadSampleColumns() - columns of the dataset
loadSampleColumns() - gene chosen by the user
loadSampleColumns() - continuous term
loadSampleColumns() - categories
loadSampleColumns() - sample types of the rows
loadSampleColumns() - errors are in the column
loadSampleColumns() - order of categories and bins
sortRowsByColumn()
*/

tape('\n', test => {
	test.comment('-***- mds3/sampleColumns.data unit -***-')
	test.end()
})

tape('rankGenes()', test => {
	const coding = [[1, 2]]
	const models = [
		{ chr: 'chr1', name: 'noncoding', start: 0, stop: 1000 },
		{ chr: 'chr1', name: 'small', start: 100, stop: 200, coding },
		{ chr: 'chr1', name: 'edge', start: 990, stop: 9000, coding },
		{ chr: 'chr1', name: 'big', start: 300, stop: 400 },
		{ chr: 'chr1', name: 'big', start: 300, stop: 800, coding },
		{ chr: 'chr1', name: 'outside', start: 2000, stop: 3000, coding },
		{ chr: 'chr2', name: 'otherchr', start: 0, stop: 1000, coding },
		{ chr: 'chr1', start: 0, stop: 1000, coding }
	]
	test.deepEqual(
		rankGenes(models, [{ chr: 'chr1', start: 0, stop: 1000 }]),
		['big', 'small', 'edge', 'noncoding'],
		'coding genes are first, and then those with more in view. each gene is listed once'
	)
	test.deepEqual(rankGenes([], [{ chr: 'chr1', start: 0, stop: 1000 }]), [], 'no gene')
	test.end()
})

tape('loadSampleColumns() - gene in view', async test => {
	const { tk, requests } = getTk({ expression: { G1: { 1: 2.5, 2: 0 } } })
	const [column]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
	test.equal(column.kind, 'autoGene', 'is the default column of a dataset with gene expression')
	test.deepEqual(column.genes, ['G1'], 'is of the gene of the block')
	test.equal(column.label, 'G1 TPM', 'is named by the gene and unit')
	test.deepEqual(
		[...column.content.values],
		[
			['1', 2.5],
			['2', 0]
		],
		'has a value by sample id'
	)
	test.equal(requests[0].filter, tk.filterObj, 'the filter of the track is used')

	tk.sampleColumns = []
	test.deepEqual(await loadSampleColumns(tk, getGeneBlock('G1')), [], 'no column when all are removed')

	delete tk.sampleColumns
	delete tk.mds.termdbConfig.queries.geneExpression
	test.deepEqual(await loadSampleColumns(tk, getGeneBlock('G1')), [], 'or for a dataset without gene expression')
	test.end()
})

tape('loadSampleColumns() - columns of the dataset', async test => {
	const { tk } = getTk({ expression: { G1: { 1: 1 } }, samples: { 1: { key: 5, value: 5 } } })
	const age = { $id: 'age', term: { id: 'age', type: 'float', name: 'Age' }, q: { mode: 'continuous' } }
	tk.mds.termdbConfig.mds3tkBySample = { columns: [age] }
	const [gene, column]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
	test.deepEqual([gene.label, column.label], ['G1 TPM', 'Age'], 'are after the gene in view')
	test.equal(copySampleColumns(tk), undefined, 'and are not a choice of the user')
	const [, again]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
	test.equal(again.column, column.column, 'the same object is used each time, by which a column is edited')
	tk.sampleColumns = []
	test.deepEqual(await loadSampleColumns(tk, getGeneBlock('G1')), [], 'can be removed')
	test.end()
})

tape('loadSampleColumns() - gene chosen by the user', async test => {
	const { tk } = getTk({ expression: { G1: { 1: 1 }, G2: { 1: 2 } } })
	tk.sampleColumns = [{ kind: 'autoGene', gene: 'G2' }]
	const [inView]: any = await loadSampleColumns(tk, getGeneBlock('G2'))
	test.equal(inView.label, 'G2 TPM', 'is used when it is in view')
	const [notInView]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
	test.equal(notInView.label, 'G1 TPM', 'and otherwise the gene in view')
	test.equal(tk.sampleColumns[0].gene, 'G2', 'the choice is kept')

	const [noData]: any = await loadSampleColumns(tk, getGeneBlock('G3'))
	test.deepEqual(noData.content, { kind: 'message', message: 'No expression data' }, 'says when a gene has no data')
	test.end()
})

tape('loadSampleColumns() - continuous term', async test => {
	const term = { id: 'age', type: 'float', name: 'Age', values: { '-9': { uncomputable: true } } }
	const { tk } = getTk({ samples: { 1: { key: 5, value: 5 }, 2: { key: -9, value: -9 }, 3: { key: -1, value: -1 } } })
	tk.sampleColumns = [{ kind: 'term', tw: { $id: 'age', term, q: { mode: 'continuous' } } }]
	const [column]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
	test.equal(column.content.kind, 'bars', 'is shown as bars')
	test.deepEqual(
		[...column.content.values],
		[
			['1', 5],
			['3', -1]
		],
		'without the uncomputable value'
	)
	test.equal(column.column, tk.sampleColumns[0], 'refers to the element of tk.sampleColumns[]')
	test.end()
})

tape('loadSampleColumns() - categories', async test => {
	const term = {
		id: 'dx',
		type: 'categorical',
		name: 'Diagnosis',
		values: { a: { label: 'Type A', color: 'red' } },
		groupsetting: { disabled: false }
	}
	const { tk } = getTk({ samples: { 1: { key: 'a', value: 'a' }, 2: { key: 'b', value: 'b' } } })
	tk.sampleColumns = [{ kind: 'term', tw: { $id: 'dx', term, q: { type: 'values' } } }]
	const [{ content }]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
	test.equal(content.kind, 'cells', 'is shown as cells')
	test.deepEqual(
		content.values.get('1'),
		{ label: 'Type A', color: 'red', order: 0 },
		'label and color are those of the category'
	)
	test.equal(content.values.get('2').label, 'b', 'a category that the term does not have is named by its key')
	test.ok(content.values.get('2').color, 'and has a color')
	test.end()
})

tape('loadSampleColumns() - sample types of the rows', async test => {
	const { tk, requests } = getTk({ expression: { G1: { 1: 1 } } })
	await loadSampleColumns(tk, getGeneBlock('G1'))
	test.notOk('sampleTypes' in requests[0], 'are not given for a dataset without sample ancestry')

	tk.mds.termdbConfig.hasSampleAncestry = true
	tk.mds.termdbConfig.sampleTypes = { 1: { parent_id: null }, 2: { parent_id: 1 }, 3: { parent_id: 1 } }
	await loadSampleColumns(tk, getGeneBlock('G1'))
	test.deepEqual(
		[requests[1].sampleTypes, requests[1].sampleMapping],
		[[2, 3], 'toSampleTypes'],
		'values are mapped to the leaf sample types'
	)
	test.end()
})

tape('loadSampleColumns() - errors are in the column', async test => {
	const { tk } = getTk({ expression: { G1: { 1: 1 } } })
	tk.mds.termdb.vocabApi.getAnnotatedSampleData = async () => {
		throw 'fake failure'
	}
	const [failed]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
	test.deepEqual(failed.content, { kind: 'message', message: 'fake failure' }, 'a failed request')
	test.deepEqual(failed.genes, ['G1'], 'genes to choose from are kept')

	const region = { chr: 'chr1', start: 0, stop: 6000000 }
	const genomic = { gmmode: 'genomic', genome: { tracks: [{ __isgene: true }] }, tkarg_rglst: () => [region] }
	const [tooBig]: any = await loadSampleColumns(tk, genomic)
	test.equal(tooBig.content.message, 'Zoom in to under 5 Mb', 'a view range that is too big')
	test.end()
})

tape('loadSampleColumns() - order of categories and bins', async test => {
	const getOrder = async (term, q, keys: string[], bins?: any[]) => {
		const samples = Object.fromEntries(keys.map(key => [key, { key, value: key }]))
		const { tk } = getTk({ samples, bins })
		tk.sampleColumns = [{ kind: 'term', tw: { $id: 't', term, q } }]
		const [{ content }]: any = await loadSampleColumns(tk, getGeneBlock('G1'))
		return [...content.values].sort((a, b) => a[1].order - b[1].order).map(([id]) => id)
	}
	const term = { id: 'dx', type: 'categorical', name: 'Diagnosis', groupsetting: { disabled: false } }
	const values = { b: { label: 'B' }, a: { label: 'A' } }
	const q = { type: 'values' }
	test.deepEqual(
		await getOrder({ ...term, values }, q, ['z', 'a', 'y', 'b']),
		['b', 'a', 'y', 'z'],
		'categories are in the order of the term, before those that it does not have'
	)
	test.deepEqual(
		await getOrder({ ...term, values: { b: { order: 2 }, a: { order: 1 } } }, q, ['b', 'a']),
		['a', 'b'],
		'or in their given order'
	)
	const ageQ = { mode: 'discrete', type: 'regular-bin', bin_size: 5, first_bin: { stop: 5 } }
	const age = { id: 'age', type: 'float', name: 'Age', bins: { default: ageQ } }
	const bins = [{ name: '<5' }, { name: '5 to <10' }, { name: '10 to <15' }]
	test.deepEqual(
		await getOrder(age, ageQ, ['10 to <15', '5 to <10', '<5'], bins),
		['<5', '5 to <10', '10 to <15'],
		'bins are from low to high'
	)
	test.end()
})

tape('sortRowsByColumn()', test => {
	const rows: any[] = ['none', 'mid', 'high', 'none2', 'low', 'mid2'].map(id => ({ sampleId: id }))
	const bars = {
		kind: 'bars',
		values: new Map([
			['low', -1],
			['mid', 0],
			['mid2', 0],
			['high', 5]
		])
	}
	const sort = (content, sort?: string) =>
		sortRowsByColumn(rows, [{ column: {} }, { column: { sort }, content }] as any).map(r => r.sampleId)
	const original = rows.map(r => r.sampleId)
	test.deepEqual(sort(bars), original, 'order is kept without a column to sort by')
	test.deepEqual(
		sort(bars, 'descending'),
		['high', 'mid', 'mid2', 'low', 'none', 'none2'],
		'high to low, and samples without a value are last'
	)
	test.deepEqual(
		sort(bars, 'ascending'),
		['low', 'mid', 'mid2', 'high', 'none', 'none2'],
		'low to high, and samples without a value are also last. those of the same value keep their order'
	)
	const cells = { kind: 'cells', values: new Map([...bars.values].map(([id, order]) => [id, { order }])) }
	test.deepEqual(sort(cells, 'ascending'), sort(bars, 'ascending'), 'cells are sorted by the order of the category')
	const ranks = { kind: 'ranks', values: new Map([...bars.values].map(([id, value]) => [id, { value }])) }
	test.deepEqual(sort(ranks, 'descending'), sort(bars, 'descending'), 'ranks are sorted by the value')
	test.deepEqual(sort({ kind: 'message' }, 'ascending'), original, 'order is kept when the column has no values')
	test.deepEqual(
		rows.map(r => r.sampleId),
		original,
		'the given array is not changed'
	)
	test.end()
})

/**************** helpers ****************/

function getGeneBlock(name: string) {
	return { usegm: { name }, gmmode: 'protein' }
}

/* expression: by gene and sample. samples: annotations by sample, for a term that is not of a gene */
function getTk({ expression = {}, samples = {}, bins }: { expression?: any; samples?: any; bins?: any[] }) {
	const requests: any[] = []
	const termdbConfig: any = { queries: { geneExpression: { unit: 'TPM' } } }
	const vocabApi: any = {
		termdbConfig,
		getTwMinCopy: tw => ({ term: tw.term, q: tw.q }),
		getAnnotatedSampleData: async opts => {
			requests.push(opts)
			const [tw] = opts.terms
			const values = tw.term.gene ? expression[tw.term.gene] || {} : samples
			const data: any = { samples: {}, refs: { byTermId: { [tw.$id]: { bins } } } }
			for (const [sample, v] of Object.entries<any>(values)) {
				data.samples[sample] = { sample, [tw.$id]: tw.term.gene ? { key: v, value: v } : v }
			}
			return data
		}
	}
	const tk: any = { filterObj: { type: 'tvslst', lst: [] }, mds: { termdbConfig, termdb: { vocabApi } } }
	return { tk, requests }
}
