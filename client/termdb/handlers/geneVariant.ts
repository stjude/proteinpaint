import {
	Menu,
	make_radios,
	addGeneSearchbox,
	GeneSetEditUI,
	table2col,
	renderSampleTypeSelect,
	renderSampleTypesByTermsSelect,
	getSelectedSampleTypes,
	mayGetSampleTypeLabel,
	renderCheckboxSelect,
	getSelectedCheckboxValues
} from '#dom'
import type { VocabApi, DtAssayAvailabilityTerm } from '#types'
import { getQuerySampleTypesByTerms, getOriginLabel, canQueryDtByRegion } from '#shared/terms.js'
import { dtTerms, dtcnv, dtsnvindel, morigin } from '#shared/common.js'
import { isEligibleForAllelicGroupset } from '../../tw/geneVariant'
import { mayShowRememberedGvQ } from './rememberedGvQ.ts'

type Opts = {
	holder: any
	app: any
	genomeObj: any
	dt?: number // dt to search, if missing will use first available dt in ds
	msg?: string // message to be displayed below search bar
	usecase?: { target?: string }
	/** true when the consumer keeps the q of the selected term, see SearchHandlerOpts in
	 * client/termdb/TermTypeSearch.ts. Remembered settings are only offered when it does */
	keepsQ?: boolean
	callback: (tw: any) => Promise<void>
}

type BySampleType = { [index: number]: DtAssayAvailabilityTerm }

export class SearchHandler {
	opts: any
	dom: any
	mutationTypeRadio: any
	mutationTypeTerms!: any[]
	inputTypeRadio: any
	originSelect?: any[]
	queryOrigins?: string[]
	sampleTypeSelect?: any
	querySampleTypes?: any
	querySampleTypesByTerms?: any
	term: any // tw.term
	q: any // tw.q
	callback: any
	maxNumGenes: any
	/** whether the single gene input was last built to take a region too, see searchGene() */
	searchAllowsCoord?: boolean

	async init(opts: Opts) {
		this.opts = opts
		this.dom = {}
		this.term = { type: 'geneVariant' }
		// for matrix, only display gene search box and not other
		// selectors (e.g. mutation type/origin/etc.) because matrix will
		// ignore properties set by these selectors in tw.q{}
		// TODO: support full geneVariant termwrapper in matrix
		this.q = { type: opts.usecase?.target == 'matrix' ? 'values' : 'predefined-groupset' }
		this.callback = opts.callback
		if (opts.usecase?.target == 'matrix') {
			opts.holder.style('padding', '5px 10px 10px 25px')
			this.dom.searchDiv = opts.holder
				.append('div')
				.attr('data-testid', 'sjpp-genevariant-geneSearchDiv')
				.style('padding-left', '3px')
			this.searchGene()
			return
		}
		this.maxNumGenes = this.opts.app.vocabApi.termdbConfig?.maxGeneVariantGeneSetSize || 200 // max # genes allowed
		opts.holder.style('padding', '5px 10px 10px 25px')
		this.dom.typeSettingDiv = opts.holder.append('div')
		this.dom.searchDiv = opts.holder
			.append('div')
			.attr('data-testid', 'sjpp-genevariant-geneSearchDiv')
			.style('padding-left', '3px')
		// settings remembered for the gene(s) just picked, filled in by mayShowRememberedQ()
		this.dom.reuseDiv = opts.holder.append('div').style('display', 'none').style('margin-top', '10px')
		this.dom.msgDiv = opts.holder
			.append('div')
			.style('display', 'none')
			.style('font-size', '.7em')
			.style('margin-top', '5px')
			.style('padding-left', '3px')
		if (opts.msg) this.dom.msgDiv.style('display', 'block').text(opts.msg)

		// get child dt terms
		getChildTerms(this.term, this.opts.app.vocabApi)

		// child terms and mutation types are both origin-agnostic and ordered by data type
		const mutationTypeTerms: any[] = this.term.childTerms.map((childTerm, childTermIdx) => ({
			...structuredClone(childTerm),
			childTermIdx
		}))

		// add in bi/mono-allelic mutation type, if applicable
		if (isEligibleForAllelicGroupset(this.term, this.opts.app.vocabApi))
			/* unlike the child dt terms above, this one spans two dts, so it declares them rather
			than carrying a single .dt -- the same way its groupset does, see
			listPredefinedGroupsets() in client/tw/geneVariant.ts. Read by mayShowRememberedQ() */
			mutationTypeTerms.push({
				name: 'Bi/mono-allelic',
				dts: [dtsnvindel, dtcnv],
				childTermIdx: this.term.childTerms.length
			})

		// kept to name and match the selected mutation type in mayShowRememberedQ()
		this.mutationTypeTerms = mutationTypeTerms

		// get index of mutation type term to select in mutation type radios
		const mutationTypeTermIdx = opts.dt ? mutationTypeTerms.findIndex(t => t.dt == opts.dt) : 0
		if (!Number.isInteger(mutationTypeTermIdx) || mutationTypeTermIdx == -1)
			throw new Error('invalid mutation type term index')

		{
			const table = table2col({ holder: this.dom.typeSettingDiv, margin: '0px 0px 15px 0px' })
			// create radios for mutation type
			{
				const [td1, td2] = table.addRow()
				td1.text('Mutation Type')
				this.mutationTypeRadio = make_radios({
					holder: td2.attr('data-testid', 'sjpp-genevariant-mutationTypeRadios'),
					styles: { display: 'inline-block' },
					options: mutationTypeTerms.map((t, i) => {
						return {
							label: t.name,
							value: i,
							checked: i == mutationTypeTermIdx,
							testid: 'sjpp-genevarianttermdbhandler-radio-' + t.name
						}
					}),
					callback: v => {
						this.toggleGeneSetRadioDisplay(v)
						this.mayUpdateCoordSearch()
						this.updateOriginSelect()
						/* any remembered settings still waiting for a choice were offered against the
						mutation type selected when the gene was picked -- both their order and their
						"Continue with ..." option, see mayShowRememberedQ() -- so a changed radio leaves
						them stale. Cleared rather than re-rendered, since the gene is picked again below */
						this.clearRememberedQ()
						// return focus to the gene search box so the user can type a gene right away
						this.focusSearchbox()
					}
				})
			}
			// create radios for type of gene input
			{
				const [td1, td2] = table.addRow()
				td1.text('Input Type')
				this.inputTypeRadio = make_radios({
					holder: td2.attr('data-testid', 'sjpp-genevariant-genesetTypeRadios'),
					styles: { display: 'inline-block' },
					options: [
						{
							label: this.getSingleInputLabel(),
							value: 'single',
							checked: true,
							testid: 'sjpp-genevarianttermdbhandler-singlegene'
						},
						{ label: 'Gene Set', value: 'geneset', checked: false, testid: 'sjpp-genevarianttermdbhandler-geneset' }
					],
					callback: v => {
						// the gene input is rebuilt empty, so any settings offered for the gene that
						// was in it are waiting on a choice the user can no longer make sense of
						this.clearRememberedQ()
						if (v == 'single') this.searchGene()
						else this.searchGeneSet()
					}
				})
			}
			{
				this.dom.originSelectRow = table.addRow()
				if (!this.opts.app.vocabApi.termdbConfig?.hideSampleTypeSelect) this.dom.sampleTypeSelectRow = table.addRow()
				this.updateOriginSelect()
			}
		}
		this.toggleGeneSetRadioDisplay(mutationTypeTermIdx)
		this.searchGene()
	}

	updateOriginSelect() {
		const [td1, td2] = this.dom.originSelectRow
		td2.selectAll('*').remove()
		this.queryOrigins = this.getQueryOrigins()
		this.originSelect = this.renderOriginSelect()
		if (this.originSelect) {
			td1.style('display', null).text('Origin')
			td2.style('display', null).style('padding-left', '10px')
		} else {
			td1.style('display', 'none')
			td2.style('display', 'none')
		}
		this.updateSampleTypeSelect()
	}

	/* the byOrigin{} of the selected mutation type's dt, present only when the dataset
	splits that dt by origin */
	getByOrigin() {
		const mutationType = this.getSelectedMutationType()
		if (!Number.isInteger(mutationType?.dt)) return
		return this.opts.app.vocabApi.termdbConfig?.assayAvailability?.byDt?.[mutationType.dt]?.byOrigin
	}

	getQueryOrigins(): string[] | undefined {
		const byOrigin = this.getByOrigin()
		if (!byOrigin) return
		const origins = Object.keys(byOrigin)
		for (const origin of origins) {
			if (!morigin[origin]) throw new Error(`unknown origin '${origin}'`)
		}
		return origins.sort((a, b) => (morigin[a].order ?? Infinity) - (morigin[b].order ?? Infinity))
	}

	renderOriginSelect() {
		if (!this.queryOrigins || this.queryOrigins.length <= 1) return
		const [, td2] = this.dom.originSelectRow
		const byOrigin = this.getByOrigin()
		return renderCheckboxSelect(
			td2,
			this.queryOrigins.map(origin => ({ value: origin, label: byOrigin[origin].label || origin })),
			{
				className: 'sjpp-genesearch-origin-checkboxes',
				lastCheckedTitle: 'At least one origin must be selected',
				onChange: () => this.updateSampleTypeSelect()
			}
		)
	}

	updateSampleTypeSelect() {
		this.querySampleTypes = this.getQuerySampleTypes()
		if (!this.dom.sampleTypeSelectRow) return
		const [td1, td2] = this.dom.sampleTypeSelectRow
		this.querySampleTypesByTerms = getQuerySampleTypesByTerms(
			this.opts.app.vocabApi.termdbConfig?.sampleTypesByTerms,
			this.querySampleTypes
		)
		if (this.querySampleTypesByTerms) {
			this.sampleTypeSelect = renderSampleTypesByTermsSelect(
				td2,
				this.querySampleTypesByTerms,
				this.opts.app.vocabApi.termdbConfig
			)
		} else {
			this.sampleTypeSelect = renderSampleTypeSelect(td2, this.querySampleTypes, this.opts.app.vocabApi.termdbConfig)
		}
		if (this.sampleTypeSelect) {
			td1.style('display', null).text('Sample Type')
			td2.style('display', null).style('padding-left', '10px')
		} else {
			td1.style('display', 'none')
			td2.style('display', 'none')
		}
	}

	// get sample types that are present in the selected data type
	getQuerySampleTypes(): number[] | undefined {
		const mutationType = this.getSelectedMutationType()
		if (!mutationType) return
		const querySampleTypes: number[] = []
		if (mutationType.dt) {
			const sampleTypes = this.getDtSampleTypes(mutationType.dt, this.getSelectedOrigins())
			if (!sampleTypes) return
			querySampleTypes.push(...sampleTypes)
		} else if (mutationType.dts) {
			// mutation type has multiple dts
			// get intersection of sample types available for those dts
			const sampleTypeSets = mutationType.dts.map(dt => this.getDtSampleTypes(dt))
			if (!sampleTypeSets.length) throw new Error('no sample types available')
			// a dt that declares no sample types leaves nothing to intersect, so return
			// undefined for the mutation type, as the single-dt branch above does. an
			// empty array must not be returned: it reads as "no sample type is queryable"
			// to mayApplySampleType() and to the server's assay availability filter
			if (sampleTypeSets.some(sampleTypes => !sampleTypes)) return
			for (const sampleType of sampleTypeSets[0] || []) {
				if (sampleTypeSets.slice(1).every(sampleTypes => sampleTypes?.has(sampleType))) {
					querySampleTypes.push(sampleType)
				}
			}
		}
		// do not assign to this.querySampleTypes here because
		// this.querySampleTypes must be assigned any return value
		// of this function, which may be undefined (see earlier
		// returns above)
		return querySampleTypes
	}

	/* sample types that have samples for one dt. they may be declared directly on the dt,
	or nested under one or more origins (e.g. somatic and germline each assayed on primary
	and PDX samples). for an origin-split dt, return the union across selected origins.
	returns undefined when the dt declares no sample types */
	getDtSampleTypes(dt: number, origins?: string[]): Set<number> | undefined {
		const dtConfig = this.opts.app.vocabApi.termdbConfig?.assayAvailability?.byDt?.[dt]
		if (!dtConfig) return
		const bySampleTypes: BySampleType[] = []
		if (dtConfig.bySampleType) bySampleTypes.push(dtConfig.bySampleType)
		else if (dtConfig.byOrigin) {
			for (const origin of origins || Object.keys(dtConfig.byOrigin)) {
				const o: { bySampleType?: BySampleType } | undefined = dtConfig.byOrigin[origin]
				if (!o) throw new Error(`unknown origin '${origin}' for dt ${dt}`)
				if (o.bySampleType) bySampleTypes.push(o.bySampleType)
			}
		}
		if (!bySampleTypes.length) return
		const sampleTypes = new Set<number>()
		for (const bySampleType of bySampleTypes) {
			for (const [k, v] of Object.entries(bySampleType)) {
				if (v.hasSamples) sampleTypes.add(Number(k))
			}
		}
		return sampleTypes
	}

	// hide gene set radio when mutation type is cnv
	// because cnv of one gene can disguise cnv of another gene
	// example: if sample has cnv amplification in geneA and
	// cnv deletion in geneB, classification of the sample will
	// be ambiguous
	toggleGeneSetRadioDisplay(mutationTypeIdx) {
		const childTerm = this.mutationTypeTerms[mutationTypeIdx]
		const geneSetDiv = this.inputTypeRadio.divs.filter(d => {
			if (d.value != 'single' && d.value != 'geneset') throw new Error('unexpected input type radio value')
			return d.value == 'geneset'
		})
		const geneInput = this.inputTypeRadio.inputs.filter(d => {
			if (d.value != 'single' && d.value != 'geneset') throw new Error('unexpected input type radio value')
			return d.value == 'single'
		})
		if (childTerm?.dt == dtcnv) {
			// mutation type is cnv
			// hide gene set radio button
			geneSetDiv.style('display', 'none')
			// select single gene radio button
			geneInput.node().click()
		} else {
			// mutation type is not cnv
			// can display gene set radio button
			geneSetDiv.style('display', 'inline-block')
		}
	}

	searchGene() {
		const searchDiv = this.dom.searchDiv
		searchDiv.selectAll('*').remove()
		searchDiv.style('margin', '10px 0px')
		this.searchAllowsCoord = this.allowCoord()
		const geneSearch: any = addGeneSearchbox({
			tip: new Menu({ padding: '0px' }),
			genome: this.opts.genomeObj,
			row: searchDiv,
			/* a gene resolves to its symbol alone, not to its coordinates, which the server maps to
			the gene's isoform when querying it */
			searchOnly: 'gene',
			allowCoord: this.searchAllowsCoord,
			callback: async () => await this.selectGene(geneSearch)
		})
		this.dom.searchbox = geneSearch.searchbox
		searchDiv.select('.sja_genesearchinput').style('margin', '0px')
	}

	/** whether the single gene input also accepts a coordinate, which is only where each dt that
	 * the term is queried for can be queried by a region, see getGvQueryMethods() in
	 * server/src/mds3.gvQueryMethods.ts */
	allowCoord(): boolean {
		const dts = this.getQueryDts()
		const queries = this.opts.app.vocabApi.termdbConfig?.queries
		return dts.length > 0 && dts.every(dt => canQueryDtByRegion(queries, dt))
	}

	/** the dts that the term is queried for: those of the selected mutation type, or, for the
	 * matrix, which shows no mutation type radios and queries a term for every dt, all of the
	 * dataset's */
	getQueryDts(): number[] {
		if (this.opts.usecase?.target == 'matrix') {
			// getChildTerms() requires the queries, which a dataset without geneVariant data lacks
			if (!this.opts.app.vocabApi.termdbConfig?.queries) return []
			const term: any = {}
			getChildTerms(term, this.opts.app.vocabApi)
			return term.childTerms.map(t => t.dt)
		}
		const mutationType = this.getSelectedMutationType()
		if (!mutationType) return []
		// bi/mono-allelic spans two dts, see init()
		return mutationType.dts || [mutationType.dt]
	}

	getSingleInputLabel(): string {
		return this.allowCoord() ? 'Single gene or region' : 'Single Gene'
	}

	/** the single gene input takes a region for some mutation types and not others, see
	 * allowCoord(), so it is relabeled for the selected one, and rebuilt when it is the input
	 * shown. The rebuilt box is empty, which loses no choice, as picking a gene is what submits */
	mayUpdateCoordSearch() {
		const label = this.getSingleInputLabel()
		this.inputTypeRadio.labels
			.filter(d => d.value == 'single')
			.select('span')
			.html('&nbsp;' + label)
		const single = this.inputTypeRadio.inputs.filter(d => d.value == 'single').property('checked')
		if (single && this.allowCoord() != this.searchAllowsCoord) this.searchGene()
	}

	/** focus on the search box of the current gene input (single gene or gene set) */
	focusSearchbox() {
		this.dom.searchbox?.node()?.focus()
	}

	// TODO: support sample type selection here too
	searchGeneSet() {
		this.dom.searchDiv.selectAll('*').remove()
		this.dom.searchDiv.style('margin-top', '0px')
		this.dom.geneSetEditUI = new GeneSetEditUI({
			holder: this.dom.searchDiv.append('div'),
			genome: this.opts.genomeObj,
			vocabApi: this.opts.app.vocabApi,
			nameInput: true,
			maxNumGenes: this.maxNumGenes,
			callback: async result => await this.selectGeneSet(result)
		})
		this.dom.searchbox = this.dom.geneSetEditUI.geneSearch?.searchbox
		this.dom.searchDiv.select('.sja_genesetinput').style('padding', '0px').style('margin-top', '-10px')
	}

	async selectGene(geneSearch) {
		if (geneSearch.geneSymbol) {
			const name = geneSearch.geneSymbol
			Object.assign(this.term, {
				id: name,
				name,
				genes: [
					{
						kind: 'gene',
						id: name,
						gene: name,
						name,
						type: 'geneVariant'
					}
				],
				type: 'geneVariant'
			})
		} else if (geneSearch.chr && Number.isInteger(geneSearch.start) && Number.isInteger(geneSearch.stop)) {
			const { chr } = geneSearch
			// typed 1-based and inclusive, see string2exactCoord() in shared/utils/src/common.ts
			const start = geneSearch.start - 1
			const stop = geneSearch.stop
			// name should be 1-based coordinate, which is the coordinate as typed
			const name = `${chr}:${start + 1}-${stop}`
			Object.assign(this.term, {
				id: name,
				name,
				genes: [
					{
						kind: 'coord',
						chr,
						start,
						stop,
						name,
						type: 'geneVariant'
					}
				],
				type: 'geneVariant'
			})
		} else {
			throw 'no gene or position specified'
		}
		await this.runCallback()
	}

	async selectGeneSet(result) {
		const genes = result.geneList.map(v => {
			if (!v.gene) throw 'gene name not found'
			const name = v.gene
			const gene = {
				kind: 'gene',
				id: name,
				gene: name,
				name,
				type: 'geneVariant'
			}
			return gene
		})
		const name = result.name
		if (!name) throw 'gene set name not found'
		Object.assign(this.term, {
			id: name,
			name,
			genes,
			type: 'geneVariant'
		})
		await this.runCallback()
	}

	async runCallback() {
		if (this.opts.usecase?.target == 'matrix') {
			await this.callback({ term: this.term, q: this.q })
			return
		}
		// a setting the user built for this gene before is worth offering, and is only known
		// once the gene is picked, so the selected mutation type is not applied until the user
		// either picks one of those settings or skips them
		if (this.mayShowRememberedQ()) return
		await this.applyMutationType()
	}

	/*
	Offer the settings the user built earlier for the gene(s) just picked, so that the mutation
	type behind them is not applied until the user chooses, see mayShowRememberedGvQ() in
	./rememberedGvQ.ts.

	Only offered where the q of the selected term reaches the consumer, see keepsQ in
	client/termdb/TermTypeSearch.ts.

	The selected mutation type is handed over as well, so that a setting built for that same
	mutation type leads the options rather than the way to continue with it, see there.
	*/
	mayShowRememberedQ(): boolean {
		if (!this.opts.keepsQ) return false
		const idx = Number(this.mutationTypeRadio.inputs.nodes().find(r => r.checked).value)
		const mutationType = this.mutationTypeTerms[idx]
		const shown = mayShowRememberedGvQ({
			holder: this.dom.reuseDiv,
			vocabApi: this.opts.app.vocabApi,
			term: this.term,
			mutationType,
			skipLabel: `Continue with ${mutationType.name}`,
			callback: async q => (q ? await this.applyRememberedQ(q) : await this.applyMutationType())
		})
		/* a caller's message tells the user what picking a gene does, e.g. "Hit ENTER to launch
		plot." in client/plots/summarizeMutationSurvival.ts, which is no longer what happens
		while these options wait for a choice */
		if (shown) this.dom.msgDiv.style('display', 'none')
		return shown
	}

	async applyRememberedQ(q) {
		// copied, since the same entry may be picked again for another plot
		await this.submit({ ...structuredClone(q), isAtomic: true })
	}

	/** apply the mutation type that the radios select, which is the default for a new term */
	// TODO: this seems to be a submit helper. Should rename this
	// function and evaluate whether the submission process can be
	// more streamlined/centralized
	async applyMutationType() {
		const mutationType = this.getSelectedMutationType()
		if (!mutationType) throw new Error('no mutation type selected')
		this.q.predefined_groupset_idx = mutationType.childTermIdx
		await this.submit(this.q)
	}

	async submit(q) {
		if (!this.mayApplyOrigins(q) || !this.mayApplySampleType()) return
		this.dom.msgDiv.style('display', 'block').text('LOADING ...')
		// add geneVariant term to each child term
		addParentTerm(this.term)
		await this.callback({ term: this.term, q })
		this.clearRememberedQ()
		this.dom.msgDiv.style('display', 'none')
	}

	/* the origin selection seeds the predefined groupset that applyMutationType() picks, and
	fillGroupsetGroups() stamps it onto that groupset's tvs (see OriginSeedQ in #types).
	A remembered custom groupset is deliberately not reseeded: each of its tvs already
	carries the origins it was built with, and its groups may span several mutation types,
	which the single origin selector here -- bound to the mutation type radio -- cannot
	describe. */
	mayApplyOrigins(q: any): boolean {
		q.origins = this.getSelectedOrigins()
		q.originLabel = getOriginLabel(q.origins, this.getByOrigin())
		if (this.originSelect && !q.origins?.length) {
			// selector rendered, but no origins selected
			return this.abortSubmit()
		}
		return true
	}

	mayApplySampleType(): boolean {
		this.term.sampleTypes = getSelectedSampleTypes({
			sampleTypeSelect: this.sampleTypeSelect,
			querySampleTypes: this.querySampleTypes,
			querySampleTypesByTerms: this.querySampleTypesByTerms
		})
		this.term.sampleTypeLabel = mayGetSampleTypeLabel({
			sampleTypeSelect: this.sampleTypeSelect,
			querySampleTypes: this.querySampleTypes,
			querySampleTypesByTerms: this.querySampleTypesByTerms,
			termdbConfig: this.opts.app.vocabApi.termdbConfig
		})
		if (this.sampleTypeSelect && !this.term.sampleTypes?.length) {
			// selector rendered, but no sample types selected
			return this.abortSubmit()
		}
		return true
	}

	getSelectedOrigins(): string[] | undefined {
		// a mutation type with no origins has nothing to select
		if (!this.queryOrigins?.length) return
		// a single configured origin has no checkboxes to select from (see renderOriginSelect()),
		// so that one origin is implicitly selected
		if (!this.originSelect) return this.queryOrigins
		const selectedOrigins = getSelectedCheckboxValues(this.originSelect)
		if (!selectedOrigins?.length) window.alert('Please select at least one origin.')
		return selectedOrigins
	}

	/** re-enables the gene set edit UI's submit button, which is disabled on click to prevent
	 * repeated submissions, since the submission is now aborted */
	abortSubmit(): false {
		this.dom.geneSetEditUI?.api.dom.submitBtn.property('disabled', false).text('Submit')
		return false
	}

	getSelectedMutationType() {
		const selectedMutationType = this.mutationTypeRadio.inputs.nodes().find(r => r.checked)
		if (!selectedMutationType) return
		const mutationTypeIdx = Number(selectedMutationType.value)
		if (!Number.isInteger(mutationTypeIdx)) return
		return this.mutationTypeTerms[mutationTypeIdx]
	}

	/** clear the remembered settings offered for the gene last picked, and put back any caller
	message that mayShowRememberedQ() hid while they waited for a choice */
	clearRememberedQ() {
		this.dom.reuseDiv.style('display', 'none').selectAll('*').remove()
		if (this.opts.msg) this.dom.msgDiv.style('display', 'block').text(this.opts.msg)
	}
}

// function to get child dt terms that are present in dataset
export function getChildTerms(term, vocabApi: VocabApi) {
	if (!vocabApi.termdbConfig?.queries) throw 'termdbConfig.queries is missing'
	term.childTerms = []
	for (const _t of dtTerms) {
		const t = structuredClone(_t)
		const query = vocabApi.termdbConfig.queries[t.query]
		if (!query) continue // dt is not in dataset
		if (query.dtLst?.length && !query.dtLst.includes(t.dt)) continue
		term.childTerms.push(t)
	}
}

// add parent geneVariant term to each child dt term
// note: cannot be done within getChildTerms() because
// getChildTerms() is called by init() before any genes
// have been selected
export function addParentTerm(term) {
	if (!term.childTerms?.length) throw 'term.childTerms[] is missing'
	for (const t of term.childTerms) {
		t.parentTerm = structuredClone(term)
		delete t.parentTerm.childTerms // remove any nested child terms
		delete t.parentTerm.groupsetting // remove nested term groupsetting
	}
}
