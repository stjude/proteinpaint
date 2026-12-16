import type { TermSettingOpts } from './types'
import { TermSetting } from './TermSetting.ts'
import type { Term, TermWrapper, Filter } from '#types'
import { call_fillTW, get$id, fillTermWrapper } from './utils.ts'
import pm from 'picomatch'
import { copyMerge, deepEqual, sleep } from '#rx'
import { trimGvQForCache } from '#shared/terms.js'
import { select } from 'd3-selection'
import { TwRouter, QualitativeBase, NumericBase, routedTermTypes } from '#tw'
import { canQueryGvGroupset } from '../tw/geneVariant'

export const termsettingInit = opts => {
	// TODO: may convert to async-await as needed to initialize,
	// if ever an async TermSettingApi.init() static method is created
	return new TermSettingApi(opts)
}

const testClickTermDelay = 0 // 5000

/** usecase targets whose term2/term0 pill can consume a numeric term collection reduced to a
 * scalar fraction; these are the summary childTypes, which swap as the overlay mode changes
 */
const fractionOverlayTargets = new Set(['barchart', 'violin', 'boxplot', 'survival'])

/** True when this pill can consume a numeric term collection reduced to a scalar fraction, which
is what turns the fraction chooser on: see handlers/termCollectionFractionSelection.ts, and
allowsCollectionFraction() in TermTypeSearch.ts, where the mode doubles as the permission to offer
collections for a usecase that otherwise excludes them. */
export function allowsCollectionFraction(usecase: { target: string; detail?: string }): boolean {
	/* all summary childTypes, not just barchart: selecting a continuous overlay switches childType
	(see plots/summary.ts mayAdjustConfig), so the same pill is later opened with the violin/boxplot
	usecase and must still offer collections as fractions */
	if (fractionOverlayTargets.has(usecase.target)) return usecase.detail === 'term2' || usecase.detail === 'term0'
	/* a regression variable is one number per sample, which a fraction supplies; the outcome is
	excluded because it must be a dictionary term, per TermdbVocab.getRegressionData() */
	if (usecase.target === 'regression') return usecase.detail === 'independent'
	/* a scatter dot is colored by one value per sample, which a fraction supplies. Only the Color
	pill for now: the other scatter pills have not been tried with a fraction tw */
	if (usecase.target === 'sampleScatter') return usecase.detail === 'colorTW'
	return false
}

export class TermSettingApi {
	#termsetting: TermSetting
	Inner?: TermSetting
	loadingMasks: any[] = []

	constructor(opts: TermSettingOpts) {
		opts.api = this
		if (opts.loadingMasks) this.loadingMasks.push(...opts.loadingMasks)
		this.#termsetting = new TermSetting(opts)
		// to be used for test-code only
		if (opts.debug) this.Inner = this.#termsetting
	}

	async main(data: any = {}) {
		const self = this.#termsetting
		try {
			if (self.doNotHideTipInMain) {
				// single use: if true then delete
				self.doNotHideTipInMain = false
			} else {
				self.dom.tip.hide()
			}
			self.hasError = false
			delete self.error
			self.validateMainData(data)
			// TODO: use routedTermTypes.has(data.term?.type) instead of just categorical
			if (
				!data.tw &&
				(QualitativeBase.termTypes.has(data.term?.type) ||
					NumericBase.termTypes.has(data.term?.type) ||
					data.term?.type == 'termCollection')
			) {
				data.tw = await TwRouter.initRaw({ term: data.term, q: data.q }, { vocabApi: self.vocabApi })
			}
			self.tw = data.tw
			// may need original values for comparing edited settings
			self.data = data //as PillData
			// term is read-only if it comes from state, let it remain read-only
			self.term = data.term as Term
			self.q = JSON.parse(JSON.stringify(data.q)) // q{} will be altered here and must not be read-only
			if ('$id' in data) self.$id = data.$id
			if ('disable_terms' in data) self.disable_terms = data.disable_terms
			if ('filter' in data) self.filter = data.filter as Filter
			if ('activeCohort' in data) self.activeCohort = data.activeCohort
			if ('sampleCounts' in data) self.sampleCounts = data.sampleCounts
			if ('menuOptions' in data) self.opts.menuOptions = data.menuOptions
			await self.setHandler(self.term ? self.term.type : null, data.tw)
			if (data.term && self.handler && self.handler.validateQ) self.handler.validateQ(data)
			if (self.handler.postMain) await self.handler.postMain()
			if (self.opts.renderAs != 'none') self.view.updateUI()
		} catch (e) {
			self.hasError = true
			throw e
		}
	}

	async runCallback(overrideTw = null) {
		const self = this.#termsetting
		/* optional termwrapper (tw) to override attributes of self.term{} and self.q{}
		the override tw serves the "atypical" termsetting usage
		as used in snplocus block pan/zoom update in regression.results.js
		*/
		const arg: any = self.term ? { term: self.term, q: self.q, isAtomic: true } : {}
		arg.$id = '$id' in this ? this.$id : await get$id(arg)
		const otw = overrideTw ? JSON.parse(JSON.stringify(overrideTw)) : {}
		const tw = overrideTw ? copyMerge(JSON.stringify(arg), otw) : arg
		if (routedTermTypes.has(tw.term.type)) self.tw = await TwRouter.initRaw(tw, self.opts)
		if (self.opts.callback) self.opts.callback(tw)
	}

	async showTree(holder, event: MouseEvent | undefined) {
		const self = this.#termsetting
		self.dom.tip.clear()
		if (holder)
			self.dom.tip.showunder(
				holder instanceof Element ? holder : this instanceof Element ? this : self.dom.holder.node()
			)
		else self.dom.tip.show(event!.clientX, event!.clientY)
		if (!self.usecase) self.usecase = { target: 'default' }
		const termdb = await import('../termdb/app.js')
		termdb.appInit({
			holder: self.dom.tip.d,
			vocabApi: self.vocabApi,
			state: {
				activeCohort: self.activeCohort,
				termfilter: self.vocabApi.state?.termfilter,
				tree: {
					usecase: self.usecase
				}
			},
			tree: {
				disable_terms: self.disable_terms,
				termCollectionSelectionMode: allowsCollectionFraction(self.usecase) ? 'fraction' : undefined,
				click_term: async t => {
					// with renderAs 'none' there is no pill, nor its nopilldiv, pilldiv and loadingdiv
					self.dom.nopilldiv?.style('display', 'none')
					self.dom.pilldiv?.style('display', 'none')
					self.dom.loadingdiv?.text('Loading ...').style('display', 'inline-block')
					self.dom.tip.hide()
					this.toggleOptionalLoadingMasks('')
					if (testClickTermDelay) await sleep(testClickTermDelay)

					let tw
					if (t.term) tw = t as TermWrapper
					else {
						const term = t as Term
						tw = { term, q: { isAtomic: true }, isAtomic: true }
					}

					if (self.opts.customFillTw) tw = self.opts.customFillTw(tw)
					try {
						tw = await fillTermWrapper(tw, self.vocabApi, self.opts.defaultQ4fillTW)
						// tw is now furbished
					} catch (e: any) {
						if (this.isAbortError(e)) {
							self.dom.loadingdiv?.text('')
						} else {
							const msg = e.message || e.error || e
							const text = `Error loading term ${self.handler?.getPillName?.(tw.term)}: ${msg}`
							if (self.dom.loadingdiv) self.dom.loadingdiv.text(text)
							else alert(text)
						}
						self.dom.nopilldiv?.style('display', !self.term ? 'inline-block' : 'none')
						self.dom.pilldiv?.style('display', self.term ? 'block' : 'none')
						this.toggleOptionalLoadingMasks('none')
						return
					}

					self.opts.callback!(tw)
					self.dom.loadingdiv?.style('display', 'none')
					self.dom.nopilldiv?.style('display', !self.term ? 'inline-block' : 'none')
					self.dom.pilldiv?.style('display', self.term ? 'block' : 'none')
					this.toggleOptionalLoadingMasks('none')
				}
			}
		})
	}

	// TODO: move this method to TermSetting class
	showMenu(event: MouseEvent, clickedElem = null, menuHolder = null) {
		const self = this.#termsetting
		const tip = self.dom.tip
		tip.clear()
		// self.dom.holder really is set to clickedElem because
		// handler showEditMenu() use if for tip.showunder(self.dom.holder)
		if (self.opts.renderAs == 'none' && clickedElem) self.dom.holder = select(clickedElem)
		if (self.dom.holder) {
			const elem = self.dom.holder?.node()
			if (elem) tip.showunder(elem)
			else tip.show(event.clientX, event.clientY)
		}

		type opt = { label: string; callback: (f?: any) => void }
		const options: opt[] = []
		const q = self.q as any

		if (q.type == 'predefined-groupset' || q.type == 'custom-groupset') {
			// term is using groupsetting
			// should provide option to cancel it
			if (q.mode != 'binary' && self.term.type != 'geneVariant') {
				// mode=binary will never use groupsetting
				// geneVariant term can cancel groupsetting within edit menu
				options.push({ label: 'Cancel grouping', callback: () => self.actions.cancelGroupsetting() } as opt)
			}
		}

		const isFractionCollection = self.tw?.type === 'TermCollectionTWFraction'
		if (
			self.q &&
			!self.term.groupsetting?.disabled &&
			self.term.type != 'survival' &&
			pm.isMatch('edit', self.opts.menuOptions) &&
			!isFractionCollection
		) {
			// hide edit option for survival term because its showEditMenu() is disabled
			options.push({
				label: 'Edit',
				callback: async div => {
					if (self.data.editMsg) {
						div.append('div').style('margin', '10px').html(self.data.editMsg)
					} else {
						await self.handler.showEditMenu(div.append('div'))
					}
				}
			} as opt)
		}
		if (
			isFractionCollection &&
			self.q &&
			!self.term.groupsetting?.disabled &&
			pm.isMatch('edit', self.opts.menuOptions)
		) {
			options.push({
				label: 'Edit numerator/denominator',
				callback: async div => {
					await self.handler.showEditMenu(div.append('div'))
				}
			} as opt)
			options.push({
				label: 'Edit bins',
				callback: async div => {
					await (self.handler as any).showBinsEditMenu(div.append('div'))
				}
			} as opt)
		}

		if (self.term.type == 'geneVariant' && 'type' in self.q && self.q.type == 'predefined-groupset') {
			// display predefined groupsets of geneVariant term
			// for quick access
			const groupsets = self.term.groupsetting?.lst
			if (!groupsets || !groupsets.length) throw 'predefined groupsets not found'
			for (const [i, groupset] of groupsets.entries()) {
				// a region term cannot be queried for every dt, see canQueryGvGroupset(). skipped
				// rather than removed, so that i stays the index of the groupset
				if (!canQueryGvGroupset(self.term, groupset, self.vocabApi)) continue
				options.push({
					label: groupset.name,
					callback: async () => {
						const tw: any = {
							type: 'GvPredefinedGsTW',
							isAtomic: true,
							term: self.term,
							q: { type: 'predefined-groupset', predefined_groupset_idx: i, isAtomic: true }
						}
						await call_fillTW(tw, self.vocabApi)
						self.opts.callback(tw)
					}
				})
			}
		}

		if (self.term.type == 'geneVariant' && pm.isMatch('edit', self.opts.menuOptions)) {
			/* settings the user built earlier for this gene, so that one can be applied without
			rebuilding it, see remember_gvq() in client/mass/store.ts. Empty outside a mass app,
			whose store is the only one that remembers them */
			const inUse = q?.type == 'custom-groupset' ? trimGvQForCache(q) : null
			for (const entry of self.vocabApi.getGvQLst?.(self.term) || []) {
				if (inUse && deepEqual(entry.q, inUse)) continue // already applied to this pill
				options.push({
					label: `Reuse: ${entry.label}`,
					callback: async () => {
						// tw.type is derived from q.type by GvBase.fill()
						const tw: any = { isAtomic: true, term: self.term, q: { ...entry.q, isAtomic: true } }
						await call_fillTW(tw, self.vocabApi)
						self.opts.callback(tw)
					}
				})
			}
		}

		if (pm.isMatch('replace', self.opts.menuOptions)) {
			options.push({
				label: 'Replace',
				callback: (event, d) => {
					this.showTree(event, d)
				}
			} as opt)
		}

		if (pm.isMatch('remove', self.opts.menuOptions)) {
			options.push({ label: 'Remove', callback: () => self.actions.removeTerm() } as opt)
		}

		if (self.opts.customMenuOptions) options.push(...self.opts.customMenuOptions)

		if (!options.length) {
			// nothing is applicable to this term, do not show an empty menu
			// (e.g. a cox outcome that is the only survival term of the dataset: survival terms have
			// no edit menu, and "Replace" is withheld as there is no other term to replace it with)
			tip.hide()
			return
		}

		const activeMenu = menuHolder || tip.d
		activeMenu
			.selectAll('div')
			.data(options)
			.enter()
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.attr('tabindex', (d, i) => i + 1)
			.style('display', self.opts.menuLayout == 'horizontal' ? 'inline-block' : 'block')
			.text((d: opt) => d.label)
			.on('click', (event: MouseEvent, d: opt) => {
				self.dom.tip.clear()
				d.callback(self.dom.tip.d)
			})
			.on('keyup', event => {
				if (event.key == 'Enter') event.target.click()
			})

		activeMenu.select('.sja_menuoption').node()?.focus()
		//self.showFullMenu(tip.d, self.opts.menuOptions)
	}

	// TODO: move this method to TermSetting class
	showGeneSearch(clickedElem: Element | null, event: MouseEvent) {
		const self = this.#termsetting
		self.dom.tip.clear()
		if (clickedElem)
			self.dom.tip.showunder(
				clickedElem instanceof Element ? clickedElem : this instanceof Element ? this : self.dom.holder.node()
			)
		else self.dom.tip.show(event.clientX, event.clientY)

		const selectedGenes = new Set()
		const searchDiv = self.dom.tip.d.append('div').style('padding', '5px')
		const label = searchDiv.append('label')
		label.append('span').text('Search: ')
		const input = label
			.append('input')
			.attr('type', 'text')
			.on('input', async () => {
				const str = input.property('value')
				const cohortStr = self.opts.vocabApi.termdbConfig.selectCohort.values[self.activeCohort || 0].keys
					.slice()
					.sort()
					.join(',')

				try {
					const results = !str ? { lst: [] } : await self.vocabApi.findTerm(str, cohortStr, self.usecase as any, 'gene')
					resultsDiv.selectAll('*').remove()
					resultsDiv
						.selectAll('div')
						.data(results.lst.filter((g: any) => !selectedGenes.has(g)))
						.enter()
						.append('div')
						.attr('class', 'ts_pill sja_filter_tag_btn sja_tree_click_term')
						.style('display', 'block')
						.style('margin', '2px 3px')
						.style('width', 'fit-content')
						.text((gene: any) => gene.name)
						.on('click', async (gene: any) => {
							self.dom.tip.hide()
							this.runCallback({
								term: {
									name: gene.name,
									type: 'geneVariant'
								},
								q: {
									exclude: []
								}
							} as any) // TODO: fix type
						})
				} catch (e) {
					alert('Search error: ' + e)
				}
			})

		const resultsDiv = self.dom.tip.d
			.append('div')
			.style('margin', '5px')
			.style('padding-left', '5px')
			.style('border-left', '2px solid #ccc')
	}

	hasError() {
		return this.#termsetting.hasError
	}

	validateQ(d /*: PillData*/) {
		const self = this.#termsetting
		if (!self.handler?.validateQ) return
		try {
			self.handler.validateQ(d)
		} catch (e) {
			this.#termsetting.hasError = true
			throw e
		}
	}

	toggleOptionalLoadingMasks(display = '') {
		if (!this.loadingMasks) return
		for (const m of this.loadingMasks) {
			m.style('display', display || '')
		}
	}

	isAbortError(e) {
		if (e instanceof DOMException) return e.name === 'AbortError'
		if (typeof e === 'object' && e !== null && e.name === 'AbortError') return true
		if (typeof e == 'string') return e.includes('stale sequenceId') || e.includes('AbortError')
		return false
	}

	destroy() {
		this.#termsetting.destroy()
	}
}
