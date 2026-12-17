import type { Div, Button, Input } from '../../types/d3'
import type { GeneArgumentEntry } from '#types'
import { GeneSetEditUI, type GeneSetEditArg, type CallbackArg } from './GeneSetEditUI.ts'
import {
	getDefaultTopMutatedGenesArgs,
	getCheckboxArgValue,
	isCheckboxArg,
	isCheckedByDefault,
	type TopMutatedGenesArgs
} from './topMutatedGenesArgs.ts'

const tabRadioSuffix = Math.random().toString().slice(-5)
let tabRadioIndex = 0

export class GeneSetEditUIwithTabs extends GeneSetEditUI {
	opts: GeneSetEditArg
	tabRadioName!: string
	controlDiv!: Div
	quickApplyBtn!: Button
	presetMenu!: Div
	/** this corresponds to GeneSetEditUI.api.dom.defaultMenu */
	customMenu!: Div
	/** the arguments of the request of the top mutated genes when the menu opens: those of the request that was
	already made for the gene list, if the caller gave one, and otherwise the default values of the dataset. An
	argument of that request that the dataset does not declare is kept as it is */
	topMutatedGenesArgs: TopMutatedGenesArgs
	/** the checkboxes of the quick menu, one per argument of the top mutated genes that is a checkbox */
	topMutatedGenesCheckboxes: { param: GeneArgumentEntry; input: Input }[] = []
	/** holds the checkboxes, shown under the quick menu while it is selected */
	quickArgsDiv!: Div

	msigClickTerm?: (term: any) => void

	constructor(opts: GeneSetEditArg) {
		super({ ...opts, hideDefaultMenu: true })
		this.opts = opts
		this.topMutatedGenesArgs = {
			...this.undeclaredTopMutatedGenesArgs,
			...getDefaultTopMutatedGenesArgs(this.api.topMutatedGenesParams.map(p => p.param))
		}
		this.api.dom.defaultMenu.style('display', 'none')
		this.tabRadioName = `sjpp-geneset-tab-radio-${tabRadioIndex++}-${tabRadioSuffix}`
		const tabsDiv = this.api.dom.holder.insert('div', '.sja_genesetinput')
		this.setQuickMenu(tabsDiv)
		this.setPresetMenu(tabsDiv)
		this.setCustomMenu(tabsDiv)
	}

	setQuickMenu(tabsDiv: Div) {
		const quickDiv = tabsDiv.append('div').style('min-height', '24px')
		const topGenesLabel = quickDiv.append('label')
		const rankingType = this.mode == 'geneVariant' ? 'mutated' : 'variably expressed'
		topGenesLabel
			.append('input')
			.attr('type', 'radio')
			.attr('name', this.tabRadioName)
			.property('checked', true)
			.property('value', 'topGenes')
			.on('change', () => {
				this.customMenu.style('display', 'none')
				this.api.dom.geneHoldingDiv.style('display', 'none')
				this.presetMenu.style('display', 'none')
				delete this.msigClickTerm
				this.setQuickControlsDisplay('')
			})
		topGenesLabel.append('span').text(`Top `)
		const numGenesInput = topGenesLabel
			.append('input')
			.attr('type', 'number')
			.style('width', '60px')
			.property('value', this.getDefaultNumGenes())
		topGenesLabel.append('span').text(`${rankingType} genes`)
		this.quickApplyBtn = quickDiv
			.append('button')
			.style('margin-left', '10px')
			.html('Submit')
			.on('click', async () => {
				const numGenes = Number(numGenesInput.property('value'))
				this.quickApplyBtn.property('disabled', true)
				try {
					await this.setTopGenes(numGenes)
				} catch (error) {
					console.error(error)
				} finally {
					this.quickApplyBtn.property('disabled', false)
				}
			})
		this.quickArgsDiv = quickDiv.append('div').style('padding', '2px 0px 4px 24px')
		this.setQuickArgCheckboxes()
	}

	/** a checkbox for each argument of the top mutated genes that the dataset declares as one, such as a gene filter,
	so that it shows what the request is limited to and can be turned off */
	setQuickArgCheckboxes() {
		for (const { param } of this.api.topMutatedGenesParams) {
			if (!isCheckboxArg(param)) continue
			const label = this.quickArgsDiv.append('label').style('display', 'block')
			const input = label
				.append('input')
				.attr('type', 'checkbox')
				.attr('data-testid', `sjpp-geneset-quick-arg-${param.id}`)
				.property('checked', isCheckedByDefault(param))
			label.append('span').style('padding-left', '3px').text(param.label)
			this.topMutatedGenesCheckboxes.push({ param, input })
		}
	}

	/** the button and the checkboxes of the quick menu are shown only while it is the selected option */
	setQuickControlsDisplay(display: '' | 'none') {
		this.quickApplyBtn.style('display', display)
		this.quickArgsDiv.style('display', display)
	}

	setPresetMenu(tabsDiv: Div) {
		const presetDiv = tabsDiv.append('div').style('min-height', '24px')
		const presetGenesLabel = presetDiv.append('label')
		presetGenesLabel
			.append('input')
			.attr('type', 'radio')
			.attr('name', this.tabRadioName)
			//.property('checked', true)
			.property('value', 'presetGenes')
			.on('change', () => {
				this.setQuickControlsDisplay('none')
				this.api.dom.geneHoldingDiv.style('display', 'none')
				this.customMenu.style('display', 'none')
				this.presetMenu.selectAll('*').remove()
				this.msigClickTerm = term => {
					this.geneList = []
					const result: CallbackArg = { geneList: this.geneList }
					if (this.nameInput) result.name = this.nameInput.property('value')
					for (const gene of term._geneset) this.geneList.push({ gene: gene.symbol })
					this.callback(result)
					this.tip2.hide()
				}
				this.renderTextControls(this.presetMenu, m => m.isPreset === true)
				this.presetMenu.style('display', 'inline-block')
				this.presetMenu.node()?.firstChild?.dispatchEvent(new PointerEvent('click', { bubbles: true })) //click?.()
			})
		presetGenesLabel.append('span').text(`Prebuilt gene set`)
		this.presetMenu = presetDiv.append('div').style('display', 'inline-block')
	}

	setCustomMenu(tabsDiv) {
		const customDiv = tabsDiv.append('div').style('min-height', '24px')
		const customGenesLabel = customDiv.append('label')
		customGenesLabel
			.append('input')
			.attr('type', 'radio')
			.attr('name', this.tabRadioName)
			//.property('checked', true)
			.property('value', 'customGenes')
			.on('change', () => {
				this.setQuickControlsDisplay('none')
				this.presetMenu.style('display', 'none')
				delete this.msigClickTerm
				this.api.dom.geneHoldingDiv.style('display', '')
				this.customMenu.style('display', '')
			})
		customGenesLabel.append('span').text(`Custom gene set`)

		this.customMenu = this.api.dom.defaultMenu // customDiv.append('div').style('display', 'none')
		//this.customMenu.append('p').text(`Search for genes, edit a computed top genes list, or edit an MSigDb gene set.`)
	}

	/** the number of genes that the quick menu offers: for the top mutated genes, the gene count of the request that
	was already made or that the dataset declares in its arguments, if any */
	getDefaultNumGenes(): number | undefined {
		if (this.mode != 'geneVariant') return this.maxNumGenes
		const maxGenes = this.topMutatedGenesArgs.maxGenes
		return typeof maxGenes == 'number' ? maxGenes : this.maxNumGenes
	}

	/** the arguments of a request of the top mutated genes: those that the menu opened with, with the state of the
	checkboxes of the quick menu, and the given number of genes */
	getTopMutatedGenesArgs(numGenes = 0): TopMutatedGenesArgs {
		const args: TopMutatedGenesArgs = { ...this.topMutatedGenesArgs }
		for (const { param, input } of this.topMutatedGenesCheckboxes) {
			const value = getCheckboxArgValue(param, input.property('checked'))
			if (value === undefined) delete args[param.id]
			else args[param.id] = value
		}
		const maxGenes = numGenes || this.getDefaultNumGenes()
		if (maxGenes !== undefined) args.maxGenes = maxGenes
		return args
	}

	async setTopGenes(numGenes = 0) {
		// let waitDiv
		// if (this.opts.showWaitMessage) {
		// 	waitDiv = this.dom.body.append('div').style('margin', '20px')
		// 	this.opts.showWaitMessage(waitDiv)
		// }

		// genes are not predefined. query to get top genes using the current cohort
		let data
		const result: CallbackArg = { geneList: [] }
		if (this.mode == 'geneVariant') {
			const body = this.getTopMutatedGenesArgs(numGenes)
			// a copy for the caller, as the vocab api adds the dataset and the filters of the app to the body
			result.topMutatedGenesArgs = { ...body }
			// XXX this is optional query!! if ds is missing then should show input ui instead
			data = await this.vocabApi.getTopMutatedGenes(body)
		} else if (this.mode == 'geneExpression') {
			const body = {
				//genome: this.vocabApi.state.vocab.genome,
				//dslabel: this.vocabApi.state.vocab.dslabel,
				maxGenes: numGenes || this.maxNumGenes
			}
			// XXX this is optional query!! if ds is missing then should show input ui instead
			data = await this.vocabApi.getTopVariablyExpressedGenes(body)
		} else {
			throw 'unknown opts.mode [geneset.js]'
		}

		if (!data) throw 'invalid server response'
		if (data.error) throw data.error

		if (!data.genes) return [] // do not throw and halt. downstream will detect no genes and handle it by showing edit ui
		//waitDiv.remove()
		//this.dom.loadingOverlay?.style('display', 'none')
		result.geneList = data.genes.map(gene => ({
			gene: typeof gene == 'string' ? gene : gene.gene
		}))
		this.callback(result)
	}
}
