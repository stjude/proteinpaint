import { getCompInit, multiInit } from '#rx'
import { recoverInit } from '../rx/src/recover'
import { chartsInit } from './charts'
import { groupsInit } from './groups'
import { aboutInit } from './about.ts'
import { searchInit } from './search/search.ts'
import { userInit, getDaysLeft, datasetRequiresAuth, getUserTabContent } from './user'
import { Menu, icons as icon_functions } from '#dom'
import { getFilterItemByTag, filterRxCompInit } from '#filter/filter'
import type { NavTab, NavTabCell } from './types/nav'

/*
todo: steps to add a new tab
*/

const activeTabBgColor = '#ececec', // default bg color of active tab; inactive tab is transparent
	activeTabBgColorHover = '#e0e0e0',
	activeTabTextColor = 'black',
	inactiveTabBgColorHover = '#fcfced',
	inactiveTabTextColor = 'gray'

// to be used for assigning unique
// radio button names by object instance
// otherwise termdp app popups
let instanceNum = 0

// to distinguish from IDs assigned by other code or users
const idPrefix = '_MASS_AUTOID_' + Math.random().toString().slice(-6)
let id = Number((+new Date()).toString().slice(-8))

const headtip = new Menu({ padding: '0px', offsetX: 0, offsetY: 0 })
headtip.d.style('z-index', 5555)
// headtip must get a crazy high z-index so it can stay on top of all, no matter if server config has base_zindex or not

// data elements for navigation header tabs
const aboutTab = { top: 'ABOUT', mid: '', btm: '', subheader: 'about' }
const chartTab = { top: 'CHARTS', mid: 'NONE', btm: '', subheader: 'charts' }
const groupsTab = { top: 'GROUPS', mid: 'NONE', btm: '', subheader: 'groups' }
const filterTab = { top: 'FILTER', mid: 'NONE', btm: '', subheader: 'filter' }
// const cartTab = { top: 'CART', mid: 'NONE', btm: '', subheader: 'cart' }
const searchTab = { top: 'SEARCH', mid: '', btm: '', subheader: 'search' }
const userTab = { top: 'SESSION', mid: '', btm: '', subheader: 'user' }

/**
 * The access phrase of the user, for the middle row of the user tab. Only for a dataset that requires authorization.
 * In this order:
 * - for a sign-in that was rejected for missing access, the phrase of the ds for the missing datasets, from
 *   termdbConfig.massNav.tabs.user.missingAccessLabels. the server has no session for this user, so the ds hook
 *   below gets the same auth as for a user that has not signed in
 * - tabLabel from the optional ds hook massNav.tabs.user.getContent(), for the active cohort
 * - a default by the sign-in status
 * signedIn: vocabApi.hasVerifiedToken()
 * rejection: vocabApi.tokenVerificationPayload, the response to a rejected sign-in, such as
 *   {error: 'Missing access', linkKey: 'a,b'}. not used for a signed-in user, who may be in an earlier session
 */
export function getUserTabLabel(
	termdbConfig: any,
	activeCohort: number | undefined,
	signedIn: boolean,
	rejection?: { error?: string; linkKey?: string }
): string {
	if (!datasetRequiresAuth(termdbConfig)) return ''
	const entry = termdbConfig.massNav?.tabs?.user
	if (!signedIn && rejection?.error == 'Missing access') {
		const label = entry?.missingAccessLabels?.[rejection.linkKey || '']
		if (label) return label
	}
	const content = getUserTabContent(entry, activeCohort)
	if (content?.tabLabel) return content.tabLabel
	if (!signedIn) return 'Not signed in'
	return content?.isPublic === true ? 'Public' : 'Signed in'
}

export function getId(): string {
	return idPrefix + '_' + id++
}

class TdbNav {
	static type = 'nav'
	type: string
	instanceNum: number
	tabs: NavTab[]
	activeTab: number
	activeCohort: number
	samplecounts: Record<string, any>
	searching: boolean
	massSessionDuration: any
	pkgver: any
	opts: any
	app: any
	state: any
	dom: any;
	[key: string]: any

	constructor(opts: any) {
		this.type = TdbNav.type
		this.instanceNum = instanceNum++
		this.tabs = [] // array of tab objects corresponding to what's shown on header, based on ds customization. hidden tabs are not in this array. filled in initUI()
		this.activeTab = 0 // array index for .tabs[]; -1 for no active tabs and all closed
		this.activeCohort = 0 // -1 = unselected, 0,1,2... = selected
		this.samplecounts = {} // tracks sample count by .activeCohort value and stringified filter json
		this.searching = false
		this.massSessionDuration = opts.massSessionDuration
		this.pkgver = opts.pkgver || null //Release version
		setInteractivity(this)
		setRenderers(this)
	}

	async init(appState: any): Promise<void> {
		// try {
		this.cohortFilter = getFilterItemByTag(appState.termfilter.filter, 'cohortFilter')
		this.initUI(appState)
		if (appState?.termdbConfig?.selectCohort) {
			this.dom.tds.filter(d => d.colNum === 0).style('display', '')
			this.cohortNames = appState.termdbConfig.selectCohort.values.map(d => d.keys.slice().sort().join(','))
		}

		this.components = await multiInit({
			filter: filterRxCompInit({
				app: this.app,
				vocabApi: this.app.vocabApi,
				holder: this.dom.subheader.filter.append('div').style('margin', '5px'),
				hideLabel: this.opts.header_mode === 'with_tabs',
				emptyLabel: '+Add new filter',
				callback: (filter: any) => {
					this.app.dispatch({
						type: 'filter_replace',
						filter
					})
				}
			}),
			charts: chartsInit({
				app: this.app,
				holder: this.dom.subheader.charts,
				vocab: this.opts.vocab
			}),
			groups: groupsInit({
				app: this.app,
				holder: this.dom.subheader.groups,
				vocab: this.opts.vocab
			}),
			recover: recoverInit({
				app: this.app,
				holder: this.dom.recoverDiv,
				// TODO: ???? may limit the tracked state to only the filter, activeCohort ???
				getState: (appState: any) => appState,
				reactsTo: (action: any) => action.type != 'plot_edit',
				maxHistoryLen: 5
			}),
			about: aboutInit({
				app: this.app,
				subheader: this.dom.subheader.about,
				instanceNum: this.instanceNum,
				aboutOverrides: appState?.termdbConfig?.massNav?.tabs?.about || null,
				selectCohort: appState?.termdbConfig?.selectCohort || null
			}),
			search: searchInit({
				app: this.app,
				subheader: this.dom.subheader.search
			}),
			user: userInit({
				app: this.app,
				subheader: this.dom.subheader.user,
				massSessionDuration: this.opts.massSessionDuration,
				sessionDaysLeft: this.app.opts.sessionDaysLeft ?? null,
				sessionId: this.app.opts.sessionId || null
			})
		})
		// } catch (e) {
		// 	throw e
		// }
	}

	reactsTo(action: any): boolean | undefined {
		if (action.type.startsWith('filter')) return true
		if (action.type.startsWith('cohort')) return true
		if (action.type.startsWith('tab')) return true

		// do not use startsWith('plot_') to exclude 'plot_edit' as no need for nav to react to that
		if (action.type == 'plot_prep') return true
		if (action.type == 'plot_create') return true
		if (action.type == 'plot_delete') return true

		if (action.type == 'app_refresh') return true
		if (action.type.endsWith('_customTerm')) return true
		if (action.type.endsWith('_group')) return true
	}

	getState(appState: any): any {
		return {
			searching: this.searching, // for detection of internal state change
			nav: appState.nav,
			activeCohort: appState.activeCohort,
			termdbConfig: appState.termdbConfig,
			filter: appState.termfilter.filter,
			plots: appState.plots,
			groups: appState.groups
		}
	}

	async main(): Promise<void> {
		this.dom.tabDiv.style('display', this.state.nav.header_mode === 'with_tabs' ? 'inline-block' : 'none')
		this.dom.tip.hide()
		this.activeTab = this.state.nav.activeTab
		this.prevCohort = this.activeCohort
		this.activeCohort = +this.state.activeCohort
		this.filterUiRoot = getFilterItemByTag(this.state.filter, 'filterUiRoot')
		this.cohortFilter = getFilterItemByTag(this.state.filter, 'cohortFilter')
		if (this.cohortNames) {
			this.activeCohortName = this.cohortNames[this.activeCohort]
			if (this.activeCohort !== -1)
				this.activeCohortLabel = this.state.termdbConfig.selectCohort.values[this.activeCohort].shortLabel
		}
		this.filterJSON = JSON.stringify(this.state.filter)

		this.cohortsData = await this.app.vocabApi.getCohortsData()

		if (this.state.nav.header_mode === 'with_tabs') {
			if (!(this.activeCohort in this.samplecounts)) {
				this.samplecounts[this.activeCohort] = await this.app.vocabApi.getCohortSampleCount(this.activeCohortName)
			}
			if (!(this.filterJSON in this.samplecounts)) {
				if (!this.filterUiRoot || !this.filterUiRoot.lst.length) {
					this.samplecounts[this.filterJSON] = this.samplecounts[this.activeCohort]
				} else {
					const n = await this.app.vocabApi.getFilteredSampleCount(this.filterJSON)
					this.samplecounts[this.filterJSON] = n
				}
			}
		}
		this.updateUI()
	}
}

export const navInit = getCompInit(TdbNav)

function setRenderers(self: any): void {
	self.initUI = (appState: any) => {
		const verifiedToken = self.app.vocabApi.verifiedToken
		const invalidTokenErrorHandling = appState.termdbConfig.invalidTokenErrorHandling
		//Show error message if login failed and all charts require login. If the dataset does not require login verifiedToken is true
		//Currently only the profile and carereg always require a token.
		// Note that if the user did not login the public token was used. So only if the user did login and the token passed was invalid this error is shown
		if (!verifiedToken && invalidTokenErrorHandling?.affectedCharts?.includes('*'))
			throw new Error(appState.termdbConfig.invalidTokenErrorHandling.errorMessage)
		// a flex row, so that the tabs stretch to the height of the controls, which may be taller than the tabs.
		// the active tab then reaches the border at the bottom of the header
		const header = self.opts.holder
			.append('div')
			.style('white-space', 'nowrap')
			.style('display', 'flex')
			.style('align-items', 'stretch')
		const massNav = appState.termdbConfig?.massNav || {}
		const titleDiv = header
			.append('div')
			.style('order', '2') // rightmost
			.style('align-self', 'flex-start')
			.style('font-size', '1.1em')
			.style('margin', '50px 10px 0 0')
			.text(massNav?.title?.text) //this line will be executed in update UI to reflect cohort changes

		const tabDiv = header.append('div').style('display', 'none').style('vertical-align', 'bottom')
		const controlsDiv = header
			//Fix for adding message underneath the search bar and buttons
			.append('div')
			.style('order', '1') // right of the tabs, left of the title
			.style('margin', '10px 10px 10px auto')
			// the icons are at the right edge, beside the title
			.style('text-align', 'right')

		if (self.opts.header_mode === 'only_buttons') {
			// if header_mode is only_buttons, show only buttons
			tabDiv.style('display', 'none')
			titleDiv.style('display', 'none')
			controlsDiv.style('display', 'none')
		}
		self.opts.holder.attr('class', 'sjpp-nav')
		self.dom = {
			holder: self.opts.holder,
			header,
			tabDiv,
			controlsDiv,
			searchDiv: controlsDiv.append('div').style('margin', '10px'),
			recoverDiv: controlsDiv.append('div').style('display', 'inline-block'),
			pdfDiv: controlsDiv
				.append('div')
				.style('display', 'inline-block')
				.style('padding', '4px')
				.style('vertical-align', 'middle'),
			deleteAllDiv: controlsDiv
				.append('div')
				.style('display', 'inline-block')
				.style('padding', '4px')
				.style('vertical-align', 'middle'),

			helpDiv: controlsDiv.append('div').style('display', 'none'),
			subheaderDiv: self.opts.holder.append('div').style('display', 'block').style('border-bottom', '1px solid #000'),
			messageDiv: self.opts.holder.append('div').style('margin', '30px').style('display', 'none'),
			titleDiv,
			tip: new Menu({ padding: '5px' })
		}
		icon_functions['trash'](self.dom.deleteAllDiv, {
			handler: self.deletePlots,
			title: 'Delete all plots. To revert, click Undo button'
		})

		icon_functions['pdf'](self.dom.pdfDiv, {
			handler: self.opts.downloadPlots,
			title: 'Generate a PDF of all the plots opened'
		})

		if (self.opts.header_mode === 'with_cohortHtmlSelect') {
			// not part of filter div
			self.dom.cohortStandaloneDiv = header
				.append('div')
				.style('display', 'inline-block')
				.style('margin', '10px')
				.style('vertical-align', 'top')

			self.dom.cohortStandaloneDiv.append('label').html('Cohort: ')
			self.dom.cohortSelect = self.dom.cohortStandaloneDiv.append('select').on('change', async function (this: any) {
				self.app.dispatch({ type: 'cohort_set', activeCohort: +this.value })
			})

			self.dom.cohortSelect
				.selectAll('option')
				.data(appState.termdbConfig.selectCohort.values)
				.enter()
				.append('option')
				.attr('value', (d, i) => i)
				.property('selected', (d, i) => i === appState.activeCohort)
				.html(d => d.shortLabel)
		}

		self.dom.subheader = Object.freeze({
			// For either the COHORT or ABOUT tab
			about: self.dom.subheaderDiv
				.append('div')
				.attr('data-testid', 'sjpp-mass-nav-subheader-about')
				.style('display', 'none'),
			search: self.dom.subheaderDiv
				.append('div')
				.attr('data-testid', 'sjpp-mass-nav-subheader-search')
				.style('display', 'none'),
			groups: self.dom.subheaderDiv
				.append('div')
				.attr('data-testid', 'sjpp-mass-nav-subheader-groups')
				.style('display', 'none'),
			charts: self.dom.subheaderDiv
				.append('div')
				.attr('data-testid', 'sjpp-mass-nav-subheader-charts')
				.style('display', 'none'),
			filter: self.dom.subheaderDiv
				.append('div')
				.attr('data-testid', 'sjpp-mass-nav-subheader-filter')
				.style('display', 'none'),
			user: self.dom.subheaderDiv
				.append('div')
				.attr('data-testid', 'sjpp-mass-nav-subheader-user')
				.style('display', 'none')
			// cart: self.dom.subheaderDiv.append('div').style('display', 'none').html('<br/>Cart feature under construction - work in progress<br/>&nbsp;<br/>'),
		})

		if (!massNav.tabs?.about?.hide) {
			// about tab is not hidden
			self.tabs.push(aboutTab)
			// about tab contents are conditionally determined by 1) override 2) ds using or not using cohort.
			// furbish an override object with default properties based on conditions if those properties are missing
			const override = Object.assign({}, massNav.tabs?.about)
			if (appState.termdbConfig?.selectCohort) {
				// ds has cohort selection and no customization to about tab
				if (!override.top) override.top = 'COHORT'
				// do not assign "mid" here as it will be dynamically assigned with active cohort name
			} else {
				// ds doesn't use cohort selection. if mid is missing, use dslabel
				if (!override.mid) override.mid = self.pickDatasetLabel(appState)
			}
			Object.assign(aboutTab, override) // apply ds customizations
		}
		if (!massNav.tabs?.charts?.hide) {
			// charts tab is not hidden
			self.tabs.push(chartTab)
			Object.assign(chartTab, massNav.tabs?.charts)
		}
		if (!massNav.tabs?.groups?.hide) {
			// group tab is not hidden
			self.tabs.push(groupsTab)
			Object.assign(groupsTab, massNav.tabs?.groups)
		}
		if (!massNav.tabs?.filter?.hide) {
			// filter tab is not hidden
			self.tabs.push(filterTab)
			Object.assign(filterTab, massNav.tabs?.filter)
		}
		if (!massNav.tabs?.search?.hide) {
			// search tab is not hidden
			self.tabs.push(Object.assign({}, searchTab, massNav.tabs?.search))
		}
		if (!massNav.tabs?.user?.hide) {
			// user tab is not hidden. the ds does not set its rows: the top row names the session controls for any
			// ds, and updateUI() sets the middle and bottom rows
			const { disabled, disabledMessage } = massNav.tabs?.user || {}
			const top = datasetRequiresAuth(appState.termdbConfig) ? 'ACCESS/SESSION' : userTab.top
			self.tabs.push({ ...userTab, top, disabled, disabledMessage })
		}

		const table = self.dom.tabDiv
			.append('table')
			.attr('data-testid', 'sjpp-nav-tabs-table')
			.style('border-collapse', 'collapse')
			.style('height', '100%')

		// using a table layout for tabs, iterate through each tab
		// once for each of [top, mid, btm] row
		table
			.selectAll('tr')
			.data(['top', 'mid', 'btm'])
			.enter()
			.append('tr')
			.attr('class', (d, i) => `sjpp-nav-tabs-row-${i}`)
			.style('font-size', (d, i) => (i == 1 ? '20px' : '12px'))
			.selectAll('td')
			.data((key: 'top' | 'mid' | 'btm', i: number) =>
				self.tabs.map((row, colNum) => {
					return {
						rowNum: i,
						key,
						colNum,
						label: row[key],
						subheader: row.subheader,
						disabled: row.disabled,
						disabledMessage: row.disabledMessage
					}
				})
			)
			.enter()
			.append('td')
			.attr('class', d => `sjpp-nav-tab-col-${d.colNum}`)
			// the top cell is named by its label. the other cells have labels that are empty, or the same in several
			// tabs, so they are named by the tab, to be found by a tutorial or a test
			.attr('data-testid', d =>
				d.key == 'top' ? `sjpp-nav-tab-col-${d.label}` : `sjpp-nav-tab-${d.subheader}-${d.key}`
			)
			// hide the about (e.g. cohort tab) until there is termdbConfig.selectCohort or termdbCongfig.massNav.tabs.about
			.style('display', 'none') // d => (d.colNum === 0 || self.activeCohort !== -1 ? '' : 'none'))
			.style('width', '100px')
			.style('padding', d => (d.rowNum === 0 ? '12px 12px 3px 12px' : '3px 12px'))
			.style('text-align', 'center')
			.style('border-left', '1px solid #ccc')
			.style('border-right', '1px solid #ccc')
			.style('color', '#aaa')
			.style('opacity', d => (d.disabled ? 0.5 : 1))
			.style('cursor', d => (d.disabled ? 'not-allowed' : 'pointer'))
			.attr('title', d => d.disabledMessage || '')
			.html(d => d.label)
			.on('click', (event, d) => {
				self.setTab(event, d)
			})
			.on('mouseover', (event, d) => {
				self.mouseover(event, d)
			})
			.on('mouseout', (event, d) => {
				self.mouseout(d)
			})

		self.dom.trs = table.selectAll('tr')
		self.dom.tds = table.selectAll('td')
		self.subheaderKeys = self.tabs.map(d => d.subheader)
	}

	self.deletePlots = () => {
		const state = self.app.getState()
		const subactions: any[] = []
		for (const plot of state.plots) subactions.push({ type: 'plot_delete', id: plot.id })

		self.app.dispatch({ type: 'app_refresh', subactions })
	}

	self.updateUI = async () => {
		if (!self.dom.subheaderDiv) return
		// the session controls of the user tab do not depend on a cohort, for example to open a saved session
		// that selects one, so that tab is shown even when no cohort is selected
		const isUserTab = self.tabs[self.activeTab]?.subheader === 'user'
		if (self.activeTab && !isUserTab && self.state.termdbConfig.selectCohort && self.activeCohort == -1) {
			// showing charts or filter tab; cohort selection is enabled but no cohort is selected
			self.dom.subheaderDiv.style('display', 'none')
			self.dom.messageDiv.selectAll('text').remove()
			self.dom.messageDiv.style('display', '').text('No cohort selected. Please select a cohort in the "COHORT" tab.')
		} else {
			if (self.dom.subheaderDiv) self.dom.subheaderDiv.style('display', self.activeTab != -1 ? 'block' : 'none')
			if (self.dom.messageDiv) self.dom.messageDiv.style('display', 'none')
		}
		const selectCohort = self.state.termdbConfig.selectCohort
		const massNav = self.state.termdbConfig.massNav
		self.dom.searchDiv.style('display', selectCohort && self.activeCohort == -1 ? 'none' : 'inline-block')
		//self.dom.holder.style('margin-bottom', self.state.nav.header_mode === 'with_tabs' ? '20px' : '')//To be checked why it was needed
		self.dom.header.style('border-bottom', self.state.nav.header_mode === 'with_tabs' ? '1px solid #000' : '')
		self.dom.tds
			.style('display', '')
			//Only show black text when the tab is active and the subheader is displayed
			.style('color', d => (d.colNum == self.activeTab ? activeTabTextColor : inactiveTabTextColor))
			.style('background-color', d =>
				d.colNum == self.activeTab && self.dom.subheaderDiv.style('display') != 'none'
					? self.state.termdbConfig.massNav?.activeColor || activeTabBgColor
					: 'transparent'
			)
			.html(function (this: any, d: NavTabCell /*, i: number */) {
				if (d.key == 'top') return this.innerHTML

				if (d.subheader == 'groups') {
					if (d.key == 'mid') return self.state.groups.length || 'NONE'
					return ''
				}

				if (d.subheader === 'charts') {
					// only a plot in it's own sandbox will be counted; do not separately count child plots in the same sandbox
					const n = self.state.plots.filter(p => !p.parentId).length
					if (d.key == 'mid') return !n ? 'NONE' : n
					else return ''
				} else if (d.subheader === 'about') {
					if (self.activeCohort != -1 && self.activeCohort in self.samplecounts) {
						const aboutMap = {
							top: this.innerHTML,
							mid: self.activeCohortLabel,
							btm: self.samplecounts[self.activeCohort]
						}
						return aboutMap[d.key] || ''
					} else if (!selectCohort) {
						const aboutMap = {
							top: massNav?.tabs?.about?.top || 'ABOUT',
							mid: massNav?.tabs?.about?.mid || this.innerHTML,
							btm: massNav?.tabs?.about?.btm || self.samplecounts[self.activeCohort]
						}
						return aboutMap[d.key] || ''
					} else {
						return d.key === 'mid' ? 'NONE' : this.innerHTML
					}
				} else if (d.subheader === 'filter') {
					const filter = self.filterUiRoot ? self.filterUiRoot : { lst: [] }
					if (filter.lst.length === 0) {
						// Do not show number of samples at bottom of FILTER tab when no filter applied
						return d.key === 'mid' ? 'NONE' : ''
					} else {
						const n = self.samplecounts[self.filterJSON] != undefined ? '' + self.samplecounts[self.filterJSON] : ''
						return d.key === 'mid' ? filter.lst.length : n
					}
				} else if (d.subheader === 'user' && d.key == 'btm') {
					return getDaysLeft(self.app.opts.sessionDaysLeft)?.text || '&nbsp;'
				} else {
					return d.key === 'mid' ? this.innerHTML : '&nbsp;'
				}
			})
		// the access phrase can differ by cohort, so it follows the active cohort. as text, since it may be from the ds
		self.dom.tds
			.filter((d: NavTabCell) => d.subheader == 'user' && d.key == 'mid')
			.text(
				getUserTabLabel(
					self.state.termdbConfig,
					self.activeCohort,
					!!self.app.vocabApi.hasVerifiedToken(),
					self.app.vocabApi.tokenVerificationPayload
				)
			)

		// const visibleSubheaders = []
		for (const key in self.dom.subheader) {
			self.dom.subheader[key].style(
				'display',
				self.activeTab == -1 ? 'none' : self.tabs[self.activeTab].subheader === key ? 'block' : 'none'
			)
		}

		if (self.opts.header_mode === 'with_cohortHtmlSelect') {
			self.dom.cohortSelect.selectAll('option').property('value', self.activeCohort)
		}
	}
}

function setInteractivity(self: any): void {
	self.setTab = async (event: any, d: NavTabCell): Promise<void> => {
		// a disabled tab is shown to advertise the capability but cannot be activated
		if (d.disabled) return
		if (d.colNum === self.activeTab && !self.searching) {
			// The about tab should not be hidden on double click with or without plots
			if (self.activeTab == 0) return
			self.prevCohort = self.activeCohort
			await self.updateUI()

			// if the user double-clicks on the same tab, hide the subheader
			self.app.dispatch({ type: 'tab_set', activeTab: -1 })
			return
		}
		self.activeTab = d.colNum
		self.searching = false
		self.app.dispatch({ type: 'tab_set', activeTab: self.activeTab })
		const chartsIdx = self.subheaderKeys.indexOf('charts')
		if (self.activeTab == chartsIdx && self.activeCohort != -1 && !self.state.plots.length) {
			// show dictionary or default plot in charts tab if no other
			// plots have been created
			const defaultChartType = self.state.termdbConfig.defaultChartType || 'dictionary'
			self.app.dispatch({
				type: 'plot_create',
				id: getId(),
				config: { chartType: defaultChartType }
			})
		}
	}

	self.mouseover = (event: any, d: NavTabCell): void => {
		const defaultActiveColor = self.state.termdbConfig.massNav?.activeColor || activeTabBgColor
		if (d.subheader == 'user' && d.key == 'btm') self.components.user?.showDaysLeftTip(event.currentTarget)
		self.dom.tds.style('background-color', t => {
			//light yellow for inactive tabs and grey-yellow for this active tab
			if (t.colNum === d.colNum)
				return self.activeTab == t.colNum
					? self.state.termdbConfig.massNav?.activeColorHover || activeTabBgColorHover
					: inactiveTabBgColorHover
			return self.activeTab == t.colNum ? defaultActiveColor : 'transparent'
		})
	}

	self.mouseout = (d: NavTabCell): void => {
		if (d.subheader == 'user' && d.key == 'btm') self.components.user?.hideDaysLeftTip()
		const defaultActiveColor = self.state.termdbConfig.massNav?.activeColor || activeTabBgColor
		self.dom.tds.style('background-color', t => (self.activeTab == t.colNum ? defaultActiveColor : 'transparent'))
	}

	self.pickDatasetLabel = (appState: any): string => {
		const dslabel = appState.vocab.dslabel.toUpperCase()
		return dslabel.length > 10 ? `${dslabel.slice(0, 10)}...` : dslabel
	}
}
