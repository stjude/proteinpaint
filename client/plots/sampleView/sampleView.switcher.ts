import { select } from 'd3-selection'
import type { Sample } from './sampleView.tiles.ts'

/*********************************************************************
 * The switcher of sample view: the control above the tiles that chooses,
 * among the shown samples, the sample whose tiles are shown.
 *
 * - tree: the samples under their root sample (e.g. a patient), when they
 *   are of more than one level, such as patient > visit > specimen > sample,
 *   or when the root is not one of them, as a patient that only groups its
 *   samples: the tree is then what shows the root, even above one sample.
 *   Each sample has a row, indented by its level under the root, with a
 *   line from its parent, and its sample type after its name
 * - buttons: a few samples of one level
 * - dropdown: many samples of one level
 * - none: a single sample
 *********************************************************************/

/** a sample in the tree of the shown samples */
export type SampleNode = {
	sample: Sample
	/** whether the sample is one of the shown samples: a root that only groups its samples is not */
	selectable: boolean
	children: SampleNode[]
}

export type SwitcherLayout =
	| { kind: 'none' }
	| { kind: 'tree'; root: SampleNode }
	| { kind: 'buttons'; samples: Sample[] }
	| { kind: 'dropdown'; samples: Sample[] }

export type SwitcherOpts = {
	/** d3 selection; emptied here */
	holder: any
	/** the shown samples, with .parentId when they are the samples related to a sample */
	samples: Sample[]
	/** the root sample of the shown samples, e.g. the patient, when known */
	root?: Sample
	/** the sample whose tiles are shown, one of samples */
	active: Sample
	/** termdbConfig.sampleTypes: the name of the sample type of a sample is shown in the tree */
	sampleTypes?: { [id: string]: { name?: string } }
	/** called with the name of a sample that is not the active one */
	onChoose: (sampleName: string) => void
}

/** most samples shown as switcher buttons; more are shown in a dropdown */
const buttonsLimit = 8
/** of the tree, in px: the height of a row, the indent of the child samples under the name of their parent, and
 * the indent of a sample from the line of its parent, which a line to the sample crosses */
const rowHeight = 22
const childrenIndent = 12
const branchIndent = 16
const lineColor = '#9ca3af'

export function renderSampleSwitcher(opts: SwitcherOpts) {
	opts.holder.attr('role', null).selectAll('*').remove()
	const layout = getSwitcherLayout(opts.samples, opts.root)
	switch (layout.kind) {
		case 'none':
			return
		case 'tree':
			return renderTree(layout.root, opts)
		case 'buttons':
			return renderButtons(layout.samples, opts)
		case 'dropdown':
			return renderDropdown(layout.samples, opts)
	}
}

export function getSwitcherLayout(samples: Sample[], root?: Sample): SwitcherLayout {
	if (!samples.length) return { kind: 'none' }
	const tree = getSampleTree(samples, root)
	if (tree) return { kind: 'tree', root: tree }
	if (samples.length < 2) return { kind: 'none' }
	return { kind: samples.length > buttonsLimit ? 'dropdown' : 'buttons', samples }
}

/** The tree of the samples under the root, by .parentId, in the order of the samples. None when a sample is not
 * under the root, as the samples that another plot passed in, or when the root is a shown sample and every other
 * sample is its child: one level is shown as a list, which has the root. A root that is not a shown sample is
 * only in the tree, so its samples are a tree also when they are of one level */
function getSampleTree(samples: Sample[], root?: Sample): SampleNode | null {
	if (!root) return null
	// the root as it is among the shown samples, if it is: the active sample is one of these
	const shownRoot = samples.find(sample => sample.sampleId == root.sampleId)
	const rootNode: SampleNode = { sample: shownRoot || root, selectable: !!shownRoot, children: [] }
	const nodes = new Map<any, SampleNode>([[root.sampleId, rootNode]])
	for (const sample of samples) {
		if (sample == shownRoot) continue
		nodes.set(sample.sampleId, { sample, selectable: true, children: [] })
	}
	let hasLevels = false
	for (const sample of samples) {
		const node = nodes.get(sample.sampleId)!
		if (node == rootNode) continue
		const parent = sample.parentId == null ? undefined : nodes.get(sample.parentId)
		if (!parent) return null
		parent.children.push(node)
		if (parent != rootNode) hasLevels = true
	}
	return hasLevels || !shownRoot ? rootNode : null
}

function renderTree(root: SampleNode, opts: SwitcherOpts) {
	const div = opts.holder
		.attr('role', 'tablist')
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-switcher-tree')
		.style('display', 'inline-block')
	renderTreeNode(div, root, opts)
}

/** a sample on its own row, then its child samples, each in a branch that is indented and has the lines to it */
function renderTreeNode(holder: any, node: SampleNode, opts: SwitcherOpts) {
	const row = holder
		.append('div')
		.style('display', 'flex')
		.style('align-items', 'center')
		.style('height', rowHeight + 'px')
	if (node.selectable) renderTreeSample(row, node.sample, opts)
	else renderTreeLabel(row, node.sample)
	renderSampleType(row, node.sample, opts)
	if (!node.children.length) return
	const children = holder.append('div').style('margin-left', childrenIndent + 'px')
	for (const [i, child] of node.children.entries()) {
		const branch = children
			.append('div')
			.style('position', 'relative')
			.style('padding-left', branchIndent + 'px')
		renderBranchLines(branch, i == node.children.length - 1)
		renderTreeNode(branch, child, opts)
	}
}

/** The lines to a child sample, at the left of its branch: a horizontal line to its row, and a vertical line from
 * its parent, which goes on to the next child along the whole branch, or stops at the row of the last child */
function renderBranchLines(branch: any, isLast: boolean) {
	const middle = Math.floor(rowHeight / 2)
	branch
		.append('div')
		.attr('class', 'sjpp-sampleview-switcher-vline')
		.attr('aria-hidden', 'true')
		.style('position', 'absolute')
		.style('left', '0px')
		.style('top', '0px')
		.style('height', isLast ? middle + 'px' : '100%')
		.style('border-left', `1px solid ${lineColor}`)
	branch
		.append('div')
		.attr('class', 'sjpp-sampleview-switcher-hline')
		.attr('aria-hidden', 'true')
		.style('position', 'absolute')
		.style('left', '0px')
		.style('top', middle + 'px')
		.style('width', branchIndent - 3 + 'px')
		.style('border-top', `1px solid ${lineColor}`)
}

/** a sample of the tree, as a row to click: only the active one has a background, besides the one under the cursor */
function renderTreeSample(row: any, sample: Sample, opts: SwitcherOpts) {
	const isActive = sample == opts.active
	const background = isActive ? '#e5e7eb' : 'transparent'
	row
		.append('button')
		.attr('role', 'tab')
		.attr('aria-selected', String(isActive))
		.style('padding', '2px 6px')
		.style('border', 'none')
		.style('border-radius', '4px')
		.style('cursor', 'pointer')
		.style('white-space', 'nowrap')
		.style('background', background)
		.style('font-weight', isActive ? '600' : null)
		.text(sample.sampleName)
		.on('mouseover', event => select(event.currentTarget).style('background', isActive ? background : '#f3f4f6'))
		.on('mouseout', event => select(event.currentTarget).style('background', background))
		.on('click', () => choose(sample.sampleName, opts))
}

/** a sample that is not one of the shown samples, e.g. a patient that only groups its samples: not to click */
function renderTreeLabel(row: any, sample: Sample) {
	row.append('span').style('padding', '2px 6px').style('color', '#6b7280').text(sample.sampleName)
}

/** the name of the sample type of a sample after its name, when the dataset gives the sample a type with a name */
function renderSampleType(row: any, sample: Sample, opts: SwitcherOpts) {
	const name = sample.sampleType == null ? undefined : opts.sampleTypes?.[sample.sampleType]?.name
	if (!name) return
	row
		.append('span')
		.attr('data-testid', 'sjpp-sampleview-switcher-sampletype')
		.style('margin-left', '4px')
		.style('font-size', '.85em')
		.style('white-space', 'nowrap')
		.style('color', '#6b7280')
		.text(name)
}

function renderButtons(samples: Sample[], opts: SwitcherOpts) {
	const div = opts.holder
		.attr('role', 'tablist')
		.append('div')
		.style('display', 'flex')
		.style('flex-wrap', 'wrap')
		.style('gap', '4px')
	for (const sample of samples) renderSampleButton(div, sample, opts)
}

function renderSampleButton(holder: any, sample: Sample, opts: SwitcherOpts) {
	const isActive = sample == opts.active
	holder
		.append('button')
		.attr('role', 'tab')
		.attr('aria-selected', String(isActive))
		.style('padding', '3px 10px')
		.style('border', '1px solid #d1d5db')
		.style('border-radius', '4px')
		.style('cursor', 'pointer')
		.style('white-space', 'nowrap')
		.style('background', isActive ? '#e5e7eb' : '#fff')
		.style('font-weight', isActive ? '600' : null)
		.text(sample.sampleName)
		.on('click', () => choose(sample.sampleName, opts))
}

function renderDropdown(samples: Sample[], opts: SwitcherOpts) {
	opts.holder.append('label').style('margin-right', '5px').text(`Sample (${samples.length}):`)
	opts.holder
		.append('select')
		.on('change', event => choose(event.target.value, opts))
		.selectAll('option')
		.data(samples)
		.enter()
		.append('option')
		.attr('value', d => d.sampleName)
		.property('selected', d => d == opts.active)
		.text(d => d.sampleName)
}

function choose(sampleName: string, opts: SwitcherOpts) {
	if (sampleName != opts.active.sampleName) opts.onChoose(sampleName)
}
