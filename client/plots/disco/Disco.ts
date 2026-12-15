import { getCompInit, type RxComponent, type ComponentApi } from '#rx'
import { PlotBase } from '../PlotBase'
import { DiscoRenderer } from './DiscoRenderer.ts'
import { DiscoInteractions } from './interactions/DiscoInteractions.ts'
import { ViewModelMapper } from './viewmodel/ViewModelMapper.ts'
import LegendRenderer from './legend/LegendRenderer.ts'
import ChromosomesRenderer from './chromosome/ChromosomesRenderer.ts'
import LabelsRenderer from './label/LabelsRenderer.ts'
import discoDefaults from './defaults.ts'
import NonExonicSnvRenderer from './snv/NonExonicSnvRenderer.ts'
import SnvRenderer from './snv/SnvRenderer.ts'
import LohRenderer from './loh/LohRenderer.ts'
import CnvBarRenderer from './cnv/CnvBarRenderer.ts'
import type IRenderer from './IRenderer.ts'
import { RingType } from './ring/RingType.ts'
import type Settings from './Settings.ts'
import { multiInit } from '../../rx'
import { topBarInit } from '../controls.btns'
import { configUiInit } from '../controls.config'
import { CnvHeatmapRenderer } from '#plots/disco/cnv/CnvHeatmapRenderer.ts'
import type ViewModel from '#plots/disco/viewmodel/ViewModel.ts'
import { CnvRenderingType } from '#plots/disco/cnv/CnvRenderingType.ts'
import { InvalidDataUI } from '#dom'
import { dtcnv, dtloh } from '#shared/common.js'
import MutationWaterfallRenderer from './waterfall/MutationWaterfallRenderer.ts'

export default class Disco extends PlotBase implements RxComponent {
	static type = 'Disco'

	// following attributes are required by rx
	type: string
	state: any
	private features: any
	private isOpen: boolean
	private discoInteractions: DiscoInteractions

	private stateViewModelMapper?: ViewModelMapper
	private viewModel?: ViewModel
	private recreateViewModel = false
	private errorDiv: any
	private svgDiv: any

	constructor(opts: any, api: ComponentApi) {
		super(opts, api)
		this.type = Disco.type
		// PlotBase.printError() renders into this.dom.errdiv; without it, errors would fall through
		// to app.printError() with a confusing '(also missing Disco.dom.holder)' suffix appended.
		// Kept separate from this.errorDiv, which main() reuses for the InvalidDataUI message,
		// since rx empties this.dom.errdiv at the start of every update.
		this.dom.errdiv = opts.holder.append('div').attr('class', 'sja_errorbar').style('display', 'none')
		this.isOpen = false
		this.discoInteractions = new DiscoInteractions(this)
	}

	async init() {
		const state = this.app.getState()
		const settings = state.plots.find(p => p.id === this.id).settings

		this.stateViewModelMapper = new ViewModelMapper(settings, this.discoInteractions)
		this.viewModel = this.stateViewModelMapper.map(state)

		const holder = this.opts.holder
		const controlsHolder = holder.append('div').style('display', 'inline-block').style('vertical-align', 'top') // on the left
		const mainDiv = holder.append('div').style('display', 'inline-block') // on the right

		const topbar = controlsHolder.append('div')
		const config_div = controlsHolder.append('div')
		const configInputsOptions = this.getConfigInputsOptions(this.viewModel)

		this.features = await multiInit({
			topbar: topBarInit({
				app: this.app,
				id: this.id,
				// TODO change the way svg is selected
				downloadHandler: () =>
					this.discoInteractions.downloadClickListener(holder.select('svg[id="sjpp_disco_plot"]').node()),
				callback: () => this.toggleVisibility(this.isOpen),
				isOpen: () => this.isOpen,
				holder: topbar
			}),

			config: configUiInit({
				app: this.app,
				id: this.id,
				holder: config_div,
				isOpen: () => this.isOpen,
				inputs: configInputsOptions
			})
		})

		this.errorDiv = mainDiv.append('div').attr('data-testid', 'sjpp-disco-errorDiv')
		this.svgDiv = mainDiv.append('div').attr('data-testid', 'sjpp-disco-svgDiv')
	}

	private getConfigInputsOptions(viewModel: ViewModel) {
		const configInputsOptions: Array<any> = []

		if (viewModel.settings.Disco.showPrioritizeGeneLabelsByGeneSets) {
			const filterMutationsGenesCheckbox = [
				{
					boxLabel: viewModel.genesetName,
					label: `Filter mutations`,
					type: 'checkbox',
					chartType: 'Disco',
					settingsKey: 'prioritizeGeneLabelsByGeneSets',
					title: `Only show mutations for ${viewModel.genesetName} genes`
				}
			]

			configInputsOptions.push(...filterMutationsGenesCheckbox)
		}

		if (viewModel.cnvMaxValue !== 0 || viewModel.cnvMinValue !== 0) {
			const cnvConfigInputOptions = [
				{
					boxLabel: '',
					label: 'CNV rendering type',
					type: 'radio',
					chartType: 'Disco',
					settingsKey: 'cnvRenderingType',
					title: 'CNV rendering type',
					options: [
						{ label: 'Heatmap', value: CnvRenderingType.heatmap },
						{ label: 'Bar', value: CnvRenderingType.bar }
					]
				}
			]
			configInputsOptions.push(...cnvConfigInputOptions)
		}

		if (viewModel.hasMutationFractionData) {
			configInputsOptions.push({
				boxLabel: '',
				label: 'Minimum mutation fraction',
				type: 'number',
				chartType: 'Disco',
				settingsKey: 'minMutationFraction',
				title: 'Only show SNV/indel mutations with at least one DNA/RNA mutation fraction at or above this value.',
				step: 0.01,
				min: 0,
				max: 1,
				debounceInterval: 500
			})
		}

		configInputsOptions.push({
			boxLabel: '',
			label: 'Show gene names',
			type: 'checkbox',
			chartType: 'Disco',
			settingsKey: 'showGeneNames',
			title: 'Show gene name labels on the outside of the plot'
		})

		const genomeChr = this.app.opts.state.args.genome.majorchr
		const chromosomeConfigOption = {
			label: 'Chromosomes',
			title: 'Chromosomes shown in the plot',
			type: 'multiCheckbox',
			chartType: 'Disco',
			settingsKey: 'hiddenChromosomes',
			style: {
				colNum: 4
			},
			options: Object.keys(genomeChr).map(c => ({ label: c, value: c })),
			processInput: (values: string[] = []) => {
				/** Show all chromosomes as checked by default but only
				 * save to the state hidden (unchecked) chromosomes.
				 * Allows for easier debugging, reduces user error when
				 * embedding, and code clarity. */
				const reverse = Object.keys(genomeChr).filter(c => !values.includes(c))
				return reverse
			}
		}

		configInputsOptions.push(chromosomeConfigOption)

		configInputsOptions.push({
			boxLabel: '',
			label: 'Auto radius',
			type: 'checkbox',
			chartType: 'Disco',
			settingsKey: 'autoRadius',
			title: 'Automatically set the radius based on the number of data rings'
		})

		const dimensionOptions = [
			{
				label: 'Radius',
				title: 'Set the radius of the entire plot, between 200 and 1000 pixels.',
				type: 'number',
				chartType: 'Disco',
				settingsKey: 'radius',
				debounceInterval: 500,
				step: 25,
				min: 200,
				max: 1000,
				getDisplayStyle: (plot: any) => (plot.settings.Disco.autoRadius ? 'none' : 'table-row')
			},
			{
				label: 'Fusion opacity',
				title: 'Adjust opacity of fusion arcs, between 0 and 1',
				type: 'number',
				chartType: 'Disco',
				settingsKey: 'fusionOpacity',
				step: 0.01,
				min: 0,
				max: 1,
				debounceInterval: 500
			}
		]

		configInputsOptions.push(...dimensionOptions)
		if (viewModel.canShowMutationWaterfallPlot && viewModel.snvDataLength > 0) {
			configInputsOptions.push({
				boxLabel: '',
				label: 'Mutation Waterfall Plot',
				type: 'checkbox',
				chartType: 'Disco',
				settingsKey: 'mutationWaterfallPlot',
				title: 'Render log10 intermutation distance ring for SNV/indel data'
			})
		}
		return configInputsOptions
	}

	async main(): Promise<void> {
		// run this only when this.state{} is set; cannot do this step in constructor()
		const settings: Settings = this.state.settings

		this.isOpen = settings.Disco.isOpen

		if (this.recreateViewModel) {
			this.stateViewModelMapper = new ViewModelMapper(settings, this.discoInteractions)
			this.viewModel = this.stateViewModelMapper.map(this.app.getState())
		}
		this.recreateViewModel = true

		if (this.viewModel) {
			// TODO calculate viewModel.filteredSnvDataLength always
			this.svgDiv.selectAll('*').remove() // todo not to need this
			const appState = this.app.getState()
			this.viewModel.svgDiv = this.svgDiv
			this.viewModel.appState = appState

			for (const name in this.features) {
				this.features[name].update({ state: this.state, appState })
			}

			const legendRenderer = new LegendRenderer(this.viewModel.cappedCnvMaxAbsValue, settings.label.fontSize)

			const discoRenderer = new DiscoRenderer(
				this.getRingRenderers(this.viewModel.settings, this.viewModel, this.discoInteractions.geneClickListener),
				legendRenderer,
				this.app.opts.state.args.genome,
				{
					dslabel: this.app.opts.state.vocab.dslabel,
					eventImages: this.app.opts.state.args.eventImages,
					// only where the mutation track of the dataset can be of the sample of the plot
					breakendClickListener:
						this.app.opts.state.args.sampleTrack && this.app.opts.state.args.sampleName
							? this.discoInteractions.breakendClickListener
							: undefined
				}
			)

			discoRenderer.render(this.svgDiv, this.viewModel, this.onCnvSourceSelect)

			if (this.viewModel.invalidDataInfo?.entries?.length) {
				InvalidDataUI.render(this.errorDiv, this.viewModel.invalidDataInfo)
			}
		}
	}

	getState(appState: any) {
		const config = appState.plots.find(p => p.id === this.id)
		if (!config) return config
		// include args.data so updates rerender when mutation list changes
		return { ...config, mlst: appState.args.data }
	}

	getRingRenderers(
		settings: Settings,
		viewModel: ViewModel,
		geneClickListener: (gene: string, mnames: Array<string>) => void
	) {
		const chromosomesRenderer = new ChromosomesRenderer(
			settings.padAngle,
			settings.rings.chromosomeInnerRadius,
			settings.rings.chromosomeInnerRadius + settings.rings.chromosomeWidth,
			settings.label.fontSize
		)
		const labelsRenderer = new LabelsRenderer(
			settings.label.animationDuration,
			settings.label.fontSize,
			geneClickListener,
			this.app.opts.state.args.genome.name,
			[
				...(viewModel.rings.cnvArcRing?.elements || []),
				...(viewModel.rings.lohArcRing?.elements || []).map(event => ({ ...event, dt: dtloh }))
			]
		)
		const nonExonicSnvRenderer = new NonExonicSnvRenderer(geneClickListener)
		const snvRenderer = new SnvRenderer(settings.rings.snvRingWidth, geneClickListener)
		const cnvRenderer =
			settings.Disco.cnvRenderingType === CnvRenderingType.heatmap
				? new CnvHeatmapRenderer(viewModel.positivePercentile, viewModel.negativePercentile)
				: new CnvBarRenderer()
		const lohRenderer = new LohRenderer()
		const mutationWaterfallRenderer = new MutationWaterfallRenderer()

		const renderersMap: Map<RingType, IRenderer> = new Map()
		renderersMap.set(RingType.CHROMOSOME, chromosomesRenderer)
		renderersMap.set(RingType.LABEL, labelsRenderer)
		renderersMap.set(RingType.NONEXONICSNV, nonExonicSnvRenderer)
		renderersMap.set(RingType.SNV, snvRenderer)
		renderersMap.set(RingType.MUTATION_WATERFALL, mutationWaterfallRenderer)
		renderersMap.set(RingType.CNV, cnvRenderer)
		renderersMap.set(RingType.LOH, lohRenderer)

		return renderersMap
	}

	private onCnvSourceSelect = (index: number) => {
		const state = this.app.getState()
		const args = state.args
		const alt = args.alternativeDataByDt?.[dtcnv]
		if (!alt) return
		const altClone = structuredClone(args.alternativeDataByDt)
		altClone[dtcnv].forEach((d, i) => (d.inuse = i === index))
		const selected = altClone[dtcnv][index]
		selected.mlst.forEach((d: any) => (d.position = d.pos))
		const baseData = args.data.filter((d: any) => d.dt != dtcnv && d.dt != dtloh)
		const newData = baseData.concat(selected.mlst)
		this.app.dispatch({
			type: 'app_refresh',
			state: { args: { ...args, data: newData, alternativeDataByDt: altClone } }
		})
	}

	toggleVisibility(isOpen: boolean) {
		this.app.dispatch({
			type: 'plot_edit',
			id: this.opts.id,
			config: {
				settings: {
					Disco: { isOpen: !isOpen }
				}
			}
		})
	}
}

export const discoInit = getCompInit(Disco)

export const componentInit = discoInit

export async function getPlotConfig(opts: any, app: any) {
	return {
		chartType: 'Disco',
		subfolder: 'disco',
		extension: 'ts',
		settings: discoDefaults(opts.overrides, app)
	}
}
