import tape from 'tape'
import { select } from 'd3-selection'
import { getSwitcherLayout, renderSampleSwitcher, type SampleNode } from '../sampleView.switcher.ts'
import type { Sample } from '../sampleView.tiles.ts'

/**
 Tests:
	- getSwitcherLayout(): one sample, and samples that are not a tree
	- getSwitcherLayout(): a root and the samples under it are a tree
	- getSwitcherLayout(): samples that are not a root and the samples under it are a list
	- renderSampleSwitcher(): a tree of rows, one per sample, indented by level
	- renderSampleSwitcher(): lines from a sample to its child samples
	- renderSampleSwitcher(): the sample type after the name of a sample
	- renderSampleSwitcher(): a root with samples of one level
	- renderSampleSwitcher(): buttons and dropdown of samples that are not a tree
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
/** the shown samples, as the samples related to a sample: the patient, then the samples under it. The patient is
 * also given as their root, as another object of the same sample */
const shown: Sample[] = [{ ...patient }, ...samples]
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

tape('getSwitcherLayout(): one sample, and samples that are not a tree', function (test) {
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
	const few = getFlatSamples(8)
	test.deepEqual(
		getSwitcherLayout(few),
		{ kind: 'buttons', samples: few },
		'Should show a few samples whose root is not known as buttons.'
	)
	const many = getFlatSamples(9)
	test.deepEqual(
		getSwitcherLayout(many),
		{ kind: 'dropdown', samples: many },
		'Should show many samples whose root is not known as a dropdown.'
	)
	test.end()
})

tape('getSwitcherLayout(): a root and the samples under it are a tree', function (test) {
	const layout = getSwitcherLayout(shown, patient)
	if (layout.kind != 'tree') {
		test.fail(`Should be a tree, and not ${layout.kind}.`)
		test.end()
		return
	}
	const root = layout.root
	test.equal(root.sample, shown[0], 'Should have the root at the top, as it is among the shown samples.')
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
	for (const n of [1, 3, 9]) {
		const flat = getFlatSamples(n)
		const oneLevel = getSwitcherLayout([shown[0], ...flat], patient)
		test.ok(
			oneLevel.kind == 'tree' &&
				oneLevel.root.sample == shown[0] &&
				oneLevel.root.children.length == n &&
				oneLevel.root.children.every((child, i) => child.sample == flat[i] && !child.children.length),
			`Should show a root with ${n} sample(s) of one level as a tree.`
		)
	}
	test.end()
})

tape('getSwitcherLayout(): samples that are not a root and the samples under it are a list', function (test) {
	const passed = shown.map(({ sampleId, sampleName }) => ({ sampleId, sampleName }))
	test.equal(
		getSwitcherLayout(passed, patient).kind,
		'dropdown',
		'Should list samples without a parent, as those passed in by another plot.'
	)
	test.equal(getSwitcherLayout(shown).kind, 'dropdown', 'Should list the samples when the root is not known.')
	test.equal(
		getSwitcherLayout(samples, patient).kind,
		'dropdown',
		'Should list the samples when the root is not one of them.'
	)
	test.equal(
		getSwitcherLayout([...shown.slice(0, 3), { sampleId: 50, sampleName: 'X', parentId: 40 }], patient).kind,
		'buttons',
		'Should list the samples when the parent of one is not among them.'
	)
	test.end()
})

tape('renderSampleSwitcher(): a tree of rows, one per sample, indented by level', function (test) {
	const holder = getHolder()
	const chosen: string[] = []
	// the active sample is P1_1_BM_neg
	renderSampleSwitcher({ holder, samples: shown, root: patient, active: shown[3], onChoose: name => chosen.push(name) })

	test.equal(
		holder.selectAll('[data-testid="sjpp-sampleview-switcher-tree"]').size(),
		1,
		'Should render the tree of the samples.'
	)
	test.equal(holder.selectAll('select').size(), 0, 'Should not render a dropdown.')
	const tabs = getTabs(holder)
	test.deepEqual(
		tabs.map(t => t.name),
		names(shown),
		'Should render a button per sample in the order of the samples, by its name, the root first.'
	)
	test.deepEqual(
		tabs.filter(t => t.selected).map(t => t.name),
		['P1_1_BM_neg'],
		'Should select the button of the active sample alone.'
	)

	const buttons = holder.selectAll('[role="tab"]').nodes() as HTMLElement[]
	const boxes = buttons.map(tab => tab.getBoundingClientRect())
	test.ok(
		boxes.every((box, i) => i == 0 || box.top >= boxes[i - 1].bottom),
		'Should show each sample on its own row, in the order of the samples.'
	)
	const indent = boxes[1].left - boxes[0].left
	test.ok(indent > 0, 'Should indent the samples under the root.')
	test.deepEqual(
		boxes.map(box => Math.round((box.left - boxes[0].left) / indent)),
		[0, 1, 2, 3, 3, 2, 3, 1, 2, 3],
		'Should indent each sample by its level under the root.'
	)

	buttons[3].click()
	test.deepEqual(chosen, [], 'Should not choose the active sample again.')
	buttons[8].click()
	buttons[1].click()
	buttons[0].click()
	test.deepEqual(chosen, ['P1_2_BM', 'P1_1', 'P1'], 'Should choose a sample by its name, of any level, also the root.')

	renderSampleSwitcher({ holder, samples: shown, root: patient, active: shown[0], onChoose: () => {} })
	test.deepEqual(
		getTabs(holder)
			.filter(t => t.selected)
			.map(t => t.name),
		['P1'],
		'Should replace the tree when rendered again, with the new active sample selected: the root.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): lines from a sample to its child samples', function (test) {
	const holder = getHolder()
	renderSampleSwitcher({ holder, samples: shown, root: patient, active: shown[3], onChoose: () => {} })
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
	// the patient, then by level under it: visit, specimen, sample. The last sample has a type without a name
	const typeIds = [1, 2, 3, 4, 4, 3, 4, 2, 3, 9]
	const typed = shown.map((sample, i) => ({ ...sample, sampleType: typeIds[i] }))
	// the first specimen has no type
	delete (typed[2] as Sample).sampleType
	const sampleTypes = {
		1: { name: 'patient' },
		2: { name: 'visit' },
		3: { name: 'specimen' },
		4: { name: 'sample' },
		9: {}
	}
	const opts = { holder, samples: typed, root: { ...patient, sampleType: 1 }, active: typed[3], onChoose: () => {} }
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

tape('renderSampleSwitcher(): a root with samples of one level', function (test) {
	const holder = getHolder()
	const chosen: string[] = []
	// a patient with a diagnosis sample and two germline samples
	const typed = [
		{ ...patient, sampleType: 1 },
		...getFlatSamples(3).map((sample, i) => ({ ...sample, sampleType: i ? 4 : 2 }))
	]
	const opts = {
		holder,
		samples: typed,
		root: { ...patient, sampleType: 1 },
		active: typed[1],
		sampleTypes: { 1: { name: 'patient' }, 2: { name: 'diagnosis sample' }, 4: { name: 'germline sample' } },
		onChoose: name => chosen.push(name)
	}
	renderSampleSwitcher(opts)
	test.equal(holder.selectAll('[data-testid="sjpp-sampleview-switcher-tree"]').size(), 1, 'Should render a tree.')
	test.deepEqual(
		getTabs(holder),
		[
			{ name: 'P1', selected: false },
			{ name: 'S0', selected: true },
			{ name: 'S1', selected: false },
			{ name: 'S2', selected: false }
		],
		'Should render a button for the root, then one per sample, with the active one selected.'
	)
	test.deepEqual(
		(holder.selectAll('[data-testid="sjpp-sampleview-switcher-sampletype"]').nodes() as HTMLElement[]).map(
			type => type.parentElement!.textContent
		),
		['P1patient', 'S0diagnosis sample', 'S1germline sample', 'S2germline sample'],
		'Should show the sample type of the root and of each sample.'
	)
	test.equal(
		holder.selectAll('.sjpp-sampleview-switcher-hline').size(),
		3,
		'Should render a line from the root to each sample.'
	)
	const buttons = holder.selectAll('[role="tab"]').nodes() as HTMLElement[]
	buttons[0].click()
	buttons[3].click()
	test.deepEqual(chosen, ['P1', 'S2'], 'Should choose the root or a sample by a click on its button.')

	renderSampleSwitcher({ ...opts, samples: typed.slice(0, 2), active: typed[0] })
	test.deepEqual(
		[holder.selectAll('[data-testid="sjpp-sampleview-switcher-tree"]').size(), getTabs(holder)],
		[
			1,
			[
				{ name: 'P1', selected: true },
				{ name: 'S0', selected: false }
			]
		],
		'Should render a root with a single sample as a tree, with the root selected when it is active.'
	)

	renderSampleSwitcher({ ...opts, samples: typed.slice(0, 1), active: typed[0] })
	test.equal(holder.selectAll('*').size(), 0, 'Should render nothing for a root without other samples.')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): buttons and dropdown of samples that are not a tree', function (test) {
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
