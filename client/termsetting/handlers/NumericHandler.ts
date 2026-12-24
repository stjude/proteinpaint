import { HandlerBase } from '../HandlerBase.ts'
import type { Handler } from '../index.ts'
import type { NumRegularBin, NumCustomBins, NumCont, NumSpline } from '#tw'
import { Tabs } from '#dom'
import { NumericDensity } from './NumericDensity.ts'
import type { NumContEditor } from './NumContEditor'
import type { NumDiscreteEditor } from './NumDiscreteEditor'
import type { NumBinaryEditor } from './NumBinaryEditor'
import type { NumSplineEditor } from './NumSplineEditor'
import { getTermLabelSuffix } from '#shared/terms.js'

type NumericTabCallback = (event: PointerEvent, tab: TabData) => void

type TabData = {
	mode: 'continuous' | 'discrete' | 'binary' | 'spline'
	label: string
	callback: NumericTabCallback
	contentHolder?: any //
	active?: boolean
}

/*
	NumericHandler 
	- NumericDensity
	- NumericDiscrete
		 - NumRegularBinEditor
		 - NumCustomBinEditor
*/

type EditHandler = NumContEditor | NumDiscreteEditor | NumBinaryEditor | NumSplineEditor

export class NumericHandler extends HandlerBase implements Handler {
	opts: any // TODO
	tw: NumRegularBin | NumCustomBins | NumCont | NumSpline
	tabs: TabData[] = []
	handlerByMode: {
		[twType: string]: EditHandler
	} = {}
	editHandler!: EditHandler
	toggleBtns!: Tabs

	dom: {
		[name: string]: any
	} = {}

	density: NumericDensity
	density_data!: any

	constructor(opts) {
		super(opts)
		this.opts = opts
		this.termsetting = opts.termsetting
		this.tw = opts.termsetting.tw
		this.tabs = this.setTabData()
		this.density = new NumericDensity(opts)
	}

	getPillStatus() {
		this.tw = this.termsetting.tw as NumRegularBin | NumCustomBins | NumCont | NumSpline // TODO: do not force type
		const status = this.tw.getStatus(this.termsetting.usecase, this.termsetting.data)
		// other term types with sample types name them in term.name, see getTermLabelSuffix()
		if (this.tw.term.type == 'geneExpression') status.text += getTermLabelSuffix(this.tw.term)
		return status
	}

	setTabData() {
		const self = this.termsetting
		const tabs: TabData[] = []
		const callback = async (event, tabData) => {
			if (event) event.stopPropagation()
			try {
				await this.setEditHandler(tabData)
				//this.dom.editDiv.selectAll('*').remove()
				await this.editHandler.showEditMenu(tabData.contentHolder) //this.dom.editDiv)
			} catch (e) {
				this.dom.errdiv.style('display', '').text(e)
			}
		}

		const numTabs = self.opts.numericEditMenuVersion.length
		if (self.opts.numericEditMenuVersion.includes('continuous')) {
			tabs.push({
				mode: 'continuous',
				label: self.term.type == 'survival' ? 'Time to Event' : 'Continuous',
				callback,
				active: this.tw.q.mode === 'continuous' || numTabs === 1
			})
		}

		if (self.opts.numericEditMenuVersion.includes('discrete')) {
			tabs.push({
				mode: 'discrete',
				label: self.term.type == 'survival' ? 'Exit code' : 'Discrete',
				callback,
				active: this.tw.q.mode === 'discrete' || numTabs === 1
			})
		}

		if (self.opts.numericEditMenuVersion.includes('spline')) {
			tabs.push({
				mode: 'spline',
				label: 'Cubic spline',
				callback,
				active: this.tw.q.mode === 'spline' || numTabs === 1
			})
		}

		if (self.opts.numericEditMenuVersion.includes('binary')) {
			tabs.push({
				mode: 'binary',
				label: 'Binary',
				callback,
				active: this.tw.q.mode === 'binary' || numTabs === 1
			})
		}

		return tabs
	}

	async setEditHandler(tabData) {
		if (!this.handlerByMode[tabData.mode]) {
			switch (tabData.mode) {
				case 'continuous': {
					const { NumContEditor } = await import('./NumContEditor.ts')
					this.handlerByMode.continuous = new NumContEditor(this.opts, this)
					break
				}
				case 'discrete': {
					const { NumDiscreteEditor } = await import('./NumDiscreteEditor.ts')
					this.handlerByMode.discrete = new NumDiscreteEditor(this.opts, this)
					break
				}
				case 'binary': {
					const { NumBinaryEditor } = await import('./NumBinaryEditor.ts')
					this.handlerByMode.binary = new NumBinaryEditor(this.opts, this)
					break
				}
				case 'spline': {
					const { NumSplineEditor } = await import('./NumSplineEditor.ts')
					this.handlerByMode.spline = new NumSplineEditor(this.opts, this)
					break
				}
				default:
					throw `unexpected numeric tabData.mode='${tabData.mode}'`
					break
			}
		}
		this.editHandler = this.handlerByMode[tabData.mode]
	}

	async showEditMenu(div) {
		try {
			this.showLoading(div)
			this.dom.errdiv = div.append('div').attr('class', 'sja_errorbar').style('display', 'none')
			this.tw = this.termsetting.tw as NumRegularBin | NumCustomBins | NumCont | NumSpline // TODO: do not force type

			const self = this.tw
			for (const t of this.tabs) {
				t.active = this.tabs.length === 1 || self.q.mode == t.mode || (t.mode == 'continuous' && !self.q.mode)
			}
			// the mode of a saved term may not be offered, such as spline in a dataset that hides it
			if (!this.tabs.some(t => t.active)) this.tabs[0].active = true

			this.density_data = await this.density.setData()
			await this.setEditHandler(this.tabs.find(t => t.active))
			this.dom.editDiv = div.append('div').attr('data-testid', 'sjpp-num-ts-edit-div')
			this.dom.btnDiv = div.append('div').style('margin', '0px 0px 5px 5px')
			this.renderButtons(this.dom.btnDiv)

			if (this.tabs.length > 1) {
				this.dom.topBar = this.dom.editDiv
					.append('div')
					.attr('data-testid', 'sja-ts-numeric-edit-top-bar')
					.style('padding', '10px')
				this.dom.topBar.append('span').html('Use as&nbsp;')
				new Tabs({
					holder: this.dom.topBar.append('div').style('display', 'inline-block'),
					contentHolder: this.dom.editDiv.append('div'),
					noTopContentStyle: true,
					tabs: this.tabs
				}).main()
			} else {
				await this.editHandler.showEditMenu(this.dom.editDiv)
			}

			this.dom.loadingDiv.style('display', 'none')
		} catch (e: any) {
			this.hideLoading()
			this.dom.errdiv.style('display', '').text(typeof e == 'object' ? e.message || e.error || e : e)
		}
	}

	renderButtons(btnDiv) {
		btnDiv
			.append('button')
			.style('margin', '5px')
			.attr('data-testId', 'sjpp_numeric_edit_apply')
			.html('Apply')
			.on('click', () => {
				this.termsetting.q = this.editHandler.getEditedQ()
				this.termsetting.dom.tip.hide()
				this.termsetting.api.runCallback()
			})

		btnDiv
			.append('button')
			.style('margin', '5px')
			.attr('data-testId', 'sjpp_numeric_edit_reset')
			.html('Reset')
			.on('click', () => {
				this.editHandler.undoEdits()
			})
	}

	destroy() {
		for (const s of Object.values(this.dom)) {
			if (typeof s.remove == 'function') s.remove()
		}
		this.density.destroy()
	}
}
