import { getCompInit } from '#rx'
import { Menu, getAncestorWithComputedStyle } from '#dom'
import { getNormalRoot } from '#filter/filter'
import { NumericModes } from '#shared/terms.js'
import { TermTypes } from '#types'
import { importPlot } from '#plots/importPlot.js'
import { capitalizeFirstLetter } from '#dom'
import { getSelectableGETermTypes } from '#plots/GeneExpInput.ts'

class MassCharts {
	static type = 'charts'

	type: string
	stickyAncestor: HTMLElement
	makeButtons!: (state: any) => void
	dom!: any
	opts!: any
	state!: any

	constructor(opts: any = {}) {
		this.type = MassCharts.type
		// stickyAncestor will attached to button data, to be used by menu.stickyPosition()
		// when showing the menu tip near a clicked chart button
		this.stickyAncestor = getAncestorWithComputedStyle(opts.holder.node(), 'position', new Set(['sticky', 'fixed']))
		setRenderers(this)
	}

	async init(appState) {
		this.dom = {
			holder: this.opts.holder,
			tip: new Menu({ padding: '0px', testid: 'sjpp-mass-nav-chartBtnMenu' }),
			tooltip: new Menu({ padding: '4px' })
		}

		this.makeButtons(appState)
	}

	// TODO later add reactsTo() to react to filter change

	getState(appState) {
		const state: { [index: string]: any } = {
			vocab: appState.vocab, // TODO delete it as vocabApi should be used instead
			activeCohort: appState.activeCohort,
			termfilter: appState.termfilter,
			currentCohortChartTypes: getCurrentCohortChartTypes(appState),
			termdbConfig: appState.termdbConfig
		}
		if (appState?.termfilter?.filter) {
			state.filter = getNormalRoot(appState.termfilter.filter)
		}
		return state
	}

	main() {
		this.dom.btns.style('display', d => {
			if (this.state.currentCohortChartTypes.includes(d.chartType)) {
				if (d.isVisible) return d.isVisible()
				else return ''
			} else return 'none'
		})
	}

	getBtnLabel_report(state) {
		return state.termdbConfig.plotConfigByCohort?.default?.report?.name || 'Report'
	}
	getBtnLabel_summarizeMutationTerm(state, phrase) {
		if (!state.termdbConfig.queries) return 'Not supported!' // the function always runs for all ds, thus must detect and guard against it; in such case the btn should not be shown
		const t: string[] = []
		if (state.termdbConfig.queries.snvindel) t.push('Mutation')
		if (state.termdbConfig.queries.cnv) t.push('CNV')
		if (state.termdbConfig.queries.svfusion) t.push('Fusion')
		// todo customize Diagnosis
		return `${t.length > 2 ? 'Alterations' : t.join('/')} vs ${phrase}`
	}
	getBtnLabel_geneExpression(state) {
		const l: string[] = []
		if (state.termdbConfig?.queries?.geneExpression) l.push('Gene Expression')
		if (state.termdbConfig?.termType2terms?.Pseudobulk) l.push('Pseudobulk Gene Expression')
		if (l.length > 1 || !l.length) return 'Gene Expression'
		return l[0]
	}
}

export const chartsInit = getCompInit(MassCharts)

export function getActiveCohortStr(appState) {
	if (appState?.termdbConfig?.selectCohort?.values) {
		// dataset allows subcohort selection
		if (!Number.isInteger(appState.activeCohort)) throw 'appState.activeCohort is not integer array index'
		const activeCohortObject = appState.termdbConfig.selectCohort.values[appState.activeCohort]
		if (!activeCohortObject) throw 'appState.activeCohort array index out of bound'
		// get a valid cohort obj
		return [...activeCohortObject.keys].sort().join(',')
	}
	// if not, is undefined
	return ''
}

export function getCurrentCohortChartTypes(appState) {
	const activeCohortStr = getActiveCohortStr(appState)
	const chartTypesByCohort = structuredClone(appState.termdbConfig?.supportedChartTypes || {})
	// {}, key is cohortstr, value is list of supported chart types under this cohort
	return chartTypesByCohort[activeCohortStr] || ['summary']
}

export function getBtnLabel_dict(state) {
	// has "queries" meaning presence of non-dictionary data types, use "Variables" to broaden scope and not limited to just "Dictionary"
	return state.termdbConfig.queries ? 'Data Variables' : 'Data Dictionary'
}
export function getBtnLabel_regression(state) {
	/* define button label based on conditions:
	if ds allows multiple regression methods, use generic name, click btn will display menu of options
	if ds allows just one method, directly show method name on button, click btn will show sandbox
	*/
	const lst = getCurrentCohortChartTypes(state)
	if (!lst.includes('regression')) return '' // plot not supported. label doesn't matter as button will be hidden
	const ms: string[] = []
	if (lst.includes('linear')) ms.push('linear')
	if (lst.includes('logistic')) ms.push('logistic')
	if (lst.includes('cox')) ms.push('cox')
	if (ms.length > 1) return 'Regression Analysis' // more than 1 methods. return general name
	// only 1 method
	return `${capitalizeFirstLetter(ms[0] || 'logistic')} Regression`
}
export function getBtnLabel_sampleScatter(state) {
	// define button label
	const lst = getCurrentCohortChartTypes(state)
	if (state.termdbConfig.scatterplots?.length == 1 && !lst.includes('dynamicScatter')) {
		// has 1 premade plot and no dynamic scatter. just show premade plot name as button name
		return state.termdbConfig.scatterplots[0].name
	}
	// either has >1 premade plots or dynamic scatter. show generic name
	return 'Sample Scatter'
}

/** the data-testid of the chart button that has this label, so that a guided tour and a test find a button by its label */
export function getChartBtnTestId(label: string) {
	return `sjpp-chart-btn-${label.toLowerCase().replace(/\s/g, '-')}`
}

function getChartTypeList(self, state) {
	/* returns a list all possible chart types supported in mass
	each char type will generate a button under the nav bar
	a dataset can support a subset of these charts

	allow some chart button objects to be dynamically generated based on state

	design goal is that chart specific logic should not leak into mass UI

	design idea is that a button click will trigger a callback to do one of following things
	in which chart-type specific logic is not included

	1. show dictionary tree
		by calling showTree_select1term() or showTree_selectlst()
	2. prep chart
		by calling prepPlot()
	3. display chart-specific menu by importing plot code using importPlot()
		and call the imported function loadChartSpecificMenu()

	.label:
		text to show in the button

	.chartType:
		values are controlled
		must include for deciding if to display a chart button for a dataset
		e.g. cumulative incidence plot will require "condition" term to be present in a dataset
		see main()

	.clickTo:
		callback to handle the button click event, may use any of the following renderer methods:
		- self.tree_select1term()
			will show a term tree to select a term	
		- self.prepPlot()
			dispatch "plot_prep" action to produce a 'initiating' UI of this plot,
			for user to fill in additional details to launch the plot
			example: regression, table, scatterplot which requires user to select two terms
		- self.plotCreate()
			when using prepPlot this error was raised: No plot with id='${this.id}' found. Did you set this.id before this.api = getComponentApi(this). TODO consolidate

	.usecase:{}
		required for clickTo=tree_select1term
		provide to termdb app

	.config:{}
		required for clickTo=prepPlot
		describe private details for creating a chart of a particular type
		to be attached to action and used by store

	.updateActionBySelectedTerms:
		optional callback. used for geneExpression and metabolicIntensity "intermediary" chart types 
		which do not correspond to actual chart, but will route to an actual chart (summary/scatter/hierclust) 
		based on number of selected terms. this callback will update the action based on selected terms 
		to do the routing

	.isVisible: 
		optional callback that determines if the chart button should be visible.
		Should return a boolean value. If not provided, visibility will be determined 
		by the default logic based on currentCohortChartTypes. Only use this if a chart type 
		should be enabled and must be in currentCohortChartTypes but it's not
		appropriate to show the chart button (i.e. GeneExpInput works in the SC app but 
		should not always be shown).

	TODO order of buttons is hardcoded, may allow to customize order
	*/

	const buttons: any = [
		////////////////////// PROFILE PLOTS START //////////////////////
		{
			label: 'Polar',
			chartType: 'profilePolar2',
			clickTo: self.prepPlot,
			config: { chartType: 'profilePolar2' }
		},
		{
			label: 'Barchart',
			clickTo: self.prepPlot,
			chartType: 'profileBarchart2',
			config: { chartType: 'profileBarchart2' }
		},
		{
			label: 'Facility Radar',
			chartType: 'profileRadarFacility2',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Radar',
			chartType: 'profileRadar2',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Templates',
			chartType: 'profileForms',
			clickTo: self.showTree_select1term,
			usecase: { target: 'profileForms', detail: 'tw' },
			config: { chartType: 'profileForms' },
			// Shown instead of the term tree when the active cohort has no plotConfigByCohort
			// entry for this chart type (e.g. Abbreviated PrOFILE has no template config).
			plotConfigByCohort_unavailableMessage: 'No templates are currently available for this cohort.'
		},
		{
			// Menu only — renders the data-driven Template Mapping view (Module → Domain → templates)
			// from termdbConfig.plotConfigByCohort[cohort].template3. See plots/profile/form3.ts.
			label: 'Templates 3',
			chartType: 'profileForms3',
			clickTo: self.loadChartSpecificMenu
		},
		////////////////////// PROFILE PLOTS END //////////////////////
		//       rest are general plots applicable to all ds
		{
			label: getBtnLabel_dict(state),
			clickTo: self.prepPlot,
			chartType: 'dictionary',
			config: {
				chartType: 'dictionary'
			}
		},
		{
			// currently only used by gdc, so hardcoding correlation input label
			// may allow for other labels if used by other datasets
			label: 'Correlation Input',
			clickTo: self.prepPlot,
			chartType: 'summaryInput',
			config: {
				chartType: 'summaryInput'
			}
		},
		{
			label: self.getBtnLabel_report(state),
			chartType: 'report',
			clickTo: self.plotCreate,
			config: { chartType: 'report' }
		},
		{
			label: 'Sample View',
			chartType: 'sampleView',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Whole Slide Images',
			clickTo: self.prepPlot,
			chartType: 'wsi',
			config: {
				chartType: 'wsi'
			}
		},
		{
			label: getBtnLabel_sampleScatter(state),
			chartType: 'sampleScatter',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Run Chart',
			chartType: 'runChart2',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Frequency Chart',
			chartType: 'runChart2',
			clickTo: self.showTree_select1term,
			usecase: { target: 'runChart2', detail: 'xtw' }
		},

		{
			label: 'Cumulative Incidence',
			chartType: 'cuminc',
			clickTo: self.showTree_select1term,
			usecase: { target: 'cuminc', detail: 'term' }
		},
		{
			label: 'Survival',
			chartType: 'survival',
			clickTo: self.showTree_select1term,
			usecase: { target: 'survival', detail: 'term' }
		},

		{
			label: getBtnLabel_regression(state),
			chartType: 'regression',
			clickTo: self.loadChartSpecificMenu
		},

		{
			label: 'Sample Matrix',
			chartType: 'matrix',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Genome Browser',
			chartType: 'genomeBrowser',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Data Download',
			clickTo: self.prepPlot,
			chartType: 'dataDownload',
			config: {
				chartType: 'dataDownload',
				terms: []
			}
		},
		{
			label: 'Facet Table',
			clickTo: self.loadChartSpecificMenu,
			chartType: 'facet',
			config: {
				chartType: 'facet'
			}
		},
		{
			label: 'Sunburst',
			clickTo: self.prepPlot,
			chartType: 'sunburst',
			config: {
				chartType: 'sunburst'
			}
		},
		{
			label: 'Swimmer Plot',
			clickTo: self.prepPlot,
			chartType: 'swimmer',
			config: {
				chartType: 'swimmer'
			}
		},
		{
			label: 'Drug Sensitivity',
			clickTo: self.loadChartSpecificMenu,
			chartType: 'chemicalSensitivity'
		},
		{
			label: 'Brain Imaging',
			// launches a sandbox with the sample table; the plot itself handles sample/template selection
			clickTo: self.prepPlot,
			chartType: 'brainImaging',
			config: {
				chartType: 'brainImaging'
			}
		},
		{
			label: 'Single Cell',
			clickTo: self.prepPlot,
			chartType: 'sc',
			config: {
				chartType: 'sc'
			}
		},
		{
			label: self.getBtnLabel_geneExpression(state),
			chartType: 'GeneExpInput',
			clickTo: self.prepPlot,
			config: { chartType: 'GeneExpInput' },
			isVisible: () => {
				/** Ds may only contain scge data, allowing the GeneExpInput form
				 * to be visible within the SC app but not appropriate to show here.
				 * Limit its visibility to appropriate contexts. */
				const isAvailable = getSelectableGETermTypes(state.termdbConfig)
				return isAvailable.length > 0 ? '' : 'none'
			}
		},
		{
			label: 'Metabolite Intensity',
			chartType: 'metaboliteIntensity',
			clickTo: self.showTree_selectlst,
			usecase: { target: 'metaboliteIntensity', detail: 'term' },
			updateActionBySelectedTerms: (action, termlst) => {
				const twlst = termlst.map(term => ({
					term: structuredClone(term),
					q: { mode: NumericModes.continuous }
				}))
				if (twlst.length == 1) {
					// violin
					action.config.chartType = 'summary'
					action.config.term = twlst[0]
					return
				}
				if (twlst.length == 2) {
					// scatter
					action.config.chartType = 'summary'
					action.config.term = twlst[0]
					action.config.term2 = twlst[1]
					return
				}
				// 3 or more terms, launch clustering
				action.config.chartType = 'hierCluster'
				action.config.dataType = TermTypes.METABOLITE_INTENSITY
				action.config.termgroups = [{ name: 'Metabolite Intensity Cluster', lst: twlst, type: 'hierCluster' }]
			}
		},
		{
			label: 'Protein View',
			chartType: 'proteinView',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Sample Selection',
			chartType: 'proteomeAbundance',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Bubble Chart',
			chartType: 'animatedBubbleChart',
			clickTo: self.plotCreate,
			config: { chartType: 'animatedBubbleChart' }
		},
		{
			label: 'Site Map',
			chartType: 'geomap',
			clickTo: self.plotCreate,
			config: { chartType: 'geomap' }
		},
		{
			label: 'Bubble Heatmap',
			chartType: 'bubbleHeatmap',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Cell-type Bubble Heatmap',
			chartType: 'cellTypeBubbleHeatmap',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Brain Regional Proteome',
			chartType: 'brainRegions',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Studies',
			chartType: 'studyCatalog',
			clickTo: self.plotCreate,
			config: { chartType: 'studyCatalog' }
		},
		{
			label: state.termdbConfig.queries?.geneRanking?.appName || 'Gene Ranking',
			chartType: 'geneRanking',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: state.termdbConfig.numericDictTermCluster?.appName || 'Numeric Dictionary Term cluster',
			chartType: 'numericDictTermCluster',
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Correlation Volcano',
			chartType: 'correlationVolcano',
			usecase: { target: 'correlationVolcano', detail: 'numeric' },
			clickTo: self.showTree_select1term
		},
		{
			label: 'GRIN2',
			chartType: 'grin2',
			config: { chartType: 'grin2' },
			clickTo: self.prepPlot
		},
		{
			label: 'Methylation-Expression Links',
			chartType: 'methylationLinks',
			clickTo: self.plotCreate,
			config: { chartType: 'methylationLinks' }
		},
		{
			label: self.getBtnLabel_summarizeMutationTerm(state, 'Disease Type'),
			chartType: 'summarizeMutationDiagnosis', // type names of other similar charts should all begin with `summarize` to indcate they are based on summary plot
			usecase: { target: 'summarizeMutationDiagnosis' },
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: self.getBtnLabel_summarizeMutationTerm(state, 'Survival'),
			chartType: 'summarizeMutationSurvival',
			usecase: { target: 'summarizeMutationSurvival' },
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'CNV vs Mutation',
			chartType: 'summarizeMutationCnv',
			usecase: { target: 'summarizeMutationCnv' },
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'CNV vs GeneExp', // this is limited to cnv, and could be generalized to include snvindel/fusion
			chartType: 'summarizeCnvGeneexp',
			usecase: { target: 'summarizeCnvGeneexp' },
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'GeneExp vs Survival',
			chartType: 'summarizeGeneexpSurvival',
			usecase: { target: 'summarizeGeneexpSurvival' },
			clickTo: self.loadChartSpecificMenu
		},
		{
			label: 'Aggregate Matrix',
			chartType: 'aggMatrixInput',
			clickTo: self.prepPlot,
			usecase: { target: 'aggregateMatrix' },
			config: {
				chartType: 'aggMatrixInput'
			}
		}
	]

	const renamedChartTypes = state?.termdbConfig.renamedChartTypes || {}
	for (const btn of buttons) {
		btn.stickyAncestor = self.stickyAncestor
		if (renamedChartTypes[btn.chartType]) btn.label = renamedChartTypes[btn.chartType]
	}
	return buttons
}

function setRenderers(self) {
	self.makeButtons = function (state) {
		const chartTypeList = getChartTypeList(self, state)
		self.dom.btns = self.dom.holder
			.selectAll('button')
			.data(chartTypeList)
			.enter()
			.append('button')
			.attr('class', 'sjpp-chart-btn')
			.attr('data-testid', d => getChartBtnTestId(d.label))
			.style('margin', '10px')
			.style('padding', '10px 15px')
			.style('border-radius', '20px')
			.style('border-color', '#ededed')
			.html(d => d.label)
			.on('click', function (this, event, chart) {
				self.dom.tip.clear().showunder(this)
				chart.clickTo(chart, this)
			})
			.on('mouseover', (e, d) => {
				if (d.tooltip) self.dom.tooltip.clear().showunder(e.target).d.text(d.tooltip)
			})
			.on('mouseleave', (e, d) => {
				if (d.tooltip) self.dom.tooltip.hide()
			})
	}

	/*	
		show termdb tree to select a term
		once selected, dispatch "plot_create" action (with the selected term) to produce the plot
		example: summary
	*/
	self.showTree_select1term = async chart => {
		// Config-driven empty state: if the button declares a plotConfigByCohort_unavailableMessage and the active
		// cohort has no plotConfigByCohort entry for this chart type, show that message instead of
		// opening a term tree with no usable templates.
		if (chart.plotConfigByCohort_unavailableMessage) {
			const cohortStr = getActiveCohortStr(self.state)
			const hasCohortConfig = self.state.termdbConfig?.plotConfigByCohort?.[cohortStr]?.[chart.chartType]
			if (!hasCohortConfig) {
				self.dom.tip.d
					.append('div')
					.style('padding', '15px')
					.style('color', '#777')
					.style('font-style', 'italic')
					.text(chart.plotConfigByCohort_unavailableMessage)
				return
			}
		}
		if (chart.usecase.label) {
			self.dom.tip.d
				.append('div')
				.style('margin', '3px 5px')
				.style('padding', '3px 5px')
				.style('font-weight', 600)
				.html(chart.usecase.label)
		}

		const action: { [index: string]: any } = {
			type: 'plot_create',
			id: getId(),
			config: { chartType: chart.chartType, activeCohort: self.state.activeCohort }
		}

		if (chart.parentId) action.parentId = chart.parentId

		const termdb = await import('../termdb/app')
		termdb.appInit({
			vocabApi: self.app.vocabApi,
			// the same testid as the list of variables of the Groups tab, for a guided tour and a test to find the list
			holder: self.dom.tip.d.append('div').attr('data-testid', 'sjpp-term-picker'),
			state: {
				activeCohort: self.state.activeCohort,
				nav: {
					header_mode: 'search_only'
				},
				tree: { usecase: chart.usecase }
			},
			tree: {
				click_term: tw => {
					// summary/survival/cuminc all expect config.term{} to be a term wrapper, which is what is selected.
					// what is missing in tw.q{} will be filled in with default settings
					action.config[chart.usecase.detail] = tw
					self.dom.tip.hide()
					self.app.dispatch(action)
				}
			}
		})
	}

	self.showTree_selectlst = async chart => {
		if (chart.usecase?.label) {
			self.dom.tip.d
				.append('div')
				.style('margin', '3px 5px')
				.style('padding', '3px 5px')
				.style('font-weight', 600)
				.html(chart.usecase.label)
		}

		const action = {
			type: 'plot_create',
			id: getId(),
			config: { chartType: chart.chartType } // NOTE if chartType is intermediary, action will be updated on term selection
		}
		const termdb = await import('../termdb/app')
		self.dom.submenu = self.dom.tip.d.append('div')
		termdb.appInit({
			holder: self.dom.submenu,
			vocabApi: self.app.vocabApi,
			state: {
				activeCohort: self.state.activeCohort,
				nav: {
					header_mode: 'search_only'
				},
				tree: { usecase: chart.usecase }
			},
			tree: {
				minTermsToSubmit: chart.minTermsToSubmit,
				submit_lst: termlst => {
					const data = chart.processSelection ? chart.processSelection(termlst) : termlst
					action.config[chart.usecase.detail] = data
					if (chart.updateActionBySelectedTerms) chart.updateActionBySelectedTerms(action, termlst)
					self.dom.tip.hide()
					self.app.dispatch(action)
				}
			}
		})
	}

	self.loadChartSpecificMenu = async chart => {
		self.dom.tip.clear()
		const _ = await importPlot(chart.chartType)
		_.makeChartBtnMenu(self.dom.tip.d, self, chart.chartType)
	}

	self.prepPlot = async function (chart, btnNode) {
		self.dom.tip.hide()
		/* disable the clicked button while its chart loads so rapid clicks don't stack up plots.
		app.dispatch() resolves only after the plot has fully rendered (incl. its data fetch); the
		button is re-enabled once the load settles, on success or error. */
		if (btnNode) btnNode.disabled = true
		const action = { type: 'plot_prep', config: chart.config, id: getId() }
		try {
			await self.app.dispatch(action)
		} finally {
			if (btnNode) btnNode.disabled = false
		}
	}

	self.plotCreate = function (chart) {
		self.dom.tip.hide()
		const action = { type: 'plot_create', config: chart.config, id: getId() }
		self.app.dispatch(action)
	}
}

// idPrefix to assign chart ID to distinguish between chart instances,
// will not be used if there is a user-assigned or recovered session chart ID;
// the random string is in case this code is bundled as independent code in
// different chunks
const idPrefix = '_CHART_AUTOID_' + Math.random().toString().slice(-6) + '_'
let id: any = Date.now().toString().slice(-6)

function getId() {
	return idPrefix + id++
}
