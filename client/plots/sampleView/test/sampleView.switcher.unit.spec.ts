import tape from 'tape'
import { select } from 'd3-selection'
import {
	combineSampleData,
	getSwitcherLayout,
	renderSampleSwitcher,
	type DataColumn,
	type SampleData,
	type SampleNode
} from '../sampleView.switcher.ts'
import type { Sample } from '../sampleView.tiles.ts'

/**
 Tests:
	- getSwitcherLayout(): one sample, and samples that are not a tree
	- getSwitcherLayout(): a root and the samples under it are a tree
	- getSwitcherLayout(): samples that are not a root and the samples under it are a list
	- renderSampleSwitcher(): a tree of rows, one per sample, indented by level
	- renderSampleSwitcher(): lines from a sample to its child samples
	- renderSampleSwitcher(): the sample type in a column after the name of a sample
	- renderSampleSwitcher(): columns of the data that a sample may have
	- combineSampleData(): what a sample has of a kind of data that is of several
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

/** the rows of the tree of a switcher, of the samples */
function getRows(holder: any) {
	return holder.selectAll('[data-testid="sjpp-sampleview-switcher-row"]').nodes() as HTMLElement[]
}

/** the text of the cells of the header row of the tree that are shown; none when the header row is not shown */
function getHeaders(holder: any) {
	const header = holder.select('[data-testid="sjpp-sampleview-switcher-header"]').node() as HTMLElement
	const isShown = (elem: Element) => getComputedStyle(elem).display != 'none'
	return isShown(header) ? [...header.children].filter(isShown).map(cell => cell.textContent) : []
}

/** of each row of the tree with a sample type: the sample name and the name of its type */
function getSampleTypes(holder: any) {
	return getRows(holder)
		.map(row => [
			row.querySelector('[role="tab"]')!.textContent,
			row.querySelector('[data-testid="sjpp-sampleview-switcher-sampletype"]')?.textContent
		])
		.filter(([, type]) => type != null)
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
	test.deepEqual(getHeaders(holder), [], 'Should show no header row for a tree whose only column is the sample name.')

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
		Math.abs(vlines[2].bottom - vlines[3].top) < 1,
		'Should continue the vertical line of a sample down to that of the next sample of its parent.'
	)
	// the rows between two visits are of the samples under the first: the line passes each of them
	const guides = (holder.selectAll('.sjpp-sampleview-switcher-guide').nodes() as HTMLElement[])
		.map(line => line.getBoundingClientRect())
		.filter(line => Math.abs(line.left - vlines[0].left) < 1)
		.sort((a, b) => a.top - b.top)
	const passed = [vlines[0], ...guides, vlines[6]]
	test.equal(
		guides.length,
		5,
		'Should render a vertical line in the row of each sample under a sample that is followed by another of its parent.'
	)
	test.ok(
		passed.every((line, i) => i == 0 || Math.abs(line.top - passed[i - 1].bottom) < 1),
		'Should continue the vertical line of a sample through the rows of the samples under it, down to the next sample of its parent.'
	)
	test.equal(
		holder.selectAll('.sjpp-sampleview-switcher-guide').size(),
		// under the first visit: 5 pass the line of the visits, and the sample of the blood passes none, as the blood is
		// the last specimen; of the marrow, its 2 samples pass the line to the blood. Under the last visit, none
		5 + 2,
		'Should render no vertical line past a sample that is the last of its parent.'
	)
	test.ok(
		Math.abs(vlines[6].bottom - middle('P1_2')) <= 2 && Math.abs(vlines[3].bottom - middle('P1_1_BM_pos')) <= 2,
		'Should stop the vertical line of the last sample of a parent at its row.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): the sample type in a column after the name of a sample', function (test) {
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

	renderSampleSwitcher({ ...opts, sampleTypes })
	test.deepEqual(
		getSampleTypes(holder),
		[
			['P1', 'patient'],
			['P1_1', 'visit'],
			['P1_1_BM_neg', 'sample'],
			['P1_1_BM_pos', 'sample'],
			['P1_1_PB', 'specimen'],
			['P1_1_PB_Whole', 'sample'],
			['P1_2', 'visit'],
			['P1_2_BM', 'specimen']
		],
		'Should print the name of the sample type in the row of a sample, also of the root, and none for a sample without a type or with a type that has no name.'
	)
	test.deepEqual(
		getHeaders(holder),
		['Sample', 'Type'],
		'Should render a header row with the column of the sample types.'
	)
	const types = holder.selectAll('[data-testid="sjpp-sampleview-switcher-sampletype"]').nodes() as HTMLElement[]
	const lefts = types.map(type => Math.round(type.getBoundingClientRect().left))
	const tabs = holder.selectAll('[role="tab"]').nodes() as HTMLElement[]
	test.ok(
		lefts.every(left => left == lefts[0]) && tabs.every(tab => tab.getBoundingClientRect().right <= lefts[0]),
		'Should print the sample types in one column, after the sample names of all levels.'
	)
	test.deepEqual(
		getTabs(holder).map(t => t.name),
		names(typed),
		'Should keep the sample type out of the button of a sample, which is named by the sample alone.'
	)

	renderSampleSwitcher(opts)
	test.deepEqual(getSampleTypes(holder), [], 'Should print no sample type for a dataset without sample types.')
	test.deepEqual(getHeaders(holder), [], 'Should render no column of sample types for a dataset without sample types.')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSampleSwitcher(): columns of the data that a sample may have', async function (test) {
	const holder = getHolder()
	const chosen: string[] = []
	// by the name of a sample: what it has of the first kind of data
	const dna: { [name: string]: SampleData } = {
		P1_1_BM_pos: { kind: 'data', names: ['Disco plot', 'Driver alterations'] },
		P1_1_BM_neg: { kind: 'note', note: 'No alterations found.' }
	}
	// what the samples have of the second kind of data is told later
	let tellCells!: () => void
	const cellsTold = new Promise<void>(resolve => (tellCells = resolve))
	const asked: string[] = []
	const dataColumns: DataColumn[] = [
		{
			key: 'dna',
			label: 'DNA alteration',
			get: async sample => {
				asked.push(sample.sampleName)
				if (sample.sampleName == 'P1_2') throw 'cannot load'
				return dna[sample.sampleName] || { kind: 'none' }
			}
		},
		{
			key: 'cells',
			label: 'Single cell of a long name',
			get: async sample => {
				await cellsTold
				return sample.sampleName == 'other' ? { kind: 'data', names: [] } : { kind: 'none' }
			}
		},
		{
			// no sample has the data: one has a note, and one cannot be told
			key: 'imaging',
			label: 'Imaging',
			get: async sample => {
				if (sample.sampleName == 'P1_2') throw 'cannot load'
				return sample.sampleName == 'P1_1_BM_neg' ? { kind: 'note', note: 'Not imaged.' } : { kind: 'none' }
			}
		}
	]
	renderSampleSwitcher({
		holder,
		samples: shown,
		root: patient,
		active: shown[3],
		dataColumns,
		onChoose: name => chosen.push(name)
	})
	/** the cells of a data column, by sample name */
	const getCells = (key: string) =>
		new Map(
			getRows(holder).map(row => [
				row.querySelector('[role="tab"]')!.textContent,
				row.querySelector(`[data-testid="sjpp-sampleview-switcher-data"][data-key="${key}"]`) as HTMLElement
			])
		)
	/** the samples of a data column by the state of their cell, but those without the data */
	const getStates = (key: string) =>
		[...getCells(key)].map(([name, cell]) => [name, cell.dataset.state]).filter(([, state]) => state != 'none')
	const isShown = (cell: HTMLElement) => getComputedStyle(cell).display != 'none'
	const allCells = () => dataColumns.flatMap(column => [...getCells(column.key).values()])

	test.deepEqual(
		asked,
		names(shown),
		'Should ask what each sample of the tree has of the data of a column, the root too.'
	)
	test.ok(
		allCells().every(cell => cell.dataset.state == 'pending' && cell.children.length == 1),
		'Should mark each cell as pending until what its sample has is told.'
	)
	test.deepEqual(getHeaders(holder), [], 'Should render no header row while no sample is known to have data.')
	test.notOk(allCells().some(isShown), 'Should not show a data column while no sample is known to have its data.')
	const widthBefore = (holder.select('[data-testid="sjpp-sampleview-switcher-tree"]').node() as HTMLElement).offsetWidth

	// the cells of the first and the last column are told
	await new Promise(resolve => setTimeout(resolve, 0))
	test.deepEqual(
		getStates('dna'),
		[
			['P1_1_BM_neg', 'note'],
			['P1_1_BM_pos', 'data'],
			['P1_2', 'unknown']
		],
		'Should set the cell of a sample by what it has of the data, and as unknown when that cannot be told.'
	)
	test.deepEqual(
		getHeaders(holder),
		['Sample', 'DNA alteration'],
		'Should render a header row with the label of a data column once a sample has its data, after the sample name.'
	)
	const dnaCells = getCells('dna')
	test.ok([...dnaCells.values()].every(isShown), 'Should show the cells of all samples of a column that is shown.')
	test.deepEqual(
		['P1', 'P1_1_BM_pos', 'P1_1_BM_neg', 'P1_2'].map(name => [
			dnaCells.get(name)!.children.length,
			dnaCells.get(name)!.textContent,
			dnaCells.get(name)!.title
		]),
		[
			[0, '', 'DNA alteration: none'],
			[1, '', 'DNA alteration: Disco plot, Driver alterations'],
			[1, '', 'DNA alteration: No alterations found.'],
			[1, '?', 'DNA alteration: could not be checked: cannot load']
		],
		'Should leave the cell of a sample without the data empty, mark that of one with the data or with a note, and tell in the tooltip of the cell what the sample has of the data, its note, or why it cannot be told.'
	)
	const marks = ['P1_1_BM_pos', 'P1_1_BM_neg'].map(name => getComputedStyle(dnaCells.get(name)!.firstElementChild!))
	test.ok(
		marks[0].backgroundColor != marks[1].backgroundColor && marks[0].width == marks[1].width,
		'Should fill the mark of a sample with the data, and not that of a sample with only a note.'
	)
	test.deepEqual(
		getStates('imaging'),
		[
			['P1_1_BM_neg', 'note'],
			['P1_2', 'unknown']
		],
		'Should set the cells of a column that no sample has the data of.'
	)
	test.notOk(
		[...getCells('imaging').values()].some(isShown),
		'Should not show a column of which samples only have a note, or cannot be told.'
	)
	/** the description of the button of a sample, which a screen reader tells */
	const getDescription = (name: string) =>
		getRows(holder)
			.map(row => row.querySelector('[role="tab"]')!)
			.find(tab => tab.textContent == name)!
			.getAttribute('aria-description')
	test.deepEqual(
		['P1', 'P1_1_BM_pos', 'P1_1_BM_neg', 'P1_2', 'other'].map(getDescription),
		[
			null,
			'DNA alteration: Disco plot, Driver alterations',
			'DNA alteration: No alterations found.',
			'DNA alteration: could not be checked: cannot load',
			null
		],
		'Should describe the button of a sample by the tooltips of its marks in the columns that are shown, and not that of a sample without a mark.'
	)
	test.deepEqual(
		getStates('cells').map(([, state]) => state),
		shown.map(() => 'pending'),
		'Should keep the cells of a column pending while those of another are told.'
	)
	test.notOk([...getCells('cells').values()].some(isShown), 'Should not show a column whose cells are pending.')
	tellCells()
	await new Promise(resolve => setTimeout(resolve, 0))
	test.deepEqual(getStates('cells'), [['other', 'data']], 'Should set the cells of a column once they are told.')
	test.equal(
		getCells('cells').get('other')!.title,
		'Single cell of a long name: available',
		'Should tell in the tooltip that a sample has the data, when what it has of it is not named.'
	)
	test.deepEqual(
		['other', 'P1_1_BM_pos'].map(getDescription),
		['Single cell of a long name: available', 'DNA alteration: Disco plot, Driver alterations'],
		'Should describe the button of a sample once a column that marks it is shown, and keep the description of the others.'
	)
	test.deepEqual(
		getHeaders(holder),
		['Sample', 'DNA alteration', 'Single cell of a long name'],
		'Should show the columns that a sample has the data of in their order, and not a column that no sample has the data of.'
	)

	const header = holder.select('[data-testid="sjpp-sampleview-switcher-header"]').node() as HTMLElement
	for (const [i, key] of ['dna', 'cells'].entries()) {
		const cellBoxes = [...getCells(key).values()].map(cell => cell.getBoundingClientRect())
		const headerBox = header.children[i + 1].getBoundingClientRect()
		test.ok(
			cellBoxes.every(box => Math.abs(box.left - headerBox.left) < 1 && Math.abs(box.width - headerBox.width) < 1),
			`Should place the cells of the column ${key} under its header.`
		)
	}
	const headerBox = header.children[2].getBoundingClientRect()
	test.ok(headerBox.width <= 90 && headerBox.height > 20, 'Should wrap a long header of a data column.')
	const tree = holder.select('[data-testid="sjpp-sampleview-switcher-tree"]').node() as HTMLElement
	const lastBox = header.children[2].getBoundingClientRect()
	test.ok(
		tree.offsetWidth > widthBefore && Math.abs(tree.getBoundingClientRect().right - lastBox.right) < 1,
		'Should widen the tree by the columns that are shown, and leave no room for one that is not.'
	)
	test.equal(holder.selectAll('button').size(), shown.length, 'Should render no button besides those of the samples.')

	dnaCells.get('P1_1_BM_pos')!.click()
	dnaCells.get('P1_1_BM_neg')!.click()
	test.deepEqual(chosen, ['P1_1_BM_pos'], 'Should choose a sample by a click on a cell of its row, but the active one.')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('combineSampleData(): what a sample has of a kind of data that is of several', function (test) {
	const told = (value: SampleData): PromiseSettledResult<SampleData> => ({ status: 'fulfilled', value })
	const failed: PromiseSettledResult<SampleData> = { status: 'rejected', reason: 'cannot load' }
	const none = told({ kind: 'none' })
	const note = told({ kind: 'note', note: 'Assayed, nothing found.' })
	test.deepEqual(
		combineSampleData([
			none,
			told({ kind: 'data', names: ['A', 'B'] }),
			note,
			failed,
			told({ kind: 'data', names: [] }),
			told({ kind: 'data', names: ['C'] })
		]),
		{ kind: 'data', names: ['A', 'B', 'C'] },
		'Should have the data when the sample has that of any, with the names of what it has in their order, whatever the others are.'
	)
	test.deepEqual(
		combineSampleData([none, told({ kind: 'data', names: [] })]),
		{ kind: 'data', names: [] },
		'Should have the data without a name, when what the sample has is not named.'
	)
	test.throws(
		() => combineSampleData([none, note, failed, { status: 'rejected', reason: 'another' }]),
		/^cannot load$/,
		'Should throw why it cannot be told of the first that cannot be told, when the sample has the data of none of the others.'
	)
	test.deepEqual(
		combineSampleData([none, note, told({ kind: 'note', note: 'Not sequenced.' })]),
		{ kind: 'note', note: 'Assayed, nothing found. Not sequenced.' },
		'Should have the notes of a sample without the data.'
	)
	test.deepEqual(combineSampleData([none, none]), { kind: 'none' }, 'Should have no data when the sample has none.')
	test.deepEqual(combineSampleData([]), { kind: 'none' }, 'Should have no data of a kind of data that is of nothing.')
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
		getSampleTypes(holder),
		[
			['P1', 'patient'],
			['S0', 'diagnosis sample'],
			['S1', 'germline sample'],
			['S2', 'germline sample']
		],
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
