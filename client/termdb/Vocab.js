import {
	dofetch2,
	dofetch3,
	isInSession,
	getRequiredAuth,
	getSavedToken,
	setTokenByDsRoute,
	setSessionIdByDsRoute,
	setEmbedderTokenByDsRoute,
	checkEmbedderToken,
	endDsSession,
	startSessionRequest,
	isCurrentSessionRequest,
	endUnusedSession,
	getSessionIdOf
} from '#common/dofetch'
import { isDictionaryType, trimGvTermCopy, getGvQCacheKey } from '#shared/terms.js'

export class Vocab {
	termdbConfig = {}

	constructor(opts) {
		this.app = opts.app
		this.opts = opts
		this.state = opts.state
		this.vocab = opts.state.vocab
		this.currAnnoData = { samples: {}, refs: { byTermId: {} }, lastTerms: [], lastFilter: {} }
		/*
      some categorical terms may not have an initial term.values object,
      but is expected to be filled from data requests such as nestedChartSeriesData()
      TODO: 
      - add values-filling logic to other data requests besides nestedChartSeriesData()
      - instead of this workaround, should query all available values in getterm()
  	*/
		this.missingCatValsByTermId = {}
		const dslabel = this.vocab?.dslabel || this.state?.dslabel

		// Calling dofetch3() as a method of Vocab/TermdbVocab will allow
		// dofetch3() to have access to this.app.getAbortSignal(), to get an
		// AbortSignal if the dofetch3() 2nd argument doesn't set init.signal.
		// This signal can cancel any request due to a state change, such as
		// when the GDC cohort changes, thus aborting stale data requests that may
		// result in misleading rendered plots. This approach is more reliable than
		// requiring consumer code that use vocabApi methods to supply an
		// init.signal option, or for a vocabApi method to supply a default
		// init.signal.
		this.dofetch3 = dofetch3
	}

	create(componentGetAbortSignal) {
		// This creates a vocabApi instance that is unique to a component instance,
		// but inherits all the methods and properties of this "active" current instance,
		// which is updated on every app dispatch. This prototypal inheritance makes
		// up-to-date state.termfilter available inside every vocabApi method call.
		//
		// In contrast, classical inheritance (using the "new" keyword) would require calling
		// vocabApi.main() on all plot-related instance on every componentApi.update().
		// In this current use case, the tradeoff is between faster property/method lookup
		// in classical inheritance versus being able to inherit dynamically updated state
		// of the prototype.
		//
		return Object.create(this, {
			// Make a component-level abort signal easily accessible inside all vocabApi methods,
			// usage example: `init.signal = this.getAbortSignal?.() || this.app?.getAbortSignal?.()` in dofetch3()
			// This overrides the default app-level cancellation fallback with a component/plot-level
			// signal, so app-wide state changes do not cancel fetch requests that should remain scoped
			// to the current component instance.
			// Details at https://github.com/stjude/proteinpaint/wiki/Using-AbortController-to-prevent-race-condition
			getAbortSignal: {
				value: () => componentGetAbortSignal()
			}
		})

		// NOTE: May easily switch to classical inheritance approach if the prototypal
		// inheritance leads to confusing behavior or debugging. For example:
		//
		// const vocabApi = new TermdbVocab(this.state.vocab)
		// this.trackedApis.add(vocabApi)
		// return vocabApi
		//
		// then inside vocabApi.main() when it is called by app.main(),
		// for(const api of trackedApis) api.main()
		//
	}

	async main(stateOverride = null) {
		if (stateOverride) Object.assign(this.state, stateOverride)
		else this.state = structuredClone(this.app?.getState?.() || this.opts.state)

		// frontend vocab may replace the vocab object reference
		if (this.state.vocab) this.vocab = this.state.vocab
		// may or may not need a verified token for a dslabel, based on genome response.dsAuth
		const dslabel = this.state.dslabel || this.state.vocab.dslabel
		this.verifiedToken = !this.state.termdbConfig?.requiredAuth?.length || (await isInSession(dslabel, 'termdb'))
		// secured plots need to confirm that a verified token exists
		if (dslabel) await this.maySetVerifiedToken(dslabel)
	}

	async maySetVerifiedToken(dslabel) {
		// strict true boolean value means no auth required
		if (this.verifiedToken === true) return this.verifiedToken
		const protectedRoute = 'termdb'
		const auth =
			this.state.termdbConfig?.requiredAuth.find(a => a.route == protectedRoute) ||
			getRequiredAuth(dslabel, protectedRoute)

		if (!auth) {
			this.verifiedToken = true
			return
		}

		// for a session that is given for a token of the embedder, the embedder decides if there is a session
		// TODO: do not hardcode 'termdb' here, assume that Vocab is only called within a termdb or mass app
		const route = auth.route || protectedRoute
		const embedder = await checkEmbedderToken(dslabel, route, auth.type, this.opts.getDatasetAccessToken)
		if (embedder.status == 'noToken') {
			delete this.verifiedToken
			delete this.sessionId
			return
		}
		const token =
			embedder.status == 'token'
				? embedder.token
				: (await this.opts.getDatasetAccessToken?.(protectedRoute)) || getSavedToken(dslabel, protectedRoute)
		if (this.verifiedToken && token === this.verifiedToken) return this.verifiedToken

		try {
			if (!token && auth.type == 'jwt') {
				delete this.verifiedToken
				return
			}
			// NOTE: if there is a saved token for a dataset/route, and the auth.type is not 'jwt',
			// then assume that the saved jwt was generated by the PP server after a password (basic) login,
			// so that the saved, stateless jwt can be reused across different PP server instances
			// with a clear expiration date
			if (auth.type == 'jwt' || (auth.type == 'basic' && !this.verifiedToken && token)) {
				const headers = {
					[auth.headerKey]: token
				}
				if (!headers.authorization && token) headers.authorization = `Bearer ${btoa(token)}`
				const requestNum = startSessionRequest(dslabel, route)
				// not cached: the response for a token is not the session of the token after that session has ended
				const data = await dofetch2('/jwt-status', {
					method: 'POST',
					headers,
					body: {
						dslabel,
						route,
						embedder: location.hostname
					}
				})
				// not used after another request for a session, or after the session was ended: the state is left as
				// that set it
				if (!isCurrentSessionRequest(dslabel, route, requestNum)) {
					await endUnusedSession(dslabel, route, data)
					return
				}

				// TODO: later may check against expiration time in response if included
				this.verifiedToken = data.status === 'ok' //&& token
				if (data.error) {
					this.tokenVerificationPayload = data
					if (embedder.status == 'token') {
						delete this.sessionId
						await endDsSession(dslabel, route)
					}
					throw data.error
				} else {
					// TODO: remove the need for legacy support of hardcoded session names
					this.sessionId = getSessionIdOf(data, auth)
					// also for the requests of code that has no vocab api, see getDsLoginHeaders()
					setSessionIdByDsRoute(dslabel, route, this.sessionId)
					if (embedder.status == 'token') setEmbedderTokenByDsRoute(dslabel, route, embedder.token)
					delete this.tokenVerificationMessage
					delete this.tokenVerificationPayload
					if (data.jwt) {
						// NOTE:
						// - must save token in localStorage, so that mayAddJwtToRequest()
						//   in dofetch can add it as header.authorization: Bearer token,
						//   which addresses unshared login/session state in a multi-server farm
						//
						// - data.jwt is a more persistent, session-like token that
						//   "replaces" the embedder's jwt, which may have a much more limited
						//   expiration date or other concerns that prevents effective/performant
						//   reuse, for example, we don't want a user to login every 5 minutes
						//   if an embedder's jwt expires quickly
						setTokenByDsRoute(dslabel, data.route, data.jwt)
					}
				}
			} else if (auth.route != '/**') {
				// for termdb routes, assume only jwt login is supported for
				// pre-specified routes, since mass app is public for most termdb routes,
				// whereas basic/password login has been coded to protect all routes
				// (nothing is shown except login form in landing page)
				throw `unsupported requiredAuth='${auth.type}'`
			}
		} catch (e) {
			this.tokenVerificationMessage = e.message || e.reason || e
			// may uncomment below to help troubleshoot auth errors
			// console.log(e)
		}
	}

	hasVerifiedToken() {
		// should not return the string token value, only a boolean
		return this.verifiedToken && true
	}

	async mayGetAuthHeaders(route = '') {
		const dslabel = this.state.vocab.dslabel
		const auth = this.state.termdbConfig?.requiredAuth?.find(a => a.route == route) || getRequiredAuth(dslabel, route)

		if (!auth) return {}
		if (!this.verifiedToken) {
			if (await isInSession(dslabel, 'termdb')) {
				const jwt = getSavedToken(this.state.vocab.dslabel, route)
				if (jwt) this.verifiedToken = jwt
			} else {
				this.tokenVerificationMessage = `requires login for this data`
				return
			}
		}
		const headers = {}
		// TODO: may remove custom header later, after extensive testing that nothing would break in prod
		if (auth.headerKey && typeof this.verifiedToken == 'string') headers[auth.headerKey] = this.verifiedToken
		// in cases where CORS prevents an http-domain based session cookie from being passed to the PP server,
		// then this header will be used by the PP server
		if (this.sessionId) headers['x-sjppds-sessionid'] = this.sessionId
		// may use a saved jwt to verify against a random server process in a farm;
		// at this point, should prefer to use a saved PP-server generated jwt instead of reusing an
		// embedder's jwt callback, because a PP-issued jwt would already have a tracked session id
		// so it's easier to verify
		const jwt = getSavedToken(dslabel, route) || (await this.opts.getDatasetAccessToken?.(route))
		if (jwt) headers.authorization = `Bearer ${btoa(jwt)}`
		return headers
	}

	getClientAuthResult() {
		return this.state.termdbConfig?.clientAuthResult
	}

	async trackDsAction({ action, details }) {
		const headers = { 'x-sjppds-sessionid': this.sessionId }
		// NOTE: do not hardcode the .termdb route here, there may be more tracked actions later
		const jwt = await this.opts.getDatasetAccessToken?.('termdb')
		if (jwt) headers.authorization = 'Bearer ' + btoa(jwt)
		await dofetch3('/authorizedActions', {
			method: 'POST',
			credentials: 'include',
			headers,
			body: Object.assign({
				dslabel: this.vocab.dslabel,
				action,
				details,
				'x-sjppds-sessionid': this.sessionId
			})
		})
	}

	// get a minimum copy of tw
	// for better GET caching by the browser
	getTwMinCopy(tw) {
		if (!tw) return
		/* q must be cloned, not referenced: this method shapes a request payload and
		must not reach back into the tw held in state. isAtomic is deleted below, and
		rx copyMerge() reads that flag to decide whether to replace an object or merge
		into it (see client/rx/src/utils.ts), so stripping it from the state tw would
		make a later edit merge a stale q instead of replacing it. TwBase.getMinCopy()
		already clones for the same reason */
		const copy = { type: tw.type, term: {}, q: structuredClone(tw.q) }
		delete copy.q.isAtomic
		if (tw.$id) copy.$id = tw.$id
		if (tw.term) {
			if (isDictionaryType(tw.term.type)) {
				// dictionary term
				if (tw.term.id) copy.term.id = tw.term.id
				if (tw.term.name) copy.term.name = tw.term.name
				if (tw.term.type) copy.term.type = tw.term.type
				if (tw.term.values) copy.term.values = tw.term.values
				if (tw.term.groupsetting) copy.term.groupsetting = tw.term.groupsetting
				if (tw.term.termIds) copy.term.termIds = tw.term.termIds
				if (tw.term.memberType) copy.term.memberType = tw.term.memberType
				if (tw.term.valueTransform) copy.term.valueTransform = tw.term.valueTransform
				if (tw.term.categoryKeys) copy.term.categoryKeys = tw.term.categoryKeys
				if (tw.term.termlst) copy.term.termlst = tw.term.termlst
				if (tw.term.propsByTermId) copy.term.propsByTermId = tw.term.propsByTermId
				if (tw.term.isCustom) copy.term.isCustom = tw.term.isCustom
				if (tw.term.valueMeaning) copy.term.valueMeaning = tw.term.valueMeaning
			} else {
				// non-dictionary term
				// pass entire tw.term because non-dictionary terms
				// cannot get rehydrated on server-side
				copy.term = structuredClone(tw.term)
				// dummy preset bins should not affect the uniqueness of a request payload
				if (copy.term.bins?.default?.isDummyPreset) delete copy.term.bins
				// a geneVariant term carries derived properties that no data request needs
				trimGvTermCopy(copy.term, copy.q)
			}
		}
		return copy
	}

	/* Remember a geneVariant setting the user just built, see remember_gvq() in
	client/mass/store.ts. A no-op in a host app whose store does not track them, since only
	the mass store does, so that the same termsetting UI works in every host. */
	rememberGvQ(term, q) {
		if (!this.state?.reuse?.gvQByGene || !this.app?.dispatch) return
		/* copied because dispatch() is async while the caller is a UI holding this q as live
		state: the termsetting handler keeps editing self.q, so the action must see the q as
		it was when Apply was clicked */
		this.app.dispatch({ type: 'remember_gvq', term, q: structuredClone(q) })
	}

	/* The settings remembered for the gene(s) of a geneVariant term, most recent first, as
	{label, q} entries -- see remember_gvq() in client/mass/store.ts.

	Returns [] in a host app whose store does not track them, and copies so that a caller can
	hand a q to fillTermWrapper(), which fills in place. */
	getGvQLst(term) {
		/* the key is prefixed, so a gene named like an inherited property (__proto__,
		constructor, ...) cannot read one off this plain object, see getGvQCacheKey() */
		const key = getGvQCacheKey(term)
		const cache = this.state.reuse?.gvQByGene
		const lst = key && cache?.[key]
		return lst ? structuredClone(lst) : []
	}

	async addCustomTerm(obj) {
		// save one custom term
		// obj = { name:str, term:{} }
		await this.app.dispatch({
			type: 'add_customTerm',
			obj
		})
	}
	async deleteCustomTerm(name) {
		// delete by name
		await this.app.dispatch({
			type: 'delete_customTerm',
			name
		})
	}
	async deleteCustomTermById(id) {
		await this.app.dispatch({
			type: 'delete_customTerm',
			id
		})
	}

	async getCustomTerms() {
		if (!Array.isArray(this.state.customTerms)) return [] // only mass state has this, here this instance is missing it. do not crash
		// return list of term{}; do not return whole object
		return this.state.customTerms.map(i => i.tw)
	}

	async addGroup(obj) {
		await this.app.dispatch({
			type: 'add_group',
			obj
		})
	}

	async deleteGroup(name) {
		await this.app.dispatch({
			type: 'delete_group',
			name
		})
	}

	async getGroups() {
		if (!Array.isArray(this.state.groups)) return [] // only mass state has this, here this instance is missing it. do not crash
		// return list of term{}; do not return whole object
		return this.state.groups
	}

	isAbortError(e) {
		if (e instanceof DOMException) return e.name === 'AbortError'
		if (typeof e == 'string') return e.includes('stale sequenceId') || e.includes('AbortError')
		return false
	}
}
