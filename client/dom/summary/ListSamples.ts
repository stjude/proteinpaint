import type { AppApi } from '#rx'
import { TermTypes, type TermWrapper, type NumericBin } from '#types'
import type { AnnotatedSampleData, AnnotatedSampleEntry } from '../../types/termdb'
import type { TableColumn, TableRow, Menu } from '#dom'
import { getGroupFilterEntry } from '../../mass/groups.js'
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
import {
	isNumericTerm,
	roundValueAuto,
	isStrictNumeric,
	isFractionTw,
	getFractionTvsTerm,
	getStoredValueRange
} from '#shared'
import { filterJoin } from '#filter'
import { addGvRowVals, addGvCols } from '#plots/barchart/barchart.events.js'
import { defaultUiLabels } from '#plots/PlotBase.ts'

/** Temp type scoped for this file.
 * Properties required in the plot arg. */
type ScopedPlot = {
	chartId?: string //value of divideBy term
	seriesId?: string //value of overlay term
	key: any //value of the plot itself
}

type ScopedBins = {
	[key: string]: {
		[key: string]: NumericBin
	}
}

type ListSamplesOpts = {
	app: AppApi
	termfilter: any
	term: TermWrapper
	term2?: TermWrapper
	term0?: TermWrapper
	plot: ScopedPlot
	bins?: ScopedBins
	start?: number | null | undefined
	end?: number | null | undefined
	/** the menu that shows the table of setTableData(), hidden when a sample is opened in sample view */
	tip?: Menu
}

/** Constructs the list sample argument needed for the server request.
 * Maybe used for showing the samples to user or creating filters. */
export class ListSamples {
	app: AppApi
	/** From the state. Should include .filter:{} and .filter0:{} */
	termfilter: any
	/** Rendered plot obj */
	plot: ScopedPlot
	/** Created by the server */
	bins: ScopedBins

	t1: TermWrapper
	t2: TermWrapper | null
	t0?: TermWrapper | null
	terms: TermWrapper[]
	contTerm?: TermWrapper | null
	overlayTerm?: TermWrapper | null

	/** Indicates a reduced range for the bin (e.g. violin brush) */
	useRange: boolean = false
	start?: number | null
	end?: number | null
	tip?: Menu

	/*******************
	 * Created objects *
	 *******************/
	tvslst: {
		type: 'tvslst'
		in: true
		join: 'and'
		lst: any[]
	}
	/** For filtering gene variant terms later */
	geneVariant = {}

	constructor(opts: ListSamplesOpts) {
		if (!opts.term) throw new Error('Missing .term argument')

		this.app = opts.app
		this.termfilter = opts.termfilter
		this.plot = opts.plot
		this.bins = opts.bins || {}
		this.tip = opts.tip

		this.t1 = opts.term
		this.t2 = opts.term2 || null
		this.t0 = opts.term0 || null

		const { term, term2 } = opts
		this.contTerm = 'mode' in term.q && term.q.mode == 'continuous' ? term : term2
		this.overlayTerm = term === this.contTerm ? term2 : term
		this.terms = [this.t1]

		if (
			(isStrictNumeric(opts.start) && !isStrictNumeric(opts.end)) ||
			(!isStrictNumeric(opts.start) && isStrictNumeric(opts.end))
		) {
			throw new Error('Both start and end must be provided for range filtering')
		}

		if (isStrictNumeric(opts.start) && isStrictNumeric(opts.end)) {
			this.useRange = true
			this.start = opts.start
			this.end = opts.end
		}

		this.tvslst = {
			type: 'tvslst',
			in: true,
			join: 'and',
			lst: []
		}
		this.getTvsLst()
	}

	getTvsLst(): void {
		this.getTvsLstEntry(1)
		if (this.t2) {
			this.terms.push(this.t2)
			this.getTvsLstEntry(2)
		}
		if (this.t0) {
			this.terms.push(this.t0)
			this.getTvsLstEntry(0)
		}
	}

	getTvsLstEntry(termNum: number): void {
		const tw = this[`t${termNum}`]
		if (!tw) throw new Error('Missing term wrapper')
		if (tw.term.type === TermTypes.GENE_VARIANT) {
			this.geneVariant[`t${termNum}value`] = this.plot.seriesId
			return
		}
		const key: any = termNum == 0 ? this.plot.chartId : this.plot.seriesId
		if (!key && key !== 0) return

		if (isFractionTw(tw)) {
			/** A fraction termCollection resolves to one numeric value per sample, so it
			 * filters by the range of the clicked bin (or the brushed range), never by a
			 * member key: tvs.values[] is read by the server as a brush on a single member
			 * term. The numerator/denominator selection lives in q{} of the tw, but must be
			 * carried on the term of the standalone tvs. */
			const tvs = this.createTvsRanges({ term: getFractionTvsTerm(tw) }, termNum, key)
			this.tvslst.lst.push({ type: 'tvs', tvs })
			return
		}

		let tvsEntry = {
			type: 'tvs',
			tvs: {
				term: tw.term
			}
		}

		//TODO: delete isContinuousOrBinned and tests if isNumericTerm works
		if (this.isContinuousOrBinned(tw, termNum)) {
			tvsEntry.tvs = this.createTvsRanges(tvsEntry.tvs, termNum)
		}
		// this may not be needed if there is tvsEntry.tvs.ranges[]?
		tvsEntry = this.createTvsValues(tvsEntry, tw, key)

		this.tvslst.lst.push(tvsEntry)
	}

	createTvsValues(tvsEntry: any, tw: any, key: string): any {
		const { Sample } = Object.assign({}, defaultUiLabels, this.app.vocabApi?.termdbConfig?.uiLabels || {})
		if (
			(tw?.q?.type == 'custom-groupset' || tw?.q?.type == 'predefined-groupset') &&
			tw.term.type !== TermTypes.GENE_VARIANT
		) {
			const groupset =
				tw.q.type == 'custom-groupset' ? tw.q.customset : tw.term.groupsetting.lst[tw.q.predefined_groupset_idx]
			const group = groupset.groups.find(group => group.name == key)
			if (!group) throw new Error(`Group not found in groupset for ${tw.term.name}: ${key}`)
			tvsEntry.tvs.values = group.values
		} else if (tw.term.type === TermTypes.SAMPLELST) {
			if (!tw.term.values?.[key]) throw new Error(`${Sample} list not found for ${tw.term.name}: ${key}`)
			// a tvs that lists the samples of the category, or the filter that defines its group
			tvsEntry = getGroupFilterEntry(tw, key)
		} else {
			tvsEntry.tvs.values = [{ key }]
		}
		if (tw.term.type === TermTypes.CONDITION) {
			Object.assign(tvsEntry.tvs, {
				bar_by_grade: tw.q?.bar_by_grade || null,
				value_by_max_grade: tw.q.value_by_max_grade
			})
		}
		return tvsEntry
	}

	createTvsRanges(tvs: any, termNum: number, key?: string): any {
		const tw = this[`t${termNum}`]
		// continuous term should always use start/stop instead of any computed bin
		const bins = tw != this.contTerm && this.bins[`term${termNum}`]
		const idOrLabel = key ? key : tw === this.overlayTerm ? this.plot.seriesId : tw === this.t0 ? this.plot.chartId : ''
		const hasIdOrLabel = idOrLabel !== '' && idOrLabel != null
		const overlayOrChartBin = hasIdOrLabel ? bins?.[String(idOrLabel)] : undefined
		const uncomputable = Object.entries(tw.term?.values ?? {}).find(
			([_, v]: [string, any]) => v.label === key && v?.uncomputable
		)?.[0]?.[0]

		if (overlayOrChartBin) {
			tvs.ranges = [overlayOrChartBin]
		} else if (uncomputable) {
			/** Uncomputable values will not have bins defined but
			 * require a value for filtering. Manually adding the
			 * uncomputable key and label filters appropriately.*/
			if (!tvs.ranges) tvs.ranges = []
			tvs.ranges.push({
				value: uncomputable,
				label: idOrLabel
			})
		} else {
			/** Continuous terms may not have bins defined
			 * but range property is required. */
			tvs.ranges = []
		}

		if (!overlayOrChartBin && this.useRange) {
			/** May need to limit the range (e.g. violin brush) or add
			 * a range when no bins exist for the query to succeed.
			 * The range is of the plotted values, which server getData() scaled
			 * or transformed by tw.q, while the filter tests the stored values. */
			const { start, stop } = getStoredValueRange(tw.q, this.start as number, this.end as number)
			if (tvs.ranges.length > 0 && tvs.ranges[0]?.start !== undefined) {
				tvs.ranges[0].start = start
				tvs.ranges[0].stop = stop
			} else {
				tvs.ranges = [
					{
						start,
						stop,
						startinclusive: true,
						stopinclusive: true,
						startunbounded: false,
						stopunbounded: false
					}
				]
			}
		}
		return tvs
	}

	//TODO: Remove entirely??
	isContinuousOrBinned(tw: TermWrapper, termNum: number): boolean {
		if (!('mode' in tw.q)) return false
		return (
			tw.q?.mode === 'continuous' || (isNumericTerm(tw.term) && Object.keys(this.bins[`term${termNum}`]).length != 0)
		)
	}

	async getData(): Promise<AnnotatedSampleData> {
		const { sample } = Object.assign({}, defaultUiLabels, this.app.vocabApi?.termdbConfig?.uiLabels || {})
		try {
			const opts = {
				terms: this.terms,
				filter: filterJoin([this.termfilter.filter, this.tvslst]),
				filter0: this.termfilter.filter0,
				isSummary: true
			}
			const data = await this.app.vocabApi.getAnnotatedSampleData(opts)
			if (!data) throw new Error(`No ${sample} data returned`)
			return data
		} catch (e: any) {
			if (e instanceof Error) throw e
			else {
				throw new Error(`Error fetching ${sample} data: ${e.message || e}`)
			}
		}
	}

	/** Formats the data for #dom/table/renderTable() */
	// also returning a samples[] array that includes samples
	// that pass the filtering steps
	// TODO: make a general function to get and filter sample data upon
	// selecting a bar/violin (similar to "getSamples" in
	// "client/plots/barchart.events.js"). This sample data can then be used
	// for listing samples, create group, create cohort, create filter, etc.
	setTableData(data: AnnotatedSampleData): [TableRow[], TableColumn[], AnnotatedSampleEntry[]] {
		//Validation check
		const foundInvalidGvTerm = [this.t1, this.t2, this.t0].find(tw => {
			return tw && tw.term.type === TermTypes.GENE_VARIANT && (tw?.q as any)?.type == 'values'
		})
		if (foundInvalidGvTerm) throw new Error('q.type = values are not supported for gene variant terms')

		//Formatting rows
		const rows: TableRow[] = []
		// the name of a sample is a button to open sample view, a link or text
		const display = getSampleNameDisplay(
			this.app.vocabApi.termdbConfig,
			getCurrentCohortChartTypes(this.app.getState())
		)

		const samples: AnnotatedSampleEntry[] = []
		// the aliases of the sample of each row, for the alias column
		const rowAliases = new Map<TableRow, string[] | undefined>()
		for (const s of Object.values(data.lst)) {
			const filterSample = this.mayFilterGVSample(s)
			if (filterSample) continue
			const sampleId = typeof s.sample === 'string' ? s.sample : String(s.sample)
			const sampleName = data.refs.bySampleId[sampleId].label
			const link = getSampleNameLink(display, s, s.sample, () => {
				this.tip?.hide()
				openSampleView(this.app, { sampleId: s.sample, sampleName })
			})
			const row: any[] = [getSampleNameCell(sampleName, link)]
			rowAliases.set(row, data.refs.bySampleId[sampleId].aliases)
			const term1Sample = s[this.t1.$id!]
			if (term1Sample) {
				/** Forcing 'value' property because ts requires explicit property access
				 * that contradicts with the AnnotatedSampleEntry type definition.
				 * Both objs are correct in this case.
				 *
				 * If modifying this code, double check the types and usages.*/
				if (this.t1?.q?.hiddenValues && this.t1.q.hiddenValues?.[term1Sample?.['value']]) {
					continue //skip hidden values
				} else this.addRowValue(s, this.t1, row)
			} else continue //skip rows with no term value
			if (this.t2) {
				const term2Sample = s[this.t2.$id!]
				if (!term2Sample) continue
				if (this.t2?.q?.hiddenValues && this.t2.q.hiddenValues?.[term2Sample?.['value']]) continue //skip hidden values
				this.addRowValue(s, this.t2, row)
			}
			if (this.t0) {
				const term0Sample = s[this.t0.$id!]
				if (!term0Sample) continue
				if (this.t0?.q?.hiddenValues && this.t0.q.hiddenValues?.[term0Sample?.['value']]) continue //skip hidden values
				this.addRowValue(s, this.t0, row)
			}
			rows.push(row)
			samples.push(s)
		}
		const { Sample } = Object.assign({}, defaultUiLabels, this.app.vocabApi?.termdbConfig?.uiLabels || {})
		//Formatting columns
		const columns: TableColumn[] = [{ label: Sample }]
		// the alias column follows the sample column, when a listed sample has an alias
		if (hasSampleAlias(rows, row => rowAliases.get(row))) {
			columns.push({ label: sampleAliasLabel })
			for (const row of rows) row.splice(1, 0, getSampleAliasCell(rowAliases.get(row)))
		}
		this.addColValue(this.t1, columns)
		if (this.t2) this.addColValue(this.t2, columns)
		if (this.t0) this.addColValue(this.t0, columns)

		return [rows, columns, samples]
	}

	mayFilterGVSample(sample: AnnotatedSampleEntry): boolean {
		let filterSample = false
		for (const [idx, tw] of [this.t0, this.t1, this.t2].entries()) {
			if (!tw) continue
			if (tw.term.type !== TermTypes.GENE_VARIANT) continue
			if (!this.geneVariant[`t${idx}value`]) continue
			/** See comment in setTableData() about 'value' property */
			const value = sample?.[tw.$id!]?.['value']
			if (value != this.geneVariant[`t${idx}value`]) {
				filterSample = true
				break
			}
		}
		return filterSample
	}

	addRowValue(s: any, tw: TermWrapper, row: TableRow): void {
		if (tw.term.type === TermTypes.GENE_VARIANT) {
			//This func mutates row directly
			addGvRowVals(s, tw, row, this.app.vocabApi.termdbConfig?.mclass)
			return
		}

		const sample = s[tw.$id!]
		let formattedVal
		if (isNumericTerm(tw.term) || isFractionTw(tw)) {
			// a fraction termCollection is one numeric value per sample, unlike a values-mode
			// collection that keeps one value per member term, handled below
			formattedVal = roundValueAuto(sample.value)
		} else if (tw.term.type === TermTypes.SURVIVAL) {
			/** Use key for term value, not value (value == time elapsed) */
			formattedVal = tw.term.values?.[sample.key]?.label || sample.key
		} else if (tw.term.type === TermTypes.TERM_COLLECTION && typeof sample.value === 'object') {
			/** termCollection value is a JSON object of {memberId: numericValue, ...}.
			 *  Format as a readable string using member term names when available. */
			const termlst: any[] = (tw.term as any).termlst || []
			const parts: string[] = []
			for (const [id, val] of Object.entries(sample.value)) {
				const name = termlst.find((t: any) => (t.id || t.name) === id)?.name || id
				parts.push(`${name}: ${roundValueAuto(val as number)}`)
			}
			formattedVal = parts.join(', ')
		} else {
			formattedVal = tw.term.values?.[sample.value]?.label || sample.value
		}
		row.push({ value: formattedVal })
	}

	addColValue(tw: TermWrapper, columns: TableColumn[]): void {
		if (tw.term.type === TermTypes.GENE_VARIANT) {
			//This func mutates columns directly
			addGvCols(tw, columns)
		} else {
			columns.push({ label: tw.term.name })
		}
	}
}
