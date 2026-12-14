import { type ComponentApi } from './ComponentApi.ts'
import { Bus } from './Bus.ts'
import { notifyComponents, getComponents } from './utils.ts'

type DispatchAction =
	| {
			type: string
			[key: string]: any
	  }
	| undefined

export interface RxApp {
	type: string
	api?: AppApi
	id: any
	opts: any
	state: any
	store: any
	debug?: boolean
	// should require dom to automate destroy()
	dom: {
		[index: string]: any
	}
	components: ComponentApi[] | { [name: string]: ComponentApi | { [name: string]: ComponentApi } }
	preApiFreeze?: (api: AppApi) => Promise<void>
	init: () => Promise<void>
	reactsTo?: (action: DispatchAction) => boolean
	getState?: (appState: any) => any
	hasStatePreMain?: boolean
	main: (arg?: any) => void
	mainArg?: any
	printError?: (any) => void
	destroy?: () => void
	// may skip aborting previously dispatched actions in AppApi.dispatch()
	// if the new dispatched action doesn't affect all components; this will
	// allow plots and control menus to continue rendering while creating,
	// editing, or deleting another plot
	skipPrevActionAbort?: (action: DispatchAction) => boolean

	bus: Bus
	eventTypes?: string[]
	customEvents?: string[]
	wasDestroyed: boolean
}

/** what dispatch() resolves with. error is set only when the action failed */
export type DispatchResult = { error?: unknown }

export class AppApi {
	type = 'app'
	id: string
	opts: any
	vocabApi: any
	#App: RxApp
	Inner?: RxApp // only in debugmode
	#middlewares: any[] = []
	state: any

	#latestActionSequenceId: number
	#abortController: AbortController = new AbortController()
	/** trackedAbortContrlsBySignal is used by trackAbortCtrlBySignal() */
	#trackedAbortContrlsBySignal = new WeakMap()
	#componentsByType: {
		[chartType: string]: {
			[plotId: string]: ComponentApi
		}
	} = {}

	static getInitFxn(__Class__) {
		return async opts => {
			const api = new AppApi(opts, __Class__)
			await api.init()
			return api
		}
	}

	constructor(opts, __Class__) {
		// the component type + id may be used later to
		// simplify getting its state from the store
		const self: RxApp = new __Class__(opts)
		self.opts = opts
		if (!self.id) self.id = opts.id || self.opts?.id
		if (!self.type) self.type = __Class__.type
		self.api = this
		// every app should have a printError(), such as the default of AppBase in client/plots, so that an error is
		// shown to the user instead of silently dropped
		if (!self.printError) {
			showMissingPrintError(opts.holder)
			self.printError = e => console.error(e)
		}

		this.#App = self
		this.id = self.id
		this.type = self.type || __Class__.type
		this.opts = opts

		// make it easy to access the private instance in debug mode, for testing
		if (self.debug || (self.opts && self.opts.debug)) this.Inner = self

		if (!self.eventTypes) self.eventTypes = ['preDispatch', 'postInit', 'postRender', 'firstRender', 'error']
		if (self.customEvents) self.eventTypes.push(...self.customEvents)
		self.bus = new Bus(this, self.eventTypes, opts.callbacks)

		this.#latestActionSequenceId = 0
	}

	async init() {
		if (this.#App.preApiFreeze) await this.#App.preApiFreeze(this)
		if (typeof this.#App.init === 'function') await this.#App.init()
		if (this.#App.bus) this.#App.bus.emit('postInit')
	}

	/**
	 * Runs the action through the store, and notifies the components.
	 * Resolves with the error of an action that failed, after the error is printed, so that a caller that must
	 * know, such as a guided tour, can stop. An action that is cancelled or stale is not a failure.
	 */
	async dispatch(action?: any): Promise<DispatchResult> {
		const self = this.#App
		self.bus.emit('preDispatch')
		// any active but stale async operation, like fetch, should be canceled
		// if a new dispatch supercedes previous dispatches.
		// NOTE: this cancellation should not affect synchronous steps
		//
		// NOTE: the controller is replaced only when it is actually aborted. Otherwise a skipped
		// action would orphan the previous controller, and the requests that it signaled could no
		// longer be canceled by a subsequent filter or cohort change.
		if (!self.skipPrevActionAbort?.(action)) {
			this.#abortController?.abort('stale sequenceId')
			this.#abortController = new AbortController()
		}

		let failure: DispatchResult = {}
		try {
			if (this.#middlewares.length) {
				for (const fxn of this.#middlewares.slice()) {
					const result = await fxn(action)
					if (result) {
						if (result.cancel) return {}
						if (result.error) throw result.error
						if (result.deactivate) {
							this.#middlewares.splice(this.#middlewares.indexOf(fxn), 1)
						}
					}
				}
			}

			// IMPORTANT: Since a dispatched action does not necessarily affect all plot,
			// there should not be any guard here to detect stale sequence ID. The app
			// must continue dispatching actions that may update a specific plot or component,
			// and allow a subsequent action to also update another component without canceling
			// the previous action. This allows plots to continue rendering without unnecessarily
			// aborting for unrelated dispatched actions. The main exception to these are changes
			// to global filter and cohort (action.type == 'filter_replace' || 'cohort_set'), which
			// are assumed to affect all plots and components - there excemptions are specified
			// in this.#App.skipPrevActionAbort().

			// expect store.write() to be debounced and handle rapid succession of dispatches
			// replace app.state if there is an action
			if (action) self.state = await self.store.write(action)
			this.#latestActionSequenceId = action?.sequenceId
			// TODO: may need to group calls to this.main by action type and plot.id,
			// in order to debounce correctly
			if (self.main) await self.main()
			const current = { action, appState: self.state }
			await notifyComponents(current.action?._notificationRoot_ || self.components, current)
		} catch (e: any) {
			if (this.isAbortError(e) || (e && typeof e == 'object' && e.level === 'warn')) {
				self.bus.emit('postRender')
				console.debug(String(e))
				return {}
			}
			if (self.wasDestroyed) return {}
			if (self.bus && this.#latestActionSequenceId == action?.sequenceId) self.bus.emit('error')
			self.printError!(e)
			failure = { error: e }
		}
		// do not emit a postRender event if the action has become stale
		if (self.bus && this.#latestActionSequenceId == action?.sequenceId) self.bus.emit('postRender')
		//this.#abortController = undefined
		return failure
	}

	// action: RxAction
	async save(action) {
		const self = this.#App
		if (self.wasDestroyed) return
		// save changes to store, do not notify components
		self.state = await self.store.write(action)
		// TODO: may generalize to use the key instead of hardcoding to only .recover
		if (this.#componentsByType.recover) {
			for (const id in this.#componentsByType.recover) {
				const api = this.#componentsByType.recover[id]
				// note: store.write() returns a frozen state, so safe to pass as argument
				if (api.replaceLastState) api.replaceLastState(self.state)
			}
		}
	}

	getState() {
		return this.#App.state
	}
	// fxn: RxAction => void
	middle(fxn) {
		/*
		add #middlewares prior to calling dispatch()
		
		fxn(action: RxAction) 
		- called in the order of being added to #middlewares array
		- must accept an action{} argument
		- do not return any value to eventually reach dispatch()
		  - OR -
		- optionally return an object{}
			.error: "string" will throw
			.cancel: true will cancel dispatch
			.deactivate: true will remove the fxn from the #middlewares array
		*/
		if (typeof fxn !== 'function') throw `a middleware must be a function`
		if (this.#middlewares.includes(fxn)) throw `the function is already in the #middlewares array`
		this.#middlewares.push(fxn)
		return this
	}

	// must not expose this.bus directly since that
	// will also expose bus.emit() which should only
	// be triggered by this component
	on(eventType, callback) {
		const self = this.#App
		if (!self.eventTypes) throw `no eventTypes[] for ${self.type} component`
		self.bus.on(eventType, callback)
		return this
	}

	getComponents(dotSepNames = '') {
		return getComponents(this.#App.components, dotSepNames)
	}

	register(api) {
		if (!this.#componentsByType[api.type]) this.#componentsByType[api.type] = {}
		this.#componentsByType[api.type][api.id] = api
	}

	deregister(api) {
		if (this.#componentsByType[api.type]?.[api.id]) delete this.#componentsByType[api.type][api.id]
	}

	getAbortSignal() {
		if (!this.#abortController) this.#abortController = new AbortController()
		return this.#abortController?.signal
		// NOTE: the same signal can be reused to cancel different fetch requests, as tested pasting and running the following in the browser console:
		// > const ac = new AbortController(); for(let i=0; i<3; i++) fetch('/healthcheck', {signal: ac.signal}).then(r=>r.json()).then(console.log).catch(console.log); const t = setTimeout(()=>ac.abort('stale sequenceId'), 0);
		// stale sequenceId // repeats 3x
		// // can also change timeout to 1000, to see that aborting is okay after the signaled fetch completes
	}

	triggerAbort(reason = '', signal?: any) {
		if (reason) console.debug(`triggerAbort()`, reason)
		if (signal) {
			if (signal.aborted) return
			if (this.#abortController && signal === this.#abortController?.signal)
				this.#abortController.abort('stale sequenceId')
			else {
				const abortCtrl = this.#trackedAbortContrlsBySignal.get(signal)
				if (abortCtrl) abortCtrl.abort('stale sequenceId')
			}
			return
		}

		const self = this.#App
		if (this.#abortController) {
			this.#abortController.abort('stale sequenceId')
			//this.#abortController = undefined
		}
		for (const name of Object.keys(self.components)) {
			const component = self.components[name]
			if (!component) continue
			if (Array.isArray(component)) {
				for (const c of component) c.triggerAbort?.()
			} else if (!component || typeof component !== 'object') {
				continue
			} else if (typeof component.triggerAbort == 'function') {
				// NOTE: triggerAbort() is a prototype method, cannot use Object.keys(component).includes('triggerAbort')
				// which does not detect prototype/inherited methods
				component.triggerAbort()
			} else if (!component.main) {
				for (const subname of Object.keys(component)) {
					if (typeof component[subname].triggerAbort === 'function') {
						component[subname].triggerAbort()
					}
				}
			}
		}
	}

	trackAbortCtrlBySignal(abortCtrl) {
		this.#trackedAbortContrlsBySignal.set(abortCtrl.signal, abortCtrl)
	}

	getSequenceId() {
		return this.#latestActionSequenceId
	}

	isStaleSequenceId(sequenceId) {
		return sequenceId != this.#latestActionSequenceId
	}

	isAbortError(e) {
		if (e instanceof DOMException) return e.name === 'AbortError'
		if (typeof e == 'string') return e.includes('stale sequenceId') || e.includes('AbortError')
		return false
	}

	destroy() {
		// always abort with a reason: a bare abort() rejects pending fetches with an opaque
		// "AbortError: signal is aborted without reason" DOMException
		this.#abortController?.abort('stale sequenceId')
		const self = this.#App
		// delete references to other objects to make it easier
		// for automatic garbage collection to find unreferenced objects
		for (const key in self.components) {
			const component = self.components[key]
			if (typeof component.destroy == 'function') {
				component.destroy()
			} else if (component.holder) {
				component.holder.selectAll('*').remove()
			}
			delete self.components[key]
		}
		if (typeof self.destroy == 'function') self.destroy()
		if (self.dom) {
			if (self.dom.holder) self.dom.holder.selectAll('*').remove()
			for (const key in self.dom) {
				delete self.dom[key]
			}
		}
		if (self.bus) self.bus.destroy()
		delete self.store
		if (self.api) delete self.api
		self.wasDestroyed = true
	}

	printError(e) {
		this.#App.printError!(e)
	}
}

/** a message for the app developer, styled like the sayerror() bar in client/dom, without importing it into rx */
function showMissingPrintError(holder) {
	const elem = holder?.node ? holder.node() : holder
	if (typeof document == 'undefined' || typeof elem?.appendChild != 'function') return
	const div = document.createElement('div')
	div.className = 'sja_errorbar'
	div.style.borderRadius = '5px'
	div.textContent = 'this.#App.printError is missing'
	elem.appendChild(div)
}
