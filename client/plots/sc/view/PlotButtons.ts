import type { Div, Elem } from '../../../types/d3'
import type { SCInteractions } from '../interactions/SCInteractions'
import { Menu } from '#dom'
import { digestMessage } from '#termsetting'
import { TermTypeGroups } from '#shared/terms.js'
import { SINGLECELL_CELLTYPE, SINGLECELL_GENE_EXPRESSION, SINGLECELL_LR_PLOT_NAME } from '#types'
import type { SCSample } from '../SCTypes'
import type { Settings } from '../settings/Settings'
import { getAnalysisChartType } from '../../volcano/handlers'
import { makeLRPathwayTW } from '../../scatter/view/lrPathwayControls.ts'

/** Rendering for the plot buttons that appear below the item
 * table. Plot buttons are rendered based on the available plots
 * for the selected sample, and the config defined in
 * termdbConfig.queries.singleCell.data.plots. Each plot config
 * in termdbConfig should define a name that matches the plot
 * names returned from the server, and can optionally define
 * colorColumns which will be used to apply color to the plot
 * if those columns are present in the data.
 *
 * Notes:
 *  - The hierarchical clustering limits to the first 100 genes.
 * */
export class PlotButtons {
	plotBtnsDom: {
		holder: Div
		promptDiv: Div
		selectPrompt: Elem
		btnsDiv: Div
		tip: Menu
	}
	data?: any
	item?: SCSample
	interactions: SCInteractions
	scTermdbConfig: any
	settings!: Settings
	/** Single cell cell type terms defined in the ds file and saved in the termdbConfig */
	scctTerms?: any[]
	/** Single cell numeric value terms defined in the ds file and saved in the termdbConfig */
	scnvTerms?: any[]
	availablePlots!: Set<string>

	/** scctTerms and the scTermdbConfig are created on server init and will not change. */
	constructor(interactions: SCInteractions, holder: Div, termdbConfig) {
		holder.style('padding', '10px')
		const promptDiv = holder.append('div').style('padding', '10px 0').text('Select data from')
		this.plotBtnsDom = {
			holder,
			promptDiv,
			selectPrompt: promptDiv.append('span'),
			btnsDiv: holder.append('div'),
			tip: new Menu({ padding: '' })
		}
		this.interactions = interactions
		this.scctTerms = termdbConfig?.termType2terms?.[TermTypeGroups.SINGLECELL_CELLTYPE]
		this.scnvTerms = termdbConfig?.termType2terms?.[TermTypeGroups.SINGLECELL_NUMERIC_VALUE]
		this.scTermdbConfig = termdbConfig.queries.singleCell
	}

	update(settings: Settings, data) {
		/** If the user has not selected a item yet but clicks
		 * the select item/plots btn above the table, the prompt appears
		 * unnecessarily */
		const item = settings.sc.item
		this.plotBtnsDom.holder.style('display', !item ? 'none' : 'block')
		if (!item) return
		if (data != null && data.plots) this.data = data
		//Show buttons for plots with found data files (see note above).
		this.availablePlots = new Set(this.data?.plots?.map((p: any) => p.name))
		this.settings = settings
		this.item = item
		const name = item.sID
		this.plotBtnsDom.selectPrompt.text(` ${name}:`)
		this.renderChartBtns()
	}

	renderChartBtns() {
		this.plotBtnsDom.btnsDiv.selectAll('*').remove()
		/** TODO: May eventually get rid of this an used support chart types already
		 * defined in the termdbConfig when more data available. In the interim,
		 * the summary plot in particular maybe hidden if no cell type
		 * annotations are available. */
		const disabledPlots = this.scTermdbConfig?.scApp?.disabledPlots || []
		const btns = this.getChartBtnOpts()
			.filter(b => !disabledPlots.includes(b.chartType))
			.filter(b => b.isVisible())

		this.plotBtnsDom.btnsDiv
			.selectAll('button')
			.data(btns)
			.enter()
			.append('button')
			.attr('type', 'button')
			.attr('data-testid', b => `sjpp-sc-plot-btn-${b.label.toLowerCase().replace(/\s/g, '-')}`)
			.style('padding', '10px 15px')
			.style('border-radius', '20px')
			.style('border-color', 'transparent')
			.style('background-color', '#CFE2F3')
			.style('margin', '0 10px')
			.style('cursor', 'pointer')
			.text(b => b.label)
			.on('click', async (e, plot) => {
				if (plot.open) {
					this.plotBtnsDom.tip.clear().showunder(e.target)
					plot.open(plot, this)
				} else {
					if (!plot.getPlotConfig)
						throw new Error(`No getPlotConfig function defined for this plot button = ${plot.label}`)
					const config = await plot.getPlotConfig()
					await this.interactions.createSubplot(config)
				}
			})
	}

	getChartBtnOpts() {
		const btns: {
			label: string
			chartType: string
			isVisible: () => boolean
			open?: (plot: any, self: PlotButtons) => void
			getPlotConfig?: (f?: any) => any
		}[] = []

		for (const plot of this.scTermdbConfig?.data?.plots || []) {
			if (!this.availablePlots.has(plot.name)) continue
			btns.push({
				label: plot.name,
				chartType: 'sampleScatter',
				isVisible: () => true,
				getPlotConfig: async () => {
					return await this.getSingleCellConfig(plot.name)
				}
			})
		}
		btns.push(
			{
				label: 'Summary',
				chartType: 'dictionary',
				/** Note: if only spatial image available, this plot should not show. */
				isVisible: () => this.availablePlots.has('dictionary'),
				getPlotConfig: () => {
					const sample = { ...this.item!, plots: Array.from(this.availablePlots) }
					const isMeta = sample?.isMetaResult || false
					return {
						chartType: 'dictionary',
						sample,
						spawnConfig: {
							parentId: this.interactions.id,
							headerText: this.makeHeaderText(sample, isMeta),
							hidePlotFilter: !isMeta,
							sample
						},
						tree: {
							usecase: {
								target: 'dictionary',
								specialCase: {
									type: 'singleCell',
									config: { sample }
								}
							}
						}
					}
				}
			},
			{
				label: 'Gene expression',
				chartType: 'GeneExpInput',
				isVisible: () =>
					this.scTermdbConfig?.geneExpression &&
					this.availablePlots.has(this.scTermdbConfig.geneExpression?.label || 'Gene expression'),
				getPlotConfig: () => {
					const sample = this.item!
					const isMeta = sample?.isMetaResult || false
					const headerText = this.makeHeaderText(sample, isMeta)

					return {
						chartType: 'GeneExpInput',
						termType: SINGLECELL_GENE_EXPRESSION,
						headerText,
						termProperties: { sample },
						parentId: this.interactions.id,
						sample,
						spawnConfig: {
							parentId: this.interactions.id,
							headerText,
							hidePlotFilter: !isMeta,
							/** Must pass this to summary config in the event a continuous
							 * overlay is applied, launching the scatter plot. Without it,
							 * the single cell model is not used. */
							singleCellPlot: {
								name: [...this.availablePlots][0],
								sample
							}
						}
					}
				}
			},
			{
				label: 'Differential expression',
				chartType: 'DA',
				isVisible: () => this.scTermdbConfig?.DEgenes,
				open: this.termDropdownMenu,
				getPlotConfig: value => {
					const isMeta = this.item?.isMetaResult || false
					return {
						chartType: getAnalysisChartType(SINGLECELL_CELLTYPE),
						termType: SINGLECELL_CELLTYPE,
						categoryName: `${value}`,
						headerText: `${isMeta ? '' : 'Sample: '}${this.item!.sID}, ${this.scTermdbConfig.DEgenes.termId} ${value}`,
						termId: this.scTermdbConfig.DEgenes.termId,
						sample: this.item!,
						plotName: 'Differential expression'
					}
				}
			},
			{
				label: this.scTermdbConfig?.images?.label || 'Image',
				chartType: 'imagePlot',
				isVisible: () =>
					this.scTermdbConfig?.images && this.availablePlots.has(this.scTermdbConfig.images.label || 'Image'),
				getPlotConfig: () => {
					const isMeta = this.item?.isMetaResult || false
					return {
						chartType: 'imagePlot',
						sample: this.item!,
						imgDir: this.scTermdbConfig?.images,
						headerText: this.makeHeaderText(this.item!, isMeta),
						settings: { imagePlot: { width: '', height: 400 } }
					}
				}
			},
			{
				// chord of the ligand-receptor cell-cell communication of the sample (queries.singleCell.LR); the
				// server lists the plot for a sample that has a result
				label: 'Cell-cell communication',
				chartType: 'lrChord',
				isVisible: () =>
					!!(this.scTermdbConfig?.LR || this.scTermdbConfig?.spatialLR) &&
					this.availablePlots.has(SINGLECELL_LR_PLOT_NAME),
				getPlotConfig: () => {
					const sample = this.item!
					return {
						chartType: 'lrChord',
						sample,
						// a meta result has a summary over the samples, and is not headed as a sample
						headerText: this.makeHeaderText(sample, sample?.isMetaResult || false),
						plotName: 'Cell-cell communication'
					}
				}
			},
			{
				// spatial tissue viewer for samples with a spatial image (the model's
				// wsiBySample probe sets data.hasSpatial); spawns the w2 wsi plot in
				// fixed-sample mode, which has its own burger menu for the overlays
				label: 'Spatial',
				chartType: 'wsi',
				isVisible: () => !!this.data?.hasSpatial,
				getPlotConfig: () => {
					const sample = this.item!
					return {
						chartType: 'wsi',
						name: `Sample: ${sample.sID} Spatial`,
						sample,
						plotName: 'Spatial'
					}
				}
			}
		)
		return btns
	}

	makeHeaderText(sample: any, isMeta: boolean, plot?: string) {
		/** Case and project are GDC specific */
		const caseText = sample.case ? ` Case: ${sample.case}` : ''
		const projectText = sample?.['project id'] ? ` Project: ${sample['project id']}` : ''
		return `${isMeta ? '' : 'Sample: '}${sample.sID}${caseText}${projectText}${plot ? ` (${plot})` : ''}`
	}

	//********** Btn Menus **********/
	async termDropdownMenu(plot: any, self: PlotButtons) {
		/** An array of plots is required for the server request.
		 * The data for all scRNA plots is the same. Pick the first one */
		const _plot = Array.from(self.availablePlots)[0]
		const options: string[] | undefined = await self.interactions.getDropDownOptions([_plot])
		if (!options?.length) throw new Error('No options found for this plot. Cannot open dropdown menu.')

		self.plotBtnsDom.tip.clear()
		const wrapper = self.plotBtnsDom.tip.d.append('div').style('padding', '10px')
		wrapper
			.append('div')
			.style('display', 'block')
			.style('width', '300px')
			.text(`View differentially expressed genes of a ${self.scTermdbConfig.DEgenes.termId} versus rest of the cells:`)

		const select = wrapper
			.append('select')
			.style('margin', '10px 0')
			.style('width', 'auto')
			.style('padding', '5px')
			.on('change', async function () {
				self.plotBtnsDom.tip.hide()
				const value = select.node()!.value
				if (value.indexOf('Select') == 0) return //ignore prompt option
				const config = plot.getPlotConfig(value)
				await self.interactions.createSubplot(config)
			})

		const regex = new RegExp(self.scTermdbConfig.DEgenes.termId, 'gi')
		options.unshift(`Select a ${self.scTermdbConfig.DEgenes.termId}...`)
		for (const cluster of options) {
			select.append('option').attr('value', cluster.replace(regex, '').trim()).text(cluster)
		}
	}

	//********** Plot Config Helpers **********/
	async getSingleCellConfig(plotName: string): Promise<object> {
		if (!this.item) throw new Error('No item selected')
		const plot = this.scTermdbConfig.data.plots.find(p => p.name == plotName)
		if (!plot) throw new Error(`No plot by name ${plotName} in data.plots.`)
		const sample = this.item
		const isMeta = sample?.isMetaResult || false
		const config: any = {
			chartType: 'sampleScatter',
			name: this.makeHeaderText(sample, isMeta, plotName),
			sample,
			singleCellPlot: {
				name: plotName,
				sample
			}
		}
		if (plot.colorColumns?.[0]) {
			// apply optional color term. hardcodes to 1st of the array
			const key = plot.colorColumns[0]?.type == 'numeric' ? 'scnv' : 'scct'
			config.colorTW = await this.makeScTW(key, sample, plot)
		}
		/* a meta result with pathway terms from the ligand-receptor results (term.lrPathway) opens colored by the
		default pathway of the dataset, as what the cell groups send or receive. The pathway controls of the
		scatter plot change the pathway and the role, and switch back to the cell types */
		const pathwayTerm =
			isMeta &&
			this.scnvTerms?.find(
				t =>
					t.plot == plot.name &&
					t.lrPathway?.role == 'both' &&
					t.lrPathway.pathway == this.scTermdbConfig?.LR?.defaultPathway
			)
		if (pathwayTerm) config.colorTW = await makeLRPathwayTW(pathwayTerm, sample, plot.name)
		return config
	}

	// Quick fix. Eventually use the handler to get the proper term from the termdbConfig
	async makeScTW(key, item: { sID: string; eID: string }, plot: any) {
		if (!key) throw new Error('Key is required for makeScTW')
		const colorColName = plot.colorColumns[0].name
		const savedTerm = this[`${key}Terms`]?.find(t => t.name == colorColName && t.plot == plot.name)
		if (!savedTerm) {
			const ttg = key === 'scct' ? TermTypeGroups.SINGLECELL_CELLTYPE : TermTypeGroups.SINGLECELL_NUMERIC_VALUE
			throw new Error(`No term found for colorColumn=${colorColName} in .termType2terms.${ttg} for plot ${plot.name}`)
		}
		const term = Object.assign(structuredClone(savedTerm), {
			sample: item
		})
		const id = await digestMessage(`${plot.name}-${item.sID}-${item.eID}`)
		return Object.assign({ $id: id }, { term })
	}
}
