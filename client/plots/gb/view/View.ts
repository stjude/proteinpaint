import { first_genetrack_tolist } from '#common/1stGenetk'
import { filterJoin } from '#filter'
import { getChosenSampleTypes, getSampleTypeLabel, mayRenderSampleTypeRow, getTermSampleTypes } from '#dom'
import { TabsRenderer } from './TabsRenderer.ts'
import { GeneSearchRenderer } from './GeneSearchRenderer.ts'
import { renderSampleTracksButton } from './facetTrackMenu.ts'
import { openSampleView } from '#plots/sampleView/sampleName.ts'
import type { Mds3Choices } from '../interactions/Interactions.ts'

export class View {
	state: any
	blockInstance: any
	data: any
	dom: any
	opts: any
	interactions: any
	facetData: any[]
	/** the chosen sample types for a track, and their label, {} for none or every one, which reads every sample */
	trackSampleTypes: { sampleTypes?: number[]; sampleTypeLabel?: string }
	constructor(state, blockInstance, data, dom, opts, interactions, facetData: any[] = []) {
		this.state = state
		this.blockInstance = blockInstance
		this.data = data
		this.dom = dom
		this.opts = opts
		this.interactions = interactions
		this.facetData = facetData
		const termdbConfig = opts?.vocabApi?.termdbConfig
		this.trackSampleTypes = state.sampleTypes
			? {
					sampleTypes: state.sampleTypes,
					sampleTypeLabel: getSampleTypeLabel(state.sampleTypes, termdbConfig)
			  }
			: {}
	}

	async main() {
		this.mayRenderSampleTypes()
		const tabs = new TabsRenderer(this.state, this.dom, this.opts, this.interactions, this.facetData)
		await tabs.main()
		const geneSearch = new GeneSearchRenderer(this.state, this.dom.geneSearchDiv, this.opts, this.interactions)
		geneSearch.main()
		if (this.state.config.geneSearchResult) {
			// valid gene search result
			// launch block
			this.dom.geneSearchDiv.style('display', 'none')
			const tklst = await this.generateTracks()
			await this.launchBlockWithTracks(tklst)
		}
	}

	async generateTracks() {
		// handle multiple possibilities of generating genome browser tracks

		const tklst: any = [] // list of tracks to be shown in block

		if (this.state.config.snvindel?.shown || this.state.config.svfusion?.shown) {
			// show mds3 tk driven by snvindel and/or svfusion (svfusion-only datasets rely on config.svfusion, set in GB.ts)
			if (this.data) {
				// variant data has been precomputed
				// TODO move computing logic to official mds3 tk and avoid tricky workaround using custom tk
				if (this.blockInstance) {
					// block already launched, update variant data on tk and rerender
					this.updateCustomMds3tk()
				} else {
					// block not present, launch custom mds3 tk to display variant data
					const tk = await this.launchCustomMds3tk()
					if (tk) {
						// tricky! will not return obj when block is already shown, since it updates data for existing tk obj
						tklst.push(tk)
					}
				}
			} else {
				// official mds3 tk without precomputed tk data
				const tk: any = {
					type: 'mds3',
					dslabel: this.state.vocab.dslabel,
					allow2selectSamples: this.opts.allow2selectSamples,
					onClose: () => {
						// on closing subtk, the filterObj corresponding to the subtk will be "removed" from subMds3Tks[], by regenerating the array
						this.interactions.maySaveTrackUpdatesToState(this.blockInstance)
					},
					callbackOnRender: () => {
						// will allow legend filtering changes to be saved to state
						this.interactions.maySaveTrackUpdatesToState(this.blockInstance)
					},
					// for showing disco etc as ad-hoc sandbox, persistently in the mass plotDiv, rather than a menu
					newChartHolder: this.opts.plotDiv,
					// the name of a sample opens sample view as a plot of this mass app
					openSampleView: sample => openSampleView(this.opts.app, sample)
				}
				// any cohort filter for this tk
				{
					const lst: any = []
					// register both global filter and local filter to pass to mds3 data queries
					if (this.state.filter?.lst?.length) lst.push(this.state.filter)
					if (this.state.config.snvindel?.filter) lst.push(this.state.config.snvindel.filter)
					if (lst.length == 1) {
						tk.filterObj = structuredClone(lst[0])
					} else if (lst.length > 1) {
						tk.filterObj = filterJoin(lst)
					}
					// TODO this will cause mds3 tk to show a leftlabel to indicate the filtering, which should be hidden
				}
				if (this.state.filter0) tk.filter0 = this.state.filter0
				Object.assign(tk, this.trackSampleTypes)
				/* the mutations of one sample (snvindel.sampleName), e.g. in the browser of the junctions of that sample of
				sample view: the track is of that sample, of the samples of the filters */
				const sampleName = this.state.config.snvindel?.sampleName
				if (sampleName) tk.sampleName = sampleName
				applyMds3Choices(tk, getMainMds3Choices(this.state.config))
				tklst.push(tk)

				if (this.state.config?.subMds3Tks) {
					for (const subtk of this.state.config.subMds3Tks) {
						// for every element, create a new subtk
						const t2: any = {
							type: 'mds3',
							subtk: true,
							dslabel: this.state.vocab.dslabel,
							onClose: () => {
								// on closing subtk, the filterObj corresponding to the subtk will be "removed" from subMds3Tks[], by regenerating the array
								this.interactions.maySaveTrackUpdatesToState(this.blockInstance)
							},
							callbackOnRender: () => {
								// will allow legend filtering changes to be saved to state
								this.interactions.maySaveTrackUpdatesToState(this.blockInstance)
							},
							// for showing disco etc as ad-hoc sandbox, persistently in the mass plotDiv, rather than a menu
							newChartHolder: this.opts.plotDiv,
							openSampleView: sample => openSampleView(this.opts.app, sample)
						}
						if (this.state.filter?.lst?.length) {
							// join sub filter with global
							t2.filterObj = filterJoin([this.state.filter, subtk.filterObj])
						} else {
							// no global. only sub
							t2.filterObj = structuredClone(subtk.filterObj)
						}
						if (this.state.filter0) t2.filter0 = this.state.filter0
						Object.assign(t2, this.trackSampleTypes)
						if (sampleName) t2.sampleName = sampleName
						applyMds3Choices(t2, subtk)
						tklst.push(t2)
					}
				}
			}
		}
		if (this.state.config?.trackLst?.activeTracks?.length) {
			// include active facet tracks
			for (const n of this.state.config.trackLst.activeTracks) {
				for (const f of this.facetData) {
					for (const t of f.tracks || []) {
						if (t.name != n) continue
						// its CONFIG panel lists the other tracks of its sample in this facet table
						const configPanelExtra = holder => renderSampleTracksButton(holder, f.name, t, this.interactions)
						tklst.push({ ...t, configPanelExtra })
					}
				}
			}
		}
		if (this.state.config.junction?.shown) {
			const tk: any = {
				type: 'j2',
				// Explicitly identifies this shared track as being hosted by the mass genome-browser plot.
				massApp: this.opts.app,
				dslabel: this.state.vocab.dslabel,
				vocabApi: this.opts.vocabApi,
				termdbConfig: this.opts.vocabApi?.termdbConfig,
				filter0: this.state.filter0,
				hiddentypes: this.state.config.junction.hiddentypes,
				readcountCutoff: this.state.config.junction.readcountCutoff,
				sampleHeatmap: this.state.config.junction.sampleHeatmap,
				// px of the y axis, e.g. shorter for a figure; absent, the track's default
				...(this.state.config.junction.axisheight ? { axisheight: this.state.config.junction.axisheight } : {}),
				/* two groups to test each junction between: its own, else those of the methylation track, e.g. of the DMR scan
				that opened the locus, so that both tracks compare the same groups */
				groupTw:
					this.state.config.junction.groupTw ||
					this.state.config.tracks?.find(t => t.type == 'dnameth' && t.groupTw?.q?.groups?.length == 2)?.groupTw,
				/* the locus the browser was opened or last searched on, as the region of the tested shares, so they stay as the
				view moves: geneSearchResult follows panning and zooming, junction.groupRegion does not */
				groupRegion: this.state.config.junction.groupRegion || locusOf(this.state.config.geneSearchResult),
				// keeps the heatmap choice of the track's menu in the state
				callbackOnRender: () => this.interactions.maySaveTrackUpdatesToState(this.blockInstance)
			}
			// the label names the sample types on the junction terms of Details and Select
			Object.assign(tk, this.trackSampleTypes)
			// the global filter, as the mds3 track gets it
			if (this.state.filter?.lst?.length) tk.filterObj = structuredClone(this.state.filter)
			tklst.push(tk)
		}
		if (this.state.config.ld?.tracks) {
			/* an LD track of the dataset is requested by its name. Only the name is taken from the state: a state
			that was saved earlier may have more for a track, such as its file */
			for (const t of this.state.config.ld.tracks) {
				if (t.shown) tklst.push({ type: 'ld', name: t.name, dslabel: this.state.vocab.dslabel })
			}
		}
		/* Tracks the launcher brought with it, e.g. a DMR scan's bedj file or a genome track switched
		on by name. Cloned so the block's per-track state never lands in app state. */
		for (const t of this.state.config.tracks || []) {
			const tk = structuredClone(t)
			// queries the dataset's samples, so follows the global filter as the j2 track above does
			if (tk.type == 'dnameth')
				Object.assign(tk, {
					massApp: this.opts.app,
					// keeps the gene and sort chosen in the track's menu in the state
					callbackOnRender: () => this.interactions.maySaveTrackUpdatesToState(this.blockInstance),
					dslabel: this.state.vocab.dslabel,
					filter: this.state.filter,
					filter0: this.state.filter0,
					// the plot's own filter, for a plot the track opens
					plotFilter: this.state.config.filter,
					...this.trackSampleTypes
				})
			/* a junction track that is not the dataset's own: of a sample group, as of a differential splicing volcano, which
			filters its own samples, or of one sample (tk.sampleName), as of the RNA splicing tile of sample view */
			if (tk.type == 'j2' && (tk.diffSplice || tk.sampleName))
				Object.assign(tk, {
					massApp: this.opts.app,
					dslabel: this.state.vocab.dslabel,
					vocabApi: this.opts.vocabApi,
					termdbConfig: this.opts.vocabApi?.termdbConfig,
					/* of a group: the cohort filter that it was made with, if any (null: with none), as the analysis read the
					group; else that of the browser */
					filter0: tk.filter0 !== undefined ? tk.filter0 : this.state.filter0
				})
			tklst.push(tk)
		}
		return tklst
	}

	get query() {
		return getGbSampleTypeQuery(this.opts.vocabApi?.termdbConfig)
	}

	/* The sample type row of the genome browser, above its tabs and search: the sample types that every track of
	sample-level data reads (mutation, splice junction, facet tracks), kept as ids in config.sampleTypes, which a
	launcher such as the junction term picker's genome browser search may also set. A change rebuilds the block, see GB.main().
	Not drawn with config.hideSampleTypeSelect, for a browser without a track of the samples of the dataset, e.g. of the
	junctions of one sample */
	mayRenderSampleTypes() {
		if (this.state.config.hideSampleTypeSelect) {
			this.dom.sampleTypeDiv.selectAll('*').remove()
			return
		}
		const termdbConfig = this.opts.vocabApi?.termdbConfig
		const query = this.query
		const chosen = getChosenSampleTypes(query, this.state.config.sampleTypes)
		const select = mayRenderSampleTypeRow(this.dom.sampleTypeDiv, query, termdbConfig, chosen)
		if (!select) return
		this.dom.sampleTypeDiv.on('change', () => {
			// undefined when nothing is selectable, which getTermSampleTypes() has alerted
			const termSampleTypes = getTermSampleTypes(select, query, termdbConfig)
			if (termSampleTypes)
				this.interactions.setSampleTypes(getChosenSampleTypes(query, termSampleTypes.sampleTypes) ?? null)
		})
	}

	async launchCustomMds3tk() {
		this.mayGetSampleCounts()

		const nm = {
			// numeric mode object; to fill in based on snvindel.details{}
			type: 'numeric',
			inuse: true,
			byAttribute: 'nm_axis_value'
		}
		furbishViewModeWithSnvindelComputeDetails(this, nm)
		const tk = {
			type: 'mds3',
			// despite having custom data, still provide dslabel for the mds3 tk to function as an official dataset
			dslabel: this.state.vocab.dslabel,
			name: 'Variants',
			custom_variants: this.data.mlst,
			skewerModes: [nm],
			filter0: this.state.filter0,
			openSampleView: sample => openSampleView(this.opts.app, sample),
			callbackOnRender: () => this.interactions.maySaveTrackUpdatesToState(this.blockInstance)
		}
		applyMds3Choices(tk, getMainMds3Choices(this.state.config))
		return tk
	}

	updateCustomMds3tk() {
		if (!this.blockInstance) throw 'blockInstance is missing'
		this.mayGetSampleCounts()

		const t2 = this.blockInstance.tklst.find(i => i.type == 'mds3')
		t2.custom_variants = this.data.mlst

		// details.groups[] may have changed. update label and tooltip callback etc, of tk numeric axis view mode object
		furbishViewModeWithSnvindelComputeDetails(
			this,
			t2.skewer.viewModes.find(i => i.type == 'numeric')
		)

		t2.load()
	}

	mayGetSampleCounts() {
		const data = this.data
		this.mayRenderSampleCount('group1', data.totalSampleCount_group1)
		this.mayRenderSampleCount('group2', data.totalSampleCount_group2)
		this.mayRenderPop2Avg(data.pop2average)
	}

	mayRenderSampleCount(group, count) {
		if (!Number.isInteger(count)) return
		this.dom.tabsDiv
			.select(`.sjpp-gb-${group}`)
			.select('.sjpp-gb-filter-count')
			.style('display', 'inline')
			.text('n=' + count)
	}

	mayRenderPop2Avg(pop2average) {
		if (!pop2average) return
		const span = this.dom.tabsDiv.select('#sjpp-gb-pop2avg')
		const lst: any = []
		for (const k in pop2average) {
			const value = pop2average[k]
			if (!Number.isFinite(value)) continue // if there are no samples involved in current view, admix value is null
			lst.push(`${k}=${value.toFixed(2)}`)
		}
		if (lst.length) {
			// has valid admix values to display
			span.style('display', 'inline')
			span.select('#sjpp-gb-pop2avg-values').text(` ${lst.join(', ')}`)
		} else {
			span.style('display', 'none')
		}
	}

	/* tricky logic */
	async launchBlockWithTracks(tklst) {
		if (this.blockInstance) {
			/* block instance is present
            this should be updating tracks in this block, by adding new ones listed in tklst[],
            and deleting old ones via a tricky method
            */
			/* the block track of the last tk above, so that a track shown again goes back to where it was first drawn.
			Precomputed variant data updates its mds3 tk in place, which generateTracks() then leaves out of tklst[],
			so that tk is the first one above */
			let prev = this.data ? this.blockInstance.tklst.find(i => i.type == 'mds3') : undefined
			for (const tk of tklst) {
				let isTk // whether a block track is this tk
				if (tk.dslabel && tk.type == 'ld') {
					// a dataset can have more than one LD track, each with its name
					isTk = i => i.dslabel == tk.dslabel && i.type == tk.type && i.name == tk.name
				} else if (tk.dslabel) {
					/* Official tracks from the same dataset can have different types (e.g. mds3 and j2). The junction track
					of a group of an analysis is another track than the dataset's own, and than that of the other group; so
					is that of one sample */
					isTk = i =>
						i.dslabel == tk.dslabel &&
						i.type == tk.type &&
						i.diffSplice?.group == tk.diffSplice?.group &&
						i.sampleName == tk.sampleName
				} else if (tk.name) {
					// identify tk by name
					isTk = i => i.name == tk.name
				} else {
					throw 'tk missing dslabel & name'
				}
				const tki = this.blockInstance.tklst.findIndex(isTk) // index of this tk in block
				if (tki == -1) {
					// this tk is not in block, add to block
					const t = this.blockInstance.block_addtk_template(tk)
					// none for a template the block refused, which it has shown the error of
					if (!t) continue
					// the block appends it, below e.g. the gene track; move it to just after the tk above it, or first
					const lst = this.blockInstance.tklst
					lst.splice(lst.indexOf(t), 1)
					lst.splice(prev ? lst.indexOf(prev) + 1 : 0, 0, t)
					prev = t
					this.blockInstance.tk_load(t)
					continue
				}
				/* the last block track that is this tk: a mutation tk and its subtks share dslabel and type, so that a
				track shown again goes below the subtks too */
				prev = [...this.blockInstance.tklst].reverse().find(isTk)
			}
			if (this.state.config.trackLst?.removeTracks) {
				// facet table marks these tracks for removal. they are all identified by tk.name
				for (const n of this.state.config.trackLst.removeTracks) {
					const i = this.blockInstance.tklst.findIndex(i => i.name == n)
					if (i != -1) this.blockInstance.tk_remove(i)
				}
			}
			if (this.state.config.ld?.tracks) {
				for (const t of this.state.config.ld.tracks) {
					const i = this.blockInstance.tklst.findIndex(i => i.name == t.name)
					if (!t.shown && i != -1) this.blockInstance.tk_remove(i)
				}
			}
			if (this.state.config.junction && !this.state.config.junction.shown) {
				const i = this.blockInstance.tklst.findIndex(
					t => t.type == 'j2' && t.dslabel == this.state.vocab.dslabel && !t.diffSplice && !t.sampleName
				)
				if (i != -1) this.blockInstance.tk_remove(i)
			}
			// the methylation track is one of config.tracks[]: without it there, it was turned off
			if (!this.state.config.tracks?.some(t => t.type == 'dnameth')) {
				const i = this.blockInstance.tklst.findIndex(t => t.type == 'dnameth' && t.dslabel == this.state.vocab.dslabel)
				if (i != -1) this.blockInstance.tk_remove(i)
			}
			// tricky! if snvindel.shown is false, means user has toggled it off. thus find all mds3 tk and remove them
			if (this.state.config.snvindel && !this.state.config.snvindel.shown) {
				let found = true
				while (found) {
					found = false
					for (const [i, tk] of this.blockInstance.tklst.entries()) {
						if (tk.type == 'mds3') {
							this.blockInstance.tk_remove(i)
							found = true
							break
						}
					}
				}
			}
			return
		}

		// no block instance, create new block

		this.dom.blockHolder.selectAll('*').remove()
		const arg: any = {
			holder: this.dom.blockHolder,
			genome: this.opts.genome, // genome obj
			nobox: true,
			tklst,
			debugmode: this.opts.debug,
			onAddRemoveTk: () => {
				this.interactions.maySaveTrackUpdatesToState(this.blockInstance)
			},
			filter0: this.state.filter0
		}
		// a fixed block width in px, e.g. for a figure exported at print size; else the block takes it from the page
		if (this.state.config.blockWidth) arg.width = this.state.config.blockWidth

		const interactions = this.interactions
		arg.onCoordinateChange = function (rglst) {
			interactions.onCoordinateChange(rglst, this)
		}

		if (this.state.config.blockIsProteinMode) {
			// must be in protein mode and requires gene symbol
			if (!this.state.config.geneSearchResult.geneSymbol) throw 'blockIsProteinMode=true but geneSymbol missing'
			// dataset config wants to default to gene view, and gene symbol is available
			// call block.init to launch gene view
			arg.query = this.state.config.geneSearchResult.geneSymbol
			const _ = await import('#src/block.init')
			await _.default(arg)
			this.blockInstance = arg.__blockInstance

			// update sandbox header with gene name
			if (this.opts.header) this.opts.header.text(arg.query)
			return
		}
		// must be in genomic mode and requires coord
		if (this.state.config.block?.rglst?.length) {
			arg.rglst = this.state.config.block.rglst
		} else {
			if (!this.state.config.geneSearchResult.chr) throw 'blockIsProteinMode=false but chr missing'
			arg.chr = this.state.config.geneSearchResult.chr
			arg.start = this.state.config.geneSearchResult.start
			arg.stop = this.state.config.geneSearchResult.stop
		}
		first_genetrack_tolist(this.opts.genome, arg.tklst)

		const _ = await import('#src/block')
		this.blockInstance = new _.Block(arg)
	}
}

/* give a new mds3 track what the user chose for it earlier, as saved in state by Interactions.maySaveTrackUpdatesToState() */
function applyMds3Choices(
	tk,
	{ mode, viewMode, axisRanges, mclassHiddenValues, sampleColumns, sampleDivideBy }: Mds3Choices
) {
	if (mode) tk.mode = mode
	if (viewMode) tk.viewMode = viewMode
	if (axisRanges) tk.axisRanges = structuredClone(axisRanges)
	if (sampleColumns) tk.sampleColumns = structuredClone(sampleColumns)
	if (sampleDivideBy) tk.sampleDivideBy = structuredClone(sampleDivideBy)
	if (mclassHiddenValues) tk.legend = { mclass: { hiddenvalues: new Set(mclassHiddenValues) } }
}

/* choices of the main track are in the root of plot config. those of a subtk are in its config.subMds3Tks[] element */
function getMainMds3Choices(config): Mds3Choices {
	return {
		mode: config.mds3Mode,
		viewMode: config.mds3ViewMode,
		axisRanges: config.mds3AxisRanges,
		mclassHiddenValues: config.mclassHiddenValues,
		sampleColumns: config.mds3SampleColumns,
		sampleDivideBy: config.mds3SampleDivideBy
	}
}

/* given group configuration, determine: numeric track axis label
- viewmode.label as axis label of numeric mode
- viewmode.tooltipPrintValue()
*/
function furbishViewModeWithSnvindelComputeDetails(self, viewmode) {
	delete viewmode.tooltipPrintValue

	const [g1, g2] = self.state.config.snvindel.details.groups
	if (g1 && g2) {
		if (g1.type == 'info' || g2.type == 'info') {
			// either group is info field. value type can only be value difference
			viewmode.label = 'Value difference'
			return
		}
		// none of the group is info field. each group should derive AF and there can be different ways of comparing it from two groups
		const testMethod =
			self.state.config.snvindel.details.groupTestMethods[self.state.config.snvindel.details.groupTestMethodsIdx]
		viewmode.label = testMethod.axisLabel || testMethod.name
		if (testMethod.name == 'Allele frequency difference') {
			// callback returns value separated by ' = ', which allows this to be also displayed in itemtable.js
			viewmode.tooltipPrintValue = m => [{ k: 'AF diff', v: m.nm_axis_value }]
		} else if (testMethod.name == "Fisher's exact test") {
			viewmode.tooltipPrintValue = m => [{ k: 'p-value', v: m.p_value }]
		}
		return
	}

	// only 1 group
	if (g1.type == 'info') {
		const f = self.state.config.variantFilter?.terms?.find(i => i.id == g1.infoKey)
		viewmode.label = f?.name || g1.infoKey
		viewmode.tooltipPrintValue = m => [{ k: viewmode.label, v: m.info[g1.infoKey] }]
		return
	}
	if (g1.type == 'filter') {
		viewmode.label = 'Allele frequency'
		viewmode.tooltipPrintValue = m => [{ k: 'Allele frequency', v: m.nm_axis_value }]
		return
	}
	if (g1.type == 'population') {
		viewmode.label = 'Allele frequency'
		viewmode.tooltipPrintValue = m => [{ k: 'Allele frequency', v: m.nm_axis_value }]
		return
	}
	throw 'unknown type of the only group'
}

/** The sample types available across mutation and junction queries, each offered once. */
export function getGbSampleTypeQuery(termdbConfig: any) {
	const sampleTypes = [
		...new Set<number>(
			['snvindel', 'cnv', 'svfusion', 'itd', 'junction', 'dnaMethylation'].flatMap(
				type => termdbConfig?.queries?.[type]?.sampleTypes || []
			)
		)
	]
	return { sampleTypes }
}

/** the sample types chosen for the genome browser, undefined for none or every one. A kept choice (e.g. of a saved
 * session or a launcher) is not applied when the plot hides the sample type row (config.hideSampleTypeSelect), which
 * would show and change it, e.g. a browser of one sample */
export function getGbSampleTypes(config: any, termdbConfig: any): number[] | undefined {
	if (config.hideSampleTypeSelect) return
	return getChosenSampleTypes(getGbSampleTypeQuery(termdbConfig), config.sampleTypes)
}

/* the coordinates of a gene search result, which a launcher such as the volcano or the methylation track sets; undefined
for a result of a gene symbol only */
export function locusOf(r: any): { chr: string; start: number; stop: number } | undefined {
	return r && typeof r.chr == 'string' && Number.isInteger(r.start) && Number.isInteger(r.stop)
		? { chr: r.chr, start: r.start, stop: r.stop }
		: undefined
}
