import { Menu, renderTable, type TableRow, getChartTitle, escapeHtml, table2col } from '#dom'
// import { dofetch3 } from '#common/dofetch'
import { mclass } from '#shared/common.js'
// import { /*newpane,*/ export_data } from '#src/client'
import {
	filterJoin,
	getFilterItemByTag,
	isGlobalFilterDisabled,
	joinToFilterUiRoot,
	/*getNormalRoot,*/ findItemByTermId /*normalizeProps*/
} from '#filter'
import { rgb } from 'd3-color'
import { create } from 'd3-selection'
import { roundValueAuto } from '#shared/roundValue.js'
import { isNumericTw, getGvQueryKey, getGvQueryRegion } from '#shared/terms.js'
import { isFractionTw, getFractionTvsTerm } from '#shared/termCollection.js'
import { negateTermLabel } from './barchart'
import {
	getGroupFilterEntry,
	getGvGroupFilterEntry,
	getGroupFilterOfConditions,
	addNewGroup,
	isGroupsDisabled
} from '#mass/groups'
import { getCurrentCohortChartTypes } from '#mass/charts'
import {
	getSampleNameDisplay,
	getSampleNameLink,
	getSampleNameCell,
	getSampleAliasCell,
	hasSampleAlias,
	sampleAliasLabel,
	openSampleView
} from '#plots/sampleView/sampleName.ts'

/* an option in the bar click menu */
type MenuOption = {
	label: string
	testId?: string
	callback: (self, tvslst) => void | Promise<void>
}

export default function getHandlers(self) {
	const tip = new Menu({ padding: '5px' })
	self.dom.tip = tip
	const s = self.settings

	return {
		chart: {
			title(chart) {
				return getChartTitle(self.config, chart.chartId)
			}
		},
		svg: {
			mouseout: () => {
				tip.hide()
			}
		},
		series: {
			mouseover(event, d) {
				event.stopPropagation()
				const hasOverlay = self.config.term2 || self.hasMultiCategoryKeys || self.hasMembershipOverlay
				let percent = hasOverlay ? (d.total / d.seriesTotal) * 100 : (d.seriesTotal / d.chartTotal) * 100
				percent = parseFloat(percent.toFixed(1))
				const t2 = self.config.term2 && self.config.term2.term
				const uiLabels = self.config.controlLabels || self.app.vocabApi.termdbConfig.uiLabels
				tip.clear()
				const table = table2col({ holder: tip.d })
				addTermValueRows(table, self, d)
				table.addRow(`#${uiLabels.Samples || 'Individuals'}`, d.total)
				table.addRow('percent', `${percent}%`)

				//mouse-over p-value and 2x2 table
				if (t2) {
					const pvalue = d.groupPvalues?.term2tests?.find(x => x.term2id === d.dataId).pvalue
					const term1Label = d.groupPvalues.term1Label
					const term2Label = d.groupPvalues.term2tests.find(x => x.term2id === d.dataId).term2Label
					const tableValues = d.groupPvalues.term2tests.find(x => x.term2id === d.dataId).tableValues
					const skipped = d.groupPvalues.term2tests.find(x => x.term2id === d.dataId).skipped

					// when term1 has only 2 categories, Row2 would be the other category instead of "not Row1"
					const negateTerm1Label = !(
						self.settings.cols.length - self.settings.exclude.cols.length == 2 &&
						self.chartsData.tests[d.chartId].length == 2
					)
						? negateTermLabel(term1Label)
						: self.chartsData.tests[d.chartId][0].term1Label == term1Label
						? self.chartsData.tests[d.chartId][1].term1Label
						: self.chartsData.tests[d.chartId][0].term1Label

					let negateTerm2Label = negateTermLabel(term2Label)
					if (self.settings.rows.length - self.settings.exclude.rows.length == 2) {
						// when term2 has only 2 visible categories, Col2 would be the other category instead of "not Col1"
						const visibleTerm2CatsKeys = self.settings.rows.filter(row => !self.settings.exclude.rows.includes(row))
						const visibleTerm2Labels = visibleTerm2CatsKeys
							.map(catK => self.config.term2?.term?.values?.[catK]?.label)
							.filter(x => x != undefined)
						if (visibleTerm2Labels?.length == 2)
							negateTerm2Label = visibleTerm2Labels[0] == term2Label ? visibleTerm2Labels[1] : visibleTerm2Labels[0]
					}

					//Only show the p-value and 2x2 table in tooltip
					//when the user enabled association tests
					//from control panel
					if (self.settings.showAssociationTests) {
						table.addRow(
							'p-value',
							skipped ? 'N/A' : pvalue > 1e-4 ? Number(pvalue.toFixed(4)) : roundValueAuto(Number(pvalue))
						)
						renderContingencyTable(tip.d, [
							['', term2Label, negateTerm2Label],
							[term1Label, tableValues.R1C1, tableValues.R1C2],
							[negateTerm1Label, tableValues.R2C1, tableValues.R2C2]
						])
					}
				}
				tip.show(event.clientX, event.clientY)
			},
			mouseout: () => {
				tip.hide()
			},
			rectFill(d) {
				return d.color
			},
			strokeFill(d) {
				const rgbColor = rgb(d.color)
				const stroke = rgbColor.toString() == rgb('white').toString() ? rgbColor.darker() : rgbColor
				return stroke
			},
			click: self.opts.bar_click_override
				? (event, d) => self.opts.bar_click_override(getTermValues(d, self))
				: (event, d) => handle_click(event, self, d)
		},
		barLabel: {
			text: d => {
				return 'label' in d
					? d.label
					: self.config.term.values && 'id' in d && d.id in self.config.term.values
					? self.config.term.values[d.id].label
					: d
			},
			click: self.opts.bar_click_override
				? (event, d) => self.opts.bar_click_override(getTermValues(d, self))
				: (event, d) => handle_click(event, self, d),
			mouseover: event => {
				event.stopPropagation()
			},
			mouseout: () => {
				tip.hide()
			}
		},
		legend: {
			onColorClick: e => handleLegendClick(e.target, self),
			click: e => handleLegendClick(e.target, self),
			mouseover: event => {
				event.stopPropagation()
				const d = event.target.__data__
				if (d === undefined) return
				if (d.isHidden) tip.show(event.clientX, event.clientY).d.html('Click to unhide bar')
			},
			mouseout: () => {
				tip.hide()
			}
		},
		yAxis: {
			text: visibleTotal => {
				const type = self.sampleType?.plural_name || 'samples'
				const term = self.config.term
				if (s.orientation == 'vertical') {
					// Do not show the sum of serieses as (n=...) when serieses are 'Sub-condition', 'Most recent grade' or 'Any grade'
					// because a patient could have multiple 'Sub-condition', 'Most recent grade' or 'Any grade', and as a result could
					// be counted multiple times.
					return s.unit == 'pct'
						? `% of ${type}`
						: `# of ${type} ` +
								(term.q.bar_by_children || term.q.value_by_most_recent || term.q.value_by_computable_grade
									? ''
									: `(n=${visibleTotal})`)
				} else {
					return term.q.bar_by_children
						? 'Sub-condition'
						: term.q.value_by_max_grade
						? 'Maximum grade'
						: term.q.value_by_most_recent
						? 'Most recent grade'
						: term.q.value_by_computable_grade
						? 'Any grade'
						: term.type == 'categorical' || !term.unit
						? ''
						: term.unit
				}
			}
		},
		xAxis: {
			text: visibleTotal => {
				const type = self.sampleType?.plural_name || 'samples'
				const term = self.config.term
				if (s.orientation == 'vertical') {
					return term.q.bar_by_children
						? 'Sub-condition'
						: term.q.value_by_max_grade
						? 'Maximum grade'
						: term.q.value_by_most_recent
						? 'Most recent grade'
						: term.q.value_by_computable_grade
						? 'Any grade'
						: term.type == 'categorical' || !term.unit
						? ''
						: term.unit
				} else {
					// Do not show the sum of serieses as (n=...) when serieses are 'Sub-condition', 'Most recent grade' or 'Any grade'
					// because a patient could have multiple 'Sub-condition', 'Most recent grade' or 'Any grade', and as a result could
					// be counted multiple times.
					return s.unit == 'pct'
						? `% of ${type}`
						: `# of ${type} ` +
								(term.q.bar_by_children || term.q.value_by_most_recent || term.q.value_by_computable_grade
									? ''
									: `(n=${visibleTotal})`)
				}
			}
		}
	}
}

function handleColorClick(d, self, color) {
	const termNum = d.type == 'col' ? 'term' : 'term2'
	const term = self.config[termNum]
	let dataId = d.dataId
	if (term.term.values && !term.term.values?.[dataId])
		for (const [key, value] of Object.entries(term.term.values)) if ((value as any).label == d.dataId) dataId = key
	if (term.term.values?.[dataId]) term.term.values[dataId].color = color
	if (term.term.type == 'geneVariant') {
		let groupset
		if (term.q.type == 'predefined-groupset') {
			groupset = term.term.groupsetting.lst[term.q.predefined_groupset_idx]
		} else if (term.q.type == 'custom-groupset') {
			groupset = term.q.customset
		} else {
			throw 'unexpected q.type'
		}
		const group = groupset.groups.find(g => g.name == d.dataId)
		if (!group) throw 'group not found'
		group.color = color
		term.q.type = 'custom-groupset'
		term.q.customset = groupset
	}
	let binColored = null
	if (self.bins[2].length > 0) {
		//term index: term0: 0, term: 1, term2: 2
		const binMatched = self.bins[2].find(bin => bin.label == d.dataId)
		if (binMatched) {
			binMatched.color = color
			binColored = self.bins[2]
		}
	}
	self.app.dispatch({
		type: 'plot_edit',
		id: self.id,
		config: {
			[termNum]: {
				$id: term.$id,
				id: term.id,
				isAtomic: true,
				term: term.term,
				q: getUpdatedQfromClick(d, term, d.isHidden, binColored)
			}
		}
	})
}

function handleLegendClick(target, self) {
	const d = target.__data__
	if (d === undefined) return
	if (!('type' in d)) return
	// overlay rows from a synthetic overlay (no term2, e.g. membership multivalue
	// or termCollection) have no term2.q to store hide/color edits in
	if (d.type == 'row' && !self.config.term2) return
	const termNum = d.type == 'col' ? 'term' : 'term2'
	const term = self.config[termNum]
	const isHidden =
		'isHidden' in d
			? !d.isHidden
			: !(term.q && term.q.hiddenValues && term.q.hiddenValues['dataId' in d ? d.dataId : d.id])
	const tip = self.app.tip
	const menu = tip.clear()
	menu.showunder(target)
	const div = menu.d.append('div')
	div
		.append('div')
		.attr('class', 'sja_menuoption sja_sharp_border')
		.text(!isHidden ? 'Show' : 'Hide')
		.attr('data-testid', `sjpp-barchart-legend-${!isHidden ? 'show' : 'hide'}-${d.id ?? d.dataId}`)
		.on('click', () => {
			menu.hide()
			hideCategory(d, self, isHidden)
		})
	if (term.q.hiddenValues && Object.keys(term.q.hiddenValues).length > 1)
		div
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.text('Show all')
			.on('click', () => {
				menu.hide()
				// const config = {}
				const tw = structuredClone(term)
				delete tw.q.hiddenValues

				self.app.dispatch({
					type: 'plot_edit',
					id: self.id,
					config: { [termNum]: tw }
				})
			})
	const color = rgb(d.color).formatHex()
	if (color != '#ffffff') {
		const input = div
			.append('div')
			.attr('class', 'sja_sharp_border')
			.style('padding', '0px 10px')
			.text('Color:')
			.append('input')
			.attr('type', 'color')
			.attr('value', color)
			.on('change', () => {
				handleColorClick(d, self, input.node().value)
				menu.hide()
			})
	}
}

export function hideCategory(d, self, isHidden) {
	const termNum = d.type == 'col' ? 'term' : 'term2'
	const term = self.config[termNum]
	self.app.dispatch({
		type: 'plot_edit',
		id: self.id,
		config: {
			[termNum]: {
				//Fix for list samples options not working
				//after hiding a category
				$id: term?.$id,
				id: term.id,

				isAtomic: true,
				term: term.term,
				q: getUpdatedQfromClick(d, term, isHidden)
			}
		}
	})
}

function getUpdatedQfromClick(d, term, isHidden = false, binColored = null) {
	const label = 'id' in d ? d.id : d.type == 'col' ? d.seriesId : d.dataId
	const values = term.term.values
	// a numeric term identifies its uncomputable values by label, which may equal the key of another value;
	// otherwise seriesId and dataId are already value keys, and two keys may share a label
	const isValueKey = !isNumericTw(term) && values && label in values
	const valueId = values && !isValueKey && Object.keys(values).find(id => values[id].label === label)
	const id = !valueId ? label : valueId
	const q = JSON.parse(JSON.stringify(term.q))
	if (!q.hiddenValues) q.hiddenValues = {}
	if (isHidden) q.hiddenValues[id] = 1
	else delete q.hiddenValues[id]
	if (binColored) q.binColored = binColored
	return q
}

function handle_click(event, self, chart) {
	const d = event.target.__data__ || event.target.parentNode.__data__
	// bar label data only has {id,label},
	// while bar data has all required data including seriesId
	const data = d.seriesId || d.seriesId === 0 ? d : { seriesId: d.id, dataId: d.dataId }

	const options: MenuOption[] = []
	// the hide options are shown as buttons in the term rows, instead of in the list of options
	let hideSeries: MenuOption | undefined, hideOverlay: MenuOption | undefined
	if (self.opts.bar_click_opts.includes('hide_bar')) {
		const chartId = chart.chartId === undefined ? '' : chart.chartId
		const visibleSerieses = chart.visibleSerieses || self.charts.find(c => c.chartId === chartId)?.visibleSerieses || []
		if (visibleSerieses.length > 1) {
			hideSeries = {
				label: 'Hide',
				testId: `sjpp-barchart-hide-series-${data.seriesId}`,
				callback: () => {
					const term = self.config.term
					self.app.dispatch({
						type: 'plot_edit',
						id: self.id,
						config: {
							term: {
								$id: term.$id,
								id: term.id,
								isAtomic: true,
								term: term.term,
								q: getUpdatedQfromClick({ id: data.seriesId, type: 'col' }, term, true)
							}
						}
					})
				}
			}
		}

		const hasMultipleCells = visibleSerieses.some(s => s.visibleData.length > 1)
		// the hide callback edits config.term2.q, so a synthetic overlay (dataId
		// present without a term2, e.g. membership multivalue) cannot offer it
		if (self.config.term2 && hasMultipleCells && (data.dataId || data.dataId === 0)) {
			hideOverlay = {
				label: 'Hide',
				testId: `sjpp-barchart-hide-overlay-${data.dataId}`,
				callback: () => {
					const term2 = self.config.term2
					self.app.dispatch({
						isAtomic: true,
						type: 'plot_edit',
						id: self.id,
						config: {
							term2: {
								$id: term2.$id,
								id: term2.id,
								isAtomic: true,
								term: term2.term,
								q: getUpdatedQfromClick({ id: data.dataId, type: 'row' }, term2, true)
							}
						}
					})
				}
			}
		}
	}

	if (self.opts.bar_click_opts.includes('add_filter') && !isGlobalFilterDisabled(self.app.vocabApi.termdbConfig)) {
		const item = findItemByTermId(self.state.termfilter.filter, self.config.term.term.id)
		if (!item) {
			options.push({
				label: 'Add as filter',
				callback: async (self, tvslst) => {
					const arg = getListSamplesArg(event, self, data.seriesId, data.dataId, chart.chartId)
					await menuoption_add_filter(self, tvslst, arg)
				}
			})
		}
	}
	if (
		self.opts.bar_click_opts.includes('add_group') &&
		self.config.displaySampleIds &&
		!isGroupsDisabled(self.app.vocabApi.termdbConfig)
	) {
		options.push({
			label: 'Add as group',
			callback: async () => {
				const arg = getListSamplesArg(event, self, data.seriesId, data.dataId, chart.chartId)
				await addAsGroup(arg)
			}
		})
	}

	const uiLabels = self.config.controlLabels || self.app.vocabApi.termdbConfig.uiLabels
	//disable sample listing temporarily
	if (self.config.displaySampleIds) {
		options.push({
			label: `List ${uiLabels.samples}`,
			testId: `sjpp-barchart-list-samples-${data.seriesId}`,
			callback: async () => {
				const arg = getListSamplesArg(event, self, data.seriesId, data.dataId, chart.chartId)
				try {
					await listSamples(arg, data.seriesId, data.dataId, chart.chartId)
				} catch (e) {
					self.app.tip.hide()
					window.alert(`Couldn't render samples: ${e instanceof Error ? e.message : e}`)
					console.trace(e)
				}
			}
		})

		if (self.opts.allow2selectSamples) {
			const ss = self.opts.allow2selectSamples
			options.push({
				label: ss.buttonText,
				callback: async () => {
					const arg = getListSamplesArg(event, self, data.seriesId, data.dataId, chart.chartId)
					const samples = await getSamples(arg)
					ss.callback({
						samples: await self.app.vocabApi.convertSampleId(samples, ss.attributes),
						source: ss.defaultSelectionLabel || `Selected from barchart`
					})
				}
			})
		}
	}

	// TODO: add to cart
	//
	// if (self.opts.bar_click_opts.includes('add_to_cart')) {
	// 	options.push({
	// 		label: 'Add group to cart',
	// 		callback: menuoption_select_group_add_to_cart
	// 	})
	// }

	if (!options.length && !hideSeries && !hideOverlay) return
	const tvslst = getTermValues(data, self)
	const optionClick = async (event, d: MenuOption) => {
		if (event.target._clicked) return
		event.target._clicked = true
		event.target.textContent = 'Loading...'
		await d.callback(self, tvslst)
		self.app.tip.hide()
	}
	self.app.tip.clear()
	const [seriesTd, overlayTd] = addTermValueRows(table2col({ holder: self.app.tip.d }), self, d)
	if (hideSeries) appendHideBtn(seriesTd, hideSeries, optionClick)
	if (hideOverlay && overlayTd) appendHideBtn(overlayTd, hideOverlay, optionClick)
	self.app.tip.d
		.append('div')
		.selectAll('div')
		.data(options)
		.enter()
		.append('div')
		.attr('class', 'sja_menuoption')
		.attr('data-testid', d => d.testId || null)
		.html(d => d.label)
		.on('click', optionClick)
	self.app.tip.show(event.clientX, event.clientY)
}

function getListSamplesArg(event, self, seriesId, dataId, chartId) {
	const terms = [self.config.term]
	const tvslst: any = {
		type: 'tvslst',
		in: true,
		join: 'and',
		lst: []
	}
	const geneVariant = {}
	const tvs = getTvs(1, seriesId, self, geneVariant)
	if (tvs) tvslst.lst.push(tvs)
	if (self.config.term2) {
		terms.push(self.config.term2)
		const tvs = getTvs(2, dataId, self, geneVariant)
		if (tvs) tvslst.lst.push(tvs)
	}
	if (self.config.term0) {
		terms.push(self.config.term0)
		const tvs = getTvs(0, chartId, self, geneVariant)
		if (tvs) tvslst.lst.push(tvs)
	}
	const arg = {
		event,
		self,
		terms,
		tvslst,
		geneVariant
	}
	return arg
}

function getTvs(termIndex, value, self, geneVariant) {
	if (!value) return
	const term = termIndex == 0 ? self.config.term0 : termIndex == 1 ? self.config.term : self.config.term2
	if (term.term.type == 'geneVariant') {
		// geneVariant filtering will be handled by mayFilterByGeneVariant()
		geneVariant[`t${termIndex}value`] = value
		return
	}
	if (isFractionTw(term)) {
		/* A fraction termCollection resolves to one numeric value per sample, so a bar is a
		bin of that fraction: filter by the bin range only. values[] is left out, the server
		reads it as a brush on a single member term. The numerator/denominator selection
		lives in q{} of the tw, but must be carried on the term of the standalone tvs. */
		const bin = self.bins[termIndex]?.find(bin => bin.label == value)
		if (!bin) return null
		return {
			type: 'tvs',
			tvs: {
				term: getFractionTvsTerm(term),
				ranges: [bin]
			}
		}
	}
	let tvs: any = {
		type: 'tvs',
		tvs: {
			term: term.term,
			values: [{ key: value }]
		}
	}
	if (term.q.type == 'custom-groupset' || term.q.type == 'predefined-groupset') {
		const groupset =
			term.q.type == 'custom-groupset' ? term.q.customset : term.term.groupsetting.lst[term.q.predefined_groupset_idx]
		const group = groupset.groups.find(group => group.name == value)
		if (!group) throw 'group not found'
		tvs.tvs.values = group.values
	} else if (isNumericTw(term)) {
		const bin = self.bins[termIndex]?.find(bin => bin.label == value)
		if (bin) {
			tvs.tvs.ranges = [bin]
		} else {
			// uncomputable values are not in bins, and their bar id is the value label;
			// the server reads a range with a value property as a special category
			const entry = Object.entries<any>(term.term.values || {}).find(
				([key, v]) => v.uncomputable && (v.label == value || key == value)
			)
			if (!entry) return null
			const [key, v] = entry
			tvs.tvs.ranges = [{ value: Number(key), label: v.label }]
		}
		delete tvs.tvs.values // numeric tvs is filtered by ranges only
	} else if (term.term.type == 'samplelst') {
		// a tvs that lists the samples of the category, or the filter that defines its group
		tvs = getGroupFilterEntry(term, value)
	} else if (term.term.type == 'geneVariant' && term.q.type == 'values') {
		throw 'no longer supported in barchart'
	}
	return tvs
}

// TODO: merge with "getSamples()" and dom/summary/ListSamples.ts
export async function listSamples(arg, seriesId, dataId, chartId) {
	// validate arg
	for (const k of Object.keys(arg)) {
		const param = arg[k]
		if (!param) throw `parameter '${k}' is undefined`
	}

	// query sample data
	const { event, self, terms, tvslst, geneVariant, tip } = arg
	const { term0, term, term2 } = self.config
	const _terms = structuredClone(terms)
	for (const tw of _terms) {
		const i = tw.$id === term0?.$id ? 0 : tw.$id === term2?.$id ? 2 : 1
		if (!self.bins[i].length) continue
		// reuse already computed bins so that the assigned bin labels
		// from '/termdb/barchart' response will be consistent with '/termdb?for=matrix'
		if (tw.type === 'TermCollectionTWFraction') {
			tw.q = {
				...tw.q,
				mode: 'discrete',
				type: 'custom-bin',
				lst: self.bins[i]
			}
		} else {
			tw.q = {
				mode: 'discrete',
				type: 'custom-bin',
				lst: self.bins[i]
			}
		}
	}

	const uiLabels = self.config.controlLabels || self.app.vocabApi.termdbConfig.uiLabels
	const opts = {
		terms: _terms,
		filter: filterJoin([self.state.termfilter.filter, tvslst]),
		filter0: self.state.termfilter.filter0,
		isSummary: true
	}
	const data = await self.app.vocabApi.getAnnotatedSampleData(opts)

	// fill table rows with sample data
	const rows: TableRow[] = []
	const termIsNumeric = isNumericTw(self.config.term)
	const term2isNumeric = self.config.term2 ? isNumericTw(self.config.term2) : false
	const term0isNumeric = self.config.term0 ? isNumericTw(self.config.term0) : false
	const termIsGv = self.config.term.term.type == 'geneVariant'
	const term2isGv = self.config.term2?.term.type == 'geneVariant'
	const term0isGv = self.config.term0?.term.type == 'geneVariant'
	const term2isSurv = self.config.term2?.term.type == 'survival'
	const term0isSurv = self.config.term0?.term.type == 'survival'
	const termdbmclass = self.app.vocabApi.termdbConfig?.mclass
	const notRenderedVals = new Set()
	// the name of a sample is a button to open sample view, a link or text
	const display = getSampleNameDisplay(self.app.vocabApi.termdbConfig, getCurrentCohortChartTypes(self.app.getState()))
	// the menu that shows the table, hidden when a sample is opened in sample view
	let menu: Menu | undefined = tip
	// the aliases of the sample of each row, for the alias column
	const rowAliases = new Map<TableRow, string[] | undefined>()
	for (const sample of data.lst) {
		const pass = mayFilterByGeneVariant(sample, self, geneVariant)
		if (!pass) continue
		const sampleName = data.refs.bySampleId[sample.sample].label
		const link = getSampleNameLink(display, sample, sample.sample, () => {
			menu?.hide()
			openSampleView(self.app, { sampleId: sample.sample, sampleName })
		})
		const row: TableRow = [getSampleNameCell(sampleName, link)]
		rowAliases.set(row, data.refs.bySampleId[sample.sample].aliases)
		const t1entry = sample[self.config.term.$id]
		if (!t1entry) continue
		/** Don't show hidden values in the results
		 * May not be caught in server request for custom variables
		 * with user supplied keys */
		if (self.config.term.q?.hiddenValues && self.config.term.q.hiddenValues[t1entry.value]) continue
		let notRendered = false
		const value = t1entry.value
		if (termIsNumeric) {
			row.push({ value: t1entry.key === seriesId ? roundValueAuto(value) : t1entry.key })
		} else if (termIsGv) {
			addGvRowVals(sample, self.config.term, row, termdbmclass)
		} else {
			row.push({ value: t1entry.key === seriesId ? value : t1entry.key })
		}
		if (t1entry.key !== seriesId) notRendered = true

		if (self.config.term2) {
			const t2entry = sample[self.config.term2.$id]
			if (!t2entry) continue
			//Don't show hidden values in the results
			if (self.config.term2.q?.hiddenValues && self.config.term2.q.hiddenValues[t2entry.value]) continue
			if (term2isNumeric) {
				const value = roundValueAuto(t2entry.value)
				row.push({ value: t2entry.key === dataId ? value : t2entry.key })
			} else if (term2isGv) {
				addGvRowVals(sample, self.config.term2, row, termdbmclass)
			} else if (term2isSurv) {
				const value = self.config.term2.term.values[t2entry.key].label
				row.push({ value })
			} else {
				const label = self.config.term2.term.values?.[t2entry.value]?.label
				const value = label || t2entry.value
				row.push({ value: t2entry.key === dataId ? value : t2entry.key })
			}
			// if the series/bar label is clicked, the overlay/dataId will not be provided for listSamples
			if (dataId && t2entry.key !== dataId) notRendered = true
		}
		// for now, duplicating if block for term2 and term0
		// TODO: use dom/summary/ListSamples.ts
		if (self.config.term0) {
			const t0entry = sample[self.config.term0.$id]
			if (!t0entry) continue
			//Don't show hidden values in the results
			if (self.config.term0.q?.hiddenValues && self.config.term0.q.hiddenValues[t0entry.value]) continue
			if (term0isNumeric) {
				const value = roundValueAuto(t0entry.value)
				row.push({ value: t0entry.key === chartId ? value : t0entry.key })
			} else if (term0isGv) {
				addGvRowVals(sample, self.config.term0, row, termdbmclass)
			} else if (term0isSurv) {
				const value = self.config.term0.term.values[t0entry.key].label
				row.push({ value })
			} else {
				const label = self.config.term0.term.values?.[t0entry.value]?.label
				const value = label || t0entry.value
				row.push({ value: t0entry.key === chartId ? value : t0entry.key })
			}
			if (chartId && t0entry.key !== chartId) notRendered = true
		}

		if (notRendered && row.length) {
			notRenderedVals.add(row)
		}

		rows.push(row)
	}

	// fill table columns with term metadata
	const columns = [{ label: uiLabels.Sample }]
	// the alias column follows the sample column, when a listed sample has an alias
	if (hasSampleAlias(rows, row => rowAliases.get(row))) {
		columns.push({ label: sampleAliasLabel })
		for (const row of rows) row.splice(1, 0, getSampleAliasCell(rowAliases.get(row)))
	}
	if (termIsNumeric) {
		columns.push({ label: self.config.term.term.name })
	} else if (termIsGv) {
		addGvCols(self.config.term, columns)
	} else {
		columns.push({ label: self.config.term.term.name })
	}
	if (self.config.term2) {
		if (term2isGv) {
			addGvCols(self.config.term2, columns)
		} else {
			columns.push({ label: self.config.term2.term.name })
		}
	}
	if (self.config.term0) {
		if (term0isGv) {
			addGvCols(self.config.term0, columns)
		} else {
			columns.push({ label: self.config.term0.term.name })
		}
	}

	// render table in div. from now on arg.tip should always be given
	let div
	if (tip) {
		div = tip.d
		tip.clear().show(event.clientX, event.clientY, false)
	} else {
		menu = new Menu({ padding: '5px' })
		menu.show(event.clientX, event.clientY, false)
		div = menu.d.append('div')
	}

	rows.sort((a, b) => {
		return a[0].value! < b[0].value! ? -1 : 1
	})

	const renderedRows = rows.filter(r => !notRenderedVals.has(r))

	if (renderedRows.length) {
		await renderTable({
			rows: renderedRows,
			columns,
			div: div.append('div'),
			showLines: true,
			maxHeight: '40vh',
			resize: true,
			dataTestId: 'sjpp-listsampletable'
		})
	}

	if (notRenderedVals.size) {
		// TODO: do not hardcode, make this dataset specific
		const barOrChart = self.config.term0?.term.id.startsWith('case.diagnoses') ? 'bar or chart' : 'bar'
		const matchedLabels: unknown[] = []
		if (term?.term?.id?.startsWith('case.diagnoses')) matchedLabels.push(seriesId)
		if (term2?.term?.id?.startsWith('case.diagnoses')) matchedLabels.push(dataId)
		if (term0?.term?.id?.startsWith('case.diagnoses')) matchedLabels.push(chartId)
		const clickedLabel = matchedLabels.join(', ')

		div.append('div').style('margin', '5px').style('padding', '5px').style('max-width', '600px')
			.html(`<span>The ${uiLabels.samples} below have multiple diagnoses entries, where 1 or more entries match the value in 
				the clicked ${barOrChart} (${clickedLabel}), but were not rendered here. The entries corresponding to the 
				primary diagnosis for these cases were rendered and counted in a different ${barOrChart}.</span>
			`)

		await renderTable({
			rows: rows.filter(r => notRenderedVals.has(r)),
			columns,
			div: div.append('div'),
			showLines: true,
			maxHeight: '40vh',
			resize: true,
			dataTestId: 'sjpp-listsampletable'
		})
	}
}

async function getSamples(arg) {
	// query sample data
	const { self, terms, tvslst, geneVariant } = arg
	const opts = {
		terms,
		filter: filterJoin([self.state.termfilter.filter, tvslst]),
		filter0: self.state.termfilter.filter0,
		isSummary: true
	}
	const data = await self.app.vocabApi.getAnnotatedSampleData(opts)
	const samples: unknown[] = []
	for (const sample of data.lst) {
		const pass = mayFilterByGeneVariant(sample, self, geneVariant)
		if (!pass) continue
		const t1entry = sample[self.config.term.$id]
		if (!t1entry) continue
		if (self.config.term.q?.hiddenValues && self.config.term.q.hiddenValues[t1entry.value]) continue
		if (self.config.term2) {
			const t2entry = sample[self.config.term2.$id]
			if (!t2entry) continue
			if (self.config.term2.q?.hiddenValues && self.config.term2.q.hiddenValues[t2entry.value]) continue
		}
		if (self.config.term0) {
			const t0entry = sample[self.config.term0.$id]
			if (!t0entry) continue
			//Don't show hidden values in the results
			if (self.config.term0.q?.hiddenValues && self.config.term0.q.hiddenValues[t0entry.value]) continue
		}
		samples.push(sample)
	}
	return samples
}

/* The conditions that select the samples of a clicked bar, as filters to join: those of
getListSamplesArg(), and those of a gene variant term, which getSamples() checks on each listed
sample instead. */
function getBarConditions(arg) {
	const { self, tvslst, geneVariant } = arg
	const conditions: any[] = [{ ...tvslst, join: tvslst.lst.length > 1 ? 'and' : '' }]
	for (const [i, tw] of [self.config.term0, self.config.term, self.config.term2].entries()) {
		const value = geneVariant[`t${i}value`]
		if (!value) continue
		const entry = getGvGroupFilterEntry(tw, value)
		if (!entry) throw `no filter for '${value}' of ${tw.term.name}`
		conditions.push(entry)
	}
	return conditions
}

// the group is defined by the conditions of the bar, and by the filter of the plot when it has one
export async function addAsGroup(arg) {
	// validate arg
	for (const k of Object.keys(arg)) {
		const param = arg[k]
		if (!param) throw `parameter '${k}' is undefined`
	}
	const { self } = arg
	const plotFilter =
		self.config.filter || (self.parentId && self.app.getState().plots.find(p => p.id === self.parentId)?.filter)
	addNewGroup(self.app, getGroupFilterOfConditions([plotFilter, ...getBarConditions(arg)]), self.state.groups)
}

// if geneVariant term is present, filter sample by its geneVariant group assignment
function mayFilterByGeneVariant(sample, self, geneVariant) {
	if (self.config.term.term.type == 'geneVariant' && geneVariant.t1value) {
		const tw = self.config.term
		if (tw.q.type == 'values') throw 'q.type=values not supported'
		const value = sample[tw.$id]?.value
		if (value != geneVariant.t1value) return false
	}
	if (self.config.term2?.term.type == 'geneVariant' && geneVariant.t2value) {
		const tw = self.config.term2
		if (tw.q.type == 'values') throw 'q.type=values not supported'
		const value = sample[tw.$id]?.value
		if (value != geneVariant.t2value) return false
	}
	if (self.config.term0?.term.type == 'geneVariant' && geneVariant.t0value) {
		const tw = self.config.term0
		if (tw.q.type == 'values') throw 'q.type=values not supported'
		const value = sample[tw.$id]?.value
		if (value != geneVariant.t0value) return false
	}
	return true
}

// add geneVariant values to row
export function addGvRowVals(sample, tw, row, termdbmclass) {
	const mlst = sample[tw.$id]?.values
	const gene2mlst = new Map()
	// map each gene to its mutations
	for (const gene of tw.term.genes) {
		/* a value records the entry it was found through by its .gene, or by its .region for an
		entry over a region, which has no gene. Keyed the same way on both sides, as the server
		does in addDataAvailability() in server/src/mds3.init.js */
		const key = getGvQueryKey({ gene: gene.gene, region: getGvQueryRegion(gene) })
		const mlst_gene = mlst.filter(m => getGvQueryKey(m) == key)
		gene2mlst.set(gene.name, mlst_gene)
	}
	if (!gene2mlst.size) throw 'gene2mlst is empty'
	if (gene2mlst.size == 1) {
		// single gene, add its mutations to mutation column
		const entry = gene2mlst.entries().next().value
		const mlst = entry![1]
		// one line per mutation, in step with the mutation column
		if (isSingleRegionTerm(tw)) row.push({ html: mlst.map(m => escapeHtml(m.annotatedGene || '')).join('<br>') })
		const htmls = mlst2htmls(mlst, termdbmclass)
		row.push({ html: htmls.join('<br>') })
	} else {
		// multiple genes, add each gene to gene column and its
		// mutations to mutation column
		const genes: unknown[] = []
		const htmls: unknown[] = []
		for (const [gene, mlst] of gene2mlst) {
			genes.push(...Array(mlst.length).fill(gene))
			htmls.push(...mlst2htmls(mlst, termdbmclass))
		}
		row.push({ html: genes.join('<br>') })
		row.push({ html: htmls.join('<br>') })
	}
}

/* a term over a single region names no gene, while its variants may be on any gene in the
region, so the table gives a column to the gene that each is annotated to, see annotatedGene in
mayGetGeneVariantData() in server/src/mds3.init.js. Read by both addGvCols() and addGvRowVals(),
so that the cells of a row stay in step with the columns */
function isSingleRegionTerm(tw) {
	return tw.term.genes.length == 1 && tw.term.genes[0].kind == 'coord'
}

function mlst2htmls(mlst, termdbmclass) {
	const htmls = mlst.map(m => {
		const mname = m.mname || '' // e.g. aa change
		const value = m.value ? roundValueAuto(m.value, false, 3) : '' // e.g. cnv value
		const color = mclass[m.class].color
		const label = (termdbmclass?.[m.class]?.label || mclass[m.class].label).toUpperCase()

		const holder = create('div')

		holder.append('span').text(mname || value)

		holder
			.append('span')
			.style('margin-left', mname || value ? '5px' : '0px')
			.style('color', color)
			.style('font-size', '.8em')
			.text(label)

		return holder.html()
	})
	return htmls
}

// add geneVariant columns
export function addGvCols(tw, columns) {
	if (tw.term.genes.length == 1 && !isSingleRegionTerm(tw)) {
		// a single gene, which names the column of its mutations
		columns.push({ label: tw.term.name })
		return
	}
	// a gene set or a region, whose mutations are each listed beside their gene, see addGvRowVals()
	columns.push({ label: 'Gene' }, { label: 'Mutation' })
}

async function menuoption_add_filter(self, tvslst, arg) {
	/*
	self: the tree object
	tvslst: an array of 1 or 2 term-value setting objects
		this is to be added to the obj.termfilter.filter[]
		if barchart is single-term, tvslst will have only one element
		if barchart is two-term overlay, tvslst will have two elements, one for term1, the other for term2
	arg: object of parameters of getListSamplesArg()
		*/
	if (!tvslst) return
	if (!self.state.termfilter || self.state.nav?.header_mode !== 'with_tabs') {
		// do not display ui, and do not collect callbacks
		return
	}
	// validate arg
	for (const k of Object.keys(arg)) {
		const param = arg[k]
		if (!param) throw `parameter '${k}' is undefined`
	}

	// if any term has group setting, the filter is the conditions of the bar
	const hasGrpSetting = arg.terms.find(t => t.q?.type == 'predefined-groupset' || t.q?.type == 'custom-groupset')

	const filter = joinToFilterUiRoot(
		self.app.getState().termfilter.filter,
		hasGrpSetting
			? getBarConditions(arg)
			: [
					{
						type: 'tvslst',
						in: true,
						join: tvslst.length > 1 ? 'and' : '',
						lst: [...tvslst.map(wrapTvs)]
					}
			  ]
	)
	self.app.dispatch({
		type: 'filter_replace',
		filter
	})
}

function wrapTvs(tvs) {
	return tvs.type === 'tvs' ? tvs : { type: 'tvs', tvs }
}

/* 			TODO: add to cart and gp          */
//***** Unused
// function menuoption_listsamples(self, tvslst) {
// 	const filterRoot = getNormalRoot({
// 		type: 'tvslst',
// 		join: 'and',
// 		lst: [
// 			self.state.termfilter.filter,
// 			// create a copy of tvslst to not mutate the barchart state,
// 			// such as when deleting tvs.tvs.term.values below
// 			...tvslst.map(tvs => wrapTvs(JSON.parse(JSON.stringify(tvs))))
// 		]
// 	})
// 	///////////// quick fix to delete term.values{} from stringified filter to reduce url length
// 	normalizeProps(filterRoot, (f: any): void => {
// 		delete f.tag
// 		if (f.type == 'tvs' && f.tvs && f.tvs.term) delete f.tvs.term.values
// 	})
// 	const arg = [
// 		'getsamples=1',
// 		'genome=' + self.app.vocabApi.vocab.genome,
// 		'dslabel=' + self.app.vocabApi.vocab.dslabel,
// 		'filter=' + encodeURIComponent(JSON.stringify(filterRoot))
// 	]

// 	dofetch3('termdb?' + arg.join('&')).then(data => {
// 		export_data(data.samples.length + ' samples', [{ text: data.samples.join('\n') }])
// 	})
// }

//Unused
// function menuoption_select_group_add_to_cart(self, tvslst) {
// 	if (!tvslst || !tvslst.length) return

// 	const new_group: any = {}
// 	new_group.is_termdb = true
// 	new_group.terms = []

// 	for (const [i, term] of tvslst.entries()) {
// 		new_group.terms.push(term)
// 	}

// 	if (!self.selected_groups) {
// 		self.selected_groups = []
// 	}

// 	self.selected_groups.push(new_group)
// 	self.components.cart.main()
// }

function getTermValues(d, self) {
	/*
	d: clicked bar data
  */
	const termValues: any[] = []
	if (self.state.nav?.header_mode == 'with_cohortHtmlSelect') {
		// pass the cohort filter information back to calling app
		// do not set the renderAs in here since that is decided by the calling app
		const cohortFilter = getFilterItemByTag(self.state.termfilter.filter, 'cohortFilter')
		if (cohortFilter) termValues.push(JSON.parse(JSON.stringify(cohortFilter)))
	}

	const t1 = self.config.term
	const t1ValKey =
		t1.term.values && Object.keys(t1.term.values).filter(key => t1.term.values[key].label === d.seriesId)[0]
	const t1ValId = t1.term.values && t1ValKey in t1.term.values ? t1ValKey : d.seriesId
	const t2 = self.config.term2
	const t2ValKey =
		t2 && t2.term.values && Object.keys(t2.term.values).filter(key => t2.term.values[key].label === d.dataId)[0]
	const t2ValId = t2 && t2.term.values && t2ValKey in t2.term.values ? t2ValKey : d.dataId

	for (const term of [t1, t2]) {
		if (!term) continue
		const i = term == t1 ? 1 : 2
		const key = term == t1 ? t1ValId : t2ValId
		if (!key) continue
		// const q = term ? term.q : {}
		const q = term.q //self.currServerData.refs.q[i]
		const label = !term || !term.term.values ? key : key in term.term.values ? term.term.values[key].label : key

		if (q.type == 'predefined-groupset' || q.type == 'custom-groupset') {
			const groupset =
				q.type == 'predefined-groupset' ? term.term.groupsetting.lst[q.predefined_groupset_idx] : q.customset
			const group = groupset.groups.find(g => g.name === key)
			const tvs: any = { term: term.term, values: group.values, groupset_label: group.name }
			if (term.term.type == 'condition') {
				tvs.bar_by_children = term.q.bar_by_children
				tvs.bar_by_grade = term.q.bar_by_grade
				tvs.value_by_most_recent = term.q.value_by_most_recent
				tvs.value_by_max_grade = term.q.value_by_max_grade
			}
			termValues.push(tvs)
		} else if (term.term.type == 'condition') {
			if (!t2 || t1.term.id != t2.term.id) {
				termValues.push(
					Object.assign(
						{
							term: term.term,
							values: [{ key, label }]
						},
						q
					)
				)
			}

			if (term == t1 && t2 && term.term.id == t2.term.id) {
				const q2 = t2.q
				const term2Label =
					t2.term.values && d.dataId in t2.term.values ? self.config.term2.values[d.dataId].label : d.dataId

				termValues.push(
					Object.assign(
						{
							term: term.term,
							grade_and_child: [
								{
									grade: q2.bar_by_grade ? d.dataId : key,
									grade_label: q2.bar_by_grade ? term2Label : label,
									child_id: q2.bar_by_children ? d.dataId : key,
									child_label: q2.bar_by_children ? term2Label : label
								}
							]
						},
						q2
					)
				)
			}
		} else {
			const bins = self.currServerData.refs.bins[i]
			if (!bins || !bins.length) {
				// not associated with numeric bins
				termValues.push({ term: term.term, values: [{ key, label }] })
			} else {
				const range = bins.find(d => d.label == label || d.name == label)
				if (range) termValues.push({ term: term.term, ranges: [range] })
				else if (term == t1) {
					termValues.push({ term: term.term, ranges: [{ value: key }] })
				} else if (term == t2) {
					termValues.push({ term: term.term, ranges: [{ value: key }] })
				} else {
					throw 'should not happen'
				}
			}
		}
	}
	return termValues.map(f => wrapTvs(f))
}

/* add the "term label: term value" rows of a bar or bar segment to a table2col table,
so that the hover tooltip and the click menu show them the same way
d: bar segment data, or bar label data that only has {id, label}
returns the value cells of the term1 row and, if any, of the overlay row */
function addTermValueRows(table, self, d) {
	const t1 = self.config.term.term
	const t2 = self.config.term2?.term
	const isSegment = d.seriesId || d.seriesId === 0
	const valueTds = [addTermValueRow(table, t1.name, getValueLabel(t1, isSegment ? d.seriesId : d.id))]
	if (!isSegment) return valueTds
	if (t2) {
		valueTds.push(addTermValueRow(table, t2.name, getValueLabel(t2, d.dataId), d.color))
	} else if (self.hasMultiCategoryKeys || self.hasMembershipOverlay) {
		// same overlay name as in the legend
		const overlayName = self.hasMultiCategoryKeys ? 'Category' : t1.name
		const valueLabel = self.getCategoryKeyLabel(self.config.term, null, d.dataId)
		valueTds.push(addTermValueRow(table, overlayName, valueLabel, d.color))
	}
	return valueTds
}

// show up to this many characters of a term label, and the full label on hover when it is longer
const maxTermLabelLength = 15

function addTermValueRow(table, termLabel: string, valueLabel: string, color?: string) {
	const [td1, td2] = table.addRow()
	td1.style('font-size', '0.8em')
	if (termLabel.length > maxTermLabelLength) {
		td1.attr('title', termLabel).text(termLabel.slice(0, maxTermLabelLength - 1) + '…')
	} else {
		td1.text(termLabel)
	}
	if (color) td2.append('span').html(swatchHtml(color))
	td2.append('span').text(valueLabel)
	return td2
}

// a menu option as a small button next to a term value, keeping the option as bound data like the other options
function appendHideBtn(td, option: MenuOption, onClick: (event, d: MenuOption) => void) {
	td.append('div')
		.datum(option)
		.attr('class', 'sja_menuoption')
		.attr('data-testid', option.testId || null)
		.style('display', 'inline-block')
		.style('margin-left', '10px')
		.style('padding', '2px 8px')
		.text(option.label)
		.on('click', onClick)
}

/* label of a term value, with the term unit except for an uncomputable value
id: a key of term.values, or a bin or category label */
function getValueLabel(term, id) {
	if (term.values && id in term.values) return term.values[id].label
	const isUncomputable = term.values && Object.values(term.values).some((v: any) => v.label == id)
	return id + (term.unit && !isUncomputable ? ' ' + term.unit : '')
}

/* render a 2x2 contingency table, where the header row and the header column are in gray text
rows: 3 arrays of 3 cells each; the first array is the header row,
and the first cell of each array is in the header column */
function renderContingencyTable(holder, rows: (string | number)[][]) {
	const table = holder
		.append('table')
		.style('margin', '5px')
		.style('text-align', 'left')
		.style('font-size', '0.8em')
		.style('border-spacing', '5px')
		.style('border-collapse', 'separate')
	for (const [i, row] of rows.entries()) {
		const tr = table.append('tr')
		for (const [j, cell] of row.entries()) {
			tr.append('td')
				.style('color', i == 0 || j == 0 ? '#555' : null)
				.text(cell)
		}
	}
}

// a color square as HTML: the color is set through the element style, which drops any value that is not a valid color
function swatchHtml(color: string) {
	return create('div')
		.style('display', 'inline-block')
		.style('width', '14px')
		.style('height', '14px')
		.style('margin', '2px 3px')
		.style('vertical-align', 'top')
		.style('background', color)
		.html('&nbsp;')
		.node()!.outerHTML
}
