import { termsettingInit, get$id } from '#termsetting'
import { isDictionaryType, get_bin_label, isNumericTw, getValueConversionFactor, roundValue } from '#shared'
import { InputValuesTable } from './regression.inputs.values.table'
import { Menu } from '#dom'
import { select } from 'd3-selection'
import { mayRunSnplstTask } from '../../termsetting/handlers/snplst.sampleSum.ts'
import { get_defaultQ4fillTW, isLoneOutcome } from './Regression'
import type { Div } from '../../types/d3'

/*
class instance is an input
*/

// changed color from rgb(153,153,153) to address Section 508 contrast issue
const graytextcolor = '#555'

export class InputTerm {
	opts: any
	section: any
	term: any
	parent: any
	vocabApi: any
	dom!: {
		holder: Div
		termRow: Div
		pillDiv: Div
		interactionDiv: Div
		err_div: Div
		infoDiv: Div
		tip: Menu
	}
	pill: any
	setQ: any
	valuesTable!: InputValuesTable
	hasError!: boolean
	termStatus!: {
		topInfoStatus: string[]
		bottomSummaryStatus: string | undefined
		sampleCounts: any[] | undefined
		excludeCounts: any[] | undefined
		allowToSelectRefGrp: boolean
	}
	orderedLabels!: any[]

	constructor(opts) {
		// opts { section, term, parent }
		this.opts = opts
		this.section = opts.section
		this.term = opts.term // term wrapper {id, term, q}; will be missing for a blank input
		this.parent = opts.parent // the inputs instance
		// the plot-scoped vocabApi from PlotBase, this.parent.parent is the regression plot
		this.vocabApi = this.parent.parent.vocabApi
	}

	async init(holder) {
		// only run once when a new input variable is added to the user interface via data/enter() in inputs.js

		const termRow = holder.append('div')
		// the row contains two cells: left to show ts pill, right to show interaction
		const pillDiv = termRow.append('span').style('display', 'inline-block')
		const interactionDiv = termRow.append('span').style('margin-left', '20px')

		this.dom = {
			holder,
			termRow,
			pillDiv,
			interactionDiv,
			err_div: holder
				.append('div')
				.style('display', 'none')
				.style('padding', '5px')
				.style('background-color', 'rgba(255,100,100,0.2)'),
			infoDiv: holder.append('div'),
			tip: new Menu()
		}

		try {
			const { app, config, state, disable_terms } = this.parent

			// termsetting constructor option
			const arg = {
				placeholder: this.section.selectPrompt,
				placeholderIcon: this.section.placeholderIcon,
				holder: this.dom.pillDiv,
				vocabApi: this.vocabApi,
				noTermPromptOptions: this.opts.noTermPromptOptions,
				activeCohort: state.activeCohort,
				debug: app.opts.debug,
				menuOptions: this.getMenuOptions(),
				usecase: { target: 'regression', detail: this.section.configKey, regressionType: config.regressionType },
				disable_terms,
				abbrCutoff: 50,
				genomeObj: this.parent.parent.genomeObj, // required for snplocus
				defaultQ4fillTW: get_defaultQ4fillTW(config.regressionType, this.section.configKey),
				callback: term => {
					this.parent.editConfig(this, term)
				}
			}
			this.furbishTsConstructorArg(arg)
			// use 'await' here because it is safer to assume that
			// termsettingInit() returns a promise, in case the Termsetting
			// class ever has an init() method as detected in rx/index.js
			this.pill = await termsettingInit(arg)

			if (this.section.configKey == 'outcome') {
				// special treatment for terms selected for outcome
				this.setQ = getQSetter4outcome(config.regressionType)
			}

			this.valuesTable = new InputValuesTable({
				holder: this.dom.infoDiv,
				input: this,
				callback: term => {
					this.parent.editConfig(this, term)
				}
			})
		} catch (e) {
			this.displayError([e])
		}
	}

	furbishTsConstructorArg(arg) {
		// furbish termsetting constructor argument, based on regression type and if term is outcome/input
		const type = this.parent.config.regressionType
		if (this.section.configKey == 'outcome') {
			// this term is outcome
			if (type == 'logistic') {
				arg.numericEditMenuVersion = ['binary']
				return
			}
			if (type == 'linear') {
				arg.numericEditMenuVersion = ['continuous']
				return
			}
			if (type == 'cox') {
				//arg.showTimeScale = true
				return
			}
			throw 'unknown regressionType'
		}
		if (this.section.configKey == 'independent') {
			// this temr is independent
			// do not allow condition term
			arg.numericEditMenuVersion = ['continuous', 'discrete']
			if (!this.vocabApi.termdbConfig.regression?.settings?.disableSpline) arg.numericEditMenuVersion.push('spline')
			// for geneVariant term, only allow groupsetting
			arg.geneVariantEditMenuOnlyGrp = true
			return
		}
		throw 'unknown section.configKey: ' + this.section.configKey
	}

	displayError(errors) {
		this.hasError = true
		this.dom.err_div.selectAll('*').remove()
		this.dom.err_div
			.style('display', 'block')
			.selectAll('div')
			.data(Array.isArray(errors) ? errors : [errors])
			.enter()
			.append('div')
			.text(e => e)
		this.parent.handleError()
		console.error(errors)
	}

	async main() {
		/* called in inputs.main()
		when the regression component is notified of a change
		*/

		const tw = this.term // term wrapper

		// clear previous errors
		if (tw) {
			// a term has been selected
			delete tw.error
		}

		this.dom.err_div.style('display', 'none').text('')
		this.hasError = false

		const errors: unknown[] = []
		try {
			if (tw && this.setQ) {
				const { /*app,*/ state } = this.parent
				await this.setQ[tw.term.type](tw, this.vocabApi, this.parent.parent.filter, state)
			}

			try {
				await this.updateTerm()
			} catch (e) {
				// will allow pill to update to a new term as needed,
				// so that the rendered pill and values table match the error message
				errors.push(e)
			}
			await this.pill.main(this.getPillArgs())
			this.renderInteractionPrompt()
			await this.valuesTable.main()
			// $id needs to be filled in here for non-dictionary terms
			// TODO: should have a centralized location for filling in
			// $id for non-dictionary terms
			if (tw && !tw.$id) tw.$id = await get$id(this.vocabApi.getTwMinCopy(tw))
			const e: any = (tw && tw.error) || this.pill.error
			if (e) errors.push(e)
			if (errors.length) throw errors
		} catch (errors) {
			this.displayError(errors)
		}
	}

	async updateTerm() {
		/*
		only used in this.main() above
		to derive bins/groups based on q{} setting of this term
		create following attributes:

		input.orderedLabels
		input.termStatus{ sampleCounts, excludeCounts }
		input.term.refGrp
		*/
		const tw = this.term
		if (!tw) return

		if (!tw.q) throw '.term.q missing on this input'

		if (!tw.q.mode && isDictionaryType(tw.term.type)) {
			// fill in q.mode for dictionary terms
			if (
				tw.term.type == 'categorical' ||
				tw.term.type == 'condition' ||
				tw.term.type == 'survival' ||
				tw.term.type == 'samplelst'
			)
				tw.q.mode = 'discrete'
			else tw.q.mode = 'continuous'
		}

		// cacheid identifies the genotype file of a snplst/snplocus term, which is queried by
		// a route of its own rather than by the term's own q{}
		const body = tw.term.type == 'snplst' || tw.term.type == 'snplocus' ? { cacheid: tw.q.cacheid } : {}

		/* get term categories. the whole wrapper is passed, not term + q: tw.type decides how the
		term is reduced to categories, and a fraction termCollection is listed one category per
		sample without it */
		const wait = this.dom.holder.append('div').style('padding', '5px').text('Loading...') // getTwCategories may wait long time e.g. gdc. adding this to indicate its loading to avoid just showing a nopill prompt
		let data
		try {
			data = await this.vocabApi.getTwCategories(tw, this.parent.parent.filter, body)
			if (!data) throw `no data for term.id='${tw.term.id}'`
			if (data.error) throw data.error
		} finally {
			wait.remove()
		}

		mayRunSnplstTask(tw, data)

		this.termStatus = {
			topInfoStatus: [],
			bottomSummaryStatus: undefined,
			sampleCounts: undefined,
			excludeCounts: undefined,
			allowToSelectRefGrp: false
		}

		// update status based on special attr from snplst and snplocus terms
		if (tw.q.numOfSampleWithAnyValidGT) {
			const invalid_snps_count = tw.term.snps.reduce((i, j) => i + (j.invalid ? 1 : 0), 0)
			this.termStatus.topInfoStatus.push(
				`${tw.q.numOfSampleWithAnyValidGT} samples with valid genotypes` +
					(invalid_snps_count > 0 ? ` ${invalid_snps_count} invalid SNP${invalid_snps_count > 1 ? 's' : ''}.` : '')
			)
		}
		if ('geneticModel' in tw.q) {
			this.termStatus.topInfoStatus.push(
				'Genetic model: ' +
					(tw.q.geneticModel == 0
						? 'Additive'
						: tw.q.geneticModel == 1
						? 'Dominant'
						: tw.q.geneticModel == 2
						? 'Recessive'
						: 'By genotype')
			)
		}
		if (tw.q.restrictAncestry) {
			this.termStatus.topInfoStatus.push('Analyzing ' + tw.q.restrictAncestry.name)
			if (tw.q.restrictAncestry.PCcount) {
				this.termStatus.topInfoStatus.push(
					`Adjusting for top ${tw.q.restrictAncestry.PCcount} ancestry principal components`
				)
			}
		}
		if (tw.term.reachedVariantLimit) {
			this.termStatus.topInfoStatus.push(
				`<span class=sja_mcdot style="background:#aaa;font-size:1em">
				&nbsp;&#9888; Restricted to first ${tw.term.snps.length}
				variants of this region.&nbsp;</span> Try zooming in.`
			)
		}

		this.orderedLabels = data.orderedLabels

		if (data.lst) {
			// got sample counts for dictionary terms

			this.summarizeSample(tw, data.lst)

			/* isNumericTw(), not isNumericTerm(): a fraction termCollection resolves to one numeric
			value per sample, so it is analyzed exactly like a numeric term here — binned into
			reference-group categories, or used raw in continuous/spline mode */
			if (isNumericTw(tw)) {
				if (tw.q.mode != 'continuous' && tw.q.mode != 'spline') {
					this.termStatus.allowToSelectRefGrp = true
				}
				if (tw.q.scale && tw.q.scale != 1) this.termStatus.topInfoStatus.push(`Scale: Per ${tw.q.scale}`)
				if (tw.q.transform == 'log10p1') this.termStatus.topInfoStatus.push('Transform: log10(X+1)')
				if (tw.q.mode == 'discrete') {
					this.termStatus.topInfoStatus.push(`Discrete variable with ${this.termStatus?.sampleCounts?.length} bins`)
				}
				/* continuous and spline modes are analyzed in the term's converted unit
				(see makeRinput() in server/src/routes/termdb.regression.ts), so report the unit
				and print the knots by it, rather than by the unit the values are stored in */
				const vc = tw.term.valueConversion
				const isConverted = vc && (tw.q.mode == 'continuous' || tw.q.mode == 'spline')
				if (isConverted) {
					this.termStatus.topInfoStatus.push(`Analyzed by the unit of ${vc.toUnit}, converted from ${vc.fromUnit}`)
				}
				if (tw.q.mode == 'spline') {
					const f = getValueConversionFactor(tw.term)
					this.termStatus.topInfoStatus.push(
						`Cubic spline variable with ${tw.q.knots.length} knots: ${tw.q.knots
							.map(x => Number(x.value) * f)
							.sort((a, b) => a - b)
							.map(v => (f == 1 ? v : roundValue(v, 2)))
							.join(', ')}${isConverted ? ` ${vc.toUnit}s` : ''}`
					)
				}
			} else if (tw.term.type == 'categorical' || tw.term.type == 'geneVariant' || tw.term.type == 'samplelst') {
				this.termStatus.allowToSelectRefGrp = true
			} else if (tw.term.type == 'condition') {
				if (this.section.configKey == 'outcome' && this.parent.opts.regressionType == 'logistic') {
					// allow selecting refgrp
					this.termStatus.allowToSelectRefGrp = true
				}
				if (this.section.configKey == 'outcome' && this.parent.opts.regressionType == 'cox') {
					if (!['age', 'time'].includes(tw.q.timeScale)) throw 'invalid q.timeScale'
					const tdb = this.vocabApi.termdbConfig

					this.termStatus.topInfoStatus.push(`Time axis: ${tw.q.timeScale == 'time' ? tdb.timeUnit : 'age'}`)

					this.termStatus.topInfoStatus.push(
						`<span style="padding-left: 10px;">-start: ${
							tw.q.timeScale == 'time' ? ' ' : 'age at '
						}entry into the cohort (i.e., ${tdb.cohortStartTimeMsg})</span>`
					)

					this.termStatus.topInfoStatus.push(
						`<span style="padding-left: 10px;">-end: ${
							tw.q.timeScale == 'time' ? ' ' : 'age at '
						}event or censoring/death</span>`
					)

					const grades = Object.keys(tw.term.values).map(Number)
					const maxgrade = Math.max(...grades)
					this.termStatus.topInfoStatus.push(
						`<div style="padding-top: 8px;">Event: first occurrence of grade ${
							tw.q.breaks[0] === maxgrade ? tw.q.breaks[0] : `${tw.q.breaks[0]}-${maxgrade}</div>`
						}`
					)
				}
			}
			this.maySet_refGrp(tw)
			if (this.section.configKey == 'outcome') {
				if (this.parent.config.regressionType == 'logistic') {
					// get non-ref group of logistic outcome variable
					// will be used in tooltip messages of coefficients table
					// and in Y axis of cubic spline plot
					tw.nonRefGrp = getLogisticOutcomeNonref(tw)
				} else if (this.parent.config.regressionType == 'cox') {
					// get event label of cox outcome variable
					// will be used in tooltip messages of coefficients table
					tw.eventLabel = getCoxOutcomeEventLabel(tw)
				}
			}
		}
	}

	summarizeSample(tw, datalst) {
		// sepeate include and exclude categories based on term.values.uncomputable
		const excluded_values = new Set()
		if (tw.term.values) {
			for (const i in tw.term.values) {
				if (tw.term.values[i].uncomputable) excluded_values.add(tw.term.values[i].label)
			}
		}
		if (tw.q.mode == 'cox') {
			const toExclude = datalst.find(x => x.key == -1)
			if (toExclude) excluded_values.add(toExclude.label)
		}
		const sampleCounts = (this.termStatus.sampleCounts = datalst.filter(v => !excluded_values.has(v.label)))
		const excludeCounts = (this.termStatus.excludeCounts = datalst.filter(v => excluded_values.has(v.label)))

		// get include, excluded and total sample count
		const totalCount = { included: 0, excluded: 0, total: 0 }
		sampleCounts.forEach(v => (totalCount.included += v.samplecount))
		excludeCounts.forEach(v => (totalCount.excluded += v.samplecount))
		totalCount.total = totalCount.included + totalCount.excluded
		// for condition term, subtract included count from totalCount.total to get excluded
		if (tw.term.type == 'condition' && totalCount.total) {
			totalCount.excluded = totalCount.total - totalCount.included
		}
		// update bottomSummaryStatus
		this.termStatus.bottomSummaryStatus =
			`${totalCount.included} samples included` +
			(totalCount.excluded ? `. ${totalCount.excluded} samples excluded:` : '')
		if (tw && tw.q.mode !== 'continuous' && sampleCounts.length < 2)
			throw `there should be two or more discrete values with samples for variable='${tw.term.name}'`
	}

	maySet_refGrp(tw) {
		if (this.section.configKey == 'outcome' && this.parent.config.regressionType == 'cox') {
			// no need to set refgrp
			return
		}
		if (tw.q.mode == 'continuous') {
			// numeric term in continuous mode, refgrp NA is hardcoded in R
			tw.refGrp = 'NA'
			return
		}
		const sc = this.termStatus.sampleCounts
		if (!sc) throw new Error('termStatus.sampleCounts missing')
		if (!('refGrp' in tw) || !sc.find(i => i.key == tw.refGrp)) {
			// refGrp not defined or no longer exists according to sampleCounts[]
			if (tw.term.type == 'geneVariant') {
				// for a gene variant term, the wildtype group is the natural reference,
				// use it when available rather than falling back to the biggest group
				const wtGrp = getGeneVariantWildtypeGrp(tw, sc)
				if (wtGrp) {
					tw.refGrp = wtGrp
					return
				}
			}
			const o = this.orderedLabels
			if (o && o.length) sc.sort((a, b) => o.indexOf(a.key) - o.indexOf(b.key))
			else sc.sort((a, b) => (a.samplecount < b.samplecount ? 1 : -1))
			tw.refGrp = sc![0].key
		}
	}

	/*
	recomputed on every main() and not just at init(), since switching cohort can change whether the
	outcome term is the only one this dataset offers
	*/
	getMenuOptions() {
		const { config, state } = this.parent
		if (this.section.configKey != 'outcome') return '{edit,reuse,remove}'
		// an outcome cannot be removed, only replaced; and when there is nothing to replace it with,
		// hide the option rather than opening a term tree with a single, already selected term
		return isLoneOutcome(config.regressionType, this.vocabApi.termdbConfig, state.activeCohort)
			? '{edit,reuse}'
			: '{edit,reuse,replace}'
	}

	getPillArgs() {
		const section = this.section
		const { config, state, disable_terms } = this.parent
		const args = Object.assign(
			{
				activeCohort: state.activeCohort,
				disable_terms,
				menuOptions: this.getMenuOptions(),
				usecase: {
					target: 'regression',
					detail: section.configKey,
					regressionType: config.regressionType
				}
			},
			this.term
		)
		args.filter = this.parent.parent.filter
		return args
	}

	remove() {
		this.dom.termRow.transition().duration(500).style('opacity', 0).remove()

		for (const key in this.dom) {
			delete this.dom[key]
		}
	}

	renderInteractionPrompt() {
		// set to hidden in the beginning; redisplay when interaction is enabled
		this.dom.interactionDiv.style('display', 'none')

		// identify situations not eligible for showing prompt
		if (!this.term) return // missing term
		if (this.section.configKey != 'independent') return
		if (this.term.q.mode == 'spline') return // not on a spline term
		if (this.vocabApi.termdbConfig.regression?.settings?.disableInteractions) return
		{
			// require minimum of 2 independent terms eligible for interaction
			let count = 0
			for (const input of this.section.inputLst) {
				if (input.term && input.term.q.mode != 'spline') {
					// spline term cannot be used for interaction
					count++
				}
			}
			if (count < 2) return
		}

		const n = this.term.interactions.length
		this.dom.interactionDiv
			.style('display', 'inline')
			.html(n == 0 ? 'Add interactions' : `${n} interaction${n > 1 ? 's' : ''}`)
			.style('padding', '5px')
			.style('background-color', n == 0 ? '' : '#ececec')
			.style('border-radius', n == 0 ? '' : '6px')
			.style('color', n == 0 ? graytextcolor : '#000')
			.style('font-size', n == 0 ? '0.8em' : '')
			.style('cursor', 'pointer')
			.on('click', () => this.renderInteractionOptions())
	}

	renderInteractionOptions() {
		//TODO: fix this
		// eslint-disable-next-line
		const self = this // captured for function() callbacks where 'this' is rebound to DOM element
		this.dom.tip.clear().showunder(this.dom.interactionDiv.node())
		if (this.parent.config.includeUnivariate) {
			const label = this.parent.dom.univariateCheckboxDiv.select('label').text().trim()
			this.dom.tip.d.append('div').text(`Cannot add interactions. Please uncheck the "${label}" checkbox.`)
			return
		}
		this.dom.tip.d
			.append('div')
			.style('padding', '5px')
			.style('font-size', '0.8em')
			.style('color', graytextcolor)
			.text(`Selected variables will each form pairwise interaction with ${this.term.term.name}`)

		this.dom.tip.d
			.append('div')
			.selectAll('div')
			.data(this.parent.config.independent.filter(tw => tw && tw.$id != this.term.$id && tw.q.mode != 'spline'))
			.enter()
			.append('div')
			.style('margin', '5px')
			.each(function (tw: any) {
				const elem = select(this).append('label')
				/*const checkbox =*/ elem
					.append('input')
					.attr('type', 'checkbox')
					.property('checked', self.term.interactions.includes(tw.$id))

				elem.append('span').text(' ' + tw.term.name)
			})

		this.dom.tip.d
			.append('button')
			.text('Apply')
			.style('margin', '5px')
			.on('click', () => {
				this.dom.tip.hide()
				this.term.interactions = []
				this.dom.tip.d.selectAll('input').each(function (tw: any) {
					if (select(this).property('checked')) self.term.interactions.push(tw.$id)
				})
				for (const tw of this.parent.config.independent) {
					const interactions = new Set(tw.interactions)
					if (this.term.interactions.includes(tw.$id)) interactions.add(this.term.$id)
					else interactions.delete(this.term.$id)
					tw.interactions = [...interactions]
				}
				this.parent.editConfig(this, this.term)
			})
	}
}

function getQSetter4outcome(regressionType) {
	// only for outcome term
	return {
		integer: regressionType == 'logistic' ? maySetTwoBins : setContMode,
		float: regressionType == 'logistic' ? maySetTwoBins : setContMode,
		geneExpression: regressionType == 'logistic' ? maySetTwoBins : setContMode, //Added geneExpression, but still breaks, need to fix
		categorical: maySetTwoGroups,
		condition: setQ4tteOutcome,
		survival: setQ4tteOutcome
	}
}

// query backend for median and create custom 2 bins with median and boundry
// for logistic independet numeric terms
async function maySetTwoBins(tw, vocabApi, _, state) {
	// if the bins are already binary, do not reset
	if (tw.q.mode == 'binary' && tw.q.lst && tw.q.lst.length == 2) {
		tw.q.mode = 'binary'
		return
	}

	const data = await vocabApi.getPercentile(tw.term, [50], state.termfilter)
	if (data.error || !data.values.length || !Number.isFinite(data.values[0]))
		throw 'cannot get median value: ' + (data.error || 'no data')
	const median = tw.term.type == 'integer' ? Math.round(data.values[0]) : Number(data.values[0].toFixed(2))
	tw.q = {
		mode: 'binary',
		type: 'custom-bin',
		lst: [
			{
				startunbounded: true,
				stopinclusive: true,
				stop: median
			},
			{
				stopunbounded: true,
				startinclusive: false,
				start: median
			}
		]
	}

	tw.q.lst.forEach(bin => {
		bin.label = get_bin_label(bin, tw.q)
	})

	tw.refGrp = tw.q.lst[0].label
}

function setQ4tteOutcome(tw, vocabApi, filter, state) {
	// set q for time-to-event outcome (i.e., condition or survival term)
	if (state.config.regressionType == 'logistic') {
		// if refGrp missing, set to be first group, guaranteed to be "No event / Grade 0"
		if (!tw.refGrp) tw.refGrp = tw.q.groups[0].name
	}
	if (state.config.regressionType == 'cox') {
		if (!tw.q.timeScale) tw.q.timeScale = 'time'
	}
}

async function maySetTwoGroups(tw, vocabApi, filter, state) {
	// if the bins are already binary, do not reset
	const { term, q } = tw

	// TODO clean up logic?

	// not condition, currently can only be categorical
	if (q.mode == 'binary') {
		if (q.type == 'values' && Object.keys(term.values).length == 2) return
		if (q.type == 'predefined-groupset') {
			const idx = q.predefined_groupset_idx
			const t_gs = term.groupsetting
			if (t_gs[idx] && Object.keys(t_gs[idx]).length == 2) return
		}
		if (q.type == 'custom-groupset') {
			const gs = q.customset
			if (gs.groups.filter(g => !g.uncomputable).length == 2) return
		}
	}

	// step 1: check if term has only two computable categories/grades with >0 samples
	// if so, use the two categories as outcome and do not apply groupsetting
	// check the number of samples for computable categories, only use categories with >0 samples
	const data = await vocabApi.getCategories(term, filter)
	if (data.error) throw 'cannot get categories: ' + data.error
	const category2samplecount = new Map() // k: category/grade, v: number of samples
	const computableCategories: string[] = [] // list of computable keys
	const uncomputableCategories: string[] = [] // list of computable keys
	for (const i of data.lst) {
		category2samplecount.set(i.key, i.samplecount)
		if (term.values && term.values[i.key] && term.values[i.key].uncomputable) uncomputableCategories.push(i.key)
		else computableCategories.push(i.key)
	}
	if (computableCategories.length < 2) {
		// TODO UI should reject this term and prompt user to select a different one
		q.type = 'values'
		tw.error = 'less than 2 categories/grades - cannot create separate groups'
		return
	}
	if (computableCategories.length == 2) {
		q.type = 'values'
		// will use the categories from term.values{} and do not apply groupsetting
		// if the two grades happen to be "normal" and "disease" then it will make sense
		// but if the two grades are both diseaes then may not make sense
		// e.g. secondary breast cancer has just 3 and 4
		return
	}

	// step 2: term has 3 or more categories/grades. must apply groupsetting
	const t_gs = term.groupsetting

	// find if term already has a usable groupsetting
	if (
		q.customset &&
		q.customset.groups &&
		q.customset.groups.length == 2 &&
		groupsetNoEmptyGroup(q.customset, category2samplecount)
	) {
		q.type = 'custom-groupset'
		// has a usable custom set
		return
	}

	// step 3: check if the term has predefined groupsetting
	if (t_gs && t_gs.lst) {
		// has predefined groupsetting
		// note!!!! check on input.term.term but not input.term.q

		if (
			q.predefined_groupset_idx >= 0 &&
			t_gs.lst[q.predefined_groupset_idx] &&
			t_gs.lst[q.predefined_groupset_idx].groups.length == 2 &&
			groupsetNoEmptyGroup(t_gs.lst[q.predefined_groupset_idx], category2samplecount)
		) {
			// has a usable predefined groupset
			q.type = 'predefined-groupset'
			// used for groupsetting if one of the group is filter (group.type) rahter than values,
			// Not in use rightnow, if used in future, uncomment following line
			// if (state.activeCohort != -1) q.groupsetting.activeCohort = state.activeCohort
			return
		}

		// step 4: see if any predefined groupset has 2 groups. if so, use that
		const i = t_gs.lst.findIndex(g => g.groups.length == 2)
		if (i != -1 && groupsetNoEmptyGroup(t_gs.lst[i], category2samplecount)) {
			// found a usable groupset
			q.predefined_groupset_idx = i
			q.type = 'predefined-groupset'
			// used for groupsetting if one of the group is filter (group.type) rahter than values,
			// Not in use rightnow, if used in future, uncomment following line
			// if (state.activeCohort != -1) q.groupsetting.activeCohort = state.activeCohort
			return
		}
	}

	// step 5: last resort. divide values[] array into two groups
	const customset = {
		activeCohort: state.activeCohort,
		// creating 3 groups instead of 2 groups since current groupset UI expects first group to be excluded group
		// TODO: refactor client/termsetting/handlers/qualitative.ts to not consider the first group (i.e. group.currentIdx === 0) as the excluded group, but rather to consider group.excluded=true as the excluded group
		groups: [
			{
				name: 'Excluded categories',
				type: 'values',
				values: uncomputableCategories.map(v => {
					return { key: v }
				})
			},
			{
				name: 'Group 1',
				type: 'values',
				values: []
			},
			{
				name: 'Group 2',
				type: 'values',
				values: []
			}
		]
	}
	// TODO use category2samplecount to evenlly divide samples
	const group_i_cutoff = Math.round(computableCategories.length / 2)
	for (const [i, v] of computableCategories.entries()) {
		if (i < group_i_cutoff) customset.groups[1].values.push({ key: v })
		else customset.groups[2].values.push({ key: v })
	}
	q.customset = customset
	q.type = 'custom-groupset'
}

function setContMode(tw) {
	tw.q.mode = 'continuous'
}

function groupsetNoEmptyGroup(gs, c2s) {
	// return true if a groupset does not have empty group
	for (const g of gs.groups) {
		let total = 0
		if (g.type == 'values') {
			for (const i of g.values) total += c2s.get(i.key) || 0
			if (total == 0) return false
		}
	}
	return true
}

export function getGeneVariantWildtypeGrp(tw, sampleCounts) {
	/* for a gene variant term, find the wildtype group of the groupset in use
	returns the group name, which is also the sample count key
	returns undefined when the groupset has no wildtype group (e.g. bi-/mono-allelic),
	or when the wildtype group has no samples
	*/
	const groupset =
		tw.q.type == 'predefined-groupset'
			? tw.term.groupsetting?.lst?.[tw.q.predefined_groupset_idx]
			: tw.q.type == 'custom-groupset'
			? tw.q.customset
			: null
	if (!groupset?.groups) return
	for (const g of groupset.groups) {
		if (g.type != 'filter') continue
		/* a wildtype group matches samples without alteration, indicated by
		tvs.genotype='wt' for mutation data and tvs.cnvWT for continuous cnv data
		(see getPredefinedGroupsets() in client/tw/geneVariant.ts) */
		const isWt = g.filter?.lst?.some(i => i.tvs && (i.tvs.genotype == 'wt' || i.tvs.cnvWT))
		if (!isWt) continue
		if (sampleCounts.find(i => i.key == g.name)) return g.name
	}
}

function getLogisticOutcomeNonref(outcome) {
	// outcome is the outcome term-wrapper {q{}, refGrp, term{}}
	if (outcome.term.type == 'condition') {
		// condition term does not use q.type
		// from q.groups[], return the str name that's not refgrp
		for (const i of outcome.q.groups) {
			if (i.name != outcome.refGrp) return i.name
		}
		throw 'nonref group not found for logistic outcome'
	}
	// not condition term;
	// depending on q.type, find the non-ref group and return its name
	if (outcome.q.type == 'predefined-groupset') {
		if (!Number.isInteger(outcome.q.predefined_groupset_idx))
			throw 'outcome.q.predefined_groupset_idx not integer when q.type is "predefined-groupset"'
		if (!outcome.term.groupsetting) throw 'outcome.term.groupsetting missing'
		const grpset = outcome.term.groupsetting.lst[outcome.q.predefined_groupset_idx]
		if (!grpset) throw 'groupset not found by outcome.q.predefined_groupset_idx'
		const nonrefgrp = grpset.groups.find(i => i.name != outcome.refGrp)
		if (!nonrefgrp) throw 'non-ref group not found for predefined-groupset'
		return nonrefgrp.name
	}
	if (outcome.q.type == 'custom-groupset') {
		if (!outcome.q.customset) throw 'outcome.q.customset missing'
		const nonrefgrp = outcome.q.customset.groups.find(i => i.name != outcome.refGrp)
		if (!nonrefgrp) throw 'non-ref group not found for custom-groupset'
		return nonrefgrp.name
	}
	if (outcome.q.type == 'values') {
		if (!outcome.term.values) throw 'outcome.term.values{} missing'
		for (const k in outcome.term.values) {
			const v = outcome.term.values[k]
			if (v.label != outcome.refGrp) return v.label
		}
		throw 'unknown nonref group from outcome.term.values'
	}
	if (outcome.q.type == 'custom-bin') {
		const nonrefbin = outcome.q.lst.find(i => i.label != outcome.refGrp)
		if (!nonrefbin) throw 'non-ref bin is not found for custom-bin'
		return nonrefbin.label
	}
	if (outcome.q.type == 'regular-bin') {
		throw 'do not know a way to find computed bin list for type=regular-bin'
	}
	throw 'unknown outcome.q.type'
}

function getCoxOutcomeEventLabel(tw) {
	let eventLabel
	if (!tw.term.values) throw 'tw.term.values missing'
	if (tw.term.type == 'condition') {
		const grades = Object.keys(tw.term.values).map(k => {
			const grade = Number(k)
			if (!Number.isFinite(grade)) throw 'grade is not a number'
			return grade
		})
		const startGrade = tw.q.breaks[0]
		const endGrade = Math.max(...grades)
		eventLabel = `Grades ${startGrade}-${endGrade}`
	} else if (tw.term.type == 'survival') {
		const exitCodes = Object.keys(tw.term.values).map(k => {
			const code = Number(k)
			if (!Number.isFinite(code)) throw 'exit code is not a number'
			return code
		})
		// exit codes can be 0=alive,1=dead; 1=alive,2=dead; etc. (see Surv() in R)
		// so using max exit code value as the exit code of the event
		eventLabel = tw.term.values[Math.max(...exitCodes)].label
	} else {
		throw 'unexpected tw.term.type'
	}
	return eventLabel
}
