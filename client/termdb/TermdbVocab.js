import { Vocab } from './Vocab'
import { dofetch2 } from '#common/dofetch'
import { getTpFileJson } from '#common/tpFile'
import { getNormalRoot } from '#filter'
import { isUsableTerm } from '#shared/termdb.usecase.js'
import { throwMsgWithFilePathAndFnName } from '../dom/sayerror'
import { isDictionaryType, isNumericTerm, isSingleCellTerm, restoreGvQueryEntry } from '#shared/terms.js'

export class TermdbVocab extends Vocab {
	// getAbortSignal() will be used to cancel async fetch requests or canvas rendering that may
	// lead to a mismatch between cohort label and rendered data due to race condition.
	// Assume that the rarely used FrontendVocab will not require fetch/rendering cancellation,
	// so there is no need to have this on the parent Vocab class as an inherited method.
	// (May revisit this assumption as needed.)
	//
	// The default is to trigger cancellation at the beginning of every app.dispatch(),
	// if the signal option is provided to fetch().
	//
	// A more targeted, plot-level cancellation may override this and should be preferred,
	// which is done in PlotBase constructor using prototypal inheritance. See details at
	// https://github.com/stjude/proteinpaint/wiki/Using-AbortController-to-prevent-race-condition
	getAbortSignal() {
		return this.app?.getAbortSignal?.()
	}

	// migrated from termdb/store
	async getTermdbConfig() {
		if (this.opts.getDatasetAccessToken) {
			// mass app init may need clientAuthResult, so need to trigger
			// login so termdb/config response would match the user log-in status

			try {
				// sets this.app.vocabApi.verifiedToken to false if the token was not valid. nav.js checks this value and throws an error
				// when the token is not valid no error is thrown but a response with an error message is sent
				await this.maySetVerifiedToken(this.state.vocab.dslabel)
			} catch (e) {
				console.log(e)
			}
		}

		const headers = await this.mayGetAuthHeaders('termdb')
		const data = await this.dofetch3('termdb/config', {
			headers,
			body: {
				genome: this.vocab.genome,
				dslabel: this.vocab.dslabel,
				embedder: window.location.hostname
			}
		})

		if (data.error) throw data.error

		// note: in case of error such as missing dataset, supply empty object
		this.termdbConfig = data.termdbConfig || {}
		return this.termdbConfig
	}

	async getTermChildren(term, cohortValuelst, filter) {
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			filter: getNormalRoot(filter)
		}
		if (cohortValuelst) {
			body.cohortValues = cohortValuelst.slice().sort().join(',')
		}
		if (this.state.treeFilter) {
			body.treeFilter = this.state.treeFilter
		}
		// a missing tid will return the root terms
		if (!term.__tree_isroot) body.tid = term.id
		const data = await this.dofetch3('termdb/termchildren', { body }, this.opts.fetchOpts)
		if (data.error) throw data.error
		for (const term of data.lst) {
			if (term.type == 'integer' || term.type == 'float') {
				if (term.bins?.rounding) term.bins.default.rounding = term.bins.rounding
				if (term.bins?.label_offset && !term.bins?.default?.label_offset)
					term.bins.default.label_offset = term.bins.label_offset
			}
		}
		return data
	}

	/* from termdb/plot
	Input:
	opts{}
		.term={}
			.id=str
			.term={}
			.q={}
		.term2={}
			id/term/q
		.term0={}
			id/term/q
		.filter={}
	Output:
		a structure from the termdb/barsql route
	*/
	async getNestedChartSeriesData(opts, signal = undefined) {
		const [route, body] = this.getTdbDataUrl(opts)
		const headers = await this.mayGetAuthHeaders('termdb')
		const initOpts = { headers, body }
		initOpts.signal = signal
		const data = await this.dofetch3(route, initOpts, this.opts.fetchOpts)
		if (data.error) throw data.error

		const valuesByTermId = {}

		// TODO: instead of this workaround to fill in missing categorical term.values,
		// should query all available values in getterm()
		if (data.charts) {
			for (const chart of data.charts) {
				this.mayFillInMissingCatValues(opts.term0, chart.chartId, chart.total)

				for (const series of chart.serieses) {
					this.mayFillInMissingCatValues(opts.term, series.seriesId, series.total)

					for (const data of series.data) {
						this.mayFillInMissingCatValues(opts.term2, data.dataId, data.total)
					}
				}
			}
		}

		this.mayFillCategories(opts, data.categories)

		return data
	}

	mayFillInMissingCatValues(term, key, total) {
		if (!key) return
		if (!(term?.id in this.missingCatValsByTermId)) return
		const t = this.missingCatValsByTermId[term.id]
		if (!(key in t.values)) {
			// TODO: assign color here so that the same color is used for a value even as the chart gets updated or reused
			t.values[key] = { key, label: key /*color: */ }
			t.samplecount[key] = { samplecount: 0, key, label: key }
		}
		// !!! NOTE: assumes a sample may only have at most one value by term
		// and so can add samplecount totals for an overlay term across charts and serieses
		t.samplecount[key].samplecount += total
	}

	// fill in term.categories with
	// categories computed from the data
	mayFillCategories(opts, categories) {
		if (!categories) return
		if (!Array.isArray(categories)) throw 'categories is not array'
		for (const [i, k] of ['term0', 'term', 'term2'].entries()) {
			const tw = opts[k]
			if (!tw) continue
			const c = categories[i]
			if (!Object.keys(c).length) continue
			tw.term.categories = c
		}
	}

	/*
		Create URL parameters for charts that use the 
		`/termdb*` server route, which expects the  
		term0, term, term2 variable naming convention

		Arguments:
		opts
		- chart configuration object with termwrappers of
			term (required), term0 (optional) and term2 (optional)
		
		.term 
			required, {term, q}
		.term2
			optional overlay term, {term, q}
		.term0
			optional divide-by term, {term, q}
		.filter
			optional filter object 
		.filter0
			optional gdc filter
	*/
	getTdbDataUrl(opts) {
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			embedder: window.location.hostname
		}
		/* Each term wrapper is posted whole. It used to be dissected into term<i>_id,
		term<i>_q, term<i>_$id and term<i>_type, which lost tw.type and forced every route to
		guess it back; the routes still accept that form for a client older than they are. */
		for (const _key of ['term0', 'term', 'term2']) {
			// "term" on client is "term1" at backend
			const tw = this.getTwMinCopy(opts[_key])
			if (!tw) continue
			if (!tw.q) throw 'plot.' + _key + '.q{} missing: ' + tw.term.id
			if (!tw.$id) throw new Error('plot.' + _key + '.$id missing: ' + tw.term.id)
			body[_key == 'term' ? 'term1' : _key] = tw
		}

		if (opts.filter) {
			const filter = getNormalRoot(opts.filter)
			if (filter.lst.length) {
				body.filter = filter
			}
		}
		if (opts.filter0) body.filter0 = opts.filter0

		if ('grade' in opts) body.grade = opts.grade
		if ('minSampleSize' in opts) body.minSampleSize = opts.minSampleSize

		if (opts.term2) {
			//send the hidden group labels to server to ignore them when computing association test pvalues
			const hiddenValues = {
				term1: opts.term.q.hiddenValues
					? Object.keys(opts.term.q.hiddenValues).map(h => opts.term.term.values?.[h]?.label || h)
					: [],
				term2: opts.term2.q.hiddenValues
					? Object.keys(opts.term2.q.hiddenValues).map(h => opts.term2.term.values?.[h]?.label || h)
					: []
			}
			body.hiddenValues = hiddenValues
		}

		// start of mds3 parameters for variant2sample query
		if (opts.get) body.get = opts.get
		// end of mds3 parameters

		if (opts.chartType == 'survival') return ['termdb/survival', body]
		if (opts.chartType == 'cuminc') return ['termdb/cuminc', body]
		return [opts.chartType ? 'termdb' : 'termdb/barsql', body]
	}

	/*
		May override certain term-related configuration (like bins),
		from the server response data to the corresponding term's 
		current state.

		Arguments
		config
		- chart configuration object with termwrappers of
			term (required), term0 (optional) and term2 (optional)

		- data
			server response data in the format of 
			{
				charts: [{
					chartId: '...',
					serieses: [{
						seriesId: '...',
						data: [{
							dataId: '...',
							total: *samplecount*
						}, ...],
						total: *samplecount*
					}, ...],
					total: *samplecount*
				}, ...],

				refs: {...}
			}
	*/
	syncTermData(config, data, prevConfig = {}) {
		if (!data || !data.refs) return
		// must maintain the order of term* string values in the looped array,
		// so that the entry index must matches the data.refs.bins[], q[] order
		for (const [i, key] of ['term0', 'term', 'term2'].entries()) {
			const term = config[key]
			const persistTerm = !prevConfig[key] || prevConfig[key].term?.id === term?.term?.id
			if (term == 'genotype') continue
			if (!term) {
				if (key == 'term') throw `missing plot.term{}`
				continue
			}
			if (data.refs.bins) {
				term.bins = data.refs.bins[i]
				if (data.refs.q && data.refs.q[i]) {
					if (!term.q) term.q = {}
					const q = data.refs.q[i]
					// FIGURE OUT: when will q equal term.q?
					if (q !== term.q || !persistTerm) {
						if (q.type != term.q.type || q.mode != term.q.mode) {
							for (const key in term.q) {
								// persist hiddenValues if it exists, but may be overridden by the server data's q
								if (key != 'hiddenValues' || !persistTerm) delete term.q[key]
							}
						}
						Object.assign(term.q, q)
					}
				}
			}
			if (!term.q) term.q = {}
		}
	}

	/* 
		Generate regression analysis results
		config{}
		.regressionType: 'linear' | 'logistic'
		.outcome {term, q, refGrp}
		.independent[ {term, q, refGrp}, ... ]
	*/
	async getRegressionData(opts) {
		if (!isDictionaryType(opts.outcome.term.type)) throw 'outcome must be dictionary term'
		/* every variable is sent as the plain min copy of its tw. the server reads term.id and
		term.type off it and rehydrates the term, so there is no need to flatten id/type/values
		onto the tw, nor to prune q (continuous mode ignores the bin config server-side).
		refGrp, nonRefGrp and interactions are regression-only tw properties that
		getTwMinCopy() does not carry, so they are added here; refGrp is already 'NA' for
		continuous mode, see maySet_refGrp() in regression.inputs.term.ts */
		const outcome = this.getTwMinCopy(opts.outcome)
		// q.mode is required to select the CTE constructor server-side; a linear outcome is continuous
		if (!outcome.q.mode && opts.regressionType == 'linear') outcome.q.mode = 'continuous'
		outcome.refGrp = opts.outcome.refGrp
		if (opts.outcome.nonRefGrp) outcome.nonRefGrp = opts.outcome.nonRefGrp

		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			filter0: opts.filter0,
			includeUnivariate: opts.includeUnivariate,
			regressionType: opts.regressionType,
			outcome,
			independent: opts.independent.map(tw => {
				const copy = this.getTwMinCopy(tw)
				copy.refGrp = tw.refGrp
				copy.interactions = tw.interactions || []
				return copy
			})
		}
		const filterData = getNormalRoot(opts.filter)
		if (filterData.lst.length) body.filter = filterData
		const data = await this.dofetch3('termdb/regression', { body }, this.opts.fetchOpts)
		if (data.error) throw data.error
		return data
	}

	/*
	str: search phrase
	cohorStr
	usecase
	targetType
		snp = find if str matches with dbsnp
		category = match with catgory of a term (not implemented yet)
		blank string for default behavior of matching with dict term or gene names
	*/
	async findTerm(str, cohortStr = '', usecase = null, targetType = '') {
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			findterm: encodeURIComponent(str),
			cohortStr
		}
		if (usecase) body.usecase = usecase
		if (this.state.treeFilter) body.treeFilter = this.state.treeFilter
		if (targetType) body.targetType = targetType
		const data = await this.dofetch3('termdb', { body })
		if (data.error) throw data.error
		// sort results
		const n = str.toUpperCase()
		const r = { equals: [], startsWith: [], startsWord: [], includes: [] }
		for (const i of data.lst) {
			const name = i.name.toUpperCase()
			if (name === n) r.equals.push(i)
			else if (name.startsWith(n)) r.startsWith.push(i)
			else if (name.includes(' ' + n)) r.startsWord.push(i)
			else r.includes.push(i)
		}
		data.lst = [...r.equals, ...r.startsWith, ...r.startsWord, ...r.includes]
		return data
	}

	// from termdb/terminfo
	async getTermInfo(id) {
		if (!id) throw '.getTermInfo: Missing term id' //If missing doesn't throw as expected in later calls
		const args = ['genome=' + this.vocab.genome + '&dslabel=' + this.vocab.dslabel + '&getterminfo=1&tid=' + id]
		const data = await this.dofetch3('/termdb?' + args.join('&'), {}, this.opts.fetchOpts)
		if (data.error) throw data.error
		return data
	}

	async getCohortSampleCount(cohort) {
		// if dataset does not use subchort, cohortName=null and total number of samples is returned
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			cohort
		}
		const data = await this.dofetch3('termdb/cohort/summary', { body }, this.opts.fetchOpts)
		if (!data) throw 'missing data'
		if (data.error) throw data.error
		return data.count
	}

	/** opts: 
		  filterJSON: JSON || string, required
		  filter0: gdc/mmrf filter0 obj
		  sampleMapping: optional hierarchy mapping direction; omitted for automatic inference
		returns sample list in array of [{id, name}....]
	 */
	async getFilteredSampleList(filterJSON, filter0, sampleMapping) {
		// same default as getFilteredSampleCount() below, and for the same reason: without filter0 an
		// api-backed ds (gdc) enumerates all of GDC instead of the portal cohort. the two must agree,
		// or a count and the list behind it describe different populations -- which is what sent the
		// volcano "others" group the whole of GDC. undefined means "not specified"; null is a caller
		// deliberately disabling the cohort filter
		if (filter0 === undefined) filter0 = this.state?.termfilter?.filter0
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			getsamplelist: 1,
			filter: typeof filterJSON == 'string' ? filterJSON : getNormalRoot(filterJSON),
			filter0,
			sampleMapping
		}
		const data = await this.dofetch3('termdb', { body }, this.opts.fetchOpts)
		if (!data) throw `missing data`
		if (data.error) throw data.error
		if (!Array.isArray(data)) throw 'data is not array'
		return data
	}
	/** opts: 
		  filterJSON: JSON || string, required
		returns sample count per type
	 */
	async getGrin2Data(body, signal) {
		const headers = await this.mayGetAuthHeaders('termdb')
		const payload = { ...body, genome: this.vocab.genome, dslabel: this.vocab.dslabel }
		// The table of every gene is a one-off download, so it skips the dofetch3() response cache, which would
		// keep the whole TSV in memory after the download.
		const data = body.exportFullTable
			? await dofetch2('grin2', { headers, body: payload, signal })
			: await this.dofetch3('grin2', { headers, body: payload, signal }, this.opts.fetchOpts)
		if (data.error) throw data.error
		return data
	}

	async getFilteredSampleCount(filterJSON, filter0) {
		/* api-backed datasets (gdc) scope every query by the portal cohort filter; without it the
		count is over all of GDC rather than the cohort the user is looking at. fall back to state so
		a call site that predates this argument still gets a scoped count. the test is for undefined
		rather than ?? on purpose: passing null is how a caller intentionally disables the cohort
		filter, which DEinput does when the group filter already carries a cohort term. */
		if (filter0 === undefined) filter0 = this.state?.termfilter?.filter0
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			getsamplecount: 1,
			filter: getNormalRoot(filterJSON),
			filter0
		}
		const data = await this.dofetch3('termdb', { body }, this.opts.fetchOpts)
		if (!data) throw `missing data`
		if (data.error) throw data.error
		return data.count
	}

	async getViolinBox(arg, _body = {}, signal = undefined) {
		const headers = await this.mayGetAuthHeaders('termdb')
		/* the min copies go into the request body, and arg.tw is deliberately left as
		the caller's tw: Violin.ts assigns the response descrStats onto arg.tw.q after
		this resolves, and the legend renders from config.term.q.descrStats. replacing
		arg.tw here would send that assignment to a throwaway object */
		const twCopy = this.getTwMinCopy(arg.tw)
		twCopy.q.mode = 'continuous'

		// Set chartType based on plotType argument
		if (!arg.plotType) throw new Error('plotType is required: must be "violin" or "box"')
		if (arg.plotType !== 'violin' && arg.plotType !== 'box') {
			throw new Error('plotType must be either "violin" or "box"')
		}

		const body = Object.assign(
			{
				plotType: arg.plotType,
				genome: this.vocab.genome,
				dslabel: this.vocab.dslabel,
				filter: arg.filter || this.state.termfilter?.filter,
				filter0: this.state.termfilter?.filter0
			},
			arg,
			// override the tws spread in from arg with their min copies
			{ tw: twCopy }
		)
		if (arg.overlayTw) body.overlayTw = this.getTwMinCopy(arg.overlayTw)
		if (arg.divideTw) body.divideTw = this.getTwMinCopy(arg.divideTw)

		// Add violin-specific defaults
		if (arg.plotType === 'violin') {
			Object.assign(body, {
				embedder: window.location.hostname,
				devicePixelRatio: window.devicePixelRatio,
				isKDE: 'isKDE' in arg ? arg.isKDE : true,
				ticks: arg.ticks,
				datasymbol: arg.datasymbol || 'rug',
				orientation: arg.orientation || 'horizontal',
				radius: arg.radius || 8,
				svgw: arg.svgw || 200
			})
		}

		// Merge additional body properties
		Object.assign(body, _body)

		if (body.filter) body.filter = getNormalRoot(body.filter)
		const init = { headers, body, signal }
		const data = await this.dofetch3('termdb/violinBox', init)
		if (data.error) throw data.error
		return data
	}

	async getPercentile(term, percentile_lst, termfilter) {
		// for a numeric term, convert a percentile to an actual value, with respect to a given filter
		if (percentile_lst.find(p => !Number.isInteger(p))) throw 'non-integer percentiles found'
		if (Math.max(...percentile_lst) > 99 || Math.min(...percentile_lst) < 1) throw 'percentiles must be between 1-99'
		const body = {
			getpercentile: percentile_lst,
			term,
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel
		}
		if (termfilter) {
			if (termfilter.filter) body.filter = getNormalRoot(termfilter.filter)
			if (termfilter.filter0) body.filter0 = termfilter.filter0
		}
		const signal = this.getAbortSignal() // ok to be undefined
		return await this.dofetch3('termdb/getpercentile', { body, signal })
	}

	async getDescrStats(tw, termfilter, logScale, signal) {
		// for a numeric term, get descriptive statistics e.g mean, median, standard deviation, min, max
		// logScale is boolean
		const body = {
			tw,
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel
		}
		if (logScale) body.logScale = true
		if (termfilter) {
			if (termfilter.filter) body.filter = getNormalRoot(termfilter.filter)
			if (termfilter.filter0) body.filter0 = termfilter.filter0
		}
		return await this.dofetch3('/termdb/descrstats', { body, signal })
	}

	/**
	 * Retrieve terms by ids from the term database.
	 * @param {Array} ids - The array of term ids to retrieve
	 * @param {string} [_dslabel=null] - The dataset label (optional)
	 * @param {string} [_genome=null] - The genome identifier (optional)
	 * @return {Object} The terms data retrieved based on the provided ids
	 */
	async getTerms(ids, _dslabel = null, _genome = null) {
		if (!ids) throw 'getTerms: ids missing'
		if (!Array.isArray(ids)) throw `invalid ids` // should use typescript
		const dslabel = _dslabel || this.state.vocab?.dslabel // this.vocab is guaranteed to exist?
		const genome = _genome || this.state.vocab?.genome // this.vocab is guaranteed to exist?
		if (!dslabel) throw 'getTerms: dslabel missing'
		if (!genome) throw 'getTerms: genome missing'

		const body = {
			genome,
			dslabel,
			ids,
			embedder: window.location.hostname
		}

		const data = await this.dofetch3(`termdb/termsbyids`, { body })
		if (data.error) throw 'getTerm: ' + data.error
		for (const id in data.terms) {
			const term = data.terms[id]
			if (term.type == 'categorical' && !term.values) this.missingCatValsByTermId[term.id] = term
		}
		return data.terms
	}

	async getterm(termid, dslabel = null, genome = null) {
		if (!termid) throw 'getterm: termid missing'

		const result = await this.getTerms([termid], dslabel, genome)
		const term = result[termid]
		if (!term) throw 'no term found for ' + termid

		return term
	}

	graphable(term) {
		if (!term) throw 'graphable: term is missing'
		return isUsableTerm(term).has('plot')
	}

	/*
	accepts one term of any type, including categorical, non-categorical, and non-dictionary
	return number of samples per category/bin/grade/group etc
	optionally, caller can supply a {term1_q: {...}} key-object value in _body to customize categories

	for a caller that holds a term but no wrapper, e.g. a filter tvs editor: a tvs is not a tw, and
	its q-shaped fields are assembled into term1_q here rather than a wrapper being faked for it.
	a caller that does hold a wrapper must call getTwCategories() instead
	*/
	async getCategories(term, filter, _body = {}) {
		// destructured rather than deleted: _body may be an object the caller reuses across calls
		const { term1_q, ...body } = _body
		return await this.getTwCategories({ term, q: term1_q || {} }, filter, body)
	}

	/*
	same as getCategories(), for a caller that holds the whole term wrapper.

	tw.type is what makes this more than a convenience: it decides how the server reduces the term
	to categories, and the term alone does not imply it. a fraction termCollection resolves to one
	number per sample only for tw.type='TermCollectionTWFraction'; without it the collection stays
	one value per member term and the server returns one "category" per sample rather than the
	fraction's bins
	*/
	async getTwCategories(tw, filter, _body = {}) {
		const term = tw.term
		const signal = this.getAbortSignal()
		const headers = await this.mayGetAuthHeaders()
		if (term.type == 'snplst' || term.type == 'snplocus') {
			const body = Object.assign(
				{
					validateSnps: 1,
					sumSamples: 1,
					genome: this.state.vocab.genome,
					dslabel: this.state.vocab.dslabel
				},
				_body
			)

			if (filter) body.filter = getNormalRoot(filter)
			if (this.state.termfilter?.filter0) body.filter0 = this.state.termfilter.filter0
			return await this.dofetch3('/termdb', { headers, body, signal })
		}

		if (term.category2samplecount) {
			// grab directly from term and not the server
			// { categoryKey: count }
			const l2 = []
			for (const key in term.category2samplecount) {
				l2.push({
					key,
					label: term?.values?.[key]?.label || key,
					samplecount: term.category2samplecount[key]
				})
			}
			return { lst: l2 }
		}

		if (_body.categories) {
			// grab directly from body and not server
			return _body.categories
		}

		if (_body.skip_categories) {
			// do not query server
			return { lst: [] }
		}

		// no need to supply tw.$id: 1) this method is one term only and no need to distinguish multiple terms 2) backend will auto fill $id before retrieving data
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			tw: this.getTwMinCopy(tw),
			..._body
		}

		if (filter) {
			body.filter = getNormalRoot(filter)
		}

		if (this.state.termfilter?.filter0) body.filter0 = this.state.termfilter.filter0

		const data = await this.dofetch3('termdb/categories', { headers, body, signal })
		if (data.error) throwMsgWithFilePathAndFnName(data.error)
		return data
	}

	async getNumericUncomputableCategories(term, filter) {
		// for numeric term
		// return number of samples per uncomputable categories
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			tid: term.id
		}
		if (filter) body.filter = getNormalRoot(filter)
		if (this.state.termfilter?.filter0) body.filter0 = this.state.termfilter.filter0

		try {
			const data = await this.dofetch3('/termdb/numericcategories', { body })
			if (data.error) throw data.error
			return data
		} catch (e) {
			if (!this.isAbortError(e)) window.alert(e.message || e)
		}
	}

	/* when arg.text is true, arg should only be {text} from a snplst term;
	else, it should be the q{} of snplocus term: {chr,start,stop,variant_filter}
	to generate snp-sample gt matrix cache file and return file name
	*/
	async validateSnps(arg) {
		const lst = ['validateSnps=1', 'genome=' + this.state.vocab.genome, 'dslabel=' + this.state.vocab.dslabel]
		if (arg.text) {
			lst.push('snptext=' + encodeURIComponent(arg.text))
		} else if (arg.chr) {
			lst.push('chr=' + arg.chr)
			lst.push('start=' + arg.start)
			lst.push('stop=' + arg.stop)
			if (arg.variant_filter) lst.push('variant_filter=' + encodeURIComponent(JSON.stringify(arg.variant_filter)))
		}
		return await this.dofetch3('/termdb?' + lst.join('&'))
	}

	async get_variantFilter() {
		const body = { getvariantfilter: 1, genome: this.state.vocab.genome, dslabel: this.state.vocab.dslabel }
		if (this.state.termfilter?.filter0) body.filter0 = this.state.termfilter.filter0
		// used for snplocus term type
		return await this.dofetch3('termdb', { body })
	}

	/*
	The server data sample annotations and refs are both indexed 
	by term id, but will be remapped to be annotated instead with 
	tw.$id. This will prevent conflicts when the same term.id is used
	multiple times in the terms[] argument, such as for the matrix plot.

	Arguments:

	opts{}
	.filter        a filter object
	.filter0       read-only json object, only used for gdc dataset to store the cohort filter obj built by CohortBuilder
	.terms[{}]     an array of termWrapper objects
		tw.$id       id to disambugate when multiple terms
					 with the same ID are in terms[], such as in matrix plot
	.termsPerRequest optional, a number greater than 1;
					 when provided, a request includes the number of terms specified, improving the response times
	.sampleMapping, .sampleTypes[]
					 optional, sample types to map the values to, with sampleMapping='toSampleTypes'. by default they are
					 inferred from the terms and filters
	Returns 
	{
		lst: [{
			sample, 
			term1: {key, value}, 
			term2: {key, values}, 
			...
		}],
		refs: {
			byTermId: {termIdorName1: {term, q}},
			bySampleId: {...}
		}
	}
	
	
	Expected server-data response
	{}
	.samples{}
		[sample]{}
			sample: the sample ID
			[$id]: {} // $id is tw id, not term id
				key, value, // only used for dict term
				values:[]
					// used for non-dict term e.g. gene mutation
					{sample, ...mutation properties...}
	
	.refs{}
		.byTermId{}
			[$id]: {bins, etc}   metadata for processed terms, useful
													for specifying value order, colors, etc.
		.bySampleId{}
			[sample]: {
				label:str, // required, the display name of this sample
				otherLabels:[ {map to sjcloud}, {link to pbtp},] // optional, to define later
			}
			available sample name(s) mapped to each sample, for display only

	!!! NOTE !!!
	May fill in following attributes on term object if missing or met conditions:
	(the modifications are on term object and not tracked in state)

	tw.term.category2samplecount = {}
	tw.term.values={}
	*/
	async getAnnotatedSampleData(opts, _refs = {}) {
		// may check against required auth credentials for the server route
		const headers = await this.mayGetAuthHeaders('termdb')
		// unlike scatter and violin, the matrix plot will NOT display anything
		// if sample names are not allowed to be displayed
		// TODO: may allow a request to proceed, but not display sampleNames???
		// Answer: showing multiple term values aligned for a sample can be considered identifying.
		// thus simply disable matrix plot if sample name is now allowed to show
		if (!headers) return
		const filter = getNormalRoot(opts.filter)
		const samples = {}
		const refs = { byTermId: _refs.byTermId || {}, bySampleId: _refs.bySampleId || {} }
		const promises = []
		const samplesToShow = new Set()

		/************** tricky
		need list of gene names of current geneVariant terms from opts.terms[]
		assumption is that if this array is not empty,
		request for a dictionary term also from opts.terms[] will only retrieve samples mutated on this gene list, rather than whole cohort
		if currentGeneNames[] is empty, then dict term data return will not be restricted
		(even when this is needed, this is a poor fix as flat list of gene names does not allow restricting mclass or use genomic region)

		*************** and trickier
		do not supply gene list if opts.isHierCluster is set!!! (doing hierarchical clustering)
		in such case, samples requested for dictionary term are based on those with data for hierCluster,
		but not by mutation status of gene list
		*/
		const currentGeneNames =
			opts.isHierCluster || opts.isSummary
				? null
				: opts.terms
						.filter(tw => tw.term.type === 'geneVariant')
						.map(tw => (tw.term.chr ? `${tw.term.chr}:${tw.term.start}-${tw.term.stop}` : tw.term.name))
						.sort() // sort the gene names by the default alphanumeric order to improve cache reuse even when terms are resorted
		const allTerms2update = opts.terms.slice().sort((a, b) => (a.term.name < b.term.name ? -1 : 1)) // make copy of array as it will be truncated to empty. do not modify original
		const maxNumTerms = this.opts.app?.vocabApi.termdbConfig?.maxAnnoTermsPerClientRequest || opts.terms.length
		let numResponses = 0
		if (opts.loadingDiv) opts.loadingDiv.html('Updating data ...')

		const warnings = []
		const frozenEmptyObj = Object.freeze({})
		const signal = opts.signal || this.getAbortSignal()

		while (true) {
			const copies = getTerms2update(allTerms2update, maxNumTerms) // list of unique terms to update in this round
			if (copies.length == 0) break // at the end of list, break loop
			const init = {
				headers,
				credentials: 'include',
				body: {
					genome: this.vocab.genome,
					dslabel: this.vocab.dslabel,
					// one request per term
					terms: copies.map(this.getTwMinCopy),
					filter,
					embedder: window.location.hostname,
					isSummary: opts.isSummary
				},
				signal
			}

			if (opts.filter0) init.body.filter0 = opts.filter0 // avoid adding "undefined" value
			if (opts.isHierCluster) init.body.isHierCluster = true // special arg from matrix, just pass along
			if (opts.sampleMapping) init.body.sampleMapping = opts.sampleMapping
			if (opts.sampleTypes) init.body.sampleTypes = opts.sampleTypes
			if (
				this.opts.app?.vocabApi.termdbConfig?.limitDictTermSamplesToMutated &&
				copies.find(tw => tw.term.id && (!tw.term?.type || isDictionaryType(tw.term.type))) &&
				currentGeneNames?.length
			) {
				//term is dictionary term and there are gene terms,
				//add this to limit to mutated cases
				init.body.currentGeneNames = currentGeneNames
			}

			promises.push(
				this.dofetch3('termdb/matrix', init)
					.then(data => {
						if (data.error) throw data.error
						if (data.warning) warnings.push(data.warning.message)
						// console.log(825, structuredClone(Object.fromEntries(Object.entries(data.samples).slice(0, 5))))
						if (!data.refs.bySampleId) data.refs.bySampleId = {}

						const $copyAs = data.refs.$codes.copyAs || {}
						const $objAssign = data.refs.$codes.objAssign || {}

						for (const tw of copies) {
							// queries[] holds the distinct geneVariant query entries of the term,
							// which each value references by index, see internQueryEntry()
							const { shortId, queries } = data.refs.byTermId[tw.$id] || frozenEmptyObj // avoid unnecessarily creating placeholder objects
							const origTw = opts.terms.find(o => o.$id === tw.$id)

							for (const [sampleId, sample] of Object.entries(data.samples)) {
								// ignore sample objects that are not annotated by other keys besides 'sample'
								if (!Object.keys(sample).filter(k => k != 'sample').length) continue
								samplesToShow.add(sampleId)
								if (!(sampleId in samples)) {
									// normalize the expected data shape
									if (!data.refs.bySampleId[sampleId]) data.refs.bySampleId[sampleId] = {}
									if (typeof data.refs.bySampleId[sampleId] == 'string')
										data.refs.bySampleId[sampleId] = { label: data.refs.bySampleId[sampleId] }

									const _ref_ = data.refs.bySampleId[sampleId]
									// assign default sample ref values here
									// TODO: may assign an empty string value if not allowed to display sample IDs or names ???
									if (!_ref_.label) _ref_.label = sampleId
									const s = {
										sample: sampleId,
										// must reserve _ref -> should not be used as a term.id or tw.$id
										_ref_
									}
									samples[sampleId] = s
								}

								if (!sample.sample) sample.sample = data.refs.bySampleId[sampleId].sample || sampleId
								if (!sample.sampleName) sample.sampleName = data.refs.bySampleId[sampleId].sampleName || sample.sample

								const d = shortId ? sample[shortId] : sample[tw.$id]
								if (!d) continue
								if (shortId in sample) {
									sample[tw.$id] = d
									delete sample[shortId]

									// rehydrate stripped props
									if (d.$) d[$copyAs[d.$]] = d.key

									if (d.values) {
										for (const v of d.values) {
											/* the query entry this value was found through, the inverse of
											the interning in termdb.get_matrix.js. Applies to every value,
											not only the class-coded ones below */
											restoreGvQueryEntry(v, queries)
											if (!v.class && v.$) {
												// rehydrate stripped props
												Object.assign(v, $objAssign[v.$])
												delete v.$
											}
										}
									}
								}
								if (origTw.transformData) origTw.transformData(d)
								samples[sampleId][tw.$id] = d
							}

							for (const sampleId in data.refs.bySampleId) {
								refs.bySampleId[sampleId] = data.refs.bySampleId[sampleId]
							}

							refs.byTermId[tw.$id] = tw
							if (tw.$id in data.refs.byTermId) {
								refs.byTermId[tw.$id] = Object.assign({}, refs.byTermId[tw.$id], data.refs.byTermId[tw.$id])
							}
						}
						numResponses++
						if (opts.loadingDiv) opts.loadingDiv.html(`Updating data (${numResponses}/${promises.length}) ...`)
					})
					.catch(e => {
						if (signal) this.app?.triggerAbort('', signal)
						throw e
					})
			)
		}
		try {
			if (opts.loadingDiv) opts.loadingDiv.html(`Updating data (0/${promises.length})`)
			await Promise.all(promises)
			if (opts.loadingDiv) opts.loadingDiv.html('')
		} catch (e) {
			if (typeof e == 'string') {
				const _e = e.toLowerCase()
				// TODO: standardize the auth error message across all SJ viz tools/portals,
				// which may be difficult since embedders can specify custom auth error messages,
				// or use an error object with separate code and string message
				if (
					e.includes('token') ||
					e.includes('jwt') ||
					e.includes('login') ||
					e.includes('sign') ||
					e.includes('auth') ||
					e.includes('credential')
				) {
					//
					// do not track non-auth related errors as a tokenVerificationMessage
					// only applies in SJ-portals where password or JWT auth tokens are used by embedders
					//
					// - app/viz must use vocabApi.hasVerifiedToken() method to verify access to tool features,
					//   instead of relying on an empty string value for tokenVerificationMessage
					//
					// - !!! not used in the GDC portal, where auth is handled in the tool react wrapper + domain-based cookie session !!!
					//
					this.tokenVerificationMessage = e
				}
			}
			throw e
		}
		try {
			if (opts.loadingDiv) opts.loadingDiv.html(`Processing data ...`)
			const dictTerm$ids = opts.terms.filter(tw => isDictionaryType(tw.term.type)).map(tw => tw.$id)
			// const lst = Object.values(samples)

			// NOTE: Reactivated so that filtering works as expectd for pnet, mbmeta, etc
			//       verified to work with two GDC matrix examples
			// TODO: verify with other GDC examples???
			const lst = []
			if (!dictTerm$ids.length) {
				// If there are no dictionary terms, okay to show any samples with geneVariants
				lst.push(...Object.values(samples))
			} else {
				// If there are dictionary terms, only show samples that have been annotated
				// for at least one dictionary term, otherwise do NOT show samples that
				// are only annotated for non-dictionary terms like gene variants
				// NOTE: there is an exception when using matrix?.settings?.displayDictRowWithNoValues
				for (const sampleId in samples) {
					const row = samples[sampleId]
					for (const $id in row) {
						if (dictTerm$ids.includes($id)) {
							lst.push(row)
							break
						}
					}
				}
				if (!lst.length && this.termdbConfig?.matrix?.settings?.displayDictRowWithNoValues) {
					// this prevents the display of 'no matching sample data for the current gene list',
					// which may be confusing if there is data for genes but not for dictionary terms
					lst.push(...Object.values(samples))
				}
			}

			const sampleFilter = new RegExp(opts.sampleNameFilter || '.*')
			const data = {
				lst: lst.filter(row => samplesToShow.has(row.sample) && sampleFilter.test(row.sample)),
				refs,
				warnings
			}
			data.samples = data.lst.reduce((obj, row) => {
				obj[row.sample] = row
				return obj
			}, {})

			for (const tw of opts.terms) {
				mayFillInCategory2samplecount4term(tw, data.lst, this.termdbConfig)
			}
			return data
		} catch (e) {
			console.log(e)
			throw e
		}
	}

	// ids: [str], where str are string term IDS or names
	async getTermTypes(ids) {
		const init = {
			body: {
				for: 'termTypes',
				genome: this.vocab.genome,
				dslabel: this.vocab.dslabel,
				ids: JSON.stringify(ids)
			}
		}
		const data = await this.dofetch3('termdb', init, this.opts.fetchOpts)
		if (data.error) throw data.error
		return data
	}

	async getLDdata(tkname, m) {
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			ldtkname: tkname,
			m: { chr: m.chr, pos: m.pos, ref: m.ref, alt: m.alt }
		}
		const data = await this.dofetch3('termdb/mds3/getLDdata', { body })
		// the route answers a request that it does not read the data for with its message as text
		return typeof data == 'string' ? { error: data } : data
	}

	async getScatterData(opts, signal = undefined) {
		// the scatter plot may still render when not in session,
		// but not have an option to list samples
		const headers = await this.mayGetAuthHeaders('termdb')
		// dofetch* mayAdjustRequest() will automatically
		// convert to GET query params or POST body, as needed
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			plotName: opts.name,
			coordTWs: opts.coordTWs?.map(tw => this.getTwMinCopy(tw)),
			filter: getNormalRoot(opts.filter),
			filter0: opts.filter0,
			embedder: window.location.hostname,
			singleCellPlot: opts.singleCellPlot,
			chartType: opts.chartType,
			excludeOutliers: opts.excludeOutliers
		}
		if (opts.colorColumn) body.colorColumn = opts.colorColumn
		if (opts.colorTW) body.colorTW = this.getTwMinCopy(opts.colorTW)
		if (opts.shapeTW) body.shapeTW = this.getTwMinCopy(opts.shapeTW)
		if (opts.divideByTW) body.divideByTW = this.getTwMinCopy(opts.divideByTW)
		if (opts.scaleDotTW) body.scaleDotTW = this.getTwMinCopy(opts.scaleDotTW)
		if (opts.correlationMethod) body.correlationMethod = opts.correlationMethod
		return await this.dofetch3('termdb/sampleScatter', { headers, body, signal })
	}

	async getScatterSingleCellPlotData(opts, signal = undefined) {
		const headers = await this.mayGetAuthHeaders('termdb')
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			...opts
		}
		if (body.colorTW) body.colorTW = this.getTwMinCopy(opts.colorTW)
		if (body.filter) body.filter = getNormalRoot(opts.filter)

		return await this.dofetch3('termdb/singleCell/plots', { headers, body, signal })
	}

	async getDefaultBins(opts) {
		// the scatter plot may still render when not in session,
		// but not have an option to list samples
		const headers = await this.mayGetAuthHeaders('termdb')
		const body = {
			for: 'getDefaultBins',
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			tw: opts.tw.getMinCopy?.({ q: {} }) || this.getTwMinCopy({ type: opts.tw.type, term: opts.tw.term, q: {} }),
			embedder: window.location.hostname
		}
		// this.state.termfilter is updated when there's a dispatch,
		// while this.opts.state.termfilter is only accurate on init(),
		// which may be sufficient in a standalone use case, but not when
		// used for controls.config term input components in a mass app;
		// comment out `/* this.state.termfilter || */` to simulate the
		// issue with filter0 (GDC case filter) not being sent when it is updated
		const tf = this.state.termfilter || this.opts?.state?.termfilter
		if (tf) {
			if (tf.filter) body.filter = getNormalRoot(tf.filter)
			if (tf.filter0) body.filter0 = tf.filter0
		}
		const signal = opts.signal || this.getAbortSignal()
		return await this.dofetch3('termdb', { headers, body, signal })
	}

	// it's safer to separately treat term and q as persisted objects but not tw,
	// since tw may have been constructed only as an argument for this function
	// and not as a persisted object elsewhere
	async setTermBins({ $id, term, q }) {
		//TODO use the PresetNumericBins type for presetBins
		let presetBins = await this.getDefaultBins({ tw: { $id, term, q } })
		if ('error' in presetBins) throw presetBins.error
		if (presetBins.default?.bin_size === null || presetBins.default?.first_bin.stop === null) {
			// allow no data error to be caught by plot code, to display a more
			// user-friendly error message instead of obscure bin-related error message
			presetBins = {
				default: {
					mode: 'discrete',
					type: 'regular-bin',
					bin_size: 1,
					first_bin: { startunbounded: true, stop: 2 },
					isDummyPreset: true
				}
			} // dummy presetBins
		}
		// NOTE: if term is frozen, creating an unfrozen copy here will
		// not propagate changes to the original term
		term.bins = presetBins
		if (q.mode == 'discrete' && !q.type) {
			// only fill-in q if missing values are detected
			const currMode = q.mode // record current mode before q{} is overriden
			for (const key in q) {
				if (key != 'isAtomic') delete q[key]
			}
			Object.assign(q, term.bins.default)
			q.mode = currMode
		}
	}

	async getSingleSampleData(opts) {
		// the scatter plot may still render when not in session,
		// but not have an option to list samples
		const headers = await this.mayGetAuthHeaders('termdb')

		// dofetch* mayAdjustRequest() will automatically
		// convert to GET query params or POST body, as needed
		// for a dataset with subcohorts, the server uses the subcohort selection of opts.filter as the cohort of the request
		const body = {
			sampleId: opts.sampleId,
			term_ids: opts.term_ids,
			filter: getNormalRoot(opts.filter),
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			embedder: window.location.hostname
		}
		const data = await this.dofetch3('termdb/singleSampleData', { headers, body })
		const byTermId = {}
		if ('error' in data) return data
		for (const row of data) {
			const term = JSON.parse(row.jsondata)
			byTermId[row.term_id] = { value: row.value, term }
		}
		return byTermId
	}

	async listSamples(opts) {
		// the scatter plot may still render when not in session,
		// but not have an option to list samples
		const headers = await this.mayGetAuthHeaders('termdb')

		// dofetch* mayAdjustRequest() will automatically
		// convert to GET query params or POST body, as needed
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			embedder: window.location.hostname
		}
		if (opts?.filter) body.filter = getNormalRoot(opts.filter)
		const data = await this.dofetch3('termdb/listSamples', { headers, body })
		return data
	}

	/** the samples related to a sample (e.g. its patient's samples) and their root sample, of the samples passing
	 * opts.filter; see TermdbRelatedSamplesResponse. The sample is opts.sampleId, or opts.sampleName without an id */
	async getRelatedSamples(opts) {
		const headers = await this.mayGetAuthHeaders('termdb')
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			embedder: window.location.hostname
		}
		if (opts.sampleId != null) body.sampleId = opts.sampleId
		else body.sampleName = opts.sampleName
		if (opts.filter) body.filter = getNormalRoot(opts.filter)
		return await this.dofetch3('termdb/relatedSamples', { headers, body }, this.opts.fetchOpts)
	}

	async getProfileFacilities() {
		// the scatter plot may still render when not in session,
		// but not have an option to list samples
		const headers = await this.mayGetAuthHeaders('termb')

		// dofetch* mayAdjustRequest() will automatically
		// convert to GET query params or POST body, as needed
		const body = {
			for: 'getProfileFacilities',
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			embedder: window.location.hostname
		}
		const data = await this.dofetch3('termdb', { headers, body })
		const result = []
		for (const row of data) result.push(row.name)
		return result
	}

	async getMultivalueTWs(opts) {
		const headers = await this.mayGetAuthHeaders('termb')

		// dofetch* mayAdjustRequest() will automatically
		// convert to GET query params or POST body, as needed
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel,
			for: 'getMultivalueTWs',
			parent_id: opts?.parent_id
		}
		return await this.dofetch3('termdb', { headers, body })
	}

	async getCohortsData(opts) {
		const body = {
			genome: this.state.vocab.genome,
			dslabel: this.state.vocab.dslabel
		}
		return await this.dofetch3('termdb/cohorts', { body })
	}

	async getMatrixByName(name) {
		// find a pre-built matrix by name from this dataset
		return await this.getPlotFileByName('matrixPlot', name)
	}

	async getNumericDictTermClusterByName(name) {
		// find a pre-built numericDictTermCluster by name from this dataset
		return await this.getPlotFileByName('numericDictTermClusterPlot', name)
	}

	// returns the config of a pre-built plot of this dataset, or { error }
	async getPlotFileByName(kind, name) {
		const { genome, dslabel } = this.state.vocab
		const signal = this.getAbortSignal?.() || this.app?.getAbortSignal?.()
		const data = await getTpFileJson({ by: 'name', genome, dslabel, kind, name }, { signal })
		return data.error ? data : data.json
	}

	async getTopMutatedGenes(arg) {
		if (!arg.genome) arg.genome = this.state.vocab.genome
		if (!arg.dslabel) arg.dslabel = this.state.vocab.dslabel
		arg.filter = getNormalRoot(arg.filter || this.state.termfilter.filter)
		if (!arg.filter0) arg.filter0 = this.state.termfilter.filter0
		return await this.dofetch3('termdb/topMutatedGenes', { method: 'GET', body: arg })
	}

	async getTopVariablyExpressedGenes(arg) {
		if (!arg.genome) arg.genome = this.state.vocab.genome
		if (!arg.dslabel) arg.dslabel = this.state.vocab.dslabel
		arg.filter = getNormalRoot(arg.filter || this.state.termfilter.filter)
		if (!arg.filter0) arg.filter0 = this.state.termfilter.filter0
		return await this.dofetch3('termdb/topVariablyExpressedGenes', { method: 'GET', body: arg })
	}

	async getTopTermsByType(args) {
		args.genome = this.state.vocab.genome
		args.dslabel = this.state.vocab.dslabel
		if (args.filter) args.filter = getNormalRoot(args.filter)
		return await this.dofetch3('termdb/getTopTermsByType', { method: 'GET', body: args })
	}

	async getSampleImages(sampleId) {
		const args = {}
		args.genome = this.state.vocab.genome
		args.dslabel = this.state.vocab.dslabel
		args.sampleId = sampleId
		return await this.dofetch3('termdb/getSampleImages', { method: 'GET', body: args })
	}

	/* 
		samples[]					!!! CRITICAL: the samples data must not be modified !!!
			sample{} 			  the source sample object, will not be changed directly
				[attr.from]   any collection of keys from the attributes[] argument

		attributes[]
			.attr{}
				.from         string, the object to map from, required
				.to           string, the object to map to, optional
				.convert      optional step, somehow the caller must know this is needed?
	*/
	async convertSampleId(samples, attributes) {
		// first pass of attributes[] and perform id conversion
		const byAttr = new Map()
		const bySample = []
		// !!! do NOT modify the sample object or samples array
		for (const sample of samples) {
			const obj = {}
			bySample.push(obj)
			for (const attr of attributes) {
				if (!('to' in attr)) attr.to = attr.from
				if (!attr.convert) {
					// do not convert, no need for server request
					mayAssign(obj, attr.to, sample[attr.from])
					continue
				}
				if (sample._ref_?.[attr.to]) {
					// can convert id using sample ref, no need for server request
					mayAssign(obj, attr.to, sample._ref_[attr.to])
					continue
				}
				// this attr requires conversion;
				// collect all values from all samples and later call server for each attribute? //once to convert
				if (!byAttr.has(attr)) byAttr.set(attr, {})
				const fromValMap = byAttr.get(attr)
				const v = sample[attr.from]
				if (!fromValMap[v]) fromValMap[v] = []
				fromValMap[v].push({ obj, sample })
			}
		}

		// perform the required conversion of sample attributes
		const promises = []
		for (const [attr, fromValMap] of byAttr) {
			const inputs = Object.keys(fromValMap)
			promises.push(
				await this.dofetch3('termdb', {
					body: {
						for: 'convertSampleId',
						inputs,
						genome: this.state.vocab.genome,
						dslabel: this.state.vocab.dslabel
					}
				}).then(r => {
					for (const v of inputs) {
						for (const { sample, obj } of fromValMap[v]) {
							mayAssign(obj, attr.to, r.mapping[v])
						}
					}
				})
			)
		}

		await Promise.all(promises)

		// return non-empty sample mappings
		return bySample.filter(d => Object.keys(d).length)

		// assign sample mapping if not already present in bySample{}
		function mayAssign(obj, key, value) {
			if (!bySample.some(d => d[key] == value)) {
				obj[key] = value
			}
		}
	}

	async getCorrelationVolcanoData(arg, _body = {}) {
		// Is this auth needed for this plot??
		const headers = await this.mayGetAuthHeaders('termdb')

		//Add more args here (e.g. filter, etc. )
		arg.featureTw = this.getTwMinCopy(arg.featureTw)
		/* the return value must be assigned. this used to be a loop that discarded it,
		which only had any effect because getTwMinCopy() mutated the tw it was given, so
		the variable tws were sent in full. the server puts these through the same
		getData() call as featureTw, which has always been min-copied */
		arg.variableTwLst = arg.variableTwLst.map(tw => this.getTwMinCopy(tw))

		const body = Object.assign(
			{
				genome: this.vocab.genome,
				dslabel: this.vocab.dslabel
			},
			arg,
			_body
		)

		if (body.filter) body.filter = getNormalRoot(body.filter)
		const d = await this.dofetch3('termdb/correlationVolcano', { headers, body })

		return d
	}

	async filterTermValues(args) {
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			...args
		}
		if (body.filter) body.filter = getNormalRoot(body.filter)
		if (body.terms) {
			body.terms = structuredClone(body.terms)
			for (const tw of body.terms) {
				this.mayStripTwProps(tw)
			}
		}
		if (body.facilityTW) this.mayStripTwProps(body.facilityTW)
		return await this.dofetch3('termdb/filterTermValues', { body })
	}

	async getProfileFormScores(args) {
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			...args
		}
		if (body.filter) body.filter = getNormalRoot(body.filter)
		if (body.terms) {
			for (const t of body.terms) {
				if (t.term.id) t.term = { id: t.term.id }
			}
		}
		return await this.dofetch3('termdb/profileFormScores', { body })
	}

	// strip some tw properties that
	// - are not used in the server (relevant to only client-side code),
	// - may recovered on the server side such as for dictionary terms
	mayStripTwProps(tw) {
		if (!tw) return
		delete tw.type // TODO: may keep this if needed by the backend code
		delete tw.isAtomic
		delete tw.hiddenValues
		delete tw.q.isAtomic
		delete tw.q.hiddenValues
		// the full term object may be sql-queried on the server side,
		// no need to include the full body in the request payload
		if (tw.term.id && (!tw.term.type || isDictionaryType(tw.term.type))) tw.term = { id: tw.term.id }
	}

	async getAggregateMatrixData(opts) {
		const body = {
			genome: this.vocab.genome,
			dslabel: this.vocab.dslabel,
			rows: opts.rows,
			columns: opts.columns,
			gradientMethod: opts.gradientMethod,
			sizeMethod: opts.sizeMethod,
			minDotSize: opts.minDotSize,
			maxDotSize: opts.maxDotSize,
			filter: opts.filter,
			filter0: opts.filter0
		}
		const formatTw = async item => {
			const term = item.term || item
			const q = item.term ? item.q || {} : {}
			if (isSingleCellTerm(term)) return { term, q }
			if (isNumericTerm(term) && isDictionaryType(term.type)) {
				const fullTerm = term.bins?.default ? term : await this.getterm(term.id)
				if (!fullTerm.bins?.default) throw new Error(`No default bins configured for numeric term '${term.id}'`)
				return this.getTwMinCopy({
					term: fullTerm,
					q: { ...fullTerm.bins.default, ...q, mode: 'discrete' }
				})
			}
			return this.getTwMinCopy({ term, q })
		}
		await Promise.all(
			Object.keys(body.rows).map(async section => {
				body.rows[section] = await Promise.all(body.rows[section].map(formatTw))
			})
		)
		await Promise.all(
			Object.keys(body.columns).map(async section => {
				body.columns[section] = await Promise.all(body.columns[section].map(formatTw))
			})
		)

		if (body.filter) body.filter = getNormalRoot(body.filter)
		const signal = opts.signal || this.getAbortSignal()
		return await this.dofetch3('termdb/aggregateMatrix', { body, signal })
	}

	async getAvailableAggregateMatrixMethods(columns, signal) {
		const formatTw = item => {
			const term = item.term || item
			const q = item.term ? item.q || {} : {}
			if (isSingleCellTerm(term)) return { term, q }
			return this.getTwMinCopy({ term, q })
		}
		const formattedColumns = {}
		for (const [section, terms] of Object.entries(columns)) {
			formattedColumns[section] = terms.map(formatTw)
		}
		return await this.dofetch3('termdb/aggregateMatrix', {
			body: {
				genome: this.vocab.genome,
				dslabel: this.vocab.dslabel,
				getAvailableMethods: true,
				columns: formattedColumns
			},
			signal: signal || this.getAbortSignal()
		})
	}
}

/*
Input:
	tw {
		$id
		term { type }
	}
	lst[]
		each element is annotation object for a sample
		sample: samplename
		[$termid] : {}
			.key
				category key for this category?
			.value
				category label for this category?
			.filteredValues[]
Output:
	none

if a term is eligible, modify term object as below:
- create tw.term.category2samplecount = {categoryKey: count}
- fill in tw.term.values{}, see below
*/
function mayFillInCategory2samplecount4term(tw, lst, termdbConfig) {
	// define conditions when not to do it
	if (tw.term.type != 'categorical') {
		// for now only do it for categorical term
		return
	}
	if (!('$id' in tw)) {
		// tw.$id not found
		return
	}
	const k2c = {} // key: category key, value: sample count annotated to this category
	const k2label = {} // key: category key, value: category label
	for (const s of lst) {
		if (!s[tw.$id]) continue // sample is not annotated by this term
		const categoryKey = s[tw.$id].key
		k2c[categoryKey] = 1 + (k2c[categoryKey] || 0)
		k2label[categoryKey] = { key: categoryKey, label: categoryKey }
	}
	tw.term.category2samplecount = k2c

	/* one of three conditions on whether to fill tw.term.values{}
	- with the flag from termdbConfig, e.g. all gdc categorical terms are with blank "values{}" and should be refilled everytime
	  refilling everytime data is loaded helps with groupsetting changes, when a refill is needed to flush out old settings
	  e.g. canceling groupsetting
	- missing term.values{}
	- blank term.values{}
	*/
	if (termdbConfig?.alwaysRefillCategoricalTermValues || !tw.term.values || Object.keys(tw.term.values).length == 0) {
		tw.term.values = k2label
	}
}

/*
from input list of termwrappers, get up to "count" number of unique tw and return in new list; original lst will be truncated
copies cannot contain multiple tw of same term, e.g. matrix can have same age term in two rows as continuous and discrete, having 2 age tw will confuse downstream code of getAnnotatedSampleData()
duplicating tw will be pushed to the end of lst and are returned one at a time
*/
function getTerms2update(lst, count) {
	const copies = []
	let i = 0,
		n = lst.length
	while (i < n) {
		i++
		const _tw = lst.shift() // first of lst[]
		const tw = _tw.getMinCopy?.() || _tw
		if (
			copies.find(
				c =>
					c.term.type === tw.term.type &&
					((('id' in c.term || 'id' in tw.term) && c.term.id === tw.term.id) || c.term.name === tw.term.name)
			)
		) {
			// tw already exists in copies[], do not put into copies[], put it at the end of lst to be processed later
			lst.push(tw)
		} else {
			// tw is not in copies[], which should only contain up to "count" of unique terms
			copies.push(tw)
		}
		if (copies.length >= count) break
	}
	return copies
}
