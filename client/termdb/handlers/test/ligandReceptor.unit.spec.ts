import tape from 'tape'
import { select } from 'd3-selection'
import { SearchHandler, canPair, featureMatches, makeLigandReceptorTerm } from '../ligandReceptor.ts'
import { LIGAND_RECEPTOR } from '#types'

/*
Tests:
	canPair(): a lineage that has subtypes does not pair with a subtype
	featureMatches(): by label, id or pathway
	makeLigandReceptorTerm(): the id and name of a term
	init() tells when the dataset has no matrix
	init() lists each lineage followed by its subtypes, and waits for a sender and a receiver
	init() shows no choice of feature type for a dataset with one
	a cell group that cannot pair with the one chosen in the other dropdown is disabled
	choosing a sender and a receiver lists the features, each as a button
	the feature type is requested as chosen, and interactions are listed with their pathway
	the search box hides the features that do not match
	clicking a feature gives its term to the callback
	a term is of the chosen sample types
	a pair without features, a failed request and a late response
*/

/*************************
 reusable helper functions
**************************/

/** T has subtypes; M has no label */
const groups = [
	{ name: 'T', label: 'T cells' },
	{ name: 'B', label: 'B cells' },
	{ name: 'M' },
	{ name: 'Treg', parent: 'T', label: 'Regulatory T cells' },
	{ name: 'Th', parent: 'T' }
]

function getTermdbConfig(LR: any = {}) {
	return {
		queries: {
			singleCell: {
				LR: {
					valueLabel: 'Communication probability',
					groups,
					featureTypes: ['interaction', 'pathway', 'aggregate'],
					...LR
				}
			}
		}
	}
}

const pathways = [
	{ feature: 'MIF', samples: 20, detected: 15 },
	{ feature: 'BAFF', samples: 20, detected: 4 }
]
/** more than the list shows without a search box */
const interactions = Array.from({ length: 12 }, (_, i) => ({
	feature: `L${i}_R${i}`,
	name: `L${i} - R${i}`,
	pathway: i < 3 ? 'MIF' : 'BAFF',
	samples: 20,
	detected: 12 - i
}))

type Setup = {
	handler: SearchHandler
	holder: any
	/** the bodies of the requests of the feature list */
	requests: any[]
	/** the term wrappers given to the callback */
	selected: any[]
	sender: any
	receiver: any
}

/** a handler in a holder on the page, with the route replaced by respond() */
async function setup(
	test,
	termdbConfig: any = getTermdbConfig(),
	respond: (body: any) => any = body => ({ features: body.featureType == 'interaction' ? interactions : pathways })
): Promise<Setup> {
	const holder = select('body').append('div')
	// what a test renders stays on the page when the test fails
	test.teardown(() => {
		if (test._ok) holder.remove()
	})
	const handler = new SearchHandler()
	const requests: any[] = []
	const selected: any[] = []
	handler.fetchFeatures = async body => {
		requests.push(body)
		return respond(body)
	}
	await handler.init({
		holder,
		app: { vocabApi: { termdbConfig, vocab: { genome: 'hg38-test', dslabel: 'TermdbTest' } } },
		callback: tw => selected.push(tw)
	})
	return {
		handler,
		holder,
		requests,
		selected,
		sender: holder.select('[data-testid="sjpp-lr-sender"]'),
		receiver: holder.select('[data-testid="sjpp-lr-receiver"]')
	}
}

/** lets the response of a request, which a fake gives at once, be shown */
const shown = () => new Promise(resolve => setTimeout(resolve, 0))

/** chooses a cell group in a dropdown as a user does */
async function choose(dropdown, group: string) {
	dropdown.property('value', group)
	dropdown.node().dispatchEvent(new Event('change'))
	await shown()
}

const getFeatures = holder => holder.select('[data-testid="sjpp-lr-features"]')
const getRows = holder => getFeatures(holder).selectAll('.sjpp-lr-feature').nodes() as HTMLElement[]
const isShown = (row: HTMLElement) => row.style.display != 'none'
const optionValues = dropdown => (dropdown.selectAll('option').nodes() as HTMLOptionElement[]).map(o => o.value)
const disabledGroups = dropdown =>
	(dropdown.selectAll('option').nodes() as HTMLOptionElement[]).filter(o => o.disabled).map(o => o.value)

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- termdb/handlers/ligandReceptor -***-')
	test.end()
})

tape('canPair(): a lineage that has subtypes does not pair with a subtype', test => {
	test.ok(canPair('T', 'B', groups), 'should pair two lineages, one with subtypes')
	test.ok(canPair('T', 'T', groups), 'should pair a lineage that has subtypes with itself')
	test.ok(canPair('Treg', 'Th', groups), 'should pair two subtypes')
	test.ok(canPair('Treg', 'B', groups), 'should pair a subtype with a lineage that has none')
	test.ok(canPair('B', 'Treg', groups), 'should pair them in the other direction too')
	test.notOk(canPair('T', 'Treg', groups), 'should not pair a lineage that has subtypes with its subtype')
	test.notOk(canPair('Treg', 'T', groups), 'should not pair them in the other direction either')
	test.end()
})

tape('featureMatches(): by label, id or pathway', test => {
	const f = { feature: 'MIF_CD74_CD44', name: 'MIF - (CD74+CD44)', pathway: 'Macrophage MIF', samples: 5, detected: 2 }
	test.ok(featureMatches(f, '', {}), 'should match every feature without a text')
	test.ok(featureMatches(f, '(cd74', {}), 'should match the label')
	test.ok(featureMatches(f, 'cd74_cd44', {}), 'should match the id')
	test.ok(featureMatches(f, 'macrophage', {}), 'should match the pathway')
	test.notOk(featureMatches(f, 'baff', {}), 'should not match another text')
	test.ok(
		featureMatches({ feature: 'count', samples: 5, detected: 2 }, 'number', {}),
		'should match a total by its label'
	)
	test.end()
})

tape('makeLigandReceptorTerm(): the id and name of a term', test => {
	const LR = getTermdbConfig().queries.singleCell.LR
	const pathway = makeLigandReceptorTerm({ source: 'T', target: 'M', featureType: 'pathway', feature: 'MIF' }, LR)
	test.deepEqual(
		pathway,
		{
			type: LIGAND_RECEPTOR,
			source: 'T',
			target: 'M',
			featureType: 'pathway',
			feature: 'MIF',
			name: 'T cells → M, MIF pathway',
			id: 'pathway|T|M|MIF'
		},
		'should make the term of a pathway'
	)
	const interaction = makeLigandReceptorTerm(
		{ source: 'T', target: 'M', featureType: 'interaction', feature: 'MIF_CD74_CD44' },
		LR,
		'MIF - (CD74+CD44)'
	)
	test.equal(interaction.name, 'T cells → M, MIF - (CD74+CD44)', 'should name an interaction by its label')
	test.equal(interaction.id, 'interaction|T|M|MIF_CD74_CD44', 'should keep the id of the interaction in the term id')
	const subset = makeLigandReceptorTerm(
		{ source: 'T', target: 'M', featureType: 'aggregate', feature: 'count' },
		LR,
		undefined,
		{ sampleTypes: [2], sampleTypeLabel: 'Relapse' }
	)
	test.deepEqual(subset.sampleTypes, [2], 'should set the chosen sample types')
	test.equal(subset.name, 'T cells → M, number of interactions (Relapse)', 'should name the chosen sample types')
	test.throws(
		() => makeLigandReceptorTerm({ source: 'T', target: 'M', featureType: 'aggregate', feature: 'MIF' }, LR),
		/must be 'count' or 'weight'/,
		'should not make a term that is not valid'
	)
	test.end()
})

tape('init() tells when the dataset has no matrix', async test => {
	const { holder, requests } = await setup(test, getTermdbConfig({ featureTypes: [] }))
	test.ok(holder.text().includes('no cell-cell communication data'), 'should tell that there is nothing to choose')
	test.equal(holder.selectAll('select').size(), 0, 'should not show the dropdowns')
	test.equal(requests.length, 0, 'should not request features')
	test.end()
})

tape('init() lists each lineage followed by its subtypes, and waits for a sender and a receiver', async test => {
	const { holder, requests, sender, receiver } = await setup(test)
	for (const dropdown of [sender, receiver]) {
		test.deepEqual(
			optionValues(dropdown),
			['', 'T', 'Treg', 'Th', 'B', 'M'],
			`should list the groups in the ${dropdown.attr('aria-label')} dropdown, with none chosen`
		)
		test.equal(dropdown.property('value'), '', 'should start with no group chosen')
	}
	const labels = (sender.selectAll('option').nodes() as HTMLOptionElement[]).map(o => o.text)
	test.deepEqual(
		labels.slice(1),
		['T cells', '\u00a0\u00a0\u00a0Regulatory T cells', '\u00a0\u00a0\u00a0Th', 'B cells', 'M'],
		'should show a group by its label or else its name, a subtype indented'
	)
	const radios = holder.selectAll('input[type="radio"]').nodes() as HTMLInputElement[]
	test.deepEqual(
		radios.map(r => [r.value, r.checked]),
		[
			['pathway', true],
			['interaction', false],
			['aggregate', false]
		],
		'should offer the feature types of the dataset, pathways chosen'
	)
	test.ok(getFeatures(holder).text().includes('Select a sender and a receiver'), 'should ask for the two groups')
	test.equal(requests.length, 0, 'should not request features before both are chosen')
	await choose(sender, 'T')
	test.equal(requests.length, 0, 'should not request features with only a sender')
	test.end()
})

tape('init() shows no choice of feature type for a dataset with one', async test => {
	const { holder, requests, sender, receiver } = await setup(test, getTermdbConfig({ featureTypes: ['aggregate'] }))
	test.equal(holder.selectAll('input[type="radio"]').size(), 0, 'should not show radio buttons')
	await choose(sender, 'B')
	await choose(receiver, 'M')
	test.equal(requests[0].featureType, 'aggregate', 'should request the feature type of the dataset')
	test.end()
})

tape('a cell group that cannot pair with the one chosen in the other dropdown is disabled', async test => {
	const { sender, receiver } = await setup(test)
	test.deepEqual(disabledGroups(receiver), [], 'should disable no group before one is chosen')
	await choose(sender, 'T')
	test.deepEqual(disabledGroups(receiver), ['Treg', 'Th'], 'should disable the subtypes for a lineage that has them')
	test.deepEqual(disabledGroups(sender), [], 'should disable no sender while no receiver is chosen')
	await choose(sender, 'Treg')
	test.deepEqual(disabledGroups(receiver), ['T'], 'should disable the lineage that has subtypes for a subtype')
	await choose(receiver, 'Th')
	test.deepEqual(disabledGroups(sender), ['T'], 'should disable the senders that cannot pair with the receiver')
	await choose(sender, 'B')
	await choose(receiver, 'M')
	test.deepEqual(
		[disabledGroups(sender), disabledGroups(receiver)],
		[[], []],
		'should disable no group for a lineage without subtypes'
	)
	test.end()
})

tape('choosing a sender and a receiver lists the features, each as a button', async test => {
	const { holder, requests, sender, receiver } = await setup(test)
	await choose(sender, 'T')
	await choose(receiver, 'M')
	test.deepEqual(
		requests,
		[{ genome: 'hg38-test', dslabel: 'TermdbTest', featureType: 'pathway', source: 'T', target: 'M' }],
		'should request the features of the pair once'
	)
	const rows = getRows(holder)
	test.deepEqual(
		rows.map(r => [...r.querySelectorAll('td')].map(td => td.textContent)),
		[
			['MIF', '15 of 20'],
			['BAFF', '4 of 20']
		],
		'should list each feature with its number of samples, in the order of the response'
	)
	test.deepEqual(
		[...getFeatures(holder).node().querySelectorAll('th')].map(th => th.textContent),
		['Pathway', 'Samples detected'],
		'should head the columns'
	)
	const buttons = rows.map(r => r.querySelector('td')!.firstElementChild)
	test.ok(
		buttons.every(b => b instanceof HTMLButtonElement && b.type == 'button'),
		'should make each feature a button'
	)
	;(buttons[1] as HTMLButtonElement).focus()
	test.equal(document.activeElement, buttons[1], 'should let a feature take the keyboard focus')
	test.equal(getFeatures(holder).select('input[type="search"]').size(), 0, 'should show no search box for a short list')
	test.end()
})

tape('the feature type is requested as chosen, and interactions are listed with their pathway', async test => {
	const { holder, requests, sender, receiver } = await setup(test)
	await choose(sender, 'B')
	await choose(receiver, 'M')
	const radio = holder.select('[data-testid="sjpp-lr-featuretype-interaction"]').node() as HTMLInputElement
	radio.checked = true
	radio.dispatchEvent(new Event('input'))
	await shown()
	test.deepEqual(
		requests.map(r => r.featureType),
		['pathway', 'interaction'],
		'should request the features of the chosen type'
	)
	const rows = getRows(holder)
	test.equal(rows.length, interactions.length, 'should list the interactions')
	test.deepEqual(
		[...rows[0].querySelectorAll('td')].map(td => td.textContent),
		['L0 - R0', 'MIF', '12 of 20'],
		'should show an interaction by its label, with its pathway'
	)
	test.deepEqual(
		[...getFeatures(holder).node().querySelectorAll('th')].map(th => th.textContent),
		['Interaction', 'Pathway', 'Samples detected'],
		'should head the columns'
	)
	test.end()
})

tape('the search box hides the features that do not match', async test => {
	const { holder, sender, receiver } = await setup(test, getTermdbConfig({ featureTypes: ['interaction'] }))
	await choose(sender, 'B')
	await choose(receiver, 'M')
	const search = getFeatures(holder).select('input[type="search"]')
	test.equal(search.size(), 1, 'should show a search box for a long list')
	const type = (text: string) => {
		search.property('value', text)
		search.node().dispatchEvent(new Event('input'))
		return getRows(holder)
			.filter(isShown)
			.map(r => r.querySelector('td')!.textContent)
	}
	test.deepEqual(type('L11'), ['L11 - R11'], 'should show the feature whose label matches')
	test.deepEqual(type(' mif '), ['L0 - R0', 'L1 - R1', 'L2 - R2'], 'should show the features of a pathway that matches')
	test.deepEqual(type('nothing'), [], 'should show none when none matches')
	test.equal(type('').length, interactions.length, 'should show every feature again without a text')
	test.end()
})

tape('clicking a feature gives its term to the callback', async test => {
	const { holder, selected, sender, receiver } = await setup(test, getTermdbConfig({ featureTypes: ['interaction'] }))
	await choose(sender, 'Treg')
	await choose(receiver, 'B')
	const buttons = getRows(holder).map(r => r.querySelector('button')!)
	buttons[3].click()
	test.equal(selected.length, 1, 'should call the callback once')
	const { type, source, target, featureType, feature, id, name } = selected[0].term
	test.deepEqual(
		{ type, source, target, featureType, feature, id, name },
		{
			type: LIGAND_RECEPTOR,
			source: 'Treg',
			target: 'B',
			featureType: 'interaction',
			feature: 'L3_R3',
			id: 'interaction|Treg|B|L3_R3',
			name: 'Regulatory T cells → B cells, L3 - R3'
		},
		'should give the term of the feature between the chosen groups'
	)
	test.notOk(selected[0].term.sampleTypes, 'should set no sample types for a dataset that has no choice of them')
	buttons[0].click()
	test.deepEqual(
		selected.map(tw => tw.term.feature),
		['L3_R3', 'L0_R0'],
		'should give a term for each click, so that several can be chosen'
	)
	test.end()
})

tape('a term is of the chosen sample types', async test => {
	const termdbConfig = {
		...getTermdbConfig({ sampleTypes: [1, 2] }),
		hasSampleAncestry: true,
		sampleTypes: {
			1: { name: 'Baseline', plural_name: 'Baselines' },
			2: { name: 'Relapse', plural_name: 'Relapses' }
		}
	}
	const { holder, selected, sender, receiver } = await setup(test, termdbConfig)
	await choose(sender, 'B')
	await choose(receiver, 'M')
	const click = () => (getRows(holder)[0].querySelector('button') as HTMLButtonElement).click()
	click()
	test.deepEqual(selected[0].term.sampleTypes, [1, 2], 'should set every sample type when all are checked')
	test.equal(selected[0].term.name, 'B cells → M, MIF pathway', 'should not name the sample types when all are chosen')
	const checkboxes = holder.selectAll('input[type="checkbox"]').nodes() as HTMLInputElement[]
	test.equal(checkboxes.length, 2, 'should show a checkbox for each sample type')
	checkboxes[0].click()
	click()
	test.deepEqual(selected[1].term.sampleTypes, [2], 'should set the checked sample type')
	test.equal(selected[1].term.name, 'B cells → M, MIF pathway (Relapses)', 'should name the chosen sample types')
	test.end()
})

tape('a pair without features, a failed request and a late response', async test => {
	/** the response of each pair of groups; a function is called to give it */
	const responses: { [pair: string]: any } = {
		'B>B': { features: [] },
		'B>M': { status: 400, error: 'no ligand-receptor matrix on this dataset' }
	}
	let release: (v: any) => void = () => {}
	const late = new Promise(resolve => (release = resolve))
	const { holder, sender, receiver } = await setup(test, getTermdbConfig(), body => {
		const pair = `${body.source}>${body.target}`
		// the request of T to M is answered when the test releases it
		if (pair == 'T>M') return late
		return responses[pair] || { features: pathways }
	})
	const consoleError = console.error
	const logged: any[] = []
	console.error = (...args) => logged.push(args)
	try {
		await choose(sender, 'B')
		await choose(receiver, 'B')
		test.equal(getRows(holder).length, 0, 'should list nothing for a pair without features')
		test.equal(
			getFeatures(holder).text(),
			'No pathways from B cells to B cells in this dataset.',
			'should tell that the pair has no features'
		)

		await choose(receiver, 'M')
		test.ok(
			getFeatures(holder).text().includes('Error: no ligand-receptor matrix on this dataset'),
			'should show the error of a failed request'
		)
		test.notOk(getFeatures(holder).text().includes('Loading'), 'should not stay on loading after a failed request')
		test.equal(logged.length, 1, 'should log the error')

		// T to M is requested, and then B to M before the response arrives
		await choose(sender, 'T')
		test.ok(getFeatures(holder).text().includes('Loading'), 'should show loading while waiting for the response')
		responses['B>M'] = { features: [pathways[1]] }
		await choose(sender, 'B')
		release({ features: pathways })
		await shown()
		test.deepEqual(
			getRows(holder).map(r => r.querySelector('td')!.textContent),
			['BAFF'],
			'should keep the features of the latest choice when an earlier response arrives late'
		)
	} finally {
		console.error = consoleError
	}
	test.end()
})
