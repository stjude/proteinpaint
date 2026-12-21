import { getCompInit, copyMerge, deepEqual } from '#rx'
import { setMatrixDom } from './matrix.dom'
import { setInteractivity } from './matrix.interactivity'
import { setRenderers } from './matrix.renderers'
import { MatrixCluster } from './matrix.cluster'
import { MatrixControls } from './matrix.controls'
import * as matrixData from './matrix.data'
import * as matrixLayout from './matrix.layout'
import * as matrixSerieses from './matrix.serieses'
import * as matrixLegend from './matrix.legend'
import * as matrixGroups from './matrix.groups'
import { setComputedConfig } from './matrix.config'
import { getTermGroups } from './matrix.xtw'
import svgLegend from '#dom/svg.legend'
import { mclass, dt2label, morigin, dtsnvindel, dtcnv } from '#shared/common.js'
import { select } from 'd3-selection'
import { sayerror } from '#dom'
import { getCombinedTermFilter } from '#filter'
import { rebaseGroupFilter } from '../../mass/groups.js'
import { PlotBase } from '#plots/PlotBase.js'

export class Matrix extends PlotBase {
	static type = 'matrix'
	configTermKeys = ['termgroups.lst', 'divideBy']

	constructor(opts) {
		super(opts)
		this.type = Matrix.type
		this.holderTitle = 'Sample Matrix'
		this.optionalFeatures = JSON.parse(sessionStorage.getItem('optionalFeatures') || `{}`)?.matrix || []
		setInteractivity(this)
		setRenderers(this)
	}

	async init(appState) {
		const opts = this.opts
		if (opts.reactsTo) this.reactsTo = opts.reactsTo
		this.setDom = setMatrixDom
		this.setDom(opts)

		this.config = appState.plots.find(p => p.id === this.id)
		this.settings = Object.assign({}, this.config.settings.matrix)
		this.computed = {} // will hold settings/configuration/data that are computed or derived from other data
		if (this.dom.header) this.dom.header.text(this.config.preBuiltPlotTitle || this.holderTitle)

		this.setControls(appState)
		this.clusterRenderer = new MatrixCluster({ holder: this.dom.cluster, app: this.app, parent: this })
		this.legendRenderer = svgLegend({
			holder: this.dom.legendG,
			rectFillFxn: d => d.color,
			iconStroke: '#aaa',
			handlers: {
				legend: {
					click: this.legendClick
				}
			},
			settings: {
				isExcludedAttr: 'isExcluded'
			},
			groupLabelAttrs: d => ({ 'data-testid': `sjpp-matrix-legend-group-${d.name}` }),
			itemLabelAttrs: d => ({ 'data-testid': `sjpp-matrix-legend-item` }),
			note: 'CLICK A ROW LABEL OR ITEM TO APPLY FILTERING'
		})
		// enable embedding of termsetting and tree menu inside self.dom.menu
		this.customTipApi = this.dom.tip.getCustomApi({
			d: this.dom.menubody,
			clear: event => {
				if (event?.target) this.dom.menutop.style('display', 'none')
				this.dom.menubody.selectAll('*').remove()
				return this.customTipApi
			},
			show: () => {
				this.dom.menubody.style('display', 'block')
			},
			hide: () => {
				//this.dom.menubody.style('display', 'none')
			}
		})

		this.setPill(appState)

		/*
		Levels of mclass overrides, from more general to more specific. Same logic for dt2label

		1. server-level:
		  - specified as serverconfig.commonOverrides
		  - applied to the mclass from #shared/common on server startup
		  - applies to all datasets and charts
		  - overrides are applied to the static common.mclass object
		
		2. dataset-level: 
		  - specified as termdb.mclass in the dataset's js file
		  - applied to the termdbConfig.mclass payload as returned from the /termdb?getTermdbConfig=1 route
		  - applies to all charts rendered for only the dataset/dslabel
		  - overrides are applied to a copy of common.mclass, not the original "static" object

		3. chart-level: 
		  - specified as termdb[chartType].mclass in the dataset's js file
		  - applied to the termdbConfig[chartType].mclass payload as returned from the /termdb?getTermdbConfig=1 route
		  - applies to only the specific chart type as rendered for the dataset/dslabel
		  - overrides are applied to a copy of common.mclass + termdb.mclass

		!!! NOTE: 
			Boolean configuration flags for mutually exclusive values may cause conflicting configurations
			in the resulting merged overrides, as outputted by rx.copyMerge()
		!!!
		*/
		const commonKeys = { mclass, dt2label, morigin }
		for (const k in commonKeys) {
			const v = commonKeys[k]
			this[k] = copyMerge({}, v, appState.termdbConfig[k] || {}, appState.termdbConfig.matrix?.[k] || {})
		}
	}

	setControls(appState) {
		//if (this.opts.controls) return
		this.controlsRenderer = new MatrixControls(
			{
				app: this.app,
				id: this.id,
				parent: this,
				holder: this.dom.controls,
				getSvg: () => this.dom.svg.node()
			},
			appState
		)
	}

	// reactsTo(action) {
	// 	// note: a parent app or 'plot' component is expected to already have
	// 	// a comprehensive reactsTo() call to filter the actions for this component,
	// 	// so only farther selective action filters should be applied here as needed
	// 	return true
	// }

	getState(appState) {
		const config = appState.plots.find(p => p.id === this.id)
		const filter0 = appState.termfilter.filter0
		// will be used to detect cohort change. this.state is not set before the first update,
		// in which case the cohort that this matrix is created with becomes the baseline, so that
		// the initial render of a matrix that is created with a filter0 is not detected as a change
		if (this.state) this.prevFilter0 = this.state.filter0
		else if (this.prevFilter0 === undefined) this.prevFilter0 = filter0

		const parentConfig = appState.plots.find(p => p.id === this.parentId)
		const termfilter = getCombinedTermFilter(appState, config.filter || parentConfig?.filter)
		return {
			isVisible: true,
			config,
			filter: termfilter.filter,
			filter0, // read-only, invisible filter currently only used for gdc dataset
			hasVerifiedToken: this.app.vocabApi.hasVerifiedToken(),
			tokenVerificationMessage: this.app.vocabApi.tokenVerificationMessage,
			vocab: appState.vocab,
			termdbConfig: appState.termdbConfig,
			clusterMethod: config.settings.hierCluster?.clusterMethod,
			distanceMethod: config.settings.hierCluster?.distanceMethod,
			clusterSamples: config.settings.hierCluster?.clusterSamples,
			clusterRows: config.settings.hierCluster?.clusterRows,
			zScoreTransformation: config.settings.hierCluster?.zScoreTransformation,
			nav: appState.nav,
			groups: rebaseGroupFilter(appState)
		}
	}

	async main() {
		try {
			this.config = await this.getMutableConfig()
			if (this.mayRequireToken()) return
			// do not assign this.termgroups until the data request is complete, to avoid stale value in a race condition;
			// this termGroups value is directly associated with the submitted data request, and the response will match
			// the tw.$id's in these term groups
			const termGroups = await getTermGroups(this.config.termgroups, this.app)

			const prevTranspose = this.settings.transpose
			// controlsRenderer.getSettings() supplies settings that are not tracked in the global app and plot state
			// use structuredClone to avoid overwriting of original settings.matrix
			Object.assign(this.settings, structuredClone(this.config.settings), this.controlsRenderer.getSettings())

			this.dom.loadingDiv.selectAll('*').remove()
			this.dom.loadingDiv.html('').style('display', '').style('position', 'relative').style('left', '45%')
			// clear a message from a previous cohort change, in case this update returns early before it may be reshown
			this.dom.cohortMsgDiv.html('').style('display', 'none')
			this.dom.svg.style('opacity', 0.1).style('pointer-events', 'none')

			// reset highlighted top/left dendrogram children to black when data request is triggered
			delete this.clickedClusterIds
			delete this.clickedLeftClusterIds

			try {
				setComputedConfig(this.config)
				const promises = []
				// get the data
				if (this.setHierClusterData) promises.push(this.setHierClusterData())
				promises.push(this.setData())
				this.dom.loadingDiv.html('Processing data ...')
				await Promise.all(promises)
				const warnings = this.data.warnings.join('\n')
				this.dom.warningDiv.style('display', warnings.length ? '' : 'none').html(warnings)
				this.applyLegendValueFilter() // need to applyLegendValueFiter before combineData to avoid error for hierCluster
				if (this.combineData) this.combineData()
				// tws in the config may be filled-in based on applicable server response data;
				// these filled-in config, such as tw.term.values|category2samplecount, will need to replace
				// the corresponding tracked state values in the app store, without causing unnecessary
				// dispatch notifications, so use app.save()
				this.app.save({ type: 'plot_edit', id: this.id, config: this.config })
			} catch (e) {
				if (e == 'no data') {
					this.showNoMatchingDataMessage()
					return
				} else if (this.app.isAbortError(e)) {
					// ignore this error, but skip this update since a subsequent action is being processed
					return
				} else {
					this.dom.svg.style('display', 'none')
					throw e
				}
			}

			this.termGroups = termGroups // onl assign this as instance value after the data request, to prevent incorrect reference in a race condition
			this.dom.loadingDiv.html('Updating ...').style('display', '')
			this.termOrder = this.getTermOrder(this.data)
			this.sampleGroups = this.getSampleGroups(this.hierClusterSamples || this.data)
			this.sampleOrder = this.getSampleOrder(this.data)
			// even though there may not be sampleOrder (matrix columns) to render,
			// should still compute empty series data, legendData, etc to not break
			// controls/interactions handlers that use those data
			// the row labels are measured in fitToRowLabels(), which requires a displayed svg
			this.dom.svg.style('display', '')
			this.setLayout()
			if (this.fitToRowLabels()) this.setLayout()
			if (this.setHierColorScale) this.setHierColorScale(this.hierClusterData.clustering)
			if (!this.sampleOrder?.length) {
				this.showNoMatchingDataMessage()
				// do not return early yet
			}
			// make sure computed dimensions are available from preceding steps, to use as control input values
			this.controlsRenderer.main() // to update button count or cross out button labels

			this.serieses = this.getSerieses(this.data)
			// TODO: may re-enable below if showing no-data message/suggestions is preferred over rendering empty matrix
			// can now return early before rendering computed data
			// if (!this.sampleOrder?.length) return

			// render the data
			this.dom.loadingDiv.html('Rendering ...')
			if (this.plotDendrogramHclust) this.plotDendrogramHclust()
			this.render()
			// the transient loading message is no longer needed once the matrix is rendered
			this.dom.loadingDiv.style('display', 'none')
			this.mayDisplayCohortMessage()
			this.dom.svg.style('display', '').style('opacity', 1).style('pointer-events', '')

			const [xGrps, yGrps] = !this.settings.matrix.transpose ? ['sampleGrps', 'termGrps'] : ['termGrps', 'sampleGrps']
			const d = this.dimensions
			this.clusterRenderer.main({
				settings: this.settings.matrix,
				xGrps: this[xGrps],
				yGrps: this[yGrps],
				dimensions: d
			})
			const s = this.settings.matrix
			const rightLabelWidth = this.layout.right.box.node().getBBox().width
			this.legendRenderer(this.legendData, {
				settings: Object.assign({}, this.settings.legend, {
					// the legend is rendered from the left edge of the cells, and its items should not
					// extend beyond what is rendered on the right of the cells
					svgw: Math.max(400, d.mainw + s.rowlabelgap + rightLabelWidth + s.margin.right),
					svgh: d.mainh + d.yOffset,
					dimensions: d,
					padleft: this.settings.legend.padleft //+ d.xOffset
				})
			})
			await this.adjustSvgDimensions(prevTranspose)
			this.controlsRenderer.main()
			// sayerror() appends, and main() reruns on every zoom/layout/control change, so clear
			// first or the same skipped-terms messages stack up one copy per render
			this.dom.errorDiv.selectAll('*').remove()
			if (this.data.removedHierClusterTerms) {
				for (const r of this.data.removedHierClusterTerms) {
					sayerror(this.dom.errorDiv, r.text + ': ' + r.lst.join(', '))
				}
			}
		} catch (e) {
			// a new token message error may have been triggered by the data request here,
			// even if the initial state did not have a token message at the start of a dispatch
			const message = this.app.vocabApi.tokenVerificationMessage
			this.mayRequireToken(message)
			if (!message) {
				this.app.tip.hide()
				this.dom.loadingDiv.style('display', 'none')
				throw e
			}
		}

		this.resetInteractions()
	}

	showNoMatchingDataMessage() {
		this.forcedSampleCount = 0
		this.dom.svg.style('opacity', 0.001).style('display', 'none')
		// an error on initial load/data request will cause computed data/settings to be empty,
		// which would cause input values to be empty for controls and likely thrown errors
		if (this.termOrder && this.dimensions) this.controlsRenderer.main({ sampleCount: 0 })
		this.dom.loadingDiv.html('')
		const div = this.dom.loadingDiv
			.append('div')
			.style('display', 'inline-block')
			.style('text-align', 'center')
			.style('position', 'relative')
			.style('left', '-150px')
		div.append('div').style('margin', '5px 10px').html('No matching cohort sample data for the current gene list.')

		if (this.settings.matrix.showHints?.includes('genesetEdit')) {
			const div1 = div.append('div').style('margin', '5px 10px')
			div1.append('span').html('You may change the selected cohort,')

			if (this.config.legendGrpFilter?.lst.length || this.config.legendValueFilter?.lst.length) {
				const cnvBtn = this.controlsRenderer.btns.filter(d => d.label == 'CNV')?.node()
				if (cnvBtn) {
					div1.append('br')
					div1.append('span').html('show hidden ')
					div1
						.append('span')
						.html('CNV')
						.style('cursor', 'pointer')
						.style('text-decoration', 'underline')
						.on('click', () => {
							cnvBtn.click()
						})
				}

				const mutationBtn = this.controlsRenderer.btns.filter(d => d.label == 'Mutation')?.node()

				if (cnvBtn && mutationBtn) div1.append('span').html(' or ')
				if (mutationBtn) {
					div1
						.append('span')
						.style('cursor', 'pointer')
						.style('text-decoration', 'underline')
						.html('Mutation')
						.on('click', () => {
							mutationBtn.click()
						})
				}

				if (cnvBtn || mutationBtn) div1.append('span').html(' data,')
			}

			div1.append('br')
			div1.append('span').html('or edit the gene list from the ')
			div1
				.append('span')
				.style('cursor', 'pointer')
				.style('text-decoration', 'underline')
				.html('Gene Set Edit Group menu.')
				.on('click', () => {
					const GenesBtn = this.controlsRenderer.btns
						.filter(d => d.label == 'Genes')
						?.node()
						.click()
					const i = setInterval(() => {
						const editBtn = this.app.tip.d
							.selectAll('button')
							.filter(function () {
								return this.innerHTML == 'Edit Group'
							})
							.node()
						if (editBtn) {
							editBtn.click()
							clearInterval(i)
						}
					}, 100)
				})
		}
		this.dom.svg.style('display', 'none')
	}

	mayDisplayCohortMessage() {
		const msg = deepEqual(this.state.filter0, this.prevFilter0) ? '' : 'The gene list is persisted across cohorts.'
		if (msg) {
			this.dom.cohortMsgDiv.html('')
			const div = this.dom.cohortMsgDiv.append('div').style('display', 'inline-block')
			div.append('div').html(msg)

			if (this.settings.matrix.showHints?.includes('genesetEdit')) {
				const div1 = div.append('div')
				div1.append('span').html(' You may edit the gene list from the ')
				div1
					.append('span')
					.style('cursor', 'pointer')
					.style('text-decoration', 'underline')
					.html('Gene Set Edit Group menu.')
					.on('click', () => {
						const GenesBtn = this.controlsRenderer.btns
							.filter(d => d.label == 'Genes')
							?.node()
							.click()
						const i = setInterval(() => {
							const editBtn = this.app.tip.d
								.selectAll('button')
								.filter(function () {
									return this.innerHTML == 'Edit Group'
								})
								.node()
							if (editBtn) {
								editBtn.click()
								clearInterval(i)
							}
						}, 100)
					})
			}
		}
		this.dom.cohortMsgDiv.style('display', msg ? '' : 'none')
	}

	sampleKey(s) {
		return s.row.sample
	}

	sampleLabel(s) {
		return s.label || s.row._ref_.label || ''
	}

	sampleGrpKey(s) {
		return s.grp.name
	}

	sampleGrpLabel(s) {
		return s.grp.label || s.grp.name || ''
	}

	termKey(t) {
		return t.tw.$id
	}

	termLabel(t) {
		return t.label
	}

	termGrpKey(t) {
		return t.grp.name
	}

	termGrpLabel(t) {
		return t.grp.label || t.grp.name || [{ text: '⋮', dx: 3, cls: 'sjpp-exclude-svg-download' }]
	}
	destroy() {
		select(window).on(`resize.sjpp-${self.id}`, null)
	}
}

// assign class prototype methods and props that are exported from other matrix.* code files
for (const m of [matrixData, matrixGroups, matrixLayout, matrixSerieses, matrixLegend]) {
	for (const methodName in m) {
		Matrix.prototype[methodName] = m[methodName]
	}
}

export const matrixInit = getCompInit(Matrix)
// this alias will allow abstracted dynamic imports
export const componentInit = matrixInit

export function makeChartBtnMenu(holder, chartsInstance) {
	/*
	holder: the holder in the tooltip
	chartsInstance: MassCharts instance
		termdbConfig is accessible at chartsInstance.state.termdbConfig{}
		mass option is accessible at chartsInstance.app.opts{}
	*/
	chartsInstance.dom.tip.clear()
	const menuDiv = holder.append('div')
	if (chartsInstance.state.termdbConfig.matrixplots) {
		// a guided tour points at the buttons of the pre-built plots, which have different names in each dataset
		menuDiv.attr('data-testid', 'sjpp-matrix-prebuilt-plots')
		for (const plot of chartsInstance.state.termdbConfig.matrixplots) {
			/* plot: 
			{
				name=str
			}
			*/
			menuDiv
				.append('button')
				.style('margin', '10px')
				.style('padding', '10px 15px')
				.style('border-radius', '20px')
				.style('border-color', '#ededed')
				.style('display', 'inline-block')
				.text(plot.name)
				.on('click', async () => {
					chartsInstance.dom.tip.hide()
					const config = await chartsInstance.app.vocabApi.getMatrixByName(plot.name)
					if (!config || config.error) {
						chartsInstance.app.printError(config?.error || 'cannot load the plot')
						return
					}
					//add pre-built plot name to config to be shown in the sandbox header
					config.preBuiltPlotTitle = plot.name
					chartsInstance.app.dispatch({
						type: 'plot_create',
						config
					})
				})
		}
	}

	const chart = {
		clickTo: chartsInstance.showTree_selectlst,
		chartType: 'matrix',
		usecase: { target: 'matrix', detail: 'termgroups' },
		processSelection: lst => {
			return [
				{
					name: '',
					lst: lst.map(term => {
						return { term }
					})
				}
			]
		}
	}
	chartsInstance.showTree_selectlst(chart)
}
