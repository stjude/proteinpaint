import { getCompInit } from '#rx'
import { Menu, GeneSetEditUI, renderTable, table2col, sayerror, make_radios } from '#dom'
import {
	filterInit,
	getNormalRoot,
	filterPromptInit,
	getFilterItemByTag,
	negateFilter,
	filterJoin
} from '#filter/filter'
import { appInit } from '#termdb/app'
import { fillTermWrapper, get$id } from '#termsetting'
import { getCurrentCohortChartTypes } from './charts'
import { getColors } from '#shared/common.js'
import { rgb } from 'd3-color'
import { termType2label } from '#shared/terms.js'
import { uiLabel } from '#shared'
import { TermTypes, DMR_SCAN_ELEMENT_TYPE, NUMERIC_TERM_DA } from '#types'
import { dofetch2, dofetch3 } from '#common/dofetch'
import { getBrainImagingSampleSet } from '#plots/getBrainImagingSampleSet.ts'
import { findVolcanoHandler, getAnalysisChartType, getAnalysisLabel } from '../plots/volcano/handlers/index.ts'
import { getStarburstDeSettings } from '../plots/volcano/settings/defaults.ts'
import { getDefaultLRFeatureType } from '#tw/ligandReceptor'
import { getGEunit } from '#tw/geneExpression'
import { renderGroupMenu } from './groupMenu.ts'

/*
this
	app
		vocabApi
		opts
			genome{}
			state
				vocab{}
	state {}
		groups []
			group.name=str
			group.filter={}
		termfilter{}
			filter{}
*/

const colorScale = getColors(5)
// the most groups that one variable is made from: their overlap is found from every pair of them
export const maxGroupsPerVariable = 20

class MassGroups {
	static type = 'groups'

	constructor(opts = {}) {
		this.type = MassGroups.type
		this.selectedGroupsIdx = new Set() // set of array index for this.state.groups[], for those selected in table ui
	}

	async init() {
		this.dom = {
			holder: this.opts.holder.append('div').style('margin', '10px')
		}
		initUI(this)
		this.tip = new Menu({ padding: '0px' }) // custom term click menu
		// submenu based on this.tip; FIXME do not use fixed x offset
		this.tip2 = new Menu({ padding: '0px', offsetX: 250, offsetY: -34, parent_menu: this.tip.d.node() })
		this.tip3 = new Menu({ padding: '0px' }) // gene search tooltip
	}

	getState(appState) {
		const state = {
			termfilter: appState.termfilter,
			groups: rebaseGroupFilter(appState),
			customTerms: appState.customTerms,
			currentCohortChartTypes: getCurrentCohortChartTypes(appState),
			matrixplots: this.app.vocabApi.termdbConfig.matrixplots
		}
		return state
	}

	async main() {
		await updateUI(this)
	}

	//////////////// rest are app-specific logic

	getMassFilter() {
		if (!this.state.termfilter.filter || this.state.termfilter.filter.lst.length == 0) {
			return { type: 'tvslst', in: true, join: '', lst: [] }
		}
		const f = getNormalRoot(structuredClone(this.state.termfilter.filter)) // strip tag
		return f
	}

	/* Makes a samplelst tw from the selected groups, each of which is defined by a filter. The tw
	carries the filters and lists no sample: the server resolves the samples of a group where they
	are needed. Only sample counts are requested here. */
	async groups2samplelst(groups) {
		if (groups.length > maxGroupsPerVariable) throw `A variable can be made from up to ${maxGroupsPerVariable} groups`
		// filter0 must be passed: api-backed datasets (gdc) scope every query by the portal cohort
		// filter, and without it a count is over the entire dataset -- wrong numbers, and slow
		const filter0 = this.state.termfilter.filter0
		/* the count comes as text for display, such as "39 patients"; read its number.
		undefined when it has none, and the size of the group is then not known */
		const count = async filter => {
			const n = Number.parseInt(await this.app.vocabApi.getFilteredSampleCount(filter, filter0))
			return Number.isFinite(n) ? n : undefined
		}
		const lst = groups.map(g => ({
			name: g.name,
			color: g.color,
			filter: filterJoin([g.filter, this.state.termfilter.filter])
		}))

		if (lst.length > 1) {
			// the samples that belong to more than one group: those of any two groups together
			const pairs = []
			for (const [i, g] of lst.entries()) {
				for (const g2 of lst.slice(i + 1)) pairs.push(filterJoin([g.filter, g2.filter]))
			}
			const overlap = pairs.length == 1 ? pairs[0] : { type: 'tvslst', in: true, join: 'or', lst: pairs }
			if (await count(overlap)) {
				const ok = confirm(
					'Overlap detected: 1 or more samples belong to >1 groups. A new group will be created for these "overlap" samples.'
				)
				if (!ok) return
				const notOverlap = { ...overlap, in: false }
				for (const g of lst) g.filter = filterJoin([g.filter, notOverlap])
				lst.push({ name: 'Group overlap', filter: overlap })
			}
		}

		if (groups.length == 1) {
			// the rest of samples not in this single group, to form group2
			lst.push({
				name: 'Not in ' + groups[0].name,
				color: '#ccc',
				filter: filterJoin([negateFilter(groups[0].filter), this.state.termfilter.filter])
			})
		}

		for (const g of lst) {
			g.sampleCount = await count(g.filter)
			// the groups are resolved with the cohort filter that they are counted with here
			if (filter0 !== undefined) g.filter0 = filter0
		}
		if (groups.length == 1 && lst[1].sampleCount === 0) throw '0 samples for the other group'
		// a group without samples is left out
		return getSamplelstTWFromFilters(lst.filter(g => g.sampleCount !== 0))
	}

	updateLaunchButton() {
		// turn both off by default; selectively turn on
		this.dom.newTermSpan.style('display', 'none')
		this.dom.newTermError.text('')
		this.dom.noGroupSelected.style('display', 'none')

		if (this.state.groups.length == 0) return // no groups

		if (this.state.groups.length == 1) {
			// only one group present, launch button is always on to work on this group
			this.dom.newTermSpan.style('display', '')
			this.dom.launchButton.text(`Create variable using "${this.state.groups[0].name}"`)
			this.dom.newTermNameInput.property('value', this.state.groups[0].name + ' vs others')
			return
		}

		// 2 or more groups, button is based on the number of selected groups
		const lst = [...this.selectedGroupsIdx]
		if (lst.length == 0) {
			// none selected
			this.dom.noGroupSelected.style('display', '')
			return
		}
		// at least 1 selected, display button
		this.dom.newTermSpan.style('display', '')
		if (lst.length == 1) {
			// only 1 selected
			this.dom.launchButton.text(`Create  variable using "${this.state.groups[lst[0]]?.name}"`)
			this.dom.newTermNameInput.property('value', this.state.groups[lst[0]].name + ' vs others')
			return
		}
		this.dom.launchButton.text(`Create variable using ${lst.length} groups`)
		this.dom.newTermNameInput.property('value', lst.map(i => this.state.groups[i].name).join(' vs '))
	}

	displayCustomTerms() {
		this.dom.customTermDiv.selectAll('*').remove()
		if (this.state.customTerms.length == 0) {
			this.dom.customTermDiv
				.append('div')
				.text('No custom variables. Use above controls to create new ones. Custom variables are added to dictionary.')
				.style('font-size', '.8em')
			return
		}
		this.dom.customTermDiv
			.append('div')
			.style('margin-bottom', '10px')
			.style('font-size', '.8em')
			.text('Following custom variables are available in all charts where variables are used. Click one to delete.')
		for (const { name, tw } of this.state.customTerms) {
			const div = this.dom.customTermDiv.append('div')
			div
				.text(name)
				.attr('class', 'sja_filter_tag_btn')
				.attr('data-testid', `sjpp-custom-term-btn`)
				.style('padding', '3px 6px')
				.style('border-radius', '6px')
				.style('margin-right', '5px')
				.on('click', event => {
					const deleteCallback = () => this.app.vocabApi.deleteCustomTerm(name)
					this.showGroupsMenu(event, tw, deleteCallback)
				})
		}
	}

	newId() {
		this.lastId = get$id()
		return this.lastId
	}

	// resolves when the menu is drawn to the counts of the groups' samples with data
	showGroupsMenu(event, tw, deleteCallback) {
		const samplelstTW = structuredClone(tw)
		this.tip.clear().showunder(event.target)
		const menuDiv = this.tip.d.append('div')
		const id = this?.lastId

		const groupsInfo = menuDiv.append('div').attr('data-testid', 'sjpp-groups-menu')

		const table = table2col({ holder: groupsInfo, cellPadding: '2px 6px' })
		table.table.style('font-size', '.85em')
		for (const [grpKey, grp] of Object.entries(tw.term.values)) {
			const [c1, c2] = table.addRow()
			// color via CSSOM (.style) and label via .text() — never interpolate user values into markup
			const square = c1.append('span').style('display', 'inline-block').style('margin', '0 6px 0 0')
			if (grp.color) square.style('width', '12px').style('height', '12px').style('background-color', grp.color)
			else
				square
					.style('width', '11px')
					.style('height', '11px')
					.style('background-color', '#fff')
					.style('border', '0.1px solid black')
			c1.append('span').text(grp.label)
			// gdc etc. call them cases, not samples
			const sampleLabel = this.app.vocabApi.termdbConfig?.uiLabels?.samples || 'samples'
			// a group defined by a filter lists no sample, and carries the number that its filter selected
			const n = grp.othersGroupSampleNum || (grp.list?.length ?? tw.q.groups.find(g => g.name == grpKey)?.sampleCount)
			if (Number.isFinite(n)) c2.text(`${n.toLocaleString()} ${sampleLabel}`)
		}

		// the options of the groups and how many of their samples have each kind of data
		const drawn = renderGroupMenu({
			holder: menuDiv.append('div'),
			host: this,
			mode: 'compare',
			samplelstTW,
			insertBefore: id
		})

		//show option to delete custom variable
		menuDiv
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.attr('data-testid', 'sjpp-delete-variable')
			.text('Delete variable')
			.on('click', event => {
				deleteCallback()
				this.tip.hide()
			})
		return drawn
	}
}

export const groupsInit = getCompInit(MassGroups)

/* Creates a plot from the menu of sample groups (groupMenu.ts). The host of the menu may have its own launch(),
e.g. the sunburst of the About tab, which shows the plots tab first; else the plot is created in the app.
self{}: the host of the menu, see GroupMenuHost in groupMenu.ts */
export function launchPlot(self, config) {
	if (self.launch) return self.launch(config)
	return self.app.dispatch({ type: 'plot_create', config })
}

/* hides the menus of the host of the menu of sample groups, and destroys a picker that is drawn in them */
export function closeGroupMenus(self) {
	self.picker?.destroy()
	self.picker = undefined
	self.tip?.hide()
	self.tip2?.hide()
	self.tip3?.hide()
}

/* The groups of a samplelst tw as termdb/dataAvailability takes them: a group defined by a filter, or one
that lists its samples. An in:false group lists the samples of the group that it is the rest of, so it
is given as the filter of that rest. */
export function getAvailabilityGroups(samplelstTW, termfilter = {}) {
	return samplelstTW.q.groups.map(g => {
		if (g.in === false && Array.isArray(g.values)) {
			const { name, filter, filter0 } = getOthersGroup(g, termfilter)
			return filter0 === undefined ? { name, filter } : { name, filter, filter0 }
		}
		if (isFilterGroup(g)) {
			const group = { name: g.name, filter: g.filter }
			if (g.filter0 !== undefined) group.filter0 = g.filter0
			if (g.sampleMapping !== undefined) group.sampleMapping = g.sampleMapping
			return group
		}
		return { name: g.name, values: (g.values || []).map(v => ({ sampleId: v.sampleId })) }
	})
}

// a group of a samplelst tw that is defined by a filter and lists no sample
function isFilterGroup(group) {
	return !!group.filter && !Array.isArray(group.values)
}

// whether the mutations of the groups can be compared in the genome browser
export function canCompareMutations(self, samplelstTW) {
	if (!self.state.currentCohortChartTypes.includes('genomeBrowser')) return false
	if (!self.app.vocabApi.termdbConfig.queries?.snvindel) return false // for now only allow for snvindel
	if (self.app.vocabApi.termdbConfig.queries.snvindel.details) return false // allows to disable this option for sjlife
	return samplelstTW.q.groups.length == 2 // hardcoded to only support 2 groups
}

export function mayAddGenomebrowserOption(menuDiv, self, samplelstTW) {
	if (!canCompareMutations(self, samplelstTW)) return
	menuDiv
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.attr('data-testid', 'sjpp-genome-browser-option')
		.text('Compare mutations')
		.on('click', () => compareMutations(self, samplelstTW))
}

// the genome browser with a mutation track of each of the two groups
export function compareMutations(self, samplelstTW) {
	closeGroupMenus(self)
	const [f1, f2] = makeFiltersFromTwoSampleGroups(samplelstTW)
	const config = {
		chartType: 'genomeBrowser',
		snvindel: { shown: true, filter: f1 }, // code filter in 1st tk
		subMds3Tks: [{ filterObj: f2 }] // code filter in 2nd tk
	}
	launchPlot(self, config)
}

// the brain templates, each with the number of the groups' samples with an image on it, under the anchor
export async function showBrainImagingMenu(self, samplelstTW, anchor) {
	const NIdata = self.app.vocabApi.termdbConfig?.queries?.NIdata
	const tip = self.tip2
	tip.clear().showunderoffset(anchor)
	const submenu = tip.d.append('div')
	const wait = submenu.append('div').style('margin', '5px').style('opacity', 0.5).text('Loading...')

	/* unique explicitly-listed samples of this samplelst variable.
	a complement group ("Not in X", in:false) reuses the primary group's list
	to mark "everyone else"; its list entries are not its own members, so skip it
	to avoid sending (and summing) the same sample twice */
	const seen = new Set()
	const sampleNames = []
	let listedItemCount = 0
	const addName = name => {
		listedItemCount++
		if (!name || seen.has(name)) return
		seen.add(name)
		sampleNames.push(name)
	}
	for (const grp of Object.values(samplelstTW.term.values)) {
		if (grp.in === false) continue
		for (const item of grp.list || []) addName(item.sample)
	}
	// a group defined by a filter lists no sample: its samples are those that the filter selects
	try {
		for (const g of samplelstTW.q.groups) {
			if (!isFilterGroup(g)) continue
			const lst = await self.app.vocabApi.getFilteredSampleList(g.filter, g.filter0, 'parentToChildren')
			for (const s of lst) addName(s.name)
		}
	} catch (e) {
		wait.text(`Cannot get the samples of the groups: ${e?.message || e}`)
		return
	}
	// the divide-by samplelst term buckets any extra sample into the complement
	// group server-side (NOT IN sql), so a "vs others" comparison works by
	// sending every imaging sample rather than only the listed ones
	const hasComplement = Object.values(samplelstTW.term.values).some(g => g.in === false)
	if (!sampleNames.length) {
		// distinguish an empty variable from sample names hidden by permissions
		wait.text(listedItemCount ? 'Sample names are not accessible' : 'No samples in this variable')
		return
	}

	// let user select a template; show imaging availability per template.
	// per-template try/catch: one broken template must not hide the others
	const entries = await Promise.all(
		Object.keys(NIdata.references).map(async refKey => {
			try {
				const available = await getBrainImagingSampleSet(
					self.app.vocabApi.vocab.genome,
					self.app.vocabApi.vocab.dslabel,
					refKey
				)
				return { refKey, available }
			} catch (e) {
				return { refKey, error: e.message || e }
			}
		})
	)
	wait.remove()

	for (const { refKey, available, error } of entries) {
		if (error) {
			sayerror(submenu, `${refKey}: ${error}`)
			continue
		}
		const groupNames = sampleNames.filter(name => available.has(name))
		const otherCount = hasComplement ? available.size - groupNames.length : 0
		const row = submenu
			.append('div')
			.text(
				`${refKey} (${groupNames.length} of ${sampleNames.length} with imaging` +
					(otherCount ? `, vs ${otherCount} others)` : ')')
			)
		if (!groupNames.length) {
			row.attr('class', 'sja_menuoption_not_interactive').style('opacity', 0.5)
			continue
		}
		// with a complement group, send all imaging samples so the "others"
		// panel is populated; otherwise only the variable's own samples
		const names = hasComplement ? [...available] : groupNames
		row.attr('class', 'sja_menuoption sja_sharp_border').on('click', async () => {
			closeGroupMenus(self)
			// use the custom variable as the divide-by term, so each group
			// renders as its own panel on the shared template
			const divideByTW = structuredClone(samplelstTW)
			await fillTermWrapper(divideByTW, self.app.vocabApi)
			// default slice positions are resolved by getPlotConfig()
			// from the template's dataset-configured parameters
			launchPlot(self, {
				chartType: 'brainImaging',
				queryKey: refKey,
				selectedSampleFileNames: names.map(name => name + '.nii'),
				divideByTW
			})
		})
	}
}

// a group of a samplelst tw lists its samples, or is defined by a filter that selected some
function groupHasSamples(group) {
	return group.values?.length > 0 || (!!group.filter && group.sampleCount !== 0)
}

function makeFiltersFromTwoSampleGroups(tw) {
	const [g1, g2] = tw.q.groups
	if (!g1 || !g2) throw 'not 2 groups in tw.q.groups[]'
	return [g1, g2].map(g => {
		// a group defined by a filter is that filter
		if (g.filter && !Array.isArray(g.values)) return structuredClone(g.filter)
		return {
			in: g.in,
			join: '',
			type: 'tvslst',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: {
							name: g.name,
							type: 'samplelst',
							values: { [g.name]: { key: g.name, label: g.name, list: g.values } }
						}
					}
				}
			]
		}
	})
}

/* The premade scatterplots (maps) of the dataset, colored by the groups of the samplelst tw. One map has its own
option; more are listed in the submenu of a single option, so that they do not crowd the menu */
export function mayAddSamplescatterOption(menuDiv, self, samplelstTW) {
	// a plot of the samples of the cohort can be colored by a term, with or without a default color term.
	// not one that is colored by a column of its file, or that is made for a single sample
	const plots = (self.app.vocabApi.termdbConfig.scatterplots || []).filter(p => !p.colorColumn && !p.bySample)
	if (!plots.length) return

	if (plots.length == 1) {
		addOption(menuDiv, plots[0], `Overlay on ${plots[0].name}`)
		return
	}

	const d = menuDiv
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.attr('data-testid', 'sjpp-samplescatter-maps-option')
		.text('Overlay on map')
		.on('click', () => {
			self.picker?.destroy()
			self.picker = undefined
			self.tip2.clear().showunderoffset(d.node())
			for (const plot of plots) addOption(self.tip2.d, plot, plot.name)
		})
	d.insert('div').html('›').style('float', 'right')

	function addOption(holder, plot, text) {
		holder
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.attr('data-testid', `sjpp-samplescatter-option-${plot.name.toLowerCase()}`)
			.text(text)
			.on('click', () => {
				const config = {
					chartType: 'sampleScatter',
					name: plot.name
				}
				if (plot.sampleCategory)
					//if the plot filters by a sample category, like D1, R1
					config.sampleCategory = {
						tw: structuredClone(plot.sampleCategory.tw),
						order: plot.sampleCategory.order,
						defaultValue: plot.sampleCategory.defaultValue
					}
				if (plot.sampleType) config.sampleType = plot.sampleType //if the plot specifies the sample type to customize the legend
				config.colorTW = structuredClone(samplelstTW)

				if (plot.settings) config.settings = structuredClone(plot.settings) //if the plot specifies settings
				closeGroupMenus(self)
				launchPlot(self, config)
			})
	}
}

/* The differential analyses of two groups that the dataset supports, each opened from the row of its data in the
counts table of the groups (groupMenu.ts), with:
dataType: the kind of data of the counts table (termdb/dataAvailability) that it analyzes
label
show(self, samplelstTW, anchor): opens its pre-analysis panel, the samples with data and the run button, in self.tip2
	under the anchor */
export function getDiffAnalyses(self) {
	const { termdbConfig } = self.app.vocabApi
	const queries = termdbConfig.queries || {}
	const lst = []
	/* differential expression, one analysis: of genes, with the isoforms beside their volcano when the dataset can compare
	them. Of isoforms alone only for a dataset without gene counts */
	const expression = queries.rnaseqGeneCount
		? { dataType: 'rnaseqGeneCount', termType: TermTypes.GENE_EXPRESSION }
		: queries.isoformExpressionCount
		? { dataType: 'isoformExpressionCount', termType: TermTypes.ISOFORM_EXPRESSION }
		: undefined
	if (expression) {
		const { dataType, termType } = expression
		lst.push({
			dataType,
			label: `Differential ${getAnalysisLabel(termType, termdbConfig)} Analysis`,
			show: (self, samplelstTW, anchor) => showExpressionPreAnalysis(self, samplelstTW, termType, anchor)
		})
	}
	/* Show the DM option when the dataset has EITHER the legacy promoter matrix or any
	element class. termdb.config.ts backfills .promoter from an elements.promoter entry,
	so this is belt-and-braces for a dataset that offers only non-promoter classes --
	without the elementTypes check such a dataset would have differential methylation
	fully configured server-side and no way to reach it. */
	const dmQuery = queries.dnaMethylation
	if (dmQuery?.promoter || dmQuery?.elementTypes?.length)
		lst.push({
			dataType: 'dnaMethylation',
			label: `Differential ${termType2label(TermTypes.DNA_METHYLATION)} Analysis`,
			show: showMethylationPreAnalysis
		})
	// differential splicing, with leafcutter
	if (queries.junction?.cluster)
		lst.push({
			dataType: 'junction',
			label: `Differential ${termType2label(TermTypes.JUNCTION)} Analysis`,
			show: showSplicingPreAnalysis
		})
	// differential cell-cell communication, of a dataset with a ligand-receptor matrix
	if (getDefaultLRFeatureType(self.app.vocabApi.termdbConfig))
		lst.push({
			dataType: 'ligandReceptor',
			label: `Differential ${termType2label(TermTypes.LIGAND_RECEPTOR)} Analysis`,
			show: showLigandReceptorPreAnalysis
		})
	return lst
}

/* Opens tip, emptied, under the anchor, for a panel whose content arrives later, and returns whether the panel still
owns tip: false once tip is emptied for another panel or submenu (also another element class of this one), hidden,
or the anchor removed, e.g. by a new sunburst selection. A late response is then dropped, not drawn over the newer
content or in a closed menu. */
function openPanel(tip, anchor) {
	tip.clear().showunderoffset(anchor)
	const owner = tip.d.append('div')
	return () => owner.node().isConnected && anchor.isConnected && tip.d.style('display') != 'none'
}

async function showExpressionPreAnalysis(self, samplelstTW, termType, anchor) {
	const tip = self.tip2
	const owns = openPanel(tip, anchor)
	const loading = tip.d.append('div').text('Loading ...')
	try {
		const preAnalysisData = await getGeneExpressionPreAnalysis(self.app, samplelstTW, self.state.termfilter, termType)
		if (!owns()) return
		loading.remove()
		renderPreAnalysisData({ preAnalysisData, samplelstTW, groups: samplelstTW.q.groups, tip, termType, self })
	} catch (e) {
		if (!owns()) return
		loading.remove()
		sayerror(tip.d.append('div'), e)
	}
}

async function showMethylationPreAnalysis(self, samplelstTW, anchor) {
	const dmQuery = self.app.vocabApi.termdbConfig.queries.dnaMethylation
	const groups = []
	for (const group of samplelstTW.q.groups) {
		if (groupHasSamples(group)) {
			groups.push(group)
		} else {
			throw 'group does not contain samples for differential analysis'
		}
	}

	const tip = self.tip2
	/* The numbers of samples with methylation data, for one element class: each matrix has
	its own eligible samples, so the panel is fetched for the class it opens on and again
	for a class picked in it. A dataset without a class list sends none, as before. */
	const showPanel = async (elementType, refocus) => {
		// a class picked again before the response of an earlier one arrives owns the panel instead
		const owns = openPanel(tip, anchor)
		const loading = tip.d.append('div').text('Loading ...')
		const body = getPreAnalysisBody(
			self.app,
			groups,
			self.state.termfilter,
			elementType ? { element_type: elementType } : {}
		)
		let preAnalysisData
		try {
			preAnalysisData = await dofetch3('termdb/diffMeth', { body })
		} catch (e) {
			if (!owns()) return
			loading.remove()
			sayerror(tip.d.append('div'), e)
			return
		}
		if (!owns()) return
		loading.remove()
		if (!preAnalysisData?.data) {
			sayerror(tip.d.append('div'), 'Error retrieving pre-analysis data')
			return
		}

		// shared with differential expression; termType selects the label and drops the
		// method radios, which do not apply to methylation
		renderPreAnalysisData({
			preAnalysisData,
			samplelstTW,
			groups,
			tip,
			termType: TermTypes.DNA_METHYLATION,
			self,
			elementType,
			onElementType: v => showPanel(v, true)
		})
		// the panel was drawn again under a keyboard user's hands
		if (refocus) tip.d.select('[data-testid="sjpp-da-element-select"]').node()?.focus()
	}
	// the class the volcano would open on, where the dataset lists it
	const startClass = dmQuery.defaultElementType || 'promoter'
	await showPanel(dmQuery.elementTypes?.some(e => e.key == startClass) ? startClass : undefined)
}

function showSplicingPreAnalysis(self, samplelstTW, anchor) {
	/* The per-group cap is enforced server-side and arrives as the alert of the response, which hides
	the Run button. */
	return showRoutePreAnalysis(self, samplelstTW, anchor, { route: 'termdb/diffSplice', termType: TermTypes.JUNCTION })
}

function showLigandReceptorPreAnalysis(self, samplelstTW, anchor) {
	return showRoutePreAnalysis(self, samplelstTW, anchor, {
		route: 'termdb/singleCell/diffLR',
		termType: TermTypes.LIGAND_RECEPTOR,
		// the samples of the matrix that the analysis opens on
		params: { featureType: getDefaultLRFeatureType(self.app.vocabApi.termdbConfig) },
		getNote: getRepeatedSamplesNote
	})
}

/* The counts of a pre-analysis of one sample per patient may be under those of the samples with data: says how
many samples are left out. res.repeatedSamples is their number by group, absent when there is none */
function getRepeatedSamplesNote(res) {
	const repeated = Object.values(res.repeatedSamples || {}).reduce((sum, n) => sum + n, 0)
	if (repeated) return `One sample per patient is tested: ${repeated} repeated samples are left out.`
}

/* The differential analysis of the numeric dictionary terms of a term set of the dataset
(termdbConfig.numericDictTermDA.termSets[]), between two groups: its pre-analysis panel. It is opened
from the row of the term set in the counts table of the groups (groupMenu.ts) */
export function showNumericTermPreAnalysis(self, samplelstTW, anchor, termSet) {
	return showRoutePreAnalysis(self, samplelstTW, anchor, {
		route: 'termdb/diffNumericTerms',
		termType: NUMERIC_TERM_DA,
		params: { termSet: termSet.id },
		dataLabel: termSet.label,
		volcanoSettings: { termSet: termSet.id },
		getNote: getNumericTermPreAnalysisNote
	})
}

/* The line under the counts of the pre-analysis panel of numeric dictionary terms: the samples that are left out as
another sample of a patient, and the patients that the paired method would test, which the counts of the groups do
not tell. Exported for its unit test */
export function getNumericTermPreAnalysisNote(res) {
	const notes = [getRepeatedSamplesNote(res)]
	if (res.pairs)
		notes.push(
			`${res.pairs} patient${res.pairs == 1 ? ' has' : 's have'} a sample in each group, for the paired method.`
		)
	return notes.filter(Boolean).join(' ')
}

/* The pre-analysis panel of a differential analysis whose route counts the samples with data of the two groups:
the counts, and the button that runs the analysis.
opts.route: the route of the analysis, asked with preAnalysis: true
opts.termType: the data type of the analysis, for the labels and the methods of the panel
opts.params: what the route needs besides the groups
opts.getNote(response): a line under the counts, or nothing
opts.dataLabel: what the panel calls the data, when not by the data type
opts.volcanoSettings: volcano settings of the launch that follow from what the panel is of, such as a term set */
async function showRoutePreAnalysis(self, samplelstTW, anchor, opts) {
	const groups = []
	for (const group of samplelstTW.q.groups) {
		if (groupHasSamples(group)) {
			groups.push(group)
		} else {
			throw 'group does not contain samples for differential analysis'
		}
	}

	const tip = self.tip2
	const owns = openPanel(tip, anchor)
	const loading = tip.d.append('div').text('Loading ...')
	// get actual numbers of samples with data
	const body = getPreAnalysisBody(self.app, groups, self.state.termfilter, opts.params)
	let preAnalysisData
	try {
		preAnalysisData = await dofetch3(opts.route, { body })
	} catch (e) {
		if (!owns()) return
		loading.remove()
		sayerror(tip.d.append('div'), e)
		return
	}
	if (!owns()) return
	loading.remove()
	if (!preAnalysisData?.data) {
		sayerror(tip.d.append('div'), preAnalysisData?.error || 'Error retrieving pre-analysis data')
		return
	}

	// shared with differential expression and methylation; termType selects the label and the method radios
	renderPreAnalysisData({
		preAnalysisData,
		samplelstTW,
		groups,
		tip,
		termType: opts.termType,
		self,
		note: opts.getNote?.(preAnalysisData),
		dataLabel: opts.dataLabel,
		volcanoSettings: opts.volcanoSettings
	})
}

/* one row of a case/control table, showing a group's color, name, and number of samples with data

table: a table2col() instance
role: 'CASE' or 'CONTROL'
samplelstTW: the samplelst tw of the compared groups, .term.values[] is keyed by group name
i: index of the group in samplelstTW.q.groups[]
count: number of samples in this group that have data for the analysis
sampleLabel: what the dataset calls a sample, e.g. 'cases' on gdc

the group name and color are supplied by the user or an embedder -- a name is typed into the groups
table, and plots/DEinput.ts accepts prebuilt groups from runpp -- so both are set as text and style
properties, and must not be interpolated into markup
*/
function addGroupCountRow(table, role, samplelstTW, i, count, sampleLabel) {
	const name = samplelstTW.q.groups[i].name
	const color = samplelstTW.term.values[name].color
	const [c1, c2] = table.addRow()
	c1.append('span').style('font-size', '.8em').style('font-weight', 'bold').text(role)
	const square = c1.append('span').style('display', 'inline-block').style('margin', '0 4px')
	if (color) square.style('width', '12px').style('height', '12px').style('background-color', color)
	else
		square
			.style('width', '11px')
			.style('height', '11px')
			.style('background-color', '#fff')
			.style('border', '0.1px solid black')
	c1.append('span').text(name)
	c2.text(`${count} ${sampleLabel}`)
}

/* Provenance for datasets that assemble their counts matrix per run (gdc today): which files
back the cohort, how the one-file-per-case choice was made, and how much of the fetch is
already cached. Absent for datasets with a static counts file, so this renders nothing.

The counts above say how many cases are comparable; this says what data those cases resolve
to. Both are needed to read a result: a case with three rna-seq aliquots contributes exactly
one column, and which one is not obvious from the case count alone.

ponytail: summary only. countsFiles.multiCases[] carries the per-case candidate lists and is
not shown -- render it in an expandable table if someone actually needs to audit a specific
case, and drop it from the payload if nobody does. */
function renderCountsFileInfo(holder, preview, sampleLabel) {
	if (!preview) return

	/* every line is stated even when it is unremarkable. "0 cases had more than one file" and
	"all Tumor" are the answers a reader needs; suppressing them as boring leaves the reader unable
	to tell a clean cohort from a report that skipped the check. */
	const lines = []

	const missing = preview.casesRequested - preview.cases
	lines.push(
		`${preview.cases} of ${preview.casesRequested} ${sampleLabel} resolve to a counts file` +
			(missing > 0 ? ` — ${missing} have no open-access file` : '')
	)
	lines.push(
		`${preview.candidateFiles} candidate ${preview.candidateFiles == 1 ? 'file' : 'files'}; ` +
			`${preview.casesWithMultiple} ${sampleLabel} had more than one`
	)
	lines.push(
		'Aliquots: ' +
			Object.entries(preview.byTissueType)
				.map(([t, n]) => `${n} ${t}`)
				.join(', ')
	)

	/* only when the dataset knows what its cache is keyed on. matrixCached is the decisive case --
	an assembled cohort fetches nothing regardless of the per-file counts -- so it is worded as a
	fact, while the per-file numbers are a disk probe and are worded as what the run would do */
	if (preview.axisKnown && preview.toDownload != null)
		lines.push(
			preview.matrixCached
				? 'Fetch: none, this cohort is already assembled'
				: preview.toDownload
				? `Fetch: ${preview.cached} cached, ${preview.toDownload} to download`
				: 'Fetch: none, every file is already cached'
		)

	lines.push(`Rule: ${preview.selectionRule}`)

	const div = holder
		.append('div')
		.style('margin', '2px 0 0 5px')
		.style('padding', '0 10px')
		.style('font-size', '.85em')
		.style('opacity', 0.65)
	for (const l of lines) div.append('div').text(l)
}

/* The starburst also runs a DE of the samples with methylation and expression, which has limits of its own, such as a
lower sample limit than methylation's: the button is disabled, with the reason as its tooltip, when the server says that
the run would fail. A failed check leaves it enabled, since the run reports its own error. The note under it says what
the run would compare: the samples, and the most transcripts that each panel can have. */
async function mayDisableStarburst(btn, note, self, groups) {
	try {
		// the settings as the plot sends them, so that a cached run of these groups gives its exact numbers
		const body = getPreAnalysisBody(
			self.app,
			groups,
			self.state.termfilter,
			getStarburstDeSettings(self.app.vocabApi.termdbConfig)
		)
		// dofetch2 without serverData skips the page's response cache: a run of these groups since the last check
		// changes the answer, from the most transcripts to the exact ones
		const res = await dofetch2('termdb/methylationStarburst', { body })
		const reason = res?.error || res?.alert
		if (reason) btn.property('disabled', true).attr('title', reason)
		if (res?.transcripts) note.text(starburstNoteText(res))
	} catch (e) {
		console.log(e)
	}
}

/* What the starburst would compare: the samples with both data, and the transcripts of each panel, exact from an
earlier run of these groups, else the most that each panel can have */
export function starburstNoteText(res) {
	const n = v => v.toLocaleString()
	const t = res.transcripts
	const samples = `The isoform starburst plot compares ${n(res.sampleSize1)} vs ${n(res.sampleSize2)} samples with both`
	if (t.kind == 'plotted')
		return `${samples}, on ${n(t.promoter)} transcripts by core promoter and ${n(
			t.body
		)} by body (from an earlier run of these groups).`
	return (
		`${samples}, on up to ${n(t.promoter)} transcripts by core promoter and ${n(t.body)} by body:` +
		' those that pass the expression count filters and have 5 CpGs in the region.'
	)
}

/** Counts and available methods for the expression pre-analysis panel used by group pickers. */
/* termType: TermTypes.ISOFORM_EXPRESSION counts the samples with transcript counts. Genes when left out */
export async function getGeneExpressionPreAnalysis(app, samplelstTW, termfilter = {}, termType = undefined) {
	const groups = samplelstTW.q.groups
	if (groups.length != 2 || groups.some(g => !groupHasSamples(g))) {
		throw new Error('Differential analysis requires two groups containing samples')
	}
	const body = getPreAnalysisBody(app, groups, termfilter, termType == TermTypes.ISOFORM_EXPRESSION ? { termType } : {})
	const res = await dofetch3('termdb/DE', { body })
	if (res?.error) throw new Error(res.error)
	if (!res?.data) throw new Error('Error retrieving pre-analysis data')
	return res
}

/* The pre-analysis request of a two-group analysis, which counts the samples with data of each group: what the
request of every such route has. An in:false placeholder is replaced by the group that it stands for, as in the
request of the analysis (withOthersGroup): the placeholder lists the samples of the other group, which a route
would count as its own.
termfilter: {filter, filter0} of the app state
params: what the route needs besides the groups */
export function getPreAnalysisBody(app, groups, termfilter = {}, params = {}) {
	return {
		genome: app.vocabApi.vocab.genome,
		dslabel: app.vocabApi.vocab.dslabel,
		samplelst: {
			groups: withOthersGroup(groups, {
				...termfilter,
				filter: termfilter.filter || { type: 'tvslst', in: true, join: '', lst: [] }
			})
		},
		filter: termfilter.filter,
		filter0: termfilter.filter0,
		...params,
		preAnalysis: true
	}
}

/* Renders the group sample counts and the "Differential X Analysis" button, for both
differential gene expression and differential DNA methylation.

arg.termType selects the assay; it defaults to gene expression so existing callers are
unchanged. Only two things actually differ between the two: the label on the counts header,
and the analysis-method radios, which exist for expression alone (diffMeth.R is the only
methylation engine, so there is nothing to choose). Everything else -- the counts table, the
sample-size cap, the alert, and the plot_create dispatch -- is shared. The plot is created with
launchPlot(), so a host of the menu of sample groups that has its own launch() creates it. */
export function renderPreAnalysisData(arg) {
	const { preAnalysisData, samplelstTW, groups, holder, tip, self } = arg
	const termType = arg.termType || TermTypes.GENE_EXPRESSION
	// what the panel calls the data: by the data type, unless the caller names it, such as a term set
	const termdbConfig = self?.app?.vocabApi?.termdbConfig
	const dataLabel = arg.dataLabel || getAnalysisLabel(termType, termdbConfig, samplelstTW)
	// the parts of the panel that differ by data type
	const pre = findVolcanoHandler(termType)?.preAnalysis || {}

	if (!preAnalysisData?.data) return

	const numControl = preAnalysisData.data[samplelstTW.q.groups[0].name]
	const numCase = preAnalysisData.data[samplelstTW.q.groups[1].name]
	// the sample limit of a run (maxSampleCutoff in #shared) comes as preAnalysisData.alert: the server enforces it

	// display actual numbers of samples with assay data
	// gdc etc. call them cases, not samples
	const uiLabels = self?.app?.vocabApi?.termdbConfig?.uiLabels
	const sampleLabel = uiLabels?.samples || 'samples'

	/* the analysis methods, for expression and splicing: methylation has a single engine (diffMeth.R), so
	there is nothing to choose. Every method is listed, and one that cannot run is grayed out with the
	reason as its tooltip, by the handler of the data type; a cohort over the sample limit comes as the
	alert, which grays out every method below. */
	const lowMemoryMethods = preAnalysisData.lowMemoryMethods || []
	const total = numControl + numCase
	const options =
		pre.getMethodOptions?.({
			numControl,
			numCase,
			lowMemoryMethods,
			sampleLabel,
			pairAlert: preAnalysisData.pairAlert
		}) || []
	// with every method grayed out there is nothing to run, so the alert hides the run button
	if (options.length && options.every(o => o.disabled)) {
		const msg = `Server memory is too low to run this analysis on ${total} ${sampleLabel}. Please select a smaller cohort.`
		preAnalysisData.alert = preAnalysisData.alert ? `${preAnalysisData.alert} | ${msg}` : msg
	}
	// with an alert, such as a cohort over the sample limit, nothing can run: the methods stay listed, grayed out
	if (preAnalysisData.alert)
		for (const o of options) Object.assign(o, { disabled: true, reason: preAnalysisData.alert })

	const menuDiv = tip ? tip.d.append('div') : holder.append('div')
	/* these counts are a subset of the group sizes shown in the groups table: only the samples that
	actually have data for this assay can be compared. without this header the two numbers look like a
	bug (e.g. a GDC group of 1570 cases showing as 626 here). */
	menuDiv
		.append('div')
		.style('font-weight', 'bold')
		.style('margin', '5px 0 0 5px')
		// label kept in its natural case: lowercasing turns "DNA Methylation" into "dna methylation"
		.text(`${uiLabels?.Samples || 'Samples'} with ${dataLabel} data:`)
	const table = table2col({ holder: menuDiv })
	table.table.style('margin-left', '5px').style('padding', '5px 10px')
	addGroupCountRow(table, 'CONTROL', samplelstTW, 0, numControl, sampleLabel)
	addGroupCountRow(table, 'CASE', samplelstTW, 1, numCase, sampleLabel)

	renderCountsFileInfo(menuDiv, preAnalysisData.countsFiles, sampleLabel)
	// what the caller says of the counts
	if (arg.note)
		menuDiv
			.append('div')
			.attr('data-testid', 'sjpp-da-note-counts')
			.style('margin', '2px 0 0 5px')
			.style('padding', '0 10px')
			.style('font-size', '.85em')
			.style('opacity', 0.65)
			.text(arg.note)

	// display errors
	const alertDiv = menuDiv.append('div')
	if (preAnalysisData.alert) {
		sayerror(alertDiv, preAnalysisData.alert)
	}
	// the samples that the server leaves out of both groups, and why: the analysis is still offered
	if (preAnalysisData.sampleAlert) {
		menuDiv
			.append('div')
			.attr('data-testid', 'sjpp-groups-sample-alert')
			.style('margin', '5px')
			.style('padding', '0 10px')
			.style('max-width', '500px')
			.style('font-size', '.85em')
			.style('color', '#a6570a')
			.text(preAnalysisData.sampleAlert)
	}

	/* methylation: which elements to test and, for the de novo scan, how much of the genome, so
	that the first run is the wanted one. These are the volcano's own choices, labels and
	defaults, and stay changeable there afterwards.

	The counts and the alert above are for ONE class, because each element matrix has its own
	eligible samples. So a change of class goes back to the caller (arg.onElementType), which
	fetches the counts for that class and renders this panel again. The class is offered under an
	alert too: another class may have the samples this one lacks. */
	const classes = pre.getElementClasses?.(termdbConfig)
	const elementTypes = classes?.elementTypes || []
	const elementType = arg.elementType || classes?.defaultElementType || 'promoter'
	const isScan = elementType == DMR_SCAN_ELEMENT_TYPE
	const offersClass =
		!!arg.onElementType && elementTypes.length > 1 && elementTypes.some(e => e.key == DMR_SCAN_ELEMENT_TYPE)
	const offersStarburst = !!pre.offersStarburst?.(termdbConfig)
	const launchDEDiv =
		!preAnalysisData.alert || offersClass || options.length || offersStarburst
			? menuDiv.append('div').style('margin', '8px 5px').style('padding', '5px 10px')
			: undefined
	const addSelectRow = (label, testid, options, value, callback) => {
		const row = launchDEDiv.append('tr')
		row.append('td').attr('class', 'sja-termdb-config-row-label').style('padding', '5px').text(label)
		const select = row
			.append('td')
			.append('select')
			.attr('aria-label', label)
			.attr('data-testid', testid)
			.on('change', () => callback(select.property('value')))
		// a class label comes from the dataset, so it is set as text
		for (const o of options) select.append('option').attr('value', o.value).text(o.label)
		select.property('value', value)
		return row
	}
	if (offersClass)
		addSelectRow(
			'Element class',
			'sjpp-da-element-select',
			elementTypes.map(e => ({ value: e.key, label: e.label })),
			elementType,
			arg.onElementType
		)

	/* the methods, also under an alert, when they are all grayed out. a ds may prefer one method: gdc sets
	wilcoxon because its cohorts are large enough that edgeR's estimateDisp dominates (measured ~25x slower
	on a 1370-case cohort). this only moves the preferred method to the front -- it is preselected as the
	first method that is not grayed out -- so every method stays available and nothing changes for other
	datasets. */
	const preferredMethod = pre.getPreferredMethod?.(termdbConfig, samplelstTW)
	if (preferredMethod) {
		const i = options.findIndex(o => o.value == preferredMethod)
		if (i > 0) options.unshift(options.splice(i, 1)[0])
	}

	let selectedMethod = options.find(o => !o.disabled)?.value

	if (options.length) {
		const radioRow = launchDEDiv.append('tr')
		radioRow
			.append('td')
			.html('Method')
			.attr('aria-label', 'DE Method')
			.attr('class', 'sja-termdb-config-row-label')
			.style('padding', '5px')

		const cell = radioRow.append('td')
		const radioBtnDiv = cell.append('div')

		const radios = make_radios({
			holder: radioBtnDiv,
			inputName: `de-method-${Date.now()}`,
			options: options.map(o => ({
				...o,
				title: o.reason ? `${o.label} method: ${o.reason}` : `${o.label} method`,
				checked: o.value === selectedMethod
			})),
			styles: {
				display: 'inline-block',
				padding: '0 12px 0 0'
			},
			callback: v => (selectedMethod = v)
		})
		// why a grayed-out method cannot run
		radios.divs.attr('title', o => o.reason || null)
		const methodNote = pre.getMethodNote?.({ termdbConfig, tw: samplelstTW, numControl, numCase })
		if (methodNote)
			cell
				.append('div')
				.attr('data-testid', 'sjpp-da-note-method')
				.style('font-size', '.85em')
				.style('opacity', 0.65)
				.text(methodNote)
	}

	// option to launch the analysis
	if (!preAnalysisData.alert) {
		let scanChromosome = ''
		// the scan's extent, only while the scan is the class the panel is on
		if (isScan && elementTypes.length) {
			addSelectRow(
				'Scan',
				'sjpp-da-scan-select',
				[
					{ value: '', label: 'Whole genome' },
					// as in the volcano's control: the mitochondrion cannot carry a domain
					...(self.app.opts.genome?.majorchrorder || [])
						.filter(c => c != 'chrM' && c != 'chrMT')
						.map(c => ({ value: c, label: c }))
				],
				scanChromosome,
				v => (scanChromosome = v)
			)
		}

		launchDEDiv
			.append('button')
			.style('border', 'none')
			.style('border-radius', '20px')
			.style('padding', '10px 15px')
			.attr('data-testid', 'sjpp-da-run-btn')
			.text(`Differential ${dataLabel} Analysis`)
			.on('click', async () => {
				const volcano = { ...arg.volcanoSettings }
				// methylation carries no method; passing an undefined one would fail volcano settings validation
				if (selectedMethod) volcano.method = selectedMethod
				// settings that follow from the samples with data, such as the scaled splicing filters
				if (pre.getLaunchSettings) Object.assign(volcano, pre.getLaunchSettings(numControl + numCase))
				// a group defined by a filter lists no sample: the plot counts it by its samples with data
				for (const g of groups) {
					if (g.filter && !Array.isArray(g.values)) g.sampleCount = preAnalysisData.data[g.name]
				}
				// only what a dropdown above offered; anything else is left to the volcano's defaults
				if (offersClass) volcano.elementType = elementType
				if (isScan) {
					if (scanChromosome) volcano.scanChromosome = scanChromosome
				}
				const config = {
					chartType: getAnalysisChartType(termType),
					state: self.state,
					samplelst: { groups },
					termType,
					tw: samplelstTW,
					...(Object.keys(volcano).length ? { settings: { volcano } } : {})
				}
				if (tip) tip.hide()
				if (self.tip) self.tip.hide()
				// from the groups tab: closes it, to give its space to the new plot
				if (self.type == MassGroups.type) await self.app.dispatch({ type: 'tab_set', activeTab: -1 })
				launchPlot(self, config)
			})
	}

	/* Promoter and gene-body methylation against expression, per transcript, for the same groups. Offered here and
	not only on the volcano: a scan that calls no DMR draws no volcano, and so no button to open it from. Offered also
	when the methylation analysis is not: it compares only the samples with expression too, which its own pre-analysis
	checks, so a methylation cohort over its limit may still have a starburst. */
	if (offersStarburst) {
		const starburstBtn = launchDEDiv
			.append('button')
			.style('border', 'none')
			.style('border-radius', '20px')
			.style('padding', '10px 15px')
			.style('margin-left', '10px')
			.attr('data-testid', 'sjpp-da-starburst-btn')
			.text('Isoform Starburst Plot')
			.on('click', () => {
				if (tip) tip.hide()
				if (self.tip) self.tip.hide()
				launchPlot(self, { chartType: 'methylationStarburst', tw: samplelstTW })
			})
		const starburstNote = launchDEDiv
			.append('div')
			.attr('data-testid', 'sjpp-da-starburst-note')
			.style('margin-top', '6px')
			.style('font-size', '.85em')
			.style('opacity', 0.65)
		mayDisableStarburst(starburstBtn, starburstNote, self, groups)
	}
}

function initUI(self) {
	self.dom.filterTableDiv = self.dom.holder
		.append('div')
		.attr('data-testid', 'sjpp-groups-table')
		.style('margin-bottom', '10px')

	// row of buttons
	const btnRow = self.dom.holder.append('div')

	// btn 1: prompt to add new group
	self.dom.addNewGroupBtnHolder = btnRow
		.append('span')
		.attr('data-testid', 'sjpp-add-group')
		.style('margin-right', '20px')

	// btn 2: patch of controls to create new term
	self.dom.newTermSpan = btnRow.append('span') // contains "create button" and <input>, so they can toggle on/off together
	self.dom.newTermSpan.append('span').style('padding-left', '15px').text('Add variable:')
	self.dom.newTermNameInput = self.dom.newTermSpan
		.append('input')
		.attr('type', 'text')
		.attr('data-testid', 'sjpp-new-variable-name')
		.on('input', () => self.dom.newTermError.text(''))

	self.dom.launchButton = self.dom.newTermSpan
		.append('button')
		.style('margin-left', '5px')
		.attr('data-testid', 'sjpp-create-new-variable-btn')
		.on('click', () => clickLaunchBtn(self))

	// msg: why the variable is not created
	self.dom.newTermError = self.dom.newTermSpan
		.append('span')
		.attr('data-testid', 'sjpp-create-new-variable-error')
		.style('margin-left', '10px')
		.style('color', 'red')

	// msg: none selected
	self.dom.noGroupSelected = btnRow.append('span').text('No groups selected').style('opacity', 0.5)

	// bottom box to list custom terms
	self.dom.customTermDiv = self.dom.holder
		.append('div')
		.attr('data-testid', 'sjpp-custom-terms')
		.style('margin', '20px')
		.style('border-left', 'solid 1px black')
		.style('padding', '10px')
}

async function updateUI(self) {
	// prompt button is an instance to a blank filter, can only make the button after state is filled
	// but not in instance.init()

	// create "Add new group" button as needed
	if (!self.filterPrompt) {
		self.filterPrompt = await filterPromptInit({
			holder: self.dom.addNewGroupBtnHolder,
			vocabApi: self.app.vocabApi,
			emptyLabel: 'Add group',
			termdbConfig: self.app.vocabApi.termdbConfig,
			callback: f => {
				addNewGroup(self.app, f, self.state.groups)
			},
			debug: self.opts.debug
		})
	}

	// filterPrompt.main() always empties the filterUiRoot data
	self.filterPrompt.main(self.getMassFilter()) // provide mass filter to limit the term tree

	// duplicate groups[] array to mutate and add to action.state for dispatching
	const groups = structuredClone(self.state.groups)

	if (!groups.length) {
		// no groups, do not show launch button, hide table
		self.updateLaunchButton()
		self.dom.filterTableDiv.style('display', 'none')
		self.displayCustomTerms()
		return
	}

	// clear table and populate rows
	self.dom.filterTableDiv.style('display', '').selectAll('*').remove()

	const tableArg = {
		div: self.dom.filterTableDiv,
		columns: [
			{}, // blank column to add delete buttons
			{
				label: 'NAME',
				editCallback: async (i, cell) => {
					const newName = cell.value
					const index = self.state.groups.findIndex(group => group.name == newName)
					if (index != -1) {
						alert(`Group named ${newName} already exists`)
						updateUI(self)
					} else
						await self.app.dispatch({
							type: 'rename_group',
							index: i,
							newName: cell.value
						})
				}
			},
			{
				label: 'COLOR',
				editCallback: async (i, cell) => {
					await self.app.dispatch({
						type: 'change_color_group',
						index: i,
						newColor: cell.color
					})
				}
			},
			// dataset may rename what a row counts (GDC: cases, not samples). singular, like the count
			// cells below that already use uiLabels
			{ label: `#${uiLabel(self.app.vocabApi.termdbConfig?.uiLabels, 'Sample', 'Sample').toUpperCase()}` },
			{ label: 'FILTER' }
		],
		rows: [],
		striped: false, // no alternating row bg color so delete button appears more visible
		showLines: false
	}
	for (const [i, g] of groups.entries()) {
		tableArg.rows.push([
			{}, // blank cell to add delete button
			{ value: g.name, dataTestId: `sjpp-groups-name-${i}` }, // to allow click to show <input>
			{ color: g.color },
			{ value: 'Loading...' }, // sample count is lazily retrieved to not to hold up table rendering
			{} // blank cell to show filter ui
		])
	}

	// clear existing selected groups
	self.selectedGroupsIdx.clear()

	if (groups.length == 1) {
		// only one group, add index 0
		self.selectedGroupsIdx.add(0)
	} else {
		// more than 1 group, show checkboxes for each row
		tableArg.noButtonCallback = (i, node) => {
			if (node.checked) self.selectedGroupsIdx.add(i)
			else self.selectedGroupsIdx.delete(i)
			self.updateLaunchButton() // update button text, based on how many groups are selected
		}
		//
		tableArg.selectedRows = []
		for (let i = 0; i < groups.length; i++) {
			tableArg.selectedRows.push(i) // check all rows by default
			self.selectedGroupsIdx.add(i)
		}
	}

	renderTable(tableArg)

	// after rendering table, iterate over rows again to fill cells with control elements
	for (const [i, row] of tableArg.rows.entries()) {
		// add delete button in 1st cell
		row[0].__td
			.append('div')
			.attr('class', 'sja_menuoption')
			.attr('data-testid', 'sjpp-delete-group')
			.style('padding', '1px 6px')
			.html('&times;')
			.on('click', () => {
				const group = groups[i]
				self.app.vocabApi.deleteGroup(group.name)
			})

		// create filter ui in its cell
		const group = groups[i]
		filterInit({
			holder: row[4].__td,
			vocabApi: self.app.vocabApi,
			termdbConfig: self.app.vocabApi.termdbConfig,
			callback: f => {
				if (!f || f.lst.length == 0) {
					// blank filter (user removed last tvs from this filter), delete this element from groups[]
					const i = groups.findIndex(g => g.name == group.name)
					groups.splice(i, 1)
				} else {
					// update filter
					group.filter = f
				}
				self.app.dispatch({
					type: 'app_refresh',
					state: { groups }
				})
			}
		}).main(group.filter)

		self.app.vocabApi
			.getFilteredSampleCount(groups[i].filter, self.state.termfilter.filter0)
			.then(n => row[3].__td.text(n))
			.catch(e => row[3].__td.text('n/a').attr('title', e?.message || e))
	}

	self.updateLaunchButton()

	self.displayCustomTerms()
}

async function clickLaunchBtn(self) {
	// click button to create samplelst tw
	// collect groups in use
	const groups = []
	for (const i of self.selectedGroupsIdx) {
		const g = self.state.groups[i]
		if (g) groups.push(g)
	}

	if (groups.length == 0) throw 'No groups, should not happen'

	const name = self.dom.newTermNameInput.property('value').trim()
	// a custom variable is found and deleted by its name
	if (self.state.customTerms.some(t => t.name == name)) {
		self.dom.newTermError.text(`A variable named "${name}" already exists`)
		return
	}
	self.dom.newTermError.text('')

	// disable the button while waiting for the sample counts of the groups
	const label = self.dom.launchButton.text()
	self.dom.launchButton.property('disabled', true).text('Creating...')
	try {
		// 1 or more groups are in use, generate samplelst tw and save it to state
		const tw = await self.groups2samplelst(groups)
		if (!tw) return
		tw.term.name = name
		self.app.vocabApi.addCustomTerm({ name, tw })

		self.dom.newTermSpan.style('display', 'none')
	} finally {
		self.dom.launchButton.property('disabled', false).text(label)
	}
}

/*
s = {groups[ {filter} ], termfilter{filter} }
termfilter is mass global filter
if provided, need to "rebase" group's visible filter to it
a group filter contains the shadowy global filter from previous state. when new state is provided, need to replace it
*/
export function rebaseGroupFilter(s) {
	if (!s.termfilter?.filter || s.termfilter.filter.lst.length == 0) {
		// blank filter
		return s.groups
	}
	const groups = [] // new groups
	for (const g of s.groups) {
		const f = getNormalRoot(structuredClone(s.termfilter.filter))
		const f2 = getFilterItemByTag(g.filter, 'filterUiRoot')
		if (!f2) {
			groups.push(g)
			continue
		}
		f.lst.push(f2)
		f.join = f.lst.length > 1 ? 'and' : ''
		const g2 = {
			name: g.name,
			filter: f,
			color: g.color
		}
		groups.push(g2)
	}
	return groups
}

export async function openPlot(chartType, term, term2, app, id, newId) {
	await app.dispatch({ type: 'plot_create', config: plotConfig(chartType, term, term2, id, newId) })
}

/* the config of a plot of a term divided by a second term, such as a samplelst tw; inserted before the plot `id`
when given */
export function plotConfig(chartType, term, term2, id, newId) {
	const config = { chartType, term, term2 }
	if (id) config.insertBefore = id
	if (newId) config.id = newId()
	return config
}

export async function openSummaryPlot(tw, samplelstTW, app, id, newId) {
	await app.dispatch({ type: 'plot_create', config: summaryConfig(tw, samplelstTW, id, newId) })
}

/* the config of the summary of a term divided by the groups of a samplelst tw */
export function summaryConfig(tw, samplelstTW, id, newId) {
	const config = plotConfig('summary', tw, samplelstTW, id, newId)
	config.childType = tw.q?.mode == 'continuous' ? 'violin' : 'barchart'
	return config
}

export async function showTree(
	div,
	callback,
	app,
	tip,
	treeState = { tree: { usecase: { target: 'default', detail: 'term' } } }
) {
	const activeCohort = app.getState().activeCohort
	const state = { activeCohort, ...treeState }
	tip.clear().showunderoffset(div.node())
	appInit({
		holder: tip.d.append('div').attr('data-testid', 'sjpp-term-picker'),
		vocabApi: app.vocabApi,
		state,
		tree: {
			click_term: tw => {
				callback(tw)
				tip.hide()
				if (tip.dnode.parent_menu) tip.dnode.parent_menu.style.display = 'none'
			}
		}
	})
}
export function addPlotMenuItem(chartType, div, text, tip, samplelstTW, id, parent, openOnTop = false) {
	const d = div
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.attr('data-testid', `sjpp-${chartType}-option`)
		.text(text)
		.on('click', e => {
			const state = { tree: { usecase: { target: chartType, detail: 'term' } } }
			if (chartType == 'survival') state.nav = { header_mode: 'hide_search' }
			showTree(
				d,
				tw => {
					launchPlot(parent, plotConfig(chartType, tw, samplelstTW, id, openOnTop ? () => parent.newId : null))
				},
				parent.app,
				tip,
				state
			)
		})
	d.insert('div').html('›').style('float', 'right')
}

export function mayAddHierClusterPlotMenuItem(chartType, div, text, tip, samplelstTW, id, parent, openOnTop = false) {
	if (!parent.state.currentCohortChartTypes.includes('geneExpression')) return
	const itemDiv = div
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.attr('data-testid', `sjpp-hiercluster-option`)
		.text(text)
		.on('click', () => showHierClusterMenu(parent, samplelstTW, itemDiv.node(), tip))
	itemDiv.insert('div').html('›').style('float', 'right')
}

/* the gene search under the anchor, whose genes are plotted by the groups of the samplelst tw: one gene in a
summary, two in a scatter colored by the groups, more in a hierCluster divided by the groups
parent: the host of the menu of sample groups (groupMenu.ts) */
export function showHierClusterMenu(parent, samplelstTW, anchor, tip = parent.tip2) {
	tip.clear().showunderoffset(anchor)

	new GeneSetEditUI({
		holder: tip.d,
		genome: parent.app.opts.genome,
		geneList: [],
		vocabApi: parent.app.vocabApi,
		mode: TermTypes.GENE_EXPRESSION,
		callback: async ({ geneList, groupName }) => {
			const group = { name: groupName, lst: [], type: 'hierCluster' }
			const lst = group.lst.filter(tw => tw.term.type != 'geneExpression')

			const tws = await Promise.all(
				geneList.map(async d => {
					const gene = d.symbol || d.gene
					const unit = getGEunit(parent.app.vocabApi)
					const name = `${gene} ${unit}`
					const term = { gene, name, type: 'geneExpression' }
					let tw = group.lst.find(tw => tw.term.name == d.symbol || tw.term.name == d.gene)
					if (!tw) {
						tw = { term, q: {} }
					}
					return tw
				})
			)

			// close geneset edit ui after clicking submit
			closeGroupMenus(parent)

			if (tws.length == 1) {
				launchPlot(parent, { chartType: 'summary', term: tws[0], term2: samplelstTW })
				return
			}

			if (tws.length == 2) {
				launchPlot(parent, { chartType: 'summary', term: tws[0], term2: tws[1], colorTW: samplelstTW })
				return
			}

			group.lst = [...lst, ...tws]

			launchPlot(parent, {
				chartType: 'hierCluster',
				termgroups: [group],
				dataType: TermTypes.GENE_EXPRESSION,
				divideBy: samplelstTW,
				settings: { hierCluster: { yDendrogramHeight: 0, clusterSamples: false } }
			})
		}
	})
}

export function mayAddMatrixMenuItems(div, text, tip, samplelstTW, id, parent, state, openOnTop = false, newId) {
	if (!state.currentCohortChartTypes.includes('matrix')) return
	const preBuiltMatrix = state.matrixplots
	const hasSnvIndel = parent.app.vocabApi.termdbConfig?.queries?.snvindel
	if (!preBuiltMatrix && !hasSnvIndel) return
	const itemDiv = div
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.attr('data-testid', `sjpp-matrix-option`)
		.text(text)
		.on('click', () => {
			tip.clear().showunderoffset(itemDiv.node())

			if (preBuiltMatrix) {
				// adding buttons to divide each pre-built matrix
				const preBuiltMatrixDiv = tip.d.append('div')
				for (const plot of preBuiltMatrix) {
					preBuiltMatrixDiv
						.append('button')
						.style('margin', '10px')
						.style('padding', '10px 15px')
						.style('border-radius', '20px')
						.style('border-color', '#ededed')
						.style('display', 'inline-block')
						.text('Divide ' + plot.name)
						.on('click', async () => {
							const config = await parent.app.vocabApi.getMatrixByName(plot.name)
							if (!config || config.error) {
								parent.app.printError(config?.error || 'cannot load the plot')
								return
							}
							config.divideBy = samplelstTW
							config.insertBefore = id
							config.settings.matrix.colw = 0
							if (newId) config.id = newId()
							closeGroupMenus(parent)
							launchPlot(parent, config)
						})
				}
			}

			if (hasSnvIndel) {
				// adding geneSet edit UI for building new matrix
				const newMatrixDiv = tip.d.append('div')
				new GeneSetEditUI({
					holder: newMatrixDiv,
					genome: parent.app.opts.genome,
					geneList: [],
					mode: TermTypes.GENE_VARIANT,
					vocabApi: parent.app.vocabApi,
					callback: async ({ geneList, groupName }) => {
						closeGroupMenus(parent)
						const group = { name: groupName, lst: [] }
						const lst = group.lst.filter(tw => tw.term.type != 'geneVariant')

						const tws = await Promise.all(
							geneList.map(async d => {
								const term = {
									gene: d.symbol || d.gene,
									name: d.symbol || d.gene,
									type: 'geneVariant'
								}
								let tw = group.lst.find(tw => tw.term.name == d.symbol || tw.term.name == d.gene)
								if (!tw) {
									tw = { term }
									await fillTermWrapper(tw, parent.app.vocabApi)
								} else if (!tw.$id) {
									tw.$id = await get$id(parent.app.vocabApi.getTwMinCopy({ term }))
								}
								return tw
							})
						)
						group.lst = [...lst, ...tws]
						launchPlot(parent, {
							chartType: 'matrix',
							termgroups: [group],
							dataType: TermTypes.GENE_VARIANT,
							divideBy: samplelstTW
						})
					}
				})
			}
		})
	itemDiv.insert('div').html('›').style('float', 'right')
}

/* return true when the dataset disables or hides the groups tab, as termdbConfig.massNav.tabs.groups.disabled
or .hide, such as for a viewer without the access to groups. a plot should then not offer an option that adds
a group, such as "Add as group" in a click menu, since the groups tab cannot be used to see or use the group

termdbConfig{}
  the termdbConfig of the app, such as app.vocabApi.termdbConfig
*/
export function isGroupsDisabled(termdbConfig) {
	const tab = termdbConfig?.massNav?.tabs?.groups
	return tab?.disabled === true || tab?.hide === true
}

export function addNewGroup(app, filter, groups, baseName = 'New group') {
	groups = JSON.parse(JSON.stringify(groups))
	let name = baseName
	let i = 0
	while (1) {
		const name2 = name + (i == 0 ? '' : ' ' + i)
		if (!groups.find(g => g.name == name2)) break
		i++
	}
	name = name + (i == 0 ? '' : ' ' + i)
	const newGroup = {
		name,
		filter,
		color: rgb(colorScale(groups.length)).formatHex()
	}
	groups.push(newGroup)
	app.dispatch({
		type: 'app_refresh',
		state: { groups }
	})
}

export function getSamplelstTWFromIds(ids) {
	if (!ids) throw 'getSamplelstTWFromIds: ids is empty'
	if (!Array.isArray(ids)) throw 'getSamplelstTWFromIds: ids must be an array'
	const name = 'group'
	const values = ids.map(id => {
		return { sampleId: id }
	})
	const qgroup = {
		name: name,
		in: true,
		values
	}

	const tw = {
		isAtomic: true,
		term: { name, type: 'samplelst', values: { [name]: { key: name, list: values } } },
		q: {
			groups: [qgroup]
		}
	}
	return tw
}

export function getSamplelstFilter(ids) {
	const tw = getSamplelstTWFromIds(ids)
	const filter = getFilter(tw)
	return filter
}

export function getFilter(samplelstTW) {
	let i = 0
	let noEdit = true
	for (const field in samplelstTW.term.values) {
		const values = samplelstTW.q.groups[i].values
		samplelstTW.term.values[field].list = values
		if (values[0] && 'sample' in values[0]) noEdit = false
		i++
	}
	const filter = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [
			{
				type: 'tvs',
				tvs: { term: samplelstTW.term },
				noEdit
			}
		]
	}
	return filter
}

export function getSampleFilter(sampleId) {
	if (!sampleId) throw 'getSampleFilter: sampleId is empty'
	if (Array.isArray(sampleId)) throw 'getSampleFilter: sampleId arg cannot be an array'
	const group = { name: '', index: 0, items: [{ sampleId }] }
	const samplelst = getSamplelstTW([group], '', false)
	const filter = getFilter(samplelst)
	return filter
}

/* A group as a region analysis takes it: the list of its samples, or the filter that defines it,
with the cohort filter and the sample level that its samples depend on. */
export function getGroupForRegion(group) {
	if (Array.isArray(group.values)) return group.values
	if (!group.filter) return []
	const { filter, filter0, sampleMapping } = group
	return { filter, filter0, sampleMapping }
}

/* The group that an in:false placeholder stands for: the samples of the cohort that the placeholder
does not list, as a filter that the server resolves.
termfilter: {filter, filter0} of the app state */
export function getOthersGroup(group, termfilter) {
	const notListed = getSamplelstFilter(group.values.map(v => v.sampleId))
	notListed.lst[0].tvs.isnot = true
	const others = { name: group.name, in: true, filter: filterJoin([notListed, termfilter.filter]) }
	if (termfilter.filter0 !== undefined) others.filter0 = termfilter.filter0
	return others
}

/* The groups of a two-group analysis as its request sends them: an in:false placeholder replaced by the group that
it stands for (getOthersGroup). Shared so that the volcano's request and the region view opened from it send the
same groups, which the region view needs to find the volcano's cached DMR run.
termfilter: {filter, filter0} of the app state */
export function withOthersGroup(groups, termfilter) {
	const samplesGroup = groups.find(g => g.in)
	return groups.map(g => (g.in ? g : getOthersGroup({ name: g.name, values: samplesGroup.values }, termfilter)))
}

/* A samplelst tw whose groups are each defined by a filter.
groups[]: {name, filter, color?, filter0?, sampleCount?, sampleMapping?}
- filter: the server resolves the samples that it selects, where the samples of the group are needed.
  the tw lists no sample: a group has no values[] and its category has no list[]
- filter0: the cohort filter that the group was made with, on a dataset that takes one, so that the
  group is resolved with it by every request. null is for none, and undefined leaves it to the request
- sampleCount: the number of samples that the filter selected when the group was made, for the
  places that only need the size of a group
no special handling when groups.length=1 */
export function getSamplelstTWFromFilters(groups, name = 'groups') {
	const values = {}
	const qgroups = []
	for (const group of groups) {
		const qgroup = { name: group.name, in: true, filter: group.filter }
		if (group.filter0 !== undefined) qgroup.filter0 = group.filter0
		if (Number.isFinite(group.sampleCount)) qgroup.sampleCount = group.sampleCount
		if (group.sampleMapping !== undefined) qgroup.sampleMapping = group.sampleMapping
		qgroups.push(qgroup)
		values[group.name] = { key: group.name, label: group.name, color: group.color }
	}
	return {
		isAtomic: true,
		term: { name, type: 'samplelst', values },
		q: { groups: qgroups }
	}
}

/* The filter of a new group of the Groups tab that is defined by conditions, as the filter prompt
of that tab gives it: the part of the group's filter that is its own and can be edited, which
rebaseGroupFilter() joins to the filter of the app. `filters` are joined with "and". */
export function getGroupFilterOfConditions(filters) {
	const filter = filterJoin(filters.filter(f => f?.lst?.length))
	filter.tag = 'filterUiRoot'
	return filter
}

/* The entry, for the lst[] of a filter, that selects the samples of one group of a geneVariant tw
with a group setting. A sample is in the first group whose filter it passes, so the entry is the
filter of the group without the samples that pass the filter of a group before it. Undefined when
the tw has no such group. */
export function getGvGroupFilterEntry(tw, key) {
	const groups = (
		tw.q?.type == 'custom-groupset'
			? tw.q.customset
			: tw.q?.type == 'predefined-groupset'
			? tw.term.groupsetting?.lst?.[tw.q.predefined_groupset_idx]
			: undefined
	)?.groups
	const i = groups?.findIndex(g => g.name == key) ?? -1
	if (i == -1 || !groups[i].filter) return
	return filterJoin([groups[i].filter, ...groups.slice(0, i).map(g => negateFilter(g.filter))])
}

/* The entry, for the lst[] of a filter, that selects the samples of one category of a samplelst tw:
the filter of its group when the group is defined by one, else a tvs that lists its samples. */
export function getGroupFilterEntry(tw, key) {
	const group = tw.q?.groups?.find(g => g.name == key)
	if (group?.filter && !Array.isArray(group.values)) return structuredClone(group.filter)
	const ids = (tw.term.values?.[key]?.list || []).map(s => s.sampleId)
	return getSamplelstFilter(ids).lst[0]
}

export function getSamplelstTW(groups, name = groups.length == 1 ? 'group' : 'groups', notIn = true) {
	const values = {}
	const qgroups = []
	let samples
	for (const group of groups) {
		samples = getGroupSamples(group)
		const qgroup = {
			name: group.name,
			in: true,
			values: samples
		}
		qgroups.push(qgroup)
		values[group.name] = { key: group.name, label: group.name, color: group.color, list: samples } //samples need to be passed for the samplelst filter to work
	}
	if (groups.length == 1 && notIn) {
		const name2 = 'Not in ' + groups[0].name
		values[name2] = { key: name2, label: name2, color: '#aaa', list: samples, in: false }
		qgroups.push({
			name: name2,
			in: false,
			values: samples
		})
	}
	const tw = {
		isAtomic: true,
		term: { name, type: 'samplelst', values },
		q: { groups: qgroups }
	}
	return tw
}
function getGroupSamples(group) {
	const values = []
	for (const item of group.items) {
		const value = { sampleId: item.sampleId }
		if ('sample' in item) {
			value.sample = item.sample
		}
		values.push(value)
	}
	return values
}
