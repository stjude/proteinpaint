import tape from 'tape'
import { select } from 'd3-selection'
import { getSwitcherLayout, renderSampleSwitcher, type SampleNode } from '../sampleView.switcher.ts'
import type { Sample } from '../sampleView.tiles.ts'

/**
 Tests:
	- getSwitcherLayout(): one sample, and samples of one level
	- getSwitcherLayout(): samples of more than one level are a tree
	- getSwitcherLayout(): samples under a root that is not shown are a tree
	- getSwitcherLayout(): samples that are not all under the root are a list
	- renderSampleSwitcher(): a tree of rows, one per sample, indented by level
	- renderSampleSwitcher(): lines from a sample to its child samples
	- renderSampleSwitcher(): the sample type after the name of a sample
	- renderSampleSwitcher(): a root that is a shown sample can be chosen
	- renderSampleSwitcher(): samples of one level under a root that is not shown
	- renderSampleSwitcher(): buttons and dropdown of one level
 */

/** a patient with two visits: the first with marrow (two samples) and blood (one), the second with marrow (one) */
const patient: Sample = { sampleId: 1, sampleName: 'P1' }
const samples: Sample[] = [
	{ sampleId: 2, sampleName: 'P1_1', parentId: 1 },
	{ sampleId: 3, sampleName: 'P1_1_BM', parentId: 2 },
	{ sampleId: 4, sampleName: 'P1_1_BM_neg', parentId: 3 },
	{ sampleId: 5, sampleName: 'P1_1_BM_pos', parentId: 3 },
	{ sampleId: 6, sampleName: 'P1_1_PB', parentId: 2 },
	{ sampleId: 7, sampleName: 'P1_1_PB_Whole', parentId: 6 },
	{ sampleId: 8, sampleName: 'P1_2', parentId: 1 },
	{ sampleId: 9, sampleName: 'P1_2_BM', parentId: 8 },
	{ sampleId: 10, sampleName: 'other', parentId: 9 }
]
const names = (lst: Sample[]) => lst.map(s => s.sampleName)
/** samples of one level under the patient */
const getFlatSamples = (n: number): Sample[] =>
	Array.from({ length: n }, (_, i) => ({ sampleId: 100 + i, sampleName: 'S' + i, parentId: 1 }))

function getHolder() {
	return select(document.body).append('div').style('margin', '20px')
}

/** the tabs of a switcher: the sample name, and whether selected */
function getTabs(holder: any) {
	return (holder.selectAll('[role="tab"]').nodes() as HTMLElement[]).map(tab => ({
		name: tab.textContent,
		selected: tab.getAttribute('aria-selected') == 'true'
	}))
}

tape('\n', function (test) {
	test.comment('-***- plots/sampleView.switcher -***-')
	test.end()
})

tape('getSwitcherLayout(): one sample, and samples of one level', function (test) {
	test.deepEqual(getSwitcherLayout([], patient), { kind: 'none' }, 'Should have no switcher without a sample.')
	test.deepEqual(
		getSwitcherLayout([{ ...patient }], patient),
		{ kind: 'none' },
		'Should have no switcher for a root without other samples.'
	)
	test.deepEqual(
		getSwitcherLayout(getFlatSamples(1)),
		{ kind: 'none' },
		'Should have no switcher for one sample whose root is not known.'
	)
	// the root is a shown sample, e.g. a primary sample with its derived samples
	const few = [{ ...patient }, ...getFlatSamples(7)]
	test.deepEqual(
		getSwitcherLayout(few, patient),
		{ kind: 'buttons', samples: few },
		'Should show a few samples as buttons, when they are the root and the samples under it.'
	)
	const many = [{ ...patient }, ...getFlatSamples(8)]
	test.deepEqual(
		getSwitcherLayout(many, patient),
		{ kind: 'dropdown', samples: many },
		'Should show many samples as a dropdown, when they are the root and the samples under it.'
	)
	test.end()
})

tape('getSwitcherLayout(): samples of more than one level are a tree', function (test) {
	const layout = getSwitcherLayout(samples, patient)
	if (layout.kind != 'tree') {
		test.fail(`Should be a tree, and not ${layout.kind}.`)
		test.end()
		return
	}
	const root = layout.root
	test.deepEqual(
		[root.sample.sampleName, root.selectable],
		['P1', false],
		'Should have the root at the top, which cannot be chosen when it is not a shown sample.'
	)
	const flatten = (node: SampleNode, level = 0): [string, number][] => [
		[node.sample.sampleName, level],
		...node.children.flatMap(child => flatten(child, level + 1))
	]
	test.deepEqual(
		flatten(root).slice(1),
		[
			['P1_1', 1],
			['P1_1_BM', 2],
			['P1_1_BM_neg', 3],
			['P1_1_BM_pos', 3],
			['P1_1_PB', 2],
			['P1_1_PB_Whole', 3],
			['P1_2', 1],
			['P1_2_BM', 2],
			['other', 3]
		],
		'Should place each sample under its parent, in the order of the samples.'
	)
	const withRoot = getSwitcherLayout([patient, ...samples], patient)
	test.ok(
		withRoot.kind == 'tree' && withRoot.root.selectable && withRoot.root.children.length == 2,
		'Should have a root that can be chosen when it is a shown sample.'
	)
	test.end()
})

tape('getSwitcherLayout(): samples under a root that is not shown are a tree', function (test) {
	for (const n of [1, 3, 9]) {
		const flat = getFlatSamples(n)
		const layout = getSwitcherLayout(flat, patient)
		test.ok(
			layout.kind == 'tree' &&
				layout.root.sample == patient &&
				!layout.root.selectable &&
				layout.root.children.length == n &&
				layout.root.children.every((child, i) => child.sample == flat[i] && child.selectable && !child.children.length),
			`Should show ${n} sample(s) of one level under the root, which cannot be chosen.`
		)
	}
	test.end()
})

tape('getSwitcherLayout(): samples that are not all under the root are a list', function (test) {
	const passed = samples.map(({ sampleId, sampleName }) => ({ sampleId, sampleName }))
	test.equal(
		getSwitcherLayout(passed, patient).kind,
		'dropdown',
		'Should list samples without a parent, as those passed in by another plot.'
	)
	test.equal(getSwitcherLayout(samples).kind, 'dropdown', 'Should list the samples when the root is not known.')
	test.equal(
		getSwitcherLayout([...samples.slice(0, 3), { sampleId: 50, sampleName: 'X', parentId: 40 }], patient).kind,
		'buttons',
		'Should list the samples when the parent of one is not among them.'
	)
	test.end()
})

tape('renderSampleSwitcher(): a tree of rows, one per sample, indented by level', function (test) {
	const holder = getHolder()
	const chosen: string[] = []
	renderSampleSwitcher({ holder, samples, root: patient, active: samples[2], onChoose: name => chosen.push(name) })

	test.equal(
		holder.selectAll('[data-testid="sjpp-sampleview-switcher-tree"]').size(),
		1,
		'Should render the tree of the samples.'
	)
	test.equal(holder.selectAll('select').size(), 0, 'Should not render a dropdown.')
	const tabs = getTabs(holder)
	test.deepEqual(
		tabs.map(t => t.name),
		names(samples),
		'Should render a button per sample in the order of the samples, by its name.'
	)
	test.deepEqual(
		tabs.filter(t => t.selected).map(t => t.name),
		['P1_1_BM_neg'],
		'Should select the button of the active sample alone.'
	)
	test.ok(
		!tabs.some(t => t.name == 'P1') && holder.text().startsWith('P1'),
		'Should show a root that is not a shown sample as a label, and not as a button.'
	)

	const boxes = (holder.selectAll('[role="tab"]').nodes() as HTMLElement[]).map(tab => tab.getBoundingClientRect())
	test.ok(
		boxes.every((box, i) => i == 0 || box.top >= boxes[i - 1].bottom),
		'Should show each sample on its own row, in the order of the samples.'
	)
	const rootLabel = holder.select('span').node() as HTMLElement
	const indent = boxes[0].left - rootLabel.getBoundingClientRect().left
	test.ok(indent > 0, 'Should indent the samples under the root.')
	test.deepEqual(
		boxes.map(box => Math.round((box.left - boxes[0].left) / indent) + 1),
		[1, 2, 3, 3, 2, 3, 1, 2, 3],
		'Should indent each sample by its level under the root.'
	)

	const buttons = holder.selectAll('[role="tab"]').nodes() as HTMLElement[]
	buttons[2].click()
	test.deepEqual(chosen, [], 'Should not choose the active sample again.')
	buttons[7].click()
	buttons[0].click()
	test.deepEqual(chosen, ['P1_2_BM', 'P1_1'], 'Should choose a sample by its name, of any level.')

	renderSampleSwitcher({ holder, samples, root: patient, active: samples[8], onChoose: () => {} })
	test.deepEqual(
		getTabs(holder)
			.filter(t => t.selected)
			.map(t => t.name),
		['other'],
		'Should replace the tree when rendered again, with the new active sample selected.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): lines from a sample to its child samples', function (test) {
	const holder = getHolder()
	renderSampleSwitcher({ holder, samples, root: patient, active: samples[2], onChoose: () => {} })
	const tabs = holder.selectAll('[role="tab"]').nodes() as HTMLElement[]
	const box = (name: string) => tabs.find(tab => tab.textContent == name)!.getBoundingClientRect()
	const middle = (name: string) => (box(name).top + box(name).bottom) / 2
	const hlines = (holder.selectAll('.sjpp-sampleview-switcher-hline').nodes() as HTMLElement[]).map(line =>
		line.getBoundingClientRect()
	)
	const vlines = (holder.selectAll('.sjpp-sampleview-switcher-vline').nodes() as HTMLElement[]).map(line =>
		line.getBoundingClientRect()
	)
	test.equal(hlines.length, samples.length, 'Should render a horizontal line per sample under the root.')
	test.ok(
		samples.every((sample, i) => {
			const line = hlines[i]
			const b = box(sample.sampleName)
			return line.top > b.top && line.top < b.bottom && line.right <= b.left && line.width > 0
		}),
		'Should end the horizontal line of a sample at the left of its name, on its row.'
	)
	test.equal(vlines.length, samples.length, 'Should render a vertical line per sample under the root.')
	test.ok(
		samples.every((_, i) => Math.abs(vlines[i].left - hlines[i].left) < 1 && vlines[i].top < hlines[i].top),
		'Should start the vertical line of a sample above its row, where its horizontal line starts.'
	)
	// by the index of a sample in samples[]: 0 is the first visit and 6 the second, 2 and 3 the samples of a specimen
	test.ok(
		Math.abs(vlines[0].bottom - vlines[6].top) < 1 && Math.abs(vlines[2].bottom - vlines[3].top) < 1,
		'Should continue the vertical line of a sample down to that of the next sample of its parent.'
	)
	test.ok(
		Math.abs(vlines[6].bottom - middle('P1_2')) <= 2 && Math.abs(vlines[3].bottom - middle('P1_1_BM_pos')) <= 2,
		'Should stop the vertical line of the last sample of a parent at its row.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): the sample type after the name of a sample', function (test) {
	const holder = getHolder()
	// by level under the patient: visit, specimen, sample. The last sample has a type without a name
	const typeIds = [2, 3, 4, 4, 3, 4, 2, 3, 9]
	const typed = samples.map((sample, i) => ({ ...sample, sampleType: typeIds[i] }))
	// the first specimen has no type
	delete (typed[1] as Sample).sampleType
	const sampleTypes = {
		1: { name: 'patient' },
		2: { name: 'visit' },
		3: { name: 'specimen' },
		4: { name: 'sample' },
		9: {}
	}
	const opts = { holder, samples: typed, root: { ...patient, sampleType: 1 }, active: typed[2], onChoose: () => {} }
	const getRows = () =>
		(holder.selectAll('[data-testid="sjpp-sampleview-switcher-sampletype"]').nodes() as HTMLElement[]).map(
			type => type.parentElement!.textContent
		)

	renderSampleSwitcher({ ...opts, sampleTypes })
	test.deepEqual(
		getRows(),
		[
			'P1patient',
			'P1_1visit',
			'P1_1_BM_negsample',
			'P1_1_BM_possample',
			'P1_1_PBspecimen',
			'P1_1_PB_Wholesample',
			'P1_2visit',
			'P1_2_BMspecimen'
		],
		'Should print the name of the sample type after the name of a sample, also of the root, and none for a sample without a type or with a type that has no name.'
	)
	test.deepEqual(
		getTabs(holder).map(t => t.name),
		names(typed),
		'Should keep the sample type out of the button of a sample, which is named by the sample alone.'
	)

	renderSampleSwitcher(opts)
	test.deepEqual(getRows(), [], 'Should print no sample type for a dataset without sample types.')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): a root that is a shown sample can be chosen', function (test) {
	const holder = getHolder()
	const chosen: string[] = []
	// the root as the related samples list it, and as their root: two objects of one sample
	const shown = [{ ...patient }, ...samples]
	renderSampleSwitcher({ holder, samples: shown, root: patient, active: shown[0], onChoose: name => chosen.push(name) })
	const tabs = getTabs(holder)
	test.deepEqual(
		tabs.map(t => t.name),
		names(shown),
		'Should render the root as the first button.'
	)
	test.deepEqual(
		tabs.filter(t => t.selected).map(t => t.name),
		['P1'],
		'Should select the root when it is the active sample.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): samples of one level under a root that is not shown', function (test) {
	const holder = getHolder()
	const chosen: string[] = []
	// a patient with a diagnosis sample and two germline samples
	const flat = getFlatSamples(3).map((sample, i) => ({ ...sample, sampleType: i ? 4 : 2 }))
	const opts = {
		holder,
		samples: flat,
		root: { ...patient, sampleType: 1 },
		active: flat[0],
		sampleTypes: { 1: { name: 'patient' }, 2: { name: 'diagnosis sample' }, 4: { name: 'germline sample' } },
		onChoose: name => chosen.push(name)
	}
	renderSampleSwitcher(opts)
	test.equal(
		holder.selectAll('[data-testid="sjpp-sampleview-switcher-tree"]').size(),
		1,
		'Should render a tree, which has the root.'
	)
	test.deepEqual(
		getTabs(holder),
		[
			{ name: 'S0', selected: true },
			{ name: 'S1', selected: false },
			{ name: 'S2', selected: false }
		],
		'Should render a button per sample, and none for the root.'
	)
	test.deepEqual(
		(holder.selectAll('[data-testid="sjpp-sampleview-switcher-sampletype"]').nodes() as HTMLElement[]).map(
			type => type.parentElement!.textContent
		),
		['P1patient', 'S0diagnosis sample', 'S1germline sample', 'S2germline sample'],
		'Should show the root as the first row, and the sample type of the root and of each sample.'
	)
	test.equal(
		holder.selectAll('.sjpp-sampleview-switcher-hline').size(),
		3,
		'Should render a line from the root to each sample.'
	)
	;(holder.selectAll('[role="tab"]').nodes() as HTMLElement[])[2].click()
	test.deepEqual(chosen, ['S2'], 'Should choose the sample of a clicked button.')

	renderSampleSwitcher({ ...opts, samples: flat.slice(0, 1) })
	test.deepEqual(
		[holder.selectAll('[data-testid="sjpp-sampleview-switcher-tree"]').size(), getTabs(holder)],
		[1, [{ name: 'S0', selected: true }]],
		'Should render the root above its only sample.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): buttons and dropdown of one level', function (test) {
	const holder = getHolder()
	const chosen: string[] = []
	// the root is not known, as for samples that another plot passed in
	const few = getFlatSamples(3)
	renderSampleSwitcher({ holder, samples: few, active: few[1], onChoose: name => chosen.push(name) })
	test.equal(
		holder.selectAll('[data-testid="sjpp-sampleview-switcher-tree"]').size(),
		0,
		'Should not render a tree for samples whose root is not known.'
	)
	test.deepEqual(
		getTabs(holder),
		[
			{ name: 'S0', selected: false },
			{ name: 'S1', selected: true },
			{ name: 'S2', selected: false }
		],
		'Should render a button per sample by its name, with the active one selected.'
	)
	;(holder.selectAll('[role="tab"]').nodes() as HTMLElement[])[2].click()
	test.deepEqual(chosen, ['S2'], 'Should choose the sample of a clicked button.')

	const many = getFlatSamples(9)
	renderSampleSwitcher({ holder, samples: many, active: many[4], onChoose: name => chosen.push(name) })
	test.equal(holder.selectAll('[role="tab"]').size(), 0, 'Should replace the buttons for many samples.')
	const dropdown = holder.select('select').node() as HTMLSelectElement
	test.deepEqual(
		[...dropdown.options].map(o => o.value),
		names(many),
		'Should render a dropdown with an option per sample.'
	)
	test.equal(dropdown.value, 'S4', 'Should select the option of the active sample.')
	dropdown.value = 'S7'
	dropdown.dispatchEvent(new Event('change'))
	test.deepEqual(chosen, ['S2', 'S7'], 'Should choose the sample of the selected option.')

	renderSampleSwitcher({ holder, samples: many.slice(0, 1), active: many[0], onChoose: () => {} })
	test.equal(holder.selectAll('*').size(), 0, 'Should render nothing for one sample.')
	if (test['_ok']) holder.remove()
	test.end()
})
