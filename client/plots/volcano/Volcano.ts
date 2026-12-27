import type { MassState, BasePlotConfig } from '#mass/types/mass'
import { getCompInit, copyMerge, type RxComponent, type AppApi, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { fillTermWrapper } from '#termsetting'
import { Menu, sayerror, startElapsedTimer } from '#dom'
import { controlsInit } from '../controls'
import { getDefaultVolcanoSettings, validateVolcanoSettings, getEmbeddedPlotSettings } from './settings/defaults'
import type { VolcanoOpts, VolcanoDom } from './VolcanoTypes'
import { VolcanoModel } from './model/VolcanoModel'
import { VolcanoViewModel } from './viewModel/VolcanoViewModel'
import { VolcanoInteractions } from './interactions/VolcanoInteractions'
import { VolcanoPlotView } from './view/VolcanoPlotView'
import { hasIsoformStarburst } from './handlers/dnaMethylation'
import { comparesIsoforms, hasGeneSetBars } from './handlers/geneExpression'
import { VolcanoControlInputs } from './VolcanoControlInputs'
import { getCombinedTermFilter } from '#filter'
import { DMR_SCAN_ELEMENT_TYPE, DNA_METHYLATION, GENE_EXPRESSION } from '#types'
import { findVolcanoHandler } from './handlers'
import { uiLabel } from '#shared'

/* Below this many samples in the smaller group, the wilcoxon p-values are worth a caveat.
rust/src/stats_functions.rs only runs the exact test when both groups are under 50 AND no value is
tied; rna-seq counts always tie on zero, so every run takes the normal approximation. Its tie
correction shrinks sigma as the tied block grows, and for a gene that is zero in nearly every sample
-- a Y gene in a 99% female cohort, say -- that inflates z far past what the group sizes can
actually support (observed: p = 1e-81 from 14 vs 1356, where the exact test floor is 1e-33).
20 is the conventional floor for the normal approximation; the tie inflation is worse.
ponytail: gated on group size alone, which catches the case that motivated it. Catching a
tie-dominated gene in an otherwise well-sized cohort needs per-gene tie counts back from rust. */
const MIN_WILCOXON_GROUP_SIZE = 20

export class Volcano extends PlotBase implements RxComponent {
	static type = 'volcano'
	type: string
	components: { controls: any; starburst?: any; geneIsoformScatter?: any; geneSetBars?: any }
	dom: VolcanoDom
	interactions?: VolcanoInteractions
	model!: VolcanoModel
	view!: VolcanoPlotView
	termType: string
	/** the analysis that is shown, for the plots beside it; none until it has succeeded */
	run?: { cacheId: string; daRequest: any; sampleSizes: [number, number] }

	constructor(opts: VolcanoOpts, api: ComponentApi) {
		super(opts, api)
		if (this.opts.parentId) this.parentId = this.opts.parentId
		this.type = Volcano.type
		this.components = {
			controls: {}
		}

		this.termType = opts.termType
		const holder = opts.holder
			.classed('sjpp-volcano-main', true)
			.attr('data-testid', `sjpp-volcano-main-${opts.termType}`)
		//Either allow a node to be passed or create a new div
		const controls = typeof opts.controls == 'object' ? opts.controls : holder || (holder as any).append('div')
		const error = opts.holder
			.append('div')
			.attr('id', 'sjpp-volcano-error')
			.attr('data-testid', `sjpp-volcano-error-${opts.termType}`)
			.style('opacity', 0.75) as any
		this.dom = {
			holder,
			controls,
			error,
			wait: holder
				.append('div')
				.attr('id', 'sjpp-volcano-wait')
				.attr('data-testid', `sjpp-volcano-wait-${opts.termType}`)
				.style('opacity', 0.75)
				.style('padding', '20px')
				.text('Loading...') as any,
			tip: new Menu({ padding: '' }),
			actionsTip: new Menu({ padding: '' })
		}
	}

	getState(appState: MassState) {
		const config: any = appState.plots.find((p: BasePlotConfig) => p.id === this.id)
		if (!config) {
			throw new Error(
				`No plot with id='${this.id}' found. Did you set this.id before this.api = getComponentApi(this)?`
			)
		}
		const parentConfig: any = this.parentId && appState.plots.find(p => p.id === this.parentId)
		const termfilter = getCombinedTermFilter(appState, config.filter || parentConfig?.filter)

		return {
			config: Object.assign({}, config, {
				settings: {
					volcano: config.settings.volcano
				}
			}),
			termfilter
		}
	}

	async setControls() {
		const plotConfig = this.app.getState().plots.find((p: any) => p.id === this.id)
		const controls = new VolcanoControlInputs(
			plotConfig,
			this.termType,
			this.app.vocabApi.termdbConfig?.queries?.dnaMethylation?.elementTypes,
			this.app.opts.genome?.majorchrorder,
			this.app.vocabApi.termdbConfig
		)

		this.components.controls = await controlsInit({
			app: this.app,
			id: this.id,
			holder: this.dom.controls.style('display', 'inline-block'),
			inputs: controls.inputs
		})

		this.components.controls.on('downloadClick.volcano', () => this.interactions!.download(this.termType))
		if (plotConfig.chartType == 'differentialAnalysis')
			this.components.controls.on('helpClick.differentialAnalysis', () =>
				//Opens the page for the differential analysis wiki
				//Can't put in parent as DA does not have a controls component
				window.open('https://github.com/stjude/proteinpaint/wiki/Differential-analysis')
			)
	}

	async init() {
		this.interactions = new VolcanoInteractions(this.app, this.id, this.dom)
		this.model = new VolcanoModel(this, this.termType)
		this.view = new VolcanoPlotView(this.dom, this.interactions, this.termType)
		await this.setControls()
		/* A DMR scan's volcano has the isoform starburst of the same groups beside it, as a child sharing this plot's
		config: rx updates it after this volcano's main(), and it shows itself only on the scan, once its button is clicked.
		Imported on demand, since the starburst imports from the volcano. */
		if (this.termType == DNA_METHYLATION && hasIsoformStarburst(this.app.vocabApi.termdbConfig)) {
			const { componentInit } = await import('../methylationStarburst/MethylationStarburst.ts')
			this.components.starburst = await componentInit({
				app: this.app,
				id: this.id,
				holder: this.view.starburstDiv,
				embedded: true,
				/* the volcano's svg and plot area, which the starburst lines its plots up with, and its scan's track file,
				so that the methylation track opened from a starburst point marks the scan's DMRs */
				volcanoPlot: () =>
					this.view.viewData
						? {
								svg: this.view.volcanoDom.svg,
								plot: this.view.viewData.plotDim.plot,
								dmrFile: this.view.viewData.scan?.bedjFile
						  }
						: null
			})
		}
		/* As the starburst: a gene volcano has the gene against isoform scatter beside it, once its button is clicked. Not of
		pseudobulk counts, which have no isoforms */
		if (
			this.termType == GENE_EXPRESSION &&
			comparesIsoforms(this.app.vocabApi.termdbConfig, this.app.getState().plots.find((p: any) => p.id === this.id)?.tw)
		) {
			const { componentInit } = await import('../geneIsoformScatter/GeneIsoformScatter.ts')
			this.components.geneIsoformScatter = await componentInit({
				app: this.app,
				id: this.id,
				holder: this.view.scatterDiv,
				details: this.view.scatterDetailsDiv,
				getSampleSizes: () => this.run?.sampleSizes,
				link: this.view.geneLink,
				getPlotArea: () => this.view.viewData.plotDim.plot
			})
		}
		/* And the gene sets that are enriched in its analysis, shown at once, and updated without holding up the volcano */
		if (this.termType == GENE_EXPRESSION && hasGeneSetBars(this.app.vocabApi.termdbConfig)) {
			const { componentInit } = await import('../geneSetBars/GeneSetBars.ts')
			this.components.geneSetBars = await componentInit({
				app: this.app,
				id: this.id,
				holder: this.view.geneSetsDiv,
				link: this.view.geneLink,
				getRun: () => this.run,
				getPlotArea: () => this.view.viewData.plotDim.plot
			})
		}
	}

	async main() {
		if (!this.interactions) throw new Error('Volcano Interactions not initialized')
		if (!this.model) throw new Error('Volcano Model not initialized')
		if (!this.view) throw new Error('Volcano View not initialized')

		const config = structuredClone(this.state.config)
		//TODO: Fix this to use parentId instead
		if (config.chartType != this.type && config.childType != this.type) return

		const settings = config.settings.volcano
		let showWait, stopTimer
		try {
			/* A genome scan is about half a minute of server work with nothing on the wire until it finishes;
			a bare "Loading..." is indistinguishable from a hung request. */
			const isScan = settings.elementType == DMR_SCAN_ELEMENT_TYPE
			//every scan runs the whole genome, a chromosome choice only picks what is shown, so the wait is the same
			const waitText = !isScan
				? 'Loading...'
				: `Scanning the genome for DMRs${settings.scanChromosome ? ` to show ${settings.scanChromosome}` : ''}... ` +
				  'the first scan of a comparison can take up to a minute, and is cached after that.'
			this.dom.wait.text(waitText)
			//Only show Loading for data requests that take longer than 500ms
			showWait = setTimeout(() => {
				this.dom.wait.style('display', 'block')
			}, 500)
			//a methylation analysis counts the time in its message, so a long wait is seen to be still running
			if (findVolcanoHandler(this.termType)?.showsElapsedTime) stopTimer = startElapsedTimer(this.dom.wait, waitText)

			/** Fetch data */
			this.run = undefined
			const response = await this.model.getData(config, settings)
			this.dom.error.text('')
			if (!response || response.error || !response.data || !response.data.volcanoPng || !response.data.totalRows) {
				const msg = response?.error || 'No data returned from server'
				if (response?.code === 'CACHE_BUSY') {
					if (window.confirm(msg)) this.main()
				} else {
					// ComponentApi.update() hides dom.error before main(), so it is shown again here
					sayerror(this.dom.error.style('display', ''), msg)
					this.opts.showTabs?.(false)
				}
				return
			}
			this.opts.showTabs?.(true)

			/** Format response into an object for rendering */
			const viewModel = new VolcanoViewModel(config, response, settings, this.app.vocabApi.termdbConfig)
			//Pass table data for downloading
			this.interactions.pValueTableData = viewModel.viewData.pValueTableData
			this.interactions.data = response.data.dots
			this.interactions.otherRows = response.data.others || []
			//the analysis request, which the junction tracks of the groups re-send for the introns in view
			this.interactions.daRequest = response.daRequest
			//pre-cap count, so the download knows whether the on-screen rows are a subset
			this.interactions.totalSignificantRows = response.data.totalSignificantRows
			//groups, sample sizes and settings, so a downloaded table records how it was produced
			this.interactions.provenance = viewModel.viewData.provenance
			/* Lets the download write every significant row while the interactive table keeps only
			the most-significant maxInteractiveDots (the dot overlay does not scale past that).
			maxInteractiveDots null keeps them all; it is not part of the DA cache key, so this re-uses
			the cached analysis and only re-renders, in the browser when it has every row. Rebuilt on each
			response so it closes over the current config/settings rather than a stale pair. */
			this.interactions.fetchAllRows = async () => {
				const full = await new VolcanoModel(this, this.termType).getData(config, {
					...settings,
					maxInteractiveDots: null
				})
				if (!full || full.error || !full.data?.dots) throw new Error(full?.error || 'no rows returned')
				return new VolcanoViewModel(config, full, settings, this.app.vocabApi.termdbConfig).viewData.pValueTableData
			}

			/** Render formatted data */
			this.view.render(settings, viewModel.viewData)
			this.run = {
				cacheId: response.data.cacheId,
				daRequest: response.daRequest,
				sampleSizes: [response.sample_size1, response.sample_size2]
			}

			/* Non-fatal notes on how to read the result. Both can apply at once, so they are collected
			and shown together rather than one overwriting the other. */
			const notes: string[] = []
			// the samples that the server left out of both groups, and why: the run is of the other samples
			if (response.sampleAlert) notes.push(response.sampleAlert)
			if (!response.data.dots.length) notes.push('No points passed the significance thresholds.')
			const smallestGroup = Math.min(response.sample_size1, response.sample_size2)
			if (settings.method == 'wilcoxon' && smallestGroup < MIN_WILCOXON_GROUP_SIZE) {
				// gdc users are the most likely readers of this sentence, and gdc calls them cases
				const samplesLabel = uiLabel(this.app.vocabApi.termdbConfig?.uiLabels, 'samples', 'samples')
				notes.push(
					`The smaller group has ${smallestGroup.toLocaleString()} ${samplesLabel}. Wilcoxon p-values are ` +
						`approximated here, and a gene that is zero in most ${samplesLabel} can be assigned a p-value far ` +
						`smaller than its group sizes can support. Rank these results by fold change rather than by ` +
						`p-value magnitude, and do not compare the p-values against another analysis.`
				)
			}
			if (notes.length) this.dom.error.text(notes.join(' ')).style('color', '#555').style('display', '')
		} catch (e: any) {
			if (e instanceof Error) console.error(e.message || e)
			else if (e.stack) console.log(e.stack)
			throw e
		} finally {
			clearTimeout(showWait)
			stopTimer?.()
			this.dom.wait.style('display', 'none')
		}
	}
}

export const volcanoInit = getCompInit(Volcano)
export const componentInit = volcanoInit

export async function getPlotConfig(opts: any, app: AppApi) {
	if (!opts.termType) throw new Error('.termType is required')

	const config = {
		settings: {
			// app is passed through so the defaults can read the dataset's preferred starting
			// element class from termdbConfig; opts alone does not carry it
			volcano: getDefaultVolcanoSettings(opts.overrides, { ...opts, app })
		},
		highlightedData: opts.highlightedData || [],
		termType: opts.termType
	}
	/* of the plot embedded beside the volcano: its controls read them from this config from their first update, before it
	is opened */
	Object.assign(config.settings, getEmbeddedPlotSettings(opts.termType, app.vocabApi.termdbConfig))

	const handler = findVolcanoHandler(opts.termType)
	//A data type that adjusts for confounders runs a two-group analysis off a samplelst, so its
	//confounder tws are filled here -- otherwise a session rehydrated with confounders already set
	//carries unfilled tws.
	if (handler?.actions.includes('confounders')) {
		if (opts.confounderTws) {
			try {
				for (const tw of opts.confounderTws) {
					await fillTermWrapper(tw, app.vocabApi)
				}
			} catch (e: any) {
				console.error(e.message || e)
				throw new Error(`Volcano getPlotConfig() failed to fill confounder term wrappers: ${e}`)
			}
		}
		Object.assign(config, {
			confounderTws: opts.confounderTws || [],
			samplelst: opts.samplelst
		})
	}

	//the plot config of the data type, such as the sample and category of a single-cell cell type
	if (handler?.getPlotConfig) Object.assign(config, handler.getPlotConfig(opts, app))

	//Validate user submitted unavailable/inappropriate settings
	validateVolcanoSettings(config, opts)

	return copyMerge(config, opts)
}
