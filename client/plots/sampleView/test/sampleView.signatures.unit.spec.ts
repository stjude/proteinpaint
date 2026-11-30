import tape from 'tape'
import { select } from 'd3-selection'
import { TermTypeGroups } from '#shared/common.js'
import {
	getSignatureCollection,
	getSignatureData,
	getSignatureTool,
	getFullName,
	renderSignatureFace,
	renderSignatureTable
} from '../sampleView.signatures.ts'
import { getSampleTools } from '../sampleView.tiles.ts'

/*
Tests:
	getSignatureCollection(): only a numeric collection named TermTypeGroups.MUTATION_SIGNATURE
	getSampleTools(): the mutation signature tool after the drivers tool, only with the collection
	getSignatureData(): ranked by value, ties in collection order, zeros, missing and uncomputable values left out
	getSignatureData(): null for a sample with no value of any signature
	tool.load(): requests the member terms of the collection with the filter
	renderSignatureFace(): the top bars, widths by value, colors of the collection, note of the rest
	renderSignatureFace() and renderSignatureTable() of a sample of all zero values
	renderSignatureTable(): all bars, full names, values, shares, zeros; bars of the same length as on the face
	getFullName(): the Full name entry of the description of a term info
	tool.renderExpanded(): requests the definitions of the signatures that have one, once, without failing on one
*/

const collection = {
	name: TermTypeGroups.MUTATION_SIGNATURE,
	type: 'numeric',
	termIds: ['SBS1', 'SBS2', 'SBS5', 'SBS13', 'SBS18'],
	termlst: ['SBS1', 'SBS2', 'SBS5', 'SBS13', 'SBS18'].map(id => ({ id, name: id, type: 'float' })),
	propsByTermId: {
		SBS1: { color: '#60B3C2' },
		SBS2: { color: '#CD2425' },
		SBS5: { color: '#8E9779' },
		SBS13: { color: '#B12121' },
		SBS18: { color: '#838181' }
	}
}

/** values by term id, as vocabApi.getSingleSampleData() returns them */
function getValues(values: Record<string, any>) {
	const byTermId = {}
	for (const id in values) byTermId[id] = { value: values[id], term: { id, name: id, type: 'float', values: {} } }
	return byTermId
}

function getHolder() {
	return select(document.body).append('div').style('width', '230px')
}

tape('\n', function (test) {
	test.comment('-***- plots/sampleView/sampleView.signatures -***-')
	test.end()
})

tape('getSignatureCollection()', test => {
	const other = { name: 'RNA-seq Cell Types', type: 'numeric', termIds: ['HSC'] }
	test.equal(
		getSignatureCollection({ termCollections: [other, collection] }),
		collection,
		'Should find the collection named Mutation Signature'
	)
	test.equal(getSignatureCollection({ termCollections: [other] }), undefined, 'Should find none without it')
	test.equal(
		getSignatureCollection({ termCollections: [{ ...collection, type: 'categorical' }] }),
		undefined,
		'Should not use a categorical collection of that name'
	)
	test.equal(getSignatureCollection({}), undefined, 'Should find none without termCollections')
	test.end()
})

tape('getSampleTools()', test => {
	const keys = (termdbConfig: any) => getSampleTools(termdbConfig).map(t => t.key)
	test.deepEqual(
		keys({
			queries: { singleSampleMutation: { sample_id_key: 'sample_id', driverRank: true } },
			termCollections: [collection]
		}),
		['disco', 'drivers', 'mutationSignature'],
		'Should have the mutation signature tool after the drivers tool'
	)
	test.deepEqual(keys({ termCollections: [collection] }), ['mutationSignature'], 'Should not need a mutation query')
	test.deepEqual(
		keys({ termCollections: [{ ...collection, name: 'Other' }] }),
		[],
		'Should have no mutation signature tool for another collection'
	)
	test.end()
})

tape('getSignatureData()', test => {
	const byTermId = getValues({ SBS1: 82, SBS2: 0, SBS5: 184, SBS13: 82, SBS18: -9999 })
	// a special value of the term
	byTermId['SBS18'].term.values = { '-9999': { label: 'Not computed', uncomputable: true } }
	const data = getSignatureData(collection, byTermId)!
	test.deepEqual(
		data.rows.map(r => r.id),
		['SBS5', 'SBS1', 'SBS13'],
		'Should rank by value, signatures of equal value in the order of the collection'
	)
	test.deepEqual(data.rows[0], { id: 'SBS5', name: 'SBS5', value: 184, color: '#8E9779' }, 'Should have the color')
	test.deepEqual(data.zeros, ['SBS2'], 'Should list the signatures of value 0, without an uncomputable one')
	test.equal(data.total, 348, 'Should sum the values')

	const partial = getSignatureData(collection, { ...getValues({ SBS1: '0.25' }), SBS9: { value: 5 } })!
	test.deepEqual(
		partial.rows.map(r => [r.id, r.value]),
		[['SBS1', 0.25]],
		'Should convert a string value and leave out a term outside the collection'
	)
	test.equal(getSignatureData(collection, {}), null, 'Should be null for a sample with no signature value')
	test.end()
})

tape('tool.load()', async test => {
	const filter = { type: 'tvslst', join: '', in: true, lst: [] }
	const calls: any[] = []
	const vocabApi = {
		getSingleSampleData: async (opts: any) => {
			calls.push(opts)
			if (opts.sampleId === 1) return getValues({ SBS1: 10, SBS5: 20 })
			if (opts.sampleId === 2) return { error: 'not found' }
			throw `unexpected sampleId ${opts.sampleId}`
		}
	}
	const ctx: any = { app: { vocabApi }, filter }
	const tool = getSignatureTool(collection)
	const data = await tool.load([{ sampleId: 1, sampleName: 'S1' }], ctx)
	test.deepEqual(
		calls[0],
		{ sampleId: 1, term_ids: collection.termIds, filter },
		'Should request the member terms of the collection with the filter'
	)
	test.deepEqual(
		data?.rows.map(r => r.id),
		['SBS5', 'SBS1'],
		'Should load the ranked signatures'
	)
	try {
		await tool.load([{ sampleId: 2, sampleName: 'S2' }], ctx)
		test.fail('Should throw an error response')
	} catch (e) {
		test.equal(e, 'not found', 'Should throw an error response')
	}
	test.end()
})

tape('renderSignatureFace()', test => {
	const termIds = Array.from({ length: 10 }, (_, i) => 'SBS' + (i + 1))
	const many = {
		...collection,
		termIds,
		propsByTermId: Object.fromEntries(termIds.map(id => [id, { color: '#1f77b4' }]))
	}
	const values = Object.fromEntries(termIds.map((id, i) => [id, (i + 1) * 10]))
	const data = getSignatureData(many, getValues(values))!
	const holder = getHolder()
	renderSignatureFace(holder, data)
	const rows = holder.selectAll('[data-testid="sjpp-sampleview-signatures-row"]').nodes() as HTMLElement[]
	test.equal(rows.length, 8, 'Should show 8 bars on the face')
	test.equal(rows[0].textContent, 'SBS10100', 'Should show the most abundant signature first, with its value')
	test.equal(rows[0].title, 'SBS10: 100 (18.2%)', 'Should show the value and the share in the tooltip')
	const bars = holder.selectAll('[data-testid="sjpp-sampleview-signatures-bar"]').nodes() as HTMLElement[]
	test.equal(bars[0].getBoundingClientRect().width, 110, 'Should draw the greatest value as the longest bar')
	test.equal(bars[1].getBoundingClientRect().width, 99, 'Should draw a bar by its value')
	test.ok(
		rows.every(r => r.getBoundingClientRect().right <= holder.node()!.getBoundingClientRect().right),
		'Should fit the rows in the width of a card'
	)
	test.equal(bars[0].style.background, 'rgb(31, 119, 180)', 'Should color a bar by the signature')
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-signatures-more"]').text(),
		'+2 more, click to see all',
		'Should note the signatures beyond the face'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a sample of all zero values', test => {
	const data = getSignatureData(collection, getValues({ SBS1: 0, SBS5: 0 }))!
	test.deepEqual(data.rows, [], 'Should have no bars')
	const holder = getHolder()
	renderSignatureFace(holder, data)
	test.equal(
		holder.text(),
		'No signature has a value above 0 in this sample',
		'Should tell that no signature has a value on the face'
	)
	const expanded = getHolder()
	renderSignatureTable(expanded, data)
	test.equal(
		expanded.select('[data-testid="sjpp-sampleview-signatures-zeros"]').text(),
		'Value 0: SBS1, SBS5',
		'Should list the signatures of value 0'
	)
	if (test['_ok']) {
		holder.remove()
		expanded.remove()
	}
	test.end()
})

tape('renderSignatureTable()', test => {
	const data = getSignatureData(collection, getValues({ SBS1: 0.25, SBS2: 0, SBS5: 300, SBS13: 1200, SBS18: 0 }))!
	const fullNames = new Map([
		['SBS13', 'Activity of APOBEC family of cytidine deaminases'],
		['SBS5', 'Unknown (clock-like signature)']
	])
	const holder = getHolder().style('width', '900px')
	renderSignatureTable(holder, data, fullNames)
	const texts = (id: string) =>
		(holder.selectAll(`[data-testid="sjpp-sampleview-signatures-${id}"]`).nodes() as HTMLElement[]).map(
			n => n.textContent
		)
	test.deepEqual(
		texts('fullname'),
		['Activity of APOBEC family of cytidine deaminases', 'Unknown (clock-like signature)', ''],
		'Should show the full name of each signature that has one'
	)
	const rows = holder.selectAll('[data-testid="sjpp-sampleview-signatures-row"]').nodes() as HTMLElement[]
	const cells = rows[0].querySelectorAll('td')
	const bar = rows[0].querySelector('[data-testid="sjpp-sampleview-signatures-bar"]')!
	test.ok(
		cells[1].getBoundingClientRect().right <= bar.getBoundingClientRect().left,
		'Should show the full name left of the bar'
	)
	test.equal(
		rows[0].title,
		'SBS13, Activity of APOBEC family of cytidine deaminases: 1,200 (80.0%)',
		'Should show the full name in the tooltip'
	)
	test.equal(rows[2].title, 'SBS1: 0.25 (<0.1%)', 'Should show the name only of a signature without a full name')
	test.deepEqual(texts('value'), ['1,200', '300', '0.25'], 'Should show all the values, the greatest first')
	test.deepEqual(texts('share'), ['80.0%', '20.0%', '<0.1%'], 'Should show the share of each')
	test.deepEqual(texts('zeros'), ['Value 0: SBS2, SBS18'], 'Should list the signatures of value 0')

	const face = getHolder()
	renderSignatureFace(face, data)
	const widths = (h: any) =>
		(h.selectAll('[data-testid="sjpp-sampleview-signatures-bar"]').nodes() as HTMLElement[]).map(
			n => n.getBoundingClientRect().width
		)
	test.deepEqual(widths(holder), widths(face), 'Should draw the bars of the same length as on the face')
	test.deepEqual(widths(holder).slice(0, 2), [110, 27.5], 'Should draw the bars by value')
	if (test['_ok']) {
		holder.remove()
		face.remove()
	}
	test.end()
})

tape('getFullName()', test => {
	const info = (description: any) => ({ terminfo: { id: 'SBS1', description } })
	const link = { label: 'Link', value: '<a href="https://cancer.sanger.ac.uk/signatures/sbs/sbs1/">sbs1</a>' }
	test.equal(
		getFullName(info([{ label: 'Full name', value: 'Spontaneous deamination of 5-methylcytosine' }, link])),
		'Spontaneous deamination of 5-methylcytosine',
		'Should find the Full name entry'
	)
	test.equal(getFullName(info([{ label: ' full Name ', value: ' Artefact ' }])), 'Artefact', 'Should trim')
	test.equal(getFullName(info([link])), undefined, 'Should have none without a Full name entry')
	test.equal(getFullName(info([{ label: 'Full name', value: ' ' }])), undefined, 'Should have none of a blank value')
	test.equal(getFullName({ terminfo: undefined }), undefined, 'Should have none of a term without a definition')
	test.end()
})

tape('tool.renderExpanded()', async test => {
	const byTermId = getValues({ SBS1: 10, SBS5: 30, SBS13: 20 })
	for (const id of ['SBS1', 'SBS5']) byTermId[id].term.hashtmldetail = true
	const data = getSignatureData(collection, byTermId)!
	const requested: string[] = []
	const vocabApi = {
		getTermInfo: async (id: string) => {
			requested.push(id)
			if (id == 'SBS5') return { terminfo: { description: [{ label: 'Full name', value: 'Unknown (clock-like)' }] } }
			if (id == 'SBS1') throw 'server error'
			throw `unexpected term ${id}`
		}
	}
	const ctx: any = { app: { vocabApi } }
	const tool = getSignatureTool(collection)
	const sample = { sampleId: 1, sampleName: 'S1' }
	const holder = getHolder().style('width', '900px')
	await tool.renderExpanded(holder, data, [sample], ctx, sample)
	test.deepEqual(requested.sort(), ['SBS1', 'SBS5'], 'Should request the definitions of the signatures that have one')
	test.deepEqual(
		(holder.selectAll('[data-testid="sjpp-sampleview-signatures-fullname"]').nodes() as HTMLElement[]).map(
			n => n.textContent
		),
		['Unknown (clock-like)', '', ''],
		'Should show the full names that loaded, and the rows of a failed request'
	)
	holder.selectAll('*').remove()
	await tool.renderExpanded(holder, data, [sample], ctx, sample)
	test.equal(requested.length, 2, 'Should not request the definitions again when the tile reopens')
	if (test['_ok']) holder.remove()
	test.end()
})
