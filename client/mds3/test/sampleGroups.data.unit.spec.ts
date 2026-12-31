import tape from 'tape'
import { getRank, groupRows, loadDivideBy, rankAutoGene } from '../sampleGroups.data'
import { copyDivideBy, getDivideBy, validateDivideBy } from '../sampleGroups'

/*
test sections:

getDivideBy(), copyDivideBy() and validateDivideBy()
loadDivideBy()
loadDivideBy() - without groups
groupRows()
getRank()
rankAutoGene()
*/

tape('\n', test => {
	test.comment('-***- mds3/sampleGroups.data unit -***-')
	test.end()
})

tape('getDivideBy(), copyDivideBy() and validateDivideBy()', test => {
	const tk: any = { mds: { termdbConfig: {} } }
	test.deepEqual(getDivideBy(tk), { kind: 'none' }, 'no term by default')
	const tw = { id: 'dx', q: { mode: 'discrete' } }
	tk.mds.termdbConfig.mds3tkBySample = { divideBy: tw }
	test.deepEqual(getDivideBy(tk), { kind: 'term', tw }, 'the term of the dataset')
	test.equal(copyDivideBy(tk), undefined, 'which is not copied')

	tk.sampleDivideBy = { kind: 'none' }
	test.deepEqual(getDivideBy(tk), { kind: 'none' }, 'it can be removed')
	test.deepEqual(copyDivideBy(tk), { kind: 'none' }, 'which is copied')

	tk.sampleDivideBy = { kind: 'term', tw: { term: { id: 'sex' }, q: {}, getMinCopy: () => {} } }
	test.deepEqual(
		copyDivideBy(tk),
		{ kind: 'term', tw: { term: { id: 'sex' }, q: {}, isAtomic: true } },
		'another term is copied without its methods'
	)

	test.doesNotThrow(() => validateDivideBy(tk), 'a valid object')
	test.doesNotThrow(() => validateDivideBy({}), 'or none')
	test.throws(() => validateDivideBy({ sampleDivideBy: { tw } }), /unknown kind/, 'kind is required')
	test.throws(() => validateDivideBy({ sampleDivideBy: { kind: 'term' } }), /tw missing/, 'and the tw of a term')
	test.end()
})

tape('loadDivideBy()', async test => {
	const { tk, requests } = getTk({ 1: { key: 'b' }, 2: { key: 'a' } })
	test.deepEqual(await loadDivideBy(tk), { kind: 'none' }, 'no term')
	test.equal(requests.length, 0, 'nothing is requested')

	tk.sampleDivideBy = { kind: 'term', tw: { $id: 'dx', term, q: { type: 'values' } } }
	const loaded: any = await loadDivideBy(tk)
	test.equal(loaded.kind, 'groups', 'a categorical term has groups')
	test.equal(loaded.label, 'Diagnosis', 'named by the term')
	test.deepEqual(
		[...loaded.values],
		[
			['1', { label: 'B', color: 'red', order: 1 }],
			['2', { label: 'A', color: 'blue', order: 0 }]
		],
		'has the group by sample id'
	)
	test.equal(requests[0].filter, tk.filterObj, 'the filter of the track is used')
	test.end()
})

tape('loadDivideBy() - without groups', async test => {
	const load = async (samples, tw) => {
		const { tk } = getTk(samples)
		tk.sampleDivideBy = { kind: 'term', tw }
		const { kind, message }: any = await loadDivideBy(tk)
		return [kind, message]
	}
	const age = { $id: 'age', term: { id: 'age', type: 'float', name: 'Age' }, q: { mode: 'continuous' } }
	test.deepEqual(
		await load({ 1: { key: 5, value: 5 } }, age),
		['failed', 'The variable does not have groups'],
		'a continuous term'
	)
	const dx = { $id: 'dx', term, q: { type: 'values' } }
	test.deepEqual(await load({}, dx), ['failed', 'No data'], 'no sample is annotated')
	const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [i, { key: 'k' + i }]))
	test.deepEqual(await load(many, dx), ['failed', 'Too many groups (201)'], 'too many groups')
	test.end()
})

tape('groupRows()', test => {
	const rows = getRows('x', '3', '2', '1', '4')
	const groups: any = groupRows(rows, getGroups({ 1: 'a', 2: 'b', 3: 'b', 4: 'a', notInView: 'b' }, ['c', 'b', 'a']))
	test.deepEqual(
		groups.map(g => [g.label, g.rows.map(r => r.sampleId), g.total]),
		[
			['b', ['3', '2'], 3],
			['a', ['1', '4'], 2],
			['Not annotated', ['x'], undefined]
		],
		'groups are in the order of the term, with rows in the order given. samples without a group are last'
	)
	test.deepEqual(groupRows([], getGroups({ 1: 'a' }, ['a'])), [], 'no groups without rows')
	test.end()
})

tape('getRank()', test => {
	const sorted = [1, 2, 2, 3, 4, 5, 6, 7, 8, 9]
	test.deepEqual(
		[1, 2, 3, 8, 9].map(v => getRank(v, sorted)),
		[0, 10, 30, 80, 100],
		'is from 0 for the lowest value to 100 for the highest'
	)
	test.equal(getRank(1, [0, 1, 2]), 34, 'is rounded up')
	test.equal(getRank(0, [0, 0, 0]), 0, 'is that of the lowest one for the same values')
	test.end()
})

tape('rankAutoGene()', test => {
	const values = new Map([1, 2, 3, 4, 5].map(i => ['a' + i, i]))
	values.set('b1', 100)
	values.set('x', 50)
	const content = { kind: 'bars', values, unit: 'TPM' }
	const gene: any = { kind: 'autoGene', column: {}, gene: 'G1', genes: ['G1'], label: 'G1 TPM', content }
	const term: any = { kind: 'term', column: {}, label: 'G2 TPM', content }
	const membership = Object.fromEntries([...values.keys()].filter(id => id != 'x').map(id => [id, id[0]]))
	const divideBy = getGroups({ ...membership, a6: 'a' }, ['a', 'b'])

	const columns = [gene, term]
	test.equal(rankAutoGene(columns, { kind: 'none' }), columns, 'columns are not changed without groups')
	const [ranked, other]: any = rankAutoGene(columns, divideBy)
	test.equal(other, term, 'or when added by the user')
	test.equal(ranked.label, 'G1 rank', 'the column of the gene in view is named as rank')
	test.equal(ranked.content.valueLabel, 'G1 TPM', 'and has the name of the values')
	test.equal(ranked.column, gene.column, 'and is still that of tk.sampleColumns[]')
	const get = id => ranked.content.values.get(id)
	test.deepEqual(
		['a1', 'a2', 'a5'].map(id => get(id).rank),
		[0, 20, 100],
		'ranks are among the samples of the group'
	)
	test.deepEqual(
		get('a2'),
		{ kind: 'ranked', rank: 20, value: 2, group: 'a', sampleCount: 5 },
		'and with the number of samples in the group that have expression'
	)
	test.deepEqual(
		get('b1'),
		{ kind: 'tooFew', value: 100, group: 'b', sampleCount: 1 },
		'no rank with less than 5 samples'
	)
	test.deepEqual(get('x'), { kind: 'noGroup', value: 50 }, 'or without a group')
	test.equal(get('a6'), undefined, 'a sample without expression has no value')

	const message: any = { ...gene, content: { kind: 'message', message: 'No gene in view' } }
	test.equal(rankAutoGene([message], divideBy)[0], message, 'a message is kept')
	test.end()
})

/**************** helpers ****************/

const term = {
	id: 'dx',
	type: 'categorical',
	name: 'Diagnosis',
	values: { a: { label: 'A', color: 'blue' }, b: { label: 'B', color: 'red' } },
	groupsetting: { disabled: false }
}

function getRows(...ids: string[]): any[] {
	return ids.map(id => ({ sampleId: id, sampleName: id, items: [], laneCount: 1 }))
}

/* membership: name of the group by sample id. order: of the names */
function getGroups(membership: { [id: string]: string }, order: string[]): any {
	const values = new Map(
		Object.entries(membership).map(([id, name]) => [id, { label: name, color: 'red', order: order.indexOf(name) }])
	)
	return { kind: 'groups', tw: {}, label: 'Diagnosis', values }
}

function getTk(samples: { [id: string]: any }) {
	const requests: any[] = []
	const vocabApi: any = {
		termdbConfig: {},
		getTwMinCopy: tw => ({ term: tw.term, q: tw.q }),
		getAnnotatedSampleData: async opts => {
			requests.push(opts)
			const { $id } = opts.terms[0]
			const entries = Object.entries(samples).map(([sample, v]) => [sample, { sample, [$id]: v }])
			return { samples: Object.fromEntries(entries), refs: { byTermId: { [$id]: {} } } }
		}
	}
	const tk: any = { filterObj: { type: 'tvslst', lst: [] }, mds: { termdbConfig: {}, termdb: { vocabApi } } }
	return { tk, requests }
}
