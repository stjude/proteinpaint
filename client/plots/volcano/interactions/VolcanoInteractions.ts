import type { MassAppApi } from '#mass/types/mass'
import { groupColors } from '../groupColors'
import { getGroupFilterEntry, getGroupForRegion, getSamplelstFilter, withOthersGroup } from '#mass/groups'
import { downloadTable, fileDateStamp, GeneSetEditUI, MultiTermWrapperEditUI, sayerror } from '#dom'
import { to_svg } from '#src/client'
import type { VolcanoDom, VolcanoPlotConfig } from '../VolcanoTypes'
import { DNA_METHYLATION, GENE_EXPRESSION, DMR_SCAN_ELEMENT_TYPE } from '#types'
import { findVolcanoHandler, getVolcanoHandler, type ClusterTerms } from '../handlers'
import type { DiffSpliceIntron, DmrScanSummary } from '#types'
import { CCRE_TRACK_NAME } from '#plots/dmr/viewModel/DmrViewModel.ts'
import { getGEunit } from '#tw/geneExpression'
import { getDNAMethUnit, getDNAMethTermName } from '#tw/dnaMethylation'
import { elementNoun } from '../promoterLabel'
import { sendsConfounders } from '../handlers/dnaMethylation'
import { HYPER_COLOR, HYPO_COLOR } from '#shared/dmrColors.js'
import { launchMethylationBrowser } from '../../../dnameth/launch'

/** a plot that opens beside the volcano, as the key of its settings */
export type EmbeddedPlot = 'methylationStarburst' | 'geneIsoformScatter' | 'geneSetBars'

export class VolcanoInteractions {
	app: MassAppApi
	dom: VolcanoDom
	id: string
	pValueTableData: any
	data: any
	/** the rows that are not in data, when every row of the analysis is in the browser */
	otherRows: any[]
	/** Significant rows before maxInteractiveDots capped them. When this exceeds the rows on
	 * screen, the download re-fetches the uncapped set via fetchAllRows(). */
	totalSignificantRows: number
	/** Groups, sample sizes and result-affecting settings, written into downloads. */
	provenance: string
	/** The request of the current analysis, as VolcanoModel sent it */
	daRequest?: any
	/** Re-requests the current contrast with the maxInteractiveDots cap lifted and returns the
	 * full significance table, formatted by the same view model the on-screen table uses.
	 * Set by Volcano.main() after each fetch; absent until the first response arrives. */
	fetchAllRows?: () => Promise<{ rows: any[]; columns: any[] }>

	constructor(app: MassAppApi, id: string, dom: VolcanoDom) {
		this.app = app
		this.dom = dom
		this.id = id
		this.pValueTableData = []
		this.data = []
		this.otherRows = []
		this.totalSignificantRows = 0
		this.provenance = ''
	}

	/** Launches a multi-term select tree
	 * On submit, dispatches a plot_edit action with the new confounders */
	async confoundersMenu() {
		const state = this.app.getState()
		const config = state.plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		if (!findVolcanoHandler(config.termType)?.actions.includes('confounders')) return

		/** Find terms used to create the groups and disable in the
		 * termsetting UI. Prevents users from trying to control for
		 * variables used to create the groups.*/
		const allowedGroupNames = new Set([config.samplelst.groups[0].name, config.samplelst.groups[1].name])
		const grpTerms: Set<string> = new Set(
			(this.app?.vocabApi?.state.groups || [])
				.filter(g => allowedGroupNames.has(g.name))
				.flatMap(g =>
					g.filter.lst.flatMap(f => {
						if (f.tvs?.term) return f.tvs.term
						else return f.lst.map(l => l.tvs.term)
					})
				)
		)
		const disable_terms: any[] = grpTerms.size ? Array.from(grpTerms) : []
		const maxNum = config.settings.volcano.method == 'edgeR' ? 1 : 2

		const ui = new MultiTermWrapperEditUI({
			app: this.app,
			callback: async (tws: any) => {
				this.dom.actionsTip.hide()
				await this.app.dispatch({
					type: 'plot_edit',
					id: this.id,
					config: { confounderTws: tws }
				})
			},
			holder: this.dom.actionsTip.d as any,
			headerText: 'Select confounders',
			maxNum,
			state,
			twList: config.confounderTws,
			disable_terms
		})
		await ui.renderUI()
	}

	download(termType: string) {
		this.dom.actionsTip.clear().showunder(this.dom.controls.select('div').node())
		/* a DMR scan draws the isoform starburst beside the volcano, an svg per panel; each saves on its own, only while
		shown: a closed one keeps its svgs but no longer follows the groups */
		const starbursts = this.dom.holder
			.selectAll('[data-testid="sjpp-volcano-starburst"]:not([hidden]) [data-testid="sjpp-methylationStarburst-svg"]')
			.nodes() as SVGSVGElement[]
		// likewise the enriched gene sets beside a gene volcano
		const geneSets = this.dom.holder
			.selectAll('[data-testid="sjpp-volcano-geneSets"]:not([hidden]) [data-testid="sjpp-geneSetBars-svg"]')
			.nodes() as SVGSVGElement[]
		const opts = [
			{
				text: starbursts.length || geneSets.length ? 'Download volcano plot' : 'Download plot',
				callback: () => {
					const svg = this.dom.holder.select('#sjpp-volcano-svg').node() as Node
					to_svg(svg, `Differential ${termType} analysis volcano`, { apply_dom_styles: true })
				}
			},
			// the panel's name, such as Transcript body, from its aria-label
			...starbursts.map(svg => {
				const name = `Isoform Starburst Plot, ${svg.getAttribute('aria-label')}`
				return {
					text: `Download starburst plot, ${svg.getAttribute('aria-label')}`,
					callback: () => to_svg(svg, name, { apply_dom_styles: true })
				}
			}),
			...geneSets.map(svg => ({
				text: 'Download enriched gene sets',
				callback: () => to_svg(svg, 'Enriched gene sets', { apply_dom_styles: true })
			})),
			{
				// DAP volcanoes report a single FDR rather than a p-value.
				text: findVolcanoHandler(termType)?.fdrOnly ? 'Download FDR table' : 'Download p-value table',
				callback: (itemDiv: any) => this.downloadPvalueTable(termType, itemDiv)
			}
		]
		for (const opt of opts) {
			const itemDiv = this.dom.actionsTip.d.append('div').attr('class', 'sja_menuoption').text(opt.text)
			itemDiv.on('click', () => opt.callback(itemDiv))
		}
	}

	/* The interactive table only holds the most-significant maxInteractiveDots rows, because the
	dot overlay has to stay responsive. The download has no such constraint, so it should be the
	COMPLETE set of significant rows: when the two differ, re-request with the cap lifted and write
	those rows instead.

	That second request is cheap. volcanoRender is deliberately not part of the DA cache key (see
	dmKeyInputs in server/src/diffMeth/dmCache.ts), so lifting the cap re-uses the cached R result
	and pays only for a re-render. An analysis whose every row is in the browser needs no request.

	If the re-request fails the download still happens, with the capped rows and a note saying so --
	losing the file entirely would be a worse outcome than a disclosed subset. */
	async downloadPvalueTable(termType: string, itemDiv?: any) {
		// name the file after what is in it and when it was run -- these downloads pile up in
		// one folder across cohorts and reruns
		const date = fileDateStamp()
		const label = findVolcanoHandler(termType)?.fdrOnly ? 'fdr' : 'p-value'
		let { rows, columns } = this.pValueTableData
		let subsetNote: string | undefined

		/* Without a note, nothing in a capped file reveals that "how many were significant" is
		unanswerable from it. Only reachable now when the full fetch is unavailable or fails. */
		/* Counted in dots, not rows: a handler may split a dot into several rows, such as a splicing
		cluster into its introns, and totalSignificantRows counts dots. */
		const tableRows = findVolcanoHandler(termType)?.pValueTableRows
		const sortedBy = tableRows?.sortedBy || 'fold-change'
		// the dots that the rows are of: without a split, a row is a dot
		const dotCount = tableRows ? this.data.length : rows.length
		const cappedNote = (reason: string) =>
			`Top ${dotCount.toLocaleString()} of ${this.totalSignificantRows.toLocaleString()} significant results, ` +
			`selected by adjusted p-value and sorted by ${sortedBy}. This file is not the complete result set (${reason}).`

		if (this.totalSignificantRows > dotCount) {
			if (!this.fetchAllRows) subsetNote = cappedNote('complete set unavailable')
			else {
				// a full table can be tens of thousands of rows; say something before the wait
				const restore = itemDiv?.text()
				itemDiv?.text(`Preparing ${this.totalSignificantRows.toLocaleString()} rows...`)
				try {
					const full = await this.fetchAllRows()
					rows = full.rows
					columns = full.columns
				} catch (e: any) {
					subsetNote = cappedNote(`could not retrieve the complete set: ${e?.message || e}`)
				} finally {
					if (restore) itemDiv?.text(restore)
				}
			}
		}

		/* Provenance rides along with the rows. Comparing two exports months apart is
		otherwise guesswork: differing counts could be a code change, a settings change or a
		different group definition, and nothing in the file distinguishes them.
		Joined with ' | ' rather than a newline because downloadTable collapses newlines to
		keep the note on one '#' line -- writing '\n' here would look intentional and quietly
		become a space. */
		const note = [subsetNote, this.provenance && `Run: ${this.provenance}`].filter(Boolean).join(' | ')
		downloadTable(rows, columns, `${label}-table-${date}.tsv`, note || undefined)
	}

	async highlightDataPoint(value: string) {
		const config = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		const highlightedData = config.highlightedData.includes(value)
			? config.highlightedData.filter(d => d !== value)
			: [...config.highlightedData, value]
		await this.app.dispatch({
			type: 'plot_edit',
			id: this.id,
			config: { highlightedData }
		})
	}

	/** Launches a plot of a dot, such as one that a handler builds, in a separate sandbox */
	launchPlot(config: any) {
		this.app.dispatch({ type: 'plot_create', config })
	}

	/** When clicking on a gene, launches the box plot of its expression in a separate sandbox */
	launchBoxPlot(value: string) {
		const config = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		const values = {}
		for (const group of config.samplelst.groups) {
			values[group.name] = {
				key: group.name,
				label: group.name,
				list: group.values
			}
		}
		this.app.dispatch({
			type: 'plot_create',
			config: {
				chartType: 'summary',
				childType: 'boxplot',
				term: { q: { mode: 'continuous' }, term: { gene: value, name: value, type: GENE_EXPRESSION } },
				term2: {
					q: { groups: config.tw.q.groups, type: 'custom-samplelst' },
					term: config.tw.term
				}
			}
		})
	}

	/** Launch a violin plot for a gene expression data point. */
	launchViolinGeneExp(value: string) {
		const config = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		this.app.dispatch({
			type: 'plot_create',
			config: {
				chartType: 'summary',
				childType: 'violin',
				term: {
					q: { mode: 'continuous' },
					term: {
						gene: value,
						name: value,
						type: config.termType
					}
				},
				term2: {
					q: { groups: config.tw.q.groups, type: 'custom-samplelst' },
					term: config.tw.term
				}
			}
		})
	}

	/** Per-sample methylation along a gene, next to its expression, or over a region, with the volcano's groups as a
	 * strip. dmrFile: the track file of this volcano's scan, whose DMRs the track then marks */
	launchMethylationLocus(at: { gene: string } | { chr: string; start: number; stop: number }, dmrFile?: string) {
		const state = this.app.getState()
		const config = state.plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		// an in:false "others" placeholder becomes the group it stands for, as the volcano's own request sends it
		const groups = withOthersGroup(config.tw.q.groups, state.termfilter)
		return launchMethylationBrowser(
			this.app,
			at,
			{ q: { groups, type: 'custom-samplelst' }, term: config.tw.term },
			dmrFile,
			config.filter
		)
	}

	/** Every gene's promoter and body methylation change against its expression change, for this volcano's groups */
	launchStarburst() {
		const config = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		const s = config.settings.volcano
		this.app.dispatch({
			type: 'plot_create',
			config: {
				chartType: 'methylationStarburst',
				tw: { q: { groups: config.tw.q.groups }, term: config.tw.term },
				// this volcano's own sample filter, when it has one
				filter: config.filter,
				excludeSexChr: !!s.excludeSexChr
			}
		})
	}

	/** The settings of a plot beside the volcano, in the volcano's plot config: read from the app state, as the volcano's
	 * own state leaves them out, so that a change of them does not re-run it */
	getEmbeddedSettings(plot: EmbeddedPlot): any {
		return this.app.getState().plots.find((p: any) => p.id === this.id)?.settings?.[plot]
	}

	editEmbeddedSettings(plot: EmbeddedPlot, settings: { [key: string]: any }) {
		return this.app.dispatch({ type: 'plot_edit', id: this.id, config: { settings: { [plot]: settings } } })
	}

	launchGeneSetEdit() {
		const plotConfig = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		const holder = this.dom.actionsTip.d.append('div').style('padding', '5px') as any
		// the keys that config.highlightedData holds
		const rowKey = getVolcanoHandler(plotConfig.termType).getRowKey
		const limitedGenesList = [...this.data, ...this.otherRows].map(d => rowKey(d))
		new GeneSetEditUI({
			holder,
			genome: this.app.opts.genome,
			vocabApi: this.app.vocabApi,
			limitedGenesList,
			geneList: plotConfig.highlightedData.map(d => {
				return { gene: d } //Formatted to Gene type in GeneSetEditUI
			}),
			customInputs: [
				{
					label: 'Cancel highlight',
					getDisplayStyle: () => (plotConfig.highlightedData.length > 0 ? '' : 'none'),
					showInput: async () => {
						await this.app.dispatch({
							type: 'plot_edit',
							id: this.id,
							config: { highlightedData: [] }
						})
						this.dom.actionsTip.hide()
					}
				}
			],
			callback: async result => {
				const highlightedData = result.geneList.map(d => d.gene)
				await this.app.dispatch({
					type: 'plot_edit',
					id: this.id,
					config: { highlightedData }
				})
				this.dom.actionsTip.hide()
			}
		})
	}

	/** Opens the region view on a DMR of a scan: a window on the scan's own DMRcate run -- its
	 * chromosomes, lambda, C and FDR -- so it draws the DMRs the volcano drew, from the cache. Takes the
	 * scan rather than a region alone so it cannot be opened from an element class, whose hits come
	 * from another test: a per-element comparison that DMRcate's de novo calls need not agree with. */
	async launchDmr(d: { chr: string; start: number; stop: number }, scan: DmrScanSummary) {
		const config = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)

		/* Shared with the batch drill-down's launcher so the two cannot drift. Absent colours are
		omitted rather than replaced: the DMR plot's own defaults are tuned, where the red/blue this
		used to substitute was neither chosen nor legible next to the hyper/hypo bars. */
		const colors = groupColors(config)

		const s = config.settings.volcano
		/* The groups as the scan request sent them: the state's "others" group is an {in:false} placeholder
		repeating the first group's samples, which would compare the group with itself and miss the scan's
		cached run. */
		const termfilter = this.app.getState().termfilter
		const groups = withOthersGroup(config.samplelst.groups, termfilter)
		// the filters the scan request sent, so the region resolves the same cohort and finds the scan's cached run
		const sent = this.daRequest ?? termfilter
		// the parameters the scan's run used, defaults filled in server-side, so the region windows that run
		const k = scan.dmrcate
		const dmrConfig: any = {
			chartType: 'dmr',
			headerText: `DMR: ${d.chr}:${d.start}-${d.stop}`,
			coordinateOverride: { chr: d.chr, start: d.start, stop: d.stop },
			// the samples of each group, or the filter of a group that is defined by one
			group1: getGroupForRegion(groups[0]),
			group2: getGroupForRegion(groups[1]),
			group1Name: groups[0].name,
			group2Name: groups[1].name,
			settings: {
				colors,
				lambda: k?.lambda ?? s.lambda,
				C: k?.C ?? s.C,
				fdr_cutoff: k?.fdr_cutoff ?? s.fdrCutoff,
				// the floor the scan's counts were made with, which the control may since have left
				minDeltaBeta: scan.minDeltaBeta
			},
			scanChromosomes: scan.runChromosomes,
			// the scan's confounding factors, as its request sent them (VolcanoModel.addConfounderTw, sendsConfounders)
			...(sendsConfounders(s, this.app.vocabApi.termdbConfig)
				? { tw: config.confounderTws?.[0], tw2: config.confounderTws?.[1] }
				: {}),
			// the filter the scan request sent, which leaves out the samples with no value of a factor in it
			filter: sent.filter,
			// the scan drops DMRs with fewer CpGs; the region view drops them too
			minCpgs: scan.minCpgs,
			// and the DMRs without its y-axis statistic
			yAxis: scan.yAxis,
			/* the cohort filter the scan request sent, which resolves a filter-defined group that carries none
			of its own; a different cohort would be a different run */
			filter0: sent.filter0,
			...(scan.globalMethylation?.controlMeanDepth != null && scan.globalMethylation?.caseMeanDepth != null
				? {
						readDepth: {
							control: scan.globalMethylation.controlMeanDepth,
							case: scan.globalMethylation.caseMeanDepth
						}
				  }
				: {})
		}

		this.app.dispatch({
			type: 'plot_create',
			config: dmrConfig
		})
	}

	/* Open a genome browser on a scan's DMR, with the scan's own DMRs as a track. The scan wrote
	every DMR it called to a bedj file in the server's cache (at the CpG floor the volcano counts
	at), so the track is an ordinary file tk: the browser reads whatever region is in view from it,
	including after the reader types another position into the search box. Opened on the DMR with
	room either side. */
	/** A genome browser on a methylation hit: a scan's DMR, with the scan's DMRs as a track, or an element-class hit
	 * (promoter, cCRE), with the genes and cCREs around it and no DMR track, since no DMRs were called */
	async launchMethylationGenomeBrowser(d: { chr: string; start: number; stop: number }, scan?: DmrScanSummary) {
		const tracks: any[] = []
		// the regulatory context the region view also switches on, by the genome's own declaration
		const ccre = (this.app.opts.genome?.tracks || []).find((t: any) => t.name == CCRE_TRACK_NAME)
		if (ccre) tracks.push(structuredClone(ccre))
		if (scan?.bedjFile) {
			tracks.push({
				type: 'bedj',
				name: 'Scan DMRs',
				// the file is under the server's bedj cache dir, not the tp dir
				isCache: true,
				file: scan.bedjFile,
				stackheight: 14,
				// drives both the fill and the block legend, which counts each class in view
				categories: {
					hyper: { label: 'Hypermethylated DMR', color: HYPER_COLOR },
					hypo: { label: 'Hypomethylated DMR', color: HYPO_COLOR }
				}
			})
		}
		const pad = Math.max(5000, d.stop - d.start)
		this.app.dispatch({
			type: 'plot_create',
			config: {
				chartType: 'genomeBrowser',
				// a coordinate with no gene: genomic mode, whatever mode the dataset defaults the browser to
				blockIsProteinMode: false,
				geneSearchResult: { chr: d.chr, start: Math.max(0, d.start - pad), stop: d.stop + pad },
				tracks
			}
		})
	}

	/* Open the genome browser at the selected intron cluster.
	   Create one junction track for each group: 
	       The control group's junctions point up.
		   The case group's junctions point down.
	   Each track displays all junctions from the dataset's junction file,
	   using read counts from the samples in that group.
	   For junctions that are introns of a cluster of the analysis, anywhere the browser goes,
	       show the group's PSI value, splicing event, and splicing class in the tooltip.
	   A track holds the analysis request, as the volcano config holds its settings, and not the introns: it reads
	   those in view from the server on each load, see getDiffSplicePsi() in j2/tk.js. */
	launchSpliceGenomeBrowser(d: {
		cluster_id: string
		genes?: string
		chr: string
		start: number
		stop: number
		introns?: DiffSpliceIntron[]
	}) {
		if (!d.introns) {
			// dom.error may still be hidden by the last ComponentApi.update()
			sayerror(
				this.dom.error.style('display', ''),
				'This result has no intron data. Please re-run the analysis to open the genome browser.'
			)
			return
		}
		const cluster = d.cluster_id.slice(d.cluster_id.indexOf(':') + 1)
		const pad = Math.max(500, Math.round((d.stop - d.start) * 0.2))
		// the analysis request without the volcano's rendering
		const request = { ...this.daRequest }
		delete request.volcanoRender
		// the groups as the analysis read them, with an in:false placeholder resolved
		const groups = request.samplelst.groups
		const track = (i: number, group: 'control' | 'case') => ({
			type: 'j2',
			name: `${groups[i].name}${d.genes ? ' ' + d.genes : ''} ${cluster}`,
			...groupTrackFilters(groups[i]),
			diffSplice: { request, group },
			...(i == 1 ? { pointDown: true } : {})
		})
		this.app.dispatch({
			type: 'plot_create',
			config: {
				chartType: 'genomeBrowser',
				blockIsProteinMode: false,
				// cluster start/stop are the 1-based exon boundaries
				geneSearchResult: { chr: d.chr, start: Math.max(0, d.start - 1 - pad), stop: d.stop + pad },
				tracks: [track(0, 'control'), track(1, 'case')]
			}
		})
	}

	/** Launch a violin/box plot for a DNA methylation promoter.
	 * Creates a methylation term using the promoter's chr/start/stop coordinates.
	 * The tw handler fills in id and unit from termdbConfig. */
	launchDNAMethViolin(d: { chr: string; start: number; stop: number; gene_name?: string; promoter_id?: string }) {
		const config = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		const elementType = config?.settings?.volcano?.elementType
		/* A scan DMR is de novo coordinates, not an element: 'region' is what tells the server to read
		it from the CpG shard rather than average whatever elements happen to overlap it. */
		const genomicFeatureType = elementType === DMR_SCAN_ELEMENT_TYPE ? 'region' : d.promoter_id ? 'promoter' : 'gene'
		const featureName = genomicFeatureType === 'gene' ? d.gene_name?.split(',')[0]?.trim() || '' : ''
		const term: any = {
			genomicFeatureType,
			featureName,
			type: DNA_METHYLATION,
			chr: d.chr,
			start: d.start,
			stop: d.stop
		}
		/* Which matrix the hit was tested in, so the server plots that row instead of whatever the
		dataset's default matrix holds at these coordinates. */
		if (genomicFeatureType === 'promoter' && elementType) term.elementType = elementType
		/* Name the term after the element class actually tested. Every class carries its id in
		promoter_id, so genomicFeatureType is 'promoter' for a distal enhancer too and the sandbox
		header read "Promoter Average M-value (chr9:...)" for something that is not a promoter.
		Built here, where the selected class is known, rather than left to the tw fill step, which
		only sees the term. */
		if (genomicFeatureType !== 'gene') {
			const noun = elementNoun(elementType).one
			/* A term naming its element type is returned on the unit the dataset advertises for its
			methylation terms, whichever matrix it reads, and the tested matrix may store another. */
			const unit =
				(term.elementType && this.app.vocabApi.termdbConfig.queries?.dnaMethylation?.unit) ||
				getDNAMethUnit(genomicFeatureType, this.app.vocabApi)
			term.unit = unit
			term.name = getDNAMethTermName(term, unit, noun)
		}
		this.app.dispatch({
			type: 'plot_create',
			config: {
				chartType: 'summary',
				childType: 'violin',
				term: {
					q: { mode: 'continuous' },
					term
				},
				term2: {
					q: { groups: config.tw.q.groups, type: 'custom-samplelst' },
					term: config.tw.term
				}
			}
		})
	}

	/** Launches hierCluster of the up to 100 significant rows with the smallest adjusted p-values, as the terms of
	 * the handler's clusterTerms: the gene expression of each row's gene when the handler has none */
	async launchDEGClustering() {
		const volcanoConfig = this.app.getState().plots.find((p: VolcanoPlotConfig) => p.id === this.id)
		const cluster = getVolcanoHandler(volcanoConfig.termType).clusterTerms || geneClusterTerms
		// response.data.dots: the significant rows, which the p-value table lists
		const tws = [...this.data]
			.sort((a, b) => Number(a.adjusted_p_value) - Number(b.adjusted_p_value))
			.map(d => cluster.getTerm(d, this.app.vocabApi))
			.filter(term => term)
			.slice(0, 100)
			.map(term => ({ term, q: {} }))

		await this.app.dispatch({
			type: 'plot_create',
			config: getClusterPlotConfig(tws, cluster.dataType, volcanoConfig.tw)
		})
	}
}

/** The hierarchical clustering of these terms in the samples of the groups of a samplelst tw */
export function getClusterPlotConfig(tws: { term: any; q: any }[], dataType: string, groupsTw: any) {
	return structuredClone({
		chartType: 'hierCluster',
		termgroups: [{ lst: tws, type: 'hierCluster' }, { lst: [groupsTw] }],
		dataType,
		filter: getGroupsFilter(groupsTw)
	})
}

/** The filter of the samples of the groups of a samplelst tw. A tvs of the term needs the samples that each
 * category lists, which a group defined by a filter does not have: the filter then joins the entries of its groups */
export function getGroupsFilter(tw: any) {
	if (!tw.q?.groups?.some(g => g.filter && !Array.isArray(g.values))) {
		return { in: true, join: '', type: 'tvslst', lst: [{ type: 'tvs', tvs: { term: tw.term } }] }
	}
	const lst = tw.q.groups.map(g => getGroupFilterEntry(tw, g.name))
	return { in: true, join: lst.length > 1 ? 'or' : '', type: 'tvslst', lst }
}

/** the rows of a handler without clusterTerms, by the expression of their gene. A row whose gene the genome does not
 * have is left out: the server refuses a request that names it (row.unknownGene, from termdb/DE) */
const geneClusterTerms: ClusterTerms = {
	dataType: GENE_EXPRESSION,
	getTerm: (d, vocabApi) => {
		if (!d.gene_name || d.unknownGene) return
		return { gene: d.gene_name, name: `${d.gene_name} ${getGEunit(vocabApi)}`, type: GENE_EXPRESSION }
	}
}

/** The samples of a group of an analysis request, as the filters of a track: the group's own filter, with the cohort
 * filter0 that it was made with, if any (null: with none), as the analysis reads such a group; or a filter of the
 * samples that the group lists */
export function groupTrackFilters(group: any): { filterObj: any; filter0?: any } {
	if (group.filter && !Array.isArray(group.values)) {
		return {
			filterObj: structuredClone(group.filter),
			...(group.filter0 !== undefined ? { filter0: structuredClone(group.filter0) } : {})
		}
	}
	return { filterObj: getSamplelstFilter(group.values.map((v: any) => v.sampleId)) }
}
