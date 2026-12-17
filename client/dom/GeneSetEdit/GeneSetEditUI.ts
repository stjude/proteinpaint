import { addGeneSearchbox } from '../genesearch.ts'
import { Menu } from '#dom'
import { select } from 'd3-selection'
import { mclass, dt2color, dt2label } from '#shared/common.js'
import type { Button, Div, Elem } from '../../types/d3'
import type { ClientGenome } from '../../types/clientGenome'
import { type GeneArgumentEntry, TermTypes } from '#types'
import { GenesMenu } from './GenesMenu'
import { addButton } from './addButton.ts'
import {
	getTopMutatedGenesParams,
	getUndeclaredTopMutatedGenesArgs,
	type TopMutatedGenesArgs
} from './topMutatedGenesArgs.ts'

export type API = {
	dom: {
		holder: Div
		/** text links above the gene holding div
		 * Opens a menu to select genes from different datasets
		 */
		textControlDiv: Div
		/** The defaultMenu contains the gene search, MSigDb options, and gene list/text box.
		 * In the GeneSetUIwithTabs child class, it is rendered below the radio button for
		 * 'Custom Menu'
		 * */
		defaultMenu: Div
		/** on click clears the gene holding div */
		clearBtn: Button
		/** on click populates the geneHoldingDiv with original gene list */
		restoreBtn: Button | null
		/** gene holding area, shows bunch of gene buttons pending submission */
		geneHoldingDiv: Div
		/** legend area, to show available stats legend on genes */
		statLegendDiv: Div
		/** Submit button */
		submitBtn: Button
	}
	/** originally .params and split into two
	 * Derived from termdbConfig.queries.topMutatedGenes.arguments
	 * input for the param is add in the gene set menu
	 */
	topMutatedGenesParams: { param: GeneArgumentEntry; input?: any }[]
	/** Derived from termdbConfig.queries.topVariablyExpressedGenes.arguments
	 * input for the param is add in the gene set menu
	 */
	topVariablyExpressedGenesParams: { param: GeneArgumentEntry; input?: any }[]
	/** while rendering each gene button, if gene stat is available,
	 * it records color and labels for each color,
	 * to be shown in statLegendDiv */
	statColor2label: Map<string, any>
	/** destory the original menu (i.e. tip == opts.holder) */
	destroy: () => void
}

export type Gene = {
	gene: string
	mutationStat?: { class: string; count: number; dt?: number }[]
}

export type CallbackArg = {
	geneList: Gene[]
	/** optional, gene set name */
	name?: string
	/** the arguments of the request of the top mutated genes that was made in this menu, if one was made: a caller
	 * can keep them, to give them as GeneSetEditArg.topMutatedGenesArgs when it opens the menu for this gene list again */
	topMutatedGenesArgs?: TopMutatedGenesArgs
}

/** optional instruction to add new button(s) and pull in gene sets by custom-designed means.
 * used by gdc oncomatrix react wrapper to call the GFF gene set modal */
export type CustomInputs = {
	/** button name */
	label: string
	/** Change button display based on caller logic */
	getDisplayStyle?: () => void
	/** callback to trigger upon clicking this button. should show some ui to collect
	 * gene names and bring them into holding box */
	showInput: (arg: any) => void
}[]

export type GeneSetEditArg = {
	holder: Elem
	genome: ClientGenome
	/** Optional: If provided, allow to load top variably mutated ('geneVariant') or
	 * expressed genes ('geneExpression'). If not provided, only allow to add genes manually
	 * later can be union of multiple mode strings */
	mode?: 'geneVariant' | 'geneExpression'
	/** Minimum number of genes to return in the callback */
	minNumGenes?: number
	/** Maximum number of genes allowed in gene set */
	maxNumGenes?: number
	/** What to do with the genes returned */
	callback: (arg: CallbackArg) => void
	/** passed termdb instance */
	vocabApi: any
	/** List of genes returned by the callback */
	geneList?: Gene[]
	/** Title appearing above the UI */
	titleText?: string
	customInputs?: CustomInputs
	/** Pass the genes available to be used by the caller. When not in the limited
	 * list, genes will appear with a strikethrough */
	limitedGenesList?: string[]
	/** show the terms in the order of input*/
	termsAsListed?: boolean
	/** show input for geneset name */
	nameInput?: boolean
	backBtn?: {
		target: string
		callback: () => void
	}
	hideDefaultMenu?: boolean
	/** the arguments of a request of the top mutated genes that was already made for the gene list, such as that of a
	 * premade plot. The menu of the top mutated genes opens with these values, instead of the default values that the
	 * dataset declares in queries.topMutatedGenes.arguments */
	topMutatedGenesArgs?: TopMutatedGenesArgs
}

export type MenuListEntry = {
	/** Label shown, either on the button or link */
	label: string
	/** For buttons, set display per condition(s) */
	getDisplayStyle?: () => string
	callback: (f?: any) => void
	/** Element tagname. If button, uses addButton to create elem */
	tagName?: string
	isPreset?: boolean
	testid?: string
}

export class GeneSetEditUI {
	holder: Elem
	genome: ClientGenome
	callback: (arg: CallbackArg) => void
	/** termdb */
	vocabApi: any
	tip2: Menu
	origLst: Gene[]
	origNames: string
	api: API
	geneSearch: any //cheating
	/** Objects detailing the menus to create above the api.dom.geneHoldingDiv as clickable links  */
	menuList: MenuListEntry[]
	mode?: 'geneVariant' | 'geneExpression'
	minNumGenes?: number
	maxNumGenes?: number
	updateName: boolean // whether to update gene set name upon user input
	nameInput?: any
	geneList: Gene[]
	titleText?: string
	customInputs?: CustomInputs
	limitedGenesList?: string[]
	termsAsListed?: boolean
	msigClickTerm?: (term: any) => void
	/** the arguments of the request of the top mutated genes that was made in this menu, if one was made */
	topMutatedGenesRequest?: TopMutatedGenesArgs
	/** the arguments of GeneSetEditArg.topMutatedGenesArgs that the dataset does not declare, so that the menu of the
	 * top mutated genes has no input for them: a request of this menu has them as they are */
	undeclaredTopMutatedGenesArgs: TopMutatedGenesArgs = {}

	constructor(opts: GeneSetEditArg) {
		this.holder = opts.holder
		this.genome = opts.genome
		this.callback = opts.callback
		this.vocabApi = opts.vocabApi
		this.termsAsListed = opts.termsAsListed
		this.customInputs = opts.customInputs
		this.geneList = structuredClone(opts.geneList || [])
		const parent_menu = opts.holder?.node()?.closest('.sja_menu_div') || opts.holder.node()
		this.tip2 = new Menu({ padding: '0px', parent_menu, test: 'test' })
		this.updateName = true
		this.minNumGenes = opts.minNumGenes || 0
		if ('maxNumGenes' in opts) this.maxNumGenes = opts.maxNumGenes
		if ('mode' in opts) this.mode = opts.mode
		if ('titleText' in opts) this.titleText = opts.titleText
		this.origLst = structuredClone(this.geneList)
		this.origNames = opts.termsAsListed
			? JSON.stringify(this.geneList.map(t => t.gene))
			: JSON.stringify(this.geneList.map(t => t.gene).sort())

		this.menuList = []
		if (opts.limitedGenesList) this.limitedGenesList = opts.limitedGenesList
		const dom = this.getDom(opts)

		this.api = {
			dom,
			topMutatedGenesParams: [],
			topVariablyExpressedGenesParams: [],
			statColor2label: new Map(),
			destroy: () => {
				this.tip2.destroy()
				opts.holder.remove()
			}
		}
		this.getParams(opts.topMutatedGenesArgs)
		this.createMenuList()
		this.renderTextControls(this.api.dom.textControlDiv)
		this.renderGenes()
	}

	getDom(opts) {
		this.holder.selectAll('*').remove()
		const div = this.holder.append('div')

		if (this.titleText) {
			div.append('div').style('margin-bottom', '10px').html(this.titleText)
		}

		const defaultMenu = div
			.append('div')
			.attr('class', 'sja_genesetinput')
			// prevent flicker when GeneSetEditUIwithTabs() calls this super()
			// and immediately hides the rendered default menu
			.style('display', opts.hideDefaultMenu ? 'none' : '')
			.style('padding', '5px')
		const headerDiv = defaultMenu.append('div')
		const label = headerDiv.append('label')
		label.append('span').html('Search')
		const row = label
			.append('div')
			.style('display', 'inline-flex')
			.style('align-items', 'center')
			.style('margin', '8px 0px -5px 0px')

		// a holder to render optional buttons
		const controlDiv = headerDiv
			.append('div')
			.style('display', 'inline-flex')
			.style('align-items', 'center')
			.style('float', 'right')
			.style('gap', '5px')

		const addGene = this.addGene.bind(this)
		this.geneSearch = addGeneSearchbox({
			testid: 'sjpp-geneSetEditUi-geneSearchInput',
			tip: this.tip2,
			genome: this.genome,
			row,
			searchOnly: 'genes',
			callback: addGene,
			hideHelp: true,
			focusOff: true
		})

		if (opts.nameInput) {
			// display input for geneset name
			const nameDiv = row.append('div').style('margin-left', '10px')
			nameDiv.append('span').text('Name')
			this.nameInput = nameDiv
				.append('input')
				.attr('data-testid', 'sja_genesetinput_name')
				.attr('type', 'text')
				.style('width', '150px')
		}

		return {
			holder: div,
			defaultMenu,
			textControlDiv: controlDiv.append('div'),
			clearBtn: addButton({
				div: controlDiv,
				text: 'Clear',
				disabled: !this.geneList?.length,
				callback: () => {
					this.geneList = []
					this.updateName = true
					this.renderGenes()
				}
			}),
			restoreBtn: this.geneList?.length
				? addButton({
						div: controlDiv,
						disabled: true,
						text: 'Restore',
						callback: () => {
							this.geneList = this.origLst
							this.renderGenes()
						}
				  })
				: null,
			geneHoldingDiv: this.renderGeneHoldingDiv(defaultMenu),
			statLegendDiv: div.append('div'),
			submitBtn: addButton({
				div: defaultMenu.append('div').style('margin-top', '10px'),
				testid: 'sjpp-genesetedit-submitbtn',
				text: 'Submit',
				disabled: !this.geneList?.length,
				callback: () => {
					if (this.maxNumGenes && this.geneList.length > this.maxNumGenes) {
						window.alert(
							`Gene set size (${this.geneList.length} genes) exceeds the allowed limit (${this.maxNumGenes} genes).`
						)
						return
					}
					this.api.dom.submitBtn.property('disabled', true).text('Loading...') // to prevent repeated clicking and triggering callback. when this ui is used in geneVariant tw edit, it can keep showing a while after user clicks btn thus this fix is needed
					const result: CallbackArg = { geneList: this.geneList }
					if (this.nameInput) result.name = this.nameInput.property('value')
					if (this.topMutatedGenesRequest) result.topMutatedGenesArgs = this.topMutatedGenesRequest
					this.callback(result)
				}
			})
		}
	}

	getParams(topMutatedGenesArgs?: TopMutatedGenesArgs) {
		if (this.mode == TermTypes.GENE_VARIANT) {
			// a dataset may declare no argument, or not each argument of a request that was already made
			const params = this.vocabApi.termdbConfig?.queries?.topMutatedGenes?.arguments || []
			for (const param of getTopMutatedGenesParams(params, topMutatedGenesArgs))
				this.api.topMutatedGenesParams.push({ param })
			this.undeclaredTopMutatedGenesArgs = getUndeclaredTopMutatedGenesArgs(params, topMutatedGenesArgs)
		}
		if (this.mode == TermTypes.GENE_EXPRESSION && this.vocabApi.termdbConfig?.queries?.topVariablyExpressedGenes) {
			if (this.vocabApi.termdbConfig.queries.topVariablyExpressedGenes.arguments) {
				for (const param of this.vocabApi.termdbConfig.queries.topVariablyExpressedGenes.arguments) {
					if (param.type == 'radio' && (!param.options || param.options.length == 0))
						throw 'Radio button must have options'
					this.api.topVariablyExpressedGenesParams.push({ param })
				}
			}
		}
	}

	baseGeneMenuArgs(arr) {
		arr = this.removeDuplicates(arr)
		return {
			tip: this.tip2,
			genome: this.genome,
			params: arr,
			addOptionalParams: ({ param, input }) => {
				arr.push({ param, input })
			}
		}
	}

	removeDuplicates(arr) {
		for (const param of arr) {
			if (param.param?.options) {
				param.param.options.forEach(opt => {
					if (!opt.id) return
					const i = arr.findIndex(i => i.param.id == opt.id)
					if (i != -1) arr.splice(i, 1)
				})
			}
		}
		return arr
	}

	createMenuList() {
		if (this.api?.topMutatedGenesParams.length > 0) {
			this.menuList.push({
				label: 'Top mutated genes',
				callback: async (event: Event) => {
					this.tip2.clear().showunder(event.target)
					const callback = async () => {
						const args = { ...this.undeclaredTopMutatedGenesArgs }
						this.getInputs(this.api.topMutatedGenesParams, args)
						// a copy for the caller, as the vocab api adds the dataset and the filters of the app to the args
						this.topMutatedGenesRequest = { ...args }
						const result = await this.vocabApi.getTopMutatedGenes(args)
						this.geneList = []
						this.geneList.push(...result.genes)
						this.renderGenes()
					}
					const menuArgs = Object.assign(this.baseGeneMenuArgs(this.api.topMutatedGenesParams), { callback })
					new GenesMenu(menuArgs)
				}
			})
		}
		if (this.api?.topVariablyExpressedGenesParams.length > 0) {
			this.menuList.push({
				label: 'Top variably expressed genes',
				callback: (event: Event) => {
					/** Create a copy to avoid mutating the args in the state */
					const copy = structuredClone(this.api.topVariablyExpressedGenesParams)
					copy
						.filter(p => p.param.type == 'radio' && p.param?.options)
						.forEach(p => {
							//Sets the default value of the radio button to the first option
							//for top VE args, it will always be a string
							if (typeof p.param.options![0].value === 'string') {
								p.param.value = { type: p.param.options![0].value, value: null }
							} else {
								console.error(`Unexpected radio button value type: ${typeof p.param.options![0].value}`)
							}
						})
					this.tip2.clear().showunder(event.target)
					const callback = async () => {
						const args: any = {}
						this.getInputs(copy, args)
						const result = await this.vocabApi.getTopVariablyExpressedGenes(args)

						this.geneList = []
						if (result.genes) {
							for (const gene of result.genes) this.geneList.push({ gene })
						}
						this.renderGenes()
					}

					const menuArgs = Object.assign(this.baseGeneMenuArgs(copy), { callback })
					new GenesMenu(menuArgs)
				}
			})
		}
		if (this.genome?.termdbs?.msigdb) {
			for (const key in this.genome.termdbs) {
				const tdb = this.genome.termdbs[key]
				this.menuList.push({
					label: `${tdb.label} gene set`,
					callback: event => this.showMSigDbTree(event, key),
					isPreset: true,
					testid: `sjpp-geneSetEditUi-${key}`
				})
			}
		}
		if (this.customInputs) {
			for (const btn of this.customInputs) {
				const opts = {
					label: btn.label,
					callback: () => {
						btn.showInput({
							callback: ({ geneList }) => {
								this.geneList = geneList
								this.renderGenes()
							}
						})
					},
					tagName: 'button'
				} as any
				if (btn.getDisplayStyle) opts.getDisplayStyle = btn.getDisplayStyle
				this.menuList.push(opts)
			}
		}
	}

	async showMSigDbTree(event, key) {
		this.tip2.clear().showunder(event.target) //this.api.dom.textControlDiv.node()!)
		const termdb = await import('../../termdb/app.js')
		termdb.appInit({
			holder: this.tip2.d,
			state: {
				dslabel: key,
				genome: this.genome.name,
				nav: {
					header_mode: 'search_only'
				}
			},
			tree: {
				click_term:
					this.msigClickTerm ||
					(term => {
						this.geneList = []
						const geneset = term._geneset
						if (geneset) {
							for (const gene of geneset) this.geneList.push({ gene: gene.symbol })
							this.renderGenes(term.name)
							// disable name update to retain msigdb gene set name
							// when user modifies gene set
							this.updateName = false
						}
						this.tip2.hide()
						this.api.dom.submitBtn.node()!.focus()
					})
			}
		})
	}

	renderTextControls(div: Div, includeFilter?: (m: MenuListEntry) => boolean) {
		for (const menu of this.menuList) {
			if (includeFilter && !includeFilter(menu)) continue
			if (menu.tagName == 'button')
				addButton({
					div,
					text: menu.label,
					getDisplayStyle: menu.getDisplayStyle || (() => ''),
					callback: menu.callback,
					testid: menu.testid
				})
			else {
				div
					.append('a')
					.attr('data-testid', menu.testid || null)
					.style('text-decoration', 'underline')
					.style('padding', '0px 10px')
					.style('color', 'black')
					.html(`${menu.label} &#9660;`)
					.on('click', async (event: Event) => {
						await menu.callback(event)
					})
			}
		}
	}

	/** Get the input value for the entire menu */
	getInputs(arr, args) {
		for (const { param, input } of arr) {
			if (param.parentId) {
				const parent = arr.find(i => i.param.id == param.parentId)
				//Parents are always checkboxes/boolean
				//Do not include submenu inputs in the request if not checked
				if (!parent || !parent.input.node().checked) return
			}
			const id = input.attr('id')
			args[id] = this.getInputValue({ param, input })
		}
	}

	/** Get value for single input based on type */
	getInputValue({ param, input }) {
		if (param.type == 'radio') return param.value
		const value = input.node().value
		if (input.attr('type') == 'number') return Number(value)
		if (input.attr('type') == 'checkbox') {
			if (param.type == 'string') return input.node().checked ? param.value : ''
			if (param.type == 'boolean') return input.node().checked ? 1 : 0
		}
	}

	renderGeneHoldingDiv(div: Div) {
		return div
			.append('div')
			.append('div')
			.style('display', 'flex')
			.style('flex-wrap', 'wrap')
			.style('gap', '5px')
			.style('min-height', '20px')
			.style('border', 'solid 1px #aaa')
			.style('margin', '15px 0px')
			.style('padding', '6px 2px')
			.style('min-height', '30px')
	}

	renderStatLegend() {
		if (!this.api.statColor2label || this.api.statColor2label.size == 0) {
			// no legend to display
			this.api.dom.statLegendDiv.style('display', 'none')
			return
		}
		this.api.dom.statLegendDiv.style('display', 'block').selectAll('*').remove()
		for (const [c, n] of this.api.statColor2label) {
			this.api.dom.statLegendDiv
				.append('div')
				.style('display', 'inline-block')
				.style('width', '12px')
				.style('height', '12px')
				.style('background-color', c)
			this.api.dom.statLegendDiv.append('span').html(` ${n} &nbsp;&nbsp;`)
		}
		return this.api.dom.statLegendDiv
	}

	/** Functions supporting adding/removing genes from the geneHoldingDiv */
	addGene() {
		if (this.geneSearch.geneSymbol) {
			const gene = this.geneSearch.geneSymbol
			for (const item of this.geneList) {
				if (item.gene == gene) {
					window.alert(`The gene ${gene} has already been added`)
					return
				}
			}
			if (gene) this.geneList.push({ gene })
		} else if (this.geneSearch.genes) {
			const newGenes: Gene[] = []
			const duplicates: string[] = []

			for (const geneObj of this.geneSearch.genes) {
				const geneName = geneObj.geneSymbol
				const isDuplicate = this.geneList.some(item => item.gene === geneName)
				if (isDuplicate) {
					duplicates.push(geneName)
				} else {
					newGenes.push({ gene: geneName })
				}
			}

			if (newGenes.length > 0) {
				this.geneList.push(...newGenes)
			}

			if (duplicates.length > 0) {
				window.alert(`The following genes were already added and skipped: ${duplicates.join(', ')}`)
			}
		}
		this.renderGenes()
	}

	renderGenes(geneSetName?: string) {
		this.api.dom.geneHoldingDiv.selectAll('*').remove()

		const renderGene = this.renderGene.bind(this)
		const deleteGene = this.deleteGene.bind(this)

		this.api.dom.geneHoldingDiv
			.selectAll('div')
			.data(this.geneList || [])
			.enter()
			.append('div')
			.attr('aria-label', 'Click to delete')
			.attr('class', 'sja_menuoption')
			.attr('data-testid', `sjpp-delete-gene-option`)
			.attr('tabindex', 0)
			.style('position', 'relative')
			.style('display', 'inline-block')
			.style('padding', '5px 16px 5px 9px')
			.style('margin-left', '5px')
			.each(function (this: any, gene) {
				const div = select(this).style('border-radius', '5px')
				renderGene(div, gene)
				div.on('click', () => deleteGene(gene))
			})
			// .on('click', deleteGene)
			.on('mouseover', function (event) {
				const div = select(event.target)
				div
					.append('div')
					.style('margin-left', '4px')
					.classed('sjpp_deletebt', true)
					.style('display', 'inline-block')
					.style('position', 'absolute')
					.style('right', '0px')
					.style('top', '0px')

					.style('transform', 'scale(0.6)')
					.style('pointer-events', 'none')
					.html(
						`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="#000" class="bi bi-x-lg" viewBox="0 0 16 16">
                <path stroke='#f00' d="M2.146 2.854a.5.5 0 1 1 .708-.708L8 7.293l5.146-5.147a.5.5 0 0 1 .708.708L8.707 8l5.147 5.146a.5.5 0 0 1-.708.708L8 8.707l-5.146 5.147a.5.5 0 0 1-.708-.708L7.293 8 2.146 2.854Z"/>
                </svg>`
					)
			})
			.on('mouseout', function (event) {
				select(event.target).select('.sjpp_deletebt').remove()
			})
			.on('focus', event => {
				event.target.dispatchEvent(new PointerEvent('mouseover'))
			})
			.on('blur', event => {
				event.target.dispatchEvent(new PointerEvent('mouseout'))
			})
			.on('keyup', event => {
				if (event.key == 'Enter') event.target.click()
			})

		this.renderStatLegend() // api.statColor2label has been accumulated if available

		if (this.nameInput && this.updateName) {
			this.nameInput.property('value', geneSetName || this.geneList.map(g => g.gene).join(', '))
		}

		this.api.dom.clearBtn.property('disabled', !this.geneList?.length)
		const hasChanged =
			this.origNames !==
			(this.termsAsListed
				? JSON.stringify(this.geneList.map(t => t.gene))
				: JSON.stringify(this.geneList.map(t => t.gene).sort()))
		this.api.dom.restoreBtn?.property('disabled', !hasChanged)
		// disable submit button when gene list not changed or is empty in expression mode
		this.api.dom.submitBtn.property(
			'disabled',
			!hasChanged || (this.minNumGenes && this.geneList?.length < this.minNumGenes) || !this.geneList?.length
		)
		if (hasChanged) this.api.dom.submitBtn!.node()!.focus()
	}

	renderGene(div: Div, gene: Gene) {
		let notInList = false
		//Check if list is present, then run check
		if (this.limitedGenesList && !this.limitedGenesList?.includes(gene.gene)) {
			notInList = true
		}
		if (gene.mutationStat) {
			div.style('text-decoration', notInList ? 'line-through' : '').html(`${gene.gene}&nbsp;&nbsp;`)
			for (const m of gene.mutationStat) {
				// m is {class,count} or {dt,count}; if class is given, bgcolor is determined by class; otherwise by dt and logicis  a bit shaky now (may
				let bgcolor: string
				/** bg and text color of gene button
				 * default is black
				 */
				let textcolor = 'black'
				if ('class' in m) {
					if (!mclass[m.class]) throw 'invalid stat class'
					bgcolor = mclass[m.class].color
					this.api.statColor2label.set(bgcolor, mclass[m.class].label)
				} else if ('dt' in m) {
					if (!dt2color[m['dt']]) throw 'invalid stat dt'
					bgcolor = dt2color[m['dt']]
					textcolor = 'white' // hardcode it for now
					this.api.statColor2label.set(bgcolor, dt2label[m['dt']])
				} else {
					throw 'stat missing dt/class'
				}
				div
					.insert('span')
					.style('font-size', '.7em')
					.style('background-color', bgcolor)
					.style('padding', '1px 2px')
					.style('color', textcolor)
					.text(m.count)
			}
			/* enable different types of gene stats this way
		} else if(gene.expStat) {
		*/
		} else {
			div
				.insert('div')
				.style('display', 'inline-block')
				.style('text-decoration', notInList ? 'line-through' : '')
				.html(gene.gene)
		}
	}

	deleteGene(d: Gene) {
		const i = this.geneList.findIndex(g => g.gene === d.gene)
		if (i != -1) {
			this.geneList.splice(i, 1)
			this.renderGenes()
		}
	}
}
