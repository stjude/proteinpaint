import {
	Tabs,
	canRenderSampleTypes,
	getChosenSampleTypes,
	getTermSampleTypes,
	make_one_checkbox,
	renderSampleTypeSelect,
	renderTable
} from '#dom'
import { filterInit } from '#filter'
import { mayUpdateGroupTestMethodsIdx } from '../interactions/Interactions.ts'
import { appInit } from '#termdb/app'
import { renderFacetTrackToggles } from './facetTrackMenu.ts'
import { renderTrackModeRadios } from './trackModeRadios.ts'
import { defaultTrackMode, hasSampleRows } from '../../../mds3/trackMode.ts'
import { getGbSampleTypeQuery } from './View.ts'

/** A row of the control panel */
export type Section =
	/** of a data type, with a checkbox that shows and hides its track. render: its controls, which only show with the track */
	| {
			kind: 'dataType'
			key: string
			label: string
			shown: boolean
			toggle: (shown: boolean) => void
			render?: (holder: any) => void | Promise<void>
	  }
	/** of other controls. isNested: they are of the data type of the row above */
	| {
			kind: 'controls'
			key: string
			label: string
			isNested?: boolean
			render: (holder: any) => void | Promise<void>
	  }

/** Renders the contents of the control panel of the genome browser (./ControlPanel.ts) in dom.sectionsDiv: a row for the
 * sample types, for each data type of the dataset, and for the facet tables */
export class SectionsRenderer {
	state: any
	dom: any
	opts: any
	interactions: any
	filterUI: any
	facetData: any[]
	constructor(state, dom, opts, interactions, facetData: any[] = []) {
		this.state = state
		this.dom = dom
		this.opts = opts
		this.interactions = interactions
		this.filterUI = {}
		this.facetData = facetData
	}

	/** returns whether there is any section */
	async main(): Promise<boolean> {
		// is kept across redraws
		this.dom.facetColumns?.detach()
		this.dom.sectionsDiv.selectAll('*').remove()
		const sections = this.getSections()
		if (!sections.length) return false
		for (const [i, section] of sections.entries()) {
			const next = sections[i + 1]
			// a nested row is of the same section as the row above it
			const isLastRow = !(next?.kind == 'controls' && next.isNested)
			await this.renderSection(section, isLastRow)
		}
		return true
	}

	/** based on the dataset configuration and the plot state */
	getSections(): Section[] {
		const { snvindel, variantFilter, junction, ld, trackLst } = this.state.config
		const sections: Section[] = []
		if (this.hasSampleTypes()) {
			sections.push({
				kind: 'controls',
				key: 'sampletype',
				label: 'Sample type',
				render: div => this.renderSampleTypes(div)
			})
		}
		if (snvindel && (snvindel.details || this.hasMutationToggle())) {
			sections.push({
				kind: 'dataType',
				key: 'mutation',
				label: 'Mutation',
				shown: !!snvindel.shown,
				toggle: this.interactions.launchVariantTrack,
				render: this.getMutationControls()
			})
			// for now, this filter only works with snvindel.details
			if (snvindel.shown && snvindel.details && variantFilter) {
				sections.push({
					kind: 'controls',
					key: 'variantfilter',
					label: 'Variant filter',
					isNested: true,
					render: div => this.renderVariantFilter(div)
				})
			}
		}
		if (junction) {
			sections.push({
				kind: 'dataType',
				key: 'junction',
				label: 'Splice junction',
				shown: !!junction.shown,
				toggle: this.interactions.launchJunctionTrack
			})
		}
		if (this.hasCpgMethylation()) {
			sections.push({
				kind: 'dataType',
				key: 'methylation',
				label: 'Methylation',
				shown: this.hasMethylationTrack(),
				toggle: this.interactions.launchMethylationTrack,
				render: renderMethylationNote
			})
		}
		if (ld?.tracks) {
			sections.push({
				kind: 'dataType',
				key: 'ld',
				label: 'LD map',
				shown: !!ld.shown,
				toggle: shown => this.interactions.launchLd({ shown }),
				render: div => this.renderLdTracks(div)
			})
		}
		if (trackLst?.facets?.length) {
			sections.push({
				kind: 'controls',
				key: 'facet',
				label: 'Facet table',
				render: div => this.renderFacets(div)
			})
		}
		return sections
	}

	/** hasLine: whether to have a dividing line under the row */
	async renderSection(section: Section, hasLine: boolean) {
		const row = this.dom.sectionsDiv
			.append('div')
			.attr('data-testid', `sjpp-gb-section-${section.key}`)
			.style('display', 'flex')
			.style('align-items', 'flex-start')
			.style('padding', '5px 0px')
			.style('border-bottom', hasLine ? 'solid 1px #ccc' : null)
		// the same width in each row, for the controls to line up
		const labelDiv = row.append('div').style('flex', '0 0 10em')
		// min-width: a wide table scrolls in it, rather than widening the panel
		const controlsDiv = row.append('div').style('min-width', 0)
		if (section.kind == 'controls') {
			labelDiv
				.append('div')
				.style('padding-left', section.isNested ? '22px' : null)
				.text(section.label)
			await section.render(controlsDiv)
			return
		}
		make_one_checkbox({
			labeltext: section.label,
			checked: section.shown,
			holder: labelDiv,
			// for a guided tour and a test to find the checkbox
			testid: `sjpp-gb-${section.key}-toggle`,
			callback: section.toggle
		})
		if (section.shown) await section.render?.(controlsDiv)
	}

	/** not with config.hideSampleTypeSelect, for a browser without a track of the samples of the dataset, e.g. of the
	 * junctions of one sample */
	hasSampleTypes() {
		const termdbConfig = this.opts.vocabApi?.termdbConfig
		if (this.state.config.hideSampleTypeSelect) return false
		return canRenderSampleTypes(getGbSampleTypeQuery(termdbConfig).sampleTypes, termdbConfig)
	}

	/** the sample types that every track of sample-level data reads (mutation, splice junction, facet tracks), kept as ids
	 * in config.sampleTypes, which a launcher such as the junction term picker's genome browser search may also set. A
	 * change rebuilds the block, see GB.main() */
	renderSampleTypes(div) {
		const termdbConfig = this.opts.vocabApi.termdbConfig
		const query = getGbSampleTypeQuery(termdbConfig)
		const chosen = getChosenSampleTypes(query, this.state.config.sampleTypes)
		const select = renderSampleTypeSelect(div, query.sampleTypes, termdbConfig, chosen?.map(String))
		div.on('change', () => {
			// undefined when nothing is selectable, which getTermSampleTypes() has alerted
			const termSampleTypes = getTermSampleTypes(select, query, termdbConfig)
			if (termSampleTypes)
				this.interactions.setSampleTypes(getChosenSampleTypes(query, termSampleTypes.sampleTypes) ?? null)
		})
	}

	/** the facet tables to show: those with tracks, as the table of a facet without any is blank, e.g. one of other
	 * samples than those of the filter; all of them when none has tracks, to tell that no track matches the filter */
	getShownFacets() {
		const withTracks = this.facetData.filter(f => f.tracks?.length)
		return withTracks.length ? withTracks : this.facetData
	}

	/** whether a dataset without snvindel.details has a checkbox that shows and hides the mutation track: with other
	 * tracks to show, of the track table or the junctions of the dataset, when the track is of one sample
	 * (snvindel.sampleName), beside the tracks of that sample that the launcher brought, e.g. its junctions, or when the
	 * track has modes to choose from, see getMutationControls() */
	hasMutationToggle() {
		const config = this.state.config
		if (config.trackLst || config.junction || config.snvindel?.sampleName) return true
		return hasSampleRows(this.opts.vocabApi?.termdbConfig)
	}

	// the dataset has CpG-level methylation, which the methylation track (client/dnameth) reads
	hasCpgMethylation() {
		return this.opts.vocabApi?.termdbConfig?.queries?.dnaMethylation?.regionAnalysis == 'cpg'
	}

	hasMethylationTrack() {
		return !!this.state.config.tracks?.some(t => t.type == 'dnameth')
	}

	/** undefined for none */
	getMutationControls(): ((holder: any) => void | Promise<void>) | undefined {
		const { snvindel } = this.state.config
		// has details for data precomputing
		if (snvindel.details) return div => this.renderVariantGroups(div)
		// one sample has no rows of samples to choose
		if (snvindel.sampleName || !hasSampleRows(this.opts.vocabApi?.termdbConfig)) return
		return div => this.renderTrackModes(div)
	}

	/** of the main mutation track, as its own menu also has it. A subtrack has the mode chosen in its menu */
	renderTrackModes(div) {
		renderTrackModeRadios(div, {
			mode: this.state.config.mds3Mode || defaultTrackMode,
			// see canShowSampleRows()
			noSampleRows: this.state.sampleTypes ? 'Only available when all sample types are chosen' : undefined,
			callback: this.interactions.setTrackMode
		})
	}

	async renderVariantGroups(div) {
		// hardcode to 2 groups used by this.state.config.snvindel.details.groups[]
		this.dom.group1div = div.append('div').attr('class', 'sjpp-gb-group1')
		this.dom.group2div = div.append('div').attr('class', 'sjpp-gb-group2')
		this.dom.testMethodDiv = div.append('div').style('margin-top', '3px')
		await this.mayRenderGroups()
	}

	renderVariantFilter(div) {
		const { opts, terms, filter } = this.state.config.variantFilter
		filterInit({
			joinWith: opts.joinWith,
			emptyLabel: '+Add Filter',
			// the whole holder has white-space=nowrap (likely from sjpp-output-sandbox-content)
			// must set white-space=normal to let INFO filter wrap and not to extend beyond holder
			holder: div.append('div').style('white-space', 'normal'),
			vocab: { terms },
			callback: filter => this.interactions.launchVariantFilter(filter)
		}).main(filter)
	}

	/** a checkbox for each LD track. Those that are checked are kept when the data type is hidden, for when it shows again */
	renderLdTracks(div) {
		const { tracks } = this.state.config.ld
		for (const [i, t] of tracks.entries()) {
			make_one_checkbox({
				labeltext: t.name,
				checked: t.shown,
				holder: div,
				divstyle: { display: 'inline-block', 'margin-right': '15px' },
				callback: shown => {
					// the whole array, as an edit of the plot config replaces an array
					const edited = structuredClone(tracks)
					edited[i].shown = shown
					this.interactions.launchLd({ tracks: edited })
				}
			})
		}
	}

	async renderFacets(div) {
		// not in a unit test of the tables only
		await this.dom.facetColumns?.render(div, this.state)
		for (const facet of this.getShownFacets()) {
			const facetDiv = div.append('div').style('margin-bottom', '10px')
			if (facet.name) facetDiv.append('div').style('opacity', 0.7).style('padding', '3px 0px').text(facet.name)
			this.renderFacetTable(facet, facetDiv)
		}
	}

	renderFacetTable(facet, div) {
		/* facet.tracks[] each is {name/assay/sample}
        layout a table with assay for columns, sample for rows, cells are tracks
        */
		if (!facet.tracks?.length) {
			div.append('div').style('opacity', 0.7).style('margin', '8px 0px').text('No tracks match the current filter.')
			return
		}
		const assayset = new Set<string>(),
			sampleset = new Set<string>()
		for (const t of facet.tracks) {
			if (t.assay) assayset.add(t.assay)
			if (t.sample) sampleset.add(t.sample)
		}

		const sampleLst = [...sampleset]
		const assayLst = [...assayset] // TODO facet hardcodes assay order

		// TODO click on row/column header to batch operate

		const facetTwLst: any[] = []
		for (const tw of [this.state.config.facetTw1, this.state.config.facetTw2, this.state.config.facetTw3]) {
			if (!tw) break
			facetTwLst.push(tw)
		}
		const columns: any = [{ label: 'Sample', headerTestId: 'sjpp-gb-facettable-sample-columnheader' }] // TODO use ds sample type
		for (const tw of facetTwLst) {
			columns.push({
				label: tw.term?.name || tw.term?.id || tw.id,
				headerTestId: 'sjpp-gb-facettable-tw-columnheader',
				fillCell: (td, si) => {
					const sample = sampleLst[si]
					const annotation = facet.samples?.[sample]?.[tw.$id]
					if (annotation !== undefined) td.text(annotation)
				}
			})
		}
		for (const assay of assayLst) {
			columns.push({
				label: assay,
				headerTestId: 'sjpp-gb-facettable-assay-columnheader',
				labelVertical: true,
				fillCell: (td, si) => {
					// "si" index of sample/rows[]; find tracks belonging to this assay+sample combo
					const tklst = facet.tracks.filter(i => i.assay == assay && i.sample == sampleLst[si])
					if (tklst.length == 0) return // no tracks for this combo
					// has track(s) for this combo; render <div> in table cell; click to launch tracks
					// Count how many tracks are currently shown
					const shownCount = tklst.filter(tk => this.state.config.trackLst.activeTracks.includes(tk.name)).length
					const displayText = shownCount ? `${shownCount}/${tklst.length}` : `${tklst.length}`
					td.append('div')
						.attr('class', 'sja_clbtext')
						.style('text-align', 'center')
						.text(displayText)
						.on('click', event => {
							this.clickFacetCell(event, tklst)
						})
				}
			})
		}
		const rows: any[] = []
		for (const sample of sampleLst) {
			// 1st column is sample name
			// TODO may link sample to sampleview
			const row: any[] = [{ value: sample }]
			for (let i = 0; i < facetTwLst.length; i++) {
				row.push({})
			}
			// one blank cell for each assay
			for (let i = 0; i < assayLst.length; i++) {
				row.push({})
			}
			rows.push(row)
		}
		renderTable({
			columns,
			rows,
			div
		})
	}

	clickFacetCell(event, tklst) {
		this.dom.tip.clear().showunder(event.target)
		renderFacetTrackToggles(this.dom.tip.d, tklst, this.interactions)
	}

	async mayRenderGroups() {
		const groups = this.state.config.snvindel.details.groups
		if (!groups) return

		// is equipped with comparison groups, render group ui
		await this.render1group(0)
		await this.render1group(1)

		if (this.state.config.snvindel.details.groupTestMethods) {
			// render the test method
			this.renderTestMethod()
		}
	}

	/*
	render ui contents of one group, both arguments are provided to be convenient for ad-hoc update

	groupIdx: array index of self.state.config.snvindel.details.groups[]
		determines which <div> to render to at self.dom.group1/2div
	group{}: element of same array
	*/
	async render1group(groupIdx) {
		const group = this.state.config.snvindel.details.groups[groupIdx]
		const div = groupIdx == 0 ? this.dom.group1div : this.dom.group2div

		let canReuse = false
		if (group?.type == 'filter' && this.filterUI[groupIdx]) {
			// will reuse an existing filterUI[${groupIdx}] and div
			canReuse = true
		} else {
			delete this.filterUI[groupIdx] // ok to delete even if not existing
			div.selectAll('*').remove()
		}

		if (!group) {
			// group does not exist in groups[] based on array index, e.g. when there's just 1 group and groups[1] is undefined
			// add a prompt in place of header button
			this.makePrompt2addNewGroup(groupIdx, div)
			return
		}

		// the group exists; first show the group header button
		if (!canReuse) this.makeGroupHeaderButton(groupIdx, div)

		if (group.type == 'info') return this.render1group_info(groupIdx, group, div)
		if (group.type == 'population') return this.render1group_population(groupIdx, group, div)
		if (group.type == 'filter') return await this.render1group_filter(groupIdx, group, div)
		throw 'render1group: unknown group type'
	}

	makePrompt2addNewGroup(groupIdx, div) {
		// the prompt <div> is created in group2div
		div
			.append('div')
			.style('display', 'inline-block')
			.text('Create Group 2')
			.attr('class', 'sja_clbtext')
			.style('margin', '10px')
			.on('click', event => {
				this.dom.tip.showunder(event.target).clear()
				this.launchMenu_createGroup(groupIdx, this.dom.tip.d)
			})
	}

	makeGroupHeaderButton(groupIdx, div) {
		div
			.append('div')
			.style('display', 'inline-block')
			.text('Group ' + (groupIdx + 1))
			.attr('class', 'sja_menuoption')
			.style('margin-right', '10px')
			.on('click', event => {
				this.dom.tip.showunder(event.target).clear()
				if (groupIdx == 0) {
					// this is 1st group, directly launch menu to change group, but do not allow to delete
					this.launchMenu_createGroup(0, this.dom.tip.d)
					return
				}
				this.dom.tip.d
					.append('div')
					.text('Change')
					.attr('class', 'sja_menuoption')
					.style('border-radius', '0px')
					.on('click', () => {
						this.launchMenu_createGroup(1, this.dom.tip.clear().d)
					})
				this.dom.tip.d
					.append('div')
					.text('Delete')
					.attr('class', 'sja_menuoption')
					.style('border-radius', '0px')
					.on('click', () => {
						this.dom.tip.hide()
						/*
						// ui is not reactive
						div.selectAll('*').remove()
						makePrompt2addNewGroup(self, 1, div)
						*/

						const groups = [this.state.config.snvindel.details.groups[0]] // only keep first group
						this.interactions.launchGroupsFilter(groups)
					})
			})
	}

	render1group_info(groupIdx, group, div) {
		// this group is an INFO field
		let name = group.infoKey
		if (this.state.config.variantFilter?.terms) {
			const f = this.state.config.variantFilter.terms.find(i => i.id == group.infoKey)
			if (f && f.name) name = f.name
		}
		div
			.append('span')
			.text(name)
			.attr('class', 'sja_menuoption')
			.on('click', event => {
				if (this.state.config.variantFilter.terms.length <= 1) {
					// only 1, no other option to switch to
					return
				}
				// multiple options, allow to replace
				this.dom.tip
					.clear()
					.showunder(event.target)
					.d.append('div')
					.text('Replace with:')
					.style('margin', '10px')
					.style('font-size', '.8em')
				for (const f of this.state.config.variantFilter.terms) {
					if (f.type != 'integer' && f.type != 'float') continue // only allow numeric fields
					if (f.id == group.infoKey) continue // same one

					this.dom.tip.d
						.append('div')
						.text(f.name)
						.attr('class', 'sja_menuoption')
						.on('click', () => {
							/////////////////////////////////
							// create a new group using this info field
							this.dom.tip.hide()
							const groups = structuredClone(this.state.config.snvindel.details.groups)
							groups[groupIdx].infoKey = f.id
							groups[groupIdx].type = 'info'
							this.interactions.launchGroupsFilter(groups)
						})
				}
			})
		div
			.append('span')
			.text('PER-VARIANT NUMERICAL VALUES')
			.style('font-size', '.7em')
			.style('opacity', 0.6)
			.style('margin-left', '10px')
	}

	render1group_population(groupIdx, group, div) {
		// this group is a predefined population
		div
			.append('span')
			.text(group.label)
			.attr('class', 'sja_menuoption')
			.on('click', event => {
				if (this.state.config.snvindel.populations.length <= 1) {
					// only 1, no other option to switch to
					return
				}
				// multiple options, allow to replace
				this.dom.tip
					.clear()
					.showunder(event.target)
					.d.append('div')
					.text('Replace with:')
					.style('margin', '10px')
					.style('font-size', '.8em')

				for (const p of this.state.config.snvindel.populations) {
					if (p.key == group.key) continue
					this.dom.tip.d
						.append('div')
						.text(p.label)
						.attr('class', 'sja_menuoption')
						.on('click', () => {
							this.dom.tip.hide()
							const groups = structuredClone(this.state.config.snvindel.details.groups)
							groups[groupIdx] = structuredClone(p)
							groups[groupIdx].type = 'population'
							this.interactions.launchGroupsFilter(groups)
						})
				}
			})
		div
			.append('span')
			.text(`POPULATION${group.adjust_race ? ', RACE ADJUSTED' : ''}`)
			.style('font-size', '.7em')
			.style('margin-left', '10px')
			.style('opacity', 0.6)

		if (this.state.config.snvindel.details.groups[groupIdx == 1 ? 0 : 1]?.type == 'filter') {
			/*
			!!poor fix!!
			only render the text when the other group is "filter",
			so that when the other group is no longer type=filter, the admix text will disappear from this group
			this is because self._partialData is *sticky* and is never deleted, due to the way parent passing it to child
			and assume that pop2average must be from comparison between 2 groups of filter-vs-population
			e.g. when info-vs-population, despite the _partialData is still there, must not render it
			*/
			div
				.append('span')
				.attr('class', 'sja_clbtext')
				.attr('id', 'sjpp-gb-pop2avg')
				.style('display', 'none') // hidden for now, will display once pop2average data becomes available (see View.ts)
				.style('margin-left', '20px')
				.text(`Group ${groupIdx == 1 ? 1 : 2} average admixture:`)
				.on('click', event => {
					this.dom.tip.clear().showunder(event.target).d.append('div').style('margin', '10px').style('width', '500px')
						.html(`These are average admixture coefficients based on current Group ${groupIdx == 1 ? 1 : 2} samples.
					They are used to adjust variant allele counts of matching ancestries from <span class=sja_menuoption style="padding:2px 5px">${
						group.label
					}</span>,
					so that the adjusted allele counts can be compared against Group ${groupIdx == 1 ? 1 : 2} allele counts.
					This allows to account for ancestry composition difference between the two groups.
					`)
				})
				.append('span')
				.attr('id', 'sjpp-gb-pop2avg-values') // will fill with values once pop2average data becomes available (see View.ts)
		}
	}

	async render1group_filter(groupIdx, group, div) {
		/*
		this group is based on a termdb-filter
		when initiating the filter ui, must join group's filter with mass global filter and submit the joined filter to main()
		this allows tvs edit to show correct number of samples
		*/
		if (!this.filterUI[groupIdx]) {
			this.filterUI[groupIdx] = await filterInit({
				holder: div,
				vocab: this.state.vocab,
				emptyLabel: 'Entire cohort',
				termdbConfig: this.opts.vocabApi.termdbConfig,
				callback: f => {
					const groups = JSON.parse(JSON.stringify(this.state.config.snvindel.details.groups))
					groups[groupIdx].filter = f
					this.interactions.launchGroupsFilter(groups)
				}
			})
		}

		this.filterUI[groupIdx].main(this.getJoinedFilter(group))

		// placeholder for sample count
		div
			.append('span')
			.attr('class', 'sjpp-gb-filter-count')
			.style('display', 'none')
			.style('margin-left', '10px')
			.style('opacity', 0.5)
			.style('font-size', '.9em')
	}

	getJoinedFilter(group) {
		// clone the global filter; group filter will be joined into it
		const joinedFilter = structuredClone(this.state.filter || { type: 'tvslst', in: true, join: '', lst: [] })
		const gf = structuredClone(group.filter)
		// tag group filter for it to be rendered in filter ui
		// rest of state.filter will remain invisible
		gf.tag = 'filterUiRoot'
		joinedFilter.lst.push(gf)
		joinedFilter.join = 'and'
		return joinedFilter
	}

	// show vertical toggle options: filter/population/info
	// when any is selected, create a new group object and set to snvindel.details.groups[groupIdx]
	launchMenu_createGroup(groupIdx, div) {
		const opt: any = {
			holder: div.append('div').style('margin', '5px'),
			tabs: this.state.config.snvindel.details.groupTypes.map(i => {
				return { label: i.name }
			}),
			tabsPosition: 'vertical',
			linePosition: 'right'
		}
		new Tabs(opt).main()
		for (const [idx, groupType] of this.state.config.snvindel.details.groupTypes.entries()) {
			// { type:str, name:str }
			const tab = opt.tabs[idx]
			tab.contentHolder.style('margin', '10px')
			if (groupType.type == 'info') {
				if (!this.state.config.variantFilter?.terms)
					throw 'looking for snvindel info fields but self.state.config.variantFilter.terms[] missing'
				for (const f of this.state.config.variantFilter.terms) {
					if (f.type != 'integer' && f.type != 'float') continue // only allow numeric fields
					tab.contentHolder
						.append('div')
						.text(f.name)
						.attr('class', 'sja_menuoption')
						.on('click', () => {
							/////////////////////////////////
							// create a new group using this info field
							this.dom.tip.hide()
							const newGroup = {
								type: 'info',
								infoKey: f.id
							}
							const details = this.makeNewDetail(newGroup, groupIdx)
							mayUpdateGroupTestMethodsIdx(this.state, details)
							this.interactions.launchSnvIndelDetails(details)
						})
				}
				continue
			}
			if (groupType.type == 'population') {
				if (!this.state.config.snvindel.populations) throw 'state.config.snvindel.populations missing'
				for (const p of this.state.config.snvindel.populations) {
					// {key,label, allowto_adjust_race, adjust_race}
					tab.contentHolder
						.append('div')
						.text(p.label)
						.attr('class', 'sja_menuoption')
						.on('click', () => {
							/////////////////////////////////
							// create a new group using this population
							this.dom.tip.hide()
							const newGroup = {
								type: 'population',
								key: p.key,
								label: p.label,
								allowto_adjust_race: p.allowto_adjust_race,
								adjust_race: p.adjust_race
							}
							const details = this.makeNewDetail(newGroup, groupIdx)
							mayUpdateGroupTestMethodsIdx(this.state, details)
							this.interactions.launchSnvIndelDetails(details)
						})
				}
				continue
			}
			if (groupType.type == 'filter') {
				const arg = {
					holder: tab.contentHolder,
					vocabApi: this.opts.vocabApi,
					state: {
						activeCohort: this.state.activeCohort,
						termfilter: { filter: this.state.filter }
					},
					tree: {
						click_term2select_tvs: tvs => {
							/////////////////////////////////
							// create a new group using this tvs
							this.dom.tip.hide()
							const newGroup = {
								type: 'filter',
								filter: {
									in: true,
									join: '',
									type: 'tvslst',
									lst: [{ type: 'tvs', tvs }]
								}
							}
							const details = this.makeNewDetail(newGroup, groupIdx)
							mayUpdateGroupTestMethodsIdx(this.state, details)
							this.interactions.launchSnvIndelDetails(details)
						}
					}
				}
				appInit(arg)
				continue
			}
			throw 'unknown group type'
		}
	}

	makeNewDetail(newGroup, groupIdx) {
		const newDetail = {
			groups: JSON.parse(JSON.stringify(this.state.config.snvindel.details.groups))
		}
		newDetail.groups[groupIdx] = newGroup
		return newDetail
	}

	renderTestMethod() {
		const div = this.dom.testMethodDiv
		div.selectAll('*').remove()

		const [g1, g2] = this.state.config.snvindel.details.groups
		if (!g2) {
			// only 1 group, do not show ui as test method is not configurable
			return
		}

		div.append('span').text('TEST METHOD').style('font-size', '.8em').style('opacity', 0.6)

		if (g1.type != 'filter' && g2.type != 'filter') {
			// neither group is filter, test method can only be value diff and also not configurable
			div.append('span').style('padding-left', '10px').text('Value difference').style('opacity', 0.6)
			return
		}

		const select = div
			.append('select')
			.style('margin-left', '10px')
			.on('change', () => {
				const details = { groupTestMethodsIdx: select.property('selectedIndex') }
				this.interactions.launchSnvIndelDetails(details)
			})
		for (const m of this.state.config.snvindel.details.groupTestMethods) {
			select.append('option').text(m.name)
		}
		select.property('selectedIndex', this.state.config.snvindel.details.groupTestMethodsIdx)
	}
}

function renderMethylationNote(div) {
	div
		.append('div')
		.style('opacity', 0.5)
		.style('white-space', 'normal')
		.style('max-width', '50em')
		.text(
			"Per-sample DNA methylation over the view range. After a gene search, it is shown next to that gene's expression; the gene can be changed in the track's CONFIG menu."
		)
}
