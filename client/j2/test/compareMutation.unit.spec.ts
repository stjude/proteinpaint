import tape from 'tape'
import { select } from 'd3-selection'
import { dtfusionrna, dtsnvindel, dtsv, mclass } from '#shared/common.js'
import { mayAddCompareMutationButton, getAlterationRequest, makeSampleRows } from '../compareMutation'

/**
 * Tests
 *   - mayAddCompareMutationButton: a button for a track of the samples of a dataset that has alterations and lists
 *     the samples of an alteration; none for a dataset without either, for custom junctions, for a track of one
 *     sample, or for a track that tests two groups
 *   - mayAddCompareMutationButton: on a click the table of the samples takes the place of the button, with the
 *     alterations of a sample in one cell, a mutation by its name and consequence, a sv by its two ends in the sample
 *   - mayAddCompareMutationButton: a failed request is shown in place of the table
 *   - getAlterationRequest: of the regions in view and the samples of the track, within the dataset's cnv cutoffs
 *   - makeSampleRows: a row per sample with the junction, those with an alteration first; an alteration that was
 *     not requested or returned is described by its id
 */

const junctionTerm = { type: 'junction', name: 'chr1:101-200 (+)', chr: 'chr1', start: 100, stop: 199, strand: '+' }

// a block of one region, without subpanels
const block: any = {
	genome: { name: 'hg38' },
	subpanels: [],
	regionspace: 10,
	tkarg_rglst: () => [{ chr: 'chr1', start: 50, stop: 500, width: 800 }]
}

// a track of the samples of a dataset with these queries, that lists the samples of an alteration
function getTk(queries: object, more = {}): any {
	const termdbConfig = { queries: { junction: {}, ...queries }, variant2samples: {} }
	return { dslabel: 'T', subpanels: [], termdbConfig, ...more }
}

// alterations as the mutation track gets them, by id
const missense = {
	ssm_id: 'chr1__149__C__T',
	dt: dtsnvindel,
	chr: 'chr1',
	pos: 149,
	ref: 'C',
	alt: 'T',
	mname: 'G12D',
	class: 'M'
}
// a sv with its ends of all the samples with it: the other end is at a different position by sample
const sv = {
	ssm_id: `${dtsv}__chr1__150__+__0__chr2`,
	dt: dtsv,
	chr: 'chr1',
	pos: 150,
	mname: 'chr2',
	class: 'SV',
	pairlst: [
		{ a: { chr: 'chr1', pos: 150, strand: '+' }, b: { chr: 'chr2', breakpoints: [{ pos: 900 }, { pos: 950 }] } }
	]
}
const ssmId2alteration: Map<string, any> = new Map([missense, sv].map(m => [m.ssm_id, m]))
// a copy number change is not requested: known by its id
const lossId = 'chr1__100__2100__CNV_loss__-0.5__7'
// the two ends of the sv in a sample
const svPairOfSample = { a: { chr: 'chr1', pos: 150, strand: '+' }, b: { chr: 'chr2', pos: 900, strand: '-' } }

const testid = 'sjpp-junction-comparemutation'

tape('\n', test => {
	test.comment('-***- j2/compareMutation -***-')
	test.end()
})

tape('mayAddCompareMutationButton: a button for a track of a dataset that has alterations', test => {
	const holder = select('body').append('div')
	const add = tk => {
		const div = holder.append('div')
		mayAddCompareMutationButton(div, junctionTerm, tk, block)
		return div.select(`[data-testid="${testid}"]`)
	}
	for (const query of ['snvindel', 'cnv', 'svfusion', 'itd']) {
		const button = add(getTk({ [query]: {} }))
		test.ok(button.node() instanceof HTMLButtonElement, `a button for a dataset with ${query}`)
		test.equal(button.text(), 'Compare mutation', 'named Compare mutation')
	}
	test.equal(add(getTk({})).size(), 0, 'no button for a dataset without alterations')
	{
		const tk = getTk({ snvindel: {} })
		delete tk.termdbConfig.variant2samples
		test.equal(add(tk).size(), 0, 'no button for a dataset that does not list the samples of an alteration')
	}
	test.equal(add({ custom_data: [], subpanels: [] }).size(), 0, 'no button for custom junctions')
	test.equal(add(getTk({ snvindel: {} }, { sampleName: 'S1' })).size(), 0, 'no button for a track of one sample')
	test.equal(add(getTk({ snvindel: {} }, { groupTw: {} })).size(), 0, 'no button for a track that tests two groups')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('mayAddCompareMutationButton: on a click the table takes the place of the button', async test => {
	const holder = select('body').append('div')
	const requests: any[] = []
	const getSamples = async (term, alterationRequest) => {
		requests.push({ term, alterationRequest })
		return {
			sample2readCount: new Map([
				['S1', 8],
				['S2', 30],
				['S3', 5]
			]),
			sample2altered: new Map([
				['S3', { ssm_id_lst: [missense.ssm_id, lossId, sv.ssm_id], _pairArray: [[svPairOfSample]] }],
				['S9', { ssm_id_lst: [missense.ssm_id] }]
			]),
			ssmId2alteration
		}
	}
	mayAddCompareMutationButton(holder, junctionTerm, getTk({ snvindel: {}, cnv: {} }), block, getSamples)
	const button: any = holder.select(`[data-testid="${testid}"]`).node()
	button.click()
	// the click handler awaits the samples, then renders
	await new Promise(resolve => setTimeout(resolve, 0))

	test.equal(holder.select(`[data-testid="${testid}"]`).size(), 0, 'the button is removed')
	test.deepEqual(
		[requests.length, requests[0].term, requests[0].alterationRequest.rglst[0].chr],
		[1, junctionTerm, 'chr1'],
		'the samples are requested once, of the junction and the regions in view'
	)
	test.equal(
		holder.select(`[data-testid="${testid}-summary"]`).text(),
		'3 samples have this junction; 1 of them has an alteration in chr1:51-500.',
		'the summary counts the samples with the junction and those of them with an alteration'
	)
	const table = holder.select(`[data-testid="${testid}-table"]`)
	const header = table
		.selectAll('thead th')
		.nodes()
		// a sortable column has the sort button after its label
		.map((th: any) => th.textContent.replace('⇵', '').trim())
		.filter(Boolean)
	test.deepEqual(header, ['Sample', 'Read count', 'Alteration'], 'the alterations of all types are in one column')
	const cells = table
		.selectAll('tbody tr')
		.nodes()
		.map((tr: any) => [...tr.querySelectorAll('td')])
	test.deepEqual(
		cells.map(tds => tds[1].textContent),
		['S3', 'S2', 'S1'],
		'a row per sample with the junction, not of a sample without it'
	)
	const entries: any[] = [...cells[0][3].children]
	test.equal(entries.length, 3, 'the cell of a sample has an entry per alteration')
	const [mname, consequence]: any[] = [...entries[0].children]
	test.deepEqual(
		[mname.textContent, consequence.textContent, consequence.style.color],
		['G12D', 'MISSENSE', select(document.createElement('span')).style('color', mclass.M.color).style('color')],
		'a mutation by its name and its consequence, in the color of the consequence'
	)
	test.equal(entries[1].textContent, 'Copy number loss -0.5 (2.0 Kb)', 'a copy number change by its value and length')
	test.equal(
		entries[2].textContent,
		'Structural variationchr1:151 forward > chr2:901 reverse',
		'a sv by its two ends in the sample, not those of all the samples with it'
	)
	test.equal(cells[1][3].children.length, 0, 'the cell of a sample without alteration is empty')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('mayAddCompareMutationButton: a failed request is shown in place of the table', async test => {
	const holder = select('body').append('div')
	const getSamples = async () => {
		throw new Error('no junction data')
	}
	// the error is also logged: keep it out of the test output
	const consoleError = console.error
	console.error = () => {}
	try {
		mayAddCompareMutationButton(holder, junctionTerm, getTk({ snvindel: {} }), block, getSamples)
		const button: any = holder.select(`[data-testid="${testid}"]`).node()
		button.click()
		await new Promise(resolve => setTimeout(resolve, 0))
	} finally {
		console.error = consoleError
	}
	test.equal(
		holder.select(`[data-testid="${testid}-error"]`).text(),
		'Error: no junction data',
		'the error takes the place of Loading...'
	)
	test.equal(holder.select(`[data-testid="${testid}-table"]`).size(), 0, 'and no table is shown')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('getAlterationRequest: of the regions in view and the samples of the track', test => {
	{
		const par = getAlterationRequest(getTk({ snvindel: {} }), block)
		test.deepEqual([par.genome, par.dslabel], ['hg38', 'T'], 'of the dataset of the track')
		test.deepEqual(
			par.rglst.map(r => [r.chr, r.start, r.stop]),
			[['chr1', 50, 500]],
			'in the regions in view'
		)
		test.deepEqual(
			[par.filter0, par.filterObj, par.cnvMaxLength, par.cnvGainCutoff, par.cnvLossCutoff],
			[undefined, undefined, undefined, undefined, undefined],
			'without a filter or cnv cutoff when the track and the dataset have none'
		)
	}
	{
		const filterObj = { type: 'tvslst', lst: [{ type: 'tvs' }] }
		const cnv = { cnvMaxLength: 2000000, cnvGainCutoff: 0.2, cnvLossCutoff: -0.2 }
		const par = getAlterationRequest(getTk({ cnv }, { filter0: { op: 'and' }, filterObj }), block)
		test.deepEqual([par.filter0, par.filterObj], [{ op: 'and' }, filterObj], 'of the samples of the track')
		test.deepEqual(
			[par.cnvMaxLength, par.cnvGainCutoff, par.cnvLossCutoff],
			[2000000, 0.2, -0.2],
			'within the cnv cutoffs of the dataset'
		)
	}
	{
		const par = getAlterationRequest(getTk({ snvindel: {} }, { filterObj: { type: 'tvslst', lst: [] } }), block)
		test.equal(par.filterObj, undefined, 'an empty filter is left out')
	}
	{
		// the view of a gene, where the mutation track requests by isoform
		const geneBlock = {
			...block,
			usegm: { name: 'G', isoform: 'NM_1' },
			gmmode: 'protein',
			rglst: [{ chr: 'chr1', start: 50, stop: 500, width: 800 }],
			startidx: 0,
			stopidx: 0
		}
		const par = getAlterationRequest(getTk({ snvindel: {} }), geneBlock)
		test.deepEqual(
			[par.isoform, par.gene, par.rglst.length],
			[undefined, undefined, 1],
			'in the view of a gene, the request is by region and not by isoform'
		)
	}
	test.end()
})

tape('makeSampleRows: a row per sample with the junction, those with an alteration first', test => {
	const samples = {
		sample2readCount: new Map([
			['none', 50],
			['fewReads', 5],
			['manyReads', 20]
		]),
		sample2altered: new Map([
			['fewReads', { ssm_id_lst: [missense.ssm_id, sv.ssm_id], _pairArray: [[svPairOfSample]] }],
			// alterations that were not requested or returned: known by their ids
			[
				'manyReads',
				{
					ssm_id_lst: ['chr1__160__GA__G', 'chr1__300__1300__CNV_amp__0.7__3', `${dtfusionrna}__chr1__150__+__0__A-B`]
				}
			],
			['withoutJunction', { ssm_id_lst: [missense.ssm_id] }]
		]),
		ssmId2alteration
	}
	const sampleRows = makeSampleRows(samples)
	test.deepEqual(
		sampleRows.map(r => r.row.map(cell => cell.value)),
		[
			['manyReads', 20, 'chr1:161 GA>G; Copy number gain 0.7 (1.0 Kb); Fusion transcript A-B'],
			['fewReads', 5, 'G12D MISSENSE; Structural variation chr2'],
			['none', 50, '']
		],
		'the samples with an alteration are first, of each those with more reads; a sample without the junction has no row'
	)
	test.deepEqual(
		sampleRows.map(r => r.alterations.length),
		[3, 2, 0],
		'each row has the alterations of its sample to show in the cell'
	)
	test.deepEqual(
		sampleRows.map(r => r.alterations.map(m => m.pair)),
		[[undefined, undefined, undefined], [undefined, svPairOfSample], []],
		'a sv or fusion is with its two ends in the sample, when the sample has them'
	)
	test.end()
})
